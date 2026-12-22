// Zprávy (Lubos 2026-11-30): a plain, safe messenger between users, started from a collection's
// showcase (server/showcase.mjs). Plain text only, nothing is linked or rendered. The owner of the
// showcase sees a member as @handle and a visitor without an account as "external-<date number>";
// the visitor sees only the collection, never the owner's handle. Blocks and suspensions stop
// messages, either side can close a conversation (it then takes no more messages), and every
// message can be reported to the moderators. Tables come from migration 34.
// Collectors also write to each other from the Market (an offer, a profile, a trade): members only,
// one conversation per pair whoever wrote first, both sides as @handle. Those threads carry the
// label 'market' and no space; a thread whose showcase was deleted has no space either, and its
// owner's handle stays hidden.
import { one, all, run, str, int, fail, transaction } from './db.mjs';
import { register } from './v2/routes.mjs';
import { suspended, blockedEither, assertCanContact } from './v2/safety.mjs';
import { showcaseOwner } from './showcase.mjs';

const MAX = Number.MAX_SAFE_INTEGER;
const PAGE = 50;
const MESSAGES_PER_HOUR = 30;
/** New conversations a day: fewer for visitors without an account. */
const NEW_PER_DAY = { member: 20, guest: 5 };
const MARKET = 'market';
/** New conversations from visitors without an account that one owner takes a day, so a leaked showcase link can't flood the inbox. */
const GUEST_THREADS_PER_OWNER_DAY = 20;

const isMember = (u) => !!one('SELECT 1 FROM users WHERE id=? AND password IS NOT NULL', u);
const handleOf = (u) => one('SELECT handle FROM users WHERE id=?', u)?.handle || null;
const body = (v) => {
  const s = String(v ?? '').replace(/\r\n?/g, '\n').trim();
  if (!s) fail('message_empty');
  return str(s, 2000);
};
/** "external-2611302109": the day and minute the visitor wrote first (UTC), no name or contact. */
const externalLabel = () => 'external-' + new Date().toISOString().replace(/\D/g, '').slice(2, 12);

function mine(u, id) {
  const t = one('SELECT * FROM dm_threads WHERE id=? AND (owner=? OR visitor=?)', int(Number(id), 1, MAX), u, u);
  if (!t) fail('not_found', 404);
  return t;
}
function canWrite(u, t) {
  if (suspended(u)) fail('account_suspended', 403);
  if (t && t.closed) fail('conversation_closed', 409);
  const other = t ? (t.owner === u ? t.visitor : t.owner) : null;
  if (other && (suspended(other) || blockedEither(u, other))) fail('blocked', 403);
  if (one("SELECT count(*) n FROM dm_messages WHERE sender=? AND created>=datetime('now','-1 hour')", u).n >= MESSAGES_PER_HOUR) fail('too_many_messages', 429);
}
/** The other side as this user sees it. */
export function otherOf(u, t) {
  if (t.label === MARKET) return { label: '@' + handleOf(t.owner === u ? t.visitor : t.owner), member: true, market: true };
  if (t.owner === u) return { label: isMember(t.visitor) ? '@' + handleOf(t.visitor) : t.label, member: isMember(t.visitor), external: !isMember(t.visitor) };
  return { label: t.title, member: true, owner: true };
}
function view(u, t) {
  const last = one('SELECT body,sender,hidden FROM dm_messages WHERE thread_id=? ORDER BY id DESC LIMIT 1', t.id);
  const lastId = one('SELECT max(id) n FROM dm_messages WHERE thread_id=? AND sender<>?', t.id, u).n || 0;
  const read = t.owner === u ? t.owner_read : t.visitor_read;
  return {
    id: t.id,
    with: otherOf(u, t),
    role: t.owner === u ? 'owner' : 'visitor',
    collection: t.title,
    last: last ? { text: last.hidden ? '' : last.body.slice(0, 120), mine: last.sender === u } : null,
    last_at: t.last_at,
    unread: lastId > read,
    closed: !!t.closed,
  };
}

/** POST messages/start {showcase, body} → writes to the showcase's owner; one conversation per visitor and collection. */
export function startFromShowcase(u, b) {
  const s = showcaseOwner(String(b.showcase || ''), u);
  if (s.owner === u) fail('invalid_choice');
  const text = body(b.body);
  return transaction(() => {
    let t = one('SELECT * FROM dm_threads WHERE owner=? AND visitor=? AND space_id=?', s.owner, u, s.space_id);
    canWrite(u, t);
    if (!t) {
      const member = isMember(u);
      limitNew(u, member);
      if (
        !member &&
        one(
          `SELECT count(*) n FROM dm_threads t JOIN users v ON v.id=t.visitor
           WHERE t.owner=? AND v.password IS NULL AND t.created>=datetime('now','-1 day')`,
          s.owner,
        ).n >= GUEST_THREADS_PER_OWNER_DAY
      )
        fail('owner_busy', 429);
      const id = Number(run('INSERT INTO dm_threads(owner,visitor,space_id,title,label) VALUES(?,?,?,?,?)', s.owner, u, s.space_id, s.name, externalLabel()).lastInsertRowid);
      t = one('SELECT * FROM dm_threads WHERE id=?', id);
    }
    return { thread: send(u, t, text) };
  });
}
function limitNew(u, member) {
  if (one("SELECT count(*) n FROM dm_threads WHERE visitor=? AND created>=datetime('now','-1 day')", u).n >= (member ? NEW_PER_DAY.member : NEW_PER_DAY.guest)) fail('too_many_messages', 429);
}

