const CACHE = '__RB_CACHE__';
// Precache only the tiny critical shell; lazy chunks & worker Wasm cache on first use.
const CRITICAL = ['./', './index.html', '__RB_MAIN_URL__', '__RB_PHYS_URL__'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(CRITICAL)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (
    url.pathname.endsWith('/health') ||
    url.pathname.endsWith('/mtproto') ||
    url.pathname.endsWith('/sw.js') ||
    url.pathname.endsWith('/privacy')
  ) {
    return;
  }

  // Immutable content-hashed chunks & `?v=` stamped assets: strict cache-first (0ms repeat load).
  const isImmutable = url.pathname.includes('/chunk-') || url.searchParams.has('v');
  if (isImmutable) {
    e.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((resp) => {
          if (resp.ok) {
            const copy = resp.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return resp;
        });
      })
    );
    return;
  }

  // HTML / manifest / icons: stale-while-revalidate for instant shell + fresh updates.
  e.respondWith(
    caches.match(req).then((cached) => {
      const fresh = fetch(req)
        .then((resp) => {
          if (resp.ok) {
            const copy = resp.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return resp;
        })
        .catch(() => cached);
      return cached || fresh;
    })
  );
});
