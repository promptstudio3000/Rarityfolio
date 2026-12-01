// Výloha (showcase, expansion plan phase 3): an own collection shared through a secret link
// (/s/<token>). The owner picks what it shows: the template fields to include (never private
// ones), the estimates and the photos. Common descriptive columns (title, quantity, years,
// country, condition, face value) are always shown; what the owner paid, when and where from,
// where an item is kept, notes, tags, albums and document photos never are. Only owned items.
// Revoking deletes the link; a new one gets a new token. Tables come from migration 33.
// It shows the items the owner picked (space_showcase_items) or, with scope 'all', every owned
// item (K06, migration 36).
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { one, all, run, str, int, fail, root } from './db.mjs';
import { register } from './v2/routes.mjs';
import { ownSpace, fieldsOf } from './collections.mjs';
import { pathOf } from './collections-media.mjs';
import { suspended, blockedEither } from './v2/safety.mjs';

const MAX = Number.MAX_SAFE_INTEGER;
const PAGE = 60;
/** Photo roles a showcase may show: a document (receipt, certificate) can carry personal data. */
const PUBLIC_ROLES = ['front', 'back', 'detail'];
const TOKEN = /^[A-Za-z0-9_-]{16,32}$/;
const newToken = () => randomBytes(15).toString('base64url');
const fieldKeys = (v) => (Array.isArray(v) ? v : typeof v === 'string' && v ? v.split(',') : []).map((k) => str(String(k), 40));
const flag = (v) => (v === true || v === 1 || v === '1' || v === 'on' || v === 'true' ? 1 : 0);

/** The fields a showcase may name: the template's, not private, not retired. */
const publicFields = (spaceId) => fieldsOf(spaceId).filter((f) => !f.private);

function settings(row, spaceId) {
  const offered = publicFields(spaceId);
  const picked = row ? JSON.parse(row.fields).filter((k) => offered.some((f) => f.key === k)) : offered.map((f) => f.key);
  return {
    on: !!row,
    token: row?.token || null,
    path: row ? '/s/' + row.token : null,
    intro: row?.intro || '',
    show_value: !!row?.show_value,
    show_photos: row ? !!row.show_photos : true,
    scope: row?.scope || 'picked',
    picked: one(`SELECT count(*) n FROM space_showcase_items k JOIN items i ON i.id=k.item_id WHERE k.space_id=? AND ${OWNED}`, spaceId, spaceId, row?.user_id ?? ownerOf(spaceId)).n,
    views: row?.views || 0,
    fields: picked,
    offered: offered.map((f) => ({ key: f.key, label: f.label, ...(f.i18n ? { i18n: f.i18n } : {}) })),
  };
}

const ownerOf = (spaceId) => one('SELECT user_id FROM spaces WHERE id=?', spaceId)?.user_id ?? 0;
/** 'all' or 'picked'; null (keep what it is) when the request leaves it out. */
const scopeOf = (v) => (v == null || v === '' ? null : v === 'all' ? 'all' : 'picked');

/** GET collection/showcase?sp= → the owner's settings (off when there is no link). */
export function showcaseSettings(u, sp) {
  const s = ownSpace(u, sp);
  return settings(one('SELECT * FROM space_showcases WHERE space_id=?', s.id), s.id);
}

/** POST collection/showcase {sp, intro, fields[], show_value, show_photos, scope} → publishes or updates. */
export function saveShowcase(u, b) {
  const s = ownSpace(u, b.sp);
  if (suspended(u)) fail('account_suspended', 403);
  const offered = new Set(publicFields(s.id).map((f) => f.key));
  const fields = [...new Set(fieldKeys(b.fields))].filter((k) => offered.has(k));
  const intro = b.intro == null || String(b.intro).trim() === '' ? null : str(String(b.intro).trim(), 500);
  const was = one('SELECT token FROM space_showcases WHERE space_id=?', s.id);
  if (was)
    run(
      'UPDATE space_showcases SET intro=?,fields=?,show_value=?,show_photos=?,scope=coalesce(?,scope),updated=CURRENT_TIMESTAMP WHERE space_id=?',
      intro, JSON.stringify(fields), flag(b.show_value), flag(b.show_photos), scopeOf(b.scope), s.id,
    );
  else
    run(
      'INSERT INTO space_showcases(space_id,user_id,token,intro,fields,show_value,show_photos,scope) VALUES(?,?,?,?,?,?,?,?)',
      s.id, u, newToken(), intro, JSON.stringify(fields), flag(b.show_value), flag(b.show_photos), scopeOf(b.scope) || 'picked',
    );
  return showcaseSettings(u, s.id);
}

