// Market safety for user-generated content (App Store guideline 1.2): members block other
// members, report a user or their public content (offer, lot, review, trade note), and catalogue
// admins work a moderation queue: remove the content, suspend the user or dismiss the report.
//
// Blocking works both ways: neither side sees the other's offers, lots, matches or profile, and
// neither can propose a trade to the other; open proposals between them are cancelled. A
// suspended user disappears from the Market for everyone and cannot start trades. Tables come
// from migration 22 (market-reports-blocks).
import { one, all, run, str, int, fail, transaction } from '../db.mjs';
import { register } from './routes.mjs';
import { deleteLot } from '../lots.mjs';
import { hiddenDemo } from '../demo.mjs';
import { showcaseTarget, removeShowcase } from '../showcase.mjs';
import { messageTarget, removeMessage, closeMessageThread } from '../messages.mjs';

const MAX = Number.MAX_SAFE_INTEGER;
export const REPORT_KINDS = ['user', 'offer', 'lot', 'review', 'trade', 'forum_thread', 'forum_post', 'showcase', 'message'];
export const REPORT_REASONS = ['spam', 'scam', 'fake', 'offensive', 'sexual', 'other'];
const REPORTS_PER_DAY = 30;
const MAX_BLOCKS = 1000;

/* ---------- Who a viewer must not see ---------- */
/** Users hidden from `viewer`: blocked by them, blocking them, and suspended users. */
export function hiddenFor(viewer = 0) {
  const ids = new Set(all('SELECT user_id id FROM user_suspensions').map((r) => r.id));
  // Demo accounts (server/demo.mjs) stay out of real collectors' Market.
  for (const id of hiddenDemo(viewer)) ids.add(id);
  if (viewer) {
    for (const r of all('SELECT blocked id FROM user_blocks WHERE blocker=? UNION SELECT blocker FROM user_blocks WHERE blocked=?', viewer, viewer)) ids.add(r.id);
    ids.delete(viewer);
  }
  return ids;
}
/** Drops rows whose owner (`row[key]`) is hidden from the viewer. */
export const withoutHidden = (viewer, rows, key = 'user_id') => {
  const hidden = hiddenFor(viewer);
  return hidden.size ? rows.filter((r) => !hidden.has(r[key])) : rows;
};
export const suspended = (user) => !!one('SELECT 1 FROM user_suspensions WHERE user_id=?', user);
export const blockedBy = (blocker, blocked) => !!one('SELECT 1 FROM user_blocks WHERE blocker=? AND blocked=?', blocker, blocked);
/** True when either user blocked the other. */
export const blockedEither = (a, b) => blockedBy(a, b) || blockedBy(b, a);
/** Fails when two users may not trade: a block either way, or either of them suspended. */
export function assertCanContact(a, b) {
  if (suspended(a)) fail('account_suspended', 403);
  if (blockedEither(a, b) || suspended(b)) fail('blocked', 403);
}

/* ---------- Blocking ---------- */
function target(b) {
  const row =
    b.user != null && b.user !== ''
      ? one('SELECT id,handle FROM users WHERE id=? AND password IS NOT NULL', int(Number(b.user), 1, MAX))
      : one('SELECT id,handle FROM users WHERE handle=? COLLATE NOCASE AND password IS NOT NULL', str(b.handle, 60));
  if (!row) fail('collector_not_found', 404);
  return row;
}
export function blockUser(u, b) {
  return transaction(() => {
    const t = target(b);
    if (t.id === u) fail('invalid_choice');
    if (one('SELECT count(*) n FROM user_blocks WHERE blocker=?', u).n >= MAX_BLOCKS) fail('too_many_items', 409);
    run('INSERT OR IGNORE INTO user_blocks(blocker,blocked) VALUES(?,?)', u, t.id);
    // Pending proposals either way end with the block; accepted trades stay for both to finish or cancel.
    run(
      `UPDATE trade2 SET state='cancelled',closed_by=?,updated=CURRENT_TIMESTAMP
       WHERE state='proposed' AND ((a_user=? AND b_user=?) OR (a_user=? AND b_user=?))`,
      u,
      u,
      t.id,
      t.id,
      u,
    );
    return { blocked: true, id: t.id, handle: t.handle };
  });
}
export function unblockUser(u, b) {
  const t = target(b);
  run('DELETE FROM user_blocks WHERE blocker=? AND blocked=?', u, t.id);
  return { blocked: false, id: t.id, handle: t.handle };
}
export const blockList = (u) =>
  all('SELECT x.id,x.handle,b.created FROM user_blocks b JOIN users x ON x.id=b.blocked WHERE b.blocker=? ORDER BY b.created DESC,x.handle', u);

