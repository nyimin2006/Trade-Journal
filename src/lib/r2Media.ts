import type { AttachmentSlot, TradeAttachment } from '../types/trade';
import { getSupabaseClient } from './supabaseClient';

interface SignedUrlCacheEntry {
  url: string;
  expiresAtMs: number;
}

const readUrlCache = new Map<string, SignedUrlCacheEntry>();
const READ_URL_TTL_BUFFER_MS = 2 * 60 * 1000;
let readUrlCacheEpoch = 0;

export function clearR2ReadUrlCache(): void {
  readUrlCacheEpoch += 1;
  readUrlCache.clear();
}

export function invalidateR2ReadUrl(key: string): void {
  if (key) readUrlCache.delete(key);
}

export async function sha256Hex(data: Blob | string): Promise<string> {
  const buffer =
    typeof data === 'string'
      ? new TextEncoder().encode(data).buffer
      : await data.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

const ALLOWED_RASTER_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/gif',
]);

export function dataUrlToBlob(dataUrl: string): Blob {
  const [header, base64] = dataUrl.split(',');
  const mimeMatch = header.match(/data:([^;]+);base64/i);
  const rawMime = mimeMatch ? mimeMatch[1].toLowerCase() : 'image/jpeg';
  if (!ALLOWED_RASTER_IMAGE_MIMES.has(rawMime)) {
    throw new Error(`Unsupported image MIME type: ${rawMime}`);
  }
  const mime = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
  const binary = atob(base64 ?? '');
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

function isAuthStatusError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const errObj = error as {
    context?: { status?: number };
    status?: number;
    message?: string;
  };
  if (errObj.context?.status === 401 || errObj.status === 401) {
    return true;
  }
  const msg = String(errObj.message ?? '');
  return /401|unauthorized|session not found|jwt/i.test(msg);
}

async function invokeR2MediaWithRetry(
  supabase: NonNullable<ReturnType<typeof getSupabaseClient>>,
  body: Record<string, unknown>,
): Promise<{ data: unknown; error: unknown }> {
  let { data, error } = await supabase.functions.invoke('r2-media', { body });

  if (error && isAuthStatusError(error)) {
    const { data: refreshed, error: refreshErr } =
      await supabase.auth.refreshSession();
    if (!refreshErr && refreshed?.session) {
      const retry = await supabase.functions.invoke('r2-media', { body });
      data = retry.data;
      error = retry.error;
    }
  }

  return { data, error };
}

export async function checkR2Health(): Promise<{
  ok: boolean;
  r2Configured: boolean;
  authExpired?: boolean;
  error?: string;
}> {
  const supabase = getSupabaseClient();
  if (!supabase) {
    return {
      ok: false,
      r2Configured: false,
      error: 'Supabase not configured.',
    };
  }
  try {
    const { data, error } = await invokeR2MediaWithRetry(supabase, {
      action: 'health',
    });

    if (error) {
      if (isAuthStatusError(error)) {
        return {
          ok: false,
          r2Configured: false,
          authExpired: true,
          error:
            'Your login session expired or was signed out elsewhere. Sign out and sign in again to sync screenshots.',
        };
      }
      return {
        ok: false,
        r2Configured: false,
        error:
          (error as { message?: string }).message ??
          'Could not reach R2 media service.',
      };
    }

    if (!data) {
      return {
        ok: false,
        r2Configured: false,
        error: 'Empty response from R2 media service.',
      };
    }

    return {
      ok: Boolean((data as { ok?: boolean }).ok),
      r2Configured: Boolean((data as { r2Configured?: boolean }).r2Configured),
    };
  } catch (err) {
    return {
      ok: false,
      r2Configured: false,
      error:
        err instanceof Error
          ? err.message
          : 'Could not reach R2 media service.',
    };
  }
}

export async function uploadDataUrlToR2(params: {
  tradeId: string;
  slot: AttachmentSlot;
  attachmentId: string;
  dataUrl: string;
}): Promise<{
  r2Key: string;
  mimeType: string;
  byteSize: number;
  sha256: string;
}> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase not configured');

  const blob = dataUrlToBlob(params.dataUrl);
  const mimeType = blob.type || 'image/jpeg';
  const sha256 = await sha256Hex(blob);

  const { data, error } = await invokeR2MediaWithRetry(supabase, {
    action: 'presign-upload',
    tradeId: params.tradeId,
    slot: params.slot,
    attachmentId: params.attachmentId,
    contentType: mimeType,
    byteSize: blob.size,
  });

  if (error || !data) {
    const msg =
      error && typeof error === 'object' && 'message' in error
        ? String((error as { message?: string }).message ?? '')
        : '';
    throw new Error(msg || 'Failed to get R2 upload URL');
  }

  const resObj = data as {
    r2Key?: string;
    uploadUrl?: string;
    error?: string;
    message?: string;
  };

  if (!resObj.r2Key || !resObj.uploadUrl) {
    throw new Error(resObj.message ?? resObj.error ?? 'R2 upload unavailable');
  }

  let putRes: Response;
  try {
    putRes = await fetch(resObj.uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': mimeType },
      credentials: 'omit',
      body: blob,
    });
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Network error';
    throw new Error(
      `R2 upload blocked (${detail}). Check R2 bucket CORS and network connectivity.`,
    );
  }

  if (!putRes.ok) {
    throw new Error(`R2 upload failed with HTTP ${putRes.status}`);
  }

  readUrlCache.delete(resObj.r2Key);

  return {
    r2Key: resObj.r2Key,
    mimeType,
    byteSize: blob.size,
    sha256,
  };
}

