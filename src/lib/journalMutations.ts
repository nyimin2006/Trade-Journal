import { buildDailyNoteScopeKey, db, generateUuid } from '../db/database';
import type {
  DailyNote,
  OperatingMode,
  Trade,
  TradeAttachment,
  TradingAccount,
} from '../types/trade';
import { round2 } from '../utils/quantMath';
import { buildSampleDataset } from '../utils/sampleTrades';
import { formatLocalDateTime } from '../utils/formatters';
import {
  clampText,
  DB_MAX_ACCOUNT_DESC_LEN,
  DB_MAX_ACCOUNT_NAME_LEN,
  DB_MAX_DATE_KEY_LEN,
  DB_MAX_DATE_TIME_LEN,
  DB_MAX_NOTE_LEN,
  DB_MAX_TAG_LEN,
  DB_MAX_TAGS_COUNT,
} from './dbLimits';
import {
  computePreparedAttachmentsForTrade,
  computeTradeFingerprint,
} from './localAttachmentSync';
import {
  getLocalScopeEpoch,
  isLocalDbUserScopeMatching,
  runWithLocalDbSyncLock,
} from './localWorkspaceScope';
import { nextMonotonicIsoTimestamp } from './syncHelpers';

export type QuickCloseOutcome = 'TP Hit' | 'BE Hit' | 'SL Hit';

export interface QuickCloseTradeParams {
  tradeId: number;
  outcome: QuickCloseOutcome;
  triggerR: number;
  startScopeEpoch: number;
  expectedUserId: string | null;
}

async function isScopeActive(
  startScopeEpoch: number,
  expectedUserId: string | null,
): Promise<boolean> {
  return (
    getLocalScopeEpoch() === startScopeEpoch &&
    (await isLocalDbUserScopeMatching(expectedUserId))
  );
}

export async function quickCloseRunningTrade({
  tradeId,
  outcome,
  triggerR,
  startScopeEpoch,
  expectedUserId,
}: QuickCloseTradeParams): Promise<Trade | null> {
  let savedTrade: Trade | null = null;
  await runWithLocalDbSyncLock(async () => {
    if (!(await isScopeActive(startScopeEpoch, expectedUserId))) return;
    const existing = await db.trades.get(tradeId);
    if (
      !existing ||
      existing.deletedAt ||
      existing.status !== 'Running' ||
      !(await isScopeActive(startScopeEpoch, expectedUserId))
    ) {
      return;
    }

    const safeTriggerR = round2(triggerR > 0 ? triggerR : 3);
    const outcomeFields =
      outcome === 'TP Hit'
        ? {
            actualGrowthR: safeTriggerR,
            reached3R: true,
            aimedRR: safeTriggerR,
            closedRR: undefined,
          }
        : outcome === 'BE Hit'
          ? {
              actualGrowthR: 0,
              reached3R: false,
              closedRR: undefined,
            }
          : {
              actualGrowthR: -1,
              reached3R: false,
              closedRR: undefined,
            };

    const updated: Trade = {
      ...existing,
      status: outcome,
      ...outcomeFields,
      closedAt: formatLocalDateTime(new Date()),
      version: (existing.version ?? 0) + 1,
      updatedAt: nextMonotonicIsoTimestamp(existing.updatedAt),
      syncStatus: 'pending',
    };
    updated.importFingerprint = computeTradeFingerprint(updated);

    await db.transaction('rw', db.trades, db.appMeta, async () => {
      if (!(await isScopeActive(startScopeEpoch, expectedUserId))) return;
      await db.trades.put(updated);
      savedTrade = updated;
    });
  });

  return savedTrade;
}

export async function createTradingAccount(params: {
  name: string;
  description: string;
  startScopeEpoch: number;
  expectedUserId: string | null;
  onBeforePut?: (accountId: string) => void;
}): Promise<{ id: string; name: string } | null> {
  const { name, description, startScopeEpoch, expectedUserId, onBeforePut } =
    params;
  const nowIso = new Date().toISOString();
  const cleanName = clampText(
    name.trim() || 'Live Account',
    DB_MAX_ACCOUNT_NAME_LEN,
  );
  const cleanDesc = clampText(description.trim(), DB_MAX_ACCOUNT_DESC_LEN);
  let accId = '';
  await runWithLocalDbSyncLock(async () => {
    await db.transaction('rw', db.accounts, db.appMeta, async () => {
      if (!(await isScopeActive(startScopeEpoch, expectedUserId))) {
        return;
      }
      const acc: TradingAccount = {
        id: generateUuid(),
        name: cleanName,
        description: cleanDesc,
        isArchived: false,
        archivedAt: null,
        createdAt: nowIso,
        updatedAt: nowIso,
        deletedAt: null,
        syncStatus: 'pending',
      };
      onBeforePut?.(acc.id);
      await db.accounts.put(acc);
      accId = acc.id;
    });
  });
  return accId ? { id: accId, name: cleanName } : null;
}

