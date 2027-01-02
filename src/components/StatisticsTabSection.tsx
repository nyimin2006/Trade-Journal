import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Activity, BarChart3, ShieldCheck, Sigma, TrendingUp } from 'lucide-react';
import type { Trade } from '../types/trade';
import {
  computeRDistributionBins,
  computeRollingSqnSeries,
  formatFixed,
  type QuantSummary,
} from '../utils/quantMath';
import { formatSignedR } from '../utils/formatters';
import {
  higherIsBetterTier,
  kpiTextClass,
  pValueTier,
} from '../utils/kpiColors';
import { SubTabSummaryCard } from './analyticsChartHelpers';

interface StatisticsTabSectionProps {
  trades: Trade[];
  quant: QuantSummary;
  riskPct: number;
}

function formatRatio(val: number | null, suffix = ''): string {
  if (val === null) return '-';
  if (val === Infinity) return '∞';
  return `${formatFixed(val)}${suffix}`;
}

export function StatisticsTabSection({
  trades,
  quant,
  riskPct,
}: StatisticsTabSectionProps) {
  const [sqnWindow, setSqnWindow] = useState<20 | 50 | 100>(() =>
    quant.closedCount >= 100 ? 100 : quant.closedCount >= 50 ? 50 : 20,
  );
  const [sqnChartMetric, setSqnChartMetric] = useState<'sqn' | 'sqnPerTrade'>(
    'sqn',
  );

  const rollingSqn = useMemo(
    () => computeRollingSqnSeries(trades, sqnWindow),
    [trades, sqnWindow],
  );
  const rBins = useMemo(
    () => computeRDistributionBins(quant.closedTrades),
    [quant.closedTrades],
  );

  const tDir = quant.tStat ?? quant.meanR;
  const isSignificant =
    quant.pValue !== null && quant.pValue < 0.05 && tDir > 0;
  const isStatisticallyNegative =
    quant.pValue !== null && quant.pValue < 0.05 && tDir < 0;
  const df = Math.max(0, quant.closedCount - 1);

  const sqnPerTradeStatus =
    quant.sqnPerTrade === null
      ? quant.closedCount < 2
        ? 'Need 2+ trades'
        : 'Zero variance'
      : quant.sqnPerTrade >= 0.25
        ? 'Strong (>= 0.25)'
        : quant.sqnPerTrade > 0
          ? 'Developing (0-0.25)'
          : Math.abs(quant.sqnPerTrade) < 1e-9
            ? 'Breakeven (0.00)'
            : 'Negative';

  const sqnTier = higherIsBetterTier(quant.sqn, 2.5, 1.6);
  const sqnPerTradeTier = higherIsBetterTier(quant.sqnPerTrade, 0.25, 0);
  const sharpeTier = higherIsBetterTier(quant.sharpeRatio, 2.0, 0.01);
  const sortinoTier = higherIsBetterTier(quant.sortinoRatio, 1.5, 0.01);
  const tStatTier = higherIsBetterTier(quant.tStat, 2.0, 0.01);
  const pValTier = pValueTier(quant.pValue, tDir);
  const expectancyTier = higherIsBetterTier(
    quant.closedCount > 0 ? quant.meanR : null,
    0.25,
    0,
  );
  const profitFactorTier = higherIsBetterTier(quant.profitFactor, 1.75, 1.0);

  const summaryPoints =
    quant.closedCount === 0
      ? ['Close at least 1 trade to populate statistical distributions and tests.']
      : [
          `Rolling ${quant.sqnSampleSize}-trade SQN is ${quant.sqn !== null ? quant.sqn.toFixed(2) : '-'} (${quant.sqnLabel}); SQN-per-Trade is ${quant.sqnPerTrade !== null ? quant.sqnPerTrade.toFixed(2) : '-'} (aim > 0.25); Annual Sharpe (Fed Funds ${quant.riskFreeRatePct.toFixed(2)}%) is ${formatRatio(quant.sharpeRatio)}.`,
          quant.pValue !== null
            ? `Student-t test (t = ${quant.tStat?.toFixed(2) ?? '-'}, df = ${df}) gives p = ${quant.pValue.toFixed(4)} — ${isSignificant ? 'statistically significant positive edge (two-sided p < 0.05, < 2.5% one-sided luck risk).' : isStatisticallyNegative ? 'statistically significant negative edge (p < 0.05).' : 'not yet below two-sided p < 0.05.'}`
            : 'Log at least 2 closed trades with non-zero variance for Student-t hypothesis testing.',
          `Expectancy is ${formatSignedR(quant.meanR)} per trade (median ${quant.medianR !== null ? formatSignedR(quant.medianR) : '-'}, SD ${quant.stdDevR.toFixed(2)}R); 95% tail CVaR is ${quant.cvar95R !== null ? `${quant.cvar95R.toFixed(2)}R` : '-'}.`,
        ];

  return (
    <div className="space-y-5">
      {/* Row 1: 8-Card Statistical Edge Strip (2 balanced rows of 4) */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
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
            &radic;N &times; (Expectancy / StdDev) over latest 100 trades
          </p>
        </div>

        <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>SQN-per-Trade</span>
            <TrendingUp className={`h-4 w-4 ${kpiTextClass(sqnPerTradeTier)}`} aria-hidden="true" />
          </div>
          <div className="tabular-nums mt-1.5 flex items-baseline gap-2">
            <span
              className={`text-xl font-bold ${kpiTextClass(
                sqnPerTradeTier,
              )}`}
            >
              {quant.sqnPerTrade !== null ? quant.sqnPerTrade.toFixed(2) : '-'}
            </span>
            <span className={`rounded bg-[#18181b] px-2 py-0.5 text-[11px] font-medium ${kpiTextClass(sqnPerTradeTier)}`}>{sqnPerTradeStatus}</span>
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
              : 'Need 2+ trading days'}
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
            <span>Student-t Statistic</span>
            <Sigma className={`h-4 w-4 ${kpiTextClass(tStatTier)}`} aria-hidden="true" />
          </div>
          <div
            className={`tabular-nums mt-1.5 text-xl font-bold ${kpiTextClass(
              tStatTier,
            )}`}
          >
            {quant.tStat !== null ? `t = ${quant.tStat.toFixed(2)}` : '-'}
          </div>
          <p className="tabular-nums mt-1 text-[11px] text-slate-400">
            df = {df} · Expectancy &divide; Standard Error
          </p>
        </div>

        <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>p-Value (Edge Proof)</span>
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
            {isSignificant
              ? 'p < 0.05: < 2.5% luck risk (real edge)'
              : isStatisticallyNegative
                ? 'p < 0.05: statistically negative edge'
                : 'Two-sided p (aim < 0.05 with +R)'}
          </p>
        </div>

        <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Expectancy &amp; 95% CI</span>
            <Activity className={`h-4 w-4 ${kpiTextClass(expectancyTier)}`} aria-hidden="true" />
          </div>
          <div
            className={`tabular-nums mt-1.5 text-xl font-bold ${kpiTextClass(
              expectancyTier,
            )}`}
          >
            {quant.closedCount > 0 ? formatSignedR(quant.meanR) : '-'}
          </div>
          <p className="tabular-nums mt-1 text-[11px] text-slate-400">
            {quant.expectancyCiLowR !== null && quant.expectancyCiHighR !== null
              ? `95% CI [${formatSignedR(quant.expectancyCiLowR)}, ${formatSignedR(quant.expectancyCiHighR)}]`
              : `SD ${quant.stdDevR.toFixed(2)}R · SE ${quant.stdErrorR.toFixed(2)}R`}
          </p>
        </div>

        <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Profit Factor</span>
            <BarChart3 className={`h-4 w-4 ${kpiTextClass(profitFactorTier)}`} aria-hidden="true" />
          </div>
          <div
            className={`tabular-nums mt-1.5 text-xl font-bold ${kpiTextClass(
              profitFactorTier,
            )}`}
          >
            {formatRatio(quant.profitFactor)}
          </div>
          <p className="tabular-nums mt-1 text-[11px] text-slate-400">
            +{formatFixed(quant.grossProfitR)}R &divide;{' '}
            {quant.grossLossAbsR > 0 ? '-' : ''}
            {formatFixed(quant.grossLossAbsR)}R
          </p>
        </div>
      </div>

      {/* Row 2: Rolling SQN Monitor + R-Multiple Distribution */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <div className="card-sheen min-w-0 overflow-hidden rounded-xl border border-[#222228] bg-[#101013] p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-white">
                Rolling {sqnWindow}-Trade{' '}
                {sqnChartMetric === 'sqn' ? 'SQN' : 'SQN-per-Trade'} Monitor
              </h3>
              <p className="text-[11px] text-slate-400">
                {sqnChartMetric === 'sqn'
                  ? 'Tracks regime stability (1.6 = tradeable, 3.0 = excellent)'
                  : 'Pure return-to-volatility efficiency (aim > 0.25)'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <div
                role="group"
                aria-label="Rolling SQN trade window"
                className="inline-flex rounded-lg border border-slate-800 bg-[#08080a] p-0.5 text-[11px]"
              >
                {([20, 50, 100] as const).map((win) => (
                  <button
                    key={win}
                    type="button"
                    aria-pressed={sqnWindow === win}
                    onClick={() => setSqnWindow(win)}
                    className={`rounded-md px-2 py-1 font-medium transition ${
                      sqnWindow === win
                        ? 'bg-cyan-500/20 text-cyan-300'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {win}T
                  </button>
                ))}
              </div>
              <div
                role="group"
                aria-label="Rolling SQN chart metric"
                className="inline-flex rounded-lg border border-slate-800 bg-[#08080a] p-0.5 text-[11px]"
              >
                <button
                  type="button"
                  aria-pressed={sqnChartMetric === 'sqn'}
                  onClick={() => setSqnChartMetric('sqn')}
                  className={`rounded-md px-2 py-1 font-medium transition ${
                    sqnChartMetric === 'sqn'
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  SQN
                </button>
                <button
                  type="button"
                  aria-label="SQN per trade"
                  aria-pressed={sqnChartMetric === 'sqnPerTrade'}
                  onClick={() => setSqnChartMetric('sqnPerTrade')}
                  className={`rounded-md px-2 py-1 font-medium transition ${
                    sqnChartMetric === 'sqnPerTrade'
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  SQN/t
                </button>
              </div>
            </div>
          </div>

          {(() => {
            const hasRollingSqnData = rollingSqn.points.some(
              (pt) => pt[sqnChartMetric] !== null,
            );
            if (rollingSqn.points.length === 0) {
              return (
                <div className="flex h-[260px] items-center justify-center rounded-xl border border-dashed border-slate-800 px-4 text-center text-xs text-slate-400">
                  Log at least {sqnWindow} closed trades to plot the {sqnWindow}
                  -trade rolling SQN monitor (currently {quant.closedCount} closed).
                </div>
              );
            }
            if (!hasRollingSqnData) {
              return (
                <div className="flex h-[260px] items-center justify-center rounded-xl border border-dashed border-slate-800 px-4 text-center text-xs text-slate-400">
                  All rolling {sqnWindow}-trade windows have zero variance (identical R-multiples), so{' '}
                  {sqnChartMetric === 'sqn' ? 'SQN' : 'SQN-per-Trade'} is undefined.
                </div>
              );
            }
            return (
              <ResponsiveContainer width="100%" height={260}>
              <LineChart data={rollingSqn.points}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e1e24" />
                <XAxis dataKey="index" stroke="#686760" fontSize={11} />
                <YAxis stroke="#686760" fontSize={11} />
                <ReferenceLine y={0} stroke="#475569" strokeDasharray="3 3" />
                {sqnChartMetric === 'sqn' ? (
                  <>
                    <ReferenceLine
                      y={1.6}
                      stroke="#eab308"
                      strokeDasharray="4 4"
                    />
                    <ReferenceLine
                      y={3.0}
                      stroke="#10b981"
                      strokeDasharray="4 4"
                    />
                  </>
                ) : (
                  <ReferenceLine
                    y={0.25}
                    stroke="#10b981"
                    strokeDasharray="4 4"
                  />
                )}
                <Tooltip
                  content={({ active, payload }) => {
                    if (!active || !payload || payload.length === 0) return null;
                    const pt = payload[0]?.payload as
                      | {
                          index?: number;
                          date?: string;
                          pair?: string;
                          sqn?: number | null;
                          sqnPerTrade?: number | null;
                          expectancyR?: number;
                        }
                      | undefined;
                    if (!pt) return null;
                    return (
                      <div className="rounded-xl border border-slate-700/80 bg-[#101013] px-3 py-2 text-xs text-slate-200 shadow-2xl">
                        <div className="mb-1 font-semibold text-white">
                          #{pt.index} · {pt.pair}
                          {pt.date ? ` (${pt.date})` : ''}
                        </div>
                        <div className="space-y-0.5 tabular-nums">
                          <div>
                            Rolling SQN:{' '}
                            <strong className="text-cyan-300">
                              {pt.sqn !== null && pt.sqn !== undefined
                                ? pt.sqn.toFixed(2)
                                : '-'}
                            </strong>
                          </div>
                          <div>
                            SQN/Trade:{' '}
                            <strong className="text-emerald-300">
                              {pt.sqnPerTrade !== null &&
                              pt.sqnPerTrade !== undefined
                                ? pt.sqnPerTrade.toFixed(2)
                                : '-'}
                            </strong>
                          </div>
                          <div>
                            Expectancy:{' '}
                            <strong className="text-white">
                              {formatSignedR(pt.expectancyR ?? 0)}
                            </strong>
                          </div>
                        </div>
                      </div>
                    );
                  }}
                />
                <Line
                  type="monotone"
                  dataKey={sqnChartMetric}
                  name={sqnChartMetric === 'sqn' ? 'Rolling SQN' : 'SQN/Trade'}
                  stroke={sqnChartMetric === 'sqn' ? '#06b6d4' : '#10b981'}
                  strokeWidth={2}
                  dot={rollingSqn.points.length <= 2}
                  connectNulls={false}
                />
              </LineChart>
            </ResponsiveContainer>
            );
          })()}
        </div>

        <div className="card-sheen min-w-0 overflow-hidden rounded-xl border border-[#222228] bg-[#101013] p-5">
          <div className="mb-4 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-white">
                R-Multiple Return Distribution
              </h3>
              <p className="text-[11px] text-slate-400">
                Frequency of closed trade outcomes (Mean{' '}
                {formatSignedR(quant.meanR)} · Median{' '}
                {quant.medianR !== null ? formatSignedR(quant.medianR) : '-'})
              </p>
            </div>
            <BarChart3 className="h-4 w-4 text-cyan-400" aria-hidden="true" />
          </div>

          {rBins.length === 0 ? (
            <div className="flex h-[260px] items-center justify-center rounded-xl border border-dashed border-slate-800 text-xs text-slate-400">
              Close at least 1 trade to view the R-multiple distribution.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={rBins}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e1e24" />
                <XAxis dataKey="label" stroke="#686760" fontSize={11} />
                <YAxis
                  allowDecimals={false}
                  stroke="#686760"
                  fontSize={11}
                />
                <Tooltip
                  content={({ active, payload }) => {
                    if (!active || !payload || payload.length === 0) return null;
                    const bin = payload[0]?.payload as
                      | {
                          label?: string;
                          count?: number;
                          pct?: number;
                          fill?: string;
                        }
                      | undefined;
                    if (!bin) return null;
                    return (
                      <div className="rounded-xl border border-slate-700/80 bg-[#101013] px-3 py-2 text-xs text-slate-200 shadow-2xl">
                        <div className="flex items-center gap-2 font-semibold text-white">
                          <span
                            className="inline-block h-2.5 w-2.5 rounded-sm"
                            style={{ backgroundColor: bin.fill ?? '#06b6d4' }}
                          />
                          <span>{bin.label}</span>
                        </div>
                        <div className="mt-1 tabular-nums text-slate-300">
                          <strong className="text-white">{bin.count}</strong>{' '}
                          trade{bin.count === 1 ? '' : 's'} ({bin.pct}%)
                        </div>
                      </div>
                    );
                  }}
                />
                <Bar
                  dataKey="count"
                  name="Trades"
                  radius={[6, 6, 0, 0]}
                  maxBarSize={72}
                >
                  {rBins.map((entry) => (
                    <Cell key={entry.label} fill={entry.fill} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      {/* Row 3: Statistical Reference Tables */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-5">
          <h3 className="mb-3 text-sm font-semibold text-white">
            Distribution &amp; Shape
          </h3>
          <dl className="tabular-nums space-y-2 text-xs">
            {[
              [
                'Closed Trades',
                `${quant.closedCount} (${quant.winCount}W / ${quant.beCount}BE / ${quant.lossCount}L)`,
              ],
              [
                'Mean (Expectancy)',
                `${formatSignedR(quant.meanR)} (${quant.meanPct > 0 ? '+' : ''}${quant.meanPct.toFixed(2)}%)`,
              ],
              [
                'Median Trade',
                quant.medianR !== null ? formatSignedR(quant.medianR) : '-',
              ],
              ['Sample Std Dev (N-1)', `${quant.stdDevR.toFixed(2)}R`],
              ['Standard Error (SE)', `${quant.stdErrorR.toFixed(2)}R`],
              [
                'Best / Worst Trade',
                `${quant.bestTradeR !== null ? formatSignedR(quant.bestTradeR) : '-'} / ${quant.worstTradeR !== null ? formatSignedR(quant.worstTradeR) : '-'}`,
              ],
              [
                'Skewness (G1)',
                quant.skewness !== null ? quant.skewness.toFixed(2) : '-',
              ],
              [
                'Excess Kurtosis (G2)',
                quant.kurtosis !== null ? quant.kurtosis.toFixed(2) : '-',
              ],
            ].map(([label, val]) => (
              <div
                key={label}
                className="flex items-center justify-between gap-3 border-b border-[#222228] pb-1.5 last:border-b-0 last:pb-0"
              >
                <dt className="text-slate-400">{label}</dt>
                <dd className="font-semibold text-white">{val}</dd>
              </div>
            ))}
          </dl>
        </div>

        <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-5">
          <h3 className="mb-3 text-sm font-semibold text-white">
            Risk, Tail &amp; Streaks
          </h3>
          <dl className="tabular-nums space-y-2 text-xs">
            {[
              [
                'VaR (95%)',
                quant.var95R !== null ? `${quant.var95R.toFixed(2)}R` : '-',
              ],
              [
                'CVaR / Expected Shortfall',
                quant.cvar95R !== null ? `${quant.cvar95R.toFixed(2)}R` : '-',
              ],
              [
                'Max Drawdown (R)',
                `${quant.maxDrawdownR.toFixed(2)}R (${quant.maxDrawdownPctFixed.toFixed(2)}% fixed)`,
              ],
              [
                'Max Compound DD',
                `${quant.maxDrawdownPctCompound.toFixed(2)}% (@ ${riskPct}%/t)`,
              ],
              ['Current Drawdown', `${quant.currentDrawdownR.toFixed(2)}R`],
              ['Ulcer Index (RMS DD)', `${quant.ulcerIndexR.toFixed(2)}R`],
              [
                'Max Win / Loss Streak',
                `${quant.maxWinStreak}W / ${quant.maxLossStreak}L (${quant.currentStreak.type === 'None' ? 'None' : `${quant.currentStreak.count}${quant.currentStreak.type}`})`,
              ],
              [
                '5-Loss Streak (Next 50t)',
                `${quant.fiveLossStreakProb50.toFixed(1)}%`,
              ],
            ].map(([label, val]) => (
              <div
                key={label}
                className="flex items-center justify-between gap-3 border-b border-[#222228] pb-1.5 last:border-b-0 last:pb-0"
              >
                <dt className="text-slate-400">{label}</dt>
                <dd className="font-semibold text-white">{val}</dd>
              </div>
            ))}
          </dl>
        </div>

        <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-5">
          <h3 className="mb-3 text-sm font-semibold text-white">
            Sizing &amp; Efficiency Ratios
          </h3>
          <dl className="tabular-nums space-y-2 text-xs">
            {[
              [
                `Rolling ${quant.closedCount > 0 ? quant.sqnSampleSize : 100}t SQN`,
                quant.sqn !== null ? `${quant.sqn.toFixed(2)} (${quant.sqnLabel})` : '-',
              ],
              [
                'SQN-per-Trade',
                quant.sqnPerTrade !== null ? quant.sqnPerTrade.toFixed(2) : '-',
              ],
              [
                `Annual Sharpe (Fed Funds ${quant.riskFreeRatePct.toFixed(2)}%)`,
                formatRatio(quant.sharpeRatio),
              ],
              [
                'Sortino Ratio (MAR=0)',
                `${formatRatio(quant.sortinoRatio)} (DD ${quant.downsideDevR.toFixed(2)}R)`,
              ],
              ['Profit Factor', formatRatio(quant.profitFactor)],
              [
                'Payoff Ratio',
                quant.payoffRatio === null
                  ? '-'
                  : quant.payoffRatio === Infinity
                    ? '∞ : 1'
                    : `${quant.payoffRatio.toFixed(2)} : 1`,
              ],
              [
                'Win % (Excl. BE) vs Realized Breakeven',
                `${quant.nonBeWinRate !== null ? `${quant.nonBeWinRate.toFixed(1)}%` : '-'} vs ${quant.breakEvenWinRate !== null ? `${quant.breakEvenWinRate.toFixed(1)}%` : '-'}`,
              ],
              ['Recovery Factor', formatRatio(quant.recoveryFactor, 'x')],
              [
                'Kelly / Half-Kelly (1R)',
                `${quant.kellyPct !== null ? `${quant.kellyPct.toFixed(1)}%` : '-'} / ${quant.halfKellyPct !== null ? `${quant.halfKellyPct.toFixed(1)}%` : '-'}`,
              ],
            ].map(([label, val]) => (
              <div
                key={label}
                className="flex items-center justify-between gap-3 border-b border-[#222228] pb-1.5 last:border-b-0 last:pb-0"
              >
                <dt className="text-slate-400">{label}</dt>
                <dd className="font-semibold text-white">{val}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>

      <SubTabSummaryCard
        title="Quick Takeaway: Statistics"
        points={summaryPoints}
      />
    </div>
  );
}
