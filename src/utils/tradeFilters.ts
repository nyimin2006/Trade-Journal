import type { GlobalFilters, Trade } from '../types/trade';
import { extractDateKey } from './quantMath';

export const INITIAL_FILTERS: GlobalFilters = {
  pair: 'All',
  direction: 'All',
  session: 'All',
  setup: 'All',
  grade: 'All',
  status: 'All',
  reached3R: 'All',
  followedRules: 'All',
  marketCondition: 'All',
  htfBias: 'All',
  tag: 'All',
  datePreset: 'All',
  dateFrom: '',
  dateTo: '',
};

export function toLocalDateStr(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function applySecondaryFilters(
  list: Trade[],
  filters: GlobalFilters,
): Trade[] {
  return list.filter((t) => {
    if (filters.pair !== 'All' && t.pair !== filters.pair) return false;
    if (filters.direction !== 'All' && t.direction !== filters.direction)
      return false;
    if (filters.session !== 'All' && t.session !== filters.session)
      return false;
    if (filters.setup !== 'All' && t.setup !== filters.setup) return false;
    if (filters.grade !== 'All' && t.grade !== filters.grade) return false;
    if (filters.status === '3R + Trailing SL') {
      if (!(t.status === 'Trailing SL' && t.reached3R)) return false;
    } else if (filters.status !== 'All' && t.status !== filters.status) {
      return false;
    }
    if (filters.reached3R === 'Yes' && !t.reached3R) return false;
    if (filters.reached3R === 'No' && t.reached3R) return false;
    if (filters.followedRules === 'Yes' && !t.followedRules) return false;
    if (filters.followedRules === 'No' && t.followedRules) return false;
    if (
      filters.marketCondition !== 'All' &&
      t.marketCondition !== filters.marketCondition
    )
      return false;
    if (filters.htfBias !== 'All' && t.htfBias !== filters.htfBias)
      return false;
    if (filters.tag !== 'All' && !(t.tags ?? []).includes(filters.tag))
      return false;
    return true;
  });
}

export function applyDatePresetFilter(
  list: Trade[],
  filters: GlobalFilters,
  now: Date = new Date(),
): Trade[] {
  if (filters.datePreset === 'All') return list;

  const todayStr = toLocalDateStr(now);

  let presetStart = '';
  if (filters.datePreset === '7D') {
    const d = new Date(now);
    d.setDate(d.getDate() - 6);
    presetStart = toLocalDateStr(d);
  } else if (filters.datePreset === '30D') {
    const d = new Date(now);
    d.setDate(d.getDate() - 29);
    presetStart = toLocalDateStr(d);
  } else if (filters.datePreset === '90D') {
    const d = new Date(now);
    d.setDate(d.getDate() - 89);
    presetStart = toLocalDateStr(d);
  } else if (filters.datePreset === 'This Month') {
    presetStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
  } else if (filters.datePreset === 'This Year') {
    presetStart = `${now.getFullYear()}-01-01`;
  }

  return list.filter((t) => {
    const tradeDay = extractDateKey(t.dateTime) || t.dateTime.slice(0, 10);
    if (filters.datePreset === 'Custom') {
      if (filters.dateFrom && tradeDay < filters.dateFrom) return false;
      if (filters.dateTo && tradeDay > filters.dateTo) return false;
      return true;
    }
    if (presetStart && tradeDay < presetStart) return false;
    if (tradeDay > todayStr) return false;
    return true;
  });
}
