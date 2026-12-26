import {
  ALL_LIVE_ACCOUNTS_ID,
  DEFAULT_CHECKLIST_RULES,
  type AppTheme,
  type OperatingMode,
  type SetupType,
  type UserSettings,
} from '../types/trade';
import {
  clampText,
  DB_MAX_BRAND_NAME_LEN,
  DB_MAX_BRAND_SUBTITLE_LEN,
  DB_MAX_LABEL_LEN,
  DB_MAX_NOTE_LEN,
} from '../lib/dbLimits';

const SETTINGS_KEY = 'trade_journal_settings_v1';

export const DEFAULT_SETTINGS: UserSettings = {
  brandName: 'EdgeJournal',
  brandSubtitle: 'Forex & Crypto Execution Tracker',
  theme: 'obsidian',
  activeMode: 'rr',
  activeAccountId: null,
  setup1Name: 'Classical',
  setup2Name: 'Bias Manipulation',
  setup3Name: 'Sniper Entry',
  setup1Definition: '',
  setup2Definition: '',
  setup3Definition: '',
  riskPercentPerTrade: 1,
  riskFreeRatePct: 4.14,
  riskFreeRateAuto: true,
  partialTriggerR: 3,
  partialClosePct: 100,
  remindBackupOnLeave: true,
  maxDailyLossR: 0,
  maxOverallDrawdownR: 0,
  maxTradesPerDay: 0,
  checklistRules: [...DEFAULT_CHECKLIST_RULES],
};

function resolveSetupName(
  raw: unknown,
  legacyDefault: string,
  newDefault: string,
): string {
  if (typeof raw !== 'string') return newDefault;
  const trimmed = clampText(raw.trim(), DB_MAX_LABEL_LEN);
  if (!trimmed || trimmed === legacyDefault) return newDefault;
  return trimmed;
}

function sanitizeStringList(
  raw: unknown,
  fallback: readonly string[],
): string[] {
  if (!Array.isArray(raw)) return [...fallback];
  const cleaned = Array.from(
    new Set(
      raw
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim().slice(0, DB_MAX_LABEL_LEN))
        .filter(Boolean),
    ),
  ).slice(0, 50);
  return cleaned.length > 0 ? cleaned : [...fallback];
}

function sanitizePositiveNumber(
  raw: unknown,
  fallback: number,
  max = 9999.99,
): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const rounded = Number(raw.toFixed(2));
    if (rounded > 0 && rounded <= max) {
      return rounded;
    }
  }
  return fallback;
}

function sanitizeNonNegativeNumber(
  raw: unknown,
  fallback: number,
  max = 999999.99,
): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const rounded = Number(raw.toFixed(2));
    if (rounded >= 0 && rounded <= max) {
      return Object.is(rounded, -0) ? 0 : rounded;
    }
  }
  return fallback;
}

function sanitizePct(raw: unknown, fallback: number): number {
  if (
    typeof raw === 'number' &&
    Number.isFinite(raw) &&
    raw >= 0 &&
    raw <= 100
  ) {
    return Number(raw.toFixed(2));
  }
  return fallback;
}

function sanitizeTheme(raw: unknown): AppTheme {
  if (raw === 'obsidian' || raw === 'midnight' || raw === 'light') return raw;
  return 'obsidian';
}

function sanitizeMode(raw: unknown): OperatingMode {
  return raw === 'live_account' ? 'live_account' : 'rr';
}

function cloneSettings(s: UserSettings): UserSettings {
  return {
    ...s,
    checklistRules: [...s.checklistRules],
  };
}

/**
 * Sanitizes raw user settings from localStorage, cloud sync, or JSON backups
 * against numeric/enum bounds and preserves valid fallbacks.
 */
