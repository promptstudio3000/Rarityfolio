// Change history over HTTP: each POST becomes one change, its id comes back in a header, and the
// journal API reverts it. Runs the real server (the triggers live on its connection only).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

test('every collection edit can be undone through /api/journal', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'poke-journal-http-'));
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
    const client = () => {
      let cookie = '';
      return async (path, data, code = 200) => {
        const res = await fetch(addr + '/api/' + path, {
          method: data === undefined ? 'GET' : 'POST',
          headers: { Cookie: cookie, 'Content-Type': 'application/json' },
          body: data === undefined ? undefined : JSON.stringify(data),
        });
        if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
        const body = await res.json();
        assert.equal(res.status, code, JSON.stringify(body));
        return { body, change: Number(res.headers.get('x-pokelandia-change')) || null };
      };
    };
    const a = client(),
      b = client();
    // Creating an account (and its first binder) is not a change of the history.
    assert.equal((await a('start', {})).change, null);
    await b('start', {});
    assert.deepEqual((await a('journal')).body.items, []);
    const album = (await a('album', { name: 'Special' })).body.id;
    const add = await a('holding', { printing: 'sample-R', album, delta: 3, key: 'k1' });
    assert.ok(add.change);
    // A replayed request writes nothing and reports no change.
    assert.equal((await a('holding', { printing: 'sample-R', album, delta: 3, key: 'k1' })).change, null);
    const misclick = await a('remove-printing', { album, printing: 'sample-R', expected: 3 });
    assert.ok(misclick.change > add.change);
    const qty = async () => (await a('inventory')).body.items.find((i) => i.printing_id === 'sample-R')?.qty || 0;
    assert.equal(await qty(), 0);

    const list = (await a('journal')).body.items;
    assert.deepEqual(
      list.map((c) => [c.kind, c.can]),
      [
        ['remove-printing', 'undo'],
        ['holding', 'undo'],
        ['album', 'undo'],
      ],
    );
    assert.equal(list[0].items[0].card.name, 'Sample');

    // Another collector sees nothing and cannot revert it.
    assert.deepEqual((await b('journal')).body.items, []);
    await b('journal/undo', { id: misclick.change }, 404);

    const undo = await a('journal/undo', { id: misclick.change });
    assert.equal(undo.body.ok, true);
    assert.equal(undo.change, null);
    assert.equal(await qty(), 3);
    assert.equal(undo.body.item.can, 'redo');
    assert.equal((await a('journal/redo', { id: misclick.change })).body.ok, true);
    assert.equal(await qty(), 0);
    // ⌘Z: the newest active change.
    assert.equal((await a('journal/undo', { last: true })).body.item.id, misclick.change);
    assert.equal(await qty(), 3);
    await a('journal/undo', { id: 'x' }, 400);
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      const ended = once(child, 'exit');
      child.kill();
      await ended;
    }
    rmSync(dir, { recursive: true, force: true });
  }
});