/* ---------- Reporting ---------- */
/** Who is behind a reported item, and a copy of what it said (kept even after removal). */
function resolveTarget(u, kind, b) {
  if (kind === 'user') {
    const t = target(b);
    const p = one('SELECT bio FROM user_profiles WHERE user_id=?', t.id);
    return { subject: t.id, ref: String(t.id), snapshot: { handle: t.handle, bio: p?.bio || '' } };
  }
  if (kind === 'offer') {
    const owner = target(b);
    const printing = str(b.ref, 500);
    const l = one(
      `SELECT l.qty,c.name,s.code,c.number FROM listings l JOIN printings p ON p.id=l.printing_id JOIN cards c ON c.id=p.card_id JOIN sets s ON s.id=c.set_id
       WHERE l.user_id=? AND l.printing_id=? AND l.kind='offer'`,
      owner.id,
      printing,
    );
    if (!l) fail('not_found', 404);
    return { subject: owner.id, ref: printing, snapshot: { handle: owner.handle, card: l.name + ' · ' + l.code + ' ' + l.number, qty: l.qty } };
  }
  if (kind === 'lot') {
    const l = one('SELECT l.slug,l.user_id,l.title,l.note,u.handle FROM lot_shares l JOIN users u ON u.id=l.user_id WHERE l.slug=?', str(b.ref, 24));
    if (!l) fail('lot_not_found', 404);
    return { subject: l.user_id, ref: l.slug, snapshot: { handle: l.handle, title: l.title, note: l.note } };
  }
  if (kind === 'review') {
    const [trade, author] = String(b.ref || '').split(':').map(Number);
    const r = one(
      'SELECT r.trade_id,r.author,r.comment,r.rating,a.handle FROM trade_reviews r JOIN users a ON a.id=r.author WHERE r.trade_id=? AND r.author=?',
      int(trade, 1, MAX),
      int(author, 1, MAX),
    );
    if (!r) fail('not_found', 404);
    return { subject: r.author, ref: r.trade_id + ':' + r.author, snapshot: { handle: r.handle, rating: r.rating, comment: r.comment || '' } };
  }
  // Výloha (server/showcase.mjs): the link's token names it.
  if (kind === 'showcase') return showcaseTarget(String(b.ref || ''));
  // Zprávy (server/messages.mjs): only a message the reporter received.
  if (kind === 'message') return messageTarget(u, b.ref);
  // Forum (server/forum.mjs): a thread's opening text or one reply; Rarityfolio's own posts have no author to report.
  if (kind === 'forum_thread' || kind === 'forum_post') {
    const table = kind === 'forum_thread' ? 'forum_threads' : 'forum_posts';
    const p = one(`SELECT x.id,x.user_id,x.body${kind === 'forum_thread' ? ',x.title' : ''},u.handle FROM ${table} x JOIN users u ON u.id=x.user_id WHERE x.id=? AND x.hidden IS NULL`, int(Number(b.ref), 1, MAX));
    if (!p) fail('not_found', 404);
    return { subject: p.user_id, ref: String(p.id), snapshot: { handle: p.handle, title: p.title || '', body: p.body.slice(0, 1000) } };
  }
  // A trade proposal is private: only its two sides can report what the other wrote.
  const t = one('SELECT id,a_user,b_user,note FROM trade2 WHERE id=? AND (a_user=? OR b_user=?)', int(Number(b.ref), 1, MAX), u, u);
  if (!t) fail('trade_not_found', 404);
  const other = t.a_user === u ? t.b_user : t.a_user;
  return { subject: other, ref: String(t.id), snapshot: { handle: one('SELECT handle FROM users WHERE id=?', other)?.handle, note: t.a_user === other ? t.note || '' : '' } };
}

