import { db } from '../db/database';
import { clearR2ReadUrlCache } from './r2Media';
import { clearBackupR2Cache } from './backupHydration';
import { clearSavedFilterViews } from '../utils/savedFilterViews';
import { withCrossTabSyncLock } from './syncHelpers';
import { resetSavedSettings } from '../utils/settings';
import {
  AUTO_BACKUP_HANDLE_META_KEY,
  clearBackupTimestamps,
} from '../utils/localFileSync';

export const LAST_SYNCED_META_KEY = 'lastCloudSyncedAt';
export const LAST_USER_META_KEY = 'lastCloudUserId';
export const SETTINGS_SYNCED_USER_META_KEY = 'settingsSyncedForUser';
const LOCAL_DB_SYNC_LOCK_NAME = 'edgejournal-local-db-sync';

export async function runWithLocalDbSyncLock<T>(
  fn: () => Promise<T>,
): Promise<T> {
  return withCrossTabSyncLock(LOCAL_DB_SYNC_LOCK_NAME, fn);
}

let localScopeEpoch = 0;
let scopeResetEpoch = 0;
let syncAbortEpoch = 0;

export function invalidateLocalScopeEpoch(): void {
  localScopeEpoch += 1;
  scopeResetEpoch += 1;
}

export function abortInFlightCloudSync(): void {
  syncAbortEpoch += 1;
}

export function getLocalScopeEpoch(): number {
  return localScopeEpoch;
}

export function getScopeResetEpoch(): number {
  return scopeResetEpoch;
}

export function getSyncAbortEpoch(): number {
  return syncAbortEpoch;
}

async function clearJournalStoresUnlocked(
  clearLastUserMeta: boolean,
): Promise<void> {
  await db.trades.clear();
  await db.scopedDailyNotes.clear();
  await db.accounts.clear();
  await db.attachments.clear();
  if (clearLastUserMeta) {
    await db.appMeta.delete(LAST_USER_META_KEY);
  }
  await db.appMeta.delete(LAST_SYNCED_META_KEY);
  await db.appMeta.delete(SETTINGS_SYNCED_USER_META_KEY);
  await db.appMeta.delete(AUTO_BACKUP_HANDLE_META_KEY);
}

function resetLocalWorkspaceSideEffects(): void {
  resetSavedSettings();
  clearSavedFilterViews();
  clearBackupTimestamps();
  clearR2ReadUrlCache();
  clearBackupR2Cache();
}

export async function ensureLocalUserScopeUnlocked(
  userId: string,
  onUserSwitched?: () => void,
  opts?: { shouldCancel?: () => boolean },
): Promise<boolean> {
  if (opts?.shouldCancel?.()) return false;
  let didSwitch = false;
  let cancelled = false;
  await db.transaction(
    'rw',
    db.trades,
    db.scopedDailyNotes,
    db.accounts,
    db.attachments,
    db.appMeta,
    async () => {
      if (opts?.shouldCancel?.()) {
        cancelled = true;
        return;
      }
      const lastUserEntry = await db.appMeta.get(LAST_USER_META_KEY);
      const previousUserId =
        typeof lastUserEntry?.value === 'string' && lastUserEntry.value
          ? lastUserEntry.value
          : null;
      if (opts?.shouldCancel?.()) {
        cancelled = true;
        return;
      }

      if (previousUserId && previousUserId !== userId) {
        localScopeEpoch += 1;
        await clearJournalStoresUnlocked(false);
        await db.appMeta.put({ key: LAST_USER_META_KEY, value: userId });
        didSwitch = true;
        return;
      }

      if (previousUserId !== userId) {
        localScopeEpoch += 1;
        await db.appMeta.put({ key: LAST_USER_META_KEY, value: userId });
      }
    },
  );

  if (cancelled) return false;
  if (didSwitch) {
    resetLocalWorkspaceSideEffects();
    if (!opts?.shouldCancel?.()) {
      onUserSwitched?.();
    }
    return true;
  }
  return false;
}

/**
 * Isolates the local IndexedDB journal cache whenever a different authenticated user becomes active
 * (even when the browser is offline), clearing previous user data before returning.
 */
export async function ensureLocalUserScope(
  userId: string,
  onUserSwitched?: () => void,
  opts?: { shouldCancel?: () => boolean },
): Promise<boolean> {
  if (opts?.shouldCancel?.()) return false;
  return runWithLocalDbSyncLock(() =>
    ensureLocalUserScopeUnlocked(userId, onUserSwitched, opts),
  );
}

export async function isLocalDbUserScopeMatching(
  expectedUserId: string | null,
): Promise<boolean> {
  const entry = await db.appMeta.get(LAST_USER_META_KEY);
  const currentUser =
    typeof entry?.value === 'string' && entry.value ? entry.value : null;
  return currentUser === (expectedUserId ?? null);
}

/**
 * Clears leftover user-scoped IndexedDB data when a session ends passively (expired token or
 * signed-out state detected on startup) while leaving purely anonymous local journals intact.
 */
export async function clearStaleSignedOutUserData(opts?: {
  shouldCancel?: () => boolean;
}): Promise<boolean> {
  if (opts?.shouldCancel?.()) return false;
  return runWithLocalDbSyncLock(async () => {
    if (opts?.shouldCancel?.()) return false;
    let cleared = false;
    await db.transaction(
      'rw',
      db.trades,
      db.scopedDailyNotes,
      db.accounts,
      db.attachments,
      db.appMeta,
      async () => {
        if (opts?.shouldCancel?.()) return;
        const lastUserEntry = await db.appMeta.get(LAST_USER_META_KEY);
        const previousUserId =
          typeof lastUserEntry?.value === 'string' && lastUserEntry.value
            ? lastUserEntry.value
            : null;
        if (!previousUserId || opts?.shouldCancel?.()) return;
        localScopeEpoch += 1;
        scopeResetEpoch += 1;
        await clearJournalStoresUnlocked(true);
        cleared = true;
      },
    );
    if (!cleared) return false;
    resetLocalWorkspaceSideEffects();
    return true;
  });
}

/**
 * Clears all user-scoped local IndexedDB journal data, auth/backup metadata,
 * persisted settings, and in-memory R2 URL caches (used on explicit sign-out).
 */
export async function clearLocalJournalData(): Promise<void> {
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i -= 1) {
      const k = sessionStorage.key(i);
      if (k && k.startsWith('edgejournal_r2_health_')) {
        sessionStorage.removeItem(k);
      }
    }
  } catch {
    // Ignore sessionStorage errors
  }
  localScopeEpoch += 1;
  scopeResetEpoch += 1;
  return runWithLocalDbSyncLock(async () => {
    await db.transaction(
      'rw',
      db.trades,
      db.scopedDailyNotes,
      db.accounts,
      db.attachments,
      db.appMeta,
      async () => {
        await clearJournalStoresUnlocked(true);
      },
    );
    resetLocalWorkspaceSideEffects();
  });
}
