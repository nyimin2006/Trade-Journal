const CACHE_PREFIX = 'edgejournal-';
const RAW_CACHE_TOKEN = '__SW_CACHE_NAME__';
const CACHE_NAME =
  RAW_CACHE_TOKEN !== '__SW_' + 'CACHE_NAME__'
    ? RAW_CACHE_TOKEN
    : 'edgejournal-v4';

const RAW_PRECACHE_ASSETS = '__SW_PRECACHE_ASSETS__';
const APP_SHELL = Array.isArray(RAW_PRECACHE_ASSETS)
  ? RAW_PRECACHE_ASSETS
  : ['./', './index.html', './manifest.webmanifest', './icon.svg'];

function isCacheableSameOriginResponse(res) {
  return Boolean(res && res.status === 200 && res.type === 'basic');
}

function putClonedResponse(req, clone) {
  return caches
    .open(CACHE_NAME)
    .then((cache) => cache.put(req, clone))
    .catch(() => undefined);
}

function matchInAppCache(request) {
  return caches
    .open(CACHE_NAME)
    .then(async (cache) => {
      const exact = await cache.match(request);
      if (exact) return exact;
      try {
        const url = new URL(request.url);
        if (url.pathname.includes('/assets/')) {
          return await caches.match(request);
        }
      } catch {
        // Ignore invalid request URL
      }
      return undefined;
    })
    .catch(() => undefined);
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      cache.addAll(
        APP_SHELL.map((url) =>
          url === './' || url === './index.html'
            ? new Request(url, { cache: 'no-cache' })
            : url,
        ),
      ),
    ),
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    void self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Strictly bypass cross-origin APIs (Supabase Auth/REST/Edge Functions & Cloudflare R2 signed URLs)
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    let navCachePromise = Promise.resolve();
    const responsePromise = fetch(req.url, {
      cache: 'no-cache',
      credentials: 'same-origin',
      redirect: 'follow',
    })
      .then((res) => {
        if (res.redirected) {
          return Response.redirect(res.url, 302);
        }
        if (isCacheableSameOriginResponse(res)) {
          const contentType = (
            res.headers.get('content-type') || ''
          ).toLowerCase();
          const isHtml = contentType.includes('text/html');
          if (isHtml) {
            const navWrites = [putClonedResponse('./index.html', res.clone())];
            if (!url.search && !url.pathname.endsWith('/index.html')) {
              navWrites.push(putClonedResponse(req, res.clone()));
            }
            navCachePromise = Promise.all(navWrites);
          }
        }
        return res;
      })
      .catch(() =>
        matchInAppCache('./index.html')
          .then((cached) => cached || matchInAppCache(req))
          .then(
            (cached) =>
              cached ||
              new Response('Offline — EdgeJournal shell unavailable', {
                status: 503,
                statusText: 'Service Unavailable',
              }),
          ),
      );
    event.respondWith(responsePromise);
    event.waitUntil(
      responsePromise.then(() => navCachePromise).catch(() => undefined),
    );
    return;
  }

  // Stale-while-revalidate for same-origin static assets & hashed chunks
  let assetCachePromise = Promise.resolve();
  const matchedAndNetwork = matchInAppCache(req).then((cached) => {
    const networkPromise = fetch(req)
      .then((res) => {
        if (isCacheableSameOriginResponse(res)) {
          const assetClone = res.clone();
          assetCachePromise = putClonedResponse(req, assetClone);
        }
        return res;
      })
      .catch(
        () =>
          cached ||
          new Response('Offline — asset unavailable', {
            status: 503,
            statusText: 'Service Unavailable',
          }),
      );
    return { cached, networkPromise };
  });

  event.respondWith(
    matchedAndNetwork.then(({ cached, networkPromise }) =>
      cached ? cached : networkPromise,
    ),
  );
  event.waitUntil(
    matchedAndNetwork
      .then(({ networkPromise }) => networkPromise)
      .then(() => assetCachePromise)
      .catch(() => undefined),
  );
});
