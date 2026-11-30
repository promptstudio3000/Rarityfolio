// Fórum (server/forum.mjs, migration 32): one forum per topic with Rarityfolio's opening post,
// threads and replies, full-text search without diacritics, region filter, author edits, blocks,
// reports and moderation, and what account deletion leaves.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'rf-forum-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { db, run, one } = await import('../server/db.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');

const call = (key, u, b = {}, q = {}) => routes.get(key).fn({ u, b, q });
let ann, ben, mod;
before(() => {
  const user = (h) => Number(run("INSERT INTO users(handle,password,visible) VALUES(?,'x',1)", h).lastInsertRowid);
  ann = user('ann');
  ben = user('ben');
  mod = user('mod');
  run('INSERT INTO admins VALUES(?)', mod);
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('every topic opens with one welcome thread in the reader’s language', () => {
  const t = call('GET forum/topics', 0, {}, { lang: 'cs' });
  assert.ok(t.topics.some((x) => x.key === 'lego' && x.name === 'LEGO'));
  const cs = call('GET forum', 0, {}, { topic: 'lego', lang: 'cs' });
  const en = call('GET forum', 0, {}, { topic: 'lego', lang: 'en' });
  assert.equal(cs.threads.length, 1);
  assert.match(cs.threads[0].title, /Vítejte/);
  assert.match(en.threads[0].title, /Welcome/);
  assert.equal(cs.threads[0].author.handle, 'Rarityfolio');
  call('GET forum', 0, {}, { topic: 'lego' });
  assert.equal(one("SELECT count(*) n FROM forum_threads WHERE topic='lego'").n, 1, 'seeded once');
  assert.throws(() => call('GET forum', 0, {}, { topic: 'nope' }), /invalid_choice/);
});

let thread;
test('threads and replies; search finds words in replies without diacritics; region narrows', () => {
  thread = call('POST forum/thread', ann, { topic: 'coins', region: 'cz-sk', title: 'Pamětní mince z Lázní', body: 'Kde sehnat sadu?' }).id;
  call('POST forum/thread', ben, { topic: 'coins', title: 'Euro 2024', body: 'Bez regionu' });
  call('POST forum/reply', ben, { thread, body: 'Zkus burzu v Luhačovicích, Lázně mají stánek.' });
  const list = call('GET forum', ann, {}, { topic: 'coins' });
  assert.equal(list.threads[0].pinned, true, 'the welcome thread stays first');
  assert.equal(list.threads.length, 3);
  assert.equal(call('GET forum', ann, {}, { topic: 'coins', region: 'cz-sk' }).threads.length, 1);
  const hit = call('GET forum/search', 0, {}, { q: 'luhacovic', topic: 'coins' }).hits;
  assert.equal(hit.length, 1);
  assert.equal(hit[0].thread, thread);
  assert.ok(hit[0].post, 'the hit points at the reply');
  assert.match(hit[0].snippet, /«Luhačovicích»/);
  assert.equal(call('GET forum/search', 0, {}, { q: 'lazni', region: 'cz-sk' }).hits.length, 1);
  assert.equal(call('GET forum/search', 0, {}, { q: 'lazni', region: 'jp' }).hits.length, 0);
  assert.equal(call('GET forum/thread', 0, {}, { id: thread }).posts.length, 1);
});

test('authors edit and remove only their own text; search follows', () => {
  const post = call('GET forum/thread', ann, {}, { id: thread }).posts[0].id;
  assert.throws(() => call('POST forum/edit', ann, { post, body: 'cizí' }), /not_found/);
  call('POST forum/edit', ben, { post, body: 'Zkus aukci v Brně.' });
  assert.equal(call('GET forum/search', 0, {}, { q: 'luhacovic' }).hits.length, 0);
  assert.equal(call('GET forum/search', 0, {}, { q: 'brne' }).hits.length, 1);
  call('POST forum/edit', ben, { post, remove: true });
  assert.equal(call('GET forum/thread', 0, {}, { id: thread }).posts.length, 0);
  assert.equal(one('SELECT replies FROM forum_threads WHERE id=?', thread).replies, 0);
});

test('a block hides the other’s threads both ways', () => {
  call('POST block', ann, { user: ben });
  assert.ok(!call('GET forum', ann, {}, { topic: 'coins' }).threads.some((t) => t.author.id === ben));
  assert.ok(!call('GET forum', ben, {}, { topic: 'coins' }).threads.some((t) => t.author.id === ann));
  assert.throws(() => call('GET forum/thread', ben, {}, { id: thread }), /not_found/);
  call('POST unblock', ann, { user: ben });
});

test('reports go to the moderation queue and remove hides the thread', () => {
  const rep = call('POST report', ben, { kind: 'forum_thread', ref: String(thread), reason: 'spam' });
  assert.ok(rep.id);
  assert.equal(call('GET moderation', mod).reports[0].kind, 'forum_thread');
  call('POST moderation', mod, { id: rep.id, action: 'remove' });
  assert.throws(() => call('GET forum/thread', 0, {}, { id: thread }), /not_found/);
  assert.equal(call('GET forum/search', 0, {}, { q: 'pametni' }).hits.length, 0);
  assert.throws(() => call('POST report', ben, { kind: 'forum_thread', ref: String(thread), reason: 'spam' }), /not_found/);
});

test('locked threads take no replies; admins only', () => {
  const t = call('POST forum/thread', ann, { topic: 'lego', title: 'Zamčeno', body: 'x' }).id;
  call('POST forum/moderate', mod, { thread: t, action: 'lock' });
  assert.throws(() => call('POST forum/reply', ben, { thread: t, body: 'y' }), /thread_locked/);
  call('POST forum/moderate', mod, { thread: t, action: 'unlock' });
  call('POST forum/reply', ben, { thread: t, body: 'y' });
});

test('a deleted account leaves its forum text as a deleted member', async () => {
  const { purgeUser } = await import('../server/account.mjs');
  const t = call('POST forum/thread', ben, { topic: 'books', title: 'Komiksy', body: 'Sbírám Asterixe' }).id;
  call('POST forum/reply', ann, { thread: t, body: 'Já taky' });
  purgeUser(ben);
  const view = call('GET forum/thread', ann, {}, { id: t });
  assert.notEqual(view.thread.author.id, ben);
  assert.equal(view.posts.length, 1);
});
