// Magic collection exports in the import wizard (server/mtg-import.mjs via server/v2/imports.mjs).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
const dir = mkdtempSync(join(tmpdir(), 'rf-mtg-import-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
process.env.RARITYFOLIO_DATA = dir;
process.env.RARITYFOLIO_GAMES = 'mtg';
const gz = (name, value) => writeFileSync(join(dir, name), gzipSync(JSON.stringify(value)));
writeFileSync(join(dir, 'fixing.json'), readFileSync(new URL('../data/fixing.json', import.meta.url)));
const SID = (n) => '0000000' + n + '-0000-4000-8000-000000000000';
gz('mtg-catalog.json.gz', {
  version: 'mtg-test-1',
  langs: ['en', 'ja', 'fr', 'de'],
  sets: [
    ['thb', 'Theros Beyond Death', 'expansion', '2020-01-24', null, 254],
    ['2x2', 'Double Masters 2022', 'masters', '2022-07-08', null, 577],
  ],
  cards: [
    [SID(1), 'thb', '275', 'Swimmer in Nightmares', 'common', 201, 'A', 1, 1 | 8, 0, 3, 0, 0, "", 0, { en: 1, de: 2 }, 'en'],
    [SID(2), '2x2', '117', 'Lightning Bolt', 'uncommon', 202, 'B', 3, 1 | 8, 0, 7, 0, 0, "", 0, { en: 3, de: 7 }, 'en'],
    [SID(3), '2x2', '42', 'Pikachu', 'common', 203, 'C', 1, 1, 0, 1],
  ],
});
gz('mtg-prices.json.gz', { version: 'cm1-t', created: '2026-11-29T01:00:00.000Z', prices: [[202, 'trend', 0.3, 'trend', 0.8]] });

const { db } = await import('../server/db.mjs');
const { seed } = await import('../server/seed.mjs');
const { upsertSet, importRows } = await import('../server/importer.mjs');
const { mapColumns, normalise, matchRow } = await import('../server/v2/imports.mjs');
const { parseCsv } = await import('../server/v2/csv.mjs');
before(() => {
  upsertSet({ id: 'base1', code: 'BS', name: 'Base Set', series: 'Base', released: '1999-01-09', source: 'https://example.test' });
  importRows('fixture', [
    { kind: 'card', id: 'base1-58', set_id: 'base1', number: '58', name: 'Pikachu', source: 'https://example.test' },
    { kind: 'printing', id: 'base1-58:N', card_id: 'base1-58', variant: 'Normal', source: 'https://example.test' },
  ]);
  seed();
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});
const match = (csv) => {
  const { header, rows } = parseCsv(csv);
  const { columns, format } = mapColumns(header);
  return { format, results: rows.map((cells) => normalise(cells, columns, format)).map((r) => ({ r, m: r.game === 'mtg' ? matchRow(null, r) : null })) };
};

test('ManaBox: Scryfall id, set code + number, foil and etched, language on demand', () => {
  const { format, results } = match(
    [
      'Name,Set code,Set name,Collector number,Foil,Rarity,Quantity,ManaBox ID,Scryfall ID,Purchase price,Misprint,Altered,Condition,Language,Purchase price currency',
      `Lightning Bolt,2X2,Double Masters 2022,117,normal,uncommon,2,1,${SID(2)},0.5,false,false,near_mint,en,EUR`,
      `Lightning Bolt,2X2,Double Masters 2022,117,etched,uncommon,1,1,,0.5,false,false,near_mint,de,EUR`,
      `Swimmer in Nightmares,THB,Theros Beyond Death,275,foil,common,1,2,ffffffff-0000-4000-8000-000000000000,,false,false,near_mint,de,EUR`,
      `Swimmer in Nightmares,THB,Theros Beyond Death,275,normal,common,1,2,,,false,false,near_mint,ja,EUR`,
    ].join('\n'),
  );
  assert.equal(format, 'manabox');
  const m = results.map((x) => x.m);
  assert.deepEqual(m[0], { status: 'matched', reason: 'mtg_scryfall', printing: 'mtg-2x2-117:Nonfoil:' });
  assert.equal(results[0].r.qty, 2);
  assert.equal(results[0].r.currency, 'EUR');
  assert.deepEqual(m[1], { status: 'matched', reason: 'mtg_set_number', printing: 'mtg-2x2-117:Etched::de' });
  assert.equal(m[2].printing, 'mtg-thb-275:Foil::de', 'a foreign foil the English print never had');
  assert.equal(m[3].status, 'ambiguous', 'no Japanese print: the collector chooses');
});

test('Moxfield: edition code, full language name, foil column', () => {
  const { format, results } = match(
    [
      'Count,Tradelist Count,Name,Edition,Condition,Language,Foil,Tags,Last Modified,Collector Number,Alter,Proxy,Purchase Price',
      '1,0,Lightning Bolt,2x2,Near Mint,German,foil,,,117,False,False,',
      '3,0,Lightning Bolt,2x2,Near Mint,English,,,,117,False,False,',
    ].join('\n'),
  );
  assert.equal(format, 'moxfield');
  assert.deepEqual(results.map((x) => x.m.printing), ['mtg-2x2-117:Foil::de', 'mtg-2x2-117:Nonfoil:']);
});

test('TCGplayer/Collectr rows with product line Magic go to Magic, Pokémon rows stay Pokémon', () => {
  const { results } = match(
    [
      'Product Line,Product Name,Set Name,Number,Quantity,Printing',
      'Magic: The Gathering,Lightning Bolt,Double Masters 2022,117,1,Normal',
      'Pokemon,Pikachu,Base Set,58,1,Normal',
    ].join('\n'),
  );
  assert.equal(results[0].r.game, 'mtg');
  assert.equal(results[0].m.printing, 'mtg-2x2-117:Nonfoil:');
  assert.equal(results[1].r.game, undefined, 'Pokémon rows stay with the Pokémon matcher, whose index leaves mtg- ids out');
});

test('Chinese and Phyrexian keep their Scryfall codes', async () => {
  const { langOf } = await import('../server/mtg-import.mjs');
  assert.equal(langOf({ lang: 'xx', langRaw: 'zhs' }), 'zhs');
  assert.equal(langOf({ lang: 'zh', langRaw: 'Chinese Traditional' }), 'zht');
  assert.equal(langOf({ lang: 'zh', langRaw: 'Simplified Chinese' }), 'zhs');
  assert.equal(langOf({ lang: 'xx', langRaw: 'ph' }), 'ph');
  assert.equal(langOf({ lang: 'de', langRaw: 'German' }), 'de');
  assert.equal(langOf({ lang: null }), 'en');
});

test('M08 accepts only witnessed language and finish combinations', async () => {
  const { ensurePrinting } = await import('../server/mtg-catalogue.mjs');
  assert.ok(ensurePrinting('mtg-thb-275', 'Nonfoil', 'en'));
  assert.ok(ensurePrinting('mtg-thb-275', 'Foil', 'de'));
  assert.equal(ensurePrinting('mtg-thb-275', 'Foil', 'en'), null);
  assert.equal(ensurePrinting('mtg-thb-275', 'Nonfoil', 'de'), null);
});
