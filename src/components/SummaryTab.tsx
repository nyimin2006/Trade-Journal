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
  roundTo,
} from '../utils/quantMath';
import { getSetupLabel } from '../utils/settings';
import {
  computeBreakevenWinRate,
  computeNonBeWinRate,
  formatBreakevenPayoffContext,
  formatSignedPct,
  formatSignedR,
} from '../utils/formatters';
import {
  drawdownRTier,
  higherIsBetterTier,
  kpiTextClass,
  netRTier,
} from '../utils/kpiColors';

type SummarySubTab = 'summary' | 'suggestions';

interface SuggestionItem {
  id: string;
  category: 'focus' | 'keep';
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
    const quant = computeQuantSummary(
      trades,
      settings.riskPercentPerTrade,
      settings.riskFreeRatePct,
    );
    const discipline = computeDisciplineWhatIfSeries(trades);

    const tpCount = quant.winCount;
    const beCount = quant.beCount;
    const slCount = quant.lossCount;

    const nonBeWinRate = computeNonBeWinRate(quant.winCount, quant.lossCount);
    const breakevenWinRate = roundTo(
      quant.breakEvenWinRate ?? computeBreakevenWinRate(triggerR),
      1,
    );
    const breakevenContext = formatBreakevenPayoffContext(
      quant.breakEvenWinRate,
      quant.payoffRatio,
      triggerR,
    );
    const breakevenMarginPct =
      nonBeWinRate !== null
        ? roundTo(nonBeWinRate - breakevenWinRate, 1)
        : null;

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
        .filter((b) => b.count > 0 && b.netR > 0)
        .sort((a, b) => b.netR - a.netR || b.count - a.count)[0] ?? null;

    const pickWorst = (list: BucketSummary[]) =>
      [...list]
        .filter((b) => b.count > 0 && b.netR < 0)
        .sort((a, b) => a.netR - b.netR || b.count - a.count)[0] ?? null;

