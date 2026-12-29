import { e, t, f, icon, action, label, pageHead } from './ui.js';

/** Read-only catalogue search from the cached text list when the server is unreachable. */
export async function offlineCatalogue() {
  const response = await caches.match('/assets/offline-catalog.json.gz');
  if (!response || !globalThis.DecompressionStream) throw new Error('offline_unavailable');
  const stream = response.body.pipeThrough(new DecompressionStream('gzip'));
  const catalogue = await new Response(stream).json();
  const main = document.querySelector('#main');
  main.innerHTML =
    '<div class="notice offline-banner">' +
    icon('offline', 18) +
    '<span>' +
    (navigator.onLine === false
      ? t('Jsi offline. Katalog je k dispozici, sbírku upravíš po připojení.', 'You are offline. The catalogue works; edit your collection once reconnected.')
      : t('Server není dostupný. Katalog funguje, sbírku a ceny uvidíš po připojení.', 'Server unreachable. The catalogue works; your collection and prices return once connected.')) +
    '</span>' +
    action('reconnect', label('refresh', t('Znovu', 'Retry'), 16), 'btn btn-sm btn-secondary') +
    '</div>' +
    pageHead({ title: t('Katalog offline', 'Offline catalogue') }) +
    '<label class="searchbox" style="margin-bottom:12px">' +
    icon('search', 18) +
    '<input class="input" id="offline-query" type="search" autocomplete="off" placeholder="' +
    t('Název, edice nebo číslo', 'Name, set or number') +
    '"></label><p class="result-count" id="offline-count"></p><section class="panel flush list" id="offline-rows"></section>';
  function show() {
    const needle = document.querySelector('#offline-query').value.trim().toLowerCase();
    const rows = catalogue.filter((c) => (c[0] + ' ' + c[1] + ' ' + c[2]).toLowerCase().includes(needle));
    document.querySelector('#offline-count').innerHTML = '<b>' + f(rows.length) + '</b> ' + t('karet', 'cards');
    document.querySelector('#offline-rows').innerHTML = rows
      .slice(0, 60)
      .map(
        (c) =>
          '<div class="row"><span class="row-main"><span class="row-title">' +
          e(c[0]) +
          '</span><span class="row-sub">' +
          e(c[1] + ' · ' + c[2]) +
          '</span></span><span class="row-sub" style="max-width:40%">' +
          e(c[3].join(', ') || t('Čeká na ověření', 'Awaiting review')) +
          '</span></div>',
      )
      .join('');
  }
  document.querySelector('#offline-query').addEventListener('input', show);
  main.setAttribute('aria-busy', 'false');
  show();
}
