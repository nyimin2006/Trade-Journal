import { buildDailyNoteScopeKey, db, generateUuid } from '../db/database';
import {
  computePreparedAttachmentsForTrade,
  computeTradeFingerprint,
  LAST_USER_META_KEY,
  runWithLocalDbSyncLock,
} from '../lib/cloudSync';
import {
  compareIsoTimestamps,
  isValidUuid,
  nextMonotonicIsoTimestamp,
} from '../lib/syncHelpers';
import {
  HTF_BIASES,
  LIQUIDITY_STATES,
  MARKET_CONDITIONS,
  MARKET_STRUCTURES,
  NEWS_IMPACTS,
  SESSIONS,
  type DailyNote,
  type DailyNoteMood,
  type HtfBias,
  type LiquidityState,
  type M1ChartsTuple,
  type MarketCondition,
  type MarketStructure,
  type NewsImpact,
  type OperatingMode,
  type SessionType,
  type SetupType,
  type Trade,
  type TradeAttachment,
  type TradeDirection,
  type TradeGrade,
  type TradeStatus,
  type TradingAccount,
  type UserSettings,
} from '../types/trade';
import { sanitizeChartSource } from './image';
import {
  clampText,
  DB_MAX_ACCOUNT_DESC_LEN,
  DB_MAX_ACCOUNT_NAME_LEN,
  DB_MAX_DATE_KEY_LEN,
  DB_MAX_DATE_TIME_LEN,
  DB_MAX_FINGERPRINT_LEN,
  DB_MAX_LEGACY_ACCOUNT_LEN,
  DB_MAX_NOTE_LEN,
  DB_MAX_PAIR_LEN,
  DB_MAX_STRATEGY_NAME_LEN,
  DB_MAX_TAG_LEN,
  DB_MAX_TAGS_COUNT,
} from '../lib/dbLimits';

const VALID_SESSIONS = new Set<SessionType>(SESSIONS);
const VALID_SETUPS = new Set<SetupType>(['Setup 1', 'Setup 2', 'Setup 3']);
const VALID_GRADES = new Set<TradeGrade>(['A+', 'A', 'B', 'C']);
const VALID_MOODS = new Set<DailyNoteMood>([
  'Disciplined',
  'Neutral',
  'Tilted',
]);
const VALID_STATUSES = new Set<TradeStatus>([
  'TP Hit',
  'SL Hit',
  'BE Hit',
  'Trailing SL',
  'Running',
]);
const VALID_CONDITIONS = new Set<MarketCondition>(MARKET_CONDITIONS);
const VALID_BIASES = new Set<HtfBias>(HTF_BIASES);
const VALID_LIQUIDITY = new Set<LiquidityState>(LIQUIDITY_STATES);
const VALID_STRUCTURES = new Set<MarketStructure>(MARKET_STRUCTURES);
const VALID_NEWS = new Set<NewsImpact>(NEWS_IMPACTS);

function sanitizeM1Charts(raw: unknown): M1ChartsTuple {
  const slots: M1ChartsTuple = ['', '', '', '', ''];
  if (!Array.isArray(raw)) return slots;
  for (let i = 0; i < 5; i += 1) {
    slots[i] = typeof raw[i] === 'string' ? sanitizeChartSource(raw[i]) : '';
  }
  return slots;
}

const FORBIDDEN_RECORD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function sanitizeChecklist(raw: unknown): Record<string, boolean> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const entries = Object.entries(raw as Record<string, unknown>)
    .filter(([key, val]) => {
      const clean = key.trim();
      return (
        clean.length > 0 &&
        !FORBIDDEN_RECORD_KEYS.has(clean) &&
        typeof val === 'boolean'
      );
    })
    .slice(0, 50);
  if (entries.length === 0) return undefined;
  return Object.fromEntries(
    entries.map(([key, val]) => [
      key.trim().slice(0, DB_MAX_TAG_LEN),
      Boolean(val),
    ]),
  );
}

const MAX_INT32 = 2147483647;

function sanitizeTimestamp(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (!trimmed) return fallback;
  const ms = Date.parse(trimmed);
  if (!Number.isFinite(ms)) return fallback;
  const parsed = new Date(ms);
  const year = parsed.getUTCFullYear();
  return year >= 1 && year <= 9999 ? parsed.toISOString() : fallback;
}

function sanitizeNullableTimestamp(raw: unknown): string | null {
  const val = sanitizeTimestamp(raw, '');
  return val || null;
}

function boundedNumber(raw: unknown, maxAbs: number): number | undefined {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return undefined;
  return Math.abs(raw) <= maxAbs ? raw : undefined;
}

