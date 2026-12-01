import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
const dir = mkdtempSync(join(tmpdir(), 'poke-dex-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
process.env.RARITYFOLIO_DATA = dir;
const gz = (name, value) => writeFileSync(join(dir, name), gzipSync(JSON.stringify(value)));
gz('species.json.gz', {
  species: [
    { dex: 1, name: 'Bulbasaur', gen: 1 },
    { dex: 25, name: 'Pikachu', gen: 1 },
    { dex: 197, name: 'Umbreon', gen: 2 },
  ],
});
const extraTraits = {};
for (let n = 1; n <= 301; n++) extraTraits['artist-' + n] = { illustrator: 'Test Artist ' + String(n).padStart(3, '0') };
for (let n = 1; n <= 601; n++) extraTraits['large-' + n] = { illustrator: 'Large Portfolio' };
gz('card-traits.json.gz', {
  cards: {
    ...extraTraits,
    'd-1': { dex: [1], illustrator: 'Mitsuhiro Arita' },
    'd-2': { dex: [25], illustrator: 'Mitsuhiro Arita' },
    'd-3': { dex: [25], illustrator: 'Atsuko Nishida' },
    'd-4': { dex: [197], illustrator: 'Atsuko Nishida' },
  },
});
gz('card-types.json.gz', { types: { 'd-1': 'Grass', 'd-2': 'Lightning', 'd-3': 'Lightning', 'd-4': 'Darkness' }, trainer: { 'd-5': 'Supporter' }, energy: {} });
const { db, run, changeQuantity } = await import('../server/db.mjs');
const { upsertSet, importRows } = await import('../server/importer.mjs');
const { dexBinder, speciesPage, artists, artistPage, binderPlan } = await import('../server/v2/dex.mjs');
const { cardCopies } = await import('../server/v2/copies.mjs');
const { routes } = await import('../server/v2/routes.mjs');

const src = 'https://example.test/fixture';
let u, album;
before(() => {
  upsertSet({ id: 'd', code: 'DEX', name: 'Dex Set', series: 'Test', source: src });
  const rows = [];
  for (const [id, n, name] of [['d-1', '1', 'Bulbasaur'], ['d-2', '2', 'Pikachu'], ['d-3', '3', 'Pikachu V'], ['d-4', '4', 'Umbreon'], ['d-5', '5', "Professor's Research"]]) {
    rows.push({ kind: 'card', id, set_id: 'd', number: n, name, source: src });
    rows.push({ kind: 'printing', id: id + ':N', card_id: id, variant: 'Normal', source: src });
  }
  importRows('fixture', rows);
  run("INSERT INTO prices(printing_id,amount,currency,observed,source) VALUES('d-1:N',0.5,'USD','2026-11-20',?)", src);
  run("INSERT INTO prices(printing_id,amount,currency,observed,source) VALUES('d-4:N',30,'USD','2026-11-20',?)", src);
  u = Number(run("INSERT INTO users(handle,password) VALUES('brock','x')").lastInsertRowid);
  album = Number(run("INSERT INTO albums(user_id,name) VALUES(?,'Dex')", u).lastInsertRowid);
  changeQuantity(u, 'd-2:N', album, 1);
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('Pokédex binder counts species owned and prices the cheapest missing card', () => {
  const d = dexBinder(u, 'USD');
  assert.equal(d.total, 3);
  assert.equal(d.owned, 1);
  const pika = d.species.find((s) => s.dex === 25);
  assert.equal(pika.owned, 1);
  assert.equal(pika.cards, 2);
  assert.equal(pika.card.id, 'd-2');
  const bulba = d.species.find((s) => s.dex === 1);
  assert.equal(bulba.owned, 0);
  assert.equal(bulba.cheapest, 0.5);
  assert.deepEqual(d.gens, [
    { gen: 1, total: 2, owned: 1 },
    { gen: 2, total: 1, owned: 0 },
  ]);
});

test('species and illustrator pages list cards with ownership', () => {
  const p = speciesPage(u, 25, 'USD');
  assert.equal(p.species.name, 'Pikachu');
  assert.deepEqual(p.cards.map((c) => [c.id, c.copies]).sort(), [['d-2', 1], ['d-3', 0]]);
  const list = artists(u, '');
  assert.deepEqual(list[0], { name: 'Mitsuhiro Arita', cards: 2, owned: 1 });
  assert.equal(artists(u, 'nish').length, 1);
  assert.equal(artistPage(u, 'Atsuko Nishida', 'USD').cards.length, 2);
  assert.throws(() => artistPage(u, 'Nobody', 'USD'), /artist_not_found/);
  const traits = cardCopies(u, 'd-3').traits;
  assert.deepEqual(traits, { species: [{ dex: 25, name: 'Pikachu' }], illustrator: 'Atsuko Nishida' });
});

test('U07 artist lists past 300 and portfolios past 600 stay reachable', () => {
  const search = (page) => routes.get('GET artists').fn({ u, q: { q: 'Test Artist', page } });
  assert.equal(search(1).total, 301);
  assert.deepEqual(search(6).items.map((r) => r.name), ['Test Artist 301']);
  const rows = Array.from({ length: 601 }, (_, i) => ({
    kind: 'card', id: 'large-' + (i + 1), set_id: 'dxlarge', number: String(i + 1), name: 'Large ' + (i + 1), source: src,
  }));
  upsertSet({ id: 'dxlarge', code: 'LGE', name: 'Large Portfolio', series: 'Test', source: src });
  importRows('large-portfolio', rows);
  const result = (page) => routes.get('GET artist').fn({ u, q: { name: 'Large Portfolio', page, currency: 'USD' } });
  assert.equal(result(1).total, 601);
  const pages = Array.from({ length: 11 }, (_, i) => result(i + 1).cards.map((c) => c.id));
  assert.equal(new Set(pages.flat()).size, 601);
  assert.deepEqual(pages[10], ['large-601']);
});

test('binder plan lays out pages by pocket size and filters', () => {
  const dex = binderPlan(u, { source: 'dex', pocket: 4 });
  assert.equal(dex.total, 3);
  assert.equal(dex.pages.length, 1);
  assert.equal(dex.pages[0][1].label, '#0025 Pikachu');
  const set = binderPlan(u, { source: 'set:d', pocket: 9, order: 'name' });
  assert.deepEqual(set.pages[0].map((s) => s.name), ['Bulbasaur', 'Pikachu', 'Pikachu V', "Professor's Research", 'Umbreon']);
  assert.equal(set.owned, 1);
  const missing = binderPlan(u, { source: 'set:d', show: 'missing' });
  assert.equal(missing.pages.flat().length, 4);
  const albumPlan = binderPlan(u, { source: 'album:' + album });
  assert.deepEqual(albumPlan.pages.flat().map((s) => s.id), ['d-2']);
  assert.equal(binderPlan(u, { source: 'illustrator:Atsuko Nishida', order: 'dex' }).pages[0][0].id, 'd-3');
  assert.throws(() => binderPlan(u, { source: 'album:999' }), /album_not_found/);
  assert.throws(() => binderPlan(u, { source: 'nonsense' }), /invalid_choice/);
});

test('binder plan for players: type filters, type order and a page per type', () => {
  const all = binderPlan(u, { source: 'set:d', pocket: 4 });
  assert.deepEqual(all.facets.types, { Grass: 1, Lightning: 2, Darkness: 1 });
  assert.deepEqual(all.facets.supers, { pokemon: 4, trainer: 1 });
  assert.deepEqual(binderPlan(u, { source: 'set:d', type: 'Lightning' }).pages.flat().map((s) => s.id), ['d-2', 'd-3']);
  assert.deepEqual(binderPlan(u, { source: 'set:d', super: 'trainer' }).pages.flat().map((s) => s.id), ['d-5']);
  assert.deepEqual(binderPlan(u, { source: 'set:d', trainer: 'Supporter' }).pages.flat().map((s) => s.id), ['d-5']);
  const byType = binderPlan(u, { source: 'set:d', order: 'type', pocket: 4 });
  assert.deepEqual(byType.pages.flat().map((s) => s.id), ['d-1', 'd-2', 'd-3', 'd-4', 'd-5'], 'Grass, Lightning, Darkness, then trainers');
  const grouped = binderPlan(u, { source: 'set:d', order: 'type', group: 'type', pocket: 9 });
  assert.deepEqual(grouped.pages.map((p) => p.map((s) => s.id)), [['d-1'], ['d-2', 'd-3'], ['d-4'], ['d-5']]);
  assert.deepEqual(grouped.labels, ['Grass', 'Lightning', 'Darkness', 'Supporter']);
  assert.equal(binderPlan(u, { source: 'set:d', type: 'Nonsense' }).filters.type, null);
});
