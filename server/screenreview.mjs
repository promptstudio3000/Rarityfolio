// Screenreview: an admin-only browser of the latest screenshots of the app (desktop, tablet, phone
// web and the iOS app), with comments per screenshot that later threads fix and mark as done.
// See docs/screenreview.md.
//
// Everything lives outside the database, in RARITYFOLIO_SCREENREVIEW_DIR (default: a "screenreview"
// folder next to the database, /var/lib/rarityfolio/screenreview on the server):
//   runs/<run>/manifest.json          { id, source, label, commit, base, created, shots: [...] }
//   runs/<run>/<device>/<file>.jpg    the pictures
//   comments.json                     [{ id, key, run, file, text, status, author, created, ... }]
//
// Access: a signed-in admin (the page and everything below it), or the header
// "Authorization: Bearer <RARITYFOLIO_SCREENREVIEW_TOKEN>" for the capture scripts and for
// threads that read the export and mark comments as fixed. Without the token set, only admins.
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { databaseFile, root } from './db.mjs';
import { current, profile } from './auth.mjs';
import { env } from './env.mjs';

export const dir = () => resolve(env('SCREENREVIEW_DIR') || join(dirname(databaseFile), 'screenreview'));
const uiDir = join(root, 'screenreview');
const RUN = /^[A-Za-z0-9][\w-]{0,63}$/;
const PART = /^[a-z0-9][a-z0-9-]{0,31}$/;
const FILE = /^[\w][\w.-]{0,119}\.(jpg|png)$/;
export const DEVICES = ['desktop', 'tablet', 'mobile', 'ios-phone', 'ios-tablet'];
export const STATUSES = ['open', 'fixed', 'wontfix'];
const MAX_IMAGE = 15 * 1024 * 1024;

class Fail extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
const fail = (message, status) => {
  throw new Fail(message, status);
};

/* ---------------- access ---------------- */

function tokenOk(req) {
  const want = env('SCREENREVIEW_TOKEN') || '';
  const m = /^Bearer\s+(\S+)$/.exec(req.headers.authorization || '');
  if (want.length < 24 || !m) return false;
  const a = Buffer.from(m[1]),
    b = Buffer.from(want);
  return a.length === b.length && timingSafeEqual(a, b);
}
/** Who is asking: { admin: handle } | { token: true } | null. */
export function who(req) {
  if (tokenOk(req)) return { token: true, name: 'token' };
  const user = current(req);
  if (user && profile(user).admin) return { admin: true, name: user.handle || 'admin' };
  return null;
}

/* ---------------- storage ---------------- */

const runsDir = () => join(dir(), 'runs');
const commentsFile = () => join(dir(), 'comments.json');
function writeJson(file, value) {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = file + '.' + randomBytes(4).toString('hex') + '.tmp';
  writeFileSync(tmp, JSON.stringify(value, null, 1));
  renameSync(tmp, file);
}
const readJson = (file, fallback) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
};
const runDir = (id) => {
  if (!RUN.test(id)) fail('bad_run');
  return join(runsDir(), id);
};
export const manifest = (id) => readJson(join(runDir(id), 'manifest.json'), null);

/** The stable identity of a screenshot across runs: comments hang on it. */
export const shotKey = (s) => [s.collection, s.screen, s.device, s.theme].join('/');

function cleanShot(s, run) {
  const str = (v, n) => (v == null ? '' : String(v).slice(0, n));
  const shot = {
    collection: str(s.collection, 32),
    collectionName: str(s.collectionName || s.collection, 60),
    screen: str(s.screen, 32),
    title: str(s.title || s.screen, 120),
    group: str(s.group, 60),
    route: str(s.route, 300),
    sp: /^sp=[\w-]{1,40}$/.test(s.sp || '') ? s.sp : '',
    device: str(s.device, 32),
    theme: s.theme === 'dark' ? 'dark' : 'light',
    file: str(s.file, 160),
    width: Number(s.width) || null,
    height: Number(s.height) || null,
    order: Number(s.order) || 0,
    capturedAt: str(s.capturedAt, 40) || new Date().toISOString(),
    failed: s.failed ? str(s.failed, 300) : undefined,
    facts: s.facts && typeof s.facts === 'object' ? safeFacts(s.facts) : undefined,
  };
  if (!PART.test(shot.collection) || !PART.test(shot.screen) || !DEVICES.includes(shot.device)) fail('bad_shot');
  const [device, name] = shot.file.split('/');
  if (device !== shot.device || !FILE.test(name || '')) fail('bad_shot_file');
  shot.run = run;
  shot.key = shotKey(shot);
  return shot;
}
/** facts are free-form layout findings; keep them only when they survive the size cut as JSON. */
function safeFacts(facts) {
  try {
    const text = JSON.stringify(facts);
    return text.length <= 4000 ? JSON.parse(text) : { truncated: true };
  } catch {
    return undefined;
  }
}