function sanitizeAccountsWithRemap(raw: unknown): {
  accounts: TradingAccount[];
  idRemap: Map<string, string>;
} {
  const idRemap = new Map<string, string>();
  if (!Array.isArray(raw)) return { accounts: [], idRemap };
  const nowIso = new Date().toISOString();
  const list: TradingAccount[] = [];
  const seenIds = new Set<string>();
  raw.forEach((item) => {
    if (!item || typeof item !== 'object') return;
    const r = item as Record<string, unknown>;
    const name =
      typeof r.name === 'string'
        ? clampText(r.name.trim(), DB_MAX_ACCOUNT_NAME_LEN)
        : '';
    if (!name) return;
    const rawId = typeof r.id === 'string' ? r.id.trim() : '';
    const normRawId = rawId.toLowerCase();
    const isDuplicateValid = isValidUuid(rawId) && seenIds.has(normRawId);
    const validId =
      isValidUuid(rawId) && !isDuplicateValid ? normRawId : generateUuid();
    seenIds.add(validId);
    if (
      rawId &&
      !isDuplicateValid &&
      (!isValidUuid(rawId) || rawId !== validId) &&
      !idRemap.has(rawId)
    ) {
      idRemap.set(rawId, validId);
    }
    list.push({
      id: validId,
      name,
      description:
        typeof r.description === 'string'
          ? clampText(r.description.trim(), DB_MAX_ACCOUNT_DESC_LEN)
          : '',
      isArchived: Boolean(r.isArchived),
      archivedAt: sanitizeNullableTimestamp(r.archivedAt),
      createdAt: sanitizeTimestamp(r.createdAt, nowIso),
      updatedAt: sanitizeTimestamp(r.updatedAt, nowIso),
      deletedAt: null,
      syncStatus: 'pending',
    });
  });
  return { accounts: list, idRemap };
}

export function sanitizeImportedAccounts(raw: unknown): TradingAccount[] {
  return sanitizeAccountsWithRemap(raw).accounts;
}

