// Zprávy (server/messages.mjs, migration 34): writing to a showcase's owner, replies, what each side
// sees of the other, unread counts, closing, blocks, reports and account deletion.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'rf-messages-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { db, run, one } = await import('../server/db.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');

const call = (key, u, b = {}, q = {}) => routes.get(key).fn({ u, b, q });
let ann, ben, guest, mod, token;
before(() => {
  const user = (h, pw = 'x') => Number(run('INSERT INTO users(handle,password,visible) VALUES(?,?,1)', h, pw).lastInsertRowid);
  ann = user('ann');
  ben = user('ben');
  mod = user('mod');
  guest = user('guest-123', null);
  run('INSERT INTO admins VALUES(?)', mod);
  const sp = call('POST collections', ann, { name: 'Odznaky' }).id;
  call('POST items', ann, { space: sp, title: 'Sokol' });
  token = call('POST collection/showcase', ann, { sp }).token;
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

let fromGuest, fromBen;
test('a visitor without an account writes to the owner; the owner sees only an external label', () => {
  fromGuest = call('POST messages/start', guest, { showcase: token, body: '  Prodáte Sokola?  ' }).thread;
  assert.equal(call('GET messages/unread', ann).n, 1);
  const list = call('GET messages', ann).threads;
  assert.equal(list.length, 1);
  assert.match(list[0].with.label, /^external-\d{10}$/);
  assert.equal(list[0].unread, true);
  assert.equal(list[0].collection, 'Odznaky');
  const th = call('GET messages/thread', ann, {}, { id: fromGuest });
  assert.deepEqual(th.messages.map((m) => [m.text, m.mine]), [['Prodáte Sokola?', false]]);
  assert.equal(call('GET messages/unread', ann).n, 0, 'reading marks it read');
  const mine = call('GET messages', guest).threads[0];
  assert.equal(mine.with.label, 'Odznaky', 'the visitor sees the collection, not the handle');
  assert.ok(!JSON.stringify(call('GET messages/thread', guest, {}, { id: fromGuest })).includes('ann'));
  assert.equal(call('POST messages/start', guest, { showcase: token, body: 'A ještě?' }).thread, fromGuest, 'one conversation per collection');
});

test('replies reach the visitor; members show as @handle; nobody else can read', () => {
  call('POST messages/send', ann, { thread: fromGuest, body: 'Ne, ale můžu ukázat další.' });
  assert.equal(call('GET messages/unread', guest).n, 1);
  fromBen = call('POST messages/start', ben, { showcase: token, body: 'Ahoj' }).thread;
  assert.equal(call('GET messages', ann).threads.find((x) => x.id === fromBen).with.label, '@ben');
  assert.throws(() => call('GET messages/thread', ben, {}, { id: fromGuest }), /not_found/);
  assert.throws(() => call('POST messages/send', ben, { thread: fromGuest, body: 'x' }), /not_found/);
  assert.throws(() => call('POST messages/start', ann, { showcase: token, body: 'sám sobě' }), /invalid_choice/);
  assert.throws(() => call('POST messages/send', ann, { thread: fromBen, body: '   ' }), /message_empty/);
  assert.throws(() => call('POST messages/start', ben, { showcase: 'x'.repeat(20), body: 'x' }), /not_found/);
});

test('closing stops both sides; blocks hide the conversation', () => {
  call('POST messages/close', ann, { thread: fromGuest });
  assert.throws(() => call('POST messages/send', guest, { thread: fromGuest, body: 'Haló?' }), /conversation_closed/);
  assert.throws(() => call('POST messages/start', guest, { showcase: token, body: 'Haló?' }), /conversation_closed|not_found/);
  call('POST block', ann, { user: ben });
  assert.throws(() => call('POST messages/send', ben, { thread: fromBen, body: 'x' }), /blocked/);
  assert.ok(!call('GET messages', ann).threads.some((x) => x.id === fromBen));
  call('POST unblock', ann, { user: ben });
});

test('a reported message is removed for both sides by a moderator', () => {
  const msg = call('GET messages/thread', ann, {}, { id: fromBen }).messages[0].id;
  assert.throws(() => call('POST report', ben, { kind: 'message', ref: String(msg), reason: 'spam' }), /not_found/, 'not one’s own message');
  const rep = call('POST report', ann, { kind: 'message', ref: String(msg), reason: 'spam' });
  call('POST moderation', mod, { id: rep.id, action: 'remove' });
  const m = call('GET messages/thread', ben, {}, { id: fromBen }).messages[0];
  assert.equal(m.text, null);
  assert.equal(m.removed, true);
});

test('a guest’s message can be reported with a block ticked; the report stays and the conversation can close (K01)', () => {
  const sp = call('POST collections', ann, { name: 'K01' }).id;
  call('POST items', ann, { space: sp, title: 'x' });
  const tok = call('POST collection/showcase', ann, { sp }).token;
  const g = Number(run("INSERT INTO users(handle,password,visible) VALUES('guest-k01',NULL,0)").lastInsertRowid);
  const th = call('POST messages/start', g, { showcase: tok, body: 'Spam spam' }).thread;
  const msg = call('GET messages/thread', ann, {}, { id: th }).messages[0].id;
  const rep = call('POST report', ann, { kind: 'message', ref: String(msg), reason: 'spam', block: true, close: true });
  assert.equal(rep.blocked, false, 'a guest has no account to block');
  assert.equal(rep.closed, true);
  assert.equal(one('SELECT count(*) n FROM ugc_reports WHERE id=?', rep.id).n, 1, 'the report is kept');
  assert.throws(() => call('POST messages/send', g, { thread: th, body: 'další' }), /conversation_closed/);
  const q = call('GET moderation', mod).reports.find((r) => r.id === rep.id);
  assert.equal(q.snapshot.note, 'Spam spam');
  assert.match(q.snapshot.handle, /^external-/, 'the moderator sees the guest label, not more');
});

test('deleting an account removes its conversations', async () => {
  const { purgeUser } = await import('../server/account.mjs');
  purgeUser(ben);
  assert.equal(one('SELECT count(*) n FROM dm_threads WHERE id=?', fromBen).n, 0);
  assert.equal(one('SELECT count(*) n FROM dm_messages WHERE thread_id=?', fromBen).n, 0);
});

test('deleting two showcased collections keeps the conversations of the same pair (K02)', () => {
  const owner = Number(run("INSERT INTO users(handle,password,visible) VALUES('k02o','x',1)").lastInsertRowid);
  const visitor = Number(run("INSERT INTO users(handle,password,visible) VALUES('k02v','x',1)").lastInsertRowid);
  const make = (name) => {
    const sp = call('POST collections', owner, { name }).id;
    call('POST items', owner, { space: sp, title: 'x' });
    return { sp, token: call('POST collection/showcase', owner, { sp }).token };
  };
  const a = make('K02 A'),
    b = make('K02 B');
  call('POST messages/start', visitor, { showcase: a.token, body: 'O sbírce A' });
  call('POST messages/start', visitor, { showcase: b.token, body: 'O sbírce B' });
  call('POST collections/remove', owner, { id: a.sp, confirm: 'K02 A' });
  call('POST collections/remove', owner, { id: b.sp, confirm: 'K02 B' });
  assert.equal(one('SELECT count(*) n FROM spaces WHERE id IN (?,?)', a.sp, b.sp).n, 0);
  const threads = one('SELECT count(*) n FROM dm_threads WHERE owner=? AND visitor=?', owner, visitor).n;
  assert.equal(threads, 1);
  assert.equal(
    one('SELECT count(*) n FROM dm_messages m JOIN dm_threads t ON t.id=m.thread_id WHERE t.owner=? AND t.visitor=?', owner, visitor).n,
    2,
  );
});

test('one owner takes at most 20 new conversations a day from visitors without an account; members still get through', () => {
  const owner = Number(run("INSERT INTO users(handle,password,visible) VALUES('busy-owner','x',1)").lastInsertRowid);
  const sp = call('POST collections', owner, { name: 'Busy' }).id;
  call('POST items', owner, { space: sp, title: 'x' });
  const busy = call('POST collection/showcase', owner, { sp }).token;
  for (let i = 0; i < 20; i++) {
    const g = Number(run('INSERT INTO users(handle,password,visible) VALUES(?,NULL,1)', 'flood-' + i).lastInsertRowid);
    call('POST messages/start', g, { showcase: busy, body: 'Ahoj ' + i });
  }
  const late = Number(run("INSERT INTO users(handle,password,visible) VALUES('flood-late',NULL,1)").lastInsertRowid);
  assert.throws(() => call('POST messages/start', late, { showcase: busy, body: 'Ahoj' }), /owner_busy/);
  const member = Number(run("INSERT INTO users(handle,password,visible) VALUES('busy-member','x',1)").lastInsertRowid);
  assert.ok(call('POST messages/start', member, { showcase: busy, body: 'Ahoj' }).thread);
});

test('collectors write to each other from the Market: one conversation per pair, private profiles only after a trade', () => {
  const user = (h, visible = 1) => Number(run('INSERT INTO users(handle,password,visible) VALUES(?,?,?)', h, 'x', visible).lastInsertRowid);
  const [eva, dan, shy] = [user('eva'), user('dan'), user('shy', 0)];
  assert.deepEqual(call('GET messages/with', eva, {}, { handle: '@Dan' }), { handle: 'dan', thread: null });
  const id = call('POST messages/start', eva, { to: 'dan', body: 'Je karta ještě volná?' }).thread;
  assert.equal(call('POST messages/start', dan, { to: 'eva', body: 'Ano' }).thread, id, 'the answer joins the same conversation');
  assert.equal(call('GET messages', eva).threads[0].with.label, '@dan');
  assert.equal(call('GET messages', dan).threads[0].with.label, '@eva');
  assert.equal(call('GET messages', eva).threads[0].collection, '');
  for (const to of ['shy', 'nobody-here']) assert.throws(() => call('POST messages/start', eva, { to, body: 'x' }), /collector_not_found/);
  assert.throws(() => call('POST messages/start', eva, { to: 'eva', body: 'x' }), /invalid_choice/);
  assert.throws(() => call('POST messages/start', guest, { to: 'dan', body: 'x' }), /member_required/);
  run('INSERT INTO trade2(a_user,b_user) VALUES(?,?)', shy, eva);
  assert.ok(call('POST messages/start', eva, { to: 'shy', body: 'K tvému návrhu' }).thread);
  // Only the side that closed the conversation opens it again.
  call('POST messages/close', dan, { thread: id });
  assert.throws(() => call('POST messages/start', eva, { to: 'dan', body: 'x' }), /conversation_closed/);
  assert.equal(call('POST messages/start', dan, { to: 'eva', body: 'Přece jen' }).thread, id);
  run('INSERT INTO user_blocks(blocker,blocked) VALUES(?,?)', dan, eva);
  assert.throws(() => call('GET messages/with', eva, {}, { handle: 'dan' }), /blocked/);
  assert.throws(() => call('POST messages/start', eva, { to: 'dan', body: 'x' }), /blocked/);
});

test('a conversation about a deleted showcase never joins the Market one, so the owner’s handle stays hidden', () => {
  const user = (h) => Number(run("INSERT INTO users(handle,password,visible) VALUES(?,'x',1)", h).lastInsertRowid);
  const setup = (n) => {
    const owner = user('sowner' + n), visitor = user('svisitor' + n);
    const sp = call('POST collections', owner, { name: 'Tajná ' + n }).id;
    call('POST items', owner, { space: sp, title: 'x' });
    const showcase = call('POST collection/showcase', owner, { sp }).token;
    call('POST messages/start', visitor, { showcase, body: 'K výloze' });
    return { owner, visitor, drop: () => call('POST collections/remove', owner, { id: sp, confirm: 'Tajná ' + n }) };
  };
  const labels = (u) => call('GET messages', u).threads.map((x) => x.with.label).sort();
  const before = setup(1);
  call('POST messages/start', before.visitor, { to: 'sowner1', body: 'Z Marketu' });
  assert.equal(call('GET messages/unread', before.owner).n, 2);
  before.drop();
  assert.deepEqual(labels(before.visitor), ['@sowner1', 'Tajná 1']);
  assert.equal(call('GET messages/unread', before.owner).n, 2);
  assert.equal(call('GET messages/unread', before.visitor).n, 0);
  const after = setup(2);
  after.drop();
  call('POST messages/start', after.visitor, { to: 'sowner2', body: 'Z Marketu' });
  assert.deepEqual(labels(after.visitor), ['@sowner2', 'Tajná 2']);
});