/* ---------- Collector to collector (Market) ---------- */
const marketThread = (a, b) =>
  one('SELECT * FROM dm_threads WHERE label=?1 AND space_id IS NULL AND ((owner=?2 AND visitor=?3) OR (owner=?3 AND visitor=?2))', MARKET, a, b);
/** The collector behind a handle, if this user may write to them: a public profile, a trade between the two, or a conversation they already have. */
function recipient(u, handle) {
  const to = one('SELECT id,handle,visible FROM users WHERE handle=? COLLATE NOCASE AND password IS NOT NULL', str(String(handle || '').replace(/^@/, ''), 60));
  if (!to) fail('collector_not_found', 404);
  if (to.id === u) fail('invalid_choice');
  const thread = marketThread(u, to.id);
  // A private profile answers like a missing one, so handles can't be probed.
  if (!to.visible && !thread && !one('SELECT 1 FROM trade2 WHERE (a_user=?1 AND b_user=?2) OR (a_user=?2 AND b_user=?1)', u, to.id)) fail('collector_not_found', 404);
  return { ...to, thread };
}
/** GET messages/with?handle= → who the message goes to and the conversation with them, if there is one. */
export function withCollector(u, q) {
  const to = recipient(u, q.handle);
  assertCanContact(u, to.id);
  return { handle: to.handle, thread: to.thread?.id || null };
}
/** POST messages/start {to, body} → writes to a collector; one conversation per pair, whoever started it. */
export function startWithCollector(u, b) {
  if (!isMember(u)) fail('member_required', 403);
  const to = recipient(u, b.to);
  const text = body(b.body);
  assertCanContact(u, to.id);
  return transaction(() => {
    let t = to.thread;
    // Whoever closed the conversation may open it again; the other side can't.
    if (t?.closed && t.closed_by === u) {
      run('UPDATE dm_threads SET closed=NULL,closed_by=NULL WHERE id=?', t.id);
      t = { ...t, closed: null, closed_by: null };
    }
    canWrite(u, t);
    if (!t) {
      limitNew(u, true);
      // The pair may already hold a conversation whose showcase was deleted (one per direction without
      // a space): the new one then takes the other direction. Both sides are equal here anyway.
      const taken = (owner, visitor) => one('SELECT * FROM dm_threads WHERE owner=? AND visitor=? AND space_id IS NULL', owner, visitor);
      const [owner, visitor] = !taken(to.id, u) ? [to.id, u] : [u, to.id];
      t = taken(owner, visitor); // both directions taken: go on in the old conversation, as it is
      if (t) canWrite(u, t);
      else t = one('SELECT * FROM dm_threads WHERE id=?', Number(run('INSERT INTO dm_threads(owner,visitor,title,label) VALUES(?,?,?,?)', owner, visitor, '', MARKET).lastInsertRowid));
    }
    return { thread: send(u, t, text) };
  });
}
/**
 * Before a deleted collection's conversation loses its space (server/collections.mjs): a Market
 * conversation of the same pair in the same direction would collide with it, and joining the two
 * would show the showcase owner's handle. The Market one turns around instead.
 */
export function makeRoomForSpaceless(owner, visitor) {
  const t = one('SELECT * FROM dm_threads WHERE owner=? AND visitor=? AND space_id IS NULL AND label=?', owner, visitor, MARKET);
  if (!t || one('SELECT 1 FROM dm_threads WHERE owner=? AND visitor=? AND space_id IS NULL', visitor, owner)) return;
  run('UPDATE dm_threads SET owner=?,visitor=?,owner_read=?,visitor_read=? WHERE id=?', visitor, owner, t.visitor_read, t.owner_read, t.id);
}
function send(u, t, text) {
  const id = Number(run('INSERT INTO dm_messages(thread_id,sender,body) VALUES(?,?,?)', t.id, u, text).lastInsertRowid);
  run(`UPDATE dm_threads SET last_at=CURRENT_TIMESTAMP, ${t.owner === u ? 'owner_read' : 'visitor_read'}=? WHERE id=?`, id, t.id);
  return t.id;
}

/** POST messages/send {thread, body} */
export function reply(u, b) {
  const t = mine(u, b.thread);
  const text = body(b.body);
  canWrite(u, t);
  return { id: send(u, t, text), thread: t.id };
}

