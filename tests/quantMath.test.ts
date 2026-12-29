import { describe, expect, test } from 'bun:test';
import type { Trade } from '../src/types/trade';
import {
  computeDisciplineWhatIfSeries,
  computeModeComparison,
  computePartialWhatIfComparison,
  computeQuantSummary,
  computeRDistributionBins,
  computeRollingEdgeSeries,
  computeRollingSqnSeries,
  computeTrailingSlGrowthR,
  extractCalendarParts,
  formatFixed,
  reconstructUnscaledRunnerR,
  round2,
  runMonteCarloSimulation,
} from '../src/utils/quantMath';

function makeTrade(overrides: Partial<Trade> = {}): Trade {
  return {
    id: 1,
    uuid: 'u-1',
    mode: 'rr',
    accountId: null,
    dateTime: '2026-10-01T10:00',
    pair: 'EURUSD',
    direction: 'Long',
    session: 'NY',
    setup: 'Setup 1',
    grade: 'A',
    followedRules: true,
    aimedRR: 3,
    reached3R: true,
    status: 'TP Hit',
    actualGrowthR: 3,
    m15Chart: '',
    m1Charts: ['', '', '', '', ''],
    notes: '',
    ...overrides,
  };
}

describe('quantMath core benchmark', () => {
  const benchTrades: Trade[] = [
    makeTrade({ id: 1, dateTime: '2026-10-01T10:00', status: 'TP Hit', actualGrowthR: 3 }),
    makeTrade({ id: 2, dateTime: '2026-10-02T10:00', status: 'TP Hit', actualGrowthR: 3 }),
    makeTrade({ id: 3, dateTime: '2026-10-03T10:00', status: 'TP Hit', actualGrowthR: 3 }),
    makeTrade({ id: 4, dateTime: '2026-10-04T10:00', status: 'BE Hit', actualGrowthR: 0 }),
    makeTrade({ id: 5, dateTime: '2026-10-05T10:00', status: 'SL Hit', actualGrowthR: -1, reached3R: false }),
    makeTrade({ id: 6, dateTime: '2026-10-06T10:00', status: 'SL Hit', actualGrowthR: -1, reached3R: false }),
  ];

  test('computes R-based win/loss/BE rates, expectancy CI, PF, and Sharpe/Sortino', () => {
    const s = computeQuantSummary(benchTrades, 1, 4);
    expect(s.fullWinRate).toBe(50);
    expect(s.lossRate).toBeCloseTo(33.3333, 3);
    expect(s.beRate).toBeCloseTo(16.6667, 3);
    expect(s.totalGrowthR).toBe(7);
    expect(s.meanR).toBe(1.17);
    expect(s.expectancyCiLowR).toBe(-0.98);
    expect(s.expectancyCiHighR).toBe(3.31);
    expect(s.profitFactor).toBe(4.5);
    expect(s.sqnPerTrade).toBe(0.57);
    expect(s.annualizedReturnPct).toBe(294);
    expect(s.annualizedStdDevPct).toBeCloseTo(32.4, 1);
    expect(s.sharpeRatio).toBeCloseTo(8.9496, 3);
    expect(s.sortinoRatio).toBeCloseTo(2.0207, 3);
    expect(s.maxDrawdownR).toBe(-2);
    expect(s.currentDrawdownR).toBe(-2);
    expect(s.recoveryFactor).toBe(3.5);
    expect(s.var95R).toBe(-1);
    expect(s.cvar95R).toBe(-1);
    expect(s.edgeScore).toBe(41.62);
  });

  test('Edge Score is invariant to riskPct and Drawdown pillar is 0 when closedCount === 0', () => {
    const atHalfPct = computeQuantSummary(benchTrades, 0.5);
    const atFivePct = computeQuantSummary(benchTrades, 5);
    expect(atHalfPct.edgeScore).toBe(atFivePct.edgeScore);
    expect(atHalfPct.edgePillars).toEqual(atFivePct.edgePillars);

    const openOnly = computeQuantSummary(
      [makeTrade({ id: 99, status: 'Running', actualGrowthR: 0 })],
      1,
    );
    expect(openOnly.closedCount).toBe(0);
    expect(openOnly.edgeScore).toBeNull();
    const ddPillar = openOnly.edgePillars.find((p) => p.subject === 'Drawdown');
    expect(ddPillar?.score).toBe(0);
    expect(ddPillar?.rawLabel).toBe('—');
  });

  test('tracks currentDrawdownR and daily compDdPct cleanly', () => {
    const seq: Trade[] = [
      makeTrade({ id: 1, dateTime: '2026-10-01T10:00', actualGrowthR: 4 }),
      makeTrade({ id: 2, dateTime: '2026-10-02T10:00', status: 'SL Hit', actualGrowthR: -1, reached3R: false }),
      makeTrade({ id: 3, dateTime: '2026-10-03T10:00', status: 'TP Hit', actualGrowthR: 0.5, reached3R: false }),
    ];
    const s = computeQuantSummary(seq, 2);
    expect(s.maxDrawdownR).toBe(-1);
    expect(s.currentDrawdownR).toBe(-0.5);
    expect(s.dailySeries[1].compDdPct).toBe(-2);
  });

  test('runs deterministic R-based and compound Monte Carlo simulations', () => {
    const returnsR = benchTrades.map((t) => t.actualGrowthR);
    const mcR = runMonteCarloSimulation(returnsR, {
      horizon: 24,
      simulations: 1000,
      riskPct: 1,
      ddLimitR: 5,
      ddLimitPct: 10,
      mode: 'fixed',
      seed: 42,
    });
    expect(mcR.unit).toBe('R');
    expect(mcR.medianEndValue).toBe(28);
    expect(mcR.medianMaxDdR).toBe(3);

    const mcPct = runMonteCarloSimulation(returnsR, {
      horizon: 24,
      simulations: 1000,
      riskPct: 1,
      ddLimitR: 5,
      ddLimitPct: 10,
      mode: 'compound',
      seed: 42,
    });
    expect(mcPct.unit).toBe('%');
    expect(mcPct.medianEndValue).toBe(31.56);
  });
});

