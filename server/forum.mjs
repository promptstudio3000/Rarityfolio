// Fórum (expansion plan, decided by Lubos 2026-11-30): one main forum for each larger topic, each
// started with an opening post from Rarityfolio. Threads and replies, full-text search over both
// (SQLite FTS5, diacritics ignored: "lazne" finds "Lázně"), an optional region chosen by the author,
// and the Market's safety rules: blocked and suspended members are not shown, posts can be
// reported, admins hide posts and lock threads. Private messages never enter this index.
// Tables come from migration 32.
import { one, all, run, str, int, fail, transaction, GAMES } from './db.mjs';
import { register } from './v2/routes.mjs';
import { hiddenFor, suspended } from './v2/safety.mjs';

const MAX = Number.MAX_SAFE_INTEGER;
const PAGE = 30;
const POSTS_PER_HOUR = 30;
/** Topics with a forum: the card games, coins and the larger own-collection presets. */
export const TOPICS = [...GAMES, 'coins', 'lego', 'figures', 'cars', 'music', 'books', 'games', 'pins', 'postcards', 'sports', 'stickers', 'watches', 'art', 'cameras', 'drinks', 'general'];
/** Regions an author may pick (none = everywhere). */
export const REGIONS = ['eu', 'cz-sk', 'de-at-ch', 'uk-ie', 'fr-be', 'es-pt', 'it', 'pl', 'nordic', 'us-ca', 'latam', 'jp', 'asia', 'oceania', 'other'];
const NAMES = {
  pokemon: ['Pokémon', 'Pokémon'], mtg: ['Magic: The Gathering', 'Magic: The Gathering'], ygo: ['Yu-Gi-Oh!', 'Yu-Gi-Oh!'], op: ['One Piece Card Game', 'One Piece Card Game'],
  coins: ['Mince', 'Coins'], lego: ['LEGO', 'LEGO'], figures: ['Hračky a figurky', 'Toys and figures'], cars: ['Modely aut', 'Model cars'], music: ['Hudba', 'Music'],
  books: ['Knihy a komiksy', 'Books and comics'], games: ['Videohry', 'Video games'], pins: ['Odznaky', 'Pins'], postcards: ['Pohlednice', 'Postcards'],
  sports: ['Sportovní karty', 'Sports cards'], stickers: ['Samolepky', 'Stickers'], watches: ['Hodinky', 'Watches'], art: ['Umění a starožitnosti', 'Art and antiques'],
  cameras: ['Fotoaparáty', 'Cameras'], drinks: ['Lahve a nápoje', 'Bottles and drinks'], general: ['Obecná diskuse', 'General'],
};
export const topicName = (k, lang = 'en') => (NAMES[k] || [k, k])[lang === 'cs' ? 0 : 1];
/** The opening post of every forum, written in the reader's language (cs or en). */
function seedText(topic, lang) {
  const n = topicName(topic, lang);
  return lang === 'cs'
    ? { title: 'Vítejte ve fóru ' + n, body: 'Tohle je hlavní fórum pro ' + n + '. Ptejte se, ukazujte úlovky, radte s určením a cenou. Vlákno můžete označit regionem, ať najdou sousedé. Buďte k sobě slušní: obchody a výměny patří do Marketu, nevhodné příspěvky nahlaste přes ⋯.' }
    : { title: 'Welcome to the ' + n + ' forum', body: 'This is the main forum for ' + n + '. Ask questions, show your finds, help with identification and prices. Mark a thread with a region so collectors near you find it. Be kind: trades and sales belong in the Market; report anything inappropriate through ⋯.' };
}
/** Makes the opening thread of a topic once (it is indexed in both languages). */
export function seedTopic(topic) {
  if (one("SELECT 1 FROM forum_threads WHERE topic=? AND seed='welcome'", topic)) return;
  const cs = seedText(topic, 'cs'),
    en = seedText(topic, 'en');
  transaction(() => {
    const id = Number(run("INSERT INTO forum_threads(topic,seed,title,body) VALUES(?,'welcome',?,?)", topic, en.title, en.body).lastInsertRowid);
    run('INSERT INTO forum_fts(title,body,topic,thread_id,post_id) VALUES(?,?,?,?,0)', cs.title + ' · ' + en.title, cs.body + '\n' + en.body, topic, id);
  });
}

