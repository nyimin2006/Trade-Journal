import { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Activity, AlertTriangle, RefreshCw } from 'lucide-react';
import type { Trade } from '../types/trade';
import { normalizeRiskPct, runMonteCarloSimulation } from '../utils/quantMath';
import {
  drawdownRTier,
  higherIsBetterTier,
  kpiTextClass,
  lowerIsBetterTier,
  netRTier,
} from '../utils/kpiColors';

interface MonteCarloCardProps {
  closedTrades: Trade[];
  riskPct: number;
}

export function MonteCarloCard({ closedTrades, riskPct }: MonteCarloCardProps) {
  const safeRiskPct = normalizeRiskPct(riskPct);
  const [horizon, setHorizon] = useState<25 | 50 | 100>(50);
  const [ddLimitR, setDdLimitR] = useState<3 | 5 | 8 | 10>(5);
  const [ddLimitPct, setDdLimitPct] = useState<5 | 8 | 10>(10);
  const [mode, setMode] = useState<'fixed' | 'compound'>('fixed');
  const [seed, setSeed] = useState(42);

  const returnsR = useMemo(
    () => closedTrades.map((t) => t.actualGrowthR),
    [closedTrades],
  );

  const sim = useMemo(() => {
    if (returnsR.length < 5) return null;
    return runMonteCarloSimulation(returnsR, {
      horizon,
      simulations: 500,
      riskPct: safeRiskPct,
      ddLimitR,
      ddLimitPct,
      mode,
      seed,
    });
  }, [returnsR, horizon, safeRiskPct, ddLimitR, ddLimitPct, mode, seed]);

  return (
    <div className="card-sheen min-w-0 overflow-hidden rounded-xl border border-[#222228] bg-[#101013] p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Activity className="h-4 w-4 text-cyan-400" />
          <div>
            <h3 className="text-sm font-semibold text-white">
              Monte Carlo Simulator (500 Bootstrap Paths)
            </h3>
            <p className="text-[11px] text-slate-400">
              {mode === 'fixed'
                ? 'Resamples closed-trade R outcomes directly into P10 / Median / P90 R-multiple curves and R drawdown risk.'
                : `Theoretical compounding simulation assuming fixed ${safeRiskPct}% risk per trade (not brokerage equity).`}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            aria-label="Simulation Horizon"
            value={horizon}
            onChange={(e) => setHorizon(Number(e.target.value) as 25 | 50 | 100)}
            className="rounded-lg border border-slate-700 bg-[#08080a] px-2.5 py-1 text-xs text-slate-200 outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
          >
            <option value={25}>Next 25 Trades</option>
            <option value={50}>Next 50 Trades</option>
            <option value={100}>Next 100 Trades</option>
          </select>

          {mode === 'fixed' ? (
            <select
              aria-label="Drawdown Limit R"
              value={ddLimitR}
              onChange={(e) =>
                setDdLimitR(Number(e.target.value) as 3 | 5 | 8 | 10)
              }
              className="rounded-lg border border-slate-700 bg-[#08080a] px-2.5 py-1 text-xs text-slate-200 outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
            >
              <option value={3}>DD Limit: 3R</option>
              <option value={5}>DD Limit: 5R</option>
              <option value={8}>DD Limit: 8R</option>
              <option value={10}>DD Limit: 10R</option>
            </select>
          ) : (
            <select
              aria-label="Drawdown Limit %"
              value={ddLimitPct}
              onChange={(e) =>
                setDdLimitPct(Number(e.target.value) as 5 | 8 | 10)
              }
              className="rounded-lg border border-slate-700 bg-[#08080a] px-2.5 py-1 text-xs text-slate-200 outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
            >
              <option value={5}>DD Limit: 5%</option>
              <option value={8}>DD Limit: 8%</option>
              <option value={10}>DD Limit: 10%</option>
            </select>
          )}

          <div
            role="group"
            aria-label="Monte Carlo return mode"
            className="inline-flex rounded-lg border border-slate-800 bg-[#08080a] p-0.5 text-[11px]"
          >
            <button
              type="button"
              aria-pressed={mode === 'fixed'}
              onClick={() => setMode('fixed')}
              className={`rounded-md px-2 py-0.5 font-medium transition ${
                mode === 'fixed'
                  ? 'bg-cyan-500/20 text-cyan-300'
                  : 'text-slate-400'
              }`}
            >
              R-Multiples
            </button>
            <button
              type="button"
              aria-pressed={mode === 'compound'}
              onClick={() => setMode('compound')}
              className={`rounded-md px-2 py-0.5 font-medium transition ${
                mode === 'compound'
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'text-slate-400'
              }`}
            >
              Theo Comp %
            </button>
          </div>

          <button
            type="button"
            onClick={() => setSeed((s) => s + 17)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-[#08080a] px-2.5 py-1 text-xs font-medium text-cyan-300 transition hover:bg-slate-800"
          >
            <RefreshCw className="h-3 w-3" />
            <span>Re-run</span>
          </button>
        </div>
      </div>

      {/* Methodology & Sample Size Disclaimer */}
      <div className="mb-4 flex items-start gap-2 rounded-xl border border-slate-800 bg-[#08080a] px-3.5 py-2 text-[11px] text-slate-400">
        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
        <span>
          Random resampling with replacement assumes trades are IID (ignoring serial tilt or changing market regimes) and is{' '}
          <strong className="text-slate-200">not a prediction</strong>.{' '}
          {closedTrades.length < 30 && closedTrades.length >= 5 && (
            <span className="text-amber-300">
              Low sample size ({closedTrades.length} trades, 30+ recommended for stable percentiles).
            </span>
          )}
        </span>
      </div>

      {!sim || closedTrades.length < 5 ? (
        <div className="flex h-52 items-center justify-center rounded-xl border border-dashed border-slate-800 text-xs text-slate-400">
          Log at least 5 closed trades ({closedTrades.length}/5) to run Monte Carlo bootstrap simulations.
        </div>
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-slate-800 bg-[#08080a] p-3 text-xs">
              <div className="text-[11px] text-slate-400">
                Median Outcome ({horizon}t)
              </div>
              <div
                className={`tabular-nums mt-0.5 text-base font-bold ${kpiTextClass(
                  netRTier(sim.medianEndValue, closedTrades.length),
                )}`}
              >
                {sim.medianEndValue > 0 ? '+' : ''}
                {sim.medianEndValue}
                {sim.unit}
              </div>
              <div className="tabular-nums text-[10px] text-slate-400">
                P10: {sim.p10EndValue > 0 ? '+' : ''}
                {sim.p10EndValue}
                {sim.unit} · P90: {sim.p90EndValue > 0 ? '+' : ''}
                {sim.p90EndValue}
                {sim.unit}
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-[#08080a] p-3 text-xs">
              <div className="text-[11px] text-slate-400">
                Probability &gt; 0{sim.unit}
              </div>
              <div className={`tabular-nums mt-0.5 text-base font-bold ${kpiTextClass(
                higherIsBetterTier(sim.probProfitPct, 70, 50),
              )}`}>
                {sim.probProfitPct}%
              </div>
              <div className="text-[10px] text-slate-400">
                Resampled paths &gt; 0
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-[#08080a] p-3 text-xs">
              <div className="text-[11px] text-slate-400">
                Median Max DD
              </div>
              <div className={`tabular-nums mt-0.5 text-base font-bold ${kpiTextClass(
                drawdownRTier(-sim.medianMaxDdR, closedTrades.length),
              )}`}>
                {mode === 'fixed'
                  ? sim.medianMaxDdR > 0
                    ? `-${sim.medianMaxDdR}R`
                    : '0R'
                  : sim.medianMaxDdPct > 0
                    ? `-${sim.medianMaxDdPct}%`
                    : '0%'}
              </div>
              <div className="text-[10px] text-slate-400">
                {mode === 'fixed'
                  ? 'Peak-to-trough R'
                  : `Theo @ ${safeRiskPct}%/trade`}
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-[#08080a] p-3 text-xs">
              <div className="text-[11px] text-slate-400">
                Prob. Breaching{' '}
                {mode === 'fixed' ? `${ddLimitR}R` : `${ddLimitPct}%`} DD
              </div>
              <div
                className={`tabular-nums mt-0.5 text-base font-bold ${kpiTextClass(
                  lowerIsBetterTier(sim.probBreachLimitPct, 10, 25),
                )}`}
              >
                {sim.probBreachLimitPct}%
              </div>
              <div className="text-[10px] text-slate-400">
                Across 500 bootstrap paths
              </div>
            </div>
          </div>

          <ResponsiveContainer width="100%" height={250}>
            <AreaChart data={sim.bands}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e1e24" />
              <XAxis dataKey="step" stroke="#686760" fontSize={11} />
              <YAxis stroke="#686760" fontSize={11} />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#101013',
                  border: '1px solid #222228',
                  borderRadius: '0.75rem',
                  fontSize: '12px',
                  color: '#fff',
                }}
                formatter={(val, name) => [
                  `${Number(val).toFixed(2)}${sim.unit}`,
                  String(name),
                ]}
              />
              <Legend
                wrapperStyle={{ fontSize: '11px' }}
                formatter={(value) => (
                  <span className="text-slate-300">{value}</span>
                )}
              />
              <Area
                type="monotone"
                dataKey="p90"
                name="Best 90th %ile"
                stroke="#10b981"
                fill="#10b981"
                fillOpacity={0.12}
                strokeWidth={1.5}
              />
              <Area
                type="monotone"
                dataKey="p50"
                name="Median (50th)"
                stroke="#06b6d4"
                fill="#06b6d4"
                fillOpacity={0.22}
                strokeWidth={2.5}
              />
              <Area
                type="monotone"
                dataKey="p10"
                name="Worst 10th %ile"
                stroke="#f43f5e"
                fill="#f43f5e"
                fillOpacity={0.1}
                strokeWidth={1.5}
              />
            </AreaChart>
          </ResponsiveContainer>
        </>
      )}
    </div>
  );
}