describe('discipline what-if, rolling edge, and mode gap', () => {
  test('computeDisciplineWhatIfSeries tracks rule-break cost and mistake tags', () => {
    const sample: Trade[] = [
      makeTrade({
        id: 1,
        dateTime: '2026-10-01T10:00',
        grade: 'A+',
        followedRules: true,
        actualGrowthR: 3,
      }),
      makeTrade({
        id: 2,
        dateTime: '2026-10-02T10:00',
        grade: 'C',
        followedRules: false,
        status: 'SL Hit',
        actualGrowthR: -1,
        tags: ['FOMO Entry', 'Early Entry'],
      }),
      makeTrade({
        id: 3,
        dateTime: '2026-10-03T10:00',
        grade: 'B',
        followedRules: false,
        status: 'SL Hit',
        actualGrowthR: -1,
        tags: ['FOMO Entry'],
      }),
    ];

    const res = computeDisciplineWhatIfSeries(sample);
    expect(res.actualTotalR).toBe(1);
    expect(res.ruleFollowedTotalR).toBe(3);
    expect(res.aGradeTotalR).toBe(3);
    expect(res.ruleBreakCostR).toBe(2);
    expect(res.ruleBreakCount).toBe(2);
    expect(res.mistakeCostRanking[0]).toEqual({
      tag: 'FOMO Entry',
      count: 2,
      totalR: -2,
      avgR: -1,
    });
  });

  test('computeRollingEdgeSeries computes rolling window winRate, expectancy, and PF', () => {
    const sample: Trade[] = [
      makeTrade({ id: 1, dateTime: '2026-10-01T10:00', status: 'TP Hit', actualGrowthR: 3 }),
      makeTrade({ id: 2, dateTime: '2026-10-02T10:00', status: 'SL Hit', actualGrowthR: -1 }),
      makeTrade({ id: 3, dateTime: '2026-10-03T10:00', status: 'TP Hit', actualGrowthR: 3 }),
    ];

    const res = computeRollingEdgeSeries(sample, 2);
    expect(res.windowSize).toBe(2);
    expect(res.points).toHaveLength(2);
    expect(res.points[0].winRatePct).toBe(50);
    expect(res.points[0].expectancyR).toBe(1);
    expect(res.points[0].profitFactor).toBe(3);
    expect(res.points[1].expectancyR).toBe(1);
  });
  test('computeModeComparison compares R:R Mode vs Live Accounts and guards non-finite PF deltas', () => {
    const sample: Trade[] = [
      makeTrade({ id: 1, mode: 'rr', accountId: null, status: 'TP Hit', actualGrowthR: 3, followedRules: true }),
      makeTrade({ id: 2, mode: 'live_account', accountId: 'acc-1', status: 'SL Hit', actualGrowthR: -1, followedRules: false }),
    ];

    const cmp = computeModeComparison(sample, 1);
    expect(cmp.rr.closedCount).toBe(1);
    expect(cmp.live.closedCount).toBe(1);
    expect(cmp.winRateDelta).toBe(-100);
    expect(cmp.expectancyDeltaR).toBe(-4);
    expect(cmp.rulesFollowedDeltaPct).toBe(-100);
    expect(cmp.profitFactorDelta).toBeNull();
  });

  test('reconstructUnscaledRunnerR & computePartialWhatIfComparison use custom partial settings accurately', () => {
    // 30% scaled at 2R = 0.6R, remaining 70% stopped at SL (-1R) = -0.7R => net actualGrowthR = -0.1R
    const customSlAfterPartial = makeTrade({
      id: 10,
      status: 'SL Hit',
      aimedRR: 4,
      reached3R: true,
      actualGrowthR: -0.1,
    });
    expect(reconstructUnscaledRunnerR(customSlAfterPartial, 2, 30)).toBeCloseTo(
      -1,
      5,
    );

    // Non-partial TP Hit respects stored net actualGrowthR directly
    const unscaledTp = makeTrade({
      id: 13,
      status: 'TP Hit',
      aimedRR: 2.5,
      reached3R: false,
      actualGrowthR: 2.5,
    });
    expect(reconstructUnscaledRunnerR(unscaledTp, 3, 50)).toBe(2.5);

    // 100% partial closed with SL Hit status still maps SL runner leg cleanly to -1R
    const fullPartialSl = makeTrade({
      id: 14,
      status: 'SL Hit',
      aimedRR: 5,
      reached3R: true,
      actualGrowthR: 3,
    });
    expect(reconstructUnscaledRunnerR(fullPartialSl, 3, 100)).toBe(-1);

    // 50% scaled at 3R = 1.5R, remaining 50% closed at BE (0R) via SL/trailing => net actualGrowthR = 1.5R
    const defaultPartialBe = makeTrade({
      id: 11,
      status: 'Trailing SL',
      aimedRR: 5,
      reached3R: true,
      actualGrowthR: 1.5,
      closedRR: undefined,
    });
    expect(reconstructUnscaledRunnerR(defaultPartialBe, 3, 50)).toBeCloseTo(
      0,
      5,
    );

    const customComparison = computePartialWhatIfComparison(
      [
        customSlAfterPartial,
        makeTrade({
          id: 12,
          status: 'TP Hit',
          aimedRR: 4,
          reached3R: true,
          actualGrowthR: 3.4,
        }),
      ],
      { partialTriggerR: 2, partialClosePct: 30 },
    );

    expect(customComparison[0].strategy).toBe('Actual (30% @ 2R)');
    expect(customComparison[0].netR).toBe(3.3);
    expect(customComparison[1].strategy).toBe('Hold 100% to Exit');
    expect(customComparison[1].netR).toBe(3);
    expect(customComparison[2].strategy).toBe('Close 100% @ 2R');
    expect(customComparison[2].netR).toBe(4);
  });

  test('extractCalendarParts avoids UTC midnight date-shift across ISO formats', () => {
    // 2026-12-01 is Tuesday (dayOfWeek = 2)
    expect(extractCalendarParts('2026-12-01')).toEqual({
      year: '2026',
      yearMonth: '2026-12',
      dayOfWeek: 2,
    });
    expect(extractCalendarParts('2026-12-01T00:05')).toEqual({
      year: '2026',
      yearMonth: '2026-12',
      dayOfWeek: 2,
    });
    expect(extractCalendarParts('2026-12-01T00:05:00Z')).toEqual({
      year: '2026',
      yearMonth: '2026-12',
      dayOfWeek: 2,
    });
  });

  test('handles empty, all-win, all-loss, compound ruin, partialClosePct=0, and df>30 t-crit safely', () => {
    const empty = computeQuantSummary([], 1);
    expect(empty.closedCount).toBe(0);
    expect(empty.profitFactor).toBeNull();
    expect(empty.payoffRatio).toBeNull();
    expect(empty.expectancyCiLowR).toBeNull();
    expect(empty.edgeScore).toBeNull();

    const allWin = computeQuantSummary(
      [
        makeTrade({ id: 1, status: 'TP Hit', actualGrowthR: 2 }),
        makeTrade({ id: 2, status: 'TP Hit', actualGrowthR: 3 }),
      ],
      1,
    );
    expect(allWin.profitFactor).toBe(Infinity);
    expect(allWin.payoffRatio).toBe(Infinity);
    expect(allWin.sortinoRatio).toBe(Infinity);

    const allLoss = computeQuantSummary(
      [
        makeTrade({ id: 1, status: 'SL Hit', actualGrowthR: -1 }),
        makeTrade({ id: 2, status: 'SL Hit', actualGrowthR: -1 }),
      ],
      100,
    );
    expect(allLoss.profitFactor).toBe(0);
    expect(allLoss.payoffRatio).toBe(0);
    expect(allLoss.maxDrawdownPctCompound).toBe(-100);

    // 32 identical non-zero trades -> df = 31 uses tail t-crit (~2.04) instead of dropping straight to 1.96
    const thirtyTwo = Array.from({ length: 32 }, (_, idx) =>
      makeTrade({
        id: idx + 1,
        dateTime: `2026-10-01T${String(idx % 24).padStart(2, '0')}:00`,
        status: idx % 2 === 0 ? 'TP Hit' : 'SL Hit',
        actualGrowthR: idx % 2 === 0 ? 3 : -1,
      }),
    );
    const ci32 = computeQuantSummary(thirtyTwo, 1);
    expect(ci32.expectancyCiLowR).not.toBeNull();
    expect(ci32.expectancyCiHighR).not.toBeNull();

    // partialClosePct = 0 leaves full runner intact cleanly
    const slAfterPartial = makeTrade({
      id: 9,
      status: 'SL Hit',
      reached3R: true,
      actualGrowthR: -1,
    });
    expect(reconstructUnscaledRunnerR(slAfterPartial, 3, 0)).toBe(-1);

    // empty/non-positive horizon Monte Carlo safety
    const zeroMc = runMonteCarloSimulation([], {
      horizon: 10,
      simulations: 10,
      riskPct: 1,
      ddLimitPct: 10,
      mode: 'fixed',
      seed: 1,
    });
    expect(zeroMc.probProfitPct).toBe(0);

    // sub-0.005 negative mistake totals round to 0 and must be excluded from net-negative ranking
    const tinyMistake = computeDisciplineWhatIfSeries([
      makeTrade({
        id: 10,
        status: 'SL Hit',
        actualGrowthR: -0.004,
        followedRules: false,
        tags: ['Micro Slip'],
      }),
      makeTrade({
        id: 11,
        status: 'SL Hit',
        actualGrowthR: -0.5,
        followedRules: false,
        tags: ['Revenge Trade'],
      }),
    ]);
    expect(tinyMistake.mistakeCostRanking.map((m) => m.tag)).toEqual([
      'Revenge Trade',
    ]);
  });

  test('computes streaks with BE resets, trading day consistency, profit concentration, drawdowns, and floating-point cancellation safely', () => {
    const sample: Trade[] = [
      makeTrade({ id: 1, dateTime: '2026-10-01T09:00', status: 'TP Hit', actualGrowthR: 3 }),
      makeTrade({ id: 2, dateTime: '2026-10-01T14:00', status: 'TP Hit', actualGrowthR: 2 }),
      makeTrade({ id: 3, dateTime: '2026-10-02T09:00', status: 'BE Hit', actualGrowthR: 0 }),
      makeTrade({ id: 4, dateTime: '2026-10-03T09:00', status: 'SL Hit', actualGrowthR: -1 }),
      makeTrade({ id: 5, dateTime: '2026-10-04T09:00', status: 'SL Hit', actualGrowthR: -1 }),
      makeTrade({ id: 6, dateTime: '2026-10-05T09:00', status: 'TP Hit', actualGrowthR: 4 }),
    ];
    const summary = computeQuantSummary(sample, 1);
    expect(summary.maxWinStreak).toBe(2);
    expect(summary.maxLossStreak).toBe(2);
    expect(summary.currentStreak).toEqual({ type: 'W', count: 1 });
    expect(summary.tradingDays).toBe(5);
    expect(summary.profitableDays).toBe(2);
    expect(summary.profitableDaysPct).toBe(40);
    expect(summary.maxDrawdownPctFixed).toBe(-2);
    expect(summary.maxRelativeDdPct).toBeLessThan(0);
    expect(summary.profitConcentration).toBeCloseTo(5 / 9, 4);

    // Floating-point cancellation (0.1 + 0.2 - 0.3 !== 0 in IEEE 754) must round cleanly without -0
    const cancellation = computeQuantSummary(
      [
        makeTrade({ id: 10, dateTime: '2026-10-10T09:00', status: 'TP Hit', actualGrowthR: 0.1 }),
        makeTrade({ id: 11, dateTime: '2026-10-10T10:00', status: 'TP Hit', actualGrowthR: 0.2 }),
        makeTrade({ id: 12, dateTime: '2026-10-10T11:00', status: 'SL Hit', actualGrowthR: -0.3 }),
      ],
      1,
    );
    expect(cancellation.totalGrowthR).toBe(0);
    expect(Object.is(cancellation.totalGrowthR, -0)).toBe(false);
    expect(cancellation.currentDrawdownR).toBe(-0.3);

    const recovered = computeQuantSummary(
      [
        makeTrade({ id: 13, dateTime: '2026-10-11T09:00', status: 'TP Hit', actualGrowthR: 0.1 }),
        makeTrade({ id: 14, dateTime: '2026-10-11T10:00', status: 'TP Hit', actualGrowthR: 0.2 }),
        makeTrade({ id: 15, dateTime: '2026-10-11T11:00', status: 'SL Hit', actualGrowthR: -0.3 }),
        makeTrade({ id: 16, dateTime: '2026-10-11T12:00', status: 'TP Hit', actualGrowthR: 0.3 }),
      ],
      1,
    );
    expect(recovered.currentDrawdownR).toBe(0);
    expect(Object.is(recovered.currentDrawdownR, -0)).toBe(false);
    expect(formatFixed(-0.004)).toBe('0.00');
  });

  test('computes SQN, t-stat, p-value, break-even win %, Kelly %, median/skew/kurtosis, Ulcer Index, and 5-loss streak odds', () => {
    const empty = computeQuantSummary([], 1);
    expect(empty.sqn).toBeNull();
    expect(empty.sqnLabel).toBe('Insufficient Data');
    expect(empty.tStat).toBeNull();
    expect(empty.pValue).toBeNull();
    expect(empty.ulcerIndexR).toBe(0);
    expect(empty.fiveLossStreakProb50).toBe(0);

    const sample = [
      makeTrade({ id: 1, dateTime: '2026-10-01T09:00', status: 'TP Hit', actualGrowthR: 3 }),
      makeTrade({ id: 2, dateTime: '2026-10-02T09:00', status: 'SL Hit', actualGrowthR: -1 }),
      makeTrade({ id: 3, dateTime: '2026-10-03T09:00', status: 'TP Hit', actualGrowthR: 2 }),
      makeTrade({ id: 4, dateTime: '2026-10-04T09:00', status: 'SL Hit', actualGrowthR: -1 }),
      makeTrade({ id: 5, dateTime: '2026-10-05T09:00', status: 'TP Hit', actualGrowthR: 4 }),
      makeTrade({ id: 6, dateTime: '2026-10-06T09:00', status: 'BE Hit', actualGrowthR: 0 }),
    ];
    const q = computeQuantSummary(sample, 1);
    expect(q.sqn).not.toBeNull();
    expect(q.tStat).toBeGreaterThan(0);
    expect(q.pValue).toBeGreaterThan(0);
    expect(q.pValue).toBeLessThan(1);
    expect(q.breakEvenWinRate).toBe(25); // payoffRatio = 3:1 => 1/(1+3) = 25%
    expect(q.nonBeWinRate).toBe(60); // 3 wins / 5 decisive
    expect(q.kellyPct).toBeCloseTo(46.67, 1);
    expect(q.halfKellyPct).toBe(23.33);
    expect(q.medianR).toBe(1);
    expect(q.bestTradeR).toBe(4);
    expect(q.worstTradeR).toBe(-1);
    expect(q.skewness).not.toBeNull();
    expect(q.kurtosis).not.toBeNull();
    expect(q.ulcerIndexR).toBeGreaterThan(0);
    expect(q.fiveLossStreakProb50).toBeGreaterThan(0);
    expect(q.fiveLossStreakProb50).toBeLessThan(100);
  });
});

