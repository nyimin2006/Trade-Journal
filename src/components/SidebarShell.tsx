import { useEffect, useRef, useState, type ReactNode } from 'react';
import { isTopmostDialog, useDialogFocus } from '../hooks/useDialogFocus';
import {
  BarChart3,
  BookOpen,
  CheckCircle2,
  ClipboardList,
  Cloud,
  CloudOff,
  Database,
  Download,
  FileSpreadsheet,
  FileText,
  FolderSync,
  HelpCircle,
  LayoutDashboard,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  RefreshCw,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Sun,
  TrendingUp,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import {
  ALL_LIVE_ACCOUNTS_ID,
  type ActiveTab,
  type AppTheme,
  type DateRangePreset,
  type GlobalFilters,
  type OperatingMode,
  type TradingAccount,
} from '../types/trade';
import type { SyncStatusInfo } from '../lib/cloudSync';
import { formatRelativeTime } from '../utils/localFileSync';
import { SessionClockPill } from './SessionClockPill';

interface SidebarShellProps {
  activeTab: ActiveTab;
  brandName: string;
  brandSubtitle?: string;
  theme: AppTheme;
  activeMode: OperatingMode;
  activeAccountId: string | null;
  accounts: TradingAccount[];
  scopeLabel: string;
  userEmail: string | null;
  syncInfo: SyncStatusInfo;
  filters: GlobalFilters;
  secondaryFilterCount: number;
  filtersOpen: boolean;
  reportOpen?: boolean;
  tradeCount: number;
  needsBackup: boolean;
  lastBackupAt: number;
  autoSaveFileName: string | null;
  fileSyncSupported: boolean;
  filterPopoverContent: ReactNode;
  bannerContent?: ReactNode;
  children: ReactNode;
  onTabChange: (tab: ActiveTab) => void;
  onModeChange: (mode: OperatingMode) => void;
  onAccountChange: (accountId: string) => void;
  onOpenAccountManager: () => void;
  onOpenAuth: () => void;
  onLogTrade: () => void;
  onToggleFilters: () => void;
  onFiltersChange: (next: GlobalFilters) => void;
  onToggleTheme: () => void;
  onOpenReport: () => void;
  onOpenImport: () => void;
  onExportCsv: () => void;
  onExportJson: () => void;
  onLinkAutoSaveFile: () => void;
  onOpenSettings: () => void;
  onOpenShortcuts: () => void;
}

const DATE_PILLS: Array<{ label: string; value: DateRangePreset }> = [
  { label: '7D', value: '7D' },
  { label: '30D', value: '30D' },
  { label: '90D', value: '90D' },
  { label: 'Month', value: 'This Month' },
  { label: 'YTD', value: 'This Year' },
  { label: 'All', value: 'All' },
];

const TAB_TITLES: Record<ActiveTab, string> = {
  dashboard: 'Dashboard',
  database: 'Trades',
  analytics: 'Analytics',
  playbook: 'Playbook',
  summary: 'Summary & Suggestions',
};

export function SidebarShell({
  activeTab,
  brandName,
  brandSubtitle,
  theme,
  activeMode,
  activeAccountId,
  accounts,
  scopeLabel,
  userEmail,
  syncInfo,
  filters,
  secondaryFilterCount,
  filtersOpen,
  reportOpen = false,
  tradeCount,
  needsBackup,
  lastBackupAt,
  autoSaveFileName,
  fileSyncSupported,
  filterPopoverContent,
  bannerContent,
  children,
  onTabChange,
  onModeChange,
  onAccountChange,
  onOpenAccountManager,
  onOpenAuth,
  onLogTrade,
  onToggleFilters,
  onFiltersChange,
  onToggleTheme,
  onOpenReport,
  onOpenImport,
  onExportCsv,
  onExportJson,
  onLinkAutoSaveFile,
  onOpenSettings,
  onOpenShortcuts,
}: SidebarShellProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const isCloudSynced = Boolean(userEmail) && syncInfo.state === 'synced';
  const mobileDrawerRef = useRef<HTMLDivElement | null>(null);
  useDialogFocus(mobileDrawerRef, mobileOpen);

  useEffect(() => {
    if (!mobileOpen) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isTopmostDialog(mobileDrawerRef.current)) {
        setMobileOpen(false);
      }
    };
    window.addEventListener('keydown', handleEsc);
    const mq =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(min-width: 1024px)')
        : null;
    if (mq?.matches) {
      setMobileOpen(false);
    }
    const handleResize = (e: MediaQueryListEvent) => {
      if (e.matches) {
        setMobileOpen(false);
      }
    };
    mq?.addEventListener('change', handleResize);
    return () => {
      window.removeEventListener('keydown', handleEsc);
      mq?.removeEventListener('change', handleResize);
    };
  }, [mobileOpen]);

  const navItems: Array<{
    id: ActiveTab;
    label: string;
    icon: typeof LayoutDashboard;
    badge?: number;
    shortcut: string;
  }> = [
    {
      id: 'dashboard',
      label: 'Dashboard',
      icon: LayoutDashboard,
      shortcut: '1',
    },
    {
      id: 'database',
      label: 'Trades',
      icon: Database,
      badge: tradeCount,
      shortcut: '2',
    },
    {
      id: 'analytics',
      label: 'Analytics',
      icon: BarChart3,
      shortcut: '3',
    },
    {
      id: 'playbook',
      label: 'Playbook',
      icon: BookOpen,
      shortcut: '4',
    },
    {
      id: 'summary',
      label: 'Summary & Suggestions',
      icon: ClipboardList,
      shortcut: '5',
    },
  ];

  const handleSelectNav = (tab: ActiveTab) => {
    onTabChange(tab);
    setMobileOpen(false);
  };

  const renderSidebarInner = (isCollapsed: boolean) => (
    <div className="flex min-h-full flex-col justify-between bg-[#08080a] text-slate-200">
      <div>
        {/* Brand Row */}
        <div
          className={`flex h-14 items-center border-b border-[#222228] ${
            isCollapsed ? 'justify-center px-2' : 'justify-between px-3.5'
          }`}
        >
          {!isCollapsed && (
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-[#1197e2] to-blue-600 text-white shadow-sm">
                <TrendingUp className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <div className="truncate text-sm font-bold leading-tight tracking-tight text-white">
                  {brandName}
                </div>
                {brandSubtitle && (
                  <div className="truncate text-[10px] leading-tight text-slate-400">
                    {brandSubtitle}
                  </div>
                )}
              </div>
            </div>
          )}
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="rounded-md p-1 text-slate-400 hover:text-white lg:hidden"
            aria-label="Close navigation"
          >
            <X className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-expanded={!isCollapsed}
            title={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="hidden rounded-md p-1 text-slate-400 transition hover:bg-[#17171b] hover:text-white lg:inline-flex"
          >
            {isCollapsed ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </button>
        </div>

        {/* Primary Navigation */}
        <nav aria-label="Primary navigation" className="space-y-1 p-2.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-label={item.label}
                aria-current={active ? 'page' : undefined}
                title={`${item.label} (Shortcut: ${item.shortcut})`}
                onClick={() => handleSelectNav(item.id)}
                className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-[13px] font-medium transition ${
                  active
                    ? 'bg-[#18181b] text-white'
                    : 'text-slate-400 hover:bg-[#121216] hover:text-slate-200'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      active ? 'text-[#1197e2]' : 'text-slate-400'
                    }`}
                  />
                  {!isCollapsed && (
                    <span className="truncate">{item.label}</span>
                  )}
                </span>
                {!isCollapsed && item.badge !== undefined && (
                  <span className="tabular-nums rounded-md bg-[#222228] px-1.5 py-0.5 text-[10px] font-semibold text-slate-300">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}

          <button
            type="button"
            aria-label="Reports (PDF)"
            title="Monthly PDF Report"
            onClick={() => {
              setMobileOpen(false);
              onOpenReport();
            }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium text-slate-400 transition hover:bg-[#121216] hover:text-slate-200"
          >
            <FileText className="h-4 w-4 shrink-0" aria-hidden="true" />
            {!isCollapsed && <span>Reports (PDF)</span>}
          </button>
        </nav>

        <div className="mx-3 border-t border-[#222228]" />

        {/* Data & Tools */}
        <div className="space-y-1 p-2.5">
          <button
            type="button"
            aria-label="Import JSON"
            title="Import JSON Backup"
            onClick={() => {
              setMobileOpen(false);
              onOpenImport();
            }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium text-slate-400 transition hover:bg-[#121216] hover:text-slate-200"
          >
            <Upload className="h-4 w-4 shrink-0" />
            {!isCollapsed && <span>Import JSON</span>}
          </button>

          {isCloudSynced && (
            <button
              type="button"
              aria-label="Export JSON"
              title="Export Full JSON Backup"
              onClick={() => {
                setMobileOpen(false);
                onExportJson();
              }}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium text-slate-400 transition hover:bg-[#121216] hover:text-slate-200"
            >
              <Download className="h-4 w-4 shrink-0" />
              {!isCollapsed && <span>Export JSON</span>}
            </button>
          )}

          <button
            type="button"
            aria-label="Export CSV"
            title="Export Filtered Trades to CSV"
            onClick={() => {
              setMobileOpen(false);
              onExportCsv();
            }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium text-slate-400 transition hover:bg-[#121216] hover:text-slate-200"
          >
            <FileSpreadsheet className="h-4 w-4 shrink-0" />
            {!isCollapsed && <span>Export CSV</span>}
          </button>

          <button
            type="button"
            aria-label="Settings"
            title="Journal Settings"
            onClick={() => {
              setMobileOpen(false);
              onOpenSettings();
            }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium text-slate-400 transition hover:bg-[#121216] hover:text-slate-200"
          >
            <Settings className="h-4 w-4 shrink-0" />
            {!isCollapsed && <span>Settings</span>}
          </button>
        </div>
      </div>

      {/* Bottom Dock: Local Backup Card + Theme + Privacy */}
      <div className="space-y-2 border-t border-[#222228] p-2.5">
        {!isCloudSynced &&
          (!isCollapsed ? (
            <div
              className={`rounded-xl border p-2.5 text-xs ${
                autoSaveFileName
                  ? 'border-emerald-500/30 bg-emerald-500/5'
                  : needsBackup
                    ? 'border-amber-500/40 bg-amber-500/10'
                    : 'border-[#222228] bg-[#101013]'
              }`}
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="inline-flex items-center gap-1.5 font-semibold text-white">
                  {autoSaveFileName ? (
                    <FolderSync className="h-3.5 w-3.5 text-emerald-400" />
                  ) : (
                    <CheckCircle2
                      className={`h-3.5 w-3.5 ${
                        needsBackup ? 'text-amber-400' : 'text-emerald-400'
                      }`}
                    />
                  )}
                  <span className="truncate">
                    {autoSaveFileName
                      ? `Sync: ${autoSaveFileName}`
                      : needsBackup
                        ? 'Backup Needed'
                        : 'Backup Saved'}
                  </span>
                </span>
              </div>
              <p className="mt-0.5 text-[10px] text-slate-400">
                Last saved: {formatRelativeTime(lastBackupAt)}
              </p>
              <div className="mt-2 flex gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setMobileOpen(false);
                    onExportJson();
                  }}
                  className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg bg-[#18181b] px-2 py-1 text-[11px] font-medium text-white transition hover:bg-[#242429]"
                >
                  <Download className="h-3 w-3" />
                  <span>Save JSON</span>
                </button>
                {fileSyncSupported && (
                  <button
                    type="button"
                    onClick={() => {
                      setMobileOpen(false);
                      onLinkAutoSaveFile();
                    }}
                    title="Link a local .json file so every trade save writes directly to disk automatically"
                    className="inline-flex items-center justify-center rounded-lg border border-[#2c2c34] px-2 py-1 text-[11px] font-medium text-cyan-300 transition hover:bg-[#18181b]"
                  >
                    {autoSaveFileName ? 'Synced' : 'Auto'}
                  </button>
                )}
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={onExportJson}
              aria-label="Save JSON Backup"
              title="Save JSON Backup"
              className="flex w-full items-center justify-center rounded-lg border border-[#222228] bg-[#101013] p-2 text-slate-300 hover:text-white"
            >
              <Download
                className={`h-4 w-4 ${needsBackup ? 'text-amber-400' : 'text-emerald-400'}`}
              />
            </button>
          ))}

        <button
          type="button"
          onClick={() => {
            setMobileOpen(false);
            onToggleTheme();
          }}
          aria-label="Switch Color Theme"
          title="Switch Color Theme"
          className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-400 transition hover:bg-[#121216] hover:text-slate-200"
        >
          <span className="flex items-center gap-2.5">
            {theme === 'light' ? (
              <Sun className="h-3.5 w-3.5 text-amber-400" />
            ) : theme === 'midnight' ? (
              <Sparkles className="h-3.5 w-3.5 text-[#1197e2]" />
            ) : (
              <Moon className="h-3.5 w-3.5" />
            )}
            {!isCollapsed && (
              <span>
                {theme === 'light'
                  ? 'Light mode'
                  : theme === 'midnight'
                    ? 'Midnight mode'
                    : 'Dark mode'}
              </span>
            )}
          </span>
        </button>

        {!isCollapsed ? (
          <div className="flex items-center justify-between px-2 pt-1 text-[10px] text-slate-500">
            <span>Local-first · No tracking</span>
            <button
              type="button"
              onClick={() => {
                setMobileOpen(false);
                onOpenShortcuts();
              }}
              title="Keyboard Shortcuts (?)"
              aria-label="Keyboard Shortcuts"
              className="inline-flex items-center gap-1 hover:text-white"
            >
              <HelpCircle className="h-3 w-3" />
              <span>?</span>
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={onOpenShortcuts}
            title="Keyboard Shortcuts (?)"
            aria-label="Keyboard Shortcuts"
            className="flex w-full items-center justify-center rounded-lg p-1.5 text-slate-400 transition hover:bg-[#121216] hover:text-slate-200"
          >
            <HelpCircle className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div
      className={`flex min-h-screen bg-[#08080a] text-[#f4f4f4] ${reportOpen ? 'no-print' : ''}`}
    >
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[80] focus:rounded-lg focus:bg-[#1197e2] focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-white focus:shadow-lg"
      >
        Skip to main content
      </a>
      {/* Desktop Fixed Sidebar */}
      <aside
        aria-label="Sidebar"
        className={`no-print hidden shrink-0 border-r border-[#222228] transition-[width] duration-200 lg:block ${
          collapsed ? 'w-16' : 'w-56'
        }`}
      >
        <div className="sticky top-0 h-screen overflow-y-auto overscroll-contain">
          {renderSidebarInner(collapsed)}
        </div>
      </aside>

      {/* Mobile Drawer Sidebar */}
      {mobileOpen && (
        <div
          className="no-print fixed inset-0 z-50 flex bg-black/70 backdrop-blur-sm lg:hidden"
          onClick={() => setMobileOpen(false)}
        >
          <div
            ref={mobileDrawerRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label="Navigation menu"
            className="h-full w-64 overflow-y-auto overscroll-contain border-r border-[#222228] outline-none"
            onClick={(e) => e.stopPropagation()}
          >
            {renderSidebarInner(false)}
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Clean LuxAlgo-style Single-Row Topbar */}
        <header className="no-print sticky top-0 z-30 border-b border-[#222228] bg-[#08080a]/95 backdrop-blur-md">
          <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
            <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => setMobileOpen(true)}
                className="rounded-lg border border-[#222228] p-1.5 text-slate-300 hover:bg-[#17171b] lg:hidden"
                aria-label="Open menu"
                aria-expanded={mobileOpen}
              >
                <Menu className="h-4 w-4" aria-hidden="true" />
              </button>
              <h1 className="text-sm font-semibold text-white sm:text-base">
                {TAB_TITLES[activeTab]}
              </h1>
              <button
                type="button"
                onClick={onLogTrade}
                title="Log Trade (Shortcut: N)"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#0a74b3] px-3 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-[#085f93]"
              >
                <Plus className="h-3.5 w-3.5 stroke-[2.5]" />
                <span>Log Trade</span>
              </button>

              {/* Operating Mode Switcher: R:R MODE | LIVE ACCOUNTS */}
              <div
                role="group"
                aria-label="Operating Mode"
                className="inline-flex items-center rounded-lg border border-[#222228] bg-[#101013] p-0.5 text-[11px]"
              >
                <button
                  type="button"
                  aria-pressed={activeMode === 'rr'}
                  onClick={() => onModeChange('rr')}
                  className={`rounded-md px-2.5 py-1 font-semibold transition ${
                    activeMode === 'rr'
                      ? 'bg-[#1197e2]/20 text-[#38bdf8]'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  R:R MODE
                </button>
                <button
                  type="button"
                  aria-pressed={activeMode === 'live_account'}
                  onClick={() => onModeChange('live_account')}
                  className={`rounded-md px-2.5 py-1 font-semibold transition ${
                    activeMode === 'live_account'
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  LIVE ACCOUNTS
                </button>
              </div>

              {activeMode === 'live_account' && (() => {
                const nonDeletedAccounts = accounts.filter((a) => !a.deletedAt);
                const visibleAccounts = nonDeletedAccounts.filter(
                  (a) => !a.isArchived || a.id === activeAccountId,
                );
                const hasCombinedScope =
                  nonDeletedAccounts.length > 0 &&
                  (nonDeletedAccounts.some((a) => !a.isArchived) ||
                    activeAccountId === ALL_LIVE_ACCOUNTS_ID);
                const hasValidSelection =
                  Boolean(activeAccountId) &&
                  (visibleAccounts.some((a) => a.id === activeAccountId) ||
                    (hasCombinedScope && activeAccountId === ALL_LIVE_ACCOUNTS_ID));
                return (
                <div className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-lg border border-emerald-500/30 bg-[#101013] px-2 py-1 text-xs">
                  <Wallet className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  <select
                    aria-label="Active Live Account"
                    value={hasValidSelection ? activeAccountId! : ''}
                    onChange={(e) => onAccountChange(e.target.value)}
                    className="min-w-0 max-w-[160px] truncate bg-transparent text-xs font-medium text-white outline-none sm:max-w-[240px]"
                  >
                    {visibleAccounts.length === 0 && !hasCombinedScope ? (
                      <option value="" className="bg-[#101013]">
                        No live accounts
                      </option>
                    ) : (
                      <>
                        {!hasValidSelection && (
                          <option value="" disabled className="bg-[#101013]">
                            Select account...
                          </option>
                        )}
                        {visibleAccounts.map((acc) => (
                          <option
                            key={acc.id}
                            value={acc.id}
                            className="bg-[#101013]"
                          >
                            {acc.name}
                            {acc.isArchived ? ' (Archived)' : ''}
                          </option>
                        ))}
                        <option
                          value={ALL_LIVE_ACCOUNTS_ID}
                          className="bg-[#101013]"
                        >
                          All Live Accounts (Combined)
                        </option>
                      </>
                    )}
                  </select>
                  <button
                    type="button"
                    onClick={onOpenAccountManager}
                    className="ml-1 rounded border border-[#222228] bg-[#18181b] px-2 py-0.5 text-[10px] font-semibold text-emerald-300 transition hover:bg-[#222228]"
                  >
                    Manage
                  </button>
                </div>
                );
              })()}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span
                title={`Current dataset scope: ${scopeLabel}`}
                className="hidden max-w-[240px] truncate rounded-md border border-[#222228] bg-[#101013] px-2 py-1 text-[11px] text-slate-300 xl:inline-flex"
              >
                {scopeLabel}
              </span>

              <SessionClockPill />

              {/* Cloud Sync Pill */}
              <button
                type="button"
                onClick={onOpenAuth}
                aria-label={
                  userEmail
                    ? `Cloud sync: ${syncInfo.state} (${userEmail})`
                    : 'Cloud Sign In'
                }
                title={
                  userEmail
                    ? `Signed in as ${userEmail} (${syncInfo.state})`
                    : 'Sign in for Supabase + Cloudflare R2 cloud sync'
                }
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition ${
                  !userEmail
                    ? 'border-[#222228] bg-[#101013] text-slate-300 hover:border-[#1197e2]/50'
                    : syncInfo.state === 'synced'
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                      : syncInfo.state === 'syncing'
                        ? 'border-[#1197e2]/40 bg-[#1197e2]/10 text-sky-300'
                        : syncInfo.state === 'offline'
                          ? 'border-amber-500/35 bg-amber-500/10 text-amber-300'
                          : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                }`}
              >
                {!userEmail ? (
                  <CloudOff className="h-3.5 w-3.5 text-slate-400" />
                ) : syncInfo.state === 'syncing' ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Cloud className="h-3.5 w-3.5" />
                )}
                <span className="hidden sm:inline">
                  {!userEmail
                    ? 'Cloud Sign In'
                    : syncInfo.state === 'synced'
                      ? 'Synced'
                      : syncInfo.state === 'syncing'
                        ? 'Syncing'
                        : syncInfo.state === 'offline'
                          ? 'Offline'
                          : 'Sync Error'}
                </span>
              </button>

              {needsBackup && (
                <button
                  type="button"
                  aria-label="Save JSON backup"
                  title="Save JSON backup"
                  onClick={onExportJson}
                  className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-medium text-amber-300 transition hover:bg-amber-500/20"
                >
                  <Download className="h-3 w-3" />
                  <span className="hidden sm:inline">Save Backup</span>
                </button>
              )}

              {/* Date Range Segmented Pills */}
              <div
                role="group"
                aria-label="Date range"
                className="hidden items-center rounded-lg border border-[#222228] bg-[#101013] p-0.5 sm:inline-flex"
              >
                {DATE_PILLS.map((pill) => {
                  const active = filters.datePreset === pill.value;
                  return (
                    <button
                      key={pill.label}
                      type="button"
                      aria-pressed={active}
                      onClick={() =>
                        onFiltersChange({
                          ...filters,
                          datePreset: pill.value,
                          ...(pill.value !== 'Custom'
                            ? { dateFrom: '', dateTo: '' }
                            : {}),
                        })
                      }
                      className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                        active
                          ? 'bg-[#222228] text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {pill.label}
                    </button>
                  );
                })}
              </div>

              {/* Filters Popover Toggle */}
              <button
                type="button"
                aria-expanded={filtersOpen}
                aria-controls="global-filter-bar"
                onClick={onToggleFilters}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                  filtersOpen || secondaryFilterCount > 0
                    ? 'border-[#1197e2]/50 bg-[#1197e2]/10 text-[#1197e2]'
                    : 'border-[#222228] bg-[#101013] text-slate-300 hover:border-[#32323a]'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span className="tabular-nums">
                  Filters
                  {secondaryFilterCount > 0
                    ? ` (${secondaryFilterCount})`
                    : ''}
                </span>
              </button>
            </div>
          </div>

          {filterPopoverContent}
        </header>

        {bannerContent}

        <main
          id="main-content"
          tabIndex={-1}
          className="mx-auto w-full max-w-[1600px] flex-1 px-4 py-5 sm:px-6"
        >
          {children}
        </main>
      </div>
    </div>
  );
}
