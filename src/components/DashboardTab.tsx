import { Suspense, useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  CalendarDays,
  Plus,
  Scale,
  ShieldCheck,
  Sparkles,
  Target,
  TrendingUp,
  Upload,
} from 'lucide-react';
import { createRetryableLazy } from '../utils/retryableLazy';
import { computeNonBeWinRate } from '../utils/formatters';
import {
  drawdownRTier,
  higherIsBetterTier,
  kpiHexColor,
  kpiTextClass,
  netRTier,
  winExclBeTier,
} from '../utils/kpiColors';
import { normalizeRiskPct } from '../utils/quantMath';
import { ErrorBoundary } from './ErrorBoundary';

const dashboardChartsRowLazy = createRetryableLazy(() =>
  import('./DashboardChartsRow').then((m) => ({
    default: m.DashboardChartsRow,
  })),
);
const DashboardChartsRow = dashboardChartsRowLazy.Component;
import type {
  DailyNote,
  OperatingMode,
  Trade,
  TradingAccount,
  UserSettings,
} from '../types/trade';
import {
  compareDateTimeStrings,
  computeQuantSummary,
  formatFixed,
} from '../utils/quantMath';
import { CalendarPnlCard } from './CalendarPnlCard';

interface DashboardTabProps {
  trades: Trade[];
  calendarTrades?: Trade[];
  dailyNotes: DailyNote[];
  settings: UserSettings;
  activeMode: OperatingMode;
  scopeLabel: string;
  calendarScopeKey?: string;
  activeLiveAccountCount: number;
  isCombinedLiveView: boolean;
  accounts?: TradingAccount[];
  accountNameById: Map<string, string>;
  onLogTrade: () => void;
  onOpenAccountManager: () => void;
  onLoadSampleData: () => Promise<void>;
  onOpenImport: () => void;
  onInspectTrade: (trade: Trade) => void;
  onViewAllTrades: () => void;
  onSaveNote: (note: DailyNote) => Promise<boolean | void>;
  onDeleteNote: (
    date: string,
    accountId?: string | null,
  ) => Promise<boolean | void>;
  onSelectDay?: (dateStr: string) => void;
  onQuickCloseTrade?: (
    trade: Trade,
    outcome: 'TP Hit' | 'BE Hit' | 'SL Hit',
  ) => Promise<void>;
}

function SemiCircleGauge({
  pct,
  color = '#1197e2',
  isLight = false,
}: {
  pct: number;
  color?: string;
  isLight?: boolean;
}) {
  const safePct = Number.isFinite(pct) ? pct : 0;
  const clamped = Math.max(0, Math.min(100, safePct));
  const r = 30;
  const halfC = Math.PI * r;
  const dash = (clamped / 100) * halfC;
  const trackColor = isLight ? '#d8d6ce' : '#222228';

  return (
    <svg
      width="76"
      height="44"
      viewBox="0 0 76 44"
      aria-hidden="true"
      className="shrink-0"
    >
      <path
        d="M 8 38 A 30 30 0 0 1 68 38"
        fill="none"
        stroke={trackColor}
        strokeWidth="6"
        strokeLinecap="round"
      />
      {clamped > 0 && (
        <path
          d="M 8 38 A 30 30 0 0 1 68 38"
          fill="none"
          stroke={color}
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={`${dash} ${halfC}`}
        />
      )}
    </svg>
  );
}