export async function updateTradingAccount(params: {
  id: string;
  name: string;
  description: string;
  startScopeEpoch: number;
  expectedUserId: string | null;
}): Promise<string | null> {
  const { id, name, description, startScopeEpoch, expectedUserId } = params;
  let updatedName: string | null = null;
  await runWithLocalDbSyncLock(async () => {
    await db.transaction('rw', db.accounts, db.appMeta, async () => {
      if (!(await isScopeActive(startScopeEpoch, expectedUserId))) {
        return;
      }
      const existing = await db.accounts.get(id);
      if (!existing) return;
      const cleanName = clampText(
        name.trim() || existing.name,
        DB_MAX_ACCOUNT_NAME_LEN,
      );
      const cleanDesc = clampText(description.trim(), DB_MAX_ACCOUNT_DESC_LEN);
      await db.accounts.put({
        ...existing,
        name: cleanName,
        description: cleanDesc,
        updatedAt: nextMonotonicIsoTimestamp(existing.updatedAt),
        syncStatus: 'pending',
      });
      updatedName = cleanName;
    });
  });
  return updatedName;
}

export async function toggleArchiveTradingAccount(params: {
  id: string;
  archive: boolean;
  getActiveSettings: () => { activeAccountId: string | null; updatedAt?: string };
  startScopeEpoch: number;
  expectedUserId: string | null;
}): Promise<{
  name: string;
  nextActiveSelection: { nextActive: string | null; nowIso: string } | null;
} | null> {
  const { id, archive, getActiveSettings, startScopeEpoch, expectedUserId } =
    params;
  let toggledName = '';
  let nextActiveSelection: { nextActive: string | null; nowIso: string } | null =
    null;
  await runWithLocalDbSyncLock(async () => {
    await db.transaction('rw', db.accounts, db.appMeta, async () => {
      if (!(await isScopeActive(startScopeEpoch, expectedUserId))) {
        return;
      }
      const existing = await db.accounts.get(id);
      if (!existing) return;
      const curSettings = getActiveSettings();
      const nowIso = nextMonotonicIsoTimestamp(
        existing.updatedAt,
        curSettings.updatedAt,
      );
      await db.accounts.put({
        ...existing,
        isArchived: archive,
        archivedAt: archive ? nowIso : null,
        updatedAt: nowIso,
        syncStatus: 'pending',
      });
      toggledName = existing.name;
      if (archive && curSettings.activeAccountId === id) {
        const freshAccs = await db.accounts.toArray();
        const nextActive =
          freshAccs.find((a) => !a.deletedAt && a.id !== id && !a.isArchived)
            ?.id ?? null;
        nextActiveSelection = { nextActive, nowIso };
      }
    });
  });
  return toggledName ? { name: toggledName, nextActiveSelection } : null;
}

export async function bulkAddTagToTrades(params: {
  ids: number[];
  tag: string;
  startScopeEpoch: number;
  expectedUserId: string | null;
}): Promise<{ cleanTag: string; updatedCount: number } | null> {
  const { ids, tag, startScopeEpoch, expectedUserId } = params;
  const clean = clampText(tag.trim(), DB_MAX_TAG_LEN);
  if (!clean) return null;
  let taggedInScope = false;
  let updatedCount = 0;
  await runWithLocalDbSyncLock(async () => {
    if (!(await isScopeActive(startScopeEpoch, expectedUserId))) {
      return;
    }
    await db.transaction('rw', db.trades, db.appMeta, async () => {
      if (!(await isScopeActive(startScopeEpoch, expectedUserId))) {
        return;
      }
      taggedInScope = true;
      for (const id of ids) {
        const existing = await db.trades.get(id);
        if (!existing) continue;
        const nextTags = Array.from(
          new Set([...(existing.tags ?? []), clean]),
        ).slice(0, DB_MAX_TAGS_COUNT);
        await db.trades.update(id, {
          tags: nextTags,
          updatedAt: nextMonotonicIsoTimestamp(existing.updatedAt),
          version: (existing.version ?? 1) + 1,
          syncStatus: 'pending',
        });
        updatedCount += 1;
      }
    });
  });
  return taggedInScope ? { cleanTag: clean, updatedCount } : null;
}

