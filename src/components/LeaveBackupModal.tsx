import { useRef } from 'react';
import { Download, FolderSync, HardDriveDownload, X } from 'lucide-react';
import { useDialogFocus } from '../hooks/useDialogFocus';

interface LeaveBackupModalProps {
  tradeCount: number;
  lastBackupAt: number;
  fileSyncSupported: boolean;
  onSkipSession: () => void;
  onLinkAutoSaveFile: () => void;
  onExportJson: () => void;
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
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useDialogFocus(dialogRef, true, { onEscape: onClose });

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[75] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm no-print"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="leave-backup-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl border border-[#222228] bg-[#101013] p-6 shadow-2xl outline-none"
      >
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-500/15 text-amber-300">
              <HardDriveDownload className="h-5 w-5" />
            </div>
            <h2 id="leave-backup-modal-title" className="text-base font-semibold text-white">
              Save JSON Backup Before Leaving?
            </h2>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <p className="text-xs leading-relaxed text-slate-300">
          You have <strong className="text-white">{tradeCount}</strong>{' '}
          trade{tradeCount === 1 ? '' : 's'} in your local browser database that{' '}
          {lastBackupAt > 0
            ? 'changed since your last JSON backup'
            : 'have not been backed up to a JSON file yet'}
          . Download a backup or link a local `.json` file for automatic syncing.
        </p>

        <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={onSkipSession}
            className="rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium text-slate-300 transition hover:bg-slate-800"
          >
            Skip for This Session
          </button>
          {fileSyncSupported && (
            <button
              type="button"
              onClick={onLinkAutoSaveFile}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#1197e2]/40 bg-[#1197e2]/10 px-3 py-2 text-xs font-medium text-[#38bdf8] transition hover:bg-[#1197e2]/20"
            >
              <FolderSync className="h-3.5 w-3.5" />
              <span>Auto-Save File</span>
            </button>
          )}
          <button
            type="button"
            onClick={onExportJson}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1197e2] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#1aa8f5]"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Download JSON</span>
          </button>
        </div>
      </div>
    </div>
  );
}
