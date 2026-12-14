import { useCallback, useEffect, useRef, useState } from 'react';
import { clearBackupR2Cache } from '../lib/backupHydration';
import {
  abortInFlightCloudSync,
  clearLocalJournalData,
  clearStaleSignedOutUserData,
  ensureLocalUserScope,
  invalidateLocalScopeEpoch,
  prefetchSignedUrlsForAttachments,
  runCloudSync,
  type SyncStatusInfo,
} from '../lib/cloudSync';
import { clearR2ReadUrlCache, getSignedReadUrls } from '../lib/r2Media';
import { getSupabaseClient, isSupabaseConfigured } from '../lib/supabaseClient';
import { extractErrorMessage } from '../lib/syncHelpers';
import type { TradeAttachment, UserSettings } from '../types/trade';

interface UseCloudSyncParams {
  rawAttachments: TradeAttachment[];
  settingsRef: React.MutableRefObject<UserSettings>;
  onRemoteSettingsApplied: (remoteSettings: UserSettings) => void;
  onUserSwitched?: () => void;
}

const DELETE_GUARD_STORAGE_KEY = 'edgejournal_delete_guard_v1';

export function readSharedDeleteGuard(): { until: number; token: string } {
  try {
    const raw = localStorage.getItem(DELETE_GUARD_STORAGE_KEY);
    if (!raw) return { until: 0, token: '' };
    const sep = raw.indexOf(':');
    const untilStr = sep >= 0 ? raw.slice(0, sep) : raw;
    const token = sep >= 0 ? raw.slice(sep + 1) : '';
    const until = Number(untilStr);
    if (!Number.isFinite(until) || until <= Date.now()) {
      localStorage.removeItem(DELETE_GUARD_STORAGE_KEY);
      return { until: 0, token: '' };
    }
    return { until, token };
  } catch {
    return { until: 0, token: '' };
  }
}

export function writeSharedDeleteGuard(until: number, token: string): void {
  try {
    localStorage.setItem(DELETE_GUARD_STORAGE_KEY, `${until}:${token}`);
  } catch {
    // Ignore storage access errors
  }
}

export function clearSharedDeleteGuard(expectedToken?: string): void {
  try {
    if (expectedToken !== undefined) {
      const raw = localStorage.getItem(DELETE_GUARD_STORAGE_KEY);
      if (raw && !raw.endsWith(`:${expectedToken}`)) {
        return;
      }
    }
    localStorage.removeItem(DELETE_GUARD_STORAGE_KEY);
  } catch {
    // Ignore storage access errors
  }
}

export function createInitialSyncInfo(): SyncStatusInfo {
  return {
    state:
      typeof navigator !== 'undefined' && !navigator.onLine
        ? 'offline'
        : 'synced',
    pendingCount: 0,
    lastSyncedAt: null,
    lastError: null,
    r2Configured: false,
  };
}

