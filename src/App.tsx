import {
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Download, FolderSync, HardDriveDownload, X } from 'lucide-react';
import { buildDailyNoteScopeKey, db, generateUuid } from './db/database';
import {
  computePreparedAttachmentsForTrade,
  computeTradeFingerprint,
  getLocalScopeEpoch,
  isLocalDbUserScopeMatching,
  runWithLocalDbSyncLock,
} from './lib/cloudSync';
import {
  clampText,
  DB_MAX_ACCOUNT_DESC_LEN,
  DB_MAX_ACCOUNT_NAME_LEN,
  DB_MAX_DATE_KEY_LEN,
  DB_MAX_NOTE_LEN,
  DB_MAX_TAG_LEN,
  DB_MAX_TAGS_COUNT,
} from './lib/dbLimits';
import { hydrateTradesForBackup } from './lib/backupHydration';
import { resolveAttachmentSource } from './lib/r2Media';
import { nextMonotonicIsoTimestamp } from './lib/syncHelpers';
import { useCloudSync } from './hooks/useCloudSync';
import {
  ALL_LIVE_ACCOUNTS_ID,
  DEFAULT_PAIRS,
  DEFAULT_TAGS,
  EMPTY_M1_CHARTS,
  type ActiveTab,
  type AttachmentSlot,
  type ChartSlide,
  type DailyNote,
  type GlobalFilters,
  type M1ChartsTuple,
  type OperatingMode,
  type Trade,
  type TradeAttachment,
  type TradingAccount,
  type UserSettings,
} from './types/trade';
import {
  DEFAULT_SETTINGS,
  loadSettings,
  resetSavedSettings,
  sanitizeUserSettings,
  saveSettings,
} from './utils/settings';
import { compareDateTimeStrings, extractDateKey } from './utils/quantMath';
import { exportTradesToJson } from './utils/jsonBackup';
import { exportTradesToCsv } from './utils/csvExport';
import {
  buildSampleDataset,
  DEMO_NOTE_MARKER,
  DEMO_TAG,
} from './utils/sampleTrades';
import { SidebarShell } from './components/SidebarShell';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FilterBar } from './components/FilterBar';
import { GuardrailBanner } from './components/GuardrailBanner';
import { GuardrailLockModal } from './components/GuardrailLockModal';
import { DashboardTab } from './components/DashboardTab';
import { createRetryableLazy } from './utils/retryableLazy';
import {
  clearBackupTimestamps,
  getBackupTimestamps,
  isFileSystemSyncSupported,
  loadPersistedBackupFileHandle,
  markBackupSaved,
  markJournalModified,
  pickAutoBackupFile,
  savePersistedBackupFileHandle,
  writeBackupToHandle,
  type WritableFileHandleLike,
} from './utils/localFileSync';
import {
  hasActiveDialog,
  isTopmostDialog,
  useDialogFocus,
} from './hooks/useDialogFocus';
import {
  evaluateCandidateTradeGuardrails,
  evaluateGuardrails,
  type GuardrailBreach,
} from './utils/guardrails';

const tradeDatabaseLazy = createRetryableLazy(() =>
  import('./components/TradeDatabaseTab').then((m) => ({
    default: m.TradeDatabaseTab,
  })),
);
const TradeDatabaseTab = tradeDatabaseLazy.Component;

const analyticsLazy = createRetryableLazy(() =>
  import('./components/AnalyticsTab').then((m) => ({
    default: m.AnalyticsTab,
  })),
);
const AnalyticsTab = analyticsLazy.Component;

const playbookLazy = createRetryableLazy(() =>
  import('./components/PlaybookTab').then((m) => ({
    default: m.PlaybookTab,
  })),
);
const PlaybookTab = playbookLazy.Component;

const summaryLazy = createRetryableLazy(() =>
  import('./components/SummaryTab').then((m) => ({
    default: m.SummaryTab,
  })),
);
const SummaryTab = summaryLazy.Component;

const tradeModalLazy = createRetryableLazy(() =>
  import('./components/TradeModal').then((m) => ({
    default: m.TradeModal,
  })),
);
const TradeModal = tradeModalLazy.Component;

const tradeReviewLazy = createRetryableLazy(() =>
  import('./components/TradeReviewDrawer').then((m) => ({
    default: m.TradeReviewDrawer,
  })),
);
const TradeReviewDrawer = tradeReviewLazy.Component;

const settingsModalLazy = createRetryableLazy(() =>
  import('./components/SettingsModal').then((m) => ({
    default: m.SettingsModal,
  })),
);
const SettingsModal = settingsModalLazy.Component;

const importModalLazy = createRetryableLazy(() =>
  import('./components/ImportModal').then((m) => ({
    default: m.ImportModal,
  })),
);
const ImportModal = importModalLazy.Component;

const chartLightboxLazy = createRetryableLazy(() =>
  import('./components/ChartLightbox').then((m) => ({
    default: m.ChartLightbox,
  })),
);
const ChartLightbox = chartLightboxLazy.Component;

const shortcutsModalLazy = createRetryableLazy(() =>
  import('./components/ShortcutsModal').then((m) => ({
    default: m.ShortcutsModal,
  })),
);
const ShortcutsModal = shortcutsModalLazy.Component;

const authModalLazy = createRetryableLazy(() =>
  import('./components/AuthModal').then((m) => ({
    default: m.AuthModal,
  })),
);
const AuthModal = authModalLazy.Component;

const accountManagerLazy = createRetryableLazy(() =>
  import('./components/AccountManagerModal').then((m) => ({
    default: m.AccountManagerModal,
  })),
);
const AccountManagerModal = accountManagerLazy.Component;

const monthlyReportLazy = createRetryableLazy(() =>
  import('./components/MonthlyReportModal').then((m) => ({
    default: m.MonthlyReportModal,
  })),
);
const MonthlyReportModal = monthlyReportLazy.Component;

const cloudMigrationLazy = createRetryableLazy(() =>
  import('./components/CloudMigrationModal').then((m) => ({
    default: m.CloudMigrationModal,
  })),
);
const CloudMigrationModal = cloudMigrationLazy.Component;

const INITIAL_FILTERS: GlobalFilters = {
  pair: 'All',
  direction: 'All',
  session: 'All',
  setup: 'All',
  grade: 'All',
  status: 'All',
  reached3R: 'All',
  followedRules: 'All',
  marketCondition: 'All',
  htfBias: 'All',
  tag: 'All',
  datePreset: 'All',
  dateFrom: '',
  dateTo: '',
};

const M1_SLOTS: AttachmentSlot[] = ['m1_0', 'm1_1', 'm1_2', 'm1_3', 'm1_4'];
const EMPTY_TRADES: Trade[] = [];
const EMPTY_NOTES: (DailyNote & { key: string })[] = [];
const EMPTY_ACCOUNTS: TradingAccount[] = [];
const EMPTY_ATTACHMENTS: TradeAttachment[] = [];

