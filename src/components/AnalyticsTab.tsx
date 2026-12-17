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
  ClipboardList,
  Printer,
  TrendingUp,
} from 'lucide-react';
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
  formatSignedR,
} from '../utils/formatters';
import {
  computeDisciplineWhatIfSeries,
  computeQuantSummary,
  extractCalendarParts,
  isWinningTrade,
  round2,
} from '../utils/quantMath';
import { EdgeLabSection } from './EdgeLabSection';
import { MonteCarloCard } from './MonteCarloCard';
import { QuantEdgeOverview } from './QuantEdgeOverview';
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

type AnalyticsSubTab = 'edge' | 'risk' | 'edgelab' | 'discipline';

interface TooltipEntry {
  name?: string;
  dataKey?: string;
  value?: unknown;
  color?: string;
  payload?: Record<string, unknown>;
}

interface DarkChartTooltipProps {
  active?: boolean;
  payload?: TooltipEntry[];
  label?: string | number;
  mode?:
    | 'equity_fixed'
    | 'equity_compound'
    | 'dd_fixed'
    | 'dd_compound'
    | 'multi'
    | 'pie'
    | 'pair';
  negativeColors?: Record<string, string>;
}

function formatTooltipNumber(value: unknown, suffix = ''): string {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return `0${suffix}`;
  const normalized = Math.abs(num) < 1e-9 ? 0 : num;
  return `${normalized.toFixed(2)}${suffix}`;
}

function resolveEntryColor(
  entry: TooltipEntry,
  negativeColors?: Record<string, string>,
): string {
  if (
    entry.dataKey === 'drawdownR' ||
    entry.dataKey === 'drawdownPct' ||
    entry.dataKey === 'compoundDrawdownPct'
  ) {
    return '#f43f5e';
  }
  if (negativeColors && entry.dataKey && negativeColors[entry.dataKey]) {
    const val = Number(entry.value);
    if (Number.isFinite(val) && val < 0) {
      return negativeColors[entry.dataKey];
    }
  }
  const payloadFill = entry.payload?.fill;
  if (typeof payloadFill === 'string' && payloadFill) {
    return payloadFill;
  }
  if (
    typeof entry.color === 'string' &&
    entry.color &&
    entry.color !== '#000' &&
    entry.color !== '#000000'
  ) {
    return entry.color;
  }
  return '#06b6d4';
}

function DarkChartTooltip({
  active,
  payload,
  label,
  mode = 'multi',
  negativeColors,
}: DarkChartTooltipProps) {
  if (!active || !payload || payload.length === 0) {
    return null;
  }

  const firstPayload = payload[0]?.payload;
  const isEquityLike =
    mode === 'equity_fixed' ||
    mode === 'equity_compound' ||
    mode === 'dd_fixed' ||
    mode === 'dd_compound';
  const headerText =
    isEquityLike && typeof firstPayload?.label === 'string'
      ? firstPayload.label
      : mode === 'pie'
        ? String(payload[0]?.name ?? firstPayload?.name ?? 'Outcome')
        : label !== undefined && label !== ''
          ? String(label)
          : '';

  return (
    <div className="rounded-xl border border-slate-700/90 bg-[#101013]/95 px-3 py-2.5 text-xs shadow-2xl backdrop-blur-md">
      {headerText && (
        <div className="mb-1.5 border-b border-slate-800 pb-1 font-semibold text-white">
          {headerText}
        </div>
      )}

      <div className="space-y-1">
        {payload.map((entry, idx) => {
          const entryName = String(entry.name ?? entry.dataKey ?? 'Value');
          const dotColor = resolveEntryColor(entry, negativeColors);

          let formattedValue = '';
          if (mode === 'pie') {
            const count = Number(entry.value) || 0;
            const pct = entry.payload?.pct;
            const pctText =
              typeof pct === 'number' && Number.isFinite(pct)
                ? ` (${pct.toFixed(1)}%)`
                : '';
            formattedValue = `${count} trade${count === 1 ? '' : 's'}${pctText}`;
          } else {
            const suffix =
              entryName.includes('%') ||
              entry.dataKey === 'cumulativePct' ||
              entry.dataKey === 'compoundPct' ||
              entry.dataKey === 'compoundDrawdownPct'
                ? '%'
                : 'R';
            formattedValue = formatTooltipNumber(entry.value, suffix);
          }

          return (
            <div
              key={`${entryName}-${idx}`}
              className="flex items-center justify-between gap-4"
            >
              <span className="flex items-center gap-1.5 text-slate-300">
                <span
                  className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm"
                  style={{ backgroundColor: dotColor }}
                />
                <span>{entryName}</span>
              </span>
              <span className="font-semibold text-white">{formattedValue}</span>
            </div>
          );
        })}

        {mode === 'equity_fixed' &&
          typeof firstPayload?.cumulativePct === 'number' && (
            <div className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-1.5 text-slate-300">
                <span
                  className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm"
                  style={{ backgroundColor: '#34d399' }}
                />
                <span>Cumulative %</span>
              </span>
              <span className="font-semibold text-white">
                {formatTooltipNumber(firstPayload.cumulativePct, '%')}
              </span>
            </div>
          )}

        {mode === 'dd_fixed' &&
          typeof firstPayload?.drawdownPct === 'number' && (
            <div className="flex items-center justify-between gap-4">
              <span className="flex items-center gap-1.5 text-slate-300">
                <span
                  className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm"
                  style={{ backgroundColor: '#be123c' }}
                />
                <span>Drawdown %</span>
              </span>
              <span className="font-semibold text-white">
                {formatTooltipNumber(firstPayload.drawdownPct, '%')}
              </span>
            </div>
          )}

        {(mode === 'multi' || mode === 'pair') &&
          typeof firstPayload?.trades === 'number' && (
            <div className="mt-1 border-t border-slate-800/80 pt-1 text-[11px] text-slate-400">
              {typeof firstPayload.wins === 'number'
                ? `${firstPayload.wins} win${firstPayload.wins === 1 ? '' : 's'} / ${firstPayload.trades} closed trade${firstPayload.trades === 1 ? '' : 's'}`
                : `${firstPayload.trades} closed trade${firstPayload.trades === 1 ? '' : 's'}`}
            </div>
          )}
      </div>
    </div>
  );
}