export function sanitizeUserSettings(
  raw: unknown,
  fallback: UserSettings = DEFAULT_SETTINGS,
): UserSettings {
  if (!raw || typeof raw !== 'object') return cloneSettings(fallback);
  const parsed = raw as Partial<UserSettings> & {
    maxDailyLossPct?: number;
    maxOverallDrawdownPct?: number;
  };

  const riskPct = sanitizePositiveNumber(
    parsed.riskPercentPerTrade,
    fallback.riskPercentPerTrade,
    9999.99,
  );

  // Migrate legacy % guardrails to R if new R fields aren't saved yet
  const migratedDailyLossR =
    typeof parsed.maxDailyLossR === 'number'
      ? parsed.maxDailyLossR
      : typeof parsed.maxDailyLossPct === 'number' &&
          parsed.maxDailyLossPct > 0 &&
          riskPct > 0
        ? Number((parsed.maxDailyLossPct / riskPct).toFixed(2))
        : fallback.maxDailyLossR;

  const migratedOverallDdR =
    typeof parsed.maxOverallDrawdownR === 'number'
      ? parsed.maxOverallDrawdownR
      : typeof parsed.maxOverallDrawdownPct === 'number' &&
          parsed.maxOverallDrawdownPct > 0 &&
          riskPct > 0
        ? Number((parsed.maxOverallDrawdownPct / riskPct).toFixed(2))
        : fallback.maxOverallDrawdownR;

  const activeAccountId =
    parsed.activeAccountId === null
      ? null
      : typeof parsed.activeAccountId === 'string' &&
          parsed.activeAccountId.trim()
        ? parsed.activeAccountId === ALL_LIVE_ACCOUNTS_ID
          ? ALL_LIVE_ACCOUNTS_ID
          : parsed.activeAccountId.trim()
        : parsed.activeAccountId === undefined
          ? fallback.activeAccountId
          : null;

  return {
    brandName:
      typeof parsed.brandName === 'string' && parsed.brandName.trim()
        ? clampText(parsed.brandName.trim(), DB_MAX_BRAND_NAME_LEN)
        : clampText(fallback.brandName, DB_MAX_BRAND_NAME_LEN),
    brandSubtitle:
      typeof parsed.brandSubtitle === 'string' && parsed.brandSubtitle.trim()
        ? clampText(parsed.brandSubtitle.trim(), DB_MAX_BRAND_SUBTITLE_LEN)
        : clampText(fallback.brandSubtitle, DB_MAX_BRAND_SUBTITLE_LEN),
    theme:
      parsed.theme === 'obsidian' ||
      parsed.theme === 'midnight' ||
      parsed.theme === 'light'
        ? sanitizeTheme(parsed.theme)
        : fallback.theme,
    activeMode:
      parsed.activeMode === 'rr' || parsed.activeMode === 'live_account'
        ? sanitizeMode(parsed.activeMode)
        : fallback.activeMode,
    activeAccountId,
    setup1Name:
      parsed.setup1Name === undefined
        ? fallback.setup1Name
        : resolveSetupName(parsed.setup1Name, 'Setup 1', fallback.setup1Name),
    setup2Name:
      parsed.setup2Name === undefined
        ? fallback.setup2Name
        : resolveSetupName(parsed.setup2Name, 'Setup 2', fallback.setup2Name),
    setup3Name:
      parsed.setup3Name === undefined
        ? fallback.setup3Name
        : resolveSetupName(parsed.setup3Name, 'Setup 3', fallback.setup3Name),
    setup1Definition:
      typeof parsed.setup1Definition === 'string'
        ? clampText(parsed.setup1Definition, DB_MAX_NOTE_LEN)
        : (fallback.setup1Definition ?? ''),
    setup2Definition:
      typeof parsed.setup2Definition === 'string'
        ? clampText(parsed.setup2Definition, DB_MAX_NOTE_LEN)
        : (fallback.setup2Definition ?? ''),
    setup3Definition:
      typeof parsed.setup3Definition === 'string'
        ? clampText(parsed.setup3Definition, DB_MAX_NOTE_LEN)
        : (fallback.setup3Definition ?? ''),
    riskPercentPerTrade: riskPct,
    riskFreeRatePct: sanitizeNonNegativeNumber(
      parsed.riskFreeRatePct,
      fallback.riskFreeRatePct ?? DEFAULT_SETTINGS.riskFreeRatePct ?? 4.14,
      100,
    ),
    riskFreeRateAuto:
      typeof parsed.riskFreeRateAuto === 'boolean'
        ? parsed.riskFreeRateAuto
        : (fallback.riskFreeRateAuto ?? true),
    partialTriggerR: sanitizePositiveNumber(
      parsed.partialTriggerR,
      fallback.partialTriggerR,
      9999.99,
    ),
    partialClosePct: sanitizePct(
      parsed.partialClosePct,
      fallback.partialClosePct,
    ),
    remindBackupOnLeave:
      typeof parsed.remindBackupOnLeave === 'boolean'
        ? parsed.remindBackupOnLeave
        : fallback.remindBackupOnLeave,
    maxDailyLossR: sanitizeNonNegativeNumber(
      migratedDailyLossR,
      fallback.maxDailyLossR,
      999999.99,
    ),
    maxOverallDrawdownR: sanitizeNonNegativeNumber(
      migratedOverallDdR,
      fallback.maxOverallDrawdownR,
      999999.99,
    ),
    maxTradesPerDay:
      typeof parsed.maxTradesPerDay === 'number' &&
      Number.isFinite(parsed.maxTradesPerDay) &&
      parsed.maxTradesPerDay >= 0
        ? Math.min(2147483647, Math.floor(parsed.maxTradesPerDay))
        : fallback.maxTradesPerDay,
    checklistRules: sanitizeStringList(
      parsed.checklistRules,
      fallback.checklistRules.length > 0
        ? fallback.checklistRules
        : DEFAULT_CHECKLIST_RULES,
    ),
    updatedAt:
      typeof parsed.updatedAt === 'string' &&
      parsed.updatedAt.trim() !== '' &&
      !Number.isNaN(Date.parse(parsed.updatedAt))
        ? parsed.updatedAt
        : fallback.updatedAt,
  };
}

