export const NY_FED_EFFR_URL =
  'https://markets.newyorkfed.org/api/rates/unsecured/effr/last/1.json';
export const EFFR_CACHE_KEY = 'edgejournal_effr_cache_v1';
export const EFFR_CACHE_TTL_MS = 12 * 60 * 60 * 1000;

export interface LiveRiskFreeRate {
  ratePct: number;
  effectiveDate: string;
  source: 'NY Fed EFFR';
  fetchedAt: string;
}

export function parseNyFedEffrPayload(
  payload: unknown,
): { ratePct: number; effectiveDate: string } | null {
  if (!payload || typeof payload !== 'object') return null;
  const refRates = (payload as { refRates?: unknown }).refRates;
  if (!Array.isArray(refRates) || refRates.length === 0) return null;
  const first = refRates[0];
  if (!first || typeof first !== 'object') return null;
  const rawRate = (first as { percentRate?: unknown }).percentRate;
  if (
    typeof rawRate !== 'number' ||
    !Number.isFinite(rawRate) ||
    rawRate < 0 ||
    rawRate > 30
  ) {
    return null;
  }
  const rawDate = (first as { effectiveDate?: unknown }).effectiveDate;
  const effectiveDate =
    typeof rawDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawDate.trim())
      ? rawDate.trim()
      : '';
  return {
    ratePct: Number(rawRate.toFixed(2)),
    effectiveDate,
  };
}

export function readCachedRiskFreeRate(): LiveRiskFreeRate | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(EFFR_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<LiveRiskFreeRate>;
    if (
      !parsed ||
      typeof parsed.ratePct !== 'number' ||
      !Number.isFinite(parsed.ratePct) ||
      parsed.ratePct < 0 ||
      parsed.ratePct > 30 ||
      typeof parsed.fetchedAt !== 'string' ||
      Number.isNaN(Date.parse(parsed.fetchedAt))
    ) {
      return null;
    }
    const effectiveDate =
      typeof parsed.effectiveDate === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(parsed.effectiveDate)
        ? parsed.effectiveDate
        : '';
    return {
      ratePct: Number(parsed.ratePct.toFixed(2)),
      effectiveDate,
      source: 'NY Fed EFFR',
      fetchedAt: parsed.fetchedAt,
    };
  } catch {
    return null;
  }
}

export function writeCachedRiskFreeRate(entry: LiveRiskFreeRate): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(EFFR_CACHE_KEY, JSON.stringify(entry));
  } catch {
    // Ignore storage quota or restricted-mode errors
  }
}

export async function fetchLiveRiskFreeRate(options?: {
  force?: boolean;
  fetchImpl?: typeof fetch;
  nowMs?: number;
}): Promise<LiveRiskFreeRate | null> {
  const nowMs = options?.nowMs ?? Date.now();
  const cached = readCachedRiskFreeRate();
  if (
    !options?.force &&
    cached &&
    nowMs - Date.parse(cached.fetchedAt) < EFFR_CACHE_TTL_MS
  ) {
    return cached;
  }

  const fetchFn =
    options?.fetchImpl ?? (typeof fetch === 'function' ? fetch : null);
  if (!fetchFn) return cached;

  const controller =
    typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer =
    controller && typeof setTimeout === 'function'
      ? setTimeout(() => controller.abort(), 8000)
      : null;

  try {
    const res = await fetchFn(NY_FED_EFFR_URL, {
      cache: 'no-store',
      signal: controller?.signal,
    });
    if (!res.ok) return cached;
    const json = (await res.json()) as unknown;
    const parsed = parseNyFedEffrPayload(json);
    if (!parsed) return cached;
    const entry: LiveRiskFreeRate = {
      ratePct: parsed.ratePct,
      effectiveDate: parsed.effectiveDate,
      source: 'NY Fed EFFR',
      fetchedAt: new Date(nowMs).toISOString(),
    };
    writeCachedRiskFreeRate(entry);
    return entry;
  } catch {
    return cached;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}
