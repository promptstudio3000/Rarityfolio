import { test, before, after } from 'node:test';
import './fx-clock.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
const dir = mkdtempSync(join(tmpdir(), 'poke-profile-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { db, one, run, changeQuantity } = await import('../server/db.mjs');
const { upsertSet, importRows } = await import('../server/importer.mjs');
const { listing } = await import('../server/market.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');
const { DEFAULTS, collectorPage, previewOf } = await import('../server/v2/profile.mjs');
const { migrations } = await import('../server/migrations.mjs');

const src = 'https://example.test/fixture';
const call = (key, u, b = {}, q = {}) => routes.get(key).fn({ u, b, q });
const P = (n) => 'pp-' + n + ':N';
let ash, misty, hidden, guest, albums;
before(() => {
  upsertSet({ id: 'pp', code: 'PRF', name: 'Profile Set', series: 'Test', released: '1999-01-09', source: src });
  upsertSet({ id: 'pq', code: 'PRQ', name: 'Second Set', series: 'Test', released: '2026-01-01', source: src });
  const rows = [];
  for (let i = 1; i <= 8; i++) {
    const set = i <= 3 ? 'pp' : 'pq';
    rows.push({ kind: 'card', id: 'pp-' + i, set_id: set, number: String(i), name: 'Card ' + i, rarity: i === 1 ? 'Rare Holo' : 'Common', source: src });
    rows.push({ kind: 'printing', id: P(i), card_id: 'pp-' + i, variant: 'Normal', source: src });
  }
  importRows('fixture', rows);
  // USD references; the bundled ČNB fixing converts them to CZK.
  for (const [i, usd] of [[1, 100], [2, 5], [3, 20], [4, 2], [5, 1], [6, 50], [7, 8]])
    run("INSERT INTO prices(printing_id,amount,currency,observed,source) VALUES(?,?,'USD','2026-11-20',?)", P(i), usd, src);
  const user = (h, visible = 1) => Number(run("INSERT INTO users(handle,password,visible,created) VALUES(?,'x',?,'2026-11-01 10:00:00')", h, visible).lastInsertRowid);
  ash = user('ash');
  misty = user('misty');
  hidden = user('hidden', 0);
  guest = Number(run('INSERT INTO users(handle) VALUES(NULL)').lastInsertRowid);
  albums = {};
  for (const u of [ash, misty, hidden, guest]) albums[u] = Number(run("INSERT INTO albums(user_id,name) VALUES(?,'Binder')", u).lastInsertRowid);
  // Misty: the whole first set (3 cards) plus two of the second, one copy graded.
  for (const i of [1, 2, 3, 6, 7]) changeQuantity(misty, P(i), albums[misty], i === 1 ? 2 : 1);
  run("INSERT INTO grades(user_id,printing_id,company,grade,certificate) VALUES(?,?,'PSA','10','111')", misty, P(6));
  run('INSERT INTO notes(user_id,card_id,note) VALUES(?,?,?)', misty, 'pp-1', 'SECRET-NOTE');
  run('INSERT INTO album_showcase(album_id,user_id) VALUES(?,?)', albums[misty], misty);
  run("INSERT INTO user_regions(user_id,region,meetup,post) VALUES(?,'JHM',1,0)", misty);
  listing(misty, { printing: P(1), kind: 'offer', qty: 1 });
  listing(misty, { printing: P(3), kind: 'offer', qty: 1 });
  listing(misty, { printing: P(8), kind: 'want', qty: 1 });
  listing(misty, { printing: P(4), kind: 'want', qty: 1 });
  // Ash wants Misty's Card 1 and owns Card 8, which Misty is looking for.
  run('INSERT INTO wish_items(user_id,printing_id) VALUES(?,?)', ash, P(1));
  changeQuantity(ash, P(8), albums[ash], 1);
  changeQuantity(hidden, P(2), albums[hidden], 3);
  run("INSERT INTO user_regions(user_id,region,meetup,post) VALUES(?,'PHA',1,1)", hidden);
  run('INSERT INTO user_profiles(user_id,bio) VALUES(?,?)', hidden, 'Hidden bio');
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('schema 10 and 12 add the profile tables; without a row the defaults apply (value hidden)', () => {
  assert.equal(one('PRAGMA user_version').user_version >= 12, true);
  // Two steps with one number would make migrate() skip the second silently.
  assert.deepEqual(migrations.map((m) => m.v), migrations.map((_, i) => i + 1));
  assert.deepEqual(DEFAULTS, { stats: true, top: true, value: false });
  const s = call('GET collector-settings', misty);
  assert.deepEqual([s.stats, s.top, s.value, s.bio, s.since], [true, true, false, '', null]);
  assert.equal(s.url, '/u/misty');
  assert.equal(s.showcase, 1);
});

test('a public profile: counts, top cards without prices, offers, wants, binders, region', () => {
  const p = call('GET collector', 0, {}, { handle: 'MISTY' });
  assert.equal(p.handle, 'misty', 'handles are case-insensitive');
  assert.equal(p.public, true);
  assert.equal(p.self, false);
  assert.deepEqual(
    [p.stats.copies, p.stats.cards, p.stats.printings, p.stats.sets, p.stats.complete, p.stats.graded],
    [6, 5, 5, 2, 1, 1],
  );
  assert.equal(p.stats.oldest.code, 'PRF');
  assert.equal(p.stats.topSet.code, 'PRF');
  assert.equal(p.value, null, 'the collection value is hidden by default');
  assert.deepEqual(p.top.map((c) => c.printing), [P(1), P(6), P(3), P(7), P(2)]);
  assert.ok(p.top.every((c) => c.value === undefined), 'no prices while the value is hidden');
  assert.equal(p.topChosen, false, 'until the owner picks, the showcase is the five most valuable');
  // The graded copy of Card 6 is not offered; offers carry CZK references for trading.
  assert.deepEqual(p.offers.map((o) => o.printing), [P(1), P(3)]);
  assert.ok(p.offers[0].value > 0);
  assert.deepEqual(p.wants.map((w) => w.printing).sort(), [P(4), P(8)]);
  assert.equal(p.showcase[0].total, 5);
  assert.equal(p.trust.region, 'JHM');
  assert.equal(p.match, null, 'signed-out visitors get no matching');
  assert.equal(p.sections, undefined, 'only the owner sees the section settings');
  const json = JSON.stringify(p);
  assert.doesNotMatch(json, /SECRET-NOTE|"certificate"|"111"/);
});

test('the viewer sees what matches: offers they want, wants they can give', () => {
  const p = call('GET collector', ash, {}, { handle: 'misty' });
  assert.deepEqual(p.match, { get: 1, give: 1 });
  assert.equal(p.offers[0].printing, P(1));
  assert.equal(p.offers[0].wanted, true);
  assert.equal(p.wants[0].printing, P(8));
  assert.equal(p.wants[0].have, 1);
});

test('the owner chooses sections; the value and prices appear only when switched on', () => {
  const s = call('POST collector-settings', misty, { value: true, bio: '  Base Set\nfan  ', since: '1999' });
  assert.deepEqual([s.value, s.bio, s.since], [true, 'Base Set fan', 1999]);
  let p = call('GET collector', ash, {}, { handle: 'misty' });
  assert.equal(p.value.currency, 'CZK');
  assert.ok(p.value.amount > 0);
  assert.ok(p.top.every((c) => c.value > 0));
  assert.deepEqual(p.since, { year: 1999, from: 'owner', joined: '2026-11-01' });
  assert.equal(p.bio, 'Base Set fan');
  call('POST collector-settings', misty, { stats: false, top: false });
  p = call('GET collector', ash, {}, { handle: 'misty' });
  assert.equal(p.stats, null);
  assert.equal(p.top, null);
  assert.ok(p.value, 'other sections stay as they were');
  assert.throws(() => call('POST collector-settings', misty, { bio: 'x'.repeat(201) }), /invalid_text/);
  assert.equal(call('POST collector-settings', misty, { since: 1985 }).since, 1985);
  assert.throws(() => call('POST collector-settings', misty, { since: new Date().getFullYear() + 1 }), /invalid_number/);
  call('POST collector-settings', misty, { stats: true, top: true, value: false, since: '' });
  assert.equal(call('GET collector-settings', misty).since, null);
});

test('the owner picks the showcase: own order, only owned cards, at most five; reset returns the top five', () => {
  let s = call('GET collector-settings', misty);
  assert.equal(s.highlights.custom, false);
  assert.deepEqual(s.highlights.cards.map((c) => c.printing), [P(1), P(6), P(3), P(7), P(2)], 'prefilled with the most valuable');
  s = call('POST collector-settings', misty, { highlights: [P(7), P(2)] });
  assert.deepEqual([s.highlights.custom, s.highlights.cards.map((c) => c.printing)], [true, [P(7), P(2)]]);
  let p = call('GET collector', ash, {}, { handle: 'misty' });
  assert.deepEqual([p.topChosen, p.top.map((c) => c.printing)], [true, [P(7), P(2)]]);
  assert.throws(() => call('POST collector-settings', misty, { highlights: [P(8)] }), /not_owned/);
  assert.throws(() => call('POST collector-settings', misty, { highlights: [P(1), P(2), P(3), P(6), P(7), P(1)] }), /too_many_items/);
  assert.throws(() => call('POST collector-settings', misty, { highlights: [P(1), P(1)] }), /duplicate_item/);
  assert.throws(() => call('POST collector-settings', misty, { highlights: 'x' }), /too_many_items/);
  // A picked card that leaves the collection drops out of the showcase.
  changeQuantity(misty, P(2), albums[misty], -1);
  assert.deepEqual(call('GET collector', 0, {}, { handle: 'misty' }).top.map((c) => c.printing), [P(7)]);
  changeQuantity(misty, P(2), albums[misty], 1);
  // An empty choice shows nothing; null goes back to the most valuable cards.
  call('POST collector-settings', misty, { highlights: [] });
  p = call('GET collector', 0, {}, { handle: 'misty' });
  assert.deepEqual([p.topChosen, p.top.length], [true, 0]);
  call('POST collector-settings', misty, { highlights: null });
  p = call('GET collector', 0, {}, { handle: 'misty' });
  assert.deepEqual([p.topChosen, p.top.length], [false, 5]);
});

test('the picker searches only the owner\'s cards; without a query the most valuable first', () => {
  assert.deepEqual(call('GET collector-cards', misty, {}, {}).slice(0, 2).map((c) => c.printing), [P(1), P(6)]);
  assert.deepEqual(call('GET collector-cards', misty, {}, { q: 'Card 3' }).map((c) => c.printing), [P(3)]);
  assert.deepEqual(call('GET collector-cards', misty, {}, { q: 'PRQ' }).map((c) => c.printing).sort(), [P(6), P(7)]);
  assert.deepEqual(call('GET collector-cards', ash, {}, { q: 'Card 3' }), [], 'never someone else\'s cards');
});

test('a private member shows only handle, join date and trading record; the owner sees everything', () => {
  const p = call('GET collector', ash, {}, { handle: 'hidden' });
  assert.equal(p.public, false);
  assert.deepEqual([p.stats, p.top, p.value, p.bio, p.offers.length, p.showcase.length, p.reviews.length], [null, null, null, '', 0, 0, 0]);
  assert.equal(p.trust.region, null);
  assert.equal(p.trust.trades, 0);
  const own = call('GET collector', hidden, {}, {});
  assert.equal(own.self, true);
  assert.equal(own.public, false);
  assert.equal(own.stats.copies, 3);
  assert.equal(own.bio, 'Hidden bio');
  assert.equal(own.trust.region, 'PHA');
  assert.ok(own.sections);
});

test('guests and unknown handles have no profile', () => {
  assert.throws(() => call('GET collector', 0, {}, { handle: 'nobody' }), /collector_not_found/);
  assert.throws(() => call('GET collector', guest, {}, {}), /collector_not_found/);
  assert.throws(() => call('GET collector', 0, {}, { handle: '<script>' }), /collector_not_found/);
  run("INSERT INTO users(handle) VALUES('guestname')");
  assert.throws(() => call('GET collector', 0, {}, { handle: 'guestname' }), /collector_not_found/, 'a handle without an account is no member');
  assert.equal(collectorPage('/u/nobody', { headers: { host: 'x.test' } }).status, 404);
});

test('link previews: escaped public facts, nothing from a private profile', () => {
  call('POST collector-settings', misty, { bio: 'Trades "fair" <always>' });
  const page = collectorPage('/u/misty', { headers: { host: 'rarityfolio.test' } });
  assert.equal(page.status, 200);
  assert.match(page.html, /<title>@misty · Rarityfolio<\/title>/);
  assert.match(page.html, /<meta property="og:title" content="@misty · Rarityfolio" \/>/);
  assert.match(page.html, /og:description" content="Trades &quot;fair&quot; &lt;always&gt; · 5 karet · 2 edic · nabízí 2 · hledá 2"/);
  assert.match(page.html, /<meta property="og:url" content="http:\/\/rarityfolio\.test\/u\/misty" \/>/);
  assert.match(page.html, /<script type="module" src="\/app\.js">/, 'the page is the app');
  assert.doesNotMatch(page.html, /<always>/);
  const priv = previewOf('hidden');
  assert.equal(priv.description, 'Sběratel Pokémon TCG na Rarityfoliu.');
  assert.doesNotMatch(collectorPage('/u/hidden', { headers: { host: 'evil host' } }).html, /og:url|Hidden bio/);
  call('POST collector-settings', misty, { bio: '' });
});

test('K04 profile JSON and public link previews apply the same suspension', async () => {
  const { collectorPage, collectorProfile } = await import('../server/v2/profile.mjs');
  const u = Number(run("INSERT INTO users(handle,password,visible) VALUES('previewuser','x',1)").lastInsertRowid);
  run("INSERT INTO user_suspensions(user_id,by_user) VALUES(?,?)",u,misty);
  assert.throws(() => collectorProfile(0,'previewuser'), /collector_not_found/);
  assert.equal(collectorPage('/u/previewuser',{headers:{}}).status,404);
});

test('HTTP: /u/<handle> serves the app for members, 404 for others; the API needs no session', async () => {
  const data = mkdtempSync(join(tmpdir(), 'poke-profile-http-'));
  const child = spawn(process.execPath, ['server/main.mjs'], {
    cwd: new URL('../', import.meta.url).pathname,
    env: { ...process.env, PORT: '0', RARITYFOLIO_DB: join(data, 'http.sqlite'), RARITYFOLIO_DATA: data },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  try {
    const [chunk] = await once(child.stdout, 'data');
    const addr = chunk.toString().match(/http:\/\/\S+/)[0];
    const start = await fetch(addr + '/api/start', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    const cookie = start.headers.get('set-cookie').split(';')[0];
    const reg = await fetch(addr + '/api/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie },
      body: JSON.stringify({ handle: 'Pikachů', password: 'pika-pika-123', terms: true }),
    });
    assert.equal(reg.status, 200);
    let res = await fetch(addr + '/u/' + encodeURIComponent('pikachů') + '/');
    assert.equal(res.status, 200);
    assert.match(await res.text(), /og:title" content="@Pikachů · Rarityfolio"/);
    res = await fetch(addr + '/u/nobody', { method: 'HEAD' });
    assert.equal(res.status, 404);
    res = await fetch(addr + '/api/v2/collector?handle=' + encodeURIComponent('Pikachů'));
    assert.equal(res.status, 200, 'no session needed');
    const p = await res.json();
    assert.deepEqual([p.handle, p.public, p.stats], ['Pikachů', false, null]);
    res = await fetch(addr + '/api/v2/collector-settings');
    assert.equal(res.status, 401);
  } finally {
    child.kill();
    rmSync(data, { recursive: true, force: true });
  }
});
