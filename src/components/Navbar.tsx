import {
  BarChart3,
  Cloud,
  CloudOff,
  Database,
  Download,
  Plus,
  Settings,
  TrendingUp,
  Upload,
} from 'lucide-react';
import type { ActiveTab } from '../types/trade';

interface NavbarProps {
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
  onLogTrade: () => void;
  onOpenSettings: () => void;
  onExportJson: () => void;
  onOpenImport: () => void;
  tradeCount: number;
  isGoogleConnected: boolean;
  isSyncingDrive: boolean;
}

export function Navbar({
  activeTab,
  onTabChange,
  onLogTrade,
  onOpenSettings,
  onExportJson,
  onOpenImport,
  tradeCount,
  isGoogleConnected,
  isSyncingDrive,
}: NavbarProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#0b1120]/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        {/* Brand + Primary Action */}
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-gradient-to-br from-cyan-500 to-blue-600 shadow-lg shadow-cyan-500/20">
              <TrendingUp className="h-5 w-5 text-white" />
            </div>
            <div>
              <h1 className="text-base font-bold tracking-tight text-white sm:text-lg">
                EdgeJournal
              </h1>
              <p className="hidden text-[11px] text-slate-400 sm:block">
                Forex &amp; Crypto Execution Tracker
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onLogTrade}
            className="ml-2 inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3.5 py-2 text-xs font-semibold text-slate-950 shadow-md shadow-cyan-500/20 transition hover:bg-cyan-400 active:scale-[0.99] sm:text-sm"
          >
            <Plus className="h-4 w-4 stroke-[2.5]" />
            <span>Log Trade</span>
          </button>
        </div>

        {/* 2 Main Navigation Tabs */}
        <nav
          aria-label="Main views"
          className="order-3 flex w-full items-center gap-1 rounded-xl border border-slate-800 bg-[#070b14] p-1 sm:order-2 sm:w-auto"
        >
          <button
            type="button"
            onClick={() => onTabChange('database')}
            className={`flex flex-1 items-center justify-center gap-2 rounded-lg px-3.5 py-1.5 text-xs font-medium transition sm:flex-initial sm:text-sm ${
              activeTab === 'database'
                ? 'bg-slate-800 text-white shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Database className="h-4 w-4 text-cyan-400" />
            <span>Trade Database</span>
            <span className="rounded-full bg-slate-700/80 px-1.5 py-0.5 text-[10px] font-semibold text-slate-300">
              {tradeCount}
            </span>
          </button>
          <button
            type="button"
            onClick={() => onTabChange('analytics')}
            className={`flex flex-1 items-center justify-center gap-2 rounded-lg px-3.5 py-1.5 text-xs font-medium transition sm:flex-initial sm:text-sm ${
              activeTab === 'analytics'
                ? 'bg-slate-800 text-white shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <BarChart3 className="h-4 w-4 text-emerald-400" />
            <span>Analytics &amp; Charts</span>
          </button>
        </nav>

        {/* Settings & Backup */}
        <div className="order-2 flex items-center gap-2 sm:order-3">
          <button
            type="button"
            onClick={onExportJson}
            title="Export JSON Backup"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-800/70 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-800"
          >
            <Download className="h-3.5 w-3.5 text-slate-300" />
            <span className="hidden md:inline">Export JSON</span>
          </button>

          <button
            type="button"
            onClick={onOpenImport}
            title="Import JSON Backup"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-800/70 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-800"
          >
            <Upload className="h-3.5 w-3.5 text-slate-300" />
            <span className="hidden md:inline">Import JSON</span>
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            title={
              isGoogleConnected
                ? 'Google Drive Connected'
                : 'Connect Google Drive Auto-Backup'
            }
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
              isGoogleConnected
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20'
                : 'border-slate-700/80 bg-slate-800/70 text-slate-300 hover:border-slate-600 hover:bg-slate-800'
            }`}
          >
            {isGoogleConnected ? (
              <Cloud
                className={`h-3.5 w-3.5 ${isSyncingDrive ? 'animate-pulse' : ''}`}
              />
            ) : (
              <CloudOff className="h-3.5 w-3.5 text-slate-400" />
            )}
            <span className="hidden lg:inline">
              {isSyncingDrive
                ? 'Syncing...'
                : isGoogleConnected
                  ? 'Drive Synced'
                  : 'Drive Backup'}
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            title="Journal Settings"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-800/70 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-800"
          >
            <Settings className="h-3.5 w-3.5 text-slate-300" />
            <span className="hidden sm:inline">Settings</span>
          </button>
        </div>
      </div>
    </header>
  );
}
