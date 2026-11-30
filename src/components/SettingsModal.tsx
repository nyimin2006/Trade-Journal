import { useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  CloudOff,
  DownloadCloud,
  RefreshCw,
  UploadCloud,
  X,
} from 'lucide-react';
import type { UserSettings } from '../types/trade';

interface SettingsModalProps {
  settings: UserSettings;
  isGoogleConnected: boolean;
  isSyncingDrive: boolean;
  onSave: (next: UserSettings) => void;
  onGoogleSignIn: (clientId: string) => Promise<void>;
  onGoogleSignOut: () => void;
  onBackupNow: () => Promise<void>;
  onRestoreFromDrive: (mode: 'merge' | 'overwrite') => Promise<void>;
  onClose: () => void;
}

export function SettingsModal({
  settings,
  isGoogleConnected,
  isSyncingDrive,
  onSave,
  onGoogleSignIn,
  onGoogleSignOut,
  onBackupNow,
  onRestoreFromDrive,
  onClose,
}: SettingsModalProps) {
  const [setup1Name, setSetup1Name] = useState(settings.setup1Name);
  const [setup2Name, setSetup2Name] = useState(settings.setup2Name);
  const [riskStr, setRiskStr] = useState(String(settings.riskPercentPerTrade));
  const [googleClientId, setGoogleClientId] = useState(settings.googleClientId);
  const [autoBackupEnabled, setAutoBackupEnabled] = useState(
    settings.autoBackupEnabled,
  );
  const [driveError, setDriveError] = useState('');
  const [driveNotice, setDriveNotice] = useState('');

  const buildUpdatedSettings = (): UserSettings => {
    const parsedRisk = parseFloat(riskStr);
    return {
      setup1Name: setup1Name.trim() || 'Setup 1',
      setup2Name: setup2Name.trim() || 'Setup 2',
      riskPercentPerTrade:
        Number.isFinite(parsedRisk) && parsedRisk > 0 ? parsedRisk : 1,
      googleClientId: googleClientId.trim(),
      autoBackupEnabled,
      lastBackupAt: settings.lastBackupAt,
    };
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave(buildUpdatedSettings());
    onClose();
  };

  const handleConnectGoogle = async () => {
    setDriveError('');
    setDriveNotice('');
    const next = buildUpdatedSettings();
    onSave(next);
    try {
      await onGoogleSignIn(next.googleClientId);
      setDriveNotice('Connected to Google Drive.');
    } catch (err) {
      setDriveError(
        err instanceof Error ? err.message : 'Google sign-in failed.',
      );
    }
  };

  const handleManualBackup = async () => {
    setDriveError('');
    setDriveNotice('');
    try {
      await onBackupNow();
      setDriveNotice('Backup saved to Google Drive.');
    } catch (err) {
      setDriveError(
        err instanceof Error ? err.message : 'Google Drive backup failed.',
      );
    }
  };

  const handleRestore = async (mode: 'merge' | 'overwrite') => {
    if (
      mode === 'overwrite' &&
      !window.confirm(
        'Overwrite all local trades with the Google Drive backup?',
      )
    ) {
      return;
    }
    setDriveError('');
    setDriveNotice('');
    try {
      await onRestoreFromDrive(mode);
      setDriveNotice(
        mode === 'overwrite'
          ? 'Local database replaced from Google Drive.'
          : 'Merged trades from Google Drive.',
      );
    } catch (err) {
      setDriveError(
        err instanceof Error ? err.message : 'Google Drive restore failed.',
      );
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-800 bg-[#0b1120] p-6 shadow-2xl">
        <div className="mb-5 flex items-center justify-between">
          <h2 className="text-lg font-semibold text-white">Journal Settings</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Setup 1 Label
              </label>
              <input
                type="text"
                value={setup1Name}
                onChange={(e) => setSetup1Name(e.target.value)}
                placeholder="e.g., Liquidity Sweep + BOS"
                className="w-full rounded-lg border border-slate-700 bg-[#070b14] px-3 py-2 text-sm text-white outline-none focus:border-cyan-500"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-300">
                Setup 2 Label
              </label>
              <input
                type="text"
                value={setup2Name}
                onChange={(e) => setSetup2Name(e.target.value)}
                placeholder="e.g., FVG Continuation"
                className="w-full rounded-lg border border-slate-700 bg-[#070b14] px-3 py-2 text-sm text-white outline-none focus:border-cyan-500"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-300">
              Default Risk % per Trade
            </label>
            <input
              type="number"
              step="0.1"
              min="0.05"
              value={riskStr}
              onChange={(e) => setRiskStr(e.target.value)}
              className="w-full rounded-lg border border-slate-700 bg-[#070b14] px-3 py-2 text-sm text-white outline-none focus:border-cyan-500"
            />
            <p className="mt-1 text-[11px] text-slate-400">
              Used to convert R multiples into % account growth across tables and charts.
            </p>
          </div>

          {/* Google Drive Auto-Backup Section */}
          <div className="space-y-3 rounded-xl border border-slate-800 bg-[#070b14] p-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                {isGoogleConnected ? (
                  <Cloud className="h-4 w-4 text-emerald-400" />
                ) : (
                  <CloudOff className="h-4 w-4 text-slate-400" />
                )}
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-200">
                  Google Drive Auto-Backup
                </h3>
              </div>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  isGoogleConnected
                    ? 'bg-emerald-500/15 text-emerald-400'
                    : 'bg-slate-800 text-slate-400'
                }`}
              >
                {isGoogleConnected ? 'Connected' : 'Disconnected'}
              </span>
            </div>

            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                Google OAuth Client ID
              </label>
              <input
                type="text"
                value={googleClientId}
                onChange={(e) => setGoogleClientId(e.target.value)}
                placeholder="1234567890-abc...apps.googleusercontent.com"
                className="w-full rounded-lg border border-slate-700 bg-[#0b1120] px-3 py-2 text-xs text-white placeholder:text-slate-600 outline-none focus:border-cyan-500"
              />
              <p className="mt-1 text-[11px] text-slate-400">
                Enable Google Drive API in Google Cloud Console and add your app origin (e.g.{' '}
                <code className="text-slate-300">http://localhost:4173</code> or your GitHub Pages URL) to Authorized JavaScript origins.
              </p>
            </div>

            <div className="flex items-center justify-between rounded-lg border border-slate-800/80 bg-[#0b1120] px-3 py-2">
              <div>
                <div className="text-xs font-medium text-slate-200">
                  Auto-Backup on Save / Delete
                </div>
                <div className="text-[11px] text-slate-400">
                  Automatically updates{' '}
                  <code className="text-slate-300">edge-journal-backup.json</code> in Drive
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAutoBackupEnabled((v) => !v)}
                className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                  autoBackupEnabled
                    ? 'bg-cyan-500/20 text-cyan-300'
                    : 'bg-slate-800 text-slate-400'
                }`}
              >
                {autoBackupEnabled ? 'On' : 'Off'}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              {!isGoogleConnected ? (
                <button
                  type="button"
                  disabled={isSyncingDrive}
                  onClick={handleConnectGoogle}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 transition hover:bg-slate-200 disabled:opacity-50"
                >
                  <Cloud className="h-3.5 w-3.5 text-blue-600" />
                  <span>
                    {isSyncingDrive ? 'Connecting...' : 'Sign in with Google'}
                  </span>
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={isSyncingDrive}
                    onClick={handleManualBackup}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50"
                  >
                    <UploadCloud className="h-3.5 w-3.5" />
                    <span>{isSyncingDrive ? 'Syncing...' : 'Backup Now'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={isSyncingDrive}
                    onClick={() => handleRestore('merge')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700 disabled:opacity-50"
                  >
                    <DownloadCloud className="h-3.5 w-3.5 text-cyan-400" />
                    <span>Restore (Merge)</span>
                  </button>
                  <button
                    type="button"
                    disabled={isSyncingDrive}
                    onClick={() => handleRestore('overwrite')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20 disabled:opacity-50"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>Restore (Overwrite)</span>
                  </button>
                  <button
                    type="button"
                    onClick={onGoogleSignOut}
                    className="ml-auto rounded-lg border border-slate-700 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-slate-800"
                  >
                    Sign out
                  </button>
                </>
              )}
            </div>

            {settings.lastBackupAt && (
              <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                <span>
                  Last Drive backup:{' '}
                  {new Date(settings.lastBackupAt).toLocaleString()}
                </span>
              </div>
            )}

            {driveNotice && (
              <p className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs text-emerald-300">
                {driveNotice}
              </p>
            )}

            {driveError && (
              <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-300">
                {driveError}
              </p>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-700 px-4 py-2 text-xs font-medium text-slate-300 transition hover:bg-slate-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-lg bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyan-400"
            >
              Save Settings
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
