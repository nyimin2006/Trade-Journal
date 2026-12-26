import {
  ALL_LIVE_ACCOUNTS_ID,
  type OperatingMode,
  type Trade,
  type UserSettings,
} from '../types/trade';
import { computeQuantSummary, extractDateKey, round2 } from './quantMath';
import { formatLocalDateKey } from './formatters';

export interface GuardrailBreach {
  rule: 'daily_loss' | 'overall_drawdown' | 'max_trades';
  label: string;
  current: number;
  limit: number;
  unit: string;
}

export interface GuardrailEvaluation {
  hasAnyLimit: boolean;
  todayKey: string;
  todayTradeCount: number;
  todayLossR: number;
  overallDdR: number;
  breaches: GuardrailBreach[];
  isBreached: boolean;
}

export function getLocalTodayKey(now = new Date()): string {
  return formatLocalDateKey(now);
}

/**
 * Evaluates R-based risk guardrails for a scoped set of trades on the target calendar day.
 */
export function evaluateGuardrails(
  trades: Trade[],
  settings: UserSettings,
  todayKey = getLocalTodayKey(),
): GuardrailEvaluation {
  const maxDailyLossR = settings.maxDailyLossR;
  const maxOverallDdR = settings.maxOverallDrawdownR;
  const maxTradesPerDay = settings.maxTradesPerDay;

  const hasAnyLimit =
    maxDailyLossR > 0 || maxOverallDdR > 0 || maxTradesPerDay > 0;

  if (!hasAnyLimit) {
    return {
      hasAnyLimit: false,
      todayKey,
      todayTradeCount: 0,
      todayLossR: 0,
      overallDdR: 0,
      breaches: [],
      isBreached: false,
    };
  }

  const todayTrades = trades.filter(
    (t) => extractDateKey(t.dateTime) === todayKey,
  );
  const todayClosedR = trades
    .filter(
      (t) =>
        t.status !== 'Running' &&
        extractDateKey(t.closedAt || t.dateTime) === todayKey,
    )
    .reduce((sum, t) => sum + t.actualGrowthR, 0);
  const todayLossR = Math.max(0, round2(-todayClosedR));
  const todayTradeCount = todayTrades.length;

  const overallDdR =
    maxOverallDdR > 0
      ? round2(
          Math.abs(
            computeQuantSummary(
              trades,
              settings.riskPercentPerTrade,
              settings.riskFreeRatePct,
            ).currentDrawdownR,
          ),
        )
      : 0;

  const breaches: GuardrailBreach[] = [];
  if (maxDailyLossR > 0 && todayLossR >= maxDailyLossR) {
    breaches.push({
      rule: 'daily_loss',
      label: 'Daily Loss Limit',
      current: todayLossR,
      limit: maxDailyLossR,
      unit: 'R',
    });
  }
  if (maxOverallDdR > 0 && overallDdR >= maxOverallDdR) {
    breaches.push({
      rule: 'overall_drawdown',
      label: 'Open Drawdown Limit',
      current: overallDdR,
      limit: maxOverallDdR,
      unit: 'R',
    });
  }
  if (maxTradesPerDay > 0 && todayTradeCount >= maxTradesPerDay) {
    breaches.push({
      rule: 'max_trades',
      label: 'Trades Today',
      current: todayTradeCount,
      limit: maxTradesPerDay,
      unit: '',
    });
  }

  return {
    hasAnyLimit: true,
    todayKey,
    todayTradeCount,
    todayLossR,
    overallDdR,
    breaches,
    isBreached: breaches.length > 0,
  };
}

/**
 * Evaluates whether adding a new trade on `candidateDateTime` violates active guardrails.
 * Editing an existing trade is always permitted so traders can close/review open positions.
 */
export function evaluateTradeGuardrailImpact(
  scopedTrades: Trade[],
  settings: UserSettings,
  candidateDateTime: string,
  existingTradeId?: number,
): GuardrailBreach[] {
  if (existingTradeId !== undefined) return [];
  const targetDay = extractDateKey(candidateDateTime) || getLocalTodayKey();
  return evaluateGuardrails(scopedTrades, settings, targetDay).breaches;
}

/**
 * Evaluates guardrails for a candidate trade's actual target (mode, accountId),
 * and when the active view is Combined Live Accounts, also checks combined live limits.
 */
export function evaluateCandidateTradeGuardrails(
  allTrades: Trade[],
  settings: UserSettings,
  candidate: {
    mode: OperatingMode;
    accountId?: string | null;
    dateTime: string;
  },
  activeScope?: {
    activeMode: OperatingMode;
    activeAccountId: string | null;
  },
  existingTradeId?: number,
): GuardrailBreach[] {
  if (existingTradeId !== undefined) return [];
  const active = allTrades.filter((t) => !t.deletedAt);

  if (candidate.mode !== 'live_account') {
    const rrTrades = active.filter((t) => (t.mode ?? 'rr') === 'rr');
    return evaluateTradeGuardrailImpact(rrTrades, settings, candidate.dateTime);
  }

  const accountTrades = candidate.accountId
    ? active.filter(
        (t) => t.mode === 'live_account' && t.accountId === candidate.accountId,
      )
    : [];
  const accountBreaches = evaluateTradeGuardrailImpact(
    accountTrades,
    settings,
    candidate.dateTime,
  );

  if (
    activeScope?.activeMode === 'live_account' &&
    activeScope.activeAccountId === ALL_LIVE_ACCOUNTS_ID
  ) {
    const combinedLiveTrades = active.filter((t) => t.mode === 'live_account');
    const combinedBreaches = evaluateTradeGuardrailImpact(
      combinedLiveTrades,
      settings,
      candidate.dateTime,
    );
    const merged = new Map<GuardrailBreach['rule'], GuardrailBreach>();
    for (const b of accountBreaches) {
      merged.set(b.rule, b);
    }
    for (const b of combinedBreaches) {
      const prev = merged.get(b.rule);
      if (!prev || b.current > prev.current) {
        merged.set(b.rule, b);
      }
    }
    return Array.from(merged.values());
  }

  return accountBreaches;
}
