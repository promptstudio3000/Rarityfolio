// Items of own collections recorded in Spacesnaiper (its packages/core/app-handoff.ts holds the
// other half of the contract). Rarityfolio asks with
//
//   spacesnaiper-capture://object?client=rarityfolio&title=…&ref=item:12&return=rarityfolio://capture&state=…&challenge=…
//
// and Spacesnaiper answers with rarityfolio://capture?state=…&status=captured&ref=item:12&space=…&revision=…
// `state` ties the answer to one request of one user and is used once; `challenge` is the PKCE S256
// challenge of a verifier kept here, for fetching the light export from Spacesnaiper later.
// Originals stay in Spacesnaiper: a row keeps the request, the ids of the answer and light previews.
//
// Previews: when the answer also carries `code` and `request` (Spacesnaiper completed a server
// handoff for this state and challenge), the server exchanges them with the verifier at
// <SPACESNAIPER_URL>/v1/requests/exchange, gets a one-hour asset grant and downloads only the files
// of the light export (EXPORT below, Spacesnaiper's RARITYFOLIO_EXPORT), checking size and SHA-256.
import { randomBytes, createHash } from 'node:crypto';
import { mkdirSync, writeFileSync, existsSync, statSync, createReadStream } from 'node:fs';
import { dirname, join } from 'node:path';
import { one, all, run, fail, transaction } from './db.mjs';
import { register } from './v2/routes.mjs';
import { ownItem, captureHook } from './collections.mjs';
import { mediaRoot, usedBytes } from './collections-media.mjs';
import { quotaOf } from './plans.mjs';
import { env } from './env.mjs';

export const MODES = ['object', 'video', 'spin'];
export const RETURN_URL = 'rarityfolio://capture';
const ANSWERS = ['captured', 'exported', 'cancelled', 'failed'];
const REMOTE_ID = /^[A-Za-z0-9._:-]{1,100}$/;
const PENDING_DAYS = 7;
const MAX_PER_ITEM = 20;

const b64url = (buf) => buf.toString('base64url');
const MB = 1024 ** 2;
export const service = () => (env('SPACESNAIPER_URL') || 'https://spacesnaiper.promptstudio3000.com').replace(/\/+$/, '');
export const clientId = () => env('SPACESNAIPER_CLIENT') || 'rarityfolio';

/**
 * The light export, by asset name in the Spacesnaiper space: role, Spacesnaiper asset kind, allowed
 * types and the size limit of one file. Everything else in the space stays in Spacesnaiper.
 */
export const EXPORT = [
  { role: 'poster', kind: 'photo', name: /^rarityfolio-poster\.(webp|jpe?g)$/, mimes: ['image/webp', 'image/jpeg'], max: 3 * MB },
  { role: 'video', kind: 'video', name: /^rarityfolio-video\.mp4$/, mimes: ['video/mp4'], max: 60 * MB },
  { role: 'frame', kind: 'photo', name: /^rarityfolio-spin-(\d{3})\.(webp|jpe?g)$/, mimes: ['image/webp', 'image/jpeg'], max: 1 * MB },
  { role: 'splat', kind: 'splat', name: /^rarityfolio-object\.(spz|splat|ply)$/, mimes: ['application/octet-stream', 'model/x-spz', 'model/x-splat', 'application/x-ply'], max: 30 * MB },
  { role: 'mesh', kind: 'mesh', name: /^rarityfolio-object\.glb$/, mimes: ['model/gltf-binary', 'application/octet-stream'], max: 30 * MB },
];
const MAX_FRAMES = 72;
const MAX_TOTAL = 150 * MB;
const EXT = { 'image/webp': 'webp', 'image/jpeg': 'jpg', 'video/mp4': 'mp4', 'model/gltf-binary': 'glb' };
export const captureExt = (role, mime) =>
  EXT[mime] || (role === 'mesh' ? 'glb' : role === 'splat' ? 'splat' : 'bin');
const fileExt = captureExt;
class PreviewError extends Error {}
export const capturePath = (hash, ext) => join(mediaRoot(), 'captures', hash.slice(0, 2), hash + '.' + ext);

export function capturesOf(itemId) {
  const list = all(
    'SELECT id,mode,status,remote_space,remote_revision,error,preview,preview_error,created,updated FROM item_captures WHERE item_id=? ORDER BY created DESC,id DESC',
    itemId,
  );
  for (const c of list)
    c.files = all('SELECT id,role,position,mime,bytes FROM item_capture_files WHERE capture_id=? ORDER BY role,position,id', c.id);
  return list;
}
captureHook.list = capturesOf;
/** Where answered records go for their previews; tests swap it for a stub. */
const pendingPreviews = new Set();
let drain;
export const previewQueue = { run(id) {
  pendingPreviews.add(id);
  if (!drain) drain = setImmediate(async () => {
    try {
      while (pendingPreviews.size) {
        const [next] = pendingPreviews;
        pendingPreviews.delete(next);
        await importPreviews(next).catch(() => {});
      }
    } finally { drain=null; }
  });
} };
export function resumePreviews() {
  for (const {id} of all("SELECT id FROM item_captures WHERE preview='queued' ORDER BY id")) previewQueue.run(id);
}

