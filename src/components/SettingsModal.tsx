import { useEffect, useRef, useState } from 'react';
import { isTopmostDialog, useDialogFocus } from '../hooks/useDialogFocus';
import {
  AlertTriangle,
  CheckSquare,
  Database,
  HardDriveDownload,
  Palette,
  Plus,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import type { AppTheme, UserSettings } from '../types/trade';
import {
  DB_MAX_BRAND_NAME_LEN,
  DB_MAX_BRAND_SUBTITLE_LEN,
  DB_MAX_LABEL_LEN,
} from '../lib/dbLimits';
import { sanitizeUserSettings } from '../utils/settings';
import {
  resolveAutoRiskFreeRatePct,
  type LiveRiskFreeRate,
} from '../utils/riskFreeRate';

interface SettingsModalProps {
  settings: UserSettings;
  hasDemoTrades: boolean;
  liveFedRate?: LiveRiskFreeRate | null;
  fedRateError?: string | null;
  onRefreshRiskFreeRate?: () => Promise<LiveRiskFreeRate | null>;
  onLoadSampleData: () => Promise<void>;
  onClearSampleData: () => Promise<void>;
  onSave: (next: UserSettings) => boolean | void;
  onClose: () => void;
}

export function SettingsModal({
  settings,
  hasDemoTrades,
  liveFedRate,
  fedRateError,
  onRefreshRiskFreeRate,
  onLoadSampleData,
  onClearSampleData,
  onSave,
  onClose,
}: SettingsModalProps) {
  const [brandName, setBrandName] = useState(settings.brandName);
  const [brandSubtitle, setBrandSubtitle] = useState(settings.brandSubtitle);
  const [theme, setTheme] = useState<AppTheme>(settings.theme);

  const [setup1Name, setSetup1Name] = useState(settings.setup1Name);
  const [setup2Name, setSetup2Name] = useState(settings.setup2Name);
  const [setup3Name, setSetup3Name] = useState(settings.setup3Name);
  const [riskStr, setRiskStr] = useState(String(settings.riskPercentPerTrade));
  const [riskFreeStr, setRiskFreeStr] = useState(
    String(settings.riskFreeRatePct ?? 4.14),
  );
  const [riskFreeAuto, setRiskFreeAuto] = useState(
    settings.riskFreeRateAuto ?? true,
  );
  const riskFreeAutoRef = useRef(riskFreeAuto);
  riskFreeAutoRef.current = riskFreeAuto;
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  useEffect(() => {
    if (riskFreeAuto) {
      setRiskFreeStr(
        String(resolveAutoRiskFreeRatePct(liveFedRate, settings.riskFreeRatePct)),
      );
    }
  }, [riskFreeAuto, liveFedRate, settings.riskFreeRatePct]);
  const [refreshingRate, setRefreshingRate] = useState(false);
  const [partialTriggerRStr, setPartialTriggerRStr] = useState(
    String(settings.partialTriggerR),
  );
  const [partialClosePctStr, setPartialClosePctStr] = useState(
    String(settings.partialClosePct),
  );

  const [demoBusy, setDemoBusy] = useState(false);
  const [demoError, setDemoError] = useState('');
  const [validationError, setValidationError] = useState('');

  const [maxDailyLossRStr, setMaxDailyLossRStr] = useState(
    String(settings.maxDailyLossR),
  );
  const [maxOverallDdRStr, setMaxOverallDdRStr] = useState(
    String(settings.maxOverallDrawdownR),
  );
  const [maxTradesStr, setMaxTradesStr] = useState(
    String(settings.maxTradesPerDay),
  );

  const [checklistRules, setChecklistRules] = useState<string[]>(
    settings.checklistRules,
  );
  const [newRuleInput, setNewRuleInput] = useState('');

  const [remindBackupOnLeave, setRemindBackupOnLeave] = useState(
    settings.remindBackupOnLeave,
  );
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const backdropMouseDownRef = useRef(false);
  useDialogFocus(dialogRef, true);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (!isTopmostDialog(dialogRef.current)) return;
      if ((e.target as HTMLElement | null)?.tagName === 'SELECT') return;
      if (!demoBusy) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [demoBusy, onClose]);

  const handleAddRule = () => {
    const clean = newRuleInput.trim().slice(0, DB_MAX_LABEL_LEN);
    if (!clean) return;
    if (!checklistRules.includes(clean)) {
      if (checklistRules.length >= 50) {
        setValidationError('Maximum 50 checklist rules allowed.');
        return;
      }
      setChecklistRules((prev) => [...prev, clean]);
    }
    setValidationError('');
    setNewRuleInput('');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (demoBusy) return;
    const parseFiniteNum = (raw: string): number => {
      const s = raw.trim();
      if (!s) return NaN;
      const n = Number(s);
      return Number.isFinite(n) ? n : NaN;
    };
    const parsedRisk = parseFiniteNum(riskStr);
    const parsedRiskFree = parseFiniteNum(riskFreeStr);
    const parsedTriggerR = parseFiniteNum(partialTriggerRStr);
    const parsedClosePct = parseFiniteNum(partialClosePctStr);
    const parsedDailyLossR = parseFiniteNum(maxDailyLossRStr);
    const parsedOverallDdR = parseFiniteNum(maxOverallDdRStr);
    const parsedMaxTrades = parseFiniteNum(maxTradesStr);

    if (!Number.isFinite(parsedTriggerR) || parsedTriggerR < 0.01) {
      setValidationError('Fixed TP Target (R) must be at least 0.01R.');
      return;
    }
    if (parsedTriggerR > 9999.99) {
      setValidationError('Fixed TP Target (R) must be 9999.99R or less.');
      return;
    }
    if (!Number.isFinite(parsedClosePct) || parsedClosePct < 0 || parsedClosePct > 100) {
      setValidationError('Partial Close (%) must be between 0 and 100.');
      return;
    }
    if (!Number.isFinite(parsedRisk) || parsedRisk < 0.01) {
      setValidationError('Theoretical Risk / Trade (%) must be at least 0.01%.');
      return;
    }
    if (parsedRisk > 9999.99) {
      setValidationError('Theoretical Risk / Trade (%) must be 9999.99% or less.');
      return;
    }
    if (!Number.isFinite(parsedRiskFree) || parsedRiskFree < 0 || parsedRiskFree > 100) {
      setValidationError('Annual Risk-Free Rate (%) must be between 0 and 100.');
      return;
    }
    if (!Number.isFinite(parsedDailyLossR) || parsedDailyLossR < 0) {
      setValidationError('Max Daily Loss (R) must be 0 or greater.');
      return;
    }
    if (parsedDailyLossR > 999999.99) {
      setValidationError('Max Daily Loss (R) must be 999999.99R or less.');
      return;
    }
    if (!Number.isFinite(parsedOverallDdR) || parsedOverallDdR < 0) {
      setValidationError('Max Overall Drawdown (R) must be 0 or greater.');
      return;
    }
    if (parsedOverallDdR > 999999.99) {
      setValidationError('Max Overall Drawdown (R) must be 999999.99R or less.');
      return;
    }
    if (!Number.isFinite(parsedMaxTrades) || parsedMaxTrades < 0) {
      setValidationError('Max Trades / Day must be 0 or greater.');
      return;
    }
    if (parsedMaxTrades > 2147483647) {
      setValidationError('Max Trades / Day must be 2147483647 or less.');
      return;
    }
    setValidationError('');

    const saved = onSave(
      sanitizeUserSettings(
        {
          ...settings,
          brandName: brandName.trim() || 'EdgeJournal',
          brandSubtitle:
            brandSubtitle.trim() || 'Forex & Crypto Execution Tracker',
          theme,
          setup1Name: setup1Name.trim() || 'Classical',
          setup2Name: setup2Name.trim() || 'Bias Manipulation',
          setup3Name: setup3Name.trim() || 'Sniper Entry',
          riskPercentPerTrade: Number(parsedRisk.toFixed(2)),
          riskFreeRatePct: Number(parsedRiskFree.toFixed(2)),
          riskFreeRateAuto: riskFreeAuto,
          partialTriggerR: Number(parsedTriggerR.toFixed(2)),
          partialClosePct: Number(parsedClosePct.toFixed(2)),
          remindBackupOnLeave,
          maxDailyLossR: Number(parsedDailyLossR.toFixed(2)),
          maxOverallDrawdownR: Number(parsedOverallDdR.toFixed(2)),
          maxTradesPerDay: Math.floor(parsedMaxTrades),
          checklistRules:
            checklistRules.length > 0
              ? checklistRules
              : settings.checklistRules,
          updatedAt: new Date().toISOString(),
        },
        settings,
      ),
    );
    if (saved !== false) {
      onClose();
    }
  };

  return (
    <div
      onMouseDown={(e) => {
        backdropMouseDownRef.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (
          e.target === e.currentTarget &&
          backdropMouseDownRef.current &&
          !demoBusy
        ) {
          onClose();
        }
        backdropMouseDownRef.current = false;
      }}
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[92vh] w-full max-w-3xl overflow-y-auto overscroll-contain rounded-2xl border border-slate-800 bg-[#101013] p-6 shadow-2xl outline-none"
      >
        <div className="mb-5 flex items-center justify-between">
          <h2 id="settings-modal-title" className="text-lg font-semibold text-white">
            Journal Settings
          </h2>
          <button
            type="button"
            aria-label="Close"
            disabled={demoBusy}
            onClick={() => !demoBusy && onClose()}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white disabled:opacity-40"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} noValidate className="space-y-5">
          {/* Appearance & Desk Branding */}
          <div className="rounded-xl border border-slate-800 bg-[#08080a] p-4">
            <div className="mb-3 flex items-center gap-2 text-xs font-semibold text-slate-200">
              <Palette className="h-4 w-4 text-sky-400" />
              <span>Desk Branding &amp; Theme</span>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label
                  htmlFor="settings-brand-name"
                  className="mb-1 block text-xs font-medium text-slate-300"
                >
                  Journal / Desk Name
                </label>
                <input
                  id="settings-brand-name"
                  type="text"
                  maxLength={DB_MAX_BRAND_NAME_LEN}
                  value={brandName}
                  onChange={(e) => setBrandName(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-[#101013] px-3 py-1.5 text-xs text-white outline-none focus:border-cyan-500"
                />
              </div>
              <div>
                <label
                  htmlFor="settings-brand-subtitle"
                  className="mb-1 block text-xs font-medium text-slate-300"
                >
                  Subtitle
                </label>
                <input
                  id="settings-brand-subtitle"
                  type="text"
                  maxLength={DB_MAX_BRAND_SUBTITLE_LEN}
                  value={brandSubtitle}
                  onChange={(e) => setBrandSubtitle(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-[#101013] px-3 py-1.5 text-xs text-white outline-none focus:border-cyan-500"
                />
              </div>
              <div>
                <label
                  id="settings-theme-label"
                  className="mb-1 block text-xs font-medium text-slate-300"
                >
                  Color Theme
                </label>
                <div
                  role="group"
                  aria-labelledby="settings-theme-label"
                  className="grid grid-cols-3 gap-1 rounded-lg border border-slate-700 bg-[#101013] p-1"
                >
                  {(
                    [
                      { id: 'obsidian', label: 'Obsidian' },
                      { id: 'midnight', label: 'Midnight' },
                      { id: 'light', label: 'Light' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={theme === opt.id}
                      onClick={() => setTheme(opt.id)}
                      className={`rounded-md py-1 text-[11px] font-semibold transition ${
                        theme === opt.id
                          ? 'bg-cyan-500/20 text-cyan-300'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Setup Names */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label
                htmlFor="settings-setup-1"
                className="mb-1.5 block text-xs font-medium text-slate-300"
              >
                Setup 1 Label
              </label>
              <input
                id="settings-setup-1"
                type="text"
                maxLength={DB_MAX_LABEL_LEN}
                value={setup1Name}
                onChange={(e) => setSetup1Name(e.target.value)}
                placeholder="Classical"
                className="w-full rounded-lg border border-slate-700 bg-[#08080a] px-3 py-2 text-sm text-white outline-none focus:border-cyan-500"
              />
            </div>

            <div>
              <label
                htmlFor="settings-setup-2"
                className="mb-1.5 block text-xs font-medium text-slate-300"
              >
                Setup 2 Label
              </label>
              <input
                id="settings-setup-2"
                type="text"
                maxLength={DB_MAX_LABEL_LEN}
                value={setup2Name}
                onChange={(e) => setSetup2Name(e.target.value)}
                placeholder="Bias Manipulation"
                className="w-full rounded-lg border border-slate-700 bg-[#08080a] px-3 py-2 text-sm text-white outline-none focus:border-cyan-500"
              />
            </div>

            <div>
              <label
                htmlFor="settings-setup-3"
                className="mb-1.5 block text-xs font-medium text-slate-300"
              >
                Setup 3 Label
              </label>
              <input
                id="settings-setup-3"
                type="text"
                maxLength={DB_MAX_LABEL_LEN}
                value={setup3Name}
                onChange={(e) => setSetup3Name(e.target.value)}
                placeholder="Sniper Entry"
                className="w-full rounded-lg border border-slate-700 bg-[#08080a] px-3 py-2 text-sm text-white outline-none focus:border-cyan-500"
              />
            </div>
          </div>

          {/* Exit Rule & Theoretical Risk Sizing */}
          <div className="rounded-xl border border-[#222228] bg-[#08080a] p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                <SlidersHorizontal className="h-4 w-4 text-cyan-400" />
                <span>Fixed 3R Exit Rule &amp; Theoretical % Simulation</span>
              </div>
              <span className="rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                SL (-1R) · BE (0R) · TP (+{partialTriggerRStr || '3'}R)
              </span>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label
                  htmlFor="settings-partial-trigger"
                  className="mb-1.5 block text-xs font-medium text-slate-300"
                >
                  Fixed TP Target (R)
                </label>
                <input
                  id="settings-partial-trigger"
                  type="number"
                  step="0.01"
                  min="0.01"
                  max="9999.99"
                  value={partialTriggerRStr}
                  onChange={(e) => setPartialTriggerRStr(e.target.value)}
                  className="tabular-nums w-full rounded-lg border border-[#2c2c34] bg-[#101013] px-3 py-2 text-sm text-white outline-none focus:border-cyan-500"
                />
              </div>
              <div>
                <label
                  htmlFor="settings-risk-pct"
                  className="mb-1.5 block text-xs font-medium text-slate-300"
                >
                  Theoretical Risk / Trade (%)
                </label>
                <input
                  id="settings-risk-pct"
                  type="number"
                  step="0.01"
                  min="0.01"
                  max="9999.99"
                  value={riskStr}
                  onChange={(e) => setRiskStr(e.target.value)}
                  className="tabular-nums w-full rounded-lg border border-[#2c2c34] bg-[#101013] px-3 py-2 text-sm text-white outline-none focus:border-cyan-500"
                />
              </div>
              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label
                    htmlFor="settings-risk-free-rate"
                    className="block text-xs font-medium text-slate-300"
                  >
                    Annual Risk-Free Rate (%)
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const nextAuto = !riskFreeAuto;
                      setRiskFreeAuto(nextAuto);
                      if (nextAuto) {
                        setRiskFreeStr(
                          String(
                            resolveAutoRiskFreeRatePct(
                              liveFedRate,
                              settings.riskFreeRatePct,
                            ),
                          ),
                        );
                      }
                    }}
                    className={`rounded px-1.5 py-0.5 text-[10px] font-semibold transition ${
                      riskFreeAuto
                        ? 'bg-cyan-500/20 text-cyan-300'
                        : 'bg-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {riskFreeAuto ? 'Auto (Fed Funds)' : 'Manual'}
                  </button>
                </div>
                <div className="flex items-center gap-1.5">
                  <input
                    id="settings-risk-free-rate"
                    type="number"
                    step="0.01"
                    min="0"
                    max="100"
                    disabled={riskFreeAuto}
                    value={riskFreeStr}
                    onChange={(e) => setRiskFreeStr(e.target.value)}
                    className="tabular-nums w-full rounded-lg border border-[#2c2c34] bg-[#101013] px-3 py-2 text-sm text-white outline-none focus:border-cyan-500 disabled:cursor-not-allowed disabled:opacity-75"
                  />
                  {riskFreeAuto && onRefreshRiskFreeRate && (
                    <button
                      type="button"
                      disabled={refreshingRate}
                      title="Refresh live NY Fed Effective Federal Funds Rate"
                      aria-label="Refresh live Fed Funds Rate"
                      onClick={async () => {
                        setRefreshingRate(true);
                        try {
                          const live = await onRefreshRiskFreeRate();
                          if (
                            live &&
                            mountedRef.current &&
                            riskFreeAutoRef.current
                          ) {
                            setRiskFreeStr(String(live.ratePct));
                          }
                        } finally {
                          if (mountedRef.current) {
                            setRefreshingRate(false);
                          }
                        }
                      }}
                      className="shrink-0 rounded-lg border border-[#2c2c34] bg-[#101013] p-2 text-slate-300 transition hover:border-cyan-500/50 hover:text-cyan-300 disabled:opacity-40"
                    >
                      <RefreshCw
                        className={`h-4 w-4 ${refreshingRate ? 'animate-spin' : ''}`}
                      />
                    </button>
                  )}
                </div>
                <p className="mt-1 text-[10px] text-slate-400">
                  {riskFreeAuto
                    ? liveFedRate?.effectiveDate
                      ? `NY Fed EFFR · Effective ${liveFedRate.effectiveDate}`
                      : 'Auto-syncs to live NY Fed EFFR when online'
                    : 'Manual override active'}
                </p>
                {riskFreeAuto && fedRateError && (
                  <p
                    role="alert"
                    className="mt-1.5 flex items-start gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-[10px] text-amber-200"
                  >
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                    <span>
                      Auto-update failed: {fedRateError}. Using {riskFreeStr}% —
                      click refresh to retry or switch to Manual.
                    </span>
                  </p>
                )}
              </div>
            </div>
            <details className="mt-3 text-[11px] text-slate-400">
              <summary className="cursor-pointer select-none font-medium text-slate-300 hover:text-white">
                Legacy Partial Close (%) - currently {partialClosePctStr}%
              </summary>
              <div className="mt-2 max-w-xs">
                <label
                  htmlFor="settings-partial-pct"
                  className="mb-1 block text-[11px] text-slate-400"
                >
                  Close at Target (%) (100% = full close)
                </label>
                <input
                  id="settings-partial-pct"
                  type="number"
                  step="any"
                  min="0"
                  max="100"
                  value={partialClosePctStr}
                  onChange={(e) => setPartialClosePctStr(e.target.value)}
                  className="tabular-nums w-full rounded-lg border border-[#2c2c34] bg-[#101013] px-3 py-1.5 text-xs text-white outline-none focus:border-cyan-500"
                />
              </div>
            </details>
          </div>

          {/* R-Based Risk Guardrails */}
          <div className="rounded-xl border border-slate-800 bg-[#08080a] p-4">
            <div className="mb-1 flex items-center gap-2 text-xs font-semibold text-slate-200">
              <ShieldAlert className="h-4 w-4 text-amber-400" />
              <span>Risk Guardrails (R-Based, Unfiltered Scope)</span>
            </div>
            <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label
                  htmlFor="settings-max-daily-loss"
                  className="mb-1.5 block text-xs font-medium text-slate-300"
                >
                  Max Daily Loss (R)
                </label>
                <input
                  id="settings-max-daily-loss"
                  type="number"
                  step="0.01"
                  min="0"
                  max="999999.99"
                  value={maxDailyLossRStr}
                  onChange={(e) => setMaxDailyLossRStr(e.target.value)}
                  className="tabular-nums w-full rounded-lg border border-slate-700 bg-[#101013] px-3 py-2 text-sm text-white outline-none focus:border-cyan-500"
                />
              </div>
              <div>
                <label
                  htmlFor="settings-max-overall-dd"
                  className="mb-1.5 block text-xs font-medium text-slate-300"
                >
                  Max Overall Drawdown (R)
                </label>
                <input
                  id="settings-max-overall-dd"
                  type="number"
                  step="0.01"
                  min="0"
                  max="999999.99"
                  value={maxOverallDdRStr}
                  onChange={(e) => setMaxOverallDdRStr(e.target.value)}
                  className="tabular-nums w-full rounded-lg border border-slate-700 bg-[#101013] px-3 py-2 text-sm text-white outline-none focus:border-cyan-500"
                />
              </div>
              <div>
                <label
                  htmlFor="settings-max-trades-day"
                  className="mb-1.5 block text-xs font-medium text-slate-300"
                >
                  Max Trades / Day
                </label>
                <input
                  id="settings-max-trades-day"
                  type="number"
                  step="1"
                  min="0"
                  max="2147483647"
                  value={maxTradesStr}
                  onChange={(e) => setMaxTradesStr(e.target.value)}
                  className="w-full rounded-lg border border-slate-700 bg-[#101013] px-3 py-2 text-sm text-white outline-none focus:border-cyan-500"
                />
              </div>
            </div>
            <p className="mt-2.5 text-[11px] text-slate-400">
              Any limit set above 0 actively locks new trade entry in the current scope when reached, unless explicitly overridden as a rule-break log.
            </p>
          </div>

          {/* Pre-Trade Checklist Rules */}
          <div className="rounded-xl border border-slate-800 bg-[#08080a] p-4">
            <div className="mb-2 flex items-center gap-2 text-xs font-semibold text-slate-200">
              <CheckSquare className="h-4 w-4 text-emerald-400" />
              <span>Pre-Trade Checklist Rules</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {checklistRules.map((rule) => (
                <span
                  key={rule}
                  className="inline-flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-800/80 px-2.5 py-1 text-[11px] font-medium text-slate-200"
                >
                  <span>{rule}</span>
                  {checklistRules.length > 1 && (
                    <button
                      type="button"
                      aria-label={`Remove ${rule}`}
                      onClick={() =>
                        setChecklistRules((prev) =>
                          prev.filter((r) => r !== rule),
                        )
                      }
                      className="inline-flex min-h-6 min-w-6 items-center justify-center rounded-full p-1 text-slate-400 hover:text-rose-400"
                    >
                      <X className="h-3 w-3" aria-hidden="true" />
                    </button>
                  )}
                </span>
              ))}
            </div>
            <div className="mt-2.5 flex items-center gap-2">
              <input
                type="text"
                aria-label="Add checklist rule"
                maxLength={DB_MAX_LABEL_LEN}
                value={newRuleInput}
                onChange={(e) => setNewRuleInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddRule();
                  }
                }}
                placeholder="Add checklist rule (e.g. FVG Retest)..."
                className="flex-1 rounded-lg border border-slate-700 bg-[#101013] px-3 py-1.5 text-xs text-white placeholder:text-slate-400 outline-none focus:border-cyan-500 focus-visible:ring-2 focus-visible:ring-cyan-400/70"
              />
              <button
                type="button"
                onClick={handleAddRule}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-emerald-300 transition hover:bg-slate-700"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add</span>
              </button>
            </div>
          </div>

          {/* Sample Data + Backup Reminder */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-[#08080a] p-4">
              <div className="flex items-start gap-2.5">
                <Database className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" />
                <div>
                  <div className="text-xs font-semibold text-slate-200">
                    Sample Dataset
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    Load 24 demo trades &amp; notes to test analytics.
                  </p>
                </div>
              </div>
              {hasDemoTrades ? (
                <button
                  type="button"
                  disabled={demoBusy}
                  onClick={async () => {
                    setDemoBusy(true);
                    setDemoError('');
                    try {
                      await onClearSampleData();
                    } catch (err) {
                      setDemoError(
                        err instanceof Error
                          ? err.message
                          : 'Failed to clear sample data.',
                      );
                    } finally {
                      setDemoBusy(false);
                    }
                  }}
                  className="inline-flex shrink-0 items-center gap-1 rounded-md border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-xs font-semibold text-rose-300 hover:bg-rose-500/25 disabled:opacity-50"
                >
                  <Trash2 className="h-3 w-3" />
                  <span>{demoBusy ? 'Clearing...' : 'Clear Demo'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={demoBusy}
                  onClick={async () => {
                    setDemoBusy(true);
                    setDemoError('');
                    try {
                      await onLoadSampleData();
                    } catch (err) {
                      setDemoError(
                        err instanceof Error
                          ? err.message
                          : 'Failed to load sample data.',
                      );
                    } finally {
                      setDemoBusy(false);
                    }
                  }}
                  className="shrink-0 rounded-md bg-sky-500/20 px-2.5 py-1 text-xs font-semibold text-sky-200 hover:bg-sky-500/30 disabled:opacity-50"
                >
                  {demoBusy ? 'Loading...' : 'Load Demo'}
                </button>
              )}
            </div>
            {demoError && (
              <p
                role="alert"
                className="sm:col-span-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-[11px] text-rose-300"
              >
                {demoError}
              </p>
            )}

            <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-[#08080a] p-4">
              <div className="flex items-start gap-2.5">
                <HardDriveDownload className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" />
                <div>
                  <div className="text-xs font-semibold text-slate-200">
                    Backup prompt on leave
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    Remind to save <code>.json</code> when closing.
                  </p>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={remindBackupOnLeave}
                aria-label="Backup prompt on leave"
                onClick={() => setRemindBackupOnLeave((v) => !v)}
                className={`shrink-0 rounded-md px-3 py-1 text-xs font-semibold transition ${
                  remindBackupOnLeave
                    ? 'bg-cyan-500/20 text-cyan-300'
                    : 'bg-slate-800 text-slate-400'
                }`}
              >
                {remindBackupOnLeave ? 'On' : 'Off'}
              </button>
            </div>
          </div>

          {validationError && (
            <p
              role="alert"
              className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
            >
              {validationError}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              disabled={demoBusy}
              onClick={() => !demoBusy && onClose()}
              className="rounded-lg border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 transition hover:bg-slate-800 disabled:opacity-40"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={demoBusy}
              className="rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-40"
            >
              Save Settings
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
