// Market safety (server/v2/safety.mjs): blocking, reporting and the admin moderation queue.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'rarityfolio-safety-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { db, one, all, run, changeQuantity } = await import('../server/db.mjs');
const { upsertSet, importRows } = await import('../server/importer.mjs');
const { listing, listings, propose } = await import('../server/market.mjs');
const { routes } = await import('../server/v2/routes.mjs');
const { v2 } = await import('../server/v2/index.mjs');
const { hiddenFor } = await import('../server/v2/safety.mjs');

const src = 'https://example.test/fixture';
const call = (key, u, b = {}, q = {}) => routes.get(key).fn({ u, b, q });
const P = (n) => 's-' + n + ':N';
let ash, misty, brock, admin, albums;
const failsWith = (fn, message) => assert.throws(fn, (err) => err.message === message);

before(() => {
  upsertSet({ id: 's', code: 'SAF', name: 'Safety Set', series: 'Test', released: '2026-01-01', source: src });
  const rows = [];
  for (let i = 1; i <= 4; i++) {
    rows.push({ kind: 'card', id: 's-' + i, set_id: 's', number: String(i), name: 'Safe ' + i, source: src });
    rows.push({ kind: 'printing', id: P(i), card_id: 's-' + i, variant: 'Normal', source: src });
  }
  importRows('fixture', rows);
  const user = (h) => Number(run("INSERT INTO users(handle,password,visible) VALUES(?,'x',1)", h).lastInsertRowid);
  ash = user('ash');
  misty = user('misty');
  brock = user('brock');
  admin = user('mod');
  run('INSERT INTO admins(user_id) VALUES(?)', admin);
  albums = {};
  for (const u of [ash, misty, brock, admin]) albums[u] = Number(run("INSERT INTO albums(user_id,name) VALUES(?,'Binder')", u).lastInsertRowid);
  changeQuantity(ash, P(1), albums[ash], 2);
  changeQuantity(misty, P(2), albums[misty], 2);
  changeQuantity(brock, P(3), albums[brock], 1);
  listing(misty, { printing: P(2), kind: 'offer', qty: 1 });
  listing(brock, { printing: P(3), kind: 'offer', qty: 1 });
  listing(ash, { printing: P(1), kind: 'offer', qty: 1 });
  run("INSERT INTO user_profiles(user_id,bio) VALUES(?,'buy my stuff at spam.example')", brock);
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const offerOwners = (u) => call('GET market-offers', u, {}, {}).people.map((p) => p.trader.handle);
const hubP2p = (u) => call('GET market-hub', u, {}, { channel: 'p2p' }).offers.map((o) => o.handle);

test('blocking hides both sides from each other and stops trades between them', () => {
  assert.deepEqual(offerOwners(ash).sort(), ['brock', 'misty']);
  const proposal = call('POST trade', ash, { partner: misty, give: [{ printing: P(1), qty: 1 }], want: [{ printing: P(2), qty: 1 }] });
  const r = call('POST block', ash, { handle: 'misty' });
  assert.equal(r.blocked, true);
  // The pending proposal ends with the block.
  assert.equal(one('SELECT state FROM trade2 WHERE id=?', proposal.id).state, 'cancelled');
  // Neither side sees the other in the Market, the hub, matches or the V1 list.
  assert.deepEqual(offerOwners(ash), ['brock']);
  assert.ok(!offerOwners(misty).includes('ash'));
  assert.ok(!hubP2p(ash).includes('misty'));
  assert.ok(!hubP2p(misty).includes('ash'));
  assert.ok(!listings(ash).people.some((p) => p.handle === 'misty'));
  assert.ok(!listings(misty).rows.some((x) => x.handle === 'ash'));
  // No new proposals either way, through V2 or V1.
  failsWith(() => call('POST trade', ash, { partner: misty, give: [{ printing: P(1), qty: 1 }], want: [{ printing: P(2), qty: 1 }] }), 'blocked');
  failsWith(() => call('POST trade', misty, { partner: ash, give: [{ printing: P(2), qty: 1 }], want: [{ printing: P(1), qty: 1 }] }), 'blocked');
  failsWith(() => call('GET trade-compose', misty, {}, { partner: ash }), 'blocked');
  failsWith(() => propose(misty, { recipient: ash, give: P(2), want: P(1), give_qty: 1, want_qty: 1 }), 'blocked');
  // The blocker still reaches the profile (to unblock); the blocked side does not.
  assert.equal(call('GET collector', ash, {}, { handle: 'misty' }).blocked, true);
  assert.equal(call('GET trader', ash, {}, { handle: 'misty' }).blocked, true);
  failsWith(() => call('GET collector', misty, {}, { handle: 'ash' }), 'collector_not_found');
  failsWith(() => call('GET trader', misty, {}, { handle: 'ash' }), 'trader_not_found');
  assert.deepEqual(call('GET blocks', ash).map((x) => x.handle), ['misty']);
  // Unblocking restores everything.
  call('POST unblock', ash, { user: misty });
  assert.deepEqual(offerOwners(ash).sort(), ['brock', 'misty']);
  assert.equal(hiddenFor(misty).size, 0);
  assert.ok(call('GET trade-compose', ash, {}, { partner: misty }).partner);
});

test('nobody blocks or reports themselves; reports validate the target', () => {
  failsWith(() => call('POST block', ash, { user: ash }), 'invalid_choice');
  failsWith(() => call('POST report', ash, { kind: 'user', user: ash, reason: 'spam' }), 'invalid_choice');
  failsWith(() => call('POST report', ash, { kind: 'user', user: misty, reason: 'rude' }), 'invalid_choice');
  failsWith(() => call('POST report', ash, { kind: 'offer', user: misty, ref: P(4), reason: 'fake' }), 'not_found');
  failsWith(() => call('POST report', brock, { kind: 'trade', ref: 1, reason: 'scam' }), 'trade_not_found');
});

test('a report lands in the queue once, with a copy of the content, and can block in one step', () => {
  const first = call('POST report', ash, { kind: 'user', handle: 'brock', reason: 'spam', note: 'Links to a scam shop' });
  const again = call('POST report', ash, { kind: 'user', handle: 'brock', reason: 'spam' });
  assert.equal(again.id, first.id);
  assert.equal(again.duplicate, true);
  const offer = call('POST report', misty, { kind: 'offer', user: brock, ref: P(3), reason: 'fake', block: true });
  assert.equal(offer.blocked, true);
  assert.ok(!offerOwners(misty).includes('brock'));
  const q = call('GET moderation', admin, {}, {});
  assert.equal(q.reports.length, 2);
  const u = q.reports.find((r) => r.kind === 'user');
  assert.equal(u.snapshot.bio, 'buy my stuff at spam.example');
  assert.equal(u.subject.handle, 'brock');
  assert.equal(u.subject.open, 2);
  assert.equal(call('GET moderation-count', admin).open, 2);
});

test('only admins reach the queue', async () => {
  const user = one('SELECT * FROM users WHERE id=?', ash);
  await assert.rejects(v2({ method: 'GET' }, null, 'moderation', {}, {}, user), (err) => err.message === 'forbidden');
  const mod = one('SELECT * FROM users WHERE id=?', admin);
  assert.ok((await v2({ method: 'GET' }, null, 'moderation', {}, {}, mod)).reports);
});

test('removing content takes the offer down and closes every open report about it', () => {
  call('POST report', ash, { kind: 'offer', user: brock, ref: P(3), reason: 'fake' });
  const id = call('GET moderation', admin, {}, {}).reports.find((r) => r.kind === 'offer').id;
  const r = call('POST moderation', admin, { id, action: 'remove' });
  assert.equal(r.removed, true);
  assert.equal(r.closed, 2);
  assert.ok(!one("SELECT 1 FROM listings WHERE user_id=? AND printing_id=? AND kind='offer'", brock, P(3)));
  assert.equal(call('GET moderation', admin, {}, { state: 'removed' }).reports.length, 2);
});

test('suspending hides the user from everyone and blocks their trades; lifting it restores them', () => {
  listing(brock, { printing: P(3), kind: 'offer', qty: 1 });
  const id = call('GET moderation', admin, {}, {}).reports.find((r) => r.kind === 'user').id;
  const r = call('POST moderation', admin, { id, action: 'suspend', remove: true });
  assert.equal(r.suspended, true);
  assert.equal(one('SELECT bio FROM user_profiles WHERE user_id=?', brock).bio, null);
  assert.ok(!offerOwners(ash).includes('brock'));
  failsWith(() => call('GET collector', ash, {}, { handle: 'brock' }), 'collector_not_found');
  failsWith(() => call('POST trade', brock, { partner: ash, give: [{ printing: P(3), qty: 1 }], want: [{ printing: P(1), qty: 1 }] }), 'account_suspended');
  failsWith(() => call('POST trade', ash, { partner: brock, give: [{ printing: P(1), qty: 1 }], want: [{ printing: P(3), qty: 1 }] }), 'blocked');
  assert.equal(call('GET moderation', admin, {}, {}).reports.length, 0);
  assert.deepEqual(call('GET moderation', admin, {}, {}).suspended.map((s) => s.handle), ['brock']);
  call('POST moderation', admin, { action: 'unsuspend', user: brock });
  assert.ok(offerOwners(ash).includes('brock'));
});

test('dismissing closes only that report; trade notes can be reported by the other side', () => {
  const t = call('POST trade', ash, { partner: misty, give: [{ printing: P(1), qty: 1 }], want: [{ printing: P(2), qty: 1 }], note: 'pay me outside the app' });
  const r = call('POST report', misty, { kind: 'trade', ref: t.id, reason: 'scam' });
  const q = call('GET moderation', admin, {}, {});
  assert.equal(q.reports.find((x) => x.id === r.id).snapshot.note, 'pay me outside the app');
  assert.equal(call('POST moderation', admin, { id: r.id, action: 'remove' }).removed, true);
  assert.equal(one('SELECT note FROM trade2 WHERE id=?', t.id).note, null);
  const d = call('POST report', ash, { kind: 'user', user: misty, reason: 'other' });
  assert.equal(call('POST moderation', admin, { id: d.id, action: 'dismiss' }).closed, 1);
  assert.equal(all("SELECT * FROM ugc_reports WHERE state='open'").length, 0);
});
