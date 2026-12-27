/* ManiPOS service worker — offline shell & Android push alerts for POS terminals. */
const VERSION = 'manipos-v17';
const SHELL_CACHE = `${VERSION}-shell`;
const ASSET_CACHE = `${VERSION}-assets`;

// The worker is deployed at the root of production and under /staging/ for
// staging. registration.scope is therefore '/' or '/staging/' respectively,
// which keeps each environment's cache and offline shell separate.
const BASE = self.registration.scope;
const BASE_PATHNAME = new URL(BASE).pathname;
const OFFLINE_URL = `${BASE}offline.html`;
const ASSET_PREFIX = `${BASE_PATHNAME.endsWith('/') ? BASE_PATHNAME : `${BASE_PATHNAME}/`}assets/`;
const MAX_ASSET_CACHE_ENTRIES = 80;

const SHELL_ASSETS = [
  OFFLINE_URL,
  `${BASE}manifest.webmanifest`,
  `${BASE}favicon.png`,
  `${BASE}favicon.ico`,
  `${BASE}manipos_logo.png`,
  `${BASE}manipos_african_hero.png`,
];

async function precacheAppBundle() {
  const cache = await caches.open(SHELL_CACHE);
  // Cache the core shell assets (best-effort so one missing icon cannot break install).
  await Promise.all(SHELL_ASSETS.map((url) => cache.add(url).catch(() => {})));
  // Cache the current index document at both "/" and "/index.html" so any
  // offline navigation can boot the SPA.
  await cache.add(`${BASE}index.html`).catch(() => {});
  await fetch(BASE, { cache: 'no-store' })
    .then((res) => (res && res.ok ? cache.put(BASE, res.clone()) : null))
    .catch(() => {});

  // Precache every built asset (including lazy route chunks + Web POS) from
  // the build manifest, so the POS works offline after the first online load.
  try {
    const manifestRes = await fetch(`${BASE}sw-manifest.json`, { cache: 'no-store' });
    if (manifestRes.ok) {
      const manifest = await manifestRes.json();
      const files = Array.isArray(manifest?.files) ? manifest.files : [];
      await Promise.all(
        files.map((file) => {
          const url = `${BASE}${String(file).replace(/^\.?\//, '')}`;
          return cache.add(url).catch(() => {});
        })
      );
    }
  } catch (_) {
    // Manifest missing (e.g. older build) — runtime caching still applies.
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(precacheAppBundle().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => !key.startsWith(VERSION)).map((key) => caches.delete(key)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Never intercept Supabase, payment or third-party API traffic.
  if (url.origin !== self.location.origin) return;

  // Navigations: always bypass HTTP cache when online so updated HTML and
  // hashed chunk references take effect immediately after a deploy.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request, { cache: 'no-store' })
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(SHELL_CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match(request);
          return (
            cached ||
            (await caches.match(BASE)) ||
            (await caches.match(`${BASE}index.html`)) ||
            (await caches.match(OFFLINE_URL))
          );
        })
    );
    return;
  }

  // Static assets: stale-while-revalidate with bounded cache size.
  if (url.pathname.startsWith(ASSET_PREFIX) || /\.(js|css|png|jpg|jpeg|svg|webp|woff2?)$/.test(url.pathname)) {
    event.respondWith(
      caches.open(ASSET_CACHE).then(async (cache) => {
        const cached = await cache.match(request);
        const networkPromise = fetch(request)
          .then(async (res) => {
            if (res && res.ok) {
              await cache.put(request, res.clone());
              const keys = await cache.keys();
              if (keys.length > MAX_ASSET_CACHE_ENTRIES) {
                const excess = keys.slice(0, keys.length - MAX_ASSET_CACHE_ENTRIES);
                await Promise.all(excess.map((oldReq) => cache.delete(oldReq)));
              }
              return res;
            }
            // A cached index.html can reference a hashed chunk that is no
            // longer on the server after a deploy. Serve the last good copy
            // instead of surfacing a 404 to the POS terminal.
            if (cached) return cached;
            return res;
          })
          .catch(() => cached);
        return cached || networkPromise;
      })
    );
  }
});

// Web Push (installed ManiEats PWA customers + broadcasts).
self.addEventListener('push', (event) => {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; } catch (_) { payload = {}; }
  const title = payload.title || 'ManiEats';
  event.waitUntil(
    self.registration.showNotification(title, {
      body: payload.body || '',
      icon: `${BASE}manieats-icon-192.png`,
      badge: `${BASE}manieats-icon-192.png`,
      tag: payload.tag || 'manieats-notification',
      data: { url: payload.url || `${BASE}?page=restaurants` },
    })
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }
  if (event.data && event.data.type === 'SHOW_ORDER_NOTIFICATION' && event.data.title) {
    event.waitUntil(
      self.registration.showNotification(event.data.title, event.data.options || {})
    );
  }
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || BASE;
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url && client.url.startsWith(self.location.origin) && 'focus' in client) {
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
