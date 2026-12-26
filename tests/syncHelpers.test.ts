import { describe, expect, spyOn, test } from 'bun:test';
import { buildDailyNoteScopeKey, db } from '../src/db/database';
import {
  awaitUpsertWithServerTimestamps,
  clearLocalJournalData,
  ensureLocalUserScope,
  runCloudSync,
  computePreparedAttachmentsForTrade,
} from '../src/lib/cloudSync';
import * as r2MediaModule from '../src/lib/r2Media';
import * as supabaseModule from '../src/lib/supabaseClient';
import {
  DEFAULT_SETTINGS,
  hasExplicitSavedSettings,
  loadSettings,
  sanitizeUserSettings,
  saveSettings,
} from '../src/utils/settings';
import {
  getBackupTimestamps,
  markJournalModified,
} from '../src/utils/localFileSync';
import {
  dataUrlToBlob,
  extractR2KeyFromSignedUrl,
  invalidateR2ReadUrl,
  isR2SignedUrl,
  sha256Hex,
} from '../src/lib/r2Media';
import {
  clearBackupR2Cache,
  hydrateTradesForBackup,
} from '../src/lib/backupHydration';
import {
  compareIsoTimestamps,
  createSingleFlightRunner,
  extractErrorMessage,
  fetchAllRows,
  isValidUuid,
  nextMonotonicIsoTimestamp,
  reconcileAttachmentSlotConflict,
  reconcileDailyNotePush,
  reconcileOrphanedAccountRef,
  toLocalTradeFromRemote,
  toRemoteTrade,
} from '../src/lib/syncHelpers';
import {
  buildChartSlides,
  isCloudRef,
  sanitizeChartSource,
} from '../src/utils/image';
import type { Trade, TradeAttachment } from '../src/types/trade';

