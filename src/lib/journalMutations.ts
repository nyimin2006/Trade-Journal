import { db } from '../db/database';
import type { Trade } from '../types/trade';
import { round2 } from '../utils/quantMath';
import {
  computeTradeFingerprint,
  getLocalScopeEpoch,
  isLocalDbUserScopeMatching,
  runWithLocalDbSyncLock,
} from './cloudSync';
import { nextMonotonicIsoTimestamp } from './syncHelpers';

export type QuickCloseOutcome = 'TP Hit' | 'BE Hit' | 'SL Hit';

export interface QuickCloseTradeParams {
  tradeId: number;
  outcome: QuickCloseOutcome;
  triggerR: number;
  startScopeEpoch: number;
  expectedUserId: string | null;
}

export async function quickCloseRunningTrade({
  tradeId,
  outcome,
  triggerR,
  startScopeEpoch,
  expectedUserId,
}: QuickCloseTradeParams): Promise<Trade | null> {
  const isScopeActive = async () =>
    getLocalScopeEpoch() === startScopeEpoch &&
    (await isLocalDbUserScopeMatching(expectedUserId));

  let savedTrade: Trade | null = null;
  await runWithLocalDbSyncLock(async () => {
    if (!(await isScopeActive())) return;
    const existing = await db.trades.get(tradeId);
    if (
      !existing ||
      existing.deletedAt ||
      existing.status !== 'Running' ||
      !(await isScopeActive())
    ) {
      return;
    }

    const safeTriggerR = round2(triggerR > 0 ? triggerR : 3);
    const outcomeFields =
      outcome === 'TP Hit'
        ? {
            actualGrowthR: safeTriggerR,
            reached3R: true,
            aimedRR: safeTriggerR,
            closedRR: undefined,
          }
        : outcome === 'BE Hit'
          ? {
              actualGrowthR: 0,
              reached3R: false,
              closedRR: undefined,
            }
          : {
              actualGrowthR: -1,
              reached3R: false,
              closedRR: undefined,
            };

    const updated: Trade = {
      ...existing,
      status: outcome,
      ...outcomeFields,
      version: (existing.version ?? 0) + 1,
      updatedAt: nextMonotonicIsoTimestamp(existing.updatedAt),
      syncStatus: 'pending',
    };
    updated.importFingerprint = computeTradeFingerprint(updated);

    await db.transaction('rw', db.trades, db.appMeta, async () => {
      if (!(await isScopeActive())) return;
      await db.trades.put(updated);
      savedTrade = updated;
    });
  });

  return savedTrade;
}
