import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
const dir = mkdtempSync(join(tmpdir(), 'poke-jp-'));
process.env.POKELANDIA_DB = join(dir, 'db.sqlite');
process.env.POKELANDIA_DATA = dir;
const gz = (name, value) => writeFileSync(join(dir, name), gzipSync(JSON.stringify(value)));
writeFileSync(join(dir, 'fixing.json'), readFileSync(new URL('../data/fixing.json', import.meta.url)));
gz('species.json.gz', {
  species: [
    { dex: 6, name: 'Charizard', gen: 1, names: { de: 'Glurak', fr: 'Dracaufeu', ja: 'リザードン' } },
    { dex: 25, name: 'Pikachu', gen: 1, names: { de: 'Pikachu', ja: 'ピカチュウ' } },
  ],
});
gz('card-traits.json.gz', {
  cards: {
    'e-1': { dex: [6], names: { de: 'Glurak-ex', fr: 'Dracaufeu-ex' } },
    'e-2': { dex: [25], names: { de: 'Pikachu', fr: 'Pikachu' } },
  },
});
gz('jp-catalog.json.gz', {
  version: 'test',
  details: ['SV'],
  series: [
    { id: 'PMCG', name: 'ポケットモンスターカードゲーム', sets: ['PMCG1'] },
    { id: 'SV', name: 'スカーレット&バイオレット', sets: ['SV2a'] },
  ],
  sets: [
    { id: 'PMCG1', name: '第1弾', series: 'PMCG', released: '1996-10-20', total: 2 },
    { id: 'SV2a', name: 'ポケモンカード151', series: 'SV', released: '2023-06-16', total: 2 },
  ],
  cards: [
    ['PMCG1-1', 'PMCG1', '1', 'リザードン', null, null, null, null, null, null],
    ['PMCG1-2', 'PMCG1', '2', 'エネルギー', null, null, null, null, null, null],
    ['SV2a-006', 'SV2a', '006', 'リザードンex', 'https://assets.tcgdex.net/ja/SV/SV2a/006', 'Double rare', [6], 'PLANETA', ['holo'], { eur: 10, at: '2026-11-21' }],
    ['SV2a-025', 'SV2a', '025', 'ピカチュウ', null, 'Common', [25], 'Kurumitsu', ['normal', 'reverse'], { eur: 0.5, at: '2026-11-21' }],
  ],
});
const { db, run, changeQuantity } = await import('../server/db.mjs');
const { upsertSet, importRows } = await import('../server/importer.mjs');
const { setList, cardList, dashboard, exportInventory, options } = await import('../server/catalog.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');
const { cardCopies } = await import('../server/v2/copies.mjs');

