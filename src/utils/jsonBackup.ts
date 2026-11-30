import { db } from '../db/database';
import type { M1ChartsTuple, SessionType, SetupType, Trade, TradeStatus } from '../types/trade';

const VALID_SESSIONS = new Set<SessionType>(['London', 'NY']);
const VALID_SETUPS = new Set<SetupType>(['Setup 1', 'Setup 2']);
const VALID_STATUSES = new Set<TradeStatus>([
  'TP Hit',
  'SL Hit',
  'BE Hit',
  'Trailing SL',
  'Running',
]);

function sanitizeM1Charts(raw: unknown): M1ChartsTuple {
  const slots: M1ChartsTuple = ['', '', '', '', ''];
  if (!Array.isArray(raw)) return slots;
  for (let i = 0; i < 5; i += 1) {
    slots[i] = typeof raw[i] === 'string' ? raw[i] : '';
  }
  return slots;
}

export function sanitizeImportedTrades(rawData: unknown): Trade[] {
  if (!Array.isArray(rawData)) {
    throw new Error('Imported JSON must be an array of trade objects.');
  }

  return rawData.map((item, idx) => {
    if (!item || typeof item !== 'object') {
      throw new Error(`Invalid trade entry at index ${idx}.`);
    }
    const record = item as Record<string, unknown>;

    const dateTime =
      typeof record.dateTime === 'string' && record.dateTime.trim()
        ? record.dateTime
        : new Date().toISOString().slice(0, 16);

    const pair =
      typeof record.pair === 'string' && record.pair.trim()
        ? record.pair.trim().toUpperCase()
        : 'XAUUSD';

    const session: SessionType = VALID_SESSIONS.has(record.session as SessionType)
      ? (record.session as SessionType)
      : 'London';

    const setup: SetupType = VALID_SETUPS.has(record.setup as SetupType)
      ? (record.setup as SetupType)
      : 'Setup 1';

    const status: TradeStatus = VALID_STATUSES.has(record.status as TradeStatus)
      ? (record.status as TradeStatus)
      : 'Running';

    const aimedRR =
      typeof record.aimedRR === 'number' && Number.isFinite(record.aimedRR)
        ? record.aimedRR
        : 3;

    const closedRR =
      typeof record.closedRR === 'number' && Number.isFinite(record.closedRR)
        ? record.closedRR
        : undefined;

    const maxPotentialRR =
      typeof record.maxPotentialRR === 'number' && Number.isFinite(record.maxPotentialRR)
        ? record.maxPotentialRR
        : undefined;

    const actualGrowthR =
      typeof record.actualGrowthR === 'number' && Number.isFinite(record.actualGrowthR)
        ? record.actualGrowthR
        : 0;

    return {
      dateTime,
      pair,
      session,
      setup,
      followedRules: typeof record.followedRules === 'boolean' ? record.followedRules : true,
      aimedRR,
      closedRR,
      maxPotentialRR,
      reached3R: typeof record.reached3R === 'boolean' ? record.reached3R : false,
      status,
      actualGrowthR,
      m15Chart: typeof record.m15Chart === 'string' ? record.m15Chart : '',
      m1Charts: sanitizeM1Charts(record.m1Charts),
      notes: typeof record.notes === 'string' ? record.notes : '',
    };
  });
}

export function exportTradesToJson(trades: Trade[]): void {
  const json = JSON.stringify(trades, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const dateStamp = new Date().toISOString().slice(0, 10);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `trade-journal-backup-${dateStamp}.json`;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export async function importTradesToDb(
  trades: Trade[],
  mode: 'merge' | 'overwrite',
): Promise<number> {
  // Strip any existing id properties so IndexedDB never throws ConstraintError
  const cleaned: Omit<Trade, 'id'>[] = trades.map((trade) => {
    const { id: _unusedId, ...rest } = trade;
    return rest;
  });

  if (mode === 'overwrite') {
    await db.transaction('rw', db.trades, async () => {
      await db.trades.clear();
      if (cleaned.length > 0) {
        await db.trades.bulkAdd(cleaned);
      }
    });
  } else if (cleaned.length > 0) {
    await db.trades.bulkAdd(cleaned);
  }

  return cleaned.length;
}
