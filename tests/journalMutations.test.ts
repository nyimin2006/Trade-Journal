import { describe, expect, spyOn, test } from 'bun:test';
import { db } from '../src/db/database';
import { getLocalScopeEpoch } from '../src/lib/cloudSync';
import { quickCloseRunningTrade } from '../src/lib/journalMutations';
import { EMPTY_M1_CHARTS, type Trade } from '../src/types/trade';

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