/** The owner's own item and its collection, or 404. */
function ownedItem(u, id) {
  const i = one('SELECT id,space_id,user_id,state,removed FROM items WHERE id=?', int(Number(id), 1, MAX));
  if (!i || i.user_id !== u || i.removed) fail('not_found', 404);
  ownSpace(u, i.space_id);
  return i;
}
/** GET collection/showcase/item?id= → whether the item is picked for the showcase and how the showcase is set. */
export function showcaseItemState(u, id) {
  const i = ownedItem(u, id);
  const row = one('SELECT scope FROM space_showcases WHERE space_id=?', i.space_id);
  return {
    on: !!row,
    scope: row?.scope || 'picked',
    picked: !!one('SELECT 1 x FROM space_showcase_items WHERE space_id=? AND item_id=?', i.space_id, i.id),
    owned: i.state === 'owned',
  };
}
/** POST collection/showcase/item {id, on} → picks the item for the showcase or takes it out. */
export function pickShowcaseItem(u, b) {
  const i = ownedItem(u, b.id);
  if (flag(b.on)) run('INSERT OR IGNORE INTO space_showcase_items(space_id,item_id) VALUES(?,?)', i.space_id, i.id);
  else run('DELETE FROM space_showcase_items WHERE space_id=? AND item_id=?', i.space_id, i.id);
  return showcaseItemState(u, i.id);
}

/** POST collection/showcase/revoke {sp} → the link stops working at once. */
export function revokeShowcase(u, b) {
  const s = ownSpace(u, b.sp);
  run('DELETE FROM space_showcases WHERE space_id=?', s.id);
  return showcaseSettings(u, s.id);
}

/** The showcase behind a token, or 404: unknown, revoked, archived, owner suspended or blocked either way. */
function byToken(token, viewer = 0) {
  if (!TOKEN.test(String(token || ''))) fail('not_found', 404);
  const row = one(
    `SELECT c.*,s.name,s.kind,s.palette,s.mark,s.noun,s.preset FROM space_showcases c JOIN spaces s ON s.id=c.space_id
     WHERE c.token=? AND s.archived IS NULL`,
    token,
  );
  if (!row || suspended(row.user_id) || (viewer && viewer !== row.user_id && blockedEither(viewer, row.user_id))) fail('not_found', 404);
  return row;
}
const shownFields = (row) => {
  const picked = new Set(JSON.parse(row.fields));
  return publicFields(row.space_id).filter((f) => picked.has(f.key));
};
function publicItem(row, fields, i) {
  const own = JSON.parse(i.fields || '{}');
  const out = {
    id: i.id, title: i.title, qty: i.qty, year_from: i.year_from, year_to: i.year_to, country: i.country,
    condition: i.condition, face_value: i.face_value, face_unit: i.face_unit,
    fields: Object.fromEntries(fields.filter((f) => own[f.key] != null && own[f.key] !== '').map((f) => [f.key, own[f.key]])),
  };
  if (row.show_value && i.est_amount != null) Object.assign(out, { est_amount: i.est_amount, est_currency: i.est_currency });
  if (row.show_photos && i.photo) out.photo = i.photo;
  return out;
}
const COLS = `i.id,i.title,i.qty,i.year_from,i.year_to,i.country,i.condition,i.face_value,i.face_unit,i.est_amount,i.est_currency,i.fields,
  (SELECT id FROM item_photos p WHERE p.item_id=i.id AND p.role IN ('front','back','detail') ORDER BY p.position,p.id LIMIT 1) photo`;
