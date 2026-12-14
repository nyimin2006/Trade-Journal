export const DB_MAX_NOTE_LEN = 20_000;
export const DB_MAX_PAIR_LEN = 32;
export const DB_MAX_DATE_TIME_LEN = 40;
export const DB_MAX_DATE_KEY_LEN = 32;
export const DB_MAX_LABEL_LEN = 120;
export const DB_MAX_ACCOUNT_NAME_LEN = 120;
export const DB_MAX_ACCOUNT_DESC_LEN = 1000;
export const DB_MAX_STRATEGY_NAME_LEN = 120;
export const DB_MAX_LEGACY_ACCOUNT_LEN = 120;
export const DB_MAX_FINGERPRINT_LEN = 128;
export const DB_MAX_BRAND_NAME_LEN = 120;
export const DB_MAX_BRAND_SUBTITLE_LEN = 200;
export const DB_MAX_EXTERNAL_URL_LEN = 2048;
export const DB_MAX_TAGS_COUNT = 32;
export const DB_MAX_TAG_LEN = 64;

export function clampText(value: string, maxLen: number): string {
  return value.length > maxLen ? value.slice(0, maxLen) : value;
}
