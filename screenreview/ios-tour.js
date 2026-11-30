// Screenreview tour inside the iOS app (only in the build made by scripts/screenreview-ios.mjs,
// never in the App Store build). It asks the driver on the Mac (window.SCREENREVIEW_DRIVER, the
// simulator shares the Mac's localhost) for the next screen, opens it, waits until it is drawn and
// tells the driver, which takes the simulator screenshot. One screen at a time, until "done".
(function () {
  var driver = window.SCREENREVIEW_DRIVER;
  if (!driver) return;
  var STEPS = {
    menu: '.tabbar [data-action=menu]',
    prepinac: '[data-space-open]',
    'sbirka-filtry': '[data-action=catalog-filters]',
  };
  var sleep = function (ms) {
    return new Promise(function (r) {
      setTimeout(r, ms);
    });
  };
  var call = function (path, body) {
    return fetch(driver + path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}).then(function (r) {
      return r.json();
    });
  };
  var visible = function (el) {
    var r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  };
  var loading = function (main) {
    return !main || main.getAttribute('aria-busy') !== 'false' || !!main.querySelector('.skeleton-page');
  };
  var imagesPending = function () {
    return Array.prototype.some.call(document.querySelectorAll('main img'), function (img) {
      var r = img.getBoundingClientRect();
      return !img.complete && r.width > 0 && r.bottom > 0 && r.top < innerHeight;
    });
  };
  async function ready() {
    // The hash change renders on the next tick; until then aria-busy still says "false" from the
    // previous screen. Then wait for the new content (not busy, no skeleton, up to 45 s) and for the
    // pictures in view (up to 10 s more). What is still loading is reported with the shot.
    var started = Date.now();
    await sleep(300);
    while (loading(document.querySelector('main')) && Date.now() - started < 45000) await sleep(250);
    var content = Date.now() - started;
    var still = loading(document.querySelector('main'));
    while (!still && imagesPending() && Date.now() - started < content + 10000) await sleep(250);
    await sleep(1200);
    return { readyMs: Date.now() - started, contentMs: content, stillLoading: still, imagesPending: imagesPending() };
  }
  async function signIn(login) {
    // Signed in once per launch, then the app starts again with the session (the flag stops a loop).
    if (!login || sessionStorage.getItem('screenreview-login') === config.run) return false;
    await fetch('/api/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    var r = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(login) });
    await call('/log', { message: 'login ' + r.status });
    sessionStorage.setItem('screenreview-login', config.run);
    location.hash = '#dashboard';
    location.reload();
    return true;
  }
  var config;
  async function tour() {
    config = await call('/config');
    if (await signIn(config.login)) return;
    for (;;) {
      var step = await call('/next');
      if (!step || step.done) break;
      var failed = null,
        timing = {};
      try {
        location.hash = step.route.replace(/^#?/, '#');
        timing = await ready();
        window.scrollTo(0, 0);
        var sel = STEPS[step.screen];
        if (sel) {
          var el = Array.prototype.find.call(document.querySelectorAll(sel), visible);
          if (!el) {
            await call('/shot', { i: step.i, skip: true });
            continue;
          }
          el.click();
          await sleep(900);
        }
      } catch (e) {
        failed = String(e && e.message || e);
      }
      await call('/shot', { i: step.i, failed: failed, timing: timing, h1: (document.querySelector('main h1') || {}).textContent || null });
    }
  }
  // After the app's own start-up (session, collections).
  window.addEventListener('load', function () {
    setTimeout(function () {
      tour().catch(function (e) {
        call('/log', { message: 'tour failed: ' + (e && e.message) }).catch(function () {});
      });
    }, 2500);
  });
})();
