import { useEffect, useMemo, useRef, useState } from 'react';
import { isTopmostDialog, useDialogFocus } from '../hooks/useDialogFocus';
import { Printer, X } from 'lucide-react';
import type { DailyNote, SetupType, Trade, UserSettings } from '../types/trade';
import {
  compareDateTimeStrings,
  computeQuantSummary,
  extractCalendarParts,
  formatFixed,
  isWinningTrade,
  normalizeRiskPct,
  round2,
} from '../utils/quantMath';
import { getSetupLabel } from '../utils/settings';
import { formatWeekOrdinal } from '../utils/formatters';
import {
  drawdownRTier,
  higherIsBetterTier,
  kpiTextClass,
  netRTier,
} from '../utils/kpiColors';

type ReportPeriod = 'monthly' | 'yearly';

const MONTH_META = [
  { code: '01', label: 'Jan' },
  { code: '02', label: 'Feb' },
  { code: '03', label: 'Mar' },
  { code: '04', label: 'Apr' },
  { code: '05', label: 'May' },
  { code: '06', label: 'Jun' },
  { code: '07', label: 'Jul' },
  { code: '08', label: 'Aug' },
  { code: '09', label: 'Sep' },
  { code: '10', label: 'Oct' },
  { code: '11', label: 'Nov' },
  { code: '12', label: 'Dec' },
] as const;

interface MonthlyReportModalProps {
  trades: Trade[];
  dailyNotes: DailyNote[];
  settings: UserSettings;
  scopeLabel?: string;
  activeFilterSummary?: string | null;
  accountNameById?: Map<string, string>;
  onClose: () => void;
}

function getCoveredYearMonthsForNote(dateKey: string): string[] {
  if (dateKey.startsWith('WEEK-')) {
    const match = dateKey.slice(5).match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!match) return [];
    const y = Number(match[1]);
    const m = Number(match[2]);
    const d = Number(match[3]);
    const months = new Set<string>();
    for (let offset = 0; offset < 7; offset += 1) {
      const dt = new Date(y, m - 1, d + offset);
      months.add(
        `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`,
      );
    }
    return Array.from(months);
  }
  const ym = dateKey.slice(0, 7);
  return /^\d{4}-\d{2}$/.test(ym) ? [ym] : [];
}

function getDefaultMonth(trades: Trade[]): string {
  const closed = trades
    .filter((t) => t.status !== 'Running')
    .sort((a, b) => compareDateTimeStrings(b.dateTime, a.dateTime));
  for (const t of closed) {
    const parts = extractCalendarParts(t.dateTime);
    if (parts) return parts.yearMonth;
  }
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

function getDefaultYear(trades: Trade[]): string {
  const closed = trades
    .filter((t) => t.status !== 'Running')
    .sort((a, b) => compareDateTimeStrings(b.dateTime, a.dateTime));
  for (const t of closed) {
    const parts = extractCalendarParts(t.dateTime);
    if (parts) return parts.year;
  }
  return String(new Date().getFullYear());
}

function formatWeeklyNoteLabel(dateKey: string, selectedMonth?: string): string {
  const sundayStr = dateKey.slice(5);
  const m = sundayStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return `Week of ${sundayStr}`;
  const sunday = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(sunday.getTime())) return `Week of ${sundayStr}`;

  let targetYear: number;
  let targetMonthIdx: number;
  const sm = selectedMonth?.match(/^(\d{4})-(\d{2})$/);
  if (sm) {
    targetYear = Number(sm[1]);
    targetMonthIdx = Number(sm[2]) - 1;
  } else {
    const saturday = new Date(
      sunday.getFullYear(),
      sunday.getMonth(),
      sunday.getDate() + 6,
    );
    targetYear = saturday.getFullYear();
    targetMonthIdx = saturday.getMonth();
  }

  const firstOfMonth = new Date(targetYear, targetMonthIdx, 1);
  const firstWeekSunday = new Date(
    targetYear,
    targetMonthIdx,
    1 - firstOfMonth.getDay(),
  );
  const weekNum =
    Math.round(
      (sunday.getTime() - firstWeekSunday.getTime()) / (7 * 86_400_000),
    ) + 1;
  return weekNum >= 1 && weekNum <= 6
    ? `${formatWeekOrdinal(weekNum)} (${sundayStr})`
    : `Week of ${sundayStr}`;
}

