import { describe, expect, spyOn, test } from 'bun:test';
import {
  compareDateTimeStrings,
  computeQuantSummary,
  formatFixed,
  runMonteCarloSimulation,
} from '../src/utils/quantMath';
import { isSafeHttpUrl, sanitizeChartSource } from '../src/utils/image';
import { parseImportedBackup } from '../src/utils/jsonBackup';
import {
  clearBackupR2Cache,
  hydrateTradesForBackup,
} from '../src/lib/backupHydration';
import {
  clearLocalJournalData,
  clearStaleSignedOutUserData,
  computePreparedAttachmentsForTrade,
  ensureLocalUserScope,
  invalidateLocalScopeEpoch,
  isLocalDbUserScopeMatching,
  runCloudSync,
} from '../src/lib/cloudSync';
import {
  deleteRowsInChunksDetailed,
  reconcileAttachmentSlotConflict,
} from '../src/lib/syncHelpers';
import * as r2MediaModule from '../src/lib/r2Media';
import * as supabaseModule from '../src/lib/supabaseClient';
import {
  DEFAULT_SETTINGS,
  loadSettings,
  reconcilePlaybookDefinitions,
  sanitizeUserSettings,
  saveSettings,
} from '../src/utils/settings';
import { db } from '../src/db/database';
import { ErrorBoundary } from '../src/components/ErrorBoundary';
import { buildSampleDataset } from '../src/utils/sampleTrades';
import {
  DB_MAX_DATE_KEY_LEN,
  DB_MAX_NOTE_LEN,
  DB_MAX_PAIR_LEN,
  DB_MAX_STRATEGY_NAME_LEN,
  DB_MAX_TAG_LEN,
  DB_MAX_TAGS_COUNT,
} from '../src/lib/dbLimits';
import { isValidBase64DataImage } from '../src/utils/image';
import type { Trade, TradeAttachment } from '../src/types/trade';

