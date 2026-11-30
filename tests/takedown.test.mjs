// Picture takedowns for rights holders (server/takedown.mjs, triggers in server/schema.sql).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'rf-takedown-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { db, run, one } = await import('../server/db.mjs');
const { addTakedown, removeTakedown, listTakedowns, blockedAsset } = await import('../server/takedown.mjs');
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const set = (id) => run("INSERT INTO sets VALUES(?,?,?,'x','2020-01-01',null,'t')", id, id, id);
const card = (id, s, image) => run("INSERT INTO cards VALUES(?,?,'1',?,'','',?,'t')", id, s, id, image);
set('base1');
set('op-op01');
set('mtg-lea');
card('base1-1', 'base1', 'https://assets.tcgdex.net/en/base/base1/1/high.webp');
card('base1-2', 'base1', null);
run("INSERT INTO card_fronts VALUES('base1-2','/assets/card-fronts/base1/base1-2-abc.webp')");
card('op-op01-001', 'op-op01', '/assets/card-fronts/op/OP01-001.jpg');
card('op-op01-002', 'op-op01', '/assets/card-fronts/op/OP01-002.jpg');
card('mtg-lea-1', 'mtg-lea', 'https://cards.scryfall.io/x.jpg');
const image = (id) => one('SELECT image FROM illustrated_cards WHERE id=?', id).image;

test('a game takedown removes its pictures at once and only its own', () => {
  const t = addTakedown('game', 'op', 'Bandai, e-mail 1. 12.');
  assert.equal(t.pictures, 2);
  assert.equal(image('op-op01-001'), null);
  assert.equal(image('base1-1'), 'https://assets.tcgdex.net/en/base/base1/1/high.webp', 'other games keep theirs');
  assert.equal(blockedAsset('/assets/card-fronts/op/OP01-002.jpg'), true, 'our own file is refused too');
  assert.equal(blockedAsset('/assets/card-fronts/base1/base1-2-abc.webp'), false);
});

test('a catalogue reload cannot bring a removed picture back', () => {
  run("UPDATE cards SET image='/assets/card-fronts/op/OP01-001.jpg' WHERE id='op-op01-001'");
  assert.equal(image('op-op01-001'), null);
  card('op-op01-003', 'op-op01', '/assets/card-fronts/op/OP01-003.jpg');
  assert.equal(image('op-op01-003'), null, 'a new card of the game comes without its picture');
});

test('set and card takedowns cover catalogue pictures and our own fronts, thumbnails included', () => {
  addTakedown('card', 'base1-2');
  assert.equal(image('base1-2'), null);
  assert.equal(blockedAsset('/assets/card-fronts/base1/base1-2-abc.thumb.webp'), true);
  run("INSERT OR REPLACE INTO card_fronts VALUES('base1-2','/assets/card-fronts/base1/base1-2-abc.webp')");
  assert.equal(image('base1-2'), null, 'a front written again is dropped');
  addTakedown('set', 'mtg-lea');
  assert.equal(image('mtg-lea-1'), null);
  assert.throws(() => addTakedown('game', 'lorcana'), /invalid_choice/);
  assert.throws(() => addTakedown('card', 'nope'), /card_not_found/);
});

test('lifting a takedown puts the pictures back', () => {
  const op = listTakedowns().find((t) => t.scope === 'game');
  assert.equal(op.pictures, 3);
  assert.equal(removeTakedown(op.id).restored, 3);
  assert.equal(image('op-op01-001'), '/assets/card-fronts/op/OP01-001.jpg');
  assert.equal(blockedAsset('/assets/card-fronts/op/OP01-002.jpg'), false);
  removeTakedown(listTakedowns().find((t) => t.scope === 'card').id);
  assert.equal(image('base1-2'), '/assets/card-fronts/base1/base1-2-abc.webp');
  assert.throws(() => removeTakedown(9999), /not_found/);
});
