import { useMemo, useState } from 'react';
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
import { exportTradesToJson } from './utils/jsonBackup';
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
  };

  const handleDeleteTrade = async (id: number) => {
    await db.trades.delete(id);
    showToast('Trade deleted.');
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
          onSave={handleSaveSettings}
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