export function listRuns() {
  if (!existsSync(runsDir())) return [];
  return readdirSync(runsDir())
    .filter((id) => RUN.test(id))
    .map((id) => manifest(id))
    .filter(Boolean)
    .map(({ shots = [], ...m }) => ({ ...m, count: shots.length, devices: [...new Set(shots.map((s) => s.device))] }))
    .sort((a, b) => String(b.created).localeCompare(String(a.created)) || b.id.localeCompare(a.id));
}

/** Shots of one run, or with run "latest" the newest picture of every key from all runs. */
export function shots(run = 'latest') {
  if (run !== 'latest') return manifest(run)?.shots || fail('not_found', 404);
  const best = new Map();
  for (const r of listRuns().reverse()) {
    for (const s of manifest(r.id)?.shots || []) {
      const earlier = best.get(s.key);
      const lastSuccess = s.failed ? earlier?.lastSuccess || null : {run:r.id,file:s.file,created:r.created};
      best.set(s.key,{...s,lastSuccess});
    }
  }
  return [...best.values()];
}

export function createRun(b, by) {
  const id = String(b.id || new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-') + '-' + (b.source || 'web'));
  const path = runDir(id);
  const existing = manifest(id);
  const m = existing || {
    id,
    source: ['web', 'ios'].includes(b.source) ? b.source : 'web',
    label: String(b.label || '').slice(0, 120),
    commit: String(b.commit || '').slice(0, 40),
    base: String(b.base || '').slice(0, 200),
    created: new Date().toISOString(),
    by: by.name,
    shots: [],
  };
  mkdirSync(path, { recursive: true });
  writeJson(join(path, 'manifest.json'), m);
  return { id, created: m.created };
}

/** Adds or replaces shots of a run (same key = same shot, the later wins). */
export function addShots(id, list) {
  const m = manifest(id) || fail('not_found', 404);
  if (!Array.isArray(list) || list.length > 2000) fail('bad_shots');
  const byKey = new Map(m.shots.map((s) => [s.key, s]));
  for (const raw of list) {
    const s = cleanShot(raw, id);
    if (!s.failed && !existsSync(join(runDir(id), s.file))) fail('missing_file:' + s.file);
    byKey.set(s.key, s);
  }
  m.shots = [...byKey.values()];
  m.updated = new Date().toISOString();
  writeJson(join(runDir(id), 'manifest.json'), m);
  return { id, count: m.shots.length };
}

export async function saveImage(req, id, device, name) {
  if (!manifest(id)) fail('not_found', 404);
  if (!DEVICES.includes(device) || !FILE.test(name)) fail('bad_file');
  const type = req.headers['content-type'] || '';
  if (!/^image\/(jpeg|png)$/.test(type)) fail('image_required', 415);
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_IMAGE) fail('too_large', 413);
    chunks.push(chunk);
  }
  const buf = Buffer.concat(chunks);
  const jpeg = buf[0] === 0xff && buf[1] === 0xd8;
  const png = buf.subarray(0, 4).toString('hex') === '89504e47';
  if (!(jpeg || png)) fail('not_an_image');
  const file = join(runDir(id), device, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, buf);
  return { ok: true, bytes: size };
}

export function deleteRun(id) {
  const path = runDir(id);
  if (!existsSync(path)) fail('not_found', 404);
  rmSync(path, { recursive: true, force: true });
  return { ok: true };
}

/* ---------------- comments ---------------- */

export const comments = () => readJson(commentsFile(), []);

export function addComment(b, by) {
  const text = String(b.text || '').trim().slice(0, 4000);
  if (!text) fail('text_required');
  const key = String(b.key || '');
  if (!/^[a-z0-9-]+\/[a-z0-9-]+\/[a-z0-9-]+\/(light|dark)$/.test(key)) fail('bad_key');
  const run = String(b.run || '');
  const shot = run && RUN.test(run) ? manifest(run)?.shots.find((s) => s.key === key) : null;
  const list = comments();
  const c = {
    id: 'c' + Date.now().toString(36) + randomBytes(3).toString('hex'),
    key,
    run: shot ? run : null,
    file: shot ? shot.file : null,
    route: shot?.route || String(b.route || '').slice(0, 300) || null,
    title: shot?.title || null,
    collectionName: shot?.collectionName || null,
    text,
    status: 'open',
    author: (by.token && String(b.author || '').slice(0, 40)) || by.name,
    created: new Date().toISOString(),
  };
  list.push(c);
  writeJson(commentsFile(), list);
  return c;
}

