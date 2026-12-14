import { describe, expect, spyOn, test } from 'bun:test';
import { db } from '../src/db/database';
import { computeTradeFingerprint } from '../src/lib/cloudSync';
import {
  DB_MAX_EXTERNAL_URL_LEN,
  DB_MAX_NOTE_LEN,
  DB_MAX_PAIR_LEN,
  DB_MAX_TAGS_COUNT,
} from '../src/lib/dbLimits';
import { toRemoteTrade } from '../src/lib/syncHelpers';
import type { Trade } from '../src/types/trade';
import { isSafeHttpUrl } from '../src/utils/image';
import {
  MAX_BACKUP_FILE_BYTES,
  importTradesToDb,
  parseImportedBackup,
  previewBackupImport,
  resolveSafeImportScope,
  sanitizeDailyNotes,
  validateBackupFileSize,
} from '../src/utils/jsonBackup';

const sampleTrade: Trade = {
  id: 1,
  uuid: 'u-1',
  mode: 'rr',
  accountId: null,
  dateTime: '2026-10-01T14:30',
  pair: 'EURUSD',
  direction: 'Long',
  session: 'NY',
  setup: 'Setup 1',
  grade: 'A',
  aimedRR: 3,
  closedRR: 3,
  actualGrowthR: 3,
  status: 'TP Hit',
  reached3R: true,
  followedRules: true,
  checklist: {},
  notes: 'Clean entry',
  m15Chart: '',
  m1Charts: ['', '', '', '', ''],
};