export async function saveScopedDailyNote(params: {
  note: DailyNote;
  noteMode: OperatingMode;
  noteAccountId: string | null;
  startScopeEpoch: number;
  expectedUserId: string | null;
}): Promise<boolean> {
  const { note, noteMode, noteAccountId, startScopeEpoch, expectedUserId } =
    params;
  const cleanDate = clampText(note.date.trim(), DB_MAX_DATE_KEY_LEN);
  const cleanNote = clampText(note.note, DB_MAX_NOTE_LEN);
  const scopeKey = buildDailyNoteScopeKey(noteMode, noteAccountId, cleanDate);
  let wrote = false;
  await runWithLocalDbSyncLock(async () => {
    await db.transaction('rw', db.scopedDailyNotes, db.appMeta, async () => {
      if (!(await isScopeActive(startScopeEpoch, expectedUserId))) {
        return;
      }
      const existing = await db.scopedDailyNotes.get(scopeKey);
      await db.scopedDailyNotes.put({
        ...note,
        date: cleanDate,
        note: cleanNote,
        key: scopeKey,
        uuid: existing?.uuid ?? generateUuid(),
        mode: noteMode,
        accountId: noteAccountId,
        updatedAt: nextMonotonicIsoTimestamp(
          existing?.updatedAt,
          note.updatedAt,
        ),
        deletedAt: null,
        syncStatus: 'pending',
      });
      wrote = true;
    });
  });
  return wrote;
}

export async function deleteScopedDailyNote(params: {
  date: string;
  noteMode: OperatingMode;
  noteAccountId: string | null;
  startScopeEpoch: number;
  expectedUserId: string | null;
}): Promise<boolean> {
  const { date, noteMode, noteAccountId, startScopeEpoch, expectedUserId } =
    params;
  const scopeKey = buildDailyNoteScopeKey(noteMode, noteAccountId, date);
  let deleted = false;
  await runWithLocalDbSyncLock(async () => {
    await db.transaction('rw', db.scopedDailyNotes, db.appMeta, async () => {
      if (!(await isScopeActive(startScopeEpoch, expectedUserId))) {
        return;
      }
      const existing = await db.scopedDailyNotes.get(scopeKey);
      if (!existing) return;
      if (existing.uuid) {
        const delStamp = nextMonotonicIsoTimestamp(existing.updatedAt);
        await db.scopedDailyNotes.put({
          ...existing,
          key: scopeKey,
          deletedAt: delStamp,
          updatedAt: delStamp,
          syncStatus: 'pending',
        });
      } else {
        await db.scopedDailyNotes.delete(scopeKey);
      }
      deleted = true;
    });
  });
  return deleted;
}

