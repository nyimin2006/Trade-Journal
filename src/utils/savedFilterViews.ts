import type { GlobalFilters } from '../types/trade';
import { INITIAL_FILTERS } from './tradeFilters';

export interface SavedFilterView {
  id: string;
  name: string;
  filters: GlobalFilters;
  createdAt: string;
}

export const SAVED_FILTER_VIEWS_STORAGE_KEY =
  'edgejournal_saved_filter_views_v1';
export const MAX_SAVED_VIEWS = 12;
export const MAX_VIEW_NAME_LEN = 32;

const FILTER_KEYS: readonly (keyof GlobalFilters)[] = [
  'pair',
  'direction',
  'session',
  'setup',
  'grade',
  'status',
  'followedRules',
  'marketCondition',
  'htfBias',
  'tag',
  'datePreset',
  'dateFrom',
  'dateTo',
];

function sanitizeFilters(raw: unknown): GlobalFilters {
  if (!raw || typeof raw !== 'object') return { ...INITIAL_FILTERS };
  const merged = { ...INITIAL_FILTERS };
  const rec = raw as Record<string, unknown>;
  for (const key of FILTER_KEYS) {
    if (typeof rec[key] === 'string') {
      (merged as Record<string, string>)[key] = rec[key] as string;
    }
  }
  return merged;
}

export function loadSavedFilterViews(): SavedFilterView[] {
  try {
    const raw = localStorage.getItem(SAVED_FILTER_VIEWS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is Record<string, unknown> =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as Record<string, unknown>).id === 'string' &&
          typeof (item as Record<string, unknown>).name === 'string',
      )
      .slice(0, MAX_SAVED_VIEWS)
      .map((item) => ({
        id: String(item.id),
        name: String(item.name).trim().slice(0, MAX_VIEW_NAME_LEN),
        filters: sanitizeFilters(item.filters),
        createdAt:
          typeof item.createdAt === 'string'
            ? item.createdAt
            : new Date().toISOString(),
      }))
      .filter((v) => v.name.length > 0);
  } catch {
    return [];
  }
}

function persistSavedFilterViews(views: SavedFilterView[]): void {
  try {
    localStorage.setItem(
      SAVED_FILTER_VIEWS_STORAGE_KEY,
      JSON.stringify(views.slice(0, MAX_SAVED_VIEWS)),
    );
  } catch {
    // Ignore storage quota or private mode errors
  }
}

export function saveFilterView(
  views: SavedFilterView[],
  rawName: string,
  filters: GlobalFilters,
): SavedFilterView[] {
  const name = rawName.trim().slice(0, MAX_VIEW_NAME_LEN);
  if (!name) return views;

  const cleanFilters = sanitizeFilters(filters);
  const existingIdx = views.findIndex(
    (v) => v.name.toLowerCase() === name.toLowerCase(),
  );

  let next: SavedFilterView[];
  if (existingIdx !== -1) {
    next = views.map((v, idx) =>
      idx === existingIdx ? { ...v, name, filters: cleanFilters } : v,
    );
  } else {
    const newView: SavedFilterView = {
      id: `view-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name,
      filters: cleanFilters,
      createdAt: new Date().toISOString(),
    };
    const trimmed =
      views.length >= MAX_SAVED_VIEWS
        ? views.slice(views.length - MAX_SAVED_VIEWS + 1)
        : views;
    next = [...trimmed, newView];
  }

  persistSavedFilterViews(next);
  return next;
}

export function deleteFilterView(
  views: SavedFilterView[],
  id: string,
): SavedFilterView[] {
  const next = views.filter((v) => v.id !== id);
  persistSavedFilterViews(next);
  return next;
}

export function clearSavedFilterViews(): void {
  try {
    localStorage.removeItem(SAVED_FILTER_VIEWS_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function filtersMatchView(a: GlobalFilters, b: GlobalFilters): boolean {
  return FILTER_KEYS.every((key) => a[key] === b[key]);
}
