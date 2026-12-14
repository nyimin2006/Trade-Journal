import type { ChartSlide, M1ChartsTuple } from '../types/trade';
import { DB_MAX_EXTERNAL_URL_LEN } from '../lib/dbLimits';

const MAX_IMAGE_WIDTH = 1600;
const WEBP_QUALITY = 0.74;
const JPEG_QUALITY = 0.76;
const TRADINGVIEW_SNAPSHOT_REGEX =
  /^https?:\/\/(?:www\.)?tradingview\.com\/x\/([a-zA-Z0-9]+)\/?/i;
const SAFE_HTTP_URL_REGEX = /^https?:\/\//i;
const SAFE_DATA_IMAGE_REGEX =
  /^data:image\/(?:jpeg|jpg|png|webp|gif);base64,[a-z0-9+/=]+$/i;
const SAFE_R2_KEY_REGEX = /^r2:\/\/users\/[a-zA-Z0-9/_\-.]+$/;

export function isSafeHttpUrl(url: string): boolean {
  const trimmed = url.trim();
  if (
    !trimmed ||
    trimmed.length > DB_MAX_EXTERNAL_URL_LEN ||
    !SAFE_HTTP_URL_REGEX.test(trimmed) ||
    /\s/.test(trimmed)
  ) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
      Boolean(parsed.hostname)
    );
  } catch {
    return false;
  }
}

export function isCloudRef(input: string): boolean {
  const trimmed = input.trim();
  return SAFE_R2_KEY_REGEX.test(trimmed) && !trimmed.includes('..');
}

export function isValidBase64DataImage(input: string): boolean {
  const trimmed = input.trim();
  if (!SAFE_DATA_IMAGE_REGEX.test(trimmed)) return false;
  const commaIdx = trimmed.indexOf(',');
  if (commaIdx === -1) return false;
  const b64 = trimmed.slice(commaIdx + 1);
  try {
    return atob(b64).length > 0;
  } catch {
    return false;
  }
}

export function sanitizeChartSource(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return '';
  if (
    isSafeHttpUrl(trimmed) ||
    isValidBase64DataImage(trimmed) ||
    (SAFE_R2_KEY_REGEX.test(trimmed) && !trimmed.includes('..'))
  ) {
    return trimmed;
  }
  return '';
}

/**
 * Compresses an image File/Blob into a Base64 JPEG Data URL via an offscreen canvas.
 * Avoids image/webp (iOS Safari fallback) and raw Blob objects (JSON.stringify -> {}).
 */
export function compressImageToBase64Jpeg(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      try {
        const scale =
          img.width > MAX_IMAGE_WIDTH ? MAX_IMAGE_WIDTH / img.width : 1;
        const targetWidth = Math.max(1, Math.round(img.width * scale));
        const targetHeight = Math.max(1, Math.round(img.height * scale));

        const canvas = document.createElement('canvas');
        canvas.width = targetWidth;
        canvas.height = targetHeight;

        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Could not initialize 2D canvas context.'));
          return;
        }

        ctx.fillStyle = '#08080a';
        ctx.fillRect(0, 0, targetWidth, targetHeight);
        ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

        const webpUrl = canvas.toDataURL('image/webp', WEBP_QUALITY);
        const dataUrl = webpUrl.startsWith('data:image/webp')
          ? webpUrl
          : canvas.toDataURL('image/jpeg', JPEG_QUALITY);
        resolve(dataUrl);
      } catch (err) {
        reject(err);
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Failed to decode image file.'));
    };

    img.src = objectUrl;
  });
}

/**
 * Transforms a TradingView snapshot share URL (tradingview.com/x/<id>/)
 * into its direct S3 PNG image URL.
 */
export function resolveChartUrl(input: string): string {
  const safe = sanitizeChartSource(input);
  if (!safe) return '';
  const match = safe.match(TRADINGVIEW_SNAPSHOT_REGEX);
  if (match && match[1]) {
    const id = match[1];
    return `https://s3.tradingview.com/snapshots/${id[0].toLowerCase()}/${id}.png`;
  }
  return safe;
}

export function buildChartSlides(trade: {
  m15Chart: string;
  m1Charts: M1ChartsTuple;
}): ChartSlide[] {
  const slides: ChartSlide[] = [];
  const m15Resolved = resolveChartUrl(trade.m15Chart);
  if (m15Resolved) {
    slides.push({
      label: 'M15 Chart',
      src: m15Resolved,
      rawUrl: isSafeHttpUrl(trade.m15Chart) ? trade.m15Chart.trim() : undefined,
    });
  }
  trade.m1Charts.forEach((chart, idx) => {
    const resolved = resolveChartUrl(chart);
    if (resolved) {
      slides.push({
        label: `1M #${idx + 1}`,
        src: resolved,
        rawUrl: isSafeHttpUrl(chart) ? chart.trim() : undefined,
      });
    }
  });
  return slides;
}
