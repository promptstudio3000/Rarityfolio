/*
 * Rarityfolio in the iOS app: the collection keeps working offline.
 * Loaded after rarityfolio-native.js, before the app (ios/scripts/build-web.mjs).
 *
 * - Every successful read of the API (GET /api/..., plus POST /api/start that opens the session)
 *   is saved on the phone (IndexedDB). Without a connection, or when the server does not answer
 *   in time, the saved copy is served and a banner says since when it is.
 * - The banner tells what is wrong (no connection, server out of reach, slow answer). A request the
 *   app itself cancelled is no outage, any answer of the server ends the banner, and while it shows
 *   the server is asked again by itself (screens like the scanner send no saved reads).
 * - Market, trades and live services (scanner, AI, eBay, PSA, push) are never served from the
 *   phone: they always need the server.
 * - Screens used recently are refreshed in the background after each start, so the saved copy
 *   stays current even for screens not opened today.
 * - Card images that were shown are saved too, and used when the server cannot be reached.
 * - Changes to the collection made offline (quantities, copies and their photos, notes) wait in a
 *   queue on the phone, show at once on the saved card, and are sent in order once the server
 *   answers. A change the server refuses is dropped and reported; nothing is sent twice.
 * - Account changes require an empty queue or explicit confirmation before discarding edits.
 */
