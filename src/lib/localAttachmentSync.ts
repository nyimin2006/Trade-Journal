import { generateUuid } from '../db/database';
import {
  dataUrlToBlob,
  extractR2KeyFromSignedUrl,
  isR2SignedUrl,
  sha256Hex,
} from './r2Media';
import {
  compareIsoTimestamps,
  nextMonotonicIsoTimestamp,
} from './syncHelpers';
import {
  isSafeHttpUrl,
  isValidBase64DataImage,
} from '../utils/image';
import type {
  AttachmentSlot,
  M1ChartsTuple,
  OperatingMode,
  Trade,
  TradeAttachment,
} from '../types/trade';

const SLOT_ORDER: readonly AttachmentSlot[] = [
  'm15',
  'm1_0',
  'm1_1',
  'm1_2',
  'm1_3',
  'm1_4',
];

export function slotLabel(slot: AttachmentSlot): string {
  if (slot === 'm15') return 'M15 Chart';
  const idx = Number(slot.split('_')[1]) + 1;
  return `1M #${idx}`;
}

export function isBase64DataImage(src: string): boolean {
  return isValidBase64DataImage(src);
}

/**
 * Computes a deterministic trade fingerprint so duplicate imports or repeated syncs
 * do not produce duplicate trades.
 */
export function computeTradeFingerprint(trade: Partial<Trade>): string {
  const mode: OperatingMode = trade.mode === 'live_account' ? 'live_account' : 'rr';
  const accountPart = mode === 'live_account' ? trade.accountId ?? '' : '';
  const parts = [
    mode,
    accountPart,
    (trade.dateTime ?? '').trim(),
    (trade.pair ?? '').trim().toUpperCase(),
    trade.direction ?? '',
    trade.session ?? '',
    trade.setup ?? '',
    String(Number(trade.aimedRR ?? 0).toFixed(2)),
    trade.status ?? '',
    String(Number(trade.actualGrowthR ?? 0).toFixed(2)),
  ];
  return parts.join('|');
}

/**
 * Computes normalized trade metadata and attachment rows to upsert without writing to IndexedDB,
 * allowing callers (backup import, sample loader) to run async SHA-256 hashing before opening one atomic transaction.
 */
