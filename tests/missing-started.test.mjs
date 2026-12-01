// Missing opens on the sets the collector has started (audit, step 6): cards of untouched sets are
// not "missing" until asked for. Nothing started in the active game = every set, as before.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'rf-missing-started-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { db, run, withLanguages, changeQuantity } = await import('../server/db.mjs');
const { upsertSet, importRows } = await import('../server/importer.mjs');
const { cardList, options } = await import('../server/catalog.mjs');
const src = 'https://example.test/fixture';
const inGame = (game, fn) => withLanguages(false, fn, game);
const ids = (list) => list.rows.map((c) => c.id).sort();
let me, fresh;
before(() => {
  upsertSet({ id: 'aa01', code: 'AA', name: 'Started set', series: 'Test', released: '2025-01-01', source: src });
  upsertSet({ id: 'bb01', code: 'BB', name: 'Untouched set', series: 'Test', released: '2025-06-01', source: src });
  upsertSet({ id: 'mtg-tst', code: 'TST', name: 'Magic test set', series: 'Test', released: '2024-01-01', source: src });
  const card = (id, set_id, number) => ({ kind: 'card', id, set_id, number, name: id, source: src });
  const print = (card_id, variant) => ({ kind: 'printing', id: card_id + ':' + variant + ':', card_id, variant, source: src });
  importRows('inventory', [
    card('aa01-001', 'aa01', '1'),
    card('aa01-002', 'aa01', '2'),
    card('bb01-001', 'bb01', '1'),
    card('mtg-tst-1', 'mtg-tst', '1'),
    card('mtg-tst-2', 'mtg-tst', '2'),
    print('aa01-001', 'Normal'),
    print('aa01-001', 'Holo'),
    print('aa01-002', 'Normal'),
    print('bb01-001', 'Normal'),
    print('mtg-tst-1', 'Normal'),
    print('mtg-tst-2', 'Normal'),
  ]);
  const user = (handle) => {
    const id = Number(run('INSERT INTO users(handle,password,visible) VALUES(?,?,1)', handle, 'x').lastInsertRowid);
    return { id, album: Number(run("INSERT INTO albums(user_id,name) VALUES(?,'Mix')", id).lastInsertRowid) };
  };
  me = user('started-me');
  fresh = user('started-fresh');
  changeQuantity(me.id, 'aa01-001:Normal:', me.album, 1);
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('missing cards: started sets by default, every set on request', () => {
  const started = inGame('pokemon', () => cardList(me.id, { mode: 'missing', started: '1' }));
  assert.deepEqual(ids(started), ['aa01-002']);
  assert.equal(started.started, true);
  const every = inGame('pokemon', () => cardList(me.id, { mode: 'missing' }));
  assert.deepEqual(ids(every), ['aa01-002', 'bb01-001']);
  assert.equal(every.started, undefined);
});

test('missing printings follow the same scope', () => {
  const list = inGame('pokemon', () => cardList(me.id, { mode: 'missingPrints', started: '1' }));
  assert.deepEqual(ids(list), ['aa01-001', 'aa01-002']);
});

test('a chosen set, another mode or nothing started ignore the scope', () => {
  const set = inGame('pokemon', () => cardList(me.id, { mode: 'missing', started: '1', set: 'bb01' }));
  assert.deepEqual(ids(set), ['bb01-001']);
  assert.equal(set.started, undefined);
  const all = inGame('pokemon', () => cardList(me.id, { started: '1' }));
  assert.equal(all.rows.length, 3);
  const none = inGame('pokemon', () => cardList(fresh.id, { mode: 'missing', started: '1' }));
  assert.equal(none.rows.length, 3);
  assert.equal(none.started, undefined);
});

test('a set started in one game does not narrow another game', () => {
  // Pokémon is started, Magic is not: Magic lists all its cards.
  const magic = inGame('mtg', () => cardList(me.id, { mode: 'missing', started: '1' }));
  assert.deepEqual(ids(magic), ['mtg-tst-1', 'mtg-tst-2']);
  assert.equal(magic.started, undefined);
});

test('U06 legacy rarity values share one option, count and list in each scope', () => {
  run("UPDATE cards SET rarity='Double Rare' WHERE id='aa01-002'");
  run("UPDATE cards SET rarity='Double rare' WHERE id='bb01-001'");
  inGame('pokemon', () => {
    assert.deepEqual(options(me.id).rarities.filter((r) => r.toLowerCase() === 'double rare'), ['Double Rare']);
    for (const rarity of ['Double Rare', 'Double rare', ' double RARE ']) {
      const all = cardList(me.id, { mode: 'missing', rarity });
      assert.equal(all.total, 2);
      assert.deepEqual(ids(all), ['aa01-002', 'bb01-001']);
      const started = cardList(me.id, { mode: 'missing', rarity, started: '1' });
      assert.equal(started.total, 1);
      assert.deepEqual(ids(started), ['aa01-002']);
    }
  });
});
