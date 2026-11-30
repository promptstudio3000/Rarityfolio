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
  const r = call('GET coins/catalog', ann, {}, { q: 'Ústava', lang: 'cs' });
  const c = r.coins.find((x) => x.ref === 'cnb:200-1993');
  assert.equal(c.country, 'Česko');
  assert.equal(c.unit, 'Kč');
  assert.equal(c.year, 1993);
  assert.match(c.title, /^200 Kč Ústava České republiky \(1993\)$/);
  assert.equal(searchCoins({ q: 'xyzzy' }).total, 0);
  assert.equal(call('GET coins/coin', ann, {}, { ref: 'cnb:nothing' }).coin, null);
});

test('the catalogue covers the world and leaves tokens, medals and play money out', () => {
  const types = catalogue().types.filter((x) => x.kind === 'type');
  const countries = new Set(types.map((x) => x.country));
  assert.ok(countries.size > 200, 'countries: ' + countries.size);
  for (const cc of ['CA', 'AU', 'DE', 'FR', 'JP', 'IN', 'MX', 'PL']) assert.ok(types.filter((x) => x.country === cc).length > 500, cc);
  assert.ok(!types.some((x) => /\b(play money|spielgeld|banknote|gaming token)\b/i.test(x.title)), 'never a coin');
  assert.ok(!types.some((x) => x.value == null && /\b(token|medal)\b/i.test(x.title)), 'a token without face value');
});

test('search understands country names in other languages', () => {
  for (const q of ['deutschland 2 mark', 'allemagne 2 mark', 'niemcy 2 mark']) {
    const r = searchCoins({ q }).coins;
    assert.ok(r.length && r.every((c) => c.country === 'DE'), q);
  }
  const jp = searchCoins({ q: 'japon 100 yen' }).coins;
  assert.ok(jp.length && jp.every((c) => c.country === 'JP'));
  const named = (q, lang, code) => call('GET coins/catalog', ann, {}, { q, lang }).coins.find((c) => c.code === code)?.country;
  assert.equal(named('japan 100 yen', 'de', 'JP'), 'Japan');
  assert.equal(named('germany 2 mark', 'es', 'DE'), 'Alemania');
  assert.equal(named('germany 2 mark', 'en', 'DE'), 'Germany');
  assert.equal(named('germany 2 mark', 'ja', 'DE'), 'ドイツ');
});

test('the Coins template is English with the international grades, Czech for a Czech collector', () => {
  const en = call('POST collections', ann, { name: 'Coins', preset: 'coins' });
  const f = call('GET collection', ann, {}, { sp: en.id }).fields;
  assert.equal(f.find((x) => x.key === 'grade').label, 'Grade');
  assert.ok(f.find((x) => x.key === 'grade').options.includes('Very fine (VF)'));
  assert.ok(f.find((x) => x.key === 'material').options.includes('silver'));
  assert.equal(f.find((x) => x.key === 'mintage').unit, 'pcs');
  const cz = call('POST collections', ann, { name: 'Mince', preset: 'coins', lang: 'cs' });
  const g = call('GET collection', ann, {}, { sp: cz.id }).fields;
  assert.equal(g.find((x) => x.key === 'grade').label, 'Zachovalost');
  assert.ok(g.find((x) => x.key === 'grade').options.includes('1 (aUNC)'));
  assert.ok(g.find((x) => x.key === 'material').options.includes('stříbro'));
  assert.ok(call('GET collections', ann, {}, { lang: 'en' }).presets.find((p) => p.key === 'coins').fields.includes('Grade'));
});

test('a Coins collection has its kind and template; items keep a valid catalog_ref', () => {
  const sp = call('POST collections', ann, { name: 'Mince', preset: 'coins', kind: 'custom' });
  assert.equal(sp.kind, 'coins', 'the preset decides the kind');
  assert.equal(sp.palette, 'indigo', 'the palette is what the form sends (here none)');
  const fields = call('GET collection', ann, {}, { sp: sp.id }).fields.map((f) => f.key);
  assert.deepEqual(fields, ['quality', 'grade', 'mint', 'material', 'diameter', 'weight', 'mintage']);
  const it = call('POST items', ann, { space: sp.id, title: '200 Kč Ústava', catalog_ref: 'cnb:200-1993', f_grade: 'Uncirculated (UNC / MS)' });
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
  assert.equal(euro.title, '2 € Lithuania 2024');
  assert.equal(euro.country, 'Lithuania');
  const cs = call('POST coins/mark', ann, { space: sp, ref: 'ecb:2023-LT-1', lang: 'cs' });
  assert.equal(cs.title, '2 € Litva 2023');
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
  const v = call('GET coins/catalog', ann, {}, { q: '50 pfennig', lang: 'cs' }).coins[0];
  assert.equal(v.country, 'Německo');
});

