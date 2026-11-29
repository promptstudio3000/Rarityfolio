import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'poke-journal-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { db, run, one, all, changeQuantity } = await import('../server/db.mjs');
const { upsertSet, importRows } = await import('../server/importer.mjs');
const { renameAlbum, deleteAlbum } = await import('../server/albums.mjs');
const { saveCopy, removeCopy } = await import('../server/v2/copies.mjs');
const { installJournal, asChange, undoChange, undoLast, journalList } = await import('../server/journal.mjs');

const src = 'https://example.test/fixture';
let alice, bob, one1, two1, bob1;
before(() => {
  upsertSet({ id: 's', code: 'SET', name: 'Set', series: 'Test', source: src });
  importRows('fixture', [
    { kind: 'card', id: 's-1', set_id: 's', number: '1', name: 'Pikachu', source: src },
    { kind: 'printing', id: 's-1:N', card_id: 's-1', variant: 'Normal', source: src },
    { kind: 'printing', id: 's-1:R', card_id: 's-1', variant: 'Reverse', source: src },
    { kind: 'card', id: 's-2', set_id: 's', number: '2', name: 'Eevee', source: src },
    { kind: 'printing', id: 's-2:N', card_id: 's-2', variant: 'Normal', source: src },
  ]);
  installJournal();
  const user = (h) => Number(run("INSERT INTO users(handle,password,visible) VALUES(?,'x',1)", h).lastInsertRowid);
  const album = (u, n) => Number(run('INSERT INTO albums(user_id,name) VALUES(?,?)', u, n).lastInsertRowid);
  alice = user('Alice');
  bob = user('Bob');
  one1 = album(alice, 'One');
  two1 = album(alice, 'Two');
  bob1 = album(bob, 'One');
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});
const qty = (u, p, a) => one('SELECT qty FROM holdings WHERE user_id=? AND printing_id=? AND album_id=?', u, p, a)?.qty || 0;
const change = (u, kind, fn) => {
  asChange(u, kind, fn);
  return one('SELECT max(id) id FROM journal_actions WHERE user_id=?', u).id;
};
const latest = (u) => journalList(u, {}).items[0];

test('writes without a request context are not recorded', () => {
  const n = one('SELECT count(*) n FROM journal_rows').n;
  changeQuantity(alice, 's-2:N', two1, 1);
  changeQuantity(alice, 's-2:N', two1, -1);
  assert.equal(one('SELECT count(*) n FROM journal_rows').n, n);
});

test('a misclicked removal comes back, and the undo can be redone', () => {
  change(alice, 'holding', () => changeQuantity(alice, 's-1:N', one1, 3));
  const removal = change(alice, 'holding', () => changeQuantity(alice, 's-1:N', one1, -2));
  assert.equal(qty(alice, 's-1:N', one1), 1);
  const item = latest(alice);
  assert.equal(item.id, removal);
  assert.deepEqual([item.items[0].t, item.items[0].before, item.items[0].after, item.items[0].album], ['qty', 3, 1, 'One']);
  assert.equal(item.items[0].card.name, 'Pikachu');
  assert.equal(item.can, 'undo');

  const r = undoChange(alice, { id: removal });
  assert.equal(r.ok, true);
  assert.equal(qty(alice, 's-1:N', one1), 3);
  assert.equal(r.item.undone, true);
  assert.equal(r.item.can, 'redo');
  // The revert is not a separate entry of the list; the original shows as reverted.
  assert.equal(latest(alice).id, removal);
  assert.throws(() => undoChange(alice, { id: removal }), /change_undone/);

  assert.equal(undoChange(alice, { id: removal, redo: true }).ok, true);
  assert.equal(qty(alice, 's-1:N', one1), 1);
  assert.equal(latest(alice).undone, false);
  // ...and once more back.
  assert.equal(undoChange(alice, { id: removal }).ok, true);
  assert.equal(qty(alice, 's-1:N', one1), 3);
});

test('removing a printing with described copies restores the copies too', () => {
  change(alice, 'v2/copy', () =>
    saveCopy(alice, { printing: 's-1:R', album: one1, add: true, condition: 'NM', price: 250, currency: 'CZK', note: 'first pull' }),
  );
  change(alice, 'v2/copy', () => saveCopy(alice, { printing: 's-1:R', album: one1, add: true, condition: 'LP' }));
  const copies = () =>
    all("SELECT condition,price_amount,note FROM copies WHERE user_id=? AND printing_id='s-1:R' AND removed IS NULL ORDER BY id", alice);
  const kept = copies();
  assert.equal(kept.length, 2);
  const removal = change(alice, 'remove-printing', () => changeQuantity(alice, 's-1:R', one1, -2));
  assert.equal(copies().length, 0);
  assert.equal(undoChange(alice, { id: removal }).ok, true);
  assert.equal(qty(alice, 's-1:R', one1), 2);
  assert.deepEqual(copies(), kept);
});