export async function saveTradeWithAttachments(params: {
  tradeData: Omit<Trade, 'id'>;
  existingId?: number;
  resolvedMode: OperatingMode;
  resolvedAccountId: string | null;
  signedUrls: Record<string, string>;
  startScopeEpoch: number;
  expectedUserId: string | null;
}): Promise<boolean> {
  const {
    tradeData,
    existingId,
    resolvedMode,
    resolvedAccountId,
    signedUrls,
    startScopeEpoch,
    expectedUserId,
  } = params;
  let saved = false;
  await runWithLocalDbSyncLock(async () => {
    if (!(await isScopeActive(startScopeEpoch, expectedUserId))) {
      return;
    }
    const existing =
      existingId !== undefined ? await db.trades.get(existingId) : undefined;
    if (!(await isScopeActive(startScopeEpoch, expectedUserId))) {
      return;
    }
    const nowIso = nextMonotonicIsoTimestamp(existing?.updatedAt);
    const tradeUuid = existing?.uuid ?? generateUuid();
    const hasExplicitClosedAt = Object.hasOwn(tradeData, 'closedAt');
    const cleanClosedAt =
      typeof tradeData.closedAt === 'string' && tradeData.closedAt.trim()
        ? clampText(tradeData.closedAt.trim(), DB_MAX_DATE_TIME_LEN)
        : undefined;
    const resolvedClosedAt =
      tradeData.status === 'Running'
        ? undefined
        : existing?.status === 'Running'
          ? cleanClosedAt ?? formatLocalDateTime(new Date())
          : hasExplicitClosedAt
            ? cleanClosedAt
            : existing?.closedAt;

    const baseTrade: Trade = {
      ...tradeData,
      id: existingId,
      uuid: tradeUuid,
      mode: resolvedMode,
      accountId: resolvedAccountId,
      closedAt: resolvedClosedAt,
      version: (existing?.version ?? 0) + 1,
      updatedAt: nowIso,
      deletedAt: null,
      syncStatus: 'pending',
    };

    baseTrade.importFingerprint = computeTradeFingerprint(baseTrade);
    const existingAtts = await db.attachments
      .where('tradeUuid')
      .equals(tradeUuid)
      .toArray();
    if (!(await isScopeActive(startScopeEpoch, expectedUserId))) {
      return;
    }
    const prepared = await computePreparedAttachmentsForTrade(
      baseTrade,
      existingAtts,
      signedUrls,
      {
        shouldCancel: () => getLocalScopeEpoch() !== startScopeEpoch,
      },
    );
    if (!(await isScopeActive(startScopeEpoch, expectedUserId))) {
      return;
    }

    await db.transaction('rw', db.trades, db.attachments, db.appMeta, async () => {
      if (!(await isScopeActive(startScopeEpoch, expectedUserId))) {
        return;
      }
      if (prepared.attachmentsToPut.length > 0) {
        await db.attachments.bulkPut(prepared.attachmentsToPut);
      }
      if (existingId !== undefined) {
        await db.trades.put({ ...prepared.trade, id: existingId });
      } else {
        await db.trades.add(prepared.trade);
      }
      saved = true;
    });
  });
  return saved;
}

export async function softDeleteTrade(params: {
  id: number;
  startScopeEpoch: number;
  expectedUserId: string | null;
}): Promise<{
  deletedInScope: boolean;
  foundTrade: boolean;
  softDeleted: boolean;
  deletedUuid?: string;
  deletedAtStamp: string;
}> {
  const { id, startScopeEpoch, expectedUserId } = params;
  let nowIso = nextMonotonicIsoTimestamp();
  let softDeleted = false;
  let deletedUuid: string | undefined;
  let foundTrade = false;
  let deletedInScope = false;

  await runWithLocalDbSyncLock(async () => {
    if (!(await isScopeActive(startScopeEpoch, expectedUserId))) {
      return;
    }
    await db.transaction('rw', db.trades, db.attachments, db.appMeta, async () => {
      if (!(await isScopeActive(startScopeEpoch, expectedUserId))) {
        return;
      }
      deletedInScope = true;
      const existing = await db.trades.get(id);
      if (!existing) return;
      foundTrade = true;
      deletedUuid = existing.uuid;
      const existingAtts = existing.uuid
        ? await db.attachments
            .where('tradeUuid')
            .equals(existing.uuid)
            .toArray()
        : [];
      nowIso = nextMonotonicIsoTimestamp(
        existing.updatedAt,
        ...existingAtts.map((a) => a.updatedAt),
      );
      if (existing.uuid) {
        softDeleted = true;
        await db.trades.update(id, {
          deletedAt: nowIso,
          updatedAt: nowIso,
          version: (existing.version ?? 1) + 1,
          syncStatus: 'pending',
        });
        for (const att of existingAtts) {
          if (!att.deletedAt) {
            await db.attachments.update(att.id, {
              deletedAt: nowIso,
              updatedAt: nowIso,
            });
          }
        }
      } else {
        await db.trades.delete(id);
      }
    });
  });

  return {
    deletedInScope,
    foundTrade,
    softDeleted,
    deletedUuid,
    deletedAtStamp: nowIso,
  };
}

