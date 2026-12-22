import { test, before, after } from 'node:test';
import './fx-clock.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'poke-trade-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { db, one, all, run, changeQuantity, quantity } = await import('../server/db.mjs');
const { upsertSet, importRows } = await import('../server/importer.mjs');
const { listing, propose } = await import('../server/market.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');
const { free, reserved, tradesWaiting } = await import('../server/v2/trades.mjs');
const { trustOf, tradeWarnings } = await import('../server/v2/trust.mjs');
const { balance } = await import('../public/v2-trade-math.js');

const src = 'https://example.test/fixture';
const call = (key, u, b = {}, q = {}) => routes.get(key).fn({ u, b, q });
let ash, misty, brock, guest, hidden, albums;
const P = (n) => 'x-' + n + ':N';
before(() => {
  upsertSet({ id: 'x', code: 'TRD', name: 'Trade Set', series: 'Test', released: '2026-01-01', source: src });
  const rows = [];
  for (let i = 1; i <= 6; i++) {
    rows.push({ kind: 'card', id: 'x-' + i, set_id: 'x', number: String(i), name: 'Card ' + i, source: src });
    rows.push({ kind: 'printing', id: P(i), card_id: 'x-' + i, variant: 'Normal', source: src });
  }
  importRows('fixture', rows);
  // USD reference prices; fixing.json converts 1 USD = 22.262 CZK.
  for (const [i, usd] of [
    [1, 10],
    [2, 5],
    [3, 20],
    [4, 2],
    [5, 1],
  ])
    run("INSERT INTO prices(printing_id,amount,currency,observed,source) VALUES(?,?,'USD','2026-11-20',?)", P(i), usd, src);
  const user = (h, visible = 1, password = 'x') => Number(run('INSERT INTO users(handle,password,visible) VALUES(?,?,?)', h, password, visible).lastInsertRowid);
  ash = user('ash');
  misty = user('misty');
  brock = user('brock');
  hidden = user('hidden', 0);
  guest = Number(run('INSERT INTO users(handle) VALUES(NULL)').lastInsertRowid);
  albums = {};
  for (const u of [ash, misty, brock, hidden, guest]) albums[u] = Number(run("INSERT INTO albums(user_id,name) VALUES(?,'Binder')", u).lastInsertRowid);
  changeQuantity(ash, P(1), albums[ash], 2);
  changeQuantity(ash, P(2), albums[ash], 1);
  changeQuantity(misty, P(3), albums[misty], 1);
  changeQuantity(misty, P(4), albums[misty], 2);
  changeQuantity(hidden, P(5), albums[hidden], 1);
  listing(misty, { printing: P(3), kind: 'offer', qty: 1 });
  listing(misty, { printing: P(4), kind: 'offer', qty: 1 });
  listing(misty, { printing: P(1), kind: 'want', qty: 1 });
  listing(hidden, { printing: P(5), kind: 'offer', qty: 1 });
  run('INSERT INTO wish_items(user_id,printing_id) VALUES(?,?)', ash, P(3));
  run('INSERT INTO wish_items(user_id,printing_id) VALUES(?,?)', ash, P(5));
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('trade maths: balance, even top-up and the 40 % rule', () => {
  const b = balance({ give: [{ qty: 2, value: 100 }], get: [{ qty: 1, value: 150 }, { qty: 1, value: null }], cash: 0, mine: 'a' });
  assert.deepEqual([b.give, b.get, b.diff, b.even, b.unpriced, b.unbalanced], [200, 150, -50, -50, 1, false]);
  assert.equal(balance({ give: [{ qty: 1, value: 1000 }], get: [{ qty: 1, value: 300 }] }).unbalanced, true);
  // Cash counts on the right side for each party.
  const viewB = balance({ give: [{ qty: 1, value: 300 }], get: [{ qty: 1, value: 1000 }], cash: 700, mine: 'b' });
  assert.equal(viewB.in, 1700);
  assert.equal(viewB.even, -700);
  assert.equal(balance({ give: [], get: [{ qty: 1, value: 100 }], cash: 100, mine: 'a' }).diff, 0);
});

test('matching pairs my wishlist with public offers and their wants with my free cards', () => {
  const m = call('GET trade-matches', ash);
  assert.equal(m.length, 1, 'hidden profiles never match');
  assert.equal(m[0].partner.handle, 'misty');
  assert.deepEqual(m[0].get.map((x) => x.printing), [P(3)]);
  assert.deepEqual(m[0].give.map((x) => x.printing), [P(1)]);
  assert.equal(m[0].both, true);
  assert.equal(m[0].get[0].value, Math.round(20 * 22.262));
  const c = call('GET trade-compose', ash, {}, { partner: misty });
  assert.deepEqual(c.prefill.give, [{ printing: P(1), qty: 1 }]);
  assert.deepEqual(c.prefill.want, [{ printing: P(3), qty: 1 }]);
  assert.equal(c.offers.find((o) => o.printing === P(3)).wanted, true);
  assert.deepEqual(call('GET trade-mine', ash, {}, { q: 'card 2' }).map((r) => r.printing), [P(2)]);
  assert.throws(() => call('GET trade-compose', ash, {}, { partner: hidden }), /invalid_trade/);
});

test('proposals check partners, public offers and free quantities', () => {
  for (const key of ['POST trade', 'POST trade-action', 'GET trade-matches']) assert.equal(routes.get(key).auth, 'member');
  const base = { partner: misty, give: [{ printing: P(1), qty: 1 }], want: [{ printing: P(3), qty: 1 }] };
  assert.throws(() => call('POST trade', ash, { ...base, partner: hidden }), /invalid_trade/);
  assert.throws(() => call('POST trade', ash, { ...base, partner: ash }), /invalid_trade/);
  assert.throws(() => call('POST trade', ash, { ...base, want: [{ printing: P(4), qty: 2 }] }), /not_offered/);
  assert.throws(() => call('POST trade', ash, { ...base, want: [{ printing: P(6), qty: 1 }] }), /not_offered/);
  assert.throws(() => call('POST trade', ash, { ...base, give: [{ printing: P(1), qty: 3 }] }), /not_enough/);
  assert.throws(() => call('POST trade', ash, { ...base, give: [] }), /empty_trade/);
  assert.throws(() => call('POST trade', ash, { ...base, give: [{ printing: P(1), qty: 1 }, { printing: P(1), qty: 1 }] }), /duplicate_item/);
  // Buying for cash only is allowed when the money goes the right way.
  assert.ok(call('POST trade', ash, { partner: misty, give: [], want: [{ printing: P(4), qty: 1 }], cash: 50 }).id);
});

test('accepted trades reserve cards (also for V1) and move them after both confirm the handover', () => {
  const { id } = call('POST trade', ash, {
    partner: misty,
    give: [
      { printing: P(1), qty: 1, condition: 'NM' },
      { printing: P(2), qty: 1 },
    ],
    want: [{ printing: P(3), qty: 1 }],
    note: 'Předání v Brně?',
  });
  let d = call('GET trade', misty, {}, { id });
  assert.equal(d.me, 'b');
  assert.deepEqual(d.actions, ['accept', 'decline', 'counter']);
  assert.equal(d.balance.give, Math.round(20 * 22.262));
  assert.equal(d.balance.get, Math.round(10 * 22.262) + Math.round(5 * 22.262));
  assert.ok(d.warnings.some((w) => w.code === 'new_trader'));
  assert.throws(() => call('POST trade-action', ash, { id, action: 'accept' }), /invalid_trade/);
  d = call('POST trade-action', misty, { id, action: 'accept' });
  assert.equal(d.state, 'accepted');
  assert.equal(reserved(ash, P(1)), 1);
  assert.equal(free(ash, P(1)), 1);
  // V1 sees the reservation: only one copy of two can be offered or traded there.
  assert.throws(() => listing(ash, { printing: P(1), kind: 'offer', qty: 2 }), /invalid_quantity/);
  assert.doesNotThrow(() => listing(ash, { printing: P(1), kind: 'offer', qty: 1 }));
  assert.throws(() => propose(ash, { recipient: misty, give: P(2), want: P(4), give_qty: 1, want_qty: 1 }), /invalid_quantity/);
  // Reviews only after completion; one side confirming moves nothing.
  assert.throws(() => call('POST trade-review', misty, { id, rating: 5 }), /review_not_allowed/);
  d = call('POST trade-action', ash, { id, action: 'done' });
  assert.equal(d.state, 'accepted');
  assert.equal(quantity(misty, P(1)), 0);
  assert.deepEqual(d.actions, ['cancel', 'undo']);
  d = call('POST trade-action', misty, { id, action: 'done' });
  assert.equal(d.state, 'completed');
  assert.deepEqual([quantity(ash, P(1)), quantity(ash, P(2)), quantity(ash, P(3))], [1, 0, 1]);
  assert.deepEqual([quantity(misty, P(1)), quantity(misty, P(2)), quantity(misty, P(3))], [1, 1, 0]);
  assert.equal(one("SELECT count(*) n FROM listings WHERE user_id=? AND printing_id=? AND kind='offer'", misty, P(3)).n, 0, 'offer used up');
  assert.equal(one("SELECT count(*) n FROM listings WHERE user_id=? AND printing_id=? AND kind='want'", misty, P(1)).n, 0, 'want fulfilled');
  assert.equal(reserved(ash, P(1)), 0);
  // Reviews: once per party, after completion.
  d = call('POST trade-review', misty, { id, rating: 5, comment: 'Rychlé a férové' });
  assert.ok(!d.actions.includes('review'));
  assert.throws(() => call('POST trade-review', misty, { id, rating: 4 }), /review_exists/);
  assert.throws(() => call('POST trade-review', ash, { id, rating: 9 }), /invalid_number/);
  const t = trustOf(ash);
  assert.deepEqual([t.trades, t.reviews, t.rating], [1, 1, 5]);
});

test('counter-offers swap sides and close the original; vanished cards block completion', () => {
  changeQuantity(ash, P(1), albums[ash], 1); // ash has P1 ×2 again
  listing(misty, { printing: P(4), kind: 'offer', qty: 1 });
  const { id } = call('POST trade', ash, { partner: misty, give: [{ printing: P(1), qty: 1 }], want: [{ printing: P(4), qty: 1 }], cash: 30 });
  const c = call('GET trade-compose', misty, {}, { partner: ash, parent: id });
  assert.deepEqual(c.prefill, { give: [{ printing: P(4), qty: 1, condition: null }], want: [{ printing: P(1), qty: 1 }], cash: -30 });
  // ash has no public offers: in a counter misty may ask only for what ash proposed.
  assert.throws(() => call('POST trade', misty, { partner: ash, parent: id, give: [{ printing: P(4), qty: 1 }], want: [{ printing: P(2), qty: 1 }] }), /not_offered|printing/);
  const counter = call('POST trade', misty, { partner: ash, parent: id, give: [{ printing: P(4), qty: 1 }], want: [{ printing: P(1), qty: 1 }], cash: 0 });
  assert.equal(one('SELECT state FROM trade2 WHERE id=?', id).state, 'countered');
  assert.equal(call('GET trade', ash, {}, { id }).child, counter.id);
  call('POST trade-action', ash, { id: counter.id, action: 'accept' });
  // ash removes the promised cards in V1 before the handover.
  changeQuantity(ash, P(1), albums[ash], -2);
  call('POST trade-action', ash, { id: counter.id, action: 'done' });
  assert.throws(() => call('POST trade-action', misty, { id: counter.id, action: 'done' }), /not_enough/);
  const d = call('GET trade', misty, {}, { id: counter.id });
  assert.equal(d.state, 'accepted', 'nothing moved, nothing half-saved');
  assert.equal(d.doneMe, false);
  assert.equal(call('POST trade-action', misty, { id: counter.id, action: 'cancel' }).state, 'cancelled');
  assert.equal(quantity(misty, P(4)), 2);
});

test('warnings flag unbalanced, high-value and unknown partners', () => {
  const w = tradeWarnings({ give: [{ qty: 1, value: 6000 }], get: [{ qty: 1, value: 1000 }], partner: { trades: 0, since: '2026-11-21', reviews: 0, region: null }, now: new Date('2026-11-22T12:00:00Z') });
  assert.deepEqual(w.warnings.map((x) => x.code).sort(), ['high_value', 'new_account', 'new_trader', 'no_region', 'unbalanced']);
  const ok = tradeWarnings({ give: [{ qty: 1, value: 100 }], get: [{ qty: 1, value: 90 }], partner: { trades: 3, since: '2025-01-01', reviews: 3, rating: 4.7, region: 'JHM' } });
  assert.deepEqual(ok.warnings, []);
});

test('region, binder showcase and the public trader page', () => {
  assert.throws(() => call('POST trade-settings', ash, { region: 'XX' }), /invalid_choice/);
  const extra = Number(run("INSERT INTO albums(user_id,name) VALUES(?,'Showcase')", ash).lastInsertRowid);
  let s = call('POST trade-settings', ash, { region: 'JHM', meetup: true, post: false, showcase: [albums[ash], extra] });
  assert.deepEqual(s.region, { region: 'JHM', meetup: 1, post: 0 });
  assert.equal(s.albums.filter((a) => a.shown).length, 2);
  assert.throws(() => call('POST trade-settings', ash, { showcase: [albums[misty]] }), /album_not_found/);
  const p = call('GET trader', misty, {}, { handle: 'ASH' });
  assert.equal(p.trader.region, 'JHM');
  assert.equal(p.trader.post, false);
  assert.equal(p.showcase.length, 2);
  assert.ok(p.showcase[0].cards.some((c) => c.id === 'x-3'));
  assert.equal(p.reviews[0].comment, 'Rychlé a férové');
  assert.throws(() => call('GET trader', ash, {}, { handle: 'hidden' }), /trader_not_found/);
  // Deleting an album removes it from the showcase (no V1 code needed).
  run('DELETE FROM albums WHERE id=?', extra);
  assert.equal(call('GET trade-settings', ash).albums.filter((a) => a.shown).length, 1);
});

test('handing over part of an offered stack keeps the rest of both listings (M04)', () => {
  const user = (h) => Number(run("INSERT INTO users(handle,password,visible) VALUES(?, 'x', 1)", h).lastInsertRowid);
  const a = user('m04a'),
    b = user('m04b');
  const album = (u) => Number(run("INSERT INTO albums(user_id,name) VALUES(?,'Binder')", u).lastInsertRowid);
  changeQuantity(a, P(6), album(a), 3);
  changeQuantity(b, P(5), album(b), 2);
  listing(a, { printing: P(6), kind: 'offer', qty: 3, sleeved: true, sealed: true });
  listing(b, { printing: P(5), kind: 'offer', qty: 2 });
  const { id } = call('POST trade', a, { partner: b, give: [{ printing: P(6), qty: 1 }], want: [{ printing: P(5), qty: 1 }] });
  call('POST trade-action', b, { id, action: 'accept' });
  call('POST trade-action', a, { id, action: 'done' });
  assert.equal(call('POST trade-action', b, { id, action: 'done' }).state, 'completed');
  const offer = (u, p) => one("SELECT qty FROM listings WHERE user_id=? AND printing_id=? AND kind='offer'", u, p)?.qty || 0;
  assert.deepEqual([quantity(a, P(6)), quantity(b, P(5))], [2, 1]);
  assert.deepEqual([offer(a, P(6)), offer(b, P(5))], [2, 1]);
  // What is left keeps its packaging marks.
  assert.deepEqual({ ...one('SELECT sleeved,sealed FROM listings WHERE user_id=? AND printing_id=?', a, P(6)) }, { sleeved: 1, sealed: 1 });
  // Handing over everything that is left ends the listing.
  const t2 = call('POST trade', a, { partner: b, give: [{ printing: P(6), qty: 2 }], want: [{ printing: P(5), qty: 1 }] }).id;
  call('POST trade-action', b, { id: t2, action: 'accept' });
  call('POST trade-action', a, { id: t2, action: 'done' });
  call('POST trade-action', b, { id: t2, action: 'done' });
  assert.equal(offer(a, P(6)), 0);
});

test('a private proposer gets a counter-offer, without showing their private lists', () => {
  const user = (h, visible) => {
    const id = Number(run('INSERT INTO users(handle,password,visible) VALUES(?,?,?)', h, 'x', visible).lastInsertRowid);
    return [id, Number(run("INSERT INTO albums(user_id,name) VALUES(?,'Binder')", id).lastInsertRowid)];
  };
  const [shy, shyAlbum] = user('shy', 0),
    [open, openAlbum] = user('open', 1);
  changeQuantity(shy, P(1), shyAlbum, 1);
  changeQuantity(shy, P(2), shyAlbum, 1);
  changeQuantity(open, P(3), openAlbum, 1);
  listing(shy, { printing: P(2), kind: 'offer', qty: 1 });
  listing(open, { printing: P(3), kind: 'offer', qty: 1 });
  const { id } = call('POST trade', shy, { partner: open, give: [{ printing: P(1), qty: 1 }], want: [{ printing: P(3), qty: 1 }] });
  assert.equal(tradesWaiting(open), 1);
  assert.equal(tradesWaiting(shy), 0);
  const c = call('GET trade-compose', open, {}, { partner: shy, parent: id });
  assert.deepEqual(c.offers.map((o) => o.printing), [P(1)], 'only the proposed card');
  assert.deepEqual(c.theirWants, []);
  const want = (n) => ({ partner: shy, parent: id, give: [{ printing: P(3), qty: 1 }], want: [{ printing: P(n), qty: 1 }], cash: -100 });
  assert.throws(() => call('POST trade', open, want(2)), /not_offered/);
  assert.throws(() => call('POST trade', open, { ...want(1), parent: undefined }), /invalid_trade/);
  const counter = call('POST trade', open, want(1));
  assert.equal(tradesWaiting(shy), 1);
  // Accepted: both hand over, and the promised card leaves the Market.
  const offered = () => call('GET market-offers', ash, {}, { scope: 'world', q: 'open' }).people.length;
  assert.equal(offered(), 1);
  call('POST trade-action', shy, { id: counter.id, action: 'accept' });
  assert.equal(offered(), 0);
  assert.deepEqual([tradesWaiting(open), tradesWaiting(shy)], [1, 1]);
  call('POST trade-action', shy, { id: counter.id, action: 'done' });
  assert.deepEqual([tradesWaiting(open), tradesWaiting(shy)], [1, 0]);
});

test('the same proposal sent twice stays one, and a sale closes proposals it made impossible', () => {
  const user = (h) => Number(run("INSERT INTO users(handle,password,visible) VALUES(?,'x',1)", h).lastInsertRowid);
  const [seller, buyer, other] = ['seller2', 'buyer2', 'other2'].map(user);
  for (const u of [seller, buyer, other]) run("INSERT INTO albums(user_id,name) VALUES(?,'Binder')", u);
  const album = one('SELECT id FROM albums WHERE user_id=?', seller).id;
  changeQuantity(seller, P(6), album, 1);
  listing(seller, { printing: P(6), kind: 'offer', qty: 1 });
  const offer = { partner: seller, want: [{ printing: P(6), qty: 1 }], give: [], cash: 10 };
  const first = call('POST trade', buyer, offer);
  assert.equal(call('POST trade', buyer, { ...offer, note: 'new note' }).id, first.id);
  assert.equal(one('SELECT note FROM trade2 WHERE id=?', first.id).note, 'new note');
  const raised = call('POST trade', buyer, { ...offer, cash: 20 });
  assert.notEqual(raised.id, first.id);
  const rival = call('POST trade', other, offer);
  call('POST trade-action', seller, { id: first.id, action: 'accept' });
  assert.equal(one('SELECT state FROM trade2 WHERE id=?', rival.id).state, 'proposed'); // the deal may still fall through
  call('POST trade-action', seller, { id: first.id, action: 'done' });
  call('POST trade-action', buyer, { id: first.id, action: 'done' });
  assert.equal(one('SELECT state FROM trade2 WHERE id=?', first.id).state, 'completed');
  for (const id of [raised.id, rival.id]) assert.equal(one('SELECT state FROM trade2 WHERE id=?', id).state, 'cancelled');
});