export function updateComment(id, b, by) {
  const list = comments();
  const c = list.find((x) => x.id === id) || fail('not_found', 404);
  if (b.text != null) {
    const text = String(b.text).trim().slice(0, 4000);
    if (!text) fail('text_required');
    c.text = text;
  }
  if (b.status != null) {
    if (!STATUSES.includes(b.status)) fail('bad_status');
    if (b.status !== c.status) {
      c.status = b.status;
      c.resolvedAt = b.status === 'open' ? undefined : new Date().toISOString();
      c.resolvedBy = b.status === 'open' ? undefined : (by.token && String(b.author || '').slice(0, 40)) || by.name;
    }
  }
  if (b.note != null) c.note = String(b.note).trim().slice(0, 2000) || undefined;
  c.updated = new Date().toISOString();
  writeJson(commentsFile(), list);
  return c;
}

export function deleteComment(id) {
  const list = comments();
  const next = list.filter((x) => x.id !== id);
  if (next.length === list.length) fail('not_found', 404);
  writeJson(commentsFile(), next);
  return { ok: true };
}

/** Comments for threads to act on: Markdown (default) or JSON, open ones unless status=all. */
export function exportComments(q, origin) {
  const status = q.status || 'open';
  const list = comments()
    .filter((c) => status === 'all' || c.status === status)
    .filter((c) => !q.collection || c.key.startsWith(q.collection + '/'))
    .sort((a, b) => a.key.localeCompare(b.key) || a.created.localeCompare(b.created));
  const withLinks = list.map((c) => {
    const [collection, screen, device, theme] = c.key.split('/');
    return {
      ...c,
      collection,
      screen,
      device,
      theme,
      image: c.run && c.file ? origin + '/screenreview/img/' + c.run + '/' + c.file : null,
      link: origin + '/screenreview#shot=' + encodeURIComponent(c.key),
    };
  });
  if (q.format === 'json') return { json: { generated: new Date().toISOString(), status, count: list.length, comments: withLinks } };
  const lines = [
    '# Screenreview: komentáře (' + (status === 'all' ? 'všechny' : status) + ', ' + list.length + ')',
    '',
    'Vygenerováno ' + new Date().toISOString() + '. Po opravě označ komentář: ' +
      '`POST ' + origin + '/screenreview/api/comments/<id>` s `{"status":"fixed","note":"PR #…"}` (Authorization: Bearer token).',
    '',
  ];
  let group = '';
  for (const c of withLinks) {
    const head = (c.collectionName || c.collection) + ' · ' + (c.title || c.screen);
    if (head !== group) {
      lines.push('## ' + head, '');
      group = head;
    }
    lines.push(
      '- **' + c.id + '** [' + c.status + '] ' + c.device + ', ' + (c.theme === 'dark' ? 'tmavý' : 'světlý') +
        (c.route ? ', route `' + c.route + '`' : '') + ' (' + c.author + ', ' + c.created.slice(0, 10) + ')',
      '  ' + c.text.replace(/\n/g, '\n  '),
      ...(c.note ? ['  _Poznámka: ' + c.note.replace(/\n/g, ' ') + '_'] : []),
      ...(c.image ? ['  Snímek: ' + c.image] : []),
      '',
    );
  }
  return { markdown: lines.join('\n') };
}

/* ---------------- HTTP ---------------- */

function sendJson(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' });
  res.end(JSON.stringify(value));
}
async function jsonBody(req) {
  if (!(req.headers['content-type'] || '').startsWith('application/json')) fail('json_required', 415);
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 5 * 1024 * 1024) fail('too_large', 413);
    chunks.push(chunk);
  }
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString() || '{}');
    if (!v || typeof v !== 'object' || Array.isArray(v)) fail('invalid_json');
    return v;
  } catch (e) {
    if (e instanceof Fail) throw e;
    fail('invalid_json');
  }
}
const originOf = (req) => (env('HTTPS') === '1' ? 'https://' : 'http://') + (req.headers.host || 'localhost');

const LOCKED =
  '<!doctype html><html lang="cs"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<meta name="robots" content="noindex"><title>Screenreview</title><style>body{font:16px system-ui;margin:0;display:grid;place-items:center;min-height:100vh;background:#0c0a16;color:#eee}a{color:#b9a4ff}</style></head>' +
  '<body><p>Screenreview je jen pro správce. <a href="/#login">Přihlásit se</a> a pak se vrátit na <a href="/screenreview">/screenreview</a>.</p></body></html>';

