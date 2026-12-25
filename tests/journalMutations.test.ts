import { describe, expect, spyOn, test } from 'bun:test';
import { buildDailyNoteScopeKey, db } from '../src/db/database';
import { getLocalScopeEpoch } from '../src/lib/cloudSync';
import {
  bulkAddTagToTrades,
  bulkDeleteTradesAndNotes,
  createTradingAccount,
  deleteScopedDailyNote,
  quickCloseRunningTrade,
  restoreSoftDeletedTradesAndNotes,
  saveScopedDailyNote,
  saveTradeWithAttachments,
  softDeleteTrade,
  toggleArchiveTradingAccount,
  updateTradingAccount,
} from '../src/lib/journalMutations';
import {
  EMPTY_M1_CHARTS,
  type Trade,
  type TradingAccount,
} from '../src/types/trade';

function makeRunningTrade(overrides: Partial<Trade> = {}): Trade {
  return {
    id: 42,
    uuid: 'trade-uuid-42',
    mode: 'rr',
    accountId: null,
    dateTime: '2026-12-24T10:00',
    pair: 'XAUUSD',
    direction: 'Long',
    session: 'London',
    setup: 'Setup 1',
    followedRules: true,
    aimedRR: 3,
    reached3R: false,
    status: 'Running',
    actualGrowthR: 0,
    m15Chart: '',
    m1Charts: [...EMPTY_M1_CHARTS],
    notes: '',
    version: 1,
    updatedAt: '2026-12-24T10:00:00.000Z',
    ...overrides,
  };
}

describe('quickCloseRunningTrade', () => {
  test('includes both db.trades and db.appMeta in transaction and closes TP/BE/SL', async () => {
    const txTables: unknown[][] = [];
    const putCalls: Trade[] = [];
    let currentTrade: Trade | undefined = makeRunningTrade();

    const txSpy = spyOn(db, 'transaction').mockImplementation(
      (async (...args: unknown[]) => {
        txTables.push(args.slice(1, -1));
        const fn = args[args.length - 1] as () => Promise<unknown>;
        return fn();
      }) as typeof db.transaction,
    );
    const getSpy = spyOn(db.trades, 'get').mockImplementation(
      (async () => currentTrade) as unknown as typeof db.trades.get,
    );
    const putSpy = spyOn(db.trades, 'put').mockImplementation(
      (async (t: Trade) => {
        putCalls.push(t);
        return t.id ?? 42;
      }) as unknown as typeof db.trades.put,
    );
    const metaGetSpy = spyOn(db.appMeta, 'get').mockResolvedValue(undefined);

    try {
      const epoch = getLocalScopeEpoch();

      const tp = await quickCloseRunningTrade({
        tradeId: 42,
        outcome: 'TP Hit',
        triggerR: 3,
        startScopeEpoch: epoch,
        expectedUserId: null,
      });
      expect(tp?.status).toBe('TP Hit');
      expect(tp?.actualGrowthR).toBe(3);
      expect(tp?.reached3R).toBe(true);
      expect(tp?.aimedRR).toBe(3);
      expect(txTables[0]).toContain(db.trades);
      expect(txTables[0]).toContain(db.appMeta);

      currentTrade = makeRunningTrade();
      const be = await quickCloseRunningTrade({
        tradeId: 42,
        outcome: 'BE Hit',
        triggerR: 3,
        startScopeEpoch: epoch,
        expectedUserId: null,
      });
      expect(be?.status).toBe('BE Hit');
      expect(be?.actualGrowthR).toBe(0);
      expect(be?.reached3R).toBe(false);

      currentTrade = makeRunningTrade();
      const sl = await quickCloseRunningTrade({
        tradeId: 42,
        outcome: 'SL Hit',
        triggerR: 3,
        startScopeEpoch: epoch,
        expectedUserId: null,
      });
      expect(sl?.status).toBe('SL Hit');
      expect(sl?.actualGrowthR).toBe(-1);
      expect(sl?.reached3R).toBe(false);
      expect(putCalls.length).toBe(3);

      // Non-running trade should not be modified
      currentTrade = makeRunningTrade({ status: 'TP Hit', actualGrowthR: 3 });
      const skipped = await quickCloseRunningTrade({
        tradeId: 42,
        outcome: 'SL Hit',
        triggerR: 3,
        startScopeEpoch: epoch,
        expectedUserId: null,
      });
      expect(skipped).toBeNull();
      expect(putCalls.length).toBe(3);

      // Stale scope epoch should abort without writing
      currentTrade = makeRunningTrade();
      const stale = await quickCloseRunningTrade({
        tradeId: 42,
        outcome: 'TP Hit',
        triggerR: 3,
        startScopeEpoch: epoch - 1,
        expectedUserId: null,
      });
      expect(stale).toBeNull();
      expect(putCalls.length).toBe(3);
    } finally {
      txSpy.mockRestore();
      getSpy.mockRestore();
      putSpy.mockRestore();
      metaGetSpy.mockRestore();
    }
  });
});

