import { describe, expect, test } from 'bun:test';
import { EMPTY_M1_CHARTS, type Trade } from '../src/types/trade';
import {
  buildMonthlyCardGrid,
  computeRecapCardStats,
} from '../src/utils/shareCardPng';

function makeTrade(overrides: Partial<Trade>): Trade {
  return {
    dateTime: '2026-12-07T10:00',
    pair: 'XAUUSD',
    direction: 'Long',
    session: 'London',
    setup: 'Setup 1',
    followedRules: true,
    aimedRR: 3,
    reached3R: false,
    status: 'TP Hit',
    actualGrowthR: 3,
    m15Chart: '',
    m1Charts: [...EMPTY_M1_CHARTS],
    notes: '',
    ...overrides,
  };
}

describe('shareCardPng helpers', () => {
  test('computes recap stats accurately and excludes Running trades', () => {
    const empty = computeRecapCardStats([], 1);
    expect(empty.totalTrades).toBe(0);
    expect(empty.winRateExclBe).toBe(0);
    expect(empty.rulesFollowedPct).toBeNull();

    const trades: Trade[] = [
      makeTrade({
        dateTime: '2026-12-07T09:00',
        pair: 'XAUUSD',
        session: 'London',
        status: 'TP Hit',
        actualGrowthR: 3,
        reached3R: true,
        followedRules: true,
      }),
      makeTrade({
        dateTime: '2026-12-08T14:00',
        pair: 'EURUSD',
        session: 'NY',
        status: 'BE Hit',
        actualGrowthR: 0,
        followedRules: true,
      }),
      makeTrade({
        dateTime: '2026-12-09T14:30',
        pair: 'XAUUSD',
        session: 'NY',
        status: 'SL Hit',
        actualGrowthR: -1,
        followedRules: false,
      }),
      makeTrade({
        dateTime: '2026-12-10T10:00',
        pair: 'GBPUSD',
        session: 'London',
        status: 'Running',
        actualGrowthR: 0,
      }),
    ];

    const stats = computeRecapCardStats(trades, 1);
    expect(stats.totalTrades).toBe(3);
    expect(stats.tpCount).toBe(1);
    expect(stats.beCount).toBe(1);
    expect(stats.slCount).toBe(1);
    expect(stats.netR).toBe(2);
    expect(stats.netPct).toBe(2);
    expect(stats.winRateExclBe).toBe(50);
    expect(stats.rulesFollowedPct).toBe(66.67);
    expect(stats.greenDays).toBe(1);
    expect(stats.redDays).toBe(1);
    expect(stats.bestSession).toBe('London');
    expect(stats.topPair).toBe('XAUUSD');
  });

  test('builds Mon-Fri monthly grid by default and includes weekends only when weekend trades exist', () => {
    const weekdayOnly = [
      makeTrade({ dateTime: '2026-12-07T10:00', actualGrowthR: 3 }),
    ];
    const grid1 = buildMonthlyCardGrid(weekdayOnly, '2026-12');
    expect(grid1.includeWeekends).toBe(false);
    expect(grid1.weeks[0].days.length).toBe(5);

    const withWeekend = [
      ...weekdayOnly,
      makeTrade({ dateTime: '2026-12-12T10:00', actualGrowthR: -1 }),
    ];
    const grid2 = buildMonthlyCardGrid(withWeekend, '2026-12');
    expect(grid2.includeWeekends).toBe(true);
    expect(grid2.weeks[0].days.length).toBe(7);
  });
});
