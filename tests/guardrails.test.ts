import { describe, expect, test } from 'bun:test';
import { ALL_LIVE_ACCOUNTS_ID, type Trade, type UserSettings } from '../src/types/trade';
import { DEFAULT_SETTINGS } from '../src/utils/settings';
import {
  evaluateCandidateTradeGuardrails,
  evaluateGuardrails,
  evaluateTradeGuardrailImpact,
} from '../src/utils/guardrails';

function makeTrade(overrides: Partial<Trade> = {}): Trade {
  return {
    id: 1,
    uuid: 't-1',
    mode: 'rr',
    accountId: null,
    dateTime: '2026-12-05T10:00',
    pair: 'XAUUSD',
    direction: 'Long',
    session: 'London',
    setup: 'Setup 1',
    followedRules: true,
    aimedRR: 3,
    reached3R: false,
    status: 'SL Hit',
    actualGrowthR: -1,
    m15Chart: '',
    m1Charts: ['', '', '', '', ''],
    notes: '',
    ...overrides,
  };
}

function makeSettings(overrides: Partial<UserSettings> = {}): UserSettings {
  return {
    ...DEFAULT_SETTINGS,
    ...overrides,
  };
}

describe('risk guardrails enforcement helpers', () => {
  test('flags daily loss, open drawdown, and max trades per day breaches accurately', () => {
    const trades: Trade[] = [
      makeTrade({ id: 1, dateTime: '2026-12-04T10:00', status: 'TP Hit', actualGrowthR: 3 }),
      makeTrade({ id: 2, dateTime: '2026-12-05T09:00', status: 'SL Hit', actualGrowthR: -1 }),
      makeTrade({ id: 3, dateTime: '2026-12-05T11:00', status: 'SL Hit', actualGrowthR: -1 }),
      makeTrade({ id: 4, dateTime: '2026-12-05T14:00', status: 'Running', actualGrowthR: 0 }),
    ];

    const settings = makeSettings({
      maxDailyLossR: 2,
      maxOverallDrawdownR: 2,
      maxTradesPerDay: 3,
    });

    const evalRes = evaluateGuardrails(trades, settings, '2026-12-05');
    expect(evalRes.hasAnyLimit).toBe(true);
    expect(evalRes.todayLossR).toBe(2);
    expect(evalRes.overallDdR).toBe(2);
    expect(evalRes.todayTradeCount).toBe(3);
    expect(evalRes.isBreached).toBe(true);
    expect(evalRes.breaches.map((b) => b.rule)).toEqual([
      'daily_loss',
      'overall_drawdown',
      'max_trades',
    ]);
  });

  test('evaluateTradeGuardrailImpact skips locks for edits and scopes daily limits to candidate date', () => {
    const trades: Trade[] = [
      makeTrade({ id: 1, dateTime: '2026-12-05T09:00', status: 'SL Hit', actualGrowthR: -1 }),
      makeTrade({ id: 2, dateTime: '2026-12-05T11:00', status: 'SL Hit', actualGrowthR: -1 }),
    ];
    const settings = makeSettings({
      maxDailyLossR: 2,
      maxOverallDrawdownR: 0,
      maxTradesPerDay: 2,
    });

    expect(
      evaluateTradeGuardrailImpact(trades, settings, '2026-12-05T15:00').map(
        (b) => b.rule,
      ),
    ).toEqual(['daily_loss', 'max_trades']);

    // Editing an existing trade on a breached day remains permitted
    expect(
      evaluateTradeGuardrailImpact(trades, settings, '2026-12-05T15:00', 2),
    ).toEqual([]);

    // Logging on a non-breached historical day with zero overall drawdown limit is allowed
    expect(
      evaluateTradeGuardrailImpact(trades, settings, '2026-12-03T10:00'),
    ).toEqual([]);
  });

  test('returns unbreached when all guardrail limits are 0', () => {
    const trades: Trade[] = [
      makeTrade({ id: 1, dateTime: '2026-12-05T09:00', status: 'SL Hit', actualGrowthR: -5 }),
    ];
    const evalRes = evaluateGuardrails(
      trades,
      makeSettings({
        maxDailyLossR: 0,
        maxOverallDrawdownR: 0,
        maxTradesPerDay: 0,
      }),
      '2026-12-05',
    );
    expect(evalRes.hasAnyLimit).toBe(false);
    expect(evalRes.isBreached).toBe(false);
    expect(evalRes.breaches).toEqual([]);
  });

  test('evaluateCandidateTradeGuardrails checks the target live account even when switched inside modal or combined view', () => {
    const trades: Trade[] = [
      makeTrade({
        id: 1,
        mode: 'live_account',
        accountId: 'acc-breached',
        dateTime: '2026-12-05T09:00',
        status: 'SL Hit',
        actualGrowthR: -2,
      }),
      makeTrade({
        id: 2,
        mode: 'live_account',
        accountId: 'acc-healthy',
        dateTime: '2026-12-05T10:00',
        status: 'TP Hit',
        actualGrowthR: 3,
      }),
    ];
    const settings = makeSettings({
      maxDailyLossR: 2,
      maxOverallDrawdownR: 2,
      maxTradesPerDay: 5,
    });

    // Combined Live View masks acc-breached's -2R loss behind acc-healthy's +3R gain (+1R net),
    // yet targeting acc-breached must still flag its account-level breach!
    const breachesOnBreachedAcc = evaluateCandidateTradeGuardrails(
      trades,
      settings,
      {
        mode: 'live_account',
        accountId: 'acc-breached',
        dateTime: '2026-12-05T12:00',
      },
      {
        activeMode: 'live_account',
        activeAccountId: ALL_LIVE_ACCOUNTS_ID,
      },
    );
    expect(breachesOnBreachedAcc.map((b) => b.rule)).toEqual([
      'daily_loss',
      'overall_drawdown',
    ]);

    // Targeting the healthy account while viewing Combined Live keeps it unbreached when combined is also healthy
    const breachesOnHealthyAcc = evaluateCandidateTradeGuardrails(
      trades,
      settings,
      {
        mode: 'live_account',
        accountId: 'acc-healthy',
        dateTime: '2026-12-05T12:00',
      },
      {
        activeMode: 'live_account',
        activeAccountId: ALL_LIVE_ACCOUNTS_ID,
      },
    );
    expect(breachesOnHealthyAcc).toEqual([]);

    // When target account is under maxTradesPerDay (1 < 2) but Combined Live has reached it (2 >= 2), flag combined breach
    const combinedMaxTradesBreach = evaluateCandidateTradeGuardrails(
      trades,
      makeSettings({
        maxDailyLossR: 0,
        maxOverallDrawdownR: 0,
        maxTradesPerDay: 2,
      }),
      {
        mode: 'live_account',
        accountId: 'acc-healthy',
        dateTime: '2026-12-05T12:00',
      },
      {
        activeMode: 'live_account',
        activeAccountId: ALL_LIVE_ACCOUNTS_ID,
      },
    );
    expect(combinedMaxTradesBreach.map((b) => b.rule)).toEqual(['max_trades']);
  });

  test('isolates R:R candidate checks from live_account view, excludes deleted trades, and tracks current recovery drawdown', () => {
    const trades: Trade[] = [
      makeTrade({
        id: 1,
        mode: 'live_account',
        accountId: 'acc-1',
        dateTime: '2026-12-05T09:00',
        status: 'SL Hit',
        actualGrowthR: -3,
      }),
      makeTrade({
        id: 2,
        mode: 'rr',
        accountId: null,
        dateTime: '2026-12-05T10:00',
        status: 'SL Hit',
        actualGrowthR: -3,
        deletedAt: '2026-12-05T11:00:00Z',
      }),
      makeTrade({
        id: 3,
        mode: 'rr',
        accountId: null,
        dateTime: '2026-12-04T09:00',
        status: 'SL Hit',
        actualGrowthR: -3,
      }),
      makeTrade({
        id: 4,
        mode: 'rr',
        accountId: null,
        dateTime: '2026-12-04T12:00',
        status: 'TP Hit',
        actualGrowthR: 2,
      }),
    ];
    const rrCandidate = evaluateCandidateTradeGuardrails(
      trades,
      makeSettings({ maxDailyLossR: 2, maxOverallDrawdownR: 2, maxTradesPerDay: 2 }),
      { mode: 'rr', accountId: null, dateTime: '2026-12-05T12:00' },
      { activeMode: 'live_account', activeAccountId: 'acc-1' },
    );
    // Trade 1 is live_account (different scope), Trade 2 is deletedAt,
    // Trades 3 & 4 leave R:R net current drawdown at only 1R (< 2R) -> unbreached!
    expect(rrCandidate).toEqual([]);
  });

  test('attributes daily_loss to closedAt date when a trade opens on a prior day and closes today', () => {
    const trades: Trade[] = [
      makeTrade({
        id: 1,
        dateTime: '2026-12-04T15:00',
        closedAt: '2026-12-05T09:30',
        status: 'SL Hit',
        actualGrowthR: -2,
      }),
      makeTrade({
        id: 2,
        dateTime: '2026-12-04T10:00',
        status: 'SL Hit',
        actualGrowthR: -1,
      }),
    ];
    const settings = makeSettings({
      maxDailyLossR: 2,
      maxOverallDrawdownR: 0,
      maxTradesPerDay: 2,
    });

    const evalToday = evaluateGuardrails(trades, settings, '2026-12-05');
    expect(evalToday.todayLossR).toBe(2);
    expect(evalToday.todayTradeCount).toBe(0);
    expect(evalToday.breaches.map((b) => b.rule)).toEqual(['daily_loss']);

    const evalYesterday = evaluateGuardrails(trades, settings, '2026-12-04');
    expect(evalYesterday.todayLossR).toBe(1);
    expect(evalYesterday.todayTradeCount).toBe(2);
  });
});