describe('account mutations', () => {
  test('createTradingAccount includes db.accounts + db.appMeta, invokes onBeforePut, and aborts on stale epoch', async () => {
    const txTables: unknown[][] = [];
    const callOrder: string[] = [];
    const putAccounts: TradingAccount[] = [];

    const txSpy = spyOn(db, 'transaction').mockImplementation(
      (async (...args: unknown[]) => {
        txTables.push(args.slice(1, -1));
        const fn = args[args.length - 1] as () => Promise<unknown>;
        return fn();
      }) as typeof db.transaction,
    );
    const putSpy = spyOn(db.accounts, 'put').mockImplementation(
      (async (acc: TradingAccount) => {
        callOrder.push(`put:${acc.id}`);
        putAccounts.push(acc);
        return acc.id;
      }) as unknown as typeof db.accounts.put,
    );
    const metaGetSpy = spyOn(db.appMeta, 'get').mockResolvedValue(undefined);

    try {
      const epoch = getLocalScopeEpoch();
      const created = await createTradingAccount({
        name: '   ',
        description: ' Prop challenge ',
        startScopeEpoch: epoch,
        expectedUserId: null,
        onBeforePut: (id) => callOrder.push(`before:${id}`),
      });

      expect(created).not.toBeNull();
      expect(created?.name).toBe('Live Account');
      expect(txTables[0]).toContain(db.accounts);
      expect(txTables[0]).toContain(db.appMeta);
      expect(callOrder[0]).toBe(`before:${created!.id}`);
      expect(callOrder[1]).toBe(`put:${created!.id}`);
      expect(putAccounts[0].description).toBe('Prop challenge');

      const stale = await createTradingAccount({
        name: 'Ignored',
        description: '',
        startScopeEpoch: epoch - 1,
        expectedUserId: null,
      });
      expect(stale).toBeNull();
      expect(putAccounts.length).toBe(1);
    } finally {
      txSpy.mockRestore();
      putSpy.mockRestore();
      metaGetSpy.mockRestore();
    }
  });

  test('updateTradingAccount and toggleArchiveTradingAccount include db.appMeta and compute nextActiveSelection', async () => {
    const txTables: unknown[][] = [];
    const accounts: TradingAccount[] = [
      {
        id: 'acc-1',
        name: 'Main',
        description: '',
        isArchived: false,
        archivedAt: null,
        createdAt: '2026-12-20T00:00:00.000Z',
        updatedAt: '2026-12-20T00:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 'acc-2',
        name: 'Backup',
        description: '',
        isArchived: false,
        archivedAt: null,
        createdAt: '2026-12-20T00:00:00.000Z',
        updatedAt: '2026-12-20T00:00:00.000Z',
        deletedAt: null,
      },
    ];

    const txSpy = spyOn(db, 'transaction').mockImplementation(
      (async (...args: unknown[]) => {
        txTables.push(args.slice(1, -1));
        const fn = args[args.length - 1] as () => Promise<unknown>;
        return fn();
      }) as typeof db.transaction,
    );
    const getSpy = spyOn(db.accounts, 'get').mockImplementation(
      (async (id: string) =>
        accounts.find((a) => a.id === id)) as unknown as typeof db.accounts.get,
    );
    const putSpy = spyOn(db.accounts, 'put').mockImplementation(
      (async (acc: TradingAccount) => {
        const idx = accounts.findIndex((a) => a.id === acc.id);
        if (idx >= 0) accounts[idx] = acc;
        return acc.id;
      }) as unknown as typeof db.accounts.put,
    );
    const toArraySpy = spyOn(db.accounts, 'toArray').mockImplementation(
      (async () => [...accounts]) as unknown as typeof db.accounts.toArray,
    );
    const metaGetSpy = spyOn(db.appMeta, 'get').mockResolvedValue(undefined);

    try {
      const epoch = getLocalScopeEpoch();
      const updated = await updateTradingAccount({
        id: 'acc-1',
        name: '  ',
        description: 'Updated desc',
        startScopeEpoch: epoch,
        expectedUserId: null,
      });
      expect(updated).toBe('Main');
      expect(accounts[0].description).toBe('Updated desc');
      expect(txTables[0]).toContain(db.accounts);
      expect(txTables[0]).toContain(db.appMeta);

      const archived = await toggleArchiveTradingAccount({
        id: 'acc-1',
        archive: true,
        getActiveSettings: () => ({
          activeAccountId: 'acc-1',
          updatedAt: '2026-12-21T00:00:00.000Z',
        }),
        startScopeEpoch: epoch,
        expectedUserId: null,
      });
      expect(archived?.name).toBe('Main');
      expect(archived?.nextActiveSelection?.nextActive).toBe('acc-2');
      expect(accounts[0].isArchived).toBe(true);
      expect(accounts[0].archivedAt).not.toBeNull();

      const restored = await toggleArchiveTradingAccount({
        id: 'acc-1',
        archive: false,
        getActiveSettings: () => ({ activeAccountId: 'acc-2' }),
        startScopeEpoch: epoch,
        expectedUserId: null,
      });
      expect(restored?.nextActiveSelection).toBeNull();
      expect(accounts[0].isArchived).toBe(false);
      expect(accounts[0].archivedAt).toBeNull();
    } finally {
      txSpy.mockRestore();
      getSpy.mockRestore();
      putSpy.mockRestore();
      toArraySpy.mockRestore();
      metaGetSpy.mockRestore();
    }
  });
});