describe('syncHelpers & R2 URL safety', () => {
  test('compareIsoTimestamps compares equivalent +00:00 and Z strings numerically', () => {
    expect(
      compareIsoTimestamps(
        '2026-12-05T14:00:00.000+00:00',
        '2026-12-05T14:00:00.000Z',
      ),
    ).toBe(0);
    expect(
      compareIsoTimestamps(
        '2026-12-05T18:00:00+04:00',
        '2026-12-05T14:00:01Z',
      ),
    ).toBe(-1);
    expect(
      compareIsoTimestamps(
        '2026-12-05T14:00:05+00:00',
        '2026-12-05T14:00:00Z',
      ),
    ).toBe(1);
    expect(compareIsoTimestamps(null, '2026-12-05T14:00:00Z')).toBe(-1);
    expect(compareIsoTimestamps('2026-12-05T14:00:00Z', null)).toBe(1);
  });

  test('extractR2KeyFromSignedUrl & isR2SignedUrl identify presigned R2 URLs accurately', () => {
    const signedUrl =
      'https://00000000000000000000000000000000.r2.cloudflarestorage.com/example-bucket/users/user-1/trades/trade-1/m15_att-1.jpg?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Expires=900&X-Amz-Signature=deadbeef';
    expect(isR2SignedUrl(signedUrl)).toBe(true);
    expect(extractR2KeyFromSignedUrl(signedUrl)).toBe(
      'users/user-1/trades/trade-1/m15_att-1.jpg',
    );

    const externalUrl = 'https://www.tradingview.com/x/abcd1234/';
    expect(isR2SignedUrl(externalUrl)).toBe(false);
    expect(extractR2KeyFromSignedUrl(externalUrl)).toBeNull();
  });

  test('fetchAllRows paginates past the 1,000-row Supabase cap cleanly', async () => {
    const dataset = Array.from({ length: 1250 }, (_, idx) => ({
      id: `row-${String(idx).padStart(4, '0')}`,
    }));
    let rangeCalls = 0;

    const mockClient = {
      from: (_table: string) => ({
        select: (_cols: string) => ({
          order: (_col: string, _opts: { ascending: boolean }) => ({
            range: async (from: number, to: number) => {
              rangeCalls += 1;
              return { data: dataset.slice(from, to + 1), error: null };
            },
          }),
        }),
      }),
    };

    const rows = await fetchAllRows(mockClient, 'trades', 'id', 1000);
    expect(rows).toHaveLength(1250);
    expect(rangeCalls).toBe(2);
    expect(rows[1249].id).toBe('row-1249');
  });

  test('createSingleFlightRunner never overlaps concurrent runs and coalesces pending triggers', async () => {
    let active = 0;
    let maxConcurrent = 0;
    let runs = 0;

    const lockedRun = createSingleFlightRunner(async (val: number) => {
      runs += 1;
      active += 1;
      maxConcurrent = Math.max(maxConcurrent, active);
      await new Promise((r) => setTimeout(r, 15));
      active -= 1;
      return val * 2;
    });

    const [r1, r2, r3] = await Promise.all([
      lockedRun(1),
      lockedRun(2),
      lockedRun(3),
    ]);

    expect(maxConcurrent).toBe(1);
    expect(runs).toBe(2);
    expect(r1).toBe(2);
    expect(r2).toBe(6);
    expect(r3).toBe(6);
  });

  test('buildDailyNoteScopeKey isolates notes per mode and live account', () => {
    const rrKey = buildDailyNoteScopeKey('rr', null, '2026-12-05');
    const live1 = buildDailyNoteScopeKey('live_account', 'acc-1', '2026-12-05');
    const live2 = buildDailyNoteScopeKey('live_account', 'acc-2', '2026-12-05');

    expect(rrKey).toBe('rr:2026-12-05');
    expect(live1).toBe('live_account:acc-1:2026-12-05');
    expect(live2).toBe('live_account:acc-2:2026-12-05');
    expect(new Set([rrKey, live1, live2]).size).toBe(3);
  });

  test('toRemoteTrade and toLocalTradeFromRemote round-trip Asia/Sydney sessions', () => {
    const local: Trade = {
      id: 7,
      uuid: 't-7',
      mode: 'live_account',
      accountId: 'acc-1',
      dateTime: '2026-12-05T04:15',
      pair: 'XAUUSD',
      direction: 'Long',
      session: 'Asia',
      setup: 'Setup 2',
      followedRules: true,
      aimedRR: 4,
      reached3R: true,
      status: 'TP Hit',
      actualGrowthR: 3.5,
      m15Chart: '',
      m1Charts: ['', '', '', '', ''],
      notes: 'Asia sweep',
      version: 2,
      updatedAt: '2026-12-05T05:00:00.000Z',
    };

    const remote = toRemoteTrade(
      local,
      'user-1',
      '2026-12-05T05:00:00.000Z',
      () => 'fp-7',
      null,
    );
    expect(remote.session).toBe('Asia');

    const roundTripped = toLocalTradeFromRemote(remote);
    expect(roundTripped.session).toBe('Asia');
    expect(roundTripped.accountId).toBe('acc-1');
    expect(roundTripped.mode).toBe('live_account');

    const remoteAllFalseChecklist = toRemoteTrade(
      { ...local, checklist: { 'Rule 1': false, 'Rule 2': false } },
      'user-1',
      '2026-12-05T05:00:00.000Z',
      () => 'fp-7',
      null,
    );
    expect(remoteAllFalseChecklist.checklist).toBeNull();

    const mixedChecklist = { 'Rule 1': true, 'Rule 2': false };
    const remoteMixedChecklist = toRemoteTrade(
      { ...local, checklist: mixedChecklist },
      'user-1',
      '2026-12-05T05:00:00.000Z',
      () => 'fp-7',
      null,
    );
    expect(remoteMixedChecklist.checklist).toEqual(mixedChecklist);
  });

  test('reconcileDailyNotePush prevents two-device duplicate key collisions', () => {
    const remote = {
      id: 'remote-note-uuid',
      date_key: '2026-12-05',
      mode: 'rr',
      account_id: null,
      mood: 'Disciplined',
      note: 'Remote note',
      updated_at: '2026-12-05T12:00:00.000Z',
      deleted_at: null,
    };

    const pushLocalNewer = reconcileDailyNotePush(
      { uuid: 'local-different-uuid', updatedAt: '2026-12-05T12:05:00.000Z' },
      remote,
      'fallback-uuid',
    );
    expect(pushLocalNewer).toEqual({
      action: 'push',
      targetUuid: 'remote-note-uuid',
    });

    const adoptRemoteNewer = reconcileDailyNotePush(
      { uuid: 'local-different-uuid', updatedAt: '2026-12-05T11:55:00.000Z' },
      remote,
      'fallback-uuid',
    );
    expect(adoptRemoteNewer).toEqual({
      action: 'adopt_remote',
      remote,
    });

    const pushFresh = reconcileDailyNotePush(
      { uuid: undefined, updatedAt: '2026-12-05T12:05:00.000Z' },
      undefined,
      'fallback-uuid',
    );
    expect(pushFresh).toEqual({
      action: 'push',
      targetUuid: 'fallback-uuid',
    });
  });

  test('isCloudRef detects private R2 refs and rejects traversal or http URLs', () => {
    expect(isCloudRef('r2://users/user-1/trades/trade-1/m15_att-1.jpg')).toBe(
      true,
    );
    expect(isCloudRef('r2://users/user-1/../secret.jpg')).toBe(false);
    expect(isCloudRef('https://example.com/chart.png')).toBe(false);
    expect(isCloudRef('data:image/png;base64,AAAA')).toBe(false);
  });

  test('hydrateTradesForBackup resolves inline, external, and tracks missing offline R2 images accurately', async () => {
    const trades: Trade[] = [
      {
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
        reached3R: true,
        status: 'TP Hit',
        actualGrowthR: 3,
        m15Chart: '',
        m1Charts: ['', '', '', '', ''],
        notes: '',
      },
    ];
    const atts: TradeAttachment[] = [
      {
        id: 'a-1',
        tradeUuid: 't-1',
        slot: 'm15',
        sortOrder: 0,
        label: 'M15 Chart',
        sourceType: 'r2',
        r2Key: 'users/u1/trades/t-1/m15_a-1.jpg',
        externalUrl: null,
        localDataUrl: null,
        uploadStatus: 'uploaded',
        updatedAt: '2026-12-05T10:00:00Z',
        deletedAt: null,
      },
      {
        id: 'a-2',
        tradeUuid: 't-1',
        slot: 'm1_0',
        sortOrder: 1,
        label: '1M #1',
        sourceType: 'external_url',
        r2Key: null,
        externalUrl: 'https://www.tradingview.com/x/abcd1234/',
        localDataUrl: null,
        uploadStatus: 'uploaded',
        updatedAt: '2026-12-05T10:00:00Z',
        deletedAt: null,
      },
    ];

    const res = await hydrateTradesForBackup(trades, atts, {
      fetchMissingR2: false,
    });
    expect(res.missingR2Count).toBe(1);
    expect(res.embeddedCount).toBe(0);
    expect(res.trades[0].m15Chart).toBe('r2://users/u1/trades/t-1/m15_a-1.jpg');
    expect(res.trades[0].m1Charts[0]).toBe(
      'https://www.tradingview.com/x/abcd1234/',
    );
  });

  test('hydrateTradesForBackup separates r2DataUrlCache entries when the same r2Key is replaced with new sha256 or updatedAt', async () => {
    clearBackupR2Cache();
    let fetchCalls = 0;
    const sharedKey = 'users/u1/trades/t-cache/m15_shared.jpg';
    const trade: Trade = {
      id: 1,
      uuid: 't-cache',
      mode: 'rr',
      accountId: null,
      dateTime: '2026-12-06T10:00',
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
    const attV1: TradeAttachment = {
      id: 'shared',
      tradeUuid: 't-cache',
      slot: 'm15',
      sortOrder: 0,
      label: 'M15 Chart',
      sourceType: 'r2',
      r2Key: sharedKey,
      externalUrl: null,
      localDataUrl: null,
      sha256: 'hash-v1',
      uploadStatus: 'uploaded',
      updatedAt: '2026-12-06T10:00:00Z',
      deletedAt: null,
    };

    try {
      const first = await hydrateTradesForBackup([trade], [attV1], {
        getSignedReadUrlsFn: async (keys) =>
          Object.fromEntries(keys.map((k) => [k, 'https://r2.test/v1'])),
        fetchImageAsDataUrlFn: async () => {
          fetchCalls += 1;
          return 'data:image/jpeg;base64,OLD';
        },
      });
      expect(fetchCalls).toBe(1);
      expect(first.trades[0].m15Chart).toBe('data:image/jpeg;base64,OLD');

      const cachedHit = await hydrateTradesForBackup([trade], [attV1], {
        getSignedReadUrlsFn: async (keys) =>
          Object.fromEntries(keys.map((k) => [k, 'https://r2.test/v1'])),
        fetchImageAsDataUrlFn: async () => {
          fetchCalls += 1;
          return 'data:image/jpeg;base64,SHOULD_NOT_FETCH';
        },
      });
      expect(fetchCalls).toBe(1);
      expect(cachedHit.trades[0].m15Chart).toBe('data:image/jpeg;base64,OLD');

      const attV2: TradeAttachment = {
        ...attV1,
        sha256: 'hash-v2',
        updatedAt: '2026-12-06T10:05:00Z',
      };
      const second = await hydrateTradesForBackup([trade], [attV2], {
        getSignedReadUrlsFn: async (keys) =>
          Object.fromEntries(keys.map((k) => [k, 'https://r2.test/v2'])),
        fetchImageAsDataUrlFn: async () => {
          fetchCalls += 1;
          return 'data:image/jpeg;base64,NEW';
        },
      });
      expect(fetchCalls).toBe(2);
      expect(second.trades[0].m15Chart).toBe('data:image/jpeg;base64,NEW');
    } finally {
      clearBackupR2Cache();
    }
  });

  test('sha256Hex(dataUrlToBlob) hashes binary image bytes and buildChartSlides orders slides cleanly', async () => {
    const sampleDataUrl =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2Z0AAAAASUVORK5CYII=';
    const blob = dataUrlToBlob(sampleDataUrl);
    const binaryHash = await sha256Hex(blob);
    const stringHash = await sha256Hex(sampleDataUrl);

    expect(binaryHash).toMatch(/^[a-f0-9]{64}$/);
    expect(binaryHash).not.toBe(stringHash);

    const slides = buildChartSlides({
      m15Chart: 'r2://users/u1/trades/t1/m15_a1.jpg',
      m1Charts: [
        'https://www.tradingview.com/x/AbCd1234/',
        '',
        'https://example.com/chart.png',
        '',
        '',
      ],
    });
    expect(slides).toEqual([
      {
        label: 'M15 Chart',
        src: 'r2://users/u1/trades/t1/m15_a1.jpg',
        rawUrl: undefined,
      },
      {
        label: '1M #1',
        src: 'https://s3.tradingview.com/snapshots/a/AbCd1234.png',
        rawUrl: 'https://www.tradingview.com/x/AbCd1234/',
      },
      {
        label: '1M #3',
        src: 'https://example.com/chart.png',
        rawUrl: 'https://example.com/chart.png',
      },
    ]);
  });

  test('reconcileOrphanedAccountRef rehomes missing live accounts to rr without breaking foreign keys', () => {
    const valid = new Set(['acc-live-1']);

    expect(
      reconcileOrphanedAccountRef(
        { mode: 'live_account', accountId: 'acc-live-1' },
        valid,
      ),
    ).toEqual({ mode: 'live_account', accountId: 'acc-live-1', rehomed: false });

    expect(
      reconcileOrphanedAccountRef(
        { mode: 'live_account', accountId: 'acc-deleted' },
        valid,
      ),
    ).toEqual({ mode: 'rr', accountId: null, rehomed: true });

    expect(
      reconcileOrphanedAccountRef({ mode: 'rr', accountId: null }, valid),
    ).toEqual({ mode: 'rr', accountId: null, rehomed: false });
  });

  test('isValidUuid, extractErrorMessage, reconcileAttachmentSlotConflict, and toLocalTradeFromRemote guards work cleanly', () => {
    expect(isValidUuid('550e8400-e29b-41d4-a716-446655440000')).toBe(true);
    expect(isValidUuid('not-a-uuid')).toBe(false);

    expect(extractErrorMessage(new Error('Network down'))).toBe('Network down');
    expect(
      extractErrorMessage({ message: 'Duplicate key', hint: 'slot unique' }),
    ).toBe('Duplicate key (slot unique)');
    expect(extractErrorMessage(null, 'Default fallback')).toBe('Default fallback');

    const conflictNewerRemote = reconcileAttachmentSlotConflict(
      { id: 'loc-1', updatedAt: '2026-12-05T10:00:00Z', replacedR2Key: null },
      {
        id: 'rem-1',
        trade_id: 't-1',
        slot: 'm15',
        source_type: 'r2',
        r2_key: 'users/u/trades/t-1/m15.jpg',
        updated_at: '2026-12-05T10:05:00Z',
      },
    );
    expect(conflictNewerRemote.action).toBe('adopt_remote');

    const conflictNewerLocal = reconcileAttachmentSlotConflict(
      { id: 'loc-1', updatedAt: '2026-12-05T10:10:00Z', replacedR2Key: null },
      {
        id: 'rem-1',
        trade_id: 't-1',
        slot: 'm15',
        source_type: 'r2',
        r2_key: 'users/u/trades/t-1/m15.jpg',
        updated_at: '2026-12-05T10:05:00Z',
      },
    );
    expect(conflictNewerLocal).toEqual({
      action: 'use_local',
      targetId: 'rem-1',
      replacedR2Key: 'users/u/trades/t-1/m15.jpg',
      extraOrphanR2Keys: [],
    });

    const sameIdNewerRemote = reconcileAttachmentSlotConflict(
      { id: 'same-id', updatedAt: '2026-12-05T10:00:00Z', replacedR2Key: null },
      {
        id: 'same-id',
        trade_id: 't-1',
        slot: 'm15',
        source_type: 'r2',
        r2_key: 'users/u/trades/t-1/m15-v2.jpg',
        updated_at: '2026-12-05T10:15:00Z',
      },
    );
    expect(sameIdNewerRemote).toEqual({
      action: 'adopt_remote',
      remote: {
        id: 'same-id',
        trade_id: 't-1',
        slot: 'm15',
        source_type: 'r2',
        r2_key: 'users/u/trades/t-1/m15-v2.jpg',
        updated_at: '2026-12-05T10:15:00Z',
      },
      deleteLocalId: '',
      orphanR2Keys: [],
    });

    const adoptWithOrphanKey = reconcileAttachmentSlotConflict(
      {
        id: 'loc-2',
        updatedAt: '2026-12-05T10:00:00Z',
        r2Key: 'users/u/trades/t-1/m15-orphan.jpg',
        replacedR2Key: null,
      },
      {
        id: 'rem-2',
        trade_id: 't-1',
        slot: 'm15',
        source_type: 'r2',
        r2_key: 'users/u/trades/t-1/m15-remote.jpg',
        updated_at: '2026-12-05T10:05:00Z',
      },
    );
    expect(adoptWithOrphanKey.action).toBe('adopt_remote');
    if (adoptWithOrphanKey.action === 'adopt_remote') {
      expect(adoptWithOrphanKey.orphanR2Keys).toEqual([
        'users/u/trades/t-1/m15-orphan.jpg',
      ]);
    }

    const localFromRemote = toLocalTradeFromRemote(
      {
        id: '550e8400-e29b-41d4-a716-446655440000',
        mode: 'rr',
        date_time: '2026-12-05T10:00',
        pair: 'EURUSD',
        session: 'London',
        setup: 'Setup 1',
        followed_rules: true,
        aimed_rr: 3,
        reached_3r: true,
        status: 'TP Hit',
        actual_growth_r: 3,
      },
      {
        id: 1,
        uuid: '550e8400-e29b-41d4-a716-446655440000',
        mode: 'rr',
        accountId: null,
        dateTime: '2026-12-05T10:00',
        pair: 'EURUSD',
        session: 'London',
        setup: 'Setup 1',
        followedRules: true,
        aimedRR: 3,
        reached3R: true,
        status: 'TP Hit',
        actualGrowthR: 3,
        m15Chart: 'data:image/png;base64,KEEPME',
        m1Charts: [
          'https://stale-signed-r2.example.com/old.jpg',
          'r2://stale/ref.jpg',
          'data:image/jpeg;base64,KEEP2',
          '',
          '',
        ],
        notes: '',
      },
    );
    expect(localFromRemote.m15Chart).toBe('data:image/png;base64,KEEPME');
    expect(localFromRemote.m1Charts).toEqual([
      '',
      '',
      'data:image/jpeg;base64,KEEP2',
      '',
      '',
    ]);
  });

  test('hydrateTradesForBackup preserves >60 R2 images without LRU eviction during single export', async () => {
    clearBackupR2Cache();
    const count = 65;
    const trades: Trade[] = Array.from({ length: count }, (_, i) => ({
      id: i + 1,
      uuid: `t-${i + 1}`,
      mode: 'rr',
      accountId: null,
      dateTime: '2026-12-05T10:00',
      pair: 'XAUUSD',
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
    }));
    const atts: TradeAttachment[] = Array.from({ length: count }, (_, i) => ({
      id: `a-${i + 1}`,
      tradeUuid: `t-${i + 1}`,
      slot: 'm15',
      sortOrder: 0,
      label: 'M15 Chart',
      sourceType: 'r2',
      r2Key: `users/u1/trades/t-${i + 1}/m15_a-${i + 1}.jpg`,
      externalUrl: null,
      localDataUrl: null,
      uploadStatus: 'uploaded',
      updatedAt: '2026-12-05T10:00:00Z',
      deletedAt: null,
    }));

    const res = await hydrateTradesForBackup(trades, atts, {
      getSignedReadUrlsFn: async (keys) =>
        Object.fromEntries(keys.map((k) => [k, `https://signed.example/${k}`])),
      fetchImageAsDataUrlFn: async (url) =>
        `data:image/jpeg;base64,${btoa(url)}`,
    });

    try {
      expect(res.embeddedCount).toBe(count);
      expect(res.missingR2Count).toBe(0);
      expect(res.trades[0].m15Chart.startsWith('data:image/jpeg;base64,')).toBe(
        true,
      );
      expect(
        res.trades[count - 1].m15Chart.startsWith('data:image/jpeg;base64,'),
      ).toBe(true);
    } finally {
      clearBackupR2Cache();
    }
  });

  function createMemoryStorage(): Storage {
    const store = new Map<string, string>();
    return {
      get length() {
        return store.size;
      },
      clear() {
        store.clear();
      },
      getItem(key: string) {
        return store.get(key) ?? null;
      },
      key(index: number) {
        return Array.from(store.keys())[index] ?? null;
      },
      removeItem(key: string) {
        store.delete(key);
      },
      setItem(key: string, value: string) {
        store.set(key, String(value));
      },
    };
  }

  function setupMockIndexedDbScope(initialLastUser: string | null) {
    let lastUserStored = initialLastUser;
    const clearedTables: string[] = [];
    const deletedMetaKeys: string[] = [];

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
    const delSpy = spyOn(db.appMeta, 'delete').mockImplementation(
      async (key: string) => {
        if (key === 'lastCloudUserId') {
          lastUserStored = null;
        }
        deletedMetaKeys.push(key);
      },
    );
    const txSpy = spyOn(db, 'transaction').mockImplementation((async (
      ...args: unknown[]
    ) => {
      const fn = args[args.length - 1] as () => Promise<unknown>;
      return fn();
    }) as typeof db.transaction);
    const tradesClearSpy = spyOn(db.trades, 'clear').mockImplementation(
      async () => {
        clearedTables.push('trades');
      },
    );
    const notesClearSpy = spyOn(
      db.scopedDailyNotes,
      'clear',
    ).mockImplementation(async () => {
      clearedTables.push('scopedDailyNotes');
    });
    const accClearSpy = spyOn(db.accounts, 'clear').mockImplementation(
      async () => {
        clearedTables.push('accounts');
      },
    );
    const attClearSpy = spyOn(db.attachments, 'clear').mockImplementation(
      async () => {
        clearedTables.push('attachments');
      },
    );

    const prevNavDescriptor = Object.getOwnPropertyDescriptor(
      globalThis,
      'navigator',
    );
    const prevStorageDescriptor = Object.getOwnPropertyDescriptor(
      globalThis,
      'localStorage',
    );
    Object.defineProperty(globalThis, 'navigator', {
      value: { onLine: false },
      configurable: true,
    });
    Object.defineProperty(globalThis, 'localStorage', {
      value: createMemoryStorage(),
      configurable: true,
    });

    return {
      getLastUser: () => lastUserStored,
      clearedTables,
      deletedMetaKeys,
      restore() {
        if (prevNavDescriptor) {
          Object.defineProperty(globalThis, 'navigator', prevNavDescriptor);
        } else {
          delete (globalThis as { navigator?: Navigator }).navigator;
        }
        if (prevStorageDescriptor) {
          Object.defineProperty(
            globalThis,
            'localStorage',
            prevStorageDescriptor,
          );
        } else {
          delete (globalThis as { localStorage?: Storage }).localStorage;
        }
        getSpy.mockRestore();
        putSpy.mockRestore();
        delSpy.mockRestore();
        txSpy.mockRestore();
        tradesClearSpy.mockRestore();
        notesClearSpy.mockRestore();
        accClearSpy.mockRestore();
        attClearSpy.mockRestore();
      },
    };
  }

  test('ensureLocalUserScope and offline runCloudSync clear previous user cache, settings, and backup handle before early offline return', async () => {
    const scope = setupMockIndexedDbScope('user-prev');
    let switchedCount = 0;

    try {
      saveSettings(
        { ...DEFAULT_SETTINGS, brandName: 'User A Desk' },
        { markExplicit: true },
      );
      markJournalModified();
      expect(loadSettings().brandName).toBe('User A Desk');
      expect(hasExplicitSavedSettings()).toBe(true);

      const switchedSame = await ensureLocalUserScope('user-prev', () => {
        switchedCount += 1;
      });
      expect(switchedSame).toBe(false);
      expect(scope.clearedTables).toEqual([]);
      expect(loadSettings().brandName).toBe('User A Desk');

      const status = await runCloudSync({
        userId: 'user-next',
        localSettings: { ...DEFAULT_SETTINGS, brandName: 'User A Desk' },
        onUserSwitched: () => {
          switchedCount += 1;
        },
      });
      expect(status.state).toBe('offline');
      expect(scope.getLastUser()).toBe('user-next');
      expect(switchedCount).toBe(1);
      expect(scope.clearedTables).toEqual([
        'trades',
        'scopedDailyNotes',
        'accounts',
        'attachments',
      ]);
      expect(scope.deletedMetaKeys).toContain('autoBackupFileHandle');
      expect(scope.deletedMetaKeys).toContain('lastCloudSyncedAt');
      expect(scope.deletedMetaKeys).toContain('settingsSyncedForUser');
      expect(loadSettings().brandName).toBe(DEFAULT_SETTINGS.brandName);
      expect(loadSettings().updatedAt).toBeUndefined();
      expect(hasExplicitSavedSettings()).toBe(false);
      expect(getBackupTimestamps()).toEqual({
        lastBackupAt: 0,
        lastModifiedAt: 0,
      });
    } finally {
      scope.restore();
    }
  });

  test('computePreparedAttachmentsForTrade marks newly created or un-deleted r2:// attachments as pending', async () => {
    const tradeUuid = '550e8400-e29b-41d4-a716-446655440777';
    const r2Key = `users/u1/trades/${tradeUuid}/m15_att1.jpg`;

    const existingSoftDeleted: TradeAttachment = {
      id: 'att-soft-deleted',
      tradeUuid,
      slot: 'm15',
      sortOrder: 0,
      label: 'M15 Chart',
      sourceType: 'r2',
      r2Key,
      externalUrl: null,
      localDataUrl: null,
      uploadStatus: 'uploaded',
      updatedAt: '2026-10-01T00:00:00Z',
      deletedAt: '2026-10-02T00:00:00Z',
    };

    const baseTrade: Trade = {
      uuid: tradeUuid,
      mode: 'rr',
      accountId: null,
      dateTime: '2026-10-01T10:00',
      pair: 'EURUSD',
      session: 'London',
      setup: 'Setup 1',
      followedRules: true,
      aimedRR: 3,
      reached3R: true,
      status: 'TP Hit',
      actualGrowthR: 3,
      m15Chart: `r2://${r2Key}`,
      m1Charts: ['', '', '', '', ''],
      notes: '',
    };

    const created = await computePreparedAttachmentsForTrade(baseTrade, []);
    const resurrected = await computePreparedAttachmentsForTrade(baseTrade, [
      existingSoftDeleted,
    ]);

    expect(created.attachmentsToPut).toHaveLength(1);
    expect(created.attachmentsToPut[0].sourceType).toBe('r2');
    expect(created.attachmentsToPut[0].uploadStatus).toBe('pending');
    expect(resurrected.attachmentsToPut).toHaveLength(1);
    expect(resurrected.attachmentsToPut[0].id).toBe('att-soft-deleted');
    expect(resurrected.attachmentsToPut[0].deletedAt).toBeNull();
    expect(resurrected.attachmentsToPut[0].uploadStatus).toBe('pending');
  });

  test('runCloudSync aborts before mutating local cache when clearLocalJournalData invalidates epoch mid-flight', async () => {
    const scope = setupMockIndexedDbScope('user-active');
    Object.defineProperty(globalThis, 'navigator', {
      value: { onLine: true },
      configurable: true,
    });

    const accPutCalls: unknown[] = [];
    const accPutSpy = spyOn(db.accounts, 'put').mockImplementation((async (
      item: unknown,
    ) => {
      accPutCalls.push(item);
      return 'acc-1';
    }) as typeof db.accounts.put);
    const accToArraySpy = spyOn(db.accounts, 'toArray').mockResolvedValue([]);
    const r2HealthSpy = spyOn(r2MediaModule, 'checkR2Health').mockResolvedValue({
      ok: true,
      r2Configured: false,
    });

    const fakeSupabase = {
      from: () => ({
        select: () => ({
          order: () => ({
            range: async () => {
              // Simulate user signing out while remote pull is in flight
              await clearLocalJournalData();
              return {
                data: [
                  {
                    id: 'acc-remote-leaked',
                    name: 'User A Private Account',
                    description: '',
                    is_archived: false,
                    archived_at: null,
                    created_at: '2026-10-01T00:00:00Z',
                    updated_at: '2026-10-01T00:00:00Z',
                    deleted_at: null,
                  },
                ],
                error: null,
              };
            },
          }),
        }),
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

    try {
      const status = await runCloudSync({
        userId: 'user-active',
        localSettings: DEFAULT_SETTINGS,
      });
      expect(status.state).toBe('offline');
      expect(accPutCalls).toEqual([]);
      expect(scope.getLastUser()).toBeNull();
    } finally {
      supabaseSpy.mockRestore();
      r2HealthSpy.mockRestore();
      accToArraySpy.mockRestore();
      accPutSpy.mockRestore();
      scope.restore();
    }
  });

  test('clearLocalJournalData wipes IndexedDB tables, auth/backup meta keys, localStorage settings, and backup timestamps', async () => {
    const scope = setupMockIndexedDbScope('user-signed-in');

    try {
      saveSettings(
        { ...DEFAULT_SETTINGS, brandName: 'Private Desk', maxDailyLossR: 3 },
        { markExplicit: true },
      );
      markJournalModified();

      await clearLocalJournalData();

      expect(scope.getLastUser()).toBeNull();
      expect(scope.clearedTables).toEqual([
        'trades',
        'scopedDailyNotes',
        'accounts',
        'attachments',
      ]);
      expect(scope.deletedMetaKeys).toEqual([
        'lastCloudUserId',
        'lastCloudSyncedAt',
        'settingsSyncedForUser',
        'autoBackupFileHandle',
      ]);
      expect(loadSettings().brandName).toBe(DEFAULT_SETTINGS.brandName);
      expect(loadSettings().maxDailyLossR).toBe(DEFAULT_SETTINGS.maxDailyLossR);
      expect(loadSettings().updatedAt).toBeUndefined();
      expect(hasExplicitSavedSettings()).toBe(false);
      expect(getBackupTimestamps()).toEqual({
        lastBackupAt: 0,
        lastModifiedAt: 0,
      });
    } finally {
      scope.restore();
    }
  });

  test('sanitizeUserSettings validates remote/backup settings bounds cleanly', () => {
    const sanitized = sanitizeUserSettings(
      {
        brandName: '   ',
        theme: 'invalid-theme',
        activeMode: 'unknown',
        riskPercentPerTrade: -5,
        partialTriggerR: Number.NaN,
        partialClosePct: 150,
        maxDailyLossR: -2,
        maxOverallDrawdownR: Number.POSITIVE_INFINITY,
        maxTradesPerDay: -1,
        checklistRules: [],
        remindBackupOnLeave: 'yes',
      },
      DEFAULT_SETTINGS,
    );

    expect(sanitized.brandName).toBe(DEFAULT_SETTINGS.brandName);
    expect(sanitized.theme).toBe(DEFAULT_SETTINGS.theme);
    expect(sanitized.activeMode).toBe(DEFAULT_SETTINGS.activeMode);
    expect(sanitized.riskPercentPerTrade).toBe(
      DEFAULT_SETTINGS.riskPercentPerTrade,
    );
    expect(sanitized.partialTriggerR).toBe(DEFAULT_SETTINGS.partialTriggerR);
    expect(sanitized.partialClosePct).toBe(DEFAULT_SETTINGS.partialClosePct);
    expect(sanitized.maxDailyLossR).toBe(DEFAULT_SETTINGS.maxDailyLossR);
    expect(sanitized.maxOverallDrawdownR).toBe(
      DEFAULT_SETTINGS.maxOverallDrawdownR,
    );
    expect(sanitized.maxTradesPerDay).toBe(DEFAULT_SETTINGS.maxTradesPerDay);
    expect(sanitized.checklistRules).toEqual(DEFAULT_SETTINGS.checklistRules);
    expect(sanitized.remindBackupOnLeave).toBe(
      DEFAULT_SETTINGS.remindBackupOnLeave,
    );

    const outOfBounds = sanitizeUserSettings(
      {
        riskPercentPerTrade: 0.001,
        partialTriggerR: 0.004,
        maxDailyLossR: 9999999,
        maxOverallDrawdownR: 9999999,
        maxTradesPerDay: 99999999999,
      },
      DEFAULT_SETTINGS,
    );
    expect(outOfBounds.riskPercentPerTrade).toBe(
      DEFAULT_SETTINGS.riskPercentPerTrade,
    );
    expect(outOfBounds.partialTriggerR).toBe(DEFAULT_SETTINGS.partialTriggerR);
    expect(outOfBounds.maxDailyLossR).toBe(DEFAULT_SETTINGS.maxDailyLossR);
    expect(outOfBounds.maxOverallDrawdownR).toBe(
      DEFAULT_SETTINGS.maxOverallDrawdownR,
    );
    expect(outOfBounds.maxTradesPerDay).toBe(2147483647);
  });

  test('createSingleFlightRunner never overlaps when caller awaits first run and triggers third immediately', async () => {
    let active = 0;
    let maxActive = 0;
    const seen: string[] = [];
    const run = createSingleFlightRunner<string, string>(async (label) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      seen.push(label);
      await new Promise((r) => setTimeout(r, 10));
      active -= 1;
      return label;
    });

    const p1 = run('first');
    const p2 = run('second');
    const p3Promise = p1.then(() => run('third'));

    const [r1, r2, r3] = await Promise.all([p1, p2, p3Promise]);
    expect(r1).toBe('first');
    expect(r2).toBe('second');
    expect(r3).toBe('third');
    expect(maxActive).toBe(1);
    expect(seen).toEqual(['first', 'second', 'third']);
    expect(() => invalidateR2ReadUrl('users/u/trades/t/m15.jpg')).not.toThrow();
  });

  test('createSingleFlightRunner recovers cleanly if queued non-async callback throws synchronously', async () => {
    const syncThrowRunner = createSingleFlightRunner<string, string>(
      (label) => {
        if (label === 'boom') {
          throw new Error('sync boom');
        }
        return new Promise((r) => setTimeout(() => r(label), 10));
      },
    );

    const p1 = syncThrowRunner('ok1');
    const p2 = syncThrowRunner('boom').catch((err: unknown) =>
      err instanceof Error ? err.message : 'err',
    );
    expect(await p1).toBe('ok1');
    expect(await p2).toBe('sync boom');
    expect(await syncThrowRunner('ok2')).toBe('ok2');

    expect(sanitizeChartSource('data:image/png;base64,a')).toBe('');
    expect(
      sanitizeChartSource(
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      ),
    ).toStartWith('data:image/png;base64,');
  });

  test('awaitUpsertWithServerTimestamps adopts canonical server timestamps when .select() is available and tolerates plain upsert mocks', async () => {
    let selectedCols = '';
    const withSelectRes = await awaitUpsertWithServerTimestamps({
      select: async (cols: string) => {
        selectedCols = cols;
        return {
          data: [
            {
              id: 'row-1',
              updated_at: '2026-12-08T10:00:05.123Z',
            },
          ],
          error: null,
        };
      },
    });
    expect(selectedCols).toBe('id, updated_at');
    expect(withSelectRes.error).toBeNull();
    expect(withSelectRes.data).toEqual([
      { id: 'row-1', updated_at: '2026-12-08T10:00:05.123Z' },
    ]);

    const plainMockRes = await awaitUpsertWithServerTimestamps(
      Promise.resolve({ error: null }),
      'user_id, updated_at',
    );
    expect(plainMockRes.error).toBeNull();
    expect(plainMockRes.data).toBeNull();
  });

  test('nextMonotonicIsoTimestamp stays strictly ahead of skewed future server timestamps', () => {
    const farFuture = '2099-05-01T12:00:00.000Z';
    const next = nextMonotonicIsoTimestamp(farFuture, '2020-01-01T00:00:00.000Z');
    expect(Date.parse(next)).toBe(Date.parse(farFuture) + 1);
    expect(compareIsoTimestamps(next, farFuture)).toBe(1);
  });

  test('toRemoteTrade and toLocalTradeFromRemote sync closed_at and clear stale local closedAt when remote is null', () => {
    const closedTrade: Trade = {
      uuid: 'trade-closed-1',
      mode: 'rr',
      accountId: null,
      dateTime: '2026-12-20T10:00',
      closedAt: '2026-12-21T14:30',
      pair: 'XAUUSD',
      direction: 'Long',
      session: 'London',
      setup: 'Setup 1',
      followedRules: true,
      aimedRR: 3,
      reached3R: false,
      status: 'SL Hit',
      actualGrowthR: -1,
      m15Chart: '',
      m1Charts: ['', '', '', '', ''],
      notes: '',
    };
    const remote = toRemoteTrade(closedTrade, 'user-1', '2026-12-21T14:30:00.000Z', () => 'fp');
    expect(remote.closed_at).toBe('2026-12-21T14:30');

    const runningRemote = toRemoteTrade(
      { ...closedTrade, status: 'Running', actualGrowthR: 0 },
      'user-1',
      '2026-12-21T14:30:00.000Z',
      () => 'fp',
    );
    expect(runningRemote.closed_at).toBeNull();

    const roundTripped = toLocalTradeFromRemote(remote);
    expect(roundTripped.closedAt).toBe('2026-12-21T14:30');

    const clearedByRemote = toLocalTradeFromRemote(
      { ...remote, closed_at: null },
      closedTrade,
    );
    expect(clearedByRemote.closedAt).toBeUndefined();

    const { closed_at: _omit, ...legacyRemote } = remote;
    const preservedLegacy = toLocalTradeFromRemote(legacyRemote, closedTrade);
    expect(preservedLegacy.closedAt).toBe('2026-12-21T14:30');
  });
});
