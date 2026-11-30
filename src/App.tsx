import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from './db/database';
import {
  DEFAULT_PAIRS,
  type ActiveTab,
  type ChartSlide,
  type GlobalFilters,
  type Trade,
  type UserSettings,
} from './types/trade';
import { loadSettings, saveSettings } from './utils/settings';
import { exportTradesToJson, importTradesToDb } from './utils/jsonBackup';
import {
  backupTradesToGoogleDrive,
  clearGoogleAuth,
  isGoogleDriveLinkedPreference,
  loadSavedGoogleAuth,
  requestGoogleAccessToken,
  restoreTradesFromGoogleDrive,
  type GoogleAuthSession,
} from './utils/googleDrive';
import { Navbar } from './components/Navbar';
import { FilterBar } from './components/FilterBar';
import { TradeDatabaseTab } from './components/TradeDatabaseTab';
import { AnalyticsTab } from './components/AnalyticsTab';
import { TradeModal } from './components/TradeModal';
import { SettingsModal } from './components/SettingsModal';
import { ImportModal } from './components/ImportModal';
import { ChartLightbox } from './components/ChartLightbox';

const INITIAL_FILTERS: GlobalFilters = {
  pair: 'All',
  session: 'All',
  setup: 'All',
  status: 'All',
  reached3R: 'All',
  followedRules: 'All',
};

