import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'rarityfolio-recovery-'));
process.env.RARITYFOLIO_DB = join(dir, 'test.sqlite');

const { guest, authenticate, rotateRecoveryCode, resetPassword } = await import('../server/auth.mjs');
const { one } = await import('../server/db.mjs');

const fakeReq = (cookie = '') => ({ headers: { cookie }, socket: { remoteAddress: '127.0.0.1' } });
const fakeRes = () => {
  const headers = {};
  return {
    headers,
    setHeader(k, v) {
      headers[k.toLowerCase()] = v;
    },
  };
};

test('registration returns a one-time recovery code that resets the password and rotates itself', async () => {
  const res1 = fakeRes();
  const g = guest(fakeReq(), res1);
  const gUser = one('SELECT * FROM users WHERE id=?', g.id);

  const res2 = fakeRes();
  const reg = await authenticate(fakeReq(), res2, gUser, { handle: 'MistyTest', password: 'initial-password-123', terms: true }, true);
  assert.equal(reg.member, true);
  assert.equal(reg.hasRecovery, true);
  assert.match(reg.recoveryCode, /^PK-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);

  // Wrong recovery code is rejected.
  await assert.rejects(
    resetPassword(fakeReq(), fakeRes(), {
      handle: 'MistyTest',
      code: 'PK-AAAA-BBBB-CCCC-DDDD',
      password: 'new-password-456',
    }),
    /invalid_recovery_code/,
  );

  // Valid recovery code resets password and issues a fresh code (old one stops working).
  const res3 = fakeRes();
  const reset = await resetPassword(fakeReq(), res3, {
    handle: 'MistyTest',
    code: reg.recoveryCode,
    password: 'new-password-456',
  });
  assert.equal(reset.handle, 'MistyTest');
  assert.notEqual(reset.recoveryCode, reg.recoveryCode);

  // Old code cannot be reused.
  await assert.rejects(
    resetPassword(fakeReq(), fakeRes(), {
      handle: 'MistyTest',
      code: reg.recoveryCode,
      password: 'another-password-789',
    }),
    /invalid_recovery_code/,
  );

  // New password works for login; old password fails.
  await assert.rejects(
    authenticate(fakeReq(), fakeRes(), null, { handle: 'MistyTest', password: 'initial-password-123' }, false),
    /bad_credentials/,
  );
  const loggedIn = await authenticate(fakeReq(), fakeRes(), null, { handle: 'MistyTest', password: 'new-password-456' }, false);
  assert.equal(loggedIn.handle, 'MistyTest');

  // Rotating code works for members and invalidates the previous code.
  const member = one('SELECT * FROM users WHERE id=?', loggedIn.id);
  const rotated = await rotateRecoveryCode(fakeReq(), member);
  assert.match(rotated.recoveryCode, /^PK-/);
  assert.notEqual(rotated.recoveryCode, reset.recoveryCode);

  rmSync(dir, { recursive: true, force: true });
});

test('a given password is shown only to its owner until they change it, and the change signs other devices out', async () => {
  const { givePassword, changePassword, current, profile } = await import('../server/auth.mjs');

  const cookieOf = (res) => String(res.headers['set-cookie']).split(';')[0];
  const res = fakeRes();
  const g = guest(fakeReq(), fakeRes());
  await authenticate(fakeReq(), res, one('SELECT * FROM users WHERE id=?', g.id), { handle: 'GivenTest', password: 'own-password-1', terms: true }, true);
  const mine = fakeReq(cookieOf(res));
  await givePassword(g.id, 'given-fixture');
  // The running sign-in survives and reads the password; another account sees nothing.
  assert.equal(profile(current(mine)).givenPassword, 'given-fixture');
  assert.equal(profile(one('SELECT * FROM users WHERE handle=?', 'MistyTest')).givenPassword, undefined);
  const other = fakeRes();
  await authenticate(fakeReq(), other, null, { handle: 'GivenTest', password: 'given-fixture' }, false);

  await assert.rejects(changePassword(mine, fakeRes(), current(mine), { current: 'nope', password: 'my-own-password' }), /wrong_password/);
  await assert.rejects(changePassword(mine, fakeRes(), current(mine), { current: 'given-fixture', password: 'given-fixture' }), /same_password/);
  await assert.rejects(changePassword(mine, fakeRes(), current(mine), { current: 'given-fixture', password: 'short' }), /invalid_password/);
  await assert.rejects(changePassword(fakeReq(), fakeRes(), null, { current: 'x', password: 'my-own-password' }), /member_required/);
  const changed = fakeRes();
  const after = await changePassword(mine, changed, current(mine), { current: 'given-fixture', password: 'my-own-password' });
  assert.equal(after.givenPassword, undefined);
  assert.equal(one("SELECT 1 FROM meta WHERE key='given-passwords'"), undefined);
  assert.equal(current(fakeReq(cookieOf(other))) ?? null, null);
  assert.ok(current(fakeReq(cookieOf(changed))));
  await assert.rejects(authenticate(fakeReq(), fakeRes(), null, { handle: 'GivenTest', password: 'given-fixture' }, false), /bad_credentials/);
  assert.ok(await authenticate(fakeReq(), fakeRes(), null, { handle: 'GivenTest', password: 'my-own-password' }, false));
});

test('the sign-in note for testers reaches signed-out visitors only while it is switched on', async () => {
  const { setLoginNote, profile } = await import('../server/auth.mjs');
  const visitor = () => profile(one('SELECT * FROM users WHERE id=?', g.id));
  const g = guest(fakeReq(), fakeRes());
  assert.equal(visitor().loginNote, undefined);
  setLoginNote('given-fixture');
  assert.equal(visitor().loginNote, 'given-fixture');
  assert.equal(profile(one('SELECT * FROM users WHERE handle=?', 'MistyTest')).loginNote, undefined);
  setLoginNote('');
  assert.equal(visitor().loginNote, undefined);
});
