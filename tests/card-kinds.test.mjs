// The "Typ" filter of card lists (server/card-kinds.mjs): what ?kind= means in each game.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'rf-kinds-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
process.env.RARITYFOLIO_GAMES = 'mtg,ygo';
const { withLanguages } = await import('../server/db.mjs');
const { kindClause, energyTypes } = await import('../server/card-kinds.mjs');
after(() => rmSync(dir, { recursive: true, force: true }));
const inGame = (game, kind) => withLanguages(false, () => kindClause(kind), game);

test('no kind is no clause', () => {
  assert.equal(inGame('pokemon', ''), null);
  assert.equal(inGame('ygo', undefined), null);
});

test('Pokémon: card class by cards.type, energy type by the ids of data/card-types.json.gz', () => {
  assert.deepEqual(inGame('pokemon', 'trainer'), { sql: 'c.type=?', args: ['Trainer'] });
  const fire = inGame('pokemon', 'Fire');
  assert.match(fire.sql, /json_each/);
  const ids = JSON.parse(fire.args[0]);
  assert.ok(ids.length > 500, 'hundreds of Fire cards');
  const types = energyTypes();
  assert.ok(ids.every((id) => String(types[id]).split(',').includes('Fire')));
  // A card of two types is found under both.
  const dual = Object.entries(types).find(([, v]) => String(v) === 'Fire,Water');
  if (dual) assert.ok(JSON.parse(inGame('pokemon', 'water').args[0]).includes(dual[0]));
});

test('Yu-Gi-Oh!: monsters, spells, traps and monster families inside cards.type', () => {
  assert.equal(inGame('ygo', 'spell').sql, "(c.type='Spell Card')");
  assert.match(inGame('ygo', 'synchro').sql, /Synchro/);
  assert.deepEqual(inGame('ygo', 'synchro').args, []);
});

test('a kind the game does not know matches nothing', () => {
  assert.deepEqual(inGame('ygo', 'fire'), { sql: '0', args: [] });
  assert.deepEqual(inGame('pokemon', 'synchro'), { sql: '0', args: [] });
  assert.deepEqual(inGame('mtg', "x' OR 1=1 --"), { sql: '0', args: [] });
});