export function report(u, b) {
  return transaction(() => {
    const kind = REPORT_KINDS.includes(b.kind) ? b.kind : fail('invalid_choice');
    const reason = REPORT_REASONS.includes(b.reason) ? b.reason : fail('invalid_choice');
    const note = b.note ? str(b.note, 500, false) || null : null;
    const t = resolveTarget(u, kind, b);
    if (t.subject === u) fail('invalid_choice');
    const open = one("SELECT id FROM ugc_reports WHERE reporter=? AND kind=? AND ref=? AND state='open'", u, kind, t.ref);
    let id = open?.id;
    if (!id) {
      if (one("SELECT count(*) n FROM ugc_reports WHERE reporter=? AND created>=datetime('now','-1 day')", u).n >= REPORTS_PER_DAY) fail('too_many_reports', 429);
      id = Number(
        run('INSERT INTO ugc_reports(reporter,subject,kind,ref,reason,note,snapshot) VALUES(?,?,?,?,?,?,?)', u, t.subject, kind, t.ref, reason, note, JSON.stringify(t.snapshot))
          .lastInsertRowid,
      );
    }
    // A guest who wrote through a showcase has no account to block: the reporter can close that
    // conversation instead. Either step happens only after the report itself is saved.
    const member = !!one('SELECT 1 FROM users WHERE id=? AND password IS NOT NULL', t.subject);
    const blocked = b.block && member ? blockUser(u, { user: t.subject }).blocked : blockedBy(u, t.subject);
    let closed = false;
    if (b.close && kind === 'message') closed = closeMessageThread(u, t.ref);
    return { id, duplicate: !!open, blocked, closed };
  });
}

/* ---------- Moderation queue (admins) ---------- */
export function queue(q = {}) {
  const st = ['open', 'removed', 'suspended', 'dismissed'].includes(q.state) ? q.state : 'open';
  const rows = all(
    `SELECT r.*,a.handle reporter_handle,s.handle subject_handle,m.handle resolver_handle,
       (SELECT count(*) FROM ugc_reports x WHERE x.subject=r.subject AND x.state='open') subject_open,
       (SELECT count(*) FROM ugc_reports x WHERE x.subject=r.subject) subject_total,
       EXISTS(SELECT 1 FROM user_suspensions z WHERE z.user_id=r.subject) subject_suspended
     FROM ugc_reports r JOIN users a ON a.id=r.reporter JOIN users s ON s.id=r.subject LEFT JOIN users m ON m.id=r.resolved_by
     WHERE r.state=? ORDER BY ${st === 'open' ? 'r.created ASC' : 'r.resolved DESC'},r.id LIMIT 200`,
    st,
  );
  return {
    state: st,
    counts: Object.fromEntries(all('SELECT state,count(*) n FROM ugc_reports GROUP BY state').map((r) => [r.state, r.n])),
    suspended: all('SELECT z.user_id id,u.handle,z.reason,z.created FROM user_suspensions z JOIN users u ON u.id=z.user_id ORDER BY z.created DESC'),
    reports: rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      ref: r.ref,
      reason: r.reason,
      note: r.note,
      snapshot: JSON.parse(r.snapshot || '{}'),
      state: r.state,
      created: r.created,
      resolved: r.resolved,
      resolver: r.resolver_handle,
      reporter: { id: r.reporter, handle: r.reporter_handle },
      subject: { id: r.subject, handle: r.subject_handle, open: r.subject_open, total: r.subject_total, suspended: !!r.subject_suspended },
    })),
  };
}
export const openCount = () => one("SELECT count(*) n FROM ugc_reports WHERE state='open'").n;

