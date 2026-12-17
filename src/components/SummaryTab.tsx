import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  ClipboardList,
  Lightbulb,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type { SetupType, Trade, UserSettings } from '../types/trade';
import {
  compareDateTimeStrings,
  computeDisciplineWhatIfSeries,
  computeQuantSummary,
  extractCalendarParts,
  isWinningTrade,
  round2,
} from '../utils/quantMath';
import { getSetupLabel } from '../utils/settings';
import {
  computeBreakevenWinRate,
  computeNonBeWinRate,
  formatSignedPct,
  formatSignedR,
} from '../utils/formatters';

type SummarySubTab = 'summary' | 'suggestions';

interface SuggestionItem {
  id: string;
  tone: 'positive' | 'warning' | 'danger' | 'info';
  title: string;
  detail: string;
  impact?: string;
}

interface SummaryTabProps {
  trades: Trade[];
  settings: UserSettings;
  scopeLabel: string;
  onInspectTrade: (trade: Trade, orderedTrades?: Trade[]) => void;
}

const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

const SETUPS: readonly SetupType[] = ['Setup 1', 'Setup 2', 'Setup 3'];

interface BucketSummary {
  name: string;
  count: number;
  wins: number;
  bes: number;
  losses: number;
  winRate: number;
  netR: number;
}

function summarizeGroup(
  items: Trade[],
  getKey: (t: Trade) => string | null,
): BucketSummary[] {
  const map = new Map<string, Trade[]>();
  items.forEach((t) => {
    const key = getKey(t);
    if (!key) return;
    const arr = map.get(key);
    if (arr) arr.push(t);
    else map.set(key, [t]);
  });

  return Array.from(map.entries()).map(([name, sub]) => {
    const count = sub.length;
    const wins = sub.filter(isWinningTrade).length;
    const losses = sub.filter((t) => t.actualGrowthR < -1e-9).length;
    const bes = count - wins - losses;
    const netR = round2(sub.reduce((s, t) => s + t.actualGrowthR, 0));
    const winRate =
      count > 0 ? Number(((wins / count) * 100).toFixed(1)) : 0;
    return { name, count, wins, bes, losses, winRate, netR };
  });
}

