import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.RARITYFOLIO_DB = join(mkdtempSync(join(tmpdir(), 'rf-options-')), 'db.sqlite');
const { run, withLanguages } = await import('../server/db.mjs');
const { options } = await import('../server/catalog.mjs');

run("INSERT OR IGNORE INTO variants(id) VALUES('Normal'),('Holofoil')");

test('options keeps the catalogue part per game and sees a new set or printing at once', () => {
  run("INSERT INTO sets(id,code,name,series,released,source) VALUES('a1','A1','First','S','2020-01-01','test')");
  run("INSERT INTO cards(id,set_id,name,number,rarity,source) VALUES('a1-1','a1','One','1','Common','test')");
  run("INSERT INTO printings(id,card_id,variant,source) VALUES('a1-1-n','a1-1','Normal','test')");
  const first = withLanguages(false, () => options(0));
  assert.deepEqual(first.sets.map((s) => s.id), ['a1']);
  assert.deepEqual(first.rarities, ['Common']);
  // Served again without a change: the same catalogue arrays.
  assert.equal(withLanguages(false, () => options(0)).sets, first.sets);
  run("INSERT INTO sets(id,code,name,series,released,source) VALUES('a2','A2','Second','S','2021-01-01','test')");
  run("INSERT INTO cards(id,set_id,name,number,rarity,source) VALUES('a2-1','a2','Two','1','Rare','test')");
  run("INSERT INTO printings(id,card_id,variant,source) VALUES('a2-1-h','a2-1','Holofoil','test')");
  const next = withLanguages(false, () => options(0));
  assert.deepEqual(next.sets.map((s) => s.id), ['a2', 'a1']);
  assert.deepEqual(next.rarities, ['Common', 'Rare']);
  assert.deepEqual(next.variants, ['Holofoil', 'Normal']);
  // Another game has its own list.
  assert.deepEqual(withLanguages(false, () => options(0), 'mtg').sets, []);
});
