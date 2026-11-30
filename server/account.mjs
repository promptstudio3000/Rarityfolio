// Account and privacy (App Store guidelines 5.1.1(v) and 5.1.2; docs/appstore/plan-kodu.md, C).
//  - deleteAccount: removes everything a member or guest stored. Trades and reviews with other
//    members stay for them, with the '[deleted]' user in place of the account.
//  - AI consent: card photos and import screenshots go to the AI provider (server/ollama.mjs)
//    only after the member agreed; requireAiConsent guards every such route on the server.
import { existsSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { db, one, all, run, transaction, fail, databaseFile } from './db.mjs';
import { pathOf } from './collections-media.mjs';
import { capturePath, captureExt } from './collections-captures.mjs';

/** Version of the Terms of Use a new account accepts (data/legal/terms.cs.md). */
export const TERMS_VERSION = '2026-11-29';

export const deletedUserId = () => Number(one("SELECT id FROM users WHERE handle='[deleted]'")?.id) || 0;

/** The '[deleted]' user (a handle registration refuses), created on the first deletion. */
function ensureDeletedUser() {
  run("INSERT OR IGNORE INTO users(handle,visible) VALUES('[deleted]',0)");
  return deletedUserId();
}

/* ---------------- AI consent ---------------- */
export const hasAiConsent = (u) => !!u && !!one('SELECT 1 FROM ai_consent WHERE user_id=?', u);
export function requireAiConsent(u) {
  if (!hasAiConsent(u)) fail('ai_consent_required', 403);
}
export function setAiConsent(user, granted) {
  if (!user?.id) fail('unauthorized', 401);
  if (granted) run('INSERT OR IGNORE INTO ai_consent(user_id) VALUES(?)', user.id);
  else run('DELETE FROM ai_consent WHERE user_id=?', user.id);
  return { aiConsent: hasAiConsent(user.id) };
}

/* ---------------- Account deletion ---------------- */
const ident = (name) => {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error('unexpected identifier ' + name);
  return '"' + name + '"';
};
const tables = () => all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").map((r) => r.name);
const columns = (t) => all(`PRAGMA table_info(${ident(t)})`).map((c) => c.name);
const foreignKeys = (t) => all(`PRAGMA foreign_key_list(${ident(t)})`);

// Columns that name a member without a foreign key.
const OWNER_COLUMNS = ['user_id', 'owner'];
// Tables shared with another member: the account is replaced, not removed.
const SHARED = {
  trade2: ['a_user', 'b_user', 'closed_by'],
  trades: ['sender', 'recipient'],
  trade_reviews: ['author', 'subject'],
  trade_protection: ['dispute_by'],
  // Forum threads and replies stay readable for the others, shown as a deleted member.
  forum_threads: ['user_id'],
  forum_posts: ['user_id'],
};

/** Every column that refers to a member: foreign keys to users plus the owner columns. */
function userColumns() {
  const out = [];
  for (const t of tables()) {
    if (t === 'users') continue;
    const cols = new Set();
    for (const fk of foreignKeys(t)) if (fk.table === 'users') cols.add(fk.from);
    for (const c of columns(t)) if (OWNER_COLUMNS.includes(c)) cols.add(c);
    for (const c of SHARED[t] || []) if (columns(t).includes(c)) cols.add(c);
    if (cols.size) out.push({ table: t, cols: [...cols] });
  }
  return out;
}

/** Tables whose rows can hang on a member, directly or through another such table. */
function dependentTables(direct) {
  const set = new Set(['users', ...direct.map((d) => d.table)]);
  const fks = new Map(tables().map((t) => [t, foreignKeys(t).map((fk) => fk.table)]));
  for (let grew = true; grew; ) {
    grew = false;
    for (const [t, parents] of fks) if (!set.has(t) && parents.some((p) => set.has(p))) set.add(t), (grew = true);
  }
  set.delete('users');
  return [...set];
}

/** Rows (table + rowid) failing a foreign key check, so only orphans this deletion made are removed. */
function orphans(within) {
  const found = new Set();
  for (const t of within)
    for (const r of all(`PRAGMA foreign_key_check(${ident(t)})`)) if (r.rowid != null) found.add(r.table + ':' + r.rowid);
  return found;
}

function removeFiles(u) {
  const media = join(dirname(databaseFile), 'media');
  const files = [];
  if (tables().includes('grade_videos')) {
    for (const r of all('SELECT bytes FROM grade_videos WHERE user_id=?', u)) {
      const s = r.bytes && r.bytes.length <= 128 ? Buffer.from(r.bytes).toString('utf8') : '';
      const m = /^file:([\w.-]+)$/.exec(s);
      if (m) files.push(join(media, 'grade-videos', m[1]));
    }
  }
  if (tables().includes('lot_shares')) {
    for (const r of all('SELECT photo_path FROM lot_shares WHERE user_id=? AND photo_path IS NOT NULL', u))
      if (/^[a-zA-Z0-9._-]+$/.test(r.photo_path)) files.push(join(media, 'lots', r.photo_path));
  }
  return files;
}

/**
 * Collection photos and Spacesnaiper files are content-addressed and may be shared: only hashes no
 * one else uses go. Besides the live rows, the change history may keep a removed photo for Undo;
 * that history goes with the account, so those files go too (audit D11).
 */
function collectionFiles(u) {
  const out = [];
  const t = new Set(tables());
  if (t.has('item_photos') && t.has('items'))
    out.push(...all("SELECT DISTINCT p.hash,p.mime,'photo' kind FROM item_photos p JOIN items i ON i.id=p.item_id WHERE i.user_id=?", u));
  if (t.has('item_capture_files') && t.has('item_captures'))
    out.push(
      ...all(
        "SELECT DISTINCT f.hash,f.mime,f.role,'capture' kind FROM item_capture_files f JOIN item_captures c ON c.id=f.capture_id WHERE c.user_id=?",
        u,
      ),
    );
  if (t.has('journal_rows'))
    for (const r of all(
      "SELECT tbl,coalesce(old,new) j FROM journal_rows WHERE owner=? AND tbl IN ('item_photos','item_capture_files')",
      u,
    )) {
      try {
        const row = JSON.parse(r.j);
        if (row?.hash) out.push({ hash: row.hash, mime: row.mime, role: row.role, kind: r.tbl === 'item_photos' ? 'photo' : 'capture' });
      } catch {
        /* not a row */
      }
    }
  const seen = new Set();
  return out.filter((f) => /^[0-9a-f]{64}$/.test(f.hash) && !seen.has(f.kind + f.hash) && seen.add(f.kind + f.hash));
}
/** True while any row or another member's history still points at the file. */
function stillUsed(f) {
  const t = new Set(tables());
  const tbl = f.kind === 'photo' ? 'item_photos' : 'item_capture_files';
  if (t.has(tbl) && one(`SELECT 1 FROM ${tbl} WHERE hash=?`, f.hash)) return true;
  const like = '%' + f.hash + '%';
  return t.has('journal_rows') && !!one('SELECT 1 FROM journal_rows WHERE tbl=? AND (old LIKE ? OR new LIKE ?)', tbl, like, like);
}

/** Deletes the account `u` and returns what was removed; the caller clears the session cookie. */
export function purgeUser(u) {
  if (!u || u === deletedUserId() || !one('SELECT id FROM users WHERE id=?', u)) fail('not_found', 404);
  const replacement = ensureDeletedUser();
  const files = removeFiles(u);
  const photos = collectionFiles(u);
  const direct = userColumns();
  const within = dependentTables(direct);
  const before = orphans(within);
  const removed = {};
  transaction(() => {
    db.exec('PRAGMA defer_foreign_keys=ON');
    // Open trades end; finished ones stay for the other member, without this account.
    run("UPDATE trade2 SET state='cancelled',closed_by=?,updated=CURRENT_TIMESTAMP WHERE (a_user=? OR b_user=?) AND state IN ('proposed','accepted')", u, u, u);
    if (tables().includes('trade_reviews')) run('UPDATE trade_reviews SET comment=NULL WHERE author=?', u);
    // A trade whose other member deleted the account earlier has nobody left to keep it for: both
    // sides would become the same '[deleted]' user, which trade2 does not allow (audit D10). Its
    // items, reviews and protection go with it as orphans below.
    const gone = all('SELECT id FROM trade2 WHERE (a_user=? AND b_user=?) OR (a_user=? AND b_user=?)', u, replacement, replacement, u).map((r) => r.id);
    for (const id of gone) {
      // Rows keyed by trade and member would collide once both sides are '[deleted]'.
      if (tables().includes('trade_reviews')) run('DELETE FROM trade_reviews WHERE trade_id=?', id);
      run('DELETE FROM trade2 WHERE id=?', id);
    }
    if (tables().includes('trades')) run('DELETE FROM trades WHERE (sender=? AND recipient=?) OR (sender=? AND recipient=?)', u, replacement, replacement, u);
    for (const [t, cols] of Object.entries(SHARED)) {
      if (!tables().includes(t)) continue;
      for (const c of cols) if (columns(t).includes(c)) run(`UPDATE ${ident(t)} SET ${ident(c)}=? WHERE ${ident(c)}=?`, replacement, u);
    }
    for (const { table, cols } of direct) {
      if (SHARED[table]) continue;
      const where = cols.map((c) => ident(c) + '=?').join(' OR ');
      const n = Number(run(`DELETE FROM ${ident(table)} WHERE ${where}`, ...cols.map(() => u)).changes);
      if (n) removed[table] = n;
    }
    run('DELETE FROM users WHERE id=?', u);
    // Rows that hung only on the removed ones (photos of a copy, inputs of a grading job…).
    for (let pass = 0; pass < 10; pass++) {
      const fresh = [...orphans(within)].filter((k) => !before.has(k));
      if (!fresh.length) break;
      for (const k of fresh) {
        const [t, rowid] = k.split(':');
        run(`DELETE FROM ${ident(t)} WHERE rowid=?`, Number(rowid));
        removed[t] = (removed[t] || 0) + 1;
      }
    }
  });
  for (const p of photos) {
    if (stillUsed(p)) continue;
    if (p.kind === 'photo') files.push(pathOf(p.hash, p.mime), pathOf(p.hash, p.mime, true));
    else files.push(capturePath(p.hash, captureExt(p.role, p.mime)));
  }
  for (const f of files) {
    try {
      if (existsSync(f)) unlinkSync(f);
    } catch {
      /* a missing file is fine */
    }
  }
  return removed;
}
