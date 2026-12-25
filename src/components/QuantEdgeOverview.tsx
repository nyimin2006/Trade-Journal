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
    if (val === Infinity) return '∞';
    return `${formatFixed(val)}${suffix}`;
  };

  const isStatisticallySignificant =
    quant.pValue !== null && quant.pValue < 0.05 && quant.meanR > 0;

  const edgeStatusLabel =
    quant.closedCount === 0
      ? 'No Closed Trades'
      : isStatisticallySignificant
        ? 'Proven Edge'
        : quant.meanR <= 0
          ? 'No Edge Yet'
          : 'Needs More Trades';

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

      {/* Clean 4-Card Core KPI Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Expectancy &amp; Payoff</span>
            <Award className="h-4 w-4 text-emerald-400" aria-hidden="true" />
          </div>
          <div className="tabular-nums mt-1.5 flex items-baseline gap-2">
            <span
              className={`text-xl font-bold ${
                quant.meanR >= 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {quant.meanR > 0 ? '+' : ''}
              {quant.meanR.toFixed(2)}R
            </span>
            <span className="text-xs text-slate-400">
              {quant.payoffRatio === null
                ? '-'
                : quant.payoffRatio === Infinity
                  ? '∞ : 1'
                  : `${quant.payoffRatio.toFixed(2)} : 1 payoff`}
            </span>
          </div>
          <p className="tabular-nums mt-1 text-[11px] text-slate-400">
            W {quant.fullWinRate.toFixed(1)}% · L {quant.lossRate.toFixed(1)}% ·
            BE {quant.beRate.toFixed(1)}%
          </p>
        </div>

        <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Win % vs. Breakeven</span>
            <Percent className="h-4 w-4 text-amber-400" aria-hidden="true" />
          </div>
          <div className="tabular-nums mt-1.5 text-xl font-bold text-white">
            <span
              className={
                quant.nonBeWinRate === null
                  ? 'text-slate-300'
                  : quant.breakEvenWinRate === null
                    ? quant.nonBeWinRate > 0
                      ? 'text-emerald-400'
                      : 'text-slate-300'
                    : quant.nonBeWinRate >= quant.breakEvenWinRate
                      ? 'text-emerald-400'
                      : 'text-rose-400'
              }
            >
              {quant.nonBeWinRate !== null
                ? `${quant.nonBeWinRate.toFixed(1)}%`
                : '-'}
            </span>{' '}
            <span className="text-sm font-normal text-slate-400">vs</span>{' '}
            <span className="text-base font-semibold text-slate-200">
              {quant.breakEvenWinRate !== null
                ? `${quant.breakEvenWinRate.toFixed(1)}%`
                : '-'}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-slate-400">
            Actual win rate (excl. BE) vs. breakeven threshold
          </p>
        </div>

        <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Profitable Days</span>
            <CalendarCheck className="h-4 w-4 text-sky-400" aria-hidden="true" />
          </div>
          <div className="tabular-nums mt-1.5 text-xl font-bold text-white">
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
              SQN (Last {quant.closedCount > 0 ? quant.sqnSampleSize : 100}t)
              &amp; SQN/t
            </span>
            <ShieldCheck className="h-4 w-4 text-cyan-400" aria-hidden="true" />
          </div>
          <div className="tabular-nums mt-1.5 flex items-baseline gap-2">
            <span className="text-xl font-bold text-white">
              {quant.sqn !== null ? quant.sqn.toFixed(2) : '-'}
            </span>
            <span className="text-sm text-slate-500">/</span>
            <span
              title="SQN-per-Trade (Expectancy / StdDev, Sharpe of R) — aim for > 0.25"
              className={`text-base font-bold ${
                quant.sqnPerTrade === null
                  ? 'text-slate-400'
                  : quant.sqnPerTrade > 0.25
                    ? 'text-emerald-400'
                    : quant.sqnPerTrade > 0
                      ? 'text-amber-300'
                      : 'text-rose-400'
              }`}
            >
              {quant.sqnPerTrade !== null ? quant.sqnPerTrade.toFixed(2) : '-'}
            </span>
            <span
              title="p-value (Student-t test): chance these results happened by pure luck if your true expectancy were 0R. Lower is better; below 0.05 (< 5%) rules out luck."
              className="ml-auto cursor-help text-xs font-semibold text-cyan-300 underline decoration-cyan-400/40 decoration-dotted underline-offset-2"
            >
              {quant.pValue !== null ? `p = ${quant.pValue.toFixed(3)}` : '-'}
            </span>
          </div>
          <p className="mt-1 text-[11px] text-slate-400">
            {edgeStatusLabel} · {quant.sqnLabel} · SQN/t aim &gt; 0.25
          </p>
          <p className="mt-0.5 text-[10px] text-slate-500">
            p = chance results are luck (aim &lt; 0.05)
          </p>
        </div>
      </div>

      {/* Collapsible Advanced Quant Metrics */}
      <details className="group rounded-xl border border-[#222228] bg-[#101013]">
        <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3 text-xs font-semibold text-slate-300 transition hover:text-white">
          <span>Advanced Quant Metrics (Sharpe, VaR, Kelly, Skew, Ulcer)</span>
          <ChevronDown className="h-4 w-4 text-slate-400 transition group-open:rotate-180" />
        </summary>
        <div className="grid grid-cols-1 gap-4 border-t border-[#222228] p-4 sm:grid-cols-2 xl:grid-cols-5">
          <div className="rounded-xl border border-[#222228] bg-[#08080a] p-3.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-slate-400">
              <span>SQN/Trade (Sharpe R) / Sortino</span>
              <TrendingUp className="h-3.5 w-3.5 text-cyan-400" />
            </div>
            <div className="tabular-nums mt-1 text-base font-bold text-white">
              {formatRatio(quant.sharpeRatio)} / {formatRatio(quant.sortinoRatio)}
            </div>
            <p className="tabular-nums mt-0.5 text-[10px] text-slate-400">
              SD {quant.stdDevR.toFixed(2)}R · Downside{' '}
              {quant.downsideDevR.toFixed(2)}R
            </p>
          </div>

          <div className="rounded-xl border border-[#222228] bg-[#08080a] p-3.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-slate-400">
              <span>VaR / CVaR (95%)</span>
              <Gauge className="h-3.5 w-3.5 text-sky-400" />
            </div>
            <div className="tabular-nums mt-1 text-base font-bold text-rose-300">
              {quant.var95R !== null ? `${quant.var95R.toFixed(2)}R` : '-'} /{' '}
              {quant.cvar95R !== null ? `${quant.cvar95R.toFixed(2)}R` : '-'}
            </div>
            <p className="tabular-nums mt-0.5 text-[10px] text-slate-400">
              5th %ile tail vs tail avg (N={quant.closedCount})
            </p>
          </div>

          <div className="rounded-xl border border-[#222228] bg-[#08080a] p-3.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-slate-400">
              <span>Kelly / Half-Kelly %</span>
              <Activity className="h-3.5 w-3.5 text-cyan-400" />
            </div>
            <div className="tabular-nums mt-1 text-base font-bold text-white">
              {quant.kellyPct !== null ? `${quant.kellyPct.toFixed(1)}%` : '-'} /{' '}
              <span className="text-cyan-300">
                {quant.halfKellyPct !== null
                  ? `${quant.halfKellyPct.toFixed(1)}%`
                  : '-'}
              </span>
            </div>
            <p className="mt-0.5 text-[10px] text-slate-400">
              Pros typically risk 0.5% to 2%
            </p>
          </div>

          <div className="rounded-xl border border-[#222228] bg-[#08080a] p-3.5">
            <div className="flex items-center justify-between text-[11px] font-medium text-slate-400">
              <span>Median &amp; Skew</span>
              <BarChart3 className="h-3.5 w-3.5 text-cyan-400" />
            </div>
            <div className="tabular-nums mt-1 text-base font-bold text-white">
              {quant.medianR !== null
                ? `${quant.medianR >= 0 ? '+' : ''}${quant.medianR.toFixed(2)}R`
                : '-'}{' '}
              <span className="text-xs font-normal text-slate-400">
                ({quant.skewness !== null ? quant.skewness.toFixed(2) : '-'})
              </span>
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
              <span>Ulcer &amp; 5-Loss Odds</span>
              <AlertTriangle className="h-3.5 w-3.5 text-rose-400" />
            </div>
            <div className="tabular-nums mt-1 text-base font-bold text-white">
              {quant.ulcerIndexR.toFixed(2)}R /{' '}
              <span className="text-amber-300">
                {quant.fiveLossStreakProb50.toFixed(1)}%
              </span>
            </div>
            <p className="mt-0.5 text-[10px] text-slate-400">
              Avg DD stress &amp; 5-loss odds (50t)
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
                Win/Loss (20), Drawdown (15), Recovery (10), Consistency (15).
              </p>
            </div>
            <div className="tabular-nums flex items-center gap-2 rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-3 py-1.5">
              <span className="text-xs text-cyan-200">
                Edge v{quant.edgeScoreVersion}
              </span>
              <span className="text-lg font-bold text-white">
                {quant.edgeScore !== null ? quant.edgeScore.toFixed(2) : '-'}
                <span className="text-xs font-normal text-slate-400">/100</span>
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 items-center gap-4 md:grid-cols-12">
            <div className="md:col-span-7">
              <ResponsiveContainer width="100%" height={240}>
                <RadarChart data={quant.edgePillars}>
                  <PolarGrid stroke="#1e1e24" />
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
                      backgroundColor: '#101013',
                      border: '1px solid #222228',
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
                  className="rounded-xl border border-[#222228] bg-[#08080a] p-2.5 text-xs"
                >
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-slate-300">
                      {pillar.subject}{' '}
                      <span className="text-[10px] text-slate-500">
                        ({pillar.weight}%)
                      </span>
                    </span>
                    <span className="tabular-nums font-semibold text-white">
                      {pillar.rawLabel} · {pillar.score}
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#18181b]">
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
        <div className="card-sheen flex flex-col justify-between rounded-xl border border-[#222228] bg-[#101013] p-5 xl:col-span-5">
          <div>
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Target className="h-4 w-4 text-emerald-400" />
                <h3 className="text-sm font-semibold text-white">
                  Risk &amp; Expectancy Confidence
                </h3>
              </div>
              <span className="tabular-nums rounded-md border border-[#222228] bg-[#08080a] px-2 py-0.5 text-[11px] font-medium text-cyan-300">
                {quant.totalGrowthR > 0 ? '+' : ''}
                {quant.totalGrowthR.toFixed(2)}R Net
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-xl border border-[#222228] bg-[#08080a] p-3">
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
                <div className="rounded-xl border border-[#222228] bg-[#08080a] p-3">
                  <div className="text-[11px] text-slate-400">
                    Recovery Factor
                  </div>
                  <div className="tabular-nums mt-1 text-sm font-semibold text-white">
                    {formatRatio(quant.recoveryFactor, 'x')}
                  </div>
                </div>
                <div className="rounded-xl border border-[#222228] bg-[#08080a] p-3">
                  <div className="text-[11px] text-slate-400">
                    Best-Day Concentration
                  </div>
                  <div className="tabular-nums mt-1 text-sm font-semibold text-white">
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
                    Max Drawdown Utilization (R)
                  </span>
                  <span className="tabular-nums font-semibold text-white">
                    {maxOverallDrawdownR > 0
                      ? `${currentDdAbsR.toFixed(2)}R / ${maxOverallDrawdownR.toFixed(2)}R`
                      : `${quant.maxDrawdownR.toFixed(2)}R (No limit)`}
                  </span>
                </div>
                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#18181b]">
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