export async function bulkDeleteTradesAndNotes(params: {
  ids: number[];
  notesToDelete?: DailyNote[];
  startScopeEpoch: number;
  expectedUserId: string | null;
}): Promise<{
  deletedInScope: boolean;
  deletedIds: number[];
  deletedUuids: string[];
  softDeletedNoteKeys: string[];
  deletedAtStamp: string;
}> {
  const { ids, notesToDelete, startScopeEpoch, expectedUserId } = params;
  let nowIso = nextMonotonicIsoTimestamp();
  const deletedIds: number[] = [];
  const deletedUuids: string[] = [];
  const softDeletedNoteKeys: string[] = [];
  let deletedInScope = false;

  await runWithLocalDbSyncLock(async () => {
    if (!(await isScopeActive(startScopeEpoch, expectedUserId))) {
      return;
    }
    await db.transaction(
      'rw',
      db.trades,
      db.attachments,
      db.scopedDailyNotes,
      db.appMeta,
      async () => {
        if (!(await isScopeActive(startScopeEpoch, expectedUserId))) {
          return;
        }
        deletedInScope = true;
        const prevTimestamps: Array<string | null | undefined> = [];
        const tradeSnapshots = new Map<number, Trade>();
        const freshNotes: DailyNote[] = [];
        for (const id of ids) {
          const existing = await db.trades.get(id);
          if (!existing) continue;
          tradeSnapshots.set(id, existing);
          prevTimestamps.push(existing.updatedAt);
          if (existing.uuid) {
            const atts = await db.attachments
              .where('tradeUuid')
              .equals(existing.uuid)
              .toArray();
            atts.forEach((a) => prevTimestamps.push(a.updatedAt));
          }
        }
        if (notesToDelete && notesToDelete.length > 0) {
          for (const n of notesToDelete) {
            const scopeKey =
              n.key ?? buildDailyNoteScopeKey(n.mode, n.accountId, n.date);
            const fresh = await db.scopedDailyNotes.get(scopeKey);
            if (fresh && !fresh.deletedAt) {
              freshNotes.push({ ...fresh, key: scopeKey });
              prevTimestamps.push(fresh.updatedAt);
            }
          }
        }
        nowIso = nextMonotonicIsoTimestamp(...prevTimestamps);
        for (const id of ids) {
          const existing = tradeSnapshots.get(id);
          if (!existing) continue;
          if (existing.uuid) {
            deletedIds.push(id);
            deletedUuids.push(existing.uuid);
            await db.trades.update(id, {
              deletedAt: nowIso,
              updatedAt: nowIso,
              version: (existing.version ?? 1) + 1,
              syncStatus: 'pending',
            });
            const atts = await db.attachments
              .where('tradeUuid')
              .equals(existing.uuid)
              .toArray();
            for (const att of atts) {
              if (!att.deletedAt) {
                await db.attachments.update(att.id, {
                  deletedAt: nowIso,
                  updatedAt: nowIso,
                });
              }
            }
          } else {
            await db.trades.delete(id);
          }
        }
        for (const n of freshNotes) {
          const scopeKey = n.key!;
          if (n.uuid) {
            softDeletedNoteKeys.push(scopeKey);
            await db.scopedDailyNotes.put({
              ...n,
              key: scopeKey,
              deletedAt: nowIso,
              updatedAt: nowIso,
              syncStatus: 'pending',
            });
          } else {
            await db.scopedDailyNotes.delete(scopeKey);
          }
        }
      },
    );
  });

  return {
    deletedInScope,
    deletedIds,
    deletedUuids,
    softDeletedNoteKeys,
    deletedAtStamp: nowIso,
  };
}