/** The assets of a Spacesnaiper result that belong to the light export, or a reason why none fit. */
export function pickExport(space) {
  const picked = [];
  for (const a of Array.isArray(space?.assets) ? space.assets : []) {
    const rule = EXPORT.find((r) => r.kind === a.kind && r.name.test(a.name || ''));
    if (!rule || !rule.mimes.includes(a.mime) || !(a.size > 0) || a.size > rule.max || !/^[a-f0-9]{64}$/.test(a.sha256 || '')) continue;
    if (rule.role !== 'frame' && picked.some((p) => p.role === rule.role)) continue;
    const position = rule.role === 'frame' ? Number(rule.name.exec(a.name)[1]) : 0;
    picked.push({ role: rule.role, position, id: a.id, mime: a.mime, size: a.size, sha256: a.sha256 });
  }
  const frames = picked.filter((p) => p.role === 'frame').sort((a, b) => a.position - b.position);
  const out = picked.filter((p) => p.role !== 'frame').concat(frames.length >= 8 ? frames.slice(0, MAX_FRAMES) : []);
  let total = 0;
  return out.filter((p) => (total += p.size) <= MAX_TOTAL);
}

/**
 * Fetches the previews of one answered record (status queued) and stores them. Never throws: the
 * outcome lands in preview / preview_error. fetchImpl is replaceable for tests.
 */
export async function importPreviews(captureId, { fetchImpl = fetch } = {}) {
  const c = one('SELECT * FROM item_captures WHERE id=?', captureId);
  if (!c || c.preview !== 'queued' || !c.remote_request) return null;
  // Retain the exchange code across a server restart until the remote outcome is known.
  const code = c.remote_code;

  const done = (preview, error = null) => {
    run('UPDATE item_captures SET preview=?,preview_error=?,remote_code=NULL,updated=CURRENT_TIMESTAMP WHERE id=?', preview, error, c.id);
    return preview;
  };
  if (!code) return done('failed','grant_expired');
  try {
    let token, files;
    if (code.startsWith('{')) {
      ({ token, files } = JSON.parse(code));
    } else {
      const res = await fetchImpl(service() + '/v1/requests/exchange', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ requestId: c.remote_request, clientId: clientId(), code, verifier: c.verifier, state: c.state }),
        redirect: 'error',
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) return done('failed', 'exchange_' + res.status);
      const result = await res.json();
      token = result?.accessToken;
      if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return done('failed', 'no_grant');
      if (c.remote_space && result.space?.id && result.space.id !== c.remote_space) return done('failed', 'other_space');
      files = pickExport(result.space);
      // The exchange code is single-use. A restart during an asset download resumes with its grant.
      run("UPDATE item_captures SET remote_code=? WHERE id=? AND preview='queued'", JSON.stringify({ token, files }), c.id);
    }
    if (!files.length) return done('none');
    if (usedBytes(c.user_id) + files.reduce((n, f) => n + f.size, 0) > quotaOf(c.user_id)) return done('failed', 'storage_full');
    // Four downloads at a time; any refusal or changed file stops the whole import.
    const one_ = async (f) => {
      const r = await fetchImpl(service() + '/v1/assets/' + encodeURIComponent(f.id), {
        headers: { Authorization: 'Bearer ' + token },
        redirect: 'error',
        signal: AbortSignal.timeout(120000),
      });
      if (!r.ok) throw new PreviewError('asset_' + r.status);
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length !== f.size || createHash('sha256').update(buf).digest('hex') !== f.sha256) throw new PreviewError('asset_mismatch');
      const file = capturePath(f.sha256, fileExt(f.role, f.mime));
      if (!existsSync(file)) {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, buf);
      }
    };
    const queue = [...files];
    await Promise.all(Array.from({ length: Math.min(4, queue.length) }, async () => {
      while (queue.length) await one_(queue.shift());
    }));
    const stored = files;
    transaction(() => {
      run('DELETE FROM item_capture_files WHERE capture_id=?', c.id);
      for (const f of stored)
        run('INSERT INTO item_capture_files(capture_id,role,position,hash,mime,bytes) VALUES(?,?,?,?,?,?)', c.id, f.role, f.position, f.sha256, f.mime, f.size);
    });
    return done('ready');
  } catch (err) {
    return done('failed', err instanceof PreviewError ? err.message : err?.name === 'TimeoutError' ? 'timeout' : 'network');
  }
}

