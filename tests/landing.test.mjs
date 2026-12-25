// The landing page (server/landing.mjs): who gets it, in which language, and signing up from it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TEXTS } from '../server/landing-texts.mjs';
import { LANGS } from '../server/langs.mjs';

const dir = mkdtempSync(join(tmpdir(), 'rf-landing-'));
const port = 21000 + Math.floor(Math.random() * 9000);
const base = 'http://127.0.0.1:' + port;
let child;

test.before(async () => {
  child = spawn(process.execPath, ['server/main.mjs'], { env: { ...process.env, PORT: String(port), RARITYFOLIO_DB: join(dir, 'l.sqlite'), RARITYFOLIO_GAMES: '' }, stdio: 'ignore' });
  for (let i = 0; i < 300; i++) {
    if (await fetch(base + '/api/health').then((r) => r.ok, () => false)) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('server did not start');
});
test.after(() => {
  child?.kill();
  rmSync(dir, { recursive: true, force: true });
});
const page = (path, headers = {}) => fetch(base + path, { headers, redirect: 'manual' });
const isLanding = (html) => html.includes('/landing/landing.js');

test('every language has every text of the page, with its placeholders', () => {
  assert.deepEqual(Object.keys(TEXTS).sort(), [...LANGS].sort());
  for (const [lang, x] of Object.entries(TEXTS)) {
    assert.deepEqual(Object.keys(x).sort(), Object.keys(TEXTS.en).sort(), lang);
    for (const [k, v] of Object.entries(x)) {
      assert.ok(v.trim(), lang + ' ' + k);
      const marks = (s) => (s.match(/\{\w+\}/g) || []).sort();
      assert.deepEqual(marks(v), marks(TEXTS.en[k]), lang + ' ' + k);
    }
  }
});

test('a new browser gets the landing page, one that knows the app gets the app', async () => {
  assert.ok(isLanding(await (await page('/')).text()));
  for (const cookie of ['rf_app=1', 'poke_session=' + 'a'.repeat(64)]) {
    const html = await (await page('/', { cookie })).text();
    assert.ok(!isLanding(html) && html.includes('/app.js'), cookie);
  }
  assert.ok(isLanding(await (await page('/welcome', { cookie: 'rf_app=1' })).text()));
  assert.ok(!isLanding(await (await page('/index.html')).text()));
  const way = await page('/app');
  assert.equal(way.status, 302);
  assert.equal(way.headers.get('location'), '/');
  assert.match(way.headers.get('set-cookie'), /^rf_app=1;/);
});

test('language: ?lang=, then the browser, then English', async () => {
  const lang = async (path, accept) => /<html lang="(\w+)"/.exec(await (await page(path, accept ? { 'accept-language': accept } : {})).text())[1];
  assert.equal(await lang('/'), 'en');
  assert.equal(await lang('/', 'sk-SK,sk;q=0.9,en;q=0.8'), 'cs');
  assert.equal(await lang('/', 'sv,de;q=0.5,fr;q=0.8'), 'fr');
  assert.equal(await lang('/', 'sv'), 'en');
  assert.equal(await lang('/?lang=ja', 'de'), 'ja');
  assert.equal(await lang('/?lang=%22%3E', 'de'), 'de');
});

test('the page has no inline script, says it is unofficial and every file it uses exists', async () => {
  const html = await (await page('/')).text();
  assert.doesNotMatch(html, /<script(?![^>]*\ssrc=)/);
  assert.match(html, /not made, endorsed or sponsored by Nintendo/);
  assert.match(html, /Scryfall/);
  assert.doesNotMatch(html.replace(/data-(?:say|n)="[^"]*"/g, ''), /undefined|\{\w+\}/);
  // Every language brings its own screens of the app.
  for (const lang of LANGS) {
    const text = await (await page('/welcome?lang=' + lang)).text();
    const used = [...new Set([...text.matchAll(/\/assets\/[^"?\s]+/g)].map((m) => m[0]))];
    assert.ok(used.length > 25, lang);
    for (const path of used) assert.ok(existsSync(new URL('../public' + path, import.meta.url)), path);
  }
});

test('headlines have two lines in every language, and the shelf and the camera show more than cards', async () => {
  for (const lang of LANGS) {
    const html = await (await page('/welcome?lang=' + lang)).text();
    for (const [head] of html.matchAll(/<h[12](?: class="fit")?><span>.*?<\/h[12]>/g)) assert.equal(head.match(/<span>[^<|]+<\/span>/g)?.length, 2, lang + ': ' + head);
    assert.equal(html.match(/\/shelf-\w+\.webp/g).length, 6, lang);
    assert.equal(html.match(/data-film="[^"]+\/move-\w+\.webp/g).length, 6, lang);
    assert.equal(html.match(/\/pick-\w+\.webp/g).length, 8, lang);
    assert.match(html, /data-join="cars"/);
    assert.match(html, /name="pick" value="cars"/);
    assert.match(html, /desk-welcome-phone\.webp/);
    assert.equal(html.match(/class="result"/g).length, 9);
  }
  const html = await (await page('/')).text();
  assert.match(html, /Pokémon and Magic cards/, 'card collectors see that this is for them');
  for (const scene of ['box', 'record', 'spin']) assert.match(html, new RegExp('data-mode="' + scene + '"'));
});

test('the page presents a tool for any collection: no game is chosen beforehand, no list of imports', async () => {
  const html = await (await page('/')).text();
  assert.doesNotMatch(html, /name="pick"[^>]*checked/);
  assert.doesNotMatch(html, /Collectr|PriceCharting/);
  for (const key of ['coins', 'lego', 'music', 'books']) assert.match(html, new RegExp('name="pick" value="' + key + '"'));
});

test('signing up from the page: name check, account, chosen games', async () => {
  let cookie = '';
  const post = async (path, body) => {
    const r = await fetch(base + '/api/' + path, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
    if (r.headers.has('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0];
    return { status: r.status, ...(await r.json()) };
  };
  assert.equal((await post('handle', { handle: 'Misty' })).free, true);
  assert.equal(cookie, '', 'checking a name makes no guest');
  assert.equal((await post('handle', { handle: 'a b' })).error, 'invalid_handle');
  await post('start', { lang: 'de' });
  const user = await post('register', { handle: 'Misty', password: 'starmie-121', terms: true });
  assert.equal(user.member, true);
  assert.equal(user.lang, 'de');
  assert.match(user.recoveryCode, /^PK-/);
  assert.deepEqual((await post('v2/collections/interests', { picked: ['pokemon'], lang: 'de' })).picked, ['pokemon']);
  const own = await post('v2/collections/interests', { picked: ['pokemon', 'coins', 'lego', 'music', 'books', 'cars'], lang: 'de' });
  assert.equal(own.created.length, 5, 'the page opens the first of the new collections');
  const again = await post('handle', { handle: 'Misty' });
  assert.equal(again.free, false);
  assert.equal(again.suggestion, 'Misty2');
  assert.match(await (await page('/welcome', { cookie })).text(), /Open my collection/);
});

test('the recovery code is kept until its owner confirms it (it used to close unread)', () => {
  const app = readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /offerRecoveryCode\(name\)/);
  assert.match(readFileSync(new URL('../public/assets/landing/landing.js', import.meta.url), 'utf8'), /rf-recovery/);
});

test('all nine capture previews have keyboard targets and only the opening scene gets a source on load', async () => {
  for (const lang of LANGS) {
    const html = await (await page('/welcome?lang=' + lang)).text();
    const snap = html.split('<section class="snap"')[1].split('</section>')[0];
    const tabs = [...snap.matchAll(/role="tab" id="([^"]+)" aria-controls="([^"]+)"/g)];
    assert.equal(tabs.length, 9);
    for (const [, id, target] of tabs)
      assert.ok(snap.includes('id="' + target + '" role="tabpanel" tabindex="0" aria-labelledby="' + id + '"'));
    assert.equal((snap.match(/<img src=/g) || []).length, 1);
    assert.equal((snap.match(/<img data-src=/g) || []).length, 8);
    assert.equal(snap.match(/data-frames="([^"]+)"/)[1].split(' ').length, 24);
    for (const mode of ['live', 'binder', 'grade', 'spin']) assert.ok(snap.includes('data-mode="' + mode + '"'));
    assert.match(html, /href="\/app#trade"/);
    assert.match(html, /data-signin/);
    assert.match(html, /href="\/app#login\?recover=1"/);
    assert.doesNotMatch(html, /hero-wide\.webp|anybody-latin|loginNote/);
  }
});

test('a returning collector can sign in directly on the landing page without first creating a guest', async () => {
  const post = (path, body, cookie = '') => fetch(base + '/api/' + path, { method:'POST', headers: { 'content-type':'application/json', cookie }, body: JSON.stringify(body) });
  const session = r => r.headers.get('set-cookie').split(';')[0];
  const credentials = { handle:'LandingReturn', password:'private-fixture-921' };
  const visitor = await post('start', { lang:'cs' });
  assert.equal((await post('register', { ...credentials, terms:true }, session(visitor))).status, 200);
  const login = await post('login', credentials);
  assert.equal(login.status, 200);
  const user = await login.json();
  assert.equal(user.member, true);
  assert.equal(user.lang, 'cs');
  assert.equal(user.recoveryCode, undefined);
  const html = await (await page('/welcome?lang=cs', {cookie: session(login)})).text();
  assert.doesNotMatch(html, /data-signin|data-join|name="password"/);
  assert.match(html, /Otevřít mou sbírku/);
});

test('the note for testers shows in the sign-in window only while it is switched on', async () => {
  process.env.RARITYFOLIO_DB = join(dir, 'note.sqlite');
  const { landingPage } = await import('../server/landing.mjs');
  const { setLoginNote } = await import('../server/auth.mjs');
  assert.doesNotMatch(landingPage('cs'), /data-login-note/);
  setLoginNote('given-<fixture>');
  for (const lang of LANGS) assert.match(landingPage(lang), /<p class="tester" data-login data-login-note>[^{]*<b>given-&lt;fixture&gt;<\/b>/);
  assert.doesNotMatch(landingPage('cs', { member: true }), /data-login-note/);
  setLoginNote('');
});
