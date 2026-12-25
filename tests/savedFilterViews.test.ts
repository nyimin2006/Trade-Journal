import { describe, expect, test } from 'bun:test';
import {
  clearSavedFilterViews,
  deleteFilterView,
  filtersMatchView,
  loadSavedFilterViews,
  MAX_SAVED_VIEWS,
  SAVED_FILTER_VIEWS_STORAGE_KEY,
  saveFilterView,
} from '../src/utils/savedFilterViews';
import { INITIAL_FILTERS } from '../src/utils/tradeFilters';

function withMockedLocalStorage(fn: (store: Map<string, string>) => void): void {
  const store = new Map<string, string>();
  const prevDescriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    'localStorage',
  );
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    },
  });
  try {
    fn(store);
  } finally {
    if (prevDescriptor) {
      Object.defineProperty(globalThis, 'localStorage', prevDescriptor);
    } else {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  }
}

describe('savedFilterViews', () => {
  test('saves, loads, updates case-insensitively, and deletes views', () => {
    withMockedLocalStorage(() => {
      expect(loadSavedFilterViews()).toEqual([]);

      const londonFilters = { ...INITIAL_FILTERS, session: 'London' as const };
      let views = saveFilterView([], 'London Session', londonFilters);
      expect(views.length).toBe(1);
      expect(loadSavedFilterViews().length).toBe(1);
      expect(filtersMatchView(londonFilters, views[0].filters)).toBe(true);

      const nyFilters = { ...INITIAL_FILTERS, session: 'NY' as const };
      views = saveFilterView(views, 'london session', nyFilters);
      expect(views.length).toBe(1);
      expect(views[0].filters.session).toBe('NY');

      views = deleteFilterView(views, views[0].id);
      expect(views).toEqual([]);
      expect(loadSavedFilterViews()).toEqual([]);

      views = saveFilterView([], 'Temp View', nyFilters);
      expect(loadSavedFilterViews().length).toBe(1);
      clearSavedFilterViews();
      expect(loadSavedFilterViews()).toEqual([]);
    });
  });

  test('caps saved views at MAX_SAVED_VIEWS and recovers from corrupt JSON', () => {
    withMockedLocalStorage((store) => {
      store.set(SAVED_FILTER_VIEWS_STORAGE_KEY, '{broken json');
      expect(loadSavedFilterViews()).toEqual([]);

      let views = loadSavedFilterViews();
      for (let i = 1; i <= MAX_SAVED_VIEWS + 3; i += 1) {
        views = saveFilterView(views, `View ${i}`, {
          ...INITIAL_FILTERS,
          pair: `PAIR${i}`,
        });
      }
      expect(views.length).toBe(MAX_SAVED_VIEWS);
      expect(views[0].name).toBe('View 4');
    });
  });
});