export function MonthlyReportModal({
  trades,
  dailyNotes,
  settings,
  scopeLabel = 'R:R Mode',
  activeFilterSummary,
  accountNameById,
  onClose,
}: MonthlyReportModalProps) {
  const safeRiskPct = normalizeRiskPct(settings.riskPercentPerTrade);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useDialogFocus(dialogRef, true);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (!isTopmostDialog(dialogRef.current)) return;
      if ((e.target as HTMLElement | null)?.tagName === 'SELECT') return;
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const availableMonths = useMemo(() => {
    const set = new Set<string>();
    trades.forEach((t) => {
      const parts = extractCalendarParts(t.dateTime);
      if (parts && /^\d{4}-\d{2}$/.test(parts.yearMonth)) {
        set.add(parts.yearMonth);
      }
    });
    dailyNotes.forEach((n) => {
      for (const ym of getCoveredYearMonthsForNote(n.date)) {
        set.add(ym);
      }
    });
    const sorted = Array.from(set).sort((a, b) => b.localeCompare(a));
    if (sorted.length === 0) {
      const now = new Date();
      sorted.push(
        `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`,
      );
    }
    return sorted;
  }, [trades, dailyNotes]);

  const availableYears = useMemo(() => {
    const set = new Set<string>();
    trades.forEach((t) => {
      const parts = extractCalendarParts(t.dateTime);
      if (parts && /^\d{4}$/.test(parts.year)) set.add(parts.year);
    });
    dailyNotes.forEach((n) => {
      for (const ym of getCoveredYearMonthsForNote(n.date)) {
        const yr = ym.slice(0, 4);
        if (/^\d{4}$/.test(yr)) set.add(yr);
      }
    });
    const sorted = Array.from(set).sort((a, b) => b.localeCompare(a));
    if (sorted.length === 0) {
      sorted.push(String(new Date().getFullYear()));
    }
    return sorted;
  }, [trades, dailyNotes]);

  const [reportPeriod, setReportPeriod] = useState<ReportPeriod>('monthly');
  const [selectedMonth, setSelectedMonth] = useState(() =>
    getDefaultMonth(trades),
  );
  const [selectedYear, setSelectedYear] = useState(() =>
    getDefaultYear(trades),
  );

  const effectiveMonth = availableMonths.includes(selectedMonth)
    ? selectedMonth
    : availableMonths[0];
  const effectiveYear = availableYears.includes(selectedYear)
    ? selectedYear
    : availableYears[0];
  const activePeriodLabel =
    reportPeriod === 'yearly' ? effectiveYear : effectiveMonth;

  const report = useMemo(() => {
    const periodTrades = trades.filter((t) => {
      const parts = extractCalendarParts(t.dateTime);
      if (!parts) return false;
      return reportPeriod === 'yearly'
        ? parts.year === effectiveYear
        : parts.yearMonth === effectiveMonth;
    });

    const quant = computeQuantSummary(
      periodTrades,
      safeRiskPct,
      settings.riskFreeRatePct,
    );
    const { closedTrades: periodClosed } = quant;

    const setups = (['Setup 1', 'Setup 2', 'Setup 3'] as SetupType[]).map(
      (st) => {
        const sub = periodClosed.filter((t) => t.setup === st);
        const r = round2(sub.reduce((s, t) => s + t.actualGrowthR, 0));
        const w = sub.filter(isWinningTrade).length;
        return {
          setup: st,
          name: getSetupLabel(st, settings),
          count: sub.length,
          netR: r,
          winRate:
            sub.length > 0 ? Number(((w / sub.length) * 100).toFixed(1)) : 0,
        };
      },
    );

    const pairMap = new Map<string, { count: number; rawR: number }>();
    periodClosed.forEach((t) => {
      const prev = pairMap.get(t.pair) ?? { count: 0, rawR: 0 };
      pairMap.set(t.pair, {
        count: prev.count + 1,
        rawR: prev.rawR + t.actualGrowthR,
      });
    });
    const pairs = Array.from(pairMap.entries())
      .map(([pair, data]) => ({ pair, count: data.count, netR: round2(data.rawR) }))
      .sort((a, b) => b.netR - a.netR);

    const tagMap = new Map<string, { count: number; rawR: number }>();
    periodClosed.forEach((t) => {
      t.tags?.forEach((rawTag) => {
        const tag = rawTag.trim();
        if (!tag) return;
        const prev = tagMap.get(tag) ?? { count: 0, rawR: 0 };
        tagMap.set(tag, {
          count: prev.count + 1,
          rawR: prev.rawR + t.actualGrowthR,
        });
      });
    });
    const tags = Array.from(tagMap.entries())
      .map(([tag, data]) => ({ tag, count: data.count, netR: round2(data.rawR) }))
      .sort((a, b) => b.count - a.count);

    const periodNotes = dailyNotes
      .filter((n) => {
        const covered = getCoveredYearMonthsForNote(n.date);
        return reportPeriod === 'yearly'
          ? covered.some((ym) => ym.slice(0, 4) === effectiveYear)
          : covered.some((ym) => ym === effectiveMonth);
      })
      .sort((a, b) => a.date.localeCompare(b.date));

    const monthlyBreakdown = MONTH_META.map(({ code, label }) => {
      const monthKey = `${effectiveYear}-${code}`;
      const sub =
        reportPeriod === 'yearly'
          ? periodClosed.filter((t) => extractCalendarParts(t.dateTime)?.yearMonth === monthKey)
          : [];
      const count = sub.length;
      const rawR = sub.reduce((s, t) => s + t.actualGrowthR, 0);
      const netR = round2(rawR);
      const wins = sub.filter(isWinningTrade).length;
      const hits3R = sub.filter((t) => t.reached3R).length;
      const netPct = round2(rawR * safeRiskPct);
      return {
        monthKey,
        label,
        count,
        winRate: count > 0 ? Number(((wins / count) * 100).toFixed(1)) : 0,
        rate3R: count > 0 ? Number(((hits3R / count) * 100).toFixed(1)) : 0,
        netR,
        netPct,
      };
    });

    const activeMonths = monthlyBreakdown.filter((m) => m.count > 0);
    const profitableMonthsCount = activeMonths.filter((m) => m.netR > 0).length;
    const bestMonth =
      activeMonths.length > 0
        ? activeMonths.reduce((best, cur) =>
            cur.netR > best.netR ? cur : best,
          )
        : null;
    const worstMonth =
      activeMonths.length > 1
        ? activeMonths.reduce((worst, cur) =>
            cur.netR < worst.netR ? cur : worst,
          )
        : null;

    const pfStr =
      quant.profitFactor === null
        ? '—'
        : quant.profitFactor === Infinity
          ? '∞'
          : formatFixed(quant.profitFactor);
    const sharpeStr =
      quant.sharpeRatio === null ? '—' : formatFixed(quant.sharpeRatio);
    const sqnPerTradeStr =
      quant.sqnPerTrade === null ? '—' : formatFixed(quant.sqnPerTrade);
    const sortinoStr =
      quant.sortinoRatio === null
        ? '—'
        : quant.sortinoRatio === Infinity
          ? '∞'
          : formatFixed(quant.sortinoRatio);
    const edgeScoreStr =
      quant.edgeScore === null ? '—' : formatFixed(quant.edgeScore);

    return {
      count: quant.closedCount,
      netR: round2(quant.totalGrowthR),
      netPct: round2(quant.totalGrowthPct),
      compoundPct: round2(quant.endingCompoundPct),
      winRate: Number(quant.fullWinRate.toFixed(1)),
      rate3R: Number(quant.partial3RRate.toFixed(1)),
      expectancy: round2(quant.meanR),
      profitFactor: pfStr,
      profitFactorRaw: quant.profitFactor,
      sharpe: sharpeStr,
      sqnPerTrade: sqnPerTradeStr,
      riskFreeRatePct: quant.riskFreeRatePct,
      sortino: sortinoStr,
      edgeScore: edgeScoreStr,
      maxDd: round2(quant.maxDrawdownR),
      maxRelativeDdPct: round2(quant.maxRelativeDdPct),
      setups,
      pairs,
      tags,
      periodNotes,
      monthlyBreakdown,
      activeMonthsCount: activeMonths.length,
      profitableMonthsCount,
      bestMonth,
      worstMonth,
    };
  }, [
    trades,
    dailyNotes,
    reportPeriod,
    effectiveMonth,
    effectiveYear,
    safeRiskPct,
    settings,
  ]);

  return (
    <div
      onClick={onClose}
      className="print-modal-root fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-3 backdrop-blur-sm sm:p-5"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="monthly-report-title"
        onClick={(e) => e.stopPropagation()}
        className="print-report flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[#222228] bg-[#101013] shadow-2xl outline-none"
      >
        {/* Controls Header */}
        <div className="no-print flex flex-wrap items-center justify-between gap-3 border-b border-[#222228] px-5 py-4">
          <div className="flex flex-wrap items-center gap-3">
            <h2 id="monthly-report-title" className="text-base font-bold text-white">
              Performance Report
            </h2>

            <div
              role="tablist"
              aria-label="Report period"
              className="inline-flex items-center rounded-lg border border-[#222228] bg-[#08080a] p-0.5 text-xs"
            >
              {(
                [
                  { id: 'monthly', label: 'Monthly' },
                  { id: 'yearly', label: 'Yearly' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={reportPeriod === tab.id}
                  onClick={() => setReportPeriod(tab.id)}
                  className={`rounded-md px-2.5 py-1 font-medium transition ${
                    reportPeriod === tab.id
                      ? 'bg-[#222228] text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {reportPeriod === 'monthly' ? (
              <select
                aria-label="Select report month"
                value={effectiveMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="tabular-nums rounded-lg border border-[#222228] bg-[#08080a] px-2.5 py-1 text-xs font-medium text-white outline-none focus:border-[#1197e2]"
              >
                {availableMonths.map((ym) => (
                  <option key={ym} value={ym}>
                    {ym}
                  </option>
                ))}
              </select>
            ) : (
              <select
                aria-label="Select report year"
                value={effectiveYear}
                onChange={(e) => setSelectedYear(e.target.value)}
                className="tabular-nums rounded-lg border border-[#222228] bg-[#08080a] px-2.5 py-1 text-xs font-medium text-white outline-none focus:border-[#1197e2]"
              >
                {availableYears.map((yr) => (
                  <option key={yr} value={yr}>
                    {yr}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1197e2] px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-[#1aa8f5]"
            >
              <Printer className="h-3.5 w-3.5" />
              <span>Print / Save as PDF</span>
            </button>
            <button
              type="button"
              aria-label="Close"
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-[#222228] hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Report Body */}
        <div className="print-report-body flex-1 space-y-6 overflow-y-auto p-6 text-slate-100">
          <div className="flex flex-wrap items-end justify-between gap-3 border-b border-[#222228] pb-4">
            <div>
              <h1 className="text-xl font-bold text-white">
                {settings.brandName}{' '}
                {reportPeriod === 'yearly' ? 'Yearly' : 'Monthly'} Summary —{' '}
                {activePeriodLabel}
              </h1>
              <p className="mt-1 text-xs text-slate-400">
                Scope: {scopeLabel} · Edge Score: {report.edgeScore} · Annual Sharpe (Fed Funds{' '}
                {report.riskFreeRatePct.toFixed(2)}%): {report.sharpe} · SQN/t:{' '}
                {report.sqnPerTrade} · Sortino: {report.sortino}
              </p>
              {activeFilterSummary && (
                <p className="mt-1 text-[11px] font-medium text-amber-300">
                  Filtered Report: {activeFilterSummary} (Daily/Weekly notes reflect full scope)
                </p>
              )}
            </div>
            <div className="tabular-nums text-right text-xs text-slate-400">
              {report.count} closed trade{report.count === 1 ? '' : 's'}
            </div>
          </div>

          {/* KPI Strip */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <div className="rounded-xl border border-[#222228] bg-[#08080a] p-3">
              <div className="text-[11px] text-slate-400">Net Growth</div>
              <div
                className={`tabular-nums mt-1 text-base font-bold ${kpiTextClass(
                  netRTier(report.netR, report.count),
                )}`}
              >
                {report.netR > 0 ? '+' : ''}
                {formatFixed(report.netR)}R
              </div>
              <div className="tabular-nums text-[11px] text-slate-400">
                {report.netPct > 0 ? '+' : ''}
                {formatFixed(report.netPct)}% · Comp {report.compoundPct > 0 ? '+' : ''}
                {formatFixed(report.compoundPct)}%
              </div>
            </div>
            <div className="rounded-xl border border-[#222228] bg-[#08080a] p-3">
              <div className="text-[11px] text-slate-400">
                Compounded Return
              </div>
              <div
                className={`tabular-nums mt-1 text-base font-bold ${kpiTextClass(
                  netRTier(report.compoundPct, report.count),
                )}`}
              >
                {report.compoundPct > 0 ? '+' : ''}
                {formatFixed(report.compoundPct)}%
              </div>
              <div className="tabular-nums text-[11px] text-slate-400">
                Exp: {report.expectancy > 0 ? '+' : ''}
                {formatFixed(report.expectancy)}R
              </div>
            </div>
            <div className="rounded-xl border border-[#222228] bg-[#08080a] p-3">
              <div className="text-[11px] text-slate-400">Win Rate</div>
              <div
                className={`tabular-nums mt-1 text-base font-bold ${kpiTextClass(
                  higherIsBetterTier(
                    report.count > 0 ? report.winRate : null,
                    35,
                    20,
                  ),
                )}`}
              >
                {report.winRate}%
              </div>
            </div>
            <div className="rounded-xl border border-[#222228] bg-[#08080a] p-3">
              <div className="text-[11px] text-slate-400">
                {settings.partialTriggerR}R Hit Rate
              </div>
              <div
                className={`tabular-nums mt-1 text-base font-bold ${kpiTextClass(
                  higherIsBetterTier(
                    report.count > 0 ? report.rate3R : null,
                    35,
                    20,
                  ),
                )}`}
              >
                {report.rate3R}%
              </div>
            </div>
            <div className="rounded-xl border border-[#222228] bg-[#08080a] p-3">
              <div className="text-[11px] text-slate-400">Profit Factor</div>
              <div
                className={`tabular-nums mt-1 text-base font-bold ${kpiTextClass(
                  higherIsBetterTier(report.profitFactorRaw, 1.75, 1.0),
                )}`}
              >
                {report.profitFactor}
              </div>
              <div className="tabular-nums text-[11px] text-slate-400">
                Risk: {safeRiskPct}%/trade
              </div>
            </div>
            <div className="rounded-xl border border-[#222228] bg-[#08080a] p-3">
              <div className="text-[11px] text-slate-400">Max Drawdown</div>
              <div
                className={`tabular-nums mt-1 text-base font-bold ${kpiTextClass(
                  drawdownRTier(report.maxDd, report.count),
                )}`}
              >
                {report.maxDd}R
              </div>
              <div className="tabular-nums text-[11px] text-slate-400">
                Rel DD: {report.maxRelativeDdPct}%
              </div>
            </div>
          </div>

          {/* Yearly 12-Month Breakdown */}
          {reportPeriod === 'yearly' && (
            <div className="rounded-xl border border-[#222228] bg-[#08080a] p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                  Monthly Breakdown ({effectiveYear})
                </h3>
                <div className="tabular-nums flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="rounded-md border border-[#222228] bg-[#101013] px-2 py-0.5 text-slate-300">
                    Active Months: {report.activeMonthsCount} / 12
                  </span>
                  <span className="rounded-md border border-[#222228] bg-[#101013] px-2 py-0.5 text-slate-300">
                    Green Months: {report.profitableMonthsCount} /{' '}
                    {report.activeMonthsCount}
                  </span>
                  {report.bestMonth && (
                    <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-emerald-300">
                      Best: {report.bestMonth.label} (
                      {report.bestMonth.netR > 0 ? '+' : ''}
                      {report.bestMonth.netR}R)
                    </span>
                  )}
                  {report.worstMonth && (
                    <span className="rounded-md border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-rose-300">
                      Worst: {report.worstMonth.label} (
                      {report.worstMonth.netR > 0 ? '+' : ''}
                      {report.worstMonth.netR}R)
                    </span>
                  )}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="tabular-nums w-full text-xs">
                  <thead>
                    <tr className="border-b border-[#222228] text-slate-400">
                      <th className="py-1.5 text-left">Month</th>
                      <th className="py-1.5 text-right">Trades</th>
                      <th className="py-1.5 text-right">Win%</th>
                      <th className="py-1.5 text-right">
                        {settings.partialTriggerR}R Hit%
                      </th>
                      <th className="py-1.5 text-right">Net R</th>
                      <th className="py-1.5 text-right">Net %</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#222228]/60">
                    {report.monthlyBreakdown.map((m) => {
                      const empty = m.count === 0;
                      return (
                        <tr
                          key={m.monthKey}
                          className={empty ? 'text-slate-500' : 'text-slate-100'}
                        >
                          <td className="py-1.5 font-medium">{m.label}</td>
                          <td className="py-1.5 text-right">
                            {empty ? '—' : m.count}
                          </td>
                          <td className="py-1.5 text-right">
                            {empty ? '—' : `${m.winRate}%`}
                          </td>
                          <td className="py-1.5 text-right">
                            {empty ? '—' : `${m.rate3R}%`}
                          </td>
                          <td
                            className={`py-1.5 text-right font-semibold ${
                              empty
                                ? 'text-slate-500'
                                : m.netR >= 0
                                  ? 'text-emerald-400'
                                  : 'text-rose-400'
                            }`}
                          >
                            {empty
                              ? '—'
                              : `${m.netR > 0 ? '+' : ''}${m.netR}R`}
                          </td>
                          <td
                            className={`py-1.5 text-right ${
                              empty
                                ? 'text-slate-500'
                                : m.netPct >= 0
                                  ? 'text-emerald-300'
                                  : 'text-rose-300'
                            }`}
                          >
                            {empty
                              ? '—'
                              : `${m.netPct > 0 ? '+' : ''}${m.netPct}%`}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-[#222228] font-semibold text-white">
                      <td className="pt-2 text-left">Total ({effectiveYear})</td>
                      <td className="pt-2 text-right">{report.count}</td>
                      <td className="pt-2 text-right">{report.winRate}%</td>
                      <td className="pt-2 text-right">{report.rate3R}%</td>
                      <td
                        className={`pt-2 text-right ${
                          report.netR >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {report.netR > 0 ? '+' : ''}
                        {formatFixed(report.netR)}R
                      </td>
                      <td
                        className={`pt-2 text-right ${
                          report.netPct >= 0
                            ? 'text-emerald-300'
                            : 'text-rose-300'
                        }`}
                      >
                        {report.netPct > 0 ? '+' : ''}
                        {formatFixed(report.netPct)}%
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}

          {/* Setup & Pair Breakdown */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="rounded-xl border border-[#222228] bg-[#08080a] p-4">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
                Setup Breakdown
              </h3>
              <table className="tabular-nums w-full text-xs">
                <thead>
                  <tr className="border-b border-[#222228] text-slate-400">
                    <th className="py-1.5 text-left">Setup</th>
                    <th className="py-1.5 text-right">Trades</th>
                    <th className="py-1.5 text-right">Win%</th>
                    <th className="py-1.5 text-right">Net R</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#222228]/60">
                  {report.setups.map((s) => (
                    <tr key={s.setup}>
                      <td className="py-1.5 font-medium">{s.name}</td>
                      <td className="py-1.5 text-right">{s.count}</td>
                      <td className="py-1.5 text-right">{s.winRate}%</td>
                      <td
                        className={`py-1.5 text-right font-semibold ${
                          s.netR >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {s.netR > 0 ? '+' : ''}
                        {s.netR}R
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="rounded-xl border border-[#222228] bg-[#08080a] p-4">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
                Pair Breakdown
              </h3>
              {report.pairs.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No closed trades in this period.
                </p>
              ) : (
                <table className="tabular-nums w-full text-xs">
                  <thead>
                    <tr className="border-b border-[#222228] text-slate-400">
                      <th className="py-1.5 text-left">Pair</th>
                      <th className="py-1.5 text-right">Trades</th>
                      <th className="py-1.5 text-right">Net R</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#222228]/60">
                    {report.pairs.map((p) => (
                      <tr key={p.pair}>
                        <td className="py-1.5 font-semibold">{p.pair}</td>
                        <td className="py-1.5 text-right">{p.count}</td>
                        <td
                          className={`py-1.5 text-right font-semibold ${
                            p.netR >= 0 ? 'text-emerald-400' : 'text-rose-400'
                          }`}
                        >
                          {p.netR > 0 ? '+' : ''}
                          {p.netR}R
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>

          {/* Tags & Review Notes */}
          {report.tags.length > 0 && (
            <div className="rounded-xl border border-[#222228] bg-[#08080a] p-4">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
                Top Psychology &amp; Mistake Tags
              </h3>
              <div className="tabular-nums flex flex-wrap gap-2">
                {report.tags.map((t) => (
                  <span
                    key={t.tag}
                    className="rounded-lg border border-[#222228] bg-[#101013] px-2.5 py-1 text-xs"
                  >
                    <strong>{t.tag}</strong>: {t.count}t ({t.netR > 0 ? '+' : ''}
                    {t.netR}R)
                  </span>
                ))}
              </div>
            </div>
          )}

          {report.periodNotes.length > 0 && (
            <div className="rounded-xl border border-[#222228] bg-[#08080a] p-4">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
                Daily &amp; Weekly Review Notes
              </h3>
              <div className="space-y-2.5">
                {report.periodNotes.map((n) => (
                  <div
                    key={n.key ?? `${n.mode ?? 'rr'}:${n.accountId ?? 'none'}:${n.date}`}
                    className="rounded-lg border border-[#222228] bg-[#101013] p-3 text-xs"
                  >
                    <div className="mb-1 flex items-center justify-between font-semibold text-cyan-300">
                      <span>
                        {n.date.startsWith('WEEK-')
                          ? formatWeeklyNoteLabel(n.date, effectiveMonth)
                          : n.date}
                        {n.mode === 'live_account' && n.accountId && accountNameById?.get(n.accountId)
                          ? ` · ${accountNameById.get(n.accountId)}`
                          : ''}
                      </span>
                      {n.mood && (
                        <span className="text-[11px] text-slate-400">
                          {n.mood}
                        </span>
                      )}
                    </div>
                    <p className="whitespace-pre-wrap text-slate-300">{n.note}</p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