describe('cold-audit regression fixes', () => {
  test('Monte Carlo fixed mode converts ddLimitPct to R using riskPct', () => {
    const res = runMonteCarloSimulation([-1, -1, -1, -1, -1], {
      horizon: 5,
      simulations: 20,
      riskPct: 2,
      ddLimitPct: 10,
      mode: 'fixed',
      seed: 7,
    });
    expect(res.probBreachLimitPct).toBe(100);
  });

  test('formatFixed never renders negative zero', () => {
    expect(formatFixed(-0.0001)).toBe('0.00');
    expect(formatFixed(-0.04, 1)).toBe('0.0');
    expect(formatFixed(-1.234)).toBe('-1.23');
  });

  test('compareDateTimeStrings treats space and T separators equally', () => {
    const list = ['2026-12-05T10:00', '2026-12-05 09:00', '2026-12-05 11:00'];
    list.sort(compareDateTimeStrings);
    expect(list).toEqual([
      '2026-12-05 09:00',
      '2026-12-05T10:00',
      '2026-12-05 11:00',
    ]);
  });

  test('isSafeHttpUrl rejects malformed http(s) strings', () => {
    expect(isSafeHttpUrl('https://')).toBe(false);
    expect(isSafeHttpUrl('http://foo bar')).toBe(false);
    expect(isSafeHttpUrl('https://example.com/a.png')).toBe(true);
    expect(sanitizeChartSource('https://')).toBe('');
  });

  test('backup import clamps DB-incompatible numbers, timestamps, and deletedAt', () => {
    const bundle = parseImportedBackup({
      version: 3,
      accounts: [
        {
          id: '11111111-1111-4111-8111-111111111111',
          name: 'Main',
          archivedAt: '',
          createdAt: 'not-a-date',
          deletedAt: '2026-01-01T00:00:00Z',
        },
      ],
      settings: { activeAccountId: ' 11111111-1111-4111-8111-111111111111 ' },
      trades: [
        {
          aimedRR: 1e9,
          actualGrowthR: 5,
          version: 3_000_000_000,
          updatedAt: 'garbage',
        },
      ],
    });
    const acc = bundle.accounts[0];
    expect(acc.archivedAt).toBeNull();
    expect(acc.deletedAt).toBeNull();
    expect(Number.isFinite(Date.parse(acc.createdAt))).toBe(true);
    const t = bundle.trades[0];
    expect(t.aimedRR).toBe(3);
    expect(t.version).toBe(1);
    expect(Number.isFinite(Date.parse(t.updatedAt ?? ''))).toBe(true);
  });

  test('hydrateTradesForBackup discards results when cache is cleared mid-flight', async () => {
    clearBackupR2Cache();
    const trade: Trade = {
      id: 1,
      uuid: 't-1',
      mode: 'rr',
      accountId: null,
      dateTime: '2026-12-05T10:00',
      pair: 'XAUUSD',
      session: 'London',
      setup: 'Setup 1',
      followedRules: true,
      aimedRR: 3,
      reached3R: false,
      status: 'TP Hit',
      actualGrowthR: 3,
      m15Chart: '',
      m1Charts: ['', '', '', '', ''],
      notes: '',
    };
    const att: TradeAttachment = {
      id: 'a-1',
      tradeUuid: 't-1',
      slot: 'm15',
      sortOrder: 0,
      label: 'M15 Chart',
      sourceType: 'r2',
      r2Key: 'users/u1/trades/t-1/m15.jpg',
      externalUrl: null,
      localDataUrl: null,
      uploadStatus: 'uploaded',
      updatedAt: '2026-12-05T10:00:00Z',
      deletedAt: null,
    };
    try {
      const res = await hydrateTradesForBackup([trade], [att], {
        getSignedReadUrlsFn: async (keys) => {
          clearBackupR2Cache();
          return Object.fromEntries(keys.map((k) => [k, `https://x/${k}`]));
        },
        fetchImageAsDataUrlFn: async () => 'data:image/jpeg;base64,AAAA',
      });
      expect(res.embeddedCount).toBe(0);
      expect(res.missingR2Count).toBe(1);
    } finally {
      clearBackupR2Cache();
    }
  });

  test('computeQuantSummary orders mixed space/T dateTimes consistently', () => {
    const tEarly: Trade = {
      id: 1,
      uuid: 't-early',
      mode: 'rr',
      accountId: null,
      dateTime: '2026-05-01T09:00',
      pair: 'EURUSD',
      session: 'London',
      setup: 'Setup 1',
      followedRules: true,
      aimedRR: 3,
      reached3R: true,
      status: 'TP Hit',
      actualGrowthR: 3,
      m15Chart: '',
      m1Charts: ['', '', '', '', ''],
      notes: '',
    };
    const tLate: Trade = {
      ...tEarly,
      id: 2,
      uuid: 't-late',
      dateTime: '2026-05-01 15:00',
      status: 'SL Hit',
      reached3R: false,
      actualGrowthR: -1,
    };
    const summary = computeQuantSummary([tLate, tEarly], 1);
    expect(summary.sortedChrono.map((t) => t.uuid)).toEqual([
      't-early',
      't-late',
    ]);
  });

  test('runCloudSync aborts before touching db.appMeta when shouldCancel or invalidateLocalScopeEpoch fires', async () => {
    let appMetaTouched = false;
    const txSpy = spyOn(db, 'transaction').mockImplementation(
      (async () => {
        appMetaTouched = true;
      }) as unknown as typeof db.transaction,
    );
    const metaGetSpy = spyOn(db.appMeta, 'get').mockImplementation(
      (async () => undefined) as unknown as typeof db.appMeta.get,
    );
    try {
      invalidateLocalScopeEpoch();
      const res = await runCloudSync({
        userId: 'user-a',
        localSettings: DEFAULT_SETTINGS,
        shouldCancel: () => true,
      });
      expect(res.state).toBe('offline');
      expect(appMetaTouched).toBe(false);
    } finally {
      txSpy.mockRestore();
      metaGetSpy.mockRestore();
    }
  });

  test('parseImportedBackup normalizes non-ISO timestamps to ISO 8601 UTC', () => {
    const bundle = parseImportedBackup({
      version: 3,
      accounts: [],
      trades: [
        {
          pair: 'EURUSD',
          session: 'London',
          setup: 'Setup 1',
          aimedRR: 3,
          actualGrowthR: 3,
          updatedAt: 'Thu Jan 15 2026 12:30:00 GMT+0400 (Gulf Standard Time)',
        },
      ],
    });
    expect(bundle.trades[0].updatedAt).toBe('2026-01-15T08:30:00.000Z');
  });

  test('computePreparedAttachmentsForTrade throws cleanly before writes when cancelled', async () => {
    const attWhereSpy = spyOn(db.attachments, 'where');
    const trade: Trade = {
      uuid: 't-cancel',
      mode: 'rr',
      accountId: null,
      dateTime: '2026-12-05T10:00',
      pair: 'XAUUSD',
      session: 'London',
      setup: 'Setup 1',
      followedRules: true,
      aimedRR: 3,
      reached3R: false,
      status: 'TP Hit',
      actualGrowthR: 3,
      m15Chart: 'https://example.com/chart.png',
      m1Charts: ['', '', '', '', ''],
      notes: '',
    };
    try {
      await expect(
        computePreparedAttachmentsForTrade(trade, [], undefined, {
          shouldCancel: () => true,
        }),
      ).rejects.toThrow();
      expect(attWhereSpy).not.toHaveBeenCalled();
    } finally {
      attWhereSpy.mockRestore();
    }
  });

  test('ensureLocalUserScope, clearLocalJournalData, and runCloudSync share the same cross-tab Web Lock name', async () => {
    const requestedLocks: string[] = [];
    const prevNavDescriptor = Object.getOwnPropertyDescriptor(
      globalThis,
      'navigator',
    );
    Object.defineProperty(globalThis, 'navigator', {
      value: {
        onLine: false,
        locks: {
          request: async (name: string, cb: () => Promise<unknown>) => {
            requestedLocks.push(name);
            return cb();
          },
        },
      },
      writable: true,
      enumerable: true,
      configurable: true,
    });
    const txSpy = spyOn(db, 'transaction').mockImplementation(
      (async (...args: unknown[]) => {
        const fn = args[args.length - 1] as () => Promise<unknown>;
        return fn();
      }) as typeof db.transaction,
    );
    const metaGetSpy = spyOn(db.appMeta, 'get').mockImplementation(
      (async (key: unknown) =>
        key === 'lastCloudUserId'
          ? { key: 'lastCloudUserId', value: 'user-lock-1' }
          : undefined) as unknown as typeof db.appMeta.get,
    );
    const metaPutSpy = spyOn(db.appMeta, 'put').mockResolvedValue('lastCloudUserId');
    const metaDelSpy = spyOn(db.appMeta, 'delete').mockResolvedValue(undefined);
    const clearSpies = [
      spyOn(db.trades, 'clear').mockResolvedValue(undefined),
      spyOn(db.scopedDailyNotes, 'clear').mockResolvedValue(undefined),
      spyOn(db.accounts, 'clear').mockResolvedValue(undefined),
      spyOn(db.attachments, 'clear').mockResolvedValue(undefined),
    ];

    try {
      await ensureLocalUserScope('user-lock-1');
      await clearLocalJournalData();
      await runCloudSync({
        userId: 'user-lock-1',
        localSettings: DEFAULT_SETTINGS,
      });
      expect(requestedLocks).toEqual([
        'edgejournal-local-db-sync',
        'edgejournal-local-db-sync',
        'edgejournal-local-db-sync',
      ]);
    } finally {
      for (const s of clearSpies) s.mockRestore();
      metaDelSpy.mockRestore();
      metaPutSpy.mockRestore();
      metaGetSpy.mockRestore();
      txSpy.mockRestore();
      if (prevNavDescriptor) {
        Object.defineProperty(globalThis, 'navigator', prevNavDescriptor);
      } else {
        delete (globalThis as { navigator?: Navigator }).navigator;
      }
    }
  });

  test('Step 7.5 purge guard preserves referencing accounts and emits no bogus note purge error', async () => {
    let lastUserStored: string | null = 'user-purge-1';
    const deletedTables: string[] = [];
    const prevNavDescriptor = Object.getOwnPropertyDescriptor(
      globalThis,
      'navigator',
    );
    const prevLocalStorageDesc = Object.getOwnPropertyDescriptor(
      globalThis,
      'localStorage',
    );
    const store = new Map<string, string>();
    Object.defineProperty(globalThis, 'navigator', {
      value: { onLine: true },
      writable: true,
      enumerable: true,
      configurable: true,
    });
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
        clear: () => {
          store.clear();
        },
        key: (idx: number) => Array.from(store.keys())[idx] ?? null,
        get length() {
          return store.size;
        },
      },
      configurable: true,
    });

    const getSpy = spyOn(db.appMeta, 'get').mockImplementation((async (
      key: unknown,
    ) => {
      if (key === 'lastCloudUserId' && lastUserStored) {
        return { key: 'lastCloudUserId', value: lastUserStored };
      }
      return undefined;
    }) as unknown as typeof db.appMeta.get);
    const putSpy = spyOn(db.appMeta, 'put').mockImplementation((async (entry: {
      key?: string;
      value: unknown;
    }) => {
      if (entry.key === 'lastCloudUserId' && typeof entry.value === 'string') {
        lastUserStored = entry.value;
      }
      return entry.key ?? '';
    }) as unknown as typeof db.appMeta.put);
    const delMetaSpy = spyOn(db.appMeta, 'delete').mockResolvedValue(undefined);
    const txSpy = spyOn(db, 'transaction').mockImplementation((async (
      ...args: unknown[]
    ) => {
      const fn = args[args.length - 1] as () => Promise<unknown>;
      return fn();
    }) as typeof db.transaction);

    const accDeleted = {
      id: 'acc-del-1',
      name: 'Live 1',
      description: '',
      isArchived: false,
      archivedAt: null,
      createdAt: '2026-10-01T00:00:00Z',
      updatedAt: '2026-10-02T00:00:00Z',
      deletedAt: '2026-10-02T00:00:00Z',
      syncStatus: 'synced' as const,
    };
    const tradeDeleted: Trade = {
      id: 1,
      uuid: 't-del-1',
      mode: 'live_account',
      accountId: 'acc-del-1',
      dateTime: '2026-10-01 10:00',
      pair: 'XAUUSD',
      session: 'London',
      setup: 'Setup 1',
      followedRules: true,
      aimedRR: 3,
      reached3R: false,
      status: 'TP Hit',
      actualGrowthR: 3,
      m15Chart: '',
      m1Charts: ['', '', '', '', ''],
      notes: '',
      version: 1,
      updatedAt: '2026-10-02T00:00:00Z',
      deletedAt: '2026-10-02T00:00:00Z',
      syncStatus: 'synced',
    };
    const noteDeleted = {
      key: 'live_account:acc-del-1:2026-10-01',
      uuid: 'note-del-1',
      date: '2026-10-01',
      mode: 'live_account' as const,
      accountId: 'acc-del-1',
      note: 'Deleted note',
      updatedAt: '2026-10-02T00:00:00Z',
      deletedAt: '2026-10-02T00:00:00Z',
      syncStatus: 'synced' as const,
    };

    const zeroCountFilter = () =>
      ({ count: async () => 0 }) as unknown as ReturnType<typeof db.trades.filter>;
    const spies = [
      spyOn(db.accounts, 'toArray').mockResolvedValue([accDeleted]),
      spyOn(db.accounts, 'put').mockResolvedValue('acc-del-1'),
      spyOn(db.accounts, 'filter').mockImplementation(
        zeroCountFilter as unknown as typeof db.accounts.filter,
      ),
      spyOn(db.trades, 'toArray').mockResolvedValue([tradeDeleted]),
      spyOn(db.trades, 'update').mockResolvedValue(1),
      spyOn(db.trades, 'filter').mockImplementation(zeroCountFilter),
      spyOn(db.attachments, 'toArray').mockResolvedValue([]),
      spyOn(db.attachments, 'filter').mockImplementation(
        zeroCountFilter as unknown as typeof db.attachments.filter,
      ),
      spyOn(db.scopedDailyNotes, 'toArray').mockResolvedValue([noteDeleted]),
      spyOn(db.scopedDailyNotes, 'get').mockResolvedValue(noteDeleted),
      spyOn(db.scopedDailyNotes, 'filter').mockImplementation(
        zeroCountFilter as unknown as typeof db.scopedDailyNotes.filter,
      ),
      spyOn(r2MediaModule, 'checkR2Health').mockResolvedValue({
        ok: true,
        r2Configured: false,
      }),
    ];

    const fakeSupabase = {
      from: (table: string) => ({
        select: () => ({
          order: () => ({
            range: async () => {
              if (table === 'trading_accounts') {
                return {
                  data: [
                    {
                      id: 'acc-del-1',
                      name: 'Live 1',
                      description: '',
                      is_archived: false,
                      archived_at: null,
                      created_at: '2026-10-01T00:00:00Z',
                      updated_at: '2026-10-02T00:00:00Z',
                      deleted_at: '2026-10-02T00:00:00Z',
                    },
                  ],
                  error: null,
                };
              }
              if (table === 'trades') {
                return {
                  data: [
                    {
                      id: 't-del-1',
                      account_id: 'acc-del-1',
                      mode: 'live_account',
                      date_time: '2026-10-01 10:00',
                      pair: 'XAUUSD',
                      session: 'London',
                      setup: 'Setup 1',
                      followed_rules: true,
                      aimed_rr: 3,
                      reached_3r: false,
                      status: 'TP Hit',
                      actual_growth_r: 3,
                      version: 1,
                      updated_at: '2026-10-02T00:00:00Z',
                      deleted_at: '2026-10-02T00:00:00Z',
                    },
                  ],
                  error: null,
                };
              }
              if (table === 'daily_notes') {
                return {
                  data: [
                    {
                      id: 'note-del-1',
                      date_key: '2026-10-01',
                      mode: 'live_account',
                      account_id: 'acc-del-1',
                      mood: null,
                      note: 'Deleted note',
                      updated_at: '2026-10-02T00:00:00Z',
                      deleted_at: '2026-10-02T00:00:00Z',
                    },
                  ],
                  error: null,
                };
              }
              return { data: [], error: null };
            },
          }),
          eq: () => ({
            maybeSingle: async () => ({
              data: {
                user_id: 'user-purge-1',
                active_mode: 'rr',
                active_account_id: null,
                brand_name: 'EdgeJournal',
                brand_subtitle: '',
                theme: 'dark',
                risk_percent_per_trade: 1,
                partial_trigger_r: 3,
                partial_close_pct: 50,
                max_daily_loss_r: 3,
                max_overall_drawdown_r: 8,
                max_trades_per_day: 3,
                remind_backup_on_leave: true,
                setup_names: {},
                checklist_rules: [],
                updated_at: '2099-01-01T00:00:00Z',
              },
              error: null,
            }),
          }),
        }),
        delete: () => ({
          in: async () => {
            deletedTables.push(table);
            return { error: null };
          },
        }),
        upsert: async () => ({ error: null }),
      }),
    };
    const supabaseSpy = spyOn(
      supabaseModule,
      'getSupabaseClient',
    ).mockReturnValue(
      fakeSupabase as unknown as ReturnType<
        typeof supabaseModule.getSupabaseClient
      >,
    );

    let purgeSkipCount = 0;
    try {
      const status = await runCloudSync({
        userId: 'user-purge-1',
        localSettings: {
          ...DEFAULT_SETTINGS,
          updatedAt: '2026-10-01T00:00:00Z',
        },
        shouldSkipPurge: () => purgeSkipCount++ >= 1,
      });
      expect(status.lastError).toBeNull();
      expect(status.state).toBe('synced');
      expect(deletedTables).not.toContain('trading_accounts');
    } finally {
      supabaseSpy.mockRestore();
      for (const s of spies) s.mockRestore();
      txSpy.mockRestore();
      delMetaSpy.mockRestore();
      putSpy.mockRestore();
      getSpy.mockRestore();
      if (prevLocalStorageDesc) {
        Object.defineProperty(globalThis, 'localStorage', prevLocalStorageDesc);
      } else {
        delete (globalThis as { localStorage?: Storage }).localStorage;
      }
      if (prevNavDescriptor) {
        Object.defineProperty(globalThis, 'navigator', prevNavDescriptor);
      } else {
        delete (globalThis as { navigator?: Navigator }).navigator;
      }
    }
  });

  test('computePreparedAttachmentsForTrade safely skips malformed Base64 data URLs without throwing InvalidCharacterError', async () => {
    const trade: Trade = {
      uuid: '550e8400-e29b-41d4-a716-446655440901',
      mode: 'rr',
      accountId: null,
      dateTime: '2026-12-08T10:00',
      pair: 'EURUSD',
      session: 'London',
      setup: 'Setup 1',
      followedRules: true,
      aimedRR: 3,
      reached3R: false,
      status: 'TP Hit',
      actualGrowthR: 3,
      m15Chart: 'data:image/png;base64,abcde',
      m1Charts: ['', '', '', '', ''],
      notes: '',
    };
    const prepared = await computePreparedAttachmentsForTrade(trade, []);
    expect(prepared.attachmentsToPut).toEqual([]);
  });

  test('settings sanitization validates updatedAt, migrates legacy % guardrails, and clones DEFAULT_SETTINGS', () => {
    const prevLocalStorageDesc = Object.getOwnPropertyDescriptor(
      globalThis,
      'localStorage',
    );
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: () => {
          throw new Error('SecurityError');
        },
        setItem: () => {
          throw new Error('QuotaExceededError');
        },
        removeItem: () => {
          throw new Error('SecurityError');
        },
      },
      writable: true,
      enumerable: true,
      configurable: true,
    });
    try {
      const loadedFallback = loadSettings();
      expect(loadedFallback).toEqual(DEFAULT_SETTINGS);
      expect(loadedFallback).not.toBe(DEFAULT_SETTINGS);
      expect(loadedFallback.checklistRules).not.toBe(
        DEFAULT_SETTINGS.checklistRules,
      );
      expect(() => saveSettings(loadedFallback)).not.toThrow();

      const nonObjClone = sanitizeUserSettings(null, DEFAULT_SETTINGS);
      expect(nonObjClone).toEqual(DEFAULT_SETTINGS);
      expect(nonObjClone).not.toBe(DEFAULT_SETTINGS);
      expect(nonObjClone.checklistRules).not.toBe(
        DEFAULT_SETTINGS.checklistRules,
      );

      const sanitized = sanitizeUserSettings({
        riskPercentPerTrade: 2,
        maxDailyLossPct: 6,
        maxOverallDrawdownPct: 10,
        updatedAt: 'not-a-date',
      });
      expect(sanitized.maxDailyLossR).toBe(3);
      expect(sanitized.maxOverallDrawdownR).toBe(5);
      expect(sanitized.updatedAt).toBe(DEFAULT_SETTINGS.updatedAt);
    } finally {
      if (prevLocalStorageDesc) {
        Object.defineProperty(globalThis, 'localStorage', prevLocalStorageDesc);
      } else {
        delete (globalThis as { localStorage?: Storage }).localStorage;
      }
    }
  });

  test('ensureLocalUserScope aborts without writing lastCloudUserId when cancelled before/during lock', async () => {
    let switchNotified = false;
    let cancelled = false;
    const txSpy = spyOn(db, 'transaction').mockImplementation(
      (async (...args: unknown[]) => {
        const fn = args[args.length - 1] as () => Promise<unknown>;
        return fn();
      }) as typeof db.transaction,
    );
    const metaGetSpy = spyOn(db.appMeta, 'get').mockImplementation(
      (async () => {
        cancelled = true;
        return { key: 'lastCloudUserId', value: 'user-a' };
      }) as unknown as typeof db.appMeta.get,
    );
    const metaPutSpy = spyOn(db.appMeta, 'put').mockResolvedValue('lastCloudUserId');
    const tradesClearSpy = spyOn(db.trades, 'clear').mockResolvedValue(undefined);

    try {
      const switched = await ensureLocalUserScope(
        'user-b',
        () => {
          switchNotified = true;
        },
        { shouldCancel: () => cancelled },
      );
      expect(switched).toBe(false);
      expect(switchNotified).toBe(false);
      expect(tradesClearSpy).not.toHaveBeenCalled();
      expect(metaPutSpy).not.toHaveBeenCalled();
    } finally {
      tradesClearSpy.mockRestore();
      metaPutSpy.mockRestore();
      metaGetSpy.mockRestore();
      txSpy.mockRestore();
    }
  });

  test('clearStaleSignedOutUserData clears only when lastCloudUserId exists and respects shouldCancel', async () => {
    let storedUser: string | null = null;
    const txSpy = spyOn(db, 'transaction').mockImplementation(
      (async (...args: unknown[]) => {
        const fn = args[args.length - 1] as () => Promise<unknown>;
        return fn();
      }) as typeof db.transaction,
    );
    const metaGetSpy = spyOn(db.appMeta, 'get').mockImplementation(
      (async () =>
        storedUser
          ? { key: 'lastCloudUserId', value: storedUser }
          : undefined) as unknown as typeof db.appMeta.get,
    );
    const metaDelSpy = spyOn(db.appMeta, 'delete').mockImplementation(
      (async (key: unknown) => {
        if (key === 'lastCloudUserId') storedUser = null;
      }) as unknown as typeof db.appMeta.delete,
    );
    const clearSpies = [
      spyOn(db.trades, 'clear').mockResolvedValue(undefined),
      spyOn(db.scopedDailyNotes, 'clear').mockResolvedValue(undefined),
      spyOn(db.accounts, 'clear').mockResolvedValue(undefined),
      spyOn(db.attachments, 'clear').mockResolvedValue(undefined),
    ];

    try {
      // Anonymous local-only user: nothing cleared
      const clearedAnon = await clearStaleSignedOutUserData();
      expect(clearedAnon).toBe(false);
      expect(clearSpies[0]).not.toHaveBeenCalled();

      // Cancelled while signed-out cleanup pending
      storedUser = 'user-stale';
      const clearedCancelled = await clearStaleSignedOutUserData({
        shouldCancel: () => true,
      });
      expect(clearedCancelled).toBe(false);
      expect(storedUser).toBe('user-stale');
      expect(clearSpies[0]).not.toHaveBeenCalled();

      // Passive signed-out cleanup clears stale user DB and lastCloudUserId
      const clearedStale = await clearStaleSignedOutUserData();
      expect(clearedStale).toBe(true);
      expect(storedUser).toBeNull();
      for (const s of clearSpies) {
        expect(s).toHaveBeenCalledTimes(1);
      }
      expect(metaDelSpy).toHaveBeenCalledWith('lastCloudUserId');
    } finally {
      for (const s of clearSpies) s.mockRestore();
      metaDelSpy.mockRestore();
      metaGetSpy.mockRestore();
      txSpy.mockRestore();
    }
  });

  test('runCloudSync pushes deleted_at tombstone to trade_attachments when R2 cleanup is unconfigured', async () => {
    const attId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const tradeId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const userId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const deletedIso = '2026-12-08T10:00:00.000Z';

    const prevNavDescriptor = Object.getOwnPropertyDescriptor(
      globalThis,
      'navigator',
    );
    const prevLocalStorageDesc = Object.getOwnPropertyDescriptor(
      globalThis,
      'localStorage',
    );
    const storageMap = new Map<string, string>();
    Object.defineProperty(globalThis, 'navigator', {
      value: { onLine: true },
      writable: true,
      enumerable: true,
      configurable: true,
    });
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: (k: string) => storageMap.get(k) ?? null,
        setItem: (k: string, v: string) => storageMap.set(k, String(v)),
        removeItem: (k: string) => storageMap.delete(k),
      },
      writable: true,
      enumerable: true,
      configurable: true,
    });

    const activeTrade: Trade = {
      id: 1,
      uuid: tradeId,
      dateTime: '2026-12-08T09:00',
      pair: 'EUR/USD',
      mode: 'rr',
      accountId: null,
      session: 'London',
      direction: 'Long',
      setup: 'Setup 1',
      grade: 'A',
      aimedRR: 3,
      actualGrowthR: 3,
      status: 'TP Hit',
      reached3R: true,
      followedRules: true,
      notes: '',
      m15Chart: '',
      m1Charts: ['', '', '', '', ''],
      updatedAt: deletedIso,
      deletedAt: null,
      syncStatus: 'synced',
      version: 1,
    };

    const deletedAtt: TradeAttachment = {
      id: attId,
      tradeUuid: tradeId,
      slot: 'm15',
      sortOrder: 0,
      label: 'M15 Structure Chart',
      sourceType: 'r2',
      r2Key: `users/${userId}/trades/${tradeId}/m15_${attId}.png`,
      replacedR2Key: null,
      externalUrl: null,
      localDataUrl: null,
      mimeType: 'image/png',
      byteSize: 12345,
      sha256: 'abc',
      uploadStatus: 'pending',
      updatedAt: deletedIso,
      deletedAt: deletedIso,
    };

    const upsertedAttPayloads: Array<Record<string, unknown>> = [];

    const makeTableRows = (table: string): Array<Record<string, unknown>> => {
      if (table === 'trades') {
        return [
          {
            id: tradeId,
            user_id: userId,
            date_time: activeTrade.dateTime,
            pair: activeTrade.pair,
            mode: 'rr',
            account_id: null,
            session: activeTrade.session,
            direction: activeTrade.direction,
            setup: activeTrade.setup,
            grade: activeTrade.grade,
            aimed_rr: 3,
            actual_growth_r: 3,
            status: 'TP Hit',
            reached_3r: true,
            followed_rules: true,
            notes: '',
            updated_at: '2026-12-08T09:30:00.000Z',
            deleted_at: null,
            version: 1,
          },
        ];
      }
      if (table === 'trade_attachments') {
        return [
          {
            id: attId,
            user_id: userId,
            trade_id: tradeId,
            slot: 'm15',
            sort_order: 0,
            label: 'M15 Structure Chart',
            source_type: 'r2',
            r2_key: deletedAtt.r2Key,
            external_url: null,
            mime_type: 'image/png',
            byte_size: 12345,
            sha256: 'abc',
            updated_at: '2026-12-08T09:30:00.000Z',
            deleted_at: null,
          },
        ];
      }
      return [];
    };

    const mockSupabase = {
      from: (table: string) => {
        const rows = makeTableRows(table);
        return {
          select: () => ({
            order: () => ({
              range: async () => ({ data: rows, error: null }),
            }),
            eq: () => ({
              maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
            }),
            in: async () => ({ data: rows, error: null }),
          }),
          upsert: (payload: Record<string, unknown>) => {
            if (table === 'trade_attachments') {
              upsertedAttPayloads.push(payload);
            }
            return {
              select: async () => ({
                data: [{ id: payload.id, updated_at: deletedIso }],
                error: null,
              }),
            };
          },
          delete: () => ({
            in: async () => ({ data: [], error: null }),
            eq: () => ({
              in: async () => ({ data: [], error: null }),
            }),
          }),
        };
      },
    };

    const getClientSpy = spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue(
      mockSupabase as unknown as ReturnType<typeof supabaseModule.getSupabaseClient>,
    );
    const r2HealthSpy = spyOn(r2MediaModule, 'checkR2Health').mockResolvedValue({
      ok: true,
      r2Configured: false,
    });
    const txSpy = spyOn(db, 'transaction').mockImplementation(
      (async (...args: unknown[]) => {
        const fn = args[args.length - 1] as () => Promise<unknown>;
        return fn();
      }) as typeof db.transaction,
    );
    const metaGetSpy = spyOn(db.appMeta, 'get').mockImplementation(
      (async (key: unknown) =>
        key === 'lastCloudUserId'
          ? { key: 'lastCloudUserId', value: userId }
          : undefined) as unknown as typeof db.appMeta.get,
    );
    const metaPutSpy = spyOn(db.appMeta, 'put').mockResolvedValue('lastSyncedAt');
    const zeroCountFilter = () =>
      ({ count: async () => 0 }) as unknown as ReturnType<typeof db.trades.filter>;
    const tradesToArraySpy = spyOn(db.trades, 'toArray').mockImplementation(async () => [
      activeTrade,
    ]);
    const tradesFilterSpy = spyOn(db.trades, 'filter').mockImplementation(zeroCountFilter);
    const attsToArraySpy = spyOn(db.attachments, 'toArray').mockImplementation(async () => [
      deletedAtt,
    ]);
    const attsFilterSpy = spyOn(db.attachments, 'filter').mockImplementation(
      zeroCountFilter as unknown as typeof db.attachments.filter,
    );
    const attGetSpy = spyOn(db.attachments, 'get').mockResolvedValue(deletedAtt);
    const attUpdateSpy = spyOn(db.attachments, 'update').mockResolvedValue(1);
    const attPutSpy = spyOn(db.attachments, 'put').mockResolvedValue(attId);
    const accsToArraySpy = spyOn(db.accounts, 'toArray').mockResolvedValue([]);
    const accsFilterSpy = spyOn(db.accounts, 'filter').mockImplementation(
      zeroCountFilter as unknown as typeof db.accounts.filter,
    );
    const notesToArraySpy = spyOn(db.scopedDailyNotes, 'toArray').mockResolvedValue([]);
    const notesFilterSpy = spyOn(db.scopedDailyNotes, 'filter').mockImplementation(
      zeroCountFilter as unknown as typeof db.scopedDailyNotes.filter,
    );

    try {
      await runCloudSync({
        userId,
        localSettings: DEFAULT_SETTINGS,
      });
      expect(upsertedAttPayloads.length).toBe(1);
      expect(upsertedAttPayloads[0]).toMatchObject({
        id: attId,
        trade_id: tradeId,
        deleted_at: deletedIso,
        source_type: 'r2',
      });
    } finally {
      notesFilterSpy.mockRestore();
      notesToArraySpy.mockRestore();
      accsFilterSpy.mockRestore();
      accsToArraySpy.mockRestore();
      attPutSpy.mockRestore();
      attUpdateSpy.mockRestore();
      attGetSpy.mockRestore();
      attsFilterSpy.mockRestore();
      attsToArraySpy.mockRestore();
      tradesFilterSpy.mockRestore();
      tradesToArraySpy.mockRestore();
      metaPutSpy.mockRestore();
      metaGetSpy.mockRestore();
      txSpy.mockRestore();
      r2HealthSpy.mockRestore();
      getClientSpy.mockRestore();
      if (prevLocalStorageDesc) {
        Object.defineProperty(globalThis, 'localStorage', prevLocalStorageDesc);
      } else {
        delete (globalThis as { localStorage?: Storage }).localStorage;
      }
      if (prevNavDescriptor) {
        Object.defineProperty(globalThis, 'navigator', prevNavDescriptor);
      } else {
        delete (globalThis as { navigator?: Navigator }).navigator;
      }
    }
  });

  test('ErrorBoundary invokes onReset when unmounted in error state without double-firing on retry/dismiss', () => {
    let resetCalls = 0;
    const boundaryA = new ErrorBoundary({
      children: null,
      onReset: () => {
        resetCalls += 1;
      },
    });
    boundaryA.state = { hasError: true, message: 'ChunkLoadError' };
    boundaryA.componentDidCatch(new Error('ChunkLoadError'), { componentStack: '' });
    boundaryA.componentWillUnmount();
    expect(resetCalls).toBe(1);

    let dismissCalls = 0;
    let dismissResets = 0;
    const boundaryB = new ErrorBoundary({
      children: null,
      onReset: () => {
        dismissResets += 1;
      },
      onDismiss: () => {
        dismissCalls += 1;
      },
    });
    // Stub setState since this unit test exercises lifecycle directly without a mounted DOM tree
    boundaryB.setState = (() => {}) as typeof boundaryB.setState;
    boundaryB.state = { hasError: true, message: 'ChunkLoadError' };
    boundaryB.componentDidCatch(new Error('ChunkLoadError'), { componentStack: '' });
    boundaryB.handleDismiss();
    boundaryB.componentWillUnmount();
    expect(dismissCalls).toBe(1);
    expect(dismissResets).toBe(1);
  });

  test('buildSampleDataset produces schema-valid trades and daily notes within DB constraints', () => {
    const dataset = buildSampleDataset();
    expect(dataset.trades).toHaveLength(24);
    expect(dataset.dailyNotes).toHaveLength(3);

    for (const t of dataset.trades) {
      expect(t.pair.trim().length).toBeGreaterThan(0);
      expect(t.pair.length).toBeLessThanOrEqual(DB_MAX_PAIR_LEN);
      expect(t.dateTime.trim().length).toBeGreaterThan(0);
      expect(t.dateTime.length).toBeLessThanOrEqual(DB_MAX_DATE_KEY_LEN);
      expect(t.notes.length).toBeLessThanOrEqual(DB_MAX_NOTE_LEN);
      expect(t.setup.length).toBeLessThanOrEqual(DB_MAX_STRATEGY_NAME_LEN);
      expect((t.tags ?? []).length).toBeLessThanOrEqual(DB_MAX_TAGS_COUNT);
      for (const tag of t.tags ?? []) {
        expect(tag.length).toBeLessThanOrEqual(DB_MAX_TAG_LEN);
      }
      if (t.m15Chart) expect(isValidBase64DataImage(t.m15Chart)).toBe(true);
      const dow = new Date(`${t.dateTime.slice(0, 10)}T00:00:00`).getDay();
      expect(dow).not.toBe(0);
      expect(dow).not.toBe(6);
      expect(t.closedRR).toBeUndefined();
      if (t.status === 'TP Hit') {
        expect(t.actualGrowthR).toBe(3);
        expect(t.reached3R).toBe(true);
      } else if (t.status === 'BE Hit' || t.status === 'Running') {
        expect(t.actualGrowthR).toBe(0);
        expect(t.reached3R).toBe(false);
      } else if (t.status === 'SL Hit') {
        expect(t.actualGrowthR).toBe(-1);
        expect(t.reached3R).toBe(false);
      }
      for (const chart of t.m1Charts) {
        if (chart) expect(isValidBase64DataImage(chart)).toBe(true);
      }
    }

    for (const n of dataset.dailyNotes) {
      expect(n.date.length).toBeLessThanOrEqual(DB_MAX_DATE_KEY_LEN);
      expect(n.note.length).toBeLessThanOrEqual(DB_MAX_NOTE_LEN);
    }
  });

  test('deleteRowsInChunksDetailed isolates partial chunk failures without rolling back succeeded IDs', async () => {
    const ids = Array.from({ length: 65 }, (_, i) => `att-${i}`);
    const mockClient = {
      from: () => ({
        delete: () => ({
          in: async (_col: string, chunk: string[]) =>
            chunk.includes('att-50')
              ? { error: new Error('chunk 2 failed') }
              : { error: null },
        }),
      }),
    };

    const res = await deleteRowsInChunksDetailed(
      mockClient,
      'trade_attachments',
      'id',
      ids,
    );
    expect(res.ok).toBe(false);
    expect(res.succeededIds).toHaveLength(50);
    expect(res.failedIds).toHaveLength(15);
    expect(res.succeededIds[0]).toBe('att-0');
    expect(res.failedIds[0]).toBe('att-50');
  });

  test('Step 7.5 tombstone push falls back from local_pending to valid remote source_type and deletes conflicting older note UUIDs', async () => {
    const attId = '11111111-1111-4111-8111-111111111111';
    const tradeId = '22222222-2222-4222-8222-222222222222';
    const userId = '33333333-3333-4333-8333-333333333333';
    const deletedIso = '2026-12-08T12:00:00.000Z';
    const olderNoteIso = '2026-12-08T11:00:00.000Z';

    const prevNavDescriptor = Object.getOwnPropertyDescriptor(
      globalThis,
      'navigator',
    );
    const prevLocalStorageDesc = Object.getOwnPropertyDescriptor(
      globalThis,
      'localStorage',
    );
    const storageMap = new Map<string, string>();
    Object.defineProperty(globalThis, 'navigator', {
      value: { onLine: true },
      writable: true,
      enumerable: true,
      configurable: true,
    });
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: (k: string) => storageMap.get(k) ?? null,
        setItem: (k: string, v: string) => storageMap.set(k, String(v)),
        removeItem: (k: string) => storageMap.delete(k),
      },
      writable: true,
      enumerable: true,
      configurable: true,
    });

    const activeTrade: Trade = {
      id: 1,
      uuid: tradeId,
      dateTime: '2026-12-08T09:00',
      pair: 'EUR/USD',
      mode: 'rr',
      accountId: null,
      session: 'London',
      direction: 'Long',
      setup: 'Setup 1',
      grade: 'A',
      aimedRR: 3,
      actualGrowthR: 3,
      status: 'TP Hit',
      reached3R: true,
      followedRules: true,
      notes: '',
      m15Chart: '',
      m1Charts: ['', '', '', '', ''],
      updatedAt: deletedIso,
      deletedAt: null,
      syncStatus: 'synced',
      version: 1,
    };

    const replacedDeletedAtt: TradeAttachment = {
      id: attId,
      tradeUuid: tradeId,
      slot: 'm15',
      sortOrder: 0,
      label: 'M15 Structure Chart',
      sourceType: 'local_pending',
      r2Key: null,
      replacedR2Key: `users/${userId}/trades/${tradeId}/m15_${attId}.png`,
      externalUrl: null,
      localDataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==',
      uploadStatus: 'pending',
      updatedAt: deletedIso,
      deletedAt: deletedIso,
    };

    const deletedLocalNote = {
      key: 'rr:2026-12-08',
      uuid: 'local-note-uuid',
      date: '2026-12-08',
      mode: 'rr' as const,
      accountId: null,
      note: 'Review',
      updatedAt: deletedIso,
      deletedAt: deletedIso,
      syncStatus: 'pending' as const,
    };

    const upsertedAttPayloads: Array<Record<string, unknown>> = [];
    const deletedNoteIds: string[] = [];

    const makeRows = (table: string): Array<Record<string, unknown>> => {
      if (table === 'trades') {
        return [
          {
            id: tradeId,
            user_id: userId,
            date_time: activeTrade.dateTime,
            pair: activeTrade.pair,
            mode: 'rr',
            account_id: null,
            session: activeTrade.session,
            direction: activeTrade.direction,
            setup: activeTrade.setup,
            grade: activeTrade.grade,
            aimed_rr: 3,
            actual_growth_r: 3,
            status: 'TP Hit',
            reached_3r: true,
            followed_rules: true,
            notes: '',
            updated_at: olderNoteIso,
            deleted_at: null,
            version: 1,
          },
        ];
      }
      if (table === 'trade_attachments') {
        return [
          {
            id: attId,
            user_id: userId,
            trade_id: tradeId,
            slot: 'm15',
            sort_order: 0,
            label: 'M15 Structure Chart',
            source_type: 'r2',
            r2_key: `users/${userId}/trades/${tradeId}/m15_${attId}.png`,
            external_url: null,
            mime_type: 'image/png',
            byte_size: 4096,
            sha256: 'abc',
            updated_at: olderNoteIso,
            deleted_at: null,
          },
        ];
      }
      if (table === 'daily_notes') {
        return [
          {
            id: 'conflict-remote-note-uuid',
            user_id: userId,
            date_key: '2026-12-08',
            mode: 'rr',
            account_id: null,
            mood: null,
            note: 'Older note from device B',
            updated_at: olderNoteIso,
            deleted_at: null,
          },
        ];
      }
      return [];
    };

    const mockSupabase = {
      from: (table: string) => {
        const rows = makeRows(table);
        return {
          select: () => ({
            order: () => ({
              range: async () => ({ data: rows, error: null }),
            }),
            eq: () => ({
              maybeSingle: async () => ({ data: rows[0] ?? null, error: null }),
            }),
            in: async () => ({ data: rows, error: null }),
          }),
          upsert: (payload: Record<string, unknown>) => {
            if (table === 'trade_attachments') {
              upsertedAttPayloads.push(payload);
            }
            return {
              select: async () => ({
                data: [{ id: payload.id, updated_at: deletedIso }],
                error: null,
              }),
            };
          },
          delete: () => ({
            in: async (_col: string, chunk: string[]) => {
              if (table === 'daily_notes') {
                deletedNoteIds.push(...chunk);
              }
              return { data: [], error: null };
            },
          }),
        };
      },
    };

    const zeroCountFilter = () =>
      ({ count: async () => 0 }) as unknown as ReturnType<typeof db.trades.filter>;
    const spies = [
      spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue(
        mockSupabase as unknown as ReturnType<typeof supabaseModule.getSupabaseClient>,
      ),
      spyOn(r2MediaModule, 'checkR2Health').mockResolvedValue({
        ok: true,
        r2Configured: false,
      }),
      spyOn(db, 'transaction').mockImplementation(
        (async (...args: unknown[]) => {
          const fn = args[args.length - 1] as () => Promise<unknown>;
          return fn();
        }) as typeof db.transaction,
      ),
      spyOn(db.appMeta, 'get').mockImplementation(
        (async (key: unknown) =>
          key === 'lastCloudUserId'
            ? { key: 'lastCloudUserId', value: userId }
            : undefined) as unknown as typeof db.appMeta.get,
      ),
      spyOn(db.appMeta, 'put').mockResolvedValue('lastSyncedAt'),
      spyOn(db.trades, 'toArray').mockResolvedValue([activeTrade]),
      spyOn(db.trades, 'filter').mockImplementation(zeroCountFilter),
      spyOn(db.attachments, 'toArray').mockResolvedValue([replacedDeletedAtt]),
      spyOn(db.attachments, 'get').mockResolvedValue(replacedDeletedAtt),
      spyOn(db.attachments, 'update').mockResolvedValue(1),
      spyOn(db.attachments, 'filter').mockImplementation(
        zeroCountFilter as unknown as typeof db.attachments.filter,
      ),
      spyOn(db.accounts, 'toArray').mockResolvedValue([]),
      spyOn(db.accounts, 'filter').mockImplementation(
        zeroCountFilter as unknown as typeof db.accounts.filter,
      ),
      spyOn(db.scopedDailyNotes, 'toArray').mockResolvedValue([deletedLocalNote]),
      spyOn(db.scopedDailyNotes, 'get').mockResolvedValue(deletedLocalNote),
      spyOn(db.scopedDailyNotes, 'put').mockResolvedValue('rr:2026-12-08'),
      spyOn(db.scopedDailyNotes, 'get').mockResolvedValue(undefined),
      spyOn(db.scopedDailyNotes, 'delete').mockResolvedValue(undefined),
      spyOn(db.scopedDailyNotes, 'update').mockResolvedValue(1),
      spyOn(db.scopedDailyNotes, 'filter').mockImplementation(
        zeroCountFilter as unknown as typeof db.scopedDailyNotes.filter,
      ),
    ];

    try {
      await runCloudSync({
        userId,
        localSettings: DEFAULT_SETTINGS,
      });
      expect(upsertedAttPayloads).toHaveLength(1);
      expect(upsertedAttPayloads[0]).toMatchObject({
        id: attId,
        source_type: 'r2',
        r2_key: `users/${userId}/trades/${tradeId}/m15_${attId}.png`,
        external_url: null,
        deleted_at: deletedIso,
      });
      expect(deletedNoteIds).toContain('conflict-remote-note-uuid');
      expect(deletedNoteIds).toContain('local-note-uuid');
    } finally {
      for (const s of spies) s.mockRestore();
      if (prevLocalStorageDesc) {
        Object.defineProperty(globalThis, 'localStorage', prevLocalStorageDesc);
      } else {
        delete (globalThis as { localStorage?: Storage }).localStorage;
      }
      if (prevNavDescriptor) {
        Object.defineProperty(globalThis, 'navigator', prevNavDescriptor);
      } else {
        delete (globalThis as { navigator?: Navigator }).navigator;
      }
    }
  });

  test('runCloudSync aborts inside lock before touching IDB when cross-tab auth session switched users or signed out', async () => {
    let sessionResp: {
      data: { session: { user: { id: string } } | null };
      error: unknown;
    } = {
      data: { session: { user: { id: 'user-b' } } },
      error: null,
    };
    const tradesClearSpy = spyOn(db.trades, 'clear').mockResolvedValue(undefined);
    const metaPutSpy = spyOn(db.appMeta, 'put').mockResolvedValue('lastCloudUserId');
    const getSpy = spyOn(db.appMeta, 'get').mockResolvedValue({
      key: 'lastCloudUserId',
      value: 'user-b',
    });
    const txSpy = spyOn(db, 'transaction').mockImplementation(
      (async (...args: unknown[]) => {
        const fn = args[args.length - 1] as () => Promise<unknown>;
        return fn();
      }) as typeof db.transaction,
    );
    const fromSpy = spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue({
      auth: {
        getSession: async () => sessionResp,
      },
      from: () => {
        throw new Error('Must not query Postgres on mismatched session');
      },
    } as unknown as ReturnType<typeof supabaseModule.getSupabaseClient>);

    try {
      const switchedRes = await runCloudSync({
        userId: 'user-a',
        localSettings: DEFAULT_SETTINGS,
      });
      expect(switchedRes.aborted).toBe(true);
      expect(tradesClearSpy).not.toHaveBeenCalled();
      expect(metaPutSpy).not.toHaveBeenCalled();

      sessionResp = { data: { session: null }, error: null };
      const signedOutRes = await runCloudSync({
        userId: 'user-a',
        localSettings: DEFAULT_SETTINGS,
      });
      expect(signedOutRes.aborted).toBe(true);
      expect(tradesClearSpy).not.toHaveBeenCalled();
      expect(metaPutSpy).not.toHaveBeenCalled();
    } finally {
      fromSpy.mockRestore();
      txSpy.mockRestore();
      getSpy.mockRestore();
      metaPutSpy.mockRestore();
      tradesClearSpy.mockRestore();
    }
  });

  test('Step 7.5 pushes unsynced deleted trading_accounts before blockedTrade tombstones to satisfy FK/RLS', async () => {
    const userId = '44444444-4444-4444-8444-444444444444';
    const accId = '55555555-5555-4555-8555-555555555555';
    const tradeId = '66666666-6666-4666-8666-666666666666';
    const attId = '77777777-7777-4777-8777-777777777777';
    const stamp = '2026-12-08T14:00:00.000Z';

    const prevNavDescriptor = Object.getOwnPropertyDescriptor(
      globalThis,
      'navigator',
    );
    const prevLocalStorageDesc = Object.getOwnPropertyDescriptor(
      globalThis,
      'localStorage',
    );
    const storageMap = new Map<string, string>();
    Object.defineProperty(globalThis, 'navigator', {
      value: { onLine: true },
      writable: true,
      enumerable: true,
      configurable: true,
    });
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: (k: string) => storageMap.get(k) ?? null,
        setItem: (k: string, v: string) => storageMap.set(k, String(v)),
        removeItem: (k: string) => storageMap.delete(k),
      },
      writable: true,
      enumerable: true,
      configurable: true,
    });

    const deletedAcc = {
      id: accId,
      name: 'Deleted Unsynced Live',
      description: '',
      isArchived: false,
      archivedAt: null,
      createdAt: stamp,
      updatedAt: stamp,
      deletedAt: stamp,
      syncStatus: 'pending' as const,
    };
    const deletedTrade: Trade = {
      id: 1,
      uuid: tradeId,
      dateTime: '2026-12-08T10:00',
      pair: 'GBP/USD',
      mode: 'live_account',
      accountId: accId,
      session: 'London',
      direction: 'Short',
      setup: 'Setup 1',
      grade: 'A',
      aimedRR: 2,
      actualGrowthR: 2,
      status: 'TP Hit',
      reached3R: false,
      followedRules: true,
      notes: '',
      m15Chart: `r2://users/${userId}/trades/${tradeId}/m15_${attId}.png`,
      m1Charts: ['', '', '', '', ''],
      updatedAt: stamp,
      deletedAt: stamp,
      syncStatus: 'pending',
      version: 1,
    };
    const deletedAtt: TradeAttachment = {
      id: attId,
      tradeUuid: tradeId,
      slot: 'm15',
      sortOrder: 0,
      label: 'M15 Structure Chart',
      sourceType: 'r2',
      r2Key: `users/${userId}/trades/${tradeId}/m15_${attId}.png`,
      replacedR2Key: null,
      externalUrl: null,
      localDataUrl: null,
      uploadStatus: 'pending',
      updatedAt: stamp,
      deletedAt: stamp,
    };

    const upsertOrder: string[] = [];
    const mockSupabase = {
      from: (table: string) => ({
        select: () => ({
          order: () => ({
            range: async () => ({ data: [], error: null }),
          }),
          eq: () => ({
            maybeSingle: async () => ({ data: null, error: null }),
          }),
          in: async () => ({ data: [], error: null }),
        }),
        upsert: (payload: Record<string, unknown>) => {
          upsertOrder.push(table);
          return {
            select: async () => ({
              data: [{ id: payload.id, updated_at: stamp }],
              error: null,
            }),
          };
        },
        delete: () => ({
          in: async () => ({ data: [], error: null }),
        }),
      }),
    };

    const zeroCountFilter = () =>
      ({ count: async () => 0 }) as unknown as ReturnType<typeof db.trades.filter>;
    const spies = [
      spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue(
        mockSupabase as unknown as ReturnType<typeof supabaseModule.getSupabaseClient>,
      ),
      spyOn(r2MediaModule, 'checkR2Health').mockResolvedValue({
        ok: true,
        r2Configured: false,
      }),
      spyOn(db, 'transaction').mockImplementation(
        (async (...args: unknown[]) => {
          const fn = args[args.length - 1] as () => Promise<unknown>;
          return fn();
        }) as typeof db.transaction,
      ),
      spyOn(db.appMeta, 'get').mockImplementation(
        (async (key: unknown) =>
          key === 'lastCloudUserId'
            ? { key: 'lastCloudUserId', value: userId }
            : undefined) as unknown as typeof db.appMeta.get,
      ),
      spyOn(db.appMeta, 'put').mockResolvedValue('lastSyncedAt'),
      spyOn(db.accounts, 'toArray').mockResolvedValue([deletedAcc]),
      spyOn(db.accounts, 'get').mockResolvedValue(deletedAcc),
      spyOn(db.accounts, 'update').mockResolvedValue(1),
      spyOn(db.accounts, 'filter').mockImplementation(
        zeroCountFilter as unknown as typeof db.accounts.filter,
      ),
      spyOn(db.trades, 'toArray').mockResolvedValue([deletedTrade]),
      spyOn(db.trades, 'get').mockResolvedValue(deletedTrade),
      spyOn(db.trades, 'update').mockResolvedValue(1),
      spyOn(db.trades, 'filter').mockImplementation(zeroCountFilter),
      spyOn(db.attachments, 'toArray').mockResolvedValue([deletedAtt]),
      spyOn(db.attachments, 'filter').mockImplementation(
        zeroCountFilter as unknown as typeof db.attachments.filter,
      ),
      spyOn(db.scopedDailyNotes, 'toArray').mockResolvedValue([]),
      spyOn(db.scopedDailyNotes, 'filter').mockImplementation(
        zeroCountFilter as unknown as typeof db.scopedDailyNotes.filter,
      ),
    ];

    try {
      await runCloudSync({
        userId,
        localSettings: DEFAULT_SETTINGS,
      });
      const accIdx = upsertOrder.indexOf('trading_accounts');
      const tradeIdx = upsertOrder.indexOf('trades');
      expect(accIdx).toBeGreaterThanOrEqual(0);
      expect(tradeIdx).toBeGreaterThan(accIdx);
    } finally {
      for (const s of spies) s.mockRestore();
      if (prevLocalStorageDesc) {
        Object.defineProperty(globalThis, 'localStorage', prevLocalStorageDesc);
      } else {
        delete (globalThis as { localStorage?: Storage }).localStorage;
      }
      if (prevNavDescriptor) {
        Object.defineProperty(globalThis, 'navigator', prevNavDescriptor);
      } else {
        delete (globalThis as { navigator?: Navigator }).navigator;
      }
    }
  });

  test('isLocalDbUserScopeMatching validates expected userId against LAST_USER_META_KEY cleanly', async () => {
    let storedUser: string | null = null;
    const getSpy = spyOn(db.appMeta, 'get').mockImplementation(
      (async () =>
        storedUser
          ? { key: 'lastCloudUserId', value: storedUser }
          : undefined) as unknown as typeof db.appMeta.get,
    );

    try {
      expect(await isLocalDbUserScopeMatching(null)).toBe(true);
      expect(await isLocalDbUserScopeMatching('user-a')).toBe(false);

      storedUser = 'user-a';
      expect(await isLocalDbUserScopeMatching('user-a')).toBe(true);
      expect(await isLocalDbUserScopeMatching('user-b')).toBe(false);
      expect(await isLocalDbUserScopeMatching(null)).toBe(false);

      storedUser = 'user-b';
      expect(await isLocalDbUserScopeMatching('user-a')).toBe(false);
    } finally {
      getSpy.mockRestore();
    }
  });

  test('runCloudSync aborts after fetchAllRows if auth session switched users mid-pull', async () => {
    const userIdA = 'aaaaaaaa-1111-4111-8111-111111111111';
    const userIdB = 'bbbbbbbb-2222-4222-8222-222222222222';
    let sessionCallCount = 0;

    const prevNavDescriptor = Object.getOwnPropertyDescriptor(
      globalThis,
      'navigator',
    );
    const prevLocalStorageDesc = Object.getOwnPropertyDescriptor(
      globalThis,
      'localStorage',
    );
    const storageMap = new Map<string, string>();
    Object.defineProperty(globalThis, 'navigator', {
      value: { onLine: true },
      writable: true,
      enumerable: true,
      configurable: true,
    });
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: (k: string) => storageMap.get(k) ?? null,
        setItem: (k: string, v: string) => storageMap.set(k, String(v)),
        removeItem: (k: string) => storageMap.delete(k),
      },
      writable: true,
      enumerable: true,
      configurable: true,
    });

    const accountsDeleteSpy = spyOn(db.accounts, 'delete').mockResolvedValue(undefined);
    const accountsPutSpy = spyOn(db.accounts, 'put').mockResolvedValue('acc-1');
    const mockSupabase = {
      auth: {
        getSession: async () => {
          sessionCallCount += 1;
          return {
            data: {
              session: {
                user: { id: sessionCallCount === 1 ? userIdA : userIdB },
              },
            },
            error: null,
          };
        },
      },
      from: () => ({
        select: () => ({
          eq: () => ({
            order: () => ({
              range: async () => ({
                data: [{ id: 'acc-b', user_id: userIdB, name: 'B', updated_at: '2026-12-08T10:00:00Z' }],
                error: null,
              }),
            }),
          }),
          order: () => ({
            range: async () => ({ data: [], error: null }),
          }),
        }),
      }),
    };

    const spies = [
      spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue(
        mockSupabase as unknown as ReturnType<typeof supabaseModule.getSupabaseClient>,
      ),
      spyOn(r2MediaModule, 'checkR2Health').mockResolvedValue({
        ok: true,
        r2Configured: false,
      }),
      spyOn(db, 'transaction').mockImplementation(
        (async (...args: unknown[]) => {
          const fn = args[args.length - 1] as () => Promise<unknown>;
          return fn();
        }) as typeof db.transaction,
      ),
      spyOn(db.appMeta, 'get').mockImplementation(
        (async (key: unknown) =>
          key === 'lastCloudUserId'
            ? { key: 'lastCloudUserId', value: userIdA }
            : undefined) as unknown as typeof db.appMeta.get,
      ),
      spyOn(db.accounts, 'toArray').mockResolvedValue([
        {
          id: 'acc-a',
          name: 'A',
          description: '',
          isArchived: false,
          archivedAt: null,
          createdAt: '2026-12-08T09:00:00Z',
          updatedAt: '2026-12-08T09:00:00Z',
          syncStatus: 'synced',
        },
      ]),
    ];

    try {
      const res = await runCloudSync({
        userId: userIdA,
        localSettings: DEFAULT_SETTINGS,
      });
      expect(res.aborted).toBe(true);
      expect(accountsDeleteSpy).not.toHaveBeenCalled();
      expect(accountsPutSpy).not.toHaveBeenCalled();
    } finally {
      for (const s of spies) s.mockRestore();
      accountsDeleteSpy.mockRestore();
      accountsPutSpy.mockRestore();
      if (prevLocalStorageDesc) {
        Object.defineProperty(globalThis, 'localStorage', prevLocalStorageDesc);
      } else {
        delete (globalThis as { localStorage?: Storage }).localStorage;
      }
      if (prevNavDescriptor) {
        Object.defineProperty(globalThis, 'navigator', prevNavDescriptor);
      } else {
        delete (globalThis as { navigator?: Navigator }).navigator;
      }
    }
  });

  test('reconcileAttachmentSlotConflict cleans up remote r2_key on concurrent same-ID local-wins replacement', () => {
    const res = reconcileAttachmentSlotConflict(
      {
        id: 'att-1',
        r2Key: 'users/u/trades/t/m15_att-1_local.png',
        replacedR2Key: null,
        updatedAt: '2026-12-08T12:00:00.000Z',
      },
      {
        id: 'att-1',
        trade_id: 't',
        slot: 'm15',
        source_type: 'r2',
        r2_key: 'users/u/trades/t/m15_att-1_remote.png',
        updated_at: '2026-12-08T11:00:00.000Z',
      },
    );
    expect(res.action).toBe('use_local');
    if (res.action === 'use_local') {
      expect(res.replacedR2Key).toBe('users/u/trades/t/m15_att-1_remote.png');
    }
  });

  test('Step 7.5 aborts before deleting local tombstones when auth session switches mid-purge', async () => {
    const userIdA = 'aaaaaaaa-1111-4111-8111-111111111111';
    const tradeId = 'bbbbbbbb-2222-4222-8222-222222222222';
    const stamp = '2026-12-08T14:00:00.000Z';
    let sessionCallCount = 0;

    const prevNavDescriptor = Object.getOwnPropertyDescriptor(
      globalThis,
      'navigator',
    );
    const prevLocalStorageDesc = Object.getOwnPropertyDescriptor(
      globalThis,
      'localStorage',
    );
    const storageMap = new Map<string, string>();
    Object.defineProperty(globalThis, 'navigator', {
      value: { onLine: true },
      writable: true,
      enumerable: true,
      configurable: true,
    });
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: (k: string) => storageMap.get(k) ?? null,
        setItem: (k: string, v: string) => storageMap.set(k, String(v)),
        removeItem: (k: string) => storageMap.delete(k),
      },
      writable: true,
      enumerable: true,
      configurable: true,
    });

    const deletedTrade: Trade = {
      id: 1,
      uuid: tradeId,
      dateTime: '2026-12-08T10:00',
      pair: 'EUR/USD',
      mode: 'rr',
      accountId: null,
      session: 'London',
      direction: 'Long',
      setup: 'Setup 1',
      grade: 'A',
      aimedRR: 2,
      actualGrowthR: 2,
      status: 'TP Hit',
      reached3R: false,
      followedRules: true,
      notes: '',
      m15Chart: '',
      m1Charts: ['', '', '', '', ''],
      updatedAt: stamp,
      deletedAt: stamp,
      syncStatus: 'synced',
      version: 1,
    };

    const tradesDeleteSpy = spyOn(db.trades, 'delete').mockResolvedValue(undefined);
    const mockSupabase = {
      auth: {
        getSession: async () => {
          sessionCallCount += 1;
          // Passes initial check + 4 pull checks (5 calls), then switches to null on Step 7.5
          return {
            data: {
              session: sessionCallCount <= 5 ? { user: { id: userIdA } } : null,
            },
            error: null,
          };
        },
      },
      from: (table: string) => ({
        select: () => ({
          order: () => ({
            range: async () => ({
              data:
                table === 'trades'
                  ? [
                      {
                        id: tradeId,
                        user_id: userIdA,
                        date_time: deletedTrade.dateTime,
                        pair: deletedTrade.pair,
                        mode: 'rr',
                        account_id: null,
                        session: deletedTrade.session,
                        direction: deletedTrade.direction,
                        setup: deletedTrade.setup,
                        grade: deletedTrade.grade,
                        aimed_rr: 2,
                        actual_growth_r: 2,
                        status: 'TP Hit',
                        reached_3r: false,
                        followed_rules: true,
                        notes: '',
                        updated_at: stamp,
                        deleted_at: stamp,
                        version: 1,
                      },
                    ]
                  : [],
              error: null,
            }),
          }),
          eq: () => ({
            maybeSingle: async () => ({ data: null, error: null }),
          }),
          in: async () => ({ data: [], error: null }),
        }),
        delete: () => ({
          in: async () => ({ data: [], error: null }),
        }),
      }),
    };

    const zeroCountFilter = () =>
      ({ count: async () => 0 }) as unknown as ReturnType<typeof db.trades.filter>;
    const spies = [
      spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue(
        mockSupabase as unknown as ReturnType<typeof supabaseModule.getSupabaseClient>,
      ),
      spyOn(r2MediaModule, 'checkR2Health').mockResolvedValue({
        ok: true,
        r2Configured: false,
      }),
      spyOn(db, 'transaction').mockImplementation(
        (async (...args: unknown[]) => {
          const fn = args[args.length - 1] as () => Promise<unknown>;
          return fn();
        }) as typeof db.transaction,
      ),
      spyOn(db.appMeta, 'get').mockImplementation(
        (async (key: unknown) =>
          key === 'lastCloudUserId'
            ? { key: 'lastCloudUserId', value: userIdA }
            : undefined) as unknown as typeof db.appMeta.get,
      ),
      spyOn(db.accounts, 'toArray').mockResolvedValue([]),
      spyOn(db.accounts, 'filter').mockImplementation(
        zeroCountFilter as unknown as typeof db.accounts.filter,
      ),
      spyOn(db.trades, 'toArray').mockResolvedValue([deletedTrade]),
      spyOn(db.trades, 'filter').mockImplementation(zeroCountFilter),
      spyOn(db.attachments, 'toArray').mockResolvedValue([]),
      spyOn(db.attachments, 'filter').mockImplementation(
        zeroCountFilter as unknown as typeof db.attachments.filter,
      ),
      spyOn(db.scopedDailyNotes, 'toArray').mockResolvedValue([]),
      spyOn(db.scopedDailyNotes, 'filter').mockImplementation(
        zeroCountFilter as unknown as typeof db.scopedDailyNotes.filter,
      ),
    ];

    try {
      const res = await runCloudSync({
        userId: userIdA,
        localSettings: DEFAULT_SETTINGS,
      });
      expect(res.aborted).toBe(true);
      expect(tradesDeleteSpy).not.toHaveBeenCalled();
    } finally {
      for (const s of spies) s.mockRestore();
      tradesDeleteSpy.mockRestore();
      if (prevLocalStorageDesc) {
        Object.defineProperty(globalThis, 'localStorage', prevLocalStorageDesc);
      } else {
        delete (globalThis as { localStorage?: Storage }).localStorage;
      }
      if (prevNavDescriptor) {
        Object.defineProperty(globalThis, 'navigator', prevNavDescriptor);
      } else {
        delete (globalThis as { navigator?: Navigator }).navigator;
      }
    }
  });

  test('Step 7 daily_notes rehoming skips superseded rr note and 23505 adopts newer remote conflict', async () => {
    const userId = 'aaaaaaaa-1111-4111-8111-111111111111';
    const accId = 'bbbbbbbb-2222-4222-8222-222222222222';
    const rehomedNote = {
      key: `live_account:${accId}:2026-01-15`,
      date: '2026-01-15',
      uuid: 'note-live-uuid',
      mode: 'live_account' as const,
      accountId: accId,
      note: 'Newer live note',
      updatedAt: '2026-01-15T12:00:00.000Z',
      deletedAt: null,
      syncStatus: 'pending' as const,
    };
    const staleRrNote = {
      key: 'rr:2026-01-15',
      date: '2026-01-15',
      uuid: 'note-rr-uuid',
      mode: 'rr' as const,
      accountId: null,
      note: 'Older rr note',
      updatedAt: '2026-01-15T10:00:00.000Z',
      deletedAt: null,
      syncStatus: 'pending' as const,
    };
    const conflictNote = {
      key: 'rr:2026-01-16',
      date: '2026-01-16',
      uuid: 'note-conflict-local',
      mode: 'rr' as const,
      accountId: null,
      note: 'Stale offline note',
      updatedAt: '2026-01-16T10:00:00.000Z',
      deletedAt: null,
      syncStatus: 'pending' as const,
    };

    const upsertedNotes: Array<Record<string, unknown>> = [];
    const putLocalNotes: Array<Record<string, unknown>> = [];
    const mockSupabase = {
      auth: {
        getSession: async () => ({
          data: { session: { user: { id: userId } } },
          error: null,
        }),
      },
      from: (table: string) => ({
        select: () => ({
          order: () => ({
            range: async () => ({ data: [], error: null }),
          }),
          eq: () => ({
            eq: () => ({
              eq: () => ({
                is: () => ({
                  maybeSingle: async () => ({
                    data: {
                      id: 'note-conflict-remote',
                      date_key: '2026-01-16',
                      mode: 'rr',
                      account_id: null,
                      mood: null,
                      note: 'Newer remote note',
                      updated_at: '2026-01-16T12:00:00.000Z',
                      deleted_at: null,
                    },
                    error: null,
                  }),
                }),
              }),
            }),
            maybeSingle: async () => ({ data: null, error: null }),
          }),
          in: async () => ({ data: [], error: null }),
        }),
        upsert: (payload: Record<string, unknown>) => {
          if (table === 'daily_notes') {
            upsertedNotes.push(payload);
            if (payload.date_key === '2026-01-16') {
              return {
                select: async () => ({
                  data: null,
                  error: { code: '23505', message: 'duplicate key' },
                }),
              };
            }
          }
          return {
            select: async () => ({
              data: [{ id: payload.id, updated_at: payload.updated_at }],
              error: null,
            }),
          };
        },
        delete: () => ({
          in: async () => ({ data: [], error: null }),
        }),
      }),
    };

    const zeroCountFilter = () =>
      ({ count: async () => 0 }) as unknown as ReturnType<typeof db.trades.filter>;
    const spies = [
      spyOn(supabaseModule, 'getSupabaseClient').mockReturnValue(
        mockSupabase as unknown as ReturnType<typeof supabaseModule.getSupabaseClient>,
      ),
      spyOn(r2MediaModule, 'checkR2Health').mockResolvedValue({
        ok: true,
        r2Configured: false,
      }),
      spyOn(db, 'transaction').mockImplementation(
        (async (...args: unknown[]) => {
          const fn = args[args.length - 1] as () => Promise<unknown>;
          return fn();
        }) as typeof db.transaction,
      ),
      spyOn(db.appMeta, 'get').mockImplementation(
        (async (key: unknown) =>
          key === 'lastCloudUserId'
            ? { key: 'lastCloudUserId', value: userId }
            : undefined) as unknown as typeof db.appMeta.get,
      ),
      spyOn(db.appMeta, 'put').mockResolvedValue('lastSyncedAt'),
      spyOn(db.accounts, 'toArray').mockResolvedValue([]),
      spyOn(db.accounts, 'filter').mockImplementation(
        zeroCountFilter as unknown as typeof db.accounts.filter,
      ),
      spyOn(db.trades, 'toArray').mockResolvedValue([]),
      spyOn(db.trades, 'filter').mockImplementation(zeroCountFilter),
      spyOn(db.attachments, 'toArray').mockResolvedValue([]),
      spyOn(db.attachments, 'filter').mockImplementation(
        zeroCountFilter as unknown as typeof db.attachments.filter,
      ),
      spyOn(db.scopedDailyNotes, 'toArray').mockResolvedValue([
        rehomedNote,
        staleRrNote,
        conflictNote,
      ]),
      spyOn(db.scopedDailyNotes, 'get').mockResolvedValue(undefined),
      spyOn(db.scopedDailyNotes, 'delete').mockResolvedValue(undefined),
      spyOn(db.scopedDailyNotes, 'update').mockResolvedValue(1),
      spyOn(db.scopedDailyNotes, 'put').mockImplementation((async (n: unknown) => {
        putLocalNotes.push(n as Record<string, unknown>);
        return 'ok';
      }) as unknown as typeof db.scopedDailyNotes.put),
      spyOn(db.scopedDailyNotes, 'filter').mockImplementation(
        zeroCountFilter as unknown as typeof db.scopedDailyNotes.filter,
      ),
    ];

    const prevNavDescriptor = Object.getOwnPropertyDescriptor(
      globalThis,
      'navigator',
    );
    const prevLocalStorageDesc = Object.getOwnPropertyDescriptor(
      globalThis,
      'localStorage',
    );
    const storageMap = new Map<string, string>();
    Object.defineProperty(globalThis, 'navigator', {
      value: { onLine: true },
      writable: true,
      enumerable: true,
      configurable: true,
    });
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: (k: string) => storageMap.get(k) ?? null,
        setItem: (k: string, v: string) => storageMap.set(k, String(v)),
        removeItem: (k: string) => storageMap.delete(k),
      },
      writable: true,
      enumerable: true,
      configurable: true,
    });

    try {
      await runCloudSync({
        userId,
        localSettings: DEFAULT_SETTINGS,
      });
      const pushed20260115 = upsertedNotes.filter(
        (n) => n.date_key === '2026-01-15',
      );
      expect(pushed20260115).toHaveLength(1);
      expect(pushed20260115[0].note).toBe('Newer live note');

      const pushed20260116 = upsertedNotes.filter(
        (n) => n.date_key === '2026-01-16',
      );
      expect(pushed20260116).toHaveLength(1);
      const adoptedConflict = putLocalNotes.find(
        (n) => n.key === 'rr:2026-01-16' && n.syncStatus === 'synced',
      );
      expect(adoptedConflict?.note).toBe('Newer remote note');
    } finally {
      for (const s of spies) s.mockRestore();
      if (prevLocalStorageDesc) {
        Object.defineProperty(globalThis, 'localStorage', prevLocalStorageDesc);
      } else {
        delete (globalThis as { localStorage?: Storage }).localStorage;
      }
      if (prevNavDescriptor) {
        Object.defineProperty(globalThis, 'navigator', prevNavDescriptor);
      } else {
        delete (globalThis as { navigator?: Navigator }).navigator;
      }
    }
  });

  test('reconcilePlaybookDefinitions adopts incoming cloud/import updates for untouched fields while preserving unsaved local edits', () => {
    const step1 = reconcilePlaybookDefinitions(
      { def1: '', def2: '', def3: '' },
      { def1: '', def2: '', def3: '' },
      { def1: 'Sweep Asian low', def2: 'OB retest', def3: '' },
    );
    expect(step1.nextDraft).toEqual({
      def1: 'Sweep Asian low',
      def2: 'OB retest',
      def3: '',
    });
    expect(step1.nextSynced).toEqual({
      def1: 'Sweep Asian low',
      def2: 'OB retest',
      def3: '',
    });

    const step2 = reconcilePlaybookDefinitions(
      { def1: 'Unsaved local edit', def2: 'OB retest', def3: '' },
      step1.nextSynced,
      { def1: 'Remote v2', def2: 'Remote OB v2', def3: 'Sniper v2' },
    );
    expect(step2.nextDraft).toEqual({
      def1: 'Unsaved local edit',
      def2: 'Remote OB v2',
      def3: 'Sniper v2',
    });
    expect(step2.nextSynced).toEqual({
      def1: 'Remote v2',
      def2: 'Remote OB v2',
      def3: 'Sniper v2',
    });
  });

  test('isValidBase64DataImage rejects partial/truncated data:image/ strings', () => {
    expect(isValidBase64DataImage('data:image/')).toBe(false);
    expect(isValidBase64DataImage('data:image/png;base64,')).toBe(false);
    expect(isValidBase64DataImage('data:image/png;base64,not!valid')).toBe(false);
    expect(isValidBase64DataImage('data:image/png;base64,AQID')).toBe(true);
  });

  test('sanitizeUserSettings enforces upper bounds matching SettingsModal', () => {
    const out = sanitizeUserSettings(
      {
        partialTriggerR: 10000,
        riskPercentPerTrade: 10000,
        maxDailyLossR: 1000000,
        maxOverallDrawdownR: 1000000,
        maxTradesPerDay: 2147483648,
      },
      DEFAULT_SETTINGS,
    );
    expect(out.partialTriggerR).toBe(DEFAULT_SETTINGS.partialTriggerR);
    expect(out.riskPercentPerTrade).toBe(DEFAULT_SETTINGS.riskPercentPerTrade);
    expect(out.maxDailyLossR).toBe(DEFAULT_SETTINGS.maxDailyLossR);
    expect(out.maxOverallDrawdownR).toBe(DEFAULT_SETTINGS.maxOverallDrawdownR);
    expect(out.maxTradesPerDay).toBe(2147483647);
  });
});
