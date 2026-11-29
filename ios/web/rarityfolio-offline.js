/*
 * Rarityfolio in the iOS app: the collection keeps working offline.
 * Loaded after rarityfolio-native.js, before the app (ios/scripts/build-web.mjs).
 *
 * - Every successful read of the API (GET /api/..., plus POST /api/start that opens the session)
 *   is saved on the phone (IndexedDB). Without a connection, or when the server does not answer
 *   in time, the saved copy is served and a banner says since when it is.
 * - Market, trades and live services (scanner, AI, eBay, PSA, push) are never served from the
 *   phone: they always need the server.
 * - Screens used recently are refreshed in the background after each start, so the saved copy
 *   stays current even for screens not opened today.
 * - Card images that were shown are saved too, and used when the server cannot be reached.
 * - Changes to the collection need a connection for now (offline edits come in a later step).
 * - Signing in, out or as someone else wipes the saved data.
 */
(function () {
  'use strict';
  var N = window.RarityfolioNative;
  if (!N || !window.indexedDB) return;

  var ONLINE_ONLY =
    /^(v2\/trade|v2\/trades|v2\/ebay|v2\/psa|v2\/push|v2\/grade-ai|v2\/near|v2\/import|v2\/search|lots?\b|listing|watch|settle|scan|identify|advisor|refresh-prices|recovery-code|reset-password)/;
  var SESSION_CHANGE = /^(login|register|logout|reset-password)$/;
  var MAX_RESPONSES = 600;
  var MAX_IMAGES = 4000;
  var REFRESH_RECENT = 40;
  var SLOW_MS = 6000;

  /* ---------- IndexedDB ---------- */
  var dbp = null;
  function db() {
    if (!dbp)
      dbp = new Promise(function (ok, fail) {
        var r = indexedDB.open('rarityfolio-offline', 1);
        r.onupgradeneeded = function () {
          var d = r.result;
          d.createObjectStore('responses', { keyPath: 'key' }).createIndex('used', 'used');
          d.createObjectStore('images', { keyPath: 'url' }).createIndex('used', 'used');
        };
        r.onsuccess = function () {
          ok(r.result);
        };
        r.onerror = function () {
          fail(r.error);
        };
      });
    return dbp;
  }
  function tx(store, mode, work) {
    return db().then(function (d) {
      return new Promise(function (ok, fail) {
        var t = d.transaction(store, mode);
        var out = work(t.objectStore(store));
        t.oncomplete = function () {
          ok(out && 'result' in out ? out.result : undefined);
        };
        t.onerror = t.onabort = function () {
          fail(t.error);
        };
      });
    });
  }
  var get = function (store, key) {
    return tx(store, 'readonly', function (s) {
      return s.get(key);
    }).catch(function () {
      return undefined;
    });
  };
  var put = function (store, value) {
    return tx(store, 'readwrite', function (s) {
      s.put(value);
    }).catch(function () {});
  };
  function trim(store, max) {
    return tx(store, 'readwrite', function (s) {
      var count = s.count();
      count.onsuccess = function () {
        var extra = count.result - max;
        if (extra <= 0) return;
        s.index('used').openCursor().onsuccess = function (ev) {
          var c = ev.target.result;
          if (!c || extra-- <= 0) return;
          c.delete();
          c.continue();
        };
      };
    }).catch(function () {});
  }
  function clearResponses() {
    return tx('responses', 'readwrite', function (s) {
      s.clear();
    }).catch(function () {});
  }

  /* ---------- Banner ---------- */
  var cs = function () {
    try {
      return (localStorage.getItem('pokelandia-lang') || 'en') !== 'en';
    } catch (err) {
      return false;
    }
  };
  var banner = null;
  function showOffline(savedAt) {
    if (!document.body) return;
    if (!banner) {
      banner = document.createElement('div');
      banner.className = 'rf-offline';
      banner.setAttribute('role', 'status');
      var css = document.createElement('style');
      css.textContent =
        '.rf-offline{position:fixed;left:50%;transform:translateX(-50%);top:calc(env(safe-area-inset-top,0px) + 6px);z-index:2147483000;' +
        'background:#2a2340;color:#f1e9ff;font:600 12px/1.2 system-ui,sans-serif;padding:6px 12px;border-radius:999px;' +
        'box-shadow:0 2px 10px rgba(0,0,0,.25);pointer-events:none;max-width:calc(100% - 32px);text-align:center}';
      document.head.appendChild(css);
      document.body.appendChild(banner);
    }
    var when = new Date(savedAt);
    var time = when.toLocaleString(cs() ? 'cs-CZ' : 'en-GB', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
    banner.textContent = cs() ? 'Offline · uložená sbírka z ' + time : 'Offline · saved collection from ' + time;
    banner.hidden = false;
  }
  function showOnline() {
    if (banner) banner.hidden = true;
  }

  /* ---------- API reads and writes ---------- */
  function apiPath(input) {
    var url = typeof input === 'string' ? input : input instanceof URL ? input.href : input instanceof Request ? input.url : '';
    if (url.indexOf(location.origin + '/') === 0) url = url.slice(location.origin.length);
    if (url.indexOf(N.base + '/') === 0) url = url.slice(N.base.length);
    return url.indexOf('/api/') === 0 ? url.slice(5) : null;
  }
  function headerOf(init, name) {
    var h = init && init.headers;
    if (!h) return null;
    if (h instanceof Headers) return h.get(name);
    for (var k in h) if (k.toLowerCase() === name.toLowerCase()) return h[k];
    return null;
  }
  function fromSaved(entry) {
    showOffline(entry.saved);
    put('responses', Object.assign({}, entry, { used: Date.now() }));
    return new Response(entry.body, {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'X-Rarityfolio-Offline': String(entry.saved) },
    });
  }
  function offlineError() {
    return new Response(JSON.stringify({ error: 'offline' }), { status: 503, headers: { 'Content-Type': 'application/json' } });
  }
  function save(key, res) {
    return res
      .clone()
      .text()
      .then(function (body) {
        var now = Date.now();
        return put('responses', { key: key, body: body, saved: now, used: now });
      })
      .then(function () {
        return trim('responses', MAX_RESPONSES);
      });
  }

  var upstream = window.fetch;
  var refreshed = Object.create(null);
  window.fetch = function (input, init) {
    var path = apiPath(input);
    if (path === null) return upstream(input, init);
    var method = ((init && init.method) || (input instanceof Request ? input.method : 'GET')).toUpperCase();
    var name = path.split('?')[0];
    var readable = method === 'GET' || (method === 'POST' && name === 'start');
    if (!readable) {
      if (navigator.onLine === false) return Promise.resolve(offlineError());
      return upstream(input, init).then(
        function (res) {
          if (res.ok && SESSION_CHANGE.test(name)) clearResponses();
          return res;
        },
        function () {
          return offlineError();
        },
      );
    }
    if (ONLINE_ONLY.test(name)) return upstream(input, init);
    var key = (headerOf(init, 'X-Pokelandia-Jp') === '1' ? 'jp:' : '') + (name === 'start' ? 'start' : path);
    refreshed[key] = true;
    return get('responses', key).then(function (saved) {
      var network = upstream(input, init).then(function (res) {
        if (res.ok) {
          showOnline();
          save(key, res);
          if (name === 'start') setTimeout(refreshRecent, 4000);
        }
        return res;
      });
      if (!saved) return network;
      if (navigator.onLine === false) {
        network.catch(function () {});
        return fromSaved(saved);
      }
      return new Promise(function (ok) {
        var done = false;
        var slow = setTimeout(function () {
          done = true;
          ok(fromSaved(saved));
        }, SLOW_MS);
        network.then(
          function (res) {
            if (done) return;
            done = true;
            clearTimeout(slow);
            ok(res.status >= 502 && res.status <= 504 ? fromSaved(saved) : res);
          },
          function () {
            if (done) return;
            done = true;
            clearTimeout(slow);
            ok(fromSaved(saved));
          },
        );
      });
    });
  };

  /** Keeps the saved copy of recently used screens current (in the background, one at a time). */
  function refreshRecent() {
    tx('responses', 'readonly', function (s) {
      return s.getAll();
    })
      .then(function (all) {
        var keys = (all || [])
          .filter(function (r) {
            return r.key !== 'start' && !refreshed[r.key];
          })
          .sort(function (a, b) {
            return b.used - a.used;
          })
          .slice(0, REFRESH_RECENT)
          .map(function (r) {
            return r.key;
          });
        var next = function () {
          var key = keys.shift();
          if (!key || navigator.onLine === false) return;
          refreshed[key] = true;
          var jp = key.indexOf('jp:') === 0;
          var path = jp ? key.slice(3) : key;
          upstream('/api/' + path, { headers: jp ? { 'X-Pokelandia-Jp': '1' } : {}, cache: 'no-store' })
            .then(function (res) {
              return res.ok ? save(key, res) : null;
            })
            .catch(function () {})
            .then(function () {
              setTimeout(next, 300);
            });
        };
        next();
      })
      .catch(function () {});
  }

  /* ---------- Card images ---------- */
  var cardImages = N.base + '/assets/card-fronts/';
  var queue = [];
  var running = 0;
  function pump() {
    while (running < 2 && queue.length) {
      var url = queue.shift();
      running++;
      upstream(url)
        .then(function (res) {
          return res.ok ? res.blob() : null;
        })
        .then(
          function (url) {
            return function (blob) {
              if (blob && blob.size) {
                var now = Date.now();
                return put('images', { url: url, blob: blob, used: now }).then(function () {
                  return trim('images', MAX_IMAGES);
                });
              }
            };
          }(url),
        )
        .catch(function () {})
        .then(function () {
          running--;
          pump();
        });
    }
  }
  var seen = Object.create(null);
  /** An image from the server was shown: keep a copy on the phone (once per run). */
  document.addEventListener(
    'load',
    function (ev) {
      var img = ev.target;
      if (!(img instanceof HTMLImageElement)) return;
      var src = img.currentSrc || img.src;
      if (src.indexOf(cardImages) !== 0 || seen[src]) return;
      seen[src] = true;
      get('images', src).then(function (have) {
        if (have) put('images', { url: src, blob: have.blob, used: Date.now() });
        else if (queue.length < 200) {
          queue.push(src);
          pump();
        }
      });
    },
    true,
  );
  /** For rarityfolio-native.js: a blob URL of the saved image (or of its full-size twin), or null. */
  N.savedImage = function (url) {
    var full = url.replace(/\.thumb\.webp$/, '.webp');
    var thumb = /\.thumb\.webp$/.test(url) ? url : url.replace(/\.webp$/, '.thumb.webp');
    return get('images', url)
      .then(function (hit) {
        return hit || (full !== url ? get('images', full) : get('images', thumb));
      })
      .then(function (hit) {
        return hit ? URL.createObjectURL(hit.blob) : null;
      });
  };
})();
