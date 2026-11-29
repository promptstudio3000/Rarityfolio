/*
 * Rarityfolio in the iOS app (Capacitor). Loaded only in the app build (ios/scripts/build-web.mjs),
 * before every other script, so public/ stays the same code as the website.
 *
 * In the app the UI is served from capacitor://localhost, but data lives on the hosted server
 * (window.RARITYFOLIO_API_BASE). This file:
 *  - sends fetch('/api/...') to the server. Capacitor's native HTTP (CapacitorHttp) carries the
 *    login cookie and is not subject to CORS;
 *  - points card images (/assets/card-fronts/, not bundled) at the server;
 *  - loads images served by /api/ (they need the login cookie) through fetch as blob URLs;
 *  - repeats the website's .thumb.webp -> .webp fallback for server image URLs.
 */
(function () {
  'use strict';
  var BASE = String(window.RARITYFOLIO_API_BASE || '').replace(/\/+$/, '');
  if (!BASE) return;

  var REMOTE = ['/api/', '/assets/card-fronts/', '/lot/'];
  function isRemotePath(path) {
    if (typeof path !== 'string' || path.charAt(0) !== '/' || path.charAt(1) === '/') return false;
    for (var i = 0; i < REMOTE.length; i++) if (path.indexOf(REMOTE[i]) === 0) return true;
    return false;
  }
  /** '/api/x' -> 'https://server/api/x'; anything else unchanged. Also takes capacitor://localhost URLs. */
  function toRemote(url) {
    if (typeof url !== 'string') return url;
    var local = location.origin;
    if (url.indexOf(local + '/') === 0) url = url.slice(local.length);
    return isRemotePath(url) ? BASE + url : url;
  }
  window.RarityfolioNative = { base: BASE, toRemote: toRemote, isRemotePath: isRemotePath };

  /* ---------- fetch ---------- */
  var nativeFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    if (typeof input === 'string') return nativeFetch(toRemote(input), init);
    if (input instanceof URL) return nativeFetch(toRemote(input.href), init);
    if (input instanceof Request) {
      var to = toRemote(input.url);
      if (to !== input.url) return nativeFetch(new Request(to, input), init);
    }
    return nativeFetch(input, init);
  };

  /* ---------- images ---------- */
  var blobs = new WeakMap();
  function loadViaFetch(img, url) {
    img.dataset.rfSrc = url;
    nativeFetch(url, { credentials: 'include' })
      .then(function (res) {
        if (!res.ok) throw new Error('image ' + res.status);
        return res.blob();
      })
      .then(function (blob) {
        if (img.dataset.rfSrc !== url) return; // src changed meanwhile
        var old = blobs.get(img);
        if (old) URL.revokeObjectURL(old);
        var obj = URL.createObjectURL(blob);
        blobs.set(img, obj);
        setSrc.call(img, obj);
      })
      .catch(function () {
        if (img.dataset.rfSrc === url) img.dispatchEvent(new Event('error'));
      });
  }
  function fix(img) {
    var src = img.getAttribute('src');
    if (!src || !isRemotePath(src)) return;
    if (src.indexOf('/api/') === 0) {
      setSrc.call(img, 'data:image/gif;base64,R0lGODlhAQABAAAAACw='); // blank until the blob arrives
      loadViaFetch(img, BASE + src);
    } else setSrc.call(img, BASE + src);
  }

  var desc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  var setSrc = desc.set;
  Object.defineProperty(HTMLImageElement.prototype, 'src', {
    configurable: true,
    enumerable: desc.enumerable,
    get: desc.get,
    set: function (value) {
      setSrc.call(this, value);
      fix(this);
    },
  });

  new MutationObserver(function (list) {
    for (var i = 0; i < list.length; i++) {
      var m = list[i];
      if (m.type === 'attributes') {
        if (m.target instanceof HTMLImageElement) fix(m.target);
        continue;
      }
      for (var j = 0; j < m.addedNodes.length; j++) {
        var n = m.addedNodes[j];
        if (n.nodeType !== 1) continue;
        if (n instanceof HTMLImageElement) fix(n);
        else if (n.querySelectorAll) {
          var imgs = n.querySelectorAll('img[src^="/"]');
          for (var k = 0; k < imgs.length; k++) fix(imgs[k]);
        }
      }
    }
  }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['src'] });

  // The website retries a missing thumbnail with the full image (public/app.js), but only for
  // local paths. Do the same for server URLs before that handler turns it into a placeholder.
  var thumbs = BASE + '/assets/card-fronts/';
  window.addEventListener(
    'error',
    function (ev) {
      var img = ev.target;
      if (!(img instanceof HTMLImageElement)) return;
      var src = img.getAttribute('src') || '';
      if (src.indexOf(thumbs) === 0 && /\.thumb\.webp$/.test(src)) {
        ev.stopImmediatePropagation();
        setSrc.call(img, src.replace(/\.thumb\.webp$/, '.webp'));
      }
    },
    true,
  );

  document.documentElement.classList.add('is-native-app');
})();