describe('quantMath mathematical accuracy', () => {
  test('maps Van Tharp SQN thresholds accurately', () => {
    // 10 trades: 5 at +3R, 5 at -1R => mean=1, stdDev=sqrt(40/9)=2.108, sqn=sqrt(10)*1/2.108=1.50 (<1.6)
    const poorTrades: Trade[] = [
      ...Array.from({ length: 5 }, (_, i) =>
        makeTrade({ id: i + 1, dateTime: `2026-10-0${i + 1}T10:00`, status: 'TP Hit', actualGrowthR: 3 }),
      ),
      ...Array.from({ length: 5 }, (_, i) =>
        makeTrade({ id: i + 6, dateTime: `2026-10-1${i}T10:00`, status: 'SL Hit', actualGrowthR: -1, reached3R: false }),
      ),
    ];
    const poor = computeQuantSummary(poorTrades, 1);
    expect(poor.sqn).toBeLessThan(1.6);
    expect(poor.sqnLabel).toBe('Poor / Hard to Trade');

    // 16 trades: 12 at +2R, 4 at -1R => mean=1.25, stdDev=1.3416, sqn=4*1.25/1.3416=3.73 (3.0..5.1 => Excellent)
    const excellentTrades: Trade[] = [
      ...Array.from({ length: 12 }, (_, i) =>
        makeTrade({ id: i + 1, dateTime: `2026-10-${String(i + 1).padStart(2, '0')}T10:00`, status: 'TP Hit', actualGrowthR: 2 }),
      ),
      ...Array.from({ length: 4 }, (_, i) =>
        makeTrade({ id: i + 13, dateTime: `2026-10-${String(i + 13).padStart(2, '0')}T10:00`, status: 'SL Hit', actualGrowthR: -1, reached3R: false }),
      ),
    ];
    const excellent = computeQuantSummary(excellentTrades, 1);
    expect(excellent.sqn).toBeGreaterThanOrEqual(3.0);
    expect(excellent.sqn).toBeLessThan(5.1);
    expect(excellent.sqnLabel).toBe('Excellent');
  });

  test('computes two-sided Student-t pValue accurately at df=9, t≈2.262', () => {
    // 10 trades with mean=1, stdDev=sqrt(10)/2.262157 ≈ 1.3978 => tStat ≈ 2.262157, pValue ≈ 0.05
    // Construct 5 at (1 + d) and 5 at (1 - d) where stdDev = d * sqrt(10/9)
    const d = 1.397897 / Math.sqrt(10 / 9);
    const trades: Trade[] = [
      ...Array.from({ length: 5 }, (_, i) =>
        makeTrade({ id: i + 1, dateTime: `2026-10-0${i + 1}T10:00`, status: 'TP Hit', actualGrowthR: 1 + d }),
      ),
      ...Array.from({ length: 5 }, (_, i) =>
        makeTrade({ id: i + 6, dateTime: `2026-10-1${i}T10:00`, status: 'SL Hit', actualGrowthR: 1 - d, reached3R: false }),
      ),
    ];
    const q = computeQuantSummary(trades, 1);
    expect(q.tStat).toBeCloseTo(2.26, 1);
    expect(q.pValue).toBeCloseTo(0.05, 2);
  });

  test('reports negative tStat and pValue < 0.05 for statistically significant losing edge', () => {
    const losingTrades: Trade[] = Array.from({ length: 20 }, (_, i) =>
      makeTrade({
        id: i + 1,
        dateTime: `2026-10-${String(i + 1).padStart(2, '0')}T10:00`,
        status: 'SL Hit',
        actualGrowthR: i % 2 === 0 ? -1 : -0.8,
        reached3R: false,
      }),
    );
    const q = computeQuantSummary(losingTrades, 1);
    expect(q.meanR).toBeLessThan(0);
    expect(q.tStat).toBeLessThan(0);
    expect(q.pValue).not.toBeNull();
    expect(q.pValue!).toBeLessThan(0.05);
  });
});

