// No mixing of card games outside the catalogue: the binder plan (server/v2/dex.mjs) and the
// Kusy summary (server/v2/copies.mjs) of Magic hold only Magic cards, Pokémon only Pokémon.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'rf-binder-games-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { db, run, withLanguages, changeQuantity } = await import('../server/db.mjs');
const { upsertSet, importRows } = await import('../server/importer.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');
const src = 'https://example.test/fixture';
const call = (game, key, u, q = {}) => withLanguages(false, () => routes.get(key).fn({ u, q, b: {} }), game);
let u, album;
before(() => {
  upsertSet({ id: 'me01', code: 'MEG', name: 'Mega Evolution', series: 'Test', released: '2025-09-26', source: src });
  upsertSet({ id: 'mtg-tst', code: 'TST', name: 'Magic test set', series: 'Test', released: '2024-01-01', source: src });
  const card = (id, set_id, number) => ({ kind: 'card', id, set_id, number, name: id, source: src });
  const print = (id, card_id) => ({ kind: 'printing', id, card_id, variant: 'Normal', source: src });
  importRows('inventory', [
    card('me01-001', 'me01', '1'),
    card('mtg-tst-1', 'mtg-tst', '1'),
    card('mtg-tst-2', 'mtg-tst', '2'),
    print('me01-001:Normal:', 'me01-001'),
    print('mtg-tst-1:Normal:', 'mtg-tst-1'),
    print('mtg-tst-2:Normal:', 'mtg-tst-2'),
  ]);
  u = Number(run("INSERT INTO users(handle,password) VALUES('binder','x')").lastInsertRowid);
  album = Number(run("INSERT INTO albums(user_id,name) VALUES(?,'Mix')", u).lastInsertRowid);
  changeQuantity(u, 'me01-001:Normal:', album, 1);
  changeQuantity(u, 'mtg-tst-1:Normal:', album, 2);
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const ids = (plan) => plan.pages.flat().map((s) => s.id);

test('Magic binder: no Pokédex, its own album cards and sets only', () => {
  const first = call('mtg', 'GET binder', u);
  assert.equal(first.kind, 'album', 'opens the first album with a Magic card, not the Pokédex');
  assert.deepEqual(ids(first), ['mtg-tst-1'], 'the Pokémon card in the same album stays out');
  assert.deepEqual(ids(call('mtg', 'GET binder', u, { source: 'set:mtg-tst' })), ['mtg-tst-1', 'mtg-tst-2']);
  for (const source of ['dex', 'species:1', 'illustrator:Ken Sugimori'])
    assert.throws(() => call('mtg', 'GET binder', u, { source }), /invalid_choice/, source);
  assert.throws(() => call('mtg', 'GET binder', u, { source: 'set:me01' }), /set_not_found/);
});

test('Pokémon binder of the same album has only the Pokémon card', () => {
  assert.deepEqual(ids(call('pokemon', 'GET binder', u, { source: 'album:' + album })), ['me01-001']);
  assert.throws(() => call('pokemon', 'GET binder', u, { source: 'set:mtg-tst' }), /set_not_found/);
});

test('a game without its own cards gets an empty plan, not another game', () => {
  const plan = call('ygo', 'GET binder', u);
  assert.equal(plan.kind, 'none');
  assert.equal(plan.total, 0);
});

test('Kusy summary counts the active game only', () => {
  assert.equal(call('mtg', 'GET copies-summary', u).copies, 2);
  assert.equal(call('pokemon', 'GET copies-summary', u).copies, 1);
  assert.equal(call('ygo', 'GET copies-summary', u).copies, 0);
});
