const MAX_IMAGE_WIDTH = 1920;
const JPEG_QUALITY = 0.82;
const TRADINGVIEW_SNAPSHOT_REGEX =
  /^https?:\/\/(?:www\.)?tradingview\.com\/x\/([a-zA-Z0-9]+)\/?/i;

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

        ctx.fillStyle = '#070b14';
        ctx.fillRect(0, 0, targetWidth, targetHeight);
        ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

        const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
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
  const trimmed = input.trim();
  if (!trimmed) return '';
  const match = trimmed.match(TRADINGVIEW_SNAPSHOT_REGEX);
  if (match && match[1]) {
    const id = match[1];
    return `https://s3.tradingview.com/snapshots/${id[0].toLowerCase()}/${id}.png`;
  }
  return trimmed;
}
