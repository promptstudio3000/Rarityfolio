// Items of own collections recorded in Spacesnaiper (its packages/core/app-handoff.ts holds the
// other half of the contract). Rarityfolio asks with
//
//   spacesnaiper-capture://object?client=rarityfolio&title=…&ref=item:12&return=rarityfolio://capture&state=…&challenge=…
//
// and Spacesnaiper answers with rarityfolio://capture?state=…&status=captured&ref=item:12&space=…&revision=…
// `state` ties the answer to one request of one user and is used once; `challenge` is the PKCE S256
// challenge of a verifier kept here, for fetching the light export from Spacesnaiper later.
// Originals stay in Spacesnaiper: a row keeps only the request and the ids of the answer.
import { randomBytes, createHash } from 'node:crypto';
import { one, all, run, fail } from './db.mjs';
import { register } from './v2/routes.mjs';
import { ownItem } from './collections.mjs';

export const MODES = ['object', 'video', 'spin'];
export const RETURN_URL = 'rarityfolio://capture';
const ANSWERS = ['captured', 'exported', 'cancelled', 'failed'];
const REMOTE_ID = /^[A-Za-z0-9._:-]{1,100}$/;
const PENDING_DAYS = 7;
const MAX_PER_ITEM = 20;

const b64url = (buf) => buf.toString('base64url');

export const capturesOf = (itemId) =>
  all('SELECT id,mode,status,remote_space,remote_revision,error,created,updated FROM item_captures WHERE item_id=? ORDER BY created DESC,id DESC', itemId);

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
export function returnCapture(u, b) {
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
  run(
    'UPDATE item_captures SET status=?,remote_space=?,remote_revision=?,error=?,updated=CURRENT_TIMESTAMP WHERE id=?',
    status, space, id(p.revision), error, c.id,
  );
  return { item: item.id, space: item.space_id, capture: c.id, captures: capturesOf(c.item_id) };
}

export function removeCapture(u, b) {
  const c = one('SELECT * FROM item_captures WHERE id=? AND user_id=?', Number(b.id) || 0, u) || fail('capture_not_found', 404);
  run('DELETE FROM item_captures WHERE id=?', c.id);
  return { captures: capturesOf(c.item_id) };
}

register({
  'POST items/capture': { auth: 'user', fn: ({ u, b }) => startCapture(u, b) },
  'POST items/capture-return': { auth: 'user', fn: ({ u, b }) => returnCapture(u, b) },
  'POST items/capture-remove': { auth: 'user', fn: ({ u, b }) => removeCapture(u, b) },
});
