import { describe, expect, test } from 'bun:test';
import {
  EFFR_CACHE_KEY,
  EFFR_CACHE_TTL_MS,
  fetchLiveRiskFreeRate,
  parseNyFedEffrPayload,
} from '../src/utils/riskFreeRate';

describe('NY Fed EFFR live risk-free rate', () => {

  test('parseNyFedEffrPayload parses official NY Fed EFFR JSON and rejects invalid payloads', () => {
    expect(
      parseNyFedEffrPayload({
        refRates: [
          {
            effectiveDate: '2026-12-23',
            type: 'EFFR',
            percentRate: 4.14,
          },
        ],
      }),
    ).toEqual({ ratePct: 4.14, effectiveDate: '2026-12-23' });

    expect(parseNyFedEffrPayload(null)).toBeNull();
    expect(parseNyFedEffrPayload({ refRates: [] })).toBeNull();
    expect(
      parseNyFedEffrPayload({ refRates: [{ percentRate: -1 }] }),
    ).toBeNull();
    expect(
      parseNyFedEffrPayload({ refRates: [{ percentRate: 35 }] }),
    ).toBeNull();
    expect(
      parseNyFedEffrPayload({ refRates: [{ percentRate: Number.NaN }] }),
    ).toBeNull();
  });

  test('fetchLiveRiskFreeRate fetches, caches for 12h, refreshes on force, and falls back to cache offline', async () => {
    const store = new Map<string, string>();
    const hadLocalStorage = typeof globalThis.localStorage !== 'undefined';
    if (!hadLocalStorage) {
      (globalThis as Record<string, unknown>).localStorage = {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
      };
    } else {
      localStorage.removeItem(EFFR_CACHE_KEY);
    }
    let calls = 0;
    const mockFetch = (async () => {
      calls += 1;
      return new Response(
        JSON.stringify({
          refRates: [{ effectiveDate: '2026-12-23', percentRate: 4.14 }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as unknown as typeof fetch;

    const t0 = Date.parse('2026-12-26T00:00:00Z');
    const first = await fetchLiveRiskFreeRate({
      fetchImpl: mockFetch,
      nowMs: t0,
    });
    expect(calls).toBe(1);
    expect(first?.ratePct).toBe(4.14);
    expect(first?.effectiveDate).toBe('2026-12-23');

    // Within 12h TTL: returns cache without calling fetch
    const cached = await fetchLiveRiskFreeRate({
      fetchImpl: mockFetch,
      nowMs: t0 + 60_000,
    });
    expect(calls).toBe(1);
    expect(cached?.ratePct).toBe(4.14);

    // Force refresh bypasses TTL
    const forced = await fetchLiveRiskFreeRate({
      force: true,
      fetchImpl: mockFetch,
      nowMs: t0 + 60_000,
    });
    expect(calls).toBe(2);
    expect(forced?.ratePct).toBe(4.14);

    // Network error after TTL falls back cleanly to cached entry
    const failingFetch = (async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    const fallback = await fetchLiveRiskFreeRate({
      fetchImpl: failingFetch,
      nowMs: t0 + EFFR_CACHE_TTL_MS + 1000,
    });
    expect(fallback?.ratePct).toBe(4.14);
  });
});
