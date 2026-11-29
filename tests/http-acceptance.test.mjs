// Account and ownership acceptance over HTTP: guest copies carry over, re-login sees the same printing and count.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

test('guest collection carries over; another copy, printing and album survive re-login', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'poke-http-acceptance-'));
  process.env.RARITYFOLIO_DB = join(dir, 'test.sqlite');
  const { db } = await import('../server/db.mjs');
  const { upsertSet, importRows } = await import('../server/importer.mjs');
  const source = 'https://example.test/fixture';
  upsertSet({ id: 'test', code: 'TST', name: 'Test', series: 'Test', source });
  importRows('test', [
    { kind: 'card', id: 'pika', set_id: 'test', name: 'Pikachu', number: '25', source },
    { kind: 'printing', id: 'pika-N', card_id: 'pika', variant: 'Normal', source },
    { kind: 'printing', id: 'pika-R', card_id: 'pika', variant: 'Reverse', source },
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
      return async (path, data, code = 200, headers = {}) => {
        const res = await fetch(addr + '/api/' + path, {
          method: data === undefined ? 'GET' : 'POST',
          headers: { Cookie: cookie, 'Content-Type': 'application/json', ...headers },
          body: data === undefined ? undefined : JSON.stringify(data),
        });
        if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
        const result = await res.json();
        assert.equal(res.status, code, JSON.stringify(result));
        return result;
      };
    }
    const a = client(),
      credentials = { handle: 'Collector', password: 'deset-znaku-789', terms: true };
    await a('start', {});
    const album = (await a('options')).albums[0].id;
    const add = (key, delta = 1) => a('holding', { printing: 'pika-R', album, delta, key });
    await add('first-copy');
    assert.equal((await a('cards?mode=missing')).total, 0);
    assert.deepEqual(
      (await a('cards?mode=missingPrints')).rows[0].missing.map((p) => p.id),
      ['pika-N'],
    );
    await add('second-copy');
    await a('register', credentials);
    await a('logout', {});
    assert.equal((await a('dashboard')).totals.copies, 0);
    await a('login', { ...credentials, handle: 'collector' });
    const [item] = (await a('inventory')).items;
    assert.deepEqual(
      [item.card_id, item.printing_id, item.variant, item.qty, item.album],
      ['pika', 'pika-R', 'Reverse', 2, 'Binder 01'],
    );
    const { copies, owned, owned_prints } = (await a('dashboard')).totals;
    assert.deepEqual([copies, owned, owned_prints], [2, 1, 1]);
    assert.deepEqual(
      (await a('card?id=pika')).printings.map((p) => [p.id, p.qty]),
      [
        ['pika-N', 0],
        ['pika-R', 2],
      ],
    );
    // Malformed or foreign origins are refused, not server errors.
    for (const origin of ['null', 'https://elsewhere.example'])
      await a('note', { card: 'pika', note: 'x' }, 403, { Origin: origin });
    // Catalogue paging stays bounded for anonymous callers too.
    const anon = client();
    const page = await anon('cards?limit=100000&page=-4');
    assert.deepEqual([page.limit, page.page, page.total], [96, 1, 1]);
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const ended = once(child, 'exit');
      child.kill();
      await ended;
    }
    rmSync(dir, { recursive: true, force: true });
  }
});