export function SummaryTab({
  trades,
  settings,
  scopeLabel,
  onInspectTrade,
}: SummaryTabProps) {
  const [subTab, setSubTab] = useState<SummarySubTab>('summary');
  const triggerR = settings.partialTriggerR > 0 ? settings.partialTriggerR : 3;

  const summary = useMemo(() => {
    const closed = trades.filter((t) => t.status !== 'Running');
    const runningCount = trades.length - closed.length;
    const quant = computeQuantSummary(trades, settings.riskPercentPerTrade);
    const discipline = computeDisciplineWhatIfSeries(trades);

    const tpCount = quant.winCount;
    const beCount = quant.beCount;
    const slCount = quant.lossCount;

    const nonBeWinRate = computeNonBeWinRate(quant.winCount, quant.lossCount);
    const breakevenWinRate = computeBreakevenWinRate(triggerR);
    const breakevenMarginPct = Number(
      (nonBeWinRate - breakevenWinRate).toFixed(1),
    );

    const setupBuckets = SETUPS.map((s) => {
      const sub = closed.filter((t) => t.setup === s);
      const count = sub.length;
      const wins = sub.filter(isWinningTrade).length;
      const losses = sub.filter((t) => t.actualGrowthR < -1e-9).length;
      const bes = count - wins - losses;
      const netR = round2(sub.reduce((sum, t) => sum + t.actualGrowthR, 0));
      const winRate =
        count > 0 ? Number(((wins / count) * 100).toFixed(1)) : 0;
      return {
        setup: s,
        name: getSetupLabel(s, settings),
        count,
        wins,
        bes,
        losses,
        winRate,
        netR,
      };
    });

    const pairBuckets = summarizeGroup(closed, (t) => t.pair || null);
    const sessionBuckets = summarizeGroup(closed, (t) => t.session || null);
    const weekdayBuckets = summarizeGroup(closed, (t) => {
      const parts = extractCalendarParts(t.dateTime);
      if (!parts || parts.dayOfWeek < 1 || parts.dayOfWeek > 5) return null;
      return WEEKDAY_NAMES[parts.dayOfWeek];
    });

    const pickBest = (list: BucketSummary[]) =>
      [...list]
        .filter((b) => b.count > 0)
        .sort((a, b) => b.netR - a.netR || b.count - a.count)[0] ?? null;

    const pickWorst = (list: BucketSummary[]) =>
      [...list]
        .filter((b) => b.count > 0 && b.netR < 0)
        .sort((a, b) => a.netR - b.netR || b.count - a.count)[0] ?? null;

    const recentClosed = [...closed]
      .sort((a, b) => compareDateTimeStrings(b.dateTime, a.dateTime))
      .slice(0, 6);

    const ruleFollowedNetR = round2(
      closed
        .filter((t) => t.followedRules)
        .reduce((s, t) => s + t.actualGrowthR, 0),
    );
    const ruleBrokenNetR = round2(
      closed
        .filter((t) => !t.followedRules)
        .reduce((s, t) => s + t.actualGrowthR, 0),
    );

    const bestSetup = pickBest(setupBuckets);
    const bestPair = pickBest(pairBuckets);
    const bestSession = pickBest(sessionBuckets);
    const bestWeekday = pickBest(weekdayBuckets);
    const worstSetup = pickWorst(setupBuckets);
    const worstPair = pickWorst(pairBuckets);
    const worstSession = pickWorst(sessionBuckets);
    const worstWeekday = pickWorst(weekdayBuckets);

    const suggestions: SuggestionItem[] = [];
    if (closed.length > 0) {
      if (discipline.ruleBreakCostR > 0) {
        const topMistake = discipline.mistakeCostRanking[0];
        suggestions.push({
          id: 'rule-leak',
          tone: 'danger',
          title: 'Cut Rule-Break Losses',
          detail: `Breaking your rules on ${discipline.ruleBreakCount} trade${discipline.ruleBreakCount === 1 ? '' : 's'} cost ${discipline.ruleBreakCostR.toFixed(2)}R.${topMistake ? ` Most costly tag: ${topMistake.tag} (${topMistake.totalR}R across ${topMistake.count}t).` : ' Wait for every checklist item before entering.'}`,
          impact: `-${discipline.ruleBreakCostR.toFixed(2)}R`,
        });
      } else if (quant.rulesFollowedRate < 90) {
        suggestions.push({
          id: 'rule-adherence',
          tone: 'warning',
          title: 'Tighten Checklist Discipline',
          detail: `Rule adherence is ${quant.rulesFollowedRate.toFixed(0)}%. Aim for 90%+ rule-followed execution to keep variance predictable.`,
        });
      }

      if (breakevenMarginPct < 0) {
        suggestions.push({
          id: 'be-margin-low',
          tone: 'warning',
          title: 'Improve Setup Selectivity',
          detail: `Your non-BE win rate (${nonBeWinRate.toFixed(1)}%) is ${Math.abs(breakevenMarginPct)}% below the ${breakevenWinRate.toFixed(1)}% needed at ${triggerR}R. Focus strictly on A+ and A setups.`,
          impact: `${breakevenMarginPct}%`,
        });
      } else {
        suggestions.push({
          id: 'be-margin-ok',
          tone: 'positive',
          title: 'Maintain Positive Win-Rate Margin',
          detail: `Your non-BE win rate (${nonBeWinRate.toFixed(1)}%) is +${breakevenMarginPct}% above the ${breakevenWinRate.toFixed(1)}% breakeven threshold at ${triggerR}R.`,
          impact: `+${breakevenMarginPct}%`,
        });
      }

      const leaks = [
        worstSetup ? { kind: 'Setup', item: worstSetup } : null,
        worstPair ? { kind: 'Pair', item: worstPair } : null,
        worstSession ? { kind: 'Session', item: worstSession } : null,
        worstWeekday ? { kind: 'Day', item: worstWeekday } : null,
      ]
        .filter((x): x is { kind: string; item: BucketSummary } => x !== null)
        .sort((a, b) => a.item.netR - b.item.netR);

      if (leaks.length > 0) {
        const topLeak = leaks[0];
        suggestions.push({
          id: 'weakest-leak',
          tone: 'danger',
          title: `Review Weakest ${topLeak.kind}: ${topLeak.item.name}`,
          detail: `${topLeak.item.name} is down ${formatSignedR(topLeak.item.netR)} across ${topLeak.item.count} trade${topLeak.item.count === 1 ? '' : 's'} (${topLeak.item.winRate}% win rate). Consider sizing down or pausing it until reviewed.`,
          impact: formatSignedR(topLeak.item.netR),
        });
      }

      if (bestSetup && bestSetup.netR > 0) {
        suggestions.push({
          id: 'strongest-edge',
          tone: 'positive',
          title: `Press Your Best Edge: ${bestSetup.name}`,
          detail: `${bestSetup.name} leads at ${formatSignedR(bestSetup.netR)} (${bestSetup.count}t, ${bestSetup.winRate}% win rate)${bestPair && bestPair.netR > 0 ? `, with ${bestPair.name} as your top pair (${formatSignedR(bestPair.netR)})` : ''}.`,
          impact: formatSignedR(bestSetup.netR),
        });
      }

      const beSharePct = (beCount / closed.length) * 100;
      if (closed.length >= 5 && beSharePct >= 30) {
        suggestions.push({
          id: 'high-be-rate',
          tone: 'warning',
          title: 'Check Early Breakeven Moves',
          detail: `${beSharePct.toFixed(0)}% of closed trades ended at BE (0R). Review whether stops are being moved to breakeven too early before price can reach +${triggerR}R.`,
        });
      }

      if (quant.currentDrawdownR <= -3) {
        suggestions.push({
          id: 'drawdown-guard',
          tone: 'danger',
          title: 'Protect Capital During Drawdown',
          detail: `You are currently ${quant.currentDrawdownR.toFixed(2)}R below peak. Stick strictly to A+ setups and avoid revenge trades until equity stabilizes.`,
          impact: `${quant.currentDrawdownR.toFixed(2)}R`,
        });
      } else if (closed.length < 30) {
        suggestions.push({
          id: 'sample-size',
          tone: 'info',
          title: 'Build a 30+ Trade Sample',
          detail: `You have ${closed.length} closed trade${closed.length === 1 ? '' : 's'} in this view. Keep logging consistent ${triggerR}R trades; 30+ closed trades tighten statistical confidence.`,
        });
      }
    }

    return {
      closedCount: closed.length,
      runningCount,
      quant,
      discipline,
      tpCount,
      beCount,
      slCount,
      nonBeWinRate: Number(nonBeWinRate.toFixed(1)),
      breakevenWinRate: Number(breakevenWinRate.toFixed(1)),
      breakevenMarginPct,
      setupBuckets,
      bestSetup,
      bestPair,
      bestSession,
      bestWeekday,
      worstSetup,
      worstPair,
      worstSession,
      worstWeekday,
      suggestions,
      recentClosed,
      ruleFollowedNetR,
      ruleBrokenNetR,
    };
  }, [trades, settings, triggerR]);

  if (summary.closedCount === 0) {
    return (
      <div className="card-sheen flex flex-col items-center justify-center rounded-xl border border-dashed border-[#222228] bg-[#101013] px-6 py-20 text-center">
        <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#1197e2]/15 text-[#1197e2]">
          <ClipboardList className="h-7 w-7" />
        </div>
        <h3 className="text-lg font-semibold text-white">
          No Closed Trades to Summarize
        </h3>
        <p className="mt-1 max-w-md text-sm text-slate-400">
          {summary.runningCount > 0
            ? `You have ${summary.runningCount} Running trade${summary.runningCount === 1 ? '' : 's'} in ${scopeLabel}. Close at least one trade to generate your plain-English summary.`
            : `Log and close trades in ${scopeLabel} to see a plain-English breakdown of your ${triggerR}R performance.`}
        </p>
      </div>
    );
  }

  const q = summary.quant;
  const totalClosed = summary.closedCount;
  const tpPct = (summary.tpCount / totalClosed) * 100;
  const bePct = (summary.beCount / totalClosed) * 100;
  const slPct = (summary.slCount / totalClosed) * 100;

  const headline =
    q.totalGrowthR > 0
      ? `You are up ${formatSignedR(q.totalGrowthR)} (${formatSignedPct(q.totalGrowthPct)}) across ${totalClosed} closed trade${totalClosed === 1 ? '' : 's'}.`
      : q.totalGrowthR < 0
        ? `You are down ${formatSignedR(q.totalGrowthR)} (${formatSignedPct(q.totalGrowthPct)}) across ${totalClosed} closed trade${totalClosed === 1 ? '' : 's'}.`
        : `You are flat at 0.00R across ${totalClosed} closed trade${totalClosed === 1 ? '' : 's'}.`;

  const hasWatchouts =
    Boolean(summary.worstSetup) ||
    Boolean(summary.worstPair) ||
    Boolean(summary.worstSession) ||
    Boolean(summary.worstWeekday) ||
    summary.discipline.ruleBreakCostR > 0;

  return (
    <div className="space-y-5">
      {/* Sub-Tabs Bar (matching AnalyticsTab) */}
      <div className="card-sheen flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#222228] bg-[#101013] px-4 py-3">
        <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-[#222228] bg-[#08080a] p-1">
          {(
            [
              { id: 'summary', label: 'Summary' },
              { id: 'suggestions', label: 'Suggestions' },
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
              {formatSignedR(q.totalGrowthR)}
            </strong>
          </div>
        </div>
      </div>

      {subTab === 'summary' && (
        <div className="space-y-4">
      {/* 1. Plain-English Brief */}
      <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-5">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-md border border-[#222228] bg-[#08080a] px-2.5 py-1 text-[11px] font-medium text-slate-300">
            <ClipboardList className="h-3.5 w-3.5 text-[#1197e2]" />
            <span>Plain-English Summary · {scopeLabel}</span>
          </span>
          <span className="text-[11px] text-slate-400">
            Fixed {triggerR}R System (SL -1R · BE 0R · TP +{triggerR}R)
          </span>
        </div>

        <h2 className="text-lg font-bold text-white sm:text-xl">{headline}</h2>

        <div className="mt-2.5 space-y-1.5 text-xs leading-relaxed text-slate-300">
          <p>
            Out of <strong className="text-white">{totalClosed}</strong> closed
            trade{totalClosed === 1 ? '' : 's'}, you hit{' '}
            <strong className="text-emerald-400">
              {summary.tpCount} TP (+{triggerR}R)
            </strong>
            ,{' '}
            <strong className="text-amber-300">{summary.beCount} BE (0R)</strong>
            , and{' '}
            <strong className="text-rose-400">{summary.slCount} SL (-1R)</strong>
            . On average, each trade returns{' '}
            <strong
              className={q.meanR >= 0 ? 'text-emerald-400' : 'text-rose-400'}
            >
              {formatSignedR(q.meanR)}
            </strong>
            .
          </p>
          <p>
            With a {triggerR}R target, you only need to win{' '}
            <strong className="text-white">{summary.breakevenWinRate}%</strong>{' '}
            of your non-BE trades to break even. Your actual non-BE win rate is{' '}
            <strong
              className={
                summary.breakevenMarginPct >= 0
                  ? 'text-emerald-400'
                  : 'text-rose-400'
              }
            >
              {summary.nonBeWinRate}%
            </strong>{' '}
            ({summary.breakevenMarginPct >= 0 ? '+' : ''}
            {summary.breakevenMarginPct}%{' '}
            {summary.breakevenMarginPct >= 0 ? 'above' : 'below'} breakeven).
          </p>
          <p>
            You followed your rules on{' '}
            <strong className="text-white">
              {q.rulesFollowedRate.toFixed(0)}%
            </strong>{' '}
            of trades ({q.rulesFollowedCount}/{totalClosed}).
            {summary.discipline.ruleBreakCount > 0
              ? summary.discipline.ruleBreakCostR > 0
                ? ` Breaking rules on ${summary.discipline.ruleBreakCount} trade${summary.discipline.ruleBreakCount === 1 ? '' : 's'} cost you ${summary.discipline.ruleBreakCostR.toFixed(2)}R.`
                : ` You broke rules on ${summary.discipline.ruleBreakCount} trade${summary.discipline.ruleBreakCount === 1 ? '' : 's'} (${formatSignedR(summary.ruleBrokenNetR)} net).`
              : ' Zero rule breaks recorded.'}
          </p>
        </div>
      </div>

      {/* 2. Key Metrics Strip */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
        {/* Outcome Split */}
        <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
            Outcome Split
          </div>
          <div className="mt-2 flex items-baseline justify-between text-xs">
            <span className="font-semibold text-emerald-400 tabular-nums">
              {summary.tpCount} TP
            </span>
            <span className="font-semibold text-amber-300 tabular-nums">
              {summary.beCount} BE
            </span>
            <span className="font-semibold text-rose-400 tabular-nums">
              {summary.slCount} SL
            </span>
          </div>
          <div className="mt-2 flex h-2 w-full overflow-hidden rounded-full bg-[#18181b]">
            {tpPct > 0 && (
              <div
                className="bg-[#10b981]"
                style={{ width: `${tpPct}%` }}
              />
            )}
            {bePct > 0 && (
              <div className="bg-[#eab308]" style={{ width: `${bePct}%` }} />
            )}
            {slPct > 0 && (
              <div className="bg-[#f43f5e]" style={{ width: `${slPct}%` }} />
            )}
          </div>
          <p className="mt-2 text-[11px] text-slate-400">
            {tpPct.toFixed(0)}% TP · {bePct.toFixed(0)}% BE · {slPct.toFixed(0)}
            % SL
          </p>
        </div>

        {/* Breakeven Margin */}
        <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
            Breakeven Margin
          </div>
          <div
            className={`mt-2 text-2xl font-bold tabular-nums ${
              summary.breakevenMarginPct >= 0
                ? 'text-emerald-400'
                : 'text-rose-400'
            }`}
          >
            {summary.breakevenMarginPct >= 0 ? '+' : ''}
            {summary.breakevenMarginPct}%
          </div>
          <p className="mt-2 text-[11px] text-slate-400">
            {summary.nonBeWinRate}% actual vs {summary.breakevenWinRate}% needed
            (excl. BE)
          </p>
        </div>

        {/* Drawdown Check */}
        <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
            Drawdown Check
          </div>
          <div className="mt-2 text-2xl font-bold tabular-nums text-rose-400">
            {q.maxDrawdownR < 0 ? `${q.maxDrawdownR.toFixed(2)}R` : '0.00R'}
          </div>
          <p className="mt-2 text-[11px] text-slate-400">
            {Math.abs(q.currentDrawdownR) < 1e-9
              ? 'Currently at equity peak'
              : `Currently ${q.currentDrawdownR.toFixed(2)}R below peak`}
          </p>
        </div>

        {/* Rule Discipline */}
        <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
            Rule Discipline
          </div>
          <div className="mt-2 text-2xl font-bold tabular-nums text-white">
            {q.rulesFollowedRate.toFixed(0)}%
          </div>
          <p className="mt-2 text-[11px] tabular-nums text-slate-400">
            Rules Yes: {formatSignedR(summary.ruleFollowedNetR)} · No:{' '}
            {formatSignedR(summary.ruleBrokenNetR)}
          </p>
        </div>
      </div>

      {/* 3. Setup Summary Table */}
      <div className="card-sheen overflow-hidden rounded-xl border border-[#222228] bg-[#101013]">
        <div className="border-b border-[#222228] px-5 py-3.5">
          <h3 className="text-sm font-semibold text-white">
            Setup Summary
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#222228] bg-[#08080a] text-[11px] uppercase tracking-wider text-slate-400">
                <th className="px-5 py-2.5">Setup</th>
                <th className="px-3 py-2.5 text-right">Trades</th>
                <th className="px-3 py-2.5 text-right">TP (+{triggerR}R)</th>
                <th className="px-3 py-2.5 text-right">BE (0R)</th>
                <th className="px-3 py-2.5 text-right">SL (-1R)</th>
                <th className="px-3 py-2.5 text-right">Win %</th>
                <th className="px-3 py-2.5 text-right">Net R</th>
                <th className="px-5 py-2.5 text-right">Takeaway</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#222228]">
              {summary.setupBuckets.map((row) => {
                const takeaway =
                  row.count === 0
                    ? 'No trades'
                    : row.netR >= 6
                      ? 'Strong edge'
                      : row.netR > 0
                        ? 'Profitable'
                        : row.netR === 0
                          ? 'Breakeven'
                          : 'Needs review';
                return (
                  <tr key={row.setup} className="hover:bg-[#18181b]/60">
                    <td className="px-5 py-2.5 font-semibold text-white">
                      {row.name}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-slate-300">
                      {row.count}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-emerald-400">
                      {row.wins}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-amber-300">
                      {row.bes}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-rose-400">
                      {row.losses}
                    </td>
                    <td className="px-3 py-2.5 text-right tabular-nums text-slate-200">
                      {row.count > 0 ? `${row.winRate}%` : '-'}
                    </td>
                    <td
                      className={`px-3 py-2.5 text-right font-semibold tabular-nums ${
                        row.netR > 0
                          ? 'text-emerald-400'
                          : row.netR < 0
                            ? 'text-rose-400'
                            : 'text-slate-300'
                      }`}
                    >
                      {row.count > 0 ? formatSignedR(row.netR) : '-'}
                    </td>
                    <td className="px-5 py-2.5 text-right">
                      <span className="rounded-md border border-[#222228] bg-[#08080a] px-2 py-0.5 text-[11px] font-medium text-slate-300">
                        {takeaway}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* 5. Recent Closed Trades */}
      <div className="card-sheen overflow-hidden rounded-xl border border-[#222228] bg-[#101013]">
        <div className="border-b border-[#222228] px-5 py-3.5">
          <h3 className="text-sm font-semibold text-white">
            Recent Closed Trades
          </h3>
        </div>
        <div className="divide-y divide-[#222228]">
          {summary.recentClosed.map((t, idx) => (
            <button
              key={t.id ?? `${t.dateTime}-${idx}`}
              type="button"
              onClick={() => onInspectTrade(t, summary.recentClosed)}
              className="flex w-full items-center justify-between gap-3 px-5 py-2.5 text-left text-xs transition hover:bg-[#18181b]/60"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                {t.actualGrowthR > 0 ? (
                  <TrendingUp className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                ) : t.actualGrowthR < 0 ? (
                  <TrendingDown className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                )}
                <span className="font-semibold text-white">{t.pair}</span>
                <span className="truncate text-slate-400">
                  {getSetupLabel(t.setup, settings)} · {t.session} ·{' '}
                  {t.dateTime.slice(0, 10)}
                </span>
              </div>
              <span
                className={`shrink-0 font-semibold tabular-nums ${
                  t.actualGrowthR > 0
                    ? 'text-emerald-400'
                    : t.actualGrowthR < 0
                      ? 'text-rose-400'
                      : 'text-amber-300'
                }`}
              >
                {formatSignedR(t.actualGrowthR)}
              </span>
            </button>
          ))}
        </div>
      </div>
        </div>
      )}

      {subTab === 'suggestions' && (
        <div className="space-y-4">
          {/* Actionable Suggestions */}
          <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-5">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Lightbulb className="h-4 w-4 text-amber-400" />
                <h3 className="text-sm font-semibold text-white">
                  Actionable Suggestions
                </h3>
              </div>
              <span className="text-[11px] text-slate-400">
                Based on {totalClosed} closed trade{totalClosed === 1 ? '' : 's'}
              </span>
            </div>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {summary.suggestions.map((item) => {
                const toneClasses =
                  item.tone === 'positive'
                    ? 'border-emerald-500/30 bg-emerald-500/5'
                    : item.tone === 'danger'
                      ? 'border-rose-500/30 bg-rose-500/5'
                      : item.tone === 'warning'
                        ? 'border-amber-500/30 bg-amber-500/5'
                        : 'border-sky-500/30 bg-sky-500/5';
                const badgeClasses =
                  item.tone === 'positive'
                    ? 'text-emerald-400'
                    : item.tone === 'danger'
                      ? 'text-rose-400'
                      : item.tone === 'warning'
                        ? 'text-amber-300'
                        : 'text-sky-300';
                return (
                  <div
                    key={item.id}
                    className={`rounded-xl border p-3.5 text-xs ${toneClasses}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-white">
                        {item.title}
                      </span>
                      {item.impact && (
                        <span className={`font-semibold tabular-nums ${badgeClasses}`}>
                          {item.impact}
                        </span>
                      )}
                    </div>
                    <p className="mt-1.5 leading-relaxed text-slate-300">
                      {item.detail}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>

          {/* What's Working vs Watch Out For */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-5">
              <div className="mb-3 flex items-center gap-2">
                <Award className="h-4 w-4 text-emerald-400" />
                <h3 className="text-sm font-semibold text-white">
                  What&apos;s Working Best
                </h3>
              </div>
              <div className="space-y-2 text-xs">
                {[
                  { label: 'Best Setup', item: summary.bestSetup },
                  { label: 'Best Pair', item: summary.bestPair },
                  { label: 'Best Session', item: summary.bestSession },
                  { label: 'Best Day', item: summary.bestWeekday },
                ]
                  .filter(
                    (entry): entry is { label: string; item: BucketSummary } =>
                      entry.item !== null,
                  )
                  .map(({ label, item }) => (
                    <div
                      key={label}
                      className="flex items-center justify-between gap-3 rounded-lg border border-[#222228] bg-[#08080a] px-3 py-2"
                    >
                      <div>
                        <span className="text-slate-400">{label}: </span>
                        <strong className="text-white">{item.name}</strong>
                        <span className="ml-2 text-[11px] text-slate-400">
                          ({item.count}t · {item.winRate}% W)
                        </span>
                      </div>
                      <span
                        className={`font-semibold tabular-nums ${
                          item.netR >= 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {formatSignedR(item.netR)}
                      </span>
                    </div>
                  ))}
              </div>
            </div>

            <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-5">
              <div className="mb-3 flex items-center gap-2">
                {hasWatchouts ? (
                  <ShieldAlert className="h-4 w-4 text-amber-400" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                )}
                <h3 className="text-sm font-semibold text-white">Watch Out For</h3>
              </div>
              {!hasWatchouts ? (
                <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-4 text-xs leading-relaxed text-emerald-200">
                  No negative setups, pairs, sessions, or rule-break leaks detected
                  in this view. Keep executing the {triggerR}R plan consistently.
                </div>
              ) : (
                <div className="space-y-2 text-xs">
                  {summary.worstSetup && (
                    <div className="flex items-center justify-between gap-3 rounded-lg border border-[#222228] bg-[#08080a] px-3 py-2">
                      <div>
                        <span className="text-slate-400">Weakest Setup: </span>
                        <strong className="text-white">
                          {summary.worstSetup.name}
                        </strong>
                        <span className="ml-2 text-[11px] text-slate-400">
                          ({summary.worstSetup.count}t · {summary.worstSetup.winRate}
                          % W)
                        </span>
                      </div>
                      <span className="font-semibold tabular-nums text-rose-400">
                        {formatSignedR(summary.worstSetup.netR)}
                      </span>
                    </div>
                  )}
                  {summary.worstPair && (
                    <div className="flex items-center justify-between gap-3 rounded-lg border border-[#222228] bg-[#08080a] px-3 py-2">
                      <div>
                        <span className="text-slate-400">Weakest Pair: </span>
                        <strong className="text-white">
                          {summary.worstPair.name}
                        </strong>
                        <span className="ml-2 text-[11px] text-slate-400">
                          ({summary.worstPair.count}t · {summary.worstPair.winRate}%
                          W)
                        </span>
                      </div>
                      <span className="font-semibold tabular-nums text-rose-400">
                        {formatSignedR(summary.worstPair.netR)}
                      </span>
                    </div>
                  )}
                  {summary.worstSession && (
                    <div className="flex items-center justify-between gap-3 rounded-lg border border-[#222228] bg-[#08080a] px-3 py-2">
                      <div>
                        <span className="text-slate-400">Weakest Session: </span>
                        <strong className="text-white">
                          {summary.worstSession.name}
                        </strong>
                        <span className="ml-2 text-[11px] text-slate-400">
                          ({summary.worstSession.count}t ·{' '}
                          {summary.worstSession.winRate}% W)
                        </span>
                      </div>
                      <span className="font-semibold tabular-nums text-rose-400">
                        {formatSignedR(summary.worstSession.netR)}
                      </span>
                    </div>
                  )}
                  {summary.worstWeekday && (
                    <div className="flex items-center justify-between gap-3 rounded-lg border border-[#222228] bg-[#08080a] px-3 py-2">
                      <div>
                        <span className="text-slate-400">Weakest Day: </span>
                        <strong className="text-white">
                          {summary.worstWeekday.name}
                        </strong>
                        <span className="ml-2 text-[11px] text-slate-400">
                          ({summary.worstWeekday.count}t ·{' '}
                          {summary.worstWeekday.winRate}% W)
                        </span>
                      </div>
                      <span className="font-semibold tabular-nums text-rose-400">
                        {formatSignedR(summary.worstWeekday.netR)}
                      </span>
                    </div>
                  )}
                  {summary.discipline.ruleBreakCostR > 0 && (
                    <div className="flex items-center justify-between gap-3 rounded-lg border border-rose-500/25 bg-rose-500/5 px-3 py-2">
                      <div className="flex items-center gap-2">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                        <span className="text-slate-200">
                          Rule-break cost ({summary.discipline.ruleBreakCount} trade
                          {summary.discipline.ruleBreakCount === 1 ? '' : 's'})
                        </span>
                      </div>
                      <span className="font-semibold tabular-nums text-rose-400">
                        -{summary.discipline.ruleBreakCostR.toFixed(2)}R
                      </span>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
