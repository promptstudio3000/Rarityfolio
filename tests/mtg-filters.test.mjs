// What Magic lists filter by (scripts/mtg-catalog.mjs traits, server/mtg-catalogue.mjs, server/card-kinds.mjs):
// colour, card type, mana value and format; sets grouped into five series.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
const dir = mkdtempSync(join(tmpdir(), 'rf-mtgf-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
process.env.RARITYFOLIO_DATA = dir;
process.env.RARITYFOLIO_GAMES = 'mtg';
writeFileSync(join(dir, 'fixing.json'), readFileSync(new URL('../data/fixing.json', import.meta.url)));
const { traits, FORMATS } = await import('../scripts/mtg-catalog.mjs');
const SID = (n) => '0000000' + n + '-0000-4000-8000-000000000000';
const legal = (...names) => Object.fromEntries(FORMATS.map((f) => [f, names.includes(f) ? 'legal' : 'not_legal']));
// Scryfall card objects, cut down to what traits() reads.
const bolt = { colors: ['R'], cmc: 1, type_line: 'Instant', legalities: legal('modern', 'legacy', 'vintage', 'commander', 'pauper') };
const niv = { colors: ['U', 'R'], cmc: 6, type_line: 'Legendary Creature — Dragon Wizard', legalities: legal('pioneer', 'modern', 'legacy', 'vintage', 'commander') };
const delver = {
  cmc: 1,
  card_faces: [
    { colors: ['U'], type_line: 'Creature — Human Wizard' },
    { colors: ['U'], type_line: 'Creature — Human Insect' },
  ],
  type_line: 'Creature — Human Wizard // Creature — Human Insect',
  legalities: legal('legacy'),
};
const karn = { colors: [], cmc: 7, type_line: 'Legendary Planeswalker — Karn', legalities: { ...legal('modern'), vintage: 'restricted' } };
const forest = { colors: [], cmc: 0, type_line: 'Basic Land — Forest', legalities: legal(...FORMATS) };
const row = (n, set, number, name, x) => [SID(n), set, number, name, 'rare', null, 'Artist', 1, 1, 0, 1, ...traits(x)];
writeFileSync(
  join(dir, 'mtg-catalog.json.gz'),
  gzipSync(
    JSON.stringify({
      version: 'mtg-test-filters',
      langs: ['en'],
      sets: [
        ['m11', 'Magic 2011', 'core', '2010-07-16', null, 5],
        ['c21', 'Commander 2021', 'commander', '2021-04-23', 'stx', 1],
        ['pm11', 'Magic 2011 Promos', 'promo', '2010-07-16', 'm11', 1],
        ['pc2', 'Planechase 2012', 'planechase', '2012-06-01', null, 1],
      ],
      cards: [
        row(1, 'm11', '149', 'Lightning Bolt', bolt),
        row(2, 'm11', '192', 'Niv-Mizzet, Parun', niv),
        row(3, 'm11', '51', 'Delver of Secrets // Insectile Aberration', delver),
        row(4, 'm11', '1', 'Karn Liberated', karn),
        row(5, 'm11', '246', 'Forest', forest),
        // A catalogue built before the traits existed: eleven fields.
        [SID(6), 'pc2', '9', 'Old Row', 'common', null, 'Artist', 1, 1, 0, 1],
      ],
    }),
  ),
);
const { db, one, all, run, withLanguages } = await import('../server/db.mjs');
const { seed } = await import('../server/seed.mjs');
const { cardList } = await import('../server/catalog.mjs');
const { mtgCard } = await import('../server/mtg-catalogue.mjs');
let u;
before(() => {
  seed();
  u = Number(run("INSERT INTO users(handle,password) VALUES('teferi','x')").lastInsertRowid);
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});
const names = (q, game = 'mtg') => withLanguages(false, () => cardList(u, q).rows.map((c) => c.name).sort(), game);

test('traits(): colours of both faces, whole mana value, the type line before the dash, legal and restricted formats', () => {
  assert.deepEqual(traits(bolt), [8, 1, 'Instant', 4 | 8 | 16 | 32 | 64]);
  assert.deepEqual(traits(niv).slice(0, 3), [2 | 8, 6, 'Legendary Creature']);
  assert.deepEqual(traits(delver).slice(0, 3), [2, 1, 'Creature']);
  assert.equal(traits(karn)[3], 4 | 16, 'restricted in Vintage still counts as playable there');
  assert.deepEqual(traits({}), [0, 0, '', 0]);
});

test('the loader keeps the traits; an older catalogue row loads with none', () => {
  assert.equal(one("SELECT type FROM cards WHERE id='mtg-m11-192'").type, 'Legendary Creature');
  assert.deepEqual({ ...one("SELECT colors,mv,legal FROM mtg_cards WHERE card_id='mtg-m11-192'") }, { colors: 10, mv: 6, legal: 2 | 4 | 8 | 16 | 32 });
  assert.deepEqual({ ...one("SELECT colors,mv,legal FROM mtg_cards WHERE card_id='mtg-pc2-9'") }, { colors: 0, mv: 0, legal: 0 });
  const detail = mtgCard('mtg-m11-192');
  assert.deepEqual(detail.colors, ['u', 'r']);
  assert.equal(detail.mana_value, 6);
  assert.ok(detail.formats.includes('commander') && !detail.formats.includes('standard'));
});

test('sets fall into five series by product kind', () => {
  const series = Object.fromEntries(all("SELECT code,series FROM sets WHERE id LIKE 'mtg-%'").map((s) => [s.code, s.series]));
  assert.deepEqual(series, { M11: 'Magic · Expansions', C21: 'Magic · Commander', PM11: 'Magic · Promos', PC2: 'Magic · Supplemental' });
});

test('lists filter by colour, type, mana value and format', () => {
  assert.deepEqual(names({ color: 'r' }), ['Lightning Bolt', 'Niv-Mizzet, Parun']);
  assert.deepEqual(names({ color: 'm' }), ['Niv-Mizzet, Parun']);
  assert.deepEqual(names({ color: 'c' }), ['Forest', 'Karn Liberated', 'Old Row']);
  assert.deepEqual(names({ kind: 'creature' }), ['Delver of Secrets // Insectile Aberration', 'Niv-Mizzet, Parun']);
  assert.deepEqual(names({ kind: 'legendary' }), ['Karn Liberated', 'Niv-Mizzet, Parun']);
  assert.deepEqual(names({ kind: 'land' }), ['Forest']);
  assert.deepEqual(names({ mv: '1' }), ['Delver of Secrets // Insectile Aberration', 'Lightning Bolt']);
  assert.deepEqual(names({ mv: '7' }), ['Karn Liberated']);
  assert.deepEqual(names({ format: 'pauper' }), ['Forest', 'Lightning Bolt']);
  assert.deepEqual(names({ color: 'u', format: 'modern', kind: 'creature' }), ['Niv-Mizzet, Parun']);
});

test('an unknown value, or a Magic filter in another game, matches nothing', () => {
  assert.deepEqual(names({ color: 'x' }), []);
  assert.deepEqual(names({ mv: '1; DROP TABLE cards' }), []);
  assert.deepEqual(names({ format: 'brawl' }), []);
  assert.deepEqual(names({ color: 'r' }, 'pokemon'), []);
});
