import { buildDailyNoteScopeKey, db, generateUuid } from '../db/database';
import type {
  AttachmentSlot,
  DailyNoteMood,
  M1ChartsTuple,
  OperatingMode,
  SyncState,
  Trade,
  TradeAttachment,
  TradingAccount,
  UserSettings,
} from '../types/trade';
import { getSupabaseClient } from './supabaseClient';
import {
  checkR2Health,
  clearR2ReadUrlCache,
  dataUrlToBlob,
  deleteR2Objects,
  extractR2KeyFromSignedUrl,
  getSignedReadUrls,
  invalidateR2ReadUrl,
  isR2SignedUrl,
  sha256Hex,
  uploadDataUrlToR2,
} from './r2Media';
import { clearBackupR2Cache } from './backupHydration';
import { isSafeHttpUrl, isValidBase64DataImage } from '../utils/image';
import {
  clampText,
  DB_MAX_ACCOUNT_DESC_LEN,
  DB_MAX_ACCOUNT_NAME_LEN,
  DB_MAX_DATE_KEY_LEN,
  DB_MAX_LABEL_LEN,
  DB_MAX_NOTE_LEN,
} from './dbLimits';
import {
  compareIsoTimestamps,
  countPendingLocalChanges,
  createSingleFlightRunner,
  deleteRowsInChunks,
  deleteRowsInChunksDetailed,
  extractErrorMessage,
  fetchAllRows,
  nextMonotonicIsoTimestamp,
  reconcileAttachmentSlotConflict,
  reconcileDailyNotePush,
  reconcileOrphanedAccountRef,
  toLocalTradeFromRemote,
  toRemoteTrade,
  withCrossTabSyncLock,
  type RemoteAttachmentRowLike,
  type RemoteNoteRowLike,
} from './syncHelpers';
import {
  hasExplicitSavedSettings,
  loadSettings,
  resetSavedSettings,
  sanitizeUserSettings,
} from '../utils/settings';
import {
  AUTO_BACKUP_HANDLE_META_KEY,
  clearBackupTimestamps,
} from '../utils/localFileSync';

export interface SyncStatusInfo {
  state: SyncState;
  pendingCount: number;
  lastSyncedAt: string | null;
  lastError: string | null;
  r2Configured: boolean;
  authExpired?: boolean;
  aborted?: boolean;
}

const LAST_SYNCED_META_KEY = 'lastCloudSyncedAt';
export const LAST_USER_META_KEY = 'lastCloudUserId';

export interface UpsertedTimestampRow {
  id?: unknown;
  user_id?: unknown;
  updated_at?: string;
}

export async function awaitUpsertWithServerTimestamps(
  upsertQuery: unknown,
  selectColumns = 'id, updated_at',
): Promise<{
  data: UpsertedTimestampRow[] | null;
  error: unknown;
}> {
  const query = upsertQuery as {
    select?: (
      columns: string,
    ) => Promise<{ data?: UpsertedTimestampRow[] | null; error: unknown }>;
  };
  if (query && typeof query.select === 'function') {
    const res = await query.select(selectColumns);
    return {
      data: Array.isArray(res?.data) ? res.data : null,
      error: res?.error ?? null,
    };
  }
  const res = (await (upsertQuery as Promise<{
    data?: UpsertedTimestampRow[] | null;
    error: unknown;
  }>)) ?? { error: null };
  return {
    data: Array.isArray(res.data) ? res.data : null,
    error: res.error ?? null,
  };
}

function buildServerTimestampMap(
  rows: UpsertedTimestampRow[] | null,
): Map<string, string> {
  const map = new Map<string, string>();
  if (!rows) return map;
  for (const row of rows) {
    const key = row.id ?? row.user_id;
    if (key != null && typeof row.updated_at === 'string' && row.updated_at) {
      map.set(String(key), row.updated_at);
    }
  }
  return map;
}
const SETTINGS_SYNCED_USER_META_KEY = 'settingsSyncedForUser';
const LOCAL_DB_SYNC_LOCK_NAME = 'edgejournal-local-db-sync';

export async function runWithLocalDbSyncLock<T>(fn: () => Promise<T>): Promise<T> {
  return withCrossTabSyncLock(LOCAL_DB_SYNC_LOCK_NAME, fn);
}

const SLOT_ORDER: AttachmentSlot[] = [
  'm15',
  'm1_0',
  'm1_1',
  'm1_2',
  'm1_3',
  'm1_4',
];

function slotLabel(slot: AttachmentSlot): string {
  if (slot === 'm15') return 'M15 Chart';
  const idx = Number(slot.split('_')[1]) + 1;
  return `1M #${idx}`;
}

function isBase64DataImage(src: string): boolean {
  return isValidBase64DataImage(src);
}

async function getLastPersistedSyncedAt(): Promise<string | null> {
  try {
    const entry = await db.appMeta.get(LAST_SYNCED_META_KEY);
    return typeof entry?.value === 'string' && entry.value ? entry.value : null;
  } catch {
    return null;
  }
}

/**
 * Computes a deterministic trade fingerprint so duplicate imports or repeated syncs
 * do not produce duplicate trades.
 */
export function computeTradeFingerprint(trade: Partial<Trade>): string {
  const mode: OperatingMode = trade.mode === 'live_account' ? 'live_account' : 'rr';
  const accountPart = mode === 'live_account' ? trade.accountId ?? '' : '';
  const parts = [
    mode,
    accountPart,
    (trade.dateTime ?? '').trim(),
    (trade.pair ?? '').trim().toUpperCase(),
    trade.direction ?? '',
    trade.session ?? '',
    trade.setup ?? '',
    String(Number(trade.aimedRR ?? 0).toFixed(2)),
    trade.status ?? '',
    String(Number(trade.actualGrowthR ?? 0).toFixed(2)),
  ];
  return parts.join('|');
}

/**
 * Computes normalized trade metadata and attachment rows to upsert without writing to IndexedDB,
 * allowing callers (backup import, sample loader) to run async SHA-256 hashing before opening one atomic transaction.
 */
export async function computePreparedAttachmentsForTrade(
  trade: Trade,
  existingAtts: TradeAttachment[],
  signedUrls?: Record<string, string>,
  opts?: { preserveExistingWhenEmpty?: boolean; shouldCancel?: () => boolean },
): Promise<{ trade: Trade; attachmentsToPut: TradeAttachment[] }> {
  const assertNotCancelled = () => {
    if (opts?.shouldCancel?.()) {
      throw new Error('Operation cancelled because the account workspace changed.');
    }
  };
  assertNotCancelled();
  const tradeUuid = trade.uuid ?? generateUuid();
  const mode: OperatingMode = trade.mode === 'live_account' ? 'live_account' : 'rr';
  const nowIso = nextMonotonicIsoTimestamp(
    trade.updatedAt,
    ...existingAtts.map((a) => a.updatedAt),
  );

  const updated: Trade = {
    ...trade,
    uuid: tradeUuid,
    mode,
    accountId: mode === 'live_account' ? trade.accountId ?? null : null,
    importFingerprint:
      trade.importFingerprint ?? computeTradeFingerprint({ ...trade, mode }),
    version: trade.version ?? 1,
    updatedAt: trade.updatedAt ?? nowIso,
    syncStatus: trade.syncStatus ?? 'pending',
  };

  const rawSlotValues: Record<AttachmentSlot, string> = {
    m15: updated.m15Chart ?? '',
    m1_0: updated.m1Charts?.[0] ?? '',
    m1_1: updated.m1Charts?.[1] ?? '',
    m1_2: updated.m1Charts?.[2] ?? '',
    m1_3: updated.m1Charts?.[3] ?? '',
    m1_4: updated.m1Charts?.[4] ?? '',
  };

  const sanitizeStoredTradeChartField = (val: string): string => {
    const trimmed = val.trim();
    if (!trimmed) return '';
    if (trimmed.startsWith('r2://') || isR2SignedUrl(trimmed)) return '';
    return val;
  };
  updated.m15Chart = sanitizeStoredTradeChartField(updated.m15Chart);
  updated.m1Charts = (updated.m1Charts ?? ['', '', '', '', '']).map(
    sanitizeStoredTradeChartField,
  ) as M1ChartsTuple;

  const existingBySlot = new Map<AttachmentSlot, TradeAttachment>();
  for (const a of existingAtts) {
    const cur = existingBySlot.get(a.slot);
    if (!cur) {
      existingBySlot.set(a.slot, a);
      continue;
    }
    const aActive = !a.deletedAt;
    const curActive = !cur.deletedAt;
    if (
      (aActive && !curActive) ||
      (aActive === curActive &&
        compareIsoTimestamps(a.updatedAt, cur.updatedAt) > 0)
    ) {
      existingBySlot.set(a.slot, a);
    }
  }

  const attachmentsToPut: TradeAttachment[] = [];

  for (let i = 0; i < SLOT_ORDER.length; i += 1) {
    assertNotCancelled();
    const slot = SLOT_ORDER[i];
    const rawVal = rawSlotValues[slot].trim();
    const prev = existingBySlot.get(slot);

    if (!rawVal) {
      if (opts?.preserveExistingWhenEmpty) {
        continue;
      }
      if (prev && !prev.deletedAt) {
        attachmentsToPut.push({
          ...prev,
          deletedAt: nowIso,
          updatedAt: nowIso,
          uploadStatus: prev.r2Key ? 'pending' : 'uploaded',
        });
      }
      continue;
    }

    const signedKey = extractR2KeyFromSignedUrl(rawVal);
    const refR2Key = rawVal.startsWith('r2://users/')
      ? rawVal.slice(5)
      : signedKey;

    if (refR2Key) {
      if (prev && prev.r2Key === refR2Key) {
        if (prev.deletedAt) {
          attachmentsToPut.push({
            ...prev,
            deletedAt: null,
            updatedAt: nowIso,
            uploadStatus: 'pending',
          });
        }
        continue;
      }
      if (
        prev &&
        !prev.deletedAt &&
        prev.sourceType === 'r2' &&
        prev.r2Key &&
        (rawVal === `r2://${prev.r2Key}` ||
          rawVal === signedUrls?.[prev.r2Key] ||
          signedKey === prev.r2Key)
      ) {
        continue;
      }
      attachmentsToPut.push({
        id: prev?.id ?? generateUuid(),
        tradeUuid,
        slot,
        sortOrder: i,
        label: slotLabel(slot),
        sourceType: 'r2',
        r2Key: refR2Key,
        replacedR2Key:
          prev?.r2Key && prev.r2Key !== refR2Key
            ? prev.r2Key
            : prev?.replacedR2Key ?? null,
        externalUrl: null,
        localDataUrl: null,
        uploadStatus: 'pending',
        updatedAt: nowIso,
        deletedAt: null,
      });
      continue;
    }

    if (isBase64DataImage(rawVal)) {
      const blob = dataUrlToBlob(rawVal);
      const hash = await sha256Hex(blob);
      assertNotCancelled();
      if (
        prev &&
        !prev.deletedAt &&
        prev.sha256 === hash &&
        prev.sourceType === 'r2'
      ) {
        continue;
      }
      attachmentsToPut.push({
        id: prev?.id ?? generateUuid(),
        tradeUuid,
        slot,
        sortOrder: i,
        label: slotLabel(slot),
        sourceType: 'local_pending',
        r2Key: null,
        replacedR2Key: prev?.r2Key ?? prev?.replacedR2Key ?? null,
        externalUrl: null,
        localDataUrl: rawVal,
        mimeType: blob.type || 'image/jpeg',
        byteSize: blob.size,
        sha256: hash,
        uploadStatus: 'pending',
        updatedAt: nowIso,
        deletedAt: null,
      });
    } else if (isSafeHttpUrl(rawVal)) {
      if (
        prev &&
        !prev.deletedAt &&
        prev.sourceType === 'external_url' &&
        prev.externalUrl === rawVal
      ) {
        continue;
      }
      attachmentsToPut.push({
        id: prev?.id ?? generateUuid(),
        tradeUuid,
        slot,
        sortOrder: i,
        label: slotLabel(slot),
        sourceType: 'external_url',
        r2Key: null,
        replacedR2Key: prev?.r2Key ?? prev?.replacedR2Key ?? null,
        externalUrl: rawVal,
        localDataUrl: null,
        uploadStatus: 'pending',
        updatedAt: nowIso,
        deletedAt: null,
      });
    }
  }

  return { trade: updated, attachmentsToPut };
}

