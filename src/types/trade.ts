export type OperatingMode = 'rr' | 'live_account';
export const ALL_LIVE_ACCOUNTS_ID = 'ALL_LIVE';

export type SyncState = 'synced' | 'syncing' | 'offline' | 'error';
export type RecordSyncStatus = 'synced' | 'pending' | 'error';

export type AttachmentSlot =
  | 'm15'
  | 'm1_0'
  | 'm1_1'
  | 'm1_2'
  | 'm1_3'
  | 'm1_4';

export type SessionType = 'Asia' | 'London' | 'NY' | 'Sydney';

export const SESSIONS: readonly SessionType[] = [
  'Asia',
  'London',
  'NY',
  'Sydney',
] as const;
export type SetupType = 'Setup 1' | 'Setup 2' | 'Setup 3';
export type TradeStatus =
  | 'TP Hit'
  | 'SL Hit'
  | 'BE Hit'
  | 'Trailing SL'
  | 'Running';
export type TradeDirection = 'Long' | 'Short';
export type TradeGrade = 'A+' | 'A' | 'B' | 'C';
export type DailyNoteMood = 'Disciplined' | 'Neutral' | 'Tilted';
export type ActiveTab = 'dashboard' | 'database' | 'analytics' | 'playbook' | 'summary';
export type AppTheme = 'obsidian' | 'midnight' | 'light';
export type YesNoFilter = 'All' | 'Yes' | 'No';

export type MarketCondition =
  | 'Trending'
  | 'Ranging'
  | 'Volatile'
  | 'Consolidating';
export type HtfBias = 'Bullish' | 'Bearish' | 'Neutral';
export type LiquidityState = 'Swept' | 'Unswept' | 'Target Reached';
export type MarketStructure = 'BOS' | 'MSS' | 'Consolidation' | 'Other';
export type NewsImpact = 'Normal' | 'High-Impact';

export type DateRangePreset =
  | 'All'
  | '7D'
  | '30D'
  | '90D'
  | 'This Month'
  | 'This Year'
  | 'Custom';

export type M1ChartsTuple = [string, string, string, string, string];

export interface TradingAccount {
  id: string;
  name: string;
  description: string;
  isArchived: boolean;
  archivedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
  syncStatus?: RecordSyncStatus;
}

export interface TradeAttachment {
  id: string;
  tradeUuid: string;
  slot: AttachmentSlot;
  sortOrder: number;
  label: string;
  sourceType: 'r2' | 'external_url' | 'local_pending';
  r2Key?: string | null;
  replacedR2Key?: string | null;
  externalUrl?: string | null;
  localDataUrl?: string | null;
  mimeType?: string;
  byteSize?: number;
  sha256?: string;
  uploadStatus: 'uploaded' | 'pending' | 'uploading' | 'failed';
  updatedAt: string;
  deletedAt?: string | null;
}

export interface AppMetaEntry {
  key: string;
  value: unknown;
}

export interface DailyNote {
  key?: string;
  date: string; // 'YYYY-MM-DD' or 'WEEK-YYYY-MM-DD'
  uuid?: string;
  mode?: OperatingMode;
  accountId?: string | null;
  note: string;
  mood?: DailyNoteMood;
  updatedAt: string;
  deletedAt?: string | null;
  syncStatus?: RecordSyncStatus;
}

export interface Trade {
  id?: number;
  uuid?: string;
  mode?: OperatingMode;
  accountId?: string | null;
  legacyAccountLabel?: string;
  importFingerprint?: string;
  dateTime: string;
  closedAt?: string;
  pair: string;
  direction?: TradeDirection;
  session: SessionType;
  setup: SetupType;
  strategyName?: string;
  grade?: TradeGrade;
  followedRules: boolean;
  checklist?: Record<string, boolean>;
  aimedRR: number;
  closedRR?: number;
  reached3R: boolean;
  status: TradeStatus;
  actualGrowthR: number;
  m15Chart: string;
  m1Charts: M1ChartsTuple;
  attachmentKeys?: Partial<Record<AttachmentSlot, string>>;
  marketCondition?: MarketCondition;
  htfBias?: HtfBias;
  liquidityState?: LiquidityState;
  marketStructure?: MarketStructure;
  newsImpact?: NewsImpact;
  tags?: string[];
  notes: string;
  version?: number;
  updatedAt?: string;
  deletedAt?: string | null;
  syncStatus?: RecordSyncStatus;
}

export interface UserSettings {
  brandName: string;
  brandSubtitle: string;
  theme: AppTheme;
  activeMode: OperatingMode;
  activeAccountId: string | null;
  setup1Name: string;
  setup2Name: string;
  setup3Name: string;
  setup1Definition?: string;
  setup2Definition?: string;
  setup3Definition?: string;
  riskPercentPerTrade: number; // Strictly for optional theoretical % simulation
  riskFreeRatePct?: number; // Annual risk-free rate (%) for Sharpe Ratio (auto-synced to NY Fed EFFR)
  riskFreeRateAuto?: boolean; // Auto-sync Risk-Free Rate to live NY Fed EFFR
  partialTriggerR: number;
  partialClosePct: number;
  remindBackupOnLeave: boolean;
  maxDailyLossR: number;
  maxOverallDrawdownR: number;
  maxTradesPerDay: number;
  checklistRules: string[];
  updatedAt?: string;
}

export interface GlobalFilters {
  pair: string;
  direction: 'All' | TradeDirection;
  session: 'All' | SessionType;
  setup: 'All' | SetupType;
  grade: 'All' | TradeGrade;
  status: 'All' | TradeStatus | '3R + Trailing SL';
  followedRules: YesNoFilter;
  marketCondition: 'All' | MarketCondition;
  htfBias: 'All' | HtfBias;
  tag: string;
  datePreset: DateRangePreset;
  dateFrom: string;
  dateTo: string;
}

export interface ChartSlide {
  label: string;
  src: string;
  rawUrl?: string;
  r2Key?: string;
}

export const TRADE_GRADES: readonly TradeGrade[] = ['A+', 'A', 'B', 'C'] as const;

export const MARKET_CONDITIONS: readonly MarketCondition[] = [
  'Trending',
  'Ranging',
  'Volatile',
  'Consolidating',
] as const;

export const HTF_BIASES: readonly HtfBias[] = [
  'Bullish',
  'Bearish',
  'Neutral',
] as const;

export const LIQUIDITY_STATES: readonly LiquidityState[] = [
  'Swept',
  'Unswept',
  'Target Reached',
] as const;

export const MARKET_STRUCTURES: readonly MarketStructure[] = [
  'BOS',
  'MSS',
  'Consolidation',
  'Other',
] as const;

export const NEWS_IMPACTS: readonly NewsImpact[] = [
  'Normal',
  'High-Impact',
] as const;

export const DEFAULT_CHECKLIST_RULES = [
  'HTF Bias Aligned',
  'Liquidity Sweep',
  '1M Entry Confirmation',
  'No High-Impact News',
  'Valid Session Window',
] as const;

export const DEFAULT_PAIRS = [
  'XAUUSD',
  'EURUSD',
  'GBPUSD',
  'NAS100',
  'US30',
  'BTCUSD',
] as const;

export const DEFAULT_TAGS = [
  'A+ Setup',
  'Early Entry',
  'Late Entry',
  'Premature Exit',
  'Overtrading',
  'Revenge Trading',
  'Moved Stop',
  'Failed Confirmation',
  'Missed Opportunity',
  'FOMO',
  'News Volatility',
] as const;

export const EMPTY_M1_CHARTS: M1ChartsTuple = ['', '', '', '', ''];