const OWNED = "i.space_id=? AND i.user_id=? AND i.state='owned' AND i.removed IS NULL";
/** What a visitor sees: the owned items, only the picked ones unless the scope is 'all'. Args: space, space, user. */
const SHOWN = `${OWNED} AND (? = 'all' OR i.id IN (SELECT item_id FROM space_showcase_items k WHERE k.space_id=?))`;
const shownArgs = (row) => [row.space_id, row.user_id, row.scope || 'picked', row.space_id];

/** What every showcase answer carries: the collection, whose it is (to the owner only), what it shows. */
const head = (row, fields, viewer) => ({
  collection: { name: row.name, kind: row.kind, palette: row.palette, mark: row.mark, noun: row.noun ? JSON.parse(row.noun) : null, preset: row.preset },
  mine: !!viewer && viewer === row.user_id,
  show_value: !!row.show_value,
  show_photos: !!row.show_photos,
  fields: fields.map((f) => ({ key: f.key, label: f.label, type: f.type, unit: f.unit, options: f.options, ...(f.i18n ? { i18n: f.i18n } : {}) })),
});

/** GET showcase?t=&q=&page= → the public page: collection, the owner's intro, items. */
export function showcase(q, viewer = 0) {
  const row = byToken(q.t, viewer);
  const fields = shownFields(row);
  const where = [SHOWN];
  const args = shownArgs(row);
  if (q.q) {
    where.push("i.title LIKE ? ESCAPE '\\'");
    args.push('%' + String(q.q).slice(0, 80).replace(/[\\%_]/g, (c) => '\\' + c) + '%');
  }
  const page = Math.max(1, Math.min(10000, Number(q.page) || 1));
  const total = one(`SELECT count(*) n FROM items i WHERE ${where.join(' AND ')}`, ...args).n;
  const stats = one(`SELECT count(*) n, coalesce(sum(qty),0) pieces FROM items i WHERE ${SHOWN}`, ...shownArgs(row));
  const items = all(`SELECT ${COLS} FROM items i WHERE ${where.join(' AND ')} ORDER BY i.title COLLATE NOCASE, i.id LIMIT ? OFFSET ?`, ...args, PAGE, (page - 1) * PAGE);
  // One view per page load of the first page by someone else; the owner sees the count.
  if (page === 1 && !q.q && !q.nocount && viewer !== row.user_id) run('UPDATE space_showcases SET views=views+1 WHERE space_id=?', row.space_id);
  return {
    ...head(row, fields, viewer),
    intro: row.intro || '',
    count: stats.n,
    pieces: stats.pieces,
    items: items.map((i) => publicItem(row, fields, i)),
    total,
    page,
    pages: Math.max(1, Math.ceil(total / PAGE)),
  };
}

/** GET showcase/item?t=&id= → one item with its public photos. */
export function showcaseItem(q, viewer = 0) {
  const row = byToken(q.t, viewer);
  const i = one(`SELECT ${COLS} FROM items i WHERE ${SHOWN} AND i.id=?`, ...shownArgs(row), int(Number(q.id), 1, MAX));
  if (!i) fail('not_found', 404);
  const fields = shownFields(row);
  const out = { ...publicItem(row, fields, i), showcase: head(row, fields, viewer) };
  out.photos = row.show_photos
    ? all(`SELECT id,role FROM item_photos WHERE item_id=? AND role IN ('front','back','detail') ORDER BY position,id`, i.id)
    : [];
  return out;
}

/** The file of a photo the showcase shows, or 404. */
export function showcasePhoto(q, viewer = 0) {
  const row = byToken(q.t, viewer);
  if (!row.show_photos) fail('not_found', 404);
  const p = one(
    `SELECT p.hash,p.mime,p.role FROM item_photos p JOIN items i ON i.id=p.item_id WHERE p.id=? AND ${SHOWN}`,
    int(Number(q.id), 1, MAX),
    ...shownArgs(row),
  );
  if (!p || !PUBLIC_ROLES.includes(p.role)) fail('not_found', 404);
  const small = q.thumb === '1' && existsSync(pathOf(p.hash, p.mime, true));
  const file = pathOf(p.hash, p.mime, small);
  if (!existsSync(file)) fail('not_found', 404);
  return { file, mime: p.mime, hash: p.hash + (small ? '_t' : '') };
}

