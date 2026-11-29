import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'poke-assignment-'));
process.env.RARITYFOLIO_DB = join(dir, 'test.sqlite');
const { run, one, all, db } = await import('../server/db.mjs');
const { unidentified, sourceItem, assignSource, reconcile } =
  await import('../server/identification.mjs');
test('source assignments can split across binders, respect ownership, and retry exactly once', () => {
  for (const handle of ['owner', 'other']) run('INSERT INTO users(handle) VALUES(?)', handle);
  for (const [user, name] of [
    [1, 'One'],
    [1, 'Two'],
    [2, 'Other'],
  ])
    run('INSERT INTO albums(user_id,name) VALUES(?,?)', user, name);
  run("INSERT INTO sets VALUES('s','S','Set','Series','','','https://example.test')");
  run("INSERT INTO cards VALUES('c','s','1','Pika','','','','https://example.test')");
  for (const v of ['Normal', 'Holo']) {
    run('INSERT INTO variants VALUES(?)', v);
    run(
      "INSERT INTO printings(id,card_id,variant,source) VALUES(?,'c',?,'https://example.test')",
      v,
      v,
    );
  }
  for (const id of ['100', '101', '102'])
    run(
      "INSERT INTO external_items VALUES(1,?,2,1,'Pika','Set','1','Gloss',3,'https://example.test',NULL,'variant')",
      id,
    );
  const k = { source_card: '100', source_variant: 2, source_lang: 1 };
  const args = {
    ...k,
    expected_remaining: 3,
    request_key: 'step1',
    qty: 1,
    album: 2,
    printing: 'Normal',
  };
  assert.throws(() => sourceItem(2, k), /source_item_not_found/);
  assert.equal(unidentified(2).copies, 0);
  assert.throws(() => assignSource(1, { ...args, album: 3 }), /album_not_found/);
  assert.throws(() => assignSource(1, { ...args, qty: 4 }), /assignment_changed/);
  assert.throws(() => assignSource(1, { ...args, printing: 'invented' }), /printing_not_found/);
  assert.equal(unidentified(1).copies, 9);
  assignSource(1, args);
  assignSource(1, args);
  assert.equal(sourceItem(1, k).remaining, 2);
  assert.throws(() => assignSource(1, { ...args, qty: 2 }), /assignment_changed/);
  assert.throws(() => assignSource(1, { ...args, request_key: 'stale' }), /assignment_changed/);
  for (const [id, label] of [
    ['100', 'Gloss'],
    ['101', 'Gloss'],
    ['102', 'other label'],
  ])
    run("INSERT INTO collector_bindings VALUES(?,2,1,?,'Holo','https://example.test')", id, label);
  assert.deepEqual(reconcile(1), { rows: 1, copies: 3 });
  assert.deepEqual(reconcile(1), { rows: 0, copies: 0 });
  assert.equal(unidentified(1, { q: 'Pika', page: 999 }).copies, 5);
  assert.equal(unidentified(1, { q: '%' }).copies, 0);
  assignSource(1, {
    ...args,
    expected_remaining: 2,
    request_key: 'step2',
    qty: 2,
    album: 1,
    printing: 'Holo',
  });
  assert.equal(sourceItem(1, k).printing_id, null);
  assert.equal(sourceItem(1, k).reason, 'matched');
  assert.equal(unidentified(1).copies, 3);
  assert.equal(one('SELECT sum(qty) n FROM holdings').n, 6);
  assert.equal(all('SELECT * FROM external_allocations').length, 3);
  db.close();
  rmSync(dir, { recursive: true, force: true });
});
