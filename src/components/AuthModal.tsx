import { useEffect, useRef, useState } from 'react';
import { isTopmostDialog, useDialogFocus } from '../hooks/useDialogFocus';
import {
  CheckCircle2,
  Cloud,
  KeyRound,
  LogIn,
  LogOut,
  Mail,
  RefreshCw,
  UserPlus,
  X,
} from 'lucide-react';
import { getSupabaseClient, isSupabaseConfigured } from '../lib/supabaseClient';
import { mergeDuplicateR2Files, purgeAllCloudData } from '../lib/r2Media';
import {
  abortInFlightCloudSync,
  clearLocalJournalData,
  type SyncStatusInfo,
} from '../lib/cloudSync';

interface AuthModalProps {
  userEmail: string | null;
  recoveryPending?: boolean;
  onRecoveryComplete?: () => void;
  onSignOut?: () => Promise<void>;
  onSignedOut?: () => void;
  syncInfo: SyncStatusInfo;
  onSyncNow: () => Promise<void>;
  onOpenMigration: () => void;
  onClose: () => void;
}

type AuthView = 'signin' | 'register' | 'reset' | 'update_password';

export function AuthModal({
  userEmail,
  recoveryPending = false,
  onRecoveryComplete,
  onSignOut,
  onSignedOut,
  syncInfo,
  onSyncNow,
  onOpenMigration,
  onClose,
}: AuthModalProps) {
  const [view, setView] = useState<AuthView>(
    recoveryPending ? 'update_password' : 'signin',
  );
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const supabase = getSupabaseClient();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const prevRecoveryPendingRef = useRef(recoveryPending);
  const prevUserEmailRef = useRef(userEmail);
  useDialogFocus(dialogRef, true);

  useEffect(() => {
    const prev = prevRecoveryPendingRef.current;
    prevRecoveryPendingRef.current = recoveryPending;
    if (prev === recoveryPending) return;
    if (recoveryPending) {
      setPassword('');
      setConfirmPassword('');
      setError('');
      setNotice('');
      setView('update_password');
    } else {
      setPassword('');
      setConfirmPassword('');
      setError('');
      setView((cur) => (cur === 'update_password' ? 'signin' : cur));
    }
  }, [recoveryPending]);

  useEffect(() => {
    if (prevUserEmailRef.current === userEmail) return;
    prevUserEmailRef.current = userEmail;
    setPassword('');
    setConfirmPassword('');
    setError('');
    setNotice('');
  }, [userEmail]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (!isTopmostDialog(dialogRef.current)) return;
      if ((e.target as HTMLElement | null)?.tagName === 'SELECT') return;
      if (!busy && !recoveryPending) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, recoveryPending, onClose]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) return;
    setError('');
    setNotice('');
    setBusy(true);

    try {
      if (view === 'update_password') {
        if (password.trim().length < 10) {
          setError('New password must be at least 10 non-whitespace characters.');
          return;
        }
        if (password !== confirmPassword) {
          setError('Passwords do not match.');
          return;
        }
        const { error: updErr } = await supabase.auth.updateUser({ password });
        if (updErr) throw updErr;
        setPassword('');
        setConfirmPassword('');
        setNotice('Password updated! You are now securely signed in.');
        onRecoveryComplete?.();
        setView('signin');
        return;
      }

      const cleanEmail = email.trim();
      if (!cleanEmail) {
        setError('Please enter your email address.');
        return;
      }

      if (view === 'reset') {
        const redirectTo = `${window.location.origin}${window.location.pathname}`;
        const { error: resetErr } = await supabase.auth.resetPasswordForEmail(
          cleanEmail,
          { redirectTo },
        );
        if (resetErr) throw resetErr;
        setNotice(
          'Password reset email sent. Open the link in your email to set a new password.',
        );
        return;
      }

      if (view === 'register') {
        if (password.trim().length < 10) {
          setError('Password must be at least 10 non-whitespace characters.');
          return;
        }
      } else if (!password) {
        setError('Please enter your password.');
        return;
      }

      if (view === 'register') {
        const redirectTo = `${window.location.origin}${window.location.pathname}`;
        const { data, error: signUpErr } = await supabase.auth.signUp({
          email: cleanEmail,
          password,
          options: { emailRedirectTo: redirectTo },
        });
        if (signUpErr) throw signUpErr;
        if (data.session) {
          onClose();
        } else {
          setNotice(
            'Account created! Check your email to confirm your address before signing in.',
          );
        }
        return;
      }

      const { error: signInErr } = await supabase.auth.signInWithPassword({
        email: cleanEmail,
        password,
      });
      if (signInErr) throw signInErr;
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSignOut = async () => {
    if (!supabase) return;
    setError('');
    setNotice('');
    setBusy(true);
    try {
      if (onSignOut) {
        await onSignOut();
      } else {
        abortInFlightCloudSync();
        const { error: signOutErr } = await supabase.auth
          .signOut()
          .catch(() => ({ error: new Error('Network sign-out failed') }));
        if (signOutErr) {
          const { error: localErr } = await supabase.auth.signOut({
            scope: 'local',
          });
          if (localErr) throw localErr;
        }
        await clearLocalJournalData();
        onSignedOut?.();
      }
      onRecoveryComplete?.();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign out failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      onClick={() => !busy && !recoveryPending && onClose()}
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-modal-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl border border-[#222228] bg-[#101013] p-6 shadow-2xl outline-none"
      >
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#1197e2]/15 text-[#1197e2]">
              <Cloud className="h-5 w-5" />
            </div>
            <div>
              <h2 id="auth-modal-title" className="text-base font-bold text-white">
                {view === 'update_password'
                  ? 'Set New Password'
                  : userEmail
                    ? 'Cloud Sync & Account'
                    : 'Sign In to EdgeJournal'}
              </h2>
              <p className="text-[11px] text-slate-400">
                Supabase PostgreSQL + Private Cloudflare R2 Storage
              </p>
            </div>
          </div>
          {!recoveryPending && (
            <button
              type="button"
              aria-label="Close"
              disabled={busy}
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-[#222228] hover:text-white disabled:opacity-40"
            >
              <X className="h-5 w-5" />
            </button>
          )}
        </div>

        {!isSupabaseConfigured ? (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-xs text-amber-200">
            Supabase environment variables are missing. Set{' '}
            <code>VITE_SUPABASE_URL</code> and{' '}
            <code>VITE_SUPABASE_PUBLISHABLE_KEY</code> to enable cloud sync.
          </div>
        ) : view === 'update_password' ? (
          <form onSubmit={handleSubmit} className="space-y-4">
            <p className="rounded-lg border border-[#222228] bg-[#08080a] px-3 py-2 text-xs text-slate-300">
              Choose a new password for <strong>{userEmail ?? 'your account'}</strong>.
            </p>
            <div>
              <label
                htmlFor="auth-new-password"
                className="mb-1.5 block text-xs font-medium text-slate-300"
              >
                New Password
              </label>
              <input
                id="auth-new-password"
                type="password"
                autoComplete="new-password"
                required
                minLength={10}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 10 characters"
                className="w-full rounded-lg border border-[#222228] bg-[#08080a] px-3 py-2 text-xs text-white outline-none focus:border-[#1197e2]"
              />
            </div>
            <div>
              <label
                htmlFor="auth-confirm-password"
                className="mb-1.5 block text-xs font-medium text-slate-300"
              >
                Confirm New Password
              </label>
              <input
                id="auth-confirm-password"
                type="password"
                autoComplete="new-password"
                required
                minLength={10}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Repeat new password"
                className="w-full rounded-lg border border-[#222228] bg-[#08080a] px-3 py-2 text-xs text-white outline-none focus:border-[#1197e2]"
              />
            </div>
            {error && (
              <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                {error}
              </p>
            )}
            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-lg bg-[#1197e2] py-2.5 text-xs font-semibold text-white transition hover:bg-[#1aa8f5] disabled:opacity-50"
            >
              {busy ? 'Updating...' : 'Update Password'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSignOut()}
              className="w-full rounded-lg border border-rose-500/30 bg-rose-500/10 py-2 text-xs font-semibold text-rose-300 transition hover:bg-rose-500/20 disabled:opacity-50"
            >
              Sign Out &amp; Cancel Recovery
            </button>
          </form>
        ) : userEmail ? (
          <div className="space-y-4">
            <div className="rounded-xl border border-[#222228] bg-[#08080a] p-4 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Signed in as</span>
                <span className="inline-flex items-center gap-1 font-semibold text-emerald-400">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Isolated Workspace
                </span>
              </div>
              <div className="mt-1 truncate text-sm font-semibold text-white">
                {userEmail}
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#222228] pt-3 text-[11px] text-slate-400">
                <span>
                  Status:{' '}
                  <strong className="text-slate-200 uppercase">
                    {syncInfo.state}
                  </strong>
                  {syncInfo.lastSyncedAt
                    ? ` · Last sync ${new Date(syncInfo.lastSyncedAt).toLocaleTimeString()}`
                    : ''}
                </span>
                <span>
                  R2 Storage:{' '}
                  <strong
                    className={
                      syncInfo.r2Configured
                        ? 'text-emerald-400'
                        : 'text-amber-300'
                    }
                  >
                    {syncInfo.r2Configured
                      ? 'Active'
                      : syncInfo.state === 'syncing'
                        ? 'Checking...'
                        : syncInfo.authExpired
                          ? 'Sign In Again'
                          : syncInfo.lastError
                            ? 'Unavailable'
                            : 'Secrets Pending'}
                  </strong>
                </span>
              </div>
              {syncInfo.lastError && (
                <p className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
                  {syncInfo.lastError}
                </p>
              )}
              {notice && (
                <p className="mt-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-300">
                  {notice}
                </p>
              )}
              {error && (
                <p className="mt-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-300">
                  {error}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={busy || syncInfo.state === 'syncing'}
                onClick={() => void onSyncNow()}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#1197e2] px-3 py-2 text-xs font-semibold text-white transition hover:bg-[#1aa8f5] disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${
                    syncInfo.state === 'syncing' ? 'animate-spin' : ''
                  }`}
                />
                <span>
                  {syncInfo.state === 'syncing' ? 'Syncing...' : 'Sync Now'}
                </span>
              </button>

              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  onClose();
                  onOpenMigration();
                }}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[#222228] bg-[#08080a] px-3 py-2 text-xs font-medium text-slate-200 transition hover:border-[#32323a] disabled:opacity-50"
              >
                <span>Migration Wizard</span>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={busy || syncInfo.state === 'syncing'}
                onClick={async () => {
                  setError('');
                  setNotice('');
                  setBusy(true);
                  try {
                    const res = await mergeDuplicateR2Files();
                    await onSyncNow();
                    if (res.mergedRows > 0 || res.deletedCount > 0) {
                      const kb = Math.round(res.freedBytes / 1024);
                      setNotice(
                        `Merged ${res.mergedRows} duplicate reference(s) and deleted ${res.deletedCount} redundant R2 file(s) (${kb} KB freed).`,
                      );
                    } else {
                      setNotice('No duplicate R2 files found.');
                    }
                  } catch (err) {
                    setError(
                      err instanceof Error
                        ? err.message
                        : 'Failed to merge duplicate R2 files.',
                    );
                  } finally {
                    setBusy(false);
                  }
                }}
                className="rounded-lg border border-[#222228] bg-[#08080a] px-3 py-2 text-[11px] font-medium text-slate-200 transition hover:border-cyan-500/40 disabled:opacity-50"
              >
                Merge R2 Duplicates
              </button>
              <button
                type="button"
                disabled={busy || syncInfo.state === 'syncing'}
                onClick={async () => {
                  const confirmText = window.prompt(
                    'This will permanently delete ALL trades, accounts, notes, and R2 screenshots from your cloud account and local browser. Type WIPE to confirm.',
                  );
                  if (confirmText?.trim().toUpperCase() !== 'WIPE') return;
                  setError('');
                  setNotice('');
                  setBusy(true);
                  try {
                    abortInFlightCloudSync();
                    const res = await purgeAllCloudData();
                    await clearLocalJournalData();
                    await onSyncNow();
                    onSignedOut?.();
                    setNotice(
                      `Wiped cloud database and ${res.deletedR2Count} R2 file(s).`,
                    );
                  } catch (err) {
                    setError(
                      err instanceof Error
                        ? err.message
                        : 'Failed to wipe cloud data.',
                    );
                  } finally {
                    setBusy(false);
                  }
                }}
                className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] font-medium text-rose-300 transition hover:bg-rose-500/20 disabled:opacity-50"
              >
                Wipe Cloud &amp; R2
              </button>
            </div>

            <div className="space-y-2 border-t border-[#222228] pt-3">
              {syncInfo.pendingCount > 0 && (
                <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
                  You have {syncInfo.pendingCount} unsynced local change
                  {syncInfo.pendingCount === 1 ? '' : 's'}. Click Sync Now before
                  signing out to keep them in the cloud.
                </p>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleSignOut()}
                className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-300 transition hover:bg-rose-500/20"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>Sign Out &amp; Clear Local Data</span>
              </button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid grid-cols-3 gap-1 rounded-xl border border-[#222228] bg-[#08080a] p-1 text-xs">
              {(
                [
                  { id: 'signin', label: 'Sign In', icon: LogIn },
                  { id: 'register', label: 'Register', icon: UserPlus },
                  { id: 'reset', label: 'Reset', icon: KeyRound },
                ] as const
              ).map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setView(id);
                    setError('');
                    setNotice('');
                  }}
                  className={`inline-flex items-center justify-center gap-1 rounded-lg py-1.5 font-medium transition disabled:opacity-40 ${
                    view === id
                      ? 'bg-[#222228] text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{label}</span>
                </button>
              ))}
            </div>

            <div>
              <label
                htmlFor="auth-email"
                className="mb-1.5 block text-xs font-medium text-slate-300"
              >
                Email Address
              </label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                <input
                  id="auth-email"
                  data-autofocus
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="trader@example.com"
                  className="w-full rounded-lg border border-[#222228] bg-[#08080a] py-2 pl-9 pr-3 text-xs text-white outline-none focus:border-[#1197e2]"
                />
              </div>
            </div>

            {view !== 'reset' && (
              <div>
                <label
                  htmlFor="auth-password"
                  className="mb-1.5 block text-xs font-medium text-slate-300"
                >
                  Password
                </label>
                <input
                  id="auth-password"
                  type="password"
                  autoComplete={view === 'register' ? 'new-password' : 'current-password'}
                  required
                  minLength={view === 'register' ? 10 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={
                    view === 'register'
                      ? 'Minimum 10 characters'
                      : 'Enter password'
                  }
                  className="w-full rounded-lg border border-[#222228] bg-[#08080a] px-3 py-2 text-xs text-white outline-none focus:border-[#1197e2]"
                />
              </div>
            )}

            {error && (
              <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                {error}
              </p>
            )}
            {notice && (
              <p className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
                {notice}
              </p>
            )}

            <button
              type="submit"
              disabled={busy}
              className="w-full rounded-lg bg-[#1197e2] py-2.5 text-xs font-semibold text-white transition hover:bg-[#1aa8f5] disabled:opacity-50"
            >
              {busy
                ? 'Working...'
                : view === 'signin'
                  ? 'Sign In'
                  : view === 'register'
                    ? 'Create Cloud Account'
                    : 'Send Password Reset Link'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