export async function computePreparedAttachmentsForTrade(
  trade: Trade,
  existingAtts: TradeAttachment[],
  signedUrls?: Record<string, string>,
  opts?: { preserveExistingWhenEmpty?: boolean; shouldCancel?: () => boolean },
): Promise<{ trade: Trade; attachmentsToPut: TradeAttachment[] }> {
  const assertNotCancelled = () => {
    if (opts?.shouldCancel?.()) {
      throw new Error('Operation cancelled because the account workspace changed.');
    }
  };
  assertNotCancelled();
  const tradeUuid = trade.uuid ?? generateUuid();
  const mode: OperatingMode = trade.mode === 'live_account' ? 'live_account' : 'rr';
  const nowIso = nextMonotonicIsoTimestamp(
    trade.updatedAt,
    ...existingAtts.map((a) => a.updatedAt),
  );

  const updated: Trade = {
    ...trade,
    uuid: tradeUuid,
    mode,
    accountId: mode === 'live_account' ? trade.accountId ?? null : null,
    importFingerprint:
      trade.importFingerprint ?? computeTradeFingerprint({ ...trade, mode }),
    version: trade.version ?? 1,
    updatedAt: trade.updatedAt ?? nowIso,
    syncStatus: trade.syncStatus ?? 'pending',
  };

  const rawSlotValues: Record<AttachmentSlot, string> = {
    m15: updated.m15Chart ?? '',
    m1_0: updated.m1Charts?.[0] ?? '',
    m1_1: updated.m1Charts?.[1] ?? '',
    m1_2: updated.m1Charts?.[2] ?? '',
    m1_3: updated.m1Charts?.[3] ?? '',
    m1_4: updated.m1Charts?.[4] ?? '',
  };

  const sanitizeStoredTradeChartField = (val: string): string => {
    const trimmed = val.trim();
    if (!trimmed) return '';
    if (trimmed.startsWith('r2://') || isR2SignedUrl(trimmed)) return '';
    return val;
  };
  updated.m15Chart = sanitizeStoredTradeChartField(updated.m15Chart);
  updated.m1Charts = (updated.m1Charts ?? ['', '', '', '', '']).map(
    sanitizeStoredTradeChartField,
  ) as M1ChartsTuple;

  const existingBySlot = new Map<AttachmentSlot, TradeAttachment>();
  for (const a of existingAtts) {
    const cur = existingBySlot.get(a.slot);
    if (!cur) {
      existingBySlot.set(a.slot, a);
      continue;
    }
    const aActive = !a.deletedAt;
    const curActive = !cur.deletedAt;
    if (
      (aActive && !curActive) ||
      (aActive === curActive &&
        compareIsoTimestamps(a.updatedAt, cur.updatedAt) > 0)
    ) {
      existingBySlot.set(a.slot, a);
    }
  }

  const attachmentsToPut: TradeAttachment[] = [];

  for (let i = 0; i < SLOT_ORDER.length; i += 1) {
    assertNotCancelled();
    const slot = SLOT_ORDER[i];
    const rawVal = rawSlotValues[slot].trim();
    const prev = existingBySlot.get(slot);

    if (!rawVal) {
      if (opts?.preserveExistingWhenEmpty) {
        continue;
      }
      if (prev && !prev.deletedAt) {
        attachmentsToPut.push({
          ...prev,
          deletedAt: nowIso,
          updatedAt: nowIso,
          uploadStatus: prev.r2Key ? 'pending' : 'uploaded',
        });
      }
      continue;
    }

    const signedKey = extractR2KeyFromSignedUrl(rawVal);
    const refR2Key = rawVal.startsWith('r2://users/')
      ? rawVal.slice(5)
      : signedKey;

    if (refR2Key) {
      if (prev && prev.r2Key === refR2Key) {
        if (prev.deletedAt) {
          attachmentsToPut.push({
            ...prev,
            deletedAt: null,
            updatedAt: nowIso,
            uploadStatus: 'pending',
          });
        }
        continue;
      }
      if (
        prev &&
        !prev.deletedAt &&
        prev.sourceType === 'r2' &&
        prev.r2Key &&
        (rawVal === `r2://${prev.r2Key}` ||
          rawVal === signedUrls?.[prev.r2Key] ||
          signedKey === prev.r2Key)
      ) {
        continue;
      }
      attachmentsToPut.push({
        id: prev?.id ?? generateUuid(),
        tradeUuid,
        slot,
        sortOrder: i,
        label: slotLabel(slot),
        sourceType: 'r2',
        r2Key: refR2Key,
        replacedR2Key:
          prev?.r2Key && prev.r2Key !== refR2Key
            ? prev.r2Key
            : prev?.replacedR2Key ?? null,
        externalUrl: null,
        localDataUrl: null,
        uploadStatus: 'pending',
        updatedAt: nowIso,
        deletedAt: null,
      });
      continue;
    }

    if (isBase64DataImage(rawVal)) {
      const blob = dataUrlToBlob(rawVal);
      const hash = await sha256Hex(blob);
      assertNotCancelled();
      if (
        prev &&
        !prev.deletedAt &&
        prev.sha256 === hash &&
        prev.sourceType === 'r2'
      ) {
        continue;
      }
      attachmentsToPut.push({
        id: prev?.id ?? generateUuid(),
        tradeUuid,
        slot,
        sortOrder: i,
        label: slotLabel(slot),
        sourceType: 'local_pending',
        r2Key: null,
        replacedR2Key: prev?.r2Key ?? prev?.replacedR2Key ?? null,
        externalUrl: null,
        localDataUrl: rawVal,
        mimeType: blob.type || 'image/jpeg',
        byteSize: blob.size,
        sha256: hash,
        uploadStatus: 'pending',
        updatedAt: nowIso,
        deletedAt: null,
      });
    } else if (isSafeHttpUrl(rawVal)) {
      if (
        prev &&
        !prev.deletedAt &&
        prev.sourceType === 'external_url' &&
        prev.externalUrl === rawVal
      ) {
        continue;
      }
      attachmentsToPut.push({
        id: prev?.id ?? generateUuid(),
        tradeUuid,
        slot,
        sortOrder: i,
        label: slotLabel(slot),
        sourceType: 'external_url',
        r2Key: null,
        replacedR2Key: prev?.r2Key ?? prev?.replacedR2Key ?? null,
        externalUrl: rawVal,
        localDataUrl: null,
        uploadStatus: 'pending',
        updatedAt: nowIso,
        deletedAt: null,
      });
    }
  }

  return { trade: updated, attachmentsToPut };
}