export function App() {
  const trades = useLiveQuery(() => db.trades.toArray()) ?? [];
  const [activeTab, setActiveTab] = useState<ActiveTab>('database');
  const [filters, setFilters] = useState<GlobalFilters>(INITIAL_FILTERS);
  const [settings, setSettings] = useState<UserSettings>(() => loadSettings());

  const [tradeModalOpen, setTradeModalOpen] = useState(false);
  const [editingTrade, setEditingTrade] = useState<Trade | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [toast, setToast] = useState('');
  const [googleAuth, setGoogleAuth] = useState<GoogleAuthSession | null>(() =>
    loadSavedGoogleAuth(),
  );
  const [isGoogleLinked, setIsGoogleLinked] = useState<boolean>(() =>
    isGoogleDriveLinkedPreference(),
  );
  const [isSyncingDrive, setIsSyncingDrive] = useState(false);
  const silentAttemptedRef = useRef(false);

  const isGoogleConnected = isGoogleLinked;

  useEffect(() => {
    if (!settings.googleClientId) return;

    if (googleAuth && Date.now() < googleAuth.expiresAt) {
      const delayMs = Math.max(
        5000,
        googleAuth.expiresAt - Date.now() - 120000,
      );
      const timerId = window.setTimeout(() => {
        void requestGoogleAccessToken(settings.googleClientId, {
          silent: true,
        })
          .then((fresh) => {
            setGoogleAuth(fresh);
            setIsGoogleLinked(true);
          })
          .catch(() => {
            // Keep existing session until expiry; user can reconnect manually if needed
          });
      }, delayMs);
      return () => window.clearTimeout(timerId);
    }

    if (isGoogleLinked && !silentAttemptedRef.current) {
      silentAttemptedRef.current = true;
      let cancelled = false;
      void requestGoogleAccessToken(settings.googleClientId, { silent: true })
        .then((fresh) => {
          if (!cancelled) {
            setGoogleAuth(fresh);
            setIsGoogleLinked(true);
          }
        })
        .catch(() => {
          // Silent refresh failed (e.g. popup blocked on load); user can 1-click reconnect
        });
      return () => {
        cancelled = true;
      };
    }
  }, [googleAuth, isGoogleLinked, settings.googleClientId]);

  const [lightboxState, setLightboxState] = useState<{
    slides: ChartSlide[];
    initialIndex: number;
  } | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(''), 3000);
  };

  const availablePairs = useMemo(() => {
    const set = new Set<string>(DEFAULT_PAIRS);
    trades.forEach((t) => {
      if (t.pair) set.add(t.pair);
    });
    return Array.from(set).sort();
  }, [trades]);

  const filteredTrades = useMemo(() => {
    return trades.filter((t) => {
      if (filters.pair !== 'All' && t.pair !== filters.pair) return false;
      if (filters.session !== 'All' && t.session !== filters.session)
        return false;
      if (filters.setup !== 'All' && t.setup !== filters.setup) return false;
      if (filters.status !== 'All' && t.status !== filters.status)
        return false;
      if (filters.reached3R === 'Yes' && !t.reached3R) return false;
      if (filters.reached3R === 'No' && t.reached3R) return false;
      if (filters.followedRules === 'Yes' && !t.followedRules) return false;
      if (filters.followedRules === 'No' && t.followedRules) return false;
      return true;
    });
  }, [trades, filters]);

  const runDriveBackup = async (accessToken: string, showSuccessToast = true) => {
    setIsSyncingDrive(true);
    try {
      const latestTrades = await db.trades.toArray();
      const { updatedAt } = await backupTradesToGoogleDrive(
        accessToken,
        latestTrades,
      );
      setSettings((prev) => {
        const next = { ...prev, lastBackupAt: updatedAt };
        saveSettings(next);
        return next;
      });
      if (showSuccessToast) {
        showToast('Backed up to Google Drive.');
      }
    } finally {
      setIsSyncingDrive(false);
    }
  };

  const ensureValidAccessToken = async (
    allowInteractive: boolean,
  ): Promise<string | null> => {
    if (googleAuth && Date.now() < googleAuth.expiresAt) {
      return googleAuth.accessToken;
    }
    if ((isGoogleLinked || allowInteractive) && settings.googleClientId) {
      const fresh = await requestGoogleAccessToken(settings.googleClientId, {
        silent: !allowInteractive,
      });
      setGoogleAuth(fresh);
      setIsGoogleLinked(true);
      return fresh.accessToken;
    }
    return null;
  };

  const handleGoogleSignIn = async (clientId: string) => {
    setIsSyncingDrive(true);
    try {
      const auth = await requestGoogleAccessToken(clientId);
      setGoogleAuth(auth);
      setIsGoogleLinked(true);
      showToast('Google Drive connected.');
      if (settings.autoBackupEnabled) {
        await runDriveBackup(auth.accessToken, true);
      }
    } finally {
      setIsSyncingDrive(false);
    }
  };

  const handleGoogleSignOut = () => {
    clearGoogleAuth(googleAuth?.accessToken);
    setGoogleAuth(null);
    setIsGoogleLinked(false);
    showToast('Signed out of Google Drive.');
  };

  const handleBackupNow = async () => {
    const token = await ensureValidAccessToken(true);
    if (!token) {
      setGoogleAuth(null);
      throw new Error('Google session expired. Please sign in again.');
    }
    await runDriveBackup(token, true);
  };

  const handleRestoreFromDrive = async (mode: 'merge' | 'overwrite') => {
    const token = await ensureValidAccessToken(true);
    if (!token) {
      setGoogleAuth(null);
      throw new Error('Google session expired. Please sign in again.');
    }
    setIsSyncingDrive(true);
    try {
      const restored = await restoreTradesFromGoogleDrive(token);
      const count = await importTradesToDb(restored, mode);
      showToast(
        `${mode === 'overwrite' ? 'Restored' : 'Merged'} ${count} trades from Google Drive.`,
      );
    } finally {
      setIsSyncingDrive(false);
    }
  };

  const handleSaveTrade = async (
    tradeData: Omit<Trade, 'id'>,
    existingId?: number,
  ) => {
    if (existingId !== undefined) {
      await db.trades.update(existingId, tradeData);
      showToast('Trade updated.');
    } else {
      await db.trades.add(tradeData);
      showToast('Trade logged.');
    }

    if (settings.autoBackupEnabled && isGoogleLinked) {
      try {
        const token = await ensureValidAccessToken(false);
        if (token) {
          await runDriveBackup(token, false);
          showToast('Trade saved & auto-backed up to Google Drive.');
        }
      } catch {
        showToast('Saved locally (Google Drive auto-backup failed).');
      }
    }
  };

  const handleDeleteTrade = async (id: number) => {
    await db.trades.delete(id);
    showToast('Trade deleted.');

    if (settings.autoBackupEnabled && isGoogleLinked) {
      try {
        const token = await ensureValidAccessToken(false);
        if (token) {
          await runDriveBackup(token, false);
          showToast('Deleted & synced to Google Drive.');
        }
      } catch {
        showToast('Deleted locally (Google Drive sync failed).');
      }
    }
  };

  const handleSaveSettings = (next: UserSettings) => {
    setSettings(next);
    saveSettings(next);
    showToast('Settings saved.');
  };

  return (
    <div className="min-h-screen bg-[#070b14] text-slate-100">
      <Navbar
        activeTab={activeTab}
        onTabChange={setActiveTab}
        onLogTrade={() => {
          setEditingTrade(null);
          setTradeModalOpen(true);
        }}
        onOpenSettings={() => setSettingsOpen(true)}
        onExportJson={() => {
          exportTradesToJson(trades);
          showToast(`Exported ${trades.length} trades.`);
        }}
        onOpenImport={() => setImportOpen(true)}
        tradeCount={filteredTrades.length}
        isGoogleConnected={isGoogleConnected}
        isSyncingDrive={isSyncingDrive}
      />

      <FilterBar
        filters={filters}
        availablePairs={availablePairs}
        settings={settings}
        onChange={setFilters}
        onReset={() => setFilters(INITIAL_FILTERS)}
      />

      <main className="mx-auto max-w-[1600px] px-4 py-6 sm:px-6">
        {activeTab === 'database' && (
          <TradeDatabaseTab
            trades={filteredTrades}
            settings={settings}
            onEditTrade={(trade) => {
              setEditingTrade(trade);
              setTradeModalOpen(true);
            }}
            onDeleteTrade={handleDeleteTrade}
            onLogTrade={() => {
              setEditingTrade(null);
              setTradeModalOpen(true);
            }}
            onOpenLightbox={(slides, initialIndex) =>
              setLightboxState({ slides, initialIndex })
            }
          />
        )}

        {activeTab === 'analytics' && (
          <AnalyticsTab trades={filteredTrades} settings={settings} />
        )}
      </main>

      {tradeModalOpen && (
        <TradeModal
          initialTrade={editingTrade}
          settings={settings}
          onSave={handleSaveTrade}
          onClose={() => {
            setTradeModalOpen(false);
            setEditingTrade(null);
          }}
          onOpenLightbox={(slides, initialIndex) =>
            setLightboxState({ slides, initialIndex })
          }
        />
      )}

      {settingsOpen && (
        <SettingsModal
          settings={settings}
          isGoogleConnected={isGoogleConnected}
          isSyncingDrive={isSyncingDrive}
          onSave={handleSaveSettings}
          onGoogleSignIn={handleGoogleSignIn}
          onGoogleSignOut={handleGoogleSignOut}
          onBackupNow={handleBackupNow}
          onRestoreFromDrive={handleRestoreFromDrive}
          onClose={() => setSettingsOpen(false)}
        />
      )}

      {importOpen && (
        <ImportModal
          onClose={() => setImportOpen(false)}
          onImported={(count, mode) =>
            showToast(
              `${mode === 'overwrite' ? 'Replaced with' : 'Merged'} ${count} trades.`,
            )
          }
        />
      )}

      {lightboxState && (
        <ChartLightbox
          slides={lightboxState.slides}
          initialIndex={lightboxState.initialIndex}
          onClose={() => setLightboxState(null)}
        />
      )}

      {toast && (
        <div className="fixed bottom-5 right-5 z-[80] rounded-xl border border-cyan-500/30 bg-[#0b1120] px-4 py-2.5 text-xs font-medium text-cyan-200 shadow-2xl">
          {toast}
        </div>
      )}
    </div>
  );
}

export default App;