export async function restoreSoftDeletedTradesAndNotes(params: {
  tradeIds: number[];
  tradeUuids: string[];
  deletedAtStamp: string;
  extraDeletedNotes?: { keys: string[]; deletedAt: string };
  startScopeEpoch: number;
  expectedUserId: string | null;
}): Promise<{
  scopeMatched: boolean;
  restoredCount: number;
  restoredNotesCount: number;
}> {
  const {
    tradeIds,
    tradeUuids,
    deletedAtStamp,
    extraDeletedNotes,
    startScopeEpoch,
    expectedUserId,
  } = params;
  let restoredCount = 0;
  let restoredNotesCount = 0;
  let scopeMatched = false;

  await runWithLocalDbSyncLock(async () => {
    if (!(await isScopeActive(startScopeEpoch, expectedUserId))) {
      return;
    }
    await db.transaction(
      'rw',
      db.trades,
      db.attachments,
      db.scopedDailyNotes,
      db.appMeta,
      async () => {
        if (!(await isScopeActive(startScopeEpoch, expectedUserId))) {
          return;
        }
        scopeMatched = true;
        for (const id of tradeIds) {
          const current = await db.trades.get(id);
          if (current) {
            restoredCount += 1;
            await db.trades.update(id, {
              deletedAt: null,
              updatedAt: nextMonotonicIsoTimestamp(
                current.updatedAt,
                deletedAtStamp,
              ),
              version: (current.version ?? 1) + 1,
              syncStatus: 'pending',
            });
          }
        }
        for (const uuid of tradeUuids) {
          const atts = await db.attachments
            .where('tradeUuid')
            .equals(uuid)
            .toArray();
          for (const att of atts) {
            if (att.deletedAt === deletedAtStamp) {
              await db.attachments.update(att.id, {
                deletedAt: null,
                updatedAt: nextMonotonicIsoTimestamp(
                  att.updatedAt,
                  deletedAtStamp,
                ),
                uploadStatus: 'pending',
              });
            }
          }
        }
        if (extraDeletedNotes && extraDeletedNotes.keys.length > 0) {
          for (const noteKey of extraDeletedNotes.keys) {
            const note = await db.scopedDailyNotes.get(noteKey);
            if (note && note.deletedAt === extraDeletedNotes.deletedAt) {
              restoredNotesCount += 1;
              await db.scopedDailyNotes.put({
                ...note,
                deletedAt: null,
                updatedAt: nextMonotonicIsoTimestamp(
                  note.updatedAt,
                  extraDeletedNotes.deletedAt,
                ),
                syncStatus: 'pending',
              });
            }
          }
        }
      },
    );
  });

  return { scopeMatched, restoredCount, restoredNotesCount };
}

export async function loadSampleDatasetToDb(params: {
  startScopeEpoch: number;
  expectedUserId: string | null;
  isCancelled: () => boolean;
}): Promise<number> {
  const { startScopeEpoch, expectedUserId, isCancelled } = params;
  const sample = buildSampleDataset();
  const nowIso = new Date().toISOString();
  const preparedTrades: Trade[] = [];
  const preparedAtts: TradeAttachment[] = [];

  for (const t of sample.trades) {
    if (isCancelled()) return 0;
    const candidate: Trade = {
      ...t,
      uuid: generateUuid(),
      mode: 'rr',
      accountId: null,
      version: 1,
      updatedAt: nowIso,
      deletedAt: null,
      syncStatus: 'pending',
    };
    candidate.importFingerprint = computeTradeFingerprint(candidate);
    const prepared = await computePreparedAttachmentsForTrade(
      candidate,
      [],
      undefined,
      { shouldCancel: isCancelled },
    );
    if (isCancelled()) return 0;
    preparedTrades.push(prepared.trade);
    preparedAtts.push(...prepared.attachmentsToPut);
  }
  if (isCancelled()) return 0;

  const preparedNotes = sample.dailyNotes.map((n) => ({
    ...n,
    key: buildDailyNoteScopeKey('rr', null, n.date),
    uuid: generateUuid(),
    mode: 'rr' as const,
    accountId: null,
    deletedAt: null,
    syncStatus: 'pending' as const,
  }));

  let loadedSample = false;
  await runWithLocalDbSyncLock(async () => {
    if (
      !(await isScopeActive(startScopeEpoch, expectedUserId)) ||
      isCancelled()
    ) {
      return;
    }
    await db.transaction(
      'rw',
      db.trades,
      db.attachments,
      db.scopedDailyNotes,
      db.appMeta,
      async () => {
        if (
          !(await isScopeActive(startScopeEpoch, expectedUserId)) ||
          isCancelled()
        ) {
          return;
        }
        await db.trades.bulkAdd(preparedTrades);
        if (preparedAtts.length > 0) {
          await db.attachments.bulkPut(preparedAtts);
        }
        for (const n of preparedNotes) {
          const existing = await db.scopedDailyNotes.get(n.key);
          if (!existing) {
            await db.scopedDailyNotes.put(n);
          } else if (existing.deletedAt) {
            await db.scopedDailyNotes.put({
              ...n,
              uuid: existing.uuid ?? n.uuid,
              updatedAt: nextMonotonicIsoTimestamp(
                existing.updatedAt,
                n.updatedAt,
              ),
            });
          }
        }
        loadedSample = true;
      },
    );
  });

  return loadedSample ? preparedTrades.length : 0;
}