interface MatchedLegendItem {
  label: string;
  color: string;
  negativeColor?: string;
}

function MatchedLegend({ items }: { items: MatchedLegendItem[] }) {
  return (
    <div className="mt-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11px] text-slate-300">
      {items.map((item, idx) => (
        <span key={`${item.label}-${idx}`} className="inline-flex items-center gap-1.5">
          <span
            className="inline-block h-2.5 w-2.5 rounded-sm"
            style={{
              background: item.negativeColor
                ? `linear-gradient(135deg, ${item.color} 50%, ${item.negativeColor} 50%)`
                : item.color,
            }}
          />
          <span>{item.label}</span>
        </span>
      ))}
    </div>
  );
}

function computeNiceStep(span: number): number {
  const safeSpan = Math.max(span, 1e-6);
  const rawStep = safeSpan / 4;
  const pow10 = Math.pow(10, Math.floor(Math.log10(rawStep)));
  const fraction = rawStep / pow10;
  if (fraction <= 1) return pow10;
  if (fraction <= 2) return 2 * pow10;
  if (fraction <= 5) return 5 * pow10;
  return 10 * pow10;
}

function getAlignedRAndPctDomains(rValues: number[]): {
  rDomain: [number, number];
  pctDomain: [number, number];
  pctTicks: number[];
  hasNegative: boolean;
} {
  const minVal = Math.min(0, ...rValues);
  const maxVal = Math.max(0, ...rValues);
  if (minVal >= 0) {
    const step = computeNiceStep(maxVal || 4);
    const niceMax = Math.max(step, Math.ceil((maxVal || step) / step) * step);
    return {
      rDomain: [0, niceMax],
      pctDomain: [0, 100],
      pctTicks: [0, 25, 50, 75, 100],
      hasNegative: false,
    };
  }
  const step = computeNiceStep(maxVal - minVal);
  const niceMax = Math.max(step, Math.ceil(maxVal / step) * step);
  const niceMin = Math.floor(minVal / step) * step;
  const pctMin = (100 * niceMin) / niceMax;
  return {
    rDomain: [niceMin, niceMax],
    pctDomain: [pctMin, 100],
    pctTicks: [0, 25, 50, 75, 100],
    hasNegative: true,
  };
}

