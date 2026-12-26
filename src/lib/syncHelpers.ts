import { db } from '../db/database';
import type {
  M1ChartsTuple,
  OperatingMode,
  Trade,
  TradeAttachment,
} from '../types/trade';
import {
  clampText,
  DB_MAX_DATE_TIME_LEN,
  DB_MAX_FINGERPRINT_LEN,
  DB_MAX_LEGACY_ACCOUNT_LEN,
  DB_MAX_NOTE_LEN,
  DB_MAX_PAIR_LEN,
  DB_MAX_STRATEGY_NAME_LEN,
  DB_MAX_TAG_LEN,
  DB_MAX_TAGS_COUNT,
} from './dbLimits';

const UUID_V4_OR_GENERAL_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidUuid(val: unknown): val is string {
  return typeof val === 'string' && UUID_V4_OR_GENERAL_REGEX.test(val.trim());
}

export function extractErrorMessage(
  err: unknown,
  fallback = 'Cloud sync failed.',
): string {
  if (err instanceof Error && err.message.trim()) {
    return err.message.trim();
  }
  if (err && typeof err === 'object') {
    const rec = err as {
      message?: unknown;
      details?: unknown;
      hint?: unknown;
      error_description?: unknown;
    };
    const msg =
      typeof rec.message === 'string' && rec.message.trim()
        ? rec.message.trim()
        : typeof rec.error_description === 'string' &&
            rec.error_description.trim()
          ? rec.error_description.trim()
          : '';
    if (msg) {
      const hint =
        typeof rec.hint === 'string' && rec.hint.trim()
          ? ` (${rec.hint.trim()})`
          : '';
      return `${msg}${hint}`;
    }
  }
  if (typeof err === 'string' && err.trim()) return err.trim();
  return fallback;
}

export function compareIsoTimestamps(
  a?: string | null,
  b?: string | null,
): number {
  const ta = a ? Date.parse(a) : Number.NaN;
  const tb = b ? Date.parse(b) : Number.NaN;
  const aValid = Number.isFinite(ta);
  const bValid = Number.isFinite(tb);
  if (aValid && bValid) {
    if (ta === tb) return 0;
    return ta > tb ? 1 : -1;
  }
  if (aValid && !bValid) return 1;
  if (!aValid && bValid) return -1;
  const sa = a ?? '';
  const sb = b ?? '';
  if (sa === sb) return 0;
  return sa > sb ? 1 : -1;
}

