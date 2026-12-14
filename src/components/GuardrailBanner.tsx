import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Lock, ShieldCheck } from 'lucide-react';
import type { Trade, UserSettings } from '../types/trade';
import { evaluateGuardrails, getLocalTodayKey } from '../utils/guardrails';

interface GuardrailBannerProps {
  /** Unfiltered trades scoped strictly to the active mode (and active live account if selected) */
  trades: Trade[];
  settings: UserSettings;
  scopeLabel: string;
}

export function GuardrailBanner({
  trades,
  settings,
  scopeLabel,
}: GuardrailBannerProps) {
  const maxDailyLossR = settings.maxDailyLossR;
  const maxOverallDdR = settings.maxOverallDrawdownR;
  const maxTradesPerDay = settings.maxTradesPerDay;

  const hasAnyLimit =
    maxDailyLossR > 0 || maxOverallDdR > 0 || maxTradesPerDay > 0;

  const [todayKey, setTodayKey] = useState<string>(() => getLocalTodayKey());

  useEffect(() => {
    if (!hasAnyLimit) return;
    const syncTodayKey = () => {
      const next = getLocalTodayKey();
      setTodayKey((prev) => (prev === next ? prev : next));
    };
    syncTodayKey();
    const interval = window.setInterval(syncTodayKey, 60_000);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncTodayKey();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [hasAnyLimit]);

  const evaluation = useMemo(
    () => evaluateGuardrails(trades, settings, todayKey),
    [trades, settings, todayKey],
  );

  if (!hasAnyLimit) return null;

  const renderMeter = (
    label: string,
    current: number,
    limit: number,
    unit: string,
    decimals: number,
  ) => {
    if (limit <= 0) return null;
    const ratio = limit > 0 ? current / limit : 0;
    const widthPct = Math.min(100, Math.round(ratio * 100));
    const breached = ratio >= 1;
    const warning = !breached && ratio >= 0.7;

    const tone = breached
      ? 'border-rose-500/50 bg-rose-500/10 text-rose-200'
      : warning
        ? 'border-amber-500/40 bg-amber-500/10 text-amber-200'
        : 'border-slate-800 bg-[#101013] text-slate-300';

    const barTone = breached
      ? 'bg-rose-500'
      : warning
        ? 'bg-amber-400'
        : 'bg-emerald-400';

    return (
      <div
        className={`flex min-w-[205px] flex-1 flex-col gap-1.5 rounded-xl border px-3 py-2 text-xs ${tone}`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 font-medium">
            {breached || warning ? (
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
            )}
            <span>{label}</span>
          </span>
          <span className="tabular-nums font-bold">
            {current.toFixed(decimals)}
            {unit} / {limit.toFixed(decimals)}
            {unit}
          </span>
        </div>
        <div
          role="progressbar"
          aria-label={label}
          aria-valuenow={Math.round(widthPct)}
          aria-valuemin={0}
          aria-valuemax={100}
          className="h-1.5 w-full overflow-hidden rounded-full bg-slate-900/90"
        >
          <div
            className={`h-full rounded-full transition-[width,background-color] ${barTone}`}
            style={{ width: `${widthPct}%` }}
          />
        </div>
      </div>
    );
  };

  return (
    <div className="no-print border-b border-slate-800/70 bg-[#08080a]/90">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center gap-3 px-4 py-2 sm:px-6">
        <span className="max-w-[240px] truncate rounded-md border border-[#222228] bg-[#101013] px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
          Guardrails ({scopeLabel})
        </span>
        {evaluation.isBreached && (
          <span
            role="alert"
            className="inline-flex items-center gap-1 rounded-md border border-rose-500/50 bg-rose-500/15 px-2 py-1 text-[10px] font-bold uppercase tracking-wider text-rose-300"
          >
            <Lock className="h-3 w-3" aria-hidden="true" />
            <span>Locked Â· New entries blocked</span>
          </span>
        )}
        {renderMeter(
          'Daily Loss Limit',
          evaluation.todayLossR,
          maxDailyLossR,
          'R',
          2,
        )}
        {renderMeter(
          'Open Drawdown Limit',
          evaluation.overallDdR,
          maxOverallDdR,
          'R',
          2,
        )}
        {renderMeter(
          'Trades Today',
          evaluation.todayTradeCount,
          maxTradesPerDay,
          '',
          0,
        )}
      </div>
    </div>
  );
}