export async function deleteDemoOnlyNotes(params: {
  demoNotes: DailyNote[];
  startScopeEpoch: number;
  expectedUserId: string | null;
}): Promise<{
  clearedInScope: boolean;
  softDeletedNoteKeys: string[];
  deletedAtStamp: string;
}> {
  const { demoNotes, startScopeEpoch, expectedUserId } = params;
  const nowIso = nextMonotonicIsoTimestamp(
    ...demoNotes.map((n) => n.updatedAt),
  );
  const softDeletedNoteKeys: string[] = [];
  let clearedInScope = false;

  await runWithLocalDbSyncLock(async () => {
    if (!(await isScopeActive(startScopeEpoch, expectedUserId))) {
      return;
    }
    await db.transaction('rw', db.scopedDailyNotes, db.appMeta, async () => {
      if (!(await isScopeActive(startScopeEpoch, expectedUserId))) {
        return;
      }
      clearedInScope = true;
      for (const n of demoNotes) {
        const scopeKey =
          n.key ?? buildDailyNoteScopeKey(n.mode, n.accountId, n.date);
        const fresh = await db.scopedDailyNotes.get(scopeKey);
        if (!fresh || fresh.deletedAt) continue;
        if (fresh.uuid) {
          softDeletedNoteKeys.push(scopeKey);
          await db.scopedDailyNotes.put({
            ...fresh,
            key: scopeKey,
            deletedAt: nowIso,
            updatedAt: nowIso,
            syncStatus: 'pending',
          });
        } else {
          await db.scopedDailyNotes.delete(scopeKey);
        }
      }
    });
  });

  return { clearedInScope, softDeletedNoteKeys, deletedAtStamp: nowIso };
}

export async function restoreSoftDeletedAccountRecords(params: {
  accountId: string;
  tradeIds: number[];
  tradeUuids: string[];
  noteKeys: string[];
  deletedAtStamp: string;
  startScopeEpoch: number;
  expectedUserId: string | null;
}): Promise<{ scopeMatched: boolean; restoredAccount: boolean }> {
  const {
    accountId,
    tradeIds,
    tradeUuids,
    noteKeys,
    deletedAtStamp,
    startScopeEpoch,
    expectedUserId,
  } = params;
  let restoredAccount = false;
  let scopeMatched = false;

  await runWithLocalDbSyncLock(async () => {
    if (!(await isScopeActive(startScopeEpoch, expectedUserId))) {
      return;
    }
    await db.transaction(
      'rw',
      db.accounts,
      db.trades,
      db.attachments,
      db.scopedDailyNotes,
      db.appMeta,
      async () => {
        if (!(await isScopeActive(startScopeEpoch, expectedUserId))) {
          return;
        }
        scopeMatched = true;
        const acc = await db.accounts.get(accountId);
        if (acc && acc.deletedAt === deletedAtStamp) {
          restoredAccount = true;
          await db.accounts.put({
            ...acc,
            deletedAt: null,
            updatedAt: nextMonotonicIsoTimestamp(
              acc.updatedAt,
              deletedAtStamp,
            ),
            syncStatus: 'pending',
          });
        }
        for (const id of tradeIds) {
          const current = await db.trades.get(id);
          if (current && current.deletedAt === deletedAtStamp) {
            await db.trades.update(id, {
              deletedAt: null,
              updatedAt: nextMonotonicIsoTimestamp(
                current.updatedAt,
                deletedAtStamp,
              ),
              version: (current.version ?? 1) + 1,
              syncStatus: 'pending',
            });
          }
        }
        for (const uuid of tradeUuids) {
          const atts = await db.attachments
            .where('tradeUuid')
            .equals(uuid)
            .toArray();
          for (const att of atts) {
            if (att.deletedAt === deletedAtStamp) {
              await db.attachments.update(att.id, {
                deletedAt: null,
                updatedAt: nextMonotonicIsoTimestamp(
                  att.updatedAt,
                  deletedAtStamp,
                ),
                uploadStatus: 'pending',
              });
            }
          }
        }
        for (const key of noteKeys) {
          const note = await db.scopedDailyNotes.get(key);
          if (note && note.deletedAt === deletedAtStamp) {
            await db.scopedDailyNotes.put({
              ...note,
              deletedAt: null,
              updatedAt: nextMonotonicIsoTimestamp(
                note.updatedAt,
                deletedAtStamp,
              ),
              syncStatus: 'pending',
            });
          }
        }
      },
    );
  });

  return { scopeMatched, restoredAccount };
}