/** Takes the reported item down; returns false when it is already gone. */
function removeContent(r) {
  if (r.kind === 'offer') return run("DELETE FROM listings WHERE user_id=? AND printing_id=? AND kind='offer'", r.subject, r.ref).changes > 0;
  if (r.kind === 'lot') {
    try {
      deleteLot(r.subject, r.ref);
      return true;
    } catch {
      return false;
    }
  }
  if (r.kind === 'review') {
    const [trade, author] = r.ref.split(':').map(Number);
    return run('UPDATE trade_reviews SET comment=NULL WHERE trade_id=? AND author=?', trade, author).changes > 0;
  }
  if (r.kind === 'showcase') return removeShowcase(r.ref);
  if (r.kind === 'message') return removeMessage(r.ref);
  if (r.kind === 'forum_thread' || r.kind === 'forum_post') {
    const table = r.kind === 'forum_thread' ? 'forum_threads' : 'forum_posts';
    const x = one(`SELECT * FROM ${table} WHERE id=? AND hidden IS NULL`, Number(r.ref));
    if (!x) return false;
    run(`UPDATE ${table} SET hidden='moderator' WHERE id=?`, x.id);
    if (r.kind === 'forum_post') {
      run('UPDATE forum_threads SET replies=max(0,replies-1) WHERE id=?', x.thread_id);
      run('DELETE FROM forum_fts WHERE post_id=?', x.id);
    } else run('DELETE FROM forum_fts WHERE thread_id=?', x.id);
    return true;
  }
  if (r.kind === 'trade') return run('UPDATE trade2 SET note=NULL WHERE id=? AND a_user=?', Number(r.ref), r.subject).changes > 0;
  // A reported profile loses its bio; the handle stays (suspend the user for an offensive name).
  return run("UPDATE user_profiles SET bio=NULL WHERE user_id=? AND coalesce(bio,'')<>''", r.subject).changes > 0;
}

export function moderate(admin, b) {
  return transaction(() => {
    if (b.action === 'unsuspend') {
      const id = int(Number(b.user), 1, MAX);
      run('DELETE FROM user_suspensions WHERE user_id=?', id);
      return { ok: true, user: id, suspended: false };
    }
    const r = one('SELECT * FROM ugc_reports WHERE id=?', int(Number(b.id), 1, MAX));
    if (!r) fail('not_found', 404);
    const close = (state, where, ...args) =>
      run(`UPDATE ugc_reports SET state=?,resolved_by=?,resolved=CURRENT_TIMESTAMP WHERE state='open' AND (${where})`, state, admin, ...args).changes;
    if (b.action === 'dismiss') return { ok: true, closed: close('dismissed', 'id=?', r.id) };
    if (b.action === 'remove') {
      const removed = removeContent(r);
      return { ok: true, removed, closed: close('removed', 'kind=? AND ref=? AND subject=?', r.kind, r.ref, r.subject) };
    }
    if (b.action === 'suspend') {
      const reason = b.reason ? str(b.reason, 300, false) || null : r.reason;
      run('INSERT OR IGNORE INTO user_suspensions(user_id,reason,by_user) VALUES(?,?,?)', r.subject, reason, admin);
      // Their pending proposals are withdrawn; accepted trades stay so the partner can finish or cancel.
      run("UPDATE trade2 SET state='cancelled',closed_by=?,updated=CURRENT_TIMESTAMP WHERE state='proposed' AND (a_user=? OR b_user=?)", r.subject, r.subject, r.subject);
      const removed = b.remove ? removeContent(r) : false;
      return { ok: true, removed, suspended: true, closed: close('suspended', 'subject=?', r.subject) };
    }
    fail('invalid_choice');
  });
}

register({
  'POST block': { auth: 'member', fn: ({ u, b }) => blockUser(u, b) },
  'POST unblock': { auth: 'member', fn: ({ u, b }) => unblockUser(u, b) },
  'GET blocks': { auth: 'member', fn: ({ u }) => blockList(u) },
  'POST report': { auth: 'member', fn: ({ u, b }) => report(u, b) },
  'GET moderation': { auth: 'admin', fn: ({ q }) => queue(q) },
  'GET moderation-count': { auth: 'admin', fn: () => ({ open: openCount() }) },
  'POST moderation': { auth: 'admin', fn: ({ u, b }) => moderate(u, b) },
});