describe('Rolling 100-Trade SQN & SQN-per-Trade (Sharpe of R)', () => {
  test('computes Rolling 100-Trade SQN over the latest 100 trades and SQN-per-Trade (Sharpe of R)', () => {
    const empty = computeQuantSummary([], 1);
    expect(empty.sqn).toBeNull();
    expect(empty.sqnPerTrade).toBeNull();
    expect(empty.sqnSampleSize).toBe(0);

    const single = computeQuantSummary(
      [makeTrade({ id: 1, dateTime: '2026-01-01T10:00', status: 'TP Hit', actualGrowthR: 3 })],
      1,
    );
    expect(single.sqn).toBeNull();
    expect(single.sqnPerTrade).toBeNull();
    expect(single.sqnSampleSize).toBe(1);

    // 120 trades: first 20 are +3R wins, last 100 alternate 50 +3R and 50 -1R
    const trades: Trade[] = [];
    for (let i = 0; i < 120; i += 1) {
      const day = String(Math.floor(i / 4) + 1).padStart(2, '0');
      const month = String(Math.floor(i / 100) + 1).padStart(2, '0');
      const hour = String(9 + (i % 4)).padStart(2, '0');
      const isWin = i < 20 || i % 2 === 0;
      trades.push(
        makeTrade({
          id: i + 1,
          dateTime: `2026-${month}-${day}T${hour}:00`,
          status: isWin ? 'TP Hit' : 'SL Hit',
          actualGrowthR: isWin ? 3 : -1,
        }),
      );
    }

    const q = computeQuantSummary(trades, 1);
    expect(q.sqnSampleSize).toBe(100);
    // Last 100 trades: mean = 1, sd = sqrt(400 / 99) = 2.0100756, sqn = 10 * 1 / 2.0100756 = 4.97
    expect(q.sqn).toBe(4.97);
    expect(q.sqnPerTrade).toBe(Number((q.meanR / q.stdDevR).toFixed(2)));
  });
});

