/*
 * Browser check of the offline collection (ios/web/rarityfolio-offline.js), without a phone.
 * Starts the server on a temporary database, builds ios/www against it and drives Chromium:
 * guest adds a card, opens the collection and the card, then the network to the server is cut
 * and the page reloads. Expected: collection and card image from the phone, banner, writes
 * refused with 503 offline, Market not served from the phone, banner gone once back online.
 *
 *   node ios/scripts/check-offline.cjs        (needs Playwright with Chromium)
 */
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), os = require('os');
const { spawn, execFileSync } = require('child_process');
const ROOT = path.resolve(__dirname, '..', '..');
const WWW = path.join(ROOT, 'ios', 'www');
const PORT = Number(process.env.PORT || 4555);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rf-offline-'));
execFileSync(process.execPath, [path.join(ROOT, 'ios', 'scripts', 'build-web.mjs')], { env: { ...process.env, RARITYFOLIO_API_BASE: 'http://localhost:' + PORT }, stdio: 'inherit' });
const server = spawn(process.execPath, [path.join(ROOT, 'server', 'main.mjs')], { env: { ...process.env, PORT: String(PORT), POKELANDIA_DB: path.join(tmp, 'db.sqlite') }, stdio: 'ignore' });
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const types = { '.js':'text/javascript','.css':'text/css','.html':'text/html','.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.ttf':'font/ttf','.gz':'application/gzip','.jpg':'image/jpeg','.onnx':'application/octet-stream','.wasm':'application/wasm' };
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==','base64');
let offline = false;
let hold = '', fail = ''; // '/api/…' prefix whose answer waits, or that is cut off once
(async () => {
  for (let i = 0; i < 60; i++) { try { await fetch('http://localhost:' + PORT + '/api/options'); break; } catch { await wait(500); } }
  const b = await chromium.launch(); const ctx = await b.newContext({ serviceWorkers: 'block' }); const p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(String(e))); p.on('console', m => m.type()==='error' && errs.push('console: '+m.text()));
  await p.route('**/*', async r => {
    const u = new URL(r.request().url());
    if (fail && u.pathname.startsWith(fail)) { fail = ''; return r.abort('connectionreset'); }
    if (hold && u.pathname.startsWith(hold)) await wait(9000);
    if (u.pathname.startsWith('/api/')) return offline ? r.abort('internetdisconnected') : r.continue();
    if (u.pathname.startsWith('/assets/card-fronts/')) return offline ? r.abort('internetdisconnected') : r.fulfill({ contentType: 'image/png', body: PNG });
    let f = path.join(WWW, u.pathname === '/' ? 'index.html' : decodeURIComponent(u.pathname));
    if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) return r.fulfill({ status: 404, body: '' });
    r.fulfill({ contentType: types[path.extname(f)] || 'application/octet-stream', body: fs.readFileSync(f) });
  });
  await p.goto('http://localhost:' + PORT + '/');
  await p.evaluate(() => localStorage.setItem('poke-guest', '1'));
  await p.goto('http://localhost:' + PORT + '/#dashboard'); await p.waitForTimeout(2500);
  const add = await p.evaluate(async () => (await fetch('/api/holding', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ printing: 'me06-001:Normal:', album: (await (await fetch('/api/options')).json()).albums[0].id, delta: 2, key: crypto.randomUUID() }) })).status);
  console.log('add holding', add);
  await p.goto('http://localhost:' + PORT + '/#collection'); await p.waitForTimeout(3500);
  const onlineText = await p.evaluate(() => document.querySelector('#main').innerText.slice(0, 200));
  const imgsOnline = await p.evaluate(() => [...document.querySelectorAll('#main img')].map(i => i.getAttribute('src')).slice(0, 3));
  console.log('ONLINE collection:', JSON.stringify(onlineText), imgsOnline);
  await p.goto('http://localhost:' + PORT + '/#card?id=me06-001'); await p.waitForTimeout(3000);
  console.log('card online imgs', await p.evaluate(() => [...document.querySelectorAll('#main img')].map(i => i.getAttribute('src').slice(0, 60)).filter(s=>s.includes('card-fronts'))));
  await p.waitForTimeout(1500);
  offline = true;
  await p.reload(); await p.waitForTimeout(3500);
  console.log('card OFFLINE imgs', await p.evaluate(() => [...document.querySelectorAll('#main img')].map(i => (i.getAttribute('src')||'').slice(0, 40)+' '+i.naturalWidth)), await p.evaluate(()=>document.querySelector('#main').innerText.slice(0,80)));
  await p.goto('http://localhost:' + PORT + '/#collection');
  await p.reload(); await p.waitForTimeout(4000);
  const offText = await p.evaluate(() => ({ main: document.querySelector('#main')?.innerText.slice(0, 250), banner: document.querySelector('.rf-offline')?.textContent, hidden: document.querySelector('.rf-offline')?.hidden, imgs: [...document.querySelectorAll('#main img')].map(i => i.getAttribute('src').slice(0, 30)).slice(0,3) }));
  console.log('OFFLINE collection:', JSON.stringify(offText));
  console.log('imgdb', await p.evaluate(() => new Promise(ok => { const q = indexedDB.open('rarityfolio-offline'); q.onsuccess = () => { const t = q.result.transaction('images').objectStore('images').getAllKeys(); t.onsuccess = () => ok(t.result.length); }; })));
  const write = await p.evaluate(async () => {
    const post = async (path, b) => { const r = await fetch('/api/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }); return [r.status, await r.text(), r.headers.get('X-Rarityfolio-Queued')]; };
    const album = (await (await fetch('/api/options')).json()).albums[0].id;
    const out = {};
    out.add = await post('holding', { printing: 'me06-001:Normal:', album, delta: 1, key: 'offline-test-1' });
    out.note = await post('note', { card: 'me06-001', note: 'offline note' });
    out.newCopy = await post('v2/copy', { printing: 'me06-001:Normal:', album, add: true });
    const card = await (await fetch('/api/card?id=me06-001')).json();
    out.savedCard = { qty: card.printings.find((x) => x.id === 'me06-001:Normal:').qty, note: card.note };
    out.savedDashboard = (await (await fetch('/api/dashboard?currency=USD')).json()).totals.copies;
    out.savedCopies = await fetch('/api/v2/copies?card=me06-001').then((r) => r.json()).then((d) => d.holdings.map((h) => h.qty), () => 'not saved');
    out.banner = document.querySelector('.rf-offline').textContent;
    return out;
  });
  console.log('offline writes', JSON.stringify(write));
  const market = await p.evaluate(async () => { try { await fetch('/api/v2/trades'); return 'served?'; } catch (e) { return 'network error (ok)'; } });
  console.log('offline market', market);
  await p.screenshot({ path: path.join(tmp, '..', 'rf-offline.png') });
  offline = false;
  await p.reload(); await p.waitForTimeout(6000);
  console.log('after sync', await p.evaluate(async () => { const c = await (await fetch('/api/card?id=me06-001')).json(); return { qty: c.printings.find((x) => x.id === 'me06-001:Normal:').qty, note: c.note, pill: document.querySelector('.rf-offline')?.hidden ? '(hidden)' : document.querySelector('.rf-offline')?.textContent }; }));
  console.log('back online banner hidden:', await p.evaluate(() => !document.querySelector('.rf-offline') || document.querySelector('.rf-offline').hidden));
  // What must not look like an outage: a cancelled request, one dropped connection. A slow answer
  // says it is slow, and a real outage ends by itself without opening another screen.
  const pill = () => p.evaluate(() => { const b = document.querySelector('.rf-offline'); return !b || b.hidden ? '' : b.textContent; });
  const expect = (what, ok, got) => { console.log((ok ? 'ok   ' : 'FAIL ') + what, JSON.stringify(got)); if (!ok) process.exitCode = 1; };
  const card = '/api/card?id=me06-001';
  await p.evaluate((u) => fetch(u).then((r) => r.text()), card);
  hold = '/api/card';
  const cancelled = await p.evaluate(async (u) => { const c = new AbortController(); setTimeout(() => c.abort(), 200); return fetch(u, { signal: c.signal }).then(() => 'answered', (e) => e.name); }, card);
  expect('cancelled request: no banner', cancelled === 'AbortError' && !(await pill()), [cancelled, await pill()]);
  await p.evaluate((u) => fetch(u).then((r) => r.text()), card);
  expect('slow answer: says slow', /Pomal|Slow/.test(await pill()), await pill());
  hold = '';
  await p.waitForTimeout(6000);
  expect('slow answer arrived: banner gone', !(await pill()), await pill());
  fail = '/api/card';
  const again = await p.evaluate((u) => fetch(u).then((r) => r.headers.get('X-Rarityfolio-Offline')), card);
  expect('one dropped connection: asked again, no banner', again === null && !(await pill()), [again, await pill()]);
  offline = true;
  await p.evaluate((u) => fetch(u).then((r) => r.text()), card);
  expect('server out of reach: says so', /nedostupn|unreachable/.test(await pill()), await pill());
  offline = false;
  await p.waitForTimeout(6500);
  expect('server back: banner gone by itself', !(await pill()), await pill());
  console.log('errors:', errs.filter(e => !/ERR_INTERNET_DISCONNECTED|Failed to load resource/.test(e)).slice(0, 8));
  await b.close();
})().finally(() => {
  server.kill();
  fs.rmSync(tmp, { recursive: true, force: true });
});
