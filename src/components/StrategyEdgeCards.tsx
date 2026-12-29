import { useMemo } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Grid, Layers, Split } from 'lucide-react';
import {
  type SetupType,
  type Trade,
  type UserSettings,
} from '../types/trade';

const ACTIVE_SESSIONS = ['London', 'NY'] as const;
import { getSetupLabel } from '../utils/settings';
import {
  computePartialWhatIfComparison,
  isWinningTrade,
  round2,
} from '../utils/quantMath';

interface StrategyEdgeCardsProps {
  trades: Trade[];
  settings: UserSettings;
}

const SETUPS: readonly SetupType[] = ['Setup 1', 'Setup 2', 'Setup 3'];

function computeBucketStats(subset: Trade[]) {
  const count = subset.length;
  const rawNetR = subset.reduce((s, t) => s + t.actualGrowthR, 0);
  const netR = round2(rawNetR);
  const wins = subset.filter(isWinningTrade).length;
  const hit3R = subset.filter((t) => t.reached3R).length;
  return {
    count,
    netR,
    winRate: count > 0 ? Number(((wins / count) * 100).toFixed(1)) : 0,
    rate3R: count > 0 ? Number(((hit3R / count) * 100).toFixed(1)) : 0,
    expectancy: count > 0 ? round2(rawNetR / count) : 0,
  };
}

function cellToneClass(count: number, netR: number): string {
  if (count === 0) return 'border-slate-800/70 bg-[#08080a]/40 text-slate-500';
  if (netR > 0)
    return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300';
  if (netR < 0) return 'border-rose-500/30 bg-rose-500/10 text-rose-300';
  return 'border-amber-500/30 bg-amber-500/10 text-amber-200';
}

