// Výloha (server/showcase.mjs, migration 33): an own collection shared by a secret link with only
// the fields its owner picked, never private or owner-only data, revocable at once.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'rf-showcase-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { db, run } = await import('../server/db.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');
const { showcasePage } = await import('../server/showcase.mjs');

const call = (key, u, b = {}, q = {}) => routes.get(key).fn({ u, b, q });
const seg = (marker, payload) => {
  const b = Buffer.alloc(4);
  b[0] = 0xff;
  b[1] = marker;
  b.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([b, payload]);
};
const jpeg = (fill = 0) =>
  Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    seg(0xe0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'latin1')),
    seg(0xc0, Buffer.from([8, 0x01, 0xe0, 0x02, 0x80, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1])),
    seg(0xda, Buffer.from([3, 1, 0, 2, 0x11, 3, 0x11, 0, 0x3f, 0])),
    Buffer.alloc(2000, fill),
    Buffer.from([0xff, 0xd9]),
  ]);

let ann, ben, mod, sp, item, front, doc;
before(() => {
  const user = (h, pw = 'x') => Number(run('INSERT INTO users(handle,password,visible) VALUES(?,?,1)', h, pw).lastInsertRowid);
  ann = user('ann');
  ben = user('ben');
  mod = user('mod');
  run('INSERT INTO admins VALUES(?)', mod);
  sp = call('POST collections', ann, { name: 'Odznaky', palette: 'ruby', mark: 'award' }).id;
  call('POST collection/field', ann, { space: sp, label: 'Výrobce', type: 'text' });
  call('POST collection/field', ann, { space: sp, label: 'Sériové číslo', type: 'text', private: '1' });
  const fields = call('GET collection', ann, {}, { sp }).fields;
  const key = (label) => fields.find((f) => f.label === label).key;
  item = call('POST items', ann, {
    space: sp, title: 'Odznak Sokol', year_from: 1930, country: 'CS', est_amount: 400, est_currency: 'CZK',
    paid_amount: 150, paid_currency: 'CZK', location: 'Krabice 3', note: 'od dědy', tags: 'sokol',
    ['f_' + key('Výrobce')]: 'Karnet', ['f_' + key('Sériové číslo')]: 'SN-123',
  }).id;
  call('POST items', ann, { space: sp, title: 'Hledaný odznak', state: 'wanted' });
  front = call('POST items/photo', ann, { item, photo: jpeg(1).toString('base64'), thumb: jpeg(2).toString('base64') }).id;
  doc = call('POST items/photo', ann, { item, role: 'document', photo: jpeg(3).toString('base64') }).id;
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

let token;
test('off until published; the owner picks fields, private ones are never offered', () => {
  const s = call('GET collection/showcase', ann, {}, { sp });
  assert.equal(s.on, false);
  assert.deepEqual(s.offered.map((f) => f.label), ['Výrobce']);
  const all = s.offered.map((f) => f.key);
  const secret = call('GET collection', ann, {}, { sp }).fields.find((f) => f.private).key;
  const on = call('POST collection/showcase', ann, { sp, intro: 'Moje odznaky', fields: [...all, secret], show_value: '1', show_photos: '1', scope: 'all' });
  assert.equal(on.on, true);
  assert.match(on.path, /^\/s\/[A-Za-z0-9_-]{16,32}$/);
  assert.deepEqual(on.fields, all, 'the private field is dropped');
  token = on.token;
  assert.throws(() => call('GET collection/showcase', ben, {}, { sp }), /collection_not_found/);
  assert.throws(() => call('POST collection/showcase', ben, { sp }), /collection_not_found/);
});

test('the public page shows owned items with chosen fields only', () => {
  const p = call('GET showcase', 0, {}, { t: token });
  assert.equal(p.collection.name, 'Odznaky');
  assert.equal(p.intro, 'Moje odznaky');
  assert.equal(p.items.length, 1, 'wanted items stay out');
  const it = p.items[0];
  assert.equal(it.title, 'Odznak Sokol');
  assert.equal(it.est_amount, 400);
  assert.equal(it.photo, front);
  assert.deepEqual(Object.values(it.fields), ['Karnet']);
  const text = JSON.stringify(p);
  for (const secret of ['SN-123', 'Krabice 3', 'od dědy', '150', 'sokol"']) assert.ok(!text.includes(secret), secret + ' must not leak');
  const one_ = call('GET showcase/item', 0, {}, { t: token, id: item });
  assert.deepEqual(one_.photos.map((x) => x.id), [front], 'document photos stay private');
  assert.ok(!JSON.stringify(one_).includes('SN-123'));
});

test('photos: only the showcased, non-document ones; value and photos can be hidden', () => {
  const res = { writeHead(s, h) { this.status = s; this.head = h; }, end(b) { this.body = b; } };
  routes.get('GET showcase/photo').fn({ u: 0, q: { t: token, id: front, thumb: '1' }, res });
  assert.equal(res.status, 200);
  assert.throws(() => routes.get('GET showcase/photo').fn({ u: 0, q: { t: token, id: doc }, res }), /not_found/);
  const other = call('POST collections', ben, { name: 'Jiné' }).id;
  const theirs = call('POST items', ben, { space: other, title: 'Cizí' }).id;
  const foreign = call('POST items/photo', ben, { item: theirs, photo: jpeg(4).toString('base64') }).id;
  assert.throws(() => routes.get('GET showcase/photo').fn({ u: 0, q: { t: token, id: foreign }, res }), /not_found/);
  call('POST collection/showcase', ann, { sp, fields: [], show_value: '0', show_photos: '0' });
  const p = call('GET showcase', 0, {}, { t: token });
  assert.equal(p.items[0].est_amount, undefined);
  assert.equal(p.items[0].photo, undefined);
  assert.deepEqual(p.items[0].fields, {});
  assert.throws(() => routes.get('GET showcase/photo').fn({ u: 0, q: { t: token, id: front }, res }), /not_found/);
  assert.equal(call('GET collection/showcase', ann, {}, { sp }).token, token, 'saving keeps the link');
});

test('views are counted for others; the link page is never indexed', () => {
  const before_ = call('GET collection/showcase', ann, {}, { sp }).views;
  call('GET showcase', ann, {}, { t: token });
  call('GET showcase', ben, {}, { t: token });
  assert.equal(call('GET collection/showcase', ann, {}, { sp }).views, before_ + 1);
  const page = showcasePage('/s/' + token);
  assert.equal(page.status, 200);
  assert.match(page.html, /<title>Odznaky · Rarityfolio<\/title>/);
  assert.match(page.html, /noindex/);
  assert.equal(showcasePage('/s/' + 'x'.repeat(20)).status, 404);
});

test('blocks hide it both ways; reports and moderation remove it; revoking ends the link', () => {
  call('POST block', ben, { user: ann });
  assert.throws(() => call('GET showcase', ben, {}, { t: token }), /not_found/);
  call('POST unblock', ben, { user: ann });
  const rep = call('POST report', ben, { kind: 'showcase', ref: token, reason: 'offensive' });
  call('POST moderation', mod, { id: rep.id, action: 'remove' });
  assert.throws(() => call('GET showcase', 0, {}, { t: token }), /not_found/);
  const again = call('POST collection/showcase', ann, { sp }).token;
  assert.notEqual(again, token, 'a new link gets a new token');
  call('POST collection/showcase/revoke', ann, { sp });
  assert.throws(() => call('GET showcase', 0, {}, { t: again }), /not_found/);
  assert.equal(call('GET collection/showcase', ann, {}, { sp }).on, false);
});

test('K06: a new showcase shows only the picked items; the owner can show the whole collection', () => {
  const sp2 = call('POST collections', ann, { name: 'Mince', palette: 'gold', mark: 'coin' }).id;
  const a = call('POST items', ann, { space: sp2, title: 'Dukát' }).id;
  call('POST items', ann, { space: sp2, title: 'Groš' });
  const on = call('POST collection/showcase', ann, { sp: sp2 });
  assert.equal(on.scope, 'picked', 'picked items by default');
  assert.equal(on.picked, 0);
  assert.equal(call('GET showcase', 0, {}, { t: on.token }).count, 0, 'nothing until the owner picks');
  assert.deepEqual(call('POST collection/showcase/item', ann, { id: a, on: '1' }), { on: true, scope: 'picked', picked: true, owned: true });
  assert.throws(() => call('POST collection/showcase/item', ben, { id: a, on: '1' }), /not_found/);
  const p = call('GET showcase', 0, {}, { t: on.token });
  assert.deepEqual(p.items.map((i) => i.title), ['Dukát']);
  const later = call('POST items', ann, { space: sp2, title: 'Tolar' }).id;
  assert.equal(call('GET showcase', 0, {}, { t: on.token }).count, 1, 'new items stay out until picked');
  assert.throws(() => call('GET showcase/item', 0, {}, { t: on.token, id: later }), /not_found/);
  assert.equal(call('POST collection/showcase', ann, { sp: sp2, intro: 'x' }).scope, 'picked', 'saving without a scope keeps it');
  assert.equal(call('POST collection/showcase', ann, { sp: sp2, scope: 'all' }).scope, 'all');
  assert.equal(call('GET showcase', 0, {}, { t: on.token }).count, 3);
  call('POST collection/showcase/revoke', ann, { sp: sp2 });
  const again = call('POST collection/showcase', ann, { sp: sp2 });
  assert.equal(again.picked, 1, 'picks outlive the link');
  call('POST collection/showcase/item', ann, { id: a, on: '0' });
  assert.equal(call('GET collection/showcase', ann, {}, { sp: sp2 }).picked, 0);
});