/**
 * Ensures local Trade has uuid, mode, accountId consistency, fingerprint, and local attachment rows
 * synced for any inline DataURLs or external chart links.
 */
export async function syncLocalAttachmentsForTrade(
  trade: Trade,
  signedUrls?: Record<string, string>,
  opts?: {
    preserveExistingWhenEmpty?: boolean;
    shouldCancel?: () => boolean;
    skipLock?: boolean;
  },
): Promise<Trade> {
  if (opts?.shouldCancel?.()) {
    throw new Error('Operation cancelled because the account workspace changed.');
  }
  const runSyncWork = async () => {
    if (opts?.shouldCancel?.()) {
      throw new Error('Operation cancelled because the account workspace changed.');
    }
    const tradeUuid = trade.uuid ?? generateUuid();
    const existingAtts = await db.attachments
      .where('tradeUuid')
      .equals(tradeUuid)
      .toArray();
    const prepared = await computePreparedAttachmentsForTrade(
      { ...trade, uuid: tradeUuid },
      existingAtts,
      signedUrls,
      opts,
    );
    for (const att of prepared.attachmentsToPut) {
      if (opts?.shouldCancel?.()) {
        throw new Error('Operation cancelled because the account workspace changed.');
      }
      await db.attachments.put(att);
    }
    return prepared.trade;
  };
  return opts?.skipLock ? runSyncWork() : runWithLocalDbSyncLock(runSyncWork);
}