const topicOf = (k) => (TOPICS.includes(k) ? k : fail('invalid_choice'));
const regionOf = (r) => (r == null || r === '' ? null : REGIONS.includes(r) ? r : fail('invalid_choice'));
const isAdmin = (u) => !!u && !!one('SELECT 1 FROM admins WHERE user_id=?', u);
function canWrite(u) {
  if (suspended(u)) fail('account_suspended', 403);
  const n = one(
    "SELECT (SELECT count(*) FROM forum_threads WHERE user_id=? AND created>=datetime('now','-1 hour')) + (SELECT count(*) FROM forum_posts WHERE user_id=? AND created>=datetime('now','-1 hour')) n",
    u,
    u,
  ).n;
  if (n >= POSTS_PER_HOUR) fail('too_many_posts', 429);
}
const handleOf = (id) => (id ? one('SELECT handle FROM users WHERE id=?', id)?.handle || null : null);
function threadView(t, lang, u) {
  const seed = t.seed ? seedText(t.topic, lang) : null;
  return {
    id: t.id, topic: t.topic, region: t.region, title: seed ? seed.title : t.title, body: seed ? seed.body : t.body,
    author: t.user_id ? { id: t.user_id, handle: handleOf(t.user_id) } : { id: 0, handle: 'Rarityfolio', team: true },
    mine: !!u && t.user_id === u, replies: t.replies, last: t.last_at, created: t.created, edited: t.edited, locked: !!t.locked, pinned: !!t.seed,
  };
}

/** GET forum/topics → every topic with its thread count and last activity. */
export function topics(lang) {
  const stats = new Map(all('SELECT topic,count(*) n,max(last_at) last FROM forum_threads WHERE hidden IS NULL GROUP BY topic').map((r) => [r.topic, r]));
  return { topics: TOPICS.map((k) => ({ key: k, name: topicName(k, lang), threads: stats.get(k)?.n || 0, last: stats.get(k)?.last || null })), regions: REGIONS };
}

/** GET forum?topic=&region=&page= → threads, the welcome thread first, then by last activity. */
export function listThreads(u, q) {
  const topic = topicOf(q.topic);
  seedTopic(topic);
  const region = regionOf(q.region);
  const page = Math.max(0, Math.min(1000, Math.trunc(Number(q.page)) || 0));
  const hidden = [...hiddenFor(u)];
  const rows = all(
    `SELECT * FROM forum_threads WHERE topic=? AND hidden IS NULL ${region ? 'AND region=?' : ''}
     ${hidden.length ? `AND (user_id IS NULL OR user_id NOT IN (${hidden.map(() => '?').join(',')}))` : ''}
     ORDER BY seed IS NULL, last_at DESC, id DESC LIMIT ? OFFSET ?`,
    ...[topic, ...(region ? [region] : []), ...hidden, PAGE + 1, page * PAGE],
  );
  return { topic, name: topicName(topic, q.lang), region, page, more: rows.length > PAGE, threads: rows.slice(0, PAGE).map((t) => threadView(t, q.lang, u)) };
}

/** GET forum/thread?id= → the thread and its visible replies. */
export function getThread(u, q) {
  const t = one('SELECT * FROM forum_threads WHERE id=? AND hidden IS NULL', int(Number(q.id), 1, MAX));
  const hidden = hiddenFor(u);
  if (!t || hidden.has(t.user_id)) fail('not_found', 404);
  const posts = all('SELECT * FROM forum_posts WHERE thread_id=? AND hidden IS NULL ORDER BY id', t.id)
    .filter((p) => !hidden.has(p.user_id))
    .map((p) => ({ id: p.id, body: p.body, author: { id: p.user_id, handle: handleOf(p.user_id) }, mine: !!u && p.user_id === u, created: p.created, edited: p.edited }));
  return { thread: threadView(t, q.lang, u), name: topicName(t.topic, q.lang), posts, admin: isAdmin(u) };
}

