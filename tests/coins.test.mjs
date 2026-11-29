// Coins collection (server/coins-catalogue.mjs, PRESETS.coins in server/collections.mjs):
// the offline catalogue from data/coins-catalog.json.gz, search, and the item's catalog_ref.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'rf-coins-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { db, run } = await import('../server/db.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');
const { catalogue, searchCoins, REF } = await import('../server/coins-catalogue.mjs');

const call = (key, u, b = {}, q = {}) => routes.get(key).fn({ u, b, q });
let ann;
before(() => {
  ann = Number(run("INSERT INTO users(handle,password,visible) VALUES('ann','x',1)").lastInsertRowid);
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('the catalogue has Czech, Czechoslovak and Slovak types with N#, ČNB and €2 sets', () => {
  const c = catalogue();
  const types = c.types.filter((x) => x.kind === 'type');
  for (const cc of ['CZ', 'CS', 'SK']) assert.ok(types.filter((x) => x.country === cc).length > 150, cc);
  assert.ok(types.every((x) => Number.isInteger(x.numista) && REF.test(x.ref)));
  assert.ok(!types.some((x) => /^(medal|token)\b/i.test(x.title)), 'medals and tokens are left out');
  const s200 = c.sets.find((s) => s.key === 'cnb-cz-200');
  assert.ok(s200.refs.length > 100);
  const first = c.byRef.get('cnb:200-1993');
  assert.equal(first.title, 'Ústava České republiky');
  assert.ok(first.mintage > 0);
  assert.ok(c.sets.filter((s) => s.key.startsWith('ecb-2e-')).length >= 20);
  for (const r of c.byRef.keys()) assert.ok(REF.test(r), r);
});

test('search finds by words, nominal and year; commemoratives carry their mintage', () => {
  const holub = searchCoins({ q: '200 holub' }).coins;
  assert.ok(holub.length && holub.every((c) => c.value === 200));
  const lt = searchCoins({ q: '2 2024 litva' }).coins;
  assert.ok(lt.some((c) => c.ref.startsWith('ecb:2024-LT-')), 'a €2 commemorative by Czech country name');
  const r = call('GET coins/catalog', ann, {}, { q: 'Ústava' });
  const c = r.coins.find((x) => x.ref === 'cnb:200-1993');
  assert.equal(c.country, 'Česko');
  assert.equal(c.unit, 'Kč');
  assert.equal(c.year, 1993);
  assert.match(c.title, /^200 Kč Ústava České republiky \(1993\)$/);
  assert.equal(searchCoins({ q: 'xyzzy' }).total, 0);
  assert.equal(call('GET coins/coin', ann, {}, { ref: 'cnb:nothing' }).coin, null);
});

test('a Coins collection has its kind and template; items keep a valid catalog_ref', () => {
  const sp = call('POST collections', ann, { name: 'Mince', preset: 'coins', kind: 'custom' });
  assert.equal(sp.kind, 'coins', 'the preset decides the kind');
  assert.equal(sp.palette, 'indigo', 'the palette is what the form sends (here none)');
  const fields = call('GET collection', ann, {}, { sp: sp.id }).fields.map((f) => f.key);
  assert.deepEqual(fields, ['quality', 'grade', 'mint', 'material', 'diameter', 'weight', 'mintage']);
  const it = call('POST items', ann, { space: sp.id, title: '200 Kč Ústava', catalog_ref: 'cnb:200-1993', f_grade: '0 (UNC)' });
  assert.equal(it.catalog_ref, 'cnb:200-1993');
  const kept = call('POST items', ann, { id: it.id, note: 'v kapsli' });
  assert.equal(kept.catalog_ref, 'cnb:200-1993', 'an edit without the field keeps it');
  assert.equal(call('POST items', ann, { id: it.id, catalog_ref: '' }).catalog_ref, null);
  assert.throws(() => call('POST items', ann, { id: it.id, catalog_ref: 'http://x' }), /invalid_catalog_ref/);
  const presets = call('GET collections', ann).presets;
  assert.equal(presets.find((p) => p.key === 'coins').kind, 'coins');
  assert.ok(presets.filter((p) => p.key !== 'coins').every((p) => p.kind === 'custom'));
});

test('Chybí mi: sets count owned and wanted coins; Mám and Hledám create items from the catalogue', () => {
  const sp = call('POST collections', ann, { name: 'Pamětní', preset: 'coins' }).id;
  const before = call('GET coins/sets', ann, {}, { sp }).sets.find((s) => s.key === 'cnb-cz-200');
  assert.equal(before.owned, 0);
  assert.equal(before.from, 1993);
  const want = call('POST coins/mark', ann, { space: sp, ref: 'cnb:200-1994-II', state: 'wanted' });
  assert.equal(want.state, 'wanted');
  assert.equal(want.catalog_ref, 'cnb:200-1994-II');
  assert.equal(want.face_unit, 'Kč');
  assert.ok(want.fields.mintage > 0);
  assert.equal(call('POST coins/mark', ann, { space: sp, ref: 'cnb:200-1994-II', state: 'wanted' }).already, true);
  const got = call('POST coins/mark', ann, { space: sp, ref: 'cnb:200-1994-II', state: 'owned' });
  assert.equal(got.id, want.id, 'a wanted coin moves into the collection');
  assert.equal(got.state, 'owned');
  const euro = call('POST coins/mark', ann, { space: sp, ref: 'ecb:2024-LT-1' });
  assert.equal(euro.title, '2 € Litva 2024');
  assert.equal(euro.country, 'Litva');
  // A coin picked as its Wikidata type counts for the paired ČNB coin too.
  const holub = catalogue().byRef.get('cnb:200-2002-I') || [...catalogue().byRef.values()].find((c) => c.set === 'cnb-cz-200' && c.type);
  call('POST items', ann, { space: sp, title: 'Typ', catalog_ref: holub.type });
  const set = call('GET coins/set', ann, {}, { sp, key: 'cnb-cz-200' });
  assert.ok(set.coins.find((c) => c.ref === holub.ref).owned >= 1);
  assert.equal(set.coins.find((c) => c.ref === 'cnb:200-1994-II').owned, 1);
  const after = call('GET coins/sets', ann, {}, { sp }).sets.find((s) => s.key === 'cnb-cz-200');
  assert.ok(after.owned >= 2);
  const other = call('POST collections', ann, { name: 'Odznaky', preset: 'pins' }).id;
  assert.throws(() => call('GET coins/sets', ann, {}, { sp: other }), /not_a_coin_collection/);
  assert.throws(() => call('POST coins/mark', ann, { space: sp, ref: 'cnb:x' }), /coin_not_found/);
});

test('the catalogue covers the world: country names from Wikidata, euro and pfennig searches', () => {
  const c = catalogue();
  assert.ok(c.types.filter((x) => x.kind === 'type').length > 100000);
  assert.ok(Object.keys(c.countries).length > 200);
  assert.ok(searchCoins({ q: '50 pfennig' }).coins.every((x) => x.country === 'DE' || /pfennig/i.test(x.title)));
  assert.ok(searchCoins({ q: '2 euro 2024 litva' }).coins.some((x) => x.ref.startsWith('ecb:2024-LT-')));
  const v = call('GET coins/catalog', ann, {}, { q: '50 pfennig' }).coins[0];
  assert.equal(v.country, 'Německo');
});
