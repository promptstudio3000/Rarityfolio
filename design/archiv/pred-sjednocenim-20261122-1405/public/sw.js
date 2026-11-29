const cache = 'pokelandia-shell-14';
const shell = [
  '/',
  '/index.html',
  '/theme.js',
  '/tokens.css',
  '/app.css',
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
  '/catalogue-controls.js',
  '/wishlist.js',
  '/price-view.js',
  '/offline.js',
  '/history.js',
  '/journal.js',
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
            .filter((k) => k.startsWith('pokelandia-shell-') && k !== cache)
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
