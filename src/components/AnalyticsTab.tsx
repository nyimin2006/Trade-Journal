import { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Printer,
  TrendingUp,
} from 'lucide-react';
import {
  DarkChartTooltip,
  MatchedLegend,
  SubTabSummaryCard,
  getAlignedPnlDomains,
  getAlignedRAndPctDomains,
} from './analyticsChartHelpers';
import { normalizeRiskPct } from '../utils/quantMath';
import {
  HTF_BIASES,
  LIQUIDITY_STATES,
  MARKET_CONDITIONS,
  MARKET_STRUCTURES,
  NEWS_IMPACTS,
  TRADE_GRADES,
  type Trade,
  type TradingAccount,
  type UserSettings,
} from '../types/trade';
import { getSetupLabel } from '../utils/settings';
import {
  computeBreakevenWinRate,
  computeNonBeWinRate,
  formatBreakevenPayoffContext,
  formatSignedR,
} from '../utils/formatters';
import {
  computeDisciplineWhatIfSeries,
  computeQuantSummary,
  extractCalendarParts,
  formatFixed,
  isWinningTrade,
  round2,
  roundTo,
} from '../utils/quantMath';
import { drawdownRTier, kpiTextClass, netRTier } from '../utils/kpiColors';
import { EdgeLabSection } from './EdgeLabSection';
import { MonteCarloCard } from './MonteCarloCard';
import { QuantEdgeOverview } from './QuantEdgeOverview';
import { StatisticsTabSection } from './StatisticsTabSection';
import { StrategyEdgeCards } from './StrategyEdgeCards';

interface AnalyticsTabProps {
  trades: Trade[];
  allTrades?: Trade[];
  allFilteredTrades?: Trade[];
  settings: UserSettings;
  accounts?: TradingAccount[];
  showCombinedLiveTable?: boolean;
  scopeLabel?: string;
  onOpenReport: () => void;
}

type AnalyticsSubTab =
  | 'edge'
  | 'statistics'
  | 'risk'
  | 'edgelab'
  | 'discipline';

