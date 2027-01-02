import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, X } from 'lucide-react';
import { useBackdropClose, useDialogFocus } from '../hooks/useDialogFocus';

interface ConfirmDialogProps {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
  requireTypedText?: string;
  busy?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}

export function ConfirmDialog({
  title,
  message,
  confirmLabel,
  cancelLabel = 'Cancel',
  tone = 'danger',
  requireTypedText,
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const [typed, setTyped] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const inFlightRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const isBusy = busy || submitting;

  useDialogFocus(dialogRef, true, {
    onEscape: () => {
      if (!isBusy) onCancel();
    },
  });

  const requiredClean = requireTypedText?.trim().toUpperCase();
  const confirmDisabled =
    isBusy ||
    (requiredClean !== undefined &&
      typed.trim().toUpperCase() !== requiredClean);

  const handleConfirm = async () => {
    if (confirmDisabled || inFlightRef.current) return;
    inFlightRef.current = true;
    setSubmitting(true);
    try {
      await onConfirm();
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) {
        setSubmitting(false);
      }
    }
  };

  return (
    <div
      {...useBackdropClose(() => {
        if (!inFlightRef.current && !isBusy) onCancel();
      }, isBusy)}
      className="no-print fixed inset-0 z-[70] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        aria-describedby="confirm-dialog-desc"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[90vh] w-full max-w-md overflow-y-auto overscroll-contain rounded-2xl border border-[#222228] bg-[#101013] p-5 shadow-2xl outline-none"
      >
        <div className="mb-3 flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                tone === 'danger'
                  ? 'bg-rose-500/15 text-rose-400'
                  : 'bg-[#1197e2]/15 text-[#1197e2]'
              }`}
            >
              <AlertTriangle className="h-[18px] w-[18px]" />
            </div>
            <h2
              id="confirm-dialog-title"
              className="text-sm font-semibold text-white"
            >
              {title}
            </h2>
          </div>
          <button
            type="button"
            aria-label="Close"
            disabled={isBusy}
            onClick={() => {
              if (!isBusy) onCancel();
            }}
            className="rounded-lg p-1 text-slate-400 transition hover:bg-[#222228] hover:text-white disabled:opacity-40"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p
          id="confirm-dialog-desc"
          className="text-xs leading-relaxed text-slate-300"
        >
          {message}
        </p>

        {requireTypedText && (
          <div className="mt-3">
            <label
              htmlFor="confirm-dialog-input"
              className="mb-1 block text-[11px] font-medium text-slate-400"
            >
              Type <strong className="text-white">{requireTypedText}</strong> to
              confirm
            </label>
            <input
              id="confirm-dialog-input"
              data-autofocus
              type="text"
              disabled={isBusy}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder={requireTypedText}
              className="w-full rounded-lg border border-[#222228] bg-[#08080a] px-3 py-2 text-xs text-white outline-none focus:border-rose-500"
            />
          </div>
        )}

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            disabled={isBusy}
            onClick={onCancel}
            className="rounded-lg border border-[#222228] bg-[#08080a] px-3.5 py-2 text-xs font-medium text-slate-300 transition hover:bg-[#17171b] hover:text-white disabled:opacity-40"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={confirmDisabled}
            onClick={() => void handleConfirm()}
            className={`rounded-lg px-3.5 py-2 text-xs font-semibold text-white transition disabled:cursor-not-allowed disabled:opacity-40 ${
              tone === 'danger'
                ? 'bg-rose-500 hover:bg-rose-400'
                : 'bg-[#1197e2] hover:bg-[#1aa8f5]'
            }`}
          >
            {isBusy ? 'Working...' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