/** A new request for one item: the spacesnaiper-capture:// link to open (POST items/capture). */
export function startCapture(u, b) {
  const it = ownItem(u, b.item);
  const mode = MODES.includes(b.mode) ? b.mode : fail('invalid_choice');
  if (one('SELECT count(*) n FROM item_captures WHERE item_id=?', it.id).n >= MAX_PER_ITEM) fail('too_many_captures', 409);
  // A request that never came back is dropped after a week, so old states cannot be answered.
  run(`DELETE FROM item_captures WHERE user_id=? AND status='pending' AND created < datetime('now', ?)`, u, `-${PENDING_DAYS} days`);
  const state = b64url(randomBytes(32));
  const verifier = b64url(randomBytes(48));
  const challenge = b64url(createHash('sha256').update(verifier).digest());
  run('INSERT INTO item_captures(item_id,user_id,mode,state,verifier) VALUES(?,?,?,?,?)', it.id, u, mode, state, verifier);
  const q = new URLSearchParams({ client: 'rarityfolio', title: it.title.slice(0, 120), ref: 'item:' + it.id, return: RETURN_URL, state, challenge });
  return { link: `spacesnaiper-capture://${mode}?${q}`, captures: capturesOf(it.id) };
}

/**
 * The answer from Spacesnaiper (POST items/capture-return), as the whole rarityfolio://capture link
 * or its fields. Only a pending request of this user with that exact state is changed.
 */
export async function returnCapture(u, b) {
  let p = b;
  if (typeof b.url === 'string') {
    let url;
    try {
      url = new URL(b.url);
    } catch {
      fail('invalid_capture');
    }
    if (url.protocol + '//' + url.host + url.pathname.replace(/\/$/, '') !== RETURN_URL) fail('invalid_capture');
    p = Object.fromEntries(url.searchParams);
  }
  const state = typeof p.state === 'string' ? p.state : '';
  const c = state && one('SELECT * FROM item_captures WHERE state=? AND user_id=?', state, u);
  if (!c) fail('capture_not_found', 404);
  const item = ownItem(u, c.item_id);
  if (p.ref && p.ref !== 'item:' + c.item_id) fail('invalid_capture');
  if (c.status !== 'pending') return { item: item.id, space: item.space_id, capture: c.id, captures: capturesOf(c.item_id), again: true };
  const status = ANSWERS.includes(p.status) ? p.status : fail('invalid_capture');
  const id = (v) => (v == null || v === '' ? null : REMOTE_ID.test(v) ? v : fail('invalid_capture'));
  const space = id(p.space);
  if ((status === 'captured' || status === 'exported') && !space) fail('invalid_capture');
  const error = status === 'failed' && typeof p.error === 'string' ? p.error.replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, 200) : null;
  // A server handoff for the previews: request id and a one-time code, used once right away.
  const request = id(p.request);
  const code = typeof p.code === 'string' && /^[A-Za-z0-9_-]{20,200}$/.test(p.code) ? p.code : null;
  const previews = (status === 'captured' || status === 'exported') && request && code;
  run(
    'UPDATE item_captures SET status=?,remote_space=?,remote_revision=?,error=?,remote_request=?,preview=?,remote_code=?,updated=CURRENT_TIMESTAMP WHERE id=?',
    status, space, id(p.revision), error, previews ? request : null, previews ? 'queued' : null, previews ? code : null, c.id,
  );
  // In the background: the answer returns at once, the item shows "Stahuji náhledy" meanwhile.
  if (previews) previewQueue.run(c.id);
  return { item: item.id, space: item.space_id, capture: c.id, captures: capturesOf(c.item_id) };
}

/** A preview file to its owner; videos need byte ranges (Safari asks for them). */
export function sendFile(u, fid, req, res) {
  const f =
    one('SELECT f.* FROM item_capture_files f JOIN item_captures c ON c.id=f.capture_id WHERE f.id=? AND c.user_id=?', Number(fid) || 0, u) ||
    fail('not_found', 404);
  const file = capturePath(f.hash, fileExt(f.role, f.mime));
  if (!existsSync(file)) fail('not_found', 404);
  const size = statSync(file).size;
  const tag = '"' + f.hash + '"';
  const head = { 'Content-Type': f.mime, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=86400', ETag: tag };
  if (req?.headers?.['if-none-match'] === tag) {
    res.writeHead(304, { ETag: tag });
    return void res.end();
  }
  const m = /^bytes=(\d*)-(\d*)$/.exec(req?.headers?.range || '');
  if (m && (m[1] || m[2])) {
    let start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    let end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if (start > end || start >= size) {
      res.writeHead(416, { 'Content-Range': 'bytes */' + size });
      return void res.end();
    }
    res.writeHead(206, { ...head, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
    return void createReadStream(file, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...head, 'Content-Length': size });
  createReadStream(file).pipe(res);
}

export function removeCapture(u, b) {
  const c = one('SELECT * FROM item_captures WHERE id=? AND user_id=?', Number(b.id) || 0, u) || fail('capture_not_found', 404);
  run('DELETE FROM item_capture_files WHERE capture_id=?', c.id);
  run('DELETE FROM item_captures WHERE id=?', c.id);
  return { captures: capturesOf(c.item_id) };
}

register({
  'POST items/capture': { auth: 'user', fn: ({ u, b }) => startCapture(u, b) },
  'POST items/capture-return': { auth: 'user', fn: ({ u, b }) => returnCapture(u, b) },
  'POST items/capture-remove': { auth: 'user', fn: ({ u, b }) => removeCapture(u, b) },
  'GET items/capture-file': { auth: 'user', fn: ({ u, q, req, res }) => sendFile(u, q.id, req, res) },
});
