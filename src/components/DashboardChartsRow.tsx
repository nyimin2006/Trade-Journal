import { useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { AppTheme } from '../types/trade';
import { formatFixed, type QuantSummary } from '../utils/quantMath';
import {
  higherIsBetterTier,
  kpiHexColor,
  kpiTextClass,
} from '../utils/kpiColors';

interface DashboardChartsRowProps {
  quant: QuantSummary;
  theme?: AppTheme;
}

export function DashboardChartsRow({ quant, theme }: DashboardChartsRowProps) {
  const [cumMode, setCumMode] = useState<'fixed' | 'compound'>('fixed');
  const edgeScoreTier = higherIsBetterTier(quant.edgeScore, 70, 50);
  const isLight = theme === 'light';
  const gridStroke = isLight ? '#d8d6ce' : '#1e1e24';
  const polarGridStroke = isLight ? '#d8d6ce' : '#222228';
  const refStroke = isLight ? '#9ca3af' : '#30303a';
  const tooltipStyle = {
    backgroundColor: isLight ? '#fcfcfb' : '#101013',
    border: isLight ? '1px solid #d8d6ce' : '1px solid #222228',
    borderRadius: '0.5rem',
    color: isLight ? '#0b0b0b' : '#f4f4f4',
  };

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
      {/* Edge Score v2 Radar */}
      <div className="card-sheen min-w-0 rounded-xl border border-[#222228] bg-[#101013] p-4 xl:col-span-4">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              Edge Score
            </h3>
            <span className="rounded bg-[#17171b] px-1.5 py-0.5 text-[10px] text-slate-400">
              v{quant.edgeScoreVersion}
            </span>
            {quant.edgeScore !== null && quant.closedCount < 30 && (
              <span
                title={`Sample-damped for ${quant.closedCount}/30 closed trades`}
                className="rounded bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-300"
              >
                {quant.closedCount}/30t
              </span>
            )}
          </div>
          <div
            className="tabular-nums"
            title={
              quant.edgeScore !== null && quant.closedCount < 30
                ? `Sample-damped for ${quant.closedCount}/30 closed trades`
                : undefined
            }
          >
            {quant.edgeScore !== null ? (
              <span className={`text-lg font-bold ${kpiTextClass(edgeScoreTier)}`}>
                {quant.edgeScore.toFixed(2)}
                <span className="text-xs font-normal text-slate-400"> /100</span>
              </span>
            ) : (
              <span className="text-[11px] text-slate-400">
                Need 5+ closed trades ({quant.closedCount}/5)
              </span>
            )}
          </div>
        </div>

        <div role="img" aria-label="Edge Score 6-pillar radar chart">
          <ResponsiveContainer width="100%" height={240}>
          <RadarChart data={quant.edgePillars}>
            <PolarGrid stroke={polarGridStroke} />
            <PolarAngleAxis
              dataKey="subject"
              tick={{ fill: isLight ? '#4a4945' : '#9c9ca6', fontSize: 10 }}
            />
            <PolarRadiusAxis
              domain={[0, 100]}
              tick={false}
              axisLine={false}
            />
            <Tooltip
              contentStyle={{
                ...tooltipStyle,
                fontSize: '12px',
              }}
              formatter={(val) => [`${val} / 100`, 'Score']}
            />
            <Radar
              name="Edge Score"
              dataKey="score"
              stroke={kpiHexColor(edgeScoreTier, isLight)}
              fill={kpiHexColor(edgeScoreTier, isLight)}
              fillOpacity={0.28}
              strokeWidth={2}
            />
          </RadarChart>
        </ResponsiveContainer>
        </div>
      </div>

      {/* Daily Net Cumulative P&L + Relative Drawdown Histogram */}
      <div className="card-sheen flex min-w-0 flex-col justify-between rounded-xl border border-[#222228] bg-[#101013] p-4 xl:col-span-4">
        <div className="mb-2 flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            {cumMode === 'fixed'
              ? 'Daily Net Cumulative R'
              : 'Daily Compounded Return %'}
          </h3>
          <div
            role="group"
            aria-label="Cumulative return display mode"
            className="inline-flex rounded-md border border-[#222228] bg-[#08080a] p-0.5 text-[10px]"
          >
            <button
              type="button"
              aria-label="Fixed R"
              aria-pressed={cumMode === 'fixed'}
              onClick={() => setCumMode('fixed')}
              className={`rounded px-2 py-0.5 font-medium ${
                cumMode === 'fixed'
                  ? 'bg-[#222228] text-white'
                  : 'text-slate-400'
              }`}
            >
              R
            </button>
            <button
              type="button"
              aria-pressed={cumMode === 'compound'}
              onClick={() => setCumMode('compound')}
              className={`rounded px-2 py-0.5 font-medium ${
                cumMode === 'compound'
                  ? 'bg-[#222228] text-white'
                  : 'text-slate-400'
              }`}
            >
              Comp %
            </button>
          </div>
        </div>

        <div role="img" aria-label="Cumulative equity curve area chart">
          <ResponsiveContainer width="100%" height={155}>
          <AreaChart data={quant.dailySeries}>
            <defs>
              <linearGradient id="luxCumGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#1197e2" stopOpacity={0.25} />
                <stop offset="95%" stopColor="#1197e2" stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
            <XAxis dataKey="date" stroke="#686760" fontSize={10} />
            <YAxis stroke="#686760" fontSize={10} width={40} />
            <ReferenceLine y={0} stroke={refStroke} />
            <Tooltip
              contentStyle={{
                ...tooltipStyle,
                fontSize: '11px',
              }}
              itemStyle={{ color: isLight ? '#0369a1' : '#1197e2' }}
              formatter={(val) => [
                `${Number(val).toFixed(2)}${cumMode === 'fixed' ? 'R' : '%'}`,
                cumMode === 'fixed' ? 'Cumulative R' : 'Compounded %',
              ]}
            />
            <Area
              type="monotone"
              dataKey={cumMode === 'fixed' ? 'cumR' : 'compPct'}
              stroke="#1197e2"
              strokeWidth={2}
              dot={quant.dailySeries.length <= 2 ? { r: 3 } : false}
              fill="url(#luxCumGrad)"
            />
          </AreaChart>
        </ResponsiveContainer>
        </div>

        <div className="mt-2 border-t border-[#222228] pt-2">
          <div className="mb-1 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            <span>
              {cumMode === 'fixed' ? 'Relative Drawdown' : 'Compound Drawdown'}
            </span>
            <span className="tabular-nums text-[#d03b3b]">
              MAX{' '}
              {formatFixed(
                cumMode === 'fixed'
                  ? quant.maxRelativeDdPct
                  : quant.maxDrawdownPctCompound,
                1,
              )}
              %
            </span>
          </div>
          <div
            role="img"
            aria-label={
              cumMode === 'fixed'
                ? 'Relative drawdown bar chart'
                : 'Compound drawdown bar chart'
            }
          >
          <ResponsiveContainer width="100%" height={70}>
            <BarChart data={quant.dailySeries}>
              <XAxis dataKey="date" hide />
              <YAxis hide domain={['dataMin', 0]} />
              <ReferenceLine y={0} stroke={refStroke} />
              <Tooltip
                contentStyle={{
                  ...tooltipStyle,
                  fontSize: '11px',
                }}
                formatter={(val) => [
                  `${Number(val).toFixed(2)}%`,
                  cumMode === 'fixed' ? 'Rel DD' : 'Comp DD',
                ]}
              />
              <Bar
                dataKey={cumMode === 'fixed' ? 'relDdPct' : 'compDdPct'}
                fill="#d03b3b"
                radius={[0, 0, 2, 2]}
              />
            </BarChart>
          </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Net Daily P&L */}
      <div className="card-sheen min-w-0 rounded-xl border border-[#222228] bg-[#101013] p-4 xl:col-span-4">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            Net Daily R
          </h3>
          <span className="tabular-nums text-[11px] text-slate-400">
            {quant.dailySeries.length} day
            {quant.dailySeries.length === 1 ? '' : 's'}
          </span>
        </div>
        <div role="img" aria-label="Daily net R performance bar chart">
          <ResponsiveContainer width="100%" height={245}>
          <BarChart data={quant.dailySeries}>
            <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} />
            <XAxis dataKey="date" stroke="#686760" fontSize={10} />
            <YAxis stroke="#686760" fontSize={10} width={38} />
            <ReferenceLine y={0} stroke={refStroke} />
            <Tooltip
              content={({ active, payload, label }) => {
                if (!active || !payload || payload.length === 0) return null;
                const val = Number(payload[0]?.value ?? 0);
                const swatch = val >= 0 ? '#0ca30c' : '#d03b3b';
                const signed = `${val > 0 ? '+' : ''}${val.toFixed(2)}R`;
                return (
                  <div className="rounded-lg border border-[#222228] bg-[#101013] px-3 py-2 text-[11px] text-[#f4f4f4] shadow-xl">
                    {label ? (
                      <div className="mb-1 border-b border-[#222228] pb-1 font-semibold text-white">
                        {String(label)}
                      </div>
                    ) : null}
                    <div className="flex items-center justify-between gap-3">
                      <span className="flex items-center gap-1.5 text-slate-300">
                        <span
                          className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm"
                          style={{ backgroundColor: swatch }}
                        />
                        <span>Day P&amp;L</span>
                      </span>
                      <span className="font-semibold tabular-nums text-white">{signed}</span>
                    </div>
                  </div>
                );
              }}
            />
            <Bar dataKey="dayR" fill="#0ca30c" radius={[3, 3, 0, 0]}>
              {quant.dailySeries.map((d) => (
                <Cell
                  key={d.date}
                  fill={d.dayR >= 0 ? '#0ca30c' : '#d03b3b'}
                />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}