export function nextMonotonicIsoTimestamp(
  ...previousTimestamps: Array<string | null | undefined>
): string {
  let maxMs = Date.now();
  for (const prev of previousTimestamps) {
    if (!prev) continue;
    const parsed = Date.parse(prev);
    if (Number.isFinite(parsed) && parsed >= maxMs) {
      maxMs = parsed + 1;
    }
  }
  return new Date(maxMs).toISOString();
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchAllRows<T = Record<string, any>>(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  client: { from: (table: string) => any },
  table: string,
  orderCol = 'id',
  pageSize = 1000,
  userId?: string,
): Promise<T[]> {
  const all: T[] = [];
  let from = 0;

  while (true) {
    const to = from + pageSize - 1;
    let query = client.from(table).select('*');
    if (userId && typeof query.eq === 'function') {
      const filtered = query.eq('user_id', userId);
      if (filtered && typeof filtered.order === 'function') {
        query = filtered;
      }
    }
    const { data, error } = (await query
      .order(orderCol, { ascending: true })
      .range(from, to)) as { data: T[] | null; error: unknown };

    if (error) throw error;
    const rows = data ?? [];
    all.push(...rows);
    if (rows.length < pageSize) break;
    from += pageSize;
  }

  return all;
}

export async function deleteRowsInChunksDetailed(
  client: {
    from: (table: string) => {
      delete: () => {
        in: (col: string, ids: string[]) => PromiseLike<{ error: unknown }>;
      };
    };
  },
  table: string,
  column: string,
  ids: string[],
): Promise<{ ok: boolean; succeededIds: string[]; failedIds: string[] }> {
  const unique = Array.from(new Set(ids.filter(Boolean)));
  if (unique.length === 0) {
    return { ok: true, succeededIds: [], failedIds: [] };
  }
  const succeededIds: string[] = [];
  const failedIds: string[] = [];
  for (let i = 0; i < unique.length; i += 50) {
    const chunk = unique.slice(i, i + 50);
    const { error } = await client.from(table).delete().in(column, chunk);
    if (error) {
      failedIds.push(...chunk);
    } else {
      succeededIds.push(...chunk);
    }
  }
  return {
    ok: failedIds.length === 0,
    succeededIds,
    failedIds,
  };
}

export async function deleteRowsInChunks(
  client: {
    from: (table: string) => {
      delete: () => {
        in: (col: string, ids: string[]) => PromiseLike<{ error: unknown }>;
      };
    };
  },
  table: string,
  column: string,
  ids: string[],
): Promise<boolean> {
  const res = await deleteRowsInChunksDetailed(client, table, column, ids);
  return res.ok;
}

export async function withCrossTabSyncLock<T>(
  lockName: string,
  fn: () => Promise<T>,
): Promise<T> {
  const locks =
    typeof navigator !== 'undefined'
      ? (
          navigator as Navigator & {
            locks?: {
              request: <R>(name: string, cb: () => Promise<R>) => Promise<R>;
            };
          }
        ).locks
      : undefined;
  if (locks && typeof locks.request === 'function') {
    return locks.request(lockName, fn);
  }
  return fn();
}

export function createSingleFlightRunner<TArg, TRes>(
  fn: (arg: TArg) => Promise<TRes>,
): (arg: TArg) => Promise<TRes> {
  let activePromise: Promise<TRes> | null = null;
  let pending: {
    arg: TArg;
    promise: Promise<TRes>;
    resolve: (value: TRes) => void;
    reject: (reason?: unknown) => void;
  } | null = null;

  const startRun = (arg: TArg): Promise<TRes> => {
    const runPromise = Promise.resolve()
      .then(() => fn(arg))
      .finally(() => {
        if (activePromise !== runPromise) return;
        if (pending) {
          const next = pending;
          pending = null;
          const nextPromise = startRun(next.arg);
          nextPromise.then(next.resolve, next.reject);
        } else {
          activePromise = null;
        }
      });
    activePromise = runPromise;
    return runPromise;
  };

  return (arg: TArg): Promise<TRes> => {
    if (!activePromise) {
      return startRun(arg);
    }
    if (!pending) {
      let resolve!: (value: TRes) => void;
      let reject!: (reason?: unknown) => void;
      const promise = new Promise<TRes>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      pending = { arg, promise, resolve, reject };
    } else {
      pending.arg = arg;
    }
    return pending.promise;
  };
}

export function toRemoteTrade(
  t: Trade,
  userId: string,
  nowIso: string,
  fingerprintFn: (trade: Partial<Trade>) => string,
  deletedAtOverride?: string | null,
): Record<string, unknown> {
  const safeMode: OperatingMode =
    t.mode === 'live_account' && t.accountId ? 'live_account' : 'rr';
  const safeAccountId = safeMode === 'live_account' ? t.accountId : null;
  const safePair = clampText(t.pair.trim() || 'XAUUSD', DB_MAX_PAIR_LEN);
  const safeDateTime = clampText(t.dateTime.trim() || nowIso.slice(0, 16), DB_MAX_DATE_TIME_LEN);
  const safeClosedAt =
    t.status !== 'Running' && t.closedAt?.trim()
      ? clampText(t.closedAt.trim(), DB_MAX_DATE_TIME_LEN)
      : null;
  const rawFingerprint =
    t.importFingerprint ??
    fingerprintFn({ ...t, mode: safeMode, accountId: safeAccountId });
  const hasCheckedChecklistRule =
    t.checklist != null && Object.values(t.checklist).some(Boolean);

  return {
    id: t.uuid,
    user_id: userId,
    mode: safeMode,
    account_id: safeAccountId,
    legacy_local_id: t.id ?? null,
    legacy_account_label: t.legacyAccountLabel
      ? clampText(t.legacyAccountLabel, DB_MAX_LEGACY_ACCOUNT_LEN)
      : null,
    import_fingerprint: rawFingerprint
      ? clampText(rawFingerprint, DB_MAX_FINGERPRINT_LEN)
      : null,
    date_time: safeDateTime,
    closed_at: safeClosedAt,
    pair: safePair,
    direction: t.direction ?? null,
    session: t.session,
    setup: t.setup,
    strategy_name: t.strategyName
      ? clampText(t.strategyName, DB_MAX_STRATEGY_NAME_LEN)
      : null,
    grade: t.grade ?? null,
    followed_rules: t.followedRules,
    checklist: hasCheckedChecklistRule ? t.checklist : null,
    aimed_rr: t.aimedRR,
    closed_rr: t.closedRR ?? null,
    reached_3r: t.reached3R,
    status: t.status,
    actual_growth_r: t.actualGrowthR,
    market_condition: t.marketCondition ?? null,
    htf_bias: t.htfBias ?? null,
    liquidity_state: t.liquidityState ?? null,
    market_structure: t.marketStructure ?? null,
    news_impact: t.newsImpact ?? null,
    tags: (t.tags ?? [])
      .slice(0, DB_MAX_TAGS_COUNT)
      .map((tag) => clampText(tag.trim(), DB_MAX_TAG_LEN))
      .filter(Boolean),
    notes: clampText(t.notes ?? '', DB_MAX_NOTE_LEN),
    version: t.version ?? 1,
    updated_at: t.updatedAt ?? nowIso,
    deleted_at:
      deletedAtOverride !== undefined ? deletedAtOverride : t.deletedAt ?? null,
  };
}

export function toLocalTradeFromRemote(
  rt: Record<string, unknown>,
  lt?: Trade,
): Trade {
  const mode: OperatingMode =
    rt.mode === 'live_account' ? 'live_account' : 'rr';

  const status = (rt.status as Trade['status']) ?? 'Running';
  const closedAt =
    status === 'Running'
      ? undefined
      : typeof rt.closed_at === 'string' && rt.closed_at.trim()
        ? rt.closed_at.trim()
        : 'closed_at' in rt
          ? undefined
          : lt?.closedAt;

  return {
    ...lt,
    uuid: String(rt.id),
    mode,
    accountId: mode === 'live_account' ? (rt.account_id as string | null) ?? null : null,
    legacyAccountLabel: (rt.legacy_account_label as string | null) ?? undefined,
    importFingerprint: (rt.import_fingerprint as string | null) ?? undefined,
    dateTime: String(rt.date_time ?? ''),
    closedAt,
    pair: String(rt.pair ?? ''),
    direction: (rt.direction as Trade['direction']) ?? undefined,
    session: (rt.session as Trade['session']) ?? 'London',
    setup: (rt.setup as Trade['setup']) ?? 'Setup 1',
    strategyName: (rt.strategy_name as string | null) ?? undefined,
    grade: (rt.grade as Trade['grade']) ?? undefined,
    followedRules: Boolean(rt.followed_rules),
    checklist: (rt.checklist as Record<string, boolean> | null) ?? undefined,
    aimedRR: Number(rt.aimed_rr ?? 0),
    closedRR:
      rt.closed_rr !== null && rt.closed_rr !== undefined
        ? Number(rt.closed_rr)
        : undefined,
    reached3R: Boolean(rt.reached_3r),
    status: (rt.status as Trade['status']) ?? 'Running',
    actualGrowthR: Number(rt.actual_growth_r ?? 0),
    m15Chart:
      lt?.m15Chart && /^data:image\//i.test(lt.m15Chart.trim())
        ? lt.m15Chart
        : '',
    m1Charts: (lt?.m1Charts ?? ['', '', '', '', '']).map((c) =>
      /^data:image\//i.test(String(c ?? '').trim()) ? String(c) : '',
    ) as M1ChartsTuple,
    marketCondition:
      (rt.market_condition as Trade['marketCondition']) ?? undefined,
    htfBias: (rt.htf_bias as Trade['htfBias']) ?? undefined,
    liquidityState:
      (rt.liquidity_state as Trade['liquidityState']) ?? undefined,
    marketStructure:
      (rt.market_structure as Trade['marketStructure']) ?? undefined,
    newsImpact: (rt.news_impact as Trade['newsImpact']) ?? undefined,
    tags: Array.isArray(rt.tags) ? (rt.tags as string[]) : [],
    notes: typeof rt.notes === 'string' ? rt.notes : '',
    version: Number(rt.version ?? 1),
    updatedAt: String(rt.updated_at ?? ''),
    deletedAt: (rt.deleted_at as string | null) ?? null,
    syncStatus: 'synced',
  };
}

export async function countPendingLocalChanges(): Promise<number> {
  const [pendingTrades, pendingAccounts, pendingAtts, pendingNotes] =
    await Promise.all([
      db.trades.filter((t) => t.syncStatus !== 'synced').count(),
      db.accounts.filter((a) => a.syncStatus !== 'synced').count(),
      db.attachments.filter((a) => a.uploadStatus !== 'uploaded').count(),
      db.scopedDailyNotes.filter((n) => n.syncStatus !== 'synced').count(),
    ]);
  return pendingTrades + pendingAccounts + pendingAtts + pendingNotes;
}

export interface RemoteNoteRowLike {
  id: string;
  date_key: string;
  mode: string;
  account_id: string | null;
  mood: string | null;
  note: string;
  updated_at: string;
  deleted_at?: string | null;
}

export type ReconcileDailyNoteDecision =
  | { action: 'push'; targetUuid: string }
  | { action: 'adopt_remote'; remote: RemoteNoteRowLike };

export function reconcileDailyNotePush(
  localNote: { uuid?: string | null; updatedAt?: string | null },
  remoteMatch: RemoteNoteRowLike | undefined,
  fallbackUuid: string,
): ReconcileDailyNoteDecision {
  if (!remoteMatch) {
    return { action: 'push', targetUuid: localNote.uuid ?? fallbackUuid };
  }
  if (compareIsoTimestamps(localNote.updatedAt, remoteMatch.updated_at) > 0) {
    return { action: 'push', targetUuid: remoteMatch.id };
  }
  return { action: 'adopt_remote', remote: remoteMatch };
}

export function reconcileOrphanedAccountRef(
  item: { mode?: OperatingMode; accountId?: string | null },
  validAccountIds: ReadonlySet<string>,
): { mode: OperatingMode; accountId: string | null; rehomed: boolean } {
  if (item.mode === 'live_account') {
    if (item.accountId && validAccountIds.has(item.accountId)) {
      return {
        mode: 'live_account',
        accountId: item.accountId,
        rehomed: false,
      };
    }
    return { mode: 'rr', accountId: null, rehomed: true };
  }
  return { mode: 'rr', accountId: null, rehomed: false };
}

export interface RemoteAttachmentRowLike {
  id: string;
  trade_id: string;
  slot: string;
  sort_order?: number;
  label?: string;
  source_type: string;
  r2_key?: string | null;
  external_url?: string | null;
  mime_type?: string | null;
  byte_size?: number | null;
  sha256?: string | null;
  updated_at: string;
  deleted_at?: string | null;
}

export interface ReconcileAttachmentDecisionUseLocal {
  action: 'use_local';
  targetId: string;
  replacedR2Key: string | null;
  extraOrphanR2Keys: string[];
}

export interface ReconcileAttachmentDecisionAdoptRemote {
  action: 'adopt_remote';
  remote: RemoteAttachmentRowLike;
  deleteLocalId: string;
  orphanR2Keys: string[];
}

export type ReconcileAttachmentDecision =
  | ReconcileAttachmentDecisionUseLocal
  | ReconcileAttachmentDecisionAdoptRemote;

/**
 * Reconciles an active local pending attachment against an active remote attachment occupying
 * the same (trade_id, slot) under a different UUID so `trade_attachments_active_slot_uidx` (23505) never triggers.
 */
export function reconcileAttachmentSlotConflict(
  localAtt: Pick<
    TradeAttachment,
    'id' | 'updatedAt' | 'replacedR2Key' | 'r2Key'
  >,
  remoteSlotOwner: RemoteAttachmentRowLike | undefined,
): ReconcileAttachmentDecision {
  if (!remoteSlotOwner || remoteSlotOwner.deleted_at) {
    return {
      action: 'use_local',
      targetId: localAtt.id,
      replacedR2Key: localAtt.replacedR2Key ?? null,
      extraOrphanR2Keys: [],
    };
  }
  if (compareIsoTimestamps(remoteSlotOwner.updated_at, localAtt.updatedAt) > 0) {
    const orphanR2Keys = [localAtt.r2Key, localAtt.replacedR2Key].filter(
      (k): k is string => Boolean(k && k !== remoteSlotOwner.r2_key),
    );
    return {
      action: 'adopt_remote',
      remote: remoteSlotOwner,
      deleteLocalId: remoteSlotOwner.id === localAtt.id ? '' : localAtt.id,
      orphanR2Keys: Array.from(new Set(orphanR2Keys)),
    };
  }
  if (remoteSlotOwner.id === localAtt.id) {
    const orphanRemoteKey =
      remoteSlotOwner.r2_key &&
      remoteSlotOwner.r2_key !== localAtt.r2Key &&
      remoteSlotOwner.r2_key !== localAtt.replacedR2Key
        ? remoteSlotOwner.r2_key
        : null;
    return {
      action: 'use_local',
      targetId: localAtt.id,
      replacedR2Key: localAtt.replacedR2Key ?? orphanRemoteKey,
      extraOrphanR2Keys:
        localAtt.replacedR2Key && orphanRemoteKey ? [orphanRemoteKey] : [],
    };
  }
  const extraOrphanR2Keys =
    remoteSlotOwner.r2_key &&
    localAtt.replacedR2Key &&
    localAtt.replacedR2Key !== remoteSlotOwner.r2_key
      ? [localAtt.replacedR2Key]
      : [];
  return {
    action: 'use_local',
    targetId: remoteSlotOwner.id,
    replacedR2Key:
      remoteSlotOwner.r2_key ?? localAtt.replacedR2Key ?? null,
    extraOrphanR2Keys,
  };
}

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

export function buildServerTimestampMap(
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

export function isOwnedR2Key(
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
