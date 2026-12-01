// Magic: The Gathering in the main catalogue (server/mtg-catalogue.mjs, design/SBIRKY-VRSTVY.md kap. 12).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
const dir = mkdtempSync(join(tmpdir(), 'rf-mtg-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
process.env.RARITYFOLIO_DATA = dir;
process.env.RARITYFOLIO_GAMES = 'mtg';
const gz = (name, value) => writeFileSync(join(dir, name), gzipSync(JSON.stringify(value)));
writeFileSync(join(dir, 'fixing.json'), readFileSync(new URL('../data/fixing.json', import.meta.url)));
const SID = (n) => '0000000' + n + '-0000-4000-8000-000000000000';
const LANGS = ['en', 'ja', 'fr', 'de'];
// [scryfall_id, set, number, name, rarity, cardmarket_id, artist, finishes, langs, flags, anyFinishes]
gz('mtg-catalog.json.gz', {
  version: 'mtg-test-1',
  langs: LANGS,
  sets: [
    ['lea', 'Limited Edition Alpha', 'core', '1993-08-05', null, 295],
    ['2x2', 'Double Masters 2022', 'masters', '2022-07-08', null, 577],
  ],
  cards: [
    [SID(1), 'lea', '161', 'Lightning Bolt', 'common', 101, 'Christopher Rush', 1, 1 | 8, 0, 1, 0, 0, "", 0, { en: 1, de: 1 }, 'en'],
    [SID(2), '2x2', '117', 'Lightning Bolt', 'uncommon', 102, 'Christopher Moeller', 3, 1 | 2 | 4 | 8, 0, 3, 0, 0, "", 0, { en: 3, de: 3, ja: 3, fr: 3 }, 'en'],
    [SID(3), '2x2', '400', "Warrior's Oath", 'rare', 103, 'Some Artist', 4, 1, 0, 4],
    [SID(4), '2x2', '500', 'Twin A', 'rare', 104, 'A', 1, 1, 0, 1],
    [SID(5), '2x2', '501', 'Twin B', 'rare', 104, 'B', 1, 1, 0, 1],
    [SID(6), 'lea', '232', 'Mountain', 'common', null, 'Douglas Shuler', 1, 1, 1, 1],
  ],
});
gz('mtg-prices.json.gz', {
  version: 'cm1-2026-11-29',
  created: '2026-11-29T01:00:00.000Z',
  prices: [
    [101, 'trend', 900, null, null],
    [102, 'trend', 0.3, 'trend', 0.8],
    [103, 'trend', 3.2, 'trend', 22.75],
    [104, 'trend', 50, null, null],
  ],
});

const { db, run, one, all, withLanguages, changeQuantity } = await import('../server/db.mjs');
const { seed } = await import('../server/seed.mjs');
const { upsertSet, importRows } = await import('../server/importer.mjs');
const { setList, options } = await import('../server/catalog.mjs');
const mtg = await import('../server/mtg-catalogue.mjs');
const price = (id) => one("SELECT amount FROM prices WHERE printing_id=? ORDER BY observed DESC,id DESC LIMIT 1", id)?.amount ?? null;
let u;
before(() => {
  upsertSet({ id: 'e', code: 'ENG', name: 'English Set', series: 'Test', released: '2026-01-01', source: 'https://example.test' });
  importRows('fixture', [
    { kind: 'card', id: 'e-1', set_id: 'e', number: '1', name: 'Pikachu', source: 'https://example.test' },
    { kind: 'printing', id: 'e-1:N', card_id: 'e-1', variant: 'Normal', source: 'https://example.test' },
  ]);
  seed();
  u = Number(run("INSERT INTO users(handle,password) VALUES('jace','x')").lastInsertRowid);
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('seed loads Magic sets, cards and default-language printings with prefixed ids', () => {
  assert.equal(one("SELECT game FROM set_games WHERE set_id='mtg-lea'").game, 'mtg');
  assert.equal(one("SELECT name FROM sets WHERE id='mtg-2x2'").name, 'Double Masters 2022');
  const bolt = one("SELECT * FROM cards WHERE id='mtg-2x2-117'");
  assert.equal(bolt.image, 'https://cards.scryfall.io/normal/front/0/0/' + SID(2) + '.jpg');
  assert.equal(bolt.source, 'https://scryfall.com/card/2x2/117');
  assert.deepEqual(
    all("SELECT id FROM printings WHERE card_id='mtg-2x2-117' ORDER BY id").map((r) => r.id),
    ['mtg-2x2-117:Foil:', 'mtg-2x2-117:Nonfoil:'],
    'Etched only on demand: the default print has nonfoil and foil',
  );
  assert.equal(one("SELECT count(*) n FROM printings WHERE lang<>'en' AND id LIKE 'mtg-%'").n, 0);
  assert.equal(one("SELECT count(*) n FROM set_games WHERE set_id='e'").n, 0, 'Pokémon sets have no row');
});

test('the request game keeps the catalogue inside it; Pokémon by default', () => {
  const ids = () => setList(null).map((s) => s.id).sort();
  assert.deepEqual(ids(), ['e'], 'outside a request: Pokémon only');
  assert.deepEqual(withLanguages(false, ids, 'mtg'), ['mtg-2x2', 'mtg-lea']);
  assert.deepEqual(withLanguages(true, ids, 'nonsense'), ['e'], 'an unknown game falls back to Pokémon');
  assert.equal(withLanguages(false, () => one("SELECT lang_hidden('e-1') h").h, 'mtg'), 1);
  assert.equal(one("SELECT game_of('mtg-lea-161:Nonfoil:') g").g, 'mtg');
  const sets = withLanguages(false, () => options(null).sets.map((s) => s.id), 'mtg');
  assert.ok(sets.includes('mtg-lea') && !sets.includes('e'));
});

test('Cardmarket prices by finish: foil column for foil and etched-only, none for a shared product', () => {
  assert.equal(price('mtg-lea-161:Nonfoil:'), 900);
  assert.equal(price('mtg-2x2-117:Nonfoil:'), 0.3);
  assert.equal(price('mtg-2x2-117:Foil:'), 0.8);
  assert.equal(price('mtg-2x2-400:Etched:'), 22.75, 'etched-only print is priced in the foil column');
  assert.equal(price('mtg-2x2-500:Nonfoil:'), null, 'two prints share product 104');
  assert.equal(price('mtg-lea-232:Nonfoil:'), null, 'no Cardmarket product');
  const row = one("SELECT source,seller FROM prices WHERE printing_id='mtg-lea-161:Nonfoil:'");
  assert.equal(row.source, mtg.GUIDE_URL + '#trend');
  assert.equal(row.seller, 'https://www.cardmarket.com/en/Magic/Products?idProduct=101');
});

test('printings in other languages and finishes are created on demand, with the price', () => {
  assert.equal(mtg.ensurePrinting('mtg-2x2-117', 'Foil', 'de'), 'mtg-2x2-117:Foil::de');
  assert.equal(one("SELECT lang FROM printings WHERE id='mtg-2x2-117:Foil::de'").lang, 'de');
  assert.equal(price('mtg-2x2-117:Foil::de'), 0.8, 'the guide is per product, so every language has its price');
  assert.equal(mtg.ensurePrinting('mtg-2x2-117', 'Foil', 'ja'), 'mtg-2x2-117:Foil::ja');
  assert.equal(mtg.ensurePrinting('mtg-lea-161', 'Nonfoil', 'ja'), null, 'Alpha was never printed in Japanese');
  assert.equal(mtg.ensurePrinting('mtg-lea-161', 'Foil', 'en'), null, 'no foil in Alpha');
  assert.equal(mtg.ensurePrinting('mtg-2x2-117', 'Holo', 'en'), null);
  assert.equal(mtg.ensurePrinting('e-1', 'Foil', 'en'), null);
});

test('history stays only for printings someone follows; the rest keep the latest price', () => {
  const album = Number(run("INSERT INTO albums(user_id,name) VALUES(?,'A')", u).lastInsertRowid);
  changeQuantity(u, 'mtg-lea-161:Nonfoil:', album, 1);
  const next = (created, a, b) =>
    mtg.saveMtgPrices({ created, prices: [[101, 'trend', a, null, null], [102, 'trend', b, 'trend', 0.8], [103, 'trend', 3.2, 'trend', 22.75]] });
  next('2026-11-30T01:00:00.000Z', 950, 0.35);
  const r = next('2026-12-01T01:00:00.000Z', 1000, 0.4);
  assert.ok(r.pruned > 0);
  const rows = (id) => all('SELECT amount FROM prices WHERE printing_id=? ORDER BY observed', id).map((x) => x.amount);
  assert.deepEqual(rows('mtg-lea-161:Nonfoil:'), [900, 950, 1000], 'held: full history');
  assert.deepEqual(rows('mtg-2x2-117:Nonfoil:'), [0.4], 'nobody follows it: latest only');
  assert.deepEqual(rows('mtg-2x2-117:Foil:'), [0.8], 'unchanged price writes no new row');
  assert.deepEqual(rows('e-1:N'), [], 'Pokémon untouched');
});

test('the card detail credit: artist, Scryfall link, languages, finishes, card size', () => {
  const c = mtg.mtgCard('mtg-2x2-117');
  assert.equal(c.artist, 'Christopher Moeller');
  assert.equal(c.scryfall, 'https://scryfall.com/card/2x2/117');
  assert.deepEqual(c.langs, ['en', 'ja', 'fr', 'de']);
  assert.deepEqual(c.finishes, ['Nonfoil', 'Foil']);
  assert.deepEqual(c.size_mm, [63, 88]);
  assert.match(c.credit, /Scryfall/);
  assert.equal(mtg.mtgCard('mtg-lea-232').back, 'https://cards.scryfall.io/large/back/0/0/' + SID(6) + '.jpg');
  assert.equal(mtg.mtgCard('e-1'), null);
});

test('the daily refresh reads the Cardmarket guide, keeps linked products, skips an unchanged build', async () => {
  const body = {
    createdAt: '2026-12-02T02:43:59+0100',
    priceGuides: [
      { idProduct: 101, trend: 1100, avg: 1000 },
      { idProduct: 999, trend: 5 },
      { idProduct: 102, trend: 0, avg30: 0.45, 'trend-foil': 0.9 },
    ],
  };
  const fetchImpl = async () => ({ ok: true, status: 200, headers: new Map([['last-modified', 'x']]), json: async () => body });
  const r = await mtg.refreshMtgPrices({ fetchImpl });
  assert.equal(r.observed, '2026-12-02T01:43:59.000Z');
  assert.equal(price('mtg-lea-161:Nonfoil:'), 1100);
  assert.equal(price('mtg-2x2-117:Nonfoil:'), 0.45, 'average when there is no trend');
  assert.equal(one('SELECT count(*) n FROM mtg_guide WHERE product_id=999').n, 0);
  assert.deepEqual(await mtg.refreshMtgPrices({ fetchImpl }), { skipped: 'current' });
});

test('Radar, wishlist and the Pokémon scanner stay inside the active game', async () => {
  const { radar } = await import('../server/market.mjs');
  const { wishlist } = await import('../server/wishlist.mjs');
  const { identify } = await import('../server/scan.mjs');
  const news = (game) => withLanguages(false, () => radar(u).news.map((s) => s.id), game);
  assert.ok(news('pokemon').every((id) => !id.startsWith('mtg-')));
  assert.ok(news('mtg').length && news('mtg').every((id) => id.startsWith('mtg-')));
  const chase = withLanguages(false, () => radar(u).chase.map((c) => c.id), 'pokemon');
  assert.ok(chase.every((id) => !id.startsWith('mtg-')), 'the 1 100 € Alpha Bolt is not a Pokémon chase card');
  const wl = (game) => withLanguages(false, () => wishlist(u, { q: 'Bolt' }), game);
  assert.equal(JSON.stringify(wl('pokemon')).includes('mtg-'), false);
  assert.equal(JSON.stringify(wl('mtg')).includes('mtg-2x2-117'), true);
  const found = identify('Lightning Bolt 161', {}, {});
  assert.equal(JSON.stringify(found).includes('mtg-'), false, 'the Pokémon text reader never answers a Magic card');
});

test('the card detail API carries the Magic block, Pokémon cards none', async () => {
  const { cardDetail } = await import('../server/catalog.mjs');
  const c = withLanguages(false, () => cardDetail(u, 'mtg-2x2-117'), 'mtg');
  assert.equal(c.mtg.artist, 'Christopher Moeller');
  assert.equal(cardDetail(u, 'e-1').mtg, null);
});
