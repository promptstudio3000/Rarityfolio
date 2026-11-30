import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'poke-value-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { db, run, one, changeQuantity } = await import('../server/db.mjs');
const { upsertSet, importRows } = await import('../server/importer.mjs');
const { saveCopy } = await import('../server/v2/copies.mjs');
const { valueReport, sealedList } = await import('../server/v2/value.mjs');
const { v2 } = await import('../server/v2/index.mjs');

const src = 'https://example.test/fixture';
let u, a1, a2;
before(() => {
  upsertSet({ id: 'vs', code: 'VS', name: 'Value Set', series: 'Test', source: src });
  importRows('fixture', [
    { kind: 'card', id: 'vs-1', set_id: 'vs', number: '1', name: 'Pikachu', source: src },
    { kind: 'printing', id: 'vs-1:N', card_id: 'vs-1', variant: 'Normal', source: src },
    { kind: 'card', id: 'vs-2', set_id: 'vs', number: '2', name: 'Eevee', source: src },
    { kind: 'printing', id: 'vs-2:N', card_id: 'vs-2', variant: 'Normal', source: src },
  ]);
  u = Number(run("INSERT INTO users(handle,password) VALUES('misty','x')").lastInsertRowid);
  a1 = Number(run("INSERT INTO albums(user_id,name) VALUES(?,'A')", u).lastInsertRowid);
  a2 = Number(run("INSERT INTO albums(user_id,name) VALUES(?,'B')", u).lastInsertRowid);
  const price = (printing, amount, currency, observed) =>
    run('INSERT INTO prices(printing_id,amount,currency,observed,source) VALUES(?,?,?,?,?)', printing, amount, currency, observed, src);
  price('vs-1:N', 10, 'USD', '2026-11-01');
  price('vs-1:N', 12, 'USD', '2026-11-20'); // newest USD wins
  price('vs-1:N', 9, 'EUR', '2026-11-21'); // EUR only when no USD exists
  price('vs-2:N', 2, 'EUR', '2026-11-20');
  run(
    "INSERT INTO products(id,name,kind,set_id,image,released,source,details) VALUES('box','Value Box','Booster Box','vs','',NULL,?,'{}')",
    src,
  );
  run("INSERT INTO prices(product_id,amount,currency,observed,source) VALUES('box',100,'USD','2026-11-20',?)", src);
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('value and profit in USD by binder and set, purchases only where recorded', () => {
  changeQuantity(u, 'vs-1:N', a1, 2);
  changeQuantity(u, 'vs-2:N', a2, 1);
  saveCopy(u, { printing: 'vs-1:N', album: a1, price: 5, currency: 'USD' });
  saveCopy(u, { printing: 'vs-1:N', album: a1, price: 20, currency: 'USD' });
  const r = valueReport(u, 'USD');
  assert.equal(r.totals.copies, 3);
  assert.equal(r.totals.costCopies, 2);
  assert.equal(r.totals.cost, 25);
  assert.equal(r.totals.costValue, 24);
  assert.equal(r.totals.pl, -1);
  // 2 × 12 USD + Eevee (EUR only, converted when a fresh ČNB rate exists).
  assert.ok(r.totals.value >= 24);
  assert.equal(r.albums.find((x) => x.name === 'A').value, 24);
  assert.equal(r.gainers[0].pl, 7);
  assert.equal(r.losers[0].pl, -8);
  assert.equal(r.sets[0].code, 'VS');
});

test('sealed products: add, value, open one, edit and remove', async () => {
  const call = (path, b) => v2({ method: 'POST' }, {}, path, {}, b, { id: u, password: 'x' });
  await assert.rejects(call('sealed', { product: 'nope', qty: 1 }), /product_not_found/);
  const { id } = await call('sealed', { product: 'box', qty: 2, price: '80', currency: 'USD', acquired: '2026-10-01' });
  let list = sealedList(u, 'USD');
  assert.equal(list[0].unit, 100);
  assert.equal(list[0].pl, 40);
  assert.equal(valueReport(u, 'USD').sealed.value, 200);
  await call('sealed-open', { id });
  list = sealedList(u, 'USD');
  assert.equal(list[0].qty, 1);
  assert.equal(list[0].opened, 1);
  await call('sealed', { id, qty: 3, price: '', note: 'gift' });
  assert.equal(one('SELECT price_amount p FROM sealed_items WHERE id=?', id).p, null);
  await call('sealed-remove', { id });
  assert.equal(sealedList(u, 'USD').length, 0);
});

test('a purchase without a market price is not a 100 % loss (M01)', () => {
  const v = Number(run("INSERT INTO users(handle,password) VALUES('m01','x')").lastInsertRowid);
  const album = Number(run("INSERT INTO albums(user_id,name) VALUES(?,'M')", v).lastInsertRowid);
  importRows('fixture', [
    { kind: 'card', id: 'vs-3', set_id: 'vs', number: '3', name: 'Unpriced', source: src },
    { kind: 'printing', id: 'vs-3:N', card_id: 'vs-3', variant: 'Normal', source: src },
  ]);
  changeQuantity(v, 'vs-3:N', album, 1);
  saveCopy(v, { printing: 'vs-3:N', album, price: 100, currency: 'USD' });
  let r = valueReport(v, 'USD');
  assert.equal(r.totals.cost, 100);
  assert.equal(r.totals.costCopies, 1);
  assert.equal(r.totals.plCopies, 0);
  assert.equal(r.totals.pl, null);
  assert.equal(r.totals.plPct, null);
  // A mixed collection: profit only over the copy with both prices.
  changeQuantity(v, 'vs-1:N', album, 1);
  saveCopy(v, { printing: 'vs-1:N', album, price: 10, currency: 'USD' });
  r = valueReport(v, 'USD');
  assert.deepEqual([r.totals.costCopies, r.totals.plCopies, r.totals.cost, r.totals.plCost, r.totals.pl], [2, 1, 110, 10, 2]);
  assert.equal(r.totals.plPct, 0.2);
});