export function sanitizeImportedTrades(
  rawData: unknown,
  accountIdRemap?: ReadonlyMap<string, string>,
): Trade[] {
  if (!Array.isArray(rawData)) {
    throw new Error('Imported JSON trades must be an array of trade objects.');
  }
  const nowIso = new Date().toISOString();
  const seenTradeUuids = new Set<string>();

  return rawData.map((item, idx) => {
    if (!item || typeof item !== 'object') {
      throw new Error(`Invalid trade entry at index ${idx}.`);
    }
    const record = item as Record<string, unknown>;

    const dateTime =
      typeof record.dateTime === 'string' && record.dateTime.trim()
        ? clampText(record.dateTime.trim(), DB_MAX_DATE_TIME_LEN)
        : new Date().toISOString().slice(0, 16);

    const pair =
      typeof record.pair === 'string' && record.pair.trim()
        ? clampText(record.pair.trim().toUpperCase(), DB_MAX_PAIR_LEN)
        : 'XAUUSD';

    const session: SessionType = VALID_SESSIONS.has(record.session as SessionType)
      ? (record.session as SessionType)
      : 'London';

    const setup: SetupType = VALID_SETUPS.has(record.setup as SetupType)
      ? (record.setup as SetupType)
      : 'Setup 1';

    const grade: TradeGrade | undefined = VALID_GRADES.has(
      record.grade as TradeGrade,
    )
      ? (record.grade as TradeGrade)
      : undefined;

    const status: TradeStatus = VALID_STATUSES.has(record.status as TradeStatus)
      ? (record.status as TradeStatus)
      : 'Running';

    const aimedRR = boundedNumber(record.aimedRR, 999999.99) ?? 3;

    const closedRR = boundedNumber(record.closedRR, 999999.99);

    const actualGrowthR = boundedNumber(record.actualGrowthR, 999999.99) ?? 0;

    const rawMae = boundedNumber(record.maeR, 999999.9999);
    const maeR =
      rawMae === undefined
        ? undefined
        : Object.is(-Math.abs(rawMae), -0)
          ? 0
          : -Math.abs(rawMae);

    const rawMfe = boundedNumber(record.mfeR, 999999.9999);
    const mfeR = rawMfe === undefined ? undefined : Math.abs(rawMfe);

    const direction: TradeDirection | undefined =
      record.direction === 'Long' || record.direction === 'Short'
        ? record.direction
        : undefined;

    const tags: string[] | undefined = Array.isArray(record.tags)
      ? Array.from(
          new Set(
            record.tags
              .filter((t): t is string => typeof t === 'string')
              .map((t) => clampText(t.trim(), DB_MAX_TAG_LEN))
              .filter(Boolean),
          ),
        ).slice(0, DB_MAX_TAGS_COUNT)
      : undefined;

    const mode: OperatingMode | undefined =
      record.mode === 'live_account'
        ? 'live_account'
        : record.mode === 'rr'
          ? 'rr'
          : undefined;

    const rawAccId =
      typeof record.accountId === 'string' ? record.accountId.trim() : '';
    const mappedAccId = rawAccId ? accountIdRemap?.get(rawAccId) ?? rawAccId : '';
    const accountId =
      mode === 'live_account' && isValidUuid(mappedAccId)
        ? mappedAccId.toLowerCase()
        : mode === 'rr'
          ? null
          : undefined;

    const legacyAccountLabel =
      typeof record.legacyAccountLabel === 'string' &&
      record.legacyAccountLabel.trim()
        ? clampText(
            record.legacyAccountLabel.trim(),
            DB_MAX_LEGACY_ACCOUNT_LEN,
          )
        : typeof record.account === 'string' && record.account.trim()
          ? clampText(record.account.trim(), DB_MAX_LEGACY_ACCOUNT_LEN)
          : undefined;

    const rawUuid = typeof record.uuid === 'string' ? record.uuid.trim() : '';
    const normRawUuid = rawUuid.toLowerCase();
    const tradeUuid =
      isValidUuid(rawUuid) && !seenTradeUuids.has(normRawUuid)
        ? normRawUuid
        : generateUuid();
    seenTradeUuids.add(tradeUuid);

    const base: Trade = {
      uuid: tradeUuid,
      mode,
      accountId,
      legacyAccountLabel,
      dateTime,
      pair,
      direction,
      session,
      setup,
      strategyName:
        typeof record.strategyName === 'string' && record.strategyName.trim()
          ? clampText(record.strategyName.trim(), DB_MAX_STRATEGY_NAME_LEN)
          : undefined,
      grade,
      followedRules:
        typeof record.followedRules === 'boolean' ? record.followedRules : true,
      checklist: sanitizeChecklist(record.checklist),
      aimedRR,
      closedRR,
      reached3R:
        typeof record.reached3R === 'boolean' ? record.reached3R : false,
      status,
      actualGrowthR,
      maeR,
      mfeR,
      m15Chart:
        typeof record.m15Chart === 'string'
          ? sanitizeChartSource(record.m15Chart)
          : '',
      m1Charts: sanitizeM1Charts(record.m1Charts),
      marketCondition: VALID_CONDITIONS.has(
        record.marketCondition as MarketCondition,
      )
        ? (record.marketCondition as MarketCondition)
        : undefined,
      htfBias: VALID_BIASES.has(record.htfBias as HtfBias)
        ? (record.htfBias as HtfBias)
        : undefined,
      liquidityState: VALID_LIQUIDITY.has(
        record.liquidityState as LiquidityState,
      )
        ? (record.liquidityState as LiquidityState)
        : undefined,
      marketStructure: VALID_STRUCTURES.has(
        record.marketStructure as MarketStructure,
      )
        ? (record.marketStructure as MarketStructure)
        : undefined,
      newsImpact: VALID_NEWS.has(record.newsImpact as NewsImpact)
        ? (record.newsImpact as NewsImpact)
        : undefined,
      tags: tags && tags.length > 0 ? tags : undefined,
      notes:
        typeof record.notes === 'string'
          ? clampText(record.notes, DB_MAX_NOTE_LEN)
          : '',
      version:
        typeof record.version === 'number' &&
        Number.isInteger(record.version) &&
        record.version >= 1 &&
        record.version < MAX_INT32
          ? record.version
          : 1,
      updatedAt: sanitizeTimestamp(record.updatedAt, nowIso),
      deletedAt: null,
      syncStatus: 'pending',
    };

    base.importFingerprint =
      typeof record.importFingerprint === 'string' && record.importFingerprint
        ? clampText(record.importFingerprint, DB_MAX_FINGERPRINT_LEN)
        : computeTradeFingerprint(base);

    return base;
  });
}

