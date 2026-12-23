import { env } from './env.mjs';
import { randomBytes, scrypt as derive, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { one, run, transaction, str, fail, hash } from './db.mjs';
import { cleanText } from './text-filter.mjs';
import { beginBeta, betaEnabled } from './plans.mjs';
import { TERMS_VERSION } from './account.mjs';
import { knownLang } from './langs.mjs';
const scrypt = promisify(derive);
const expiry = () => Math.floor(Date.now() / 1000) + 30 * 86400;
const cookie = (token, age) =>
  'poke_session=' +
  token +
  '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' +
  age +
  (env('HTTPS') === '1' ? '; Secure' : '');
export function current(req) {
  const match = /\bpoke_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '');
  return match
    ? one(
        'SELECT u.* FROM sessions s JOIN users u ON s.user_id=u.id WHERE s.token=? AND s.expires>?',
        hash(match[1]),
        Math.floor(Date.now() / 1000),
      )
    : null;
}
export function issue(req, res, id) {
  const token = randomBytes(32).toString('hex');
  revoke(req);
  run('DELETE FROM sessions WHERE expires<=?', Math.floor(Date.now() / 1000));
  run('INSERT INTO sessions VALUES(?,?,?)', hash(token), id, expiry());
  res.setHeader('Set-Cookie', cookie(token, 30 * 86400));
}
/**
 * Passwords set by an administrator (scripts/give-password.mjs): meta 'given-passwords' = { user id: password }.
 * They live only in the database, and an entry goes away when the owner picks a password of their own.
 */
const given = () => JSON.parse(one("SELECT value FROM meta WHERE key='given-passwords'")?.value || '{}');
const saveGiven = (map) =>
  Object.keys(map).length
    ? run("INSERT INTO meta VALUES('given-passwords',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", JSON.stringify(map))
    : run("DELETE FROM meta WHERE key='given-passwords'");
const givenPassword = (id) => given()[id] || '';
export function forgetGiven(id) {
  const map = given();
  if (!(id in map)) return;
  delete map[id];
  saveGiven(map);
}
/** Sets a member's password; sign-ins, the recovery code and the collection stay as they are. */
export async function givePassword(id, password) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD) fail('invalid_password');
  const digest = await hashSecret(password);
  transaction(() => {
    if (!run('UPDATE users SET password=? WHERE id=? AND password IS NOT NULL', digest, id).changes) fail('member_required', 403);
    saveGiven({ ...given(), [id]: password });
  });
}
/**
 * While testing runs, the sign-in page can tell testers the password they were given (meta
 * 'login-note-password', switched by scripts/give-password.mjs --login-note). Everybody can read it there.
 */
export const setLoginNote = (password) =>
  password
    ? run("INSERT INTO meta VALUES('login-note-password',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", password)
    : run("DELETE FROM meta WHERE key='login-note-password'");
