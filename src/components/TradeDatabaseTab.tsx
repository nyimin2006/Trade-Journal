import { type RefObject, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  Copy,
  Edit3,
  Eye,
  Image as ImageIcon,
  Plus,
  Search,
  Sparkles,
  Tag,
  Trash2,
} from 'lucide-react';
import type { ChartSlide, OperatingMode, Trade, UserSettings } from '../types/trade';
import { ConfirmDialog } from './ConfirmDialog';
import { buildChartSlides } from '../utils/image';
import { getSetupLabel } from '../utils/settings';
import { compareDateTimeStrings, formatFixed, normalizeRiskPct } from '../utils/quantMath';
import { formatSignedR } from '../utils/formatters';

interface TradeDatabaseTabProps {
  trades: Trade[];
  settings: UserSettings;
  activeMode: OperatingMode;
  availableTags: string[];
  hasDemoTrades: boolean;
  hasActiveFilters?: boolean;
  isCombinedLiveView?: boolean;
  accountNameById?: Map<string, string>;
  searchInputRef?: RefObject<HTMLInputElement | null>;
  autoFocusSearch?: boolean;
  onAutoFocusHandled?: () => void;
  onResetFilters?: () => void;
  onInspectTrade: (trade: Trade, orderedTrades?: Trade[]) => void;
  onEditTrade: (trade: Trade) => void;
  onQuickCloseTrade?: (
    trade: Trade,
    outcome: 'TP Hit' | 'BE Hit' | 'SL Hit',
  ) => Promise<void>;
  onDuplicateTrade: (trade: Trade) => void;
  onDeleteTrade: (id: number) => void;
  onBulkDelete: (ids: number[]) => Promise<boolean | void>;
  onBulkAddTag: (ids: number[], tag: string) => Promise<boolean | void>;
  onLogTrade: () => void;
  onLoadSampleData: () => Promise<void>;
  onClearSampleData: () => Promise<void>;
  onOpenLightbox: (slides: ChartSlide[], initialIndex: number) => void;
}

type SortField = 'dateTime' | 'actualGrowthR';
type SortDirection = 'asc' | 'desc';