export function DashboardTab({
  trades,
  calendarTrades,
  dailyNotes,
  settings,
  activeMode,
  scopeLabel,
  calendarScopeKey,
  activeLiveAccountCount,
  isCombinedLiveView,
  accounts = [],
  accountNameById,
  onLogTrade,
  onOpenAccountManager,
  onLoadSampleData,
  onOpenImport,
  onInspectTrade,
  onViewAllTrades,
  onSaveNote,
  onDeleteNote,
  onSelectDay,
  onQuickCloseTrade,
}: DashboardTabProps) {
  const [activityTab, setActivityTab] = useState<'recent' | 'open'>('recent');
  const [closingTradeIds, setClosingTradeIds] = useState<Set<number>>(
    () => new Set(),
  );
  const [loadingDemo, setLoadingDemo] = useState(false);

  const quant = useMemo(
    () =>
      computeQuantSummary(
        trades,
        settings.riskPercentPerTrade,
        settings.riskFreeRatePct,
      ),
    [trades, settings.riskPercentPerTrade, settings.riskFreeRatePct],
  );

  const recentTrades = useMemo(
    () =>
      [...trades]
        .filter((t) => t.status !== 'Running')
        .sort((a, b) => compareDateTimeStrings(b.dateTime, a.dateTime))
        .slice(0, 8),
    [trades],
  );

  const openTrades = useMemo(
    () =>
      [...trades]
        .filter((t) => t.status === 'Running')
        .sort((a, b) => compareDateTimeStrings(b.dateTime, a.dateTime)),
    [trades],
  );

  const hasCalendarTrades = Boolean(calendarTrades && calendarTrades.length > 0);
  if (trades.length === 0 && !hasCalendarTrades) {
    const needsAccountFirst =
      activeMode === 'live_account' && activeLiveAccountCount === 0;
    return (
      <div className="card-sheen flex flex-col items-center justify-center rounded-2xl border border-[#222228] bg-[#101013] px-6 py-20 text-center">
        <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#1197e2]/15 text-[#1197e2]">
          <TrendingUp className="h-7 w-7" />
        </div>
        <h2 className="text-xl font-bold text-white">
          {needsAccountFirst
            ? 'Create a Live Account to Start'
            : `${settings.brandName} · ${scopeLabel}`}
        </h2>
        <p className="mt-1.5 max-w-md text-xs leading-relaxed text-slate-400">
          {needsAccountFirst
            ? 'Live Account Mode tracks R-multiple performance separately per trading account. Create your first Live Account, or switch back to R:R Mode anytime.'
            : activeMode === 'live_account'
              ? 'Log your first Live Account execution in R-multiples or adjust active filters.'
              : 'Log your first execution, load 24 synthetic demo trades in R:R Mode to explore Edge Score v2 and Monte Carlo simulations, or restore a saved JSON backup.'}
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          {needsAccountFirst ? (
            <button
              type="button"
              onClick={onOpenAccountManager}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400"
            >
              <Plus className="h-4 w-4" />
              <span>Create First Live Account</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={onLogTrade}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1197e2] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#0e86ca]"
            >
              <Plus className="h-4 w-4" />
              <span>Log First Trade</span>
            </button>
          )}
          {activeMode === 'rr' && (
            <button
              type="button"
              disabled={loadingDemo}
              onClick={async () => {
                setLoadingDemo(true);
                try {
                  await onLoadSampleData();
                } catch {
                  // Handled via parent toast
                } finally {
                  setLoadingDemo(false);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#2c2c34] bg-[#18181b] px-4 py-2 text-xs font-semibold text-slate-200 transition hover:bg-[#222228] disabled:opacity-50"
            >
              <Sparkles className="h-4 w-4 text-[#1197e2]" />
              <span>{loadingDemo ? 'Loading...' : 'Load Demo Data'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={onOpenImport}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#222228] px-4 py-2 text-xs font-medium text-slate-300 transition hover:bg-[#17171b]"
          >
            <Upload className="h-4 w-4" />
            <span>Import JSON</span>
          </button>
        </div>
      </div>
    );
  }

  const avgWinLossTotal = quant.avgWinR + quant.avgLossR;
  const winBarPct =
    avgWinLossTotal > 0 ? (quant.avgWinR / avgWinLossTotal) * 100 : 50;
  const lossBarPct = 100 - winBarPct;
  const winRateExclBe = computeNonBeWinRate(quant.winCount, quant.lossCount);

  const netReturnTier = netRTier(quant.totalGrowthR, quant.closedCount);
  const tradeWinTier = higherIsBetterTier(
    quant.closedCount > 0 ? quant.fullWinRate : null,
    35,
    20,
  );
  const winExclBeKpiTier = winExclBeTier(winRateExclBe, quant.breakEvenWinRate);
  const profitFactorTier = higherIsBetterTier(quant.profitFactor, 1.75, 1.0);
  const expectancyTier = higherIsBetterTier(
    quant.closedCount > 0 ? quant.meanR : null,
    0.25,
    0,
  );
  const dayWinTier = higherIsBetterTier(
    quant.tradingDays > 0 ? quant.profitableDaysPct : null,
    55,
    40,
  );
  const avgWinLossTier = higherIsBetterTier(quant.payoffRatio, 2.0, 1.0);
  const sqnTier = higherIsBetterTier(quant.sqn, 2.5, 1.6);
  const sqnPerTradeTier = higherIsBetterTier(quant.sqnPerTrade, 0.25, 0);
  const sharpeTier = higherIsBetterTier(quant.sharpeRatio, 2.0, 0.01);
  const maxDdTier = drawdownRTier(quant.maxDrawdownR, quant.closedCount);
  const sortinoTier = higherIsBetterTier(quant.sortinoRatio, 1.5, 0.01);

  return (
    <div className="space-y-4">
      {isCombinedLiveView && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2 text-xs text-emerald-200">
          <span>
            <strong>Combined Live Accounts View:</strong> Displaying aggregated R-multiple statistics across multiple live trading accounts.
          </span>
        </div>
      )}
      {quant.closedCount === 0 && trades.length > 0 && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-200">
          All {trades.length} trade{trades.length === 1 ? '' : 's'} in this view are currently <strong>Running</strong>. Equity curves and closed-trade metrics update when a trade closes.
        </div>
      )}
      {trades.length === 0 ? (
        <div className="card-sheen flex flex-col items-center justify-center rounded-xl border border-[#222228] bg-[#101013] px-6 py-10 text-center">
          <p className="text-sm font-semibold text-white">
            No trades match the active filters in this view.
          </p>
          <p className="mt-1 text-xs text-slate-400">
            Monthly calendar & cross-month weekly reviews remain available below.
          </p>
        </div>
      ) : (
        <>
      {/* Row 1: 12-Card KPI Strip (2 balanced rows of 6) */}
      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
        {/* 1. Net Return (R) */}
        <div className="card-sheen flex flex-col justify-between rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-slate-400">
            <span>Net Return (R)</span>
            <TrendingUp className={`h-3.5 w-3.5 ${kpiTextClass(netReturnTier)}`} />
          </div>
          <div
            className={`tabular-nums mt-2 text-2xl font-bold ${kpiTextClass(
              netReturnTier,
            )}`}
          >
            {Number(formatFixed(quant.totalGrowthR)) > 0 ? '+' : ''}
            {formatFixed(quant.totalGrowthR)}R
          </div>
          <div className="tabular-nums mt-2 flex items-center justify-between gap-2 text-[11px] text-slate-400">
            <span>{quant.closedCount} closed</span>
            <span>
              {Number(formatFixed(quant.totalGrowthPct)) > 0 ? '+' : ''}
              {formatFixed(quant.totalGrowthPct)}% (Comp{' '}
              {Number(formatFixed(quant.endingCompoundPct)) > 0 ? '+' : ''}
              {formatFixed(quant.endingCompoundPct)}%)
            </span>
          </div>
        </div>

        {/* 2. Trade Win % */}
        <div className="card-sheen flex flex-col justify-between rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-slate-400">
            <span>Trade Win %</span>
            <Target className={`h-3.5 w-3.5 ${kpiTextClass(tradeWinTier)}`} />
          </div>
          <div className="mt-2 flex items-end justify-between gap-2">
            <div>
              <SemiCircleGauge
                pct={quant.fullWinRate}
                color={kpiHexColor(tradeWinTier, settings.theme === 'light')}
                isLight={settings.theme === 'light'}
              />
              <div
                className={`tabular-nums -mt-1 text-lg font-bold ${kpiTextClass(
                  tradeWinTier,
                )}`}
              >
                {quant.fullWinRate.toFixed(1)}%
              </div>
            </div>
            <div className="tabular-nums space-y-0.5 text-right text-[11px] text-slate-400">
              <div>{quant.winCount} W</div>
              <div>{quant.beCount} BE</div>
              <div>{quant.lossCount} L</div>
            </div>
          </div>
        </div>

        {/* 2b. Win % (Excl. BE) */}
        <div className="card-sheen flex flex-col justify-between rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-slate-400">
            <span>Win % (Excl. BE)</span>
            <Target className={`h-3.5 w-3.5 ${kpiTextClass(winExclBeKpiTier)}`} />
          </div>
          <div className="mt-2 flex items-end justify-between gap-2">
            <div>
              <SemiCircleGauge
                pct={winRateExclBe ?? 0}
                color={kpiHexColor(winExclBeKpiTier, settings.theme === 'light')}
                isLight={settings.theme === 'light'}
              />
              <div
                className={`tabular-nums -mt-1 text-lg font-bold ${kpiTextClass(
                  winExclBeKpiTier,
                )}`}
              >
                {winRateExclBe !== null ? `${winRateExclBe.toFixed(1)}%` : '-'}
              </div>
            </div>
            <div className="tabular-nums space-y-0.5 text-right text-[11px] text-slate-400">
              <div>{quant.winCount} W</div>
              <div>{quant.lossCount} L</div>
            </div>
          </div>
        </div>

        {/* 3. Profit Factor */}
        <div className="card-sheen flex flex-col justify-between rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-slate-400">
            <span>Profit Factor</span>
            <Scale className={`h-3.5 w-3.5 ${kpiTextClass(profitFactorTier)}`} />
          </div>
          <div
            className={`tabular-nums mt-2 text-2xl font-bold ${kpiTextClass(
              profitFactorTier,
            )}`}
          >
            {quant.profitFactor === null
              ? '-'
              : quant.profitFactor === Infinity
                ? '∞'
                : quant.profitFactor.toFixed(2)}
          </div>
          <div className="tabular-nums mt-2 text-[11px] text-slate-400">
            +{formatFixed(quant.grossProfitR)}R ÷{' '}
            {quant.grossLossAbsR > 0 ? '-' : ''}
            {formatFixed(quant.grossLossAbsR)}R
          </div>
        </div>

        {/* 4. Expectancy */}
        <div className="card-sheen flex flex-col justify-between rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-slate-400">
            <span>Expectancy</span>
            <Sparkles className={`h-3.5 w-3.5 ${kpiTextClass(expectancyTier)}`} />
          </div>
          <div
            className={`tabular-nums mt-2 text-2xl font-bold ${kpiTextClass(
              expectancyTier,
            )}`}
          >
            {Number(formatFixed(quant.meanR)) > 0 ? '+' : ''}
            {formatFixed(quant.meanR)}R
          </div>
          <div className="tabular-nums mt-2 flex items-center justify-between gap-2 text-[11px] text-slate-400">
            <span>
              {Number(formatFixed(quant.meanPct)) > 0 ? '+' : ''}
              {formatFixed(quant.meanPct)}% / trade
            </span>
            <span>
              Rules: {quant.rulesFollowedRate.toFixed(0)}%
            </span>
          </div>
        </div>

        {/* 5. Day Win % */}
        <div className="card-sheen flex flex-col justify-between rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-slate-400">
            <span>Day Win %</span>
            <CalendarDays className={`h-3.5 w-3.5 ${kpiTextClass(dayWinTier)}`} />
          </div>
          <div className="mt-2 flex items-end justify-between gap-2">
            <div>
              <SemiCircleGauge
                pct={quant.profitableDaysPct}
                color={kpiHexColor(dayWinTier, settings.theme === 'light')}
                isLight={settings.theme === 'light'}
              />
              <div
                className={`tabular-nums -mt-1 text-lg font-bold ${kpiTextClass(
                  dayWinTier,
                )}`}
              >
                {quant.profitableDaysPct.toFixed(1)}%
              </div>
            </div>
            <div className="tabular-nums text-right text-[11px] text-slate-400">
              {quant.tradingDays} day{quant.tradingDays === 1 ? '' : 's'}
            </div>
          </div>
        </div>

        {/* 5. Avg Win / Loss */}
        <div className="card-sheen flex flex-col justify-between rounded-xl border border-[#222228] bg-[#101013] p-4">
          <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-slate-400">
            <span>Avg Win / Loss</span>
            <span className="text-[10px] text-slate-500">R Ratio</span>
          </div>
          <div
            className={`tabular-nums mt-2 text-2xl font-bold ${kpiTextClass(
              avgWinLossTier,
            )}`}
          >
            {quant.payoffRatio === null
              ? '-'
              : quant.payoffRatio === Infinity
                ? '∞'
                : quant.payoffRatio.toFixed(2)}
          </div>
          <div className="mt-2 space-y-1.5">
            <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-[#17171b]">
              <div
                className="bg-[#0ca30c]"
                style={{ width: `${winBarPct}%` }}
              />
              <div
                className="bg-[#d03b3b]"
                style={{ width: `${lossBarPct}%` }}
              />
            </div>
            <div className="tabular-nums flex items-center justify-between text-[10px]">
              <span className="text-[#0ca30c]">
                +{formatFixed(quant.avgWinR)}R avg
              </span>
              <span className="text-[#d03b3b]">
                {quant.avgLossR > 0 ? '-' : ''}
                {formatFixed(quant.avgLossR)}R avg
              </span>
            </div>
          </div>
        </div>

        {/* 8. Rolling SQN (Last Nt) */}
        <div
          title="Rolling 100-Trade SQN: √N × (Expectancy ÷ StdDev) over your latest 100 closed trades"
          className="card-sheen flex flex-col justify-between rounded-xl border border-[#222228] bg-[#101013] p-4"
        >
          <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-slate-400">
            <span>
              SQN (Last {quant.closedCount > 0 ? quant.sqnSampleSize : 100}t)
            </span>
            <ShieldCheck className={`h-3.5 w-3.5 ${kpiTextClass(sqnTier)}`} />
          </div>
          <div
            className={`tabular-nums mt-2 text-2xl font-bold ${kpiTextClass(
              sqnTier,
            )}`}
          >
            {quant.sqn !== null ? quant.sqn.toFixed(2) : '-'}
          </div>
          <div className="tabular-nums mt-2 flex items-center justify-between gap-2 text-[11px] text-slate-400">
            <span className="truncate">{quant.sqnLabel}</span>
            <span className="shrink-0">Last {quant.sqnSampleSize}t</span>
          </div>
        </div>

        {/* 9. SQN/Trade */}
        <div
          title="SQN-per-Trade: Expectancy ÷ Trade StdDev (pure R efficiency, no risk-free rate; aim > 0.25)"
          className="card-sheen flex flex-col justify-between rounded-xl border border-[#222228] bg-[#101013] p-4"
        >
          <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-slate-400">
            <span>SQN/Trade</span>
            <Activity className={`h-3.5 w-3.5 ${kpiTextClass(sqnPerTradeTier)}`} />
          </div>
          <div
            className={`tabular-nums mt-2 text-2xl font-bold ${kpiTextClass(
              sqnPerTradeTier,
            )}`}
          >
            {quant.sqnPerTrade !== null ? formatFixed(quant.sqnPerTrade) : '-'}
          </div>
          <div className="tabular-nums mt-2 flex items-center justify-between gap-2 text-[11px] text-slate-400">
            <span>SD {quant.stdDevR.toFixed(2)}R</span>
            <span>Aim &gt; 0.25</span>
          </div>
        </div>

        {/* 10. Sharpe Ratio */}
        <div
          title="Annualized Sharpe Ratio: (Annualized Return − Risk-Free Rate) ÷ Annualized Total StdDev across trading days (Rf auto-synced to NY Fed EFFR)"
          className="card-sheen flex flex-col justify-between rounded-xl border border-[#222228] bg-[#101013] p-4"
        >
          <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-slate-400">
            <span>Annual Sharpe</span>
            <TrendingUp className={`h-3.5 w-3.5 ${kpiTextClass(sharpeTier)}`} />
          </div>
          <div
            className={`tabular-nums mt-2 text-2xl font-bold ${kpiTextClass(
              sharpeTier,
            )}`}
          >
            {quant.sharpeRatio !== null ? formatFixed(quant.sharpeRatio) : '-'}
          </div>
          <div className="tabular-nums mt-2 flex items-center justify-between gap-2 text-[11px] text-slate-400">
            <span>Fed Funds {quant.riskFreeRatePct.toFixed(2)}%</span>
            <span>
              {quant.annualizedStdDevPct !== null
                ? `SD ${quant.annualizedStdDevPct.toFixed(1)}%`
                : 'Need 2+ days'}
            </span>
          </div>
        </div>

        {/* 11. Max Drawdown */}
        <div
          title="Peak-to-trough maximum drawdown in R"
          className="card-sheen flex flex-col justify-between rounded-xl border border-[#222228] bg-[#101013] p-4"
        >
          <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-slate-400">
            <span>Max Drawdown</span>
            <Scale className={`h-3.5 w-3.5 ${kpiTextClass(maxDdTier)}`} />
          </div>
          <div
            className={`tabular-nums mt-2 text-2xl font-bold ${kpiTextClass(
              maxDdTier,
            )}`}
          >
            {quant.closedCount > 0 ? `${formatFixed(quant.maxDrawdownR)}R` : '-'}
          </div>
          <div className="tabular-nums mt-2 flex items-center justify-between gap-2 text-[11px] text-slate-400">
            <span>Cur {formatFixed(quant.currentDrawdownR)}R</span>
            <span>Ulcer {quant.ulcerIndexR.toFixed(2)}R</span>
          </div>
        </div>

        {/* 12. Sortino Ratio */}
        <div
          title="Institutional Sortino Ratio (MAR = 0): Expectancy ÷ Downside Deviation"
          className="card-sheen flex flex-col justify-between rounded-xl border border-[#222228] bg-[#101013] p-4"
        >
          <div className="flex items-center justify-between text-[11px] font-medium uppercase tracking-wider text-slate-400">
            <span>Sortino Ratio</span>
            <TrendingUp className={`h-3.5 w-3.5 ${kpiTextClass(sortinoTier)}`} />
          </div>
          <div
            className={`tabular-nums mt-2 text-2xl font-bold ${kpiTextClass(
              sortinoTier,
            )}`}
          >
            {quant.sortinoRatio === null
              ? '-'
              : quant.sortinoRatio === Infinity
                ? '∞'
                : formatFixed(quant.sortinoRatio)}
          </div>
          <div className="tabular-nums mt-2 flex items-center justify-between gap-2 text-[11px] text-slate-400">
            <span>Downside {quant.downsideDevR.toFixed(2)}R</span>
            <span>MAR = 0</span>
          </div>
        </div>
      </div>

      {/* Row 2: LuxAlgo 3-Column Hero Row (Edge Score v2 | Cumulative P&L + Relative DD | Net Daily P&L) */}
      <ErrorBoundary onReset={dashboardChartsRowLazy.reset}>
        <Suspense
          fallback={
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
              <div className="h-[304px] animate-pulse rounded-xl border border-[#222228] bg-[#101013] p-4 xl:col-span-4" />
              <div className="h-[304px] animate-pulse rounded-xl border border-[#222228] bg-[#101013] p-4 xl:col-span-4" />
              <div className="h-[304px] animate-pulse rounded-xl border border-[#222228] bg-[#101013] p-4 xl:col-span-4" />
            </div>
          }
        >
          <DashboardChartsRow quant={quant} theme={settings.theme} />
        </Suspense>
      </ErrorBoundary>
        </>
      )}

      {/* Row 3: Calendar (8 cols) + Activity Feed (4 cols) */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div className="min-w-0 xl:col-span-8">
          <CalendarPnlCard
            trades={calendarTrades ?? trades}
            riskPercentPerTrade={settings.riskPercentPerTrade}
            dailyNotes={dailyNotes}
            scopeKey={calendarScopeKey}
            isCombinedLiveView={isCombinedLiveView}
            accounts={accounts}
            brandName={settings.brandName}
            scopeLabel={scopeLabel}
            partialTriggerR={settings.partialTriggerR}
            onSaveNote={onSaveNote}
            onDeleteNote={onDeleteNote}
            onSelectDay={onSelectDay}
          />
        </div>

        {/* Activity Feed */}
        <div className="card-sheen flex flex-col justify-between rounded-xl border border-[#222228] bg-[#101013] p-4 xl:col-span-4">
          <div>
            <div className="mb-3 flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                Activity
              </h3>
              <div
                role="group"
                aria-label="Activity list filter"
                className="inline-flex rounded-lg border border-[#222228] bg-[#08080a] p-0.5 text-[11px]"
              >
                <button
                  type="button"
                  aria-pressed={activityTab === 'recent'}
                  onClick={() => setActivityTab('recent')}
                  className={`rounded-md px-2.5 py-1 font-medium transition ${
                    activityTab === 'recent'
                      ? 'bg-[#222228] text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Recent trades
                </button>
                <button
                  type="button"
                  aria-pressed={activityTab === 'open'}
                  onClick={() => setActivityTab('open')}
                  className={`rounded-md px-2.5 py-1 font-medium transition ${
                    activityTab === 'open'
                      ? 'bg-[#222228] text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Open ({openTrades.length})
                </button>
              </div>
            </div>

            <div className="divide-y divide-[#222228]">
              {(activityTab === 'recent' ? recentTrades : openTrades).length ===
              0 ? (
                <div className="py-12 text-center text-xs text-slate-400">
                  {activityTab === 'recent'
                    ? 'No closed trades yet.'
                    : 'No open running trades.'}
                </div>
              ) : (
                (activityTab === 'recent' ? recentTrades : openTrades).map(
                  (t) => {
                    const isWin = t.actualGrowthR > 1e-9;
                    const isLoss = t.actualGrowthR < -1e-9;
                    const badgeLabel =
                      t.status === 'Running'
                        ? 'OPEN'
                        : isWin
                          ? 'WIN'
                          : isLoss
                            ? 'LOSS'
                            : 'BE';
                    const badgeTone =
                      t.status === 'Running'
                        ? 'bg-blue-500/15 text-blue-300'
                        : isWin
                          ? 'bg-[#0ca30c]/15 text-[#0ca30c]'
                          : isLoss
                            ? 'bg-[#d03b3b]/15 text-[#d03b3b]'
                            : 'bg-amber-500/15 text-amber-300';

                    const canQuickClose =
                      t.status === 'Running' &&
                      t.id !== undefined &&
                      Boolean(onQuickCloseTrade);

                    return (
                      <div
                        key={t.id ?? `${t.dateTime}-${t.pair}`}
                        className="flex w-full items-center justify-between gap-2 py-2.5 transition hover:bg-[#17171b]/60"
                      >
                        <button
                          type="button"
                          onClick={() => onInspectTrade(t)}
                          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                        >
                          <span
                            className={`w-11 shrink-0 rounded py-0.5 text-center text-[10px] font-bold ${badgeTone}`}
                          >
                            {badgeLabel}
                          </span>
                          <div className="min-w-0">
                            <div className="truncate text-xs font-bold text-white">
                              {t.pair}
                            </div>
                            <div className="text-[10px] text-slate-500">
                              {t.dateTime.slice(0, 10)} · {t.session}
                              {isCombinedLiveView && t.accountId
                                ? ` · ${accountNameById.get(t.accountId) ?? 'Live Account'}`
                                : ''}
                            </div>
                          </div>
                        </button>

                        {canQuickClose ? (
                          <div className="flex shrink-0 items-center gap-1">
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
                                  t.id !== undefined && closingTradeIds.has(t.id)
                                }
                                title={`Close ${t.pair} as ${btn.outcome}`}
                                aria-label={`Close ${t.pair} as ${btn.outcome}`}
                                onClick={async () => {
                                  if (t.id === undefined || !onQuickCloseTrade) {
                                    return;
                                  }
                                  const tradeId = t.id;
                                  setClosingTradeIds((prev) => {
                                    const next = new Set(prev);
                                    next.add(tradeId);
                                    return next;
                                  });
                                  try {
                                    await onQuickCloseTrade(t, btn.outcome);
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
                        ) : (
                          <button
                            type="button"
                            onClick={() => onInspectTrade(t)}
                            className="tabular-nums text-right"
                          >
                            <div
                              className={`text-xs font-bold ${
                                t.status === 'Running'
                                  ? 'text-slate-400'
                                  : isWin
                                    ? 'text-[#0ca30c]'
                                    : isLoss
                                      ? 'text-[#d03b3b]'
                                      : 'text-slate-300'
                              }`}
                            >
                              {t.status === 'Running'
                                ? 'Running'
                                : (() => {
                                    const cleanR =
                                      Math.abs(t.actualGrowthR) < 1e-9
                                        ? 0
                                        : t.actualGrowthR;
                                    const formattedR = formatFixed(cleanR);
                                    return `${formattedR !== '0.00' && cleanR > 0 ? '+' : ''}${formattedR}R`;
                                  })()}
                            </div>
                            {t.status !== 'Running' && (
                              <div className="text-[10px] text-slate-500">
                                {(() => {
                                  const pct =
                                    t.actualGrowthR *
                                    normalizeRiskPct(settings.riskPercentPerTrade);
                                  const clean =
                                    Math.abs(pct) < 1e-9 ? 0 : pct;
                                  const formatted = formatFixed(clean);
                                  return `${formatted !== '0.00' && clean > 0 ? '+' : ''}${formatted}%`;
                                })()}
                              </div>
                            )}
                          </button>
                        )}
                      </div>
                    );
                  },
                )
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onViewAllTrades}
            className="mt-3 inline-flex w-full items-center justify-center gap-1 rounded-lg border border-[#222228] bg-[#08080a] py-2 text-xs font-medium text-slate-300 transition hover:text-white"
          >
            <span>View all trades</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