export function sanitizeDailyNotes(
  raw: unknown,
  accountIdRemap?: ReadonlyMap<string, string>,
): DailyNote[] {
  if (!Array.isArray(raw)) return [];
  const results: DailyNote[] = [];
  const seenNoteUuids = new Set<string>();
  raw.forEach((item) => {
    if (!item || typeof item !== 'object') return;
    const record = item as Record<string, unknown>;
    const date =
      typeof record.date === 'string'
        ? clampText(record.date.trim(), DB_MAX_DATE_KEY_LEN)
        : '';
    const note =
      typeof record.note === 'string'
        ? clampText(record.note.trim(), DB_MAX_NOTE_LEN)
        : '';
    if (!date || !note) return;
    const mood = VALID_MOODS.has(record.mood as DailyNoteMood)
      ? (record.mood as DailyNoteMood)
      : undefined;
    const rawUuid = typeof record.uuid === 'string' ? record.uuid.trim() : '';
    const mode: OperatingMode | undefined =
      record.mode === 'live_account'
        ? 'live_account'
        : record.mode === 'rr'
          ? 'rr'
          : undefined;
    const rawAccId =
      typeof record.accountId === 'string' ? record.accountId.trim() : '';
    const mappedAccId = rawAccId ? accountIdRemap?.get(rawAccId) ?? rawAccId : '';
    const normRawUuid = rawUuid.toLowerCase();
    const noteUuid =
      isValidUuid(rawUuid) && !seenNoteUuids.has(normRawUuid)
        ? normRawUuid
        : generateUuid();
    seenNoteUuids.add(noteUuid);
    results.push({
      date,
      uuid: noteUuid,
      mode,
      accountId:
        mode === 'live_account' && isValidUuid(mappedAccId)
          ? mappedAccId.toLowerCase()
          : mode === 'rr'
            ? null
            : undefined,
      note,
      mood,
      updatedAt: sanitizeTimestamp(record.updatedAt, new Date().toISOString()),
      deletedAt: null,
      syncStatus: 'pending',
    });
  });
  return results;
}

export interface ParsedBackupBundle {
  version: number;
  activeMode?: OperatingMode;
  accounts: TradingAccount[];
  trades: Trade[];
  dailyNotes: DailyNote[];
  settings?: Partial<UserSettings>;
}

export const MAX_BACKUP_FILE_BYTES = 50 * 1024 * 1024;

export function validateBackupFileSize(byteSize: number): void {
  if (!Number.isFinite(byteSize) || byteSize < 0) {
    throw new Error('Invalid backup file size.');
  }
  if (byteSize > MAX_BACKUP_FILE_BYTES) {
    const sizeMb = (byteSize / (1024 * 1024)).toFixed(1);
    const maxMb = Math.round(MAX_BACKUP_FILE_BYTES / (1024 * 1024));
    throw new Error(
      `Backup file is too large (${sizeMb} MB). Maximum supported size is ${maxMb} MB.`,
    );
  }
}

export function parseImportedBackup(rawData: unknown): ParsedBackupBundle {
  if (Array.isArray(rawData)) {
    return {
      version: 1,
      accounts: [],
      trades: sanitizeImportedTrades(rawData),
      dailyNotes: [],
    };
  }
  if (rawData && typeof rawData === 'object') {
    const record = rawData as Record<string, unknown>;
    if (Array.isArray(record.trades)) {
      const settingsObj =
        record.settings &&
        typeof record.settings === 'object' &&
        !Array.isArray(record.settings)
          ? (record.settings as Partial<UserSettings>)
          : undefined;
      const { accounts, idRemap } = sanitizeAccountsWithRemap(record.accounts);
      const trimmedActiveAccId =
        settingsObj && typeof settingsObj.activeAccountId === 'string'
          ? settingsObj.activeAccountId.trim()
          : '';
      const remappedActiveAccId = trimmedActiveAccId
        ? idRemap.get(trimmedActiveAccId) ??
          (isValidUuid(trimmedActiveAccId)
            ? trimmedActiveAccId.toLowerCase()
            : trimmedActiveAccId)
        : '';
      const remappedSettings =
        settingsObj &&
        trimmedActiveAccId &&
        remappedActiveAccId !== trimmedActiveAccId
          ? {
              ...settingsObj,
              activeAccountId: remappedActiveAccId,
            }
          : settingsObj;
      return {
        version: typeof record.version === 'number' ? record.version : 2,
        activeMode:
          record.activeMode === 'live_account'
            ? 'live_account'
            : record.activeMode === 'rr'
              ? 'rr'
              : undefined,
        accounts,
        trades: sanitizeImportedTrades(record.trades, idRemap),
        dailyNotes: sanitizeDailyNotes(record.dailyNotes, idRemap),
        settings: remappedSettings,
      };
    }
  }
  throw new Error(
    'Imported JSON must be a trade array or a valid EdgeJournal backup object.',
  );
}

