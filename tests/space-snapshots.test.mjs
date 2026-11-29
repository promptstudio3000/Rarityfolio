// The daily value point of own collections (server/collections.mjs snapshotSpaces, called from the
// daily job in server/main.mjs): the Hodnota chart of a collection reads space_snapshots.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'rf-space-snap-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { db, run } = await import('../server/db.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');
const { snapshotSpaces } = await import('../server/collections.mjs');
const call = (key, u, b = {}, q = {}) => routes.get(key).fn({ u, b, q });
let u;
before(() => {
  u = Number(run("INSERT INTO users(handle,password) VALUES('snap','x')").lastInsertRowid);
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('one value point per collection and day; a second run the same day updates it', () => {
  const sp = call('POST collections', u, { name: 'Odznaky', preset: 'pins' }).id;
  call('POST items', u, { space: sp, title: 'A', qty: 2, est_amount: 100, est_currency: 'CZK' });
  snapshotSpaces('2026-11-28');
  call('POST items', u, { space: sp, title: 'B', est_amount: 50, est_currency: 'CZK' });
  snapshotSpaces('2026-11-29');
  snapshotSpaces('2026-11-29');
  const { history } = call('GET collection/value', u, {}, { sp, currency: 'CZK' });
  assert.deepEqual(
    history.map((h) => [h.day, h.amount, h.items]),
    [
      ['2026-11-28', 200, 1],
      ['2026-11-29', 250, 2],
    ],
  );
});