/** Handles /screenreview and everything under it. Returns false for other paths. */
export async function screenreview(req, res, uri) {
  const p = uri.pathname;
  if (p !== '/screenreview' && !p.startsWith('/screenreview/')) return false;
  try {
    const rest = p.slice('/screenreview'.length).replace(/^\/+/, '');
    const get = req.method === 'GET' || req.method === 'HEAD';
    // The viewer's code and style hold nothing secret.
    if (get && (rest === 'app.js' || rest === 'app.css')) {
      const file = join(uiDir, rest);
      res.writeHead(200, { 'Content-Type': rest.endsWith('.js') ? 'text/javascript' : 'text/css', 'Cache-Control': 'no-cache' });
      if (req.method === 'HEAD') res.end();
      else createReadStream(file).pipe(res);
      return true;
    }
    const by = who(req);
    if (rest === '' && get) {
      res.writeHead(by ? 200 : 403, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' });
      res.end(req.method === 'HEAD' ? undefined : by ? readFileSync(join(uiDir, 'index.html')) : LOCKED);
      return true;
    }
    if (!by) fail('forbidden', 403);
    // A browser POST must come from this site (the same rule as /api/).
    if (!get && !by.token && req.headers.origin) {
      let host = null;
      try {
        host = new URL(req.headers.origin).host;
      } catch {}
      if (host !== req.headers.host) fail('origin', 403);
    }
    let m;
    if (get && (m = /^img\/([\w-]+)\/([a-z0-9-]+)\/([\w.-]+)$/.exec(rest))) {
      const [, run, device, name] = m;
      if (!RUN.test(run) || !DEVICES.includes(device) || !FILE.test(name)) fail('not_found', 404);
      const file = join(runDir(run), device, name);
      if (!existsSync(file)) fail('not_found', 404);
      res.writeHead(200, {
        'Content-Type': name.endsWith('.png') ? 'image/png' : 'image/jpeg',
        'Content-Length': statSync(file).size,
        'Cache-Control': 'private, max-age=604800, immutable',
        'X-Robots-Tag': 'noindex',
      });
      if (req.method === 'HEAD') res.end();
      else createReadStream(file).pipe(res);
      return true;
    }
    const q = Object.fromEntries(uri.searchParams);
    if (!rest.startsWith('api/')) fail('not_found', 404);
    const api = rest.slice(4);
    if (get && api === 'export') {
      const out = exportComments(q, originOf(req));
      if (out.json) sendJson(res, 200, out.json);
      else {
        res.writeHead(200, { 'Content-Type': 'text/markdown; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' });
        res.end(out.markdown);
      }
      return true;
    }
    let out;
    if (get && api === 'me') out = { name: by.name, token: !!by.token };
    else if (get && api === 'runs') out = { runs: listRuns() };
    else if (get && api === 'shots') out = { run: q.run || 'latest', shots: shots(q.run || 'latest') };
    else if (get && api === 'comments') out = { comments: comments() };
    else if (req.method === 'POST' && api === 'runs') out = createRun(await jsonBody(req), by);
    else if (req.method === 'POST' && (m = /^runs\/([\w-]+)\/shots$/.exec(api))) out = addShots(m[1], (await jsonBody(req)).shots);
    else if (req.method === 'POST' && (m = /^runs\/([\w-]+)\/delete$/.exec(api))) out = deleteRun(m[1]);
    else if (req.method === 'PUT' && (m = /^runs\/([\w-]+)\/files\/([a-z0-9-]+)\/([\w.-]+)$/.exec(api))) out = await saveImage(req, m[1], m[2], m[3]);
    else if (req.method === 'POST' && api === 'comments') out = addComment(await jsonBody(req), by);
    else if (req.method === 'POST' && (m = /^comments\/(c[a-z0-9]+)\/delete$/.exec(api))) out = deleteComment(m[1]);
    else if (req.method === 'POST' && (m = /^comments\/(c[a-z0-9]+)$/.exec(api))) out = updateComment(m[1], await jsonBody(req), by);
    else fail('not_found', 404);
    sendJson(res, 200, out);
  } catch (e) {
    if (!e.status) {
      console.error('screenreview', e);
      if (!res.headersSent) sendJson(res, 500, { error: 'internal' });
    } else if (!res.headersSent) sendJson(res, e.status, { error: e.message });
  }
  return true;
}