function formatDisplayDate(iso: string): string {
  if (!iso) return '-';
  const trimmed = iso.trim();
  const dateOnlyMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnlyMatch) {
    const localDate = new Date(
      Number(dateOnlyMatch[1]),
      Number(dateOnlyMatch[2]) - 1,
      Number(dateOnlyMatch[3]),
    );
    return Number.isNaN(localDate.getTime())
      ? iso
      : localDate.toLocaleDateString(undefined, {
          month: 'short',
          day: '2-digit',
          year: 'numeric',
        });
  }
  const dateTimePrefixMatch = trimmed.match(
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/,
  );
  if (dateTimePrefixMatch) {
    const localDateTime = new Date(
      Number(dateTimePrefixMatch[1]),
      Number(dateTimePrefixMatch[2]) - 1,
      Number(dateTimePrefixMatch[3]),
      Number(dateTimePrefixMatch[4]),
      Number(dateTimePrefixMatch[5]),
    );
    if (!Number.isNaN(localDateTime.getTime())) {
      return localDateTime.toLocaleString(undefined, {
        month: 'short',
        day: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    }
  }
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
  activeMode,
  availableTags,
  hasDemoTrades,
  hasActiveFilters = false,
  isCombinedLiveView = false,
  accountNameById,
  searchInputRef,
  autoFocusSearch = false,
  onAutoFocusHandled,
  onResetFilters,
  onInspectTrade,
  onEditTrade,
  onQuickCloseTrade,
  onDuplicateTrade,
  onDeleteTrade,
  onBulkDelete,
  onBulkAddTag,
  onLogTrade,
  onLoadSampleData,
  onClearSampleData,
  onOpenLightbox,
}: TradeDatabaseTabProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [sortField, setSortField] = useState<SortField>('dateTime');
  const [sortDir, setSortDir] = useState<SortDirection>('desc');
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [closingTradeIds, setClosingTradeIds] = useState<Set<number>>(
    () => new Set(),
  );
  const [bulkTag, setBulkTag] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);

  const topScrollRef = useRef<HTMLDivElement>(null);
  const tableScrollRef = useRef<HTMLDivElement>(null);
  const tableRef = useRef<HTMLTableElement>(null);
  const syncingScrollRef = useRef<'top' | 'table' | null>(null);
  const [tableScrollWidth, setTableScrollWidth] = useState(0);
  const [hasHorizontalOverflow, setHasHorizontalOverflow] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<
    | { kind: 'single'; id: number }
    | { kind: 'bulk'; ids: number[] }
    | null
  >(null);

  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  useEffect(() => {
    if (availableTags && bulkTag && !availableTags.includes(bulkTag)) {
      setBulkTag('');
    }
  }, [availableTags, bulkTag]);

  useEffect(() => {
    if (!autoFocusSearch) return;
    searchInputRef?.current?.focus();
    onAutoFocusHandled?.();
  }, [autoFocusSearch, onAutoFocusHandled, searchInputRef]);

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
            t.notes.toLowerCase().includes(q) ||
            (t.tags ?? []).some((tag) => tag.toLowerCase().includes(q)),
        )
      : trades;

    return [...filtered].sort((a, b) => {
      if (sortField === 'dateTime') {
        const cmp = compareDateTimeStrings(a.dateTime, b.dateTime);
        return sortDir === 'desc' ? -cmp : cmp;
      }
      const cmp = a.actualGrowthR - b.actualGrowthR;
      return sortDir === 'desc' ? -cmp : cmp;
    });
  }, [trades, searchQuery, sortField, sortDir]);

  useEffect(() => {
    const validIds = new Set(
      displayedTrades
        .map((t) => t.id)
        .filter((id): id is number => id !== undefined),
    );
    setSelectedIds((prev) => prev.filter((id) => validIds.has(id)));
  }, [displayedTrades]);

  const hasTrades = trades.length > 0;

  useEffect(() => {
    const container = tableScrollRef.current;
    const table = tableRef.current;
    if (!container || !table) return;

    const measure = () => {
      const nextWidth = table.scrollWidth;
      setTableScrollWidth(nextWidth);
      setHasHorizontalOverflow(nextWidth > container.clientWidth + 1);
    };

    measure();
    const observer =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    observer?.observe(container);
    observer?.observe(table);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [hasTrades, displayedTrades.length]);

  const handleTopScroll = () => {
    if (syncingScrollRef.current === 'table') {
      syncingScrollRef.current = null;
      return;
    }
    const top = topScrollRef.current;
    const tableContainer = tableScrollRef.current;
    if (!top || !tableContainer) return;
    const prev = tableContainer.scrollLeft;
    tableContainer.scrollLeft = top.scrollLeft;
    if (tableContainer.scrollLeft !== prev) {
      syncingScrollRef.current = 'top';
    }
  };

  const handleTableScroll = () => {
    if (syncingScrollRef.current === 'top') {
      syncingScrollRef.current = null;
      return;
    }
    const top = topScrollRef.current;
    const tableContainer = tableScrollRef.current;
    if (!top || !tableContainer) return;
    const prev = top.scrollLeft;
    top.scrollLeft = tableContainer.scrollLeft;
    if (top.scrollLeft !== prev) {
      syncingScrollRef.current = 'table';
    }
  };

  const displayedIds = useMemo(
    () =>
      displayedTrades
        .map((t) => t.id)
        .filter((id): id is number => id !== undefined),
    [displayedTrades],
  );
  const slidesByKey = useMemo(() => {
    const map = new Map<string, ChartSlide[]>();
    displayedTrades.forEach((t, idx) => {
      const k = String(t.id ?? `${t.dateTime}-${t.pair}-${idx}`);
      map.set(k, buildChartSlides(t));
    });
    return map;
  }, [displayedTrades]);

  const allSelected =
    displayedIds.length > 0 &&
    displayedIds.every((id) => selectedIdSet.has(id));

  const toggleSelectOne = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  };

  const toggleSelectAll = () => {
    if (allSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(displayedIds);
    }
  };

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
      <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-800 bg-[#101013]/60 px-6 py-20 text-center">
        <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-cyan-500/10 text-cyan-400">
          <Plus className="h-7 w-7" />
        </div>
        <h3 className="text-lg font-semibold text-white">
          {hasActiveFilters ? 'No Trades Match Active Filters' : 'No Trades Found'}
        </h3>
        <p className="mt-1 max-w-md text-sm text-slate-400">
          {hasActiveFilters
            ? 'Adjust or reset your active filters to see logged trades in this view.'
            : 'Log your first Forex or Crypto execution, or paste your M15/1M TradingView charts.'}
        </p>
        <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
          {hasActiveFilters && onResetFilters ? (
            <button
              type="button"
              onClick={onResetFilters}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0c7ec0] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#0a6ca6]"
            >
              <span>Reset All Filters</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={onLogTrade}
                className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400"
              >
                <Plus className="h-4 w-4" />
                <span>Log First Trade</span>
              </button>
              {activeMode === 'rr' && (
                <button
                  type="button"
                  onClick={onLoadSampleData}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 px-4 py-2 text-xs font-semibold text-sky-200 transition hover:bg-sky-500/20"
                >
                  <Sparkles className="h-4 w-4 text-sky-300" />
                  <span>Load 24 Sample Trades</span>
                </button>
              )}
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-[calc(100dvh-96px)] min-h-[420px] flex-col gap-4">
      {/* Search Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative w-full sm:max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
          <input
            ref={searchInputRef}
            type="search"
            spellCheck={false}
            autoComplete="off"
            aria-label="Search trades by pair, tag, or notes"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search pair, tag, or notes ( / )..."
            className="w-full rounded-xl border border-[#222228] bg-[#101013] py-2 pl-9 pr-3 text-xs text-slate-100 placeholder:text-slate-400 outline-none transition focus:border-cyan-500 focus-visible:ring-2 focus-visible:ring-cyan-400"
          />
        </div>
        <div className="flex items-center gap-3 text-xs text-slate-400">
          {activeMode === 'rr' && hasDemoTrades && (
            <button
              type="button"
              onClick={onClearSampleData}
              className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-[11px] font-medium text-rose-300 transition hover:bg-rose-500/20"
            >
              <Trash2 className="h-3 w-3" />
              <span>Clear Sample Data</span>
            </button>
          )}
          <span>
            Showing{' '}
            <strong className="tabular-nums text-slate-200">
              {displayedTrades.length}
            </strong>{' '}
            trade{displayedTrades.length === 1 ? '' : 's'}
          </span>
        </div>
      </div>

      {/* Bulk Actions Bar */}
      {selectedIds.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-4 py-2.5 text-xs">
          <div className="flex items-center gap-2 font-semibold text-cyan-200">
            <span className="tabular-nums">{selectedIds.length} selected</span>
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="rounded border border-slate-700 bg-[#08080a] px-2 py-0.5 text-[11px] font-medium text-slate-300 hover:text-white"
            >
              Clear
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1">
              <Tag className="h-3.5 w-3.5 text-cyan-400" />
              <select
                aria-label="Bulk tag"
                value={bulkTag}
                onChange={(e) => setBulkTag(e.target.value)}
                className="rounded-lg border border-slate-700 bg-[#08080a] px-2 py-1 text-[11px] text-slate-200 outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
              >
                <option value="">Add tag...</option>
                {availableTags.map((tag) => (
                  <option key={tag} value={tag}>
                    {tag}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={!bulkTag || bulkBusy}
                onClick={async () => {
                  if (!bulkTag) return;
                  setBulkBusy(true);
                  try {
                    const ok = await onBulkAddTag(selectedIds, bulkTag);
                    if (ok !== false) {
                      setBulkTag('');
                    }
                  } finally {
                    setBulkBusy(false);
                  }
                }}
                className="rounded-lg bg-cyan-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-40"
              >
                {bulkBusy ? 'Applying...' : 'Apply'}
              </button>
            </div>

            <button
              type="button"
              disabled={bulkBusy}
              onClick={() =>
                setPendingDelete({ kind: 'bulk', ids: [...selectedIds] })
              }
              className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-[11px] font-semibold text-rose-300 transition hover:bg-rose-500/25 disabled:opacity-40"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Delete Selected</span>
            </button>
          </div>
        </div>
      )}

      {/* Table */}
      <div className="card-sheen flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-[#222228] bg-[#101013]">
        {hasHorizontalOverflow && (
          <div
            ref={topScrollRef}
            onScroll={handleTopScroll}
            aria-label="Horizontal table scroll"
            className="overflow-x-auto overscroll-x-contain border-b border-[#222228] bg-[#08080a]/80"
          >
            <div style={{ width: tableScrollWidth, height: 10 }} />
          </div>
        )}
        <div
          ref={tableScrollRef}
          onScroll={handleTableScroll}
          className="relative min-h-0 flex-1 overflow-auto overscroll-contain"
        >
          <table
            ref={tableRef}
            className="w-full min-w-[960px] border-collapse text-left text-xs"
          >
            <thead className="sticky top-0 z-10">
              <tr className="border-b border-[#222228] bg-[#08080a] text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                <th className="w-10 px-3 py-3 text-center">
                  <input
                    type="checkbox"
                    aria-label="Select all displayed trades"
                    checked={allSelected}
                    onChange={toggleSelectAll}
                    className="h-3.5 w-3.5 rounded border-slate-600 bg-[#101013] accent-cyan-500"
                  />
                </th>
                <th
                  className="px-3.5 py-3"
                  aria-sort={
                    sortField === 'dateTime'
                      ? sortDir === 'asc'
                        ? 'ascending'
                        : 'descending'
                      : 'none'
                  }
                >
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
                <th className="px-3 py-3">Outcome</th>
                <th
                  className="px-3 py-3"
                  aria-sort={
                    sortField === 'actualGrowthR'
                      ? sortDir === 'asc'
                        ? 'ascending'
                        : 'descending'
                      : 'none'
                  }
                >
                  <button
                    type="button"
                    onClick={() => toggleSort('actualGrowthR')}
                    className="inline-flex items-center gap-1 hover:text-white"
                  >
                    <span>Result (R)</span>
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
              {displayedTrades.length === 0 ? (
                <tr>
                  <td
                    colSpan={11}
                    className="px-4 py-10 text-center text-xs text-slate-400"
                  >
                    No trades match search &ldquo;{searchQuery.trim()}&rdquo;.{' '}
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      className="font-semibold text-cyan-300 underline"
                    >
                      Clear search
                    </button>
                  </td>
                </tr>
              ) : (
                displayedTrades.map((trade, rowIdx) => {
                  const rawPct =
                    trade.actualGrowthR *
                    normalizeRiskPct(settings.riskPercentPerTrade);
                  const pct = formatFixed(Math.abs(rawPct) < 1e-9 ? 0 : rawPct);
                  const chartsLabel = formatChartsBadge(trade);
                  const slideKey = String(
                    trade.id ?? `${trade.dateTime}-${trade.pair}-${rowIdx}`,
                  );
                  const slides = slidesByKey.get(slideKey) ?? [];
                  const accountLabel =
                    isCombinedLiveView &&
                    trade.mode === 'live_account' &&
                    trade.accountId
                      ? accountNameById?.get(trade.accountId)
                      : undefined;

                  const statusStyles: Record<Trade['status'], string> = {
                    'TP Hit':
                      'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
                    'SL Hit': 'bg-rose-500/15 text-rose-400 border-rose-500/30',
                    'BE Hit':
                      'bg-amber-500/15 text-amber-400 border-amber-500/30',
                    'Trailing SL':
                      'bg-sky-500/15 text-sky-300 border-sky-500/30',
                    Running: 'bg-blue-500/15 text-blue-400 border-blue-500/30',
                  };

                  return (
                    <tr
                      key={slideKey}
                      tabIndex={0}
                      onClick={() => onInspectTrade(trade, displayedTrades)}
                      onKeyDown={(e) => {
                        if (
                          (e.key === 'Enter' || e.key === ' ') &&
                          e.target === e.currentTarget
                        ) {
                          e.preventDefault();
                          onInspectTrade(trade, displayedTrades);
                        }
                      }}
                      className="cursor-pointer transition hover:bg-slate-800/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-cyan-400"
                    >
                      <td
                        className="px-3 py-3 text-center"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {trade.id !== undefined && (
                          <input
                            type="checkbox"
                            aria-label={`Select ${trade.pair}`}
                            checked={selectedIdSet.has(trade.id)}
                            onChange={() =>
                              trade.id !== undefined && toggleSelectOne(trade.id)
                            }
                            className="h-3.5 w-3.5 rounded border-slate-600 bg-[#101013] accent-cyan-500"
                          />
                        )}
                      </td>
                      <td className="tabular-nums whitespace-nowrap px-3.5 py-3 text-slate-300">
                        {formatDisplayDate(trade.dateTime)}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">
                        <div className="flex items-center gap-1.5">
                          <span className="rounded-md bg-slate-800 px-2 py-0.5 font-bold tracking-wide text-white">
                            {trade.pair}
                          </span>
                          {trade.direction && (
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                trade.direction === 'Long'
                                  ? 'bg-emerald-500/15 text-emerald-300'
                                  : 'bg-rose-500/15 text-rose-300'
                              }`}
                            >
                              {trade.direction}
                            </span>
                          )}
                          {accountLabel && (
                            <span
                              title={accountLabel}
                              className="max-w-[140px] truncate rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300"
                            >
                              {accountLabel}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                            trade.session === 'London'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : trade.session === 'NY'
                                ? 'bg-blue-500/15 text-blue-300'
                                : trade.session === 'Asia'
                                  ? 'bg-amber-500/15 text-amber-300'
                                  : 'bg-teal-500/15 text-teal-300'
                          }`}
                        >
                          {trade.session}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 text-slate-300">
                        <div className="flex items-center gap-1.5">
                          <span>{getSetupLabel(trade.setup, settings)}</span>
                          {trade.grade && (
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                trade.grade === 'A+'
                                  ? 'bg-emerald-500/15 text-emerald-300'
                                  : trade.grade === 'A'
                                    ? 'bg-cyan-500/15 text-cyan-300'
                                    : trade.grade === 'B'
                                      ? 'bg-amber-500/15 text-amber-300'
                                      : 'bg-rose-500/15 text-rose-300'
                              }`}
                            >
                              {trade.grade}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">
                        {trade.status === 'Trailing SL' && trade.reached3R ? (
                          <span className="inline-flex rounded-full border border-sky-500/30 bg-sky-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-sky-300">
                            {trade.closedRR !== undefined
                              ? `${settings.partialTriggerR}R + Trailing SL (${trade.closedRR}R)`
                              : `${settings.partialTriggerR}R + Trailing SL`}
                          </span>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            <span
                              className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${statusStyles[trade.status]}`}
                            >
                              {trade.status === 'Trailing SL' &&
                              trade.closedRR !== undefined
                                ? `Trailing SL (${trade.closedRR}R)`
                                : trade.status}
                            </span>
                            {trade.status === 'Running' &&
                              trade.id !== undefined &&
                              onQuickCloseTrade && (
                                <div className="inline-flex items-center gap-1">
                                  {(
                                    [
                                      {
                                        outcome: 'TP Hit',
                                        label: 'TP',
                                        cls: 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25',
                                      },
                                      {
                                        outcome: 'BE Hit',
                                        label: 'BE',
                                        cls: 'border-amber-500/40 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25',
                                      },
                                      {
                                        outcome: 'SL Hit',
                                        label: 'SL',
                                        cls: 'border-rose-500/40 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25',
                                      },
                                    ] as const
                                  ).map((btn) => (
                                    <button
                                      key={btn.outcome}
                                      type="button"
                                      disabled={
                                        trade.id !== undefined &&
                                        closingTradeIds.has(trade.id)
                                      }
                                      title={`Close as ${btn.outcome}`}
                                      aria-label={`Close ${trade.pair} as ${btn.outcome}`}
                                      onClick={async (e) => {
                                        e.stopPropagation();
                                        if (
                                          trade.id === undefined ||
                                          !onQuickCloseTrade
                                        ) {
                                          return;
                                        }
                                        const tradeId = trade.id;
                                        setClosingTradeIds((prev) => {
                                          const next = new Set(prev);
                                          next.add(tradeId);
                                          return next;
                                        });
                                        try {
                                          await onQuickCloseTrade(
                                            trade,
                                            btn.outcome,
                                          );
                                        } catch {
                                          // Handled via parent toast
                                        } finally {
                                          setClosingTradeIds((prev) => {
                                            const next = new Set(prev);
                                            next.delete(tradeId);
                                            return next;
                                          });
                                        }
                                      }}
                                      className={`rounded border px-1.5 py-0.5 text-[10px] font-bold transition disabled:opacity-40 ${btn.cls}`}
                                    >
                                      {btn.label}
                                    </button>
                                  ))}
                                </div>
                              )}
                          </div>
                        )}
                      </td>
                      <td className="tabular-nums whitespace-nowrap px-3 py-3 font-semibold">
                        <span
                          className={
                            trade.actualGrowthR > 0
                              ? 'text-emerald-400'
                              : trade.actualGrowthR < 0
                                ? 'text-rose-400'
                                : 'text-slate-300'
                          }
                        >
                          {formatSignedR(trade.actualGrowthR)} (
                          {!pct.startsWith('-') && Number.parseFloat(pct) > 0
                            ? '+'
                            : ''}
                          {pct}%)
                        </span>
                      </td>
                      <td className="px-3 py-3 text-center">
                        <span className="relative inline-flex items-center justify-center">
                          {trade.followedRules ? (
                            <>
                              <CheckCircle2
                                className="mx-auto h-4 w-4 text-emerald-400"
                                aria-hidden="true"
                              />
                              <span className="sr-only">Followed rules</span>
                            </>
                          ) : (
                            <>
                              <AlertTriangle
                                className="mx-auto h-4 w-4 text-rose-400"
                                aria-hidden="true"
                              />
                              <span className="sr-only">Broke rules</span>
                            </>
                          )}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3 py-3">
                        {chartsLabel ? (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (slides.length > 0) {
                                onOpenLightbox(slides, 0);
                              } else {
                                onEditTrade(trade);
                              }
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800/80 px-2 py-0.5 text-[11px] font-medium text-cyan-300 transition hover:border-cyan-500/50 hover:bg-slate-800"
                          >
                            <ImageIcon className="h-3 w-3" />
                            <span>{chartsLabel}</span>
                          </button>
                        ) : (
                          <span className="text-slate-400">-</span>
                        )}
                      </td>
                      <td
                        className="max-w-[220px] px-3 py-3 text-slate-400"
                        title={trade.notes}
                      >
                        <div className="flex min-w-0 flex-col gap-1">
                          {trade.tags && trade.tags.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1">
                              {trade.tags.slice(0, 2).map((tag) => (
                                <span
                                  key={tag}
                                  className="max-w-[140px] truncate rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-cyan-200"
                                >
                                  {tag}
                                </span>
                              ))}
                              {trade.tags.length > 2 && (
                                <span className="tabular-nums text-[10px] text-slate-400">
                                  +{trade.tags.length - 2}
                                </span>
                              )}
                            </div>
                          )}
                          <span className="truncate">{trade.notes || '-'}</span>
                        </div>
                      </td>
                      <td className="whitespace-nowrap px-3.5 py-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            title="Inspect trade"
                            aria-label={`Inspect ${trade.pair} trade`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onInspectTrade(trade, displayedTrades);
                            }}
                            className="rounded-lg p-2 text-slate-400 transition hover:bg-slate-800 hover:text-cyan-300 sm:p-1.5"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            title="Duplicate trade"
                            aria-label={`Duplicate ${trade.pair} trade`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onDuplicateTrade(trade);
                            }}
                            className="rounded-lg p-2 text-slate-400 transition hover:bg-slate-800 hover:text-emerald-300 sm:p-1.5"
                          >
                            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            title="Edit trade"
                            aria-label={`Edit ${trade.pair} trade`}
                            onClick={(e) => {
                              e.stopPropagation();
                              onEditTrade(trade);
                            }}
                            className="rounded-lg p-2 text-slate-400 transition hover:bg-slate-800 hover:text-cyan-300 sm:p-1.5"
                          >
                            <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            disabled={bulkBusy}
                            title="Delete trade"
                            aria-label={`Delete ${trade.pair} trade`}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (trade.id !== undefined) {
                                setPendingDelete({
                                  kind: 'single',
                                  id: trade.id,
                                });
                              }
                            }}
                            className="rounded-lg p-2 text-slate-400 transition hover:bg-slate-800 hover:text-rose-400 disabled:opacity-40 sm:p-1.5"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
      {pendingDelete && (
        <ConfirmDialog
          title={
            pendingDelete.kind === 'bulk'
              ? `Delete ${pendingDelete.ids.length} Selected Trade${pendingDelete.ids.length === 1 ? '' : 's'}?`
              : 'Delete Trade?'
          }
          message="You can undo this deletion for 6 seconds from the toast notification."
          confirmLabel="Delete"
          tone="danger"
          busy={bulkBusy}
          onCancel={() => setPendingDelete(null)}
          onConfirm={async () => {
            if (pendingDelete.kind === 'single') {
              onDeleteTrade(pendingDelete.id);
              setPendingDelete(null);
              return;
            }
            setBulkBusy(true);
            try {
              const ok = await onBulkDelete(pendingDelete.ids);
              if (ok !== false) {
                setSelectedIds([]);
              }
            } finally {
              setBulkBusy(false);
              setPendingDelete(null);
            }
          }}
        />
      )}
    </div>
  );
}
