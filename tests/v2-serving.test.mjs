import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { request } from 'node:http';
import { checkRelease } from '../scripts/check-release.mjs';

const root = new URL('../', import.meta.url).pathname;

async function start(env = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'poke-v2-'));
  const child = spawn(process.execPath, ['server/main.mjs'], {
    cwd: root,
    env: { ...process.env, PORT: '0', RARITYFOLIO_DB: join(dir, 'test.sqlite'), RARITYFOLIO_DATA: dir, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let err = '';
  child.stderr.on('data', (b) => (err += b));
  const addr = await Promise.race([
    once(child.stdout, 'data').then(([b]) => b.toString().match(/http:\/\/\S+/)[0]),
    once(child, 'exit').then(() => {
      throw Error(err || 'Server exited');
    }),
  ]);
  return { addr, stop: () => child.kill() };
}
// Sends the path byte for byte (fetch would normalise dot segments first).
function raw(addr, path) {
  const u = new URL(addr);
  return new Promise((ok, no) => {
    const req = request({ host: u.hostname, port: u.port, path, method: 'GET' }, (res) => {
      res.resume();
      res.on('end', () => ok(res.statusCode));
    });
    req.on('error', no);
    req.end();
  });
}
const shellOf = (file) =>
  [.../const shell = \[([\s\S]*?)\];/.exec(readFileSync(join(root, file), 'utf8'))[1].matchAll(/'([^']+)'/g)].map(
    (m) => m[1],
  );

test('one app at /: /v2/ redirects to the same path, the old worker retires itself', async () => {
  const { addr, stop } = await start();
  try {
    const go = (p, opts) => fetch(addr + p, { redirect: 'manual', ...opts });
    // A browser that knows the app; a new one gets the landing page (tests/landing.test.mjs).
    let res = await go('/', { headers: { cookie: 'rf_app=1' } });
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /<script type="module" src="\/app\.js">/);
    assert.match(html, /<link rel="stylesheet" href="\/v2\.css"/);
    assert.doesNotMatch(html, /noindex/);
    // Former /v2/ addresses land on the same path of the one app (the browser keeps #screen).
    for (const [from, to] of [['/v2', '/'], ['/v2/', '/'], ['/v2/index.html', '/index.html'], ['/v2/views.js', '/views.js'], ['/v2/manifest.webmanifest', '/manifest.webmanifest']]) {
      res = await go(from);
      assert.equal(res.status, 301, from);
      assert.equal(res.headers.get('location'), to, from);
    }
    const retired = await go('/v2/sw.js');
    assert.equal(retired.status, 200);
    const retiredSrc = await retired.text();
    assert.match(retiredSrc, /unregister\(\)/);
    assert.doesNotMatch(retiredSrc, /addEventListener\('fetch'/);
    const sw = await (await go('/sw.js')).text();
    assert.match(sw, /pokelandia-shell-/);
    assert.match(sw, /addEventListener\('push'/);
    assert.equal((await go('/manifest.webmanifest').then((r) => r.json())).scope, '/');
    assert.equal((await go('/assets/mark.svg')).status, 200);
    assert.equal((await go('/v2/assets/mark.svg')).headers.get('location'), '/assets/mark.svg');
    assert.equal(await raw(addr, '/v2/..%2f..%2fserver%2fmain.mjs'), 301);
    assert.equal((await go('/v2/..%2f..%2fpackage.json')).headers.get('location'), '/');
    assert.equal((await go('/v2//evil.example')).headers.get('location'), '/');
    assert.equal(await raw(addr, '/..%2fpackage.json'), 404);
    assert.equal(await raw(addr, '/%E0%A4%A'), 400);
    const health = await go('/api/v2/health').then((r) => r.json());
    assert.equal(health.edition, 'v2');
    assert.ok(health.schema >= 1);
    assert.equal((await go('/api/v2/nothing')).status, 404);
    for (const p of shellOf('public/sw.js')) assert.equal((await go(p, { method: 'HEAD' })).status, 200, p);
  } finally {
    stop();
  }
});

test('release checks: the worker precaches every module of the app', () => {
  assert.deepEqual(checkRelease(root), []);
});