export const loginNote = () => one("SELECT value FROM meta WHERE key='login-note-password'")?.value || '';
export const profile = (u) => ({
  id: u.id,
  handle: u.handle,
  member: !!u.password,
  beta: betaEnabled(),
  hasRecovery: !!u.recovery_hash,
  // A password somebody else set for this account; shown only to its signed-in owner until they change it.
  ...(!u.password && loginNote() ? { loginNote: loginNote() } : {}),
  ...(u.password && givenPassword(u.id) ? { givenPassword: givenPassword(u.id) } : {}),
  externalProfile: u.password
    ? one('SELECT provider,url,provider_id FROM external_profiles WHERE user_id=?', u.id) || null
    : null,
  lang: u.lang,
  visible: !!u.visible,
  admin: !!u.password && !!one('SELECT 1 FROM admins WHERE user_id=?', u.id),
  aiConsent: !!u.password && !!one('SELECT 1 FROM ai_consent WHERE user_id=?', u.id),
});
export function revoke(req) {
  const t = /\bpoke_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '');
  if (t) run('DELETE FROM sessions WHERE token=?', hash(t[1]));
}
export function logout(req, res) {
  revoke(req);
  res.setHeader('Set-Cookie', cookie('', 0));
}
/** A new visitor's collection. Its interface is English unless the visitor already picked Czech. */
export function guest(req, res, b = {}) {
  const user = current(req);
  if (user) {
    if (user.password && !user.plus_trial_at) beginBeta(user.id);
    return profile(user);
  }
  // New guest collections are cheap but persistent: cap how fast one client can create them.
  rate('guest:' + clientAddress(req), 120);
  return transaction(() => {
    const id = Number(run('INSERT INTO users(lang) VALUES(?)', knownLang(b?.lang) ? b.lang : 'en').lastInsertRowid);
    run("INSERT INTO albums(user_id,name) VALUES(?,'Binder 01')", id);
    issue(req, res, id);
    return profile(one('SELECT * FROM users WHERE id=?', id));
  });
}
const attempts = new Map();
// Shortest password a new account (or a reset) accepts. Kept equal to MIN_PASSWORD in public/account.js.
export const MIN_PASSWORD = 8;
const RECOVERY_ABC = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
function makeRecoveryCode() {
  const bytes = randomBytes(16);
  let out = '';
  for (let i = 0; i < 16; i++) {
    if (i && i % 4 === 0) out += '-';
    out += RECOVERY_ABC[bytes[i] % RECOVERY_ABC.length];
  }
  return 'PK-' + out;
}
function normRecoveryCode(raw) {
  const clean = str(raw, 64).toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (clean.length < 12) fail('invalid_recovery_code', 400);
  return clean;
}
async function hashSecret(secret) {
  const salt = randomBytes(16).toString('hex');
  const digest = (await scrypt(secret, salt, 64)).toString('hex');
  return salt + ':' + digest;
}
export async function verifySecret(secret, stored) {
  const [salt, digest] = (stored || '0:').split(':');
  if (!digest) {
    await scrypt(secret, '0', 64);
    return false;
  }
  const check = await scrypt(secret, salt, 64);
  return timingSafeEqual(check, Buffer.from(digest, 'hex'));
}
export function clientAddress(req) {
  const proxy =
    env('HTTPS') === '1' &&
    ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
  const forwarded = String(req.headers['x-forwarded-for'] || '')
    .split(',')
    .at(-1)
    .trim();
  return proxy && forwarded ? forwarded : req.socket.remoteAddress;
}
function rate(key, limit = 35) {
  const t = Date.now();
  let x = attempts.get(key);
  if (!x || x.until < t) {
    x = { n: 0, until: t + 600000 };
    attempts.set(key, x);
  }
  if (++x.n > limit) fail('try_later', 429);
  if (attempts.size > 10000) for (const [k, v] of attempts) if (v.until < t) attempts.delete(k);
}
/** Is a collector name free? With one that is taken comes a close one that is not (the landing page's form). */
export function handleFree(req, b) {
  rate('handle:' + clientAddress(req), 120);
  const handle = str(b.handle, 40);
  if (!/^[\p{L}\p{N}_.-]{3,40}$/u.test(handle)) fail('invalid_handle');
  const used = (h) => !!one('SELECT 1 FROM users WHERE handle=?', h);
  if (!used(handle)) return { free: true };
  for (let i = 0; i < 20; i++) {
    const near = handle.slice(0, 35) + (i < 8 ? i + 2 : 100 + Math.floor(Math.random() * 9900));
    if (!used(near)) return { free: false, suggestion: near };
  }
  return { free: false };
}
export async function authenticate(req, res, user, b, register) {
  rate(clientAddress(req));
  const handle = str(b.handle, 40);
  if (!/^[\p{L}\p{N}_.-]{3,40}$/u.test(handle)) fail('invalid_handle');
  const pass = b.password;
  if (typeof pass !== 'string' || pass.length > 256 || pass.length < (register ? MIN_PASSWORD : 1))
    fail('invalid_password');
  if (register) {
    if (!user || user.password) fail('guest_required', 409);
    // The Terms (with the zero-tolerance content rules, App Store guideline 1.2) are accepted here.
    if (b.terms !== true && b.terms !== 'on' && b.terms !== '1') fail('terms_required');
    cleanText(handle);
    const passHash = await hashSecret(pass);
    const recoveryCode = makeRecoveryCode();
    const recoveryHash = await hashSecret(normRecoveryCode(recoveryCode));
    return transaction(() => {
      if (one('SELECT id FROM users WHERE handle=?', handle)) fail('handle_taken', 409);
      if (
        !run(
          'UPDATE users SET handle=?,password=?,recovery_hash=?,terms_accepted=? WHERE id=? AND password IS NULL',
          handle,
          passHash,
          recoveryHash,
          TERMS_VERSION,
          user.id,
        ).changes
      )
        fail('conflict', 409);
      beginBeta(user.id);
      issue(req, res, user.id);
      return { ...profile(one('SELECT * FROM users WHERE id=?', user.id)), recoveryCode };
    });
  }
  const found = one('SELECT * FROM users WHERE handle=?', handle);
  if (!(await verifySecret(pass, found?.password))) fail('bad_credentials', 401);
  if (b.pendingOwner && String(found.id) !== String(b.pendingOwner)) fail('offline_owner_changed', 409);
  if (!found.plus_trial_at) beginBeta(found.id);
  issue(req, res, found.id);
  return profile(found);
}
/** A signed-in member picks a new password; their other devices are signed out. */
export async function changePassword(req, res, user, b) {
  if (!user?.password) fail('member_required', 403);
  rate('password:' + clientAddress(req), 20);
  rate('password-of:' + user.id, 20);
  const pass = b.password;
  if (typeof pass !== 'string' || pass.length > 256 || pass.length < MIN_PASSWORD) fail('invalid_password');
  if (typeof b.current !== 'string' || b.current.length > 256 || !(await verifySecret(b.current, user.password))) fail('wrong_password', 403);
  if (pass === b.current) fail('same_password');
  const digest = await hashSecret(pass);
  return transaction(() => {
    if (!run('UPDATE users SET password=? WHERE id=? AND password=?', digest, user.id, user.password).changes) fail('conflict', 409);
    forgetGiven(user.id);
    run('DELETE FROM sessions WHERE user_id=?', user.id);
    issue(req, res, user.id);
    return profile(one('SELECT * FROM users WHERE id=?', user.id));
  });
}
export async function rotateRecoveryCode(req, user) {
  rate('rec:' + clientAddress(req), 10);
  if (!user?.password) fail('member_required', 403);
  const recoveryCode = makeRecoveryCode();
  const recoveryHash = await hashSecret(normRecoveryCode(recoveryCode));
  run('UPDATE users SET recovery_hash=? WHERE id=?', recoveryHash, user.id);
  return { recoveryCode };
}
export async function resetPassword(req, res, b) {
  rate('reset:' + clientAddress(req), 10);
  const handle = str(b.handle, 40);
  const pass = b.password;
  if (typeof pass !== 'string' || pass.length > 256 || pass.length < MIN_PASSWORD) fail('invalid_password');
  const code = normRecoveryCode(b.code);
  const found = one('SELECT * FROM users WHERE handle=?', handle);
  const ok = await verifySecret(code, found?.recovery_hash);
  if (!found || !found.password || !ok) fail('invalid_recovery_code', 401);
  const passHash = await hashSecret(pass);
  const nextCode = makeRecoveryCode();
  const nextHash = await hashSecret(normRecoveryCode(nextCode));
  return transaction(() => {
    run('UPDATE users SET password=?,recovery_hash=? WHERE id=?', passHash, nextHash, found.id);
    forgetGiven(found.id);
    if (!found.plus_trial_at) beginBeta(found.id);
    run('DELETE FROM sessions WHERE user_id=?', found.id);
    issue(req, res, found.id);
    return { ...profile(one('SELECT * FROM users WHERE id=?', found.id)), recoveryCode: nextCode };
  });
}