function toLocalDateStr(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function applySecondaryFilters(
  list: Trade[],
  filters: GlobalFilters,
): Trade[] {
  return list.filter((t) => {
    if (filters.pair !== 'All' && t.pair !== filters.pair) return false;
    if (filters.direction !== 'All' && t.direction !== filters.direction)
      return false;
    if (filters.session !== 'All' && t.session !== filters.session)
      return false;
    if (filters.setup !== 'All' && t.setup !== filters.setup) return false;
    if (filters.grade !== 'All' && t.grade !== filters.grade) return false;
    if (filters.status === '3R + Trailing SL') {
      if (!(t.status === 'Trailing SL' && t.reached3R)) return false;
    } else if (filters.status !== 'All' && t.status !== filters.status) {
      return false;
    }
    if (filters.reached3R === 'Yes' && !t.reached3R) return false;
    if (filters.reached3R === 'No' && t.reached3R) return false;
    if (filters.followedRules === 'Yes' && !t.followedRules) return false;
    if (filters.followedRules === 'No' && t.followedRules) return false;
    if (
      filters.marketCondition !== 'All' &&
      t.marketCondition !== filters.marketCondition
    )
      return false;
    if (filters.htfBias !== 'All' && t.htfBias !== filters.htfBias)
      return false;
    if (filters.tag !== 'All' && !(t.tags ?? []).includes(filters.tag))
      return false;
    return true;
  });
}

function applyDatePresetFilter(
  list: Trade[],
  filters: GlobalFilters,
): Trade[] {
  if (filters.datePreset === 'All') return list;

  const now = new Date();
  const todayStr = toLocalDateStr(now);

  let presetStart = '';
  if (filters.datePreset === '7D') {
    const d = new Date(now);
    d.setDate(d.getDate() - 6);
    presetStart = toLocalDateStr(d);
  } else if (filters.datePreset === '30D') {
    const d = new Date(now);
    d.setDate(d.getDate() - 29);
    presetStart = toLocalDateStr(d);
  } else if (filters.datePreset === '90D') {
    const d = new Date(now);
    d.setDate(d.getDate() - 89);
    presetStart = toLocalDateStr(d);
  } else if (filters.datePreset === 'This Month') {
    presetStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
  } else if (filters.datePreset === 'This Year') {
    presetStart = `${now.getFullYear()}-01-01`;
  }

  return list.filter((t) => {
    const tradeDay = extractDateKey(t.dateTime) || t.dateTime.slice(0, 10);
    if (filters.datePreset === 'Custom') {
      if (filters.dateFrom && tradeDay < filters.dateFrom) return false;
      if (filters.dateTo && tradeDay > filters.dateTo) return false;
      return true;
    }
    if (presetStart && tradeDay < presetStart) return false;
    if (tradeDay > todayStr) return false;
    return true;
  });
}

export function App() {
  const rawTrades = useLiveQuery(() => db.trades.toArray()) ?? EMPTY_TRADES;
  const rawDailyNotes =
    useLiveQuery(() => db.scopedDailyNotes.toArray()) ?? EMPTY_NOTES;
  const rawAccountsQuery = useLiveQuery(() => db.accounts.toArray());
  const accountsLoaded = rawAccountsQuery !== undefined;
  const rawAccounts = rawAccountsQuery ?? EMPTY_ACCOUNTS;
  const rawAttachments =
    useLiveQuery(() => db.attachments.toArray()) ?? EMPTY_ATTACHMENTS;

  const [activeTab, setActiveTab] = useState<ActiveTab>('dashboard');

  useEffect(() => {
    const tabLabels: Record<ActiveTab, string> = {
      dashboard: 'Dashboard',
      database: 'Trades',
      analytics: 'Analytics',
      playbook: 'Playbook',
      summary: 'Summary',
    };
    document.title = `${tabLabels[activeTab]} | EdgeJournal`;
  }, [activeTab]);
  const [pendingSearchFocus, setPendingSearchFocus] = useState(false);

  useEffect(() => {
    if (activeTab !== 'database' && pendingSearchFocus) {
      setPendingSearchFocus(false);
    }
  }, [activeTab, pendingSearchFocus]);
  const [filters, setFilters] = useState<GlobalFilters>(INITIAL_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [settings, setSettings] = useState<UserSettings>(() => loadSettings());

  const [tradeModalOpen, setTradeModalOpen] = useState(false);
  const [tradeModalGuardrailOverride, setTradeModalGuardrailOverride] =
    useState(false);
  const [editingTrade, setEditingTrade] = useState<Trade | null>(null);
  const [guardrailLockState, setGuardrailLockState] = useState<{
    breaches: GuardrailBreach[];
    pendingDraft: Trade | null;
  } | null>(null);
  const [inspectedTradeId, setInspectedTradeId] = useState<number | null>(null);
  const [drawerOrderIds, setDrawerOrderIds] = useState<number[] | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [accountManagerOpen, setAccountManagerOpen] = useState(false);
  const [migrationModalOpen, setMigrationModalOpen] = useState(false);
  const [leaveBackupModalOpen, setLeaveBackupModalOpen] = useState(false);

  const [backupTimestamps, setBackupTimestamps] = useState(() =>
    getBackupTimestamps(),
  );
  const [skippedLeaveThisSession, setSkippedLeaveThisSession] = useState(false);
  const [linkedFileHandle, setLinkedFileHandle] =
    useState<WritableFileHandleLike | null>(null);
  const linkedFileHandleRef = useRef<WritableFileHandleLike | null>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const [toastState, setToastState] = useState<{
    message: string;
    onUndo?: () => Promise<void>;
    actionLabel?: string;
    onAction?: () => void;
  } | null>(null);
  const [lightboxState, setLightboxState] = useState<{
    slides: ChartSlide[];
    initialIndex: number;
  } | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const autoSaveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const backupScopeEpochRef = useRef(0);
  const pendingAccountIdRef = useRef<string | null>(null);
  const hasActiveUndoToastRef = useRef(false);
  const pendingSwUpdateRef = useRef<ServiceWorker | null>(null);
  const activeSwToastWorkerRef = useRef<ServiceWorker | null>(null);
  const swReloadingRef = useRef(false);
  const permissionToastShownRef = useRef(false);
  const writeErrorToastShownRef = useRef(false);
  const incompleteBackupToastShownRef = useRef(false);
  const leaveBackupDialogRef = useRef<HTMLDivElement | null>(null);
  const hydratedTradesRef = useRef<Trade[]>(EMPTY_TRADES);
  const modeScopedTradesRef = useRef<Trade[]>(EMPTY_TRADES);
  const sampleDataBusyRef = useRef(false);

  useDialogFocus(leaveBackupDialogRef, leaveBackupModalOpen);

  const showToast = useCallback(
    (
      msg: string,
      opts?: {
        onUndo?: () => Promise<void>;
        actionLabel?: string;
        onAction?: () => void;
        durationMs?: number;
        preserveUndo?: boolean;
      },
    ) => {
      if (opts?.preserveUndo && hasActiveUndoToastRef.current) {
        return;
      }
      if (activeSwToastWorkerRef.current) {
        pendingSwUpdateRef.current = activeSwToastWorkerRef.current;
        activeSwToastWorkerRef.current = null;
      }
      hasActiveUndoToastRef.current = Boolean(opts?.onUndo);
      setToastState({
        message: msg,
        onUndo: opts?.onUndo,
        actionLabel: opts?.actionLabel,
        onAction: opts?.onAction,
      });
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      toastTimerRef.current = window.setTimeout(() => {
        const wasSwToast = activeSwToastWorkerRef.current !== null;
        activeSwToastWorkerRef.current = null;
        hasActiveUndoToastRef.current = false;
        setToastState(null);
        toastTimerRef.current = null;
        const deferredSw =
          pendingSwUpdateRef.current ?? window.__edgeJournalWaitingSw;
        if (!wasSwToast && pendingSwUpdateRef.current && deferredSw) {
          pendingSwUpdateRef.current = null;
          activeSwToastWorkerRef.current = deferredSw;
          setToastState({
            message: 'A new update of EdgeJournal is ready.',
            actionLabel: 'Update & Reload',
            onAction: () => {
              activeSwToastWorkerRef.current = null;
              swReloadingRef.current = true;
              deferredSw.postMessage({ type: 'SKIP_WAITING' });
            },
          });
          toastTimerRef.current = window.setTimeout(() => {
            activeSwToastWorkerRef.current = null;
            setToastState(null);
            toastTimerRef.current = null;
          }, 12000);
        }
      }, opts?.durationMs ?? (opts?.onUndo ? 6000 : 3000));
    },
    [],
  );

  useEffect(() => {
    const promptSwUpdate = (worker: ServiceWorker | undefined) => {
      if (!worker) return;
      if (hasActiveUndoToastRef.current) {
        pendingSwUpdateRef.current = worker;
        return;
      }
      pendingSwUpdateRef.current = null;
      showToast('A new update of EdgeJournal is ready.', {
        actionLabel: 'Update & Reload',
        onAction: () => {
          activeSwToastWorkerRef.current = null;
          swReloadingRef.current = true;
          worker.postMessage({ type: 'SKIP_WAITING' });
        },
        durationMs: 12000,
        preserveUndo: true,
      });
      activeSwToastWorkerRef.current = worker;
    };
    if (window.__edgeJournalWaitingSw) {
      promptSwUpdate(window.__edgeJournalWaitingSw);
    }
    const handleSwUpdate = (e: Event) => {
      promptSwUpdate((e as CustomEvent<ServiceWorker>).detail);
    };
    const handleBeforeSwReload = () => {
      swReloadingRef.current = true;
    };
    window.addEventListener('edgejournal:sw-update', handleSwUpdate);
    window.addEventListener('edgejournal:before-sw-reload', handleBeforeSwReload);
    return () => {
      window.removeEventListener('edgejournal:sw-update', handleSwUpdate);
      window.removeEventListener('edgejournal:before-sw-reload', handleBeforeSwReload);
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, [showToast]);

  const refreshSignedUrlsRef = useRef<((keys: string[]) => Promise<void>) | null>(
    null,
  );

  const safeOpenLightbox = useCallback(
    (slides: ChartSlide[], initialIndex: number) => {
      if (slides.length === 0) return;
      const r2Keys = slides
        .map((s) =>
          s.src.startsWith('r2://') ? s.src.slice('r2://'.length) : '',
        )
        .filter(Boolean);
      if (r2Keys.length > 0) {
        void refreshSignedUrlsRef.current?.(r2Keys);
      }
      setLightboxState({ slides, initialIndex });
    },
    [],
  );

  const resetLocalUiState = useCallback(() => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    hasActiveUndoToastRef.current = false;
    pendingSwUpdateRef.current = null;
    activeSwToastWorkerRef.current = null;
    setToastState(null);
    linkedFileHandleRef.current = null;
    backupScopeEpochRef.current += 1;
    pendingAccountIdRef.current = null;
    setLinkedFileHandle(null);
    permissionToastShownRef.current = false;
    writeErrorToastShownRef.current = false;
    incompleteBackupToastShownRef.current = false;
    clearBackupTimestamps();
    setBackupTimestamps({ lastBackupAt: 0, lastModifiedAt: 0 });
    setSkippedLeaveThisSession(false);
    setFilters(INITIAL_FILTERS);
    setFiltersOpen(false);
    const freshSettings = resetSavedSettings();
    settingsRef.current = freshSettings;
    setSettings(freshSettings);
    setInspectedTradeId(null);
    setDrawerOrderIds(null);
    setEditingTrade(null);
    setTradeModalOpen(false);
    setTradeModalGuardrailOverride(false);
    setGuardrailLockState(null);
    setSettingsOpen(false);
    setImportOpen(false);
    setReportOpen(false);
    setAccountManagerOpen(false);
    setMigrationModalOpen(false);
    setLeaveBackupModalOpen(false);
    setShortcutsOpen(false);
    setLightboxState(null);
  }, []);

  const {
    userId,
    userEmail,
    isVerifyingUserScope,
    passwordRecoveryPending,
    clearPasswordRecovery,
    forceResetWorkspace,
    signedUrls,
    refreshSignedUrls,
    syncInfo,
    executeCloudSync,
    scheduleCloudSync,
    armDeleteGuard,
    clearDeleteGuard,
    beginImportGuard,
    endImportGuard,
  } = useCloudSync({
    rawAttachments,
    settingsRef,
    onRemoteSettingsApplied: (remoteSettings) => {
      settingsRef.current = remoteSettings;
      setSettings(remoteSettings);
      saveSettings(remoteSettings);
    },
    onUserSwitched: resetLocalUiState,
  });

  const trades = useMemo(
    () =>
      isVerifyingUserScope ? EMPTY_TRADES : rawTrades.filter((t) => !t.deletedAt),
    [isVerifyingUserScope, rawTrades],
  );
  const dailyNotes = useMemo(
    () =>
      isVerifyingUserScope
        ? EMPTY_NOTES
        : rawDailyNotes.filter((n) => !n.deletedAt),
    [isVerifyingUserScope, rawDailyNotes],
  );
  const accounts = useMemo(
    () =>
      isVerifyingUserScope
        ? EMPTY_ACCOUNTS
        : [...rawAccounts]
            .filter((a) => !a.deletedAt)
            .sort((a, b) => a.name.localeCompare(b.name)),
    [isVerifyingUserScope, rawAccounts],
  );
  const activeAttachments = useMemo(
    () => (isVerifyingUserScope ? EMPTY_ATTACHMENTS : rawAttachments),
    [isVerifyingUserScope, rawAttachments],
  );

  const handleOpenNewTrade = useCallback(() => {
    if (isVerifyingUserScope) {
      showToast('Verifying account workspace...');
      return;
    }
    if (
      settingsRef.current.activeMode === 'live_account' &&
      accounts.filter((a) => !a.isArchived).length === 0
    ) {
      setAccountManagerOpen(true);
      showToast('Create a Live Account first to log a Live trade.');
      return;
    }
    const guardrailEval = evaluateGuardrails(
      modeScopedTradesRef.current,
      settingsRef.current,
    );
    if (guardrailEval.isBreached) {
      setGuardrailLockState({
        breaches: guardrailEval.breaches,
        pendingDraft: null,
      });
      return;
    }
    setTradeModalGuardrailOverride(false);
    setEditingTrade(null);
    setTradeModalOpen(true);
  }, [isVerifyingUserScope, accounts, showToast]);

  const handleOpenImport = useCallback(() => {
    if (isVerifyingUserScope) {
      showToast('Verifying account workspace...');
      return;
    }
    setImportOpen(true);
  }, [isVerifyingUserScope, showToast]);

  const handleOpenAccountManager = useCallback(() => {
    if (isVerifyingUserScope) {
      showToast('Verifying account workspace...');
      return;
    }
    setAccountManagerOpen(true);
  }, [isVerifyingUserScope, showToast]);

  const handleOpenSettings = useCallback(() => {
    if (isVerifyingUserScope) {
      showToast('Verifying account workspace...');
      return;
    }
    setSettingsOpen(true);
  }, [isVerifyingUserScope, showToast]);

  // Sync theme to <html data-theme="..."> and <meta name="theme-color">
  useEffect(() => {
    document.documentElement.dataset.theme = settings.theme;
    const themeMeta = document.querySelector('meta[name="theme-color"]');
    if (themeMeta) {
      themeMeta.setAttribute(
        'content',
        settings.theme === 'light'
          ? '#f9f9f7'
          : settings.theme === 'midnight'
            ? '#0b1324'
            : '#08080a',
      );
    }
  }, [settings.theme]);

  // Restore persisted File System Access handle across reloads once user scope is verified
  useEffect(() => {
    if (isVerifyingUserScope) return;
    let cancelled = false;
    void loadPersistedBackupFileHandle().then((handle) => {
      if (!cancelled && handle) {
        linkedFileHandleRef.current = handle;
        setLinkedFileHandle(handle);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isVerifyingUserScope]);

  useEffect(() => {
    if (passwordRecoveryPending) {
      setAuthModalOpen(true);
    }
  }, [passwordRecoveryPending]);

  useEffect(() => {
    if (!userId) {
      setMigrationModalOpen(false);
    }
  }, [userId]);

  // Keep Live Account selection valid if active account was deleted/absent
  useEffect(() => {
    if (
      !accountsLoaded ||
      isVerifyingUserScope ||
      settings.activeMode !== 'live_account'
    ) {
      return;
    }
    const nonArchived = accounts.filter((a) => !a.isArchived);
    if (
      settings.activeAccountId === ALL_LIVE_ACCOUNTS_ID &&
      (accounts.length > 0 ||
        pendingAccountIdRef.current === ALL_LIVE_ACCOUNTS_ID)
    ) {
      if (
        accounts.length > 0 &&
        pendingAccountIdRef.current === ALL_LIVE_ACCOUNTS_ID
      ) {
        pendingAccountIdRef.current = null;
      }
      return;
    }
    const exists =
      settings.activeAccountId &&
      accounts.some((a) => a.id === settings.activeAccountId);
    if (exists) {
      if (pendingAccountIdRef.current === settings.activeAccountId) {
        pendingAccountIdRef.current = null;
      }
      return;
    }
    if (
      settings.activeAccountId &&
      pendingAccountIdRef.current === settings.activeAccountId
    ) {
      return;
    }
    {
      const fallbackId = nonArchived[0]?.id ?? null;
      if (fallbackId !== settingsRef.current.activeAccountId) {
        const next: UserSettings = {
          ...settingsRef.current,
          activeAccountId: fallbackId,
          updatedAt: nextMonotonicIsoTimestamp(settingsRef.current.updatedAt),
        };
        settingsRef.current = next;
        saveSettings(next);
        setSettings(next);
      }
    }
  }, [
    accountsLoaded,
    isVerifyingUserScope,
    settings.activeMode,
    settings.activeAccountId,
    accounts,
  ]);

  // Clean up any leftover legacy Google Auth keys
  useEffect(() => {
    try {
      sessionStorage.removeItem('trade_journal_google_auth_v1');
      localStorage.removeItem('trade_journal_google_auth_v1');
      localStorage.removeItem('trade_journal_google_linked_v1');
    } catch {
      // Ignore storage access errors
    }
  }, []);

  const needsBackup =
    trades.length > 0 &&
    (backupTimestamps.lastBackupAt === 0 ||
      backupTimestamps.lastModifiedAt > backupTimestamps.lastBackupAt);

  const shouldPromptOnLeave =
    settings.remindBackupOnLeave && needsBackup && !skippedLeaveThisSession;

  useEffect(() => {
    if (!shouldPromptOnLeave) return;

    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      if (swReloadingRef.current) return;
      setLeaveBackupModalOpen(true);
      e.preventDefault();
      e.returnValue = '';
      return '';
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, [shouldPromptOnLeave]);

  // Global keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (
          leaveBackupModalOpen &&
          isTopmostDialog(leaveBackupDialogRef.current)
        ) {
          setLeaveBackupModalOpen(false);
        }
        return;
      }

      const target = e.target as HTMLElement | null;
      const isTyping =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement ||
        Boolean(target?.isContentEditable);
      if (isTyping || e.ctrlKey || e.metaKey || e.altKey) return;

      if (hasActiveDialog()) return;

      const otherModalsOpen =
        tradeModalOpen ||
        Boolean(guardrailLockState) ||
        inspectedTradeId !== null ||
        settingsOpen ||
        importOpen ||
        reportOpen ||
        authModalOpen ||
        accountManagerOpen ||
        migrationModalOpen ||
        leaveBackupModalOpen ||
        Boolean(lightboxState);
      if (otherModalsOpen) return;

      if (e.key === '?') {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }
      if (shortcutsOpen) return;

      if (e.key === 'n' || e.key === 'N') {
        e.preventDefault();
        handleOpenNewTrade();
      } else if (e.key === '1') {
        setActiveTab('dashboard');
      } else if (e.key === '2') {
        setActiveTab('database');
      } else if (e.key === '3') {
        setActiveTab('analytics');
      } else if (e.key === '4') {
        setActiveTab('playbook');
      } else if (e.key === '5') {
        setActiveTab('summary');
      } else if (e.key === '/') {
        e.preventDefault();
        setActiveTab('database');
        setPendingSearchFocus(true);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    tradeModalOpen,
    guardrailLockState,
    inspectedTradeId,
    shortcutsOpen,
    settingsOpen,
    importOpen,
    reportOpen,
    authModalOpen,
    accountManagerOpen,
    migrationModalOpen,
    leaveBackupModalOpen,
    lightboxState,
    handleOpenNewTrade,
  ]);

  // Resolve R2 signed URLs + external links into displayed Trade chart fields cleanly
  const attachmentByTradeSlot = useMemo(() => {
    const map = new Map<string, TradeAttachment>();
    activeAttachments.forEach((att) => {
      if (!att.deletedAt) {
        map.set(`${att.tradeUuid}:${att.slot}`, att);
      }
    });
    return map;
  }, [activeAttachments]);

  const hydratedTrades = useMemo(() => {
    return trades.map((t) => {
      if (!t.uuid) return t;
      const resolveSlot = (slot: AttachmentSlot, fallback: string) => {
        const att = attachmentByTradeSlot.get(`${t.uuid}:${slot}`);
        if (!att) return fallback;
        const resolved = resolveAttachmentSource(att, signedUrls);
        return resolved || fallback;
      };
      return {
        ...t,
        m15Chart: resolveSlot('m15', t.m15Chart),
        m1Charts: M1_SLOTS.map((slot, idx) =>
          resolveSlot(slot, t.m1Charts?.[idx] ?? ''),
        ) as M1ChartsTuple,
      };
    });
  }, [trades, attachmentByTradeSlot, signedUrls]);
  hydratedTradesRef.current = hydratedTrades;

  const resolvedLightboxSlides = useMemo(() => {
    if (!lightboxState) return [];
    return lightboxState.slides.map((slide) => {
      if (!slide.src.startsWith('r2://')) return slide;
      const key = slide.src.slice('r2://'.length);
      const signed = Object.hasOwn(signedUrls, key)
        ? signedUrls[key]
        : undefined;
      return signed ? { ...slide, src: signed } : slide;
    });
  }, [lightboxState, signedUrls]);

  useEffect(() => {
    refreshSignedUrlsRef.current = refreshSignedUrls;
  }, [refreshSignedUrls]);

  useEffect(() => {
    if (!userId) return;
    const targetTradeUuids = new Set<string>();
    if (inspectedTradeId !== null) {
      const inspected = trades.find((t) => t.id === inspectedTradeId);
      if (inspected?.uuid) targetTradeUuids.add(inspected.uuid);
    }
    if (tradeModalOpen && editingTrade?.uuid) {
      targetTradeUuids.add(editingTrade.uuid);
    }
    if (targetTradeUuids.size === 0) return;
    const keys = activeAttachments
      .filter(
        (att) =>
          !att.deletedAt &&
          att.sourceType === 'r2' &&
          att.r2Key &&
          targetTradeUuids.has(att.tradeUuid),
      )
      .map((att) => att.r2Key as string);
    if (keys.length > 0) {
      void refreshSignedUrls(keys);
    }
  }, [
    userId,
    inspectedTradeId,
    tradeModalOpen,
    editingTrade,
    trades,
    activeAttachments,
    refreshSignedUrls,
  ]);

  const accountNameById = useMemo(() => {
    const m = new Map<string, string>();
    accounts.forEach((a) => m.set(a.id, a.name));
    return m;
  }, [accounts]);

  const activeAccountObj = useMemo(
    () =>
      settings.activeAccountId &&
      settings.activeAccountId !== ALL_LIVE_ACCOUNTS_ID
        ? accounts.find((a) => a.id === settings.activeAccountId) ?? null
        : null,
    [accounts, settings.activeAccountId],
  );

  const isCombinedLiveView =
    settings.activeMode === 'live_account' &&
    settings.activeAccountId === ALL_LIVE_ACCOUNTS_ID;

  const scopeLabel = useMemo(() => {
    if (settings.activeMode === 'rr') return 'R:R Mode';
    if (settings.activeAccountId === ALL_LIVE_ACCOUNTS_ID) {
      return 'All Live Accounts (Combined)';
    }
    if (activeAccountObj) return `Live: ${activeAccountObj.name}`;
    return 'Live Accounts (Select / Create)';
  }, [settings.activeMode, settings.activeAccountId, activeAccountObj]);

  // Strict Mode & Account isolation (complete dataset before dashboard filters)
  const modeScopedTrades = useMemo(() => {
    if (settings.activeMode === 'rr') {
      return hydratedTrades.filter((t) => (t.mode ?? 'rr') === 'rr');
    }
    if (settings.activeAccountId === ALL_LIVE_ACCOUNTS_ID) {
      return hydratedTrades.filter((t) => t.mode === 'live_account');
    }
    if (!settings.activeAccountId) return [];
    return hydratedTrades.filter(
      (t) =>
        t.mode === 'live_account' && t.accountId === settings.activeAccountId,
    );
  }, [hydratedTrades, settings.activeMode, settings.activeAccountId]);
  modeScopedTradesRef.current = modeScopedTrades;

  const availablePairs = useMemo(() => {
    const set = new Set<string>(DEFAULT_PAIRS);
    modeScopedTrades.forEach((t) => {
      if (t.pair) set.add(t.pair);
    });
    return Array.from(set).sort();
  }, [modeScopedTrades]);

  const availableTags = useMemo(() => {
    const set = new Set<string>(DEFAULT_TAGS);
    modeScopedTrades.forEach((t) => {
      t.tags?.forEach((tag) => {
        if (tag.trim()) set.add(tag.trim());
      });
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [modeScopedTrades]);

  const modeScopedDailyNotes = useMemo(() => {
    if (settings.activeMode === 'rr') {
      return dailyNotes.filter((n) => (n.mode ?? 'rr') === 'rr');
    }
    if (settings.activeAccountId === ALL_LIVE_ACCOUNTS_ID) {
      return dailyNotes.filter((n) => n.mode === 'live_account');
    }
    if (!settings.activeAccountId) return [];
    return dailyNotes.filter(
      (n) =>
        n.mode === 'live_account' && n.accountId === settings.activeAccountId,
    );
  }, [dailyNotes, settings.activeMode, settings.activeAccountId]);

  const editingTradeSlotStatuses = useMemo(() => {
    const map: Partial<Record<AttachmentSlot, TradeAttachment['uploadStatus']>> =
      {};
    if (!editingTrade?.uuid) return map;
    activeAttachments.forEach((att) => {
      if (!att.deletedAt && att.tradeUuid === editingTrade.uuid) {
        map[att.slot] = att.uploadStatus;
      }
    });
    return map;
  }, [activeAttachments, editingTrade]);

  // Secondary dashboard filters (independent of mode/account switcher & guardrails)
  const reportTrades = useMemo(
    () => applySecondaryFilters(modeScopedTrades, filters),
    [modeScopedTrades, filters],
  );

  const filteredTrades = useMemo(
    () => applyDatePresetFilter(reportTrades, filters),
    [reportTrades, filters],
  );

  const allFilteredTrades = useMemo(
    () =>
      applyDatePresetFilter(
        applySecondaryFilters(hydratedTrades, filters),
        filters,
      ),
    [hydratedTrades, filters],
  );

  const playbookCount = useMemo(
    () =>
      filteredTrades.filter(
        (t) =>
          Boolean(t.m15Chart.trim()) ||
          t.m1Charts.some((c) => Boolean(c.trim())),
      ).length,
    [filteredTrades],
  );

  const secondaryFilterCount = useMemo(() => {
    const checks = [
      filters.pair !== 'All',
      filters.direction !== 'All',
      filters.session !== 'All',
      filters.setup !== 'All',
      filters.grade !== 'All',
      filters.status !== 'All',
      filters.reached3R !== 'All',
      filters.followedRules !== 'All',
      filters.marketCondition !== 'All',
      filters.htfBias !== 'All',
      filters.tag !== 'All',
      filters.datePreset === 'Custom' &&
        (Boolean(filters.dateFrom) || Boolean(filters.dateTo)),
    ];
    return checks.filter(Boolean).length;
  }, [filters]);

  const activeFilterSummary = useMemo(() => {
    const parts: string[] = [];
    if (filters.pair !== 'All') parts.push(`Pair: ${filters.pair}`);
    if (filters.direction !== 'All') parts.push(filters.direction);
    if (filters.session !== 'All') parts.push(filters.session);
    if (filters.setup !== 'All') parts.push(filters.setup);
    if (filters.grade !== 'All') parts.push(`Grade ${filters.grade}`);
    if (filters.status !== 'All') parts.push(filters.status);
    if (filters.reached3R !== 'All') parts.push(`Partial: ${filters.reached3R}`);
    if (filters.followedRules !== 'All') parts.push(`Rules: ${filters.followedRules}`);
    if (filters.marketCondition !== 'All') parts.push(filters.marketCondition);
    if (filters.htfBias !== 'All') parts.push(`Bias: ${filters.htfBias}`);
    if (filters.tag !== 'All') parts.push(`#${filters.tag}`);
    return parts.join(', ');
  }, [filters]);

  const onJournalMutated = async (
    syncDelayMs = 650,
    opts?: { awaitAutoSave?: boolean },
  ) => {
    if (isVerifyingUserScope) return;
    const modTs = markJournalModified();
    setBackupTimestamps((prev) => ({ ...prev, lastModifiedAt: modTs }));
    setSkippedLeaveThisSession(false);
    scheduleCloudSync(syncDelayMs);

    const handle = linkedFileHandleRef.current;
    const scopeEpoch = backupScopeEpochRef.current;
    if (handle) {
      autoSaveQueueRef.current = autoSaveQueueRef.current
        .then(async () => {
          if (
            backupScopeEpochRef.current !== scopeEpoch ||
            linkedFileHandleRef.current !== handle
          ) {
            return;
          }
          const snapshotTs = Date.now();
          const [latestTrades, latestNotes, latestAccounts, latestAttachments] =
            await Promise.all([
              db.trades.toArray(),
              db.scopedDailyNotes.toArray(),
              db.accounts.toArray(),
              db.attachments.toArray(),
            ]);
          if (
            backupScopeEpochRef.current !== scopeEpoch ||
            linkedFileHandleRef.current !== handle
          ) {
            return;
          }
          const activeTrades = latestTrades.filter((t) => !t.deletedAt);
          const hydrated = await hydrateTradesForBackup(
            activeTrades,
            latestAttachments,
          );
          if (
            backupScopeEpochRef.current !== scopeEpoch ||
            linkedFileHandleRef.current !== handle
          ) {
            return;
          }
          const writeRes = await writeBackupToHandle(
            handle,
            hydrated.trades,
            latestNotes.filter((n) => !n.deletedAt),
            latestAccounts.filter((a) => !a.deletedAt),
            settingsRef.current,
          );
          if (
            backupScopeEpochRef.current !== scopeEpoch ||
            linkedFileHandleRef.current !== handle
          ) {
            return;
          }
          if (writeRes.ok) {
            permissionToastShownRef.current = false;
            writeErrorToastShownRef.current = false;
            if (hydrated.missingR2Count === 0) {
              incompleteBackupToastShownRef.current = false;
              const savedTs = markBackupSaved(snapshotTs);
              setBackupTimestamps((prev) => ({
                ...prev,
                lastBackupAt: savedTs,
              }));
            } else if (!incompleteBackupToastShownRef.current) {
              incompleteBackupToastShownRef.current = true;
              showToast(
                `Trade data auto-saved, but ${hydrated.missingR2Count} cloud screenshot${hydrated.missingR2Count === 1 ? '' : 's'} could not be embedded offline. Backup remains incomplete until saved online.`,
                { durationMs: 6000, preserveUndo: true },
              );
            }
          } else if (
            writeRes.permissionNeeded &&
            !permissionToastShownRef.current
          ) {
            permissionToastShownRef.current = true;
            showToast(
              'Auto-save file needs permission again — click Auto/Synced in sidebar to re-authorize.',
              { durationMs: 5000, preserveUndo: true },
            );
          } else if (
            !writeRes.permissionNeeded &&
            !writeErrorToastShownRef.current
          ) {
            writeErrorToastShownRef.current = true;
            showToast(
              `Auto-save to ${handle.name} failed — export a manual backup or re-link the file.`,
              { durationMs: 6000, preserveUndo: true },
            );
          }
        })
        .catch(() => {
          // Keep queue clean on transient FS error
        });
      if (opts?.awaitAutoSave !== false) {
        await autoSaveQueueRef.current;
      }
    }
  };

  const handleLinkAutoSaveFile = async () => {
    if (isVerifyingUserScope) {
      showToast('Verifying account workspace...');
      return;
    }
    const pickerStartEpoch = backupScopeEpochRef.current;
    const pickerExpectedUserId = userId;
    try {
      const handle = await pickAutoBackupFile();
      if (backupScopeEpochRef.current !== pickerStartEpoch) {
        return;
      }
      if (!handle) {
        showToast('Auto-save file selection cancelled.');
        return;
      }
      backupScopeEpochRef.current += 1;
      const linkEpoch = backupScopeEpochRef.current;
      const linkScopeEpoch = getLocalScopeEpoch();
      let persistedHandle = false;
      await runWithLocalDbSyncLock(async () => {
        if (
          backupScopeEpochRef.current !== linkEpoch ||
          getLocalScopeEpoch() !== linkScopeEpoch ||
          !(await isLocalDbUserScopeMatching(pickerExpectedUserId))
        ) {
          return;
        }
        await savePersistedBackupFileHandle(handle);
        persistedHandle = true;
      });
      if (
        !persistedHandle ||
        backupScopeEpochRef.current !== linkEpoch ||
        getLocalScopeEpoch() !== linkScopeEpoch
      ) {
        await runWithLocalDbSyncLock(async () => {
          if (
            getLocalScopeEpoch() === linkScopeEpoch &&
            (await isLocalDbUserScopeMatching(pickerExpectedUserId))
          ) {
            await savePersistedBackupFileHandle(null);
          }
        });
        return;
      }
      linkedFileHandleRef.current = handle;
      setLinkedFileHandle(handle);

      const writeTask = autoSaveQueueRef.current.then(async () => {
        if (
          backupScopeEpochRef.current !== linkEpoch ||
          linkedFileHandleRef.current !== handle
        ) {
          return;
        }
        const snapshotTs = Date.now();
        const [latestTrades, latestNotes, latestAccounts, latestAttachments] =
          await Promise.all([
            db.trades.toArray(),
            db.scopedDailyNotes.toArray(),
            db.accounts.toArray(),
            db.attachments.toArray(),
          ]);
        if (
          backupScopeEpochRef.current !== linkEpoch ||
          linkedFileHandleRef.current !== handle
        ) {
          return;
        }
        const activeTrades = latestTrades.filter((t) => !t.deletedAt);
        const hydrated = await hydrateTradesForBackup(
          activeTrades,
          latestAttachments,
        );
        if (
          backupScopeEpochRef.current !== linkEpoch ||
          linkedFileHandleRef.current !== handle
        ) {
          return;
        }
        const writeRes = await writeBackupToHandle(
          handle,
          hydrated.trades,
          latestNotes.filter((n) => !n.deletedAt),
          latestAccounts.filter((a) => !a.deletedAt),
          settingsRef.current,
        );
        if (
          backupScopeEpochRef.current !== linkEpoch ||
          linkedFileHandleRef.current !== handle
        ) {
          return;
        }
        if (writeRes.ok) {
          permissionToastShownRef.current = false;
          writeErrorToastShownRef.current = false;
          if (hydrated.missingR2Count === 0) {
            incompleteBackupToastShownRef.current = false;
            const savedTs = markBackupSaved(snapshotTs);
            setBackupTimestamps((prev) => ({ ...prev, lastBackupAt: savedTs }));
            setLeaveBackupModalOpen(false);
            showToast(`Auto-save linked to ${handle.name}.`);
          } else {
            showToast(
              `Linked ${handle.name}, but ${hydrated.missingR2Count} cloud screenshot${hydrated.missingR2Count === 1 ? '' : 's'} could not be embedded offline. Backup is not yet marked complete.`,
              { durationMs: 6000 },
            );
          }
        } else {
          linkedFileHandleRef.current = null;
          setLinkedFileHandle(null);
          await runWithLocalDbSyncLock(async () => {
            if (
              backupScopeEpochRef.current === linkEpoch &&
              getLocalScopeEpoch() === linkScopeEpoch &&
              (await isLocalDbUserScopeMatching(pickerExpectedUserId))
            ) {
              await savePersistedBackupFileHandle(null);
            }
          });
          showToast(`Could not write to ${handle.name}. Check write permission.`);
        }
      });
      autoSaveQueueRef.current = writeTask.catch(() => undefined);
      await writeTask;
    } catch (err) {
      showToast(
        err instanceof Error
          ? err.message
          : 'Failed to link local auto-save file.',
      );
    }
  };

  const handleExportJson = async () => {
    if (isVerifyingUserScope) {
      showToast('Verifying account workspace...');
      return;
    }
    const exportEpoch = backupScopeEpochRef.current;
    const snapshotTs = Date.now();
    try {
      const hydrated = await hydrateTradesForBackup(trades, activeAttachments);
      if (backupScopeEpochRef.current !== exportEpoch) return;
      exportTradesToJson(hydrated.trades, dailyNotes, accounts, settings);
      if (hydrated.missingR2Count > 0) {
        showToast(
          `Exported ${trades.length} trades, but ${hydrated.missingR2Count} cloud screenshot${hydrated.missingR2Count === 1 ? '' : 's'} could not be embedded offline. Backup was NOT marked complete — re-export while online.`,
          { durationMs: 6500 },
        );
        return;
      }
      incompleteBackupToastShownRef.current = false;
      const savedTs = markBackupSaved(snapshotTs);
      setBackupTimestamps((prev) => ({ ...prev, lastBackupAt: savedTs }));
      setLeaveBackupModalOpen(false);
      showToast(
        hydrated.embeddedCount > 0
          ? `Exported ${trades.length} trades with ${hydrated.embeddedCount} embedded chart${hydrated.embeddedCount === 1 ? '' : 's'} to JSON.`
          : `Exported ${trades.length} trades across all modes to JSON.`,
      );
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Failed to export JSON backup.',
      );
    }
  };

  const handleExportCsv = () => {
    if (isVerifyingUserScope) {
      showToast('Verifying account workspace...');
      return;
    }
    exportTradesToCsv(filteredTrades, settings, accountNameById);
    showToast(`Exported ${filteredTrades.length} trades to CSV.`);
  };

  // Mode & Account Switching (never modifies, moves, or deletes trades)
  const handleModeChange = (nextMode: OperatingMode) => {
    if (isVerifyingUserScope) {
      showToast('Verifying account workspace...');
      return;
    }
    const firstActiveAcc = accounts.find((a) => !a.isArchived)?.id ?? null;
    const prevSettings = settingsRef.current;
    const next: UserSettings = {
      ...prevSettings,
      activeMode: nextMode,
      activeAccountId:
        nextMode === 'live_account'
          ? prevSettings.activeAccountId ?? firstActiveAcc
          : prevSettings.activeAccountId,
      updatedAt: nextMonotonicIsoTimestamp(prevSettings.updatedAt),
    };
    settingsRef.current = next;
    saveSettings(next);
    setSettings(next);
    scheduleCloudSync();
  };

  const handleAccountChange = (accountId: string) => {
    if (isVerifyingUserScope) {
      showToast('Verifying account workspace...');
      return;
    }
    const next: UserSettings = {
      ...settingsRef.current,
      activeMode: 'live_account',
      activeAccountId: accountId || null,
      updatedAt: nextMonotonicIsoTimestamp(settingsRef.current.updatedAt),
    };
    settingsRef.current = next;
    saveSettings(next);
    setSettings(next);
    scheduleCloudSync();
  };

  const isMutationScopeActive = async (
    startScopeEpoch: number,
    expectedUserId: string | null,
  ): Promise<boolean> =>
    getLocalScopeEpoch() === startScopeEpoch &&
    (await isLocalDbUserScopeMatching(expectedUserId));

  // Live Account CRUD
  const handleCreateAccount = async (
    name: string,
    description: string,
  ): Promise<string> => {
    if (isVerifyingUserScope) {
      throw new Error('Verifying account workspace...');
    }
    const startScopeEpoch = getLocalScopeEpoch();
    const startExpectedUserId = userId;
    const nowIso = new Date().toISOString();
    const cleanName = clampText(name.trim() || 'Live Account', DB_MAX_ACCOUNT_NAME_LEN);
    const cleanDesc = clampText(description.trim(), DB_MAX_ACCOUNT_DESC_LEN);
    let accId = '';
    await runWithLocalDbSyncLock(async () => {
      await db.transaction('rw', db.accounts, db.appMeta, async () => {
        if (!(await isMutationScopeActive(startScopeEpoch, startExpectedUserId))) {
          return;
        }
        const acc: TradingAccount = {
          id: generateUuid(),
          name: cleanName,
          description: cleanDesc,
          isArchived: false,
          archivedAt: null,
          createdAt: nowIso,
          updatedAt: nowIso,
          deletedAt: null,
          syncStatus: 'pending',
        };
        pendingAccountIdRef.current = acc.id;
        await db.accounts.put(acc);
        accId = acc.id;
      });
    });
    if (!accId || getLocalScopeEpoch() !== startScopeEpoch) return '';
    await onJournalMutated();
    if (getLocalScopeEpoch() !== startScopeEpoch) return '';
    showToast(`Created live account "${cleanName}".`);
    return accId;
  };

  const handleUpdateAccount = async (
    id: string,
    updates: { name: string; description: string },
  ) => {
    if (isVerifyingUserScope) {
      throw new Error('Verifying account workspace...');
    }
    const startScopeEpoch = getLocalScopeEpoch();
    const startExpectedUserId = userId;
    let updatedName = '';
    await runWithLocalDbSyncLock(async () => {
      await db.transaction('rw', db.accounts, db.appMeta, async () => {
        if (!(await isMutationScopeActive(startScopeEpoch, startExpectedUserId))) {
          return;
        }
        const existing = await db.accounts.get(id);
        if (!existing) return;
        const cleanName = clampText(
          updates.name.trim() || existing.name,
          DB_MAX_ACCOUNT_NAME_LEN,
        );
        const cleanDesc = clampText(
          updates.description.trim(),
          DB_MAX_ACCOUNT_DESC_LEN,
        );
        await db.accounts.put({
          ...existing,
          name: cleanName,
          description: cleanDesc,
          updatedAt: nextMonotonicIsoTimestamp(existing.updatedAt),
          syncStatus: 'pending',
        });
        updatedName = cleanName;
      });
    });
    if (!updatedName || getLocalScopeEpoch() !== startScopeEpoch) return;
    await onJournalMutated();
    if (getLocalScopeEpoch() !== startScopeEpoch) return;
    showToast(`Updated account "${updatedName}".`);
  };

  const handleToggleArchiveAccount = async (id: string, archive: boolean) => {
    if (isVerifyingUserScope) {
      throw new Error('Verifying account workspace...');
    }
    const startScopeEpoch = getLocalScopeEpoch();
    const startExpectedUserId = userId;
    let toggledName = '';
    let nextActiveSelection: { nextActive: string | null; nowIso: string } | null =
      null;
    await runWithLocalDbSyncLock(async () => {
      await db.transaction('rw', db.accounts, db.appMeta, async () => {
        if (!(await isMutationScopeActive(startScopeEpoch, startExpectedUserId))) {
          return;
        }
        const existing = await db.accounts.get(id);
        if (!existing) return;
        const nowIso = nextMonotonicIsoTimestamp(
          existing.updatedAt,
          settingsRef.current.updatedAt,
        );
        await db.accounts.put({
          ...existing,
          isArchived: archive,
          archivedAt: archive ? nowIso : null,
          updatedAt: nowIso,
          syncStatus: 'pending',
        });
        toggledName = existing.name;
        if (archive && settingsRef.current.activeAccountId === id) {
          const freshAccs = await db.accounts.toArray();
          const nextActive =
            freshAccs.find((a) => !a.deletedAt && a.id !== id && !a.isArchived)
              ?.id ?? null;
          nextActiveSelection = { nextActive, nowIso };
        }
      });
    });
    if (!toggledName || getLocalScopeEpoch() !== startScopeEpoch) return;
    if (nextActiveSelection) {
      const sel = nextActiveSelection as {
        nextActive: string | null;
        nowIso: string;
      };
      const next: UserSettings = {
        ...settingsRef.current,
        activeAccountId: sel.nextActive,
        updatedAt: sel.nowIso,
      };
      settingsRef.current = next;
      saveSettings(next);
      setSettings(next);
    }
    await onJournalMutated();
    if (getLocalScopeEpoch() !== startScopeEpoch) return;
    showToast(
      archive
        ? `Archived account "${toggledName}".`
        : `Restored account "${toggledName}".`,
    );
  };

  const restoreSoftDeletedAccount = async (
    accountId: string,
    tradeIds: number[],
    tradeUuids: string[],
    noteKeys: string[],
    deletedAtStamp: string,
    prevActiveAccountId: string | null,
    prevActiveMode: OperatingMode = 'live_account',
    expectedUserId: string | null = userId,
  ) => {
    const startScopeEpoch = getLocalScopeEpoch();
    let restoredAccount = false;
    let scopeMatched = false;
    try {
      await runWithLocalDbSyncLock(async () => {
        if (!(await isMutationScopeActive(startScopeEpoch, expectedUserId))) {
          return;
        }
        await db.transaction(
          'rw',
          db.accounts,
          db.trades,
          db.attachments,
          db.scopedDailyNotes,
          db.appMeta,
          async () => {
            if (!(await isMutationScopeActive(startScopeEpoch, expectedUserId))) {
              return;
            }
            scopeMatched = true;
            const acc = await db.accounts.get(accountId);
            if (acc) {
              restoredAccount = true;
              await db.accounts.put({
                ...acc,
                deletedAt: null,
                updatedAt: nextMonotonicIsoTimestamp(
                  acc.updatedAt,
                  deletedAtStamp,
                ),
                syncStatus: 'pending',
              });
            }
            for (const id of tradeIds) {
              const current = await db.trades.get(id);
              if (current) {
                await db.trades.update(id, {
                  deletedAt: null,
                  updatedAt: nextMonotonicIsoTimestamp(
                    current.updatedAt,
                    deletedAtStamp,
                  ),
                  version: (current.version ?? 1) + 1,
                  syncStatus: 'pending',
                });
              }
            }
            for (const uuid of tradeUuids) {
              const atts = await db.attachments
                .where('tradeUuid')
                .equals(uuid)
                .toArray();
              for (const att of atts) {
                if (att.deletedAt === deletedAtStamp) {
                  await db.attachments.update(att.id, {
                    deletedAt: null,
                    updatedAt: nextMonotonicIsoTimestamp(
                      att.updatedAt,
                      deletedAtStamp,
                    ),
                    uploadStatus: 'pending',
                  });
                }
              }
            }
            for (const key of noteKeys) {
              const note = await db.scopedDailyNotes.get(key);
              if (note && note.deletedAt === deletedAtStamp) {
                await db.scopedDailyNotes.put({
                  ...note,
                  deletedAt: null,
                  updatedAt: nextMonotonicIsoTimestamp(
                    note.updatedAt,
                    deletedAtStamp,
                  ),
                  syncStatus: 'pending',
                });
              }
            }
          },
        );
      });
      if (!scopeMatched || getLocalScopeEpoch() !== startScopeEpoch) return;
      if (!restoredAccount) {
        showToast('Live account could not be restored (already purged).');
        return;
      }
      clearDeleteGuard();
      if (
        prevActiveMode === 'live_account' &&
        settingsRef.current.activeMode === 'live_account'
      ) {
        if (prevActiveAccountId === accountId) {
          pendingAccountIdRef.current = accountId;
          handleAccountChange(accountId);
        } else if (
          prevActiveAccountId === ALL_LIVE_ACCOUNTS_ID &&
          !settingsRef.current.activeAccountId
        ) {
          pendingAccountIdRef.current = ALL_LIVE_ACCOUNTS_ID;
          handleAccountChange(ALL_LIVE_ACCOUNTS_ID);
        }
      }
      await onJournalMutated();
      if (getLocalScopeEpoch() !== startScopeEpoch) return;
      showToast('Live account restored.');
    } catch (err) {
      if (getLocalScopeEpoch() === startScopeEpoch) {
        showToast(
          err instanceof Error ? err.message : 'Failed to restore live account.',
        );
      }
    }
  };

  const handleDeleteAccount = async (id: string) => {
    if (isVerifyingUserScope) {
      throw new Error('Verifying account workspace...');
    }
    const startScopeEpoch = getLocalScopeEpoch();
    const startExpectedUserId = userId;
    const prevActiveAccountId = settingsRef.current.activeAccountId;
    const prevActiveMode = settingsRef.current.activeMode;
    const deletedTradeIds: number[] = [];
    const deletedTradeUuids: string[] = [];
    const deletedNoteKeys: string[] = [];
    let deleteStamp = nextMonotonicIsoTimestamp();

    const deleteGuardToken = armDeleteGuard(6500);
    let fallbackAccountId: string | null = null;
    let deletedInScope = false;
    try {
      await runWithLocalDbSyncLock(async () => {
        if (!(await isMutationScopeActive(startScopeEpoch, startExpectedUserId))) {
          return;
        }
        await db.transaction(
          'rw',
          db.accounts,
          db.trades,
          db.attachments,
          db.scopedDailyNotes,
          db.appMeta,
          async () => {
            if (!(await isMutationScopeActive(startScopeEpoch, startExpectedUserId))) {
              return;
            }
            deletedInScope = true;
            const existing = await db.accounts.get(id);
            const assoc = await db.trades
              .where('accountId')
              .equals(id)
              .toArray();
            const notes = await db.scopedDailyNotes.toArray();
            const prevTimestamps: Array<string | null | undefined> = [
              existing?.updatedAt,
              ...assoc.map((t) => t.updatedAt),
              ...notes.map((n) => n.updatedAt),
            ];
            for (const t of assoc) {
              if (t.uuid) {
                const atts = await db.attachments
                  .where('tradeUuid')
                  .equals(t.uuid)
                  .toArray();
                atts.forEach((a) => prevTimestamps.push(a.updatedAt));
              }
            }
            deleteStamp = nextMonotonicIsoTimestamp(...prevTimestamps);
            const nowIso = deleteStamp;
            for (const t of assoc) {
              if (!t.deletedAt && t.id !== undefined) {
                deletedTradeIds.push(t.id);
                await db.trades.update(t.id, {
                  deletedAt: nowIso,
                  updatedAt: nowIso,
                  version: (t.version ?? 1) + 1,
                  syncStatus: 'pending',
                });
              }
              if (t.uuid) {
                deletedTradeUuids.push(t.uuid);
                const atts = await db.attachments
                  .where('tradeUuid')
                  .equals(t.uuid)
                  .toArray();
                for (const att of atts) {
                  if (!att.deletedAt) {
                    await db.attachments.update(att.id, {
                      deletedAt: nowIso,
                      updatedAt: nowIso,
                    });
                  }
                }
              }
            }
            for (const note of notes) {
              if (
                !note.deletedAt &&
                note.mode === 'live_account' &&
                note.accountId === id
              ) {
                deletedNoteKeys.push(note.key);
                await db.scopedDailyNotes.put({
                  ...note,
                  deletedAt: nowIso,
                  updatedAt: nowIso,
                  syncStatus: 'pending',
                });
              }
            }
            if (existing) {
              await db.accounts.put({
                ...existing,
                deletedAt: nowIso,
                updatedAt: nowIso,
                syncStatus: 'pending',
              });
            }
          },
        );
        if (
          deletedInScope &&
          getLocalScopeEpoch() === startScopeEpoch &&
          settingsRef.current.activeMode === 'live_account' &&
          settingsRef.current.activeAccountId === id
        ) {
          const freshAccs = await db.accounts.toArray();
          fallbackAccountId =
            freshAccs.find(
              (a) => !a.deletedAt && a.id !== id && !a.isArchived,
            )?.id ?? null;
        }
      });
    } catch (err) {
      clearDeleteGuard({ keepPendingTimer: true, token: deleteGuardToken });
      throw err;
    }
    const nowIso = deleteStamp;
    if (!deletedInScope || getLocalScopeEpoch() !== startScopeEpoch) {
      clearDeleteGuard({ keepPendingTimer: true, token: deleteGuardToken });
      return;
    }
    if (pendingAccountIdRef.current === id) {
      pendingAccountIdRef.current = null;
    }
    if (
      settingsRef.current.activeMode === 'live_account' &&
      settingsRef.current.activeAccountId === id
    ) {
      handleAccountChange(fallbackAccountId ?? '');
    }
    void onJournalMutated(6500, { awaitAutoSave: false });
    showToast('Live account removed.', {
      onUndo: () =>
        restoreSoftDeletedAccount(
          id,
          deletedTradeIds,
          deletedTradeUuids,
          deletedNoteKeys,
          nowIso,
          prevActiveAccountId,
          prevActiveMode,
          startExpectedUserId,
        ),
    });
  };

  // Trade CRUD
  const handleSaveTrade = async (
    tradeData: Omit<Trade, 'id'>,
    existingId?: number,
    options?: { guardrailOverride?: boolean },
  ) => {
    if (isVerifyingUserScope) {
      throw new Error('Verifying account workspace...');
    }
    const startScopeEpoch = getLocalScopeEpoch();
    const startExpectedUserId = userId;
    const resolvedMode = tradeData.mode ?? settingsRef.current.activeMode;
    const resolvedAccountId =
      resolvedMode === 'live_account' ? tradeData.accountId ?? null : null;
    if (existingId === undefined) {
      const breaches = evaluateCandidateTradeGuardrails(
        hydratedTradesRef.current,
        settingsRef.current,
        {
          mode: resolvedMode,
          accountId: resolvedAccountId,
          dateTime: tradeData.dateTime,
        },
        {
          activeMode: settingsRef.current.activeMode,
          activeAccountId: settingsRef.current.activeAccountId,
        },
      );
      if (breaches.length > 0 && !options?.guardrailOverride) {
        throw new Error(
          'Blocked by active risk guardrail. Acknowledge rule-break override to log.',
        );
      }
    }
    let saved = false;
    await runWithLocalDbSyncLock(async () => {
      if (!(await isMutationScopeActive(startScopeEpoch, startExpectedUserId))) {
        return;
      }
      const existing =
        existingId !== undefined ? await db.trades.get(existingId) : undefined;
      if (!(await isMutationScopeActive(startScopeEpoch, startExpectedUserId))) {
        return;
      }
      const nowIso = nextMonotonicIsoTimestamp(existing?.updatedAt);
      const tradeUuid = existing?.uuid ?? generateUuid();

      const baseTrade: Trade = {
        ...tradeData,
        id: existingId,
        uuid: tradeUuid,
        mode: resolvedMode,
        accountId: resolvedAccountId,
        version: (existing?.version ?? 0) + 1,
        updatedAt: nowIso,
        deletedAt: null,
        syncStatus: 'pending',
      };

      baseTrade.importFingerprint = computeTradeFingerprint(baseTrade);
      const existingAtts = await db.attachments
        .where('tradeUuid')
        .equals(tradeUuid)
        .toArray();
      if (!(await isMutationScopeActive(startScopeEpoch, startExpectedUserId))) {
        return;
      }
      const prepared = await computePreparedAttachmentsForTrade(
        baseTrade,
        existingAtts,
        signedUrls,
        {
          shouldCancel: () => getLocalScopeEpoch() !== startScopeEpoch,
        },
      );
      if (!(await isMutationScopeActive(startScopeEpoch, startExpectedUserId))) {
        return;
      }

      await db.transaction('rw', db.trades, db.attachments, db.appMeta, async () => {
        if (!(await isMutationScopeActive(startScopeEpoch, startExpectedUserId))) {
          return;
        }
        if (prepared.attachmentsToPut.length > 0) {
          await db.attachments.bulkPut(prepared.attachmentsToPut);
        }
        if (existingId !== undefined) {
          await db.trades.put({ ...prepared.trade, id: existingId });
        } else {
          await db.trades.add(prepared.trade);
        }
        saved = true;
      });
    });

    if (!saved || getLocalScopeEpoch() !== startScopeEpoch) return;
    showToast(existingId !== undefined ? 'Trade updated.' : 'Trade logged.');
    await onJournalMutated();
  };

  const handleDuplicateTrade = (trade: Trade) => {
    if (isVerifyingUserScope) {
      showToast('Verifying account workspace...');
      return;
    }
    const targetMode: OperatingMode =
      trade.mode === 'live_account' ? 'live_account' : 'rr';
    const activeAccounts = accounts.filter((a) => !a.isArchived && !a.deletedAt);
    if (targetMode === 'live_account' && activeAccounts.length === 0) {
      setAccountManagerOpen(true);
      showToast('Create or restore an active Live Account first to duplicate a Live trade.');
      return;
    }
    const nowLocal = new Date(
      Date.now() - new Date().getTimezoneOffset() * 60000,
    )
      .toISOString()
      .slice(0, 16);
    const draft: Trade = {
      ...trade,
      id: undefined,
      uuid: undefined,
      importFingerprint: undefined,
      dateTime: nowLocal,
      status: 'Running',
      actualGrowthR: 0,
      reached3R: false,
      closedRR: undefined,
      maeR: undefined,
      mfeR: undefined,
      m15Chart: '',
      m1Charts: [...EMPTY_M1_CHARTS] as M1ChartsTuple,
      notes: trade.notes,
    };
    const sourceAccountActive =
      targetMode === 'live_account' &&
      trade.accountId &&
      activeAccounts.some((a) => a.id === trade.accountId);
    const targetAccountId =
      targetMode === 'live_account'
        ? sourceAccountActive
          ? trade.accountId ?? null
          : activeAccounts[0]?.id ?? null
        : null;
    draft.accountId = targetAccountId;
    const breaches = evaluateCandidateTradeGuardrails(
      hydratedTradesRef.current,
      settingsRef.current,
      {
        mode: targetMode,
        accountId: targetAccountId,
        dateTime: nowLocal,
      },
      {
        activeMode: settingsRef.current.activeMode,
        activeAccountId: settingsRef.current.activeAccountId,
      },
    );
    if (breaches.length > 0) {
      setGuardrailLockState({ breaches, pendingDraft: draft });
      return;
    }
    setTradeModalGuardrailOverride(false);
    setEditingTrade(draft);
    setTradeModalOpen(true);
  };

  const restoreSoftDeletedTrades = async (
    tradeIds: number[],
    tradeUuids: string[],
    deletedAtStamp: string,
    extraDeletedNotes?: { keys: string[]; deletedAt: string },
    expectedUserId: string | null = userId,
  ) => {
    const startScopeEpoch = getLocalScopeEpoch();
    let restoredCount = 0;
    let restoredNotesCount = 0;
    let scopeMatched = false;
    try {
      await runWithLocalDbSyncLock(async () => {
        if (!(await isMutationScopeActive(startScopeEpoch, expectedUserId))) {
          return;
        }
        await db.transaction(
          'rw',
          db.trades,
          db.attachments,
          db.scopedDailyNotes,
          db.appMeta,
          async () => {
            if (!(await isMutationScopeActive(startScopeEpoch, expectedUserId))) {
              return;
            }
            scopeMatched = true;
            for (const id of tradeIds) {
              const current = await db.trades.get(id);
              if (current) {
                restoredCount += 1;
                await db.trades.update(id, {
                  deletedAt: null,
                  updatedAt: nextMonotonicIsoTimestamp(
                    current.updatedAt,
                    deletedAtStamp,
                  ),
                  version: (current.version ?? 1) + 1,
                  syncStatus: 'pending',
                });
              }
            }
            for (const uuid of tradeUuids) {
              const atts = await db.attachments
                .where('tradeUuid')
                .equals(uuid)
                .toArray();
              for (const att of atts) {
                if (att.deletedAt === deletedAtStamp) {
                  await db.attachments.update(att.id, {
                    deletedAt: null,
                    updatedAt: nextMonotonicIsoTimestamp(
                      att.updatedAt,
                      deletedAtStamp,
                    ),
                    uploadStatus: 'pending',
                  });
                }
              }
            }
            if (extraDeletedNotes && extraDeletedNotes.keys.length > 0) {
              for (const noteKey of extraDeletedNotes.keys) {
                const note = await db.scopedDailyNotes.get(noteKey);
                if (note && note.deletedAt === extraDeletedNotes.deletedAt) {
                  restoredNotesCount += 1;
                  await db.scopedDailyNotes.put({
                    ...note,
                    deletedAt: null,
                    updatedAt: nextMonotonicIsoTimestamp(
                      note.updatedAt,
                      extraDeletedNotes.deletedAt,
                    ),
                    syncStatus: 'pending',
                  });
                }
              }
            }
          },
        );
      });
      if (!scopeMatched || getLocalScopeEpoch() !== startScopeEpoch) return;
      if (restoredCount === 0 && restoredNotesCount === 0) {
        showToast('Trades could not be restored (already purged).');
        return;
      }
      clearDeleteGuard();
      await onJournalMutated();
      if (getLocalScopeEpoch() !== startScopeEpoch) return;
      showToast(
        restoredCount > 0
          ? `Restored ${restoredCount} trade${restoredCount === 1 ? '' : 's'}.`
          : `Restored ${restoredNotesCount} review note${restoredNotesCount === 1 ? '' : 's'}.`,
      );
    } catch (err) {
      if (getLocalScopeEpoch() === startScopeEpoch) {
        showToast(
          err instanceof Error ? err.message : 'Failed to restore trades.',
        );
      }
    }
  };

  const handleDeleteTrade = async (id: number) => {
    if (isVerifyingUserScope) {
      showToast('Verifying account workspace...');
      return;
    }
    const startScopeEpoch = getLocalScopeEpoch();
    const startExpectedUserId = userId;
    const deleteGuardToken = armDeleteGuard(6500);
    try {
      let nowIso = nextMonotonicIsoTimestamp();
      let softDeleted = false;
      let deletedUuid: string | undefined;
      let foundTrade = false;
      let deletedInScope = false;
      await runWithLocalDbSyncLock(async () => {
        if (!(await isMutationScopeActive(startScopeEpoch, startExpectedUserId))) {
          return;
        }
        await db.transaction('rw', db.trades, db.attachments, db.appMeta, async () => {
          if (!(await isMutationScopeActive(startScopeEpoch, startExpectedUserId))) {
            return;
          }
          deletedInScope = true;
          const existing = await db.trades.get(id);
          if (!existing) return;
          foundTrade = true;
          deletedUuid = existing.uuid;
          const existingAtts = existing.uuid
            ? await db.attachments
                .where('tradeUuid')
                .equals(existing.uuid)
                .toArray()
            : [];
          nowIso = nextMonotonicIsoTimestamp(
            existing.updatedAt,
            ...existingAtts.map((a) => a.updatedAt),
          );
          if (existing.uuid) {
            softDeleted = true;
            await db.trades.update(id, {
              deletedAt: nowIso,
              updatedAt: nowIso,
              version: (existing.version ?? 1) + 1,
              syncStatus: 'pending',
            });
            for (const att of existingAtts) {
              if (!att.deletedAt) {
                await db.attachments.update(att.id, {
                  deletedAt: nowIso,
                  updatedAt: nowIso,
                });
              }
            }
          } else {
            await db.trades.delete(id);
          }
        });
      });
      if (!deletedInScope || getLocalScopeEpoch() !== startScopeEpoch) {
        clearDeleteGuard({ keepPendingTimer: true, token: deleteGuardToken });
        return;
      }
      if (!foundTrade) {
        clearDeleteGuard({ keepPendingTimer: true, token: deleteGuardToken });
        return;
      }
      if (!softDeleted) {
        clearDeleteGuard({ keepPendingTimer: true, token: deleteGuardToken });
      }
      void onJournalMutated(6500, { awaitAutoSave: false });
      showToast('Trade deleted.', {
        onUndo:
          softDeleted && deletedUuid
            ? () =>
                restoreSoftDeletedTrades(
                  [id],
                  [deletedUuid!],
                  nowIso,
                  undefined,
                  startExpectedUserId,
                )
            : undefined,
      });
    } catch (err) {
      clearDeleteGuard({ keepPendingTimer: true, token: deleteGuardToken });
      if (getLocalScopeEpoch() === startScopeEpoch) {
        showToast(
          err instanceof Error ? err.message : 'Failed to delete trade.',
        );
      }
    }
  };

  const handleBulkDeleteTrades = async (
    ids: number[],
    customMessage?: string,
    notesToDelete?: DailyNote[],
  ): Promise<boolean> => {
    if (isVerifyingUserScope) {
      showToast('Verifying account workspace...');
      return false;
    }
    const startScopeEpoch = getLocalScopeEpoch();
    const startExpectedUserId = userId;
    try {
      let nowIso = nextMonotonicIsoTimestamp();
      const deletedIds: number[] = [];
      const deletedUuids: string[] = [];
      const softDeletedNoteKeys: string[] = [];
      let deletedInScope = false;
      const deleteGuardToken = armDeleteGuard(6500);
      try {
        await runWithLocalDbSyncLock(async () => {
          if (!(await isMutationScopeActive(startScopeEpoch, startExpectedUserId))) {
            return;
          }
          await db.transaction(
            'rw',
            db.trades,
            db.attachments,
            db.scopedDailyNotes,
            db.appMeta,
            async () => {
              if (!(await isMutationScopeActive(startScopeEpoch, startExpectedUserId))) {
                return;
              }
              deletedInScope = true;
              const prevTimestamps: Array<string | null | undefined> = [];
              const tradeSnapshots = new Map<number, Trade>();
              const freshNotes: DailyNote[] = [];
              for (const id of ids) {
                const existing = await db.trades.get(id);
                if (!existing) continue;
                tradeSnapshots.set(id, existing);
                prevTimestamps.push(existing.updatedAt);
                if (existing.uuid) {
                  const atts = await db.attachments
                    .where('tradeUuid')
                    .equals(existing.uuid)
                    .toArray();
                  atts.forEach((a) => prevTimestamps.push(a.updatedAt));
                }
              }
              if (notesToDelete && notesToDelete.length > 0) {
                for (const n of notesToDelete) {
                  const scopeKey =
                    n.key ?? buildDailyNoteScopeKey(n.mode, n.accountId, n.date);
                  const fresh = await db.scopedDailyNotes.get(scopeKey);
                  if (fresh && !fresh.deletedAt) {
                    freshNotes.push({ ...fresh, key: scopeKey });
                    prevTimestamps.push(fresh.updatedAt);
                  }
                }
              }
              nowIso = nextMonotonicIsoTimestamp(...prevTimestamps);
              for (const id of ids) {
                const existing = tradeSnapshots.get(id);
                if (!existing) continue;
                if (existing.uuid) {
                  deletedIds.push(id);
                  deletedUuids.push(existing.uuid);
                  await db.trades.update(id, {
                    deletedAt: nowIso,
                    updatedAt: nowIso,
                    version: (existing.version ?? 1) + 1,
                    syncStatus: 'pending',
                  });
                  const atts = await db.attachments
                    .where('tradeUuid')
                    .equals(existing.uuid)
                    .toArray();
                  for (const att of atts) {
                    if (!att.deletedAt) {
                      await db.attachments.update(att.id, {
                        deletedAt: nowIso,
                        updatedAt: nowIso,
                      });
                    }
                  }
                } else {
                  await db.trades.delete(id);
                }
              }
              for (const n of freshNotes) {
                const scopeKey = n.key!;
                if (n.uuid) {
                  softDeletedNoteKeys.push(scopeKey);
                  await db.scopedDailyNotes.put({
                    ...n,
                    key: scopeKey,
                    deletedAt: nowIso,
                    updatedAt: nowIso,
                    syncStatus: 'pending',
                  });
                } else {
                  await db.scopedDailyNotes.delete(scopeKey);
                }
              }
            },
          );
        });
      } catch (innerErr) {
        clearDeleteGuard({ keepPendingTimer: true, token: deleteGuardToken });
        throw innerErr;
      }
      if (!deletedInScope || getLocalScopeEpoch() !== startScopeEpoch) {
        clearDeleteGuard({ keepPendingTimer: true, token: deleteGuardToken });
        return false;
      }
      if (deletedIds.length === 0 && softDeletedNoteKeys.length === 0) {
        clearDeleteGuard({ keepPendingTimer: true, token: deleteGuardToken });
      }
      const extraDeletedNotes =
        softDeletedNoteKeys.length > 0
          ? { keys: softDeletedNoteKeys, deletedAt: nowIso }
          : undefined;
      void onJournalMutated(6500, { awaitAutoSave: false });
      showToast(
        customMessage ?? `Deleted ${ids.length} trade${ids.length === 1 ? '' : 's'}.`,
        {
          onUndo:
            deletedIds.length > 0 || extraDeletedNotes
              ? () =>
                  restoreSoftDeletedTrades(
                    deletedIds,
                    deletedUuids,
                    nowIso,
                    extraDeletedNotes,
                    startExpectedUserId,
                  )
              : undefined,
        },
      );
      return true;
    } catch (err) {
      if (getLocalScopeEpoch() === startScopeEpoch) {
        showToast(
          err instanceof Error ? err.message : 'Failed to delete selected trades.',
        );
      }
      return false;
    }
  };

  const handleBulkAddTag = async (
    ids: number[],
    tag: string,
  ): Promise<boolean> => {
    if (isVerifyingUserScope) {
      showToast('Verifying account workspace...');
      return false;
    }
    const startScopeEpoch = getLocalScopeEpoch();
    const startExpectedUserId = userId;
    const clean = clampText(tag.trim(), DB_MAX_TAG_LEN);
    if (!clean) return false;
    let taggedInScope = false;
    try {
      await runWithLocalDbSyncLock(async () => {
        if (!(await isMutationScopeActive(startScopeEpoch, startExpectedUserId))) {
          return;
        }
        await db.transaction('rw', db.trades, db.appMeta, async () => {
          if (!(await isMutationScopeActive(startScopeEpoch, startExpectedUserId))) {
            return;
          }
          taggedInScope = true;
          for (const id of ids) {
            const existing = await db.trades.get(id);
            if (!existing) continue;
            const nextTags = Array.from(
              new Set([...(existing.tags ?? []), clean]),
            ).slice(0, DB_MAX_TAGS_COUNT);
            await db.trades.update(id, {
              tags: nextTags,
              updatedAt: nextMonotonicIsoTimestamp(existing.updatedAt),
              version: (existing.version ?? 1) + 1,
              syncStatus: 'pending',
            });
          }
        });
      });
      if (!taggedInScope || getLocalScopeEpoch() !== startScopeEpoch) return false;
      await onJournalMutated();
      if (getLocalScopeEpoch() !== startScopeEpoch) return false;
      showToast(
        `Tagged ${ids.length} trade${ids.length === 1 ? '' : 's'} with "${clean}".`,
      );
      return true;
    } catch (err) {
      if (getLocalScopeEpoch() === startScopeEpoch) {
        showToast(
          err instanceof Error ? err.message : 'Failed to tag selected trades.',
        );
      }
      return false;
    }
  };

  const handleSaveDailyNote = async (note: DailyNote): Promise<boolean> => {
    if (isVerifyingUserScope) {
      showToast('Verifying account workspace...');
      return false;
    }
    const startScopeEpoch = getLocalScopeEpoch();
    const startExpectedUserId = userId;
    const curSettings = settingsRef.current;
    let noteMode: OperatingMode;
    let noteAccountId: string | null = null;
    if (note.mode === 'live_account' && note.accountId) {
      noteMode = 'live_account';
      noteAccountId = note.accountId;
    } else if (note.mode === 'rr') {
      noteMode = 'rr';
      noteAccountId = null;
    } else if (curSettings.activeMode === 'live_account') {
      if (
        !curSettings.activeAccountId ||
        curSettings.activeAccountId === ALL_LIVE_ACCOUNTS_ID
      ) {
        showToast('Select a specific Live Account to save this note.');
        return false;
      }
      noteMode = 'live_account';
      noteAccountId = curSettings.activeAccountId;
    } else {
      noteMode = 'rr';
      noteAccountId = null;
    }
    try {
      const cleanDate = clampText(note.date.trim(), DB_MAX_DATE_KEY_LEN);
      const cleanNote = clampText(note.note, DB_MAX_NOTE_LEN);
      const scopeKey = buildDailyNoteScopeKey(noteMode, noteAccountId, cleanDate);
      let wrote = false;
      await runWithLocalDbSyncLock(async () => {
        await db.transaction('rw', db.scopedDailyNotes, db.appMeta, async () => {
          if (!(await isMutationScopeActive(startScopeEpoch, startExpectedUserId))) {
            return;
          }
          const existing = await db.scopedDailyNotes.get(scopeKey);
          await db.scopedDailyNotes.put({
            ...note,
            date: cleanDate,
            note: cleanNote,
            key: scopeKey,
            uuid: existing?.uuid ?? generateUuid(),
            mode: noteMode,
            accountId: noteAccountId,
            updatedAt: nextMonotonicIsoTimestamp(
              existing?.updatedAt,
              note.updatedAt,
            ),
            deletedAt: null,
            syncStatus: 'pending',
          });
          wrote = true;
        });
      });
      if (!wrote || getLocalScopeEpoch() !== startScopeEpoch) return false;
      await onJournalMutated();
      if (getLocalScopeEpoch() !== startScopeEpoch) return false;
      showToast('Review note saved.');
      return true;
    } catch (err) {
      if (getLocalScopeEpoch() === startScopeEpoch) {
        showToast(
          err instanceof Error ? err.message : 'Failed to save review note.',
        );
      }
      return false;
    }
  };

  const handleDeleteDailyNote = async (
    date: string,
    explicitAccountId?: string | null,
  ): Promise<boolean> => {
    if (isVerifyingUserScope) {
      showToast('Verifying account workspace...');
      return false;
    }
    const startScopeEpoch = getLocalScopeEpoch();
    const startExpectedUserId = userId;
    const curSettings = settingsRef.current;
    let noteMode: OperatingMode;
    let noteAccountId: string | null = null;
    if (explicitAccountId) {
      noteMode = 'live_account';
      noteAccountId = explicitAccountId;
    } else if (curSettings.activeMode === 'live_account') {
      if (
        !curSettings.activeAccountId ||
        curSettings.activeAccountId === ALL_LIVE_ACCOUNTS_ID
      ) {
        showToast('Select a specific Live Account to delete this note.');
        return false;
      }
      noteMode = 'live_account';
      noteAccountId = curSettings.activeAccountId;
    } else {
      noteMode = 'rr';
      noteAccountId = null;
    }
    try {
      const scopeKey = buildDailyNoteScopeKey(noteMode, noteAccountId, date);
      let deleted = false;
      await runWithLocalDbSyncLock(async () => {
        await db.transaction('rw', db.scopedDailyNotes, db.appMeta, async () => {
          if (!(await isMutationScopeActive(startScopeEpoch, startExpectedUserId))) {
            return;
          }
          const existing = await db.scopedDailyNotes.get(scopeKey);
          if (!existing) return;
          if (existing.uuid) {
            const delStamp = nextMonotonicIsoTimestamp(existing.updatedAt);
            await db.scopedDailyNotes.put({
              ...existing,
              key: scopeKey,
              deletedAt: delStamp,
              updatedAt: delStamp,
              syncStatus: 'pending',
            });
          } else {
            await db.scopedDailyNotes.delete(scopeKey);
          }
          deleted = true;
        });
      });
      if (!deleted || getLocalScopeEpoch() !== startScopeEpoch) return false;
      await onJournalMutated();
      if (getLocalScopeEpoch() !== startScopeEpoch) return false;
      showToast('Review note deleted.');
      return true;
    } catch (err) {
      if (getLocalScopeEpoch() === startScopeEpoch) {
        showToast(
          err instanceof Error ? err.message : 'Failed to delete review note.',
        );
      }
      return false;
    }
  };

  const handleSaveSettings = (next: UserSettings) => {
    if (isVerifyingUserScope) {
      showToast('Verifying account workspace...');
      return;
    }
    const stamped = sanitizeUserSettings(
      {
        ...next,
        updatedAt: nextMonotonicIsoTimestamp(
          settingsRef.current.updatedAt,
          next.updatedAt,
        ),
      },
      settingsRef.current,
    );
    settingsRef.current = stamped;
    setSettings(stamped);
    saveSettings(stamped, { markExplicit: true });
    void onJournalMutated();
    showToast('Settings saved.');
  };

  const handleToggleTheme = () => {
    if (isVerifyingUserScope) {
      showToast('Verifying account workspace...');
      return;
    }
    const order = ['obsidian', 'midnight', 'light'] as const;
    const current = settingsRef.current;
    const nextTheme = order[(order.indexOf(current.theme) + 1) % order.length];
    const next: UserSettings = {
      ...current,
      theme: nextTheme,
      updatedAt: nextMonotonicIsoTimestamp(current.updatedAt),
    };
    settingsRef.current = next;
    saveSettings(next);
    setSettings(next);
    void onJournalMutated();
    showToast(
      `Theme switched to ${nextTheme === 'obsidian' ? 'Obsidian Dark' : nextTheme === 'midnight' ? 'Midnight Slate' : 'Clean Light'}.`,
    );
  };

  const hasDemoTrades = useMemo(
    () => trades.some((t) => (t.tags ?? []).includes(DEMO_TAG)),
    [trades],
  );

  const handleLoadSampleData = async () => {
    if (isVerifyingUserScope) {
      showToast('Verifying account workspace...');
      return;
    }
    if (sampleDataBusyRef.current) return;
    if (hasDemoTrades) {
      showToast('Sample dataset is already loaded.');
      return;
    }
    sampleDataBusyRef.current = true;
    const startScopeEpoch = getLocalScopeEpoch();
    const startExpectedUserId = userId;
    const startBackupEpoch = backupScopeEpochRef.current;
    const isCancelled = () =>
      getLocalScopeEpoch() !== startScopeEpoch ||
      backupScopeEpochRef.current !== startBackupEpoch;
    try {
      const sample = buildSampleDataset();
      const nowIso = new Date().toISOString();
      const preparedTrades: Trade[] = [];
      const preparedAtts: TradeAttachment[] = [];
      for (const t of sample.trades) {
        if (isCancelled()) return;
        const candidate: Trade = {
          ...t,
          uuid: generateUuid(),
          mode: 'rr',
          accountId: null,
          version: 1,
          updatedAt: nowIso,
          deletedAt: null,
          syncStatus: 'pending',
        };
        candidate.importFingerprint = computeTradeFingerprint(candidate);
        const prepared = await computePreparedAttachmentsForTrade(
          candidate,
          [],
          undefined,
          { shouldCancel: isCancelled },
        );
        if (isCancelled()) return;
        preparedTrades.push(prepared.trade);
        preparedAtts.push(...prepared.attachmentsToPut);
      }
      if (isCancelled()) return;
      const preparedNotes = sample.dailyNotes.map((n) => ({
        ...n,
        key: buildDailyNoteScopeKey('rr', null, n.date),
        uuid: generateUuid(),
        mode: 'rr' as const,
        accountId: null,
        deletedAt: null,
        syncStatus: 'pending' as const,
      }));

      let loadedSample = false;
      await runWithLocalDbSyncLock(async () => {
        if (!(await isMutationScopeActive(startScopeEpoch, startExpectedUserId)) || isCancelled()) {
          return;
        }
        await db.transaction(
          'rw',
          db.trades,
          db.attachments,
          db.scopedDailyNotes,
          db.appMeta,
          async () => {
            if (
              !(await isMutationScopeActive(startScopeEpoch, startExpectedUserId)) ||
              isCancelled()
            ) {
              return;
            }
            await db.trades.bulkAdd(preparedTrades);
            if (preparedAtts.length > 0) {
              await db.attachments.bulkPut(preparedAtts);
            }
            for (const n of preparedNotes) {
              const existing = await db.scopedDailyNotes.get(n.key);
              if (!existing) {
                await db.scopedDailyNotes.put(n);
              } else if (existing.deletedAt) {
                await db.scopedDailyNotes.put({
                  ...n,
                  uuid: existing.uuid ?? n.uuid,
                  updatedAt: nextMonotonicIsoTimestamp(
                    existing.updatedAt,
                    n.updatedAt,
                  ),
                });
              }
            }
            loadedSample = true;
          },
        );
      });
      if (!loadedSample || isCancelled()) return;
      await onJournalMutated();
      if (isCancelled()) return;
      showToast(`Loaded ${preparedTrades.length} sample trades in R:R Mode.`);
    } catch (err) {
      if (!isCancelled()) {
        showToast(
          err instanceof Error ? err.message : 'Failed to load sample data.',
        );
      }
    } finally {
      sampleDataBusyRef.current = false;
    }
  };

  const handleClearSampleData = async () => {
    if (isVerifyingUserScope) {
      showToast('Verifying account workspace...');
      return;
    }
    if (sampleDataBusyRef.current) return;
    sampleDataBusyRef.current = true;
    const startScopeEpoch = getLocalScopeEpoch();
    const startExpectedUserId = userId;
    try {
      const [allDbTrades, allDbNotes] = await Promise.all([
        db.trades.toArray(),
        db.scopedDailyNotes.toArray(),
      ]);
      if (getLocalScopeEpoch() !== startScopeEpoch) return;

      const demoIds = allDbTrades
        .filter((t) => !t.deletedAt && (t.tags ?? []).includes(DEMO_TAG))
        .map((t) => t.id)
        .filter((id): id is number => id !== undefined);
      const demoNotes = allDbNotes.filter(
        (n) => !n.deletedAt && n.note.includes(DEMO_NOTE_MARKER),
      );
      if (demoIds.length === 0) {
        if (demoNotes.length > 0) {
          const nowIso = nextMonotonicIsoTimestamp(
            ...demoNotes.map((n) => n.updatedAt),
          );
          const softDeletedNoteKeys: string[] = [];
          const deleteGuardToken = armDeleteGuard(6500);
          let clearedInScope = false;
          try {
            await runWithLocalDbSyncLock(async () => {
              if (!(await isMutationScopeActive(startScopeEpoch, startExpectedUserId))) {
                return;
              }
              await db.transaction('rw', db.scopedDailyNotes, db.appMeta, async () => {
                if (!(await isMutationScopeActive(startScopeEpoch, startExpectedUserId))) {
                  return;
                }
                clearedInScope = true;
                for (const n of demoNotes) {
                  const scopeKey =
                    n.key ?? buildDailyNoteScopeKey(n.mode, n.accountId, n.date);
                  const fresh = await db.scopedDailyNotes.get(scopeKey);
                  if (!fresh || fresh.deletedAt) continue;
                  if (fresh.uuid) {
                    softDeletedNoteKeys.push(scopeKey);
                    await db.scopedDailyNotes.put({
                      ...fresh,
                      key: scopeKey,
                      deletedAt: nowIso,
                      updatedAt: nowIso,
                      syncStatus: 'pending',
                    });
                  } else {
                    await db.scopedDailyNotes.delete(scopeKey);
                  }
                }
              });
            });
            if (!clearedInScope || getLocalScopeEpoch() !== startScopeEpoch) {
              clearDeleteGuard({
                keepPendingTimer: true,
                token: deleteGuardToken,
              });
              return;
            }
            if (softDeletedNoteKeys.length === 0) {
              clearDeleteGuard({
                keepPendingTimer: true,
                token: deleteGuardToken,
              });
            }
            const extraDeletedNotes =
              softDeletedNoteKeys.length > 0
                ? { keys: softDeletedNoteKeys, deletedAt: nowIso }
                : undefined;
            void onJournalMutated(extraDeletedNotes ? 6500 : undefined, {
              awaitAutoSave: false,
            });
            showToast('Removed demo review notes.', {
              onUndo: extraDeletedNotes
                ? () =>
                    restoreSoftDeletedTrades(
                      [],
                      [],
                      nowIso,
                      extraDeletedNotes,
                      startExpectedUserId,
                    )
                : undefined,
            });
          } catch (err) {
            clearDeleteGuard({
              keepPendingTimer: true,
              token: deleteGuardToken,
            });
            if (getLocalScopeEpoch() === startScopeEpoch) {
              showToast(
                err instanceof Error
                  ? err.message
                  : 'Failed to remove demo review notes.',
              );
            }
          }
        }
        return;
      }
      await handleBulkDeleteTrades(
        demoIds,
        `Removed ${demoIds.length} demo trade${demoIds.length === 1 ? '' : 's'}.`,
        demoNotes,
      );
    } finally {
      sampleDataBusyRef.current = false;
    }
  };

  const orderedFilteredTrades = useMemo(
    () =>
      [...filteredTrades].sort((a, b) =>
        compareDateTimeStrings(b.dateTime, a.dateTime),
      ),
    [filteredTrades],
  );

  const drawerOrderedTrades = useMemo(() => {
    if (!drawerOrderIds || drawerOrderIds.length === 0) {
      return orderedFilteredTrades;
    }
    const byId = new Map<number, Trade>();
    filteredTrades.forEach((t) => {
      if (t.id !== undefined) byId.set(t.id, t);
    });
    const resolved: Trade[] = [];
    drawerOrderIds.forEach((id) => {
      const match = byId.get(id);
      if (match) resolved.push(match);
    });
    return resolved.length > 0 ? resolved : orderedFilteredTrades;
  }, [drawerOrderIds, filteredTrades, orderedFilteredTrades]);

  useEffect(() => {
    if (
      inspectedTradeId !== null &&
      !filteredTrades.some((t) => t.id === inspectedTradeId)
    ) {
      setInspectedTradeId(null);
      setDrawerOrderIds(null);
    }
  }, [inspectedTradeId, filteredTrades]);

  const inspectedIndex =
    inspectedTradeId !== null
      ? drawerOrderedTrades.findIndex((t) => t.id === inspectedTradeId)
      : -1;
  const inspectedTrade =
    inspectedIndex >= 0 ? drawerOrderedTrades[inspectedIndex] : null;

  const resolvedEditingTrade = useMemo(() => {
    if (!editingTrade) return null;
    if (editingTrade.id !== undefined) {
      return (
        hydratedTrades.find((t) => t.id === editingTrade.id) ?? editingTrade
      );
    }
    return editingTrade;
  }, [editingTrade, hydratedTrades]);

  const handleSelectCalendarDay = (dayStr: string) => {
    setFilters((prev) => ({
      ...prev,
      datePreset: 'Custom',
      dateFrom: dayStr,
      dateTo: dayStr,
    }));
    setActiveTab('database');
  };

  return (
    <>
      <SidebarShell
        activeTab={activeTab}
        brandName={settings.brandName}
        brandSubtitle={settings.brandSubtitle}
        theme={settings.theme}
        activeMode={settings.activeMode}
        activeAccountId={settings.activeAccountId}
        accounts={accounts}
        scopeLabel={scopeLabel}
        userEmail={userEmail}
        syncInfo={syncInfo}
        filters={filters}
        secondaryFilterCount={secondaryFilterCount}
        filtersOpen={filtersOpen}
        reportOpen={reportOpen}
        tradeCount={filteredTrades.length}
        playbookCount={playbookCount}
        needsBackup={needsBackup}
        lastBackupAt={backupTimestamps.lastBackupAt}
        autoSaveFileName={linkedFileHandle?.name ?? null}
        fileSyncSupported={isFileSystemSyncSupported()}
        filterPopoverContent={
          <FilterBar
            open={filtersOpen}
            filters={filters}
            availablePairs={availablePairs}
            availableTags={availableTags}
            settings={settings}
            onChange={setFilters}
            onReset={() => setFilters(INITIAL_FILTERS)}
          />
        }
        bannerContent={
          <>
            {isVerifyingUserScope && syncInfo.state === 'error' && syncInfo.lastError && (
              <div
                role="alert"
                className="no-print border-b border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs text-rose-200 sm:px-6"
              >
                <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-2">
                  <span>Workspace isolation error: {syncInfo.lastError}</span>
                  <button
                    type="button"
                    onClick={() => void forceResetWorkspace()}
                    className="rounded-md border border-rose-500/40 bg-rose-500/20 px-2.5 py-1 text-[11px] font-semibold text-rose-200 hover:bg-rose-500/30"
                  >
                    Reset Local Cache &amp; Sign Out
                  </button>
                </div>
              </div>
            )}
            <GuardrailBanner
              trades={modeScopedTrades}
              settings={settings}
              scopeLabel={scopeLabel}
            />
          </>
        }
        onTabChange={setActiveTab}
        onModeChange={handleModeChange}
        onAccountChange={handleAccountChange}
        onOpenAccountManager={handleOpenAccountManager}
        onOpenAuth={() => setAuthModalOpen(true)}
        onLogTrade={handleOpenNewTrade}
        onToggleFilters={() => setFiltersOpen((v) => !v)}
        onFiltersChange={setFilters}
        onToggleTheme={handleToggleTheme}
        onOpenReport={() => setReportOpen(true)}
        onOpenImport={handleOpenImport}
        onExportCsv={handleExportCsv}
        onExportJson={() => void handleExportJson()}
        onLinkAutoSaveFile={() => void handleLinkAutoSaveFile()}
        onOpenSettings={handleOpenSettings}
        onOpenShortcuts={() => setShortcutsOpen(true)}
      >
        {activeTab === 'dashboard' && (
          <DashboardTab
            trades={filteredTrades}
            calendarTrades={
              filters.datePreset === 'This Month' ? reportTrades : filteredTrades
            }
            dailyNotes={modeScopedDailyNotes}
            settings={settings}
            activeMode={settings.activeMode}
            scopeLabel={scopeLabel}
            calendarScopeKey={`${settings.activeMode}:${settings.activeAccountId ?? ''}`}
            activeLiveAccountCount={accounts.filter((a) => !a.isArchived).length}
            isCombinedLiveView={isCombinedLiveView}
            accounts={accounts}
            accountNameById={accountNameById}
            onLogTrade={handleOpenNewTrade}
            onOpenAccountManager={handleOpenAccountManager}
            onLoadSampleData={async () => {
              try {
                await handleLoadSampleData();
              } catch (err) {
                showToast(
                  err instanceof Error
                    ? err.message
                    : 'Failed to load sample dataset.',
                );
              }
            }}
            onOpenImport={handleOpenImport}
            onInspectTrade={(trade) => {
              if (trade.id !== undefined) {
                setDrawerOrderIds(null);
                setInspectedTradeId(trade.id);
              } else {
                setEditingTrade(trade);
                setTradeModalOpen(true);
              }
            }}
            onViewAllTrades={() => setActiveTab('database')}
            onSaveNote={handleSaveDailyNote}
            onDeleteNote={handleDeleteDailyNote}
            onSelectDay={handleSelectCalendarDay}
          />
        )}

        {activeTab === 'database' && (
          <ErrorBoundary onReset={tradeDatabaseLazy.reset}>
            <Suspense
              fallback={
                <div className="rounded-2xl border border-slate-800 bg-[#0b1120] p-8 text-center text-xs text-slate-400">
                  Loading trade database...
                </div>
              }
            >
              <TradeDatabaseTab
                trades={filteredTrades}
                settings={settings}
                activeMode={settings.activeMode}
                availableTags={availableTags}
                hasDemoTrades={hasDemoTrades}
                hasActiveFilters={
                  secondaryFilterCount > 0 || filters.datePreset !== 'All'
                }
                isCombinedLiveView={isCombinedLiveView}
                accountNameById={accountNameById}
                searchInputRef={searchInputRef}
                autoFocusSearch={pendingSearchFocus}
                onAutoFocusHandled={() => setPendingSearchFocus(false)}
                onInspectTrade={(trade, orderedTrades) => {
                  if (trade.id !== undefined) {
                    if (orderedTrades && orderedTrades.length > 0) {
                      setDrawerOrderIds(
                        orderedTrades
                          .map((t) => t.id)
                          .filter((id): id is number => id !== undefined),
                      );
                    } else {
                      setDrawerOrderIds(null);
                    }
                    setInspectedTradeId(trade.id);
                  } else {
                    setEditingTrade(trade);
                    setTradeModalOpen(true);
                  }
                }}
                onEditTrade={(trade) => {
                  setEditingTrade(trade);
                  setTradeModalOpen(true);
                }}
                onDuplicateTrade={handleDuplicateTrade}
                onDeleteTrade={handleDeleteTrade}
                onBulkDelete={handleBulkDeleteTrades}
                onBulkAddTag={handleBulkAddTag}
                onResetFilters={() => setFilters(INITIAL_FILTERS)}
                onLogTrade={handleOpenNewTrade}
                onLoadSampleData={async () => {
                  try {
                    await handleLoadSampleData();
                  } catch (err) {
                    showToast(
                      err instanceof Error
                        ? err.message
                        : 'Failed to load sample dataset.',
                    );
                  }
                }}
                onClearSampleData={async () => {
                  try {
                    await handleClearSampleData();
                  } catch (err) {
                    showToast(
                      err instanceof Error
                        ? err.message
                        : 'Failed to clear sample dataset.',
                    );
                  }
                }}
                onOpenLightbox={safeOpenLightbox}
              />
            </Suspense>
          </ErrorBoundary>
        )}

        {activeTab === 'analytics' && (
          <ErrorBoundary onReset={analyticsLazy.reset}>
            <Suspense
              fallback={
                <div className="rounded-2xl border border-slate-800 bg-[#0b1120] p-8 text-center text-xs text-slate-400">
                  Loading analytics...
                </div>
              }
            >
              <AnalyticsTab
                trades={filteredTrades}
                allTrades={hydratedTrades}
                allFilteredTrades={allFilteredTrades}
                settings={settings}
                accounts={accounts}
                showCombinedLiveTable={isCombinedLiveView}
                scopeLabel={scopeLabel}
                onOpenReport={() => setReportOpen(true)}
              />
            </Suspense>
          </ErrorBoundary>
        )}

        {activeTab === 'playbook' && (
          <ErrorBoundary onReset={playbookLazy.reset}>
            <Suspense
              fallback={
                <div className="rounded-2xl border border-slate-800 bg-[#0b1120] p-8 text-center text-xs text-slate-400">
                  Loading playbook...
                </div>
              }
            >
              <PlaybookTab
                trades={filteredTrades}
                settings={settings}
                onSaveSettings={handleSaveSettings}
              />
            </Suspense>
          </ErrorBoundary>
        )}

        {activeTab === 'summary' && (
          <ErrorBoundary onReset={summaryLazy.reset}>
            <Suspense
              fallback={
                <div className="rounded-xl border border-[#222228] bg-[#101013] p-8 text-center text-xs text-slate-400">
                  Loading summary...
                </div>
              }
            >
              <SummaryTab
                trades={filteredTrades}
                settings={settings}
                scopeLabel={scopeLabel}
                onInspectTrade={(trade, orderedTrades) => {
                  if (trade.id !== undefined) {
                    if (orderedTrades && orderedTrades.length > 0) {
                      setDrawerOrderIds(
                        orderedTrades
                          .map((t) => t.id)
                          .filter((id): id is number => id !== undefined),
                      );
                    } else {
                      setDrawerOrderIds(null);
                    }
                    setInspectedTradeId(trade.id);
                  } else {
                    setEditingTrade(trade);
                    setTradeModalOpen(true);
                  }
                }}
              />
            </Suspense>
          </ErrorBoundary>
        )}
      </SidebarShell>

      {tradeModalOpen && (
        <ErrorBoundary
          modal
          onReset={tradeModalLazy.reset}
          onDismiss={() => {
            setTradeModalOpen(false);
            setTradeModalGuardrailOverride(false);
            setEditingTrade(null);
          }}
        >
          <Suspense fallback={null}>
            <TradeModal
              initialTrade={resolvedEditingTrade}
              slotStatuses={editingTradeSlotStatuses}
              lightboxOpen={lightboxState !== null}
              scopedTrades={modeScopedTrades}
              allTrades={hydratedTrades}
              guardrailOverrideConfirmed={tradeModalGuardrailOverride}
              settings={settings}
              activeMode={settings.activeMode}
              activeAccountId={settings.activeAccountId}
              accounts={accounts}
              onSave={handleSaveTrade}
              onClose={() => {
                setTradeModalOpen(false);
                setTradeModalGuardrailOverride(false);
                setEditingTrade(null);
              }}
              onOpenLightbox={safeOpenLightbox}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {guardrailLockState && (
        <GuardrailLockModal
          scopeLabel={scopeLabel}
          breaches={guardrailLockState.breaches}
          onClose={() => setGuardrailLockState(null)}
          onOverride={() => {
            const draft = guardrailLockState.pendingDraft;
            setGuardrailLockState(null);
            setTradeModalGuardrailOverride(true);
            setEditingTrade(draft ? { ...draft, followedRules: false } : null);
            setTradeModalOpen(true);
          }}
        />
      )}

      {inspectedTrade && (
        <ErrorBoundary
          modal
          onReset={tradeReviewLazy.reset}
          onDismiss={() => {
            setInspectedTradeId(null);
            setDrawerOrderIds(null);
          }}
        >
          <Suspense fallback={null}>
            <TradeReviewDrawer
              trade={inspectedTrade}
              settings={settings}
              isCombinedLiveView={isCombinedLiveView}
              accountNameById={accountNameById}
              hasPrev={inspectedIndex > 0}
              hasNext={
                inspectedIndex >= 0 &&
                inspectedIndex < drawerOrderedTrades.length - 1
              }
              lightboxOpen={lightboxState !== null}
              shortcutsOpen={shortcutsOpen}
              onPrev={() => {
                if (inspectedIndex > 0) {
                  const prev = drawerOrderedTrades[inspectedIndex - 1];
                  if (prev?.id !== undefined) setInspectedTradeId(prev.id);
                }
              }}
              onNext={() => {
                if (
                  inspectedIndex >= 0 &&
                  inspectedIndex < drawerOrderedTrades.length - 1
                ) {
                  const next = drawerOrderedTrades[inspectedIndex + 1];
                  if (next?.id !== undefined) setInspectedTradeId(next.id);
                }
              }}
              onEdit={(trade) => {
                setEditingTrade(trade);
                setTradeModalOpen(true);
              }}
              onDuplicate={handleDuplicateTrade}
              onOpenLightbox={safeOpenLightbox}
              onClose={() => {
                setInspectedTradeId(null);
                setDrawerOrderIds(null);
              }}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {settingsOpen && (
        <ErrorBoundary
          modal
          onReset={settingsModalLazy.reset}
          onDismiss={() => setSettingsOpen(false)}
        >
          <Suspense fallback={null}>
            <SettingsModal
              settings={settings}
              hasDemoTrades={hasDemoTrades}
              onLoadSampleData={handleLoadSampleData}
              onClearSampleData={handleClearSampleData}
              onSave={handleSaveSettings}
              onClose={() => setSettingsOpen(false)}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {shortcutsOpen && (
        <ErrorBoundary
          modal
          onReset={shortcutsModalLazy.reset}
          onDismiss={() => setShortcutsOpen(false)}
        >
          <Suspense fallback={null}>
            <ShortcutsModal onClose={() => setShortcutsOpen(false)} />
          </Suspense>
        </ErrorBoundary>
      )}

      {reportOpen && (
        <ErrorBoundary
          modal
          onReset={monthlyReportLazy.reset}
          onDismiss={() => setReportOpen(false)}
        >
          <Suspense fallback={null}>
            <MonthlyReportModal
              trades={reportTrades}
              dailyNotes={modeScopedDailyNotes}
              settings={settings}
              scopeLabel={scopeLabel}
              activeFilterSummary={activeFilterSummary}
              accountNameById={accountNameById}
              onClose={() => setReportOpen(false)}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {importOpen && (
        <ErrorBoundary
          modal
          onReset={importModalLazy.reset}
          onDismiss={() => setImportOpen(false)}
        >
          <Suspense fallback={null}>
            <ImportModal
              activeMode={settings.activeMode}
              activeAccountName={activeAccountObj?.name ?? null}
              activeAccountId={settings.activeAccountId}
              expectedUserId={userId}
              onBeforeImport={beginImportGuard}
              onAfterImport={endImportGuard}
              onClose={() => setImportOpen(false)}
              onImported={(summary, mode) => {
                if (mode === 'overwrite' && summary.importedSettings) {
                  const sanitized = sanitizeUserSettings(
                    {
                      ...summary.importedSettings,
                      updatedAt: nextMonotonicIsoTimestamp(
                        settingsRef.current.updatedAt,
                      ),
                    },
                    DEFAULT_SETTINGS,
                  );
                  const activeIds = summary.activeAccountIds ?? [];
                  if (
                    sanitized.activeMode === 'live_account' &&
                    sanitized.activeAccountId &&
                    (sanitized.activeAccountId === ALL_LIVE_ACCOUNTS_ID
                      ? activeIds.length > 0
                      : activeIds.includes(sanitized.activeAccountId))
                  ) {
                    pendingAccountIdRef.current = sanitized.activeAccountId;
                  }
                  saveSettings(sanitized, { markExplicit: true });
                  settingsRef.current = sanitized;
                  setSettings(sanitized);
                }
                void onJournalMutated();
                showToast(
                  mode === 'overwrite'
                    ? `Replaced local journal with ${summary.added} trade(s).`
                    : `Imported ${summary.added} new, ${summary.updated} updated, ${summary.skipped} duplicate(s) skipped.`,
                );
              }}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {authModalOpen && (
        <ErrorBoundary
          modal
          onReset={authModalLazy.reset}
          onDismiss={() => {
            if (!passwordRecoveryPending) setAuthModalOpen(false);
          }}
        >
          <Suspense fallback={null}>
            <AuthModal
              userEmail={userEmail}
              recoveryPending={passwordRecoveryPending}
              onRecoveryComplete={clearPasswordRecovery}
              onSignOut={forceResetWorkspace}
              onSignedOut={resetLocalUiState}
              syncInfo={syncInfo}
              onSyncNow={async () => {
                await executeCloudSync();
              }}
              onOpenMigration={() => setMigrationModalOpen(true)}
              onClose={() => setAuthModalOpen(false)}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {accountManagerOpen && (
        <ErrorBoundary
          modal
          onReset={accountManagerLazy.reset}
          onDismiss={() => setAccountManagerOpen(false)}
        >
          <Suspense fallback={null}>
            <AccountManagerModal
              accounts={accounts}
              trades={trades}
              activeAccountId={settings.activeAccountId}
              onCreateAccount={handleCreateAccount}
              onUpdateAccount={handleUpdateAccount}
              onToggleArchive={handleToggleArchiveAccount}
              onDeleteAccount={handleDeleteAccount}
              onSelectAccount={(id) => handleAccountChange(id)}
              onClose={() => setAccountManagerOpen(false)}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {migrationModalOpen && userId && (
        <ErrorBoundary
          modal
          onReset={cloudMigrationLazy.reset}
          onDismiss={() => setMigrationModalOpen(false)}
        >
          <Suspense fallback={null}>
            <CloudMigrationModal
              userId={userId}
              settings={settings}
              onRunCloudSync={() => executeCloudSync(userId)}
              onLocalDataMutated={async () => {
                const modTs = markJournalModified();
                setBackupTimestamps((prev) => ({ ...prev, lastModifiedAt: modTs }));
                setSkippedLeaveThisSession(false);
                if (linkedFileHandleRef.current) {
                  await onJournalMutated(650, { awaitAutoSave: false });
                }
              }}
              onClose={() => setMigrationModalOpen(false)}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {leaveBackupModalOpen && (
        <div
          onClick={() => setLeaveBackupModalOpen(false)}
          className="fixed inset-0 z-[75] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm no-print"
        >
          <div
            ref={leaveBackupDialogRef}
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
                onClick={() => setLeaveBackupModalOpen(false)}
                className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <p className="text-xs leading-relaxed text-slate-300">
              You have <strong className="text-white">{trades.length}</strong>{' '}
              trade{trades.length === 1 ? '' : 's'} in your local browser database that{' '}
              {backupTimestamps.lastBackupAt > 0
                ? 'changed since your last JSON backup'
                : 'have not been backed up to a JSON file yet'}
              . Download a backup or link a local `.json` file for automatic syncing.
            </p>

            <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setSkippedLeaveThisSession(true);
                  setLeaveBackupModalOpen(false);
                }}
                className="rounded-lg border border-slate-700 px-3 py-2 text-xs font-medium text-slate-300 transition hover:bg-slate-800"
              >
                Skip for This Session
              </button>
              {isFileSystemSyncSupported() && (
                <button
                  type="button"
                  onClick={() => void handleLinkAutoSaveFile()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#1197e2]/40 bg-[#1197e2]/10 px-3 py-2 text-xs font-medium text-[#38bdf8] transition hover:bg-[#1197e2]/20"
                >
                  <FolderSync className="h-3.5 w-3.5" />
                  <span>Auto-Save File</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void handleExportJson()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#1197e2] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#1aa8f5]"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Download JSON</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {lightboxState && (
        <ErrorBoundary
          modal
          onReset={chartLightboxLazy.reset}
          onDismiss={() => setLightboxState(null)}
        >
          <Suspense fallback={null}>
            <ChartLightbox
              slides={resolvedLightboxSlides}
              initialIndex={lightboxState.initialIndex}
              onClose={() => setLightboxState(null)}
            />
          </Suspense>
        </ErrorBoundary>
      )}

      {toastState && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-[80] flex items-center gap-3 rounded-xl border border-[#1197e2]/35 bg-[#101013] px-4 py-2.5 text-xs font-medium text-sky-200 shadow-2xl no-print"
        >
          <span>{toastState.message}</span>
          {toastState.onAction && toastState.actionLabel && (
            <button
              type="button"
              onClick={() => {
                if (toastTimerRef.current !== null) {
                  window.clearTimeout(toastTimerRef.current);
                  toastTimerRef.current = null;
                }
                const fn = toastState.onAction;
                setToastState(null);
                fn?.();
              }}
              className="rounded-md border border-cyan-400/50 bg-cyan-500/20 px-2 py-0.5 text-[11px] font-semibold text-cyan-200 transition hover:bg-cyan-500/30"
            >
              {toastState.actionLabel}
            </button>
          )}
          {toastState.onUndo && (
            <button
              type="button"
              onClick={() => {
                if (toastTimerRef.current !== null) {
                  window.clearTimeout(toastTimerRef.current);
                  toastTimerRef.current = null;
                }
                const fn = toastState.onUndo;
                hasActiveUndoToastRef.current = false;
                setToastState(null);
                if (fn) {
                  void fn().catch((err) => {
                    showToast(
                      err instanceof Error
                        ? err.message
                        : 'Failed to restore item.',
                    );
                  });
                }
              }}
              className="rounded-md border border-cyan-400/50 bg-cyan-500/20 px-2 py-0.5 text-[11px] font-semibold text-cyan-200 transition hover:bg-cyan-500/30"
            >
              Undo
            </button>
          )}
        </div>
      )}
    </>
  );
}

export default App;
