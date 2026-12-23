// The public address of the app, and the move from an earlier one.
//
//   RARITYFOLIO_ORIGIN      the address people use, e.g. https://rarityfolio.com
//   RARITYFOLIO_MOVED_FROM  hosts it moved from, comma separated; empty = no move
//
// The earlier hosts keep serving the app and its API (installed apps, notifications, calendars and
// the iOS app use them). Once the new address answers with this very app, an earlier host sends
// plain visitors there with a redirect, and public/move.js takes collectors over together with
// their sign-in and the settings of their browser: a one-time code, valid two minutes, stands for
// the session, because neither cookies nor storage reach across addresses.
import { randomBytes } from 'node:crypto';
import { env } from './env.mjs';
import { fail, hash, one, str } from './db.mjs';
import { current, issue } from './auth.mjs';

export const ORIGIN = new URL(env('ORIGIN') || 'https://rarityfolio.com').origin;
const MOVED_FROM = new Set(String(env('MOVED_FROM') || '').toLowerCase().split(',').map((h) => h.trim()).filter(Boolean));
const CODE_LIFE = 120000;
let ready = false;

/** Asks the new address whether it already serves this app (DNS, certificate and proxy are in place). */
export async function checkNewAddress(request = fetch) {
  try {
    const r = await request(ORIGIN + '/api/health', { redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000) });
    ready = r.ok && (await r.json()).app === 'Rarityfolio';
  } catch {
    ready = false;
  }
  return ready;
}
/** Keeps checking, so the move starts by itself and stops when the new address stops answering. */
export function watchNewAddress() {
  if (!MOVED_FROM.size) return;
  const look = async () => {
    const before = ready;
    if ((await checkNewAddress()) !== before) console.log('new address', ORIGIN, ready ? 'answers, moving visitors' : 'does not answer, staying');
    setTimeout(look, ready ? 600000 : 60000).unref();
  };
  look();
}

const hostOf = (req) => String(req?.headers?.host || '').toLowerCase();
const leaving = (req) => ready && MOVED_FROM.has(hostOf(req));
/** Where this request's browser should move to, or '' when it is at the right address. */
export const moveTarget = (req) => (leaving(req) ? ORIGIN : '');

/** The address for links and previews that do not belong to one request. */
export const siteOrigin = () => (MOVED_FROM.size && !ready ? 'https://' + [...MOVED_FROM][0] : ORIGIN);
/** The same for one request: the host it came to, or the new address when that host has moved. */
export function requestOrigin(req) {
  if (leaving(req)) return ORIGIN;
  const host = String(req?.headers?.host || '');
  if (!/^[a-z0-9.-]+(:\d{1,5})?$/i.test(host)) return '';
  return (env('HTTPS') === '1' ? 'https://' : 'http://') + host;
}

// Pages a person opens. Files, the API and /index.html stay on the earlier host: installed apps use them.
const PAGE = /^\/(?:$|(?:welcome|app|privacy|terms|support)\/?$|(?:u|s|lot)\/)/;
/** Redirects a visitor without a session; someone with one is taken over by public/move.js. */
export function redirectMoved(req, res, uri) {
  if (!leaving(req) || !PAGE.test(uri.pathname) || (req.method !== 'GET' && req.method !== 'HEAD')) return false;
  if (/\bpoke_session=/.test(req.headers.cookie || '')) return false;
  // A worker or a script fetching a page would be refused across addresses; only real visits move.
  if (!['document', undefined].includes(req.headers['sec-fetch-dest'])) return false;
  res.writeHead(302, { Location: ORIGIN + uri.pathname + uri.search, 'Cache-Control': 'no-store', Vary: 'Cookie, Sec-Fetch-Dest' });
  res.end();
  return true;
}

/* ---------- Taking the sign-in over ---------- */
const codes = new Map();
const KEY = /^(?:poke|pokelandia|rf|c)[-:][\w:.-]{1,80}$/;
/** Settings of a browser: short texts under the app's own keys. */
function cleanSettings(raw) {
  const out = {};
  let size = 0;
  for (const [k, v] of Object.entries(raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}).slice(0, 200)) {
    if (!KEY.test(k) || typeof v !== 'string') continue;
    size += k.length + v.length;
    if (size > 60000) break;
    out[k] = v;
  }
  return out;
}
/** At the earlier address: a one-time code for the session of this browser. */
export function leave(req, user, b) {
  if (!leaving(req)) fail('not_moving', 409);
  if (!user) fail('login_required', 401);
  const now = Date.now();
  for (const [k, x] of codes) if (x.until < now || x.user === user.id) codes.delete(k);
  const code = randomBytes(32).toString('hex');
  codes.set(hash(code), { user: user.id, from: hostOf(req), until: now + CODE_LIFE, settings: cleanSettings(b.settings), push: b.push ? str(b.push, 1000) : '' });
  return { code, to: ORIGIN };
}

const blank = (u) =>
  !u.password &&
  !one('SELECT 1 FROM holdings WHERE user_id=?', u.id) &&
  !one('SELECT 1 FROM journal_actions WHERE user_id=?', u.id);
const nameOf = (u) => (u.password ? u.handle : '');
/**
 * At the new address: exchanges the code for a session. It asks first ({ ask }) when somebody else
 * is signed in here, or when the browser did not come from the earlier address: a code in a link
 * sent by a stranger must not quietly sign a person in to the stranger's account.
 */
export function arrive(req, res, b) {
  if (hostOf(req) !== new URL(ORIGIN).host) fail('not_moving', 409);
  const key = hash(str(b.code, 64));
  const x = codes.get(key);
  const user = x && x.until >= Date.now() ? one('SELECT * FROM users WHERE id=?', x.user) : null;
  if (!user) {
    codes.delete(key);
    fail('move_expired', 410);
  }
  const here = current(req);
  let came = '';
  try {
    came = new URL(String(b.referrer || '')).host;
  } catch {
    /* no referrer */
  }
  const other = here && here.id !== user.id;
  // Nothing was ever saved by the guest who is moving: whoever is here already stays.
  const stays = other && blank(user);
  if (!stays && b.confirm !== true && (came !== x.from || (other && !blank(here))))
    return { ask: true, name: nameOf(user), here: other && !blank(here) ? { name: nameOf(here) } : null };
  codes.delete(key);
  if (!stays && here?.id !== user.id) issue(req, res, user.id);
  return { ok: true, settings: x.settings, push: stays ? '' : x.push };
}
