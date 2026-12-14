import { useMemo, useState } from 'react';
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from 'recharts';
import type { Trade } from '../types/trade';
import {
  computeDisciplineWhatIfSeries,
  computeMaeMfeAnalytics,
  computeModeComparison,
  computeRollingEdgeSeries,
  formatFixed,
} from '../utils/quantMath';

interface EdgeLabSectionProps {
  trades: Trade[];
  allTrades: Trade[];
  allFilteredTrades?: Trade[];
  riskPercentPerTrade: number;
  closedCount: number;
}

interface TooltipEntry {
  name?: string;
  dataKey?: string;
  value?: unknown;
  color?: string;
  payload?: Record<string, unknown>;
}

function LabTooltip({
  active,
  payload,
  label,
}: {
  active?: boolean;
  payload?: TooltipEntry[];
  label?: string | number;
}) {
  if (!active || !payload || payload.length === 0) return null;
  const firstPayload = payload[0]?.payload;
  const header =
    typeof firstPayload?.pair === 'string' && firstPayload.pair
      ? `${firstPayload.pair}${typeof firstPayload.date === 'string' ? ` Â· ${firstPayload.date}` : ''}`
      : `Trade #${label ?? ''}`;

  return (
    <div className="rounded-xl border border-slate-700/80 bg-[#101013] px-3 py-2 text-xs text-slate-200 shadow-2xl">
      <div className="mb-1 font-semibold text-white">{header}</div>
      <div className="space-y-0.5 tabular-nums">
        {payload.map((entry, idx) => {
          const val = Number(entry.value);
          const strVal = Number.isFinite(val)
            ? `${val.toFixed(2)}${String(entry.name ?? '').includes('%') ? '%' : 'R'}`
            : String(entry.value ?? '0');
          return (
            <div
              key={`${entry.name ?? idx}-${idx}`}
              className="flex items-center justify-between gap-4"
            >
              <span className="flex items-center gap-1.5 text-slate-300">
                <span
                  className="inline-block h-2 w-2 rounded-sm"
                  style={{ backgroundColor: entry.color ?? '#06b6d4' }}
                />
                <span>{entry.name}</span>
              </span>
              <span className="font-semibold text-white">{strVal}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function EdgeLabSection({
  trades,
  allTrades,
  allFilteredTrades,
  riskPercentPerTrade,
  closedCount,
}: EdgeLabSectionProps) {
  const [rollingEdgeWindow, setRollingEdgeWindow] = useState<10 | 20 | 50>(20);
  const [gapScope, setGapScope] = useState<'all_time' | 'filtered'>('all_time');

  const rollingEdge = useMemo(
    () => computeRollingEdgeSeries(trades, rollingEdgeWindow),
    [trades, rollingEdgeWindow],
  );

  const whatIfDiscipline = useMemo(
    () => computeDisciplineWhatIfSeries(trades),
    [trades],
  );

  const maeMfe = useMemo(() => computeMaeMfeAnalytics(trades), [trades]);

  const modeComparison = useMemo(() => {
    const source =
      gapScope === 'filtered' && allFilteredTrades ? allFilteredTrades : allTrades;
    return computeModeComparison(source, riskPercentPerTrade);
  }, [gapScope, allFilteredTrades, allTrades, riskPercentPerTrade]);

  const { maeScatterCount, winningMaePoints, losingMaePoints } = useMemo(() => {
    const withMae = maeMfe.points.filter((p) => p.maeR !== null);
    return {
      maeScatterCount: withMae.length,
      winningMaePoints: withMae.filter((p) => p.isWin),
      losingMaePoints: withMae.filter((p) => !p.isWin),
    };
  }, [maeMfe.points]);

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* 1. Rolling Edge Drift (10 / 20 / 50-Trade Window) */}
        <div className="card-sheen min-w-0 overflow-hidden rounded-xl border border-[#222228] bg-[#101013] p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-white">
                Rolling Edge Drift ({rollingEdgeWindow}-Trade Window)
              </h3>
              <p className="text-[11px] text-slate-400">
                Tracks edge stability across Expectancy (R) &amp; Win Rate (%)
              </p>
            </div>
            <div className="inline-flex rounded-lg border border-slate-800 bg-[#08080a] p-0.5 text-[11px]">
              {([10, 20, 50] as const).map((win) => (
                <button
                  key={win}
                  type="button"
                  aria-pressed={rollingEdgeWindow === win}
                  onClick={() => setRollingEdgeWindow(win)}
                  className={`rounded-md px-2.5 py-1 font-medium transition ${
                    rollingEdgeWindow === win
                      ? 'bg-cyan-500/20 text-cyan-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {win}T
                </button>
              ))}
            </div>
          </div>

          {rollingEdge.points.length === 0 ? (
            <div className="flex h-[260px] items-center justify-center rounded-xl border border-dashed border-slate-800 px-4 text-center text-xs text-slate-400">
              Log at least {rollingEdgeWindow} closed trades to view{' '}
              {rollingEdgeWindow}-trade rolling edge drift (currently {closedCount}{' '}
              closed).
            </div>
          ) : (
            <ResponsiveContainer width="100%" height={260}>
              <LineChart data={rollingEdge.points}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e1e24" />
                <XAxis dataKey="index" stroke="#686760" fontSize={11} />
                <YAxis
                  yAxisId="left"
                  domain={[0, 100]}
                  stroke="#10b981"
                  fontSize={11}
                  tickFormatter={(v: number) => `${v}%`}
                />
                <YAxis
                  yAxisId="right"
                  orientation="right"
                  stroke="#06b6d4"
                  fontSize={11}
                />
                <Tooltip shared={true} content={<LabTooltip />} />
                <Legend wrapperStyle={{ fontSize: '11px' }} />
                <Line
                  yAxisId="right"
                  type="monotone"
                  dataKey="expectancyR"
                  name="Rolling Expectancy (R)"
                  stroke="#06b6d4"
                  strokeWidth={2}
                  dot={rollingEdge.points.length <= 2}
                />
                <Line
                  yAxisId="left"
                  type="monotone"
                  dataKey="winRatePct"
                  name="Rolling Win Rate (%)"
                  stroke="#10b981"
                  strokeWidth={2}
                  dot={rollingEdge.points.length <= 2}
                />
              </LineChart>
            </ResponsiveContainer>
          )}
        </div>

        {/* 2. R:R Mode vs Live Accounts Execution Gap (Explicit Scope Toggle) */}
        <div className="card-sheen min-w-0 overflow-hidden rounded-xl border border-[#222228] bg-[#101013] p-5">
          <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-white">
                R:R Mode vs. Live Accounts Execution Gap
              </h3>
              <p className="text-[11px] text-slate-400">
                {gapScope === 'all_time' ? 'All-time scope' : 'Current global filters'}:
                model ({modeComparison.rr.closedCount} closed) vs. live (
                {modeComparison.live.closedCount} closed)
              </p>
            </div>
            {allFilteredTrades && (
              <div className="inline-flex rounded-lg border border-slate-800 bg-[#08080a] p-0.5 text-[11px]">
                <button
                  type="button"
                  aria-pressed={gapScope === 'all_time'}
                  onClick={() => setGapScope('all_time')}
                  className={`rounded-md px-2 py-1 font-medium transition ${
                    gapScope === 'all_time'
                      ? 'bg-cyan-500/20 text-cyan-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  All-Time
                </button>
                <button
                  type="button"
                  aria-pressed={gapScope === 'filtered'}
                  onClick={() => setGapScope('filtered')}
                  className={`rounded-md px-2 py-1 font-medium transition ${
                    gapScope === 'filtered'
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Filtered
                </button>
              </div>
            )}
          </div>

          {modeComparison.rr.closedCount === 0 ||
          modeComparison.live.closedCount === 0 ? (
            <div className="flex h-[260px] items-center justify-center rounded-xl border border-dashed border-slate-800 px-4 text-center text-xs text-slate-400">
              Log closed trades in both R:R Mode and Live Accounts to measure
              execution slippage between model and live performance.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="tabular-nums w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-400">
                    <th className="py-2 text-left">Metric</th>
                    <th className="py-2 text-right text-cyan-300">R:R Mode</th>
                    <th className="py-2 text-right text-emerald-300">
                      Live Accounts
                    </th>
                    <th className="py-2 text-right">Live &minus; Model</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  <tr>
                    <td className="py-2 text-slate-300">Closed Trades</td>
                    <td className="py-2 text-right font-medium text-white">
                      {modeComparison.rr.closedCount}
                    </td>
                    <td className="py-2 text-right font-medium text-white">
                      {modeComparison.live.closedCount}
                    </td>
                    <td className="py-2 text-right text-slate-400">
                      {modeComparison.live.closedCount -
                        modeComparison.rr.closedCount >
                      0
                        ? '+'
                        : ''}
                      {modeComparison.live.closedCount -
                        modeComparison.rr.closedCount}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 text-slate-300">Win Rate</td>
                    <td className="py-2 text-right font-medium text-white">
                      {modeComparison.rr.fullWinRate.toFixed(1)}%
                    </td>
                    <td className="py-2 text-right font-medium text-white">
                      {modeComparison.live.fullWinRate.toFixed(1)}%
                    </td>
                    <td
                      className={`py-2 text-right font-semibold ${
                        modeComparison.winRateDelta >= 0
                          ? 'text-emerald-400'
                          : 'text-rose-400'
                      }`}
                    >
                      {modeComparison.winRateDelta > 0 ? '+' : ''}
                      {formatFixed(modeComparison.winRateDelta, 1)}%
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 text-slate-300">Expectancy (R)</td>
                    <td className="py-2 text-right font-medium text-white">
                      {modeComparison.rr.meanR > 0 ? '+' : ''}
                      {modeComparison.rr.meanR}R
                    </td>
                    <td className="py-2 text-right font-medium text-white">
                      {modeComparison.live.meanR > 0 ? '+' : ''}
                      {modeComparison.live.meanR}R
                    </td>
                    <td
                      className={`py-2 text-right font-semibold ${
                        modeComparison.expectancyDeltaR >= 0
                          ? 'text-emerald-400'
                          : 'text-rose-400'
                      }`}
                    >
                      {modeComparison.expectancyDeltaR > 0 ? '+' : ''}
                      {modeComparison.expectancyDeltaR}R
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 text-slate-300">Profit Factor</td>
                    <td className="py-2 text-right font-medium text-white">
                      {modeComparison.rr.profitFactor === null
                        ? 'â€”'
                        : modeComparison.rr.profitFactor === Infinity
                          ? 'âˆž'
                          : modeComparison.rr.profitFactor.toFixed(2)}
                    </td>
                    <td className="py-2 text-right font-medium text-white">
                      {modeComparison.live.profitFactor === null
                        ? 'â€”'
                        : modeComparison.live.profitFactor === Infinity
                          ? 'âˆž'
                          : modeComparison.live.profitFactor.toFixed(2)}
                    </td>
                    <td
                      className={`py-2 text-right font-semibold ${
                        modeComparison.profitFactorDelta === null ||
                        !Number.isFinite(modeComparison.profitFactorDelta)
                          ? 'text-slate-400'
                          : modeComparison.profitFactorDelta >= 0
                            ? 'text-emerald-400'
                            : 'text-rose-400'
                      }`}
                    >
                      {modeComparison.profitFactorDelta === null ||
                      !Number.isFinite(modeComparison.profitFactorDelta)
                        ? 'â€”'
                        : `${modeComparison.profitFactorDelta > 0 ? '+' : ''}${modeComparison.profitFactorDelta.toFixed(2)}`}
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 text-slate-300">Max Drawdown (R)</td>
                    <td className="py-2 text-right font-medium text-rose-300">
                      {modeComparison.rr.maxDrawdownR}R
                    </td>
                    <td className="py-2 text-right font-medium text-rose-300">
                      {modeComparison.live.maxDrawdownR}R
                    </td>
                    <td
                      className={`py-2 text-right font-semibold ${
                        modeComparison.maxDrawdownDeltaR >= 0
                          ? 'text-emerald-400'
                          : 'text-rose-400'
                      }`}
                    >
                      {modeComparison.maxDrawdownDeltaR > 0 ? '+' : ''}
                      {modeComparison.maxDrawdownDeltaR}R
                    </td>
                  </tr>
                  <tr>
                    <td className="py-2 text-slate-300">Rule Adherence</td>
                    <td className="py-2 text-right font-medium text-white">
                      {modeComparison.rr.rulesFollowedRate.toFixed(1)}%
                    </td>
                    <td className="py-2 text-right font-medium text-white">
                      {modeComparison.live.rulesFollowedRate.toFixed(1)}%
                    </td>
                    <td
                      className={`py-2 text-right font-semibold ${
                        modeComparison.rulesFollowedDeltaPct >= 0
                          ? 'text-emerald-400'
                          : 'text-rose-400'
                      }`}
                    >
                      {modeComparison.rulesFollowedDeltaPct > 0 ? '+' : ''}
                      {formatFixed(modeComparison.rulesFollowedDeltaPct, 1)}%
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* 3. MFE / MAE Excursion Analysis (R) */}
      <div className="card-sheen min-w-0 overflow-hidden rounded-xl border border-[#222228] bg-[#101013] p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-white">
              MFE / MAE Excursion Analysis (R)
            </h3>
            <p className="text-[11px] text-slate-400">
              Evaluates stop placement via winner drawdown (MAE) and profit
              capture via peak open profit (MFE)
            </p>
          </div>
          <span className="rounded-md border border-slate-700 bg-[#08080a] px-2.5 py-1 text-[11px] text-slate-300">
            {maeMfe.sampleCount} trade{maeMfe.sampleCount === 1 ? '' : 's'} with
            MAE/MFE
          </span>
        </div>

        <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-xl border border-slate-800 bg-[#08080a] p-3">
            <div className="text-[11px] text-slate-400">Avg Winner MAE</div>
            <div className="tabular-nums mt-1 text-base font-bold text-rose-300">
              {maeMfe.avgWinnerMaeR !== null
                ? `${maeMfe.avgWinnerMaeR}R`
                : 'â€”'}
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-[#08080a] p-3">
            <div className="text-[11px] text-slate-400">
              80% Winner Stop Threshold
            </div>
            <div className="tabular-nums mt-1 text-base font-bold text-cyan-300">
              {maeMfe.p80WinnerMaeR !== null
                ? `${maeMfe.p80WinnerMaeR}R`
                : 'â€”'}
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-[#08080a] p-3">
            <div className="text-[11px] text-slate-400">Avg Winner MFE</div>
            <div className="tabular-nums mt-1 text-base font-bold text-emerald-400">
              {maeMfe.avgWinnerMfeR !== null
                ? `+${maeMfe.avgWinnerMfeR}R`
                : 'â€”'}
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-[#08080a] p-3">
            <div className="text-[11px] text-slate-400">MFE Capture / Left</div>
            <div className="tabular-nums mt-1 text-sm font-bold text-white">
              {maeMfe.avgCaptureRatioPct !== null
                ? `${maeMfe.avgCaptureRatioPct}% Â· ${maeMfe.avgLeftOnTableR ?? 0}R`
                : 'â€”'}
            </div>
          </div>
        </div>

        {maeScatterCount === 0 ? (
          <div className="flex h-48 items-center justify-center rounded-xl border border-dashed border-slate-800 px-4 text-center text-xs text-slate-400">
            {maeMfe.sampleCount > 0
              ? 'Add optional MAE (R) values to plot the stop-heat vs. realized R scatter chart (MFE metrics above are computed from your MFE inputs).'
              : 'Add optional MAE (R) and MFE (R) values in Edit Trade to plot stop-heat vs. realized R outcomes.'}
          </div>
        ) : (
          <ResponsiveContainer width="100%" height={260}>
            <ScatterChart margin={{ top: 10, right: 20, bottom: 10, left: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e1e24" />
              <XAxis
                type="number"
                dataKey="maeR"
                name="MAE (R)"
                stroke="#686760"
                fontSize={11}
                tickFormatter={(v: number) => `${v}R`}
              />
              <YAxis
                type="number"
                dataKey="actualGrowthR"
                name="Realized R"
                stroke="#686760"
                fontSize={11}
                tickFormatter={(v: number) => `${v}R`}
              />
              <ZAxis range={[60, 60]} />
              <ReferenceLine y={0} stroke="#475569" strokeDasharray="3 3" />
              <Tooltip
                cursor={{ strokeDasharray: '3 3' }}
                content={<LabTooltip />}
              />
              <Legend wrapperStyle={{ fontSize: '11px' }} />
              <Scatter
                name="Winning Trades"
                data={winningMaePoints}
                fill="#10b981"
              />
              <Scatter
                name="Losses / BE"
                data={losingMaePoints}
                fill="#f43f5e"
              />
            </ScatterChart>
          </ResponsiveContainer>
        )}
      </div>

      {/* 4. Cost of Mistakes â€” What-If Discipline Curve */}
      <div className="card-sheen min-w-0 overflow-hidden rounded-xl border border-[#222228] bg-[#101013] p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-white">
              Cost of Mistakes &mdash; &ldquo;What-If Discipline Curve&rdquo; (R)
            </h3>
            <p className="text-[11px] text-slate-400">
              Overlays your actual R curve against rule-followed trades and A+/A
              rule-followed setups
            </p>
          </div>
          <div className="tabular-nums flex flex-wrap gap-2 text-xs">
            <span className="rounded-lg border border-slate-800 bg-[#08080a] px-2.5 py-1 text-slate-300">
              Actual Net:{' '}
              <strong
                className={
                  whatIfDiscipline.actualTotalR >= 0
                    ? 'text-emerald-400'
                    : 'text-rose-400'
                }
              >
                {whatIfDiscipline.actualTotalR > 0 ? '+' : ''}
                {whatIfDiscipline.actualTotalR}R
              </strong>
            </span>
            <span className="rounded-lg border border-slate-800 bg-[#08080a] px-2.5 py-1 text-slate-300">
              Rule-Followed:{' '}
              <strong className="text-cyan-300">
                {whatIfDiscipline.ruleFollowedTotalR > 0 ? '+' : ''}
                {whatIfDiscipline.ruleFollowedTotalR}R
              </strong>
            </span>
            <span className="rounded-lg border border-slate-800 bg-[#08080a] px-2.5 py-1 text-slate-300">
              Rule-Break Impact:{' '}
              <strong
                className={
                  whatIfDiscipline.ruleBreakCostR > 0
                    ? 'text-rose-400'
                    : whatIfDiscipline.ruleBreakCostR < 0
                      ? 'text-amber-300'
                      : 'text-emerald-400'
                }
              >
                {whatIfDiscipline.ruleBreakCount === 0
                  ? '0R'
                  : whatIfDiscipline.ruleBreakCostR > 0
                    ? `-${whatIfDiscipline.ruleBreakCostR}R (${whatIfDiscipline.ruleBreakCount} trades)`
                    : whatIfDiscipline.ruleBreakCostR < 0
                      ? `+${Math.abs(whatIfDiscipline.ruleBreakCostR)}R (${whatIfDiscipline.ruleBreakCount} trades)`
                      : `0R (${whatIfDiscipline.ruleBreakCount} trades)`}
              </strong>
            </span>
          </div>
        </div>

        {whatIfDiscipline.series.length === 0 ? (
          <div className="flex h-[240px] items-center justify-center rounded-xl border border-dashed border-slate-800 text-xs text-slate-400">
            Close at least 1 trade to view your What-If Discipline Curve.
          </div>
        ) : (
          <ResponsiveContainer width="100%" height={260}>
            <LineChart data={whatIfDiscipline.series}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e1e24" />
              <XAxis dataKey="index" stroke="#686760" fontSize={11} />
              <YAxis stroke="#686760" fontSize={11} />
              <ReferenceLine y={0} stroke="#475569" strokeDasharray="3 3" />
              <Tooltip shared={true} content={<LabTooltip />} />
              <Legend wrapperStyle={{ fontSize: '11px' }} />
              <Line
                type="monotone"
                dataKey="actualCumR"
                name="Actual Cumulative R"
                stroke="#10b981"
                strokeWidth={2}
                dot={whatIfDiscipline.series.length <= 2}
              />
              <Line
                type="monotone"
                dataKey="ruleFollowedCumR"
                name="Rule-Followed Only R"
                stroke="#06b6d4"
                strokeWidth={2}
                dot={whatIfDiscipline.series.length <= 2}
              />
              <Line
                type="monotone"
                dataKey="aGradeCumR"
                name="A+ / A + Rules Only R"
                stroke="#eab308"
                strokeWidth={1.75}
                strokeDasharray="4 4"
                dot={whatIfDiscipline.series.length <= 2}
              />
            </LineChart>
          </ResponsiveContainer>
        )}

        {whatIfDiscipline.mistakeCostRanking.length > 0 && (
          <div className="mt-4 border-t border-slate-800 pt-3">
            <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Top Costly Mistake Tags (Net Negative R)
            </div>
            <div className="flex flex-wrap gap-2">
              {whatIfDiscipline.mistakeCostRanking.slice(0, 6).map((item) => (
                <span
                  key={item.tag}
                  className="tabular-nums inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-xs text-rose-200"
                >
                  <span className="font-medium">{item.tag}</span>
                  <span className="font-bold text-rose-400">{item.totalR}R</span>
                  <span className="text-[10px] text-rose-300/75">
                    ({item.count})
                  </span>
                </span>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
