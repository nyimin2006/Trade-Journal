import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  ImageDown,
  NotebookPen,
  Save,
  Trash2,
  X,
} from 'lucide-react';
import type {
  DailyNote,
  DailyNoteMood,
  Trade,
  TradingAccount,
} from '../types/trade';
import {
  extractDateKey,
  formatFixed,
  normalizeRiskPct,
  round2,
} from '../utils/quantMath';
import { clampText, DB_MAX_NOTE_LEN } from '../lib/dbLimits';
import { formatLocalDateKey, formatMonthWeekOrdinal } from '../utils/formatters';
import {
  exportMonthlyCalendarPng,
  exportWeeklyRecapPng,
} from '../utils/shareCardPng';

interface CalendarPnlCardProps {
  trades: Trade[];
  riskPercentPerTrade: number;
  dailyNotes: DailyNote[];
  scopeKey?: string;
  isCombinedLiveView?: boolean;
  accounts?: TradingAccount[];
  brandName?: string;
  scopeLabel?: string;
  partialTriggerR?: number;
  onSaveNote: (note: DailyNote) => Promise<boolean | void>;
  onDeleteNote: (
    date: string,
    accountId?: string | null,
  ) => Promise<boolean | void>;
  onSelectDay?: (dateStr: string) => void;
}