/** GET messages → the user's conversations, newest first. Blocked or suspended others drop out. */
export function inbox(u, q = {}) {
  const page = Math.max(1, Math.min(1000, Math.trunc(Number(q.page)) || 1));
  const rows = all(`SELECT * FROM dm_threads WHERE (owner=? OR visitor=?)
    AND (CASE WHEN owner=? THEN visitor ELSE owner END) NOT IN (
      SELECT user_id FROM user_suspensions UNION SELECT blocked FROM user_blocks WHERE blocker=?
      UNION SELECT blocker FROM user_blocks WHERE blocked=?)
    ORDER BY last_at DESC,id DESC LIMIT ? OFFSET ?`, u,u,u,u,u,PAGE+1,(page-1)*PAGE);
  return { threads: rows.slice(0, PAGE).map((t) => view(u, t)), page, more: rows.length > PAGE };
}

/** GET messages/thread?id= → the conversation; reading marks it read. */
export function conversation(u, q) {
  const t = mine(u, q.id);
  const other = t.owner === u ? t.visitor : t.owner;
  if (suspended(other) || blockedEither(u, other)) fail('not_found', 404);
  const msgs = all('SELECT id,sender,body,created,hidden FROM dm_messages WHERE thread_id=? ORDER BY id', t.id);
  const last = msgs.length ? msgs[msgs.length - 1].id : 0;
  run(`UPDATE dm_threads SET ${t.owner === u ? 'owner_read' : 'visitor_read'}=max(${t.owner === u ? 'owner_read' : 'visitor_read'},?) WHERE id=?`, last, t.id);
  return {
    ...view(u, { ...t, owner_read: last, visitor_read: last }),
    closed_by_me: t.closed_by === u,
    messages: msgs.map((m) => ({ id: m.id, mine: m.sender === u, text: m.hidden ? null : m.body, removed: !!m.hidden, created: m.created })),
  };
}

/** POST messages/close {thread} → no more messages either way; the history stays. */
export function closeThread(u, b) {
  const t = mine(u, b.thread);
  if (!t.closed) run('UPDATE dm_threads SET closed=CURRENT_TIMESTAMP, closed_by=? WHERE id=?', u, t.id);
  return { closed: true };
}

/** GET messages/unread → how many conversations have something new (the badge on Profile). */
export function unread(u) {
  if (!u) return { n: 0 };
  const n = all(
    `SELECT t.id, t.owner, t.visitor FROM dm_threads t
     WHERE (t.owner=? AND (SELECT max(id) FROM dm_messages m WHERE m.thread_id=t.id AND m.sender<>?) > t.owner_read)
        OR (t.visitor=? AND (SELECT max(id) FROM dm_messages m WHERE m.thread_id=t.id AND m.sender<>?) > t.visitor_read)`,
    u, u, u, u,
  ).filter((t) => {
    const other = t.owner === u ? t.visitor : t.owner;
    return !suspended(other) && !blockedEither(u, other);
  }).length;
  return { n };
}

/** For a report (server/v2/safety.mjs): a message the reporter received. */
export function messageTarget(u, ref) {
  const m = one(
    `SELECT m.id,m.sender,m.body,t.owner,t.visitor,t.label FROM dm_messages m JOIN dm_threads t ON t.id=m.thread_id
     WHERE m.id=? AND m.hidden IS NULL AND (t.owner=? OR t.visitor=?)`,
    int(Number(ref), 1, MAX), u, u,
  );
  if (!m || m.sender === u) fail('not_found', 404);
  return { subject: m.sender, ref: String(m.id), snapshot: { handle: isMember(m.sender) ? handleOf(m.sender) : m.label, note: m.body.slice(0, 1000) } };
}
/** Report with "close the conversation": the thread of a message the reporter received stops taking messages. */
export function closeMessageThread(u, ref) {
  const t = one('SELECT t.id FROM dm_messages m JOIN dm_threads t ON t.id=m.thread_id WHERE m.id=? AND (t.owner=? OR t.visitor=?)', Number(ref), u, u);
  if (!t) return false;
  run('UPDATE dm_threads SET closed=CURRENT_TIMESTAMP, closed_by=? WHERE id=? AND closed IS NULL', u, t.id);
  return true;
}
/** Moderation "Remove content": the text disappears for both sides. */
export const removeMessage = (ref) => run("UPDATE dm_messages SET hidden='moderator' WHERE id=? AND hidden IS NULL", Number(ref)).changes > 0;

register({
  'GET messages': { auth: 'user', fn: ({ u, q }) => inbox(u, q) },
  'GET messages/unread': { auth: 'none', fn: ({ u }) => unread(u) },
  'GET messages/thread': { auth: 'user', fn: ({ u, q }) => conversation(u, q) },
  'GET messages/with': { auth: 'user', fn: ({ u, q }) => withCollector(u, q) },
  'POST messages/start': { auth: 'user', fn: ({ u, b }) => (b.to ? startWithCollector(u, b) : startFromShowcase(u, b)) },
  'POST messages/send': { auth: 'user', fn: ({ u, b }) => reply(u, b) },
  'POST messages/close': { auth: 'user', fn: ({ u, b }) => closeThread(u, b) },
});
