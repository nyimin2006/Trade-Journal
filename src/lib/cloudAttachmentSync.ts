import { db, generateUuid } from '../db/database';
import type {
  AttachmentSlot,
  M1ChartsTuple,
  Trade,
  TradeAttachment,
} from '../types/trade';
import { clampText, DB_MAX_LABEL_LEN } from './dbLimits';
import { isBase64DataImage, slotLabel } from './localAttachmentSync';
import {
  dataUrlToBlob,
  deleteR2Objects,
  invalidateR2ReadUrl,
  isR2SignedUrl,
  sha256Hex,
  uploadDataUrlToR2,
} from './r2Media';
import type { getSupabaseClient } from './supabaseClient';
import {
  awaitUpsertWithServerTimestamps,
  buildServerTimestampMap,
  compareIsoTimestamps,
  extractErrorMessage,
  fetchAllRows,
  isOwnedR2Key,
  reconcileAttachmentSlotConflict,
  type RemoteAttachmentRowLike,
} from './syncHelpers';
import { isSafeHttpUrl } from '../utils/image';

export interface SyncCloudAttachmentsParams {
  supabase: NonNullable<ReturnType<typeof getSupabaseClient>>;
  userId: string;
  nowIso: string;
  r2Configured: boolean;
  postPushTradeByUuid: Map<string, Trade>;
  remoteTradeByUuid: Map<string, Record<string, unknown>>;
  deletedTradeUuids: Set<string>;
  isStaleScope: () => boolean;
  isAuthSessionMatching: () => Promise<boolean>;
  isDbScopeActive: () => Promise<boolean>;
  hasForeignUserRows: (rows: Array<Record<string, unknown>>) => boolean;
}

export type SyncCloudAttachmentsResult =
  | { cancelled: true }
  | {
      cancelled: false;
      remoteAtts: RemoteAttachmentRowLike[];
      pendingAttachmentsRemaining: number;
      attachmentOpError: string | null;
    };

