// Moving the app to a new address (server/site.mjs): one server, reached as 127.0.0.1 (new) and localhost (earlier).
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { request } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'rf-move-'));
const port = 21000 + Math.floor(Math.random() * 9000);
const NEW = '127.0.0.1:' + port;
const OLD = 'localhost:' + port;
let child;

// fetch() cannot set Host, so requests go through node:http.
const call = (host, path, { body, cookie = '', headers = {} } = {}) =>
  new Promise((ok, no) => {
    const r = request(
      { host: '127.0.0.1', port, path, method: body ? 'POST' : 'GET', headers: { host, cookie, ...(body ? { 'content-type': 'application/json', origin: 'http://' + host } : {}), ...headers } },
      (res) => {
        let text = '';
        res.on('data', (c) => (text += c)).on('end', () => {
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            /* a page */
          }
          ok({ status: res.statusCode, headers: res.headers, text, json, cookie: String(res.headers['set-cookie'] || '').split(';')[0] });
        });
      },
    );
    r.on('error', no);
    r.end(body ? JSON.stringify(body) : undefined);
  });
const member = async (host, handle) => {
  const start = await call(host, '/api/start', { body: { lang: 'en' } });
  const r = await call(host, '/api/register', { cookie: start.cookie, body: { handle, password: 'starmie-121', terms: true } });
  assert.equal(r.status, 200);
  return { id: r.json.id, cookie: r.cookie };
};
const code = async (cookie, extra = {}) => (await call(OLD, '/api/move', { cookie, body: extra })).json.code;
const from = 'http://' + OLD + '/';

test.before(async () => {
  child = spawn(process.execPath, ['server/main.mjs'], {
    env: { ...process.env, PORT: String(port), RARITYFOLIO_DB: join(dir, 'm.sqlite'), RARITYFOLIO_GAMES: '', RARITYFOLIO_ORIGIN: 'http://' + NEW, RARITYFOLIO_MOVED_FROM: OLD },
    stdio: 'ignore',
  });
  for (let i = 0; i < 300; i++) {
    // The move starts once the server has seen itself answer at the new address.
    if ((await call(OLD, '/welcome').catch(() => null))?.status === 302) return;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('server did not start moving');
});
test.after(() => {
  child?.kill();
  rmSync(dir, { recursive: true, force: true });
});

test('visitors without a session are redirected, files and the API stay for installed apps', async () => {
  for (const path of ['/', '/?lang=de', '/welcome', '/u/misty', '/lot/abcd', '/support']) {
    const r = await call(OLD, path);
    assert.equal(r.status, 302, path);
    assert.equal(r.headers.location, 'http://' + NEW + path);
  }
  for (const path of ['/index.html', '/app.js', '/sw.js', '/api/health']) assert.equal((await call(OLD, path)).status, 200, path);
  assert.equal((await call(OLD, '/', { headers: { 'sec-fetch-dest': 'empty' } })).status, 200, 'the worker keeps its shell');
  assert.equal((await call(NEW, '/')).status, 200);
});

test('a session is taken over once, with its settings, and the earlier one stays', async () => {
  const a = await member(OLD, 'Misty');
  assert.equal((await call(OLD, '/', { cookie: a.cookie })).status, 200, 'the app takes a collector over itself');
  assert.equal((await call(OLD, '/api/start', { cookie: a.cookie, body: {} })).json.moveTo, 'http://' + NEW);
  assert.equal((await call(NEW, '/api/start', { cookie: a.cookie, body: {} })).json.moveTo, undefined);
  const c = await code(a.cookie, { settings: { 'poke-theme': 'dark', evil: 'x', 'poke-n': 1 }, push: 'https://push.example/1' });
  const r = await call(NEW, '/api/arrive', { body: { code: c, referrer: from } });
  assert.deepEqual(r.json, { ok: true, settings: { 'poke-theme': 'dark' }, push: 'https://push.example/1' });
  assert.equal((await call(NEW, '/api/start', { cookie: r.cookie, body: {} })).json.id, a.id);
  assert.equal((await call(OLD, '/api/start', { cookie: a.cookie, body: {} })).json.id, a.id);
  assert.equal((await call(NEW, '/api/arrive', { body: { code: c, referrer: from } })).json.error, 'move_expired');
});

test('a guest keeps the collection, although there is no password to sign in with', async () => {
  const g = await call(OLD, '/api/start', { body: {} });
  const r = await call(NEW, '/api/arrive', { body: { code: await code(g.cookie), referrer: from } });
  assert.equal((await call(NEW, '/api/start', { cookie: r.cookie, body: {} })).json.id, g.json.id);
});

test('it asks when the code came from elsewhere or somebody else is signed in', async () => {
  const a = await member(OLD, 'Brock');
  const b = await member(NEW, 'Gary');
  const c = await code(a.cookie);
  let r = await call(NEW, '/api/arrive', { body: { code: c, referrer: 'https://evil.example/' } });
  assert.deepEqual(r.json, { ask: true, name: 'Brock', here: null });
  assert.equal(r.cookie, '');
  r = await call(NEW, '/api/arrive', { cookie: b.cookie, body: { code: c, referrer: from } });
  assert.deepEqual(r.json, { ask: true, name: 'Brock', here: { name: 'Gary' } });
  r = await call(NEW, '/api/arrive', { cookie: b.cookie, body: { code: c, referrer: from, confirm: true } });
  assert.equal((await call(NEW, '/api/start', { cookie: r.cookie, body: {} })).json.id, a.id);
  // An untouched guest never replaces a member.
  const g = await call(OLD, '/api/start', { body: {} });
  r = await call(NEW, '/api/arrive', { cookie: r.cookie, body: { code: await code(g.cookie), referrer: from } });
  assert.equal(r.json.ok, true);
  assert.equal(r.cookie, '');
});

test('codes are given only at the earlier address and taken only at the new one', async () => {
  const a = await member(OLD, 'Oak');
  assert.equal((await call(NEW, '/api/move', { cookie: a.cookie, body: {} })).json.error, 'not_moving');
  assert.equal((await call(OLD, '/api/move', { body: {} })).json.error, 'login_required');
  assert.equal((await call(OLD, '/api/arrive', { body: { code: await code(a.cookie), referrer: from } })).json.error, 'not_moving');
});

test('links and previews name the new address', async () => {
  const a = await member(OLD, 'Erika');
  assert.match((await call(OLD, '/u/Erika', { cookie: a.cookie })).text, new RegExp('og:url" content="http://' + NEW.replaceAll('.', '\\.') + '/u/'));
  assert.match((await call(NEW, '/')).text, new RegExp('rel="canonical" href="http://' + NEW.replaceAll('.', '\\.') + '/'));
});
