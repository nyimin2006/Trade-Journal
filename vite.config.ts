import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function buildConnectSrc(
  supabaseUrl: string | undefined,
  r2AccountId: string | undefined,
): string {
  const sources = new Set<string>(["'self'", 'https://markets.newyorkfed.org']);
  const rawUrl = supabaseUrl?.trim();
  if (rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        sources.add(parsed.origin);
        const wsProtocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
        sources.add(`${wsProtocol}//${parsed.host}`);
      }
    } catch {
      // Ignore malformed env URL at config time
    }
  }
  const cleanR2 = r2AccountId?.trim();
  if (cleanR2) {
    if (/^[a-z0-9]{16,64}$/i.test(cleanR2)) {
      sources.add(`https://${cleanR2.toLowerCase()}.r2.cloudflarestorage.com`);
    } else {
      try {
        const parsedR2 = new URL(
          cleanR2.startsWith('http') ? cleanR2 : `https://${cleanR2}`,
        );
        if (parsedR2.protocol === 'https:') {
          sources.add(parsedR2.origin);
        }
      } catch {
        // Ignore malformed R2 host
      }
    }
  } else {
    sources.add('https://*.r2.cloudflarestorage.com');
  }
  return `connect-src ${Array.from(sources).join(' ')}`;
}

function swManifestPlugin(): Plugin {
  let supabaseUrlFromEnv: string | undefined;
  let r2AccountIdFromEnv: string | undefined;
  return {
    name: 'sw-precache-manifest',
    apply: 'build',
    configResolved(resolved) {
      const env = loadEnv(resolved.mode, resolved.envDir || process.cwd(), '');
      supabaseUrlFromEnv = env.VITE_SUPABASE_URL;
      r2AccountIdFromEnv = env.VITE_R2_ACCOUNT_ID || env.R2_ACCOUNT_ID;
    },
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        const csp = [
          "default-src 'self'",
          "script-src 'self'",
          "style-src 'self' 'unsafe-inline'",
          "font-src 'self'",
          "img-src 'self' data: blob: https:",
          buildConnectSrc(supabaseUrlFromEnv, r2AccountIdFromEnv),
          "object-src 'none'",
          "base-uri 'self'",
          "form-action 'self'",
        ].join('; ');
        const metaTag = `    <meta http-equiv="Content-Security-Policy" content="${csp}" />`;
        if (/<meta\s+charset=[^>]*>/i.test(html)) {
          return html.replace(
            /(<meta\s+charset=[^>]*>)/i,
            `$1\n${metaTag}`,
          );
        }
        return html.replace(/(<head\b[^>]*>)/i, `$1\n${metaTag}`);
      },
    },
    closeBundle() {
      const distDir = path.resolve(process.cwd(), 'dist');
      const swPath = path.join(distDir, 'sw.js');
      if (!fs.existsSync(swPath)) return;

      const assetsDir = path.join(distDir, 'assets');
      const assetFiles = fs.existsSync(assetsDir)
        ? fs
            .readdirSync(assetsDir)
            .filter(
              (f) =>
                f.endsWith('.js') ||
                f.endsWith('.css') ||
                f.endsWith('.woff2'),
            )
            .map((f) => `./assets/${f}`)
            .sort()
        : [];

      const precacheAssets = [
        './',
        './index.html',
        './manifest.webmanifest',
        './icon.svg',
        './icon-maskable.svg',
        './icon-192.png',
        './icon-512.png',
        './icon-maskable-512.png',
        './apple-touch-icon.png',
        ...assetFiles,
      ].filter((rel) => rel === './' || fs.existsSync(path.join(distDir, rel)));

      const hashSum = crypto.createHash('sha256');
      for (const rel of precacheAssets) {
        hashSum.update(rel);
        if (rel !== './') {
          const fullPath = path.join(distDir, rel);
          if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
            hashSum.update(fs.readFileSync(fullPath));
          }
        }
      }
      const hash = hashSum.digest('hex').slice(0, 10);

      let swCode = fs.readFileSync(swPath, 'utf8');
      swCode = swCode.replace("'__SW_CACHE_NAME__'", `'edgejournal-${hash}'`);
      swCode = swCode.replace(
        "'__SW_PRECACHE_ASSETS__'",
        JSON.stringify(precacheAssets),
      );
      fs.writeFileSync(swPath, swCode, 'utf8');
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [react(), swManifestPlugin()],
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          const normalizedId = id.replace(/\\/g, '/');
          if (normalizedId.includes('/node_modules/')) {
            if (
              normalizedId.includes('/node_modules/react/') ||
              normalizedId.includes('/node_modules/react-dom/') ||
              normalizedId.includes('/node_modules/scheduler/')
            ) {
              return 'vendor-react';
            }
            if (normalizedId.includes('/@supabase/')) {
              return 'vendor-supabase';
            }
            if (normalizedId.includes('/dexie/')) {
              return 'vendor-dexie';
            }
            if (normalizedId.includes('/lucide-react/')) {
              return 'vendor-icons';
            }
          }
        },
      },
    },
  },
});