export async function syncCloudAttachments(
  params: SyncCloudAttachmentsParams,
): Promise<SyncCloudAttachmentsResult> {
  const {
    supabase,
    userId,
    nowIso,
    r2Configured,
    postPushTradeByUuid,
    remoteTradeByUuid,
    deletedTradeUuids,
    isStaleScope,
    isAuthSessionMatching,
    isDbScopeActive,
    hasForeignUserRows,
  } = params;

  const sessionUploadedByHash = new Map<
    string,
    { r2Key: string; mimeType: string; byteSize: number }
  >();

  // 5. PULL remote attachment metadata (paginated)
  const remoteAtts = await fetchAllRows<RemoteAttachmentRowLike>(
    supabase,
    'trade_attachments',
    'id',
    1000,
    userId,
  );
  if (
    !(await isAuthSessionMatching()) ||
    !(await isDbScopeActive()) ||
    hasForeignUserRows(remoteAtts as unknown as Array<Record<string, unknown>>)
  ) {
    return { cancelled: true };
  }

  const localAtts = await db.attachments.toArray();
  if (isStaleScope()) return { cancelled: true };
  const localAttMap = new Map(localAtts.map((a) => [a.id, a]));
  const remoteAttIds = new Set(remoteAtts.map((ra) => String(ra.id)));
  const remoteActiveSlotMap = new Map<string, RemoteAttachmentRowLike>();
  for (const ra of remoteAtts) {
    if (!ra.deleted_at) {
      remoteActiveSlotMap.set(`${ra.trade_id}:${ra.slot}`, ra);
    }
  }

  for (const la of localAtts) {
    if (isStaleScope()) return { cancelled: true };
    if (!remoteAttIds.has(la.id) && la.uploadStatus === 'uploaded' && !la.deletedAt) {
      await db.attachments.delete(la.id);
    }
  }

  for (const ra of remoteAtts) {
    if (isStaleScope()) return { cancelled: true };
    const la = localAttMap.get(ra.id);
    if (ra.deleted_at && !la) continue;
    if (!la || compareIsoTimestamps(ra.updated_at, la.updatedAt) > 0) {
      if (ra.source_type === 'r2' && ra.r2_key) {
        invalidateR2ReadUrl(ra.r2_key);
      }
      const keepLocalPreview =
        ra.source_type === 'r2' &&
        Boolean(la?.localDataUrl) &&
        ((la?.r2Key && la.r2Key === ra.r2_key) ||
          (la?.sha256 && la.sha256 === ra.sha256));
      const prevReplacedKey =
        la?.r2Key && la.r2Key !== ra.r2_key
          ? la.r2Key
          : la?.replacedR2Key ?? null;
      if (
        la?.r2Key &&
        la.r2Key !== ra.r2_key &&
        la.replacedR2Key &&
        la.replacedR2Key !== ra.r2_key &&
        la.replacedR2Key !== la.r2Key
      ) {
        await deleteR2Objects([la.replacedR2Key]);
        if (isStaleScope()) return { cancelled: true };
      }
      await db.attachments.put({
        id: ra.id,
        tradeUuid: ra.trade_id,
        slot: ra.slot as AttachmentSlot,
        sortOrder: Number(ra.sort_order ?? 0),
        label: ra.label ?? slotLabel(ra.slot as AttachmentSlot),
        sourceType: ra.source_type as TradeAttachment['sourceType'],
        r2Key: ra.r2_key ?? null,
        replacedR2Key: prevReplacedKey,
        externalUrl: ra.external_url ?? null,
        localDataUrl: keepLocalPreview ? la?.localDataUrl ?? null : null,
        mimeType: ra.mime_type ?? undefined,
        byteSize: ra.byte_size ?? undefined,
        sha256: ra.sha256 ?? undefined,
        uploadStatus: 'uploaded',
        updatedAt: ra.updated_at,
        deletedAt: ra.deleted_at ?? null,
      });
    }
  }

  // 6. PUSH pending active attachments & collect replaced R2 keys for batch cleanup
  let pendingAttachmentsRemaining = 0;
  let attachmentOpError: string | null = null;
  const replacedKeysToClean = new Map<string, string[]>();

  const trackReplacedKey = (r2Key: string | null | undefined, attId: string) => {
    if (!r2Key) return;
    const list = replacedKeysToClean.get(r2Key) ?? [];
    if (attId) list.push(attId);
    replacedKeysToClean.set(r2Key, list);
  };

  const handleOrphanR2Key = async (
    orphanKey: string | null | undefined,
    tradeUuid: string,
    slot: AttachmentSlot,
  ) => {
    if (!isOwnedR2Key(orphanKey, userId)) return;
    if (!r2Configured) {
      pendingAttachmentsRemaining += 1;
    }
    await db.attachments.put({
      id: generateUuid(),
      tradeUuid,
      slot,
      sortOrder: 99,
      label: 'Orphan cleanup',
      sourceType: 'r2',
      r2Key: orphanKey,
      replacedR2Key: null,
      externalUrl: null,
      localDataUrl: null,
      uploadStatus: 'pending',
      updatedAt: nowIso,
      deletedAt: nowIso,
    });
  };

  const allAtts = await db.attachments.toArray();
  for (const att of allAtts) {
    if (isStaleScope()) return { cancelled: true };
    if (att.deletedAt || deletedTradeUuids.has(att.tradeUuid)) continue;

    if (!postPushTradeByUuid.has(att.tradeUuid) && !remoteTradeByUuid.has(att.tradeUuid)) {
      const freshParent = await db.trades.where('uuid').equals(att.tradeUuid).first();
      if (isStaleScope()) return { cancelled: true };
      if (!freshParent || freshParent.deletedAt) {
        await db.attachments.update(att.id, {
          deletedAt: nowIso,
          updatedAt: nowIso,
        });
        continue;
      }
    }

    if (att.uploadStatus === 'uploaded') {
      const prunePatch: Partial<TradeAttachment> = {};
      if (att.replacedR2Key && att.replacedR2Key !== att.r2Key && r2Configured) {
        trackReplacedKey(att.replacedR2Key, att.id);
      }
      if (att.sourceType === 'r2' && att.r2Key && att.localDataUrl) {
        prunePatch.localDataUrl = null;
      }
      if (Object.keys(prunePatch).length > 0) {
        await db.attachments.update(att.id, prunePatch);
      }
      continue;
    }

    const slotDecision = reconcileAttachmentSlotConflict(
      att,
      remoteActiveSlotMap.get(`${att.tradeUuid}:${att.slot}`),
    );
    if (slotDecision.action === 'adopt_remote') {
      for (const orphanKey of slotDecision.orphanR2Keys) {
        await handleOrphanR2Key(orphanKey, att.tradeUuid, att.slot);
        if (isStaleScope()) return { cancelled: true };
      }
      const ra = slotDecision.remote;
      if (slotDecision.deleteLocalId) {
        await db.attachments.delete(slotDecision.deleteLocalId);
        if (isStaleScope()) return { cancelled: true };
      }
      await db.attachments.put({
        id: ra.id,
        tradeUuid: ra.trade_id,
        slot: ra.slot as AttachmentSlot,
        sortOrder: Number(ra.sort_order ?? 0),
        label: ra.label ?? slotLabel(ra.slot as AttachmentSlot),
        sourceType: ra.source_type as TradeAttachment['sourceType'],
        r2Key: ra.r2_key ?? null,
        replacedR2Key: null,
        externalUrl: ra.external_url ?? null,
        localDataUrl: null,
        mimeType: ra.mime_type ?? undefined,
        byteSize: ra.byte_size ?? undefined,
        sha256: ra.sha256 ?? undefined,
        uploadStatus: 'uploaded',
        updatedAt: ra.updated_at,
        deletedAt: ra.deleted_at ?? null,
      });
      continue;
    }

    for (const extraOrphanKey of slotDecision.extraOrphanR2Keys) {
      await handleOrphanR2Key(extraOrphanKey, att.tradeUuid, att.slot);
      if (isStaleScope()) return { cancelled: true };
    }

    let activeAtt = att;
    if (slotDecision.targetId !== att.id) {
      await db.attachments.delete(att.id);
      if (isStaleScope()) return { cancelled: true };
      activeAtt = {
        ...att,
        id: slotDecision.targetId,
        replacedR2Key: slotDecision.replacedR2Key,
      };
      await db.attachments.put(activeAtt);
      if (isStaleScope()) return { cancelled: true };
    } else if (slotDecision.replacedR2Key !== (att.replacedR2Key ?? null)) {
      activeAtt = {
        ...att,
        replacedR2Key: slotDecision.replacedR2Key,
      };
      await db.attachments.update(att.id, {
        replacedR2Key: slotDecision.replacedR2Key,
      });
      if (isStaleScope()) return { cancelled: true };
    }

    if (activeAtt.sourceType === 'external_url' && activeAtt.externalUrl) {
      if (!isSafeHttpUrl(activeAtt.externalUrl)) {
        await db.attachments.update(activeAtt.id, {
          deletedAt: nowIso,
          updatedAt: nowIso,
          uploadStatus: 'uploaded',
        });
        continue;
      }
      const cleanExternalUrl = activeAtt.externalUrl.trim();
      const { data: extRows, error: extErr } =
        await awaitUpsertWithServerTimestamps(
          supabase.from('trade_attachments').upsert({
            id: activeAtt.id,
            user_id: userId,
            trade_id: activeAtt.tradeUuid,
            slot: activeAtt.slot,
            sort_order: activeAtt.sortOrder,
            label: clampText(activeAtt.label, DB_MAX_LABEL_LEN),
            source_type: 'external_url',
            r2_key: null,
            external_url: cleanExternalUrl,
            updated_at: activeAtt.updatedAt,
            deleted_at: null,
          }),
        );
      if (extErr) {
        if (isStaleScope()) return { cancelled: true };
        pendingAttachmentsRemaining += 1;
        attachmentOpError =
          attachmentOpError ?? extractErrorMessage(extErr, 'Attachment sync failed.');
        const latestErrAtt = await db.attachments.get(activeAtt.id);
        if (isStaleScope()) return { cancelled: true };
        if (
          latestErrAtt &&
          !latestErrAtt.deletedAt &&
          latestErrAtt.updatedAt === activeAtt.updatedAt
        ) {
          await db.attachments.update(activeAtt.id, { uploadStatus: 'failed' });
        }
      } else {
        if (isStaleScope()) return { cancelled: true };
        if (activeAtt.replacedR2Key && r2Configured) {
          trackReplacedKey(activeAtt.replacedR2Key, activeAtt.id);
        }
        const latestAtt = await db.attachments.get(activeAtt.id);
        if (isStaleScope()) return { cancelled: true };
        if (
          latestAtt &&
          !latestAtt.deletedAt &&
          latestAtt.updatedAt === activeAtt.updatedAt
        ) {
          const serverUpdatedAt = buildServerTimestampMap(extRows).get(
            activeAtt.id,
          );
          await db.attachments.update(activeAtt.id, {
            uploadStatus: 'uploaded',
            ...(serverUpdatedAt ? { updatedAt: serverUpdatedAt } : {}),
          });
        }
      }
    } else if (
      activeAtt.sourceType === 'r2' &&
      activeAtt.r2Key &&
      isOwnedR2Key(activeAtt.r2Key, userId)
    ) {
      const { data: metaRows, error: metaErr } =
        await awaitUpsertWithServerTimestamps(
          supabase.from('trade_attachments').upsert({
            id: activeAtt.id,
            user_id: userId,
            trade_id: activeAtt.tradeUuid,
            slot: activeAtt.slot,
            sort_order: activeAtt.sortOrder,
            label: clampText(activeAtt.label, DB_MAX_LABEL_LEN),
            source_type: 'r2',
            r2_key: activeAtt.r2Key,
            external_url: null,
            mime_type: activeAtt.mimeType ?? null,
            byte_size: activeAtt.byteSize ?? null,
            sha256: activeAtt.sha256 ?? null,
            updated_at: activeAtt.updatedAt,
            deleted_at: null,
          }),
        );
      if (metaErr) {
        if (isStaleScope()) return { cancelled: true };
        pendingAttachmentsRemaining += 1;
        attachmentOpError =
          attachmentOpError ?? extractErrorMessage(metaErr, 'Attachment metadata sync failed.');
        const latestErrAtt = await db.attachments.get(activeAtt.id);
        if (isStaleScope()) return { cancelled: true };
        if (
          latestErrAtt &&
          !latestErrAtt.deletedAt &&
          latestErrAtt.updatedAt === activeAtt.updatedAt
        ) {
          await db.attachments.update(activeAtt.id, { uploadStatus: 'failed' });
        }
      } else {
        if (isStaleScope()) return { cancelled: true };
        if (
          activeAtt.replacedR2Key &&
          activeAtt.replacedR2Key !== activeAtt.r2Key &&
          r2Configured
        ) {
          trackReplacedKey(activeAtt.replacedR2Key, activeAtt.id);
        }
        const latestAtt = await db.attachments.get(activeAtt.id);
        if (isStaleScope()) return { cancelled: true };
        if (
          latestAtt &&
          !latestAtt.deletedAt &&
          latestAtt.updatedAt === activeAtt.updatedAt
        ) {
          const serverUpdatedAt = buildServerTimestampMap(metaRows).get(
            activeAtt.id,
          );
          await db.attachments.update(activeAtt.id, {
            localDataUrl: null,
            uploadStatus: 'uploaded',
            ...(serverUpdatedAt ? { updatedAt: serverUpdatedAt } : {}),
          });
        }
      }
    } else if (activeAtt.localDataUrl) {
      if (!r2Configured) {
        pendingAttachmentsRemaining += 1;
        continue;
      }
      try {
        const blob = dataUrlToBlob(activeAtt.localDataUrl);
        const hash = await sha256Hex(blob);
        const sessionDup = sessionUploadedByHash.get(hash);
        const existingLocalDup = !sessionDup
          ? localAtts.find(
              (a) =>
                !a.deletedAt &&
                a.id !== activeAtt.id &&
                a.sourceType === 'r2' &&
                a.r2Key &&
                a.sha256 === hash &&
                isOwnedR2Key(a.r2Key, userId),
            )
          : undefined;
        const existingRemoteDup =
          !sessionDup && !existingLocalDup
            ? remoteAtts.find(
                (ra) =>
                  !ra.deleted_at &&
                  ra.id !== activeAtt.id &&
                  ra.source_type === 'r2' &&
                  ra.r2_key &&
                  ra.sha256 === hash &&
                  isOwnedR2Key(ra.r2_key, userId),
              )
            : undefined;
        const dupKey =
          sessionDup?.r2Key ??
          existingLocalDup?.r2Key ??
          existingRemoteDup?.r2_key;

        const uploaded = dupKey
          ? {
              r2Key: dupKey,
              mimeType:
                sessionDup?.mimeType ??
                existingLocalDup?.mimeType ??
                existingRemoteDup?.mime_type ??
                (blob.type || 'image/webp'),
              byteSize:
                sessionDup?.byteSize ??
                existingLocalDup?.byteSize ??
                existingRemoteDup?.byte_size ??
                blob.size,
              sha256: hash,
            }
          : await uploadDataUrlToR2({
              tradeId: activeAtt.tradeUuid,
              slot: activeAtt.slot,
              attachmentId: activeAtt.id,
              dataUrl: activeAtt.localDataUrl,
            });
        if (isStaleScope()) return { cancelled: true };

        const latestBeforeMeta = await db.attachments.get(activeAtt.id);
        if (isStaleScope()) return { cancelled: true };
        if (
          !latestBeforeMeta ||
          latestBeforeMeta.deletedAt ||
          latestBeforeMeta.updatedAt !== activeAtt.updatedAt
        ) {
          if (!dupKey) {
            await deleteR2Objects([uploaded.r2Key]);
          }
          if (isStaleScope()) return { cancelled: true };
          continue;
        }

        await db.attachments.update(activeAtt.id, {
          sourceType: 'r2',
          r2Key: uploaded.r2Key,
          mimeType: uploaded.mimeType,
          byteSize: uploaded.byteSize,
          sha256: uploaded.sha256,
          uploadStatus: 'uploading',
        });

        const { data: uploadedMetaRows, error: metaErr } =
          await awaitUpsertWithServerTimestamps(
            supabase.from('trade_attachments').upsert({
              id: activeAtt.id,
              user_id: userId,
              trade_id: activeAtt.tradeUuid,
              slot: activeAtt.slot,
              sort_order: activeAtt.sortOrder,
              label: clampText(activeAtt.label, DB_MAX_LABEL_LEN),
              source_type: 'r2',
              r2_key: uploaded.r2Key,
              external_url: null,
              mime_type: uploaded.mimeType,
              byte_size: uploaded.byteSize,
              sha256: uploaded.sha256,
              updated_at: activeAtt.updatedAt,
              deleted_at: null,
            }),
          );
        if (metaErr) throw metaErr;
        if (!dupKey) {
          sessionUploadedByHash.set(hash, {
            r2Key: uploaded.r2Key,
            mimeType: uploaded.mimeType,
            byteSize: uploaded.byteSize,
          });
        }
        if (isStaleScope()) return { cancelled: true };

        if (
          activeAtt.replacedR2Key &&
          activeAtt.replacedR2Key !== uploaded.r2Key &&
          r2Configured
        ) {
          trackReplacedKey(activeAtt.replacedR2Key, activeAtt.id);
        }

        const latestAfterMeta = await db.attachments.get(activeAtt.id);
        if (isStaleScope()) return { cancelled: true };
        if (
          latestAfterMeta &&
          !latestAfterMeta.deletedAt &&
          latestAfterMeta.updatedAt === activeAtt.updatedAt
        ) {
          const serverUpdatedAt = buildServerTimestampMap(
            uploadedMetaRows,
          ).get(activeAtt.id);
          await db.attachments.update(activeAtt.id, {
            sourceType: 'r2',
            r2Key: uploaded.r2Key,
            localDataUrl: null,
            mimeType: uploaded.mimeType,
            byteSize: uploaded.byteSize,
            sha256: uploaded.sha256,
            uploadStatus: 'uploaded',
            updatedAt: serverUpdatedAt ?? activeAtt.updatedAt,
          });
        }
      } catch (err) {
        if (isStaleScope()) return { cancelled: true };
        pendingAttachmentsRemaining += 1;
        attachmentOpError =
          attachmentOpError ?? extractErrorMessage(err, 'Screenshot upload failed.');
        const latestErrAtt = await db.attachments.get(activeAtt.id);
        if (isStaleScope()) return { cancelled: true };
        if (
          latestErrAtt &&
          !latestErrAtt.deletedAt &&
          latestErrAtt.updatedAt === activeAtt.updatedAt
        ) {
          await db.attachments.update(activeAtt.id, { uploadStatus: 'failed' });
        }
      }
    } else if (
      activeAtt.sourceType === 'r2' &&
      activeAtt.r2Key &&
      !isOwnedR2Key(activeAtt.r2Key, userId)
    ) {
      await db.attachments.delete(activeAtt.id);
    }
  }

  // Batch-delete replaced R2 keys
  if (replacedKeysToClean.size > 0) {
    const latestAttsBeforeClean = await db.attachments.toArray();
    if (isStaleScope()) return { cancelled: true };
    const latestTradesBeforeClean = await db.trades.toArray();
    if (isStaleScope()) return { cancelled: true };
    const replacedAttIds = new Set<string>();
    for (const attIds of replacedKeysToClean.values()) {
      for (const id of attIds) replacedAttIds.add(id);
    }
    const deletedAttIdSet = new Set(
      latestAttsBeforeClean.filter((a) => a.deletedAt).map((a) => a.id),
    );
    const stillReferencedKeys = new Set<string>();
    for (const att of latestAttsBeforeClean) {
      if (
        !att.deletedAt &&
        !deletedTradeUuids.has(att.tradeUuid) &&
        att.sourceType === 'r2' &&
        att.r2Key
      ) {
        stillReferencedKeys.add(att.r2Key);
      }
    }
    for (const ra of remoteAtts) {
      if (
        !ra.deleted_at &&
        !deletedTradeUuids.has(ra.trade_id) &&
        !replacedAttIds.has(ra.id) &&
        !deletedAttIdSet.has(ra.id) &&
        ra.source_type === 'r2' &&
        ra.r2_key
      ) {
        stillReferencedKeys.add(ra.r2_key);
      }
    }
    for (const lt of latestTradesBeforeClean) {
      if (lt.deletedAt) continue;
      for (const chartVal of [lt.m15Chart, ...(lt.m1Charts ?? [])]) {
        const trimmedChart = chartVal.trim();
        if (trimmedChart.startsWith('r2://')) {
          stillReferencedKeys.add(trimmedChart.slice(5));
        }
      }
    }

    const skipR2DeleteKeys = Array.from(replacedKeysToClean.keys()).filter(
      (k) => !isOwnedR2Key(k, userId) || stillReferencedKeys.has(k),
    );
    for (const key of skipR2DeleteKeys) {
      if (isStaleScope()) return { cancelled: true };
      const attIds = replacedKeysToClean.get(key) ?? [];
      for (const attId of attIds) {
        if (isStaleScope()) return { cancelled: true };
        const cur = await db.attachments.get(attId);
        if (isStaleScope()) return { cancelled: true };
        if (cur && cur.replacedR2Key === key) {
          await db.attachments.update(attId, { replacedR2Key: null });
        }
      }
    }
    if (r2Configured) {
      const keysArr = Array.from(replacedKeysToClean.keys()).filter(
        (k) => isOwnedR2Key(k, userId) && !stillReferencedKeys.has(k),
      );
      if (keysArr.length > 0) {
        const removed = await deleteR2Objects(keysArr);
        if (isStaleScope()) return { cancelled: true };
        for (const key of removed) {
          if (isStaleScope()) return { cancelled: true };
          const attIds = replacedKeysToClean.get(key) ?? [];
          for (const attId of attIds) {
            if (isStaleScope()) return { cancelled: true };
            const cur = await db.attachments.get(attId);
            if (isStaleScope()) return { cancelled: true };
            if (cur && cur.replacedR2Key === key) {
              await db.attachments.update(attId, { replacedR2Key: null });
            }
          }
        }
        if (removed.size < keysArr.length) {
          attachmentOpError =
            attachmentOpError ??
            'Some replaced R2 screenshots could not be cleaned up yet.';
        }
      }
    }
  }

  // Prune inline DataURLs and synced external URLs from db.trades once db.attachments is uploaded
  if (isStaleScope()) return { cancelled: true };
  const postUploadAtts = await db.attachments.toArray();
  if (isStaleScope()) return { cancelled: true };
  const uploadedSlotMap = new Map<string, TradeAttachment>();
  const activeSlotMap = new Map<string, TradeAttachment>();
  for (const att of postUploadAtts) {
    if (!att.deletedAt) {
      activeSlotMap.set(`${att.tradeUuid}:${att.slot}`, att);
      if (att.uploadStatus === 'uploaded') {
        uploadedSlotMap.set(`${att.tradeUuid}:${att.slot}`, att);
      }
    }
  }
  const tradesToPrune = await db.trades.toArray();
  for (const t of tradesToPrune) {
    if (isStaleScope()) return { cancelled: true };
    if (t.deletedAt || !t.uuid || t.id === undefined) continue;
    let changed = false;
    const shouldPruneVal = (val: string, slot: AttachmentSlot): boolean => {
      const trimmed = val.trim();
      if (!trimmed) return false;
      const att = uploadedSlotMap.get(`${t.uuid}:${slot}`);
      if (!att) {
        return (
          t.syncStatus === 'synced' &&
          !activeSlotMap.has(`${t.uuid}:${slot}`) &&
          isBase64DataImage(trimmed)
        );
      }
      if (att.sourceType === 'r2' && att.r2Key) {
        return (
          isBase64DataImage(trimmed) ||
          trimmed.startsWith('r2://') ||
          isR2SignedUrl(trimmed)
        );
      }
      if (att.sourceType === 'external_url' && att.externalUrl) {
        return trimmed === att.externalUrl;
      }
      return false;
    };

    let nextM15 = t.m15Chart;
    if (shouldPruneVal(nextM15, 'm15')) {
      nextM15 = '';
      changed = true;
    }
    const nextM1 = [...(t.m1Charts ?? ['', '', '', '', ''])] as M1ChartsTuple;
    const m1Slots: AttachmentSlot[] = ['m1_0', 'm1_1', 'm1_2', 'm1_3', 'm1_4'];
    for (let idx = 0; idx < m1Slots.length; idx += 1) {
      if (shouldPruneVal(nextM1[idx] ?? '', m1Slots[idx])) {
        nextM1[idx] = '';
        changed = true;
      }
    }
    if (changed) {
      await db.trades.update(t.id, { m15Chart: nextM15, m1Charts: nextM1 });
    }
  }

  return {
    cancelled: false,
    remoteAtts,
    pendingAttachmentsRemaining,
    attachmentOpError,
  };
}