/** For a report (server/v2/safety.mjs): who owns the showcase and what it said. */
export function showcaseTarget(token) {
  const row = byToken(token);
  return { subject: row.user_id, ref: row.token, snapshot: { title: row.name, note: row.intro || '' } };
}
/** Who a message from the showcase goes to (server/messages.mjs): the owner, unnamed to the visitor. */
export function showcaseOwner(token, viewer) {
  const row = byToken(token, viewer);
  return { owner: row.user_id, space_id: row.space_id, name: row.name };
}
/** Moderation "Remove content": the link stops working. */
export const removeShowcase = (token) => run('DELETE FROM space_showcases WHERE token=?', String(token)).changes > 0;

/** The page /s/<token> serves (main.mjs): the collection's name for the link preview, or null. */
export function showcaseMeta(token) {
  try {
    const row = byToken(token);
    return { name: row.name, intro: row.intro || '', items: one(`SELECT count(*) n FROM items i WHERE ${SHOWN}`, ...shownArgs(row)).n };
  } catch {
    return null;
  }
}

const attr = (v) => String(v || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/**
 * /s/<token>: the app shell with the collection's name for link previews. Never indexed: the link
 * is the only way in. The app then opens #showcase?t=<token> (app.js).
 */
export function showcasePage(pathname) {
  let html = readFileSync(root + 'public/index.html', 'utf8');
  const token = pathname.replace(/^\/s\//, '').replace(/\/$/, '');
  const meta = TOKEN.test(token) ? showcaseMeta(token) : null;
  const robots = '<meta name="robots" content="noindex, nofollow" />';
  if (!meta) return { status: 404, html: html.replace('</head>', '  ' + robots + '\n  </head>') };
  const title = meta.name + ' · Rarityfolio';
  const desc = meta.intro || meta.items + ' · ' + meta.name;
  const tags = [robots, `<meta property="og:title" content="${attr(title)}" />`, `<meta property="og:description" content="${attr(desc)}" />`, '<meta property="og:site_name" content="Rarityfolio" />'];
  html = html
    .replace(/<title>[^<]*<\/title>/, `<title>${attr(title)}</title>`)
    .replace(/<meta\s+name="description"\s+content="[^"]*"\s*\/>/, `<meta name="description" content="${attr(desc)}" />`)
    .replace('</head>', '  ' + tags.join('\n    ') + '\n  </head>');
  return { status: 200, html };
}

register({
  'GET collection/showcase': { auth: 'user', fn: ({ u, q }) => showcaseSettings(u, q.sp) },
  'POST collection/showcase': { auth: 'member', fn: ({ u, b }) => saveShowcase(u, b) },
  'GET collection/showcase/item': { auth: 'user', fn: ({ u, q }) => showcaseItemState(u, q.id) },
  'POST collection/showcase/item': { auth: 'user', fn: ({ u, b }) => pickShowcaseItem(u, b) },
  'POST collection/showcase/revoke': { auth: 'user', fn: ({ u, b }) => revokeShowcase(u, b) },
  'GET showcase': { auth: 'none', fn: ({ u, q }) => showcase(q, u) },
  'GET showcase/item': { auth: 'none', fn: ({ u, q }) => showcaseItem(q, u) },
  'GET showcase/photo': {
    auth: 'none',
    fn: ({ u, q, req, res }) => {
      const { file, mime, hash } = showcasePhoto(q, u);
      const tag = '"' + hash + '"';
      if (req?.headers?.['if-none-match'] === tag) {
        res.writeHead(304, { ETag: tag, 'Cache-Control':'private, no-cache, must-revalidate' });
        return void res.end();
      }
      // Private caching only: revoking the link must stop the photos too.
      res.writeHead(200, { 'Content-Type': mime, 'Content-Length': statSync(file).size, 'Cache-Control': 'private, no-cache, must-revalidate', ETag: tag });
      res.end(readFileSync(file));
    },
  },
});