describe('jsonBackup & trade fingerprints', () => {
  test('computeTradeFingerprint is stable across local IDs, notes edits, and separates modes/accounts', () => {
    const fp1 = computeTradeFingerprint(sampleTrade);
    const fp1Clone = computeTradeFingerprint({
      ...sampleTrade,
      id: 99,
      uuid: 'u-99',
      notes: 'Completely rewritten post-trade note should not duplicate on import',
    });
    const fpLive1 = computeTradeFingerprint({
      ...sampleTrade,
      mode: 'live_account',
      accountId: 'acc-1',
    });
    const fpLive2 = computeTradeFingerprint({
      ...sampleTrade,
      mode: 'live_account',
      accountId: 'acc-2',
    });

    expect(fp1).toBe(fp1Clone);
    expect(fp1).not.toBe(fpLive1);
    expect(fpLive1).not.toBe(fpLive2);
  });

  test('parseImportedBackup supports v1, v2, v3, Asia/Sydney sessions, and normalizes maeR/mfeR signs', () => {
    const v1 = parseImportedBackup([
      { ...sampleTrade, session: 'Sydney', maeR: 0.55, mfeR: -4.2 },
    ]);
    expect(v1.version).toBe(1);
    expect(v1.trades).toHaveLength(1);
    expect(v1.trades[0].session).toBe('Sydney');
    expect(v1.trades[0].maeR).toBe(-0.55);
    expect(v1.trades[0].mfeR).toBe(4.2);

    const { mode: _legacyMode, accountId: _legacyAcc, ...legacyV2Base } =
      sampleTrade;
    const v2 = parseImportedBackup({
      version: 2,
      trades: [{ ...legacyV2Base, account: 'Prop A' }],
      dailyNotes: [{ date: '2026-10-01', note: 'Solid day' }],
    });
    expect(v2.trades).toHaveLength(1);
    expect(v2.trades[0].legacyAccountLabel).toBe('Prop A');
    expect(v2.trades[0].mode).toBeUndefined();

    const v3 = parseImportedBackup({
      version: 3,
      trades: [{ ...sampleTrade, mode: 'live_account', accountId: 'acc-1' }],
      accounts: [
        {
          id: 'acc-1',
          name: 'Main Live',
          description: '',
          isArchived: false,
          createdAt: '2026-10-01T00:00:00Z',
          updatedAt: '2026-10-01T00:00:00Z',
        },
      ],
      dailyNotes: [{ date: '2026-10-01', note: 'Good' }, { invalid: true }],
    });
    expect(v3.version).toBe(3);
    expect(v3.accounts).toHaveLength(1);
    expect(v3.trades[0].mode).toBe('live_account');
    expect(v3.dailyNotes).toHaveLength(1);
  });

  test('sanitizeDailyNotes drops malformed items cleanly', () => {
    const cleaned = sanitizeDailyNotes([
      { date: '2026-10-01', note: 'Keep' },
      { note: 'Missing date' },
      null,
    ]);
    expect(cleaned).toHaveLength(1);
    expect(cleaned[0].date).toBe('2026-10-01');
  });

  test('resolveSafeImportScope prevents orphaned accountId foreign keys', () => {
    const valid = new Set(['acc-valid']);

    expect(
      resolveSafeImportScope(
        { mode: 'live_account', accountId: 'acc-valid' },
        valid,
        'rr',
        null,
      ),
    ).toEqual({ mode: 'live_account', accountId: 'acc-valid' });

    expect(
      resolveSafeImportScope(
        { mode: 'live_account', accountId: 'acc-missing' },
        valid,
        'live_account',
        'acc-valid',
      ),
    ).toEqual({ mode: 'live_account', accountId: 'acc-valid' });

    expect(
      resolveSafeImportScope(
        { mode: 'live_account', accountId: 'acc-missing' },
        valid,
        'rr',
        null,
      ),
    ).toEqual({ mode: 'rr', accountId: null });

    expect(
      resolveSafeImportScope({}, valid, 'live_account', 'acc-valid'),
    ).toEqual({ mode: 'live_account', accountId: 'acc-valid' });
  });

  test('validates/remaps invalid UUIDs on v3, preserves v2 undefined note mode, and preserves v3 duplicate-fingerprint trades', async () => {
    const v2Bundle = parseImportedBackup({
      version: 2,
      trades: [sampleTrade],
      dailyNotes: [{ date: '2026-10-01', note: 'Legacy note' }],
    });
    expect(v2Bundle.dailyNotes[0].mode).toBeUndefined();

    const v3Bundle = parseImportedBackup({
      version: 3,
      accounts: [
        {
          id: 'bad-account-id',
          name: 'Prop Account',
          description: '',
          isArchived: false,
          createdAt: '2026-10-01T00:00:00Z',
          updatedAt: '2026-10-01T00:00:00Z',
        },
      ],
      trades: [
        {
          ...sampleTrade,
          uuid: 'invalid-trade-uuid-1',
          mode: 'live_account',
          accountId: 'bad-account-id',
        },
        {
          ...sampleTrade,
          uuid: '550e8400-e29b-41d4-a716-446655440111',
          mode: 'live_account',
          accountId: 'bad-account-id',
        },
      ],
    });
    expect(v3Bundle.accounts[0].id).not.toBe('bad-account-id');
    expect(v3Bundle.trades[0].uuid).not.toBe('invalid-trade-uuid-1');
    expect(v3Bundle.trades[0].accountId).toBe(v3Bundle.accounts[0].id);
    expect(v3Bundle.trades[1].uuid).toBe(
      '550e8400-e29b-41d4-a716-446655440111',
    );
    expect(v3Bundle.trades[1].accountId).toBe(v3Bundle.accounts[0].id);

    const tradesSpy = spyOn(db.trades, 'toArray').mockResolvedValue([
      {
        ...sampleTrade,
        id: 1,
        uuid: '550e8400-e29b-41d4-a716-446655440222',
        mode: 'live_account',
        accountId: v3Bundle.accounts[0].id,
      },
    ]);
    const accountsSpy = spyOn(db.accounts, 'toArray').mockResolvedValue(
      v3Bundle.accounts,
    );
    try {
      const previewStats = await previewBackupImport(
        v3Bundle,
        'live_account',
        v3Bundle.accounts[0].id,
      );
      // Both v3 trades share identical attributes/fingerprint with existing local trade, yet distinct UUIDs -> preserved (toAdd: 2)
      expect(previewStats.toAdd).toBe(2);
      expect(previewStats.skippedDuplicates).toBe(0);
    } finally {
      tradesSpy.mockRestore();
      accountsSpy.mockRestore();
    }
  });

  test('deduplicates repeated UUIDs across accounts, trades, and daily notes within a single backup file', () => {
    const dupAccountUuid = '550e8400-e29b-41d4-a716-446655440301';
    const dupTradeUuid = '550e8400-e29b-41d4-a716-446655440302';
    const dupNoteUuid = '550e8400-e29b-41d4-a716-446655440303';

    const bundle = parseImportedBackup({
      version: 3,
      accounts: [
        {
          id: dupAccountUuid,
          name: 'Account A',
          description: '',
          isArchived: false,
          createdAt: '2026-10-01T00:00:00Z',
          updatedAt: '2026-10-01T00:00:00Z',
        },
        {
          id: dupAccountUuid,
          name: 'Account B',
          description: '',
          isArchived: false,
          createdAt: '2026-10-01T00:00:00Z',
          updatedAt: '2026-10-01T00:00:00Z',
        },
      ],
      trades: [
        { ...sampleTrade, uuid: dupTradeUuid, mode: 'rr', accountId: null, version: 1.5 },
        { ...sampleTrade, uuid: dupTradeUuid, mode: 'rr', accountId: null, version: 1.5 },
      ],
      dailyNotes: [
        { date: '2026-10-01', uuid: dupNoteUuid, note: 'First' },
        { date: '2026-10-02', uuid: dupNoteUuid, note: 'Second' },
      ],
    });

    expect(new Set(bundle.accounts.map((a) => a.id)).size).toBe(2);
    expect(new Set(bundle.trades.map((t) => t.uuid)).size).toBe(2);
    expect(new Set(bundle.dailyNotes.map((n) => n.uuid)).size).toBe(2);
  });

  test('importTradesToDb in merge mode resurrects soft-deleted trades by UUID instead of creating duplicate rows', async () => {
    const targetUuid = '550e8400-e29b-41d4-a716-446655440999';
    const deletedLocalTrade: Trade = {
      ...sampleTrade,
      id: 42,
      uuid: targetUuid,
      mode: 'rr',
      accountId: null,
      deletedAt: '2026-10-02T00:00:00Z',
      version: 2,
      updatedAt: '2026-10-02T00:00:00Z',
    };
    const putCalls: Trade[] = [];
    const addCalls: Trade[] = [];

    const txSpy = spyOn(db, 'transaction').mockImplementation(((
      ...args: unknown[]
    ) => {
      const cb = args[args.length - 1] as () => Promise<unknown>;
      return cb();
    }) as unknown as typeof db.transaction);
    const accSpy = spyOn(db.accounts, 'toArray').mockResolvedValue([]);
    const notesToArraySpy = spyOn(db.scopedDailyNotes, 'toArray').mockResolvedValue([]);
    const tradesToArraySpy = spyOn(db.trades, 'toArray').mockResolvedValue([
      deletedLocalTrade,
    ]);
    const tradesPutSpy = spyOn(db.trades, 'put').mockImplementation((async (
      item: Trade,
    ) => {
      putCalls.push(item);
      return item.id ?? 42;
    }) as typeof db.trades.put);
    const tradesAddSpy = spyOn(db.trades, 'add').mockImplementation((async (
      item: Trade,
    ) => {
      addCalls.push(item);
      return 99;
    }) as typeof db.trades.add);
    const attToArraySpy = spyOn(db.attachments, 'toArray').mockResolvedValue([]);

    try {
      const bundle = parseImportedBackup({
        version: 3,
        trades: [
          {
            ...sampleTrade,
            uuid: targetUuid,
            mode: 'rr',
            accountId: null,
            updatedAt: '2026-10-01T00:00:00Z',
          },
        ],
      });
      const result = await importTradesToDb(bundle, 'merge', 'rr', null);
      expect(result).toEqual({
        added: 1,
        updated: 0,
        skipped: 0,
        importedSettings: undefined,
      });
      expect(addCalls).toEqual([]);
      expect(putCalls).toHaveLength(1);
      expect(putCalls[0].id).toBe(42);
      expect(putCalls[0].uuid).toBe(targetUuid);
      expect(putCalls[0].deletedAt).toBeNull();
      expect(putCalls[0].version).toBe(3);
      expect(
        Boolean(
          putCalls[0].updatedAt &&
            deletedLocalTrade.updatedAt &&
            putCalls[0].updatedAt > deletedLocalTrade.updatedAt,
        ),
      ).toBe(true);
    } finally {
      txSpy.mockRestore();
      accSpy.mockRestore();
      notesToArraySpy.mockRestore();
      tradesToArraySpy.mockRestore();
      tradesPutSpy.mockRestore();
      tradesAddSpy.mockRestore();
      attToArraySpy.mockRestore();
    }
  });

  test('importTradesToDb in merge mode resurrects soft-deleted Live Accounts with fresh updatedAt so their trades stay scoped', async () => {
    const accId = '550e8400-e29b-41d4-a716-446655440880';
    const tradeUuid = '550e8400-e29b-41d4-a716-446655440888';
    const tombstoneUpdatedAt = '2026-10-02T00:00:00Z';
    let currentAcc = {
      id: accId,
      name: 'Main Live',
      description: '',
      isArchived: false,
      createdAt: '2026-10-01T00:00:00Z',
      updatedAt: tombstoneUpdatedAt,
      deletedAt: tombstoneUpdatedAt as string | null,
      syncStatus: 'pending' as const,
    };
    const putAccCalls: Array<typeof currentAcc> = [];
    const addedTrades: Trade[] = [];

    const txSpy = spyOn(db, 'transaction').mockImplementation(((
      ...args: unknown[]
    ) => {
      const cb = args[args.length - 1] as () => Promise<unknown>;
      return cb();
    }) as unknown as typeof db.transaction);
    const accPutSpy = spyOn(db.accounts, 'put').mockImplementation((async (
      acc: typeof currentAcc,
    ) => {
      currentAcc = acc;
      putAccCalls.push(acc);
      return acc.id;
    }) as typeof db.accounts.put);
    const accToArraySpy = spyOn(db.accounts, 'toArray').mockImplementation(
      async () => [currentAcc],
    );
    const notesToArraySpy = spyOn(db.scopedDailyNotes, 'toArray').mockResolvedValue([]);
    const tradesToArraySpy = spyOn(db.trades, 'toArray').mockResolvedValue([]);
    const tradesAddSpy = spyOn(db.trades, 'add').mockImplementation((async (
      item: Trade,
    ) => {
      addedTrades.push(item);
      return 101;
    }) as typeof db.trades.add);
    const attToArraySpy = spyOn(db.attachments, 'toArray').mockResolvedValue([]);

    try {
      const bundle = parseImportedBackup({
        version: 3,
        accounts: [
          {
            id: accId,
            name: 'Main Live',
            description: '',
            isArchived: false,
            createdAt: '2026-10-01T00:00:00Z',
            updatedAt: '2026-10-01T00:00:00Z',
          },
        ],
        trades: [
          {
            ...sampleTrade,
            uuid: tradeUuid,
            mode: 'live_account',
            accountId: accId,
            updatedAt: '2026-10-01T00:00:00Z',
          },
        ],
      });

      const result = await importTradesToDb(bundle, 'merge', 'rr', null);
      expect(result.added).toBe(1);
      expect(putAccCalls).toHaveLength(1);
      expect(putAccCalls[0].deletedAt).toBeNull();
      expect(putAccCalls[0].updatedAt > tombstoneUpdatedAt).toBe(true);
      expect(addedTrades).toHaveLength(1);
      expect(addedTrades[0].mode).toBe('live_account');
      expect(addedTrades[0].accountId).toBe(accId);
    } finally {
      txSpy.mockRestore();
      accPutSpy.mockRestore();
      accToArraySpy.mockRestore();
      notesToArraySpy.mockRestore();
      tradesToArraySpy.mockRestore();
      tradesAddSpy.mockRestore();
      attToArraySpy.mockRestore();
    }
  });

  test('duplicate valid account UUIDs keep first account trades intact and overwrite mode marks resurrected r2 attachments pending', async () => {
    const sharedAccUuid = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const tradeUuid = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const r2Key = 'users/11111111-1111-4111-8111-111111111111/trades/t/m15.jpg';
    const dupBundle = parseImportedBackup({
      version: 3,
      accounts: [
        {
          id: sharedAccUuid,
          name: 'Account A',
          description: '',
          isArchived: false,
          createdAt: '2026-10-01T00:00:00Z',
          updatedAt: '2026-10-01T00:00:00Z',
        },
        {
          id: sharedAccUuid,
          name: 'Account B',
          description: '',
          isArchived: false,
          createdAt: '2026-10-01T00:00:00Z',
          updatedAt: '2026-10-01T00:00:00Z',
        },
      ],
      trades: [
        {
          ...sampleTrade,
          uuid: tradeUuid,
          mode: 'live_account',
          accountId: sharedAccUuid,
          m15Chart: `r2://${r2Key}`,
        },
      ],
    });

    expect(dupBundle.accounts).toHaveLength(2);
    expect(dupBundle.accounts[0].id).toBe(sharedAccUuid);
    expect(dupBundle.accounts[1].id).not.toBe(sharedAccUuid);
    expect(dupBundle.trades[0].accountId).toBe(sharedAccUuid);

    const txSpy = spyOn(db, 'transaction').mockImplementation(((
      ...args: unknown[]
    ) => {
      const cb = args[args.length - 1] as () => Promise<unknown>;
      return cb();
    }) as unknown as typeof db.transaction);
    const updatedAtts: Array<Record<string, unknown>> = [];
    const tradesToArraySpy = spyOn(db.trades, 'toArray').mockResolvedValue([]);
    const tradesAddSpy = spyOn(db.trades, 'add').mockResolvedValue(202);
    const notesToArraySpy = spyOn(db.scopedDailyNotes, 'toArray').mockResolvedValue([]);
    const accToArraySpy = spyOn(db.accounts, 'toArray').mockResolvedValue([]);
    const accBulkPutSpy = spyOn(db.accounts, 'bulkPut').mockResolvedValue('');
    const attToArraySpy = spyOn(db.attachments, 'toArray').mockResolvedValue([
      {
        id: 'att-r2-1',
        tradeUuid,
        slot: 'm15',
        sortOrder: 0,
        label: 'M15 Chart',
        sourceType: 'r2',
        r2Key,
        externalUrl: null,
        localDataUrl: null,
        uploadStatus: 'uploaded',
        updatedAt: '2026-10-01T00:00:00Z',
        deletedAt: '2026-10-02T00:00:00Z',
      },
    ]);
    const attWhereSpy = spyOn(db.attachments, 'where').mockImplementation((() => ({
      equals: () => ({
        toArray: async () => [
          {
            id: 'att-r2-1',
            tradeUuid,
            slot: 'm15',
            sortOrder: 0,
            label: 'M15 Chart',
            sourceType: 'r2',
            r2Key,
            externalUrl: null,
            localDataUrl: null,
            uploadStatus: 'uploaded',
            updatedAt: '2026-10-03T00:00:00Z',
            deletedAt: null,
          },
        ],
      }),
    })) as unknown as typeof db.attachments.where);
    const attUpdateSpy = spyOn(db.attachments, 'update').mockImplementation((async (
      _id: string,
      patch: Record<string, unknown>,
    ) => {
      updatedAtts.push(patch);
      return 1;
    }) as unknown as typeof db.attachments.update);

    try {
      await importTradesToDb(dupBundle, 'overwrite', 'rr', null);
      expect(updatedAtts).toHaveLength(1);
      expect(updatedAtts[0].deletedAt).toBeNull();
      expect(updatedAtts[0].uploadStatus).toBe('pending');
    } finally {
      txSpy.mockRestore();
      tradesToArraySpy.mockRestore();
      tradesAddSpy.mockRestore();
      notesToArraySpy.mockRestore();
      accToArraySpy.mockRestore();
      accBulkPutSpy.mockRestore();
      attToArraySpy.mockRestore();
      attWhereSpy.mockRestore();
      attUpdateSpy.mockRestore();
    }

    const legacyAccBundle = parseImportedBackup({
      version: 3,
      accounts: [
        {
          id: 'legacy-acc-1',
          name: 'Legacy Funded',
          description: '',
          isArchived: false,
          createdAt: '2026-10-01T00:00:00Z',
          updatedAt: '2026-10-01T00:00:00Z',
        },
      ],
      trades: [
        {
          ...sampleTrade,
          mode: 'live_account',
          accountId: 'legacy-acc-1',
        },
      ],
      settings: {
        activeMode: 'live_account',
        activeAccountId: 'legacy-acc-1',
      },
    });
    expect(legacyAccBundle.accounts[0].id).not.toBe('legacy-acc-1');
    expect(legacyAccBundle.trades[0].accountId).toBe(
      legacyAccBundle.accounts[0].id,
    );
    expect(legacyAccBundle.settings?.activeAccountId).toBe(
      legacyAccBundle.accounts[0].id,
    );
  });

  test('normalizes uppercase/mixed-case UUIDs so duplicates and existing-row matches are case-insensitive', async () => {
    const upperTradeUuid = '550E8400-E29B-41D4-A716-446655440950';
    const lowerTradeUuid = upperTradeUuid.toLowerCase();
    const bundle = parseImportedBackup({
      version: 3,
      trades: [
        { ...sampleTrade, uuid: upperTradeUuid, mode: 'rr', accountId: null, version: 1 },
        { ...sampleTrade, uuid: lowerTradeUuid, mode: 'rr', accountId: null, version: 1 },
      ],
    });
    expect(bundle.trades).toHaveLength(2);
    expect(bundle.trades[0].uuid).toBe(lowerTradeUuid);
    expect(bundle.trades[1].uuid).not.toBe(lowerTradeUuid);

    const upperAccRefBundle = parseImportedBackup({
      version: 3,
      accounts: [
        {
          id: '11111111-2222-4333-8444-555555555555',
          name: 'Main Live',
          description: '',
          isArchived: false,
          createdAt: '2026-10-01T00:00:00Z',
          updatedAt: '2026-10-01T00:00:00Z',
        },
      ],
      trades: [
        {
          ...sampleTrade,
          mode: 'live_account',
          accountId: '11111111-2222-4333-8444-555555555555'.toUpperCase(),
        },
      ],
      settings: {
        activeMode: 'live_account',
        activeAccountId: '11111111-2222-4333-8444-555555555555'.toUpperCase(),
      },
    });
    expect(upperAccRefBundle.trades[0].accountId).toBe(
      '11111111-2222-4333-8444-555555555555',
    );
    expect(upperAccRefBundle.settings?.activeAccountId).toBe(
      '11111111-2222-4333-8444-555555555555',
    );

    const txSpy = spyOn(db, 'transaction').mockImplementation((async (
      ...args: unknown[]
    ) => {
      const fn = args[args.length - 1] as () => Promise<unknown>;
      return fn();
    }) as typeof db.transaction);
    const metaSpy = spyOn(db.appMeta, 'get').mockResolvedValue({
      key: 'lastCloudUserId',
      value: 'user-case-1',
    });
    const tradesToArraySpy = spyOn(db.trades, 'toArray').mockResolvedValue([
      {
        ...sampleTrade,
        id: 7,
        uuid: lowerTradeUuid,
        mode: 'rr',
        accountId: null,
        version: 1,
        updatedAt: '2026-10-01T00:00:00Z',
        deletedAt: null,
      },
    ]);
    const notesSpy = spyOn(db.scopedDailyNotes, 'toArray').mockResolvedValue([]);
    const accSpy = spyOn(db.accounts, 'toArray').mockResolvedValue([]);
    const attSpy = spyOn(db.attachments, 'toArray').mockResolvedValue([]);
    const putCalls: Trade[] = [];
    const tradesPutSpy = spyOn(db.trades, 'put').mockImplementation((async (t: Trade) => {
      putCalls.push(t);
      return t.id ?? 7;
    }) as typeof db.trades.put);
    const tradesAddSpy = spyOn(db.trades, 'add').mockResolvedValue(8);

    try {
      const single = parseImportedBackup({
        version: 3,
        trades: [
          {
            ...sampleTrade,
            uuid: upperTradeUuid,
            mode: 'rr',
            accountId: null,
            updatedAt: '2026-10-05T00:00:00Z',
          },
        ],
      });
      const res = await importTradesToDb(single, 'merge', 'rr', null, {
        expectedUserId: 'user-case-1',
      });
      expect(res.updated).toBe(1);
      expect(putCalls).toHaveLength(1);
      expect(putCalls[0].id).toBe(7);
      expect(putCalls[0].uuid).toBe(lowerTradeUuid);
    } finally {
      tradesAddSpy.mockRestore();
      tradesPutSpy.mockRestore();
      attSpy.mockRestore();
      accSpy.mockRestore();
      notesSpy.mockRestore();
      tradesToArraySpy.mockRestore();
      metaSpy.mockRestore();
      txSpy.mockRestore();
    }
  });

  test('validateBackupFileSize enforces the 50 MB backup file ceiling', () => {
    expect(() => validateBackupFileSize(0)).not.toThrow();
    expect(() => validateBackupFileSize(MAX_BACKUP_FILE_BYTES)).not.toThrow();
    expect(() => validateBackupFileSize(MAX_BACKUP_FILE_BYTES + 1)).toThrow(
      /too large/i,
    );
    expect(() => validateBackupFileSize(-1)).toThrow(/invalid/i);
    expect(() => validateBackupFileSize(Number.NaN)).toThrow(/invalid/i);
  });

  test('URL checks, backup sanitization, and remote trade serialization enforce DB length and tag caps', () => {
    const validMaxUrl = `https://example.com/${'a'.repeat(DB_MAX_EXTERNAL_URL_LEN - 'https://example.com/'.length)}`;
    const overMaxUrl = `${validMaxUrl}x`;
    expect(isSafeHttpUrl(validMaxUrl)).toBe(true);
    expect(isSafeHttpUrl(overMaxUrl)).toBe(false);

    const parsed = parseImportedBackup({
      version: 3,
      trades: [
        {
          ...sampleTrade,
          pair: 'P'.repeat(DB_MAX_PAIR_LEN + 10),
          notes: 'n'.repeat(DB_MAX_NOTE_LEN + 500),
          tags: Array.from({ length: DB_MAX_TAGS_COUNT + 8 }, (_, i) => `tag-${i}`),
        },
      ],
    });
    expect(parsed.trades[0].pair.length).toBe(DB_MAX_PAIR_LEN);
    expect(parsed.trades[0].notes.length).toBe(DB_MAX_NOTE_LEN);
    expect(parsed.trades[0].tags?.length).toBe(DB_MAX_TAGS_COUNT);

    const remote = toRemoteTrade(
      {
        ...sampleTrade,
        pair: 'X'.repeat(50),
        notes: 'z'.repeat(DB_MAX_NOTE_LEN + 200),
        tags: Array.from({ length: 40 }, (_, i) => `t-${i}`),
      },
      'user-1',
      '2026-12-08T12:00:00Z',
      computeTradeFingerprint,
    );
    expect(String(remote.pair).length).toBe(DB_MAX_PAIR_LEN);
    expect(String(remote.notes).length).toBe(DB_MAX_NOTE_LEN);
    expect((remote.tags as string[]).length).toBe(DB_MAX_TAGS_COUNT);
  });

  test('importTradesToDb in overwrite mode soft-deletes old trade attachments even if another incoming trade references the same r2Key', async () => {
    const oldTradeUuid = '550e8400-e29b-41d4-a716-446655440991';
    const newTradeUuid = '550e8400-e29b-41d4-a716-446655440992';
    const sharedKey = 'users/u-1/trades/shared/m15_att.png';
    const existingOldAtt = {
      id: 'att-old-1',
      tradeUuid: oldTradeUuid,
      slot: 'm15' as const,
      sortOrder: 0,
      label: 'M15 Structure Chart',
      sourceType: 'r2' as const,
      r2Key: sharedKey,
      replacedR2Key: null,
      externalUrl: null,
      localDataUrl: null,
      uploadStatus: 'uploaded' as const,
      updatedAt: '2026-10-01T00:00:00Z',
      deletedAt: null,
    };

    const attUpdates: Array<{ id: string; patch: Record<string, unknown> }> = [];
    const spies = [
      spyOn(db, 'transaction').mockImplementation(
        ((...args: unknown[]) => {
          const cb = args[args.length - 1] as () => Promise<unknown>;
          return cb();
        }) as unknown as typeof db.transaction,
      ),
      spyOn(db.trades, 'toArray').mockResolvedValue([
        {
          ...sampleTrade,
          id: 50,
          uuid: oldTradeUuid,
          updatedAt: '2026-10-01T00:00:00Z',
          deletedAt: null,
          version: 1,
        },
      ]),
      spyOn(db.trades, 'update').mockResolvedValue(1),
      spyOn(db.trades, 'add').mockResolvedValue(51),
      spyOn(db.scopedDailyNotes, 'toArray').mockResolvedValue([]),
      spyOn(db.accounts, 'toArray').mockResolvedValue([]),
      spyOn(db.attachments, 'toArray').mockResolvedValue([existingOldAtt]),
      spyOn(db.attachments, 'update').mockImplementation(
        (async (id: string, patch: Record<string, unknown>) => {
          attUpdates.push({ id, patch });
          return 1;
        }) as unknown as typeof db.attachments.update,
      ),
      spyOn(db.attachments, 'put').mockResolvedValue('att-new'),
    ];

    try {
      const bundle = parseImportedBackup({
        version: 3,
        accounts: [],
        trades: [
          {
            ...sampleTrade,
            uuid: newTradeUuid,
            m15Chart: `r2://${sharedKey}`,
            updatedAt: '2026-10-02T00:00:00Z',
          },
        ],
      });

      await importTradesToDb(bundle, 'overwrite', 'rr', null);
      const oldUpdate = attUpdates.find((u) => u.id === 'att-old-1');
      expect(oldUpdate).toBeDefined();
      expect(typeof oldUpdate?.patch.deletedAt).toBe('string');
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });

  test('previewBackupImport matches existing uppercase trade UUIDs case-insensitively', async () => {
    const upperUuid = '550E8400-E29B-41D4-A716-446655440993';
    const spies = [
      spyOn(db.trades, 'toArray').mockResolvedValue([
        {
          ...sampleTrade,
          id: 77,
          uuid: upperUuid,
          updatedAt: '2026-10-01T00:00:00Z',
          deletedAt: null,
        },
      ]),
      spyOn(db.accounts, 'toArray').mockResolvedValue([]),
    ];

    try {
      const bundle = parseImportedBackup({
        version: 3,
        accounts: [],
        trades: [
          {
            ...sampleTrade,
            uuid: upperUuid,
            updatedAt: '2026-10-02T00:00:00Z',
          },
        ],
      });

      const stats = await previewBackupImport(bundle, 'rr', null);
      expect(stats.toUpdate).toBe(1);
      expect(stats.toAdd).toBe(0);
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });

  test('importTradesToDb keeps the newer note when duplicate scoped daily notes appear in the same backup bundle', async () => {
    const putNotes: Array<{ key: string; note: string; updatedAt?: string }> = [];
    const spies = [
      spyOn(db, 'transaction').mockImplementation(
        ((...args: unknown[]) => {
          const cb = args[args.length - 1] as () => Promise<unknown>;
          return cb();
        }) as unknown as typeof db.transaction,
      ),
      spyOn(db.trades, 'toArray').mockResolvedValue([]),
      spyOn(db.scopedDailyNotes, 'toArray').mockResolvedValue([]),
      spyOn(db.accounts, 'toArray').mockResolvedValue([]),
      spyOn(db.attachments, 'toArray').mockResolvedValue([]),
      spyOn(db.scopedDailyNotes, 'bulkPut').mockImplementation(
        (async (items: Array<{ key: string; note: string; updatedAt?: string }>) => {
          putNotes.push(...items);
          return '';
        }) as unknown as typeof db.scopedDailyNotes.bulkPut,
      ),
    ];

    try {
      const bundle = parseImportedBackup({
        version: 3,
        accounts: [],
        trades: [],
        dailyNotes: [
          {
            date: '2026-10-05',
            mode: 'rr',
            accountId: null,
            note: 'Newer note',
            updatedAt: '2026-10-05T12:00:00Z',
          },
          {
            date: '2026-10-05',
            mode: 'rr',
            accountId: null,
            note: 'Older duplicate note',
            updatedAt: '2026-10-05T08:00:00Z',
          },
        ],
      });

      await importTradesToDb(bundle, 'merge', 'rr', null);
      expect(putNotes).toHaveLength(1);
      expect(putNotes[0].note).toBe('Newer note');
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });

  test('importTradesToDb in merge mode keeps newest duplicate when resurrecting a soft-deleted local note', async () => {
    const putNotes: Array<{ key: string; note: string; updatedAt?: string }> = [];
    const spies = [
      spyOn(db, 'transaction').mockImplementation(
        ((...args: unknown[]) => {
          const cb = args[args.length - 1] as () => Promise<unknown>;
          return cb();
        }) as unknown as typeof db.transaction,
      ),
      spyOn(db.trades, 'toArray').mockResolvedValue([]),
      spyOn(db.scopedDailyNotes, 'toArray').mockResolvedValue([
        {
          key: 'rr:2026-10-05',
          date: '2026-10-05',
          uuid: 'existing-deleted-note-uuid',
          mode: 'rr',
          accountId: null,
          note: 'Deleted note',
          updatedAt: '2026-10-05T15:00:00Z',
          deletedAt: '2026-10-05T15:00:00Z',
          syncStatus: 'pending',
        },
      ]),
      spyOn(db.accounts, 'toArray').mockResolvedValue([]),
      spyOn(db.attachments, 'toArray').mockResolvedValue([]),
      spyOn(db.scopedDailyNotes, 'bulkPut').mockImplementation(
        (async (items: Array<{ key: string; note: string; updatedAt?: string }>) => {
          putNotes.push(...items);
          return '';
        }) as unknown as typeof db.scopedDailyNotes.bulkPut,
      ),
    ];

    try {
      const bundle = parseImportedBackup({
        version: 3,
        accounts: [],
        trades: [],
        dailyNotes: [
          {
            date: '2026-10-05',
            mode: 'rr',
            accountId: null,
            note: 'Older resurrected note',
            updatedAt: '2026-10-05T08:00:00Z',
          },
          {
            date: '2026-10-05',
            mode: 'rr',
            accountId: null,
            note: 'Newer resurrected note',
            updatedAt: '2026-10-05T12:00:00Z',
          },
        ],
      });

      await importTradesToDb(bundle, 'merge', 'rr', null);
      expect(putNotes).toHaveLength(1);
      expect(putNotes[0].note).toBe('Newer resurrected note');
      expect(putNotes[0].updatedAt && putNotes[0].updatedAt > '2026-10-05T15:00:00Z').toBe(true);
    } finally {
      for (const s of spies) s.mockRestore();
    }
  });
});