/** POST forum/thread {topic, region?, title, body} (members). */
export function newThread(u, b) {
  canWrite(u);
  const topic = topicOf(b.topic);
  const title = str(b.title, 140);
  const body = str(b.body, 8000);
  const region = regionOf(b.region);
  return transaction(() => {
    const id = Number(run('INSERT INTO forum_threads(topic,region,user_id,title,body) VALUES(?,?,?,?,?)', topic, region, u, title, body).lastInsertRowid);
    run('INSERT INTO forum_fts(title,body,topic,thread_id,post_id) VALUES(?,?,?,?,0)', title, body, topic, id);
    return { id };
  });
}

/** POST forum/reply {thread, body} (members); a locked or hidden thread takes no replies. */
export function reply(u, b) {
  canWrite(u);
  const t = one('SELECT * FROM forum_threads WHERE id=? AND hidden IS NULL', int(Number(b.thread), 1, MAX));
  if (!t || hiddenFor(u).has(t.user_id)) fail('not_found', 404);
  if (t.locked) fail('thread_locked', 409);
  const body = str(b.body, 8000);
  return transaction(() => {
    const id = Number(run('INSERT INTO forum_posts(thread_id,user_id,body) VALUES(?,?,?)', t.id, u, body).lastInsertRowid);
    run('UPDATE forum_threads SET replies=replies+1,last_at=CURRENT_TIMESTAMP WHERE id=?', t.id);
    run("INSERT INTO forum_fts(title,body,topic,thread_id,post_id) VALUES('',?,?,?,?)", body, t.topic, t.id, id);
    return { id, thread: t.id };
  });
}

/** POST forum/edit {thread | post, title?, body, remove?}: the author edits or deletes their own text. */
export function edit(u, b) {
  return transaction(() => {
    if (b.post) {
      const p = one('SELECT * FROM forum_posts WHERE id=? AND user_id=? AND hidden IS NULL', int(Number(b.post), 1, MAX), u) || fail('not_found', 404);
      if (b.remove) {
        run("UPDATE forum_posts SET hidden='author' WHERE id=?", p.id);
        run('UPDATE forum_threads SET replies=max(0,replies-1) WHERE id=?', p.thread_id);
        run('DELETE FROM forum_fts WHERE post_id=?', p.id);
        return { ok: true, removed: true };
      }
      const body = str(b.body, 8000);
      run('UPDATE forum_posts SET body=?,edited=CURRENT_TIMESTAMP WHERE id=?', body, p.id);
      run('UPDATE forum_fts SET body=? WHERE post_id=?', body, p.id);
      return { ok: true };
    }
    const t = one('SELECT * FROM forum_threads WHERE id=? AND user_id=? AND hidden IS NULL', int(Number(b.thread), 1, MAX), u) || fail('not_found', 404);
    if (b.remove) {
      run("UPDATE forum_threads SET hidden='author' WHERE id=?", t.id);
      run('DELETE FROM forum_fts WHERE thread_id=?', t.id);
      return { ok: true, removed: true };
    }
    const title = str(b.title ?? t.title, 140);
    const body = str(b.body, 8000);
    run('UPDATE forum_threads SET title=?,body=?,region=?,edited=CURRENT_TIMESTAMP WHERE id=?', title, body, b.region === undefined ? t.region : regionOf(b.region), t.id);
    run('UPDATE forum_fts SET title=?,body=? WHERE thread_id=? AND post_id=0', title, body, t.id);
    return { ok: true };
  });
}

