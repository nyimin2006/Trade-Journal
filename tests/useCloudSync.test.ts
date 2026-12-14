import { describe, expect, test } from 'bun:test';
import {
  clearSharedDeleteGuard,
  createInitialSyncInfo,
  readSharedDeleteGuard,
  writeSharedDeleteGuard,
} from '../src/hooks/useCloudSync';

function createMemoryStorage() {
  const store = new Map<string, string>();
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  };
}

function withMockedStorage(fn: () => void): void {
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: createMemoryStorage(),
  });
  try {
    fn();
  } finally {
    if (prevDescriptor) {
      Object.defineProperty(globalThis, 'localStorage', prevDescriptor);
    } else {
      delete (globalThis as Record<string, unknown>).localStorage;
    }
  }
}

describe('useCloudSync pure helpers', () => {
  test('writeSharedDeleteGuard and readSharedDeleteGuard round-trip active guard', () => {
    withMockedStorage(() => {
      const future = Date.now() + 30_000;
      writeSharedDeleteGuard(future, 'tab-1');
      expect(readSharedDeleteGuard()).toEqual({ until: future, token: 'tab-1' });
    });
  });

  test('readSharedDeleteGuard clears expired or malformed entries', () => {
    withMockedStorage(() => {
      writeSharedDeleteGuard(Date.now() - 1000, 'expired');
      expect(readSharedDeleteGuard()).toEqual({ until: 0, token: '' });
      expect(localStorage.getItem('edgejournal_delete_guard_v1')).toBeNull();

      localStorage.setItem('edgejournal_delete_guard_v1', 'not-a-number:tok');
      expect(readSharedDeleteGuard()).toEqual({ until: 0, token: '' });
      expect(localStorage.getItem('edgejournal_delete_guard_v1')).toBeNull();
    });
  });

  test('clearSharedDeleteGuard respects expectedToken', () => {
    withMockedStorage(() => {
      const future = Date.now() + 30_000;
      writeSharedDeleteGuard(future, 'tab-a');

      clearSharedDeleteGuard('tab-b');
      expect(readSharedDeleteGuard().token).toBe('tab-a');

      clearSharedDeleteGuard('tab-a');
      expect(readSharedDeleteGuard()).toEqual({ until: 0, token: '' });

      writeSharedDeleteGuard(future, 'tab-c');
      clearSharedDeleteGuard();
      expect(readSharedDeleteGuard()).toEqual({ until: 0, token: '' });
    });
  });

  test('createInitialSyncInfo reflects navigator.onLine', () => {
    const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
    try {
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: { onLine: false },
      });
      expect(createInitialSyncInfo().state).toBe('offline');

      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: { onLine: true },
      });
      expect(createInitialSyncInfo().state).toBe('synced');
    } finally {
      if (prevDescriptor) {
        Object.defineProperty(globalThis, 'navigator', prevDescriptor);
      } else {
        delete (globalThis as Record<string, unknown>).navigator;
      }
    }
  });
});
