import { fetchImageAsDataUrl, getSignedReadUrls } from './r2Media';
import type {
  AttachmentSlot,
  M1ChartsTuple,
  Trade,
  TradeAttachment,
} from '../types/trade';

const M1_SLOTS: AttachmentSlot[] = ['m1_0', 'm1_1', 'm1_2', 'm1_3', 'm1_4'];
const MAX_CACHE_ENTRIES = 60;

// Session-level LRU cache so repeated auto-saves do not re-download R2 screenshots or grow unbounded
const r2DataUrlCache = new Map<string, string>();
let backupR2CacheEpoch = 0;

function setCachedR2DataUrl(key: string, dataUrl: string): void {
  if (r2DataUrlCache.has(key)) {
    r2DataUrlCache.delete(key);
  } else if (r2DataUrlCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = r2DataUrlCache.keys().next().value;
    if (oldestKey !== undefined) {
      r2DataUrlCache.delete(oldestKey);
    }
  }
  r2DataUrlCache.set(key, dataUrl);
}

export function clearBackupR2Cache(): void {
  backupR2CacheEpoch += 1;
  r2DataUrlCache.clear();
}

export interface HydratedBackupResult {
  trades: Trade[];
  embeddedCount: number;
  missingR2Count: number;
}

export async function hydrateTradesForBackup(
  trades: Trade[],
  attachments: TradeAttachment[],
  opts?: {
    fetchMissingR2?: boolean;
    getSignedReadUrlsFn?: typeof getSignedReadUrls;
    fetchImageAsDataUrlFn?: typeof fetchImageAsDataUrl;
  },
): Promise<HydratedBackupResult> {
  const fetchMissingR2 = opts?.fetchMissingR2 ?? true;
  const resolveSignedUrls = opts?.getSignedReadUrlsFn ?? getSignedReadUrls;
  const fetchDataUrl = opts?.fetchImageAsDataUrlFn ?? fetchImageAsDataUrl;
  const startEpoch = backupR2CacheEpoch;

  const attByTradeSlot = new Map<string, TradeAttachment>();
  attachments.forEach((att) => {
    if (!att.deletedAt) {
      attByTradeSlot.set(`${att.tradeUuid}:${att.slot}`, att);
    }
  });

  // Hold all keys resolved for this export call so >60 charts never evict earlier ones mid-export
  const exportMap = new Map<string, string>();
  const cacheKeyByR2Key = new Map<string, string>();
  const keysToFetch = new Set<string>();
  const rawTradesWithRefs = trades.map((t) => {
    if (!t.uuid) return t;
    const pickRaw = (slot: AttachmentSlot, fallback: string) => {
      const att = attByTradeSlot.get(`${t.uuid}:${slot}`);
      if (att && !att.deletedAt) {
        if (att.localDataUrl) return att.localDataUrl;
        if (att.sourceType === 'external_url' && att.externalUrl) {
          return att.externalUrl;
        }
        if (att.sourceType === 'r2' && att.r2Key) {
          const cacheKey = `${att.r2Key}:${att.sha256 ?? att.updatedAt}`;
          cacheKeyByR2Key.set(att.r2Key, cacheKey);
          const hit = r2DataUrlCache.get(cacheKey);
          if (hit) {
            r2DataUrlCache.delete(cacheKey);
            r2DataUrlCache.set(cacheKey, hit);
            exportMap.set(att.r2Key, hit);
          } else {
            keysToFetch.add(att.r2Key);
          }
          return `r2://${att.r2Key}`;
        }
      }
      return fallback;
    };

    return {
      ...t,
      m15Chart: pickRaw('m15', t.m15Chart),
      m1Charts: M1_SLOTS.map((slot, idx) =>
        pickRaw(slot, t.m1Charts?.[idx] ?? ''),
      ) as M1ChartsTuple,
    };
  });

  if (fetchMissingR2 && keysToFetch.size > 0) {
    const signedMap = await resolveSignedUrls(Array.from(keysToFetch));
    if (backupR2CacheEpoch !== startEpoch) {
      exportMap.clear();
    } else {
      const entries = Object.entries(signedMap);
      for (let i = 0; i < entries.length; i += 4) {
        const batch = entries.slice(i, i + 4);
        await Promise.all(
          batch.map(async ([key, url]) => {
            const dataUrl = await fetchDataUrl(url);
            if (dataUrl && backupR2CacheEpoch === startEpoch) {
              exportMap.set(key, dataUrl);
              setCachedR2DataUrl(cacheKeyByR2Key.get(key) ?? key, dataUrl);
            }
          }),
        );
        if (backupR2CacheEpoch !== startEpoch) {
          exportMap.clear();
          break;
        }
      }
    }
  }

  let embeddedCount = 0;
  let missingR2Count = 0;

  const resolveExportVal = (val: string) => {
    if (val.startsWith('r2://')) {
      const key = val.slice(5);
      const cacheKey = cacheKeyByR2Key.get(key) ?? key;
      const resolved =
        backupR2CacheEpoch === startEpoch
          ? (exportMap.get(key) ?? r2DataUrlCache.get(cacheKey))
          : undefined;
      if (resolved) {
        embeddedCount += 1;
        return resolved;
      }
      missingR2Count += 1;
      return val;
    }
    return val;
  };

  const hydratedTrades = rawTradesWithRefs.map((t) => ({
    ...t,
    m15Chart: resolveExportVal(t.m15Chart),
    m1Charts: t.m1Charts.map(resolveExportVal) as M1ChartsTuple,
  }));

  return {
    trades: hydratedTrades,
    embeddedCount,
    missingR2Count,
  };
}
