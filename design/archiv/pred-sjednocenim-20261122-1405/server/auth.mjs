import { randomBytes, scrypt as derive, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { one, run, transaction, str, fail, hash } from './db.mjs';
const scrypt = promisify(derive);
const expiry = () => Math.floor(Date.now() / 1000) + 30 * 86400;
const cookie = (token, age) =>
  'poke_session=' +
  token +
  '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' +
  age +
  (process.env.POKELANDIA_HTTPS === '1' ? '; Secure' : '');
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
function issue(req, res, id) {
  const token = randomBytes(32).toString('hex');
  revoke(req);
  run('DELETE FROM sessions WHERE expires<=?', Math.floor(Date.now() / 1000));
  run('INSERT INTO sessions VALUES(?,?,?)', hash(token), id, expiry());
  res.setHeader('Set-Cookie', cookie(token, 30 * 86400));
}
export const profile = (u) => ({
  id: u.id,
  handle: u.handle,
  member: !!u.password,
  externalProfile: u.password
    ? one('SELECT provider,url,provider_id FROM external_profiles WHERE user_id=?', u.id) || null
    : null,
  lang: u.lang,
  visible: !!u.visible,
  admin: !!u.password && !!one('SELECT 1 FROM admins WHERE user_id=?', u.id),
});
export function revoke(req) {
  const t = /\bpoke_session=([a-f0-9]{64})(?:;|$)/.exec(req.headers.cookie || '');
  if (t) run('DELETE FROM sessions WHERE token=?', hash(t[1]));
}
export function logout(req, res) {
  revoke(req);
  res.setHeader('Set-Cookie', cookie('', 0));
}
export function guest(req, res) {
  const user = current(req);
  if (user) return profile(user);
  // New guest collections are cheap but persistent: cap how fast one client can create them.
  rate('guest:' + clientAddress(req), 120);
  return transaction(() => {
    const id = Number(run('INSERT INTO users DEFAULT VALUES').lastInsertRowid);
    run("INSERT INTO albums(user_id,name) VALUES(?,'Binder 01')", id);
    issue(req, res, id);
    return profile(one('SELECT * FROM users WHERE id=?', id));
  });
}
const attempts = new Map();
function clientAddress(req) {
  const proxy =
    process.env.POKELANDIA_HTTPS === '1' &&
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
export async function authenticate(req, res, user, b, register) {
  rate(clientAddress(req));
  const handle = str(b.handle, 40);
  if (!/^[\p{L}\p{N}_.-]{3,40}$/u.test(handle)) fail('invalid_handle');
  const pass = b.password;
  if (typeof pass !== 'string' || pass.length > 256 || pass.length < (register ? 10 : 1))
    fail('invalid_password');
  if (register) {
    if (!user || user.password) fail('guest_required', 409);
    const salt = randomBytes(16).toString('hex'),
      digest = (await scrypt(pass, salt, 64)).toString('hex');
    return transaction(() => {
      if (one('SELECT id FROM users WHERE handle=?', handle)) fail('handle_taken', 409);
      if (
        !run(
          'UPDATE users SET handle=?,password=? WHERE id=? AND password IS NULL',
          handle,
          salt + ':' + digest,
          user.id,
        ).changes
      )
        fail('conflict', 409);
      issue(req, res, user.id);
      return profile(one('SELECT * FROM users WHERE id=?', user.id));
    });
  }
  const found = one('SELECT * FROM users WHERE handle=?', handle);
  const [salt, digest] = (found?.password || '0:').split(':');
  const check = await scrypt(pass, salt, 64);
  if (!digest || !timingSafeEqual(check, Buffer.from(digest, 'hex'))) fail('bad_credentials', 401);
  issue(req, res, found.id);
  return profile(found);
}
