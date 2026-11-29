// Service worker of the V2 edition (scope /v2/). It owns only pokelandia-v2-* caches,
// so the V1 worker's cache (pokelandia-shell-*) survives side by side.
const cache = 'pokelandia-v2-shell-16';
const prefix = 'pokelandia-v2-shell-';
// Every module of V1 is served under /v2/ too (files missing in public-v2 fall back to public).
// scripts/check-release.mjs fails when a module of either edition is missing here.
const shell = [
  '/v2/',
  '/v2/index.html',
  '/v2/theme.js',
  '/v2/tokens.css',
  '/v2/app.css',
  '/v2/v2.css',
  '/v2/app.js',
  '/v2/v2.js',
  '/v2/v2-copies.js',
  '/v2/v2-collect.js',
  '/v2/v2-value.js',
  '/v2/v2-dex.js',
  '/v2/v2-calendar.js',
  '/v2/v2-grading.js',
  '/v2/v2-grading-math.js',
  '/v2/v2-trade-math.js',
  '/v2/v2-trades.js',
  '/v2/v2-jp.js',
  '/v2/v2-products.js',
  '/v2/ui.js',
  '/v2/views.js',
  '/v2/chart.js',
  '/v2/card-origins.js',
  '/v2/features.js',
  '/v2/identify.js',
  '/v2/account.js',
  '/v2/pack.js',
  '/v2/camera.js',
  '/v2/scan-flow.js',
  '/v2/catalogue-controls.js',
  '/v2/wishlist.js',
  '/v2/price-view.js',
  '/v2/offline.js',
  '/v2/history.js',
  '/v2/journal.js',
  '/v2/manifest.webmanifest',
  '/assets/fonts/dm-sans.ttf',
  '/assets/offline-catalog.json.gz',
  '/assets/history.json.gz',
  '/assets/icon-192.png',
  '/assets/icon-512.png',
  '/assets/mark.svg',
];
self.addEventListener('install', (e) =>
  e.waitUntil(
    caches
      .open(cache)
      .then((c) => c.addAll(shell))
      .then(() => self.skipWaiting()),
  ),
);
self.addEventListener('activate', (e) =>
  e.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k.startsWith(prefix) && k !== cache).map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  ),
);
// Network first: fresh code when online, cached shell and catalogue when offline.
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (
    e.request.method !== 'GET' ||
    u.origin !== location.origin ||
    (!shell.includes(u.pathname) && !u.pathname.startsWith('/assets/'))
  )
    return;
  if (u.pathname.startsWith('/assets/ocr/')) return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) {
          const copy = res.clone();
          e.waitUntil(caches.open(cache).then((c) => c.put(e.request, copy)));
        }
        return res;
      })
      // caches.match searches every cache of the origin, including card art cached by V1.
      .catch(() => caches.match(e.request).then((r) => r || Response.error())),
  );
});

// P5 · Web Push. Payload: { title, body, url (under /v2/), tag }.
self.addEventListener('push', (e) => {
  let d = {};
  try {
    d = e.data ? e.data.json() : {};
  } catch {
    d = { body: e.data ? e.data.text() : '' };
  }
  e.waitUntil(
    self.registration.showNotification(d.title || 'Pokelandia', {
      body: d.body || '',
      icon: '/assets/icon-192.png',
      tag: d.tag || undefined,
      data: { url: d.url || '/v2/' },
    }),
  );
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  let target = new URL(e.notification.data?.url || '/v2/', location.origin);
  if (target.origin !== location.origin || !target.pathname.startsWith('/v2/')) target = new URL('/v2/', location.origin);
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const open = list.find((c) => new URL(c.url).pathname.startsWith('/v2/'));
      if (!open) return self.clients.openWindow(target.href);
      return open.focus().then((c) => (c || open).navigate?.(target.href).catch(() => null));
    }),
  );
});
// The browser rotated the subscription: subscribe again and move topics to the new endpoint.
self.addEventListener('pushsubscriptionchange', (e) => {
  const old = e.oldSubscription;
  e.waitUntil(
    (async () => {
      const key = old?.options?.applicationServerKey;
      const sub = e.newSubscription || (key && (await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })));
      if (!sub) return;
      await fetch('/api/v2/push-subscribe', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...sub.toJSON(), renew: old?.endpoint }),
      });
    })().catch(() => {}),
  );
});
