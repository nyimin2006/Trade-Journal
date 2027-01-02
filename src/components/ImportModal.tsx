import { useEffect, useRef, useState } from 'react';
import { useBackdropClose, useDialogFocus } from '../hooks/useDialogFocus';
import { getLocalScopeEpoch } from '../lib/cloudSync';
import { AlertTriangle, CheckCircle2, FileJson, Upload, X } from 'lucide-react';
import type { OperatingMode, UserSettings } from '../types/trade';
import {
  importTradesToDb,
  parseImportedBackup,
  previewBackupImport,
  validateBackupFileSize,
  type ImportPreviewStats,
  type ParsedBackupBundle,
} from '../utils/jsonBackup';

interface ImportModalProps {
  activeMode: OperatingMode;
  activeAccountName: string | null;
  activeAccountId: string | null;
  expectedUserId?: string | null;
  onBeforeImport?: () => void;
  onAfterImport?: () => void;
  onClose: () => void;
  onImported: (
    summary: {
      added: number;
      updated: number;
      skipped: number;
      importedSettings?: Partial<UserSettings>;
      activeAccountIds?: string[];
    },
    mode: 'merge' | 'overwrite',
  ) => void;
}

export function ImportModal({
  activeMode,
  activeAccountName,
  activeAccountId,
  expectedUserId,
  onBeforeImport,
  onAfterImport,
  onClose,
  onImported,
}: ImportModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const fileReadSeqRef = useRef(0);
  const previewSeqRef = useRef(0);
  const mountedRef = useRef(true);
  useDialogFocus(dialogRef, true, {
    onEscape: () => {
      if (!isImporting) onClose();
    },
  });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const [importMode, setImportMode] = useState<'merge' | 'overwrite'>('merge');
  const [fileName, setFileName] = useState('');
  const [parsedBackup, setParsedBackup] = useState<ParsedBackupBundle | null>(
    null,
  );
  const [preview, setPreview] = useState<ImportPreviewStats | null>(null);
  const [confirmedOverwrite, setConfirmedOverwrite] = useState(false);
  const [error, setError] = useState('');
  const [readingFile, setReadingFile] = useState(false);
  const [isImporting, setIsImporting] = useState(false);

  const destinationLabel =
    activeMode === 'live_account' && activeAccountId && activeAccountId !== 'ALL_LIVE'
      ? `Live Account: ${activeAccountName ?? 'Selected Account'} (unless specified in backup)`
      : 'R:R Mode (unless specified in backup)';

  useEffect(() => {
    const seq = ++previewSeqRef.current;
    if (!parsedBackup) {
      setPreview(null);
      return;
    }
    const effectiveAccId =
      activeAccountId && activeAccountId !== 'ALL_LIVE' ? activeAccountId : null;
    void previewBackupImport(
      parsedBackup,
      activeMode,
      effectiveAccId,
    )
      .then((res) => {
        if (mountedRef.current && previewSeqRef.current === seq) {
          setPreview(res);
        }
      })
      .catch((err) => {
        if (mountedRef.current && previewSeqRef.current === seq) {
          setError(
            err instanceof Error
              ? err.message
              : 'Failed to preview backup import.',
          );
        }
      });
  }, [parsedBackup, activeMode, activeAccountId]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const seq = ++fileReadSeqRef.current;
    setError('');
    setFileName(file.name);
    setParsedBackup(null);
    setConfirmedOverwrite(false);
    setReadingFile(true);

    try {
      validateBackupFileSize(file.size);
      const text = await file.text();
      if (!mountedRef.current || fileReadSeqRef.current !== seq) return;
      const parsed: unknown = JSON.parse(text);
      const sanitized = parseImportedBackup(parsed);
      if (!mountedRef.current || fileReadSeqRef.current !== seq) return;
      setParsedBackup(sanitized);
    } catch (err) {
      if (!mountedRef.current || fileReadSeqRef.current !== seq) return;
      setParsedBackup(null);
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to parse JSON backup file.',
      );
    } finally {
      if (mountedRef.current && fileReadSeqRef.current === seq) {
        setReadingFile(false);
      }
    }
  };

  const importingRef = useRef(false);

  const handleConfirm = async () => {
    if (!parsedBackup || importingRef.current) return;
    if (importMode === 'overwrite' && !confirmedOverwrite) {
      setError('Please confirm the destructive overwrite checkbox first.');
      return;
    }

    importingRef.current = true;
    setIsImporting(true);
    setError('');
    const startScopeEpoch = getLocalScopeEpoch();
    const isCancelled = () =>
      !mountedRef.current || getLocalScopeEpoch() !== startScopeEpoch;
    let guardActive = false;
    onBeforeImport?.();
    guardActive = true;
    try {
      const effectiveAccId =
        activeAccountId && activeAccountId !== 'ALL_LIVE'
          ? activeAccountId
          : null;
      const summary = await importTradesToDb(
        parsedBackup,
        importMode,
        activeMode,
        effectiveAccId,
        { shouldCancel: isCancelled, expectedUserId },
      );
      if (isCancelled()) return;
      if (guardActive) {
        guardActive = false;
        onAfterImport?.();
      }
      onImported(summary, importMode);
      onClose();
    } catch (err) {
      if (!isCancelled()) {
        setError(err instanceof Error ? err.message : 'Import failed.');
      }
    } finally {
      importingRef.current = false;
      if (guardActive) {
        onAfterImport?.();
      }
      if (mountedRef.current) {
        setIsImporting(false);
      }
    }
  };

  return (
    <div
      {...useBackdropClose(() => {
        if (!importingRef.current && !isImporting) onClose();
      }, isImporting)}
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[90vh] w-full max-w-md overflow-y-auto overscroll-contain rounded-2xl border border-[#222228] bg-[#101013] p-6 shadow-2xl outline-none"
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 id="import-modal-title" className="text-lg font-semibold text-white">
            Import JSON Backup
          </h2>
          <button
            type="button"
            aria-label="Close"
            disabled={isImporting}
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-[#222228] hover:text-white disabled:opacity-40"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4">
          <div className="rounded-lg border border-[#222228] bg-[#08080a] px-3 py-2 text-[11px] text-slate-300">
            Destination scope:{' '}
            <strong className="text-cyan-300">{destinationLabel}</strong>
          </div>

          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              disabled={isImporting}
              onClick={() => fileInputRef.current?.click()}
              className="flex w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[#222228] bg-[#08080a] px-4 py-5 text-center transition hover:border-[#1197e2] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <FileJson className="h-8 w-8 text-[#1197e2]" />
              <span className="min-w-0 max-w-full break-all text-xs font-medium text-slate-200">
                {fileName || 'Click to select a .json backup file'}
              </span>
              {parsedBackup !== null && (
                <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-400">
                  Backup v{parsedBackup.version} · {parsedBackup.trades.length}{' '}
                  trade{parsedBackup.trades.length === 1 ? '' : 's'} ·{' '}
                  {parsedBackup.dailyNotes.length} note
                  {parsedBackup.dailyNotes.length === 1 ? '' : 's'}
                </span>
              )}
            </button>
          </div>

          {preview && importMode === 'merge' && (
            <div className="rounded-xl border border-[#222228] bg-[#08080a] p-3 text-xs">
              <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-emerald-400">
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>Duplicate-Safe Merge Preview</span>
              </div>
              <div className="tabular-nums grid grid-cols-3 gap-2 text-[11px] text-slate-300">
                <div>
                  To Add: <strong className="text-white">{preview.toAdd}</strong>
                </div>
                <div>
                  To Update:{' '}
                  <strong className="text-cyan-300">{preview.toUpdate}</strong>
                </div>
                <div>
                  Skipped Dupes:{' '}
                  <strong className="text-slate-400">
                    {preview.skippedDuplicates}
                  </strong>
                </div>
              </div>
              {preview.accountsToAdd > 0 && (
                <div className="mt-1 text-[10px] text-slate-400">
                  + {preview.accountsToAdd} trading account
                  {preview.accountsToAdd === 1 ? '' : 's'} from backup
                </div>
              )}
            </div>
          )}

          <div className="space-y-2">
            <div
              id="import-mode-label"
              className="block text-xs font-medium text-slate-300"
            >
              Import Mode
            </div>
            <div
              role="group"
              aria-labelledby="import-mode-label"
              className="grid grid-cols-2 gap-2"
            >
              <button
                type="button"
                aria-pressed={importMode === 'merge'}
                disabled={isImporting}
                onClick={() => {
                  setImportMode('merge');
                  setConfirmedOverwrite(false);
                }}
                className={`rounded-lg border px-3 py-2 text-left text-xs transition disabled:cursor-not-allowed disabled:opacity-50 ${
                  importMode === 'merge'
                    ? 'border-[#1197e2] bg-[#1197e2]/10 text-white'
                    : 'border-[#222228] bg-[#08080a] text-slate-400 hover:text-slate-200'
                }`}
              >
                <div className="font-semibold">Merge (Recommended)</div>
                <div className="text-[11px] opacity-80">
                  Deduplicates via UUID &amp; fingerprint
                </div>
              </button>
              <button
                type="button"
                aria-pressed={importMode === 'overwrite'}
                disabled={isImporting}
                onClick={() => setImportMode('overwrite')}
                className={`rounded-lg border px-3 py-2 text-left text-xs transition disabled:cursor-not-allowed disabled:opacity-50 ${
                  importMode === 'overwrite'
                    ? 'border-rose-500 bg-rose-500/10 text-white'
                    : 'border-[#222228] bg-[#08080a] text-slate-400 hover:text-slate-200'
                }`}
              >
                <div className="font-semibold">Overwrite</div>
                <div className="text-[11px] opacity-80">
                  Replace local database completely
                </div>
              </button>
            </div>
          </div>

          {importMode === 'overwrite' && (
            <label className="flex items-start gap-2.5 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300 cursor-pointer">
              <input
                type="checkbox"
                disabled={isImporting}
                checked={confirmedOverwrite}
                onChange={(e) => setConfirmedOverwrite(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-rose-400 disabled:cursor-not-allowed disabled:opacity-50"
              />
              <span>
                <AlertTriangle className="mr-1 inline h-3.5 w-3.5" />
                Confirm destructive overwrite: permanently clears existing local
                trades and notes before importing.
              </span>
            </label>
          )}

          {error && (
            <p role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              disabled={isImporting}
              onClick={onClose}
              className="rounded-lg border border-[#222228] px-4 py-2 text-xs font-medium text-slate-300 transition hover:bg-[#1a1a20] disabled:opacity-40"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={
                parsedBackup === null ||
                readingFile ||
                isImporting ||
                (importMode === 'overwrite' && !confirmedOverwrite)
              }
              onClick={handleConfirm}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1197e2] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#1aa8f5] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>
                {isImporting
                  ? 'Importing...'
                  : readingFile
                    ? 'Reading...'
                    : 'Import Backup'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
