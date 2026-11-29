// Binder rename and delete: contents move to another binder with their copies, nothing orphaned.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'poke-albums-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
process.env.RARITYFOLIO_DATA = dir;
const { run, one, all, changeQuantity } = await import('../server/db.mjs');
const { upsertSet, importRows } = await import('../server/importer.mjs');
const { albumList, renameAlbum, deleteAlbum } = await import('../server/albums.mjs');

const src = 'https://example.test/albums';
upsertSet({ id: 'al', code: 'AL', name: 'Album set', series: 'Test', released: '2026-01-01', source: src });
importRows('albums-test', [
  { kind: 'card', id: 'al-1', set_id: 'al', number: '1', name: 'Alpha', source: src + '/1' },
  { kind: 'card', id: 'al-2', set_id: 'al', number: '2', name: 'Beta', source: src + '/2' },
  { kind: 'printing', id: 'al-1:N', card_id: 'al-1', variant: 'Normal', source: src + '/1n' },
  { kind: 'printing', id: 'al-2:H', card_id: 'al-2', variant: 'Holo', source: src + '/2h' },
]);
run("INSERT INTO users(handle,password) VALUES('Keeper','x:y')");
const u = one("SELECT id FROM users WHERE handle='Keeper'").id;
const album = (name) => Number(run('INSERT INTO albums(user_id,name) VALUES(?,?)', u, name).lastInsertRowid);
const main = album('Binder 01'),
  test1 = album('binder1'),
  empty = album('Empty');
changeQuantity(u, 'al-1:N', main, 1);
changeQuantity(u, 'al-1:N', test1, 2);
changeQuantity(u, 'al-2:H', test1, 1);
run("INSERT INTO copies(user_id,printing_id,album_id,condition,note) VALUES(?,'al-2:H',?,'NM','kept')", u, test1);
run("INSERT INTO goals(user_id,name,set_id,mode,album_id) VALUES(?,'Goal','al','base',?)", u, test1);

test('lists binders with card counts', () => {
  assert.deepEqual(
    albumList(u).map((a) => [a.name, a.cards]),
    [['Binder 01', 1], ['binder1', 3], ['Empty', 0]],
  );
});

test('renames a binder but keeps names unique', () => {
  assert.throws(() => renameAlbum(u, { album: test1, name: 'Binder 01' }), /album_exists/);
  assert.equal(renameAlbum(u, { album: test1, name: 'Test binder' }).name, 'Test binder');
  assert.equal(one('SELECT name FROM albums WHERE id=?', test1).name, 'Test binder');
});

test('a binder with cards needs a target and hands everything over', () => {
  assert.throws(() => deleteAlbum(u, { album: test1 }), /album_not_empty/);
  const r = deleteAlbum(u, { album: test1, into: main });
  assert.equal(r.moved, 3);
  assert.equal(one('SELECT count(*) n FROM albums WHERE id=?', test1).n, 0);
  assert.deepEqual(
    all('SELECT printing_id,album_id,qty FROM holdings WHERE user_id=? ORDER BY printing_id', u).map((h) => ({ ...h })),
    [
      { printing_id: 'al-1:N', album_id: main, qty: 3 },
      { printing_id: 'al-2:H', album_id: main, qty: 1 },
    ],
  );
  const copy = one("SELECT album_id,condition,note,removed FROM copies WHERE user_id=? AND printing_id='al-2:H'", u);
  assert.deepEqual({ ...copy }, { album_id: main, condition: 'NM', note: 'kept', removed: null });
  assert.equal(one('SELECT album_id FROM goals WHERE user_id=?', u).album_id, main);
});

test('an empty binder is deleted without a target, the last one never', () => {
  deleteAlbum(u, { album: empty });
  assert.deepEqual(albumList(u).map((a) => a.id), [main]);
  assert.throws(() => deleteAlbum(u, { album: main }), /last_album/);
  assert.throws(() => deleteAlbum(u, { album: 999 }), /album_not_found/);
});