function getAlignedPnlDomains(
  rValues: number[],
  pctValues: number[],
): {
  rDomain: [number, number];
  pctDomain: [number, number];
  hasNegative: boolean;
} {
  const rMin = Math.min(0, ...rValues);
  const rMax = Math.max(0, ...rValues);
  const pMin = Math.min(0, ...pctValues);
  const pMax = Math.max(0, ...pctValues);
  const hasNegative = rMin < 0 || pMin < 0;

  const rStep = computeNiceStep(rMax - rMin || 4);
  const pStep = computeNiceStep(pMax - pMin || 4);
  let niceRMax = Math.max(rStep, Math.ceil((rMax || rStep) / rStep) * rStep);
  let niceRMin = rMin < 0 ? Math.floor(rMin / rStep) * rStep : 0;
  let nicePMax = Math.max(pStep, Math.ceil((pMax || pStep) / pStep) * pStep);
  let nicePMin = pMin < 0 ? Math.floor(pMin / pStep) * pStep : 0;

  if (hasNegative) {
    const negRatio = Math.max(
      niceRMax > 0 ? Math.abs(niceRMin) / niceRMax : 0,
      nicePMax > 0 ? Math.abs(nicePMin) / nicePMax : 0,
    );
    niceRMin = -(negRatio * niceRMax);
    nicePMin = -(negRatio * nicePMax);
  }

  return {
    rDomain: [niceRMin, niceRMax],
    pctDomain: [nicePMin, nicePMax],
    hasNegative,
  };
}

