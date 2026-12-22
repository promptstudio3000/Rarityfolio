// Change history of a collector's own data ("Historie změn"). Every change made through the API
// is recorded row by row and can be reverted, and the revert can be reverted again (redo).
//
// How it works
// - TEMP triggers on the collection tables copy the old and the new row (as JSON) into
//   journal_rows. They exist only on the server's own connection and call functions that read
//   the request's context (AsyncLocalStorage), so scripts, tests, background jobs and older
//   releases keep writing exactly as before and record nothing.
// - One POST of a signed-in collector is one change ("action"); all rows it wrote share its id.
// - Undo compares the current state of every touched row with the state the change left behind.
//   When a later change touched the same rows, it offers to revert those later changes as well.
//   A revert is itself a change (kind journal/undo or journal/redo) recorded the same way.
// - The tables are created here with IF NOT EXISTS (no schema version), so a release rollback
//   simply ignores them.
import { AsyncLocalStorage } from 'node:async_hooks';
import { db, one, all, run, transaction, fail, int, str } from './db.mjs';
import { current } from './auth.mjs';
import { jpCatalog } from './v2/jp.mjs';

const als = new AsyncLocalStorage();
const KEEP_DAYS = 365;
const UNDO = 'journal/undo',
  REDO = 'journal/redo';
// Paths that never become a change of their own.
const UNJOURNALED = new Set(['start', 'login', 'register', 'logout', 'account/delete', 'account/ai-consent']);
// Changes that involve someone else (trades) or the catalogue cannot be reverted one-sidedly.
const LOCKED = ['settle', 'propose', 'v2/trade', 'admin/'];

/** Collection tables the journal records; key = primary key columns. */
const TABLES = {
  albums: { key: ['id'] },
  holdings: { key: ['user_id', 'printing_id', 'album_id'] },
  copies: { key: ['id'] },
  copy_photos: {
    key: ['copy_id'],
    owner: (p) => `coalesce((SELECT user_id FROM copies WHERE id=${p}.copy_id),journal_actor())`,
  },
  notes: { key: ['user_id', 'card_id'] },
  grades: { key: ['id'] },
  sealed_items: { key: ['id'] },
  jp_holdings: { key: ['user_id', 'card_id', 'variant'] },
  goals: { key: ['id'] },
  wish_items: { key: ['user_id', 'printing_id'] },
  listings: { key: ['user_id', 'printing_id', 'kind'] },
  external_allocations: { key: ['user_id', 'request_key'] },
  source_album_cards: { key: ['user_id', 'source_card', 'source_variant', 'source_lang'] },
  import_source_items: { key: ['user_id', 'source', 'source_key'] },
  // Collections beyond Pokémon (server/collections.mjs, migration 21).
  spaces: { key: ['id'] },
  space_fields: {
    key: ['space_id', 'key'],
    owner: (p) => `coalesce((SELECT user_id FROM spaces WHERE id=${p}.space_id),journal_actor())`,
  },
  space_albums: {
    key: ['id'],
    owner: (p) => `coalesce((SELECT user_id FROM spaces WHERE id=${p}.space_id),journal_actor())`,
  },
  items: { key: ['id'] },
  item_photos: {
    key: ['id'],
    owner: (p) => `coalesce((SELECT user_id FROM items WHERE id=${p}.item_id),journal_actor())`,
  },
  item_tags: {
    key: ['item_id', 'tag'],
    owner: (p) => `coalesce((SELECT user_id FROM items WHERE id=${p}.item_id),journal_actor())`,
  },
  // Spacesnaiper records and the daily values of a collection (audit D09): deleting a collection
  // removes them too, so Undo has to bring them back with the items. The files stay on disk.
  item_captures: { key: ['id'] },
  item_capture_files: {
    key: ['id'],
    owner: (p) => `coalesce((SELECT user_id FROM item_captures WHERE id=${p}.capture_id),journal_actor())`,
  },
  space_snapshots: {
    key: ['space_id', 'day'],
    owner: (p) => `coalesce((SELECT user_id FROM spaces WHERE id=${p}.space_id),journal_actor())`,
  },
};
// Restored first: the holdings triggers (copies_trim, copies_drop) then find the copies already in
// their earlier state and change nothing.
const FIRST = new Set(['copies', 'copy_photos']);

let installed = false,
  lastId = 0,
  children = new Map();

