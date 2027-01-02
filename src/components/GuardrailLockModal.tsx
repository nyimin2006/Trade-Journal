import { useEffect, useRef, useState } from 'react';
import { ShieldAlert, X } from 'lucide-react';
import {
  isTopmostDialog,
  useBackdropClose,
  useDialogFocus,
} from '../hooks/useDialogFocus';
import type { GuardrailBreach } from '../utils/guardrails';

interface GuardrailLockModalProps {
  scopeLabel: string;
  breaches: GuardrailBreach[];
  onClose: () => void;
  onOverride: () => void;
}

export function GuardrailLockModal({
  scopeLabel,
  breaches,
  onClose,
  onOverride,
}: GuardrailLockModalProps) {
  const [acknowledged, setAcknowledged] = useState(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const backdropHandlers = useBackdropClose(onClose);

  useDialogFocus(dialogRef, true);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTopmostDialog(dialogRef.current)) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      {...backdropHandlers}
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="guardrail-lock-title"
        aria-describedby="guardrail-lock-desc"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[90vh] w-full max-w-md overflow-y-auto overscroll-contain rounded-2xl border border-rose-500/40 bg-[#101013] p-6 shadow-2xl outline-none"
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-rose-500/15 text-rose-400">
              <ShieldAlert className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="guardrail-lock-title"
                className="text-base font-bold text-white"
              >
                Risk Guardrail Breached
              </h2>
              <p className="break-words text-[11px] text-rose-300">
                New entries locked in {scopeLabel}
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="shrink-0 rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <p
          id="guardrail-lock-desc"
          className="text-xs leading-relaxed text-slate-300"
        >
          You have reached one or more risk guardrail limits configured in Settings. Logging new trades is locked to protect discipline.
        </p>

        <div className="mt-3 space-y-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3">
          {breaches.map((b) => (
            <div
              key={b.rule}
              className="flex items-center justify-between text-xs text-rose-200"
            >
              <span className="font-medium">{b.label}</span>
              <span className="tabular-nums font-bold">
                {b.unit === 'R' ? b.current.toFixed(2) : b.current}
                {b.unit} / {b.unit === 'R' ? b.limit.toFixed(2) : b.limit}
                {b.unit}
              </span>
            </div>
          ))}
        </div>

        <label className="mt-4 flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-800 bg-[#08080a] p-3 text-[11px] leading-relaxed text-slate-300">
          <input
            type="checkbox"
            checked={acknowledged}
            onChange={(e) => setAcknowledged(e.target.checked)}
            className="mt-0.5 rounded border-slate-600 bg-slate-900 text-rose-500 focus:ring-rose-500"
          />
          <span>
            I acknowledge this trade violates my active risk guardrail and am logging it strictly for rule-break review (Rules Followed will default to No).
          </span>
        </label>

        <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            data-autofocus
            onClick={onClose}
            className="rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400"
          >
            Respect Limit (Close)
          </button>
          <button
            type="button"
            disabled={!acknowledged}
            onClick={onOverride}
            className="rounded-lg border border-rose-500/50 bg-rose-500/15 px-3.5 py-2 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/25 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Log Rule-Break Trade Anyway
          </button>
        </div>
      </div>
    </div>
  );
}
