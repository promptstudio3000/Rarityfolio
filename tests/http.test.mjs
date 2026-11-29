import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

test('registration, concurrent retry, album isolation and another login', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'poke-http-'));
  process.env.RARITYFOLIO_DB = join(dir, 'test.sqlite');
  const { db } = await import('../server/db.mjs');
  const { upsertSet, importRows } = await import('../server/importer.mjs');
  const source = 'https://example.test/fixture';
  upsertSet({ id: 'test', code: 'TST', name: 'Test', series: 'Test', source });
  importRows('test', [
    { kind: 'card', id: 'sample', set_id: 'test', name: 'Sample', number: '1', source },
    { kind: 'printing', id: 'sample-R', card_id: 'sample', variant: 'Reverse', source },
  ]);
  db.close();
  const child = spawn(process.execPath, ['server/main.mjs'], {
    env: { ...process.env, PORT: '0', RARITYFOLIO_DATA: dir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let err = '';
  child.stderr.on('data', (b) => (err += b));
  try {
    const addr = await Promise.race([
      once(child.stdout, 'data').then(([b]) => b.toString().match(/http:\/\/\S+/)[0]),
      once(child, 'exit').then(() => {
        throw Error(err || 'Server exited');
      }),
    ]);
    function client() {
      let cookie = '';
      return async (path, data, code = 200) => {
        const res = await fetch(addr + '/api/' + path, {
          method: data === undefined ? 'GET' : 'POST',
          headers: { Cookie: cookie, 'Content-Type': 'application/json' },
          body: data === undefined ? undefined : JSON.stringify(data),
        });
        if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
        const result = await res.json();
        assert.equal(res.status, code, JSON.stringify(result));
        return result;
      };
    }
    const a = client(),
      b = client(),
      anon = client(),
      credentials = { handle: 'Sberatel', password: 'deset-znaku-123', terms: true };
    await a('start', {});
    await b('start', {});
    const album = (await a('album', { name: 'Special' })).id;
    const add = { printing: 'sample-R', album, delta: 2, key: 'one-logical-operation' };
    await Promise.all([a('holding', add), a('holding', add)]);
    await a('note', { card: 'sample', note: 'private note' });
    await a('register', { ...credentials, password: 'sedm-zn' }, 400);
    await a('register', credentials);
    // Eight characters are enough for a new account (server/auth.mjs MIN_PASSWORD).
    await b('register', { handle: 'Sberatel2', password: 'osm-znak', terms: true });
    await b('holding', { ...add, key: 'separate' }, 404);
    assert.equal((await b('card?id=sample')).note, '');
    assert.equal((await b('inventory')).items.length, 0);
    await anon('inventory', undefined, 401);
    await a('logout', {});
    await a('login', { ...credentials, password: 'incorrect' }, 401);
    await a('login', credentials);
    assert.equal((await a('inventory')).items[0].qty, 2);
    assert.equal((await a('card?id=sample')).note, 'private note');
    await a('holding', { ...add, delta: 1 }, 409);
    await b('admin/reviews', undefined, 403);
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const ended = once(child, 'exit');
      child.kill();
      await ended;
    }
    rmSync(dir, { recursive: true, force: true });
  }
});
