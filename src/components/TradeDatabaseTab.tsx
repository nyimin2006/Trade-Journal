import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  Edit3,
  Image as ImageIcon,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import type { ChartSlide, Trade, UserSettings } from '../types/trade';
import { getSetupLabel } from '../utils/settings';
import { buildChartSlides } from './TradeModal';

interface TradeDatabaseTabProps {
  trades: Trade[];
  settings: UserSettings;
  onEditTrade: (trade: Trade) => void;
  onDeleteTrade: (id: number) => void;
  onLogTrade: () => void;
  onOpenLightbox: (slides: ChartSlide[], initialIndex: number) => void;
}

type SortField = 'dateTime' | 'actualGrowthR';
type SortDirection = 'asc' | 'desc';

function formatDisplayDate(iso: string): string {
  if (!iso) return '-';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatChartsBadge(trade: Trade): string {
  const hasM15 = Boolean(trade.m15Chart.trim());
  const m1Count = trade.m1Charts.filter((c) => c.trim()).length;
  const parts: string[] = [];
  if (hasM15) parts.push('M15');
  if (m1Count > 0) parts.push(`${m1Count}x 1M`);
  return parts.join(' + ');
}

export function TradeDatabaseTab({
  trades,
  settings,
  onEditTrade,
  onDeleteTrade,
  onLogTrade,
  onOpenLightbox,
}: TradeDatabaseTabProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [sortField, setSortField] = useState<SortField>('dateTime');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortField(field);
      setSortDir('desc');
    }
  };

  const displayedTrades = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = q
      ? trades.filter(
          (t) =>
            t.pair.toLowerCase().includes(q) ||
            t.notes.toLowerCase().includes(q),
        )
      : trades;

    return [...filtered].sort((a, b) => {
      if (sortField === 'dateTime') {
        const cmp = a.dateTime.localeCompare(b.dateTime);
        return sortDir === 'desc' ? -cmp : cmp;
      }
      const cmp = a.actualGrowthR - b.actualGrowthR;
      return sortDir === 'desc' ? -cmp : cmp;
    });
  }, [trades, searchQuery, sortField, sortDir]);

  const renderSortIcon = (field: SortField) => {
    if (sortField !== field) {
      return <ArrowUpDown className="h-3.5 w-3.5 text-slate-500" />;
    }
    return sortDir === 'desc' ? (
      <ArrowDown className="h-3.5 w-3.5 text-cyan-400" />
    ) : (
      <ArrowUp className="h-3.5 w-3.5 text-cyan-400" />
    );
  };

  if (trades.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-800 bg-[#0b1120]/60 px-6 py-20 text-center">
        <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-cyan-500/10 text-cyan-400">
          <Plus className="h-7 w-7" />
        </div>
        <h3 className="text-lg font-semibold text-white">No Trades Found</h3>
        <p className="mt-1 max-w-md text-sm text-slate-400">
          Log your first Forex or Crypto execution, paste your M15/1M TradingView charts, or adjust your active filters.
        </p>
        <button
          type="button"
          onClick={onLogTrade}
          className="mt-5 inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400"
        >
          <Plus className="h-4 w-4" />
          <span>Log First Trade</span>
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full sm:max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by pair or notes..."
            className="w-full rounded-xl border border-slate-800 bg-[#0b1120] py-2 pl-9 pr-3 text-xs text-slate-100 placeholder:text-slate-500 outline-none transition focus:border-cyan-500"
          />
        </div>
        <span className="text-xs text-slate-400">
          Showing <strong className="text-slate-200">{displayedTrades.length}</strong>{' '}
          trade{displayedTrades.length === 1 ? '' : 's'}
        </span>
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-2xl border border-slate-800/90 bg-[#0b1120] shadow-xl">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1150px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-[#070b14]/80 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                <th className="px-3.5 py-3">
                  <button
                    type="button"
                    onClick={() => toggleSort('dateTime')}
                    className="inline-flex items-center gap-1 hover:text-white"
                  >
                    <span>Date &amp; Time</span>
                    {renderSortIcon('dateTime')}
                  </button>
                </th>
                <th className="px-3 py-3">Pair</th>
                <th className="px-3 py-3">Session</th>
                <th className="px-3 py-3">Setup</th>
                <th className="px-3 py-3">Aimed RR</th>
                <th className="px-3 py-3">3R Partial</th>
                <th className="px-3 py-3">Max RR (MFE)</th>
                <th className="px-3 py-3">Status</th>
                <th className="px-3 py-3">
                  <button
                    type="button"
                    onClick={() => toggleSort('actualGrowthR')}
                    className="inline-flex items-center gap-1 hover:text-white"
                  >
                    <span>Actual Growth</span>
                    {renderSortIcon('actualGrowthR')}
                  </button>
                </th>
                <th className="px-3 py-3 text-center">Rules</th>
                <th className="px-3 py-3">Charts</th>
                <th className="px-3 py-3">Notes Preview</th>
                <th className="px-3.5 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {displayedTrades.map((trade) => {
                const pct = (
                  trade.actualGrowthR * settings.riskPercentPerTrade
                ).toFixed(2);
                const chartsLabel = formatChartsBadge(trade);
                const slides = buildChartSlides(trade);

                const statusStyles: Record<Trade['status'], string> = {
                  'TP Hit': 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
                  'SL Hit': 'bg-rose-500/15 text-rose-400 border-rose-500/30',
                  'BE Hit': 'bg-amber-500/15 text-amber-400 border-amber-500/30',
                  'Trailing SL': 'bg-violet-500/15 text-violet-300 border-violet-500/30',
                  Running: 'bg-blue-500/15 text-blue-400 border-blue-500/30',
                };

                return (
                  <tr
                    key={trade.id ?? `${trade.dateTime}-${trade.pair}`}
                    onClick={() => onEditTrade(trade)}
                    className="cursor-pointer transition hover:bg-slate-800/40"
                  >
                    <td className="whitespace-nowrap px-3.5 py-3 text-slate-300">
                      {formatDisplayDate(trade.dateTime)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3">
                      <span className="rounded-md bg-slate-800 px-2 py-0.5 font-bold tracking-wide text-white">
                        {trade.pair}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                          trade.session === 'London'
                            ? 'bg-blue-500/15 text-blue-300'
                            : 'bg-purple-500/15 text-purple-300'
                        }`}
                      >
                        {trade.session}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-slate-300">
                      {getSetupLabel(trade.setup, settings)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 font-medium text-slate-200">
                      {trade.aimedRR}R
                    </td>
                    <td className="whitespace-nowrap px-3 py-3">
                      {trade.reached3R ? (
                        <span className="rounded-full bg-cyan-500/15 px-2 py-0.5 text-[11px] font-semibold text-cyan-300">
                          3R Secured
                        </span>
                      ) : (
                        <span className="text-slate-600">-</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 text-slate-300">
                      {trade.maxPotentialRR !== undefined
                        ? `${trade.maxPotentialRR}R`
                        : '-'}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3">
                      <span
                        className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${statusStyles[trade.status]}`}
                      >
                        {trade.status === 'Trailing SL' &&
                        trade.closedRR !== undefined
                          ? `Trailing SL (${trade.closedRR}R)`
                          : trade.status}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-3 py-3 font-semibold">
                      <span
                        className={
                          trade.actualGrowthR > 0
                            ? 'text-emerald-400'
                            : trade.actualGrowthR < 0
                              ? 'text-rose-400'
                              : 'text-slate-300'
                        }
                      >
                        {trade.actualGrowthR > 0 ? '+' : ''}
                        {trade.actualGrowthR}R ({trade.actualGrowthR > 0 ? '+' : ''}
                        {pct}%)
                      </span>
                    </td>
                    <td className="px-3 py-3 text-center">
                      {trade.followedRules ? (
                        <CheckCircle2 className="mx-auto h-4 w-4 text-emerald-400" />
                      ) : (
                        <AlertTriangle className="mx-auto h-4 w-4 text-rose-400" />
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-3">
                      {chartsLabel ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenLightbox(slides, 0);
                          }}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800/80 px-2 py-0.5 text-[11px] font-medium text-cyan-300 transition hover:border-cyan-500/50 hover:bg-slate-800"
                        >
                          <ImageIcon className="h-3 w-3" />
                          <span>{chartsLabel}</span>
                        </button>
                      ) : (
                        <span className="text-slate-600">-</span>
                      )}
                    </td>
                    <td
                      className="max-w-[180px] truncate px-3 py-3 text-slate-400"
                      title={trade.notes}
                    >
                      {trade.notes || '-'}
                    </td>
                    <td className="whitespace-nowrap px-3.5 py-3 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          title="Edit trade"
                          onClick={(e) => {
                            e.stopPropagation();
                            onEditTrade(trade);
                          }}
                          className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-cyan-300"
                        >
                          <Edit3 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          title="Delete trade"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (
                              trade.id !== undefined &&
                              window.confirm('Delete this trade permanently?')
                            ) {
                              onDeleteTrade(trade.id);
                            }
                          }}
                          className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
