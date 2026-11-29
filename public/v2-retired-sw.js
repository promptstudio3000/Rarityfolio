// Served as /v2/sw.js. The former /v2/ edition is merged into the app at /, so this worker
// replaces the old one in browsers that still have it: it deletes the old caches and sends
// open /v2/ windows to the same screen at /. It has no fetch handler (the server redirects
// /v2/* to /). While the browser still holds a push subscription made under /v2/, the worker
// keeps showing those notifications until the app (adoptPush in v2-calendar.js) moves the
// subscription to its own worker and unregisters this one.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) =>
  e.waitUntil(
    (async () => {
      for (const k of await caches.keys()) if (k.startsWith('pokelandia-v2-shell-')) await caches.delete(k);
      const sub = await self.registration.pushManager.getSubscription().catch(() => null);
      await self.clients.claim();
      for (const c of await self.clients.matchAll({ type: 'window' }))
        if (new URL(c.url).pathname.startsWith('/v2')) await c.navigate('/' + new URL(c.url).hash).catch(() => null);
      if (!sub) await self.registration.unregister();
    })(),
  ),
);
const at = (url) => {
  const u = new URL(url || '/', location.origin);
  return u.origin === location.origin ? new URL('/' + u.hash, location.origin).href : location.origin + '/';
};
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
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.openWindow(at(e.notification.data?.url)));
});
