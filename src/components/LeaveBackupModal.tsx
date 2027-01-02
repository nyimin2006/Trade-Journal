import { useEffect, useRef, useState } from 'react';
import { Download, FolderSync, HardDriveDownload, X } from 'lucide-react';
import { useBackdropClose, useDialogFocus } from '../hooks/useDialogFocus';

interface LeaveBackupModalProps {
  tradeCount: number;
  lastBackupAt: number;
  fileSyncSupported: boolean;
  onSkipSession: () => void;
  onLinkAutoSaveFile: () => void | Promise<void>;
  onExportJson: () => void | Promise<void>;
  onClose: () => void;
}

export function LeaveBackupModal({
  tradeCount,
  lastBackupAt,
  fileSyncSupported,
  onSkipSession,
  onLinkAutoSaveFile,
  onExportJson,
  onClose,
}: LeaveBackupModalProps) {
  const [pendingAction, setPendingAction] = useState<'link' | 'export' | null>(
    null,
  );
  const inFlightRef = useRef(false);
  const mountedRef = useRef(true);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const isBusy = pendingAction !== null;

  useDialogFocus(dialogRef, true, {
    onEscape: () => {
      if (!inFlightRef.current && !isBusy) onClose();
    },
  });

  const runAction = async (
    kind: 'link' | 'export',
    fn: () => void | Promise<void>,
  ) => {
    if (inFlightRef.current || isBusy) return;
    inFlightRef.current = true;
    setPendingAction(kind);
    try {
      await fn();
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) {
        setPendingAction(null);
      }
    }
  };

  return (
    <div
      {...useBackdropClose(() => {
        if (!inFlightRef.current && !isBusy) onClose();
      }, isBusy)}
      className="fixed inset-0 z-[75] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm no-print"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="leave-backup-modal-title"
        aria-describedby="leave-backup-modal-desc"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[90vh] w-full max-w-md overflow-y-auto overscroll-contain rounded-2xl border border-[#222228] bg-[#101013] p-6 shadow-2xl outline-none"
      >
        <div className="mb-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-300">
              <HardDriveDownload className="h-5 w-5" aria-hidden="true" />
            </div>
            <h2 id="leave-backup-modal-title" className="text-base font-semibold text-white">
              Save JSON Backup Before Leaving?
            </h2>
          </div>
          <button
            type="button"
            aria-label="Close"
            disabled={isBusy}
            onClick={onClose}
            className="shrink-0 rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white disabled:opacity-40"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <p
          id="leave-backup-modal-desc"
          className="text-xs leading-relaxed text-slate-300"
        >
          You have <strong className="text-white">{tradeCount}</strong>{' '}
          trade{tradeCount === 1 ? '' : 's'} in your local browser database that{' '}
          {lastBackupAt > 0
            ? 'changed since your last JSON backup'
            : `${tradeCount === 1 ? 'has' : 'have'} not been backed up to a JSON file yet`}
          . Download a backup
          {fileSyncSupported ? (
            <>
              {' '}
              or link a local <code>.json</code> file for automatic syncing
            </>
          ) : null}
          .
        </p>

        <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            disabled={isBusy}
            onClick={onSkipSession}
            className="rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium text-slate-300 transition hover:bg-slate-800 disabled:opacity-40"
          >
            Skip for This Session
          </button>
          {fileSyncSupported && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => void runAction('link', onLinkAutoSaveFile)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#1197e2]/40 bg-[#1197e2]/10 px-3 py-2 text-xs font-medium text-[#38bdf8] transition hover:bg-[#1197e2]/20 disabled:opacity-50"
            >
              <FolderSync className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {pendingAction === 'link' ? 'Linking...' : 'Auto-Save File'}
              </span>
            </button>
          )}
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void runAction('export', onExportJson)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1197e2] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#1aa8f5] disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>
              {pendingAction === 'export' ? 'Exporting...' : 'Download JSON'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