function SubTabSummaryCard({
  title,
  points,
}: {
  title: string;
  points: string[];
}) {
  if (points.length === 0) return null;
  return (
    <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-5">
      <div className="mb-2.5 flex items-center gap-2">
        <ClipboardList className="h-4 w-4 text-[#1197e2]" />
        <h3 className="text-sm font-semibold text-white">{title}</h3>
      </div>
      <ul className="space-y-1.5 text-xs leading-relaxed text-slate-300">
        {points.map((pt, i) => (
          <li key={i} className="flex items-start gap-2">
            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#1197e2]" />
            <span>{pt}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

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

  const analytics = useMemo(() => {
    const quant = computeQuantSummary(
      trades,
      settings.riskPercentPerTrade,
    );
    const { closedTrades, closedCount, sortedChrono } = quant;

    // 2. Session Performance Comparison
    const sessionData = (['London', 'NY'] as const).map((sess) => {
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
            t.status === 'Trailing SL' && !t.reached3R && t.actualGrowthR > 0,
        ).length,
        fill: '#1197e2',
      },
      {
        name: 'Trailing SL (Loss/BE)',
        value: closedTrades.filter(
          (t) =>
            t.status === 'Trailing SL' && !t.reached3R && t.actualGrowthR <= 0,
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
    settings.partialTriggerR,
    settings.setup1Name,
    settings.setup2Name,
    settings.setup3Name,
    accounts,
    showCombinedLiveTable,
  ]);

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
  const beThreshold = computeBreakevenWinRate(triggerR);
  const signedR = formatSignedR;

  const bestSetup = [...analytics.setupData]
    .filter((s) => s.winRate > 0 || s.growthR !== 0)
    .sort((a, b) => b.growthR - a.growthR)[0];
  const edgeSummaryPoints =
    q.closedCount === 0
      ? ['Close at least one trade to generate a Performance & Edge summary.']
      : [
          `Net return is ${signedR(q.totalGrowthR)} (${q.totalGrowthPct > 0 ? '+' : ''}${q.totalGrowthPct.toFixed(2)}%) across ${q.closedCount} closed trade${q.closedCount === 1 ? '' : 's'}.`,
          `Your win rate excluding BE is ${nonBeWinRate}% (${q.winCount}W / ${q.lossCount}L), compared to the ${beThreshold}% needed to break even at ${triggerR}R.`,
          bestSetup
            ? `Strongest setup: ${bestSetup.name} at ${signedR(bestSetup.growthR)} (${bestSetup.winRate}% win rate).`
            : `Outcome split: ${q.winCount} TP, ${q.beCount} BE, and ${q.lossCount} SL.`,
        ];

  const bestMonth = [...analytics.monthlyPnlData].sort(
    (a, b) => b.growthR - a.growthR,
  )[0];
  const worstMonth = [...analytics.monthlyPnlData]
    .filter((m) => m.growthR < 0)
    .sort((a, b) => a.growthR - b.growthR)[0];
  const riskSummaryPoints =
    q.closedCount === 0
      ? ['Close at least one trade to generate a Time & Risk summary.']
      : [
          `Worst peak-to-trough drawdown is ${q.maxDrawdownR < 0 ? `${q.maxDrawdownR.toFixed(2)}R` : '0.00R'}; ${Math.abs(q.currentDrawdownR) < 1e-9 ? 'you are currently at your equity peak.' : `you are currently ${q.currentDrawdownR.toFixed(2)}R below peak.`}`,
          `Average return is ${signedR(q.meanR)} per trade with a profit factor of ${q.profitFactor === null ? '-' : !Number.isFinite(q.profitFactor) ? 'Infinity' : q.profitFactor.toFixed(2)}.`,
          bestMonth
            ? `Best month: ${bestMonth.month} (${signedR(bestMonth.growthR)})${worstMonth ? `; weakest month: ${worstMonth.month} (${signedR(worstMonth.growthR)}).` : '.'}`
            : 'No monthly breakdown available yet.',
        ];

  const disciplineSeries = useMemo(
    () => computeDisciplineWhatIfSeries(trades),
    [trades],
  );
  const edgeLabSummaryPoints =
    q.closedCount === 0
      ? ['Close at least one trade to generate an Edge Lab summary.']
      : [
          `Expectancy is ${signedR(q.meanR)} per trade (${q.sqnLabel}${q.sqn !== null ? `, SQN ${q.sqn.toFixed(2)}` : ''}).`,
          q.closedCount < 20
            ? `Sample size is ${q.closedCount} closed trades; 20+ closed trades tighten statistical confidence.`
            : q.pValue !== null && q.pValue < 0.05 && q.meanR > 0
              ? `Results are statistically significant (p = ${q.pValue.toFixed(3)}), supporting a real positive edge.`
              : `Statistical p-value is ${q.pValue !== null ? q.pValue.toFixed(3) : '-'}; keep logging consistent setups to confirm edge.`,
          disciplineSeries.ruleBreakCount > 0
            ? `Breaking rules on ${disciplineSeries.ruleBreakCount} trade${disciplineSeries.ruleBreakCount === 1 ? '' : 's'} had a net impact of ${disciplineSeries.ruleBreakCostR > 0 ? `-${disciplineSeries.ruleBreakCostR.toFixed(2)}R` : signedR(-disciplineSeries.ruleBreakCostR)}.`
            : 'Zero rule breaks recorded in this view.',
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
      ? ['Close at least one trade to generate a Discipline & Psychology summary.']
      : [
          `You followed your rules on ${q.rulesFollowedRate.toFixed(0)}% of trades (${rulesYes ? signedR(rulesYes.growthR) : '0.00R'} when following rules${rulesNo && rulesNo.trades > 0 ? ` vs ${signedR(rulesNo.growthR)} when breaking rules` : ''}).`,
          bestPair
            ? `Top pair: ${bestPair.pair} (${signedR(bestPair.growthR)})${worstPair ? `; weakest pair: ${worstPair.pair} (${signedR(worstPair.growthR)}).` : '.'}`
            : 'Log trades across pairs to compare pair performance.',
          analytics.directionData.length > 0
            ? `Direction breakdown: ${analytics.directionData.map((d) => `${d.name} ${signedR(d.growthR)} (${d.winRate}% W)`).join(' · ')}.`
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
        <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-[#222228] bg-[#08080a] p-1">
          {(
            [
              { id: 'edge', label: 'Performance & Edge' },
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
            <TrendingUp className="h-3.5 w-3.5 text-[#1197e2]" />
            <span>Net Return:</span>
            <strong
              className={`tabular-nums ${
                q.totalGrowthR >= 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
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
                          <td className="py-2 text-right">{row.winRate}%</td>
                          <td className="py-2 text-right">
                            {row.expectancy > 0 ? '+' : ''}
                            {row.expectancy}R
                          </td>
                          <td className="py-2 text-right">{row.profitFactor}</td>
                          <td
                            className={`py-2 text-right font-semibold ${
                              row.totalGrowthR >= 0
                                ? 'text-emerald-400'
                                : 'text-rose-400'
                            }`}
                          >
                            {row.totalGrowthR > 0 ? '+' : ''}
                            {row.totalGrowthR}R
                          </td>
                          <td className="py-2 text-right text-rose-400">
                            {row.maxDrawdownR}R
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
            </div>
          </div>

          <SubTabSummaryCard
            title="Plain-English Summary: Performance & Edge"
            points={edgeSummaryPoints}
          />
        </div>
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
                <div className="inline-flex rounded-lg border border-slate-800 bg-[#08080a] p-0.5 text-[11px]">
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
                  <YAxis yAxisId="r" domain={monthlyDomains.rDomain} stroke="#10b981" fontSize={11} tickFormatter={(v: number) => `${v}R`} />
                  <YAxis yAxisId="pct" orientation="right" domain={monthlyDomains.pctDomain} stroke="#06b6d4" fontSize={11} tickFormatter={(v: number) => `${v}%`} />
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
                  <YAxis yAxisId="r" domain={yearlyDomains.rDomain} stroke="#10b981" fontSize={11} tickFormatter={(v: number) => `${v}R`} />
                  <YAxis yAxisId="pct" orientation="right" domain={yearlyDomains.pctDomain} stroke="#1197e2" fontSize={11} tickFormatter={(v: number) => `${v}%`} />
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
                          ? '#10b981'
                          : entry.growthR < 0
                            ? '#f43f5e'
                            : '#eab308';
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
            title="Plain-English Summary: Time, Risk & Monte Carlo"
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
          />
          <SubTabSummaryCard
            title="Plain-English Summary: Edge Lab"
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
                <YAxis yAxisId="r" domain={sessionDomains.rDomain} stroke="#06b6d4" fontSize={11} tickFormatter={(v: number) => `${v}R`} />
                <YAxis yAxisId="pct" orientation="right" domain={sessionDomains.pctDomain} ticks={sessionDomains.pctTicks} stroke="#10b981" fontSize={11} tickFormatter={(v: number) => `${v}%`} />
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
                <YAxis yAxisId="r" domain={setupDomains.rDomain} stroke="#06b6d4" fontSize={11} tickFormatter={(v: number) => `${v}R`} />
                <YAxis yAxisId="pct" orientation="right" domain={setupDomains.pctDomain} ticks={setupDomains.pctTicks} stroke="#10b981" fontSize={11} tickFormatter={(v: number) => `${v}%`} />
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
                  stroke="#94a3b8"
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
                <YAxis yAxisId="r" domain={directionDomains.rDomain} stroke="#10b981" fontSize={11} tickFormatter={(v: number) => `${v}R`} />
                <YAxis yAxisId="pct" orientation="right" domain={directionDomains.pctDomain} ticks={directionDomains.pctTicks} stroke="#06b6d4" fontSize={11} tickFormatter={(v: number) => `${v}%`} />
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
                <YAxis yAxisId="r" domain={rulesDomains.rDomain} stroke="#10b981" fontSize={11} tickFormatter={(v: number) => `${v}R`} />
                <YAxis yAxisId="pct" orientation="right" domain={rulesDomains.pctDomain} ticks={rulesDomains.pctTicks} stroke="#06b6d4" fontSize={11} tickFormatter={(v: number) => `${v}%`} />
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
                <YAxis yAxisId="r" domain={gradeDomains.rDomain} stroke="#10b981" fontSize={11} tickFormatter={(v: number) => `${v}R`} />
                <YAxis yAxisId="pct" orientation="right" domain={gradeDomains.pctDomain} ticks={gradeDomains.pctTicks} stroke="#06b6d4" fontSize={11} tickFormatter={(v: number) => `${v}%`} />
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
                    stroke="#94a3b8"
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
          <div className="min-w-0 overflow-hidden rounded-2xl border border-slate-800 bg-[#101013] p-5 shadow-lg lg:col-span-2">
            <h3 className="mb-3 text-sm font-semibold text-white">
              Market Context Performance Breakdown (Condition · Bias · Liquidity · Structure · News)
            </h3>
            {analytics.contextData.length === 0 ? (
              <div className="flex h-36 items-center justify-center rounded-xl border border-dashed border-slate-800 text-xs text-slate-400">
                Log optional Market Context tags on trades to analyze performance by condition, bias, liquidity, and news impact.
              </div>
            ) : (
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
            )}
          </div>

          <div className="lg:col-span-2">
            <SubTabSummaryCard
              title="Plain-English Summary: Discipline & Psychology"
              points={disciplineSummaryPoints}
            />
          </div>
        </div>
      )}
    </div>
  );
}
