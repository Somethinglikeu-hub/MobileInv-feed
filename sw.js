const CACHE_NAME = 'bist-picker-shell-v29';
const APP_SHELL = [
  './',
  './index.html',
  './index.css?v=29',
  './portfolio-costs.js?v=29',
  './app.js?v=29',
  './ui.js?v=29',
  './mine.js?v=29',
  './us.js?v=29',
  './bist.js?v=29',
  './manifest.webmanifest?v=29',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './vendor/pako.min.js?v=29',
  './vendor/sql-wasm.js?v=29',
  './vendor/sql-wasm.wasm?v=29',
  './fonts/barlow-latin-400-normal.woff2',
  './fonts/barlow-latin-500-normal.woff2',
  './fonts/barlow-latin-600-normal.woff2',
  './fonts/barlow-latin-ext-400-normal.woff2',
  './fonts/barlow-latin-ext-500-normal.woff2',
  './fonts/barlow-latin-ext-600-normal.woff2'
];

self.addEventListener('install', (e) => {
  console.log('[Service Worker] Install event');
  e.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      console.log('[Service Worker] Caching app shell assets');
      await cache.addAll(
        APP_SHELL.map(asset => new Request(asset, { cache: 'reload' }))
      );
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  console.log('[Service Worker] Activate event');
  e.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key.startsWith('bist-picker-shell-') && key !== CACHE_NAME) {
            console.log('[Service Worker] Removing old cache:', key);
            return caches.delete(key);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener('message', (e) => {
  if (e.data?.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;

  const url = new URL(e.request.url);

  // Snapshot metadata and database content must always be checked online.
  // The application itself falls back to the last IndexedDB snapshot offline.
  if (url.pathname.endsWith('/live_prices.json') || url.pathname.includes('mobile_snapshot.db.gz') || url.pathname.includes('manifest.json')) {
    e.respondWith(fetch(e.request, { cache: 'no-store' }));
    return;
  }

  // Keep page navigations fresh, but preserve an offline app-shell fallback.
  if (e.request.mode === 'navigate') {
    e.respondWith(
      fetch(e.request)
        .then((response) => {
          if (response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then(cache => cache.put('./index.html', copy));
          }
          return response;
        })
        .catch(async () => (
          await caches.match('./index.html') ||
          await caches.match('./')
        ))
    );
    return;
  }

  // Network first makes installed PWAs receive new code immediately. Successful
  // responses are retained for offline startup, including optional web fonts.
  e.respondWith(
    fetch(e.request)
      .then((response) => {
        if (response && (response.ok || response.type === 'opaque')) {
          const responseToCache = response.clone();
          caches.open(CACHE_NAME).then((cache) => {
            cache.put(e.request, responseToCache);
          });
        }
        return response;
      })
      .catch(() => {
        // Fallback to cache if network request fails (Offline support)
        return caches.match(e.request).then(
          cached => cached || caches.match(e.request, { ignoreSearch: true })
        );
      })
  );
});