const src = 'https://example.test/fixture';
const call = (key, u, q = {}, b = {}) => routes.get(key).fn({ u, q, b });
let u;
before(() => {
  upsertSet({ id: 'e', code: 'ENG', name: 'English Set', series: 'Test', released: '2026-01-01', source: src });
  importRows('fixture', [
    { kind: 'card', id: 'e-1', set_id: 'e', number: '1', name: 'Charizard ex', source: src },
    { kind: 'printing', id: 'e-1:N', card_id: 'e-1', variant: 'Normal', source: src },
    { kind: 'card', id: 'e-2', set_id: 'e', number: '2', name: 'Pikachu', source: src },
    { kind: 'printing', id: 'e-2:N', card_id: 'e-2', variant: 'Normal', source: src },
  ]);
  u = Number(run("INSERT INTO users(handle,password) VALUES('erika','x')").lastInsertRowid);
  const album = Number(run("INSERT INTO albums(user_id,name) VALUES(?,'A')", u).lastInsertRowid);
  changeQuantity(u, 'e-1:N', album, 1);
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('Japanese sets list every era with progress; details only for the pilot series', () => {
  call('POST jp-holding', u, {}, { card: 'SV2a-006', variant: 'holo', delta: 2 });
  call('POST jp-holding', u, {}, { card: 'PMCG1-1', variant: 'normal', delta: 1 });
  const s = call('GET jp-sets', u, { currency: 'EUR' });
  assert.deepEqual(
    s.series.map((x) => [x.id, x.detailed]),
    [
      ['SV', true],
      ['PMCG', false],
    ],
  );
  assert.equal(s.series[0].sets[0].owned, 1);
  assert.deepEqual(s.owned, { cards: 3, distinct: 2, value: 20, priced: 2 });
  const set = call('GET jp-set', u, { id: 'SV2a', currency: 'EUR' });
  const zard = set.cards.find((c) => c.id === 'SV2a-006');
  assert.deepEqual([zard.qty, zard.owned.holo, zard.en[0], zard.value, zard.variants.join()], [2, 2, 'Charizard', 10, 'holo']);
  assert.equal(set.value, 20);
  // Variants follow TCGdex; cards without details accept the normal variant.
  assert.throws(() => call('POST jp-holding', u, {}, { card: 'SV2a-006', variant: 'reverse', delta: 1 }), /invalid_choice/);
  assert.throws(() => call('POST jp-holding', u, {}, { card: 'XX-1', variant: 'normal', delta: 1 }), /card_not_found/);
  assert.deepEqual(call('POST jp-holding', u, {}, { card: 'SV2a-006', variant: 'holo', delta: -5 }), { card: 'SV2a-006', variant: 'holo', qty: 0 });
  assert.equal(call('POST jp-holding', u, {}, { card: 'SV2a-006', variant: 'holo', qty: 1 }).qty, 1);
});

test('search finds English cards by German or French names and Pokémon in any language', () => {
  const glurak = call('GET search-all', u, { q: 'glurak' });
  assert.deepEqual(glurak.en.map((c) => c.id), ['e-1']);
  assert.equal(glurak.en[0].matched.lang, 'de');
  assert.equal(glurak.en[0].copies, 1);
  assert.deepEqual(glurak.jp.map((c) => c.id).sort(), ['SV2a-006'], 'Japanese cards via the Pokédex number');
  // Japanese name in katakana or hiragana, and set + number.
  const ja = call('GET search-all', u, { q: 'りざーどん' });
  assert.deepEqual(ja.species.map((s) => s.dex), [6]);
  assert.deepEqual(ja.jp.map((c) => c.id).sort(), ['PMCG1-1', 'SV2a-006']);
  assert.deepEqual(call('GET search-all', u, { q: 'SV2a 25' }).jp.map((c) => c.id), ['SV2a-025']);
  assert.throws(() => call('GET search-all', u, { q: 'x' }), /query_too_short/);
  // jp=0 (Japanese cards switched off in the app) skips the Japanese catalogue, English stays.
  const off = call('GET search-all', u, { q: 'りざーどん', jp: '0' });
  assert.deepEqual(off.jp, []);
  assert.deepEqual(off.species.map((s) => s.dex), [6]);
  assert.deepEqual(off.en.map((c) => c.id), ja.en.map((c) => c.id));
  assert.deepEqual(call('GET jp-species', u, { dex: 25 }).map((c) => c.id), ['SV2a-025']);
  // Card page chips carry the localized names.
  assert.deepEqual(cardCopies(u, 'e-1').traits.names, { de: 'Glurak-ex', fr: 'Dracaufeu-ex' });
});

test('V1 endpoints never return Japanese sets or cards', () => {
  const sets = setList(u).sets || setList(u);
  const ids = JSON.stringify(sets);
  assert.ok(!/SV2a|PMCG1/.test(ids));
  for (const q of [{ q: 'リザードン' }, { q: 'SV2a' }, {}]) assert.ok(!/SV2a|PMCG1|リザードン/.test(JSON.stringify(cardList(u, q))));
  const d = JSON.stringify(dashboard(u));
  assert.ok(!/SV2a|PMCG1/.test(d));
  assert.ok(!/SV2a|PMCG1/.test(JSON.stringify(exportInventory(u))));
  assert.ok(!/SV2a|PMCG1/.test(JSON.stringify(options(u))));
  assert.equal(db.prepare("SELECT count(*) n FROM sets WHERE id IN ('SV2a','PMCG1')").get().n, 0);
  assert.equal(db.prepare("SELECT count(*) n FROM cards WHERE id LIKE 'SV2a-%' OR id LIKE 'PMCG1-%'").get().n, 0);
});
