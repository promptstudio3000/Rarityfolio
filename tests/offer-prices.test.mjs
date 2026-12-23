// Prices of collectors' offers (server/v2/offer-terms.mjs, migration 40): price, condition and photo
// of an offered card, where buyers see them, and sealed products offered for a price.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import './fx-clock.mjs';
const dir = mkdtempSync(join(tmpdir(), 'rf-prices-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { db, one, run, changeQuantity } = await import('../server/db.mjs');
const { upsertSet, importRows } = await import('../server/importer.mjs');
const { listing, listings } = await import('../server/market.mjs');
const { mediaUsage } = await import('../server/storage.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');

const src = 'https://example.test/fixture';
const call = (key, u, b = {}, q = {}, res) => routes.get(key).fn({ u, b, q, res });
const P = (n) => 'o-' + n + ':N';
// The smallest JPEG the server accepts: SOI, a comment (metadata, stripped), a frame, EOI.
const jpeg = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xfe, 0, 8]), Buffer.from('Doma 5'),
  Buffer.from([0xff, 0xc0, 0, 11, 8, 0, 1, 0, 1, 1, 1, 0x11, 0, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 63, 0, 0, 0xff, 0xd9]),
]);
let seller, buyer;
before(() => {
  upsertSet({ id: 'o', code: 'OFR', name: 'Offers', series: 'Test', released: '2026-01-01', source: src });
  const rows = [];
  for (const n of [1, 2]) {
    rows.push({ kind: 'card', id: 'o-' + n, set_id: 'o', number: String(n), name: 'Card ' + n, source: src });
    rows.push({ kind: 'printing', id: P(n), card_id: 'o-' + n, variant: 'Normal', source: src });
  }
  importRows('fixture', rows);
  const user = (h) => {
    const id = Number(run("INSERT INTO users(handle,password,visible) VALUES(?,'x',1)", h).lastInsertRowid);
    return [id, Number(run("INSERT INTO albums(user_id,name) VALUES(?,'Binder')", id).lastInsertRowid)];
  };
  let album;
  [seller, album] = user('seller');
  [buyer] = user('buyer');
  changeQuantity(seller, P(1), album, 3);
  run("INSERT INTO products(id,name,kind,set_id,source,details) VALUES('etb','Elite Trainer Box','etb','o',?,'{}')", src);
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});
const offer = (b) => listing(seller, { printing: P(1), kind: 'offer', qty: 2, ...b });
const seen = () => call('GET card-offers', buyer, {}, { card: 'o-1' })[0];

test('price, condition and photo reach every place that shows the offer', () => {
  offer({ price: '1 250,5', currency: 'CZK', condition: 'NM', photo: jpeg.toString('base64') });
  const o = seen();
  assert.deepEqual([o.ask_amount, o.ask_currency, o.ask_czk, o.condition, o.qty], [1250.5, 'CZK', 1251, 'NM', 2]);
  assert.equal(call('GET market-offers', buyer).people[0].offers[0].ask_czk, 1251);
  const hub = call('GET market-hub', buyer, {}, { channel: 'p2p' }).offers[0];
  assert.deepEqual([hub.czk, hub.amount, hub.condition, hub.photo], [1251, 1250.5, 'NM', o.photo]);
  assert.equal(call('GET trade-compose', buyer, {}, { partner: seller }).offers[0].ask_czk, 1251);
  assert.equal(listings(buyer).rows.find((r) => r.user_id === seller).ask_amount, 1250.5);
  // The comment inside the picture is gone, the picture counts to the seller's storage.
  let sent;
  const q = Object.fromEntries(new URL('http://x' + o.photo).searchParams);
  call('GET offer-photo', 0, {}, q, { writeHead() {}, end: (x) => (sent = x) });
  assert.ok(sent.length && !sent.includes('Doma 5'));
  assert.equal(mediaUsage(seller).used, sent.length);
  run('UPDATE users SET visible=0 WHERE id=?', seller);
  assert.throws(() => call('GET offer-photo', buyer, {}, q), /not_found/);
  run('UPDATE users SET visible=1 WHERE id=?', seller);
});

test('what a client leaves out stays, empty values clear it, a new offer starts clean', () => {
  offer({ qty: 1 });
  assert.deepEqual([seen().ask_amount, seen().condition, !!seen().photo], [1250.5, 'NM', true]);
  const old = seen().photo;
  offer({ price: '', condition: '', photo: jpeg.toString('base64') });
  assert.deepEqual([seen().ask_amount, seen().ask_czk, seen().condition], [null, null, null]);
  assert.notEqual(seen().photo, old, 'a new address, so no stale picture');
  offer({ photo: null, price: 5, currency: 'EUR' });
  assert.equal(seen().photo, null);
  assert.ok(seen().ask_czk > 50, 'converted');
  for (const bad of [{ price: 'abc' }, { price: -1 }, { price: 0 }]) assert.throws(() => offer(bad), /invalid_price/);
  assert.throws(() => offer({ price: 5, currency: 'XXX' }), /invalid_choice/);
  assert.throws(() => offer({ photo: Buffer.from('not a picture').toString('base64') }), /invalid_image/);
  assert.equal(seen().ask_amount, 5, 'a refused change leaves the offer as it was');
  offer({ qty: 0 });
  assert.equal(one('SELECT count(*) n FROM listing_terms').n, 0);
  offer({});
  assert.equal(seen().ask_amount, null);
});