export function loadSettings(): UserSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return cloneSettings(DEFAULT_SETTINGS);
    return sanitizeUserSettings(JSON.parse(raw), DEFAULT_SETTINGS);
  } catch {
    return cloneSettings(DEFAULT_SETTINGS);
  }
}

export function saveSettings(
  settings: UserSettings,
  opts?: { markExplicit?: boolean },
): void {
  const stamped: UserSettings = {
    ...settings,
    updatedAt: settings.updatedAt ?? new Date().toISOString(),
  };
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(stamped));
    if (opts?.markExplicit) {
      localStorage.setItem('trade_journal_settings_explicit_v1', '1');
    }
  } catch {
    // Ignore storage quota or restricted-mode errors
  }
}

export function hasExplicitSavedSettings(): boolean {
  try {
    return localStorage.getItem('trade_journal_settings_explicit_v1') === '1';
  } catch {
    return false;
  }
}

export function resetSavedSettings(): UserSettings {
  try {
    localStorage.removeItem(SETTINGS_KEY);
    localStorage.removeItem('trade_journal_settings_explicit_v1');
  } catch {
    // Ignore storage errors
  }
  return {
    ...DEFAULT_SETTINGS,
    checklistRules: [...DEFAULT_SETTINGS.checklistRules],
    updatedAt: undefined,
  };
}

export function getSetupLabel(setup: SetupType, settings: UserSettings): string {
  if (setup === 'Setup 1') return settings.setup1Name;
  if (setup === 'Setup 2') return settings.setup2Name;
  return settings.setup3Name;
}

export interface PlaybookDefinitions {
  def1: string;
  def2: string;
  def3: string;
}

export function reconcilePlaybookDefinitions(
  draft: PlaybookDefinitions,
  lastSynced: PlaybookDefinitions,
  incoming: PlaybookDefinitions,
): { nextDraft: PlaybookDefinitions; nextSynced: PlaybookDefinitions } {
  return {
    nextDraft: {
      def1: draft.def1 === lastSynced.def1 ? incoming.def1 : draft.def1,
      def2: draft.def2 === lastSynced.def2 ? incoming.def2 : draft.def2,
      def3: draft.def3 === lastSynced.def3 ? incoming.def3 : draft.def3,
    },
    nextSynced: { ...incoming },
  };
}
