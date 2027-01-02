import { useEffect, useMemo, useRef, useState } from 'react';
import {
  isTopmostDialog,
  useBackdropClose,
  useDialogFocus,
} from '../hooks/useDialogFocus';
import { getLocalScopeEpoch } from '../lib/cloudSync';
import {
  clampText,
  DB_MAX_ACCOUNT_DESC_LEN,
  DB_MAX_ACCOUNT_NAME_LEN,
} from '../lib/dbLimits';
import {
  Archive,
  ArchiveRestore,
  Check,
  Edit3,
  Plus,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import type { Trade, TradingAccount } from '../types/trade';

interface AccountManagerModalProps {
  accounts: TradingAccount[];
  trades: Trade[];
  activeAccountId: string | null;
  onCreateAccount: (name: string, description: string) => Promise<string>;
  onUpdateAccount: (
    id: string,
    updates: { name: string; description: string },
  ) => Promise<void>;
  onToggleArchive: (id: string, archive: boolean) => Promise<void>;
  onDeleteAccount: (id: string) => Promise<void>;
  onSelectAccount: (id: string) => void;
  onClose: () => void;
}

export function AccountManagerModal({
  accounts,
  trades,
  activeAccountId,
  onCreateAccount,
  onUpdateAccount,
  onToggleArchive,
  onDeleteAccount,
  onSelectAccount,
  onClose,
}: AccountManagerModalProps) {
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [editError, setEditError] = useState('');
  const [actionError, setActionError] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useDialogFocus(dialogRef, true);

  const visibleAccounts = accounts.filter((a) => !a.deletedAt);

  const restoreDialogFocus = () => {
    requestAnimationFrame(() => {
      dialogRef.current?.focus({ preventScroll: true });
    });
  };

  useEffect(() => {
    if (editingId && !visibleAccounts.some((a) => a.id === editingId)) {
      setEditingId(null);
      setEditError('');
    }
    if (
      confirmDeleteId &&
      !visibleAccounts.some((a) => a.id === confirmDeleteId)
    ) {
      setConfirmDeleteId(null);
    }
  }, [editingId, confirmDeleteId, visibleAccounts]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (!isTopmostDialog(dialogRef.current)) return;
      if ((e.target as HTMLElement | null)?.tagName === 'SELECT') return;
      if (busy || busyRef.current) return;
      if (editingId && visibleAccounts.some((a) => a.id === editingId)) {
        setEditingId(null);
        setEditError('');
        restoreDialogFocus();
        return;
      }
      onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [busy, editingId, onClose, visibleAccounts]);

  const tradeCountByAccount = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of trades) {
      if (!t.deletedAt && t.mode === 'live_account' && t.accountId) {
        counts.set(t.accountId, (counts.get(t.accountId) ?? 0) + 1);
      }
    }
    return counts;
  }, [trades]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busyRef.current) return;
    const clean = clampText(newName.trim(), DB_MAX_ACCOUNT_NAME_LEN);
    if (!clean) {
      setError('Enter an account name.');
      return;
    }
    if (
      visibleAccounts.some(
        (a) => a.name.toLowerCase() === clean.toLowerCase(),
      )
    ) {
      setError('An account with that name already exists.');
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setError('');
    const startScopeEpoch = getLocalScopeEpoch();
    try {
      const id = await onCreateAccount(
        clean,
        clampText(newDesc.trim(), DB_MAX_ACCOUNT_DESC_LEN),
      );
      if (!mountedRef.current || getLocalScopeEpoch() !== startScopeEpoch) {
        return;
      }
      if (id) {
        onSelectAccount(id);
      }
      setNewName('');
      setNewDesc('');
    } catch (err) {
      if (mountedRef.current) {
        setError(
          err instanceof Error ? err.message : 'Failed to create account.',
        );
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  };

  const handleSaveEdit = async (id: string) => {
    if (busyRef.current) return;
    const clean = clampText(editName.trim(), DB_MAX_ACCOUNT_NAME_LEN);
    if (!clean) {
      setEditError('Enter an account name.');
      return;
    }
    if (
      visibleAccounts.some(
        (a) => a.id !== id && a.name.toLowerCase() === clean.toLowerCase(),
      )
    ) {
      setEditError('An account with that name already exists.');
      return;
    }
    setEditError('');
    busyRef.current = true;
    setBusy(true);
    try {
      await onUpdateAccount(id, {
        name: clean,
        description: clampText(editDesc.trim(), DB_MAX_ACCOUNT_DESC_LEN),
      });
      if (mountedRef.current) {
        setEditingId(null);
        restoreDialogFocus();
      }
    } catch (err) {
      if (mountedRef.current) {
        setEditError(
          err instanceof Error ? err.message : 'Failed to update account.',
        );
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) {
        setBusy(false);
      }
    }
  };

  return (
    <div
      {...useBackdropClose(() => {
        if (!busyRef.current && !busy) onClose();
      }, busy)}
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="account-manager-title"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[#222228] bg-[#101013] shadow-2xl outline-none"
      >
        <div className="flex items-center justify-between border-b border-[#222228] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400">
              <Wallet className="h-5 w-5" />
            </div>
            <div>
              <h2
                id="account-manager-title"
                className="text-base font-bold text-white"
              >
                Live Account Manager
              </h2>
              <p className="text-[11px] text-slate-400">
                Organize live trading accounts purely by R-multiples (no monetary balances)
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close"
            disabled={busy}
            onClick={onClose}
            className="shrink-0 rounded-lg p-1.5 text-slate-400 transition hover:bg-[#222228] hover:text-white disabled:opacity-40"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5 text-xs">
          {/* Create Form */}
          <form
            onSubmit={handleCreate}
            className="rounded-xl border border-[#222228] bg-[#08080a] p-4 space-y-3"
          >
            <div className="font-semibold text-white">
              Create New Live Account
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <input
                type="text"
                aria-label="New account name"
                disabled={busy}
                maxLength={DB_MAX_ACCOUNT_NAME_LEN}
                value={newName}
                onChange={(e) => {
                  setNewName(e.target.value);
                  if (error) setError('');
                }}
                placeholder="e.g. Main Live Account"
                className="rounded-lg border border-[#222228] bg-[#101013] px-3 py-2 text-xs text-white outline-none focus:border-[#1197e2] disabled:opacity-50"
              />
              <input
                type="text"
                aria-label="New account note"
                disabled={busy}
                maxLength={DB_MAX_ACCOUNT_DESC_LEN}
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                placeholder="Optional note (broker, model focus...)"
                className="rounded-lg border border-[#222228] bg-[#101013] px-3 py-2 text-xs text-white outline-none focus:border-[#1197e2] disabled:opacity-50"
              />
            </div>
            {error && <p role="alert" className="text-[11px] text-rose-400">{error}</p>}
            <button
              type="submit"
              disabled={busy || !newName.trim()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1197e2] px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-[#1aa8f5] disabled:opacity-40"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Create Live Account</span>
            </button>
          </form>

          {/* Existing Accounts */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              <span>Your Live Accounts ({visibleAccounts.length})</span>
            </div>
            {actionError && (
              <p
                role="alert"
                className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-300"
              >
                {actionError}
              </p>
            )}

            {visibleAccounts.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#222228] py-8 text-center text-slate-400">
                No live accounts yet. Create one above to log Live Account Mode trades.
              </div>
            ) : (
              visibleAccounts.map((acc) => {
                const tradeCount = tradeCountByAccount.get(acc.id) ?? 0;
                const isSelected = activeAccountId === acc.id;
                const isEditing = editingId === acc.id;
                const isConfirmDelete = confirmDeleteId === acc.id;

                return (
                  <div
                    key={acc.id}
                    className={`rounded-xl border p-3.5 transition ${
                      isSelected
                        ? 'border-emerald-500/40 bg-emerald-500/5'
                        : 'border-[#222228] bg-[#08080a]'
                    }`}
                  >
                    {isEditing ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          void handleSaveEdit(acc.id);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            e.stopPropagation();
                            if (busy || busyRef.current) return;
                            setEditingId(null);
                            setEditError('');
                            restoreDialogFocus();
                          }
                        }}
                        className="space-y-2.5"
                      >
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <input
                            type="text"
                            aria-label="Edit account name"
                            placeholder="Account name"
                            disabled={busy}
                            autoFocus
                            maxLength={DB_MAX_ACCOUNT_NAME_LEN}
                            value={editName}
                            onChange={(e) => {
                              setEditName(e.target.value);
                              if (editError) setEditError('');
                            }}
                            className="rounded-lg border border-[#222228] bg-[#101013] px-2.5 py-1.5 text-xs text-white outline-none focus:border-[#1197e2] disabled:opacity-50"
                          />
                          <input
                            type="text"
                            aria-label="Edit account description"
                            disabled={busy}
                            maxLength={DB_MAX_ACCOUNT_DESC_LEN}
                            value={editDesc}
                            onChange={(e) => setEditDesc(e.target.value)}
                            placeholder="Description"
                            className="rounded-lg border border-[#222228] bg-[#101013] px-2.5 py-1.5 text-xs text-white outline-none focus:border-[#1197e2] disabled:opacity-50"
                          />
                        </div>
                        {editError && (
                          <p role="alert" className="text-[11px] text-rose-400">{editError}</p>
                        )}
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setEditingId(null);
                              setEditError('');
                              restoreDialogFocus();
                            }}
                            className="rounded-md border border-[#222228] px-2.5 py-1 text-[11px] text-slate-300 disabled:opacity-40"
                          >
                            Cancel
                          </button>
                          <button
                            type="submit"
                            disabled={busy || !editName.trim()}
                            className="inline-flex items-center gap-1 rounded-md bg-emerald-500 px-2.5 py-1 text-[11px] font-semibold text-slate-950 disabled:opacity-40"
                          >
                            <Check className="h-3 w-3" />
                            <span>Save</span>
                          </button>
                        </div>
                      </form>
                    ) : (
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="min-w-0 max-w-full">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="max-w-full break-words font-semibold text-white">
                              {acc.name}
                            </span>
                            {isSelected && (
                              <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                                Active
                              </span>
                            )}
                            {acc.isArchived && (
                              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                                Archived
                              </span>
                            )}
                            <span className="tabular-nums text-[11px] text-slate-400">
                              {tradeCount} trade{tradeCount === 1 ? '' : 's'}
                            </span>
                          </div>
                          {acc.description && (
                            <p className="mt-0.5 max-w-full break-words text-[11px] text-slate-400">
                              {acc.description}
                            </p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5">
                          {!acc.isArchived && !isSelected && (
                            <button
                              type="button"
                              disabled={busy}
                              aria-label={`Switch to ${acc.name}`}
                              onClick={() => {
                                onSelectAccount(acc.id);
                                onClose();
                              }}
                              className="rounded-md border border-[#222228] bg-[#101013] px-2.5 py-1 text-[11px] font-medium text-cyan-300 hover:border-[#32323a] disabled:opacity-40"
                            >
                              Switch
                            </button>
                          )}

                          <button
                            type="button"
                            disabled={busy}
                            aria-label={`Edit ${acc.name}`}
                            title="Rename / Edit"
                            onClick={() => {
                              setEditingId(acc.id);
                              setEditName(acc.name);
                              setEditDesc(acc.description);
                              setEditError('');
                              setConfirmDeleteId(null);
                            }}
                            className="rounded-md border border-[#222228] p-1.5 text-slate-400 hover:text-white disabled:opacity-40"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>

                          <button
                            type="button"
                            disabled={busy}
                            aria-label={
                              acc.isArchived
                                ? `Restore ${acc.name}`
                                : `Archive ${acc.name}`
                            }
                            title={
                              acc.isArchived
                                ? 'Restore account'
                                : 'Archive account'
                            }
                            onClick={async () => {
                              if (busyRef.current) return;
                              busyRef.current = true;
                              setBusy(true);
                              setActionError('');
                              try {
                                await onToggleArchive(acc.id, !acc.isArchived);
                              } catch (err) {
                                if (mountedRef.current) {
                                  setActionError(
                                    err instanceof Error
                                      ? err.message
                                      : 'Failed to update account archive state.',
                                  );
                                }
                              } finally {
                                busyRef.current = false;
                                if (mountedRef.current) {
                                  setBusy(false);
                                }
                              }
                            }}
                            className="rounded-md border border-[#222228] p-1.5 text-slate-400 hover:text-amber-300 disabled:opacity-40"
                          >
                            {acc.isArchived ? (
                              <ArchiveRestore className="h-3.5 w-3.5" />
                            ) : (
                              <Archive className="h-3.5 w-3.5" />
                            )}
                          </button>

                          <button
                            type="button"
                            disabled={busy}
                            aria-label={`Delete ${acc.name}`}
                            title="Delete account"
                            onClick={() =>
                              setConfirmDeleteId(
                                isConfirmDelete ? null : acc.id,
                              )
                            }
                            className="rounded-md border border-[#222228] p-1.5 text-slate-400 hover:text-rose-400 disabled:opacity-40"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    )}

                    {isConfirmDelete && (
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] text-rose-200">
                        <span className="min-w-0 max-w-full break-words">
                          Delete <strong>{acc.name}</strong>?{' '}
                          {tradeCount > 0
                            ? `This will remove the account and soft-delete its ${tradeCount} associated trade${tradeCount === 1 ? '' : 's'} and any Daily/Weekly Review Notes for this account (export JSON first if you want a separate copy).`
                            : 'This will remove the account and any Daily/Weekly Review Notes saved for it.'}
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setConfirmDeleteId(null);
                              restoreDialogFocus();
                            }}
                            className="rounded border border-rose-400/30 px-2 py-0.5 text-slate-200 disabled:opacity-40"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              if (busyRef.current) return;
                              busyRef.current = true;
                              setBusy(true);
                              setActionError('');
                              try {
                                await onDeleteAccount(acc.id);
                                if (mountedRef.current) {
                                  setConfirmDeleteId(null);
                                  restoreDialogFocus();
                                }
                              } catch (err) {
                                if (mountedRef.current) {
                                  setActionError(
                                    err instanceof Error
                                      ? err.message
                                      : 'Failed to delete account.',
                                  );
                                }
                              } finally {
                                busyRef.current = false;
                                if (mountedRef.current) {
                                  setBusy(false);
                                }
                              }
                            }}
                            className="rounded bg-rose-500 px-2.5 py-0.5 font-semibold text-white disabled:opacity-40"
                          >
                            Confirm Delete
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
