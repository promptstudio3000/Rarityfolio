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
  // The embedded app bundle does not serve the public help and legal pages.
  document.addEventListener('click', function (event) {
    var a = event.target.closest && event.target.closest('a[href]');
    var path = a && a.getAttribute('href');
    if (/^\/(support|privacy|terms)\/?$/.test(path)) a.href = BASE + path;
  }, true);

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

  // Exports and authenticated videos use native disk-backed downloads and the app session.
  function openPrivate(path, video, control) {
    if (control.dataset.rfBusy) return;
    control.dataset.rfBusy = '1';
    control.setAttribute('aria-busy', 'true');
    var plugin = window.Capacitor?.Plugins?.CollectorFiles;
    var request = plugin ? plugin.open({ path: path, video: video }) : Promise.reject(Error('native_download'));
    request.catch(function () {
      window.dispatchEvent(new CustomEvent('rf-download-failed'));
    }).finally(function () {
      delete control.dataset.rfBusy;
      control.removeAttribute('aria-busy');
    });
  }
  document.addEventListener('click', function (ev) {
    var link = ev.target.closest?.('a[download],button[data-rf-video]');
    if (!link) return;
    var path = link.dataset.rfVideo || link.getAttribute('href');
    if (!path || path.indexOf('/api/') !== 0) return;
    ev.preventDefault();
    openPrivate(path, !!link.dataset.rfVideo, link);
  });
  function fixVideo(node) {
    var path = node.getAttribute('src');
    if (!path || path.indexOf('/api/') !== 0) return;
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-secondary';
    button.dataset.rfVideo = path;
    button.textContent = '▶ Video';
    node.replaceWith(button);
  }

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
        if (m.target.tagName === 'VIDEO') fixVideo(m.target);
        continue;
      }
      for (var j = 0; j < m.addedNodes.length; j++) {
        var n = m.addedNodes[j];
        if (n.nodeType !== 1) continue;
        if (n.tagName === 'VIDEO') fixVideo(n);
        else if (n.querySelectorAll) n.querySelectorAll('video[src^="/api/"]').forEach(fixVideo);
        if (n instanceof HTMLImageElement) fix(n);
        else if (n.querySelectorAll) {
          var imgs = n.querySelectorAll('img[src^="/"]');
          for (var k = 0; k < imgs.length; k++) fix(imgs[k]);
        }
      }
    }
  }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ['src'] });

  // A server image that does not load: first the copy saved on the phone (rarityfolio-offline.js),
  // then, like the website (public/app.js), the full image for a missing thumbnail. Only then does
  // the website's own handler get the error and draw a placeholder.
  var cardImages = BASE + '/assets/card-fronts/';
  var tried = new WeakMap();
  window.addEventListener(
    'error',
    function (ev) {
      var img = ev.target;
      if (!(img instanceof HTMLImageElement) || ev.rfPassOn) return;
      var src = img.getAttribute('src') || '';
      if (src.indexOf(cardImages) !== 0) return;
      ev.stopImmediatePropagation();
      var steps = tried.get(img);
      if (!steps || steps.src !== src) tried.set(img, (steps = { src: src, saved: false }));
      var passOn = function () {
        var again = new Event('error');
        again.rfPassOn = true;
        img.dispatchEvent(again);
      };
      (steps.saved || !window.RarityfolioNative.savedImage ? Promise.resolve(null) : window.RarityfolioNative.savedImage(src))
        .catch(function () {
          return null;
        })
        .then(function (blobUrl) {
          steps.saved = true;
          if (blobUrl) return setSrc.call(img, blobUrl);
          if (/\.thumb\.webp$/.test(src)) {
            var full = src.replace(/\.thumb\.webp$/, '.webp');
            tried.set(img, { src: full, saved: false });
            return setSrc.call(img, full);
          }
          passOn();
        });
    },
    true,
  );

  document.documentElement.classList.add('is-native-app');
})();
