import {
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
} from 'recharts';
import {
  Activity,
  AlertTriangle,
  Award,
  BarChart3,
  CalendarCheck,
  ChevronDown,
  Gauge,
  Percent,
  ShieldCheck,
  Sigma,
  Target,
  TrendingUp,
} from 'lucide-react';
import type { AppTheme } from '../types/trade';
import type { QuantSummary } from '../utils/quantMath';
import { formatFixed, round2 } from '../utils/quantMath';
import {
  drawdownRTier,
  higherIsBetterTier,
  kpiBadgeBoxClass,
  kpiBarClass,
  kpiHexColor,
  kpiTextClass,
  lowerIsBetterTier,
  netRTier,
  pValueTier,
  winExclBeTier,
} from '../utils/kpiColors';

interface QuantEdgeOverviewProps {
  quant: QuantSummary;
  maxOverallDrawdownR: number;
  theme?: AppTheme;
}

export function QuantEdgeOverview({
  quant,
  maxOverallDrawdownR,
  theme,
}: QuantEdgeOverviewProps) {
  const openDdAbsR = round2(Math.abs(quant.currentDrawdownR));
  const ddRatio =
    maxOverallDrawdownR > 0
      ? Math.max(0, Math.min(100, (openDdAbsR / maxOverallDrawdownR) * 100))
      : 0;

  const formatRatio = (val: number | null, suffix = ''): string => {
    if (val === null) return '-';
    if (val === Infinity) return '∞';
    return `${formatFixed(val)}${suffix}`;
  };

  const isStatisticallySignificant =
    quant.pValue !== null && quant.pValue < 0.05 && quant.meanR > 0;
  const isStatisticallyNegative =
    quant.pValue !== null && quant.pValue < 0.05 && quant.meanR < 0;

  const edgeStatusLabel =
    quant.closedCount === 0
      ? 'No Closed Trades'
      : isStatisticallySignificant
        ? 'Proven Edge'
        : isStatisticallyNegative
          ? 'Negative Edge'
          : quant.meanR <= 0
            ? 'No Edge Yet'
            : 'Needs More Trades';

  const expectancyTier = higherIsBetterTier(
    quant.closedCount > 0 ? quant.meanR : null,
    0.25,
    0,
  );
  const payoffTier = higherIsBetterTier(quant.payoffRatio, 2.0, 1.0);
  const winExclBeKpiTier = winExclBeTier(
    quant.nonBeWinRate,
    quant.breakEvenWinRate,
  );
  const profitableDaysTier = higherIsBetterTier(
    quant.tradingDays > 0 ? quant.profitableDaysPct : null,
    55,
    40,
  );
  const sqnTier = higherIsBetterTier(quant.sqn, 2.5, 1.6);
  const sqnPerTradeTier = higherIsBetterTier(quant.sqnPerTrade, 0.25, 0);
  const sharpeTier = higherIsBetterTier(quant.sharpeRatio, 2.0, 0.01);
  const sortinoTier = higherIsBetterTier(quant.sortinoRatio, 1.5, 0.01);
  const pValTier = pValueTier(quant.pValue, quant.meanR);

  const var95Tier = higherIsBetterTier(quant.var95R, 0, -1.05);
  const cvar95Tier = higherIsBetterTier(quant.cvar95R, 0, -1.05);
  const fullKellyTier = higherIsBetterTier(quant.kellyPct, 10, 0.01);
  const halfKellyTier = higherIsBetterTier(quant.halfKellyPct, 10, 0.01);
  const skewTier = higherIsBetterTier(quant.skewness, 0.5, -0.5);
  const ulcerTier = lowerIsBetterTier(
    quant.closedCount > 0 ? quant.ulcerIndexR : null,
    2.0,
    5.0,
  );
  const streakOddsTier = lowerIsBetterTier(
    quant.closedCount > 0 ? quant.fiveLossStreakProb50 : null,
    25,
    55,
  );

  const edgeScoreTier = higherIsBetterTier(quant.edgeScore, 70, 50);
  const netReturnTier = netRTier(quant.totalGrowthR, quant.closedCount);
  const maxDdTier = drawdownRTier(quant.maxDrawdownR, quant.closedCount);

  return (
    <div className="space-y-5">
      {/* Sample-Size Reliability Notice */}
      {quant.closedCount > 0 && quant.closedCount < 30 && (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          <AlertTriangle
            className="mt-0.5 h-4 w-4 shrink-0 text-amber-400"
            aria-hidden="true"
          />
          <div>
            <strong>Small Sample Caution ({quant.closedCount} closed trades):</strong>{' '}
            {quant.closedCount < 10
              ? 'Below 10 trades: ratios and drawdown estimates are volatile until more trades accumulate.'
              : 'Between 10 and 29 trades: treat Win %, Profit Factor, and Sharpe as directional until 30+ closed trades accumulate.'}
          </div>
        </div>
      )}

      {/* Clean 9-Card Core KPI Strip (3 balanced rows of 3) */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Expectancy</span>
            <Award className={`h-4 w-4 ${kpiTextClass(expectancyTier)}`} aria-hidden="true" />
          </div>
          <div
            className={`tabular-nums mt-1.5 text-xl font-bold ${kpiTextClass(
              expectancyTier,
            )}`}
          >
            {quant.meanR > 0 ? '+' : ''}
            {quant.meanR.toFixed(2)}R
          </div>
          <p className="tabular-nums mt-1 text-[11px] text-slate-400">
            W {quant.fullWinRate.toFixed(1)}% · L {quant.lossRate.toFixed(1)}% ·
            BE {quant.beRate.toFixed(1)}%
          </p>
        </div>

        <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Payoff Ratio</span>
            <Target className={`h-4 w-4 ${kpiTextClass(payoffTier)}`} aria-hidden="true" />
          </div>
          <div
            className={`tabular-nums mt-1.5 text-xl font-bold ${kpiTextClass(
              payoffTier,
            )}`}
          >
            {quant.payoffRatio === null
              ? '-'
              : quant.payoffRatio === Infinity
                ? '∞ : 1'
                : `${quant.payoffRatio.toFixed(2)} : 1`}
          </div>
          <p className="tabular-nums mt-1 text-[11px] text-slate-400">
            Avg Win +{formatFixed(quant.avgWinR)}R · Avg Loss{' '}
            {quant.avgLossR > 0 ? '-' : ''}
            {formatFixed(quant.avgLossR)}R
          </p>
        </div>

        <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Win % vs. Breakeven</span>
            <Percent className={`h-4 w-4 ${kpiTextClass(winExclBeKpiTier)}`} aria-hidden="true" />
          </div>
          <div className="tabular-nums mt-1.5 text-xl font-bold">
            <span
              className={kpiTextClass(
                winExclBeKpiTier,
              )}
            >
              {quant.nonBeWinRate !== null
                ? `${quant.nonBeWinRate.toFixed(1)}%`
                : '-'}
            </span>{' '}
            <span className="text-sm font-normal text-slate-400">vs</span>{' '}
            <span className="text-base font-semibold text-slate-300">
              {quant.breakEvenWinRate !== null
                ? `${quant.breakEvenWinRate.toFixed(1)}%`
                : '-'}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-slate-400">
            Win % (excl. BE) vs. realized-payoff breakeven
          </p>
        </div>

        <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Profitable Days</span>
            <CalendarCheck className={`h-4 w-4 ${kpiTextClass(profitableDaysTier)}`} aria-hidden="true" />
          </div>
          <div
            className={`tabular-nums mt-1.5 text-xl font-bold ${kpiTextClass(
              profitableDaysTier,
            )}`}
          >
            {quant.profitableDaysPct.toFixed(1)}%
          </div>
          <p className="tabular-nums mt-1 text-[11px] text-slate-400">
            {quant.profitableDays} green of {quant.tradingDays} active day
            {quant.tradingDays === 1 ? '' : 's'}
          </p>
        </div>

        <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>
              Rolling {quant.closedCount > 0 ? quant.sqnSampleSize : 100}-Trade SQN
            </span>
            <ShieldCheck className={`h-4 w-4 ${kpiTextClass(sqnTier)}`} aria-hidden="true" />
          </div>
          <div className="tabular-nums mt-1.5 flex items-baseline gap-2">
            <span
              className={`text-xl font-bold ${kpiTextClass(
                sqnTier,
              )}`}
            >
              {quant.sqn !== null ? quant.sqn.toFixed(2) : '-'}
            </span>
            <span className={`rounded bg-[#18181b] px-2 py-0.5 text-[11px] font-medium ${kpiTextClass(sqnTier)}`}>
              {quant.sqnLabel}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-slate-400">
            &radic;N &times; (Expectancy / StdDev) over latest 100t
          </p>
        </div>

        <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>SQN-per-Trade</span>
            <TrendingUp className={`h-4 w-4 ${kpiTextClass(sqnPerTradeTier)}`} aria-hidden="true" />
          </div>
          <div
            title="SQN-per-Trade (Expectancy ÷ Trade StdDev, pure R efficiency without risk-free rate) — aim > 0.25"
            className={`tabular-nums mt-1.5 text-xl font-bold ${kpiTextClass(
              sqnPerTradeTier,
            )}`}
          >
            {quant.sqnPerTrade !== null ? quant.sqnPerTrade.toFixed(2) : '-'}
          </div>
          <p className="tabular-nums mt-1 text-[11px] text-slate-400">
            Expectancy / Trade SD ({quant.stdDevR.toFixed(2)}R) · aim &gt; 0.25
          </p>
        </div>

        <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Annual Sharpe</span>
            <TrendingUp className={`h-4 w-4 ${kpiTextClass(sharpeTier)}`} aria-hidden="true" />
          </div>
          <div
            title="Annualized Sharpe Ratio: (Return − Risk-Free Rate) ÷ Total StdDev (252 trading days; Rf auto-synced to NY Fed EFFR)"
            className={`tabular-nums mt-1.5 text-xl font-bold ${kpiTextClass(
              sharpeTier,
            )}`}
          >
            {formatRatio(quant.sharpeRatio)}
          </div>
          <p className="tabular-nums mt-1 text-[11px] text-slate-400">
            Fed Funds {quant.riskFreeRatePct.toFixed(2)}% ·{' '}
            {quant.annualizedStdDevPct !== null
              ? `SD ${quant.annualizedStdDevPct.toFixed(1)}%`
              : 'Need 2+ active days'}
          </p>
        </div>

        <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Sortino Ratio</span>
            <Activity className={`h-4 w-4 ${kpiTextClass(sortinoTier)}`} aria-hidden="true" />
          </div>
          <div
            className={`tabular-nums mt-1.5 text-xl font-bold ${kpiTextClass(
              sortinoTier,
            )}`}
          >
            {formatRatio(quant.sortinoRatio)}
          </div>
          <p className="tabular-nums mt-1 text-[11px] text-slate-400">
            Downside Dev {quant.downsideDevR.toFixed(2)}R (MAR = 0)
          </p>
        </div>

        <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Edge Proof (p-value)</span>
            <Sigma className={`h-4 w-4 ${kpiTextClass(pValTier)}`} aria-hidden="true" />
          </div>
          <div
            title="Two-sided Student-t p-value (H₀: expectancy = 0R). With positive expectancy, p < 0.05 means < 2.5% one-sided chance of luck; with negative expectancy, it confirms a losing edge."
            className={`tabular-nums mt-1.5 cursor-help text-xl font-bold underline decoration-dotted underline-offset-2 ${kpiTextClass(
              pValTier,
            )}`}
          >
            {quant.pValue !== null ? `p = ${quant.pValue.toFixed(4)}` : '-'}
          </div>
          <p className="tabular-nums mt-1 text-[11px] text-slate-400">
            {edgeStatusLabel} · t ={' '}
            {quant.tStat !== null ? quant.tStat.toFixed(2) : '-'}
          </p>
          <p className="mt-0.5 text-[10px] text-slate-500">
            Two-sided p (with +R, p &lt; 0.05 &rArr; &lt; 2.5% luck)
          </p>
        </div>
      </div>

      {/* Collapsible Advanced Quant Metrics */}
      <details className="group rounded-xl border border-[#222228] bg-[#101013]">
        <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3 text-xs font-semibold text-slate-300 transition hover:text-white">
          <span>Advanced Quant Metrics (VaR, CVaR, Kelly, Median, Skew, Ulcer, Streaks)</span>
          <ChevronDown className="h-4 w-4 text-slate-400 transition group-open:rotate-180" aria-hidden="true" />
        </summary>
        <div className="grid grid-cols-1 gap-4 border-t border-[#222228] p-4 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-[#222228] bg-[#08080a] p-3.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-slate-400">
              <span>VaR (95%)</span>
              <Gauge className={`h-3.5 w-3.5 ${kpiTextClass(var95Tier)}`} aria-hidden="true" />
            </div>
            <div
              className={`tabular-nums mt-1 text-base font-bold ${kpiTextClass(
                var95Tier,
              )}`}
            >
              {quant.var95R !== null ? `${quant.var95R.toFixed(2)}R` : '-'}
            </div>
            <p className="tabular-nums mt-0.5 text-[10px] text-slate-400">
              5th percentile trade return (N={quant.closedCount})
            </p>
          </div>

          <div className="rounded-xl border border-[#222228] bg-[#08080a] p-3.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-slate-400">
              <span>CVaR (95%)</span>
              <Gauge className={`h-3.5 w-3.5 ${kpiTextClass(cvar95Tier)}`} aria-hidden="true" />
            </div>
            <div
              className={`tabular-nums mt-1 text-base font-bold ${kpiTextClass(
                cvar95Tier,
              )}`}
            >
              {quant.cvar95R !== null ? `${quant.cvar95R.toFixed(2)}R` : '-'}
            </div>
            <p className="mt-0.5 text-[10px] text-slate-400">
              Expected shortfall (avg of worst 5%)
            </p>
          </div>

          <div className="rounded-xl border border-[#222228] bg-[#08080a] p-3.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-slate-400">
              <span>Full Kelly %</span>
              <Activity className={`h-3.5 w-3.5 ${kpiTextClass(fullKellyTier)}`} aria-hidden="true" />
            </div>
            <div
              className={`tabular-nums mt-1 text-base font-bold ${kpiTextClass(
                fullKellyTier,
              )}`}
            >
              {quant.kellyPct !== null ? `${quant.kellyPct.toFixed(1)}%` : '-'}
            </div>
            <p className="mt-0.5 text-[10px] text-slate-400">
              Theoretical max growth ceiling (1R)
            </p>
          </div>

          <div className="rounded-xl border border-[#222228] bg-[#08080a] p-3.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-slate-400">
              <span>Half-Kelly %</span>
              <Activity className={`h-3.5 w-3.5 ${kpiTextClass(halfKellyTier)}`} aria-hidden="true" />
            </div>
            <div
              className={`tabular-nums mt-1 text-base font-bold ${kpiTextClass(
                halfKellyTier,
              )}`}
            >
              {quant.halfKellyPct !== null
                ? `${quant.halfKellyPct.toFixed(1)}%`
                : '-'}
            </div>
            <p className="mt-0.5 text-[10px] text-slate-400">
              Conservative cap (pros risk 0.5%–2%)
            </p>
          </div>

          <div className="rounded-xl border border-[#222228] bg-[#08080a] p-3.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-slate-400">
              <span>Median Trade</span>
              <BarChart3 className={`h-3.5 w-3.5 ${quant.medianR !== null ? 'text-white' : 'text-slate-400'}`} aria-hidden="true" />
            </div>
            <div
              className={`tabular-nums mt-1 text-base font-bold ${quant.medianR !== null ? 'text-white' : 'text-slate-400'}`}
            >
              {quant.medianR !== null
                ? `${quant.medianR > 0 ? '+' : ''}${quant.medianR.toFixed(2)}R`
                : '-'}
            </div>
            <p className="tabular-nums mt-0.5 text-[10px] text-slate-400">
              Best{' '}
              {quant.bestTradeR !== null
                ? `${quant.bestTradeR > 0 ? '+' : ''}${quant.bestTradeR.toFixed(2)}R`
                : '-'}{' '}
              · Worst{' '}
              {quant.worstTradeR !== null
                ? `${quant.worstTradeR.toFixed(2)}R`
                : '-'}
            </p>
          </div>

          <div className="rounded-xl border border-[#222228] bg-[#08080a] p-3.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-slate-400">
              <span>Return Skewness</span>
              <BarChart3 className={`h-3.5 w-3.5 ${kpiTextClass(skewTier)}`} aria-hidden="true" />
            </div>
            <div
              className={`tabular-nums mt-1 text-base font-bold ${kpiTextClass(
                skewTier,
              )}`}
            >
              {quant.skewness !== null ? quant.skewness.toFixed(2) : '-'}
            </div>
            <p className="tabular-nums mt-0.5 text-[10px] text-slate-400">
              Kurtosis {quant.kurtosis !== null ? quant.kurtosis.toFixed(2) : '-'}
            </p>
          </div>

          <div className="rounded-xl border border-[#222228] bg-[#08080a] p-3.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-slate-400">
              <span>Ulcer Index</span>
              <AlertTriangle className={`h-3.5 w-3.5 ${kpiTextClass(ulcerTier)}`} aria-hidden="true" />
            </div>
            <div
              className={`tabular-nums mt-1 text-base font-bold ${kpiTextClass(
                ulcerTier,
              )}`}
            >
              {quant.ulcerIndexR.toFixed(2)}R
            </div>
            <p className="mt-0.5 text-[10px] text-slate-400">
              Average drawdown stress (RMS)
            </p>
          </div>

          <div className="rounded-xl border border-[#222228] bg-[#08080a] p-3.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-slate-400">
              <span>5-Loss Streak Odds</span>
              <AlertTriangle className={`h-3.5 w-3.5 ${kpiTextClass(streakOddsTier)}`} aria-hidden="true" />
            </div>
            <div
              className={`tabular-nums mt-1 text-base font-bold ${kpiTextClass(
                streakOddsTier,
              )}`}
            >
              {quant.fiveLossStreakProb50.toFixed(1)}%
            </div>
            <p className="mt-0.5 text-[10px] text-slate-400">
              Chance of 5 losses in a row (next 50t)
            </p>
          </div>
        </div>
      </details>

      {/* Trader Edge Score Radar + Risk & Drawdown Summary */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Edge Score v2 Radar */}
        <div className="card-sheen min-w-0 rounded-xl border border-[#222228] bg-[#101013] p-5 xl:col-span-7">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-white">
                Trader Edge Score (6-Pillar Quant Index)
              </h3>
              <p className="text-[11px] text-slate-400">
                Weighted 0-100 composite: Win % (15), Profit Factor (25), Avg
                Win/Loss (20), Drawdown (15), Recovery (10), Consistency (15)
                {quant.edgeScore !== null && quant.closedCount < 30
                  ? ` · Sample-damped (${quant.closedCount}/30 trades)`
                  : '.'}
              </p>
            </div>
            <div className={`tabular-nums flex items-center gap-2 rounded-xl border px-3 py-1.5 ${kpiBadgeBoxClass(edgeScoreTier)}`}>
              <span className="text-xs">
                Edge v{quant.edgeScoreVersion}
              </span>
              <span
                className={`text-lg font-bold ${kpiTextClass(
                  edgeScoreTier,
                )}`}
              >
                {quant.edgeScore !== null ? quant.edgeScore.toFixed(2) : '-'}
                <span className="text-xs font-normal text-slate-400">/100</span>
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 items-center gap-4 md:grid-cols-12">
            <div
              role="img"
              aria-label="Trader Edge Score 6-pillar radar chart"
              className="md:col-span-7"
            >
              <ResponsiveContainer width="100%" height={240}>
                <RadarChart data={quant.edgePillars}>
                  <PolarGrid stroke={theme === 'light' ? '#d8d6ce' : '#1e1e24'} />
                  <PolarAngleAxis
                    dataKey="subject"
                    tick={{ fill: theme === 'light' ? '#4a4945' : '#94a3b8', fontSize: 11 }}
                  />
                  <PolarRadiusAxis
                    domain={[0, 100]}
                    tick={false}
                    axisLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: theme === 'light' ? '#fcfcfb' : '#101013',
                      border: theme === 'light' ? '1px solid #d8d6ce' : '1px solid #222228',
                      borderRadius: '0.75rem',
                      fontSize: '12px',
                      color: theme === 'light' ? '#0b0b0b' : '#fff',
                    }}
                    formatter={(val) => [`${val} / 100`, 'Pillar Score']}
                  />
                  <Radar
                    name="Edge"
                    dataKey="score"
                    stroke={kpiHexColor(edgeScoreTier, theme === 'light')}
                    fill={kpiHexColor(edgeScoreTier, theme === 'light')}
                    fillOpacity={0.28}
                    strokeWidth={2}
                  />
                </RadarChart>
              </ResponsiveContainer>
            </div>

            <div className="space-y-2 md:col-span-5">
              {quant.edgePillars.map((pillar) => {
                const pillarTier =
                  quant.closedCount > 0
                    ? higherIsBetterTier(pillar.score, 70, 50)
                    : 'none';
                return (
                <div
                  key={pillar.subject}
                  className="rounded-xl border border-[#222228] bg-[#08080a] p-2.5 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-slate-300">
                      {pillar.subject}{' '}
                      <span className="text-[10px] text-slate-500">
                        ({pillar.weight}%)
                      </span>
                    </span>
                    <span className={`tabular-nums font-semibold ${kpiTextClass(pillarTier)}`}>
                      {pillar.rawLabel} · {pillar.score}
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#18181b]">
                    <div
                      className={`h-full rounded-full transition-all ${kpiBarClass(pillarTier)}`}
                      style={{ width: `${pillar.score}%` }}
                    />
                  </div>
                </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Risk & Drawdown Summary */}
        <div className="card-sheen flex flex-col justify-between rounded-xl border border-[#222228] bg-[#101013] p-5 xl:col-span-5">
          <div>
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Target className={`h-4 w-4 ${kpiTextClass(netReturnTier)}`} aria-hidden="true" />
                <h3 className="text-sm font-semibold text-white">
                  Risk &amp; Expectancy Confidence
                </h3>
              </div>
              <span className={`tabular-nums rounded-md border border-[#222228] bg-[#08080a] px-2 py-0.5 text-[11px] font-medium ${kpiTextClass(netReturnTier)}`}>
                {quant.totalGrowthR > 0 ? '+' : ''}
                {quant.totalGrowthR.toFixed(2)}R Net
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-xl border border-[#222228] bg-[#08080a] p-3">
                <div className="text-[11px] text-slate-400">Net Return (R)</div>
                <div
                  className={`tabular-nums mt-1 text-base font-bold ${kpiTextClass(
                    netRTier(quant.totalGrowthR, quant.closedCount),
                  )}`}
                >
                  {quant.totalGrowthR > 0 ? '+' : ''}
                  {quant.totalGrowthR.toFixed(2)}R
                </div>
                <div className="tabular-nums text-[10px] text-slate-400">
                  Theo % {quant.totalGrowthPct > 0 ? '+' : ''}
                  {quant.totalGrowthPct.toFixed(2)}% · Comp{' '}
                  {quant.endingCompoundPct > 0 ? '+' : ''}
                  {quant.endingCompoundPct.toFixed(2)}%
                </div>
              </div>
              <div className="rounded-xl border border-[#222228] bg-[#08080a] p-3">
                <div className="text-[11px] text-slate-400">
                  Expectancy (95% CI)
                </div>
                <div
                  className={`tabular-nums mt-1 text-base font-bold ${kpiTextClass(
                    higherIsBetterTier(
                      quant.closedCount > 0 ? quant.meanR : null,
                      0.25,
                      0,
                    ),
                  )}`}
                >
                  {quant.meanR > 0 ? '+' : ''}
                  {quant.meanR.toFixed(2)}R
                </div>
                <div className="tabular-nums text-[10px] text-slate-400">
                  {quant.expectancyCiLowR !== null &&
                  quant.expectancyCiHighR !== null
                    ? `[${quant.expectancyCiLowR > 0 ? '+' : ''}${quant.expectancyCiLowR.toFixed(2)}R, ${quant.expectancyCiHighR > 0 ? '+' : ''}${quant.expectancyCiHighR.toFixed(2)}R]`
                    : 'Need 5+ trades for CI'}
                </div>
              </div>
            </div>

            <div className="mt-4 space-y-3">
              <div className="grid grid-cols-2 gap-3 text-xs">
                <div className="rounded-xl border border-[#222228] bg-[#08080a] p-3">
                  <div className="text-[11px] text-slate-400">
                    Recovery Factor
                  </div>
                  <div
                    className={`tabular-nums mt-1 text-sm font-semibold ${kpiTextClass(
                      higherIsBetterTier(quant.recoveryFactor, 2.0, 1.0),
                    )}`}
                  >
                    {formatRatio(quant.recoveryFactor, 'x')}
                  </div>
                </div>
                <div className="rounded-xl border border-[#222228] bg-[#08080a] p-3">
                  <div className="text-[11px] text-slate-400">
                    Best-Day Concentration
                  </div>
                  <div
                    className={`tabular-nums mt-1 text-sm font-semibold ${kpiTextClass(
                      lowerIsBetterTier(
                        quant.profitConcentration !== null
                          ? quant.profitConcentration * 100
                          : null,
                        25,
                        50,
                      ),
                    )}`}
                  >
                    {quant.profitConcentration !== null
                      ? `${Math.round(quant.profitConcentration * 100)}%`
                      : '-'}
                  </div>
                </div>
              </div>

              {/* Overall DD Limit Meter (R-based) */}
              <div className="rounded-xl border border-[#222228] bg-[#08080a] p-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-300">
                    {maxOverallDrawdownR > 0
                      ? 'Open Drawdown Limit (R)'
                      : 'Open Drawdown / Max DD (R)'}
                  </span>
                  <span
                    className={`tabular-nums font-semibold ${kpiTextClass(maxDdTier)}`}
                  >
                    {maxOverallDrawdownR > 0
                      ? `${openDdAbsR.toFixed(2)}R / ${maxOverallDrawdownR.toFixed(2)}R`
                      : `Cur ${quant.currentDrawdownR.toFixed(2)}R · Max ${quant.maxDrawdownR.toFixed(2)}R (No limit)`}
                  </span>
                </div>
                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#18181b]">
                  <div
                    className={`h-full rounded-full transition-all ${
                      maxOverallDrawdownR > 0 && ddRatio >= 100
                        ? 'bg-rose-500'
                        : 'bg-rose-400'
                    }`}
                    style={{ width: `${ddRatio}%` }}
                  />
                </div>
                {maxOverallDrawdownR > 0 && (
                  <p className="tabular-nums mt-1.5 text-[10px] text-slate-400">
                    Peak-to-trough Max DD: {quant.maxDrawdownR.toFixed(2)}R
                  </p>
                )}
              </div>
            </div>
          </div>

          <p className="mt-3 text-[11px] text-slate-400">
            Configure R-based Guardrails and Theoretical % simulation inside{' '}
            <strong>Settings</strong>.
          </p>
        </div>
      </div>
    </div>
  );
}
