import { useEffect, useRef, useState } from 'react';
import {
  isTopmostDialog,
  useBackdropClose,
  useDialogFocus,
} from '../hooks/useDialogFocus';
import {
  AlertTriangle,
  CheckCircle2,
  CloudUpload,
  Download,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { db, generateUuid } from '../db/database';
import { hydrateTradesForBackup } from '../lib/backupHydration';
import {
  abortInFlightCloudSync,
  computePreparedAttachmentsForTrade,
  computeTradeFingerprint,
  getCloudCounts,
  getLocalScopeEpoch,
  isLocalDbUserScopeMatching,
  runWithLocalDbSyncLock,
  type SyncStatusInfo,
} from '../lib/cloudSync';
import { clampText, DB_MAX_ACCOUNT_NAME_LEN } from '../lib/dbLimits';
import {
  compareIsoTimestamps,
  nextMonotonicIsoTimestamp,
} from '../lib/syncHelpers';
import type {
  Trade,
  TradeAttachment,
  TradingAccount,
  UserSettings,
} from '../types/trade';
import { exportTradesToJson } from '../utils/jsonBackup';

interface CloudMigrationModalProps {
  userId: string;
  settings: UserSettings;
  onRunCloudSync: () => Promise<SyncStatusInfo | null>;
  onLocalDataMutated?: () => Promise<void> | void;
  onClose: () => void;
}

interface InspectionSummary {
  tradesTotal: number;
  notesTotal: number;
  inlineImages: number;
  externalLinks: number;
  legacyAccountLabels: string[];
}

export function CloudMigrationModal({
  userId,
  settings,
  onRunCloudSync,
  onLocalDataMutated,
  onClose,
}: CloudMigrationModalProps) {
  const [summary, setSummary] = useState<InspectionSummary | null>(null);
  const [mapLegacyAccounts, setMapLegacyAccounts] = useState(false);
  const [backedUpFirst, setBackedUpFirst] = useState(false);
  const [downloadingBackup, setDownloadingBackup] = useState(false);
  const [backupWarning, setBackupWarning] = useState('');
  const [running, setRunning] = useState(false);
  const [stepMsg, setStepMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const actionInFlightRef = useRef(false);
  const mountedRef = useRef(true);
  const userIdRef = useRef(userId);
  userIdRef.current = userId;
  useDialogFocus(dialogRef, true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const [verification, setVerification] = useState<{
    localTrades: number;
    cloudTrades: number | null;
    localNotes: number;
    cloudNotes: number | null;
    localAttachments: number;
    cloudAttachments: number | null;
    syncError: string | null;
  } | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (!isTopmostDialog(dialogRef.current)) return;
      if ((e.target as HTMLElement | null)?.tagName === 'SELECT') return;
      if (!running) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [running, onClose]);

  useEffect(() => {
    let cancelled = false;
    const inspect = async () => {
      try {
        const [allTrades, allNotes, allAttachments] = await Promise.all([
          db.trades.toArray(),
          db.scopedDailyNotes.toArray(),
          db.attachments.toArray(),
        ]);
        const activeTrades = allTrades.filter((t) => !t.deletedAt);
        const activeNotes = allNotes.filter((n) => !n.deletedAt);
        const activeAtts = allAttachments.filter((a) => !a.deletedAt);

        let inlineImages = 0;
        let externalLinks = 0;
        const legacySet = new Set<string>();
        const attKeys = new Set(activeAtts.map((a) => `${a.tradeUuid}:${a.slot}`));

        activeAtts.forEach((a) => {
          if (a.sourceType === 'local_pending' || a.sourceType === 'r2') {
            inlineImages += 1;
          } else if (a.sourceType === 'external_url') {
            externalLinks += 1;
          }
        });

        const m1Slots = ['m1_0', 'm1_1', 'm1_2', 'm1_3', 'm1_4'] as const;
        activeTrades.forEach((t) => {
          if (t.legacyAccountLabel?.trim()) {
            legacySet.add(t.legacyAccountLabel.trim());
          }
          const pairs: Array<[string, string]> = [
            ['m15', t.m15Chart ?? ''],
            ...m1Slots.map((slot, idx): [string, string] => [
              slot,
              t.m1Charts?.[idx] ?? '',
            ]),
          ];
          pairs.forEach(([slot, raw]) => {
            const val = raw.trim();
            if (!val) return;
            if (t.uuid && attKeys.has(`${t.uuid}:${slot}`)) return;
            if (/^data:image\//i.test(val)) inlineImages += 1;
            else if (/^https?:\/\//i.test(val)) externalLinks += 1;
          });
        });

        if (!cancelled) {
          setSummary({
            tradesTotal: activeTrades.length,
            notesTotal: activeNotes.length,
            inlineImages,
            externalLinks,
            legacyAccountLabels: Array.from(legacySet).sort(),
          });
        }
      } catch (err) {
        if (!cancelled) {
          setErrorMsg(
            err instanceof Error
              ? err.message
              : 'Failed to inspect local IndexedDB dataset.',
          );
        }
      }
    };
    void inspect();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleDownloadPreBackup = async () => {
    if (actionInFlightRef.current || running || downloadingBackup) return;
    actionInFlightRef.current = true;
    const startUserId = userIdRef.current;
    const isCancelled = () =>
      !mountedRef.current || userIdRef.current !== startUserId;
    setDownloadingBackup(true);
    setBackupWarning('');
    try {
      const [trades, notes, accounts, attachments] = await Promise.all([
        db.trades.toArray(),
        db.scopedDailyNotes.toArray(),
        db.accounts.toArray(),
        db.attachments.toArray(),
      ]);
      if (isCancelled()) return;
      const activeTrades = trades.filter((t) => !t.deletedAt);
      const activeNotes = notes.filter((n) => !n.deletedAt);
      const activeAccounts = accounts.filter((a) => !a.deletedAt);
      const hydrated = await hydrateTradesForBackup(activeTrades, attachments);
      if (isCancelled()) return;
      exportTradesToJson(
        hydrated.trades,
        activeNotes,
        activeAccounts,
        settings,
      );
      if (hydrated.missingR2Count > 0) {
        setBackedUpFirst(false);
        setBackupWarning(
          `Exported JSON, but ${hydrated.missingR2Count} cloud screenshot${hydrated.missingR2Count === 1 ? '' : 's'} could not be embedded offline. Reconnect and re-download for a complete backup.`,
        );
      } else {
        setBackedUpFirst(true);
      }
    } catch (err) {
      if (!isCancelled()) {
        setBackedUpFirst(false);
        setBackupWarning(
          err instanceof Error
            ? err.message
            : 'Failed to create pre-migration backup.',
        );
      }
    } finally {
      actionInFlightRef.current = false;
      if (mountedRef.current) {
        setDownloadingBackup(false);
      }
    }
  };

  const handleMigrate = async () => {
    if (actionInFlightRef.current || running || downloadingBackup) return;
    actionInFlightRef.current = true;
    const startUserId = userIdRef.current;
    const startScopeEpoch = getLocalScopeEpoch();
    const isCancelled = () =>
      !mountedRef.current ||
      userIdRef.current !== startUserId ||
      getLocalScopeEpoch() !== startScopeEpoch;
    setRunning(true);
    setErrorMsg('');
    setVerification(null);

    try {
      setStepMsg('Preparing idempotent trade & screenshot metadata...');
      abortInFlightCloudSync();
      let cancelledDuringLock = false;
      await runWithLocalDbSyncLock(async () => {
        if (isCancelled() || !(await isLocalDbUserScopeMatching(startUserId))) {
          cancelledDuringLock = true;
          return;
        }
        const trades = (await db.trades.toArray()).filter((t) => !t.deletedAt);
        const existingAccounts = (await db.accounts.toArray()).filter(
          (a) => !a.deletedAt,
        );
        if (isCancelled()) {
          cancelledDuringLock = true;
          return;
        }
        const nowIso = nextMonotonicIsoTimestamp(
          ...trades.map((t) => t.updatedAt),
          ...existingAccounts.map((a) => a.updatedAt),
        );

        // Optional explicit legacy account mapping ONLY if user opts in and labels exist
        const accountByName = new Map<string, TradingAccount>();
        existingAccounts.forEach((a) => {
          const key = a.name.trim().toLowerCase();
          const prev = accountByName.get(key);
          if (!prev || compareIsoTimestamps(a.updatedAt, prev.updatedAt) > 0) {
            accountByName.set(key, a);
          }
        });

        const accountsToPut: TradingAccount[] = [];
        if (mapLegacyAccounts && summary && summary.legacyAccountLabels.length > 0) {
          for (const label of summary.legacyAccountLabels) {
            if (isCancelled()) {
              cancelledDuringLock = true;
              return;
            }
            const cleanLabel = clampText(label.trim(), DB_MAX_ACCOUNT_NAME_LEN);
            const key = cleanLabel.toLowerCase();
            if (cleanLabel && !accountByName.has(key)) {
              const acc: TradingAccount = {
                id: generateUuid(),
                name: cleanLabel,
                description: 'Migrated from legacy journal label',
                isArchived: false,
                archivedAt: null,
                createdAt: nowIso,
                updatedAt: nowIso,
                syncStatus: 'pending',
              };
              accountsToPut.push(acc);
              accountByName.set(key, acc);
            }
          }
        }

        const preparedTrades: Trade[] = [];
        const preparedAtts: TradeAttachment[] = [];
        const existingAtts = await db.attachments.toArray();
        const attsByTradeUuid = new Map<string, TradeAttachment[]>();
        for (const att of existingAtts) {
          const list = attsByTradeUuid.get(att.tradeUuid) ?? [];
          list.push(att);
          attsByTradeUuid.set(att.tradeUuid, list);
        }

        for (const rawTrade of trades) {
          if (isCancelled()) {
            cancelledDuringLock = true;
            return;
          }
          let nextTrade: Trade = { ...rawTrade };
          let metadataChanged = false;
          const cleanLegacy = rawTrade.legacyAccountLabel
            ? clampText(rawTrade.legacyAccountLabel.trim(), DB_MAX_ACCOUNT_NAME_LEN)
            : '';
          const mappedAccount = cleanLegacy
            ? accountByName.get(cleanLegacy.toLowerCase())
            : undefined;

          if (
            mapLegacyAccounts &&
            mappedAccount &&
            !(nextTrade.mode === 'live_account' && nextTrade.accountId)
          ) {
            nextTrade.mode = 'live_account';
            nextTrade.accountId = mappedAccount.id;
            metadataChanged = true;
          } else if (!nextTrade.mode) {
            nextTrade.mode = 'rr';
            nextTrade.accountId = null;
            metadataChanged = true;
          }

          if (metadataChanged) {
            nextTrade.importFingerprint = computeTradeFingerprint(nextTrade);
            nextTrade.version = (nextTrade.version ?? 1) + 1;
            nextTrade.updatedAt = nextMonotonicIsoTimestamp(
              rawTrade.updatedAt,
              nowIso,
            );
            nextTrade.syncStatus = 'pending';
          }

          const tradeUuid = nextTrade.uuid ?? generateUuid();
          const prepared = await computePreparedAttachmentsForTrade(
            { ...nextTrade, uuid: tradeUuid },
            attsByTradeUuid.get(tradeUuid) ?? [],
            undefined,
            {
              preserveExistingWhenEmpty: true,
              shouldCancel: isCancelled,
            },
          );
          if (isCancelled()) {
            cancelledDuringLock = true;
            return;
          }
          preparedAtts.push(...prepared.attachmentsToPut);
          if (prepared.trade.id !== undefined) {
            preparedTrades.push(prepared.trade);
          }
        }

        if (isCancelled()) {
          cancelledDuringLock = true;
          return;
        }
        if (
          accountsToPut.length > 0 ||
          preparedAtts.length > 0 ||
          preparedTrades.length > 0
        ) {
          await db.transaction(
            'rw',
            [db.accounts, db.attachments, db.trades, db.appMeta],
            async () => {
              if (
                isCancelled() ||
                !(await isLocalDbUserScopeMatching(startUserId))
              ) {
                cancelledDuringLock = true;
                return;
              }
              if (accountsToPut.length > 0) {
                await db.accounts.bulkPut(accountsToPut);
              }
              if (preparedAtts.length > 0) {
                await db.attachments.bulkPut(preparedAtts);
              }
              if (preparedTrades.length > 0) {
                await db.trades.bulkPut(preparedTrades);
              }
            },
          );
        }
      });
      if (cancelledDuringLock || isCancelled()) return;

      await onLocalDataMutated?.();
      if (isCancelled()) return;

      setStepMsg('Uploading records to Supabase & screenshots to Cloudflare R2...');
      const syncRes = await onRunCloudSync();
      if (isCancelled()) return;

      setStepMsg('Verifying cloud record counts...');
      const counts = await getCloudCounts(startUserId);
      if (isCancelled()) return;
      const activeLocalTrades = (await db.trades.toArray()).filter(
        (t) => !t.deletedAt,
      ).length;
      const activeLocalNotes = (await db.scopedDailyNotes.toArray()).filter(
        (n) => !n.deletedAt,
      ).length;
      const activeLocalAtts = (await db.attachments.toArray()).filter(
        (a) => !a.deletedAt,
      ).length;
      if (isCancelled()) return;

      const mismatchParts: string[] = [];
      if (counts) {
        if (counts.trades < activeLocalTrades) {
          mismatchParts.push(`${counts.trades}/${activeLocalTrades} trades`);
        }
        if (counts.dailyNotes < activeLocalNotes) {
          mismatchParts.push(`${counts.dailyNotes}/${activeLocalNotes} notes`);
        }
        if (counts.attachments < activeLocalAtts) {
          mismatchParts.push(
            `${counts.attachments}/${activeLocalAtts} media`,
          );
        }
      }
      const computedError = !syncRes
        ? 'Cloud sync did not complete. Please retry.'
        : syncRes.aborted
          ? 'Cloud sync was interrupted before completing. Please retry.'
          : syncRes.lastError ??
            (!counts
              ? 'Could not verify cloud counts.'
              : mismatchParts.length > 0
                ? `Some records did not reach the cloud yet (${mismatchParts.join(', ')}).`
                : null);

      setVerification({
        localTrades: activeLocalTrades,
        cloudTrades: counts?.trades ?? null,
        localNotes: activeLocalNotes,
        cloudNotes: counts?.dailyNotes ?? null,
        localAttachments: activeLocalAtts,
        cloudAttachments: counts?.attachments ?? null,
        syncError: computedError,
      });
    } catch (err) {
      if (mountedRef.current && !isCancelled()) {
        setErrorMsg(err instanceof Error ? err.message : 'Migration failed.');
      }
    } finally {
      actionInFlightRef.current = false;
      if (mountedRef.current) {
        setRunning(false);
        setStepMsg('');
      }
    }
  };

  return (
    <div
      {...useBackdropClose(() => {
        if (!actionInFlightRef.current && !running) onClose();
      }, running)}
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="cloud-migration-title"
        onClick={(e) => e.stopPropagation()}
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto overscroll-contain rounded-2xl border border-[#222228] bg-[#101013] p-6 shadow-2xl outline-none"
      >
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#1197e2]/15 text-[#1197e2]">
              <CloudUpload className="h-5 w-5" />
            </div>
            <div>
              <h2
                id="cloud-migration-title"
                className="text-base font-bold text-white"
              >
                IndexedDB -&gt; Cloud Migration Wizard
              </h2>
              <p className="text-[11px] text-slate-400">
                Preserves all trades, R-values, notes &amp; screenshots non-destructively
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close"
            disabled={running}
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-[#222228] hover:text-white disabled:opacity-40"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {!summary ? (
          errorMsg ? (
            <div className="space-y-3 py-4">
              <p role="alert" className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                {errorMsg}
              </p>
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg border border-[#222228] px-4 py-2 text-xs font-medium text-slate-300 transition hover:bg-[#1a1a20]"
                >
                  Close
                </button>
              </div>
            </div>
          ) : (
            <p className="py-6 text-center text-xs text-slate-400">
              Inspecting local IndexedDB dataset...
            </p>
          )
        ) : (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="rounded-xl border border-[#222228] bg-[#08080a] p-3">
                <div className="text-[10px] text-slate-400">Trades</div>
                <div className="tabular-nums mt-0.5 text-base font-bold text-white">
                  {summary.tradesTotal}
                </div>
              </div>
              <div className="rounded-xl border border-[#222228] bg-[#08080a] p-3">
                <div className="text-[10px] text-slate-400">Review Notes</div>
                <div className="tabular-nums mt-0.5 text-base font-bold text-white">
                  {summary.notesTotal}
                </div>
              </div>
              <div className="rounded-xl border border-[#222228] bg-[#08080a] p-3">
                <div className="text-[10px] text-slate-400">R2 Uploads</div>
                <div className="tabular-nums mt-0.5 text-base font-bold text-cyan-300">
                  {summary.inlineImages}
                </div>
              </div>
              <div className="rounded-xl border border-[#222228] bg-[#08080a] p-3">
                <div className="text-[10px] text-slate-400">External URLs</div>
                <div className="tabular-nums mt-0.5 text-base font-bold text-slate-200">
                  {summary.externalLinks}
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-[#222228] bg-[#08080a] p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-white">
                  Step 1: Safety Backup (Recommended)
                </span>
                {backedUpFirst && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-400">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Saved
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-400">
                Download a complete local JSON snapshot first. IndexedDB remains intact locally as your offline cache after migration.
              </p>
              <button
                type="button"
                disabled={running || downloadingBackup}
                onClick={() => void handleDownloadPreBackup()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#222228] bg-[#101013] px-3 py-1.5 text-xs font-medium text-cyan-300 transition hover:border-[#32323a] disabled:opacity-40"
              >
                <Download className="h-3.5 w-3.5" />
                <span>
                  {downloadingBackup
                    ? 'Preparing Backup...'
                    : 'Download Pre-Migration Backup (.json)'}
                </span>
              </button>
              {backupWarning && (
                <p role="alert" className="mt-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
                  {backupWarning}
                </p>
              )}
            </div>

            {summary.legacyAccountLabels.length > 0 && (
              <label className="flex items-start gap-2.5 rounded-xl border border-[#222228] bg-[#08080a] p-3.5 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={running}
                  checked={mapLegacyAccounts}
                  onChange={(e) => setMapLegacyAccounts(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-600 text-[#1197e2] disabled:opacity-40"
                />
                <div>
                  <div className="font-semibold text-white">
                    Create Live Accounts for legacy labels ({summary.legacyAccountLabels.join(', ')})
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-400">
                    Unchecked (default): all existing records stay in{' '}
                    <strong>R:R Mode</strong> without inventing account associations.
                  </div>
                </div>
              </label>
            )}

            {stepMsg && (
              <div role="status" aria-live="polite" className="flex items-center gap-2 rounded-lg border border-[#1197e2]/30 bg-[#1197e2]/10 px-3 py-2 text-cyan-200">
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                <span>{stepMsg}</span>
              </div>
            )}

            {errorMsg && (
              <div role="alert" className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-rose-300">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{errorMsg}</span>
              </div>
            )}

            {verification && (
              <div className="rounded-xl border border-[#222228] bg-[#08080a] p-3.5 space-y-2">
                <div
                  className={`flex items-center gap-1.5 font-semibold ${
                    verification.syncError
                      ? 'text-amber-300'
                      : 'text-emerald-400'
                  }`}
                >
                  {verification.syncError ? (
                    <AlertTriangle className="h-4 w-4" />
                  ) : (
                    <ShieldCheck className="h-4 w-4" />
                  )}
                  <span>
                    {verification.syncError
                      ? 'Verification Completed With Warnings'
                      : 'Verification Summary'}
                  </span>
                </div>
                <div className="tabular-nums grid grid-cols-3 gap-2 text-[11px]">
                  <div>
                    Trades:{' '}
                    {verification.cloudTrades === null
                      ? '—'
                      : verification.cloudTrades}{' '}
                    / {verification.localTrades}
                  </div>
                  <div>
                    Notes:{' '}
                    {verification.cloudNotes === null
                      ? '—'
                      : verification.cloudNotes}{' '}
                    / {verification.localNotes}
                  </div>
                  <div>
                    Media:{' '}
                    {verification.cloudAttachments === null
                      ? '—'
                      : verification.cloudAttachments}{' '}
                    / {verification.localAttachments}
                  </div>
                </div>
                {verification.syncError && (
                  <p className="text-[11px] text-amber-300">
                    Note: {verification.syncError}
                  </p>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={running}
                onClick={onClose}
                className="rounded-lg border border-[#222228] px-4 py-2 text-xs font-medium text-slate-300 transition hover:bg-[#1a1a20] disabled:opacity-40"
              >
                Close
              </button>
              <button
                type="button"
                disabled={running || downloadingBackup}
                onClick={() => void handleMigrate()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#1197e2] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#1aa8f5] disabled:opacity-50"
              >
                <CloudUpload className="h-3.5 w-3.5" />
                <span>
                  {running
                    ? 'Migrating...'
                    : verification
                      ? 'Re-Verify & Retry Sync'
                      : 'Start Safe Migration'}
                </span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