(function () {
  'use strict';
  var N = window.RarityfolioNative;
  if (!N || !window.indexedDB) return;

  var ONLINE_ONLY =
    /^(v2\/market-hub|v2\/trade|v2\/trades|v2\/ebay|v2\/psa|v2\/push|v2\/grade-ai|v2\/near|v2\/import|v2\/search|lots?\b|listing|watch|settle|scan|identify|advisor|refresh-prices|recovery-code|reset-password|password)/;
  var SESSION_CHANGE = /^(login|register|logout|reset-password|account\/delete)$/;
  var MAX_RESPONSES = 600;
  var MAX_IMAGES = 4000;
  var REFRESH_RECENT = 40;
  var SLOW_MS = 6000;
  var RETRY_MS = 500;

  /* ---------- IndexedDB ---------- */
  var dbp = null;
  function db() {
    if (!dbp)
      dbp = new Promise(function (ok, fail) {
        var r = indexedDB.open('rarityfolio-offline', 4);
        r.onupgradeneeded = function (ev) {
          var d = r.result;
          // Bind existing v3 edits before a new session can replace the cached /start.
          if (ev.oldVersion === 3 && d.objectStoreNames.contains('queue') && d.objectStoreNames.contains('responses')) {
            var read = r.transaction.objectStore('responses').get('start');
            read.onsuccess = function () {
              var account = parse(read.result && read.result.body);
              var owner = account.id;
              if (!owner) return;
              var rows = r.transaction.objectStore('queue').openCursor();
              rows.onsuccess = function () {
                var cursor = rows.result;
                if (!cursor) return;
                if (!cursor.value.owner) cursor.update(Object.assign({}, cursor.value, { owner: owner, ownerHandle: account.handle }));
                cursor.continue();
              };
            };
          }
          // Version 3 keys saved answers by game too (audit N01): copies saved before could hold
          // another game's answer under the same address, so they go; the queue stays.
          if (ev.oldVersion && ev.oldVersion < 3 && d.objectStoreNames.contains('responses')) d.deleteObjectStore('responses');
          if (!d.objectStoreNames.contains('responses'))
            d.createObjectStore('responses', { keyPath: 'key' }).createIndex('used', 'used');
          if (!d.objectStoreNames.contains('images'))
            d.createObjectStore('images', { keyPath: 'url' }).createIndex('used', 'used');
          if (!d.objectStoreNames.contains('queue')) d.createObjectStore('queue', { keyPath: 'seq', autoIncrement: true });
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
  function clearResponses(keepEdits) {
    return Promise.all(
      (keepEdits ? ['responses'] : ['responses', 'queue']).map(function (store) {
        return tx(store, 'readwrite', function (s) {
          s.clear();
        }).catch(function () {});
      }),
    ).then(function () {
      if (!keepEdits) pending = 0;
    });
  }
  var all = function (store) {
    return tx(store, 'readonly', function (s) {
      return s.getAll();
    }).catch(function () {
      return [];
    });
  };
  var del = function (store, key) {
    return tx(store, 'readwrite', function (s) {
      s.delete(key);
    }).catch(function () {});
  };

  /* ---------- Banner ---------- */
  var cs = function () {
    try {
      return localStorage.getItem('pokelandia-lang') === 'cs';
    } catch (err) {
      return false;
    }
  };
  var banner = null;
  var pending = 0;
  var offlineSince = null;
  var why = 'offline'; // offline: the phone has no connection; server: no answer; slow: late answer
  var WHY = {
    offline: ['Offline · uložená data z ', 'Offline · saved data from '],
    server: ['Server nedostupný · uložená data z ', 'Server unreachable · saved data from '],
    slow: ['Pomalé spojení · uložená data z ', 'Slow connection · saved data from '],
  };
  var note = null;
  var noteTimer = null;
  var changes = function (n) {
    return cs()
      ? n + (n === 1 ? ' změna čeká' : n < 5 ? ' změny čekají' : ' změn čeká')
      : n + (n === 1 ? ' change waiting' : ' changes waiting');
  };
  /** A short message in the pill for a few seconds (sync result). */
  function flash(text, ms) {
    note = text;
    clearTimeout(noteTimer);
    noteTimer = setTimeout(function () {
      note = null;
      paint();
    }, ms || 4000);
    paint();
  }
  function paint() {
    var text = note;
    if (!text && offlineSince) {
      var time = new Date(offlineSince).toLocaleString(cs() ? 'cs-CZ' : 'en-GB', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
      text = WHY[why][cs() ? 0 : 1] + time;
      if (pending) text += ' · ' + changes(pending);
    }
    if (!text && pending) text = changes(pending);
    if (!text && !banner) return;
    if (!ensureBanner()) return document.addEventListener('DOMContentLoaded', paint, { once: true });
    banner.textContent = text || '';
    banner.hidden = !text;
  }
  function ensureBanner() {
    if (!banner && document.body) {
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
    return banner;
  }
  function showOffline(savedAt, reason) {
    offlineSince = savedAt;
    why = navigator.onLine === false ? 'offline' : reason;
    paint();
    if (!probeTimer) probeLater(PROBE_MS);
  }
  function showOnline() {
    offlineSince = null;
    clearTimeout(probeTimer);
    probeTimer = null;
    paint();
    if (pending) replay();
  }
  /** Any answer of the server itself, even a refusal, ends the outage (502-504: only the proxy answered). */
  function reached(res) {
    if (offlineSince && !(res.status >= 502 && res.status <= 504)) showOnline();
    return res;
  }

  /* While the banner shows, ask the server again: after 5 s, then less and less often. */
  var PROBE_MS = 5000;
  var PROBE_MAX_MS = 60000;
  var probeTimer = null;
  var probing = false;
  function probeLater(ms) {
    clearTimeout(probeTimer);
    probeTimer = setTimeout(function () {
      probe(ms);
    }, ms);
  }
  function probe(ms) {
    if (!offlineSince || probing) return;
    if (document.hidden || navigator.onLine === false) return probeLater(ms);
    probing = true;
    upstream('/api/health', { cache: 'no-store' })
      .then(reached, function () {})
      .then(function () {
        probing = false;
        if (offlineSince) probeLater(Math.min(ms * 2, PROBE_MAX_MS));
      });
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
  /**
   * The saved copy of an answer is keyed by everything that changes its content besides the
   * address (audit N01): Japanese cards switched on and the active card game. The signed-in
   * account is not part of it because a change of account wipes all saved answers.
   */
  function keyFor(path, init) {
    var game = headerOf(init, 'X-Collector-Game') || '';
    return (headerOf(init, 'X-Pokelandia-Jp') === '1' ? 'jp:' : '') + (game && game !== 'pokemon' ? 'g:' + game + ':' : '') + path;
  }
  /** The address and headers to ask the server again for a saved key. */
  function requestOf(key) {
    var m = /^(jp:)?(?:g:([a-z]+):)?([\s\S]*)$/.exec(key);
    var headers = {};
    if (m[1]) headers['X-Pokelandia-Jp'] = '1';
    if (m[2]) headers['X-Collector-Game'] = m[2];
    return { url: '/api/' + m[3], init: { headers: headers, cache: 'no-store' } };
  }
  function fromSaved(entry, reason) {
    showOffline(entry.saved, reason);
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

  var switching = false;
  var writing = 0;
  var generation = 0;
  function waitForSync() {
    return new Response(JSON.stringify({ error: 'pending_changes' }), { status: 409, headers: { 'Content-Type': 'application/json' } });
  }
  async function changeSession(name, input, init) {
    if (switching || writing) return waitForSync();
    if (navigator.onLine === false) return offlineError();
    switching = true;
    try {
      if (syncing) await syncing;
      // Do not mistake an IndexedDB failure for an empty queue (including during startup).
      var count = await tx('queue', 'readonly', function (s) { return s.count(); }).catch(function () { return null; });
      if (count === null) return waitForSync();
      // If the cookie expired, let the original member sign back in to send their own edits.
      // The server checks the authenticated account id before issuing the new session.
      var keep = false;
      if (count && name === 'login' && init && init.body) {
        var credentials = parse(init.body);
        var rows = await tx('queue', 'readonly', function (s) { return s.getAll(); });
        if (credentials.handle && rows.length && rows[0].owner && rows.every(function (item) {
          return item.owner === rows[0].owner && item.ownerHandle === credentials.handle;
        })) {
          credentials.pendingOwner = rows[0].owner;
          init = Object.assign({}, init, { body: JSON.stringify(credentials) });
          keep = true;
        }
      }
      if (count && !keep && !window.confirm(cs()
        ? 'V zařízení čekají neodeslané změny (' + count + '). Zruš akci a počkej na synchronizaci, pokud je chceš zachovat. Opravdu je chceš zahodit a pokračovat?'
        : 'There are unsent edits on this device (' + count + '). Cancel and wait for sync to keep them. Discard these edits and continue?')) return waitForSync();
      var res = await upstream(input, init);
      if (res.ok) {
        generation++;
        clearTimeout(refreshTimer);
        await clearResponses(keep);
        if (keep) setTimeout(replay, 0);
        paint();
      }
      return res;
    } finally {
      switching = false;
    }
  }

  var upstream = window.fetch;
  var refreshed = Object.create(null);
  window.fetch = function (input, init) {
    var path = apiPath(input);
    if (path === null) return upstream(input, init);
    var method = ((init && init.method) || (input instanceof Request ? input.method : 'GET')).toUpperCase();
    var name = path.split('?')[0];
    var readable = method === 'GET' || (method === 'POST' && name === 'start');
    if (!readable && SESSION_CHANGE.test(name)) return changeSession(name, input, init);
    if (switching) return Promise.resolve(waitForSync());
    var epoch = generation;
    if (!readable) {
      var rule = QUEUE[name];
      var body = init && typeof init.body === 'string' ? init.body : null;
      var jpw = headerOf(init, 'X-Pokelandia-Jp') === '1';
      var gamew = headerOf(init, 'X-Collector-Game') || '';
      var queueIt = function () {
        var owner = init.rarityfolioOwner
          ? Promise.resolve({ id: init.rarityfolioOwner, handle: init.rarityfolioHandle })
          : get('responses', 'start').then(function (saved) { return parse(saved && saved.body); });
        return owner.then(function (user) {
          if (!user.id) throw new Error('offline_owner_changed');
          return enqueue(name, body, jpw, gamew, user);
        }).then(function (answer) {
          if (navigator.onLine !== false && !offlineSince) setTimeout(replay, 1500);
          return new Response(JSON.stringify(answer), {
            status: 200,
            headers: { 'Content-Type': 'application/json', 'X-Rarityfolio-Queued': '1' },
          });
        });
      };
      var canQueue = rule && body !== null;
      // Changes wait behind changes still queued, so the server gets them in order.
      function tracked(request) {
        if (!canQueue) return request;
        writing++;
        return request.finally(function () { writing--; });
      }
      if (canQueue && (pending || navigator.onLine === false)) return tracked(queueIt());
      if (navigator.onLine === false) return Promise.resolve(offlineError());
      return tracked(upstream(input, init).then(
        function (res) {
          reached(res);
          if (res.ok) refreshSoon();
          if (canQueue && res.status >= 502 && res.status <= 504 && rule.safe(parse(body))) return queueIt();
          return res;
        },
        function () {
          // The request may have reached the server: queue it only if sending it again is harmless.
          return canQueue && rule.safe(parse(body)) ? queueIt() : offlineError();
        },
      ));
    }
    if (syncing && name !== 'start') {
      var self = this;
      return syncing.then(function () {
        return window.fetch.call(self, input, init);
      });
    }
    if (ONLINE_ONLY.test(name)) return upstream(input, init).then(reached);
    var key = name === 'start' ? 'start' : keyFor(path, init);
    refreshed[key] = true;
    return get('responses', key).then(function (saved) {
      var cancelled = function (err) {
        return !!(init && init.signal && init.signal.aborted) || (err && err.name === 'AbortError');
      };
      var network = upstream(input, init)
        .catch(function (err) {
          // iOS drops open connections when the app goes to the background: try a read once more.
          if (method !== 'GET' || cancelled(err) || navigator.onLine === false) throw err;
          return new Promise(function (ok) {
            setTimeout(ok, RETRY_MS);
          }).then(function () {
            return upstream(input, init);
          });
        })
        .then(function (res) {
          reached(res);
          if (res.ok && epoch === generation && !switching) {
            showOnline();
            save(key, res);
            if (name === 'start') setTimeout(refreshRecent, 4000);
          }
          return res;
        });
      if (!saved) return network;
      if (navigator.onLine === false) {
        network.catch(function () {});
        return fromSaved(saved, 'offline');
      }
      return new Promise(function (ok, fail) {
        var done = false;
        var slow = setTimeout(function () {
          done = true;
          ok(fromSaved(saved, 'slow'));
        }, SLOW_MS);
        network.then(
          function (res) {
            if (done) return;
            done = true;
            clearTimeout(slow);
            ok(res.status >= 502 && res.status <= 504 ? fromSaved(saved, 'server') : res);
          },
          function (err) {
            if (done) return;
            done = true;
            clearTimeout(slow);
            // The app no longer wants this answer (another screen or search): that is no outage.
            if (cancelled(err)) return fail(err);
            ok(fromSaved(saved, 'server'));
          },
        );
      });
    });
  };

  /* ---------- Offline changes ---------- */
  function parse(body) {
    try {
      return JSON.parse(body) || {};
    } catch (err) {
      return {};
    }
  }
  var cardOf = function (printing) {
    return String(printing || '').split(':')[0];
  };
  /** Changes the saved copies of the screens a change touches, so it shows before it is sent. */
  function patchSaved(match, change) {
    return all('responses').then(function (rows) {
      return Promise.all(
        rows
          .filter(function (r) {
            return match(r.key.replace(/^jp:/, ''));
          })
          .map(function (r) {
            var data;
            try {
              data = JSON.parse(r.body);
            } catch (err) {
              return null;
            }
            if (change(data) === false) return null;
            return put('responses', Object.assign({}, r, { body: JSON.stringify(data) }));
          }),
      );
    });
  }
  var cardScreen = function (card) {
    return function (key) {
      return new RegExp('^card\\?(.*&)?id=' + encodeURIComponent(card).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(&|$)').test(key);
    };
  };
  /** What may wait offline. safe(b): sending it twice does no harm (so it may be queued after an
   *  uncertain failure). apply(b): show it on the saved screens. answer(b): the reply the app gets. */
  var QUEUE = {
    holding: {
      safe: function (b) {
        return !!b.key; // the server ignores a repeated key (ops table)
      },
      apply: function (b) {
        var card = cardOf(b.printing);
        var delta = Number(b.delta) || 0;
        return Promise.all([
          patchSaved(cardScreen(card), function (d) {
            (d.printings || []).forEach(function (p) {
              if (p.id === b.printing) p.qty = Math.max(0, (Number(p.qty) || 0) + delta);
            });
            var list = d.holdings || (d.holdings = []);
            var h = list.filter(function (x) {
              return x.printing_id === b.printing && (!b.album || x.album_id === b.album);
            })[0];
            if (h) h.qty = Math.max(0, (Number(h.qty) || 0) + delta);
            else if (delta > 0) list.push({ printing_id: b.printing, album_id: b.album || null, qty: delta, updated: new Date().toISOString() });
            d.holdings = list.filter(function (x) {
              return x.qty > 0;
            });
          }),
          patchSaved(
            function (key) {
              return new RegExp('^v2/copies\\?(.*&)?card=' + encodeURIComponent(card).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(&|$)').test(key);
            },
            function (d) {
              var list = d.holdings || [];
              var h = list.filter(function (x) {
                return x.printing_id === b.printing && (!b.album || x.album_id === b.album);
              })[0];
              if (!h) return false;
              h.qty = Math.max(0, (Number(h.qty) || 0) + delta);
              if (typeof h.without === 'number') h.without = Math.max(0, h.without + delta);
            },
          ),
          patchSaved(
            function (key) {
              return /^dashboard(\?|$)/.test(key);
            },
            function (d) {
              if (d.totals && typeof d.totals.copies === 'number') d.totals.copies = Math.max(0, d.totals.copies + delta);
              if (d.portfolio && typeof d.portfolio.copies === 'number') d.portfolio.copies = Math.max(0, d.portfolio.copies + delta);
            },
          ),
          patchSaved(
            function (key) {
              return /^cards\?/.test(key);
            },
            function (d) {
              var hit = false;
              (d.rows || []).forEach(function (r) {
                if (r.id === card && typeof r.copies === 'number') {
                  r.copies = Math.max(0, r.copies + delta);
                  hit = true;
                }
              });
              return hit;
            },
          ),
        ]);
      },
    },
    note: {
      safe: function () {
        return true; // the note is replaced, not added
      },
      apply: function (b) {
        return patchSaved(cardScreen(b.card), function (d) {
          d.note = b.note;
        });
      },
    },
    'v2/copy': {
      safe: function (b) {
        return !!b.id && Number(b.id) > 0; // editing an existing copy; adding one is not repeatable
      },
      answer: function (b, temp) {
        return { id: b.id || temp };
      },
    },
    'v2/copy-remove': {
      safe: function () {
        return false;
      },
    },
    'v2/copy-photo': {
      safe: function () {
        return true; // the photo of a copy is replaced
      },
    },
  };
  var tempIds = -1;
  /** Rewrites waiting changes that name the temporary id of a copy to its server id. */
  function relink(temp, id) {
    return tx('queue', 'readwrite', function (s) {
      var r = s.openCursor();
      r.onsuccess = function () {
        var c = r.result;
        if (!c) return;
        var v = c.value;
        var b = parse(v.body);
        if (b && Number(b.id) === Number(temp)) {
          b.id = id;
          v.body = JSON.stringify(b);
          c.update(v);
        }
        c.continue();
      };
    });
  }
  function enqueue(name, body, jp, game, owner) {
    var b = parse(body);
    var rule = QUEUE[name];
    var temp = !b.id && name === 'v2/copy' ? -(Date.now() % 1e9) - tempIds-- : null;
    return tx('queue', 'readwrite', function (s) {
      s.add({ owner: owner.id, ownerHandle: owner.handle, path: name, body: body, jp: jp, game: game || '', temp: temp, at: Date.now() });
    })
      .then(function () {
        pending++;
        paint();
        return rule.apply ? rule.apply(b).catch(function () {}) : null;
      })
      .then(function () {
        return rule.answer ? rule.answer(b, temp) : { ok: true };
      });
  }
  var syncing = null;
  /** Sends the waiting changes in order. Stops (and tries later) while the server cannot be reached. */
  function replay() {
    if (switching) return Promise.resolve();
    if (syncing) return syncing;
    syncing = all('queue')
      .then(function (items) {
        pending = items.length;
        if (!items.length) return;
        items.sort(function (a, b) {
          return a.seq - b.seq;
        });
        var ids = {};
        var sent = 0;
        var failed = [];
        var stop = false;
        var step = function () {
          var item = items.shift();
          if (!item || stop) return;
          var b = parse(item.body);
          if (b.id && Number(b.id) < 0) {
            if (!ids[b.id]) {
              failed.push(item.path);
              return del('queue', item.seq).then(step);
            }
            b.id = ids[b.id];
          }
          var headers = { 'Content-Type': 'application/json' };
          if (!item.owner) {
            flash(cs() ? 'Nelze ověřit účet neodeslaných změn.' : 'Cannot verify the account for pending changes.', 8000);
            return;
          }
          headers['X-Rarityfolio-Owner'] = String(item.owner);
          if (item.jp) headers['X-Pokelandia-Jp'] = '1';
          if (item.game) headers['X-Collector-Game'] = item.game;
          return upstream('/api/' + item.path, { method: 'POST', headers: headers, body: JSON.stringify(b), cache: 'no-store' }).then(
            function (res) {
              // Not available now (server error, limit, timeout, signed out): stop and try again
              // later instead of dropping the change (audit N02).
              if (res.status === 409)
                flash(cs() ? 'Konflikt při synchronizaci. Změny zůstávají v telefonu.' : 'Sync conflict. Changes remain on this device.', 8000);
              if (res.status >= 500 || res.status === 401 || res.status === 409 || res.status === 408 || res.status === 429) {
                stop = true;
                return;
              }
              return res
                .json()
                .catch(function () {
                  return {};
                })
                .then(function (json) {
                  if (res.status === 413 && json.error === 'storage_full') {
                    // A queued photo is often the only remaining copy. Preserve it until space is freed.
                    stop = true;
                    flash(cs() ? 'Úložiště je plné. Uvolni místo, příloha čeká v telefonu.' : 'Storage full. Free up space to sync this attachment.', 8000);
                    return;
                  }
                  if (res.ok) {
                    sent++;
                    if (item.temp && json && json.id) {
                      ids[item.temp] = json.id;
                      // The server id goes into the waiting changes on the phone before this one
                      // leaves the queue, so a photo still waiting finds its copy after a restart.
                      return relink(item.temp, json.id).then(function () {
                        return del('queue', item.seq);
                      });
                    }
                  } else failed.push(item.path + ' (' + ((json && json.error) || res.status) + ')');
                  return del('queue', item.seq);
                })
                .then(function () {
                  pending = Math.max(0, pending - 1);
                  paint();
                  return step();
                });
            },
            function () {
              stop = true;
            },
          );
        };
        return Promise.resolve(step()).then(function () {
          if (sent) refreshSoon();
          if (failed.length)
            flash(
              (cs() ? 'Nepodařilo se uložit: ' : 'Could not save: ') + failed.join(', '),
              8000,
            );
          else if (sent) flash(cs() ? 'Změny odeslány (' + sent + ')' : 'Changes sent (' + sent + ')', 3000);
        });
      })
      .catch(function () {})
      .then(function () {
        syncing = null;
      });
    return syncing;
  }
  window.addEventListener('online', function () {
    replay();
    probe(PROBE_MS);
  });
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) probe(PROBE_MS);
    if (!document.hidden && pending && navigator.onLine !== false) replay();
  });
  setInterval(function () {
    if (pending && navigator.onLine !== false && !offlineSince) replay();
  }, 30000);
  all('queue').then(function (items) {
    pending = items.length;
    paint();
  });

  /** After a change reached the server: refresh the saved overview screens in the background,
   *  so the copy used offline does not lag behind (the screen in view refreshes itself). */
  var OVERVIEW = /^(jp:)?(dashboard|portfolio|cards\?|sets|v2\/value|v2\/goals|wish-count)/;
  var refreshTimer = null;
  function refreshSoon() {
    var epoch = generation;
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(function () {
      all('responses').then(function (rows) {
        var keys = rows
          .filter(function (r) {
            return OVERVIEW.test(r.key);
          })
          .sort(function (a, b) {
            return b.used - a.used;
          })
          .slice(0, 15)
          .map(function (r) {
            return r.key;
          });
        var next = function () {
          var key = keys.shift();
          if (!key || navigator.onLine === false || pending) return;
          var req = requestOf(key);
          upstream(req.url, req.init)
            .then(function (res) {
              return res.ok && epoch === generation && !switching ? save(key, res) : null;
            })
            .catch(function () {})
            .then(function () {
              setTimeout(next, 200);
            });
        };
        next();
      });
    }, 2500);
  }

  /** Keeps the saved copy of recently used screens current (in the background, one at a time). */
  function refreshRecent() {
    var epoch = generation;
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
          var req = requestOf(key);
          upstream(req.url, req.init)
            .then(function (res) {
              return res.ok && epoch === generation && !switching ? save(key, res) : null;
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
  /** Saved images are keyed by path, so they survive a change of server address. */
  var imageKey = function (url) {
    var at = url.indexOf('/assets/card-fronts/');
    return at < 0 ? url : url.slice(at);
  };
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
                return put('images', { url: imageKey(url), blob: blob, used: now }).then(function () {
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
      get('images', imageKey(src)).then(function (have) {
        if (have) put('images', { url: have.url, blob: have.blob, used: Date.now() });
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
    url = imageKey(url);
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