export async function getSignedReadUrls(
  keys: string[],
  opts?: { forceRefresh?: boolean },
): Promise<Record<string, string>> {
  const uniqueKeys = Array.from(new Set(keys.filter(Boolean)));
  if (uniqueKeys.length === 0) return {};

  const startEpoch = readUrlCacheEpoch;
  const now = Date.now();
  const result: Record<string, string> = {};
  const missing: string[] = [];

  uniqueKeys.forEach((key) => {
    const cached = readUrlCache.get(key);
    if (
      !opts?.forceRefresh &&
      cached &&
      cached.expiresAtMs - READ_URL_TTL_BUFFER_MS > now
    ) {
      result[key] = cached.url;
    } else {
      missing.push(key);
    }
  });

  if (missing.length === 0) return result;

  const supabase = getSupabaseClient();
  if (!supabase) return result;

  // Batch up to 50 keys per call
  for (let i = 0; i < missing.length; i += 50) {
    const chunk = missing.slice(i, i + 50);
    try {
      const { data, error } = await invokeR2MediaWithRetry(supabase, {
        action: 'presign-read',
        keys: chunk,
      });
      if (readUrlCacheEpoch !== startEpoch) return {};
      if (error || !data) continue;
      const payload = data as {
        urls?: Record<string, string>;
        expiresIn?: number;
      };
      const expiresAtMs = Date.now() + (payload.expiresIn ?? 900) * 1000;
      if (payload.urls) {
        Object.entries(payload.urls).forEach(([k, url]) => {
          readUrlCache.set(k, { url, expiresAtMs });
          result[k] = url;
        });
      }
    } catch {
      if (readUrlCacheEpoch !== startEpoch) return {};
      // Offline or transient failure: fallback to localDataUrl when available
    }
  }

  return readUrlCacheEpoch === startEpoch ? result : {};
}

export async function deleteR2Objects(keys: string[]): Promise<Set<string>> {
  const uniqueKeys = Array.from(new Set(keys.filter(Boolean)));
  const deletedSet = new Set<string>();
  if (uniqueKeys.length === 0) return deletedSet;

  const supabase = getSupabaseClient();
  if (!supabase) return deletedSet;

  for (let i = 0; i < uniqueKeys.length; i += 50) {
    const chunk = uniqueKeys.slice(i, i + 50);
    try {
      const { data, error } = await invokeR2MediaWithRetry(supabase, {
        action: 'delete',
        keys: chunk,
      });
      if (!error && data && Array.isArray((data as { deleted?: unknown }).deleted)) {
        for (const k of (data as { deleted: unknown[] }).deleted) {
          if (typeof k === 'string' && k) {
            readUrlCache.delete(k);
            deletedSet.add(k);
          }
        }
      }
    } catch {
      // Leave unconfirmed keys intact so sync can retry deletion safely
    }
  }

  return deletedSet;
}

export async function mergeDuplicateR2Files(): Promise<{
  mergedRows: number;
  freedBytes: number;
  deletedCount: number;
}> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await invokeR2MediaWithRetry(supabase, {
    action: 'dedup-merge',
  });
  if (error || !data) {
    throw new Error('Failed to merge duplicate R2 files.');
  }
  const res = data as {
    mergedRows?: number;
    freedBytes?: number;
    deletedCount?: number;
  };
  return {
    mergedRows: Number(res.mergedRows ?? 0),
    freedBytes: Number(res.freedBytes ?? 0),
    deletedCount: Number(res.deletedCount ?? 0),
  };
}

export async function purgeAllCloudData(): Promise<{
  deletedR2Count: number;
  failedR2Count: number;
}> {
  const supabase = getSupabaseClient();
  if (!supabase) throw new Error('Supabase not configured');
  const { data, error } = await invokeR2MediaWithRetry(supabase, {
    action: 'purge-all',
  });
  if (error || !data) {
    throw new Error('Failed to wipe cloud data and R2 storage.');
  }
  clearR2ReadUrlCache();
  const res = data as { deletedR2Count?: number; failedR2Count?: number };
  return {
    deletedR2Count: Number(res.deletedR2Count ?? 0),
    failedR2Count: Number(res.failedR2Count ?? 0),
  };
}

export function extractR2KeyFromSignedUrl(url: string): string | null {
  const clean = url.trim();
  if (!clean.startsWith('https://')) return null;
  try {
    const parsed = new URL(clean);
    if (!parsed.hostname.endsWith('.r2.cloudflarestorage.com')) return null;
    const markerIdx = parsed.pathname.indexOf('/users/');
    if (markerIdx === -1) return null;
    const rawKey = parsed.pathname.slice(markerIdx + 1);
    const decoded = rawKey
      .split('/')
      .map((seg) => decodeURIComponent(seg))
      .join('/');
    return decoded.startsWith('users/') ? decoded : null;
  } catch {
    return null;
  }
}

export function isR2SignedUrl(url: string): boolean {
  return extractR2KeyFromSignedUrl(url) !== null;
}

export async function fetchImageAsDataUrl(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, { credentials: 'omit' });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!ALLOWED_RASTER_IMAGE_MIMES.has(blob.type.toLowerCase())) {
      return null;
    }
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onload = () =>
        resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

export function resolveAttachmentSource(
  attachment: TradeAttachment | undefined,
  signedUrls: Record<string, string>,
): string {
  if (!attachment || attachment.deletedAt) return '';
  if (attachment.sourceType === 'r2' && attachment.r2Key) {
    const signedUrl = Object.hasOwn(signedUrls, attachment.r2Key)
      ? signedUrls[attachment.r2Key]
      : undefined;
    return (
      signedUrl ??
      attachment.localDataUrl ??
      `r2://${attachment.r2Key}`
    );
  }
  if (attachment.sourceType === 'external_url' && attachment.externalUrl) {
    return attachment.externalUrl;
  }
  return attachment.localDataUrl ?? '';
}