export interface ImportPreviewStats {
  toAdd: number;
  toUpdate: number;
  skippedDuplicates: number;
  notesCount: number;
  accountsToAdd: number;
}

export async function previewBackupImport(
  bundle: ParsedBackupBundle,
  destinationMode: OperatingMode,
  destinationAccountId: string | null,
): Promise<ImportPreviewStats> {
  const [existingTrades, existingAccounts] = await Promise.all([
    db.trades.toArray(),
    db.accounts.toArray(),
  ]);

  const activeExisting = existingTrades.filter((t) => !t.deletedAt);
  const existingByUuid = new Map<string, Trade>();
  const existingFingerprints = new Set<string>();

  activeExisting.forEach((t) => {
    if (t.uuid) existingByUuid.set(t.uuid.toLowerCase(), t);
    existingFingerprints.add(t.importFingerprint ?? computeTradeFingerprint(t));
  });

  const existingAccountIds = new Set(existingAccounts.map((a) => a.id));
  const accountsToAdd = bundle.accounts.filter(
    (a) => !existingAccountIds.has(a.id),
  ).length;
  const validPreviewAccountIds = new Set([
    ...existingAccounts.filter((a) => !a.deletedAt).map((a) => a.id),
    ...bundle.accounts.filter((a) => !a.deletedAt).map((a) => a.id),
  ]);

  let toAdd = 0;
  let toUpdate = 0;
  let skippedDuplicates = 0;

  bundle.trades.forEach((t) => {
    const { mode: resolvedMode, accountId: resolvedAccId } =
      resolveSafeImportScope(
        t,
        validPreviewAccountIds,
        destinationMode,
        destinationAccountId,
      );
    const fp = computeTradeFingerprint({
      ...t,
      mode: resolvedMode,
      accountId: resolvedAccId,
    });

    const matchedByUuid = t.uuid
      ? existingByUuid.get(t.uuid.toLowerCase())
      : undefined;
    if (matchedByUuid) {
      if (compareIsoTimestamps(t.updatedAt, matchedByUuid.updatedAt) > 0) {
        toUpdate += 1;
      } else {
        skippedDuplicates += 1;
      }
      return;
    }

    if (bundle.version < 3 && existingFingerprints.has(fp)) {
      skippedDuplicates += 1;
      return;
    }

    existingFingerprints.add(fp);
    if (t.uuid) existingByUuid.set(t.uuid.toLowerCase(), t);
    toAdd += 1;
  });

  return {
    toAdd,
    toUpdate,
    skippedDuplicates,
    notesCount: bundle.dailyNotes.length,
    accountsToAdd,
  };
}

