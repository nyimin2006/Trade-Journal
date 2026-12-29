import { describe, expect, test } from 'bun:test';
import type { Trade } from '../src/types/trade';
import {
  INITIAL_FILTERS,
  applyDatePresetFilter,
  applySecondaryFilters,
} from '../src/utils/tradeFilters';

function makeTrade(overrides: Partial<Trade> = {}): Trade {
  return {
    id: 1,
    uuid: '11111111-1111-4111-8111-111111111111',
    mode: 'rr',
    accountId: null,
    dateTime: '2026-12-10T09:00',
    pair: 'XAUUSD',
    direction: 'Long',
    session: 'London',
    setup: 'Setup 1',
    grade: 'A+',
    followedRules: true,
    aimedRR: 3,
    reached3R: true,
    status: 'TP Hit',
    actualGrowthR: 3,
    marketCondition: 'Trending',
    htfBias: 'Bullish',
    m15Chart: '',
    m1Charts: ['', '', '', '', ''],
    tags: ['Clean'],
    notes: '',
    ...overrides,
  };
}

describe('tradeFilters', () => {
  test('applySecondaryFilters filters by pair, direction, all 4 sessions, setup, grade, status, rules, condition, htfBias, and tag', () => {
    const trades = [
      makeTrade({ id: 1, pair: 'XAUUSD', direction: 'Long', session: 'London', setup: 'Setup 1', grade: 'A+', status: 'TP Hit', reached3R: true, followedRules: true, marketCondition: 'Trending', htfBias: 'Bullish', tags: ['Clean'] }),
      makeTrade({ id: 2, pair: 'EURUSD', direction: 'Short', session: 'Asia', setup: 'Setup 2', grade: 'B', status: 'Trailing SL', reached3R: true, followedRules: false, marketCondition: 'Ranging', htfBias: 'Bearish', tags: ['FOMO'] }),
      makeTrade({ id: 3, pair: 'GBPUSD', direction: 'Long', session: 'Sydney', setup: 'Setup 3', grade: 'C', status: 'SL Hit', reached3R: false, followedRules: false, marketCondition: 'Volatile', htfBias: 'Neutral', tags: [] }),
    ];

    expect(applySecondaryFilters(trades, { ...INITIAL_FILTERS, session: 'Asia' }).map((t) => t.id)).toEqual([2]);
    expect(applySecondaryFilters(trades, { ...INITIAL_FILTERS, session: 'Sydney' }).map((t) => t.id)).toEqual([3]);
    expect(applySecondaryFilters(trades, { ...INITIAL_FILTERS, status: 'Trailing SL' }).map((t) => t.id)).toEqual([2]);
    expect(applySecondaryFilters(trades, { ...INITIAL_FILTERS, status: '3R + Trailing SL' }).map((t) => t.id)).toEqual([2]);
    expect(applySecondaryFilters(trades, { ...INITIAL_FILTERS, followedRules: 'No', tag: 'FOMO' }).map((t) => t.id)).toEqual([2]);
    expect(applySecondaryFilters(trades, { ...INITIAL_FILTERS, pair: 'GBPUSD', marketCondition: 'Volatile', htfBias: 'Neutral' }).map((t) => t.id)).toEqual([3]);
  });

  test('applyDatePresetFilter handles All, 7D, 30D, 90D, This Month, This Year, Custom, and inverted custom dates', () => {
    const now = new Date(2026, 11, 14, 10, 0, 0); // Dec 14, 2026
    const trades = [
      makeTrade({ id: 1, dateTime: '2026-12-14T09:00' }), // today
      makeTrade({ id: 2, dateTime: '2026-12-08T09:00' }), // 7D boundary (Dec 8..14)
      makeTrade({ id: 3, dateTime: '2026-11-20T09:00' }), // within 30D
      makeTrade({ id: 4, dateTime: '2026-10-01T09:00' }), // within 90D & This Year
      makeTrade({ id: 5, dateTime: '2025-12-20T09:00' }), // last year
    ];

    expect(applyDatePresetFilter(trades, { ...INITIAL_FILTERS, datePreset: 'All' }, now)).toHaveLength(5);
    expect(applyDatePresetFilter(trades, { ...INITIAL_FILTERS, datePreset: '7D' }, now).map((t) => t.id)).toEqual([1, 2]);
    expect(applyDatePresetFilter(trades, { ...INITIAL_FILTERS, datePreset: '30D' }, now).map((t) => t.id)).toEqual([1, 2, 3]);
    expect(applyDatePresetFilter(trades, { ...INITIAL_FILTERS, datePreset: '90D' }, now).map((t) => t.id)).toEqual([1, 2, 3, 4]);
    expect(applyDatePresetFilter(trades, { ...INITIAL_FILTERS, datePreset: 'This Month' }, now).map((t) => t.id)).toEqual([1, 2]);
    expect(applyDatePresetFilter(trades, { ...INITIAL_FILTERS, datePreset: 'This Year' }, now).map((t) => t.id)).toEqual([1, 2, 3, 4]);
    expect(applyDatePresetFilter(trades, { ...INITIAL_FILTERS, datePreset: 'Custom', dateFrom: '2026-10-01', dateTo: '2026-12-08' }, now).map((t) => t.id)).toEqual([2, 3, 4]);
    expect(applyDatePresetFilter(trades, { ...INITIAL_FILTERS, datePreset: 'Custom', dateFrom: '2026-12-10', dateTo: '2026-12-01' }, now)).toEqual([]);
  });
});
