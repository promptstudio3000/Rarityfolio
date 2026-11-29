// Service worker of the one Pokelandia app (scope /). The former /v2/ edition is merged in:
// its modules are listed below and its worker (/v2/sw.js) only retires itself.
const cache = 'pokelandia-shell-25';
const shell = [
  '/',
  '/index.html',
  '/theme.js',
  '/tokens.css',
  '/app.css',
  '/v2.css',
  '/app.js',
  '/ui.js',
  '/views.js',
  '/chart.js',
  '/card-origins.js',
  '/features.js',
  '/identify.js',
  '/account.js',
  '/pack.js',
  '/camera.js',
  '/scan-flow.js',
  '/live-scan.js',
  '/catalogue-controls.js',
  '/wishlist.js',
  '/price-view.js',
  '/cardmarket-pick.js',
  '/offline.js',
  '/history.js',
  '/journal.js',
  '/v2.js',
  '/v2-copies.js',
  '/v2-collect.js',
  '/v2-value.js',
  '/v2-dex.js',
  '/v2-calendar.js',
  '/v2-grading.js',
  '/v2-grading-math.js',
  '/v2-grade-standards.js',
  '/v2-grade-cv.js',
  '/v2-grade-centering.js',
  '/v2-grade-quality.js',
  '/v2-grade-capture.js',
  '/v2-grade-wear.js',
  '/v2-grade-score.js',
  '/v2-grade-template.js',
  '/v2-grade-batch.js',
  '/v2-grade-wizard.js',
  '/v2-grade-value.js',
  '/v2-grade.css',
  '/v2-trade-math.js',
  '/v2-trades.js',
  '/v2-jp.js',
  '/v2-products.js',
  '/v2-profile.js',
  '/assets/fonts/dm-sans.ttf',
  '/assets/offline-catalog.json.gz',
  '/assets/history.json.gz',
  '/assets/icon-192.png',
  '/assets/icon-512.png',
  '/assets/mark.svg',
  '/manifest.webmanifest',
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
          keys
            .filter((k) => (k.startsWith('pokelandia-shell-') || k.startsWith('pokelandia-v2-shell-')) && k !== cache)
            .map((k) => caches.delete(k)),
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
      .catch(() => caches.match(e.request).then((r) => r || Response.error())),
  );
});

// Web Push (calendar reminders, wishlist price drops). Payload: { title, body, url, tag }.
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
      data: { url: d.url || '/' },
    }),
  );
});
// Older notifications point under /v2/; they open the same screen of the app.
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  let target = new URL(e.notification.data?.url || '/', location.origin);
  if (target.origin !== location.origin) target = new URL('/', location.origin);
  if (target.pathname.startsWith('/v2')) target = new URL('/' + target.hash, location.origin);
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const open = list.find((c) => new URL(c.url).origin === location.origin);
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
