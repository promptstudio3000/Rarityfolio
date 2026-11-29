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
    env: { ...process.env, PORT: '0', POKELANDIA_DB: join(dir, 'test.sqlite'), POKELANDIA_DATA: dir, ...env },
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

test('V2 is served under /v2/ next to V1, sharing assets and the API', async () => {
  const { addr, stop } = await start();
  try {
    const go = (p, opts) => fetch(addr + p, { redirect: 'manual', ...opts });
    let res = await go('/v2');
    assert.equal(res.status, 301);
    assert.equal(res.headers.get('location'), '/v2/');
    res = await go('/v2/');
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /<script type="module" src="\/v2\/app\.js">/);
    assert.match(html, /name="robots" content="noindex"/);
    // Files not overridden by V2 fall back to V1, byte for byte.
    res = await go('/v2/views.js');
    assert.equal(res.status, 200);
    assert.equal(await res.text(), readFileSync(join(root, 'public/views.js'), 'utf8'));
    assert.match(await (await go('/v2/sw.js')).text(), /pokelandia-v2-shell-/);
    assert.match(await (await go('/sw.js')).text(), /pokelandia-shell-/);
    assert.equal((await go('/v2/manifest.webmanifest').then((r) => r.json())).scope, '/v2/');
    assert.equal((await go('/')).status, 200);
    // Artwork exists only once, under /assets/.
    assert.equal((await go('/assets/mark.svg')).status, 200);
    assert.equal((await go('/v2/assets/mark.svg')).status, 404);
    assert.equal((await go('/v2/missing-file.js')).status, 404);
    assert.equal(await raw(addr, '/v2/..%2f..%2fserver%2fmain.mjs'), 404);
    assert.equal(await raw(addr, '/v2/%2e%2e/%2e%2e/package.json'), 404);
    assert.equal(await raw(addr, '/..%2fpackage.json'), 404);
    assert.equal(await raw(addr, '/%E0%A4%A'), 400);
    const health = await go('/api/v2/health').then((r) => r.json());
    assert.equal(health.edition, 'v2');
    assert.ok(health.schema >= 1);
    assert.equal((await go('/api/v2/nothing')).status, 404);
    for (const p of [...shellOf('public/sw.js'), ...shellOf('public-v2/sw.js')])
      assert.equal((await go(p, { method: 'HEAD' })).status, 200, p);
  } finally {
    stop();
  }
});

test('V2 can be switched off without touching V1', async () => {
  const { addr, stop } = await start({ POKELANDIA_V2: 'off' });
  try {
    const res = await fetch(addr + '/v2/', { redirect: 'manual' });
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/');
    assert.equal((await fetch(addr + '/')).status, 200);
  } finally {
    stop();
  }
});

test('release checks: both workers precache every module of their edition', () => {
  assert.deepEqual(checkRelease(root), []);
});
