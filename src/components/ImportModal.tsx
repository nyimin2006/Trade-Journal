import { useRef, useState } from 'react';
import { AlertTriangle, FileJson, Upload, X } from 'lucide-react';
import { importTradesToDb, sanitizeImportedTrades } from '../utils/jsonBackup';

interface ImportModalProps {
  onClose: () => void;
  onImported: (count: number, mode: 'merge' | 'overwrite') => void;
}

export function ImportModal({ onClose, onImported }: ImportModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [mode, setMode] = useState<'merge' | 'overwrite'>('merge');
  const [fileName, setFileName] = useState('');
  const [parsedCount, setParsedCount] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [isImporting, setIsImporting] = useState(false);
  const [rawJson, setRawJson] = useState<unknown>(null);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError('');
    setFileName(file.name);

    try {
      const text = await file.text();
      const parsed: unknown = JSON.parse(text);
      const sanitized = sanitizeImportedTrades(parsed);
      setRawJson(sanitized);
      setParsedCount(sanitized.length);
    } catch (err) {
      setRawJson(null);
      setParsedCount(null);
      setError(
        err instanceof Error ? err.message : 'Failed to parse JSON backup file.',
      );
    }
  };

  const handleConfirm = async () => {
    if (!Array.isArray(rawJson)) return;
    setIsImporting(true);
    setError('');
    try {
      const sanitized = sanitizeImportedTrades(rawJson);
      const count = await importTradesToDb(sanitized, mode);
      onImported(count, mode);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed.');
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-[#0b1120] p-6 shadow-2xl">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-white">Import JSON Backup</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4">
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
              onClick={() => fileInputRef.current?.click()}
              className="flex w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-700 bg-[#070b14] px-4 py-6 text-center transition hover:border-cyan-500/70"
            >
              <FileJson className="h-8 w-8 text-cyan-400" />
              <span className="text-xs font-medium text-slate-200">
                {fileName || 'Click to select a .json backup file'}
              </span>
              {parsedCount !== null && (
                <span className="rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-400">
                  {parsedCount} valid trade{parsedCount === 1 ? '' : 's'} ready
                </span>
              )}
            </button>
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-medium text-slate-300">
              Import Mode
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setMode('merge')}
                className={`rounded-lg border px-3 py-2 text-left text-xs transition ${
                  mode === 'merge'
                    ? 'border-cyan-500 bg-cyan-500/10 text-white'
                    : 'border-slate-700 bg-[#070b14] text-slate-400 hover:text-slate-200'
                }`}
              >
                <div className="font-semibold">Merge</div>
                <div className="text-[11px] opacity-80">
                  Keep existing trades &amp; append
                </div>
              </button>
              <button
                type="button"
                onClick={() => setMode('overwrite')}
                className={`rounded-lg border px-3 py-2 text-left text-xs transition ${
                  mode === 'overwrite'
                    ? 'border-rose-500 bg-rose-500/10 text-white'
                    : 'border-slate-700 bg-[#070b14] text-slate-400 hover:text-slate-200'
                }`}
              >
                <div className="font-semibold">Overwrite</div>
                <div className="text-[11px] opacity-80">
                  Replace all existing trades
                </div>
              </button>
            </div>
          </div>

          {mode === 'overwrite' && (
            <div className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                Overwrite will permanently clear your current IndexedDB trades before importing.
              </span>
            </div>
          )}

          {error && (
            <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 transition hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={parsedCount === null || isImporting}
              onClick={handleConfirm}
              className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>{isImporting ? 'Importing...' : 'Import Trades'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