/** Creates the journal tables and this connection's triggers. Called once by the server. */
export function installJournal() {
  if (installed) return;
  installed = true;
  db.exec(`
    CREATE TABLE IF NOT EXISTS journal_actions(
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL,
      kind TEXT NOT NULL,
      at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
      undo_of INTEGER,
      undone_by INTEGER
    );
    CREATE INDEX IF NOT EXISTS journal_actions_user ON journal_actions(user_id,id);
    CREATE TABLE IF NOT EXISTS journal_rows(
      seq INTEGER PRIMARY KEY,
      action_id INTEGER NOT NULL,
      owner INTEGER NOT NULL,
      tbl TEXT NOT NULL,
      k_old TEXT,
      k_new TEXT,
      old TEXT,
      new TEXT
    );
    CREATE INDEX IF NOT EXISTS journal_rows_action ON journal_rows(action_id,owner);
    CREATE INDEX IF NOT EXISTS journal_rows_owner ON journal_rows(owner,action_id);
  `);
  const store = () => als.getStore();
  db.function('journal_actor', () => store()?.actor ?? null);
  db.function('journal_kind', () => store()?.kind ?? null);
  db.function('journal_action', () => {
    const s = store();
    if (!s) return null;
    if (!s.id) s.id = ++lastId;
    return s.id;
  });
  for (const [name, spec] of Object.entries(TABLES)) {
    const cols = db.prepare(`PRAGMA table_info(${name})`).all();
    if (!cols.length) {
      delete TABLES[name];
      continue;
    }
    spec.columns = cols.map((c) => c.name);
    spec.blobs = new Set(cols.filter((c) => /BLOB/i.test(c.type)).map((c) => c.name));
    const val = (p, c) => (spec.blobs.has(c) ? `CASE WHEN ${p}."${c}" IS NULL THEN NULL ELSE hex(${p}."${c}") END` : `${p}."${c}"`);
    const obj = (p) => `json_object(${spec.columns.map((c) => `'${c}',${val(p, c)}`).join(',')})`;
    const key = (p) => `json_array(${spec.key.map((c) => `${p}."${c}"`).join(',')})`;
    const owner = (p) => (spec.owner ? spec.owner(p) : `${p}.user_id`);
    // Not INSERT OR IGNORE: an upsert's own conflict policy would override it inside the trigger.
    // Table names in trigger bodies stay unqualified: SQLite before 3.53 (the server has 3.51)
    // rejects main.x as the target of INSERT/UPDATE/DELETE inside any trigger.
    const head =
      'INSERT INTO journal_actions(id,user_id,kind) SELECT journal_action(),journal_actor(),journal_kind() WHERE NOT EXISTS(SELECT 1 FROM journal_actions WHERE id=journal_action());';
    const row = (o, kOld, kNew, before, after) =>
      `INSERT INTO journal_rows(action_id,owner,tbl,k_old,k_new,old,new) VALUES(journal_action(),${o},'${name}',${kOld},${kNew},${before},${after});`;
    db.exec(`
      CREATE TEMP TRIGGER IF NOT EXISTS journal_${name}_ins AFTER INSERT ON main.${name}
      WHEN journal_actor() IS NOT NULL BEGIN ${head} ${row(owner('NEW'), 'NULL', key('NEW'), 'NULL', obj('NEW'))} END;
      CREATE TEMP TRIGGER IF NOT EXISTS journal_${name}_upd AFTER UPDATE ON main.${name}
      WHEN journal_actor() IS NOT NULL AND ${obj('OLD')} IS NOT ${obj('NEW')}
      BEGIN ${head} ${row(owner('NEW'), key('OLD'), key('NEW'), obj('OLD'), obj('NEW'))} END;
      CREATE TEMP TRIGGER IF NOT EXISTS journal_${name}_del AFTER DELETE ON main.${name}
      WHEN journal_actor() IS NOT NULL BEGIN ${head} ${row(owner('OLD'), key('OLD'), 'NULL', obj('OLD'), 'NULL')} END;
    `);
    // Statements of a revert: ?1 is the row as JSON, the key columns follow.
    const where = (from) => spec.key.map((c, i) => `"${c}"=?${i + from}`).join(' AND ');
    const extract = (c) => (spec.blobs.has(c) ? `unhex(json_extract(?1,'$.${c}'))` : `json_extract(?1,'$.${c}')`);
    spec.select = `SELECT ${obj(`main.${name}`)} j FROM main.${name} WHERE ${where(1)}`;
    spec.remove = `DELETE FROM main.${name} WHERE ${where(1)}`;
    spec.update = `UPDATE main.${name} SET ${spec.columns.map((c) => `"${c}"=${extract(c)}`).join(',')} WHERE ${where(2)}`;
    spec.insert = `INSERT INTO main.${name}(${spec.columns.map((c) => `"${c}"`).join(',')}) SELECT ${spec.columns.map(extract).join(',')}`;
  }
  // Child tables per parent, for the foreign key check after a revert.
  children = new Map();
  for (const { name } of all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'"))
    for (const fk of db.prepare(`PRAGMA foreign_key_list("${name}")`).all()) {
      if (!children.has(fk.table)) children.set(fk.table, new Set());
      children.get(fk.table).add(name);
    }
  pruneJournal();
  setInterval(pruneJournal, 86400000).unref();
}

export function pruneJournal(days = KEEP_DAYS) {
  const limit = `strftime('%Y-%m-%dT%H:%M:%fZ','now','-${Math.max(1, Math.floor(days))} days')`;
  transaction(() => {
    run(`DELETE FROM journal_rows WHERE action_id IN (SELECT id FROM journal_actions WHERE at<${limit})`);
    run(`DELETE FROM journal_actions WHERE at<${limit}`);
  });
}

const syncId = () => {
  lastId = Math.max(lastId, one('SELECT coalesce(max(id),0) n FROM journal_actions').n);
};
/** Runs fn as one change of `actor` (no-op context when actor is empty). */
export function asChange(actor, kind, fn) {
  if (!installed || !actor) return fn();
  syncId();
  return als.run({ actor, kind, id: null }, fn);
}
/** Wraps one API request: a signed-in POST becomes one change; its id goes out in a header. */
export async function journaled(req, res, path, fn) {
  if (!installed || req.method !== 'POST' || UNJOURNALED.has(path) || path.startsWith('journal')) return fn();
  const actor = current(req)?.id;
  if (!actor) return fn();
  syncId();
  const s = { actor, kind: path, id: null };
  const result = await als.run(s, fn);
  if (s.id && !res.headersSent && one('SELECT 1 FROM journal_actions WHERE id=?', s.id))
    res.setHeader('X-Pokelandia-Change', String(s.id));
  return result;
}

/* ---------------- Net effect and revert ---------------- */
const actionRows = (id) => all('SELECT * FROM journal_rows WHERE action_id=? ORDER BY seq', id);
/** Per touched row: its state before the change and after it (JSON text, null = absent). */
function net(rows) {
  const m = new Map();
  const at = (tbl, k, before) => {
    const id = tbl + ' ' + k;
    let x = m.get(id);
    if (!x) m.set(id, (x = { tbl, k, before, after: before }));
    return x;
  };
  for (const r of rows) {
    if (r.k_old != null) {
      const x = at(r.tbl, r.k_old, r.old);
      if (r.k_new !== r.k_old) x.after = null;
    }
    if (r.k_new != null) at(r.tbl, r.k_new, null).after = r.new;
  }
  return [...m.values()].filter((x) => TABLES[x.tbl]);
}
const now = (x) => one(TABLES[x.tbl].select, ...JSON.parse(x.k))?.j ?? null;
const locked = (kind) => LOCKED.some((p) => kind === p || kind.startsWith(p));

/** Why an action cannot be reverted by `u` (null when it can). */
function refusal(a, u) {
  if (a.user_id !== u) return 'foreign';
  if (locked(a.kind)) return 'trade';
  if (one('SELECT 1 FROM journal_rows WHERE action_id=? AND owner<>? LIMIT 1', a.id, u)) return 'foreign';
  return null;
}
const fkCount = (tables) => [...tables].reduce((n, t) => n + db.prepare(`PRAGMA foreign_key_check("${t}")`).all().length, 0);

/** Restores the state before action `a` as a new change of `kind`; returns that change's id. */
function revert(a, u, kind) {
  const entries = net(actionRows(a.id));
  if (entries.some((x) => now(x) !== x.after)) fail('journal_conflict', 409);
  const checked = new Set();
  for (const x of entries) {
    if (x.before != null) checked.add(x.tbl);
    if (x.before == null) for (const c of children.get(x.tbl) || []) checked.add(c);
  }
  const fkBefore = fkCount(checked);
  const s = { actor: u, kind, id: null };
  als.run(s, () => {
    db.exec('PRAGMA defer_foreign_keys=ON');
    const order = [...entries].sort(
      (p, q) => (FIRST.has(q.tbl) - FIRST.has(p.tbl)) || ((q.before == null) - (p.before == null)),
    );
    try {
      for (const x of order) {
        const spec = TABLES[x.tbl],
          key = JSON.parse(x.k);
        if (x.before == null) run(spec.remove, ...key);
        else if (now(x) != null) run(spec.update, x.before, ...key);
        else run(spec.insert, x.before);
      }
    } catch (err) {
      if (err.status) throw err;
      // A constraint of the current data (a binder name taken since, say) blocks the revert.
      console.warn('journal revert', a.id, err.message);
      fail('journal_blocked', 409);
    }
  });
  // Exact result and nothing left pointing at a removed row. Side effects elsewhere (a cascaded
  // photo, say) are recorded in the revert itself, so a redo brings them back.
  if (entries.some((x) => now(x) !== x.before)) fail('journal_blocked', 409);
  if (fkCount(checked) > fkBefore) fail('journal_depends', 409);
  if (!s.id) {
    syncId();
    s.id = ++lastId;
    run('INSERT INTO journal_actions(id,user_id,kind) VALUES(?,?,?)', s.id, u, kind);
  }
  run('UPDATE journal_actions SET undo_of=? WHERE id=?', a.id, s.id);
  run('UPDATE journal_actions SET undone_by=? WHERE id=?', s.id, a.id);
  return s.id;
}

/** Later, still active changes of `u` that touched the same rows (transitively), newest first. */
function laterChanges(a, u) {
  const keys = new Set(net(actionRows(a.id)).map((x) => x.tbl + ' ' + x.k));
  const rows = all(
    `SELECT r.action_id,r.tbl,r.k_old,r.k_new FROM journal_rows r JOIN journal_actions a ON a.id=r.action_id
     WHERE r.owner=? AND r.action_id>? AND a.undone_by IS NULL AND a.kind NOT IN (?,?) ORDER BY r.action_id`,
    u,
    a.id,
    UNDO,
    REDO,
  );
  const byAction = new Map();
  for (const r of rows) {
    if (!byAction.has(r.action_id)) byAction.set(r.action_id, []);
    for (const k of [r.k_old, r.k_new]) if (k != null) byAction.get(r.action_id).push(r.tbl + ' ' + k);
  }
  const picked = new Set();
  for (let grew = true; grew; ) {
    grew = false;
    for (const [id, ks] of byAction)
      if (!picked.has(id) && ks.some((k) => keys.has(k))) {
        picked.add(id);
        ks.forEach((k) => keys.add(k));
        grew = true;
      }
  }
  return [...picked].sort((p, q) => q - p).map((id) => one('SELECT * FROM journal_actions WHERE id=?', id));
}

function own(u, id) {
  const a = one('SELECT * FROM journal_actions WHERE id=?', int(Number(id), 1, Number.MAX_SAFE_INTEGER));
  if (!a || !one('SELECT 1 FROM journal_rows WHERE action_id=? AND owner=? LIMIT 1', a.id, u)) fail('change_not_found', 404);
  return a;
}
const primary = (a) => a.kind !== UNDO && a.kind !== REDO;

/**
 * Reverts change `id` (redo=false) or reverts its revert (redo=true). When later changes touched
 * the same rows, nothing happens unless `cascade` is set; the answer lists those changes.
 */
export function undoChange(u, { id, cascade = false, redo = false }) {
  return transaction(() => {
    const a = own(u, id);
    if (!primary(a)) fail('change_not_found', 404);
    let target = a;
    if (redo) {
      if (!a.undone_by) fail('change_active', 409);
      target = one('SELECT * FROM journal_actions WHERE id=?', a.undone_by);
    } else if (a.undone_by) fail('change_undone', 409);
    const why = refusal(target, u) || refusal(a, u);
    if (why) return { ok: false, reason: why };
    const stale = net(actionRows(target.id)).some((x) => now(x) !== x.after);
    let later = [];
    if (stale) {
      later = laterChanges(target, u);
      const blocked = later.find((x) => refusal(x, u));
      if (!later.length || blocked || !cascade)
        return {
          ok: false,
          reason: !later.length ? 'outside' : blocked ? 'later_locked' : 'later',
          later: describeAll(u, later),
        };
      for (const x of later) revert(x, u, UNDO);
    }
    const change = revert(target, u, redo ? REDO : UNDO);
    // A redo makes the original active again; its revert stays recorded as reverted.
    if (redo) run('UPDATE journal_actions SET undone_by=NULL WHERE id=?', a.id);
    return { ok: true, change, undone: later.map((x) => x.id), item: describeAll(u, [one('SELECT * FROM journal_actions WHERE id=?', a.id)])[0] };
  });
}

/** Ctrl/⌘+Z: reverts the newest active change of the last two hours. */
export function undoLast(u) {
  const a = one(
    `SELECT * FROM journal_actions WHERE user_id=? AND undone_by IS NULL AND kind NOT IN (?,?)
       AND at>strftime('%Y-%m-%dT%H:%M:%fZ','now','-2 hours') ORDER BY id DESC LIMIT 1`,
    u,
    UNDO,
    REDO,
  );
  if (!a) return { ok: false, reason: 'nothing' };
  return undoChange(u, { id: a.id });
}

/* ---------------- Listing ---------------- */
const parse = (j) => (j == null ? null : JSON.parse(j));
const FIELDS = ['condition', 'lang', 'price', 'acquired', 'origin', 'origin_note', 'note', 'grade_id', 'album_id'];
const priceOf = (c) => (c?.price_amount == null ? null : { amount: c.price_amount, currency: c.price_currency });

/** Structured description of changes for the client (texts are composed there). */
function describeAll(u, actions) {
  if (!actions.length) return [];
  const prints = new Set(),
    cards = new Set(),
    albums = new Set(),
    products = new Set(),
    copies = new Set();
  const per = actions.map((a) => {
    const entries = net(all('SELECT * FROM journal_rows WHERE action_id=? AND owner=? ORDER BY seq', a.id, u)).map((x) => ({
      tbl: x.tbl,
      before: parse(x.before),
      after: parse(x.after),
    }));
    for (const { tbl, before, after } of entries) {
      const r = after || before;
      if (r.printing_id) prints.add(r.printing_id);
      if (r.card_id && tbl === 'notes') cards.add(r.card_id);
      if (r.album_id) albums.add(r.album_id);
      if (before?.album_id) albums.add(before.album_id);
      if (r.product_id) products.add(r.product_id);
      if (tbl === 'copy_photos') copies.add(r.copy_id);
    }
    return { a, entries };
  });
  // Copies whose photo changed: which printing they belong to.
  const copyPrint = new Map();
  for (const id of copies) {
    const c =
      one('SELECT printing_id FROM copies WHERE id=?', id) ||
      parse(one("SELECT coalesce(new,old) j FROM journal_rows WHERE tbl='copies' AND (k_new=? OR k_old=?) ORDER BY seq DESC LIMIT 1", JSON.stringify([id]), JSON.stringify([id]))?.j);
    if (c?.printing_id) {
      copyPrint.set(id, c.printing_id);
      prints.add(c.printing_id);
    }
  }
  const printInfo = new Map(
    all(
      `SELECT p.id,p.variant,p.edition,c.id card_id,c.name,c.number,c.image,s.code set_code
       FROM printings p JOIN illustrated_cards c ON c.id=p.card_id JOIN sets s ON s.id=c.set_id
       WHERE p.id IN (SELECT value FROM json_each(?))`,
      JSON.stringify([...prints]),
    ).map((p) => [p.id, { id: p.card_id, name: p.name, number: p.number, set: p.set_code, variant: p.variant, edition: p.edition, image: p.image }]),
  );
  const cardInfo = new Map(
    all(
      `SELECT c.id,c.name,c.number,c.image,s.code set_code FROM illustrated_cards c JOIN sets s ON s.id=c.set_id
       WHERE c.id IN (SELECT value FROM json_each(?))`,
      JSON.stringify([...cards]),
    ).map((c) => [c.id, { id: c.id, name: c.name, number: c.number, set: c.set_code, image: c.image }]),
  );
  const albumName = new Map(
    all('SELECT id,name FROM albums WHERE user_id=? AND id IN (SELECT value FROM json_each(?))', u, JSON.stringify([...albums])).map((r) => [r.id, r.name]),
  );
  const album = (id) => {
    if (id == null) return null;
    if (!albumName.has(id))
      albumName.set(id, parse(one("SELECT old j FROM journal_rows WHERE tbl='albums' AND k_old=? AND old IS NOT NULL ORDER BY seq DESC LIMIT 1", JSON.stringify([id]))?.j)?.name || null);
    return albumName.get(id);
  };
  const productName = new Map(
    all('SELECT id,name FROM products WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify([...products])).map((r) => [r.id, r.name]),
  );
  let jp = null;
  const jpInfo = (id) => {
    if (!jp)
      try {
        jp = jpCatalog().byId || new Map();
      } catch {
        jp = new Map(); // the Japanese catalogue is optional; the card id is shown instead
      }
    const c = jp.get(id);
    return { id, name: c?.name || id, number: c?.number || '', set: c?.set || '', image: c?.image || null, jp: true };
  };
  const print = (id) => ({ pid: id, ...(printInfo.get(id) || { id: null, name: id, variant: '' }) });

  return per.map(({ a, entries }) => {
    const items = [];
    const holds = entries.filter((x) => x.tbl === 'holdings');
    const qtyKeys = new Set();
    // Holdings: net quantity per printing and binder; an equal loss and gain is a move.
    const byPrint = new Map();
    for (const { before, after } of holds) {
      const r = after || before,
        d = (after?.qty || 0) - (before?.qty || 0);
      if (!d) continue;
      qtyKeys.add(r.printing_id + ' ' + r.album_id);
      if (!byPrint.has(r.printing_id)) byPrint.set(r.printing_id, []);
      byPrint.get(r.printing_id).push({ album: r.album_id, before: before?.qty || 0, after: after?.qty || 0, d });
    }
    for (const [pid, list] of byPrint) {
      const out = list.filter((x) => x.d < 0),
        into = list.filter((x) => x.d > 0);
      if (out.length === 1 && into.length === 1 && out[0].d === -into[0].d) {
        items.push({ t: 'move', card: print(pid), n: into[0].d, from: album(out[0].album), to: album(into[0].album) });
        continue;
      }
      for (const x of list) items.push({ t: 'qty', card: print(pid), album: album(x.album), before: x.before, after: x.after });
    }
    for (const { tbl, before, after } of entries) {
      const r = after || before;
      if (tbl === 'copies') {
        const key = r.printing_id + ' ' + r.album_id;
        if (!before) {
          const q = items.find((i) => i.t === 'qty' && i.card.pid === r.printing_id && i.after > i.before);
          if (q) q.details = true;
          else if (!after.removed) items.push({ t: 'copy', op: 'details', card: print(r.printing_id) });
        } else if (!after) items.push({ t: 'copy', op: 'forget', card: print(r.printing_id) });
        else if (!before.removed && after.removed) {
          if (!qtyKeys.has(key)) items.push({ t: 'copy', op: 'removed', card: print(r.printing_id) });
        } else if (before.removed && !after.removed) {
          if (!qtyKeys.has(key)) items.push({ t: 'copy', op: 'restored', card: print(r.printing_id) });
        } else {
          const changes = [];
          for (const f of FIELDS) {
            const was = f === 'price' ? priceOf(before) : before[f],
              is = f === 'price' ? priceOf(after) : after[f];
            if (JSON.stringify(was) === JSON.stringify(is)) continue;
            changes.push(f === 'album_id' ? ['album', album(was), album(is)] : [f, was, is]);
          }
          if (changes.length) items.push({ t: 'copy', op: 'edit', card: print(r.printing_id), changes });
        }
      } else if (tbl === 'copy_photos')
        items.push({ t: 'photo', op: !before ? 'add' : !after ? 'remove' : 'replace', card: print(copyPrint.get(r.copy_id)) });
      else if (tbl === 'notes')
        items.push({ t: 'note', card: cardInfo.get(r.card_id) || { id: r.card_id, name: r.card_id }, before: before?.note || '', after: after?.note || '' });
      else if (tbl === 'grades')
        items.push({
          t: 'grade',
          op: !before ? 'add' : !after ? 'remove' : 'edit',
          card: print(r.printing_id),
          company: r.company,
          grade: r.grade,
          certificate: r.certificate,
          was: before && after ? { company: before.company, grade: before.grade, certificate: before.certificate } : null,
        });
      else if (tbl === 'albums')
        items.push(!before ? { t: 'album', op: 'add', name: after.name } : !after ? { t: 'album', op: 'remove', name: before.name } : { t: 'album', op: 'rename', before: before.name, after: after.name });
      else if (tbl === 'sealed_items')
        items.push({
          t: 'sealed',
          name: productName.get(r.product_id) || r.product_id,
          before: before ? { qty: before.qty, opened: before.opened } : null,
          after: after ? { qty: after.qty, opened: after.opened } : null,
        });
      else if (tbl === 'jp_holdings')
        items.push({ t: 'jp', card: jpInfo(r.card_id), variant: r.variant, before: before?.qty || 0, after: after?.qty || 0 });
      else if (tbl === 'goals')
        items.push(!before ? { t: 'goal', op: 'add', name: after.name } : !after ? { t: 'goal', op: 'remove', name: before.name } : { t: 'goal', op: 'edit', name: after.name });
      else if (tbl === 'spaces')
        items.push({ t: 'space', op: !before ? 'add' : !after ? 'remove' : 'edit', name: (after || before).name });
      else if (tbl === 'items')
        items.push({ t: 'item', op: !before ? 'add' : !after || (after.removed && !before.removed) ? 'remove' : 'edit', name: (after || before).title });
      else if (tbl === 'wish_items') items.push({ t: 'wish', op: !before ? 'add' : !after ? 'remove' : 'edit', card: print(r.printing_id) });
      else if (tbl === 'listings')
        items.push({ t: 'listing', kind: r.kind, card: print(r.printing_id), before: before?.qty || 0, after: after?.qty || 0, sleeved: after?.sleeved || 0, sealed: after?.sealed || 0 });
    }
    const assigned = entries.filter((x) => x.tbl === 'external_allocations' && !x.before).length;
    if (assigned && !items.length) items.push({ t: 'assign', n: assigned });
    const shown = items.slice(0, 6);
    const undo = a.undone_by ? one('SELECT at,user_id FROM journal_actions WHERE id=?', a.undone_by) : null;
    const why = refusal(a, u);
    return {
      id: a.id,
      at: a.at,
      kind: a.kind,
      items: shown,
      more: items.length - shown.length,
      total: items.length,
      undone: !!a.undone_by,
      undoneAt: undo?.at || null,
      can: why ? null : a.undone_by ? (undo?.user_id === u ? 'redo' : null) : 'undo',
      why,
    };
  });
}

/** History page: newest first, 30 per page; optional filter to one card. */
export function journalList(u, q) {
  const before = q.before ? int(Number(q.before), 1, Number.MAX_SAFE_INTEGER) : Number.MAX_SAFE_INTEGER;
  const card = q.card ? str(q.card, 200) : '';
  const limit = 30;
  const byCard = card
    ? `AND (coalesce(json_extract(r.new,'$.printing_id'),json_extract(r.old,'$.printing_id')) IN (SELECT id FROM printings WHERE card_id=?)
         OR (r.tbl='notes' AND coalesce(json_extract(r.new,'$.card_id'),json_extract(r.old,'$.card_id'))=?))`
    : '';
  const rows = all(
    `SELECT a.* FROM journal_actions a
     WHERE a.id<? AND a.kind NOT IN (?,?)
       AND EXISTS(SELECT 1 FROM journal_rows r WHERE r.action_id=a.id AND r.owner=? ${byCard})
     ORDER BY a.id DESC LIMIT ?`,
    before,
    UNDO,
    REDO,
    u,
    ...(card ? [card, card] : []),
    limit + 1,
  );
  return { items: describeAll(u, rows.slice(0, limit)), more: rows.length > limit ? rows[limit - 1].id : null };
}

/** /api/journal* for a signed-in collector. */
export function journalApi(u, post, path, q, b) {
  if (!installed) fail('not_found', 404);
  if (!post && path === '') return journalList(u, q);
  if (post && path === '/undo') return b.last ? undoLast(u) : undoChange(u, { id: b.id, cascade: !!b.cascade });
  if (post && path === '/redo') return undoChange(u, { id: b.id, cascade: !!b.cascade, redo: true });
  fail('not_found', 404);
}