describe('Kelly avgLossR normalization & Statistics tab helpers', () => {
  test('scales Kelly % by avgLossR when average loss is not 1R', () => {
    // 3 wins at +4R, 2 losses at -2R => pWin = 0.6, avgWinR = 4, avgLossR = 2, payoffRatio = 2
    // exact Kelly = (0.6 - 0.4 / 2) / 2 = 0.4 / 2 = 0.20 (20%)
    const trades: Trade[] = [
      makeTrade({ id: 1, dateTime: '2026-01-01T10:00', status: 'TP Hit', actualGrowthR: 4 }),
      makeTrade({ id: 2, dateTime: '2026-01-02T10:00', status: 'TP Hit', actualGrowthR: 4 }),
      makeTrade({ id: 3, dateTime: '2026-01-03T10:00', status: 'TP Hit', actualGrowthR: 4 }),
      makeTrade({ id: 4, dateTime: '2026-01-04T10:00', status: 'SL Hit', actualGrowthR: -2 }),
      makeTrade({ id: 5, dateTime: '2026-01-05T10:00', status: 'SL Hit', actualGrowthR: -2 }),
    ];
    const q = computeQuantSummary(trades, 1);
    expect(q.payoffRatio).toBe(2);
    expect(q.kellyPct).toBe(20);
    expect(q.halfKellyPct).toBe(10);
  });

  test('computeRollingSqnSeries returns empty below window and exact rolling values above', () => {
    const trades: Trade[] = [
      makeTrade({ id: 1, dateTime: '2026-01-01T10:00', status: 'TP Hit', actualGrowthR: 3 }),
      makeTrade({ id: 2, dateTime: '2026-01-02T10:00', status: 'SL Hit', actualGrowthR: -1 }),
      makeTrade({ id: 3, dateTime: '2026-01-03T10:00', status: 'TP Hit', actualGrowthR: 3 }),
    ];
    expect(computeRollingSqnSeries(trades, 4).points).toEqual([]);

    const series = computeRollingSqnSeries(trades, 2);
    expect(series.points).toHaveLength(2);
    // Slice [3, -1]: mean = 1, sd = sqrt(8) = 2.8284, sqnPerTrade = 0.35, sqn = 0.50
    expect(series.points[0].sqnPerTrade).toBe(0.35);
    expect(series.points[0].sqn).toBe(0.5);
  });

  test('computeRDistributionBins builds exact discrete bins and 0.5R histogram bins', () => {
    const discrete = [
      makeTrade({ id: 1, status: 'SL Hit', actualGrowthR: -1 }),
      makeTrade({ id: 2, status: 'BE Hit', actualGrowthR: 0 }),
      makeTrade({ id: 3, status: 'TP Hit', actualGrowthR: 3 }),
      makeTrade({ id: 4, status: 'TP Hit', actualGrowthR: 3 }),
    ];
    const bins = computeRDistributionBins(discrete);
    expect(bins.map((b) => [b.label, b.count, b.fill])).toEqual([
      ['-1R', 1, '#f43f5e'],
      ['0R', 1, '#eab308'],
      ['+3R', 2, '#10b981'],
    ]);

    const manyDistinct = Array.from({ length: 12 }, (_, i) =>
      makeTrade({ id: i + 1, status: 'TP Hit', actualGrowthR: 0.2 * (i + 1) }),
    );
    const hist = computeRDistributionBins(manyDistinct);
    expect(hist.length).toBeLessThan(12);
    expect(hist.reduce((s, b) => s + b.count, 0)).toBe(12);
  });

  test('profitableDays uses round2(dayR) > 0 to match Calendar/Share Card green-day threshold', () => {
    const trades: Trade[] = [
      makeTrade({ id: 1, dateTime: '2026-10-01T10:00', status: 'TP Hit', actualGrowthR: 0.004 }),
      makeTrade({ id: 2, dateTime: '2026-10-02T10:00', status: 'TP Hit', actualGrowthR: 0.01 }),
    ];
    const q = computeQuantSummary(trades, 1);
    expect(q.tradingDays).toBe(2);
    expect(q.profitableDays).toBe(1);
    expect(q.profitableDaysPct).toBe(50);
  });

  test('runMonteCarloSimulation reports exact cumulative medianMaxDdR in compound mode', () => {
    const mc = runMonteCarloSimulation([-1], {
      horizon: 3,
      simulations: 20,
      riskPct: 10,
      ddLimitPct: 20,
      mode: 'compound',
      seed: 1,
    });
    expect(mc.medianMaxDdR).toBe(3);
    expect(mc.medianMaxDdPct).toBe(27.1);
  });

  test('computes true annualized Sharpe Ratio with Risk-Free Rate separately from SQN-per-Trade', () => {
    // 6 trades on 6 separate days alternating +0.05R and -0.03R at 1% risk:
    // meanR = +0.01R, stdDevR > 0 => sqnPerTrade > 0
    // meanDailyPct = +0.01% => annualizedReturnPct = +2.52% < 4% Rf => sharpeRatio < 0
    const trades: Trade[] = [
      makeTrade({ id: 1, dateTime: '2026-10-01T10:00', status: 'TP Hit', actualGrowthR: 0.05 }),
      makeTrade({ id: 2, dateTime: '2026-10-02T10:00', status: 'SL Hit', actualGrowthR: -0.03 }),
      makeTrade({ id: 3, dateTime: '2026-10-03T10:00', status: 'TP Hit', actualGrowthR: 0.05 }),
      makeTrade({ id: 4, dateTime: '2026-10-04T10:00', status: 'SL Hit', actualGrowthR: -0.03 }),
      makeTrade({ id: 5, dateTime: '2026-10-05T10:00', status: 'TP Hit', actualGrowthR: 0.05 }),
      makeTrade({ id: 6, dateTime: '2026-10-06T10:00', status: 'SL Hit', actualGrowthR: -0.03 }),
    ];

    const at4Rf = computeQuantSummary(trades, 1, 4);
    expect(at4Rf.sqnPerTrade).toBeGreaterThan(0);
    expect(at4Rf.annualizedReturnPct).toBe(2.52);
    expect(at4Rf.sharpeRatio!).toBeLessThan(0);

    const at0Rf = computeQuantSummary(trades, 1, 0);
    expect(at0Rf.sqnPerTrade).toBe(at4Rf.sqnPerTrade);
    expect(at0Rf.sharpeRatio!).toBeGreaterThan(0);

    // Multiple trades on a single trading day (D = 1): sqnPerTrade is defined, sharpeRatio is null
    const sameDay = [
      makeTrade({ id: 1, dateTime: '2026-10-01T09:00', status: 'TP Hit', actualGrowthR: 3 }),
      makeTrade({ id: 2, dateTime: '2026-10-01T11:00', status: 'SL Hit', actualGrowthR: -1 }),
    ];
    const qSameDay = computeQuantSummary(sameDay, 1, 4);
    expect(qSameDay.sqnPerTrade).not.toBeNull();
    expect(qSameDay.sharpeRatio).toBeNull();
  });
});

