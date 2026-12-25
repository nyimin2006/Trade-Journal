import { buildDailyNoteScopeKey, db, generateUuid } from '../db/database';
import type {
  DailyNote,
  OperatingMode,
  Trade,
  TradingAccount,
} from '../types/trade';
import { round2 } from '../utils/quantMath';
import {
  clampText,
  DB_MAX_ACCOUNT_DESC_LEN,
  DB_MAX_ACCOUNT_NAME_LEN,
  DB_MAX_DATE_KEY_LEN,
  DB_MAX_NOTE_LEN,
  DB_MAX_TAG_LEN,
  DB_MAX_TAGS_COUNT,
} from './dbLimits';
import { computeTradeFingerprint } from './localAttachmentSync';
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
