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
