// Market by place (migration 15): places, nearness, offers filtered from the world to the city.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'poke-geo-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { db, one, run, changeQuantity } = await import('../server/db.mjs');
const { upsertSet, importRows } = await import('../server/importer.mjs');
const { listing } = await import('../server/market.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');
const geo = await import('../public/v2-geo.js');

const src = 'https://example.test/fixture';
const call = (key, u, b = {}, q = {}) => routes.get(key).fn({ u, b, q });
const P = (n) => 'gg-' + n + ':N';
let me, brno, praha, wien, tokyo, hidden;
before(() => {
  upsertSet({ id: 'gg', code: 'GEO', name: 'Geo Set', series: 'Test', released: '2026-01-01', source: src });
  const rows = [];
  for (let i = 1; i <= 6; i++) {
    rows.push({ kind: 'card', id: 'gg-' + i, set_id: 'gg', number: String(i), name: (i === 1 ? 'Pikachu ' : 'Card ') + i, rarity: 'Common', source: src });
    rows.push({ kind: 'printing', id: P(i), card_id: 'gg-' + i, variant: 'Normal', source: src });
  }
  importRows('fixture', rows);
  const user = (h, visible = 1) => Number(run("INSERT INTO users(handle,password,visible,created) VALUES(?,'x',?,'2026-11-01 10:00:00')", h, visible).lastInsertRowid);
  me = user('me');
  brno = user('brno');
  praha = user('praha');
  wien = user('wien');
  tokyo = user('tokyo');
  hidden = user('hidden', 0);
  const album = (u) => Number(run("INSERT INTO albums(user_id,name) VALUES(?,'Binder')", u).lastInsertRowid);
  for (const [u, i] of [[brno, 1], [praha, 2], [wien, 3], [tokyo, 4], [hidden, 5]]) {
    changeQuantity(u, P(i), album(u), 1);
    listing(u, { printing: P(i), kind: 'offer', qty: 1 });
  }
  call('POST trade-settings', me, { place: { country: 'CZ', area: 'JHM', city: 'Brno' }, meetup: true, post: true });
  call('POST trade-settings', brno, { place: { country: 'CZ', area: 'JHM', city: ' brno ' }, meetup: true, post: false });
  call('POST trade-settings', praha, { place: { country: 'CZ', area: 'PHA', city: 'Praha' }, meetup: true, post: true });
  call('POST trade-settings', wien, { place: { country: 'AT', area: 'W', city: 'Wien' }, meetup: false, post: true });
  call('POST trade-settings', tokyo, { place: { continent: 'AS' }, meetup: false, post: true });
  call('POST trade-settings', hidden, { place: { country: 'CZ', area: 'JHM', city: 'Brno' }, meetup: true, post: true });
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('migration 15 adds the place columns; migration numbers stay 1..n', async () => {
  const { migrations } = await import('../server/migrations.mjs');
  assert.deepEqual(migrations.map((m) => m.v), migrations.map((_, i) => i + 1));
  assert.ok(one('PRAGMA user_version').user_version >= 15);
  const r = one('SELECT region,continent,country,area,city,city_key FROM user_regions WHERE user_id=?', brno);
  assert.deepEqual({ ...r }, { region: 'JHM', continent: 'EU', country: 'CZ', area: 'JHM', city: 'brno', city_key: 'brno' });
  // Outside Czechia the old trading region becomes EU / WORLD, so old screens still show something.
  assert.equal(one('SELECT region FROM user_regions WHERE user_id=?', wien).region, 'EU');
  assert.equal(one('SELECT region FROM user_regions WHERE user_id=?', tokyo).region, 'WORLD');
});

test('nearness compares cities without case and accents, inside the same country', () => {
  const a = { continent: 'EU', country: 'CZ', area: 'JHM', city: 'Brno' };
  assert.equal(geo.nearness(a, { continent: 'EU', country: 'CZ', area: 'JHM', city: 'BRNO' }), 'city');
  assert.equal(geo.nearness(a, { continent: 'EU', country: 'CZ', area: 'JHM', city: 'Blansko' }), 'area');
  assert.equal(geo.nearness(a, { continent: 'EU', country: 'CZ', area: 'PHA', city: 'Praha' }), 'country');
  assert.equal(geo.nearness(a, { continent: 'EU', country: 'AT', area: 'W', city: 'Brno' }), 'continent');
  assert.equal(geo.nearness(a, { continent: 'AS' }), 'world');
  assert.equal(geo.nearness(a, null), 'world');
  assert.equal(geo.cityKey('  Ústí nad   Labem '), 'usti nad labem');
  assert.deepEqual(geo.scopesOf(a), ['world', 'continent', 'country', 'area', 'city']);
  assert.deepEqual(geo.scopesOf({ continent: 'AS' }), ['world', 'continent']);
});

test('settings refuse unknown countries and regions', () => {
  assert.throws(() => call('POST trade-settings', me, { place: { country: 'XX' } }), /invalid_choice/);
  assert.throws(() => call('POST trade-settings', me, { place: { country: 'CZ', area: 'NOPE' } }), /invalid_choice/);
  assert.throws(() => call('POST trade-settings', me, { place: { continent: 'ZZ' } }), /invalid_choice/);
  // Countries without a region list take free text.
  const s = call('POST trade-settings', me, { place: { country: 'FR', area: 'Bretagne', city: 'Rennes' }, meetup: true, post: true });
  assert.deepEqual(s.place, { continent: 'EU', country: 'FR', area: 'Bretagne', city: 'Rennes', meetup: true, post: true });
  call('POST trade-settings', me, { place: { country: 'CZ', area: 'JHM', city: 'Brno' }, meetup: true, post: true });
});

test('offers narrow from the world to the city; private profiles never appear', () => {
  const handles = (scope, q = '') => call('GET market-offers', me, {}, { scope, q }).people.map((p) => p.trader.handle);
  assert.deepEqual(handles('world'), ['brno', 'praha', 'wien', 'tokyo']);
  assert.deepEqual(handles('continent'), ['brno', 'praha', 'wien']);
  assert.deepEqual(handles('country'), ['brno', 'praha']);
  assert.deepEqual(handles('area'), ['brno']);
  assert.deepEqual(handles('city'), ['brno']);
  const d = call('GET market-offers', me, {}, { scope: 'city' });
  assert.deepEqual(d.counts, { world: 4, continent: 3, country: 2, area: 1, city: 1 });
  assert.equal(d.people[0].near, 'city');
  assert.equal(d.people[0].trader.place.city, 'brno');
  assert.equal(d.people[0].offers[0].name, 'Pikachu 1');
  assert.deepEqual(handles('world', 'pikachu'), ['brno']);
  assert.deepEqual(handles('world', 'GEO').length, 4);
});

test('matches can be limited to the neighbourhood', () => {
  run('INSERT INTO wish_items(user_id,printing_id) VALUES(?,?)', me, P(1));
  run('INSERT INTO wish_items(user_id,printing_id) VALUES(?,?)', me, P(3));
  const who = (scope) => call('GET trade-matches', me, {}, { scope }).map((m) => m.partner.handle + ':' + m.near);
  assert.deepEqual(who('world'), ['brno:city', 'wien:continent']);
  assert.deepEqual(who('country'), ['brno:city']);
  assert.deepEqual(who(undefined), ['brno:city', 'wien:continent']);
});

test('a collector without a place sees every offer, whatever circle the page asks for', () => {
  const lost = Number(run("INSERT INTO users(handle,password,visible) VALUES('lost','x',1)").lastInsertRowid);
  const d = call('GET market-offers', lost, {}, { scope: 'country' });
  assert.equal(d.scope, 'world');
  assert.deepEqual(d.people.map((p) => p.trader.handle).sort(), ['brno', 'praha', 'tokyo', 'wien']);
  run('INSERT INTO wish_items(user_id,printing_id) VALUES(?,?)', lost, P(1));
  assert.deepEqual(call('GET trade-matches', lost, {}, { scope: 'country' }).map((m) => m.partner.handle), ['brno']);
});

test('offers are found by the collector’s handle too', () => {
  const found = (q) => call('GET market-offers', me, {}, { scope: 'world', q }).people.map((p) => p.trader.handle);
  assert.deepEqual(found('wien'), ['wien']);
  assert.deepEqual(found('@Praha'), ['praha']);
});

test('sleeved and sealed marks show on the offer and filter the market', () => {
  listing(brno, { printing: P(1), kind: 'offer', qty: 1, sleeved: true, sealed: false });
  listing(praha, { printing: P(2), kind: 'offer', qty: 1, sleeved: true, sealed: true });
  const names = (d) => d.people.map((p) => p.trader.handle).sort();
  assert.deepEqual(names(call('GET market-offers', me, {}, { scope: 'world', pack: 'sleeved' })), ['brno', 'praha']);
  const sealed = call('GET market-offers', me, {}, { scope: 'world', pack: 'sealed' });
  assert.deepEqual(names(sealed), ['praha']);
  assert.deepEqual([sealed.people[0].offers[0].sleeved, sealed.people[0].offers[0].sealed], [1, 1]);
  // An unknown value is no filter (and never reaches the SQL).
  assert.equal(call('GET market-offers', me, {}, { scope: 'world', pack: 'qty' }).people.length, 4);
  const hub = call('GET market-hub', me, {}, { pack: 'sealed' });
  assert.deepEqual(hub.offers.map((o) => [o.handle, o.sleeved, o.sealed]), [['praha', 1, 1]]);
});

test('a client that sends no marks keeps them; a request never has any', () => {
  const row = (u, p, kind) => ({ ...one('SELECT qty,sleeved,sealed FROM listings WHERE user_id=? AND printing_id=? AND kind=?', u, p, kind) });
  listing(praha, { printing: P(2), kind: 'offer', qty: 1 });
  assert.deepEqual(row(praha, P(2), 'offer'), { qty: 1, sleeved: 1, sealed: 1 });
  listing(praha, { printing: P(2), kind: 'offer', qty: 1, sleeved: false, sealed: false });
  assert.deepEqual(row(praha, P(2), 'offer'), { qty: 1, sleeved: 0, sealed: 0 });
  listing(me, { printing: P(6), kind: 'want', qty: 2, sleeved: true, sealed: true });
  assert.deepEqual(row(me, P(6), 'want'), { qty: 2, sleeved: 0, sealed: 0 });
});