export function useCloudSync({
  rawAttachments,
  settingsRef,
  onRemoteSettingsApplied,
  onUserSwitched,
}: UseCloudSyncParams) {
  const [userId, setUserId] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [passwordRecoveryPending, setPasswordRecoveryPending] = useState(false);
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({});
  const [isVerifyingUserScope, setIsVerifyingUserScope] = useState<boolean>(
    isSupabaseConfigured,
  );
  const [syncInfo, setSyncInfo] = useState<SyncStatusInfo>(createInitialSyncInfo);

  const userIdRef = useRef<string | null>(null);
  const lastAppliedUserIdRef = useRef<string | null>(null);
  const authScopeSeqRef = useRef(0);
  const pendingUserScopeRef = useRef<{
    userId: string;
    seq: number;
    promise: Promise<boolean>;
  } | null>(null);
  const syncTimerRef = useRef<number | null>(null);
  const deleteGuardUntilRef = useRef<number>(0);
  const deleteGuardTokenRef = useRef<string>('');
  const importGuardCountRef = useRef<number>(0);
  const lastVisibilitySyncRef = useRef<number>(0);
  const didInitialSyncForUserRef = useRef<string | null>(null);
  const inFlightSyncCountRef = useRef<number>(0);
  const rawAttachmentsRef = useRef<TradeAttachment[]>(rawAttachments);
  rawAttachmentsRef.current = rawAttachments;

  const onRemoteSettingsRef = useRef(onRemoteSettingsApplied);
  onRemoteSettingsRef.current = onRemoteSettingsApplied;
  const onUserSwitchedRef = useRef(onUserSwitched);
  onUserSwitchedRef.current = onUserSwitched;

  const scheduleCloudSyncRef = useRef<(delayMs?: number) => void>(() => undefined);

  const executeCloudSync = useCallback(
    async (explicitUserId?: string): Promise<SyncStatusInfo | null> => {
      const uid = explicitUserId ?? userIdRef.current;
      if (!uid || uid !== userIdRef.current || importGuardCountRef.current > 0) {
        return null;
      }
      const scopeSeq = authScopeSeqRef.current;
      didInitialSyncForUserRef.current = uid;
      inFlightSyncCountRef.current += 1;
      setSyncInfo((prev) => ({
        ...prev,
        state: 'syncing',
        lastError: null,
        authExpired: false,
      }));
      let purgeWasSkipped = false;
      try {
        const result = await runCloudSync({
          userId: uid,
          localSettings: settingsRef.current,
          getLocalSettings: () => settingsRef.current,
          onRemoteSettingsApplied: (remoteSettings) => {
            if (authScopeSeqRef.current === scopeSeq && userIdRef.current === uid) {
              onRemoteSettingsRef.current(remoteSettings);
            }
          },
          onUserSwitched: () => {
            if (authScopeSeqRef.current === scopeSeq && userIdRef.current === uid) {
              onUserSwitchedRef.current?.();
            }
          },
          shouldSkipPurge: () =>
            Date.now() <
              Math.max(
                deleteGuardUntilRef.current,
                readSharedDeleteGuard().until,
              ) || importGuardCountRef.current > 0,
          shouldCancel: () =>
            authScopeSeqRef.current !== scopeSeq ||
            userIdRef.current !== uid ||
            importGuardCountRef.current > 0,
          onPurgeSkipped: () => {
            purgeWasSkipped = true;
          },
        });
        if (authScopeSeqRef.current !== scopeSeq || userIdRef.current !== uid) {
          return null;
        }
        inFlightSyncCountRef.current = Math.max(
          0,
          inFlightSyncCountRef.current - 1,
        );

        if (result.aborted) {
          if (inFlightSyncCountRef.current === 0) {
            setSyncInfo((prev) => ({
              ...prev,
              state:
                typeof navigator !== 'undefined' && !navigator.onLine
                  ? 'offline'
                  : prev.lastError
                    ? 'error'
                    : 'synced',
            }));
          }
          return null;
        }

        if (inFlightSyncCountRef.current > 0) {
          setSyncInfo({
            ...result,
            state: 'syncing',
          });
        } else {
          setSyncInfo(result);
        }

        if (
          purgeWasSkipped &&
          authScopeSeqRef.current === scopeSeq &&
          userIdRef.current === uid
        ) {
          const guardUntil = Math.max(
            deleteGuardUntilRef.current,
            readSharedDeleteGuard().until,
          );
          const remaining = Math.max(250, guardUntil - Date.now() + 150);
          scheduleCloudSyncRef.current(remaining);
        }
        return result;
      } catch (err) {
        if (authScopeSeqRef.current !== scopeSeq || userIdRef.current !== uid) {
          return null;
        }
        inFlightSyncCountRef.current = Math.max(
          0,
          inFlightSyncCountRef.current - 1,
        );
        if (inFlightSyncCountRef.current === 0) {
          setSyncInfo((prev) => ({
            ...prev,
            state: 'error',
            lastError: extractErrorMessage(err, 'Cloud sync failed.'),
          }));
        }
        return null;
      }
    },
    [settingsRef],
  );

  const scheduleCloudSync = useCallback(
    (delayMs = 650) => {
      const uid = userIdRef.current;
      if (!uid || importGuardCountRef.current > 0) return;
      const guardRemaining = Math.max(
        0,
        Math.max(deleteGuardUntilRef.current, readSharedDeleteGuard().until) -
          Date.now(),
      );
      const effectiveDelay = Math.max(delayMs, guardRemaining);
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
      }
      syncTimerRef.current = window.setTimeout(() => {
        syncTimerRef.current = null;
        void executeCloudSync(uid);
      }, effectiveDelay);
    },
    [executeCloudSync],
  );
  scheduleCloudSyncRef.current = scheduleCloudSync;

  const armDeleteGuard = useCallback((guardMs = 6500): string => {
    const shared = readSharedDeleteGuard();
    const nextUntil = Math.max(
      deleteGuardUntilRef.current,
      shared.until,
      Date.now() + guardMs,
    );
    const token = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    deleteGuardUntilRef.current = nextUntil;
    deleteGuardTokenRef.current = token;
    writeSharedDeleteGuard(nextUntil, token);
    return token;
  }, []);

  const clearDeleteGuard = useCallback(
    (opts?: { keepPendingTimer?: boolean; token?: string }) => {
      if (
        opts?.token !== undefined &&
        deleteGuardTokenRef.current !== opts.token
      ) {
        return;
      }
      deleteGuardUntilRef.current = 0;
      const tok = deleteGuardTokenRef.current;
      deleteGuardTokenRef.current = '';
      if (tok) {
        clearSharedDeleteGuard(tok);
      }
      if (!opts?.keepPendingTimer && syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
      }
    },
    [],
  );

  const beginImportGuard = useCallback(() => {
    importGuardCountRef.current += 1;
    abortInFlightCloudSync();
    if (syncTimerRef.current !== null) {
      window.clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }
  }, []);

  const endImportGuard = useCallback(() => {
    importGuardCountRef.current = Math.max(0, importGuardCountRef.current - 1);
  }, []);

  const refreshSignedUrls = useCallback(
    async (specificKeys?: string[], opts?: { forceRefresh?: boolean }) => {
      const uid = userIdRef.current;
      if (!uid) return;
      const forceRefresh = Boolean(opts?.forceRefresh);
      if (specificKeys && specificKeys.length > 0) {
        const owned = specificKeys.filter(
          (k) =>
            k.startsWith(`users/${uid}/`) &&
            !k.includes('..') &&
            !k.includes('//'),
        );
        if (owned.length === 0) return;
        const urls = await getSignedReadUrls(owned, { forceRefresh });
        if (userIdRef.current === uid && Object.keys(urls).length > 0) {
          setSignedUrls((prev) => ({ ...prev, ...urls }));
        }
        return;
      }
      const currentAtts = rawAttachmentsRef.current;
      if (currentAtts.length === 0) return;
      const urls = await prefetchSignedUrlsForAttachments(currentAtts, uid, {
        forceRefresh,
      });
      if (userIdRef.current === uid && Object.keys(urls).length > 0) {
        setSignedUrls((prev) => ({ ...prev, ...urls }));
      }
    },
    [],
  );

  const clearPasswordRecovery = useCallback(() => {
    setPasswordRecoveryPending(false);
  }, []);

  const forceResetWorkspace = useCallback(async () => {
    const seq = ++authScopeSeqRef.current;
    invalidateLocalScopeEpoch();
    pendingUserScopeRef.current = null;
    userIdRef.current = null;
    lastAppliedUserIdRef.current = null;
    didInitialSyncForUserRef.current = null;
    inFlightSyncCountRef.current = 0;
    deleteGuardUntilRef.current = 0;
    deleteGuardTokenRef.current = '';
    clearSharedDeleteGuard();
    importGuardCountRef.current = 0;
    if (syncTimerRef.current !== null) {
      window.clearTimeout(syncTimerRef.current);
      syncTimerRef.current = null;
    }
    const supabase = getSupabaseClient();
    if (supabase) {
      const { error: signOutErr } = await supabase.auth
        .signOut()
        .catch(() => ({ error: new Error('Network sign-out failed') }));
      if (signOutErr) {
        await supabase.auth.signOut({ scope: 'local' }).catch(() => undefined);
      }
    }
    await clearLocalJournalData().catch(() => undefined);
    if (authScopeSeqRef.current !== seq) return;
    setUserId(null);
    setUserEmail(null);
    setPasswordRecoveryPending(false);
    setSignedUrls({});
    setSyncInfo(createInitialSyncInfo());
    setIsVerifyingUserScope(false);
    onUserSwitchedRef.current?.();
  }, []);

  useEffect(() => {
    const supabase = getSupabaseClient();
    if (!supabase) return;
    let disposed = false;

    const resetSignedOutState = async (
      notifyUiSwitch = false,
      opts?: { expectSeq?: number },
    ): Promise<void> => {
      const wasSignedIn =
        lastAppliedUserIdRef.current !== null || userIdRef.current !== null;
      const seq = opts?.expectSeq ?? ++authScopeSeqRef.current;
      invalidateLocalScopeEpoch();
      pendingUserScopeRef.current = null;
      userIdRef.current = null;
      lastAppliedUserIdRef.current = null;
      didInitialSyncForUserRef.current = null;
      inFlightSyncCountRef.current = 0;
      deleteGuardUntilRef.current = 0;
      deleteGuardTokenRef.current = '';
      clearSharedDeleteGuard();
      importGuardCountRef.current = 0;
      setUserId(null);
      setUserEmail(null);
      setPasswordRecoveryPending(false);
      setSignedUrls({});
      setSyncInfo(createInitialSyncInfo());
      clearR2ReadUrlCache();
      clearBackupR2Cache();
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
      }
      setIsVerifyingUserScope(true);
      let clearedStaleUserDb = false;
      try {
        clearedStaleUserDb = await clearStaleSignedOutUserData({
          shouldCancel: () => disposed || authScopeSeqRef.current !== seq,
        });
      } catch {
        // Best-effort cleanup; avoid blocking signed-out local usage if IDB errors
      } finally {
        if (!disposed && authScopeSeqRef.current === seq) {
          setIsVerifyingUserScope(false);
          if (wasSignedIn || notifyUiSwitch || clearedStaleUserDb) {
            onUserSwitchedRef.current?.();
          }
        }
      }
    };

    const applySessionUser = async (
      u: { id: string; email?: string } | null,
    ): Promise<boolean> => {
      if (disposed) return false;
      if (!u?.id) {
        await resetSignedOutState(false, { expectSeq: ++authScopeSeqRef.current });
        return false;
      }
      if (userIdRef.current === u.id && !pendingUserScopeRef.current) {
        setUserEmail(u.email ?? null);
        setIsVerifyingUserScope(false);
        return true;
      }
      if (pendingUserScopeRef.current?.userId === u.id) {
        return pendingUserScopeRef.current.promise;
      }
      const prevTabUserId = lastAppliedUserIdRef.current;
      const seq = ++authScopeSeqRef.current;
      if (prevTabUserId !== u.id) {
        invalidateLocalScopeEpoch();
      }
      userIdRef.current = null;
      setUserId(null);
      setUserEmail(null);
      setPasswordRecoveryPending(false);
      setSyncInfo(createInitialSyncInfo());
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
      }
      inFlightSyncCountRef.current = 0;
      didInitialSyncForUserRef.current = null;
      deleteGuardUntilRef.current = 0;
      deleteGuardTokenRef.current = '';
      clearSharedDeleteGuard();
      importGuardCountRef.current = 0;
      setSignedUrls({});
      setIsVerifyingUserScope(true);
      const shouldCancelScope = () => disposed || authScopeSeqRef.current !== seq;
      const scopePromise = (async (): Promise<boolean> => {
        try {
          let notifiedUiSwitch = false;
          await ensureLocalUserScope(
            u.id,
            () => {
              if (!shouldCancelScope()) {
                notifiedUiSwitch = true;
                deleteGuardUntilRef.current = 0;
                deleteGuardTokenRef.current = '';
                clearSharedDeleteGuard();
                onUserSwitchedRef.current?.();
              }
            },
            { shouldCancel: shouldCancelScope },
          );
          if (!disposed && authScopeSeqRef.current === seq) {
            if (!notifiedUiSwitch && prevTabUserId && prevTabUserId !== u.id) {
              deleteGuardUntilRef.current = 0;
              deleteGuardTokenRef.current = '';
              clearSharedDeleteGuard();
              onUserSwitchedRef.current?.();
            }
            lastAppliedUserIdRef.current = u.id;
            userIdRef.current = u.id;
            setUserId(u.id);
            setUserEmail(u.email ?? null);
            setIsVerifyingUserScope(false);
            return true;
          }
          return false;
        } catch (err) {
          if (!disposed && authScopeSeqRef.current === seq) {
            setSyncInfo((prev) => ({
              ...prev,
              state: 'error',
              lastError: extractErrorMessage(
                err,
                'Failed to isolate local workspace.',
              ),
            }));
          }
          return false;
        } finally {
          if (pendingUserScopeRef.current?.seq === seq) {
            pendingUserScopeRef.current = null;
          }
        }
      })();
      pendingUserScopeRef.current = {
        userId: u.id,
        seq,
        promise: scopePromise,
      };
      return scopePromise;
    };

    const initialSessionSeq = authScopeSeqRef.current;
    void supabase.auth
      .getSession()
      .then(async ({ data }) => {
        if (disposed || authScopeSeqRef.current !== initialSessionSeq) return;
        const u = data.session?.user ?? null;
        const ok = await applySessionUser(u);
        if (
          !disposed &&
          ok &&
          u?.id &&
          didInitialSyncForUserRef.current !== u.id
        ) {
          void executeCloudSync(u.id);
        }
      })
      .catch(() => {
        if (!disposed && authScopeSeqRef.current === initialSessionSeq) {
          setIsVerifyingUserScope(false);
        }
      });

    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (disposed) return;
      const u = session?.user ?? null;
      if (event === 'SIGNED_OUT' || !u?.id) {
        const nextSeq = ++authScopeSeqRef.current;
        void resetSignedOutState(event === 'SIGNED_OUT', {
          expectSeq: nextSeq,
        });
        return;
      }
      void (async () => {
        const ok = await applySessionUser(u);
        if (disposed || !ok) return;
        if (event === 'PASSWORD_RECOVERY') {
          setPasswordRecoveryPending(true);
        }
        if (
          (event === 'INITIAL_SESSION' ||
            event === 'SIGNED_IN' ||
            event === 'USER_UPDATED' ||
            event === 'TOKEN_REFRESHED' ||
            event === 'PASSWORD_RECOVERY') &&
          didInitialSyncForUserRef.current !== u.id
        ) {
          void executeCloudSync(u.id);
        }
      })();
    });

    const handleOnline = () => {
      const uid = userIdRef.current;
      if (!uid) return;
      const guardUntil = Math.max(
        deleteGuardUntilRef.current,
        readSharedDeleteGuard().until,
      );
      if (Date.now() < guardUntil) {
        scheduleCloudSync(0);
      } else {
        void executeCloudSync(uid);
      }
    };
    const handleOffline = () => {
      setSyncInfo((prev) =>
        prev.state === 'error' && !userIdRef.current
          ? prev
          : { ...prev, state: 'offline' },
      );
    };
    const handleVisibilityChange = () => {
      const uid = userIdRef.current;
      if (
        document.visibilityState === 'visible' &&
        uid &&
        navigator.onLine
      ) {
        if (Date.now() - lastVisibilitySyncRef.current > 15_000) {
          lastVisibilitySyncRef.current = Date.now();
          const guardUntil = Math.max(
            deleteGuardUntilRef.current,
            readSharedDeleteGuard().until,
          );
          if (Date.now() < guardUntil) {
            scheduleCloudSync(0);
          } else {
            void executeCloudSync(uid);
          }
        }
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      disposed = true;
      sub.subscription.unsubscribe();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (syncTimerRef.current !== null) {
        window.clearTimeout(syncTimerRef.current);
        syncTimerRef.current = null;
      }
    };
  }, [executeCloudSync, scheduleCloudSync]);

  return {
    userId,
    userEmail,
    isVerifyingUserScope,
    passwordRecoveryPending,
    clearPasswordRecovery,
    forceResetWorkspace,
    signedUrls,
    refreshSignedUrls,
    syncInfo,
    executeCloudSync,
    scheduleCloudSync,
    armDeleteGuard,
    clearDeleteGuard,
    beginImportGuard,
    endImportGuard,
  };
}