test('part of an offer sold keeps the price of the rest', () => {
  offer({ qty: 2, price: 100, currency: 'CZK' });
  const { id } = call('POST trade', buyer, { partner: seller, give: [], want: [{ printing: P(1), qty: 1 }], cash: 100 });
  call('POST trade-action', seller, { id, action: 'accept' });
  for (const u of [seller, buyer]) {
    if (!one('SELECT 1 FROM albums WHERE user_id=?', u)) run("INSERT INTO albums(user_id,name) VALUES(?,'B')", u);
    call('POST trade-action', u, { id, action: 'done' });
  }
  assert.deepEqual([seen().qty, seen().ask_amount], [1, 100]);
});

test('sealed products are offered beside cards, priced or by agreement', () => {
  const put = (b) => call('POST sealed-offer', seller, { product: 'etb', qty: 1, price: 1200, currency: 'CZK', ...b });
  const market = (q = {}) => call('GET market-offers', buyer, {}, q);
  assert.throws(() => put({}), /invalid_quantity/, 'not owned');
  assert.throws(() => put({ add: true, price: 'x' }), /invalid_price/);
  assert.equal(call('GET sealed', seller).length, 0, 'a refused offer adds nothing to the collection');
  assert.equal(put({ qty: 2, add: true }).added, 2);
  assert.equal(put({ qty: 2, add: true }).added, 0);
  assert.equal(call('GET sealed', seller)[0].offer.qty, 2);
  const [o] = call('GET sealed-offers', buyer, {}, { product: 'etb' });
  assert.deepEqual([o.kind, o.type, o.code, o.handle, o.qty, o.ask_czk], ['sealed', 'etb', 'OFR', 'seller', 2, 1200]);
  const all = market();
  assert.deepEqual([all.kinds, all.people[0].total, all.people[0].offers.map((x) => x.kind)], [{ card: 1, sealed: 1 }, 2, ['sealed', 'card']]);
  assert.deepEqual(market({ kind: 'sealed' }).people[0].offers.map((x) => x.kind), ['sealed']);
  assert.deepEqual(market({ kind: 'sealed' }).kinds, { card: 1, sealed: 1 });
  assert.deepEqual(market({ q: 'trainer' }).kinds, { card: 0, sealed: 1 });
  assert.equal(market({ q: 'charizard' }).people.length, 0);
  const hub = call('GET market-hub', buyer, {}, { channel: 'p2p' }).offers.find((x) => x.kind === 'sealed');
  assert.deepEqual([hub.product_id, hub.type, hub.czk], ['etb', 'etb', 1200]);
  assert.equal(call('GET collector', buyer, {}, { handle: 'seller' }).sealed.length, 1);
  assert.equal(call('GET sealed-offers', seller, {}, { mine: 1 }).length, 1);
  assert.equal(call('GET sealed-offers', seller).length, 0);
  assert.deepEqual(call('GET sealed-find', seller, {}, { q: 'elite box' }).map((x) => [x.product_id, x.owned, x.offer.ask_amount]), [['etb', 2, 1200]]);
  assert.equal(call('GET sealed-find', buyer).length, 0);
  put({ price: '' });
  assert.equal(call('GET sealed-offers', buyer)[0].ask_amount, null, 'by agreement');
  put({ qty: 2 });
  call('POST sealed-open', seller, { id: call('GET sealed', seller)[0].id });
  assert.equal(call('GET sealed-offers', buyer)[0].qty, 1, 'an opened box is not for sale');
  run('UPDATE users SET visible=0 WHERE id=?', seller);
  assert.equal(call('GET sealed-offers', buyer).length, 0);
  assert.equal(call('GET sealed-offers', seller, {}, { mine: 1 }).length, 1);
  run('UPDATE users SET visible=1 WHERE id=?', seller);
  run('INSERT INTO user_blocks(blocker,blocked) VALUES(?,?)', seller, buyer);
  assert.equal(call('GET sealed-offers', buyer).length, 0);
  assert.equal(call('GET card-offers', buyer, {}, { card: 'o-1' }).length, 0);
  run('DELETE FROM user_blocks');
  put({ qty: 0 });
  assert.equal(call('GET sealed-offers', buyer).length, 0);
});