describe('audit fixes: round2, t-crit tail, dailySeries EOD DD, Edge Score damping, symmetric histogram, Kelly all-loss', () => {
  test('round2 and formatFixed round half-away-from-zero cleanly without binary float drift', () => {
    expect(round2(1.005)).toBe(1.01);
    expect(round2(-1.005)).toBe(-1.01);
    expect(round2(35.855)).toBe(35.86);
    expect(round2(1e-7)).toBe(0);
    expect(round2(1e21)).toBe(1e21);
    expect(formatFixed(1.005)).toBe('1.01');
    expect(formatFixed(-1.005)).toBe('-1.01');
  });

  test('computeRDistributionBins (>10 distinct values) bins negative halves symmetrically away from zero', () => {
    const trades: Trade[] = [
      makeTrade({ id: 1, status: 'SL Hit', actualGrowthR: -0.25 }),
      makeTrade({ id: 2, status: 'TP Hit', actualGrowthR: 0.25 }),
      makeTrade({ id: 3, status: 'SL Hit', actualGrowthR: -0.75 }),
      makeTrade({ id: 4, status: 'TP Hit', actualGrowthR: 0.75 }),
      ...Array.from({ length: 8 }, (_, i) =>
        makeTrade({ id: 5 + i, status: 'TP Hit', actualGrowthR: 1.6 + i * 0.2 }),
      ),
    ];
    const bins = computeRDistributionBins(trades);
    const negHalf = bins.find((b) => b.rMid === -0.5);
    const posHalf = bins.find((b) => b.rMid === 0.5);
    const negOne = bins.find((b) => b.rMid === -1);
    const posOne = bins.find((b) => b.rMid === 1);
    expect(negHalf?.count).toBe(1);
    expect(negHalf?.fill).toBe('#f43f5e');
    expect(posHalf?.count).toBe(1);
    expect(posHalf?.fill).toBe('#10b981');
    expect(negOne?.count).toBe(1);
    expect(posOne?.count).toBe(1);
  });

  test('dailySeries reports end-of-day relDdPct and compDdPct after same-day recovery', () => {
    const trades: Trade[] = [
      makeTrade({ id: 1, dateTime: '2026-10-01T09:00', status: 'SL Hit', actualGrowthR: -2 }),
      makeTrade({ id: 2, dateTime: '2026-10-01T14:00', status: 'TP Hit', actualGrowthR: 3 }),
    ];
    const q = computeQuantSummary(trades, 1);
    expect(q.maxDrawdownR).toBe(-2);
    expect(q.dailySeries).toHaveLength(1);
    expect(q.dailySeries[0].cumR).toBe(1);
    expect(q.dailySeries[0].relDdPct).toBe(0);
    expect(q.dailySeries[0].compDdPct).toBe(0);
  });

  test('studentTCrit95 shrinks smoothly above df = 240 without a step cliff', () => {
    const mkSample = (n: number) =>
      Array.from({ length: n }, (_, i) =>
        makeTrade({
          id: i + 1,
          dateTime: `2026-10-${String((i % 28) + 1).padStart(2, '0')}T10:00`,
          status: i % 2 === 0 ? 'TP Hit' : 'SL Hit',
          actualGrowthR: i % 2 === 0 ? 3 : -1,
        }),
      );
    const q241 = computeQuantSummary(mkSample(241), 1);
    const q242 = computeQuantSummary(mkSample(242), 1);
    const w241 = (q241.expectancyCiHighR ?? 0) - (q241.expectancyCiLowR ?? 0);
    const w242 = (q242.expectancyCiHighR ?? 0) - (q242.expectancyCiLowR ?? 0);
    expect(w242).toBeLessThanOrEqual(w241);
  });

  test('Edge Score applies sqrt(N/30) small-sample damping below 30 trades and full weight at 30+', () => {
    const mk = (n: number) =>
      Array.from({ length: n }, (_, i) =>
        makeTrade({
          id: i + 1,
          dateTime: `2026-10-${String((i % 28) + 1).padStart(2, '0')}T10:00`,
          status: i % 2 === 0 ? 'TP Hit' : 'SL Hit',
          actualGrowthR: i % 2 === 0 ? 3 : -1,
        }),
      );
    const q6 = computeQuantSummary(mk(6), 1);
    const q18 = computeQuantSummary(mk(18), 1);
    const q30 = computeQuantSummary(mk(30), 1);
    expect(q6.edgeScore).not.toBeNull();
    expect(q18.edgeScore).not.toBeNull();
    expect(q30.edgeScore).not.toBeNull();
    expect(q6.edgeScore!).toBeLessThan(q18.edgeScore!);
    expect(q18.edgeScore!).toBeLessThan(q30.edgeScore!);
  });

  test('Kelly % returns 0 for all-loss books and null for all-win books', () => {
    const allLoss = computeQuantSummary(
      [
        makeTrade({ id: 1, status: 'SL Hit', actualGrowthR: -1 }),
        makeTrade({ id: 2, status: 'SL Hit', actualGrowthR: -1 }),
      ],
      1,
    );
    expect(allLoss.kellyPct).toBe(0);
    expect(allLoss.halfKellyPct).toBe(0);

    const allWin = computeQuantSummary(
      [
        makeTrade({ id: 1, status: 'TP Hit', actualGrowthR: 3 }),
        makeTrade({ id: 2, status: 'TP Hit', actualGrowthR: 3 }),
      ],
      1,
    );
    expect(allWin.kellyPct).toBeNull();
    expect(allWin.halfKellyPct).toBeNull();
  });

  test('computeTrailingSlGrowthR handles 100% exit, partial close, and round-trips with reconstructUnscaledRunnerR', () => {
    expect(computeTrailingSlGrowthR(1.5, false, 3, 100)).toBe(1.5);
    expect(computeTrailingSlGrowthR(-0.5, false, 3, 100)).toBe(-0.5);
    expect(computeTrailingSlGrowthR(0, false, 3, 100)).toBe(0);
    expect(computeTrailingSlGrowthR(4.2, true, 3, 100)).toBe(4.2);
    expect(computeTrailingSlGrowthR(1.5, false, 3, 50)).toBe(1.5);
    expect(computeTrailingSlGrowthR(5, true, 3, 50)).toBe(4);
    const reconstructed = reconstructUnscaledRunnerR(
      makeTrade({
        status: 'Trailing SL',
        reached3R: true,
        actualGrowthR: computeTrailingSlGrowthR(5, true, 3, 50),
        closedRR: undefined,
      }),
      3,
      50,
    );
    expect(reconstructed).toBe(5);
  });
});