test('a detail edit of a copy is described and reverted field by field', () => {
  const id = one("SELECT id FROM copies WHERE user_id=? AND printing_id='s-1:R' AND condition='LP' AND removed IS NULL", alice).id;
  const edit = change(alice, 'v2/copy', () => saveCopy(alice, { id, condition: 'EX', price: '80', currency: 'EUR' }));
  const item = latest(alice);
  assert.equal(item.id, edit);
  assert.equal(item.items[0].op, 'edit');
  assert.deepEqual(
    item.items[0].changes.map(([f]) => f),
    ['condition', 'price'],
  );
  undoChange(alice, { id: edit });
  const c = one('SELECT condition,price_amount FROM copies WHERE id=?', id);
  assert.deepEqual({ ...c }, { condition: 'LP', price_amount: null });

  // A deleted copy photo belongs to the copy's owner and comes back byte for byte.
  const jpg = Buffer.from('ffd8ffe000104a464946', 'hex');
  change(alice, 'v2/copy-photo', () => run("INSERT INTO copy_photos VALUES(?,'image/jpeg',?)", id, jpg));
  const drop = change(alice, 'v2/copy-photo', () => run('DELETE FROM copy_photos WHERE copy_id=?', id));
  const shown = latest(alice).items[0];
  assert.deepEqual([shown.t, shown.op, shown.card.name], ['photo', 'remove', 'Pikachu']);
  assert.equal(undoChange(alice, { id: drop }).ok, true);
  assert.deepEqual(Buffer.from(one('SELECT bytes FROM copy_photos WHERE copy_id=?', id).bytes), jpg);
});

test('a change overwritten later offers to revert the later changes as well', () => {
  const first = change(alice, 'holding', () => changeQuantity(alice, 's-2:N', one1, 1));
  const second = change(alice, 'holding', () => changeQuantity(alice, 's-2:N', one1, 4));
  const r = undoChange(alice, { id: first });
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'later');
  assert.deepEqual(r.later.map((x) => x.id), [second]);
  assert.equal(qty(alice, 's-2:N', one1), 5);
  const done = undoChange(alice, { id: first, cascade: true });
  assert.equal(done.ok, true);
  assert.deepEqual(done.undone, [second]);
  assert.equal(qty(alice, 's-2:N', one1), 0);
  // Redoing the first one alone is fine: the second stays reverted.
  assert.equal(undoChange(alice, { id: first, redo: true }).ok, true);
  assert.equal(qty(alice, 's-2:N', one1), 1);
});

test('changes made outside the history are never overwritten', () => {
  const x = change(alice, 'holding', () => changeQuantity(alice, 's-2:N', two1, 2));
  changeQuantity(alice, 's-2:N', two1, 1); // e.g. an older release or a script
  const r = undoChange(alice, { id: x });
  assert.deepEqual([r.ok, r.reason], [false, 'outside']);
  assert.equal(qty(alice, 's-2:N', two1), 3);
});

test('a deleted binder comes back with its cards; a rename is reverted', () => {
  const extra = Number(run("INSERT INTO albums(user_id,name) VALUES(?,'Trade binder')", alice).lastInsertRowid);
  change(alice, 'holding', () => changeQuantity(alice, 's-1:N', extra, 2));
  const before = qty(alice, 's-1:N', one1);
  const del = change(alice, 'album-delete', () => deleteAlbum(alice, { album: extra, into: one1 }));
  assert.equal(qty(alice, 's-1:N', one1), before + 2);
  const item = latest(alice);
  assert.ok(item.items.some((i) => i.t === 'move' && i.from === 'Trade binder' && i.to === 'One' && i.n === 2));
  assert.ok(item.items.some((i) => i.t === 'album' && i.op === 'remove' && i.name === 'Trade binder'));
  assert.equal(undoChange(alice, { id: del }).ok, true);
  assert.equal(one('SELECT name FROM albums WHERE id=?', extra).name, 'Trade binder');
  assert.equal(qty(alice, 's-1:N', extra), 2);
  assert.equal(qty(alice, 's-1:N', one1), before);

  const ren = change(alice, 'album-rename', () => renameAlbum(alice, { album: extra, name: 'Swaps' }));
  assert.deepEqual(latest(alice).items[0], { t: 'album', op: 'rename', before: 'Trade binder', after: 'Swaps' });
  undoChange(alice, { id: ren });
  assert.equal(one('SELECT name FROM albums WHERE id=?', extra).name, 'Trade binder');
});

