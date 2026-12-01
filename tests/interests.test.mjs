// "Co sbíráš?" (server/interests.mjs, migration 31): picking shows games and makes preset
// collections, unpicking only hides them, the same choice twice makes nothing new.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'rf-interests-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { db, run, one, all } = await import('../server/db.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');

const call = (key, u, b = {}, q = {}) => routes.get(key).fn({ u, b, q });
let ann, ben;
before(() => {
  const user = (h) => Number(run("INSERT INTO users(handle,password,visible) VALUES(?,'x',1)", h).lastInsertRowid);
  ann = user('ann');
  ben = user('ben');
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});
const live = (u) => all('SELECT preset FROM spaces WHERE user_id=? AND archived IS NULL ORDER BY id', u).map((r) => r.preset);
const hidden = (u) => JSON.parse(one('SELECT space_order FROM users WHERE id=?', u).space_order).hidden;

test('a new account has not chosen and gets no suggestion', () => {
  assert.deepEqual(call('GET collections/interests', ann), { done: false, picked: [], at: null });
});

test('picking LEGO and Pokémon makes one LEGO collection and hides the other games', () => {
  const r = call('POST collections/interests', ann, { picked: ['lego', 'pokemon'], lang: 'cs' });
  assert.equal(r.done, true);
  assert.equal(r.created.length, 1);
  assert.equal(r.first, String(r.created[0]), 'the first pick opens first');
  assert.deepEqual(live(ann), ['lego']);
  assert.equal(one('SELECT name FROM spaces WHERE id=?', r.created[0]).name, 'LEGO sety');
  assert.deepEqual(hidden(ann).sort(), ['mtg', 'op', 'ygo']);
  assert.deepEqual(r.picked, ['lego', 'pokemon']);
  // The same choice again (a retried request) makes nothing new.
  const again = call('POST collections/interests', ann, { picked: ['lego', 'pokemon'], lang: 'cs' });
  assert.deepEqual(again.created, []);
  assert.equal(one("SELECT count(*) n FROM spaces WHERE user_id=? AND preset='lego'", ann).n, 1);
});

test('unpicking hides and keeps the items; picking again brings the same collection back', () => {
  const lego = one("SELECT id FROM spaces WHERE user_id=? AND preset='lego'", ann).id;
  call('POST items', ann, { space: lego, title: 'Millennium Falcon' });
  const r = call('POST collections/interests', ann, { picked: ['coins', 'mtg'] });
  assert.deepEqual(live(ann), ['coins']);
  assert.ok(one('SELECT archived FROM spaces WHERE id=?', lego).archived, 'LEGO is hidden, not deleted');
  assert.equal(one('SELECT count(*) n FROM items WHERE space_id=?', lego).n, 1);
  assert.ok(hidden(ann).includes('pokemon') && !hidden(ann).includes('mtg'));
  assert.equal(r.first, String(one("SELECT id FROM spaces WHERE user_id=? AND preset='coins'", ann).id), 'coins come first');
  const back = call('POST collections/interests', ann, { picked: ['lego', 'coins', 'mtg'] });
  assert.deepEqual(back.created, []);
  assert.equal(one('SELECT archived FROM spaces WHERE id=?', lego).archived, null);
  assert.equal(one('SELECT count(*) n FROM items WHERE space_id=?', lego).n, 1);
  assert.deepEqual(back.picked, ['lego', 'coins', 'mtg']);
});

test('a name of their own makes a blank collection; bad keys and an empty choice are refused', () => {
  const r = call('POST collections/interests', ben, { picked: [], custom: 'Hrnky po babičce' });
  assert.equal(one('SELECT name,preset FROM spaces WHERE id=?', r.created[0]).preset, 'blank');
  assert.equal(r.first, String(r.created[0]));
  assert.throws(() => call('POST collections/interests', ben, { picked: ['nope'] }), /invalid_choice/);
  assert.throws(() => call('POST collections/interests', ben, { picked: [] }), /pick_one/);
});

test('before the first choice, an existing account gets its collections and card games suggested', () => {
  const cara = Number(run("INSERT INTO users(handle,password,visible) VALUES('cara','x',1)").lastInsertRowid);
  call('POST collections', cara, { name: 'Knihy', preset: 'books' });
  const s = call('GET collections/interests', cara);
  assert.equal(s.done, false);
  assert.deepEqual(s.picked, ['books']);
});

test('a repeated custom choice returns the same space and a manual archive stays hidden', () => {
  const u = Number(run("INSERT INTO users(handle,password) VALUES('retry','x')").lastInsertRowid);
  const b = { picked: ['lego'], custom: 'Kapsle' };
  const onePick = call('POST collections/interests', u, b);
  const twoPick = call('POST collections/interests', u, b);
  assert.deepEqual(twoPick.created, []);
  assert.equal(twoPick.first, onePick.first);
  assert.equal(one("SELECT count(*) n FROM spaces WHERE user_id=? AND name='Kapsle'",u).n, 1);
  const second = call('POST collections', u, { name: 'Manual', preset: 'lego' }).id;
  run('UPDATE spaces SET archived=CURRENT_TIMESTAMP WHERE id=?', second);
  call('POST collections/interests', u, { picked: ['lego','books'] });
  assert.ok(one('SELECT archived FROM spaces WHERE id=?', second).archived);
});
