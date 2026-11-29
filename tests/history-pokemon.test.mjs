// Pokémon search of the History page (server/history.mjs): whole-word name matches grouped by set.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'poke-history-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { upsertSet, importRows } = await import('../server/importer.mjs');
const { historyPokemon } = await import('../server/history.mjs');
const source = 'https://example.test/history';
upsertSet({ id: 'neo2', code: 'N2', name: 'Neo Discovery', series: 'Neo', released: '2001-06-01', source });
upsertSet({ id: 'swsh7', code: 'EVS', name: 'Evolving Skies', series: 'Sword & Shield', released: '2021-08-27', source });
importRows('history-test', [
  { kind: 'card', id: 'neo2-32', set_id: 'neo2', name: 'Umbreon', number: '32', type: 'Pokemon', source },
  { kind: 'card', id: 'neo2-13', set_id: 'neo2', name: 'Umbreon', number: '13', type: 'Pokemon', source },
  { kind: 'card', id: 'swsh7-94', set_id: 'swsh7', name: 'Umbreon VMAX', number: '94', type: 'Pokemon', source },
  { kind: 'card', id: 'swsh7-200', set_id: 'swsh7', name: 'Umbreonite', number: '200', type: 'Pokemon', source },
  { kind: 'card', id: 'swsh7-150', set_id: 'swsh7', name: 'Umbreon Trainer', number: '150', type: 'Trainer', source },
]);

test('finds a Pokémon by whole word, groups by set and picks the lowest number first', () => {
  const r = historyPokemon('umbreon');
  assert.equal(r.total, 3);
  const bySet = Object.fromEntries(r.sets.map((s) => [s.set, s]));
  assert.equal(bySet.neo2.count, 2);
  assert.equal(bySet.neo2.first.id, 'neo2-13');
  assert.equal(bySet.swsh7.count, 1);
  assert.equal(bySet.swsh7.first.name, 'Umbreon VMAX');
});

test('short or empty queries return nothing and special characters are literal', () => {
  assert.deepEqual(historyPokemon('um').sets, []);
  assert.deepEqual(historyPokemon('').sets, []);
  assert.equal(historyPokemon('%').total, 0);
  assert.equal(historyPokemon('Umbr_on').total, 0);
});
