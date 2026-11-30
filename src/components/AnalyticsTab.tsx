import { useMemo } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Activity, Award, Target, TrendingUp } from 'lucide-react';
import type { Trade, UserSettings } from '../types/trade';

interface AnalyticsTabProps {
  trades: Trade[];
  settings: UserSettings;
}

const TOOLTIP_STYLE = {
  backgroundColor: '#0b1120',
  borderColor: '#1e293b',
  borderRadius: '0.75rem',
  color: '#f1f5f9',
  fontSize: '12px',
};

function formatTooltipNumber(value: unknown, suffix = ''): string {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return `0${suffix}`;
  return `${num.toFixed(2)}${suffix}`;
}

export function AnalyticsTab({ trades, settings }: AnalyticsTabProps) {
  const analytics = useMemo(() => {
    const closedTrades = trades.filter((t) => t.status !== 'Running');
    const closedCount = closedTrades.length;

    const totalGrowthR = trades.reduce((sum, t) => sum + t.actualGrowthR, 0);
    const totalGrowthPct = totalGrowthR * settings.riskPercentPerTrade;

    const tpHitCount = closedTrades.filter((t) => t.status === 'TP Hit').length;
    const fullWinRate = closedCount > 0 ? (tpHitCount / closedCount) * 100 : 0;

    const reached3RCount = closedTrades.filter((t) => t.reached3R).length;
    const partial3RRate =
      closedCount > 0 ? (reached3RCount / closedCount) * 100 : 0;

    const mfeTrades = closedTrades.filter(
      (t) => t.maxPotentialRR !== undefined && t.maxPotentialRR >= 1,
    );
    const avgMfe =
      mfeTrades.length > 0
        ? mfeTrades.reduce((sum, t) => sum + (t.maxPotentialRR ?? 0), 0) /
          mfeTrades.length
        : 0;

    // 1. Equity Curve (chronological oldest -> newest)
    const sortedChrono = [...trades].sort((a, b) =>
      a.dateTime.localeCompare(b.dateTime),
    );
    let runningR = 0;
    const equityCurve = sortedChrono.map((t, idx) => {
      runningR += t.actualGrowthR;
      return {
        index: idx + 1,
        label: `${t.pair} (${t.dateTime.slice(0, 10)})`,
        cumulativeR: Number(runningR.toFixed(2)),
        cumulativePct: Number(
          (runningR * settings.riskPercentPerTrade).toFixed(2),
        ),
      };
    });

    // 2. Session Performance Comparison
    const sessionData = (['London', 'NY'] as const).map((sess) => {
      const sessAll = trades.filter((t) => t.session === sess);
      const sessClosed = sessAll.filter((t) => t.status !== 'Running');
      const count = sessClosed.length;
      const growthR = sessAll.reduce((s, t) => s + t.actualGrowthR, 0);
      const hit3R = sessClosed.filter((t) => t.reached3R).length;
      const tp = sessClosed.filter((t) => t.status === 'TP Hit').length;
      return {
        name: sess,
        growthR: Number(growthR.toFixed(2)),
        rate3R: count > 0 ? Number(((hit3R / count) * 100).toFixed(1)) : 0,
        winRate: count > 0 ? Number(((tp / count) * 100).toFixed(1)) : 0,
      };
    });

    // 3. Setup 1 vs Setup 2 Performance
    const setupData = (['Setup 1', 'Setup 2'] as const).map((st) => {
      const stAll = trades.filter((t) => t.setup === st);
      const stClosed = stAll.filter((t) => t.status !== 'Running');
      const count = stClosed.length;
      const growthR = stAll.reduce((s, t) => s + t.actualGrowthR, 0);
      const hit3R = stClosed.filter((t) => t.reached3R).length;
      const tp = stClosed.filter((t) => t.status === 'TP Hit').length;
      return {
        name: st === 'Setup 1' ? settings.setup1Name : settings.setup2Name,
        growthR: Number(growthR.toFixed(2)),
        rate3R: count > 0 ? Number(((hit3R / count) * 100).toFixed(1)) : 0,
        winRate: count > 0 ? Number(((tp / count) * 100).toFixed(1)) : 0,
      };
    });

    // 4. Trade Outcome Distribution (6 mutually exclusive slices)
    const outcomeData = [
      {
        name: 'TP Hit',
        value: closedTrades.filter((t) => t.status === 'TP Hit').length,
        fill: '#10b981',
      },
      {
        name: 'Trailing SL (Profit)',
        value: closedTrades.filter(
          (t) => t.status === 'Trailing SL' && t.actualGrowthR > 0,
        ).length,
        fill: '#8b5cf6',
      },
      {
        name: 'Trailing SL (Loss/BE)',
        value: closedTrades.filter(
          (t) => t.status === 'Trailing SL' && t.actualGrowthR <= 0,
        ).length,
        fill: '#ec4899',
      },
      {
        name: '3R Partial -> BE',
        value: closedTrades.filter(
          (t) => t.status === 'BE Hit' && t.reached3R,
        ).length,
        fill: '#06b6d4',
      },
      {
        name: 'Pure BE Hit',
        value: closedTrades.filter(
          (t) => t.status === 'BE Hit' && !t.reached3R,
        ).length,
        fill: '#f59e0b',
      },
      {
        name: 'SL Hit',
        value: closedTrades.filter((t) => t.status === 'SL Hit').length,
        fill: '#f43f5e',
      },
    ].filter((slice) => slice.value > 0);

    // 5. Pair Performance Breakdown
    const pairMap = new Map<string, number>();
    trades.forEach((t) => {
      pairMap.set(t.pair, (pairMap.get(t.pair) ?? 0) + t.actualGrowthR);
    });
    const pairData = Array.from(pairMap.entries())
      .map(([pair, growthR]) => ({
        pair,
        growthR: Number(growthR.toFixed(2)),
      }))
      .sort((a, b) => b.growthR - a.growthR);

    // 6. MFE / Max Potential RR Distribution
    const mfeBuckets = [
      { bucket: '<1R', count: 0 },
      { bucket: '1R-3R', count: 0 },
      { bucket: '3R-5R', count: 0 },
      { bucket: '5R-8R', count: 0 },
      { bucket: '8R+', count: 0 },
    ];
    trades.forEach((t) => {
      if (t.maxPotentialRR === undefined) return;
      const mfe = t.maxPotentialRR;
      if (mfe < 1) mfeBuckets[0].count += 1;
      else if (mfe < 3) mfeBuckets[1].count += 1;
      else if (mfe < 5) mfeBuckets[2].count += 1;
      else if (mfe < 8) mfeBuckets[3].count += 1;
      else mfeBuckets[4].count += 1;
    });

    // 7. Monthly PnL Breakdown (YYYY-MM)
    const monthlyMap = new Map<string, { growthR: number; trades: number }>();
    trades.forEach((t) => {
      const date = new Date(t.dateTime);
      const key = Number.isNaN(date.getTime())
        ? t.dateTime.slice(0, 7) || 'Unknown'
        : `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
      const prev = monthlyMap.get(key) ?? { growthR: 0, trades: 0 };
      monthlyMap.set(key, {
        growthR: prev.growthR + t.actualGrowthR,
        trades: prev.trades + 1,
      });
    });
    const monthlyPnlData = Array.from(monthlyMap.entries())
      .map(([month, data]) => ({
        month,
        growthR: Number(data.growthR.toFixed(2)),
        growthPct: Number(
          (data.growthR * settings.riskPercentPerTrade).toFixed(2),
        ),
        trades: data.trades,
      }))
      .sort((a, b) => a.month.localeCompare(b.month));

    // 8. Yearly PnL Breakdown (YYYY)
    const yearlyMap = new Map<string, { growthR: number; trades: number }>();
    trades.forEach((t) => {
      const date = new Date(t.dateTime);
      const key = Number.isNaN(date.getTime())
        ? t.dateTime.slice(0, 4) || 'Unknown'
        : String(date.getFullYear());
      const prev = yearlyMap.get(key) ?? { growthR: 0, trades: 0 };
      yearlyMap.set(key, {
        growthR: prev.growthR + t.actualGrowthR,
        trades: prev.trades + 1,
      });
    });
    const yearlyPnlData = Array.from(yearlyMap.entries())
      .map(([year, data]) => ({
        year,
        growthR: Number(data.growthR.toFixed(2)),
        growthPct: Number(
          (data.growthR * settings.riskPercentPerTrade).toFixed(2),
        ),
        trades: data.trades,
      }))
      .sort((a, b) => a.year.localeCompare(b.year));

    return {
      closedCount,
      totalGrowthR,
      totalGrowthPct,
      tpHitCount,
      fullWinRate,
      reached3RCount,
      partial3RRate,
      avgMfe,
      equityCurve,
      sessionData,
      setupData,
      outcomeData,
      pairData,
      mfeBuckets,
      monthlyPnlData,
      yearlyPnlData,
    };
  }, [trades, settings]);

  if (trades.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-800 bg-[#0b1120]/60 px-6 py-20 text-center">
        <h3 className="text-lg font-semibold text-white">
          No Analytics Data Yet
        </h3>
        <p className="mt-1 text-sm text-slate-400">
          Log trades or clear your active filters to view performance charts and edge metrics.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top 4 KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-2xl border border-slate-800 bg-[#0b1120] p-5 shadow-lg">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Total Actual Growth</span>
            <TrendingUp className="h-4 w-4 text-cyan-400" />
          </div>
          <div
            className={`mt-2 text-2xl font-bold ${
              analytics.totalGrowthR > 0
                ? 'text-emerald-400'
                : analytics.totalGrowthR < 0
                  ? 'text-rose-400'
                  : 'text-white'
            }`}
          >
            {analytics.totalGrowthR > 0 ? '+' : ''}
            {analytics.totalGrowthR.toFixed(2)}R
          </div>
          <p className="mt-1 text-xs text-slate-400">
            {analytics.totalGrowthPct > 0 ? '+' : ''}
            {analytics.totalGrowthPct.toFixed(2)}% at {settings.riskPercentPerTrade}% risk
          </p>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-[#0b1120] p-5 shadow-lg">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Full Win Rate (TP Hit)</span>
            <Award className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-white">
            {analytics.fullWinRate.toFixed(1)}%
          </div>
          <p className="mt-1 text-xs text-slate-400">
            {analytics.tpHitCount} of {analytics.closedCount} closed trades
          </p>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-[#0b1120] p-5 shadow-lg">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>3R Partial Hit Rate</span>
            <Target className="h-4 w-4 text-cyan-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-cyan-300">
            {analytics.partial3RRate.toFixed(1)}%
          </div>
          <p className="mt-1 text-xs text-slate-400">
            {analytics.reached3RCount} of {analytics.closedCount} closed trades
          </p>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-[#0b1120] p-5 shadow-lg">
          <div className="flex items-center justify-between text-xs font-medium text-slate-400">
            <span>Avg Max Potential RR (MFE)</span>
            <Activity className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-amber-300">
            {analytics.avgMfe.toFixed(2)}R
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Across closed trades with MFE &ge; 1R
          </p>
        </div>
      </div>

      {/* 6 Charts Grid */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* 1. Equity Curve */}
        <div className="min-w-0 overflow-hidden rounded-2xl border border-slate-800 bg-[#0b1120] p-5 shadow-lg">
          <h3 className="mb-4 text-sm font-semibold text-white">
            Equity Curve (Cumulative R)
          </h3>
          <ResponsiveContainer width="100%" height={280}>
            <AreaChart data={analytics.equityCurve}>
              <defs>
                <linearGradient id="equityGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#06b6d4" stopOpacity={0.35} />
                  <stop offset="95%" stopColor="#06b6d4" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
              <XAxis dataKey="index" stroke="#64748b" fontSize={11} />
              <YAxis stroke="#64748b" fontSize={11} />
              <Tooltip
                contentStyle={TOOLTIP_STYLE}
                formatter={(value: unknown) => [
                  formatTooltipNumber(value, 'R'),
                  'Cumulative Growth',
                ]}
              />
              <Area
                type="monotone"
                dataKey="cumulativeR"
                stroke="#06b6d4"
                strokeWidth={2}
                fill="url(#equityGrad)"
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>

        {/* 2. Session Performance Comparison */}
        <div className="min-w-0 overflow-hidden rounded-2xl border border-slate-800 bg-[#0b1120] p-5 shadow-lg">
          <h3 className="mb-4 text-sm font-semibold text-white">
            Session Performance Comparison
          </h3>
          <ResponsiveContainer width="100%" height={280}>
            <BarChart data={analytics.sessionData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
              <XAxis dataKey="name" stroke="#64748b" fontSize={11} />
              <YAxis stroke="#64748b" fontSize={11} />
              <Tooltip
                contentStyle={TOOLTIP_STYLE}
                formatter={(value: unknown) => formatTooltipNumber(value)}
              />
              <Legend wrapperStyle={{ fontSize: '11px' }} />
              <Bar dataKey="growthR" name="Growth (R)" fill="#06b6d4" radius={[4, 4, 0, 0]} />
              <Bar dataKey="rate3R" name="3R Hit Rate (%)" fill="#8b5cf6" radius={[4, 4, 0, 0]} />
              <Bar dataKey="winRate" name="Win Rate (%)" fill="#10b981" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* 3. Setup 1 vs Setup 2 Performance */}
        <div className="min-w-0 overflow-hidden rounded-2xl border border-slate-800 bg-[#0b1120] p-5 shadow-lg">
          <h3 className="mb-4 text-sm font-semibold text-white">
            {settings.setup1Name} vs {settings.setup2Name}
          </h3>
          <ResponsiveContainer width="100%" height={280}>
            <BarChart data={analytics.setupData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
              <XAxis dataKey="name" stroke="#64748b" fontSize={11} />
              <YAxis stroke="#64748b" fontSize={11} />
              <Tooltip
                contentStyle={TOOLTIP_STYLE}
                formatter={(value: unknown) => formatTooltipNumber(value)}
              />
              <Legend wrapperStyle={{ fontSize: '11px' }} />
              <Bar dataKey="growthR" name="Growth (R)" fill="#06b6d4" radius={[4, 4, 0, 0]} />
              <Bar dataKey="rate3R" name="3R Hit Rate (%)" fill="#f59e0b" radius={[4, 4, 0, 0]} />
              <Bar dataKey="winRate" name="Win Rate (%)" fill="#10b981" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* 4. Trade Outcome Distribution */}
        <div className="min-w-0 overflow-hidden rounded-2xl border border-slate-800 bg-[#0b1120] p-5 shadow-lg">
          <h3 className="mb-4 text-sm font-semibold text-white">
            Trade Outcome Distribution
          </h3>
          <ResponsiveContainer width="100%" height={280}>
            <PieChart>
              <Pie
                data={analytics.outcomeData}
                dataKey="value"
                nameKey="name"
                cx="50%"
                cy="50%"
                innerRadius={60}
                outerRadius={95}
                paddingAngle={3}
              >
                {analytics.outcomeData.map((entry) => (
                  <Cell key={entry.name} fill={entry.fill} />
                ))}
              </Pie>
              <Tooltip
                contentStyle={TOOLTIP_STYLE}
                formatter={(value: unknown) => [
                  `${typeof value === 'number' ? value : Number(value) || 0} trades`,
                  'Count',
                ]}
              />
              <Legend wrapperStyle={{ fontSize: '11px' }} />
            </PieChart>
          </ResponsiveContainer>
        </div>

        {/* 5. Pair Performance Breakdown */}
        <div className="min-w-0 overflow-hidden rounded-2xl border border-slate-800 bg-[#0b1120] p-5 shadow-lg">
          <h3 className="mb-4 text-sm font-semibold text-white">
            Pair Performance Breakdown (R)
          </h3>
          <ResponsiveContainer width="100%" height={280}>
            <BarChart data={analytics.pairData} layout="vertical">
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
              <XAxis type="number" stroke="#64748b" fontSize={11} />
              <YAxis
                type="category"
                dataKey="pair"
                stroke="#94a3b8"
                fontSize={11}
                width={70}
              />
              <Tooltip
                contentStyle={TOOLTIP_STYLE}
                formatter={(value: unknown) => [
                  formatTooltipNumber(value, 'R'),
                  'Actual Growth',
                ]}
              />
              <Bar dataKey="growthR" name="Growth (R)" radius={[0, 4, 4, 0]}>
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

        {/* 6. MFE / Max Potential RR Distribution */}
        <div className="min-w-0 overflow-hidden rounded-2xl border border-slate-800 bg-[#0b1120] p-5 shadow-lg">
          <h3 className="mb-4 text-sm font-semibold text-white">
            Max Potential RR (MFE) Distribution
          </h3>
          <ResponsiveContainer width="100%" height={280}>
            <BarChart data={analytics.mfeBuckets}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
              <XAxis dataKey="bucket" stroke="#64748b" fontSize={11} />
              <YAxis allowDecimals={false} stroke="#64748b" fontSize={11} />
              <Tooltip
                contentStyle={TOOLTIP_STYLE}
                formatter={(value: unknown) => [
                  `${typeof value === 'number' ? value : Number(value) || 0} trades`,
                  'Trades',
                ]}
              />
              <Bar
                dataKey="count"
                name="Trades"
                fill="#f59e0b"
                radius={[4, 4, 0, 0]}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* 7. Monthly PnL Analysis */}
        <div className="min-w-0 overflow-hidden rounded-2xl border border-slate-800 bg-[#0b1120] p-5 shadow-lg">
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
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
              <XAxis dataKey="month" stroke="#64748b" fontSize={11} />
              <YAxis stroke="#64748b" fontSize={11} />
              <Tooltip
                contentStyle={TOOLTIP_STYLE}
                formatter={(value: unknown, name: unknown) => [
                  formatTooltipNumber(
                    value,
                    name === 'PnL (%)' ? '%' : 'R',
                  ),
                  String(name ?? 'PnL'),
                ]}
              />
              <Legend wrapperStyle={{ fontSize: '11px' }} />
              <Bar dataKey="growthR" name="PnL (R)" radius={[4, 4, 0, 0]}>
                {analytics.monthlyPnlData.map((entry) => (
                  <Cell
                    key={entry.month}
                    fill={entry.growthR >= 0 ? '#10b981' : '#f43f5e'}
                  />
                ))}
              </Bar>
              <Bar
                dataKey="growthPct"
                name="PnL (%)"
                fill="#06b6d4"
                radius={[4, 4, 0, 0]}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* 8. Yearly PnL Analysis */}
        <div className="min-w-0 overflow-hidden rounded-2xl border border-slate-800 bg-[#0b1120] p-5 shadow-lg">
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
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
              <XAxis dataKey="year" stroke="#64748b" fontSize={11} />
              <YAxis stroke="#64748b" fontSize={11} />
              <Tooltip
                contentStyle={TOOLTIP_STYLE}
                formatter={(value: unknown, name: unknown) => [
                  formatTooltipNumber(
                    value,
                    name === 'PnL (%)' ? '%' : 'R',
                  ),
                  String(name ?? 'PnL'),
                ]}
              />
              <Legend wrapperStyle={{ fontSize: '11px' }} />
              <Bar dataKey="growthR" name="PnL (R)" radius={[4, 4, 0, 0]}>
                {analytics.yearlyPnlData.map((entry) => (
                  <Cell
                    key={entry.year}
                    fill={entry.growthR >= 0 ? '#10b981' : '#f43f5e'}
                  />
                ))}
              </Bar>
              <Bar
                dataKey="growthPct"
                name="PnL (%)"
                fill="#8b5cf6"
                radius={[4, 4, 0, 0]}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
}
