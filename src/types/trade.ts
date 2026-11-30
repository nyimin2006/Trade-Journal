export type SessionType = 'London' | 'NY';
export type SetupType = 'Setup 1' | 'Setup 2';
export type TradeStatus =
  | 'TP Hit'
  | 'SL Hit'
  | 'BE Hit'
  | 'Trailing SL'
  | 'Running';
export type ActiveTab = 'database' | 'analytics';
export type YesNoFilter = 'All' | 'Yes' | 'No';

export type M1ChartsTuple = [string, string, string, string, string];

export interface Trade {
  id?: number;
  dateTime: string;
  pair: string;
  session: SessionType;
  setup: SetupType;
  followedRules: boolean;
  aimedRR: number;
  closedRR?: number;
  maxPotentialRR?: number;
  reached3R: boolean;
  status: TradeStatus;
  actualGrowthR: number;
  m15Chart: string;
  m1Charts: M1ChartsTuple;
  notes: string;
}

export interface UserSettings {
  setup1Name: string;
  setup2Name: string;
  riskPercentPerTrade: number;
  googleClientId: string;
  autoBackupEnabled: boolean;
  lastBackupAt: string;
}

export interface GlobalFilters {
  pair: string;
  session: 'All' | SessionType;
  setup: 'All' | SetupType;
  status: 'All' | TradeStatus;
  reached3R: YesNoFilter;
  followedRules: YesNoFilter;
}

export interface ChartSlide {
  label: string;
  src: string;
  rawUrl?: string;
}

export const DEFAULT_PAIRS = [
  'XAUUSD',
  'EURUSD',
  'GBPUSD',
  'NAS100',
  'US30',
  'BTCUSD',
] as const;

export const EMPTY_M1_CHARTS: M1ChartsTuple = ['', '', '', '', ''];