test('Missing: US Mint series (state quarters, America the Beautiful, American Women, Presidential $1)', () => {
  const sp = call('POST collections', ann, { name: 'US coins', preset: 'coins' }).id;
  const sets = call('GET coins/sets', ann, {}, { sp }).sets.filter((s) => s.country === 'US');
  assert.deepEqual(sets.map((s) => [s.key, s.total]), [['usm-sq', 56], ['usm-atb', 56], ['usm-aw', 20], ['usm-pd', 40]]);
  assert.equal(sets[0].from, 1999);
  assert.equal(sets[0].by, 'U.S. Mint');
  const set = call('GET coins/set', ann, {}, { sp, key: 'usm-sq' });
  assert.equal(set.coins[0].name, 'Delaware');
  assert.equal(set.coins[0].title, '$0.25 Delaware (1999)');
  assert.equal(set.coins.at(-1).name, 'Northern Mariana Islands');
  const got = call('POST coins/mark', ann, { space: sp, ref: 'usm:sq-1999-1' });
  assert.equal(got.country, 'United States');
  assert.equal(got.face_unit, '$');
  assert.equal(got.face_value, 0.25);
  assert.equal(call('GET coins/sets', ann, {}, { sp }).sets.find((s) => s.key === 'usm-sq').owned, 1);
  assert.equal(searchCoins({ q: 'delaware quarter' }).coins[0].ref, 'usm:sq-1999-1');
  for (const r of catalogue().byRef.keys()) assert.ok(REF.test(r), r);
});

test('Missing: Royal Mint and Royal Canadian Mint series', () => {
  const sp = call('POST collections', ann, { name: 'UK and Canada', preset: 'coins' }).id;
  const sets = call('GET coins/sets', ann, {}, { sp }).sets;
  const total = (k) => sets.find((s) => s.key === k)?.total;
  assert.equal(total('rm-oly'), 29);
  assert.equal(total('rm-bp'), 13);
  assert.equal(total('rm-pad'), 4);
  assert.equal(total('rm-shd'), 7);
  assert.equal(total('rcm-c125'), 12);
  assert.equal(sets.find((s) => s.key === 'rm-oly').by, 'Royal Mint');
  const shield = call('GET coins/set', ann, {}, { sp, key: 'rm-shd' }).coins;
  assert.deepEqual(shield.map((c) => c.value), [0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1], 'each coin of the shield its own value');
  const got = call('POST coins/mark', ann, { space: sp, ref: 'rm:oly-2011-2' });
  assert.equal(got.title, '£0.50 Archery (2011)');
  assert.equal(got.face_unit, '£');
  assert.equal(got.country, 'United Kingdom');
  assert.equal(call('POST coins/mark', ann, { space: sp, ref: 'rcm:c125-1992-6' }).country, 'Canada');
  assert.equal(searchCoins({ q: 'olympic 50p archery' }).coins[0].ref, 'rm:oly-2011-2');
});

test('Missing: Australian commemoratives, the other UK 50p, mintages from Wikipedia', () => {
  const sp = call('POST collections', ann, { name: 'Australia', preset: 'coins' }).id;
  const sets = call('GET coins/sets', ann, {}, { sp }).sets;
  for (const k of ['ram-c2', 'ram-c1', 'ram-c50', 'rm-c50']) assert.ok(sets.find((s) => s.key === k)?.total > 20, k);
  const c2 = call('GET coins/set', ann, {}, { sp, key: 'ram-c2' });
  assert.equal(c2.set.data, 'Wikipedia');
  assert.equal(c2.set.by, 'Royal Australian Mint');
  assert.match(c2.coins[0].title, /^\$2 Remembrance Day/);
  assert.ok(c2.coins.filter((c) => c.mintage > 0).length > 60, 'mintages');
  const sq = call('GET coins/set', ann, {}, { sp, key: 'usm-sq' }).coins;
  assert.equal(sq[0].mintage, 373400000 + 401424000, 'Philadelphia + Denver');
  const aw = call('GET coins/set', ann, {}, { sp, key: 'usm-aw' }).coins;
  assert.equal(aw.find((c) => c.year === 2024 && c.order === '1').name, 'Dr. Pauli Murray', 'the Mint\'s release order');
  const uk = call('GET coins/set', ann, {}, { sp, key: 'rm-c50' }).coins;
  assert.ok(!uk.some((c) => /Beatrix Potter|Paddington|Olympics/.test(c.name)), 'those have their own sets');
  assert.equal(call('POST coins/mark', ann, { space: sp, ref: c2.coins[0].ref }).country, 'Australia');
});
