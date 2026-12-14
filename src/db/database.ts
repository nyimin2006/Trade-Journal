import Dexie, { type EntityTable } from 'dexie';
import type {
  AppMetaEntry,
  DailyNote,
  OperatingMode,
  Trade,
  TradeAttachment,
  TradingAccount,
} from '../types/trade';

export function buildDailyNoteScopeKey(
  mode: OperatingMode | undefined,
  accountId: string | null | undefined,
  date: string,
): string {
  const scope =
    mode === 'live_account' && accountId
      ? `live_account:${accountId}`
      : 'rr';
  return `${scope}:${date}`;
}

function generateUuid(): string {
  if (
    typeof crypto !== 'undefined' &&
    typeof crypto.randomUUID === 'function'
  ) {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

const db = new Dexie('TradeJournalDB') as Dexie & {
  trades: EntityTable<Trade, 'id'>;
  scopedDailyNotes: EntityTable<DailyNote & { key: string }, 'key'>;
  accounts: EntityTable<TradingAccount, 'id'>;
  attachments: EntityTable<TradeAttachment, 'id'>;
  appMeta: EntityTable<AppMetaEntry, 'key'>;
};

// Index only string/date fields — never boolean fields (IndexedDB throws DataError on boolean keys)
db.version(1).stores({
  trades: '++id, dateTime, pair, session, setup, status',
});

db.version(2).stores({
  trades: '++id, dateTime, pair, session, setup, status, account, grade',
  dailyNotes: 'date',
});

db.version(3)
  .stores({
    trades:
      '++id, uuid, mode, accountId, dateTime, pair, session, setup, status, grade, importFingerprint, updatedAt',
    dailyNotes: 'date, uuid, mode, accountId, updatedAt',
    accounts: 'id, name, updatedAt',
    attachments:
      'id, tradeUuid, [tradeUuid+slot], r2Key, uploadStatus, updatedAt',
    syncQueue: '++id, entityType, entityId, createdAt',
    appMeta: 'key',
  })
  .upgrade(async (tx) => {
    const nowIso = new Date().toISOString();

    await tx
      .table('trades')
      .toCollection()
      .modify((raw: Record<string, unknown>) => {
        if (!raw.uuid || typeof raw.uuid !== 'string') {
          raw.uuid = generateUuid();
        }
        if (raw.mode !== 'rr' && raw.mode !== 'live_account') {
          raw.mode = 'rr';
          raw.accountId = null;
        }
        if (raw.mode === 'rr') {
          raw.accountId = null;
        }
        if (
          typeof raw.account === 'string' &&
          raw.account.trim() &&
          !raw.legacyAccountLabel
        ) {
          raw.legacyAccountLabel = raw.account.trim();
        }
        if (typeof raw.version !== 'number') {
          raw.version = 1;
        }
        if (!raw.updatedAt || typeof raw.updatedAt !== 'string') {
          raw.updatedAt = nowIso;
        }
        if (!raw.syncStatus) {
          raw.syncStatus = 'pending';
        }
      });

    await tx
      .table('dailyNotes')
      .toCollection()
      .modify((raw: Record<string, unknown>) => {
        if (!raw.uuid || typeof raw.uuid !== 'string') {
          raw.uuid = generateUuid();
        }
        if (raw.mode !== 'rr' && raw.mode !== 'live_account') {
          raw.mode = 'rr';
          raw.accountId = null;
        }
        if (!raw.updatedAt || typeof raw.updatedAt !== 'string') {
          raw.updatedAt = nowIso;
        }
        if (!raw.syncStatus) {
          raw.syncStatus = 'pending';
        }
      });
  });

db.version(4)
  .stores({
    trades:
      '++id, uuid, mode, accountId, dateTime, pair, session, setup, status, grade, importFingerprint, updatedAt',
    dailyNotes: 'date, uuid, mode, accountId, updatedAt',
    scopedDailyNotes: 'key, date, uuid, mode, accountId, updatedAt',
    accounts: 'id, name, updatedAt',
    attachments:
      'id, tradeUuid, [tradeUuid+slot], r2Key, uploadStatus, updatedAt',
    syncQueue: '++id, entityType, entityId, createdAt',
    appMeta: 'key',
  })
  .upgrade(async (tx) => {
    const nowIso = new Date().toISOString();
    const existing = (await tx.table('dailyNotes').toArray()) as DailyNote[];
    const migrated = existing.map((n) => {
      const mode: OperatingMode =
        n.mode === 'live_account' && n.accountId ? 'live_account' : 'rr';
      const accountId = mode === 'live_account' ? n.accountId ?? null : null;
      return {
        ...n,
        uuid: n.uuid ?? generateUuid(),
        mode,
        accountId,
        key: buildDailyNoteScopeKey(mode, accountId, n.date),
        updatedAt: n.updatedAt || nowIso,
        syncStatus: n.syncStatus ?? 'pending',
      };
    });
    if (migrated.length > 0) {
      await tx.table('scopedDailyNotes').bulkPut(migrated);
    }
  });

db.version(5).stores({
  trades:
    '++id, uuid, mode, accountId, dateTime, pair, session, setup, status, grade, importFingerprint, updatedAt',
  dailyNotes: null,
  scopedDailyNotes: 'key, date, uuid, mode, accountId, updatedAt',
  accounts: 'id, name, updatedAt',
  attachments:
    'id, tradeUuid, [tradeUuid+slot], r2Key, uploadStatus, updatedAt',
  syncQueue: '++id, entityType, entityId, createdAt',
  appMeta: 'key',
});

db.version(6).stores({
  trades:
    '++id, uuid, mode, accountId, dateTime, pair, session, setup, status, grade, importFingerprint, updatedAt',
  scopedDailyNotes: 'key, date, uuid, mode, accountId, updatedAt',
  accounts: 'id, name, updatedAt',
  attachments:
    'id, tradeUuid, [tradeUuid+slot], r2Key, uploadStatus, updatedAt',
  syncQueue: null,
  appMeta: 'key',
});

export { db, generateUuid };
