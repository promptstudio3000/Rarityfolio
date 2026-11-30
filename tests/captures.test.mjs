// Spacesnaiper records of own-collection items (server/collections-captures.mjs, migration 26):
// the request link, the answer through rarityfolio://capture, and who may answer what.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'rf-captures-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { db, run, one } = await import('../server/db.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');

const call = (key, u, b = {}, q = {}) => routes.get(key).fn({ u, b, q });
let ann, ben, item, space;
before(() => {
  const user = (h) => Number(run("INSERT INTO users(handle,password,visible) VALUES(?,'x',1)", h).lastInsertRowid);
  ann = user('ann');
  ben = user('ben');
  space = call('POST collections', ann, { name: 'LEGO', preset: 'lego' }).id;
  item = call('POST items', ann, { space, title: 'Hogwarts Castle 71043' }).id;
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const answer = (link, extra) => {
  const q = new URL(link).searchParams;
  const back = new URL(q.get('return'));
  back.searchParams.set('state', q.get('state'));
  back.searchParams.set('ref', q.get('ref'));
  for (const [k, v] of Object.entries(extra)) back.searchParams.set(k, v);
  return back.href;
};

test('a request link matches what Spacesnaiper parses (app-handoff.ts)', () => {
  const r = call('POST items/capture', ann, { item, mode: 'object' });
  const url = new URL(r.link);
  assert.equal(url.protocol, 'spacesnaiper-capture:');
  assert.equal(url.hostname, 'object');
  const q = url.searchParams;
  assert.equal(q.get('client'), 'rarityfolio');
  assert.equal(q.get('return'), 'rarityfolio://capture');
  assert.equal(q.get('ref'), 'item:' + item);
  assert.equal(q.get('title'), 'Hogwarts Castle 71043');
  assert.match(q.get('state'), /^[A-Za-z0-9_-]{32,200}$/);
  assert.match(q.get('challenge'), /^[A-Za-z0-9_-]{43}$/);
  const row = one('SELECT * FROM item_captures WHERE state=?', q.get('state'));
  assert.equal(createHash('sha256').update(row.verifier).digest('base64url'), q.get('challenge'), 'S256 of the kept verifier');
  assert.deepEqual(r.captures.map((c) => [c.mode, c.status]), [['object', 'pending']]);
  assert.equal('verifier' in r.captures[0] || 'state' in r.captures[0], false, 'secrets never leave the server');
  assert.throws(() => call('POST items/capture', ann, { item, mode: 'room' }), /invalid_choice/);
  assert.throws(() => call('POST items/capture', ben, { item, mode: 'video' }), /item_not_found/);
});

test('the answer is saved once, only for its own user and request', () => {
  const { link } = call('POST items/capture', ann, { item, mode: 'spin' });
  const url = answer(link, { status: 'captured', space: 'sp_8f2a', revision: 'rev-1' });
  assert.throws(() => call('POST items/capture-return', ben, { url }), /capture_not_found/, "another user's state is unknown");
  assert.throws(() => call('POST items/capture-return', ann, { url: url.replace('rarityfolio://capture', 'evil://capture') }), /invalid_capture/);
  assert.throws(() => call('POST items/capture-return', ann, { url: answer(link, { status: 'captured' }) }), /invalid_capture/, 'captured needs a space');
  assert.throws(() => call('POST items/capture-return', ann, { url: answer(link, { status: 'captured', space: '../x y' }) }), /invalid_capture/);
  assert.throws(() => call('POST items/capture-return', ann, { url: answer(link, { status: 'done', space: 'a' }) }), /invalid_capture/);
  const r = call('POST items/capture-return', ann, { url });
  assert.equal(r.item, item);
  assert.equal(r.space, space);
  const c = r.captures.find((x) => x.id === r.capture);
  assert.deepEqual([c.mode, c.status, c.remote_space, c.remote_revision], ['spin', 'captured', 'sp_8f2a', 'rev-1']);
  const again = call('POST items/capture-return', ann, { url: answer(link, { status: 'failed' }) });
  assert.equal(again.again, true, 'a second answer changes nothing');
  assert.equal(one('SELECT status FROM item_captures WHERE id=?', r.capture).status, 'captured');
  assert.equal(call('GET item', ann, {}, { id: item }).captures.length, 2, 'the item detail lists its records');
});

test('cancelled and failed answers, removal, and cleanup with the collection', () => {
  const { link } = call('POST items/capture', ann, { item, mode: 'video' });
  const failed = call('POST items/capture-return', ann, { url: answer(link, { status: 'failed', error: 'Kamera\nnení k dispozici' }) });
  const c = failed.captures.find((x) => x.id === failed.capture);
  assert.equal(c.error, 'Kamera není k dispozici');
  assert.throws(() => call('POST items/capture-remove', ben, { id: c.id }), /capture_not_found/);
  assert.equal(call('POST items/capture-remove', ann, { id: c.id }).captures.some((x) => x.id === c.id), false);
  // An old request that never came back is dropped with the next one.
  run("UPDATE item_captures SET created=datetime('now','-8 days') WHERE status='pending'");
  call('POST items/capture', ann, { item, mode: 'object' });
  assert.equal(one("SELECT count(*) n FROM item_captures WHERE status='pending' AND created < datetime('now','-7 days')").n, 0);
  call('POST collections/remove', ann, { id: space, confirm: 'LEGO' });
  assert.equal(one('SELECT count(*) n FROM item_captures').n, 0);
});