interface DayStats {
  growthR: number;
  growthPct: number;
  count: number;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MOODS: readonly DailyNoteMood[] = [
  'Disciplined',
  'Neutral',
  'Tilted',
] as const;

function toLocalDateKey(iso: string): string | null {
  const key = extractDateKey(iso);
  return key || null;
}

function getCurrentYearMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function shiftYearMonth(ym: string, delta: number): string {
  const [yStr, mStr] = ym.split('-');
  const date = new Date(Number(yStr), Number(mStr) - 1 + delta, 1);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
}

export function CalendarPnlCard({
  trades,
  riskPercentPerTrade,
  dailyNotes,
  scopeKey = 'default',
  isCombinedLiveView = false,
  accounts = [],
  brandName = 'EdgeJournal',
  scopeLabel = 'R:R Mode',
  partialTriggerR = 3,
  onSaveNote,
  onDeleteNote,
  onSelectDay,
}: CalendarPnlCardProps) {
  const safeRiskPct = normalizeRiskPct(riskPercentPerTrade);

  const { dailyMap, rawDailyMap, latestMonth } = useMemo(() => {
    const rawMap = new Map<string, { rawR: number; count: number }>();
    let latest = '';

    trades.forEach((t) => {
      if (t.status === 'Running') return;
      const key = toLocalDateKey(t.dateTime);
      if (!key) return;
      if (key > latest) latest = key;
      const prev = rawMap.get(key) ?? { rawR: 0, count: 0 };
      rawMap.set(key, {
        rawR: prev.rawR + t.actualGrowthR,
        count: prev.count + 1,
      });
    });

    const map = new Map<string, DayStats>();
    rawMap.forEach((v, key) => {
      map.set(key, {
        growthR: round2(v.rawR),
        growthPct: round2(v.rawR * safeRiskPct),
        count: v.count,
      });
    });

    return {
      dailyMap: map,
      rawDailyMap: rawMap,
      latestMonth: latest ? latest.slice(0, 7) : getCurrentYearMonth(),
    };
  }, [trades, safeRiskPct]);

  const notesByDate = useMemo(() => {
    const map = new Map<string, DailyNote[]>();
    dailyNotes.forEach((n) => {
      const list = map.get(n.date) ?? [];
      list.push(n);
      map.set(n.date, list);
    });
    return map;
  }, [dailyNotes]);

  const liveAccountOptions = useMemo(
    () => accounts.filter((a) => !a.deletedAt && !a.isArchived),
    [accounts],
  );
  const accountNameById = useMemo(
    () => new Map(accounts.map((a) => [a.id, a.name])),
    [accounts],
  );

  const [viewMonth, setViewMonth] = useState(latestMonth);
  const [selectedReviewTarget, setSelectedReviewTarget] = useState<{
    key: string; // 'YYYY-MM-DD' or 'WEEK-YYYY-MM-DD'
    label: string;
  } | null>(null);
  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  const [noteText, setNoteText] = useState('');
  const [noteMood, setNoteMood] = useState<DailyNoteMood | undefined>(
    undefined,
  );
  const [savingNote, setSavingNote] = useState(false);
  const [exportingPng, setExportingPng] = useState<'month' | 'week' | null>(
    null,
  );
  const [exportError, setExportError] = useState('');
  const [exportErrorSource, setExportErrorSource] = useState<
    'month' | 'week' | null
  >(null);

  const selectableAccounts = useMemo(() => {
    const base = [...liveAccountOptions];
    if (
      selectedAccountId &&
      !base.some((a) => a.id === selectedAccountId)
    ) {
      const archivedOrCurrent = accounts.find(
        (a) => a.id === selectedAccountId && !a.deletedAt,
      );
      if (archivedOrCurrent) {
        base.push(archivedOrCurrent);
      } else {
        base.push({
          id: selectedAccountId,
          name: 'Orphaned Account Note',
          description: '',
          isArchived: false,
          archivedAt: null,
          createdAt: '',
          updatedAt: '',
          deletedAt: null,
          syncStatus: 'pending',
        });
      }
    }
    return base;
  }, [liveAccountOptions, accounts, selectedAccountId]);

  const prevScopeKeyRef = useRef(scopeKey);
  const initializedMonthRef = useRef(dailyMap.size > 0);

  useEffect(() => {
    const scopeChanged = scopeKey !== prevScopeKeyRef.current;
    if (scopeChanged) {
      prevScopeKeyRef.current = scopeKey;
      initializedMonthRef.current = dailyMap.size > 0;
      setViewMonth(latestMonth);
      setSelectedReviewTarget(null);
      return;
    }
    if (!initializedMonthRef.current && dailyMap.size > 0) {
      initializedMonthRef.current = true;
      setViewMonth(latestMonth);
    }
  }, [scopeKey, latestMonth, dailyMap.size]);

  const lastAutoPickedTargetRef = useRef<string | null>(null);

  useEffect(() => {
    if (!selectedReviewTarget || !isCombinedLiveView) {
      lastAutoPickedTargetRef.current = null;
      return;
    }
    const targetKey = selectedReviewTarget.key;
    const targetChanged = lastAutoPickedTargetRef.current !== targetKey;
    lastAutoPickedTargetRef.current = targetKey;

    const dateNotes = notesByDate.get(targetKey) ?? [];
    setSelectedAccountId((prev) => {
      const prevKnownInAccounts =
        Boolean(prev) && accounts.some((a) => !a.deletedAt && a.id === prev);
      const prevHasDateNote =
        Boolean(prev) && dateNotes.some((n) => n.accountId === prev);

      const firstAttributedAccountId =
        dateNotes.find((n) => Boolean(n.accountId))?.accountId ?? null;

      if (!targetChanged) {
        if (prevKnownInAccounts || prevHasDateNote) {
          return prev;
        }
        return firstAttributedAccountId ?? liveAccountOptions[0]?.id ?? '';
      }

      if (dateNotes.length > 0) {
        if (prevHasDateNote) {
          return prev;
        }
        if (firstAttributedAccountId) {
          return firstAttributedAccountId;
        }
      }
      if (
        prev &&
        accounts.some((a) => !a.deletedAt && !a.isArchived && a.id === prev)
      ) {
        return prev;
      }
      return liveAccountOptions[0]?.id ?? '';
    });
  }, [
    selectedReviewTarget,
    isCombinedLiveView,
    notesByDate,
    liveAccountOptions,
    accounts,
  ]);

  const targetNotes = selectedReviewTarget
    ? notesByDate.get(selectedReviewTarget.key) ?? []
    : [];
  const activeExistingNote = isCombinedLiveView
    ? targetNotes.find((n) => n.accountId === selectedAccountId)
    : targetNotes[0];

  const isDraftDirtyRef = useRef(false);
  const lastHydratedTargetRef = useRef<string | null>(null);
  const lastHydratedNoteRef = useRef<{
    note: string;
    mood: DailyNoteMood | undefined;
  }>({ note: '', mood: undefined });
  const selectedTargetKeyRef = useRef<string | null>(null);
  const selectedAccountIdRef = useRef<string>(selectedAccountId);
  selectedTargetKeyRef.current = selectedReviewTarget?.key ?? null;
  selectedAccountIdRef.current = selectedAccountId;

  const targetIdentity = selectedReviewTarget
    ? `${selectedReviewTarget.key}|${isCombinedLiveView ? selectedAccountId : ''}`
    : null;
  const persistedNote = activeExistingNote?.note ?? '';
  const persistedMood = activeExistingNote?.mood;

  useEffect(() => {
    if (!targetIdentity) {
      lastHydratedTargetRef.current = null;
      isDraftDirtyRef.current = false;
      return;
    }
    const targetChanged = lastHydratedTargetRef.current !== targetIdentity;
    if (targetChanged) {
      lastHydratedTargetRef.current = targetIdentity;
      lastHydratedNoteRef.current = { note: persistedNote, mood: persistedMood };
      isDraftDirtyRef.current = false;
      setNoteText(persistedNote);
      setNoteMood(persistedMood);
      return;
    }
    if (
      !isDraftDirtyRef.current &&
      (persistedNote !== lastHydratedNoteRef.current.note ||
        persistedMood !== lastHydratedNoteRef.current.mood)
    ) {
      lastHydratedNoteRef.current = { note: persistedNote, mood: persistedMood };
      setNoteText(persistedNote);
      setNoteMood(persistedMood);
    }
  }, [targetIdentity, persistedNote, persistedMood]);

  const { year, monthIndex, monthLabel, weeks, monthSummary } = useMemo(() => {
    const [yStr, mStr] = viewMonth.split('-');
    const y = Number(yStr) || new Date().getFullYear();
    const mIdx = (Number(mStr) || 1) - 1;

    const firstDay = new Date(y, mIdx, 1);
    const startOffset = firstDay.getDay();
    const daysInMonth = new Date(y, mIdx + 1, 0).getDate();
    const label = firstDay.toLocaleDateString(undefined, {
      month: 'long',
      year: 'numeric',
    });

    type GridCell = {
      dayNum: number;
      dateKey: string;
      monthShort?: string;
      isOutsideMonth: boolean;
      stats: DayStats | null;
    };
    const gridCells: GridCell[] = [];

    for (let i = 0; i < startOffset; i += 1) {
      const dObj = new Date(y, mIdx, 1 - startOffset + i);
      const dateKey = formatLocalDateKey(dObj);
      gridCells.push({
        dayNum: dObj.getDate(),
        dateKey,
        monthShort: dObj.toLocaleDateString(undefined, { month: 'short' }),
        isOutsideMonth: true,
        stats: dailyMap.get(dateKey) ?? null,
      });
    }

    let netRawR = 0;
    let greenDays = 0;
    let redDays = 0;
    let totalTrades = 0;

    for (let d = 1; d <= daysInMonth; d += 1) {
      const dateKey = `${y}-${String(mIdx + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const stats = dailyMap.get(dateKey) ?? null;
      const rawDay = rawDailyMap.get(dateKey);
      if (rawDay && stats) {
        netRawR += rawDay.rawR;
        totalTrades += rawDay.count;
        if (stats.growthR > 0) greenDays += 1;
        else if (stats.growthR < 0) redDays += 1;
      }
      gridCells.push({
        dayNum: d,
        dateKey,
        isOutsideMonth: false,
        stats,
      });
    }

    const trailing = (7 - (gridCells.length % 7)) % 7;
    for (let i = 0; i < trailing; i += 1) {
      const dObj = new Date(y, mIdx, daysInMonth + 1 + i);
      const dateKey = formatLocalDateKey(dObj);
      gridCells.push({
        dayNum: dObj.getDate(),
        dateKey,
        monthShort: dObj.toLocaleDateString(undefined, { month: 'short' }),
        isOutsideMonth: true,
        stats: dailyMap.get(dateKey) ?? null,
      });
    }

    const weekRows: Array<{
      weekKey: string;
      weekLabel: string;
      cells: GridCell[];
      growthR: number;
      growthPct: number;
      count: number;
    }> = [];

    const firstWeekSunday = new Date(y, mIdx, 1 - startOffset);

    for (let i = 0; i < gridCells.length; i += 7) {
      const slice = gridCells.slice(i, i + 7);
      const sundayDate = new Date(
        firstWeekSunday.getFullYear(),
        firstWeekSunday.getMonth(),
        firstWeekSunday.getDate() + i,
      );
      const canonicalSundayKey = formatLocalDateKey(sundayDate);
      let wRawR = 0;
      let wCount = 0;
      for (let offset = 0; offset < 7; offset += 1) {
        const dObj = new Date(
          sundayDate.getFullYear(),
          sundayDate.getMonth(),
          sundayDate.getDate() + offset,
        );
        const rawDay = rawDailyMap.get(formatLocalDateKey(dObj));
        if (rawDay) {
          wRawR += rawDay.rawR;
          wCount += rawDay.count;
        }
      }
      const weekNum = Math.floor(i / 7) + 1;
      weekRows.push({
        weekKey: `WEEK-${canonicalSundayKey}`,
        weekLabel: `${formatMonthWeekOrdinal(mIdx, weekNum)} (${canonicalSundayKey})`,
        cells: slice,
        growthR: round2(wRawR),
        growthPct: round2(wRawR * safeRiskPct),
        count: wCount,
      });
    }

    return {
      year: y,
      monthIndex: mIdx,
      monthLabel: label,
      weeks: weekRows,
      monthSummary: {
        netR: round2(netRawR),
        netPct: round2(netRawR * safeRiskPct),
        greenDays,
        redDays,
        totalTrades,
      },
    };
  }, [viewMonth, dailyMap, rawDailyMap, safeRiskPct]);

  return (
    <section className="rounded-2xl border border-slate-800 bg-[#101013] p-5 shadow-lg">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <CalendarDays className="h-4 w-4 text-cyan-400" />
          <h3 className="text-sm font-semibold text-white">
            Monthly Calendar PnL &amp; Weekly Reviews
          </h3>
          <span className="hidden text-[11px] text-slate-400 sm:inline">
            (Click any day or week summary to log review notes)
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 rounded-lg border border-slate-800 bg-[#08080a] px-3 py-1 text-[11px]">
            <span className="text-slate-400">{monthSummary.totalTrades} trades</span>
            <span className="text-slate-700">|</span>
            <span
              className={`font-semibold ${
                monthSummary.netR > 0
                  ? 'text-emerald-400'
                  : monthSummary.netR < 0
                    ? 'text-rose-400'
                    : 'text-slate-300'
              }`}
            >
              {monthSummary.netR > 0 ? '+' : ''}
              {formatFixed(monthSummary.netR)}R ({monthSummary.netPct > 0 ? '+' : ''}
              {formatFixed(monthSummary.netPct)}%)
            </span>
            <span className="text-slate-700">|</span>
            <span className="text-emerald-400">{monthSummary.greenDays} green d</span>
            <span className="text-rose-400">{monthSummary.redDays} red d</span>
          </div>

          <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-[#08080a] p-1">
            <button
              type="button"
              aria-label="Previous month"
              onClick={() => setViewMonth((prev) => shiftYearMonth(prev, -1))}
              className="rounded-md p-1 text-slate-400 transition hover:bg-slate-800 hover:text-white"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="min-w-[125px] text-center text-xs font-semibold text-slate-200">
              {monthLabel || `${year}-${monthIndex + 1}`}
            </span>
            <button
              type="button"
              aria-label="Next month"
              onClick={() => setViewMonth((prev) => shiftYearMonth(prev, 1))}
              className="rounded-md p-1 text-slate-400 transition hover:bg-slate-800 hover:text-white"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <button
            type="button"
            disabled={exportingPng !== null}
            aria-label="Download monthly calendar recap as PNG"
            title="Download monthly calendar recap as PNG"
            onClick={async () => {
              setExportingPng('month');
              setExportError('');
              setExportErrorSource(null);
              try {
                const ok = await exportMonthlyCalendarPng({
                  trades,
                  viewMonth,
                  monthLabel: monthLabel || viewMonth,
                  riskPercentPerTrade: safeRiskPct,
                  partialTriggerR,
                  brandName,
                  scopeLabel,
                });
                if (!ok) {
                  setExportError('Could not export PNG in this browser.');
                  setExportErrorSource('month');
                }
              } catch {
                setExportError('Could not export PNG in this browser.');
                setExportErrorSource('month');
              } finally {
                setExportingPng(null);
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-[#08080a] px-2.5 py-1.5 text-[11px] font-medium text-slate-300 transition hover:border-cyan-500/40 hover:text-white disabled:opacity-40"
          >
            <ImageDown className="h-3.5 w-3.5 text-cyan-400" />
            <span className="hidden sm:inline">
              {exportingPng === 'month' ? 'Exporting...' : 'Share PNG'}
            </span>
          </button>
        </div>
      </div>

      {exportError && exportErrorSource !== 'week' && (
        <p role="alert" className="mb-3 text-right text-xs text-rose-400">
          {exportError}
        </p>
      )}

      {/* Weekday headers + Weekly Column (horizontally scrollable on narrow mobile) */}
      <div className="overflow-x-auto overscroll-x-contain">
        <div className="min-w-[520px]">
          <div className="mb-1.5 grid grid-cols-8 gap-1.5 text-center text-[11px] font-semibold uppercase tracking-wider text-slate-400">
        {WEEKDAYS.map((day) => {
          const isWeekendHeader = day === 'Sun' || day === 'Sat';
          return (
            <div
              key={day}
              title={isWeekendHeader ? 'Weekend (Market Closed)' : undefined}
              className={`py-1 ${isWeekendHeader ? 'text-sky-400/80' : ''}`}
            >
              {day}
            </div>
          );
        })}
        <div className="py-1 text-cyan-400/90">Week</div>
      </div>

      {/* Calendar rows */}
      <div className="space-y-1.5">
        {weeks.map((week) => {
          const hasWeekNote = (notesByDate.get(week.weekKey)?.length ?? 0) > 0;
          const isWeekSelected = selectedReviewTarget?.key === week.weekKey;
          const weekPos = week.count > 0 && week.growthR > 0;
          const weekNeg = week.count > 0 && week.growthR < 0;
          const weekBe = week.count > 0 && week.growthR === 0;

          return (
            <div key={week.weekKey} className="grid grid-cols-8 gap-1.5">
              {week.cells.map((cell, dayIdx) => {
                const isWeekend = dayIdx === 0 || dayIdx === 6;
                const stats = cell.stats;
                const hasNote =
                  (notesByDate.get(cell.dateKey)?.length ?? 0) > 0;
                const isSelected = selectedReviewTarget?.key === cell.dateKey;
                const isPositive = stats !== null && stats.growthR > 0;
                const isNegative = stats !== null && stats.growthR < 0;
                const isBe = stats !== null && stats.growthR === 0;

                const cardTone = cell.isOutsideMonth
                  ? isPositive
                    ? 'border-emerald-500/25 border-dashed bg-emerald-500/5 opacity-55 hover:opacity-85 hover:bg-emerald-500/10'
                    : isNegative
                      ? 'border-rose-500/25 border-dashed bg-rose-500/5 opacity-55 hover:opacity-85 hover:bg-rose-500/10'
                      : isBe
                        ? 'border-amber-500/25 border-dashed bg-amber-500/5 opacity-55 hover:opacity-85 hover:bg-amber-500/10'
                        : isWeekend
                          ? 'border-sky-500/15 border-dashed bg-sky-950/15 opacity-50 hover:opacity-80 hover:border-sky-500/30'
                          : 'border-slate-800/40 border-dashed bg-[#08080a]/35 opacity-50 hover:opacity-80 hover:border-slate-700'
                  : isPositive
                    ? 'border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20'
                    : isNegative
                      ? 'border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20'
                      : isBe
                        ? 'border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20'
                        : isWeekend
                          ? 'border-sky-500/20 bg-sky-950/25 hover:border-sky-500/40'
                          : 'border-slate-800/70 bg-[#08080a]/70 hover:border-slate-700';

                return (
                  <button
                    key={cell.dateKey}
                    type="button"
                    aria-label={`${cell.dateKey}${
                      stats
                        ? `, ${stats.count} ${stats.count === 1 ? 'trade' : 'trades'}, ${stats.growthR > 0 ? '+' : ''}${stats.growthR}R`
                        : isWeekend
                          ? ', market closed'
                          : ''
                    }${hasNote ? ', review note saved' : ''}`}
                    title={
                      cell.isOutsideMonth
                        ? `${cell.dateKey} (${cell.monthShort ?? 'adjacent month'})${isWeekend && !stats ? ' · Market Closed' : ''}`
                        : `${cell.dateKey}${isWeekend && !stats ? ' · Market Closed' : ''}`
                    }
                    onClick={() =>
                      setSelectedReviewTarget({
                        key: cell.dateKey,
                        label: `Daily Review: ${cell.dateKey}`,
                      })
                    }
                    className={`flex h-16 cursor-pointer flex-col justify-between rounded-lg border p-1.5 text-left transition sm:h-20 sm:p-2 ${
                  cell.isOutsideMonth ? 'calendar-outside-cell' : ''
                } ${isWeekend && stats === null ? 'calendar-weekend-cell' : ''} ${cardTone} ${
                      isSelected ? 'ring-2 ring-cyan-400 opacity-100' : ''
                    }`}
                  >
                    <div className="flex w-full items-center justify-between gap-1">
                      <span
                        className={`inline-flex items-center gap-1 text-[11px] font-medium ${
                          cell.isOutsideMonth
                            ? 'text-slate-500'
                            : isWeekend
                              ? 'text-sky-300/80'
                              : 'text-slate-400'
                        }`}
                      >
                        <span className="truncate">
                          {cell.isOutsideMonth && cell.monthShort
                            ? `${cell.monthShort} ${cell.dayNum}`
                            : cell.dayNum}
                        </span>
                        {hasNote && (
                          <span
                            title="Review note saved"
                            className="h-1.5 w-1.5 shrink-0 rounded-full bg-cyan-400"
                          />
                        )}
                      </span>
                      {stats && (
                        <span className="hidden rounded bg-black/30 px-1 py-0.5 text-[10px] text-slate-300 sm:inline">
                          {stats.count}t
                        </span>
                      )}
                    </div>

                    {stats ? (
                      <div>
                        <div
                          className={`truncate text-[11px] font-bold sm:text-xs ${
                            isPositive
                              ? 'text-emerald-300'
                              : isNegative
                                ? 'text-rose-300'
                                : 'text-amber-300'
                          }`}
                        >
                          {stats.growthR > 0 ? '+' : ''}
                          {stats.growthR}R
                        </div>
                        <div className="hidden truncate text-[10px] text-slate-300/80 sm:block">
                          {stats.growthPct > 0 ? '+' : ''}
                          {formatFixed(stats.growthPct)}%
                        </div>
                      </div>
                    ) : (
                      !cell.isOutsideMonth &&
                      isWeekend && (
                        <div className="truncate text-[9px] font-medium uppercase tracking-wider text-sky-400/60">
                          Closed
                        </div>
                      )
                    )}
                  </button>
                );
              })}

              {/* Weekly Summary & Review Cell */}
              <button
                type="button"
                aria-label={`Weekly review for ${week.weekLabel}${
                  week.count > 0
                    ? `, ${week.count} ${week.count === 1 ? 'trade' : 'trades'}, ${week.growthR > 0 ? '+' : ''}${week.growthR}R`
                    : ''
                }${hasWeekNote ? ', review note saved' : ''}`}
                title={week.weekLabel}
                onClick={() =>
                  setSelectedReviewTarget({
                    key: week.weekKey,
                    label: `Weekly Review: ${week.weekLabel}`,
                  })
                }
                className={`flex h-16 cursor-pointer flex-col justify-between rounded-lg border p-1.5 text-left transition sm:h-20 sm:p-2 ${
                  weekPos
                    ? 'border-emerald-500/30 bg-emerald-500/5 hover:bg-emerald-500/15'
                    : weekNeg
                      ? 'border-rose-500/30 bg-rose-500/5 hover:bg-rose-500/15'
                      : weekBe
                        ? 'border-amber-500/30 bg-amber-500/5 hover:bg-amber-500/15'
                        : 'border-slate-800 bg-[#08080a]/90 hover:border-slate-700'
                } ${isWeekSelected ? 'ring-2 ring-cyan-400' : ''}`}
              >
                <div className="flex w-full items-center justify-between">
                  <span className="text-[10px] font-semibold text-slate-400">
                    {week.count}t
                  </span>
                  <NotebookPen
                    className={`h-3 w-3 ${
                      hasWeekNote ? 'text-cyan-400' : 'text-slate-600'
                    }`}
                  />
                </div>
                <div>
                  <div
                    className={`truncate text-[11px] font-bold sm:text-xs ${
                      week.count === 0
                        ? 'text-slate-500'
                        : weekPos
                          ? 'text-emerald-300'
                          : weekNeg
                            ? 'text-rose-300'
                            : 'text-amber-300'
                    }`}
                  >
                    {week.count === 0
                      ? '0R'
                      : `${week.growthR > 0 ? '+' : ''}${week.growthR}R`}
                  </div>
                  <div className="hidden truncate text-[10px] text-slate-400 sm:block">
                    {week.growthPct > 0 ? '+' : ''}
                    {formatFixed(week.growthPct)}%
                  </div>
                </div>
              </button>
            </div>
          );
        })}
          </div>
        </div>
      </div>

      {/* Inline Daily / Weekly Review Drawer (derive live stats so concurrent trade edits stay current) */}
      {selectedReviewTarget && (() => {
        const isWeek = selectedReviewTarget.key.startsWith('WEEK-');
        const liveWeek = isWeek
          ? weeks.find((w) => w.weekKey === selectedReviewTarget.key)
          : undefined;
        const liveWeekFallback =
          isWeek && !liveWeek
            ? (() => {
                const startStr = selectedReviewTarget.key.slice(5);
                const m = startStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
                if (!m) return undefined;
                const start = new Date(
                  Number(m[1]),
                  Number(m[2]) - 1,
                  Number(m[3]),
                );
                if (Number.isNaN(start.getTime())) return undefined;
                let sumRawR = 0;
                let sumCount = 0;
                for (let i = 0; i < 7; i += 1) {
                  const d = new Date(start);
                  d.setDate(start.getDate() + i);
                  const dKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
                  const dayRaw = rawDailyMap.get(dKey);
                  if (dayRaw) {
                    sumRawR += dayRaw.rawR;
                    sumCount += dayRaw.count;
                  }
                }
                return {
                  growthR: round2(sumRawR),
                  growthPct: round2(sumRawR * safeRiskPct),
                  count: sumCount,
                };
              })()
            : undefined;
        const liveDay = !isWeek
          ? dailyMap.get(selectedReviewTarget.key)
          : undefined;
        const liveGrowthR = isWeek
          ? (liveWeek?.growthR ?? liveWeekFallback?.growthR ?? 0)
          : (liveDay?.growthR ?? 0);
        const liveGrowthPct = isWeek
          ? (liveWeek?.growthPct ?? liveWeekFallback?.growthPct ?? 0)
          : (liveDay?.growthPct ?? 0);
        const liveCount = isWeek
          ? (liveWeek?.count ?? liveWeekFallback?.count ?? 0)
          : (liveDay?.count ?? 0);
        const liveFilterDate =
          !isWeek && liveDay ? selectedReviewTarget.key : undefined;

        return (
        <div className="mt-4 rounded-xl border border-slate-700/80 bg-[#08080a] p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-semibold text-white sm:text-sm">
                {selectedReviewTarget.label}
              </h4>
              <p className="text-[11px] text-slate-400">
                {liveCount} closed trade
                {liveCount === 1 ? '' : 's'} ·{' '}
                {liveGrowthR > 0 ? '+' : ''}
                {formatFixed(liveGrowthR)}R (
                {liveGrowthPct > 0 ? '+' : ''}
                {formatFixed(liveGrowthPct)}%)
              </p>
            </div>

            <div className="flex items-center gap-2">
              {isWeek && (
                <button
                  type="button"
                  disabled={exportingPng !== null}
                  title="Download weekly recap as PNG"
                  onClick={async () => {
                    setExportingPng('week');
                    setExportError('');
                    setExportErrorSource(null);
                    try {
                      const ok = await exportWeeklyRecapPng({
                        trades,
                        weekStartKey: selectedReviewTarget.key.slice(5),
                        weekLabel: selectedReviewTarget.label.replace(
                          /^Weekly Review:\s*/,
                          '',
                        ),
                        riskPercentPerTrade: safeRiskPct,
                        partialTriggerR,
                        brandName,
                        scopeLabel,
                      });
                      if (!ok) {
                        setExportError('Could not export PNG in this browser.');
                        setExportErrorSource('week');
                      }
                    } catch {
                      setExportError('Could not export PNG in this browser.');
                      setExportErrorSource('week');
                    } finally {
                      setExportingPng(null);
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-[#101013] px-2.5 py-1 text-[11px] font-medium text-slate-200 transition hover:border-cyan-500/40 hover:text-white disabled:opacity-40"
                >
                  <ImageDown className="h-3 w-3 text-cyan-400" />
                  <span>
                    {exportingPng === 'week' ? 'Exporting...' : 'Week PNG'}
                  </span>
                </button>
              )}
              {liveFilterDate && onSelectDay && (
                <button
                  type="button"
                  onClick={() => onSelectDay(liveFilterDate)}
                  className="inline-flex items-center gap-1 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-2.5 py-1 text-[11px] font-medium text-cyan-200 transition hover:bg-cyan-500/20"
                >
                  <ExternalLink className="h-3 w-3" />
                  <span>View Trades in Database</span>
                </button>
              )}
              <button
                type="button"
                aria-label="Close review drawer"
                onClick={() => setSelectedReviewTarget(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {exportError && exportErrorSource === 'week' && (
            <p role="alert" className="mb-2 text-right text-xs text-rose-400">
              {exportError}
            </p>
          )}

          {isCombinedLiveView && (
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-[#101013] px-3 py-2">
              <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
                <label
                  htmlFor="calendar-note-account"
                  className="text-[11px] font-medium text-slate-400"
                >
                  Account for Note:
                </label>
                {selectableAccounts.length > 0 ? (
                  <select
                    id="calendar-note-account"
                    value={selectedAccountId}
                    onChange={(e) => setSelectedAccountId(e.target.value)}
                    className="max-w-full truncate rounded-md border border-slate-700 bg-[#08080a] px-2 py-1 text-xs font-medium text-cyan-200 outline-none focus:border-cyan-500 focus-visible:ring-2 focus-visible:ring-cyan-400"
                  >
                    {selectableAccounts.map((acc) => (
                      <option key={acc.id} value={acc.id}>
                        {acc.name}
                        {acc.isArchived ? ' (Archived)' : ''}
                      </option>
                    ))}
                  </select>
                ) : (
                  <span className="text-[11px] text-amber-300">
                    Create a Live Account to save notes in live mode.
                  </span>
                )}
              </div>

              {targetNotes.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  {targetNotes.map((n) => (
                    <button
                      key={n.key ?? `${n.accountId ?? 'rr'}-${n.date}`}
                      type="button"
                      aria-pressed={n.accountId === selectedAccountId}
                      onClick={() => {
                        if (n.accountId) setSelectedAccountId(n.accountId);
                      }}
                      className={`rounded-full border px-2 py-0.5 text-[10px] font-medium transition ${
                        n.accountId === selectedAccountId
                          ? 'border-cyan-500/50 bg-cyan-500/20 text-cyan-200'
                          : 'border-slate-700 bg-[#08080a] text-slate-300 hover:border-slate-600'
                      }`}
                    >
                      {n.accountId
                        ? accountNameById.get(n.accountId) ?? 'Account'
                        : 'R:R'}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <div
            role="group"
            aria-labelledby="calendar-mindset-label"
            className="mb-2.5 flex flex-wrap items-center gap-1.5"
          >
            <span
              id="calendar-mindset-label"
              className="mr-1 text-[11px] text-slate-400"
            >
              Mindset:
            </span>
            {MOODS.map((mood) => (
              <button
                key={mood}
                type="button"
                aria-pressed={noteMood === mood}
                disabled={savingNote}
                onClick={() => {
                  isDraftDirtyRef.current = true;
                  setNoteMood((prev) => (prev === mood ? undefined : mood));
                }}
                className={`rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition disabled:opacity-50 ${
                  noteMood === mood
                    ? mood === 'Disciplined'
                      ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                      : mood === 'Neutral'
                        ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-200'
                        : 'border-rose-500/50 bg-rose-500/15 text-rose-300'
                    : 'border-slate-700 bg-[#101013] text-slate-400 hover:text-slate-200'
                }`}
              >
                {mood}
              </button>
            ))}
          </div>

          <textarea
            rows={3}
            aria-label={`Review note for ${selectedReviewTarget.label}`}
            maxLength={DB_MAX_NOTE_LEN}
            disabled={savingNote}
            value={noteText}
            onChange={(e) => {
              isDraftDirtyRef.current = true;
              setNoteText(e.target.value);
            }}
            placeholder="Write session review, mindset, rule execution notes, or key takeaways..."
            className="w-full rounded-xl border border-slate-700 bg-[#101013] p-3 text-xs text-slate-100 placeholder:text-slate-400 outline-none focus:border-cyan-500 focus-visible:ring-2 focus-visible:ring-cyan-400 disabled:opacity-60"
          />

          <div className="mt-2.5 flex items-center justify-end gap-2">
            {activeExistingNote && (
              <button
                type="button"
                disabled={savingNote}
                onClick={async () => {
                  const targetKey = selectedReviewTarget.key;
                  const targetAccountId = isCombinedLiveView
                    ? selectedAccountId
                    : undefined;
                  setSavingNote(true);
                  try {
                    const deleteOk = await onDeleteNote(
                      targetKey,
                      targetAccountId,
                    );
                    if (
                      deleteOk !== false &&
                      selectedTargetKeyRef.current === targetKey &&
                      (!isCombinedLiveView ||
                        selectedAccountIdRef.current === targetAccountId)
                    ) {
                      isDraftDirtyRef.current = false;
                      lastHydratedNoteRef.current = {
                        note: '',
                        mood: undefined,
                      };
                      setNoteText('');
                      setNoteMood(undefined);
                    }
                  } catch {
                    // Handled via parent toast
                  } finally {
                    setSavingNote(false);
                  }
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20 disabled:opacity-40"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>Delete Note</span>
              </button>
            )}
            <button
              type="button"
              disabled={
                savingNote ||
                !noteText.trim() ||
                (isCombinedLiveView && !selectedAccountId)
              }
              onClick={async () => {
                if (!noteText.trim()) return;
                if (isCombinedLiveView && !selectedAccountId) return;
                const targetKey = selectedReviewTarget.key;
                const targetAccountId = isCombinedLiveView
                  ? selectedAccountId
                  : undefined;
                const savedText = clampText(noteText.trim(), DB_MAX_NOTE_LEN);
                const savedMood = noteMood;
                setSavingNote(true);
                try {
                  const saveOk = await onSaveNote({
                    date: targetKey,
                    note: savedText,
                    mood: savedMood,
                    ...(isCombinedLiveView
                      ? {
                          mode: 'live_account' as const,
                          accountId: targetAccountId,
                        }
                      : {}),
                    updatedAt: new Date().toISOString(),
                  });
                  if (
                    saveOk !== false &&
                    selectedTargetKeyRef.current === targetKey &&
                    (!isCombinedLiveView ||
                      selectedAccountIdRef.current === targetAccountId)
                  ) {
                    isDraftDirtyRef.current = false;
                    lastHydratedNoteRef.current = {
                      note: savedText,
                      mood: savedMood,
                    };
                    setNoteText(savedText);
                    setNoteMood(savedMood);
                  }
                } catch {
                  // Handled via parent toast
                } finally {
                  setSavingNote(false);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-40"
            >
              <Save className="h-3.5 w-3.5" />
              <span>{savingNote ? 'Saving...' : 'Save Review Note'}</span>
            </button>
          </div>
        </div>
        );
      })()}
    </section>
  );
}
