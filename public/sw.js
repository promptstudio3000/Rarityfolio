// Service worker of the one Rarityfolio app (scope /). The former /v2/ edition is merged in:
// its modules are listed below and its worker (/v2/sw.js) only retires itself.
const cache = 'pokelandia-shell-158';
// Detector model + ONNX runtime (20 MB, cache-first, never revalidated): RAISE THIS NUMBER whenever a
// file in /assets/scan/ changes, otherwise returning visitors keep the old one for ever.
const scanCache = 'pokelandia-scan-v3';
const NETWORK_FIRST = new Set(['/', '/index.html', '/app.js']);
const shell = [
  '/',
  '/index.html',
  '/theme.js',
  '/tokens.css',
  '/app.css',
  '/v2.css',
  '/scan-glass.css',
  '/app.js',
  '/ui.js',
  '/collections.js',
  '/collections-palettes.js',
  '/collections.css',
  '/collections-skins.js',
  '/fab-skins.js',
  '/rf-mark.js',
  '/skins.css',
  '/collections-views.js',
  '/art-views.js',
  '/art-near.js',
  '/film-views.js',
  '/collections-photos.js',
  '/barcode.js',
  '/barcode-scan.js',
  '/label-parse.js',
  '/forum.js',
  '/showcase.js',
  '/messages.js',
  '/move.js',
  '/label-scan.js',
  '/capture-3d.js',
  '/item-capture-wizard.js',
  '/view-sig.js',
  '/photo-cutout.js',
  '/capture-pieces.js',
  '/lab-mask-gl.js',
  '/lab-mask-view.js',
  '/lab-mask-worker.js',
  '/music-release.js',
  '/views.js',
  '/chart.js',
  '/card-origins.js',
  '/features.js',
  '/identify.js',
  '/account.js',
  '/pack.js',
  '/camera.js',
  '/scan-detect.js',
  '/scan-worker.js',
  '/scan-flow.js',
  '/ocr-worker.js',
  '/live-scan.js',
  '/lot-scan.js',
  '/lot-view.js',
  '/binder-scan.js',
  '/binder-read.js',
  '/card-pages.js',
  '/catalogue-controls.js',
  '/picker.js',
  '/tile-menu.js',
  '/game-filters.js',
  '/wishlist.js',
  '/price-view.js',
  '/cardmarket-pick.js',
  '/mtg-detail.js',
  '/ygo-detail.js',
  '/op-detail.js',
  '/offline.js',
  '/history.js',
  '/history-dex.js',
  '/journal.js',
  '/v2.js',
  '/v2-copies.js',
  '/v2-collect.js',
  '/start-view.js',
  '/tcg-pages.js',
  '/v2-value.js',
  '/v2-dex.js',
  '/v2-calendar.js',
  '/offers.js',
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
  '/v2-grade-identify.js',
  '/v2-grade-overlay.js',
  '/v2-grade-video.js',
  '/v2-grade-card.js',
  '/v2-grade.css',
  '/v2-trade-math.js',
  '/v2-trades.js',
  '/v2-geo.js',
  '/v2-jp.js',
  '/v2-products.js',
  '/v2-profile.js',
  '/v2-safety.js',
  '/assets/fonts/dm-sans.woff2',
  '/assets/offline-catalog.json.gz',
  '/assets/history.json.gz',
  '/assets/pokedex-151.json',
  '/assets/icon-192.png',
  '/assets/icon-512.png',
  '/assets/mark.svg',
  '/manifest.webmanifest',
];
// Install the scanner when its route first requests it. A scanner update or a failed
// optional download must not hold up the offline login shell.
const scanOnDemand = new Set([
  '/barcode-scan.js', '/camera.js', '/label-scan.js', '/lab-mask-gl.js', '/lab-mask-view.js', '/lab-mask-worker.js',
  '/live-scan.js', '/lot-scan.js', '/ocr-worker.js', '/pack.js', '/scan-detect.js', '/scan-flow.js', '/scan-worker.js',
]);
self.addEventListener('install', (e) =>
  e.waitUntil(
    caches
      .open(cache)
      .then((c) => c.addAll(shell.filter((path) => !scanOnDemand.has(path)))),
  ),
);
self.addEventListener('activate', (e) =>
  e.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => ((k.startsWith('pokelandia-shell-') || k.startsWith('pokelandia-v2-shell-')) && k !== cache) || (k.startsWith('pokelandia-scan-') && k !== scanCache))
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  ),
);
// Fast mobile boot:
// - /assets/scan/ (ONNX detector + WASM runtime): Cache-First in a persistent cache (downloaded once on demand).
// - App shell: Stale-While-Revalidate (instant paint from cache + zero-byte 304/ETag refresh in background).
// - Other /assets/ (card fronts, icons): Cache-First with background refresh on miss.
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (
    e.request.method !== 'GET' ||
    u.origin !== location.origin ||
    (!shell.includes(u.pathname) && !u.pathname.startsWith('/assets/') && !u.pathname.startsWith('/i18n/'))
  )
    return;
  if (u.pathname.startsWith('/assets/ocr/')) return;
  if (u.pathname.startsWith('/assets/scan/')) {
    e.respondWith(
      caches.open(scanCache).then((c) =>
        c.match(e.request).then(
          (hit) =>
            hit ||
            fetch(e.request).then((res) => {
              if (res.ok) c.put(e.request, res.clone());
              return res;
            }),
        ),
      ),
    );
    return;
  }
  // Dictionaries of other languages (/i18n/<lang>.json) are not precached: only the chosen one is
  // fetched, then kept like a shell file.
  if (shell.includes(u.pathname) || u.pathname.startsWith('/i18n/')) {
    // Entry shell files use Network-First so new deployments appear immediately on mobile PWAs,
    // while falling back cleanly to cache when offline.
    if (NETWORK_FIRST.has(u.pathname)) {
      e.respondWith(
        fetch(e.request)
          .then((res) => {
            if (res.ok) {
              const copy = res.clone();
              e.waitUntil(caches.open(cache).then((c) => c.put(e.request, copy)));
            }
            if (res.status >= 500) return caches.open(cache).then(async c => (await c.match(e.request)) || res);
            return res;
          })
          .catch(() => caches.open(cache).then((c) => c.match(e.request)).then((r) => r || Response.error())),
      );
      return;
    }
    e.respondWith(
      caches.open(cache).then((c) =>
        c.match(e.request).then((hit) => {
          const fresh = fetch(e.request)
            .then((res) => {
              if (res.ok) c.put(e.request, res.clone());
              return res;
            })
            .catch(() => hit || Response.error());
          if (hit) {
            e.waitUntil(fresh);
            return hit;
          }
          return fresh;
        }),
      ),
    );
    return;
  }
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
    self.registration.showNotification(d.title || 'Rarityfolio', {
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