/** POST forum/moderate {thread | post, action: hide | show | lock | unlock} (admins). */
export function moderateForum(u, b) {
  const action = ['hide', 'show', 'lock', 'unlock'].includes(b.action) ? b.action : fail('invalid_choice');
  return transaction(() => {
    if (b.post) {
      const p = one('SELECT * FROM forum_posts WHERE id=?', int(Number(b.post), 1, MAX)) || fail('not_found', 404);
      if (action === 'hide' && !p.hidden) {
        run("UPDATE forum_posts SET hidden='moderator' WHERE id=?", p.id);
        run('UPDATE forum_threads SET replies=max(0,replies-1) WHERE id=?', p.thread_id);
        run('DELETE FROM forum_fts WHERE post_id=?', p.id);
      }
      if (action === 'show' && p.hidden === 'moderator') {
        const t = one('SELECT * FROM forum_threads WHERE id=?', p.thread_id);
        run('UPDATE forum_posts SET hidden=NULL WHERE id=?', p.id);
        run('UPDATE forum_threads SET replies=replies+1 WHERE id=?', p.thread_id);
        run("INSERT INTO forum_fts(title,body,topic,thread_id,post_id) VALUES('',?,?,?,?)", p.body, t.topic, t.id, p.id);
      }
      return { ok: true };
    }
    const t = one('SELECT * FROM forum_threads WHERE id=?', int(Number(b.thread), 1, MAX)) || fail('not_found', 404);
    if (action === 'lock' || action === 'unlock') run('UPDATE forum_threads SET locked=? WHERE id=?', action === 'lock' ? new Date().toISOString() : null, t.id);
    if (action === 'hide' && !t.hidden) {
      run("UPDATE forum_threads SET hidden='moderator' WHERE id=?", t.id);
      run('DELETE FROM forum_fts WHERE thread_id=?', t.id);
    }
    if (action === 'show' && t.hidden === 'moderator') {
      run('UPDATE forum_threads SET hidden=NULL WHERE id=?', t.id);
      run('INSERT INTO forum_fts(title,body,topic,thread_id,post_id) VALUES(?,?,?,?,0)', t.title, t.body, t.topic, t.id);
      for (const p of all('SELECT * FROM forum_posts WHERE thread_id=? AND hidden IS NULL', t.id))
        run("INSERT INTO forum_fts(title,body,topic,thread_id,post_id) VALUES('',?,?,?,?)", p.body, t.topic, t.id, p.id);
    }
    return { ok: true };
  });
}

/** Words for FTS5: letters and digits only, each as a prefix ("lazn" finds "Lázně"). */
const ftsQuery = (s) =>
  String(s || '')
    .normalize('NFKC')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length >= 2)
    .slice(0, 8)
    .map((w) => '"' + w.replace(/"/g, '') + '"*')
    .join(' ');

/** GET forum/search?q=&topic=&region= → hits with a snippet and the post to jump to. */
export function search(u, q) {
  const match = ftsQuery(q.q);
  if (!match) return { hits: [] };
  const topic = q.topic ? topicOf(q.topic) : null;
  const region = regionOf(q.region);
  const hidden = JSON.stringify([...hiddenFor(u)]);
  const rows = all(
    `SELECT f.thread_id,f.post_id,snippet(forum_fts,1,'«','»','…',14) snip,t.title,t.topic,t.region,t.seed
     FROM forum_fts f JOIN forum_threads t ON t.id=f.thread_id LEFT JOIN forum_posts p ON p.id=f.post_id AND f.post_id<>0
     WHERE forum_fts MATCH ? AND t.hidden IS NULL ${topic ? 'AND t.topic=?' : ''} ${region ? 'AND t.region=?' : ''}
     AND (t.user_id IS NULL OR t.user_id NOT IN (SELECT value FROM json_each(?)))
     AND (p.user_id IS NULL OR p.user_id NOT IN (SELECT value FROM json_each(?)))
     AND (f.post_id=0 OR (p.id IS NOT NULL AND p.hidden IS NULL))
     ORDER BY rank,f.rowid LIMIT 30`,
    match, ...(topic ? [topic] : []), ...(region ? [region] : []), hidden, hidden,
  );
  const hits = rows
    .map((r) => ({ thread: r.thread_id, post: r.post_id || null, topic: r.topic, region: r.region, seed: !!r.seed, title: r.seed ? seedText(r.topic, q.lang).title : r.title, snippet: r.snip }));
  return { hits };
}

register({
  'GET forum/topics': { auth: 'none', fn: ({ q }) => topics(q.lang) },
  'GET forum': { auth: 'none', fn: ({ u, q }) => listThreads(u, q) },
  'GET forum/thread': { auth: 'none', fn: ({ u, q }) => getThread(u, q) },
  'GET forum/search': { auth: 'none', fn: ({ u, q }) => search(u, q) },
  'POST forum/thread': { auth: 'member', fn: ({ u, b }) => newThread(u, b) },
  'POST forum/reply': { auth: 'member', fn: ({ u, b }) => reply(u, b) },
  'POST forum/edit': { auth: 'member', fn: ({ u, b }) => edit(u, b) },
  'POST forum/moderate': { auth: 'admin', fn: ({ u, b }) => moderateForum(u, b) },
});
