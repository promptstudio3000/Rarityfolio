import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'poke-copies-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { db, run, one, all, changeQuantity } = await import('../server/db.mjs');
const { upsertSet, importRows } = await import('../server/importer.mjs');
const { listing, propose, settle } = await import('../server/market.mjs');
const { saveCopy, removeCopy, cardCopies, inventoryRows, toCsv } = await import('../server/v2/copies.mjs');

const src = 'https://example.test/fixture';
let alice, bob, albumA, albumA2, albumB;
before(() => {
  upsertSet({ id: 's', code: 'SET', name: 'Set', series: 'Test', source: src });
  importRows('fixture', [
    { kind: 'card', id: 's-1', set_id: 's', number: '1', name: 'Pikachu', source: src },
    { kind: 'printing', id: 's-1:N', card_id: 's-1', variant: 'Normal', source: src },
    { kind: 'printing', id: 's-1:R', card_id: 's-1', variant: 'Reverse', source: src },
  ]);
  const user = (h) => Number(run("INSERT INTO users(handle,password,visible) VALUES(?,'x',1)", h).lastInsertRowid);
  const album = (u, n) => Number(run('INSERT INTO albums(user_id,name) VALUES(?,?)', u, n).lastInsertRowid);
  alice = user('Alice');
  bob = user('Bob');
  albumA = album(alice, 'One');
  albumA2 = album(alice, 'Two');
  albumB = album(bob, 'One');
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});
const activeCopies = (u, p, a) =>
  all('SELECT * FROM copies WHERE user_id=? AND printing_id=? AND album_id=? AND removed IS NULL ORDER BY id', u, p, a);
const qty = (u, p, a) => one('SELECT qty FROM holdings WHERE user_id=? AND printing_id=? AND album_id=?', u, p, a)?.qty || 0;

test('details attach only to owned copies and never exceed the quantity', () => {
  assert.throws(() => saveCopy(alice, { printing: 's-1:N', album: albumA, condition: 'NM' }), /no_copy_without_details/);
  changeQuantity(alice, 's-1:N', albumA, 2);
  const a = saveCopy(alice, { printing: 's-1:N', album: albumA, condition: 'NM', price: '120,50', currency: 'CZK', acquired: '2026-11-01', origin: 'shop' });
  const b = saveCopy(alice, { printing: 's-1:N', album: albumA, condition: 'LP' });
  assert.throws(() => saveCopy(alice, { printing: 's-1:N', album: albumA }), /no_copy_without_details/);
  // Adding a described copy raises the quantity in the same transaction.
  saveCopy(alice, { printing: 's-1:N', album: albumA, add: true, condition: 'MT', lang: 'ja' });
  assert.equal(qty(alice, 's-1:N', albumA), 3);
  assert.equal(one('SELECT price_amount p FROM copies WHERE id=?', a.id).p, 120.5);
  assert.throws(() => saveCopy(alice, { id: b.id, condition: 'XX' }), /invalid_choice/);
  assert.throws(() => saveCopy(alice, { id: b.id, acquired: '2026-13-45' }), /invalid_date/);
  assert.throws(() => saveCopy(bob, { id: b.id, condition: 'NM' }), /copy_not_found/);
  const view = cardCopies(alice, 's-1');
  assert.equal(view.holdings[0].qty, 3);
  assert.equal(view.holdings[0].copies.length, 3);
  assert.equal(view.holdings[0].without, 0);
});

test('V1 quantity changes retire the least described copies first, graded copies last', () => {
  changeQuantity(alice, 's-1:R', albumA2, 4);
  const plain = saveCopy(alice, { printing: 's-1:R', album: albumA2 }).id;
  const rich = saveCopy(alice, { printing: 's-1:R', album: albumA2, condition: 'NM', price: 300, currency: 'CZK', note: 'birthday' }).id;
  const gradeId = Number(
    run("INSERT INTO grades(user_id,printing_id,company,grade,certificate) VALUES(?,?,'PSA','10','123')", alice, 's-1:R').lastInsertRowid,
  );
  const graded = saveCopy(alice, { printing: 's-1:R', album: albumA2, grade: gradeId }).id;
  // 4 → 2 via V1 (UPSERT path): one copy without details goes first, then the plain described copy.
  changeQuantity(alice, 's-1:R', albumA2, -2);
  assert.deepEqual(activeCopies(alice, 's-1:R', albumA2).map((c) => c.id).sort(), [rich, graded].sort());
  assert.equal(one('SELECT removed_reason r FROM copies WHERE id=?', plain).r, 'quantity');
  // V1 ungrade keeps the copy and clears the link.
  run('DELETE FROM grades WHERE id=?', gradeId);
  assert.equal(one('SELECT grade_id g FROM copies WHERE id=?', graded).g, null);
  // Removing the printing from the album (V1 remove-printing → DELETE) retires the rest.
  changeQuantity(alice, 's-1:R', albumA2, -2);
  assert.equal(qty(alice, 's-1:R', albumA2), 0);
  assert.equal(activeCopies(alice, 's-1:R', albumA2).length, 0);
});

test('removing one described copy lowers the quantity by exactly that copy', () => {
  const before = activeCopies(alice, 's-1:N', albumA);
  const target = before.find((c) => c.condition === 'LP');
  removeCopy(alice, { id: target.id, reduce: true });
  assert.equal(qty(alice, 's-1:N', albumA), 2);
  const after = activeCopies(alice, 's-1:N', albumA).map((c) => c.id);
  assert.deepEqual(after, before.filter((c) => c.id !== target.id).map((c) => c.id));
  // Forgetting details keeps the physical copy.
  removeCopy(alice, { id: after[0], reduce: false });
  assert.equal(qty(alice, 's-1:N', albumA), 2);
  assert.equal(activeCopies(alice, 's-1:N', albumA).length, 1);
});

test('a V1 trade moves the count and keeps the invariant on both sides', () => {
  listing(alice, { printing: 's-1:N', kind: 'offer', qty: 1 });
  changeQuantity(bob, 's-1:R', albumB, 1);
  const t = propose(bob, { recipient: alice, give: 's-1:R', want: 's-1:N', give_qty: 1, want_qty: 1 });
  settle(alice, { id: t.id, action: 'accept' });
  for (const [u] of [[alice], [bob]])
    for (const h of all('SELECT * FROM holdings WHERE user_id=?', u))
      assert.ok(activeCopies(u, h.printing_id, h.album_id).length <= h.qty);
  assert.equal(
    one('SELECT count(*) n FROM copies k LEFT JOIN holdings h USING(user_id,printing_id,album_id) WHERE k.removed IS NULL AND (h.qty IS NULL OR h.qty<1)').n,
    0,
  );
});

test('export lists every physical copy and neutralises spreadsheet formulas', () => {
  saveCopy(alice, { id: activeCopies(alice, 's-1:N', albumA)[0].id, condition: 'NM', note: '=HYPERLINK("x")' });
  const rows = inventoryRows(alice);
  const total = one('SELECT sum(qty) n FROM holdings WHERE user_id=?', alice).n;
  assert.equal(rows.length, total);
  const csv = toCsv(rows);
  assert.ok(csv.startsWith('﻿set_code,'));
  assert.match(csv, /"'=HYPERLINK\(""x""\)"/);
  assert.equal(csv.trim().split('\r\n').length, total + 1);
});