describe('bulkAddTagToTrades & scopedDailyNote mutations', () => {
  test('bulkAddTagToTrades deduplicates tags and includes db.appMeta', async () => {
    const txTables: unknown[][] = [];
    const updates: Array<{ id: number; changes: Partial<Trade> }> = [];
    const trade = makeRunningTrade({ id: 7, tags: ['A+ Setup'] });

    const txSpy = spyOn(db, 'transaction').mockImplementation(
      (async (...args: unknown[]) => {
        txTables.push(args.slice(1, -1));
        const fn = args[args.length - 1] as () => Promise<unknown>;
        return fn();
      }) as typeof db.transaction,
    );
    const getSpy = spyOn(db.trades, 'get').mockImplementation(
      (async (id: number) =>
        id === 7 ? trade : undefined) as unknown as typeof db.trades.get,
    );
    const updateSpy = spyOn(db.trades, 'update').mockImplementation(
      (async (id: number, changes: Partial<Trade>) => {
        updates.push({ id, changes });
        return 1;
      }) as unknown as typeof db.trades.update,
    );
    const metaGetSpy = spyOn(db.appMeta, 'get').mockResolvedValue(undefined);

    try {
      const epoch = getLocalScopeEpoch();
      expect(
        await bulkAddTagToTrades({
          ids: [7],
          tag: '   ',
          startScopeEpoch: epoch,
          expectedUserId: null,
        }),
      ).toBeNull();

      const res = await bulkAddTagToTrades({
        ids: [7, 999],
        tag: '  NY Open  ',
        startScopeEpoch: epoch,
        expectedUserId: null,
      });
      expect(res).toEqual({ cleanTag: 'NY Open', updatedCount: 1 });
      expect(txTables[0]).toContain(db.trades);
      expect(txTables[0]).toContain(db.appMeta);
      expect(updates[0].changes.tags).toEqual(['A+ Setup', 'NY Open']);
    } finally {
      txSpy.mockRestore();
      getSpy.mockRestore();
      updateSpy.mockRestore();
      metaGetSpy.mockRestore();
    }
  });

  test('saveScopedDailyNote and deleteScopedDailyNote handle synced soft-delete and unsynced hard-delete', async () => {
    const txTables: unknown[][] = [];
    const store = new Map<string, Parameters<typeof db.scopedDailyNotes.put>[0]>();
    const hardDeletedKeys: string[] = [];

    const txSpy = spyOn(db, 'transaction').mockImplementation(
      (async (...args: unknown[]) => {
        txTables.push(args.slice(1, -1));
        const fn = args[args.length - 1] as () => Promise<unknown>;
        return fn();
      }) as typeof db.transaction,
    );
    const getSpy = spyOn(db.scopedDailyNotes, 'get').mockImplementation(
      (async (key: string) =>
        store.get(key)) as unknown as typeof db.scopedDailyNotes.get,
    );
    const putSpy = spyOn(db.scopedDailyNotes, 'put').mockImplementation(
      (async (note: Parameters<typeof db.scopedDailyNotes.put>[0]) => {
        const key = note.key ?? '';
        store.set(key, note);
        return key;
      }) as unknown as typeof db.scopedDailyNotes.put,
    );
    const deleteSpy = spyOn(db.scopedDailyNotes, 'delete').mockImplementation(
      (async (key: string) => {
        hardDeletedKeys.push(key);
        store.delete(key);
      }) as unknown as typeof db.scopedDailyNotes.delete,
    );
    const metaGetSpy = spyOn(db.appMeta, 'get').mockResolvedValue(undefined);

    try {
      const epoch = getLocalScopeEpoch();
      const saved = await saveScopedDailyNote({
        note: {
          date: '2026-12-25',
          note: 'Clean execution',
          updatedAt: '2026-12-25T00:00:00.000Z',
        },
        noteMode: 'rr',
        noteAccountId: null,
        startScopeEpoch: epoch,
        expectedUserId: null,
      });
      expect(saved).toBe(true);
      expect(txTables[0]).toContain(db.scopedDailyNotes);
      expect(txTables[0]).toContain(db.appMeta);
      const savedKey = Array.from(store.keys())[0];
      expect(store.get(savedKey)?.uuid).toBeTruthy();

      // Synced note with uuid is soft-deleted
      const softDeleted = await deleteScopedDailyNote({
        date: '2026-12-25',
        noteMode: 'rr',
        noteAccountId: null,
        startScopeEpoch: epoch,
        expectedUserId: null,
      });
      expect(softDeleted).toBe(true);
      expect(store.get(savedKey)?.deletedAt).toBeTruthy();
      expect(hardDeletedKeys.length).toBe(0);

      // Unsynced note without uuid is hard-deleted
      const unsyncedKey = buildDailyNoteScopeKey('rr', null, '2026-12-24');
      store.set(unsyncedKey, {
        key: unsyncedKey,
        date: '2026-12-24',
        note: 'Local only',
        mode: 'rr',
        accountId: null,
        updatedAt: '2026-12-24T00:00:00.000Z',
      });
      const hardDeleted = await deleteScopedDailyNote({
        date: '2026-12-24',
        noteMode: 'rr',
        noteAccountId: null,
        startScopeEpoch: epoch,
        expectedUserId: null,
      });
      expect(hardDeleted).toBe(true);
      expect(hardDeletedKeys).toEqual([unsyncedKey]);
    } finally {
      txSpy.mockRestore();
      getSpy.mockRestore();
      putSpy.mockRestore();
      deleteSpy.mockRestore();
      metaGetSpy.mockRestore();
    }
  });
});