export function StrategyEdgeCards({
  trades,
  settings,
}: StrategyEdgeCardsProps) {
  const { activeSessions, matrixRows, isFullClose, whatIfSummary, whatIfChartData, pairSetupRows } =
    useMemo(() => {
      const closed = trades.filter((t) => t.status !== 'Running');
      const activeSessions = [
        ...ACTIVE_SESSIONS,
        ...(['Asia', 'Sydney'] as const).filter((s) =>
          closed.some((t) => t.session === s),
        ),
      ];

      // 1. Setup x Session Heatmap Matrix
      const setupRows = SETUPS.map((setup) => {
        const sessionCells = activeSessions.map((sess) =>
          computeBucketStats(
            closed.filter((t) => t.setup === setup && t.session === sess),
          ),
        );
        const total = computeBucketStats(
          closed.filter(
            (t) =>
              t.setup === setup &&
              (activeSessions as readonly string[]).includes(t.session),
          ),
        );
        return {
          setup,
          label: getSetupLabel(setup, settings),
          sessionCells,
          total,
        };
      });

      // 2. Outcome Distribution (strict 3R) OR Legacy Partial "What-If"
      const comparison = computePartialWhatIfComparison(closed, settings);
      const isFullClose = settings.partialClosePct >= 100;
      const totalClosed = closed.length;
      const outcomeDefs: Array<{
        status: Trade['status'];
        label: string;
        fill: string;
      }> = [
        { status: 'TP Hit', label: `TP Hit (+${settings.partialTriggerR}R)`, fill: '#10b981' },
        { status: 'BE Hit', label: 'BE Hit (0R)', fill: '#eab308' },
        { status: 'SL Hit', label: 'SL Hit (-1R)', fill: '#f43f5e' },
      ];
      if (closed.some((t) => t.status === 'Trailing SL')) {
        outcomeDefs.push({
          status: 'Trailing SL',
          label: 'Trailing SL',
          fill: '#1197e2',
        });
      }
      const outcomeDistribution = outcomeDefs.map((def) => {
        const sub = closed.filter((t) => t.status === def.status);
        const netR = round2(sub.reduce((s, t) => s + t.actualGrowthR, 0));
        const pct =
          totalClosed > 0 ? Number(((sub.length / totalClosed) * 100).toFixed(1)) : 0;
        return {
          strategy: def.label,
          count: sub.length,
          pct,
          netR,
          deltaR: 0,
          fill: def.fill,
        };
      });

      // 3. Pair x Setup Breakdown
      const pairNames = Array.from(new Set(closed.map((t) => t.pair))).sort();
      const pairRows = pairNames
        .map((pair) => {
          const pairClosed = closed.filter((t) => t.pair === pair);
          const perSetup = SETUPS.map((setup) =>
            computeBucketStats(pairClosed.filter((t) => t.setup === setup)),
          );
          const total = computeBucketStats(pairClosed);
          return { pair, perSetup, total };
        })
        .sort((a, b) => b.total.netR - a.total.netR);

      return {
        activeSessions,
        matrixRows: setupRows,
        isFullClose,
        whatIfSummary: {
          best: [...comparison].sort((a, b) => b.netR - a.netR)[0],
          closedCount: closed.length,
        },
        whatIfChartData: isFullClose ? outcomeDistribution : comparison,
        pairSetupRows: pairRows,
      };
    }, [trades, settings]);

  return (
    <div className="space-y-5">
      {whatIfSummary.closedCount === 0 && trades.length > 0 && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          All {trades.length} trade{trades.length === 1 ? '' : 's'} in this view are currently Running. Close a trade to populate Strategy Edge matrices and Partial What-If comparisons.
        </div>
      )}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
        {/* 1. Setup x Session Heatmap Matrix */}
        <div className="card-sheen min-w-0 overflow-hidden rounded-xl border border-[#222228] bg-[#101013] p-5">
          <div className="mb-4 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Grid className="h-4 w-4 text-cyan-400" />
              <h3 className="text-sm font-semibold text-white">
                Setup &times; Session Heatmap Matrix
              </h3>
            </div>
            <span className="text-[11px] text-slate-400">
              Net R · Win% · {settings.partialTriggerR}R% · Exp
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full border-separate border-spacing-1.5 text-xs">
              <thead>
                <tr className="text-[11px] uppercase tracking-wider text-slate-400">
                  <th className="py-1 text-left">Setup</th>
                  {activeSessions.map((sess) => (
                    <th key={sess} className="py-1 text-center">
                      {sess}
                    </th>
                  ))}
                  <th className="py-1 text-center">Total</th>
                </tr>
              </thead>
              <tbody>
                {matrixRows.map((row) => (
                  <tr key={row.setup}>
                    <td className="whitespace-nowrap pr-2 font-semibold text-slate-200">
                      {row.label}
                    </td>
                    {[...row.sessionCells, row.total].map((cell, idx) => (
                      <td
                        key={`${row.setup}-${idx}`}
                        className={`rounded-xl border p-2.5 text-center ${cellToneClass(
                          cell.count,
                          cell.netR,
                        )}`}
                      >
                        {cell.count === 0 ? (
                          <div className="text-[11px] text-slate-500">-</div>
                        ) : (
                          <div className="space-y-0.5">
                            <div className="text-sm font-bold">
                              {cell.netR > 0 ? '+' : ''}
                              {cell.netR.toFixed(2)}R
                            </div>
                            <div className="text-[10px] text-slate-300">
                              {cell.winRate}% W · {cell.rate3R}%{' '}
                              {settings.partialTriggerR}R
                            </div>
                            <div className="text-[10px] text-slate-400">
                              {cell.expectancy > 0 ? '+' : ''}
                              {cell.expectancy}R/t · {cell.count}t
                            </div>
                          </div>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* 2. Outcome Distribution (TP +3R / BE 0R / SL -1R) */}
        <div className="card-sheen min-w-0 overflow-hidden rounded-xl border border-[#222228] bg-[#101013] p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Split className="h-4 w-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-white">
                {settings.partialClosePct >= 100
                  ? `Outcome Distribution (SL / BE / +${settings.partialTriggerR}R TP)`
                  : `${settings.partialTriggerR}R Partial \u201cWhat-If\u201d Comparison`}
              </h3>
            </div>
            {!isFullClose && whatIfSummary.closedCount > 0 && (
              <span className="rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-0.5 text-[11px] font-medium text-cyan-200">
                Best: {whatIfSummary.best.strategy} (
                {whatIfSummary.best.netR > 0 ? '+' : ''}
                {whatIfSummary.best.netR}R)
              </span>
            )}
          </div>

          <div
            className={`mb-3 grid gap-2 ${
              whatIfChartData.length === 4
                ? 'grid-cols-2 sm:grid-cols-4'
                : 'grid-cols-3'
            }`}
          >
            {whatIfChartData.map((item, idx) => (
              <div
                key={item.strategy}
                className="min-w-0 rounded-xl border border-[#222228] bg-[#08080a] p-2.5 text-xs"
              >
                <div className="truncate text-[11px] text-slate-400">
                  {item.strategy}
                </div>
                <div
                  className={`mt-0.5 text-sm font-bold tabular-nums ${
                    item.netR > 0
                      ? 'text-emerald-400'
                      : item.netR < 0
                        ? 'text-rose-400'
                        : 'text-slate-200'
                  }`}
                >
                  {item.netR > 0 ? '+' : ''}
                  {item.netR.toFixed(2)}R
                </div>
                <div className="text-[10px] tabular-nums text-slate-400">
                  {isFullClose && 'count' in item && 'pct' in item
                    ? `${item.count}t (${String(item.pct)}%)`
                    : idx === 0
                      ? 'Baseline'
                      : item.deltaR === 0
                        ? '0.00R vs Actual'
                        : `${item.deltaR > 0 ? '+' : ''}${item.deltaR}R vs Actual`}
                </div>
              </div>
            ))}
          </div>

          <ResponsiveContainer width="100%" height={180}>
            <BarChart data={whatIfChartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e1e24" />
              <XAxis dataKey="strategy" stroke="#686760" fontSize={11} />
              <YAxis stroke="#686760" fontSize={11} />
              <Tooltip
                content={({ active, payload }) => {
                  if (!active || !payload || payload.length === 0) return null;
                  const item = payload[0]?.payload as
                    | { strategy?: string; netR?: number; fill?: string; count?: number; pct?: number }
                    | undefined;
                  if (!item) return null;
                  return (
                    <div className="rounded-xl border border-[#222228] bg-[#101013] px-3 py-2 text-xs shadow-xl">
                      <div className="flex items-center gap-2 font-semibold text-white">
                        <span
                          className="inline-block h-2.5 w-2.5 rounded-sm"
                          style={{ backgroundColor: item.fill ?? '#1197e2' }}
                        />
                        <span>{item.strategy}</span>
                      </div>
                      <div className="mt-1 tabular-nums text-slate-300">
                        Net R:{' '}
                        <strong className="text-white">
                          {Number(item.netR ?? 0) > 0 ? '+' : ''}
                          {Number(item.netR ?? 0).toFixed(2)}R
                        </strong>
                        {typeof item.count === 'number' && (
                          <span className="ml-2 text-slate-400">
                            ({item.count}t · {item.pct}%)
                          </span>
                        )}
                      </div>
                    </div>
                  );
                }}
              />
              <Legend
                content={() => (
                  <div className="mt-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11px] text-slate-300">
                    {whatIfChartData.map((entry) => (
                      <span
                        key={entry.strategy}
                        className="inline-flex items-center gap-1.5"
                      >
                        <span
                          className="inline-block h-2.5 w-2.5 rounded-sm"
                          style={{ backgroundColor: entry.fill }}
                        />
                        <span>{entry.strategy}</span>
                      </span>
                    ))}
                  </div>
                )}
              />
              <Bar
                dataKey="netR"
                name="Net Growth (R)"
                fill="#06b6d4"
                radius={[6, 6, 0, 0]}
                maxBarSize={70}
              >
                {whatIfChartData.map((entry) => (
                  <Cell key={entry.strategy} fill={entry.fill} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* 3. Pair x Setup Breakdown Matrix */}
      {pairSetupRows.length > 0 && (
        <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-5">
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-white">
                Pair &times; Setup Breakdown
              </h3>
            </div>
            <span className="text-[11px] text-slate-400">
              {pairSetupRows.length} traded pair
              {pairSetupRows.length === 1 ? '' : 's'}
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[680px] border-separate border-spacing-1.5 text-xs">
              <thead>
                <tr className="text-[11px] uppercase tracking-wider text-slate-400">
                  <th className="py-1 text-left">Pair</th>
                  {SETUPS.map((st) => (
                    <th key={st} className="py-1 text-center">
                      {getSetupLabel(st, settings)}
                    </th>
                  ))}
                  <th className="py-1 text-center">Pair Total</th>
                </tr>
              </thead>
              <tbody>
                {pairSetupRows.map((row) => (
                  <tr key={row.pair}>
                    <td className="whitespace-nowrap pr-2 font-bold text-white">
                      {row.pair}
                    </td>
                    {[...row.perSetup, row.total].map((cell, idx) => (
                      <td
                        key={`${row.pair}-${idx}`}
                        className={`rounded-lg border px-2.5 py-2 text-center ${cellToneClass(
                          cell.count,
                          cell.netR,
                        )}`}
                      >
                        {cell.count === 0 ? (
                          <span className="text-slate-600">-</span>
                        ) : (
                          <div>
                            <span className="font-bold">
                              {cell.netR > 0 ? '+' : ''}
                              {cell.netR.toFixed(2)}R
                            </span>
                            <span className="ml-1.5 text-[10px] text-slate-300">
                              ({cell.winRate}% · {cell.count}t)
                            </span>
                          </div>
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
