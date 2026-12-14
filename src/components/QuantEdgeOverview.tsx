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
  BookOpen,
  CalendarCheck,
  Gauge,
  Percent,
  ShieldCheck,
  Target,
  TrendingUp,
} from 'lucide-react';
import type { QuantSummary } from '../utils/quantMath';
import { formatFixed } from '../utils/quantMath';

interface QuantEdgeOverviewProps {
  quant: QuantSummary;
  maxOverallDrawdownR: number;
}

export function QuantEdgeOverview({
  quant,
  maxOverallDrawdownR,
}: QuantEdgeOverviewProps) {
  const currentDdAbsR = Math.abs(quant.maxDrawdownR);
  const ddRatio =
    maxOverallDrawdownR > 0
      ? Math.max(0, Math.min(100, (currentDdAbsR / maxOverallDrawdownR) * 100))
      : 0;

  const formatRatio = (val: number | null, suffix = ''): string => {
    if (val === null) return '-';
    if (val === Infinity) return 'âˆž';
    return `${formatFixed(val)}${suffix}`;
  };

  const isStatisticallySignificant =
    quant.pValue !== null && quant.pValue < 0.05 && quant.meanR > 0;
  const watchItems: string[] = [];
  if (quant.closedCount > 0 && quant.closedCount < 30) {
    watchItems.push(
      `You only have ${quant.closedCount} closed trades so far; stats become much more reliable after 30+ trades.`,
    );
  }
  if (quant.profitConcentration !== null && quant.profitConcentration > 0.4) {
    watchItems.push(
      `Your single best day accounts for ${(quant.profitConcentration * 100).toFixed(0)}% of your gross profit, so results are still somewhat concentrated.`,
    );
  }
  if (quant.closedCount > 0 && quant.rulesFollowedRate < 90) {
    watchItems.push(
      `Rules were followed on ${quant.rulesFollowedRate.toFixed(1)}% of trades; tightening discipline is an immediate lever.`,
    );
  }
  if (quant.skewness !== null && quant.skewness > 0.5) {
    watchItems.push(
      `Positive return skew (${quant.skewness.toFixed(2)}) means your winners are noticeably larger than your losers.`,
    );
  }
  if (watchItems.length === 0 && quant.closedCount > 0) {
    watchItems.push(
      'No major red flags detected in sample size, rule adherence, or single-day profit concentration.',
    );
  }

  return (
    <div className="space-y-5">
      {/* Plain-English Summary */}
      <div className="rounded-2xl border border-slate-800 bg-[#101013] p-5 shadow-lg">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-cyan-400" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-white">
              Plain-English Summary: What Your Data Means
            </h3>
          </div>
          {quant.closedCount > 0 && (
            <span
              className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                isStatisticallySignificant
                  ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
                  : 'border-amber-500/30 bg-amber-500/15 text-amber-200'
              }`}
            >
              {isStatisticallySignificant
                ? 'Statistically Proven Edge (p < 0.05)'
                : quant.meanR <= 0
                  ? 'No Positive Edge Yet'
                  : 'Needs More Trades to Prove'}
            </span>
          )}
        </div>

        {quant.closedCount === 0 ? (
          <p className="text-xs text-slate-400">
            Log and close your first trade to see a plain-English breakdown of your edge and risk.
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-3 text-xs leading-relaxed text-slate-300 md:grid-cols-2">
            <div className="rounded-xl border border-slate-800 bg-[#08080a] p-3.5">
              <div className="mb-1 font-semibold text-white">1. The Bottom Line</div>
              <p className="tabular-nums">
                Across <strong>{quant.closedCount}</strong> closed trade
                {quant.closedCount === 1 ? '' : 's'}, you average{' '}
                <strong className={quant.meanR >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                  {quant.meanR >= 0 ? '+' : ''}
                  {quant.meanR.toFixed(2)}R
                </strong>{' '}
                per trade ({quant.totalGrowthR >= 0 ? '+' : ''}
                {quant.totalGrowthR.toFixed(2)}R total).{' '}
                {quant.pValue !== null
                  ? isStatisticallySignificant
                    ? `With p = ${quant.pValue.toFixed(3)} (< 0.05), there is strong statistical evidence this is a real edge rather than luck.`
                    : quant.pValue < 0.05
                      ? `With p = ${quant.pValue.toFixed(3)} (< 0.05) and negative expectancy, there is strong statistical evidence of a losing edge.`
                      : `With p = ${quant.pValue.toFixed(3)}, these results could still be normal randomness until more trades are logged.`
                  : 'Log at least 2 closed trades to test statistical significance.'}{' '}
                System quality (SQN) is <strong>{quant.sqnLabel}</strong>.
              </p>
            </div>

            <div className="rounded-xl border border-slate-800 bg-[#08080a] p-3.5">
              <div className="mb-1 font-semibold text-white">2. How You Make Money</div>
              <p className="tabular-nums">
                Your average winner is <strong>+{quant.avgWinR.toFixed(2)}R</strong> and
                your average loser is{' '}
                <strong>
                  {quant.avgLossR > 0 ? '-' : ''}
                  {quant.avgLossR.toFixed(2)}R
                </strong>
                {quant.payoffRatio !== null && Number.isFinite(quant.payoffRatio)
                  ? ` (${quant.payoffRatio.toFixed(2)} : 1 payoff). `
                  : '. '}
                {quant.breakEvenWinRate !== null && quant.nonBeWinRate !== null
                  ? `You only need to win ${quant.breakEvenWinRate.toFixed(1)}% of decisive trades to break even, and you are currently winning ${quant.nonBeWinRate.toFixed(1)}%.`
                  : 'Log both winning and losing trades to compute your exact break-even win rate.'}
              </p>
            </div>

            <div className="rounded-xl border border-slate-800 bg-[#08080a] p-3.5">
              <div className="mb-1 font-semibold text-white">
                3. Risk, Stress &amp; Safe Sizing
              </div>
              <p className="tabular-nums">
                Your worst peak-to-valley drop is{' '}
                <strong className="text-rose-400">{quant.maxDrawdownR.toFixed(2)}R</strong>{' '}
                (average drawdown stress / Ulcer Index: {quant.ulcerIndexR.toFixed(2)}R).
                Based on your loss rate, there is a{' '}
                <strong>{quant.fiveLossStreakProb50.toFixed(1)}%</strong> chance of hitting 5
                losses in a row within your next 50 trades.{' '}
                {quant.halfKellyPct !== null
                  ? `Half-Kelly math suggests a ${quant.halfKellyPct.toFixed(1)}% max risk ceiling, though disciplined traders typically risk 0.5% to 2% per trade.`
                  : ''}
              </p>
            </div>

            <div className="rounded-xl border border-slate-800 bg-[#08080a] p-3.5">
              <div className="mb-1 font-semibold text-white">4. What to Watch Out For</div>
              <p className="tabular-nums">{watchItems.join(' ')}</p>
            </div>
          </div>
        )}
      </div>

      {/* Sample-Size Reliability Notice */}
      {quant.closedCount > 0 && quant.closedCount < 30 && (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
          <div>
            <strong>Small Sample Caution ({quant.closedCount} closed trades):</strong>{' '}
            {quant.closedCount < 10
              ? 'Below 10 trades: Edge ratios, confidence intervals, and drawdown estimates are highly volatile and cannot validate a statistical edge yet.'
              : 'Between 10 and 29 trades: treat Win %, Profit Factor, Sharpe/Sortino, and VaR as directional until 30+ closed trades accumulate.'}
          </div>
        </div>
      )}

      {/* Pro Quant Ratios Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Per-Trade Sharpe &amp; Sortino (R)</span>
            <TrendingUp className="h-4 w-4 text-cyan-400" />
          </div>
          <div className="tabular-nums mt-1.5 text-xl font-bold text-white">
            {formatRatio(quant.sharpeRatio)}{' '}
            <span className="text-sm font-normal text-slate-400">/</span>{' '}
            {formatRatio(quant.sortinoRatio)}
          </div>
          <p className="tabular-nums mt-0.5 text-[11px] text-slate-400">
            Non-annualized per-trade R Â· SD {quant.stdDevR.toFixed(2)}R Â· Downside{' '}
            {quant.downsideDevR.toFixed(2)}R
          </p>
        </div>

        <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Payoff &amp; Win / Loss / BE</span>
            <Award className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="tabular-nums mt-1.5 text-xl font-bold text-white">
            {quant.payoffRatio === null
              ? 'â€”'
              : quant.payoffRatio === Infinity
                ? 'âˆž'
                : `${quant.payoffRatio.toFixed(2)} : 1`}
          </div>
          <p className="tabular-nums mt-0.5 text-[11px] text-slate-400">
            W {quant.fullWinRate.toFixed(1)}% Â· L {quant.lossRate.toFixed(1)}% Â·
            BE {quant.beRate.toFixed(1)}%
          </p>
        </div>

        <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Historical VaR / CVaR (95%)</span>
            <Gauge className="h-4 w-4 text-sky-400" />
          </div>
          <div className="tabular-nums mt-1.5 text-xl font-bold text-rose-300">
            {quant.var95R !== null ? `${quant.var95R.toFixed(2)}R` : 'â€”'}{' '}
            <span className="text-sm font-normal text-slate-400">/</span>{' '}
            {quant.cvar95R !== null ? `${quant.cvar95R.toFixed(2)}R` : 'â€”'}
          </div>
          <p className="tabular-nums mt-0.5 text-[11px] text-slate-400">
            5th %ile tail trade R vs tail average CVaR (N={quant.closedCount})
          </p>
        </div>

        <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Profitable Days %</span>
            <CalendarCheck className="h-4 w-4 text-amber-400" />
          </div>
          <div className="tabular-nums mt-1.5 text-xl font-bold text-white">
            {quant.profitableDaysPct.toFixed(1)}%
          </div>
          <p className="tabular-nums mt-0.5 text-[11px] text-slate-400">
            {quant.profitableDays} green of {quant.tradingDays} active day
            {quant.tradingDays === 1 ? '' : 's'}
          </p>
        </div>
      </div>

      {/* Statistical & Quant Metrics Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>System Quality (SQN)</span>
            <Activity className="h-4 w-4 text-cyan-400" aria-hidden="true" />
          </div>
          <div className="tabular-nums mt-1.5 flex items-baseline gap-2">
            <span className="text-xl font-bold text-white">
              {quant.sqn !== null ? quant.sqn.toFixed(2) : '-'}
            </span>
            <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold text-cyan-300">
              {quant.sqnLabel}
            </span>
          </div>
          <p className="mt-0.5 text-[11px] text-slate-400">
            Van Tharp score combining consistency and sample size
          </p>
        </div>

        <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Edge Proof (t-stat &amp; p-value)</span>
            <ShieldCheck className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          </div>
          <div className="tabular-nums mt-1.5 text-xl font-bold text-white">
            {quant.tStat !== null ? `t = ${quant.tStat.toFixed(2)}` : '-'}{' '}
            <span className="text-sm font-normal text-slate-400">/</span>{' '}
            <span className="text-base font-semibold text-cyan-300">
              {quant.pValue !== null ? `p = ${quant.pValue.toFixed(3)}` : '-'}
            </span>
          </div>
          <p className="mt-0.5 text-[11px] text-slate-400">
            {quant.pValue === null
              ? 'Need at least 2 closed trades to test'
              : isStatisticallySignificant
                ? 'p < 0.05: Statistically unlikely to be luck'
                : quant.pValue < 0.05
                  ? 'p < 0.05: Statistically significant negative expectancy'
                  : 'p >= 0.05: Needs more trades to rule out luck'}
          </p>
        </div>

        <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Break-Even vs. Actual Win %</span>
            <Percent className="h-4 w-4 text-amber-400" aria-hidden="true" />
          </div>
          <div className="tabular-nums mt-1.5 text-xl font-bold text-white">
            {quant.breakEvenWinRate !== null
              ? `${quant.breakEvenWinRate.toFixed(1)}%`
              : '-'}{' '}
            <span className="text-sm font-normal text-slate-400">vs</span>{' '}
            <span className="text-emerald-400">
              {quant.nonBeWinRate !== null
                ? `${quant.nonBeWinRate.toFixed(1)}%`
                : '-'}
            </span>
          </div>
          <p className="mt-0.5 text-[11px] text-slate-400">
            Win rate needed to break even vs. your actual win rate (excl. BE)
          </p>
        </div>

        <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Kelly / Half-Kelly Risk %</span>
            <Gauge className="h-4 w-4 text-sky-400" aria-hidden="true" />
          </div>
          <div className="tabular-nums mt-1.5 text-xl font-bold text-white">
            {quant.kellyPct !== null ? `${quant.kellyPct.toFixed(1)}%` : '-'}{' '}
            <span className="text-sm font-normal text-slate-400">/</span>{' '}
            <span className="text-cyan-300">
              {quant.halfKellyPct !== null
                ? `${quant.halfKellyPct.toFixed(1)}%`
                : '-'}
            </span>
          </div>
          <p className="mt-0.5 text-[11px] text-slate-400">
            Theoretical max risk %; most pros cap risk at 0.5% to 2%
          </p>
        </div>

        <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Return Shape (Median &amp; Skew)</span>
            <BarChart3 className="h-4 w-4 text-cyan-400" aria-hidden="true" />
          </div>
          <div className="tabular-nums mt-1.5 text-xl font-bold text-white">
            {quant.medianR !== null
              ? `${quant.medianR >= 0 ? '+' : ''}${quant.medianR.toFixed(2)}R`
              : '-'}{' '}
            <span className="text-sm font-normal text-slate-400">
              (Skew {quant.skewness !== null ? quant.skewness.toFixed(2) : '-'})
            </span>
          </div>
          <p className="tabular-nums mt-0.5 text-[11px] text-slate-400">
            Best{' '}
            {quant.bestTradeR !== null
              ? `${quant.bestTradeR > 0 ? '+' : ''}${quant.bestTradeR.toFixed(2)}R`
              : '-'}{' '}
            Â· Worst{' '}
            {quant.worstTradeR !== null ? `${quant.worstTradeR.toFixed(2)}R` : '-'} Â· Kurtosis{' '}
            {quant.kurtosis !== null ? quant.kurtosis.toFixed(2) : '-'}
          </p>
        </div>

        <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Drawdown Stress (Ulcer &amp; 5-Loss)</span>
            <AlertTriangle className="h-4 w-4 text-rose-400" aria-hidden="true" />
          </div>
          <div className="tabular-nums mt-1.5 text-xl font-bold text-white">
            {quant.ulcerIndexR.toFixed(2)}R{' '}
            <span className="text-sm font-normal text-slate-400">/</span>{' '}
            <span className="text-amber-300">
              {quant.fiveLossStreakProb50.toFixed(1)}%
            </span>
          </div>
          <p className="mt-0.5 text-[11px] text-slate-400">
            Avg drawdown stress (Ulcer) &amp; 5-loss streak odds in next 50 trades
          </p>
        </div>
      </div>

      {/* Trader Edge Score Radar + Risk & Drawdown Summary */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Edge Score v2 Radar */}
        <div className="min-w-0 rounded-2xl border border-slate-800 bg-[#101013] p-5 shadow-lg xl:col-span-7">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-white">
                Trader Edge Score (6-Pillar Quant Index)
              </h3>
              <p className="text-[11px] text-slate-400">
                Weighted 0â€“100 composite: Win % (15), Profit Factor (25), Avg Win/Loss (20), Drawdown (15), Recovery (10), Consistency (15).
              </p>
            </div>
            <div className="tabular-nums flex items-center gap-2 rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-3 py-1.5">
              <span className="text-xs text-cyan-200">
                Edge v{quant.edgeScoreVersion}
              </span>
              <span className="text-lg font-bold text-white">
                {quant.edgeScore !== null ? quant.edgeScore.toFixed(2) : 'â€”'}
                <span className="text-xs font-normal text-slate-400">/100</span>
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 items-center gap-4 md:grid-cols-12">
            <div className="md:col-span-7">
              <ResponsiveContainer width="100%" height={240}>
                <RadarChart data={quant.edgePillars}>
                  <PolarGrid stroke="#1e293b" />
                  <PolarAngleAxis
                    dataKey="subject"
                    tick={{ fill: '#94a3b8', fontSize: 11 }}
                  />
                  <PolarRadiusAxis
                    domain={[0, 100]}
                    tick={false}
                    axisLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0b1120',
                      border: '1px solid #334155',
                      borderRadius: '0.75rem',
                      fontSize: '12px',
                      color: '#fff',
                    }}
                    formatter={(val) => [`${val} / 100`, 'Pillar Score']}
                  />
                  <Radar
                    name="Edge"
                    dataKey="score"
                    stroke="#06b6d4"
                    fill="#06b6d4"
                    fillOpacity={0.28}
                    strokeWidth={2}
                  />
                </RadarChart>
              </ResponsiveContainer>
            </div>

            <div className="space-y-2 md:col-span-5">
              {quant.edgePillars.map((pillar) => (
                <div
                  key={pillar.subject}
                  className="rounded-xl border border-slate-800 bg-[#08080a] p-2.5 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-slate-300">
                      {pillar.subject}{' '}
                      <span className="text-[10px] text-slate-500">
                        ({pillar.weight}%)
                      </span>
                    </span>
                    <span className="tabular-nums font-semibold text-white">
                      {pillar.rawLabel} Â· {pillar.score}
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-900">
                    <div
                      className="h-full rounded-full bg-cyan-400 transition-all"
                      style={{ width: `${pillar.score}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Risk & Drawdown Summary */}
        <div className="flex flex-col justify-between rounded-2xl border border-slate-800 bg-[#101013] p-5 shadow-lg xl:col-span-5">
          <div>
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Target className="h-4 w-4 text-emerald-400" />
                <h3 className="text-sm font-semibold text-white">
                  Risk &amp; Expectancy Confidence
                </h3>
              </div>
              <span className="tabular-nums rounded-md border border-slate-700 bg-[#08080a] px-2 py-0.5 text-[11px] font-medium text-cyan-300">
                {quant.totalGrowthR > 0 ? '+' : ''}
                {quant.totalGrowthR.toFixed(2)}R Net
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-xl border border-slate-800 bg-[#08080a] p-3">
                <div className="text-[11px] text-slate-400">Net Return (R)</div>
                <div
                  className={`tabular-nums mt-1 text-base font-bold ${
                    quant.totalGrowthR >= 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {quant.totalGrowthR > 0 ? '+' : ''}
                  {quant.totalGrowthR.toFixed(2)}R
                </div>
                <div className="tabular-nums text-[10px] text-slate-400">
                  Theo % {quant.totalGrowthPct > 0 ? '+' : ''}
                  {quant.totalGrowthPct.toFixed(2)}% Â· Comp{' '}
                  {quant.endingCompoundPct > 0 ? '+' : ''}
                  {quant.endingCompoundPct.toFixed(2)}%
                </div>
              </div>
              <div className="rounded-xl border border-slate-800 bg-[#08080a] p-3">
                <div className="text-[11px] text-slate-400">
                  Expectancy (95% CI)
                </div>
                <div
                  className={`tabular-nums mt-1 text-base font-bold ${
                    quant.meanR >= 0 ? 'text-white' : 'text-rose-400'
                  }`}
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
                <div className="rounded-xl border border-slate-800 bg-[#08080a] p-3">
                  <div className="text-[11px] text-slate-400">
                    Recovery Factor
                  </div>
                  <div className="tabular-nums mt-1 text-sm font-semibold text-white">
                    {formatRatio(quant.recoveryFactor, 'x')}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-800 bg-[#08080a] p-3">
                  <div className="text-[11px] text-slate-400">
                    Best-Day Concentration
                  </div>
                  <div className="tabular-nums mt-1 text-sm font-semibold text-white">
                    {quant.profitConcentration !== null
                      ? `${Math.round(quant.profitConcentration * 100)}%`
                      : 'â€”'}
                  </div>
                </div>
              </div>

              {/* Overall DD Limit Meter (R-based) */}
              <div className="rounded-xl border border-slate-800 bg-[#08080a] p-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-300">
                    Max Drawdown Utilization (R)
                  </span>
                  <span className="tabular-nums font-semibold text-white">
                    {maxOverallDrawdownR > 0
                      ? `${currentDdAbsR.toFixed(2)}R / ${maxOverallDrawdownR.toFixed(2)}R`
                      : `${quant.maxDrawdownR.toFixed(2)}R (No limit)`}
                  </span>
                </div>
                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-900">
                  <div
                    className={`h-full rounded-full transition-all ${
                      ddRatio >= 100
                        ? 'bg-rose-500'
                        : ddRatio >= 70
                          ? 'bg-amber-400'
                          : 'bg-emerald-400'
                    }`}
                    style={{ width: `${ddRatio}%` }}
                  />
                </div>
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
