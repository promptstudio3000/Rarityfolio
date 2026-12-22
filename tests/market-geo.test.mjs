// Market by place (migration 15): places, nearness, offers filtered by continent and country.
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

test('the place filter knows the world, continents and countries', () => {
  assert.deepEqual(['', 'c:eu', 'CZ', 'C:XX', 'XX', undefined].map(geo.cleanWhere), ['', 'C:EU', 'CZ', '', '', '']);
  const brno = { continent: 'EU', country: 'CZ', city: 'Brno' };
  assert.deepEqual(['', 'C:EU', 'CZ', 'C:AS', 'AT'].map((w) => geo.inWhere(w, brno)), [true, true, true, false, false]);
  // Someone without a place is only in the whole world.
  assert.deepEqual(['', 'C:EU', 'CZ'].map((w) => geo.inWhere(w, null)), [true, false, false]);
  assert.equal(geo.flagOf('CZ'), '🇨🇿');
  assert.equal(geo.flagOf(null), '');
});

test('offers: the whole world first, then a continent or a country; private profiles never appear', () => {
  const handles = (where, q = '') => call('GET market-offers', me, {}, { where, q }).people.map((p) => p.trader.handle);
  // Nearest first.
  assert.deepEqual(handles(undefined), ['brno', 'praha', 'wien', 'tokyo']);
  assert.deepEqual(handles('C:EU'), ['brno', 'praha', 'wien']);
  assert.deepEqual(handles('CZ'), ['brno', 'praha']);
  assert.deepEqual(handles('AT'), ['wien']);
  const d = call('GET market-offers', me, {}, { where: 'CZ' });
  assert.equal(d.where, 'CZ');
  // The choices do not shrink with the chosen place, only with the search.
  assert.deepEqual(d.places, {
    total: 4,
    continents: [
      { code: 'EU', n: 3, countries: [{ code: 'CZ', n: 2 }, { code: 'AT', n: 1 }] },
      { code: 'AS', n: 1, countries: [] },
    ],
  });
  assert.equal(d.people[0].near, 'city');
  assert.equal(d.people[0].trader.place.city, 'brno');
  assert.equal(d.people[0].offers[0].name, 'Pikachu 1');
  assert.deepEqual(handles('', 'pikachu'), ['brno']);
  assert.equal(call('GET market-offers', me, {}, { q: 'pikachu' }).places.total, 1);
  assert.deepEqual(handles('', 'GEO').length, 4);
});

test('matches come from the whole world, nearest first', () => {
  run('INSERT INTO wish_items(user_id,printing_id) VALUES(?,?)', me, P(1));
  run('INSERT INTO wish_items(user_id,printing_id) VALUES(?,?)', me, P(3));
  assert.deepEqual(call('GET trade-matches', me).map((m) => m.partner.handle + ':' + m.near), ['brno:city', 'wien:continent']);
});

test('a collector without a place sees every offer and can still pick a country', () => {
  const lost = Number(run("INSERT INTO users(handle,password,visible) VALUES('lost','x',1)").lastInsertRowid);
  const handles = (where) => call('GET market-offers', lost, {}, { where }).people.map((p) => p.trader.handle).sort();
  assert.deepEqual(handles(''), ['brno', 'praha', 'tokyo', 'wien']);
  assert.deepEqual(handles('AT'), ['wien']);
  run('INSERT INTO wish_items(user_id,printing_id) VALUES(?,?)', lost, P(1));
  assert.deepEqual(call('GET trade-matches', lost).map((m) => m.partner.handle), ['brno']);
});

test('offers are found by the collector’s handle too', () => {
  const found = (q) => call('GET market-offers', me, {}, { q }).people.map((p) => p.trader.handle);
  assert.deepEqual(found('wien'), ['wien']);
  assert.deepEqual(found('@Praha'), ['praha']);
});