export function AnalyticsTab({
  trades,
  allTrades,
  allFilteredTrades,
  settings,
  accounts = [],
  showCombinedLiveTable = false,
  scopeLabel = 'R:R Mode',
  onOpenReport,
}: AnalyticsTabProps) {
  const [subTab, setSubTab] = useState<AnalyticsSubTab>('edge');
  const [equityMode, setEquityMode] = useState<'fixed' | 'compound'>('fixed');
  const isLight = settings.theme === 'light';
  const axisEmerald = isLight ? '#047857' : '#10b981';
  const axisCyan = isLight ? '#0369a1' : '#06b6d4';
  const axisBlue = isLight ? '#0369a1' : '#1197e2';
  const axisSlate = isLight ? '#4a4945' : '#94a3b8';
  const axisAmber = isLight ? '#b45309' : '#eab308';
  const axisRose = isLight ? '#be123c' : '#f43f5e';

  const analytics = useMemo(() => {
    const quant = computeQuantSummary(
      trades,
      settings.riskPercentPerTrade,
      settings.riskFreeRatePct,
    );
    const { closedTrades, closedCount, sortedChrono } = quant;

    // 2. Session Performance Comparison
    const activeSessions = [
      'London',
      'NY',
      ...(['Asia', 'Sydney'] as const).filter((s) =>
        closedTrades.some((t) => t.session === s),
      ),
    ];
    const sessionData = activeSessions.map((sess) => {
      const sessClosed = closedTrades.filter((t) => t.session === sess);
      const count = sessClosed.length;
      const growthR = sessClosed.reduce((s, t) => s + t.actualGrowthR, 0);
      const hit3R = sessClosed.filter((t) => t.reached3R).length;
      const wins = sessClosed.filter(isWinningTrade).length;
      return {
        name: sess,
        growthR: round2(growthR),
        rate3R: count > 0 ? Number(((hit3R / count) * 100).toFixed(1)) : 0,
        winRate: count > 0 ? Number(((wins / count) * 100).toFixed(1)) : 0,
      };
    });

    // 3. Setup 1 vs Setup 2 vs Setup 3 Performance
    const setupData = (['Setup 1', 'Setup 2', 'Setup 3'] as const).map((st) => {
      const stClosed = closedTrades.filter((t) => t.setup === st);
      const count = stClosed.length;
      const growthR = stClosed.reduce((s, t) => s + t.actualGrowthR, 0);
      const hit3R = stClosed.filter((t) => t.reached3R).length;
      const wins = stClosed.filter(isWinningTrade).length;
      return {
        name: getSetupLabel(st, settings),
        growthR: round2(growthR),
        rate3R: count > 0 ? Number(((hit3R / count) * 100).toFixed(1)) : 0,
        winRate: count > 0 ? Number(((wins / count) * 100).toFixed(1)) : 0,
      };
    });

    // 9. Win Rate by Setup (Setup 1 / Setup 2 / Setup 3)
    const setupWinColors: Record<'Setup 1' | 'Setup 2' | 'Setup 3', string> = {
      'Setup 1': '#06b6d4',
      'Setup 2': '#1197e2',
      'Setup 3': '#10b981',
    };
    const setupWinRateData = (['Setup 1', 'Setup 2', 'Setup 3'] as const).map(
      (st) => {
        const stClosed = closedTrades.filter((t) => t.setup === st);
        const count = stClosed.length;
        const wins = stClosed.filter(isWinningTrade).length;
        return {
          setupKey: st,
          name: getSetupLabel(st, settings),
          winRate: count > 0 ? Number(((wins / count) * 100).toFixed(1)) : 0,
          wins,
          trades: count,
          fill: setupWinColors[st],
        };
      },
    );

    // 4. Trade Outcome Distribution (7 mutually exclusive slices)
    const outcomeData = [
      {
        name: 'TP Hit',
        value: closedTrades.filter((t) => t.status === 'TP Hit').length,
        fill: '#10b981',
      },
      {
        name: `${settings.partialTriggerR}R + Trailing SL`,
        value: closedTrades.filter(
          (t) => t.status === 'Trailing SL' && t.reached3R,
        ).length,
        fill: '#38bdf8',
      },
      {
        name: 'Trailing SL (Profit)',
        value: closedTrades.filter(
          (t) =>
            t.status === 'Trailing SL' && !t.reached3R && t.actualGrowthR > 1e-9,
        ).length,
        fill: '#1197e2',
      },
      {
        name: 'Trailing SL (Loss/BE)',
        value: closedTrades.filter(
          (t) =>
            t.status === 'Trailing SL' && !t.reached3R && t.actualGrowthR <= 1e-9,
        ).length,
        fill: '#ec4899',
      },
      {
        name: `${settings.partialTriggerR}R Partial -> BE`,
        value: closedTrades.filter(
          (t) => t.status === 'BE Hit' && t.reached3R,
        ).length,
        fill: '#06b6d4',
      },
      {
        name: settings.partialClosePct >= 100 ? 'BE Hit' : 'Pure BE Hit',
        value: closedTrades.filter(
          (t) => t.status === 'BE Hit' && !t.reached3R,
        ).length,
        fill: '#eab308',
      },
      {
        name: 'SL Hit',
        value: closedTrades.filter((t) => t.status === 'SL Hit').length,
        fill: '#f43f5e',
      },
    ]
      .filter((slice) => slice.value > 0)
      .map((slice) => ({
        ...slice,
        pct:
          closedCount > 0
            ? Number(((slice.value / closedCount) * 100).toFixed(1))
            : 0,
      }));

    // 5. Pair Performance Breakdown (closed trades)
    const pairMap = new Map<string, number>();
    closedTrades.forEach((t) => {
      pairMap.set(t.pair, (pairMap.get(t.pair) ?? 0) + t.actualGrowthR);
    });
    const pairData = Array.from(pairMap.entries())
      .map(([pair, growthR]) => ({
        pair,
        growthR: round2(growthR),
      }))
      .sort((a, b) => b.growthR - a.growthR);

    // 6. Monthly PnL Breakdown (YYYY-MM, closed trades)
    const monthlyMap = new Map<string, { growthR: number; trades: number }>();
    closedTrades.forEach((t) => {
      const key =
        extractCalendarParts(t.dateTime)?.yearMonth ??
        (t.dateTime.slice(0, 7) || 'Unknown');
      const prev = monthlyMap.get(key) ?? { growthR: 0, trades: 0 };
      monthlyMap.set(key, {
        growthR: prev.growthR + t.actualGrowthR,
        trades: prev.trades + 1,
      });
    });
    const monthlyPnlData = Array.from(monthlyMap.entries())
      .map(([month, data]) => ({
        month,
        growthR: round2(data.growthR),
        growthPct: round2(data.growthR * normalizeRiskPct(settings.riskPercentPerTrade)),
        trades: data.trades,
      }))
      .sort((a, b) => a.month.localeCompare(b.month));

    // 8. Yearly PnL Breakdown (YYYY, closed trades)
    const yearlyMap = new Map<string, { growthR: number; trades: number }>();
    closedTrades.forEach((t) => {
      const key =
        extractCalendarParts(t.dateTime)?.year ??
        (t.dateTime.slice(0, 4) || 'Unknown');
      const prev = yearlyMap.get(key) ?? { growthR: 0, trades: 0 };
      yearlyMap.set(key, {
        growthR: prev.growthR + t.actualGrowthR,
        trades: prev.trades + 1,
      });
    });
    const yearlyPnlData = Array.from(yearlyMap.entries())
      .map(([year, data]) => ({
        year,
        growthR: round2(data.growthR),
        growthPct: round2(data.growthR * normalizeRiskPct(settings.riskPercentPerTrade)),
        trades: data.trades,
      }))
      .sort((a, b) => a.year.localeCompare(b.year));

    // 10. Rules Followed vs Rules Broken
    const rulesData = (
      [
        { label: 'Followed Rules', flag: true },
        { label: 'Broke Rules', flag: false },
      ] as const
    ).map(({ label, flag }) => {
      const subset = closedTrades.filter((t) => t.followedRules === flag);
      const count = subset.length;
      const growthR = subset.reduce((s, t) => s + t.actualGrowthR, 0);
      const wins = subset.filter(isWinningTrade).length;
      return {
        name: label,
        growthR: round2(growthR),
        winRate: count > 0 ? Number(((wins / count) * 100).toFixed(1)) : 0,
        trades: count,
      };
    });

    // 11. Long vs Short Performance
    const directionData = (['Long', 'Short'] as const).map((dir) => {
      const subset = closedTrades.filter((t) => t.direction === dir);
      const count = subset.length;
      const growthR = subset.reduce((s, t) => s + t.actualGrowthR, 0);
      const hit3R = subset.filter((t) => t.reached3R).length;
      const wins = subset.filter(isWinningTrade).length;
      return {
        name: dir,
        growthR: round2(growthR),
        rate3R: count > 0 ? Number(((hit3R / count) * 100).toFixed(1)) : 0,
        winRate: count > 0 ? Number(((wins / count) * 100).toFixed(1)) : 0,
        trades: count,
      };
    });

    // 12. Day-of-Week Performance (Mon..Fri)
    const dayLabels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
    const dayOrder = [1, 2, 3, 4, 5] as const;
    const dayBuckets = new Map<number, { growthR: number; trades: number }>();
    closedTrades.forEach((t) => {
      const parts = extractCalendarParts(t.dateTime);
      if (!parts) return;
      const dow = parts.dayOfWeek;
      const prev = dayBuckets.get(dow) ?? { growthR: 0, trades: 0 };
      dayBuckets.set(dow, {
        growthR: prev.growthR + t.actualGrowthR,
        trades: prev.trades + 1,
      });
    });
    const dayOfWeekData = dayOrder.map((dow) => {
      const data = dayBuckets.get(dow) ?? { growthR: 0, trades: 0 };
      return {
        day: dayLabels[dow],
        growthR: round2(data.growthR),
        trades: data.trades,
      };
    });

    // 14. Mistake & Psychology Tags Impact
    const tagMap = new Map<string, { growthR: number; trades: number }>();
    closedTrades.forEach((t) => {
      t.tags?.forEach((tag) => {
        const clean = tag.trim();
        if (!clean) return;
        const prev = tagMap.get(clean) ?? { growthR: 0, trades: 0 };
        tagMap.set(clean, {
          growthR: prev.growthR + t.actualGrowthR,
          trades: prev.trades + 1,
        });
      });
    });
    const tagData = Array.from(tagMap.entries())
      .map(([tag, data]) => ({
        tag,
        growthR: round2(data.growthR),
        trades: data.trades,
      }))
      .sort((a, b) => b.growthR - a.growthR);

    // 15. Rolling N-Trade Performance (guarantees >= 2 points for 5..20 closed trades)
    const rollingWindow =
      sortedChrono.length >= 25
        ? 20
        : sortedChrono.length >= 20
          ? 10
          : Math.max(3, Math.floor(sortedChrono.length / 2));
    const rollingData: Array<{
      index: number;
      label: string;
      winRate: number;
      expectancyR: number;
    }> = [];
    if (sortedChrono.length >= 5) {
      for (let i = rollingWindow - 1; i < sortedChrono.length; i += 1) {
        const windowSlice = sortedChrono.slice(i - rollingWindow + 1, i + 1);
        const wCount = windowSlice.filter(isWinningTrade).length;
        const sumR = windowSlice.reduce((s, t) => s + t.actualGrowthR, 0);
        rollingData.push({
          index: i + 1,
          label: `#${i + 1} (${sortedChrono[i].pair})`,
          winRate: Number(((wCount / rollingWindow) * 100).toFixed(1)),
          expectancyR: round2(sumR / rollingWindow),
        });
      }
    }

    // 16. Execution Grade Performance (A+ / A / B / C)
    const gradeData = TRADE_GRADES.map((g) => {
      const subset = closedTrades.filter((t) => t.grade === g);
      const count = subset.length;
      const growthR = subset.reduce((s, t) => s + t.actualGrowthR, 0);
      const wins = subset.filter(isWinningTrade).length;
      return {
        name: `Grade ${g}`,
        growthR: round2(growthR),
        winRate: count > 0 ? Number(((wins / count) * 100).toFixed(1)) : 0,
        wins,
        trades: count,
      };
    });

    // 17. Market Context Buckets
    const buildContextRows = (
      category: string,
      values: readonly string[],
      extractor: (t: Trade) => string | undefined,
    ) =>
      values
        .map((val) => {
          const subset = closedTrades.filter((t) => extractor(t) === val);
          const count = subset.length;
          const rawGrowthR = subset.reduce((s, t) => s + t.actualGrowthR, 0);
          const wins = subset.filter(isWinningTrade).length;
          return {
            category,
            value: val,
            count,
            growthR: round2(rawGrowthR),
            winRate: count > 0 ? Number(((wins / count) * 100).toFixed(1)) : 0,
            expectancy: count > 0 ? round2(rawGrowthR / count) : 0,
          };
        })
        .filter((r) => r.count > 0);

    const contextData = [
      ...buildContextRows('Condition', MARKET_CONDITIONS, (t) => t.marketCondition),
      ...buildContextRows('HTF Bias', HTF_BIASES, (t) => t.htfBias),
      ...buildContextRows('Liquidity', LIQUIDITY_STATES, (t) => t.liquidityState),
      ...buildContextRows('Structure', MARKET_STRUCTURES, (t) => t.marketStructure),
      ...buildContextRows('News', NEWS_IMPACTS, (t) => t.newsImpact),
    ];

    // 18. Per-Account Isolated Comparison (for Combined Live Accounts view)
    const accountComparisonData = showCombinedLiveTable
      ? accounts
          .filter((a) => !a.deletedAt)
          .map((acc) => {
            const sub = trades.filter((t) => t.accountId === acc.id);
            const accQuant = computeQuantSummary(
              sub,
              settings.riskPercentPerTrade,
              settings.riskFreeRatePct,
            );
            return {
              id: acc.id,
              name: acc.name,
              isArchived: acc.isArchived,
              closedCount: accQuant.closedCount,
              winRate: Number(accQuant.fullWinRate.toFixed(1)),
              expectancy: accQuant.meanR,
              profitFactor:
                accQuant.profitFactor === null
                  ? '-'
                  : accQuant.profitFactor === Infinity
                    ? '∞'
                    : accQuant.profitFactor.toFixed(2),
              totalGrowthR: accQuant.totalGrowthR,
              maxDrawdownR: accQuant.maxDrawdownR,
            };
          })
      : [];

    return {
      quant,
      sessionData,
      setupData,
      setupWinRateData,
      outcomeData,
      pairData,
      monthlyPnlData,
      yearlyPnlData,
      rulesData,
      directionData,
      dayOfWeekData,
      rollingWindow,
      rollingData,
      gradeData,
      tagData,
      contextData,
      accountComparisonData,
    };
  }, [
    trades,
    settings.riskPercentPerTrade,
    settings.riskFreeRatePct,
    settings.partialTriggerR,
    settings.partialClosePct,
    settings.setup1Name,
    settings.setup2Name,
    settings.setup3Name,
    accounts,
    showCombinedLiveTable,
  ]);

  const disciplineSeries = useMemo(
    () => computeDisciplineWhatIfSeries(trades),
    [trades],
  );

  if (trades.length === 0) {
    return (
      <div className="card-sheen rounded-xl border border-dashed border-[#222228] bg-[#101013] px-6 py-20 text-center">
        <h3 className="text-lg font-semibold text-white">
          No Analytics Data Yet
        </h3>
        <p className="mt-1 text-sm text-slate-400">
          Log trades or clear your active filters to view performance charts and edge metrics.
        </p>
      </div>
    );
  }

  const q = analytics.quant;
  const triggerR = settings.partialTriggerR > 0 ? settings.partialTriggerR : 3;
  const nonBeWinRate = computeNonBeWinRate(q.winCount, q.lossCount);
  const beThreshold = roundTo(
    q.breakEvenWinRate ?? computeBreakevenWinRate(triggerR),
    1,
  );
  const beContext = formatBreakevenPayoffContext(
    q.breakEvenWinRate,
    q.payoffRatio,
    triggerR,
  );
  const signedR = formatSignedR;

  const bestSetup = [...analytics.setupData]
    .filter((s) => s.winRate > 0 || s.growthR !== 0)
    .sort((a, b) => b.growthR - a.growthR)[0];
  const edgeSummaryPoints =
    q.closedCount === 0
      ? ['Close a trade to see how your edge is holding up.']
      : [
          `You're at ${signedR(q.totalGrowthR)} (${q.totalGrowthPct > 0 ? '+' : ''}${q.totalGrowthPct.toFixed(2)}%) across ${q.closedCount} closed trade${q.closedCount === 1 ? '' : 's'}.`,
          nonBeWinRate !== null
            ? `Excluding breakevens, you're winning ${nonBeWinRate}% (${q.winCount}W / ${q.lossCount}L) versus the ${beThreshold.toFixed(1)}% needed to stay flat ${beContext}.`
            : `No decisive winning or losing trades yet (all ${q.beCount} closed ${q.beCount === 1 ? 'trade' : 'trades'} ended at breakeven; ${beThreshold.toFixed(1)}% needed ${beContext}).`,
          bestSetup
            ? `${bestSetup.name} is leading your book at ${signedR(bestSetup.growthR)} (${bestSetup.winRate}% win rate).`
            : `Outcome split: ${q.winCount} W, ${q.beCount} BE, and ${q.lossCount} L.`,
        ];

  const bestMonth = [...analytics.monthlyPnlData].sort(
    (a, b) => b.growthR - a.growthR,
  )[0];
  const worstMonth = [...analytics.monthlyPnlData]
    .filter((m) => m.growthR < 0)
    .sort((a, b) => a.growthR - b.growthR)[0];
  const riskSummaryPoints =
    q.closedCount === 0
      ? ['Close a trade to see your drawdown and monthly rhythm.']
      : [
          `Your deepest pullback was ${q.maxDrawdownR < 0 ? `${q.maxDrawdownR.toFixed(2)}R` : '0.00R'}; ${Math.abs(q.currentDrawdownR) < 1e-9 ? "you're sitting at your equity high." : `you're ${Math.abs(q.currentDrawdownR).toFixed(2)}R below your peak.`}`,
          `Each trade averages ${signedR(q.meanR)} with a ${q.profitFactor === null ? '-' : !Number.isFinite(q.profitFactor) ? 'Infinity' : q.profitFactor.toFixed(2)} profit factor.`,
          !bestMonth
            ? 'No monthly breakdown yet.'
            : worstMonth && worstMonth.month === bestMonth.month
              ? `Only active month: ${bestMonth.month} (${signedR(bestMonth.growthR)}).`
              : `${bestMonth.growthR >= 0 ? 'Best' : 'Strongest'} month: ${bestMonth.month} (${signedR(bestMonth.growthR)})${worstMonth ? `; toughest month: ${worstMonth.month} (${signedR(worstMonth.growthR)}).` : '.'}`,
        ];

  const edgeLabSummaryPoints =
    q.closedCount === 0
      ? ['Close a trade to see whether your edge is statistically real.']
      : [
          `You're averaging ${signedR(q.meanR)} per trade (${q.sqnLabel}${q.sqn !== null ? `, Rolling ${q.sqnSampleSize}t SQN ${q.sqn.toFixed(2)}` : ''}${q.sqnPerTrade !== null ? `, SQN/Trade ${q.sqnPerTrade.toFixed(2)}` : ''}).`,
          q.closedCount < 20
            ? `With ${q.closedCount} closed trades, keep logging; 20+ trades will make this read much clearer.`
            : q.pValue !== null && q.pValue < 0.05 && q.meanR > 0
              ? `Your results are statistically significant (two-sided p = ${q.pValue.toFixed(3)}, < 2.5% one-sided luck risk), pointing to a real edge.`
              : q.pValue !== null && q.pValue < 0.05 && q.meanR < 0
                ? `Your results show a statistically significant negative edge (two-sided p = ${q.pValue.toFixed(3)}); pause and review your strategy rules.`
                : `p-value is ${q.pValue !== null ? q.pValue.toFixed(3) : '-'}; keep executing your plan consistently to confirm edge.`,
          disciplineSeries.ruleBreakCount > 0
            ? `Breaking rules on ${disciplineSeries.ruleBreakCount} trade${disciplineSeries.ruleBreakCount === 1 ? '' : 's'} had a net impact of ${disciplineSeries.ruleBreakCostR > 0 ? `-${disciplineSeries.ruleBreakCostR.toFixed(2)}R` : signedR(-disciplineSeries.ruleBreakCostR)}.`
            : 'Clean discipline with zero rule breaks in this view.',
        ];

  const rulesYes = analytics.rulesData.find((r) => r.name === 'Followed Rules');
  const rulesNo = analytics.rulesData.find((r) => r.name === 'Broke Rules');
  const bestPair = [...analytics.pairData].sort(
    (a, b) => b.growthR - a.growthR,
  )[0];
  const worstPair = [...analytics.pairData]
    .filter((p) => p.growthR < 0)
    .sort((a, b) => a.growthR - b.growthR)[0];
  const disciplineSummaryPoints =
    q.closedCount === 0
      ? ['Close a trade to see how discipline and pairs are shaping your results.']
      : [
          `You stuck to your rules on ${q.rulesFollowedRate.toFixed(0)}% of trades (${rulesYes ? signedR(rulesYes.growthR) : '0.00R'} when disciplined${rulesNo && rulesNo.trades > 0 ? ` vs ${signedR(rulesNo.growthR)} when breaking rules` : ''}).`,
          !bestPair
            ? 'Log trades across pairs to compare pair performance.'
            : worstPair && worstPair.pair === bestPair.pair
              ? `Only active pair: ${bestPair.pair} (${signedR(bestPair.growthR)}).`
              : `${bestPair.growthR >= 0 ? 'Best' : 'Strongest'} pair: ${bestPair.pair} (${signedR(bestPair.growthR)})${worstPair ? `; toughest pair: ${worstPair.pair} (${signedR(worstPair.growthR)}).` : '.'}`,
          analytics.directionData.some((d) => d.trades > 0)
            ? `Direction split: ${analytics.directionData.map((d) => `${d.name} ${signedR(d.growthR)} (${d.winRate}% W)`).join(' · ')}.`
            : 'No Long/Short direction tags logged yet.',
        ];
  const monthlyDomains = getAlignedPnlDomains(
    analytics.monthlyPnlData.map((d) => d.growthR),
    analytics.monthlyPnlData.map((d) => d.growthPct),
  );
  const yearlyDomains = getAlignedPnlDomains(
    analytics.yearlyPnlData.map((d) => d.growthR),
    analytics.yearlyPnlData.map((d) => d.growthPct),
  );
  const sessionDomains = getAlignedRAndPctDomains(
    analytics.sessionData.map((d) => d.growthR),
  );
  const setupDomains = getAlignedRAndPctDomains(
    analytics.setupData.map((d) => d.growthR),
  );
  const directionDomains = getAlignedRAndPctDomains(
    analytics.directionData.map((d) => d.growthR),
  );
  const rulesDomains = getAlignedRAndPctDomains(
    analytics.rulesData.map((d) => d.growthR),
  );
  const gradeDomains = getAlignedRAndPctDomains(
    analytics.gradeData.map((d) => d.growthR),
  );

  return (
    <div className="space-y-5">
      {q.closedCount === 0 && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          All {trades.length} trade{trades.length === 1 ? '' : 's'} in this view are currently <strong>Running</strong>. Close a trade to populate Win %, Expectancy, Equity Curves, and Session analytics.
        </div>
      )}
      {/* Sub-Tabs + Capital Bar + Report Shortcut */}
      <div className="card-sheen flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#222228] bg-[#101013] px-4 py-3">
        <div
          role="group"
          aria-label="Analytics sections"
          className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-[#222228] bg-[#08080a] p-1"
        >
          {(
            [
              { id: 'edge', label: 'Performance & Edge' },
              { id: 'statistics', label: 'Statistics' },
              { id: 'risk', label: 'Time, Risk & Monte Carlo' },
              { id: 'edgelab', label: 'Edge Lab' },
              { id: 'discipline', label: 'Discipline & Psychology' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              aria-pressed={subTab === tab.id}
              onClick={() => setSubTab(tab.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                subTab === tab.id
                  ? 'bg-[#222228] text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span className="rounded-lg border border-[#222228] bg-[#08080a] px-2.5 py-1 text-[11px] font-medium text-slate-300">
            Dataset: <strong className="text-cyan-300">{scopeLabel}</strong>
          </span>
          <div className="hidden items-center gap-2 text-slate-300 md:flex">
            <TrendingUp className={`h-3.5 w-3.5 ${kpiTextClass(netRTier(q.totalGrowthR, q.closedCount))}`} />
            <span>Net Return:</span>
            <strong
              className={`tabular-nums ${kpiTextClass(netRTier(q.totalGrowthR, q.closedCount))}`}
            >
              {q.totalGrowthR > 0 ? '+' : ''}
              {q.totalGrowthR.toFixed(2)}R
            </strong>
          </div>

          <button
            type="button"
            onClick={onOpenReport}
            className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-1.5 text-xs font-semibold text-cyan-200 transition hover:bg-cyan-500/20"
          >
            <Printer className="h-3.5 w-3.5" />
            <span>Print / PDF Report</span>
          </button>
        </div>
      </div>

      {/* SUB-TAB 1: Performance & Edge */}
      {subTab === 'edge' && (
        <div className="space-y-5">
          {showCombinedLiveTable && (
            <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/5 p-4">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-white">
                    Combined Live Accounts Comparison
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    Top-level charts reflect all active Live Accounts combined. Each row below calculates stats strictly from that account&apos;s isolated trades.
                  </p>
                </div>
              </div>
              {analytics.accountComparisonData.length > 0 && (
                <div className="mt-2 overflow-x-auto">
                  <table className="tabular-nums w-full text-xs">
                    <thead>
                      <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400">
                        <th className="py-1.5 text-left">Account</th>
                        <th className="py-1.5 text-right">Closed</th>
                        <th className="py-1.5 text-right">Win %</th>
                        <th className="py-1.5 text-right">Expectancy</th>
                        <th className="py-1.5 text-right">Profit Factor</th>
                        <th className="py-1.5 text-right">Cumulative R</th>
                        <th className="py-1.5 text-right">Max DD (R)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {analytics.accountComparisonData.map((row) => (
                        <tr key={row.id}>
                          <td className="py-2 font-semibold text-white">
                            {row.name}
                            {row.isArchived && (
                              <span className="ml-1.5 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                                Archived
                              </span>
                            )}
                          </td>
                          <td className="py-2 text-right">{row.closedCount}</td>
                          <td className="py-2 text-right">
                            {row.closedCount === 0 ? '-' : `${row.winRate}%`}
                          </td>
                          <td className="py-2 text-right">
                            {row.closedCount === 0
                              ? '-'
                              : formatSignedR(row.expectancy)}
                          </td>
                          <td className="py-2 text-right">{row.profitFactor}</td>
                          <td
                            className={`py-2 text-right font-semibold ${kpiTextClass(
                              netRTier(row.totalGrowthR, row.closedCount),
                            )}`}
                          >
                            {row.closedCount === 0
                              ? '-'
                              : formatSignedR(row.totalGrowthR)}
                          </td>
                          <td
                            className={`py-2 text-right ${kpiTextClass(
                              drawdownRTier(row.maxDrawdownR, row.closedCount),
                            )}`}
                          >
                            {row.closedCount === 0
                              ? '-'
                              : `${formatFixed(row.maxDrawdownR)}R`}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          <QuantEdgeOverview
            quant={q}
            maxOverallDrawdownR={settings.maxOverallDrawdownR}
            theme={settings.theme}
          />

          <StrategyEdgeCards
            trades={trades}
            settings={settings}
          />

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* Win Rate by Setup */}
            <div className="card-sheen min-w-0 overflow-hidden rounded-xl border border-[#222228] bg-[#101013] p-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-white">
                  Win Rate by Setup
                </h3>
                <div className="tabular-nums flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                  {analytics.setupWinRateData.map((item) => (
                    <span key={item.setupKey}>
                      {item.name}:{' '}
                      <strong className="text-slate-200">{item.winRate}%</strong>
                    </span>
                  ))}
                </div>
              </div>
              <ResponsiveContainer width="100%" height={280}>
                <BarChart data={analytics.setupWinRateData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e1e24" />
                  <XAxis dataKey="name" stroke="#686760" fontSize={11} />
                  <YAxis
                    domain={[0, 100]}
                    tickFormatter={(v: number) => `${v}%`}
                    stroke="#686760"
                    fontSize={11}
                  />
                  <Tooltip content={<DarkChartTooltip mode="multi" />} />
                  <Legend
                    content={
                      <MatchedLegend
                        items={analytics.setupWinRateData.map((s) => ({
                          label: s.name,
                          color: s.fill,
                        }))}
                      />
                    }
                  />
                  <Bar
                    dataKey="winRate"
                    name="Win Rate (%)"
                    fill="#10b981"
                    radius={[6, 6, 0, 0]}
                    maxBarSize={90}
                  >
                    {analytics.setupWinRateData.map((entry) => (
                      <Cell key={entry.setupKey} fill={entry.fill} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>

            {/* Trade Outcome Distribution */}
            <div className="card-sheen min-w-0 overflow-hidden rounded-xl border border-[#222228] bg-[#101013] p-5">
              <h3 className="mb-4 text-sm font-semibold text-white">
                Trade Outcome Distribution
              </h3>
              {analytics.outcomeData.length === 0 ? (
                <div className="flex h-[280px] items-center justify-center rounded-xl border border-dashed border-slate-800 text-xs text-slate-400">
                  Close at least 1 trade to view trade outcome distribution.
                </div>
              ) : (
              <ResponsiveContainer width="100%" height={280}>
                <PieChart>
                  <Pie
                    data={analytics.outcomeData}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    innerRadius={52}
                    outerRadius={82}
                    paddingAngle={3}
                    label={({ percent }) =>
                      typeof percent === 'number'
                        ? `${(percent * 100).toFixed(1)}%`
                        : ''
                    }
                    labelLine={true}
                  >
                    {analytics.outcomeData.map((entry) => (
                      <Cell key={entry.name} fill={entry.fill} />
                    ))}
                  </Pie>
                  <Tooltip content={<DarkChartTooltip mode="pie" />} />
                  <Legend
                    content={
                      <MatchedLegend
                        items={analytics.outcomeData.map((entry) => ({
                          label: `${entry.name} (${entry.pct.toFixed(1)}%)`,
                          color: entry.fill,
                        }))}
                      />
                    }
                  />
                </PieChart>
              </ResponsiveContainer>
              )}
            </div>
          </div>

          <SubTabSummaryCard
            title="Quick Takeaway: Performance & Edge"
            points={edgeSummaryPoints}
          />
        </div>
      )}

      {/* SUB-TAB 1b: Statistics */}
      {subTab === 'statistics' && (
        <StatisticsTabSection
          trades={trades}
          quant={q}
          riskPct={settings.riskPercentPerTrade}
        />
      )}

      {/* SUB-TAB 2: Time, Risk & Monte Carlo */}
      {subTab === 'risk' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* Equity Curve */}
            <div className="card-sheen min-w-0 overflow-hidden rounded-xl border border-[#222228] bg-[#101013] p-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-white">
                  {equityMode === 'fixed'
                    ? 'Cumulative Return Curve (R)'
                    : `Theoretical Compounding Curve (${settings.riskPercentPerTrade}% / trade)`}
                </h3>
                <div
                  role="group"
                  aria-label="Equity curve mode"
                  className="inline-flex rounded-lg border border-slate-800 bg-[#08080a] p-0.5 text-[11px]"
                >
                  <button
                    type="button"
                    aria-pressed={equityMode === 'fixed'}
                    onClick={() => setEquityMode('fixed')}
                    className={`rounded-md px-2.5 py-1 font-medium transition ${
                      equityMode === 'fixed'
                        ? 'bg-cyan-500/20 text-cyan-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Cumulative R
                  </button>
                  <button
                    type="button"
                    aria-pressed={equityMode === 'compound'}
                    onClick={() => setEquityMode('compound')}
                    className={`rounded-md px-2.5 py-1 font-medium transition ${
                      equityMode === 'compound'
                        ? 'bg-emerald-500/20 text-emerald-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Theo Comp %
                  </button>
                </div>
              </div>
              <ResponsiveContainer width="100%" height={280}>
                <AreaChart data={q.equityCurve}>
                  <defs>
                    <linearGradient id="equityGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop
                        offset="5%"
                        stopColor={equityMode === 'fixed' ? '#1197e2' : '#10b981'}
                        stopOpacity={0.35}
                      />
                      <stop
                        offset="95%"
                        stopColor={equityMode === 'fixed' ? '#1197e2' : '#10b981'}
                        stopOpacity={0}
                      />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e1e24" />
                  <XAxis dataKey="index" stroke="#686760" fontSize={11} />
                  <YAxis stroke="#686760" fontSize={11} />
                  <Tooltip
                    content={
                      <DarkChartTooltip
                        mode={
                          equityMode === 'fixed'
                            ? 'equity_fixed'
                            : 'equity_compound'
                        }
                      />
                    }
                  />
                  <Area
                    type="monotone"
                    dataKey={equityMode === 'fixed' ? 'cumulativeR' : 'compoundPct'}
                    name={equityMode === 'fixed' ? 'Cumulative R' : 'Compounded %'}
                    stroke={equityMode === 'fixed' ? '#1197e2' : '#10b981'}
                    strokeWidth={2}
                    dot={q.equityCurve.length <= 2 ? { r: 3 } : false}
                    fill="url(#equityGrad)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>

            {/* Drawdown Curve */}
            <div className="card-sheen min-w-0 overflow-hidden rounded-xl border border-[#222228] bg-[#101013] p-5">
              <h3 className="mb-4 text-sm font-semibold text-white">
                {equityMode === 'fixed'
                  ? 'Drawdown Curve (Peak-to-Trough R)'
                  : 'Compounding Drawdown Curve (%)'}
              </h3>
              <ResponsiveContainer width="100%" height={280}>
                <AreaChart data={q.equityCurve}>
                  <defs>
                    <linearGradient id="ddGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#f43f5e" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#f43f5e" stopOpacity={0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e1e24" />
                  <XAxis dataKey="index" stroke="#686760" fontSize={11} />
                  <YAxis stroke="#686760" fontSize={11} />
                  <Tooltip
                    content={
                      <DarkChartTooltip
                        mode={
                          equityMode === 'fixed' ? 'dd_fixed' : 'dd_compound'
                        }
                      />
                    }
                  />
                  <Area
                    type="monotone"
                    dataKey={
                      equityMode === 'fixed' ? 'drawdownR' : 'compoundDrawdownPct'
                    }
                    name={
                      equityMode === 'fixed' ? 'Drawdown R' : 'Compound DD (%)'
                    }
                    stroke="#f43f5e"
                    strokeWidth={2}
                    dot={q.equityCurve.length <= 2 ? { r: 3 } : false}
                    fill="url(#ddGrad)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>

            {/* Monthly PnL Analysis */}
            <div className="card-sheen min-w-0 overflow-hidden rounded-xl border border-[#222228] bg-[#101013] p-5">
              <div className="mb-4 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-white">
                  Monthly PnL Analysis (R &amp; %)
                </h3>
                <span className="text-[11px] text-slate-400">
                  {analytics.monthlyPnlData.length} month
                  {analytics.monthlyPnlData.length === 1 ? '' : 's'}
                </span>
              </div>
              <ResponsiveContainer width="100%" height={280}>
                <BarChart data={analytics.monthlyPnlData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e1e24" />
                  <XAxis dataKey="month" stroke="#686760" fontSize={11} />
                  <YAxis yAxisId="r" domain={monthlyDomains.rDomain} ticks={monthlyDomains.rTicks} stroke={axisEmerald} fontSize={11} tickFormatter={(v: number) => `${v}R`} />
                  <YAxis yAxisId="pct" orientation="right" domain={monthlyDomains.pctDomain} ticks={monthlyDomains.pctTicks} stroke={axisCyan} fontSize={11} tickFormatter={(v: number) => `${v}%`} />
                  {monthlyDomains.hasNegative && (
                    <ReferenceLine yAxisId="r" y={0} stroke="#475569" />
                  )}
                  <Tooltip
                    shared={true}
                    content={
                      <DarkChartTooltip
                        mode="multi"
                        negativeColors={{ growthR: '#f43f5e', growthPct: '#be123c' }}
                      />
                    }
                  />
                  <Legend
                    content={
                      <MatchedLegend
                        items={[
                          { label: 'PnL (R)', color: '#10b981', negativeColor: '#f43f5e' },
                          { label: 'PnL (%)', color: '#06b6d4', negativeColor: '#be123c' },
                        ]}
                      />
                    }
                  />
                  <Bar yAxisId="r" dataKey="growthR" name="PnL (R)" fill="#10b981" radius={[4, 4, 0, 0]}>
                    {analytics.monthlyPnlData.map((entry) => (
                      <Cell
                        key={entry.month}
                        fill={entry.growthR >= 0 ? '#10b981' : '#f43f5e'}
                      />
                    ))}
                  </Bar>
                  <Bar
                    yAxisId="pct"
                    dataKey="growthPct"
                    name="PnL (%)"
                    fill="#06b6d4"
                    radius={[4, 4, 0, 0]}
                  >
                    {analytics.monthlyPnlData.map((entry) => (
                      <Cell
                        key={entry.month}
                        fill={entry.growthPct >= 0 ? '#06b6d4' : '#be123c'}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>

            {/* Yearly PnL Analysis */}
            <div className="card-sheen min-w-0 overflow-hidden rounded-xl border border-[#222228] bg-[#101013] p-5">
              <div className="mb-4 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-white">
                  Yearly PnL Analysis (R &amp; %)
                </h3>
                <span className="text-[11px] text-slate-400">
                  {analytics.yearlyPnlData.length} year
                  {analytics.yearlyPnlData.length === 1 ? '' : 's'}
                </span>
              </div>
              <ResponsiveContainer width="100%" height={280}>
                <BarChart data={analytics.yearlyPnlData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e1e24" />
                  <XAxis dataKey="year" stroke="#686760" fontSize={11} />
                  <YAxis yAxisId="r" domain={yearlyDomains.rDomain} ticks={yearlyDomains.rTicks} stroke={axisEmerald} fontSize={11} tickFormatter={(v: number) => `${v}R`} />
                  <YAxis yAxisId="pct" orientation="right" domain={yearlyDomains.pctDomain} ticks={yearlyDomains.pctTicks} stroke={axisBlue} fontSize={11} tickFormatter={(v: number) => `${v}%`} />
                  {yearlyDomains.hasNegative && (
                    <ReferenceLine yAxisId="r" y={0} stroke="#475569" />
                  )}
                  <Tooltip
                    shared={true}
                    content={
                      <DarkChartTooltip
                        mode="multi"
                        negativeColors={{ growthR: '#f43f5e', growthPct: '#be123c' }}
                      />
                    }
                  />
                  <Legend
                    content={
                      <MatchedLegend
                        items={[
                          { label: 'PnL (R)', color: '#10b981', negativeColor: '#f43f5e' },
                          { label: 'PnL (%)', color: '#1197e2', negativeColor: '#be123c' },
                        ]}
                      />
                    }
                  />
                  <Bar yAxisId="r" dataKey="growthR" name="PnL (R)" fill="#10b981" radius={[4, 4, 0, 0]}>
                    {analytics.yearlyPnlData.map((entry) => (
                      <Cell
                        key={entry.year}
                        fill={entry.growthR >= 0 ? '#10b981' : '#f43f5e'}
                      />
                    ))}
                  </Bar>
                  <Bar
                    yAxisId="pct"
                    dataKey="growthPct"
                    name="PnL (%)"
                    fill="#1197e2"
                    radius={[4, 4, 0, 0]}
                  >
                    {analytics.yearlyPnlData.map((entry) => (
                      <Cell
                        key={entry.year}
                        fill={entry.growthPct >= 0 ? '#1197e2' : '#be123c'}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>

            {/* Day-of-Week Performance */}
            <div className="card-sheen min-w-0 overflow-hidden rounded-xl border border-[#222228] bg-[#101013] p-5">
              <h3 className="mb-4 text-sm font-semibold text-white">
                Day-of-Week Performance (R)
              </h3>
              <ResponsiveContainer width="100%" height={280}>
                <BarChart data={analytics.dayOfWeekData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e1e24" />
                  <XAxis
                    dataKey="day"
                    stroke="#686760"
                    tick={(props: { x?: string | number; y?: string | number; payload?: { value?: string } }) => {
                      const label = String(props.payload?.value ?? '');
                      const entry = analytics.dayOfWeekData.find((d) => d.day === label);
                      const fill = !entry || entry.trades === 0
                        ? '#686760'
                        : entry.growthR > 0
                          ? axisEmerald
                          : entry.growthR < 0
                            ? axisRose
                            : axisAmber;
                      return (
                        <text
                          x={Number(props.x ?? 0)}
                          y={Number(props.y ?? 0) + 12}
                          textAnchor="middle"
                          fill={fill}
                          fontSize={11}
                          fontWeight={600}
                        >
                          {label}
                        </text>
                      );
                    }}
                  />
                  <YAxis stroke="#686760" fontSize={11} />
                  <ReferenceLine y={0} stroke="#475569" />
                  <Tooltip
                    content={
                      <DarkChartTooltip
                        mode="pair"
                        negativeColors={{ growthR: '#f43f5e' }}
                      />
                    }
                  />
                  <Bar dataKey="growthR" name="Growth (R)" fill="#10b981" radius={[4, 4, 0, 0]}>
                    {analytics.dayOfWeekData.map((entry) => (
                      <Cell
                        key={entry.day}
                        fill={entry.growthR >= 0 ? '#10b981' : '#f43f5e'}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>

            {/* Rolling Performance */}
            <div className="card-sheen min-w-0 overflow-hidden rounded-xl border border-[#222228] bg-[#101013] p-5">
              <div className="mb-4 flex items-center justify-between">
                <h3 className="text-sm font-semibold text-white">
                  Rolling {analytics.rollingWindow}-Trade Performance
                </h3>
                <span className="text-[11px] text-slate-400">
                  Win % &amp; Expectancy (R)
                </span>
              </div>
              {analytics.rollingData.length === 0 ? (
                <div className="flex h-[280px] items-center justify-center rounded-xl border border-dashed border-slate-800 text-xs text-slate-400">
                  Log at least 5 closed trades to view rolling performance drift.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height={280}>
                  <LineChart data={analytics.rollingData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e1e24" />
                    <XAxis dataKey="index" stroke="#686760" fontSize={11} />
                    <YAxis
                      yAxisId="left"
                      domain={[0, 100]}
                      stroke={axisEmerald}
                      fontSize={11}
                      tickFormatter={(v: number) => `${v}%`}
                    />
                    <YAxis
                      yAxisId="right"
                      orientation="right"
                      stroke={axisCyan}
                      fontSize={11}
                    />
                    <Tooltip
                      shared={true}
                      content={<DarkChartTooltip mode="multi" />}
                    />
                    <Legend
                      content={
                        <MatchedLegend
                          items={[
                            { label: 'Win Rate (%)', color: '#10b981' },
                            { label: 'Expectancy (R)', color: '#06b6d4' },
                          ]}
                        />
                      }
                    />
                    <Line
                      yAxisId="left"
                      type="monotone"
                      dataKey="winRate"
                      name="Win Rate (%)"
                      stroke="#10b981"
                      strokeWidth={2}
                      dot={analytics.rollingData.length <= 2}
                    />
                    <Line
                      yAxisId="right"
                      type="monotone"
                      dataKey="expectancyR"
                      name="Expectancy (R)"
                      stroke="#06b6d4"
                      strokeWidth={2}
                      dot={analytics.rollingData.length <= 2}
                    />
                  </LineChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>

          <MonteCarloCard
            closedTrades={q.closedTrades}
            riskPct={settings.riskPercentPerTrade}
          />

          <SubTabSummaryCard
            title="Quick Takeaway: Time, Risk & Monte Carlo"
            points={riskSummaryPoints}
          />
        </div>
      )}

      {/* SUB-TAB 3: Edge Lab */}
      {subTab === 'edgelab' && (
        <div className="space-y-5">
          <EdgeLabSection
            trades={trades}
            allTrades={allTrades ?? trades}
            allFilteredTrades={allFilteredTrades}
            riskPercentPerTrade={settings.riskPercentPerTrade}
            closedCount={q.closedCount}
            theme={settings.theme}
          />
          <SubTabSummaryCard
            title="Quick Takeaway: Edge Lab"
            points={edgeLabSummaryPoints}
          />
        </div>
      )}

      {/* SUB-TAB 4: Discipline, Setups & Psychology */}
      {subTab === 'discipline' && (
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* Session Performance Comparison */}
          <div className="card-sheen min-w-0 overflow-hidden rounded-xl border border-[#222228] bg-[#101013] p-5">
            <h3 className="mb-4 text-sm font-semibold text-white">
              Session Performance Comparison
            </h3>
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={analytics.sessionData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e1e24" />
                <XAxis dataKey="name" stroke="#686760" fontSize={11} />
                <YAxis yAxisId="r" domain={sessionDomains.rDomain} ticks={sessionDomains.rTicks} stroke={axisCyan} fontSize={11} tickFormatter={(v: number) => `${v}R`} />
                <YAxis yAxisId="pct" orientation="right" domain={sessionDomains.pctDomain} ticks={sessionDomains.pctTicks} stroke={axisEmerald} fontSize={11} tickFormatter={(v: number) => `${v}%`} />
                {sessionDomains.hasNegative && (
                  <ReferenceLine yAxisId="r" y={0} stroke="#475569" />
                )}
                <Tooltip
                  shared={true}
                  content={<DarkChartTooltip mode="multi" />}
                />
                <Legend
                  content={
                    <MatchedLegend
                      items={[
                        { label: 'Growth (R)', color: '#06b6d4' },
                        {
                          label: `${settings.partialTriggerR}R Hit Rate (%)`,
                          color: '#1197e2',
                        },
                        { label: 'Win Rate (%)', color: '#10b981' },
                      ]}
                    />
                  }
                />
                <Bar yAxisId="r" dataKey="growthR" name="Growth (R)" fill="#06b6d4" radius={[4, 4, 0, 0]} />
                <Bar
                  yAxisId="pct"
                  dataKey="rate3R"
                  name={`${settings.partialTriggerR}R Hit Rate (%)`}
                  fill="#1197e2"
                  radius={[4, 4, 0, 0]}
                />
                <Bar yAxisId="pct" dataKey="winRate" name="Win Rate (%)" fill="#10b981" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* Setup Performance Comparison */}
          <div className="card-sheen min-w-0 overflow-hidden rounded-xl border border-[#222228] bg-[#101013] p-5">
            <h3 className="mb-4 text-sm font-semibold text-white">
              Setup Performance Comparison
            </h3>
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={analytics.setupData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e1e24" />
                <XAxis dataKey="name" stroke="#686760" fontSize={11} />
                <YAxis yAxisId="r" domain={setupDomains.rDomain} ticks={setupDomains.rTicks} stroke={axisCyan} fontSize={11} tickFormatter={(v: number) => `${v}R`} />
                <YAxis yAxisId="pct" orientation="right" domain={setupDomains.pctDomain} ticks={setupDomains.pctTicks} stroke={axisEmerald} fontSize={11} tickFormatter={(v: number) => `${v}%`} />
                {setupDomains.hasNegative && (
                  <ReferenceLine yAxisId="r" y={0} stroke="#475569" />
                )}
                <Tooltip
                  shared={true}
                  content={<DarkChartTooltip mode="multi" />}
                />
                <Legend
                  content={
                    <MatchedLegend
                      items={[
                        { label: 'Growth (R)', color: '#06b6d4' },
                        {
                          label: `${settings.partialTriggerR}R Hit Rate (%)`,
                          color: '#f59e0b',
                        },
                        { label: 'Win Rate (%)', color: '#10b981' },
                      ]}
                    />
                  }
                />
                <Bar yAxisId="r" dataKey="growthR" name="Growth (R)" fill="#06b6d4" radius={[4, 4, 0, 0]} />
                <Bar
                  yAxisId="pct"
                  dataKey="rate3R"
                  name={`${settings.partialTriggerR}R Hit Rate (%)`}
                  fill="#f59e0b"
                  radius={[4, 4, 0, 0]}
                />
                <Bar yAxisId="pct" dataKey="winRate" name="Win Rate (%)" fill="#10b981" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* Pair Performance Breakdown */}
          <div className="card-sheen min-w-0 overflow-hidden rounded-xl border border-[#222228] bg-[#101013] p-5">
            <h3 className="mb-4 text-sm font-semibold text-white">
              Pair Performance Breakdown (R)
            </h3>
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={analytics.pairData} layout="vertical">
                <CartesianGrid strokeDasharray="3 3" stroke="#1e1e24" />
                <XAxis type="number" stroke="#686760" fontSize={11} />
                <YAxis
                  type="category"
                  dataKey="pair"
                  stroke={axisSlate}
                  fontSize={11}
                  width={70}
                />
                <Tooltip
                  content={
                    <DarkChartTooltip
                      mode="pair"
                      negativeColors={{ growthR: '#f43f5e' }}
                    />
                  }
                />
                <Bar dataKey="growthR" name="Growth (R)" fill="#10b981" radius={[0, 4, 4, 0]}>
                  {analytics.pairData.map((entry) => (
                    <Cell
                      key={entry.pair}
                      fill={entry.growthR >= 0 ? '#10b981' : '#f43f5e'}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* Long vs Short Performance */}
          <div className="card-sheen min-w-0 overflow-hidden rounded-xl border border-[#222228] bg-[#101013] p-5">
            <h3 className="mb-4 text-sm font-semibold text-white">
              Long vs. Short Performance
            </h3>
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={analytics.directionData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e1e24" />
                <XAxis dataKey="name" stroke="#686760" fontSize={11} />
                <YAxis yAxisId="r" domain={directionDomains.rDomain} ticks={directionDomains.rTicks} stroke={axisEmerald} fontSize={11} tickFormatter={(v: number) => `${v}R`} />
                <YAxis yAxisId="pct" orientation="right" domain={directionDomains.pctDomain} ticks={directionDomains.pctTicks} stroke={axisCyan} fontSize={11} tickFormatter={(v: number) => `${v}%`} />
                {directionDomains.hasNegative && (
                  <ReferenceLine yAxisId="r" y={0} stroke="#475569" />
                )}
                <Tooltip
                  shared={true}
                  content={
                    <DarkChartTooltip
                      mode="multi"
                      negativeColors={{ growthR: '#f43f5e' }}
                    />
                  }
                />
                <Legend
                  content={
                    <MatchedLegend
                      items={[
                        { label: 'Growth (R)', color: '#10b981', negativeColor: '#f43f5e' },
                        {
                          label: `${settings.partialTriggerR}R Hit Rate (%)`,
                          color: '#1197e2',
                        },
                        { label: 'Win Rate (%)', color: '#06b6d4' },
                      ]}
                    />
                  }
                />
                <Bar yAxisId="r" dataKey="growthR" name="Growth (R)" fill="#10b981" radius={[4, 4, 0, 0]}>
                  {analytics.directionData.map((entry) => (
                    <Cell
                      key={entry.name}
                      fill={entry.growthR >= 0 ? '#10b981' : '#f43f5e'}
                    />
                  ))}
                </Bar>
                <Bar
                  yAxisId="pct"
                  dataKey="rate3R"
                  name={`${settings.partialTriggerR}R Hit Rate (%)`}
                  fill="#1197e2"
                  radius={[4, 4, 0, 0]}
                />
                <Bar
                  yAxisId="pct"
                  dataKey="winRate"
                  name="Win Rate (%)"
                  fill="#06b6d4"
                  radius={[4, 4, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* Rules Followed vs Rules Broken */}
          <div className="card-sheen min-w-0 overflow-hidden rounded-xl border border-[#222228] bg-[#101013] p-5">
            <h3 className="mb-4 text-sm font-semibold text-white">
              Rules Followed vs. Broke Rules
            </h3>
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={analytics.rulesData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e1e24" />
                <XAxis dataKey="name" stroke="#686760" fontSize={11} />
                <YAxis yAxisId="r" domain={rulesDomains.rDomain} ticks={rulesDomains.rTicks} stroke={axisEmerald} fontSize={11} tickFormatter={(v: number) => `${v}R`} />
                <YAxis yAxisId="pct" orientation="right" domain={rulesDomains.pctDomain} ticks={rulesDomains.pctTicks} stroke={axisCyan} fontSize={11} tickFormatter={(v: number) => `${v}%`} />
                {rulesDomains.hasNegative && (
                  <ReferenceLine yAxisId="r" y={0} stroke="#475569" />
                )}
                <Tooltip
                  shared={true}
                  content={
                    <DarkChartTooltip
                      mode="multi"
                      negativeColors={{ growthR: '#f43f5e' }}
                    />
                  }
                />
                <Legend
                  content={
                    <MatchedLegend
                      items={[
                        { label: 'Growth (R)', color: '#10b981', negativeColor: '#f43f5e' },
                        { label: 'Win Rate (%)', color: '#06b6d4' },
                      ]}
                    />
                  }
                />
                <Bar yAxisId="r" dataKey="growthR" name="Growth (R)" fill="#10b981" radius={[4, 4, 0, 0]}>
                  {analytics.rulesData.map((entry) => (
                    <Cell
                      key={entry.name}
                      fill={entry.growthR >= 0 ? '#10b981' : '#f43f5e'}
                    />
                  ))}
                </Bar>
                <Bar
                  yAxisId="pct"
                  dataKey="winRate"
                  name="Win Rate (%)"
                  fill="#06b6d4"
                  radius={[4, 4, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* Execution Grade Performance */}
          <div className="card-sheen min-w-0 overflow-hidden rounded-xl border border-[#222228] bg-[#101013] p-5">
            <h3 className="mb-4 text-sm font-semibold text-white">
              Execution Grade Performance (A+ / A / B / C)
            </h3>
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={analytics.gradeData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e1e24" />
                <XAxis dataKey="name" stroke="#686760" fontSize={11} />
                <YAxis yAxisId="r" domain={gradeDomains.rDomain} ticks={gradeDomains.rTicks} stroke={axisEmerald} fontSize={11} tickFormatter={(v: number) => `${v}R`} />
                <YAxis yAxisId="pct" orientation="right" domain={gradeDomains.pctDomain} ticks={gradeDomains.pctTicks} stroke={axisCyan} fontSize={11} tickFormatter={(v: number) => `${v}%`} />
                {gradeDomains.hasNegative && (
                  <ReferenceLine yAxisId="r" y={0} stroke="#475569" />
                )}
                <Tooltip
                  shared={true}
                  content={
                    <DarkChartTooltip
                      mode="multi"
                      negativeColors={{ growthR: '#f43f5e' }}
                    />
                  }
                />
                <Legend
                  content={
                    <MatchedLegend
                      items={[
                        { label: 'Growth (R)', color: '#10b981', negativeColor: '#f43f5e' },
                        { label: 'Win Rate (%)', color: '#06b6d4' },
                      ]}
                    />
                  }
                />
                <Bar
                  yAxisId="r"
                  dataKey="growthR"
                  name="Growth (R)"
                  fill="#10b981"
                  radius={[4, 4, 0, 0]}
                >
                  {analytics.gradeData.map((entry) => (
                    <Cell
                      key={entry.name}
                      fill={entry.growthR >= 0 ? '#10b981' : '#f43f5e'}
                    />
                  ))}
                </Bar>
                <Bar
                  yAxisId="pct"
                  dataKey="winRate"
                  name="Win Rate (%)"
                  fill="#06b6d4"
                  radius={[4, 4, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* Mistake & Psychology Tags Impact */}
          <div className="min-w-0 overflow-hidden rounded-2xl border border-slate-800 bg-[#101013] p-5 shadow-lg lg:col-span-2">
            <h3 className="mb-4 text-sm font-semibold text-white">
              Mistake &amp; Psychology Tags Impact (R)
            </h3>
            {analytics.tagData.length === 0 ? (
              <div className="flex h-[280px] items-center justify-center rounded-xl border border-dashed border-slate-800 text-xs text-slate-400">
                Add psychology/mistake tags to closed trades to see R impact per tag.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height={280}>
                <BarChart data={analytics.tagData} layout="vertical">
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e1e24" />
                  <XAxis type="number" stroke="#686760" fontSize={11} />
                  <YAxis
                    type="category"
                    dataKey="tag"
                    stroke={axisSlate}
                    fontSize={11}
                    width={100}
                  />
                  <Tooltip
                    content={
                      <DarkChartTooltip
                        mode="pair"
                        negativeColors={{ growthR: '#f43f5e' }}
                      />
                    }
                  />
                  <Bar dataKey="growthR" name="Growth (R)" fill="#10b981" radius={[0, 4, 4, 0]}>
                    {analytics.tagData.map((entry) => (
                      <Cell
                        key={entry.tag}
                        fill={entry.growthR >= 0 ? '#10b981' : '#f43f5e'}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>

          {/* Market Context Breakdown */}
          {analytics.contextData.length > 0 && (
          <div className="min-w-0 overflow-hidden rounded-2xl border border-slate-800 bg-[#101013] p-5 shadow-lg lg:col-span-2">
            <h3 className="mb-3 text-sm font-semibold text-white">
              Market Context Performance Breakdown (Condition · Bias · Liquidity · Structure · News)
            </h3>
            <div className="overflow-x-auto">
                <table className="tabular-nums w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400">
                      <th className="py-1.5 text-left">Factor</th>
                      <th className="py-1.5 text-left">State</th>
                      <th className="py-1.5 text-right">Trades</th>
                      <th className="py-1.5 text-right">Win %</th>
                      <th className="py-1.5 text-right">Expectancy</th>
                      <th className="py-1.5 text-right">Net R</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60">
                    {analytics.contextData.map((row) => (
                      <tr key={`${row.category}-${row.value}`}>
                        <td className="py-1.5 text-slate-400">{row.category}</td>
                        <td className="py-1.5 font-medium text-white">
                          {row.value}
                        </td>
                        <td className="py-1.5 text-right">{row.count}</td>
                        <td className="py-1.5 text-right">{row.winRate}%</td>
                        <td className="py-1.5 text-right">
                          {row.expectancy > 0 ? '+' : ''}
                          {row.expectancy}R
                        </td>
                        <td
                          className={`py-1.5 text-right font-semibold ${
                            row.growthR >= 0
                              ? 'text-emerald-400'
                              : 'text-rose-400'
                          }`}
                        >
                          {row.growthR > 0 ? '+' : ''}
                          {row.growthR}R
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
          </div>
          )}

          <div className="lg:col-span-2">
            <SubTabSummaryCard
              title="Quick Takeaway: Discipline & Psychology"
              points={disciplineSummaryPoints}
            />
          </div>
        </div>
      )}
    </div>
  );
}