describe('trade save, delete, bulk-delete & restore mutations', () => {
  test('saveTradeWithAttachments includes db.appMeta and writes trade + attachments atomically', async () => {
    const txTables: unknown[][] = [];
    const addedTrades: Trade[] = [];
    const txSpy = spyOn(db, 'transaction').mockImplementation(
      (async (...args: unknown[]) => {
        txTables.push(args.slice(1, -1));
        const fn = args[args.length - 1] as () => Promise<unknown>;
        return fn();
      }) as typeof db.transaction,
    );
    const attWhereSpy = spyOn(db.attachments, 'where').mockImplementation(
      (() => ({
        equals: () => ({ toArray: async () => [] }),
      })) as unknown as typeof db.attachments.where,
    );
    const addSpy = spyOn(db.trades, 'add').mockImplementation(
      (async (t: Trade) => {
        addedTrades.push(t);
        return 101;
      }) as unknown as typeof db.trades.add,
    );
    const metaGetSpy = spyOn(db.appMeta, 'get').mockResolvedValue(undefined);

    try {
      const epoch = getLocalScopeEpoch();
      const { id: _id, ...tradeData } = makeRunningTrade();
      const saved = await saveTradeWithAttachments({
        tradeData,
        resolvedMode: 'rr',
        resolvedAccountId: null,
        signedUrls: {},
        startScopeEpoch: epoch,
        expectedUserId: null,
      });
      expect(saved).toBe(true);
      expect(addedTrades).toHaveLength(1);
      expect(txTables[0]).toContain(db.trades);
      expect(txTables[0]).toContain(db.attachments);
      expect(txTables[0]).toContain(db.appMeta);

      const stale = await saveTradeWithAttachments({
        tradeData,
        resolvedMode: 'rr',
        resolvedAccountId: null,
        signedUrls: {},
        startScopeEpoch: epoch - 1,
        expectedUserId: null,
      });
      expect(stale).toBe(false);
      expect(addedTrades).toHaveLength(1);
    } finally {
      txSpy.mockRestore();
      attWhereSpy.mockRestore();
      addSpy.mockRestore();
      metaGetSpy.mockRestore();
    }
  });

  test('softDeleteTrade, bulkDeleteTradesAndNotes, and restoreSoftDeletedTradesAndNotes include db.appMeta', async () => {
    const txTables: unknown[][] = [];
    const trade = makeRunningTrade({ id: 55, uuid: 'uuid-55', deletedAt: null });
    const txSpy = spyOn(db, 'transaction').mockImplementation(
      (async (...args: unknown[]) => {
        txTables.push(args.slice(1, -1));
        const fn = args[args.length - 1] as () => Promise<unknown>;
        return fn();
      }) as typeof db.transaction,
    );
    const getSpy = spyOn(db.trades, 'get').mockImplementation(
      (async (id: number) =>
        id === 55 ? trade : undefined) as unknown as typeof db.trades.get,
    );
    const updateSpy = spyOn(db.trades, 'update').mockImplementation(
      (async (_id: number, changes: Partial<Trade>) => {
        Object.assign(trade, changes);
        return 1;
      }) as unknown as typeof db.trades.update,
    );
    const attWhereSpy = spyOn(db.attachments, 'where').mockImplementation(
      (() => ({
        equals: () => ({ toArray: async () => [] }),
      })) as unknown as typeof db.attachments.where,
    );
    const metaGetSpy = spyOn(db.appMeta, 'get').mockResolvedValue(undefined);

    try {
      const epoch = getLocalScopeEpoch();
      const del = await softDeleteTrade({
        id: 55,
        startScopeEpoch: epoch,
        expectedUserId: null,
      });
      expect(del.deletedInScope).toBe(true);
      expect(del.softDeleted).toBe(true);
      expect(trade.deletedAt).toBeTruthy();
      expect(txTables[0]).toContain(db.appMeta);

      const restored = await restoreSoftDeletedTradesAndNotes({
        tradeIds: [55],
        tradeUuids: ['uuid-55'],
        deletedAtStamp: del.deletedAtStamp,
        startScopeEpoch: epoch,
        expectedUserId: null,
      });
      expect(restored.scopeMatched).toBe(true);
      expect(restored.restoredCount).toBe(1);
      expect(trade.deletedAt).toBeNull();

      const bulk = await bulkDeleteTradesAndNotes({
        ids: [55],
        startScopeEpoch: epoch,
        expectedUserId: null,
      });
      expect(bulk.deletedInScope).toBe(true);
      expect(bulk.deletedIds).toEqual([55]);
      expect(txTables[2]).toContain(db.appMeta);
    } finally {
      txSpy.mockRestore();
      getSpy.mockRestore();
      updateSpy.mockRestore();
      attWhereSpy.mockRestore();
      metaGetSpy.mockRestore();
    }
  });
});
