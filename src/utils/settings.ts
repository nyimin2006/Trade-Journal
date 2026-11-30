import type { UserSettings } from '../types/trade';

const SETTINGS_KEY = 'trade_journal_settings_v1';

export const DEFAULT_SETTINGS: UserSettings = {
  setup1Name: 'Setup 1',
  setup2Name: 'Setup 2',
  riskPercentPerTrade: 1,
  googleClientId:
    '502854812988-pq42m0gj7tohelgat5vvmsrgmijio7i6.apps.googleusercontent.com',
  autoBackupEnabled: true,
  lastBackupAt: '',
};

export function loadSettings(): UserSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<UserSettings>;
    return {
      setup1Name:
        typeof parsed.setup1Name === 'string' && parsed.setup1Name.trim()
          ? parsed.setup1Name.trim()
          : DEFAULT_SETTINGS.setup1Name,
      setup2Name:
        typeof parsed.setup2Name === 'string' && parsed.setup2Name.trim()
          ? parsed.setup2Name.trim()
          : DEFAULT_SETTINGS.setup2Name,
      riskPercentPerTrade:
        typeof parsed.riskPercentPerTrade === 'number' &&
        Number.isFinite(parsed.riskPercentPerTrade) &&
        parsed.riskPercentPerTrade > 0
          ? parsed.riskPercentPerTrade
          : DEFAULT_SETTINGS.riskPercentPerTrade,
      googleClientId:
        typeof parsed.googleClientId === 'string' &&
        parsed.googleClientId.trim()
          ? parsed.googleClientId.trim()
          : DEFAULT_SETTINGS.googleClientId,
      autoBackupEnabled:
        typeof parsed.autoBackupEnabled === 'boolean'
          ? parsed.autoBackupEnabled
          : DEFAULT_SETTINGS.autoBackupEnabled,
      lastBackupAt:
        typeof parsed.lastBackupAt === 'string'
          ? parsed.lastBackupAt
          : DEFAULT_SETTINGS.lastBackupAt,
    };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: UserSettings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

export function getSetupLabel(setup: 'Setup 1' | 'Setup 2', settings: UserSettings): string {
  return setup === 'Setup 1' ? settings.setup1Name : settings.setup2Name;
}