export function exportTradesToJson(
  trades: Trade[],
  dailyNotes: DailyNote[] = [],
  accounts: TradingAccount[] = [],
  settings?: UserSettings,
): void {
  const safeTrades = trades.filter((t) => !t.deletedAt);
  const safeNotes = dailyNotes.filter((n) => !n.deletedAt);
  const safeAccounts = accounts.filter((a) => !a.deletedAt);

  // Never include auth credentials or session tokens
  const payload = {
    version: 3,
    exportedAt: new Date().toISOString(),
    activeMode: settings?.activeMode ?? 'rr',
    accounts: safeAccounts,
    trades: safeTrades,
    dailyNotes: safeNotes,
    settings: settings ?? undefined,
  };
  const json = JSON.stringify(payload, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const dateStamp = new Date().toISOString().slice(0, 10);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `edgejournal-backup-${dateStamp}.json`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export function resolveSafeImportScope(
  rawItem: { mode?: OperatingMode; accountId?: string | null },
  validAccountIds: ReadonlySet<string>,
  destinationMode: OperatingMode,
  destinationAccountId: string | null,
): { mode: OperatingMode; accountId: string | null } {
  if (rawItem.mode === 'live_account') {
    if (rawItem.accountId && validAccountIds.has(rawItem.accountId)) {
      return { mode: 'live_account', accountId: rawItem.accountId };
    }
    if (destinationAccountId && validAccountIds.has(destinationAccountId)) {
      return { mode: 'live_account', accountId: destinationAccountId };
    }
    return { mode: 'rr', accountId: null };
  }
  if (rawItem.mode === 'rr') {
    return { mode: 'rr', accountId: null };
  }
  if (
    destinationMode === 'live_account' &&
    destinationAccountId &&
    validAccountIds.has(destinationAccountId)
  ) {
    return { mode: 'live_account', accountId: destinationAccountId };
  }
  return { mode: 'rr', accountId: null };
}

export async function importTradesToDb(
  bundle: ParsedBackupBundle,
  mode: 'merge' | 'overwrite',
  destinationMode: OperatingMode,
  destinationAccountId: string | null,
  opts?: { shouldCancel?: () => boolean; expectedUserId?: string | null },
): Promise<{
  added: number;
  updated: number;
  skipped: number;
  importedSettings?: Partial<UserSettings>;
  activeAccountIds?: string[];
}> {
  return runWithLocalDbSyncLock(async () => {
    const assertActive = () => {
      if (opts?.shouldCancel?.()) {
        throw new Error('Import cancelled because the account workspace changed.');
      }
    };
    const assertExpectedDbUser = async () => {
      if (opts?.expectedUserId === undefined) return;
      const entry = await db.appMeta.get(LAST_USER_META_KEY);
      const currentUser =
        typeof entry?.value === 'string' && entry.value ? entry.value : null;
      if (currentUser !== (opts.expectedUserId ?? null)) {
        throw new Error('Import cancelled because the account workspace changed.');
      }
    };
    assertActive();
    await assertExpectedDbUser();

    const [allTradesSnapshot, allNotesSnapshot, allAccsSnapshot, allAttsSnapshot] =
      await Promise.all([
        db.trades.toArray(),
        db.scopedDailyNotes.toArray(),
        db.accounts.toArray(),
        db.attachments.toArray(),
      ]);
    assertActive();
    await assertExpectedDbUser();
    const nowIso = nextMonotonicIsoTimestamp(
      ...allTradesSnapshot.map((t) => t.updatedAt),
      ...allNotesSnapshot.map((n) => n.updatedAt),
      ...allAccsSnapshot.map((a) => a.updatedAt),
      ...allAttsSnapshot.map((att) => att.updatedAt),
    );

  const incomingR2Keys = new Set<string>();
  const incomingTradeUuids = new Set<string>();
  if (mode === 'overwrite') {
    for (const t of bundle.trades) {
      if (t.uuid) {
        incomingTradeUuids.add(t.uuid.toLowerCase());
      }
      if (t.m15Chart.trim().startsWith('r2://')) {
        incomingR2Keys.add(t.m15Chart.trim().slice(5));
      }
      for (const m1 of t.m1Charts ?? []) {
        if (m1.trim().startsWith('r2://')) {
          incomingR2Keys.add(m1.trim().slice(5));
        }
      }
    }
  }

  const importedAccIds = new Set(bundle.accounts.map((a) => a.id));
  const accountsToPut: TradingAccount[] = [];
  if (mode === 'overwrite') {
    for (const acc of bundle.accounts) {
      accountsToPut.push({
        ...acc,
        deletedAt: null,
        updatedAt: nowIso,
        syncStatus: 'pending',
      });
    }
  } else if (bundle.accounts.length > 0) {
    const existingAccMap = new Map(
      allAccsSnapshot.map((a) => [a.id.toLowerCase(), a]),
    );
    for (const acc of bundle.accounts) {
      assertActive();
      const existingAcc = existingAccMap.get(acc.id.toLowerCase());
      const resurrectingDeleted = Boolean(existingAcc?.deletedAt);
      if (
        !existingAcc ||
        resurrectingDeleted ||
        compareIsoTimestamps(acc.updatedAt, existingAcc.updatedAt) > 0
      ) {
        accountsToPut.push({
          ...acc,
          id: existingAcc?.id ?? acc.id,
          deletedAt: null,
          updatedAt: resurrectingDeleted ? nowIso : acc.updatedAt,
          syncStatus: 'pending',
        });
      }
    }
  }

  const validAccountIds =
    mode === 'overwrite'
      ? importedAccIds
      : new Set([
          ...allAccsSnapshot.filter((a) => !a.deletedAt).map((a) => a.id),
          ...bundle.accounts.map((a) => a.id),
        ]);

  const attsByTradeUuid = new Map<string, TradeAttachment[]>();
  const attUpdatesForOverwrite: Array<{
    id: string;
    patch: Partial<TradeAttachment>;
  }> = [];
  for (const att of allAttsSnapshot) {
    let effectiveAtt = att;
    if (mode === 'overwrite') {
      if (
        att.r2Key &&
        incomingR2Keys.has(att.r2Key) &&
        incomingTradeUuids.has(att.tradeUuid.toLowerCase())
      ) {
        if (att.deletedAt) {
          const patch: Partial<TradeAttachment> = {
            deletedAt: null,
            updatedAt: nowIso,
            uploadStatus: 'pending',
          };
          attUpdatesForOverwrite.push({ id: att.id, patch });
          effectiveAtt = { ...att, ...patch };
        }
      } else if (!att.deletedAt) {
        const patch: Partial<TradeAttachment> = {
          deletedAt: nowIso,
          updatedAt: nowIso,
        };
        attUpdatesForOverwrite.push({ id: att.id, patch });
        effectiveAtt = { ...att, ...patch };
      }
    }
    const attTradeKey = effectiveAtt.tradeUuid.toLowerCase();
    const list = attsByTradeUuid.get(attTradeKey) ?? [];
    list.push(effectiveAtt);
    attsByTradeUuid.set(attTradeKey, list);
  }

  const existingByUuid = new Map<string, Trade>();
  const existingFingerprints = new Set<string>();
  allTradesSnapshot.forEach((t) => {
    const normUuid = t.uuid?.toLowerCase();
    if (!t.deletedAt) {
      if (normUuid) existingByUuid.set(normUuid, t);
      existingFingerprints.add(t.importFingerprint ?? computeTradeFingerprint(t));
    } else if (normUuid && !existingByUuid.has(normUuid)) {
      existingByUuid.set(normUuid, t);
    }
  });

  let added = 0;
  let updated = 0;
  let skipped = 0;
  const tradesToPut: Trade[] = [];
  const tradesToAdd: Trade[] = [];
  const preparedAttsToPut: TradeAttachment[] = [];

  for (const rawTrade of bundle.trades) {
    assertActive();
    const { mode: tradeMode, accountId: tradeAccountId } =
      resolveSafeImportScope(
        rawTrade,
        validAccountIds,
        destinationMode,
        destinationAccountId,
      );

    const fingerprint = computeTradeFingerprint({
      ...rawTrade,
      mode: tradeMode,
      accountId: tradeAccountId,
    });

    const { id: _unusedId, ...rest } = rawTrade;
    const candidate: Trade = {
      ...rest,
      uuid: rawTrade.uuid ?? generateUuid(),
      mode: tradeMode,
      accountId: tradeAccountId,
      importFingerprint: fingerprint,
      updatedAt:
        mode === 'overwrite' ? nowIso : rawTrade.updatedAt ?? nowIso,
      deletedAt: null,
      syncStatus: 'pending',
    };

    const match = candidate.uuid
      ? existingByUuid.get(candidate.uuid.toLowerCase())
      : undefined;

    if (match && match.id !== undefined) {
      if (
        mode === 'overwrite' ||
        match.deletedAt ||
        compareIsoTimestamps(candidate.updatedAt, match.updatedAt) > 0
      ) {
        const targetUuid = match.uuid ?? candidate.uuid!;
        const prepared = await computePreparedAttachmentsForTrade(
          {
            ...candidate,
            uuid: targetUuid,
            id: match.id,
            updatedAt:
              mode === 'overwrite' || match.deletedAt
                ? nowIso
                : candidate.updatedAt,
            version: (match.version ?? 1) + 1,
          },
          attsByTradeUuid.get(targetUuid.toLowerCase()) ?? [],
          undefined,
          { shouldCancel: opts?.shouldCancel },
        );
        assertActive();
        tradesToPut.push(prepared.trade);
        preparedAttsToPut.push(...prepared.attachmentsToPut);
        if (match.deletedAt) {
          added += 1;
        } else {
          updated += 1;
        }
      } else {
        skipped += 1;
      }
      continue;
    }

    if (
      mode === 'merge' &&
      bundle.version < 3 &&
      existingFingerprints.has(fingerprint)
    ) {
      skipped += 1;
      continue;
    }

    existingFingerprints.add(fingerprint);
    const prepared = await computePreparedAttachmentsForTrade(
      candidate,
      attsByTradeUuid.get(candidate.uuid!.toLowerCase()) ?? [],
      undefined,
      { shouldCancel: opts?.shouldCancel },
    );
    assertActive();
    tradesToAdd.push(prepared.trade);
    preparedAttsToPut.push(...prepared.attachmentsToPut);
    if (prepared.trade.uuid) {
      existingByUuid.set(prepared.trade.uuid.toLowerCase(), prepared.trade);
    }
    added += 1;
  }

  const notesToPutByKey = new Map<string, DailyNote & { key: string }>();
  const acceptedSourceUpdatedAtByKey = new Map<string, string | undefined>();
  const tombstonedScopeKeys = new Set(
    allNotesSnapshot.filter((n) => Boolean(n.deletedAt)).map((n) => n.key),
  );
  if (bundle.dailyNotes.length > 0) {
    assertActive();
    const existingNoteByKey = new Map(allNotesSnapshot.map((n) => [n.key, n]));
    const uuidOwnerKey = new Map<string, string>();
    for (const en of allNotesSnapshot) {
      if (en.uuid) uuidOwnerKey.set(en.uuid.toLowerCase(), en.key);
    }

    for (const n of bundle.dailyNotes) {
      const { mode: noteMode, accountId: noteAccId } = resolveSafeImportScope(
        n,
        validAccountIds,
        destinationMode,
        destinationAccountId,
      );
      const scopeKey = buildDailyNoteScopeKey(noteMode, noteAccId, n.date);
      const existing = existingNoteByKey.get(scopeKey);
      const prevAcceptedSourceUpdatedAt = acceptedSourceUpdatedAtByKey.get(scopeKey);

      if (notesToPutByKey.has(scopeKey)) {
        if (compareIsoTimestamps(n.updatedAt, prevAcceptedSourceUpdatedAt) <= 0) {
          continue;
        }
      } else if (
        mode === 'merge' &&
        existing &&
        !existing.deletedAt &&
        compareIsoTimestamps(n.updatedAt, existing.updatedAt) <= 0
      ) {
        continue;
      }

      let noteUuid = existing?.uuid ?? n.uuid ?? generateUuid();
      const owner = uuidOwnerKey.get(noteUuid.toLowerCase());
      if (owner !== undefined && owner !== scopeKey) {
        noteUuid = generateUuid();
      }
      uuidOwnerKey.set(noteUuid.toLowerCase(), scopeKey);
      const nextNote: DailyNote & { key: string } = {
        ...n,
        uuid: noteUuid,
        mode: noteMode,
        accountId: noteAccId,
        key: scopeKey,
        deletedAt: null,
        updatedAt:
          mode === 'overwrite' || tombstonedScopeKeys.has(scopeKey)
            ? nowIso
            : n.updatedAt ?? nowIso,
        syncStatus: 'pending' as const,
      };
      notesToPutByKey.set(scopeKey, nextNote);
      acceptedSourceUpdatedAtByKey.set(scopeKey, n.updatedAt);
      existingNoteByKey.set(scopeKey, nextNote);
    }
  }
  const notesToPut = Array.from(notesToPutByKey.values());

  assertActive();
  const txTables =
    opts?.expectedUserId !== undefined
      ? [db.trades, db.scopedDailyNotes, db.accounts, db.attachments, db.appMeta]
      : [db.trades, db.scopedDailyNotes, db.accounts, db.attachments];
  await db.transaction('rw', txTables, async () => {
    assertActive();
    await assertExpectedDbUser();
      if (mode === 'overwrite') {
        for (const t of allTradesSnapshot) {
          if (t.id !== undefined && !t.deletedAt) {
            await db.trades.update(t.id, {
              deletedAt: nowIso,
              updatedAt: nowIso,
              version: (t.version ?? 1) + 1,
              syncStatus: 'pending',
            });
          }
        }
        for (const n of allNotesSnapshot) {
          if (!n.deletedAt) {
            await db.scopedDailyNotes.put({
              ...n,
              key: n.key ?? buildDailyNoteScopeKey(n.mode, n.accountId, n.date),
              deletedAt: nowIso,
              updatedAt: nowIso,
              syncStatus: 'pending',
            });
          }
        }
        for (const u of attUpdatesForOverwrite) {
          await db.attachments.update(u.id, u.patch);
        }
        for (const acc of allAccsSnapshot) {
          if (!importedAccIds.has(acc.id) && !acc.deletedAt) {
            await db.accounts.put({
              ...acc,
              deletedAt: nowIso,
              updatedAt: nowIso,
              syncStatus: 'pending',
            });
          }
        }
      }

      if (accountsToPut.length > 0) {
        if (mode === 'overwrite') {
          await db.accounts.bulkPut(accountsToPut);
        } else {
          for (const acc of accountsToPut) {
            await db.accounts.put(acc);
          }
        }
      }
      for (const t of tradesToPut) {
        await db.trades.put(t);
      }
      for (const t of tradesToAdd) {
        await db.trades.add(t);
      }
      for (const att of preparedAttsToPut) {
        await db.attachments.put(att);
      }
      if (notesToPut.length > 0) {
        await db.scopedDailyNotes.bulkPut(notesToPut);
      }
    },
  );

    return {
      added,
      updated,
      skipped,
      importedSettings: mode === 'overwrite' ? bundle.settings : undefined,
      ...(mode === 'overwrite'
        ? { activeAccountIds: Array.from(validAccountIds) }
        : {}),
    };
  });
}