export interface RunCloudSyncParams {
  userId: string;
  localSettings: UserSettings;
  getLocalSettings?: () => UserSettings;
  onRemoteSettingsApplied?: (settings: UserSettings) => void;
  onUserSwitched?: () => void;
  shouldSkipPurge?: () => boolean;
  onPurgeSkipped?: () => void;
  shouldCancel?: () => boolean;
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

function cancelledSyncResult(r2Configured = false): SyncStatusInfo {
  return {
    state: 'offline',
    pendingCount: 0,
    lastSyncedAt: null,
    lastError: null,
    r2Configured,
    aborted: true,
  };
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
  clearBackupTimestamps();
  clearR2ReadUrlCache();
  clearBackupR2Cache();
}

async function ensureLocalUserScopeUnlocked(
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

function isOwnedR2Key(
  r2Key: string | null | undefined,
  userId: string,
): r2Key is string {
  return Boolean(
    r2Key &&
      r2Key.startsWith(`users/${userId}/`) &&
      !r2Key.includes('..') &&
      !r2Key.includes('//'),
  );
}

async function executeCloudSyncInternal(
  params: RunCloudSyncParams,
): Promise<SyncStatusInfo> {
  if (params.shouldCancel?.()) {
    return cancelledSyncResult();
  }
  const entryResetEpoch = scopeResetEpoch;
  const entrySyncAbortEpoch = syncAbortEpoch;
  return runWithLocalDbSyncLock(async () => {
    if (
      params.shouldCancel?.() ||
      scopeResetEpoch !== entryResetEpoch ||
      syncAbortEpoch !== entrySyncAbortEpoch
    ) {
      return cancelledSyncResult();
    }
    const supabase = getSupabaseClient();
    const prevSyncedAt = await getLastPersistedSyncedAt();
    if (
      params.shouldCancel?.() ||
      scopeResetEpoch !== entryResetEpoch ||
      syncAbortEpoch !== entrySyncAbortEpoch
    ) {
      return cancelledSyncResult();
    }
    if (supabase && typeof supabase.auth?.getSession === 'function') {
      const { data: sessionData, error: sessionErr } =
        await supabase.auth.getSession();
      if (
        params.shouldCancel?.() ||
        scopeResetEpoch !== entryResetEpoch ||
        syncAbortEpoch !== entrySyncAbortEpoch
      ) {
        return cancelledSyncResult();
      }
      const sessionUserId = sessionData?.session?.user?.id ?? null;
      if (
        (sessionUserId !== null && sessionUserId !== params.userId) ||
        (!sessionErr && sessionUserId === null)
      ) {
        return cancelledSyncResult();
      }
    }
    const userSwitched = await ensureLocalUserScopeUnlocked(
      params.userId,
      params.onUserSwitched,
    );
    if (
      params.shouldCancel?.() ||
      scopeResetEpoch !== entryResetEpoch ||
      syncAbortEpoch !== entrySyncAbortEpoch
    ) {
      return cancelledSyncResult();
    }
    const runEpoch = localScopeEpoch;
    const isStaleScope = () =>
      localScopeEpoch !== runEpoch ||
      scopeResetEpoch !== entryResetEpoch ||
      syncAbortEpoch !== entrySyncAbortEpoch ||
      Boolean(params.shouldCancel?.());
    const isDbScopeActive = async () => {
      if (isStaleScope()) return false;
      const entry = await db.appMeta.get(LAST_USER_META_KEY);
      if (isStaleScope()) return false;
      return entry?.value === params.userId;
    };
    const isAuthSessionMatching = async () => {
      if (isStaleScope()) return false;
      if (supabase && typeof supabase.auth?.getSession === 'function') {
        const { data: sData, error: sErr } = await supabase.auth.getSession();
        if (isStaleScope()) return false;
        const sUid = sData?.session?.user?.id ?? null;
        if (
          (sUid !== null && sUid !== params.userId) ||
          (!sErr && sUid === null)
        ) {
          return false;
        }
      }
      return true;
    };
    const hasForeignUserRows = (rows: Array<Record<string, unknown>>) =>
      rows.some(
        (r) =>
          typeof r.user_id === 'string' &&
          r.user_id.length > 0 &&
          r.user_id !== params.userId,
      );
  if (isStaleScope()) return cancelledSyncResult();
  const sessionUploadedByHash = new Map<
    string,
    { r2Key: string; mimeType: string; byteSize: number }
  >();
  if (!supabase) {
    return {
      state: 'offline',
      pendingCount: 0,
      lastSyncedAt: prevSyncedAt,
      lastError: null,
      r2Configured: false,
    };
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    const pendingCount = await countPendingLocalChanges();
    return {
      state: 'offline',
      pendingCount,
      lastSyncedAt: prevSyncedAt,
      lastError: 'Browser is offline.',
      r2Configured: false,
    };
  }

  const nowIso = new Date().toISOString();
  const cacheKey = `edgejournal_r2_health_${params.userId}`;
  let health: Awaited<ReturnType<typeof checkR2Health>> | null = null;
  try {
    const raw = sessionStorage.getItem(cacheKey);
    if (raw) {
      const parsed = JSON.parse(raw) as { ok?: boolean; r2Configured?: boolean; ts?: number };
      if (parsed.ok && parsed.r2Configured && typeof parsed.ts === 'number' && Date.now() - parsed.ts < 600_000) {
        health = { ok: true, r2Configured: true };
      }
    }
  } catch {
    // Ignore sessionStorage errors
  }
  if (!health) {
    health = await checkR2Health();
    if (health.ok && health.r2Configured) {
      try {
        sessionStorage.setItem(cacheKey, JSON.stringify({ ok: true, r2Configured: true, ts: Date.now() }));
      } catch {
        // Ignore sessionStorage errors
      }
    }
  }
  if (isStaleScope()) return cancelledSyncResult();

  try {
    // 1. PULL remote accounts (paginated) & merge by updatedAt
    const remoteAccounts = await fetchAllRows(
      supabase,
      'trading_accounts',
      'id',
      1000,
      params.userId,
    );
    if (
      !(await isAuthSessionMatching()) ||
      !(await isDbScopeActive()) ||
      hasForeignUserRows(remoteAccounts)
    ) {
      return cancelledSyncResult(health.r2Configured);
    }

    const localAccounts = await db.accounts.toArray();
    if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
    const localAccountMap = new Map(localAccounts.map((a) => [a.id, a]));
    const remoteAccountIds = new Set(remoteAccounts.map((a) => String(a.id)));

    for (const la of localAccounts) {
      if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
      if (!remoteAccountIds.has(la.id) && la.syncStatus === 'synced') {
        await db.accounts.delete(la.id);
      }
    }

    for (const ra of remoteAccounts) {
      if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
      const la = localAccountMap.get(ra.id);
      if (ra.deleted_at && !la) continue;
      const remoteNewer =
        !la ||
        (la.syncStatus === 'synced'
          ? compareIsoTimestamps(ra.updated_at, la.updatedAt) > 0
          : compareIsoTimestamps(ra.updated_at, la.updatedAt) > 0);
      if (remoteNewer) {
        await db.accounts.put({
          id: ra.id,
          name: ra.name,
          description: ra.description ?? '',
          isArchived: Boolean(ra.is_archived),
          archivedAt: ra.archived_at ?? null,
          createdAt: ra.created_at,
          updatedAt: ra.updated_at,
          deletedAt: ra.deleted_at ?? null,
          syncStatus: 'synced',
        });
      }
    }

    // 2. PUSH pending active local accounts in batched chunks (deduped by id)
    if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
    const refreshedAccounts = await db.accounts.toArray();
    if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
    const pendingAccountsMap = new Map<string, (typeof refreshedAccounts)[number]>();
    for (const acc of refreshedAccounts) {
      if (acc.deletedAt || acc.syncStatus === 'synced') continue;
      const prev = pendingAccountsMap.get(acc.id);
      if (!prev || compareIsoTimestamps(acc.updatedAt, prev.updatedAt) > 0) {
        pendingAccountsMap.set(acc.id, acc);
      }
    }
    const pendingAccountsToPush = Array.from(pendingAccountsMap.values());
    for (let i = 0; i < pendingAccountsToPush.length; i += 50) {
      const chunk = pendingAccountsToPush.slice(i, i + 50);
      const { data: accPushRows, error: accPushErr } =
        await awaitUpsertWithServerTimestamps(
          supabase.from('trading_accounts').upsert(
            chunk.map((acc) => ({
              id: acc.id,
              user_id: params.userId,
              name: clampText(acc.name.trim() || 'Live Account', DB_MAX_ACCOUNT_NAME_LEN),
              description: clampText(acc.description, DB_MAX_ACCOUNT_DESC_LEN),
              is_archived: acc.isArchived,
              archived_at: acc.archivedAt ?? null,
              created_at: acc.createdAt,
              updated_at: acc.updatedAt,
              deleted_at: null,
            })),
          ),
        );
      if (accPushErr) throw accPushErr;
      if (isStaleScope()) return cancelledSyncResult(health.r2Configured);

      const accServerTsById = buildServerTimestampMap(accPushRows);
      for (const acc of chunk) {
        if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
        const latest = await db.accounts.get(acc.id);
        if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
        if (latest && !latest.deletedAt && latest.updatedAt === acc.updatedAt) {
          const serverUpdatedAt = accServerTsById.get(acc.id);
          await db.accounts.update(acc.id, {
            syncStatus: 'synced',
            ...(serverUpdatedAt ? { updatedAt: serverUpdatedAt } : {}),
          });
        }
      }
    }

    const activeAccountIds = new Set(
      (await db.accounts.toArray())
        .filter((a) => !a.deletedAt)
        .map((a) => a.id),
    );
    if (isStaleScope()) return cancelledSyncResult(health.r2Configured);

    // 3. PULL remote trades (paginated) & resolve multi-device conflicts cleanly
    const remoteTrades = await fetchAllRows(
      supabase,
      'trades',
      'id',
      1000,
      params.userId,
    );
    if (
      !(await isAuthSessionMatching()) ||
      !(await isDbScopeActive()) ||
      hasForeignUserRows(remoteTrades)
    ) {
      return cancelledSyncResult(health.r2Configured);
    }
    const remoteTradeByUuid = new Map<string, Record<string, unknown>>();
    remoteTrades.forEach((rt) => remoteTradeByUuid.set(String(rt.id), rt));

    const remoteTradeIds = new Set(remoteTrades.map((rt) => String(rt.id)));

    await db.transaction(
      'rw',
      db.trades,
      db.attachments,
      db.appMeta,
      async () => {
        if (!(await isDbScopeActive())) return;
      const freshTrades = await db.trades.toArray();
      const freshTradeByUuid = new Map<string, Trade>();
      freshTrades.forEach((t) => {
        if (t.uuid && !freshTradeByUuid.has(t.uuid)) {
          freshTradeByUuid.set(t.uuid, t);
        }
      });

      for (const lt of freshTrades) {
        if (isStaleScope()) return;
        if (lt.uuid && !remoteTradeIds.has(lt.uuid) && lt.syncStatus === 'synced') {
          await db.attachments.where('tradeUuid').equals(lt.uuid).delete();
          if (lt.id !== undefined) {
            await db.trades.delete(lt.id);
          }
        }
      }

      for (const rt of remoteTrades) {
        if (isStaleScope()) return;
        const rtUuid = String(rt.id);
        const lt = freshTradeByUuid.get(rtUuid);
        if (rt.deleted_at && !lt) continue;
        const remoteVer = Number(rt.version ?? 1);
        const localVer = Number(lt?.version ?? 1);
        const cmpUpdated = compareIsoTimestamps(rt.updated_at, lt?.updatedAt);
        const remoteNewer =
          !lt ||
          (lt.syncStatus === 'synced'
            ? remoteVer > localVer || cmpUpdated > 0
            : cmpUpdated > 0 || (cmpUpdated === 0 && remoteVer > localVer));

        if (remoteNewer) {
          const merged = toLocalTradeFromRemote(rt, lt);
          if (lt?.id !== undefined) {
            await db.trades.put({ ...merged, id: lt.id });
          } else {
            const newId = await db.trades.add(merged);
            freshTradeByUuid.set(rtUuid, { ...merged, id: newId });
          }
        }
      }
    });
    if (!(await isDbScopeActive())) return cancelledSyncResult(health.r2Configured);

    // 4. PUSH pending active local trades in batched chunks with optimistic concurrency
    const latestTrades = await db.trades.toArray();
    if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
    const preparedTradesToPush: Array<{
      id?: number;
      pushedUpdatedAt?: string;
      payload: Record<string, unknown>;
    }> = [];

    for (const rawTrade of latestTrades) {
      if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
      if (rawTrade.deletedAt) continue;
      if (rawTrade.syncStatus !== 'synced' && rawTrade.uuid) {
        const tradeUuid = rawTrade.uuid;
        let t = rawTrade;
        const scope = reconcileOrphanedAccountRef(rawTrade, activeAccountIds);
        if (scope.rehomed) {
          t = {
            ...rawTrade,
            mode: 'rr',
            accountId: null,
            importFingerprint: computeTradeFingerprint({
              ...rawTrade,
              mode: 'rr',
              accountId: null,
            }),
          };
          if (t.id !== undefined) {
            await db.trades.update(t.id, {
              mode: 'rr',
              accountId: null,
              importFingerprint: t.importFingerprint,
            });
          }
        }
        const remoteMatch = remoteTradeByUuid.get(tradeUuid);
        const remoteVer = Number(remoteMatch?.version ?? 0);
        if (remoteMatch && Number(t.version ?? 1) <= remoteVer) {
          t = { ...t, version: remoteVer + 1 };
          if (t.id !== undefined) {
            await db.trades.update(t.id, { version: t.version });
          }
        }

        preparedTradesToPush.push({
          id: t.id,
          pushedUpdatedAt: t.updatedAt,
          payload: toRemoteTrade(
            t,
            params.userId,
            nowIso,
            computeTradeFingerprint,
            null,
          ),
        });
      }
    }

    const preparedTradesMap = new Map<
      string,
      {
        id?: number;
        pushedUpdatedAt?: string;
        payload: Record<string, unknown>;
      }
    >();
    for (const item of preparedTradesToPush) {
      const uuidKey = String(item.payload.id);
      const prev = preparedTradesMap.get(uuidKey);
      if (
        !prev ||
        compareIsoTimestamps(item.pushedUpdatedAt, prev.pushedUpdatedAt) > 0
      ) {
        preparedTradesMap.set(uuidKey, item);
      }
    }
    const dedupedTradesToPush = Array.from(preparedTradesMap.values());

    for (let i = 0; i < dedupedTradesToPush.length; i += 50) {
      const chunk = dedupedTradesToPush.slice(i, i + 50);
      const { data: pushTradeRows, error: pushTradeErr } =
        await awaitUpsertWithServerTimestamps(
          supabase.from('trades').upsert(chunk.map((item) => item.payload)),
        );
      if (pushTradeErr) throw pushTradeErr;
      if (isStaleScope()) return cancelledSyncResult(health.r2Configured);

      const tradeServerTsByUuid = buildServerTimestampMap(pushTradeRows);
      for (const item of chunk) {
        if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
        if (item.id === undefined) continue;
        const latest = await db.trades.get(item.id);
        if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
        if (
          latest &&
          !latest.deletedAt &&
          latest.updatedAt === item.pushedUpdatedAt
        ) {
          const serverUpdatedAt = tradeServerTsByUuid.get(
            String(item.payload.id),
          );
          await db.trades.update(item.id, {
            syncStatus: 'synced',
            ...(serverUpdatedAt ? { updatedAt: serverUpdatedAt } : {}),
          });
        }
      }
    }

    const postPushTrades = await db.trades.toArray();
    if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
    const postPushTradeByUuid = new Map<string, Trade>();
    const deletedTradeUuids = new Set<string>();
    for (const t of postPushTrades) {
      if (t.uuid) {
        postPushTradeByUuid.set(t.uuid, t);
        if (t.deletedAt) deletedTradeUuids.add(t.uuid);
      }
    }
    for (const rt of remoteTrades) {
      const localMatch = postPushTradeByUuid.get(rt.id);
      if (rt.deleted_at && (!localMatch || Boolean(localMatch.deletedAt))) {
        deletedTradeUuids.add(rt.id);
      }
    }

    // 5. PULL remote attachment metadata (paginated)
    const remoteAtts = await fetchAllRows<RemoteAttachmentRowLike>(
      supabase,
      'trade_attachments',
      'id',
      1000,
      params.userId,
    );
    if (
      !(await isAuthSessionMatching()) ||
      !(await isDbScopeActive()) ||
      hasForeignUserRows(remoteAtts as unknown as Array<Record<string, unknown>>)
    ) {
      return cancelledSyncResult(health.r2Configured);
    }

    const localAtts = await db.attachments.toArray();
    if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
    const localAttMap = new Map(localAtts.map((a) => [a.id, a]));
    const remoteAttIds = new Set(remoteAtts.map((ra) => String(ra.id)));
    const remoteActiveSlotMap = new Map<string, RemoteAttachmentRowLike>();
    for (const ra of remoteAtts) {
      if (!ra.deleted_at) {
        remoteActiveSlotMap.set(`${ra.trade_id}:${ra.slot}`, ra);
      }
    }

    for (const la of localAtts) {
      if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
      if (!remoteAttIds.has(la.id) && la.uploadStatus === 'uploaded' && !la.deletedAt) {
        await db.attachments.delete(la.id);
      }
    }

    for (const ra of remoteAtts) {
      if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
      const la = localAttMap.get(ra.id);
      if (ra.deleted_at && !la) continue;
      if (!la || compareIsoTimestamps(ra.updated_at, la.updatedAt) > 0) {
        if (ra.source_type === 'r2' && ra.r2_key) {
          invalidateR2ReadUrl(ra.r2_key);
        }
        const keepLocalPreview =
          ra.source_type === 'r2' &&
          Boolean(la?.localDataUrl) &&
          ((la?.r2Key && la.r2Key === ra.r2_key) ||
            (la?.sha256 && la.sha256 === ra.sha256));
        const prevReplacedKey =
          la?.r2Key && la.r2Key !== ra.r2_key
            ? la.r2Key
            : la?.replacedR2Key ?? null;
        if (
          la?.r2Key &&
          la.r2Key !== ra.r2_key &&
          la.replacedR2Key &&
          la.replacedR2Key !== ra.r2_key &&
          la.replacedR2Key !== la.r2Key
        ) {
          await deleteR2Objects([la.replacedR2Key]);
          if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
        }
        await db.attachments.put({
          id: ra.id,
          tradeUuid: ra.trade_id,
          slot: ra.slot as AttachmentSlot,
          sortOrder: Number(ra.sort_order ?? 0),
          label: ra.label ?? slotLabel(ra.slot as AttachmentSlot),
          sourceType: ra.source_type as TradeAttachment['sourceType'],
          r2Key: ra.r2_key ?? null,
          replacedR2Key: prevReplacedKey,
          externalUrl: ra.external_url ?? null,
          localDataUrl: keepLocalPreview ? la?.localDataUrl ?? null : null,
          mimeType: ra.mime_type ?? undefined,
          byteSize: ra.byte_size ?? undefined,
          sha256: ra.sha256 ?? undefined,
          uploadStatus: 'uploaded',
          updatedAt: ra.updated_at,
          deletedAt: ra.deleted_at ?? null,
        });
      }
    }

    // 6. PUSH pending active attachments & collect replaced R2 keys for batch cleanup
    let pendingAttachmentsRemaining = 0;
    let attachmentOpError: string | null = null;
    const replacedKeysToClean = new Map<string, string[]>(); // r2Key -> attachmentIds referencing it

    const trackReplacedKey = (r2Key: string | null | undefined, attId: string) => {
      if (!r2Key) return;
      const list = replacedKeysToClean.get(r2Key) ?? [];
      if (attId) list.push(attId);
      replacedKeysToClean.set(r2Key, list);
    };

    const handleOrphanR2Key = async (
      orphanKey: string | null | undefined,
      tradeUuid: string,
      slot: AttachmentSlot,
    ) => {
      if (!isOwnedR2Key(orphanKey, params.userId)) return;
      if (!health.r2Configured) {
        pendingAttachmentsRemaining += 1;
      }
      await db.attachments.put({
        id: generateUuid(),
        tradeUuid,
        slot,
        sortOrder: 99,
        label: 'Orphan cleanup',
        sourceType: 'r2',
        r2Key: orphanKey,
        replacedR2Key: null,
        externalUrl: null,
        localDataUrl: null,
        uploadStatus: 'pending',
        updatedAt: nowIso,
        deletedAt: nowIso,
      });
    };

    const allAtts = await db.attachments.toArray();
    for (const att of allAtts) {
      if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
      if (att.deletedAt || deletedTradeUuids.has(att.tradeUuid)) continue;

      if (!postPushTradeByUuid.has(att.tradeUuid) && !remoteTradeByUuid.has(att.tradeUuid)) {
        const freshParent = await db.trades.where('uuid').equals(att.tradeUuid).first();
        if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
        if (!freshParent || freshParent.deletedAt) {
          await db.attachments.update(att.id, {
            deletedAt: nowIso,
            updatedAt: nowIso,
          });
          continue;
        }
      }

      if (att.uploadStatus === 'uploaded') {
        const prunePatch: Partial<TradeAttachment> = {};
        if (att.replacedR2Key && att.replacedR2Key !== att.r2Key && health.r2Configured) {
          trackReplacedKey(att.replacedR2Key, att.id);
        }
        if (att.sourceType === 'r2' && att.r2Key && att.localDataUrl) {
          prunePatch.localDataUrl = null;
        }
        if (Object.keys(prunePatch).length > 0) {
          await db.attachments.update(att.id, prunePatch);
        }
        continue;
      }

      // Resolve any (tradeUuid, slot) UUID collision against remote active attachments
      const slotDecision = reconcileAttachmentSlotConflict(
        att,
        remoteActiveSlotMap.get(`${att.tradeUuid}:${att.slot}`),
      );
      if (slotDecision.action === 'adopt_remote') {
        for (const orphanKey of slotDecision.orphanR2Keys) {
          await handleOrphanR2Key(orphanKey, att.tradeUuid, att.slot);
          if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
        }
        const ra = slotDecision.remote;
        if (slotDecision.deleteLocalId) {
          await db.attachments.delete(slotDecision.deleteLocalId);
          if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
        }
        await db.attachments.put({
          id: ra.id,
          tradeUuid: ra.trade_id,
          slot: ra.slot as AttachmentSlot,
          sortOrder: Number(ra.sort_order ?? 0),
          label: ra.label ?? slotLabel(ra.slot as AttachmentSlot),
          sourceType: ra.source_type as TradeAttachment['sourceType'],
          r2Key: ra.r2_key ?? null,
          replacedR2Key: null,
          externalUrl: ra.external_url ?? null,
          localDataUrl: null,
          mimeType: ra.mime_type ?? undefined,
          byteSize: ra.byte_size ?? undefined,
          sha256: ra.sha256 ?? undefined,
          uploadStatus: 'uploaded',
          updatedAt: ra.updated_at,
          deletedAt: ra.deleted_at ?? null,
        });
        continue;
      }

      for (const extraOrphanKey of slotDecision.extraOrphanR2Keys) {
        await handleOrphanR2Key(extraOrphanKey, att.tradeUuid, att.slot);
        if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
      }

      let activeAtt = att;
      if (slotDecision.targetId !== att.id) {
        await db.attachments.delete(att.id);
        if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
        activeAtt = {
          ...att,
          id: slotDecision.targetId,
          replacedR2Key: slotDecision.replacedR2Key,
        };
        await db.attachments.put(activeAtt);
        if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
      } else if (slotDecision.replacedR2Key !== (att.replacedR2Key ?? null)) {
        activeAtt = {
          ...att,
          replacedR2Key: slotDecision.replacedR2Key,
        };
        await db.attachments.update(att.id, {
          replacedR2Key: slotDecision.replacedR2Key,
        });
        if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
      }

      if (activeAtt.sourceType === 'external_url' && activeAtt.externalUrl) {
        if (!isSafeHttpUrl(activeAtt.externalUrl)) {
          await db.attachments.update(activeAtt.id, {
            deletedAt: nowIso,
            updatedAt: nowIso,
            uploadStatus: 'uploaded',
          });
          continue;
        }
        const cleanExternalUrl = activeAtt.externalUrl.trim();
        const { data: extRows, error: extErr } =
          await awaitUpsertWithServerTimestamps(
            supabase.from('trade_attachments').upsert({
              id: activeAtt.id,
              user_id: params.userId,
              trade_id: activeAtt.tradeUuid,
              slot: activeAtt.slot,
              sort_order: activeAtt.sortOrder,
              label: clampText(activeAtt.label, DB_MAX_LABEL_LEN),
              source_type: 'external_url',
              r2_key: null,
              external_url: cleanExternalUrl,
              updated_at: activeAtt.updatedAt,
              deleted_at: null,
            }),
          );
        if (extErr) {
          if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
          pendingAttachmentsRemaining += 1;
          attachmentOpError =
            attachmentOpError ?? extractErrorMessage(extErr, 'Attachment sync failed.');
          const latestErrAtt = await db.attachments.get(activeAtt.id);
          if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
          if (
            latestErrAtt &&
            !latestErrAtt.deletedAt &&
            latestErrAtt.updatedAt === activeAtt.updatedAt
          ) {
            await db.attachments.update(activeAtt.id, { uploadStatus: 'failed' });
          }
        } else {
          if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
          if (activeAtt.replacedR2Key && health.r2Configured) {
            trackReplacedKey(activeAtt.replacedR2Key, activeAtt.id);
          }
          const latestAtt = await db.attachments.get(activeAtt.id);
          if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
          if (
            latestAtt &&
            !latestAtt.deletedAt &&
            latestAtt.updatedAt === activeAtt.updatedAt
          ) {
            const serverUpdatedAt = buildServerTimestampMap(extRows).get(
              activeAtt.id,
            );
            await db.attachments.update(activeAtt.id, {
              uploadStatus: 'uploaded',
              ...(serverUpdatedAt ? { updatedAt: serverUpdatedAt } : {}),
            });
          }
        }
      } else if (
        activeAtt.sourceType === 'r2' &&
        activeAtt.r2Key &&
        isOwnedR2Key(activeAtt.r2Key, params.userId)
      ) {
        // R2 object already uploaded (e.g. metadata upsert failed earlier) -> retry metadata upsert without re-uploading binary
        const { data: metaRows, error: metaErr } =
          await awaitUpsertWithServerTimestamps(
            supabase.from('trade_attachments').upsert({
              id: activeAtt.id,
              user_id: params.userId,
              trade_id: activeAtt.tradeUuid,
              slot: activeAtt.slot,
              sort_order: activeAtt.sortOrder,
              label: clampText(activeAtt.label, DB_MAX_LABEL_LEN),
              source_type: 'r2',
              r2_key: activeAtt.r2Key,
              external_url: null,
              mime_type: activeAtt.mimeType ?? null,
              byte_size: activeAtt.byteSize ?? null,
              sha256: activeAtt.sha256 ?? null,
              updated_at: activeAtt.updatedAt,
              deleted_at: null,
            }),
          );
        if (metaErr) {
          if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
          pendingAttachmentsRemaining += 1;
          attachmentOpError =
            attachmentOpError ?? extractErrorMessage(metaErr, 'Attachment metadata sync failed.');
          const latestErrAtt = await db.attachments.get(activeAtt.id);
          if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
          if (
            latestErrAtt &&
            !latestErrAtt.deletedAt &&
            latestErrAtt.updatedAt === activeAtt.updatedAt
          ) {
            await db.attachments.update(activeAtt.id, { uploadStatus: 'failed' });
          }
        } else {
          if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
          if (
            activeAtt.replacedR2Key &&
            activeAtt.replacedR2Key !== activeAtt.r2Key &&
            health.r2Configured
          ) {
            trackReplacedKey(activeAtt.replacedR2Key, activeAtt.id);
          }
          const latestAtt = await db.attachments.get(activeAtt.id);
          if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
          if (
            latestAtt &&
            !latestAtt.deletedAt &&
            latestAtt.updatedAt === activeAtt.updatedAt
          ) {
            const serverUpdatedAt = buildServerTimestampMap(metaRows).get(
              activeAtt.id,
            );
            await db.attachments.update(activeAtt.id, {
              localDataUrl: null,
              uploadStatus: 'uploaded',
              ...(serverUpdatedAt ? { updatedAt: serverUpdatedAt } : {}),
            });
          }
        }
      } else if (activeAtt.localDataUrl) {
        if (!health.r2Configured) {
          pendingAttachmentsRemaining += 1;
          continue;
        }
        try {
          const blob = dataUrlToBlob(activeAtt.localDataUrl);
          const hash = await sha256Hex(blob);
          const sessionDup = sessionUploadedByHash.get(hash);
          const existingLocalDup = !sessionDup
            ? localAtts.find(
                (a) =>
                  !a.deletedAt &&
                  a.id !== activeAtt.id &&
                  a.sourceType === 'r2' &&
                  a.r2Key &&
                  a.sha256 === hash &&
                  isOwnedR2Key(a.r2Key, params.userId),
              )
            : undefined;
          const existingRemoteDup =
            !sessionDup && !existingLocalDup
              ? remoteAtts.find(
                  (ra) =>
                    !ra.deleted_at &&
                    ra.id !== activeAtt.id &&
                    ra.source_type === 'r2' &&
                    ra.r2_key &&
                    ra.sha256 === hash &&
                    isOwnedR2Key(ra.r2_key, params.userId),
                )
              : undefined;
          const dupKey =
            sessionDup?.r2Key ??
            existingLocalDup?.r2Key ??
            existingRemoteDup?.r2_key;

          const uploaded = dupKey
            ? {
                r2Key: dupKey,
                mimeType:
                  sessionDup?.mimeType ??
                  existingLocalDup?.mimeType ??
                  existingRemoteDup?.mime_type ??
                  (blob.type || 'image/webp'),
                byteSize:
                  sessionDup?.byteSize ??
                  existingLocalDup?.byteSize ??
                  existingRemoteDup?.byte_size ??
                  blob.size,
                sha256: hash,
              }
            : await uploadDataUrlToR2({
                tradeId: activeAtt.tradeUuid,
                slot: activeAtt.slot,
                attachmentId: activeAtt.id,
                dataUrl: activeAtt.localDataUrl,
              });
          if (isStaleScope()) return cancelledSyncResult(health.r2Configured);

          // Immediately persist r2Key locally before metadata upsert so R2 blob is never orphaned on failure
          const latestBeforeMeta = await db.attachments.get(activeAtt.id);
          if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
          if (
            !latestBeforeMeta ||
            latestBeforeMeta.deletedAt ||
            latestBeforeMeta.updatedAt !== activeAtt.updatedAt
          ) {
            // Attachment was edited or deleted concurrently during upload -> clean up orphaned upload
            if (!dupKey) {
              await deleteR2Objects([uploaded.r2Key]);
            }
            if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
            continue;
          }

          await db.attachments.update(activeAtt.id, {
            sourceType: 'r2',
            r2Key: uploaded.r2Key,
            mimeType: uploaded.mimeType,
            byteSize: uploaded.byteSize,
            sha256: uploaded.sha256,
            uploadStatus: 'uploading',
          });

          const { data: uploadedMetaRows, error: metaErr } =
            await awaitUpsertWithServerTimestamps(
              supabase.from('trade_attachments').upsert({
                id: activeAtt.id,
                user_id: params.userId,
                trade_id: activeAtt.tradeUuid,
                slot: activeAtt.slot,
                sort_order: activeAtt.sortOrder,
                label: clampText(activeAtt.label, DB_MAX_LABEL_LEN),
                source_type: 'r2',
                r2_key: uploaded.r2Key,
                external_url: null,
                mime_type: uploaded.mimeType,
                byte_size: uploaded.byteSize,
                sha256: uploaded.sha256,
                updated_at: activeAtt.updatedAt,
                deleted_at: null,
              }),
            );
          if (metaErr) throw metaErr;
          if (!dupKey) {
            sessionUploadedByHash.set(hash, {
              r2Key: uploaded.r2Key,
              mimeType: uploaded.mimeType,
              byteSize: uploaded.byteSize,
            });
          }
          if (isStaleScope()) return cancelledSyncResult(health.r2Configured);

          if (
            activeAtt.replacedR2Key &&
            activeAtt.replacedR2Key !== uploaded.r2Key &&
            health.r2Configured
          ) {
            trackReplacedKey(activeAtt.replacedR2Key, activeAtt.id);
          }

          const latestAfterMeta = await db.attachments.get(activeAtt.id);
          if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
          if (
            latestAfterMeta &&
            !latestAfterMeta.deletedAt &&
            latestAfterMeta.updatedAt === activeAtt.updatedAt
          ) {
            const serverUpdatedAt = buildServerTimestampMap(
              uploadedMetaRows,
            ).get(activeAtt.id);
            await db.attachments.update(activeAtt.id, {
              sourceType: 'r2',
              r2Key: uploaded.r2Key,
              localDataUrl: null,
              mimeType: uploaded.mimeType,
              byteSize: uploaded.byteSize,
              sha256: uploaded.sha256,
              uploadStatus: 'uploaded',
              updatedAt: serverUpdatedAt ?? activeAtt.updatedAt,
            });
          }
        } catch (err) {
          if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
          pendingAttachmentsRemaining += 1;
          attachmentOpError =
            attachmentOpError ?? extractErrorMessage(err, 'Screenshot upload failed.');
          const latestErrAtt = await db.attachments.get(activeAtt.id);
          if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
          if (
            latestErrAtt &&
            !latestErrAtt.deletedAt &&
            latestErrAtt.updatedAt === activeAtt.updatedAt
          ) {
            await db.attachments.update(activeAtt.id, { uploadStatus: 'failed' });
          }
        }
      } else if (
        activeAtt.sourceType === 'r2' &&
        activeAtt.r2Key &&
        !isOwnedR2Key(activeAtt.r2Key, params.userId)
      ) {
        // Drop unowned cross-account R2 refs without local image bytes so they don't wedge future syncs
        await db.attachments.delete(activeAtt.id);
      }
    }

    // Batch-delete replaced R2 keys (clearing non-owned or still-referenced keys locally without calling R2 delete)
    if (replacedKeysToClean.size > 0) {
      const latestAttsBeforeClean = await db.attachments.toArray();
      if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
      const latestTradesBeforeClean = await db.trades.toArray();
      if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
      const replacedAttIds = new Set<string>();
      for (const attIds of replacedKeysToClean.values()) {
        for (const id of attIds) replacedAttIds.add(id);
      }
      const deletedAttIdSet = new Set(
        latestAttsBeforeClean.filter((a) => a.deletedAt).map((a) => a.id),
      );
      const stillReferencedKeys = new Set<string>();
      for (const att of latestAttsBeforeClean) {
        if (
          !att.deletedAt &&
          !deletedTradeUuids.has(att.tradeUuid) &&
          att.sourceType === 'r2' &&
          att.r2Key
        ) {
          stillReferencedKeys.add(att.r2Key);
        }
      }
      for (const ra of remoteAtts) {
        if (
          !ra.deleted_at &&
          !deletedTradeUuids.has(ra.trade_id) &&
          !replacedAttIds.has(ra.id) &&
          !deletedAttIdSet.has(ra.id) &&
          ra.source_type === 'r2' &&
          ra.r2_key
        ) {
          stillReferencedKeys.add(ra.r2_key);
        }
      }
      for (const lt of latestTradesBeforeClean) {
        if (lt.deletedAt) continue;
        for (const chartVal of [lt.m15Chart, ...(lt.m1Charts ?? [])]) {
          const trimmedChart = chartVal.trim();
          if (trimmedChart.startsWith('r2://')) {
            stillReferencedKeys.add(trimmedChart.slice(5));
          }
        }
      }

      const skipR2DeleteKeys = Array.from(replacedKeysToClean.keys()).filter(
        (k) => !isOwnedR2Key(k, params.userId) || stillReferencedKeys.has(k),
      );
      for (const key of skipR2DeleteKeys) {
        if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
        const attIds = replacedKeysToClean.get(key) ?? [];
        for (const attId of attIds) {
          if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
          const cur = await db.attachments.get(attId);
          if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
          if (cur && cur.replacedR2Key === key) {
            await db.attachments.update(attId, { replacedR2Key: null });
          }
        }
      }
      if (health.r2Configured) {
        const keysArr = Array.from(replacedKeysToClean.keys()).filter(
          (k) => isOwnedR2Key(k, params.userId) && !stillReferencedKeys.has(k),
        );
        if (keysArr.length > 0) {
          const removed = await deleteR2Objects(keysArr);
          if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
          for (const key of removed) {
            if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
            const attIds = replacedKeysToClean.get(key) ?? [];
            for (const attId of attIds) {
              if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
              const cur = await db.attachments.get(attId);
              if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
              if (cur && cur.replacedR2Key === key) {
                await db.attachments.update(attId, { replacedR2Key: null });
              }
            }
          }
          if (removed.size < keysArr.length) {
            attachmentOpError =
              attachmentOpError ??
              'Some replaced R2 screenshots could not be cleaned up yet.';
          }
        }
      }
    }

    // Prune inline DataURLs and synced external URLs from db.trades once db.attachments is uploaded
    if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
    const postUploadAtts = await db.attachments.toArray();
    if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
    const uploadedSlotMap = new Map<string, TradeAttachment>();
    const activeSlotMap = new Map<string, TradeAttachment>();
    for (const att of postUploadAtts) {
      if (!att.deletedAt) {
        activeSlotMap.set(`${att.tradeUuid}:${att.slot}`, att);
        if (att.uploadStatus === 'uploaded') {
          uploadedSlotMap.set(`${att.tradeUuid}:${att.slot}`, att);
        }
      }
    }
    const tradesToPrune = await db.trades.toArray();
    for (const t of tradesToPrune) {
      if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
      if (t.deletedAt || !t.uuid || t.id === undefined) continue;
      let changed = false;
      const shouldPruneVal = (val: string, slot: AttachmentSlot): boolean => {
        const trimmed = val.trim();
        if (!trimmed) return false;
        const att = uploadedSlotMap.get(`${t.uuid}:${slot}`);
        if (!att) {
          // If a synced trade won remotely and has no active local attachment in this slot, clear leftover base64
          return (
            t.syncStatus === 'synced' &&
            !activeSlotMap.has(`${t.uuid}:${slot}`) &&
            isBase64DataImage(trimmed)
          );
        }
        if (att.sourceType === 'r2' && att.r2Key) {
          return (
            isBase64DataImage(trimmed) ||
            trimmed.startsWith('r2://') ||
            isR2SignedUrl(trimmed)
          );
        }
        if (att.sourceType === 'external_url' && att.externalUrl) {
          return trimmed === att.externalUrl;
        }
        return false;
      };

      let nextM15 = t.m15Chart;
      if (shouldPruneVal(nextM15, 'm15')) {
        nextM15 = '';
        changed = true;
      }
      const nextM1 = [...(t.m1Charts ?? ['', '', '', '', ''])] as M1ChartsTuple;
      const m1Slots: AttachmentSlot[] = ['m1_0', 'm1_1', 'm1_2', 'm1_3', 'm1_4'];
      for (let idx = 0; idx < m1Slots.length; idx += 1) {
        if (shouldPruneVal(nextM1[idx] ?? '', m1Slots[idx])) {
          nextM1[idx] = '';
          changed = true;
        }
      }
      if (changed) {
        await db.trades.update(t.id, { m15Chart: nextM15, m1Charts: nextM1 });
      }
    }

    // 7. PULL & PUSH Scoped Daily Notes (mode + accountId + date_key)
    const remoteNotes = await fetchAllRows<RemoteNoteRowLike>(
      supabase,
      'daily_notes',
      'id',
      1000,
      params.userId,
    );
    if (
      !(await isAuthSessionMatching()) ||
      !(await isDbScopeActive()) ||
      hasForeignUserRows(remoteNotes as unknown as Array<Record<string, unknown>>)
    ) {
      return cancelledSyncResult(health.r2Configured);
    }

    const localNotes = await db.scopedDailyNotes.toArray();
    if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
    const localNoteByKey = new Map(localNotes.map((n) => [n.key, n]));
    const remoteNoteIds = new Set(remoteNotes.map((rn) => String(rn.id)));
    const remoteNoteByScopeKey = new Map<string, RemoteNoteRowLike>();

    for (const ln of localNotes) {
      if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
      if (ln.syncStatus === 'synced' && ln.uuid && !remoteNoteIds.has(ln.uuid)) {
        await db.scopedDailyNotes.delete(ln.key);
        localNoteByKey.delete(ln.key);
      }
    }

    for (const rn of remoteNotes) {
      if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
      const rMode: OperatingMode =
        rn.mode === 'live_account' && rn.account_id ? 'live_account' : 'rr';
      const rAccId = rMode === 'live_account' ? rn.account_id ?? null : null;
      const scopeKey = buildDailyNoteScopeKey(rMode, rAccId, rn.date_key);
      remoteNoteByScopeKey.set(scopeKey, rn);
      const ln = localNoteByKey.get(scopeKey);
      if (rn.deleted_at && !ln) continue;
      if (!ln || compareIsoTimestamps(rn.updated_at, ln.updatedAt) > 0) {
        await db.scopedDailyNotes.put({
          key: scopeKey,
          date: rn.date_key,
          uuid: rn.id,
          mode: rMode,
          accountId: rAccId,
          mood: (rn.mood as DailyNoteMood | null) ?? undefined,
          note: rn.note ?? '',
          updatedAt: rn.updated_at,
          deletedAt: rn.deleted_at ?? null,
          syncStatus: 'synced',
        });
      }
    }

    const latestNotes = await db.scopedDailyNotes.toArray();
    const latestNoteByKey = new Map(latestNotes.map((n) => [n.key, n]));
    for (const rawNote of latestNotes) {
      if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
      if (latestNoteByKey.get(rawNote.key) !== rawNote) continue;
      if (rawNote.deletedAt) continue;
      if (rawNote.syncStatus !== 'synced') {
        let note = rawNote;
        const scope = reconcileOrphanedAccountRef(rawNote, activeAccountIds);
        if (scope.rehomed) {
          const rrKey = buildDailyNoteScopeKey('rr', null, rawNote.date);
          const existingRrNote = latestNoteByKey.get(rrKey);
          await db.scopedDailyNotes.delete(rawNote.key);
          if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
          if (
            existingRrNote &&
            !existingRrNote.deletedAt &&
            compareIsoTimestamps(existingRrNote.updatedAt, rawNote.updatedAt) >=
              0
          ) {
            continue;
          }
          note = {
            ...rawNote,
            key: rrKey,
            mode: 'rr',
            accountId: null,
          };
          await db.scopedDailyNotes.put(note);
          if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
          latestNoteByKey.set(rrKey, note);
        }
        const decision = reconcileDailyNotePush(
          note,
          remoteNoteByScopeKey.get(note.key),
          generateUuid(),
        );
        if (decision.action === 'adopt_remote') {
          const rn = decision.remote;
          const rMode: OperatingMode =
            rn.mode === 'live_account' && rn.account_id ? 'live_account' : 'rr';
          const rAccId = rMode === 'live_account' ? rn.account_id ?? null : null;
          await db.scopedDailyNotes.put({
            key: buildDailyNoteScopeKey(rMode, rAccId, rn.date_key),
            date: rn.date_key,
            uuid: rn.id,
            mode: rMode,
            accountId: rAccId,
            mood: (rn.mood as DailyNoteMood | null) ?? undefined,
            note: rn.note ?? '',
            updatedAt: rn.updated_at,
            deletedAt: rn.deleted_at ?? null,
            syncStatus: 'synced',
          });
          continue;
        }

        let noteUuid = decision.targetUuid;
        const noteMode: OperatingMode =
          note.mode === 'live_account' && note.accountId
            ? 'live_account'
            : 'rr';
        const noteAccId =
          noteMode === 'live_account' ? note.accountId ?? null : null;
        const normalizedDateKey = clampText(
          note.date.trim() || nowIso.slice(0, 10),
          DB_MAX_DATE_KEY_LEN,
        );
        const buildPayload = (id: string) => ({
          id,
          user_id: params.userId,
          date_key: normalizedDateKey,
          mode: noteMode,
          account_id: noteAccId,
          mood: note.mood ?? null,
          note: clampText(note.note, DB_MAX_NOTE_LEN),
          updated_at: note.updatedAt,
          deleted_at: null,
        });

        let { data: notePushRows, error: notePushErr } =
          await awaitUpsertWithServerTimestamps(
            supabase
              .from('daily_notes')
              .upsert(buildPayload(noteUuid), { onConflict: 'id' }),
          );

        if (
          notePushErr &&
          (notePushErr as { code?: string }).code === '23505'
        ) {
          let conflictQuery = supabase
            .from('daily_notes')
            .select('id, date_key, mode, account_id, mood, note, updated_at, deleted_at')
            .eq('user_id', params.userId)
            .eq('mode', noteMode)
            .eq('date_key', normalizedDateKey);
          conflictQuery = noteAccId
            ? conflictQuery.eq('account_id', noteAccId)
            : conflictQuery.is('account_id', null);
          const { data: conflictRow } = await conflictQuery.maybeSingle();
          if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
          if (conflictRow?.id) {
            const remoteConflict = conflictRow as unknown as RemoteNoteRowLike;
            if (
              remoteConflict.updated_at &&
              compareIsoTimestamps(remoteConflict.updated_at, note.updatedAt) > 0
            ) {
              const rMode: OperatingMode =
                remoteConflict.mode === 'live_account' && remoteConflict.account_id
                  ? 'live_account'
                  : 'rr';
              const rAccId =
                rMode === 'live_account' ? remoteConflict.account_id ?? null : null;
              const adoptedScopeKey = buildDailyNoteScopeKey(
                rMode,
                rAccId,
                remoteConflict.date_key,
              );
              await db.scopedDailyNotes.put({
                key: adoptedScopeKey,
                date: remoteConflict.date_key,
                uuid: remoteConflict.id,
                mode: rMode,
                accountId: rAccId,
                mood: (remoteConflict.mood as DailyNoteMood | null) ?? undefined,
                note: remoteConflict.note ?? '',
                updatedAt: remoteConflict.updated_at,
                deletedAt: remoteConflict.deleted_at ?? null,
                syncStatus: 'synced',
              });
              remoteNoteByScopeKey.set(adoptedScopeKey, remoteConflict);
              continue;
            }
            noteUuid = String(conflictRow.id);
            const retry = await awaitUpsertWithServerTimestamps(
              supabase
                .from('daily_notes')
                .upsert(buildPayload(noteUuid), { onConflict: 'id' }),
            );
            notePushRows = retry.data;
            notePushErr = retry.error;
          }
        }

        if (notePushErr) throw notePushErr;
        if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
        const pushedNoteUpdatedAt =
          notePushRows?.[0]?.updated_at ?? note.updatedAt;
        remoteNoteByScopeKey.set(note.key, {
          id: noteUuid,
          date_key: normalizedDateKey,
          mode: noteMode,
          account_id: noteAccId,
          mood: note.mood ?? null,
          note: note.note,
          updated_at: pushedNoteUpdatedAt,
          deleted_at: null,
        });

        const latestNote = await db.scopedDailyNotes.get(note.key);
        if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
        if (
          latestNote &&
          !latestNote.deletedAt &&
          latestNote.updatedAt === note.updatedAt
        ) {
          const serverUpdatedAt = buildServerTimestampMap(notePushRows).get(
            noteUuid,
          );
          await db.scopedDailyNotes.update(note.key, {
            uuid: noteUuid,
            syncStatus: 'synced',
            ...(serverUpdatedAt ? { updatedAt: serverUpdatedAt } : {}),
          });
        }
      }
    }

    // 7.5. PURGE deleted/orphaned records (skipped when Undo delete guard window is active)
    let purgeError: string | null = null;
    if (params.shouldSkipPurge?.()) {
      params.onPurgeSkipped?.();
    } else {
      const currentTrades = await db.trades.toArray();
      if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
      const currentTradeByUuid = new Map<string, Trade>();
      const purgeDeletedTradeUuids = new Set<string>();
      for (const t of currentTrades) {
        if (t.uuid) {
          currentTradeByUuid.set(t.uuid, t);
          if (t.deletedAt) purgeDeletedTradeUuids.add(t.uuid);
        }
      }
      for (const rt of remoteTrades) {
        const localMatch = currentTradeByUuid.get(rt.id);
        if (rt.deleted_at && (!localMatch || Boolean(localMatch.deletedAt))) {
          purgeDeletedTradeUuids.add(rt.id);
        }
      }

      const currentAtts = await db.attachments.toArray();
      if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
      const currentAttMap = new Map(currentAtts.map((a) => [a.id, a]));
      const activeReferencedR2Keys = new Set<string>();
      for (const att of currentAtts) {
        if (
          !att.deletedAt &&
          !purgeDeletedTradeUuids.has(att.tradeUuid) &&
          att.sourceType === 'r2' &&
          att.r2Key
        ) {
          activeReferencedR2Keys.add(att.r2Key);
        }
      }
      for (const ra of remoteAtts ?? []) {
        const localMatch = currentAttMap.get(ra.id);
        if (
          localMatch?.deletedAt ||
          localMatch?.uploadStatus === 'uploaded' ||
          purgeDeletedTradeUuids.has(ra.trade_id)
        ) {
          continue;
        }
        if (!ra.deleted_at && ra.source_type === 'r2' && ra.r2_key) {
          activeReferencedR2Keys.add(ra.r2_key);
        }
      }
      for (const t of currentTrades) {
        if (t.deletedAt) continue;
        for (const chartVal of [t.m15Chart, ...(t.m1Charts ?? [])]) {
          const trimmedChart = chartVal.trim();
          if (trimmedChart.startsWith('r2://')) {
            activeReferencedR2Keys.add(trimmedChart.slice(5));
          }
        }
      }
      const attsToPurge = new Map<
        string,
        { id: string; tradeUuid: string; r2Keys: string[] }
      >();

      for (const att of currentAtts) {
        if (att.deletedAt || purgeDeletedTradeUuids.has(att.tradeUuid)) {
          const r2Keys: string[] = [];
          if (att.r2Key) r2Keys.push(att.r2Key);
          if (att.replacedR2Key && att.replacedR2Key !== att.r2Key) {
            r2Keys.push(att.replacedR2Key);
          }
          attsToPurge.set(att.id, {
            id: att.id,
            tradeUuid: att.tradeUuid,
            r2Keys,
          });
        }
      }

      for (const ra of remoteAtts ?? []) {
        const localMatch = currentAttMap.get(ra.id);
        if (
          localMatch &&
          !localMatch.deletedAt &&
          !purgeDeletedTradeUuids.has(localMatch.tradeUuid)
        ) {
          continue;
        }
        if (ra.deleted_at || purgeDeletedTradeUuids.has(ra.trade_id)) {
          const existingEntry = attsToPurge.get(ra.id);
          const r2Keys = existingEntry ? [...existingEntry.r2Keys] : [];
          if (ra.r2_key && !r2Keys.includes(ra.r2_key)) {
            r2Keys.push(ra.r2_key);
          }
          attsToPurge.set(ra.id, {
            id: ra.id,
            tradeUuid: ra.trade_id,
            r2Keys,
          });
        }
      }

      const purgeAbortedByGuard = () => {
        if (params.shouldSkipPurge?.()) {
          params.onPurgeSkipped?.();
          return true;
        }
        return false;
      };

      const r2KeysToDelete = Array.from(
        new Set(
          Array.from(attsToPurge.values())
            .flatMap((entry) => entry.r2Keys)
            .filter(
              (k) =>
                isOwnedR2Key(k, params.userId) &&
                !activeReferencedR2Keys.has(k),
            ),
        ),
      );
      let confirmedDeletedR2 = new Set<string>();
      let r2DeleteSkippedByGuard = false;
      if (r2KeysToDelete.length > 0 && health.r2Configured) {
        if (purgeAbortedByGuard()) {
          r2DeleteSkippedByGuard = true;
          pendingAttachmentsRemaining = Math.max(
            pendingAttachmentsRemaining,
            r2KeysToDelete.length,
          );
        } else {
          confirmedDeletedR2 = await deleteR2Objects(r2KeysToDelete);
        }
      }
      if (isStaleScope()) return cancelledSyncResult(health.r2Configured);

      const safeAttIds: string[] = [];
      const blockedTradeUuids = new Set<string>();
      const blockedAttEntries: Array<{
        id: string;
        tradeUuid: string;
        r2Keys: string[];
      }> = [];
      for (const entry of attsToPurge.values()) {
        const allKeysCleared = entry.r2Keys.every(
          (k) =>
            !isOwnedR2Key(k, params.userId) ||
            activeReferencedR2Keys.has(k) ||
            confirmedDeletedR2.has(k),
        );
        if (allKeysCleared) {
          safeAttIds.push(entry.id);
        } else {
          blockedTradeUuids.add(entry.tradeUuid);
          blockedAttEntries.push(entry);
          pendingAttachmentsRemaining += 1;
          if (health.r2Configured && !r2DeleteSkippedByGuard) {
            purgeError =
              purgeError ?? 'Some deleted R2 screenshots could not be purged yet.';
          }
        }
      }

      const deferBlockedAtts = (attIds: string[]) => {
        for (const id of attIds) {
          const entry = attsToPurge.get(id);
          if (entry) {
            blockedTradeUuids.add(entry.tradeUuid);
            blockedAttEntries.push(entry);
          }
        }
      };

      if (safeAttIds.length > 0 && !purgeAbortedByGuard()) {
        if (!(await isAuthSessionMatching())) {
          return cancelledSyncResult(health.r2Configured);
        }
        const attDelRes = await deleteRowsInChunksDetailed(
          supabase,
          'trade_attachments',
          'id',
          safeAttIds,
        );
        if (!(await isAuthSessionMatching())) {
          return cancelledSyncResult(health.r2Configured);
        }
        for (const attId of attDelRes.succeededIds) {
          if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
          const latest = await db.attachments.get(attId);
          if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
          if (!latest) continue;
          if (latest.deletedAt) {
            await db.attachments.delete(attId);
            continue;
          }
          const parentTrade = await db.trades
            .where('uuid')
            .equals(latest.tradeUuid)
            .first();
          if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
          if (!parentTrade || parentTrade.deletedAt) {
            await db.attachments.delete(attId);
          }
        }
        if (!attDelRes.ok) {
          deferBlockedAtts(attDelRes.failedIds);
          purgeError =
            purgeError ?? 'Failed to delete some cloud attachment rows.';
        }
      } else if (safeAttIds.length > 0) {
        deferBlockedAtts(safeAttIds);
      }

      const safeTradeUuids = Array.from(purgeDeletedTradeUuids).filter(
        (uuid) => !blockedTradeUuids.has(uuid),
      );
      const safeTradeUuidSet = new Set(safeTradeUuids);
      let tradesRemoteOk = true;
      if (safeTradeUuids.length > 0) {
        if (purgeAbortedByGuard()) {
          tradesRemoteOk = false;
        } else {
          if (!(await isAuthSessionMatching())) {
            return cancelledSyncResult(health.r2Configured);
          }
          tradesRemoteOk = await deleteRowsInChunks(
            supabase,
            'trades',
            'id',
            safeTradeUuids,
          );
          if (!(await isAuthSessionMatching())) {
            return cancelledSyncResult(health.r2Configured);
          }
          if (tradesRemoteOk) {
            for (const uuid of safeTradeUuids) {
              if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
              const matches = await db.trades.where('uuid').equals(uuid).toArray();
              if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
              for (const match of matches) {
                if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
                if (match.deletedAt && match.id !== undefined) {
                  await db.trades.delete(match.id);
                }
              }
            }
          } else {
            purgeError = purgeError ?? 'Failed to delete some cloud trades.';
          }
        }
      }

      const pushDeletedAccountTombstone = async (
        acc: TradingAccount,
      ): Promise<boolean> => {
        if (!acc.deletedAt || acc.syncStatus === 'synced') return true;
        const { data: tombRows, error: tombErr } =
          await awaitUpsertWithServerTimestamps(
            supabase.from('trading_accounts').upsert({
              id: acc.id,
              user_id: params.userId,
              name: clampText(
                acc.name.trim() || 'Live Account',
                DB_MAX_ACCOUNT_NAME_LEN,
              ),
              description: clampText(acc.description, DB_MAX_ACCOUNT_DESC_LEN),
              is_archived: acc.isArchived,
              archived_at: acc.archivedAt ?? null,
              created_at: acc.createdAt,
              updated_at: nowIso,
              deleted_at: acc.deletedAt,
            }),
          );
        if (isStaleScope()) return false;
        if (!tombErr) {
          const latestAcc = await db.accounts.get(acc.id);
          if (isStaleScope()) return false;
          if (
            latestAcc &&
            latestAcc.updatedAt === acc.updatedAt &&
            latestAcc.deletedAt === acc.deletedAt
          ) {
            const serverUpdatedAt = buildServerTimestampMap(tombRows).get(
              acc.id,
            );
            await db.accounts.update(acc.id, {
              syncStatus: 'synced',
              ...(serverUpdatedAt ? { updatedAt: serverUpdatedAt } : {}),
            });
            acc.syncStatus = 'synced';
            if (serverUpdatedAt) acc.updatedAt = serverUpdatedAt;
          }
        } else {
          purgeError = purgeError ?? extractErrorMessage(tombErr);
        }
        return true;
      };

      // If any deleted trade still awaits R2 object deletion, keep its deleted_at tombstone synced
      if (!purgeAbortedByGuard()) {
        const currentAccountById = new Map(
          (await db.accounts.toArray()).map((a) => [a.id, a]),
        );
        if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
        for (const blockedUuid of blockedTradeUuids) {
          if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
          const blockedTrade = currentTradeByUuid.get(blockedUuid);
          if (blockedTrade?.deletedAt && blockedTrade.syncStatus !== 'synced') {
            if (blockedTrade.accountId) {
              const parentAcc = currentAccountById.get(blockedTrade.accountId);
              if (parentAcc?.deletedAt && parentAcc.syncStatus !== 'synced') {
                const ok = await pushDeletedAccountTombstone(parentAcc);
                if (!ok) return cancelledSyncResult(health.r2Configured);
              }
            }
            const payload = toRemoteTrade(
              blockedTrade,
              params.userId,
              nowIso,
              computeTradeFingerprint,
              blockedTrade.deletedAt,
            );
            const { data: tombRows, error: tombErr } =
              await awaitUpsertWithServerTimestamps(
                supabase.from('trades').upsert(payload),
              );
            if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
            if (!tombErr && blockedTrade.id !== undefined) {
              const latestBlocked = await db.trades.get(blockedTrade.id);
              if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
              if (
                latestBlocked &&
                latestBlocked.updatedAt === blockedTrade.updatedAt &&
                latestBlocked.deletedAt === blockedTrade.deletedAt
              ) {
                const serverUpdatedAt = buildServerTimestampMap(tombRows).get(
                  blockedUuid,
                );
                await db.trades.update(blockedTrade.id, {
                  syncStatus: 'synced',
                  ...(serverUpdatedAt ? { updatedAt: serverUpdatedAt } : {}),
                });
              }
            } else if (tombErr) {
              purgeError = purgeError ?? extractErrorMessage(tombErr);
            }
          }
        }
      }

      // If any deleted attachment still awaits R2 deletion or failed batch delete, push its deleted_at tombstone
      // so other devices cannot resurrect deleted screenshots (outside the active Undo guard window).
      const step75RemoteAttMap = new Map(
        (remoteAtts ?? []).map((ra) => [ra.id, ra]),
      );
      if (!purgeAbortedByGuard()) {
        for (const blockedAtt of blockedAttEntries) {
          if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
          const remoteAtt = step75RemoteAttMap.get(blockedAtt.id);
          if (!remoteAtt || remoteAtt.deleted_at) continue;
          const localAtt = currentAttMap.get(blockedAtt.id);
          const parentTrade = currentTradeByUuid.get(blockedAtt.tradeUuid);
          const effectiveDeletedAt =
            localAtt?.deletedAt ?? parentTrade?.deletedAt ?? nowIso;
          const effectiveUpdatedAt = localAtt?.updatedAt ?? effectiveDeletedAt;
          const validSourceType: 'r2' | 'external_url' =
            localAtt?.sourceType === 'r2' && localAtt.r2Key
              ? 'r2'
              : localAtt?.sourceType === 'external_url' && localAtt.externalUrl
                ? 'external_url'
                : (remoteAtt.source_type as 'r2' | 'external_url');
          if (validSourceType !== 'r2' && validSourceType !== 'external_url') {
            continue;
          }
          const attPayload = {
            id: blockedAtt.id,
            user_id: params.userId,
            trade_id: blockedAtt.tradeUuid,
            slot: localAtt?.slot ?? remoteAtt.slot,
            sort_order:
              localAtt?.sortOrder ?? Number(remoteAtt.sort_order ?? 0),
            label: clampText(
              localAtt?.label ?? remoteAtt.label ?? '',
              DB_MAX_LABEL_LEN,
            ),
            source_type: validSourceType,
            r2_key:
              validSourceType === 'r2'
                ? (localAtt?.sourceType === 'r2' ? localAtt.r2Key : null) ??
                  remoteAtt.r2_key ??
                  null
                : null,
            external_url:
              validSourceType === 'external_url'
                ? (localAtt?.sourceType === 'external_url'
                    ? localAtt.externalUrl
                    : null) ??
                  remoteAtt.external_url ??
                  null
                : null,
            mime_type: localAtt?.mimeType ?? remoteAtt.mime_type ?? null,
            byte_size: remoteAtt.byte_size ?? localAtt?.byteSize ?? null,
            sha256: localAtt?.sha256 ?? remoteAtt.sha256 ?? null,
            updated_at: effectiveUpdatedAt,
            deleted_at: effectiveDeletedAt,
          };
          const { data: attTombRows, error: attTombErr } =
            await awaitUpsertWithServerTimestamps(
              supabase.from('trade_attachments').upsert(attPayload),
            );
          if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
          if (!attTombErr && localAtt) {
            const latestAtt = await db.attachments.get(blockedAtt.id);
            if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
            if (
              latestAtt &&
              latestAtt.deletedAt === localAtt.deletedAt &&
              latestAtt.updatedAt === localAtt.updatedAt
            ) {
              const serverUpdatedAt = buildServerTimestampMap(attTombRows).get(
                blockedAtt.id,
              );
              if (serverUpdatedAt) {
                await db.attachments.update(blockedAtt.id, {
                  updatedAt: serverUpdatedAt,
                });
              }
            }
          } else if (attTombErr) {
            purgeError = purgeError ?? extractErrorMessage(attTombErr);
          }
        }
      }

      // Purge deleted scoped daily notes BEFORE trading_accounts so ON DELETE SET NULL never triggers 23505
      const currentNotes = await db.scopedDailyNotes.toArray();
      if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
      const currentNoteByKey = new Map(currentNotes.map((n) => [n.key, n]));
      const activeNoteUuids = new Set<string>();
      for (const note of currentNotes) {
        if (!note.deletedAt && note.uuid) {
          activeNoteUuids.add(note.uuid);
        }
      }
      const deletedNoteIdsSet = new Set<string>();
      const deletedNoteKeysSet = new Set<string>();
      for (const note of currentNotes) {
        if (note.deletedAt) {
          deletedNoteKeysSet.add(note.key);
          if (note.uuid && !activeNoteUuids.has(note.uuid)) {
            deletedNoteIdsSet.add(note.uuid);
          }
          const conflictRemote = remoteNoteByScopeKey.get(note.key);
          if (
            conflictRemote &&
            !conflictRemote.deleted_at &&
            compareIsoTimestamps(note.updatedAt, conflictRemote.updated_at) > 0 &&
            !activeNoteUuids.has(conflictRemote.id)
          ) {
            deletedNoteIdsSet.add(conflictRemote.id);
          }
        }
      }
      for (const rn of remoteNotes) {
        const rMode: OperatingMode =
          rn.mode === 'live_account' && rn.account_id ? 'live_account' : 'rr';
        const rAccId = rMode === 'live_account' ? rn.account_id ?? null : null;
        const scopeKey = buildDailyNoteScopeKey(rMode, rAccId, rn.date_key);
        const localNote = currentNoteByKey.get(scopeKey);
        if (rn.deleted_at && (!localNote || Boolean(localNote.deletedAt))) {
          if (!activeNoteUuids.has(rn.id)) {
            deletedNoteIdsSet.add(rn.id);
          }
          deletedNoteKeysSet.add(scopeKey);
        }
      }
      const deletedNoteIds = Array.from(deletedNoteIdsSet);
      const notesPurgeSkippedByGuard =
        deletedNoteIds.length > 0 && purgeAbortedByGuard();
      if (deletedNoteIds.length > 0 && !notesPurgeSkippedByGuard) {
        if (!(await isAuthSessionMatching())) {
          return cancelledSyncResult(health.r2Configured);
        }
      }
      const notesRemoteOk =
        deletedNoteIds.length === 0
          ? true
          : notesPurgeSkippedByGuard
            ? false
            : await deleteRowsInChunks(
                supabase,
                'daily_notes',
                'id',
                deletedNoteIds,
              );
      if (!(await isAuthSessionMatching())) {
        return cancelledSyncResult(health.r2Configured);
      }
      if (notesRemoteOk && !purgeAbortedByGuard()) {
        for (const scopeKey of deletedNoteKeysSet) {
          if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
          const latest = await db.scopedDailyNotes.get(scopeKey);
          if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
          if (latest?.deletedAt) {
            await db.scopedDailyNotes.delete(scopeKey);
          }
        }
      } else if (!notesPurgeSkippedByGuard) {
        purgeError = purgeError ?? 'Failed to delete some cloud daily notes.';
      }

      // Purge deleted accounts once no remaining trades or active daily notes reference them
      const remainingTrades = await db.trades.toArray();
      if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
      const referencedAccountIds = new Set<string>();
      const activeReferencedAccountIds = new Set<string>();
      for (const t of remainingTrades) {
        if (t.accountId) {
          referencedAccountIds.add(t.accountId);
          if (!t.deletedAt) activeReferencedAccountIds.add(t.accountId);
        }
      }
      for (const rt of remoteTrades) {
        if (
          rt.account_id &&
          !(tradesRemoteOk && safeTradeUuidSet.has(String(rt.id)))
        ) {
          const accId = String(rt.account_id);
          referencedAccountIds.add(accId);
          if (!rt.deleted_at) activeReferencedAccountIds.add(accId);
        }
      }
      const remainingNotes = await db.scopedDailyNotes.toArray();
      if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
      for (const n of remainingNotes) {
        if (n.mode === 'live_account' && n.accountId) {
          referencedAccountIds.add(n.accountId);
          if (!n.deletedAt) activeReferencedAccountIds.add(n.accountId);
        }
      }
      for (const rn of remoteNotes) {
        if (
          rn.mode === 'live_account' &&
          rn.account_id &&
          !(notesRemoteOk && deletedNoteIdsSet.has(String(rn.id)))
        ) {
          const accId = String(rn.account_id);
          referencedAccountIds.add(accId);
          if (!rn.deleted_at) activeReferencedAccountIds.add(accId);
        }
      }

      const currentAccounts = await db.accounts.toArray();
      const currentAccountMap = new Map(currentAccounts.map((a) => [a.id, a]));
      const deletedAccountIdsSet = new Set<string>();
      for (const acc of currentAccounts) {
        if (acc.deletedAt && !referencedAccountIds.has(acc.id)) {
          deletedAccountIdsSet.add(acc.id);
        }
      }
      for (const ra of remoteAccounts) {
        const localAcc = currentAccountMap.get(ra.id);
        if (
          ra.deleted_at &&
          (!localAcc || Boolean(localAcc.deletedAt)) &&
          !referencedAccountIds.has(ra.id)
        ) {
          deletedAccountIdsSet.add(ra.id);
        }
      }
      const deletedAccountIds = Array.from(deletedAccountIdsSet);
      if (deletedAccountIds.length > 0 && !purgeAbortedByGuard()) {
        if (!(await isAuthSessionMatching())) {
          return cancelledSyncResult(health.r2Configured);
        }
        // Re-verify on remote that no concurrent device attached active notes or trades before deleting account
        const [
          { data: liveNoteRefs, error: liveNoteRefErr },
          { data: liveTradeRefs, error: liveTradeRefErr },
        ] = await Promise.all([
          supabase
            .from('daily_notes')
            .select('account_id, deleted_at')
            .eq('user_id', params.userId)
            .in('account_id', deletedAccountIds),
          supabase
            .from('trades')
            .select('account_id, deleted_at')
            .eq('user_id', params.userId)
            .in('account_id', deletedAccountIds),
        ]);
        if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
        if (liveNoteRefErr || liveTradeRefErr) {
          purgeError =
            purgeError ??
            extractErrorMessage(
              liveNoteRefErr ?? liveTradeRefErr,
              'Failed to verify Live Account references.',
            );
        } else {
          const liveAccRefSet = new Set<string>();
          for (const r of [...(liveNoteRefs ?? []), ...(liveTradeRefs ?? [])]) {
            if (r && typeof (r as { account_id?: unknown }).account_id === 'string') {
              const refAccId = String((r as { account_id: string }).account_id);
              liveAccRefSet.add(refAccId);
              referencedAccountIds.add(refAccId);
              if (!(r as { deleted_at?: unknown }).deleted_at) {
                activeReferencedAccountIds.add(refAccId);
              }
            }
          }
          const safeAccountIdsToDelete = deletedAccountIds.filter(
            (id) => !liveAccRefSet.has(id),
          );
          const accRemoteOk =
            safeAccountIdsToDelete.length > 0
              ? await deleteRowsInChunks(
                  supabase,
                  'trading_accounts',
                  'id',
                  safeAccountIdsToDelete,
                )
              : true;
          if (!(await isAuthSessionMatching())) {
            return cancelledSyncResult(health.r2Configured);
          }
          if (accRemoteOk) {
            for (const accId of safeAccountIdsToDelete) {
              if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
              const latest = await db.accounts.get(accId);
              if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
              if (latest?.deletedAt) {
                await db.accounts.delete(accId);
              }
            }
          } else {
            purgeError =
              purgeError ?? 'Failed to delete some cloud Live Accounts.';
          }
        }
      }

      // Push deleted_at tombstones for accounts blocked solely by deleted-trade R2 cleanup,
      // and resurrect any deleted local account still referenced by an active cross-device trade/note.
      if (!purgeAbortedByGuard()) {
        for (const acc of currentAccounts) {
          if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
          if (!acc.deletedAt) continue;
          const stillExists = await db.accounts.get(acc.id);
          if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
          if (!stillExists?.deletedAt) continue;

          if (activeReferencedAccountIds.has(acc.id)) {
            const { data: resRows, error: resErr } =
              await awaitUpsertWithServerTimestamps(
                supabase.from('trading_accounts').upsert({
                  id: acc.id,
                  user_id: params.userId,
                  name: clampText(acc.name.trim() || 'Live Account', DB_MAX_ACCOUNT_NAME_LEN),
                  description: clampText(acc.description, DB_MAX_ACCOUNT_DESC_LEN),
                  is_archived: acc.isArchived,
                  archived_at: acc.archivedAt ?? null,
                  created_at: acc.createdAt,
                  updated_at: nowIso,
                  deleted_at: null,
                }),
              );
            if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
            if (!resErr) {
              const latestAcc = await db.accounts.get(acc.id);
              if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
              if (
                latestAcc &&
                latestAcc.updatedAt === acc.updatedAt &&
                latestAcc.deletedAt === acc.deletedAt
              ) {
                const serverUpdatedAt =
                  buildServerTimestampMap(resRows).get(acc.id) ?? nowIso;
                await db.accounts.put({
                  ...latestAcc,
                  deletedAt: null,
                  updatedAt: serverUpdatedAt,
                  syncStatus: 'synced',
                });
              }
            } else {
              purgeError = purgeError ?? extractErrorMessage(resErr);
            }
          } else if (
            referencedAccountIds.has(acc.id) &&
            acc.syncStatus !== 'synced'
          ) {
            const ok = await pushDeletedAccountTombstone(acc);
            if (!ok) return cancelledSyncResult(health.r2Configured);
          }
        }
      }
    }

    // 8. Sync User Settings (re-read latest localSettings inside run so queued runs don't use stale settings)
    const activeLocalSettings = userSwitched
      ? loadSettings()
      : (params.getLocalSettings?.() ?? params.localSettings);
    const { data: remoteSettings, error: settingsReadErr } = await supabase
      .from('user_settings')
      .select('*')
      .eq('user_id', params.userId)
      .maybeSingle();

    if (settingsReadErr) {
      throw settingsReadErr;
    }
    if (isStaleScope()) return cancelledSyncResult(health.r2Configured);

    const settingsSyncedEntry = await db.appMeta.get(
      SETTINGS_SYNCED_USER_META_KEY,
    );
    const isFirstSettingsSyncForUser =
      settingsSyncedEntry?.value !== params.userId;
    const localUpdated = activeLocalSettings.updatedAt ?? '';
    const remoteWins =
      Boolean(remoteSettings) &&
      (compareIsoTimestamps(remoteSettings.updated_at, localUpdated) > 0 ||
        (isFirstSettingsSyncForUser && !hasExplicitSavedSettings()));
    let didSyncSettings = false;

    if (remoteWins && remoteSettings) {
      if (params.onRemoteSettingsApplied) {
        const setupNames = (remoteSettings.setup_names ?? {}) as {
          setup1Name?: string;
          setup2Name?: string;
          setup3Name?: string;
          setup1Definition?: string;
          setup2Definition?: string;
          setup3Definition?: string;
        };
        params.onRemoteSettingsApplied(
          sanitizeUserSettings(
            {
              activeMode:
                remoteSettings.active_mode === 'live_account'
                  ? 'live_account'
                  : 'rr',
              activeAccountId: remoteSettings.active_account_id ?? null,
              brandName: remoteSettings.brand_name,
              brandSubtitle: remoteSettings.brand_subtitle,
              theme: remoteSettings.theme,
              riskPercentPerTrade: Number(remoteSettings.risk_percent_per_trade),
              partialTriggerR: Number(remoteSettings.partial_trigger_r),
              partialClosePct: Number(remoteSettings.partial_close_pct),
              maxDailyLossR: Number(remoteSettings.max_daily_loss_r),
              maxOverallDrawdownR: Number(remoteSettings.max_overall_drawdown_r),
              maxTradesPerDay: Number(remoteSettings.max_trades_per_day),
              remindBackupOnLeave: remoteSettings.remind_backup_on_leave,
              setup1Name: setupNames.setup1Name,
              setup2Name: setupNames.setup2Name,
              setup3Name: setupNames.setup3Name,
              setup1Definition: setupNames.setup1Definition,
              setup2Definition: setupNames.setup2Definition,
              setup3Definition: setupNames.setup3Definition,
              checklistRules: remoteSettings.checklist_rules,
              updatedAt: remoteSettings.updated_at,
            },
            activeLocalSettings,
          ),
        );
        didSyncSettings = true;
      }
    } else if (
      !remoteSettings ||
      compareIsoTimestamps(localUpdated, remoteSettings.updated_at) > 0
    ) {
      const { data: settingsRows, error: settingsWriteErr } =
        await awaitUpsertWithServerTimestamps(
          supabase.from('user_settings').upsert({
            user_id: params.userId,
            active_mode: activeLocalSettings.activeMode,
            active_account_id: activeLocalSettings.activeAccountId,
            brand_name: activeLocalSettings.brandName,
            brand_subtitle: activeLocalSettings.brandSubtitle,
            theme: activeLocalSettings.theme,
            risk_percent_per_trade: activeLocalSettings.riskPercentPerTrade,
            partial_trigger_r: activeLocalSettings.partialTriggerR,
            partial_close_pct: activeLocalSettings.partialClosePct,
            max_daily_loss_r: activeLocalSettings.maxDailyLossR,
            max_overall_drawdown_r: activeLocalSettings.maxOverallDrawdownR,
            max_trades_per_day: activeLocalSettings.maxTradesPerDay,
            remind_backup_on_leave: activeLocalSettings.remindBackupOnLeave,
            setup_names: {
              setup1Name: activeLocalSettings.setup1Name,
              setup2Name: activeLocalSettings.setup2Name,
              setup3Name: activeLocalSettings.setup3Name,
              setup1Definition: activeLocalSettings.setup1Definition ?? '',
              setup2Definition: activeLocalSettings.setup2Definition ?? '',
              setup3Definition: activeLocalSettings.setup3Definition ?? '',
            },
            checklist_rules: activeLocalSettings.checklistRules,
            updated_at: activeLocalSettings.updatedAt ?? nowIso,
          }),
          'user_id, updated_at',
        );
      if (settingsWriteErr) throw settingsWriteErr;
      const serverSettingsUpdatedAt = buildServerTimestampMap(settingsRows).get(
        params.userId,
      );
      if (
        serverSettingsUpdatedAt &&
        !userSwitched &&
        serverSettingsUpdatedAt !== activeLocalSettings.updatedAt &&
        (loadSettings().updatedAt ?? '') === localUpdated
      ) {
        params.onRemoteSettingsApplied?.(
          sanitizeUserSettings(
            {
              ...activeLocalSettings,
              updatedAt: serverSettingsUpdatedAt,
            },
            activeLocalSettings,
          ),
        );
      }
      didSyncSettings = true;
    } else if (remoteSettings) {
      didSyncSettings = true;
    }
    if (isStaleScope()) return cancelledSyncResult(health.r2Configured);

    await db.transaction('rw', db.appMeta, async () => {
      if (!(await isDbScopeActive())) return;
      if (didSyncSettings) {
        await db.appMeta.put({
          key: SETTINGS_SYNCED_USER_META_KEY,
          value: params.userId,
        });
      }
      await db.appMeta.put({ key: LAST_SYNCED_META_KEY, value: nowIso });
    });
    if (!(await isDbScopeActive())) return cancelledSyncResult(health.r2Configured);

    const syncError = health.authExpired
      ? health.error ??
        'Your login session expired — please sign out and sign in again to sync screenshots.'
      : pendingAttachmentsRemaining > 0 && health.ok && !health.r2Configured
        ? 'R2 secrets not yet configured — screenshots stored locally offline.'
        : pendingAttachmentsRemaining > 0 && !health.ok
          ? health.error ??
            'Could not reach R2 media service — screenshots stored locally offline.'
          : attachmentOpError ?? purgeError ?? null;

    const remainingPending = Math.max(
      pendingAttachmentsRemaining,
      await countPendingLocalChanges(),
    );

    return {
      state: syncError ? 'error' : 'synced',
      pendingCount: remainingPending,
      lastSyncedAt: nowIso,
      lastError: syncError,
      r2Configured: health.r2Configured,
      authExpired: Boolean(health.authExpired),
    };
    } catch (err) {
      if (isStaleScope()) return cancelledSyncResult(health.r2Configured);
      const pendingCount = await countPendingLocalChanges();
      const message = health.authExpired
        ? health.error ?? extractErrorMessage(err)
        : extractErrorMessage(err);
      return {
        state: 'error',
        pendingCount,
        lastSyncedAt: prevSyncedAt,
        lastError: message,
        r2Configured: health.r2Configured,
        authExpired: Boolean(health.authExpired),
      };
    }
  });
}

export const runCloudSync = createSingleFlightRunner(executeCloudSyncInternal);

export async function prefetchSignedUrlsForAttachments(
  attachments: TradeAttachment[],
  userId?: string,
  opts?: { forceRefresh?: boolean },
): Promise<Record<string, string>> {
  const r2Keys = attachments
    .filter(
      (a) =>
        !a.deletedAt &&
        a.sourceType === 'r2' &&
        a.r2Key &&
        (!userId || isOwnedR2Key(a.r2Key, userId)),
    )
    .map((a) => a.r2Key as string);
  if (r2Keys.length === 0) return {};
  return getSignedReadUrls(r2Keys, opts);
}

export async function getCloudCounts(userId: string): Promise<{
  trades: number;
  accounts: number;
  attachments: number;
  dailyNotes: number;
} | null> {
  const supabase = getSupabaseClient();
  if (!supabase) return null;

  const [tRes, aRes, attRes, nRes] = await Promise.all([
    supabase
      .from('trades')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .is('deleted_at', null),
    supabase
      .from('trading_accounts')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .is('deleted_at', null),
    supabase
      .from('trade_attachments')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .is('deleted_at', null),
    supabase
      .from('daily_notes')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .is('deleted_at', null),
  ]);

  if (tRes.error || aRes.error || attRes.error || nRes.error) {
    return null;
  }

  return {
    trades: tRes.count ?? 0,
    accounts: aRes.count ?? 0,
    attachments: attRes.count ?? 0,
    dailyNotes: nRes.count ?? 0,
  };
}