test('a new binder that already holds cards cannot be removed on its own', () => {
  let id;
  const made = change(alice, 'album', () => {
    id = Number(run("INSERT INTO albums(user_id,name) VALUES(?,'Fresh')", alice).lastInsertRowid);
  });
  change(alice, 'holding', () => changeQuantity(alice, 's-2:N', id, 1));
  assert.throws(() => undoChange(alice, { id: made }), /journal_depends/);
  assert.ok(one('SELECT 1 FROM albums WHERE id=?', id));
});

test('a removed note and a removed certificate with photo are restored exactly', () => {
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
  change(alice, 'note', () => run("INSERT INTO notes VALUES(?,'s-1','Mint, from Grandma')", alice));
  const noteEdit = change(alice, 'note', () => run("UPDATE notes SET note='' WHERE user_id=? AND card_id='s-1'", alice));
  assert.deepEqual(
    { ...latest(alice).items[0], card: undefined },
    { t: 'note', card: undefined, before: 'Mint, from Grandma', after: '' },
  );
  undoChange(alice, { id: noteEdit });
  assert.equal(one("SELECT note FROM notes WHERE user_id=? AND card_id='s-1'", alice).note, 'Mint, from Grandma');

  let grade;
  change(alice, 'grade', () => {
    grade = Number(
      run("INSERT INTO grades(user_id,printing_id,company,grade,certificate,photo,mime) VALUES(?,'s-1:N','PSA','10','123',?,'image/png')", alice, png)
        .lastInsertRowid,
    );
  });
  const ungrade = change(alice, 'ungrade', () => run('DELETE FROM grades WHERE user_id=? AND id=?', alice, grade));
  assert.equal(latest(alice).items[0].op, 'remove');
  undoChange(alice, { id: ungrade });
  const g = one('SELECT certificate,photo FROM grades WHERE id=?', grade);
  assert.equal(g.certificate, '123');
  assert.deepEqual(Buffer.from(g.photo), png);
});

test('trades and other collectors’ changes cannot be reverted one-sidedly', () => {
  change(bob, 'holding', () => changeQuantity(bob, 's-2:N', bob1, 1));
  const trade = change(alice, 'settle', () => {
    changeQuantity(alice, 's-1:N', one1, -1);
    changeQuantity(bob, 's-1:N', bob1, 1);
  });
  assert.deepEqual(undoChange(alice, { id: trade }), { ok: false, reason: 'trade' });
  const seen = journalList(bob, {}).items[0];
  assert.equal(seen.id, trade);
  assert.equal(seen.can, null);
  // Bob's list never shows Alice's own changes, and her ids are not his to revert.
  assert.ok(journalList(bob, {}).items.every((i) => i.id === trade || i.items.every((x) => x.album !== 'Two')));
  const mine = change(alice, 'holding', () => changeQuantity(alice, 's-2:N', two1, 1));
  assert.throws(() => undoChange(bob, { id: mine }), /change_not_found/);
});

test('undo last reverts the newest change; removed copies keep their history', () => {
  const x = change(alice, 'v2/copy-remove', () => {
    const id = one("SELECT id FROM copies WHERE user_id=? AND printing_id='s-1:R' AND removed IS NULL ORDER BY id LIMIT 1", alice).id;
    removeCopy(alice, { id, reduce: true });
  });
  const n = qty(alice, 's-1:R', one1);
  const r = undoLast(alice);
  assert.equal(r.ok, true);
  assert.equal(r.item.id, x);
  assert.equal(qty(alice, 's-1:R', one1), n + 1);
});

test('the list pages backwards and filters by card', () => {
  const page = journalList(alice, {});
  assert.ok(page.items.length > 5);
  const eevee = journalList(alice, { card: 's-2' }).items;
  assert.ok(eevee.length >= 3);
  assert.ok(eevee.every((i) => i.items.length === 0 || i.items.some((x) => x.card?.id === 's-2')));
  const older = journalList(alice, { before: page.items[2].id }).items;
  assert.equal(older[0].id, page.items[3].id);
});