    const recentClosed = [...closed]
      .sort(
        (a, b) =>
          compareDateTimeStrings(b.dateTime, a.dateTime) ||
          (b.id ?? 0) - (a.id ?? 0),
      )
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
          category: 'focus',
          tone: 'danger',
          title: 'Stop giving back R on rule breaks',
          detail: `You broke your rules on ${discipline.ruleBreakCount} trade${discipline.ruleBreakCount === 1 ? '' : 's'}, which cost you ${discipline.ruleBreakCostR.toFixed(2)}R.${topMistake ? ` Your biggest leak was ${topMistake.tag} (${topMistake.totalR}R across ${topMistake.count}t).` : ' Wait for every checklist box before pulling the trigger.'}`,
          impact: `-${discipline.ruleBreakCostR.toFixed(2)}R`,
        });
      } else if (quant.rulesFollowedRate < 90) {
        suggestions.push({
          id: 'rule-adherence',
          category: 'focus',
          tone: 'warning',
          title: 'Tighten up your checklist',
          detail: `You followed your rules ${quant.rulesFollowedRate.toFixed(0)}% of the time. Getting above 90% will make your results much steadier.`,
        });
      }

      if (nonBeWinRate !== null && breakevenMarginPct !== null) {
        if (breakevenMarginPct < 0) {
          suggestions.push({
            id: 'be-margin-low',
            category: 'focus',
            tone: 'warning',
            title: 'Be pickier with your entries',
            detail: `You're winning ${nonBeWinRate.toFixed(1)}% of decisive trades, which is ${Math.abs(breakevenMarginPct)}% shy of the ${breakevenWinRate.toFixed(1)}% you need ${breakevenContext}. Pass on B/C setups and wait for A+ or A.`,
            impact: `${breakevenMarginPct}%`,
          });
        } else if (breakevenMarginPct === 0) {
          suggestions.push({
            id: 'be-margin-flat',
            category: 'focus',
            tone: 'warning',
            title: "You're right on the breakeven line",
            detail: `You're winning ${nonBeWinRate.toFixed(1)}% of decisive trades, matching the ${breakevenWinRate.toFixed(1)}% breakeven line ${breakevenContext}. Lean toward A+/A setups to build a positive cushion.`,
            impact: '0%',
          });
        } else {
          suggestions.push({
            id: 'be-margin-ok',
            category: 'keep',
            tone: 'positive',
            title: 'Your breakeven cushion is healthy',
            detail: `You're winning ${nonBeWinRate.toFixed(1)}% of decisive trades, giving you a +${breakevenMarginPct}% cushion above the ${breakevenWinRate.toFixed(1)}% breakeven line ${breakevenContext}.`,
            impact: `+${breakevenMarginPct}%`,
          });
        }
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
          category: 'focus',
          tone: 'danger',
          title: `Tighten up on ${topLeak.item.name}`,
          detail: `${topLeak.item.name} (${topLeak.kind}) is down ${formatSignedR(topLeak.item.netR)} over ${topLeak.item.count} trade${topLeak.item.count === 1 ? '' : 's'} (${topLeak.item.winRate}% win rate). Review those screenshots or pause it for a week.`,
          impact: formatSignedR(topLeak.item.netR),
        });
      }

      if (bestSetup && bestSetup.netR > 0) {
        suggestions.push({
          id: 'strongest-edge',
          category: 'keep',
          tone: 'positive',
          title: `Lean into ${bestSetup.name}`,
          detail: `${bestSetup.name} is carrying your book at ${formatSignedR(bestSetup.netR)} (${bestSetup.count}t, ${bestSetup.winRate}% win rate)${bestPair && bestPair.netR > 0 ? `, and ${bestPair.name} is your cleanest pair (${formatSignedR(bestPair.netR)})` : ''}.`,
          impact: formatSignedR(bestSetup.netR),
        });
      }

      const beSharePct = (beCount / closed.length) * 100;
      if (closed.length >= 5 && beSharePct >= 30) {
        suggestions.push({
          id: 'high-be-rate',
          category: 'focus',
          tone: 'warning',
          title: "Check if you're moving to BE too soon",
          detail: `${beSharePct.toFixed(0)}% of your closed trades ended at breakeven (0R). Make sure you're giving price enough room to breathe on its way to +${triggerR}R.`,
        });
      }

      if (quant.currentDrawdownR <= -3) {
        suggestions.push({
          id: 'drawdown-guard',
          category: 'focus',
          tone: 'danger',
          title: 'Slow down during this drawdown',
          detail: `You're ${quant.currentDrawdownR.toFixed(2)}R off your peak. Trade only your clearest A+ setups and skip anything borderline until you're back in rhythm.`,
          impact: `${quant.currentDrawdownR.toFixed(2)}R`,
        });
      } else if (closed.length < 30) {
        suggestions.push({
          id: 'sample-size',
          category: 'keep',
          tone: 'info',
          title: 'Keep building your sample',
          detail: `You have ${closed.length} closed trade${closed.length === 1 ? '' : 's'} here. Reaching 30+ closed trades will give you a much clearer read on your true edge.`,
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
      nonBeWinRate:
        nonBeWinRate !== null ? Number(nonBeWinRate.toFixed(1)) : null,
      breakevenWinRate: Number(breakevenWinRate.toFixed(1)),
      breakevenContext,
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
    q.totalGrowthR > 0 && q.meanR >= 0.4
      ? `Solid run. You're up ${formatSignedR(q.totalGrowthR)} (${formatSignedPct(q.totalGrowthPct)}) across ${totalClosed} trade${totalClosed === 1 ? '' : 's'}.`
      : q.totalGrowthR > 0
        ? `You're ahead by ${formatSignedR(q.totalGrowthR)} (${formatSignedPct(q.totalGrowthPct)}) across ${totalClosed} trade${totalClosed === 1 ? '' : 's'}.`
        : q.totalGrowthR < 0
          ? `Tough stretch. You're down ${formatSignedR(q.totalGrowthR)} (${formatSignedPct(q.totalGrowthPct)}) across ${totalClosed} trade${totalClosed === 1 ? '' : 's'}.`
          : `Dead even at 0.00R across ${totalClosed} trade${totalClosed === 1 ? '' : 's'}.`;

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
        <div
          role="group"
          aria-label="Summary view"
          className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-[#222228] bg-[#08080a] p-1"
        >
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
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                subTab === tab.id
                  ? 'bg-[#222228] text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <span>{tab.label}</span>
              {tab.id === 'suggestions' && summary.suggestions.length > 0 && (
                <span className="rounded bg-[#18181b] px-1.5 py-0.5 text-[10px] tabular-nums text-slate-300">
                  {summary.suggestions.length}
                </span>
              )}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span className="rounded-lg border border-[#222228] bg-[#08080a] px-2.5 py-1 text-[11px] font-medium text-slate-300">
            Dataset: <strong className="text-cyan-300">{scopeLabel}</strong>
          </span>
          <div className="hidden items-center gap-2 text-slate-300 md:flex">
            <TrendingUp className={`h-3.5 w-3.5 ${kpiTextClass(netRTier(q.totalGrowthR, totalClosed))}`} />
            <span>Net Return:</span>
            <strong
              className={`tabular-nums ${kpiTextClass(netRTier(q.totalGrowthR, totalClosed))}`}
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
            <span>Journal Snapshot · {scopeLabel}</span>
          </span>
          <span className="text-[11px] text-slate-400">
            {triggerR}R Plan (SL -1R · BE 0R · TP +{triggerR}R)
          </span>
        </div>

        <h2 className="text-lg font-bold text-white sm:text-xl">{headline}</h2>

        <div className="mt-3 space-y-2 text-[13px] leading-6 text-slate-300">
          <p>
            Across <strong className="text-white">{totalClosed}</strong> closed
            trade{totalClosed === 1 ? '' : 's'}, you booked{' '}
            <strong className="text-emerald-400">
              {summary.tpCount} win{summary.tpCount === 1 ? '' : 's'} (&gt;0R)
            </strong>
            ,{' '}
            <strong className="text-amber-300">{summary.beCount} BE (0R)</strong>
            , and{' '}
            <strong className="text-rose-400">
              {summary.slCount} loss{summary.slCount === 1 ? '' : 'es'} (&lt;0R)
            </strong>
            , averaging{' '}
            <strong
              className={q.meanR >= 0 ? 'text-emerald-400' : 'text-rose-400'}
            >
              {formatSignedR(q.meanR)}
            </strong>{' '}
            per trade.
          </p>
          {summary.nonBeWinRate !== null &&
          summary.breakevenMarginPct !== null ? (
            <p>
              To stay flat {summary.breakevenContext}, you only need to win{' '}
              <strong className="text-white">{summary.breakevenWinRate}%</strong>{' '}
              of your decisive trades. You&apos;re winning{' '}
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
          ) : (
            <p>
              To stay flat {summary.breakevenContext}, you need to win{' '}
              <strong className="text-white">{summary.breakevenWinRate}%</strong>{' '}
              of decisive trades. No winning or losing trades have closed
              yet (all {summary.beCount} closed{' '}
              {summary.beCount === 1 ? 'trade' : 'trades'} ended at breakeven).
            </p>
          )}
          <p>
            You stuck to your rules on{' '}
            <strong className="text-white">
              {q.rulesFollowedRate.toFixed(0)}%
            </strong>{' '}
            of trades ({q.rulesFollowedCount}/{totalClosed}).
            {summary.discipline.ruleBreakCount > 0
              ? summary.discipline.ruleBreakCostR > 0
                ? ` Rule breaks on ${summary.discipline.ruleBreakCount} trade${summary.discipline.ruleBreakCount === 1 ? '' : 's'} gave back ${summary.discipline.ruleBreakCostR.toFixed(2)}R.`
                : ` You broke rules on ${summary.discipline.ruleBreakCount} trade${summary.discipline.ruleBreakCount === 1 ? '' : 's'} (${formatSignedR(summary.ruleBrokenNetR)} net).`
              : ' Clean discipline with zero rule breaks.'}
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
              {summary.tpCount} W
            </span>
            <span className="font-semibold text-amber-300 tabular-nums">
              {summary.beCount} BE
            </span>
            <span className="font-semibold text-rose-400 tabular-nums">
              {summary.slCount} L
            </span>
          </div>
          <div className="mt-2 flex h-2 w-full overflow-hidden rounded-full bg-[#18181b]">
            {tpPct > 0 && (
              <div
                className="bg-emerald-400"
                style={{ width: `${tpPct}%` }}
              />
            )}
            {bePct > 0 && (
              <div className="bg-amber-300" style={{ width: `${bePct}%` }} />
            )}
            {slPct > 0 && (
              <div className="bg-rose-400" style={{ width: `${slPct}%` }} />
            )}
          </div>
          <p className="mt-2 text-[11px] text-slate-400">
            {tpPct.toFixed(0)}% W · {bePct.toFixed(0)}% BE · {slPct.toFixed(0)}
            % L
          </p>
        </div>

        {/* Breakeven Margin */}
        <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
            Breakeven Margin
          </div>
          {summary.breakevenMarginPct !== null &&
          summary.nonBeWinRate !== null ? (
            <>
              <div
                className={`mt-2 text-2xl font-bold tabular-nums ${kpiTextClass(
                  higherIsBetterTier(summary.breakevenMarginPct, 5, 0),
                )}`}
              >
                {summary.breakevenMarginPct >= 0 ? '+' : ''}
                {summary.breakevenMarginPct}%
              </div>
              <p className="mt-2 text-[11px] text-slate-400">
                {summary.nonBeWinRate}% actual vs {summary.breakevenWinRate}%
                needed {summary.breakevenContext} (excl. BE)
              </p>
            </>
          ) : (
            <>
              <div className="mt-2 text-2xl font-bold tabular-nums text-slate-400">
                -
              </div>
              <p className="mt-2 text-[11px] text-slate-400">
                No decisive trades yet ({summary.breakevenWinRate}% needed{' '}
                {summary.breakevenContext}, excl. BE)
              </p>
            </>
          )}
        </div>

        {/* Drawdown Check */}
        <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
            Drawdown Check
          </div>
          <div
            className={`mt-2 text-2xl font-bold tabular-nums ${kpiTextClass(
              drawdownRTier(q.maxDrawdownR, totalClosed),
            )}`}
          >
            {q.maxDrawdownR < 0 ? `${q.maxDrawdownR.toFixed(2)}R` : '0.00R'}
          </div>
          <p className="mt-2 text-[11px] text-slate-400">
            {Math.abs(q.currentDrawdownR) < 1e-9
              ? 'Currently at equity peak'
              : `Currently ${Math.abs(q.currentDrawdownR).toFixed(2)}R below peak`}
          </p>
        </div>

        {/* Rule Discipline */}
        <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="text-[11px] font-medium uppercase tracking-wider text-slate-400">
            Rule Discipline
          </div>
          <div
            className={`mt-2 text-2xl font-bold tabular-nums ${kpiTextClass(
              higherIsBetterTier(q.rulesFollowedRate, 90, 75),
            )}`}
          >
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
                <th className="px-3 py-2.5 text-right">Wins (&gt;0R)</th>
                <th className="px-3 py-2.5 text-right">BE (0R)</th>
                <th className="px-3 py-2.5 text-right">Losses (&lt;0R)</th>
                <th className="px-3 py-2.5 text-right">Win %</th>
                <th className="px-3 py-2.5 text-right">Net R</th>
                <th className="px-5 py-2.5 text-right">Takeaway</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#222228]">
              {summary.setupBuckets.map((row) => {
                const takeaway =
                  row.count === 0
                    ? 'No trades yet'
                    : row.netR >= 6
                      ? 'Top performer'
                      : row.netR > 0
                        ? 'Working well'
                        : row.netR === 0
                          ? 'Flat'
                          : 'Dragging results';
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

      {subTab === 'suggestions' && (() => {
        const focusItems = summary.suggestions.filter((s) => s.category === 'focus');
        const topFocus = focusItems[0] ?? null;
        const otherItems = summary.suggestions.filter((s) => s.id !== topFocus?.id);
        const accentFor = (tone: SuggestionItem['tone']) =>
          tone === 'positive'
            ? 'border-l-emerald-400'
            : tone === 'danger'
              ? 'border-l-rose-400'
              : tone === 'warning'
                ? 'border-l-amber-400'
                : 'border-l-sky-400';
        const impactFor = (tone: SuggestionItem['tone']) =>
          tone === 'positive'
            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
            : tone === 'danger'
              ? 'border-rose-500/30 bg-rose-500/10 text-rose-300'
              : tone === 'warning'
                ? 'border-amber-500/30 bg-amber-500/10 text-amber-300'
                : 'border-sky-500/30 bg-sky-500/10 text-sky-300';

        return (
        <div className="space-y-4">
          {topFocus && (
            <div className={`card-sheen rounded-xl border border-[#222228] border-l-2 ${accentFor(topFocus.tone)} bg-[#101013] p-5`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-amber-300">
                  <Lightbulb className="h-3.5 w-3.5" />
                  <span>What to focus on next</span>
                </span>
                {topFocus.impact && (
                  <span className={`rounded-md border px-2 py-0.5 text-xs font-semibold tabular-nums ${impactFor(topFocus.tone)}`}>
                    {topFocus.impact}
                  </span>
                )}
              </div>
              <h3 className="mt-2 text-base font-semibold text-white">
                {topFocus.title}
              </h3>
              <p className="mt-1 text-[13px] leading-relaxed text-slate-300">
                {topFocus.detail}
              </p>
            </div>
          )}

          {otherItems.length > 0 && (
            <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-5">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-white">
                  {topFocus ? 'More Coaching Notes' : 'Coaching Notes'}
                </h3>
                <span className="text-[11px] text-slate-400">
                  Based on {totalClosed} closed trade{totalClosed === 1 ? '' : 's'}
                </span>
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                {otherItems.map((item) => (
                  <div
                    key={item.id}
                    className={`rounded-xl border border-[#222228] border-l-2 ${accentFor(item.tone)} bg-[#08080a] p-4`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[13px] font-semibold text-white">
                        {item.title}
                      </span>
                      {item.impact && (
                        <span className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold tabular-nums ${impactFor(item.tone)}`}>
                          {item.impact}
                        </span>
                      )}
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                      {item.detail}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Where you're making money vs leaking R */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-5">
              <div className="mb-3 flex items-center gap-2">
                <Award className="h-4 w-4 text-emerald-400" />
                <h3 className="text-sm font-semibold text-white">
                  Where you&apos;re making money
                </h3>
              </div>
              <div className="space-y-2 text-xs">
                {(() => {
                  const profitBuckets = [
                    { label: 'Best Setup', item: summary.bestSetup },
                    { label: 'Best Pair', item: summary.bestPair },
                    { label: 'Best Session', item: summary.bestSession },
                    { label: 'Best Day', item: summary.bestWeekday },
                  ].filter(
                    (entry): entry is { label: string; item: BucketSummary } =>
                      entry.item !== null,
                  );

                  if (profitBuckets.length === 0) {
                    return (
                      <div className="rounded-lg border border-[#222228] bg-[#08080a] p-4 text-xs leading-relaxed text-slate-400">
                        No positive setups, pairs, sessions, or days in this view yet. Focus on cutting the leaks on the right first.
                      </div>
                    );
                  }

                  return profitBuckets.map(({ label, item }) => (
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
                      <span className="font-semibold tabular-nums text-emerald-400">
                        {formatSignedR(item.netR)}
                      </span>
                    </div>
                  ));
                })()}
              </div>
            </div>

            <div className="card-sheen rounded-xl border border-[#222228] bg-[#101013] p-5">
              <div className="mb-3 flex items-center gap-2">
                {hasWatchouts ? (
                  <ShieldAlert className="h-4 w-4 text-rose-400" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                )}
                <h3 className="text-sm font-semibold text-white">
                  Where you&apos;re leaking R
                </h3>
              </div>
              {!hasWatchouts ? (
                <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-4 text-xs leading-relaxed text-emerald-200">
                  Nothing bleeding right now. Every setup, pair, session, and weekday is holding up.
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
        );
      })()}
    </div>
  );
}
