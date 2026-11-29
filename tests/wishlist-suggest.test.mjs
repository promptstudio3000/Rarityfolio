// Hlídám → Návrhy (server/wishlist.mjs): the printings missing from sets the collector has started
// come first, before the rest of the catalogue from the newest set down.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'rf-wish-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { db, run, albumFor, changeQuantity } = await import('../server/db.mjs');
const { upsertSet, importRows } = await import('../server/importer.mjs');
const { wishlist } = await import('../server/wishlist.mjs');
const src = 'https://example.test/fixture';
let u;
before(() => {
  upsertSet({ id: 'old', code: 'OLD', name: 'Old set', series: 'Test', released: '2001-01-01', source: src });
  upsertSet({ id: 'new', code: 'NEW', name: 'New set', series: 'Test', released: '2025-01-01', source: src });
  const card = (id, set_id, number) => ({ kind: 'card', id, set_id, number, name: id, source: src });
  const print = (id, card_id) => ({ kind: 'printing', id, card_id, variant: 'Normal', source: src });
  importRows('inventory', [
    card('o1', 'old', '1'),
    card('o2', 'old', '2'),
    card('n1', 'new', '1'),
    print('o1n', 'o1'),
    print('o2n', 'o2'),
    print('n1n', 'n1'),
  ]);
  u = Number(run("INSERT INTO users(handle,password) VALUES('wish','x')").lastInsertRowid);
  run("INSERT INTO albums(user_id,name) VALUES(?,'One')", u);
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('suggestions: newest set first for a newcomer, the started set first for a collector', () => {
  const first = () => wishlist(u, { tab: 'suggest' }).rows.map((r) => r.printing);
  assert.deepEqual(first(), ['n1n', 'o1n', 'o2n'], 'nothing collected yet: newest set first');
  changeQuantity(u, 'o1n', albumFor(u), 1);
  assert.deepEqual(first(), ['o2n', 'n1n'], 'the missing printing of the started old set comes first');
  assert.equal(wishlist(u, { tab: 'suggest' }).total, 2);
});
