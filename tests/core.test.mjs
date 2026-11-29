import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
const dir = mkdtempSync(join(tmpdir(), 'poke-test-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { db, run, one, all, albumFor, transaction, changeQuantity } =
  await import('../server/db.mjs');
const { upsertSet, importRows, resolveReview } = await import('../server/importer.mjs');
const { cardList, dashboard, cardDetail } = await import('../server/catalog.mjs');
const { listing, propose, settle } = await import('../server/market.mjs');
const src = 'https://example.test/fixture';
const set = (id, code) => ({ id, code, name: id, series: 'Test', source: src });
const card = (id, set_id, number) => ({ kind: 'card', id, set_id, number, name: id, source: src });
const print = (id, card_id, variant, extra = {}) => ({
  kind: 'printing',
  id,
  card_id,
  variant,
  source: src,
  ...extra,
});
before(() => {
  for (const s of [
    set('a', 'ASC'),
    set('b', 'BLK'),
    set('w', 'WHT'),
    set('m', 'MEG'),
    set('mp', 'MEP'),
  ])
    upsertSet(s);
  for (const handle of ['Alice', 'Bob']) {
    const uid = Number(
      run("INSERT INTO users(handle,password,visible) VALUES(?,'x',1)", handle).lastInsertRowid,
    );
    run("INSERT INTO albums(user_id,name) VALUES(?,'One')", uid);
  }
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});
test('private inventories, partial/missing/complete and exact copy semantics', () => {
  const rows = [
    card('A', 'a', '1'),
    card('B', 'a', '2'),
    print('AN', 'A', 'Normal'),
    print('AR', 'A', 'Reverse'),
    print('BH', 'B', 'Holo'),
  ];
  const report = importRows('inventory', rows);
  assert.equal(report.new_cards, 2);
  assert.equal(report.new_printings, 3);
  changeQuantity(1, 'AN', albumFor(1), 2);
  let d = dashboard(1);
  assert.deepEqual([d.totals.copies, d.totals.owned, d.totals.owned_prints], [2, 1, 1]);
  assert.equal(dashboard(2).totals.copies, 0);
  assert.throws(() => albumFor(2, albumFor(1)));
  assert.deepEqual(
    cardList(1, { set: 'a', mode: 'missing' }).rows.map((c) => c.id),
    ['B'],
  );
  assert.deepEqual(
    cardList(1, { set: 'a', mode: 'missingPrints' }).rows.flatMap((c) =>
      c.missing.map((p) => p.id),
    ),
    ['AR', 'BH'],
  );
  assert.deepEqual(
    cardList(1, { set: 'a', mode: 'partial' }).rows.map((c) => c.id),
    ['A'],
  );
  changeQuantity(1, 'AR', albumFor(1), 1);
  assert.deepEqual(
    cardList(1, { set: 'a', mode: 'complete' }).rows.map((c) => c.id),
    ['A'],
  );
  assert.equal(importRows('inventory', rows).unchanged, 5);
  assert.equal(dashboard(1).totals.copies, 3);
});
test('per-card evidence, quarantine, stamps, Staff and source aliases', () => {
  const rows = [
    card('black', 'b', '1'),
    card('white', 'w', '1'),
    card('mega', 'm', '1'),
    card('promo', 'mp', '1'),
    print('staff', 'promo', 'Prerelease Staff'),
    print('pre', 'promo', 'Prerelease'),
    print('stamp', 'promo', 'GameStop stamped'),
    print('cos', 'promo', 'Cosmos'),
    print('missing', 'mega', 'unknown'),
    print('inval', 'black', 'Energy Ball'),
    print('extra', 'white', 'Master Ball', { source: '' }),
    print('energy', 'A', 'Energy Ball'),
  ];
  assert.equal(importRows('rules', rows).unmatched, 3);
  assert.equal(cardDetail(1, 'black').printings.length, 0);
  assert.deepEqual(
    cardDetail(1, 'promo')
      .printings.map((p) => p.variant)
      .sort(),
    ['Cosmos', 'GameStop stamped', 'Prerelease', 'Prerelease Staff'],
  );
  assert.equal(cardDetail(1, 'mega').printings.length, 0);
  assert.equal(one("SELECT count(*) n FROM reviews WHERE state='open'").n, 3);
  importRows('rules', rows);
  assert.equal(one("SELECT count(*) n FROM reviews WHERE state='open'").n, 3);
  const rid = one("SELECT id FROM reviews WHERE source_key='missing'").id;
  assert.throws(() => resolveReview(rid, 'pre'));
  importRows('verified', [print('mega-holo', 'mega', 'Holo')]);
  resolveReview(rid, 'mega-holo');
  assert.equal(importRows('rules', [{ ...rows[8], description: 'refreshed' }]).merged, 1);
  importRows('rules', rows);
  assert.equal(one("SELECT count(*) n FROM reviews WHERE state='open'").n, 2);
  assert.equal(importRows('alias', [print('pre2', 'promo', 'Prerelease')]).merged, 1);
});
test('trade settlement moves only available copies atomically', () => {
  changeQuantity(2, 'BH', albumFor(2), 1);
  listing(2, { printing: 'BH', kind: 'offer', qty: 1 });
  const p = propose(1, { give: 'AN', give_qty: 1, want: 'BH', want_qty: 1, recipient: 2 });
  assert.throws(() => settle(1, { id: p.id, action: 'accept' }));
  settle(2, { id: p.id, action: 'accept' });
  assert.equal(cardDetail(1, 'B').printings[0].qty, 1);
  assert.equal(cardDetail(2, 'A').printings.find((p) => p.id === 'AN').qty, 1);
  assert.throws(() => settle(2, { id: p.id, action: 'accept' }));
});
test('backup and restore preserve inventory, evidence and review rows', () => {
  const b = join(dir, 'backup.sqlite'),
    r = join(dir, 'restored.sqlite');
  for (const argv of [
    ['backup', b],
    ['restore-copy', b, r],
  ]) {
    const res = spawnSync(process.execPath, ['scripts/manage.mjs', ...argv], { encoding: 'utf8' });
    assert.equal(res.status, 0, res.stderr);
  }
  const { constructor: DB } = db;
  const restored = new DB(r, { readOnly: true });
  for (const table of ['holdings', 'printings', 'reviews', 'import_rows', 'notes', 'trades']) {
    assert.deepEqual(
      restored.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all(),
      all('SELECT * FROM ' + table + ' ORDER BY rowid'),
    );
  }
  restored.close();
});
test('failed upstream never replaces a valid catalogue', async () => {
  const { fetchImport } = await import('../server/remote-import.mjs');
  const count = one('SELECT count(*) n FROM cards').n;
  for (const response of [
    new Response('maintenance', { status: 502 }),
    new Response('<html/>', { headers: { 'Content-Type': 'text/html' } }),
    new Response('[', { headers: { 'Content-Type': 'application/json' } }),
  ]) {
    await assert.rejects(() => fetchImport(src, async () => response));
  }
  assert.equal(one('SELECT count(*) n FROM cards').n, count);
  assert.deepEqual(await fetchImport(src, async () => Response.json([])), []);
});
test('historic identity regressions with controlled source fixtures', () => {
  const rows = [
    card('sord', 'b', '135'),
    card('pika', 'm', '25'),
    card('nidoran-f', 'w', '10'),
    card('nidoran-m', 'w', '11'),
  ];
  rows[0].name = 'Sordward & Shielbert';
  rows[1].name = 'Pikachu';
  rows[2].name = rows[3].name = 'Nidoran';
  rows.push(
    print('sord-N', 'sord', 'Normal'),
    print('sord-R', 'sord', 'Reverse'),
    print('pika-h', 'pika', 'Holo'),
    print('pika-h-again', 'pika', 'Holo'),
    print('female', 'nidoran-f', 'Normal'),
    print('male', 'nidoran-m', 'Normal'),
  );
  const report = importRows('historic-fixture', rows);
  assert.equal(report.merged, 1);
  assert.equal(cardDetail(1, 'sord').printings.length, 2);
  assert.equal(cardList(1, { q: 'Nidoran' }).total, 2);
  assert.equal(
    importRows('historic-fixture', [
      { kind: 'review', id: 'drops-a', name: 'Drops in the Ocean' },
      { kind: 'review', id: 'drops-b', name: 'Drops in the Ocean' },
    ]).unmatched,
    2,
  );
  assert.equal(cardList(1, { q: 'Drops in the Ocean' }).total, 0);
});
test('advisor distinguishes verified outcomes and unknown odds, and watch prices retain their currency', async () => {
  const { advisor, watch, radar } = await import('../server/market.mjs'),
    { priceRow } = await import('../server/seed.mjs');
  const base = { pool_sets: ['a'], guaranteed: [{ printing_id: 'AN', name: 'A' }] };
  const insert = (id, data) =>
    run(
      'INSERT INTO products VALUES(?,?,?,?,?,?,?,?)',
      id,
      id,
      'Test',
      'a',
      '',
      '',
      src,
      JSON.stringify(data),
    );
  insert('sealed', base);
  assert.equal(advisor(1, 'sealed').estimates, null);
  insert('probability-fixture', {
    ...base,
    odds: {
      packs: 2,
      currency: 'EUR',
      source: src,
      outcomes: [
        { printing_id: 'AN', p: 0.5, value: 2 },
        { printing_id: 'mega-holo', p: 0.5, value: 4 },
      ],
    },
  });
  const estimate = advisor(1, 'probability-fixture').estimates;
  assert.equal(estimate.at_least_one_missing, 0.75);
  assert.equal(estimate.expected, 6);
  priceRow({
    product_id: 'sealed',
    currency: 'EUR',
    amount: 10,
    observed: '2026-01-01',
    source: src,
  });
  watch(1, { kind: 'product', target: 'sealed', on: true });
  priceRow({
    product_id: 'sealed',
    currency: 'EUR',
    amount: 9,
    observed: '2026-02-01',
    source: src,
  });
  priceRow({
    product_id: 'sealed',
    currency: 'USD',
    amount: 100,
    observed: '2026-02-02',
    source: src,
  });
  const result = radar(1).watched[0];
  assert.equal(result.old_price, 10);
  assert.equal(result.latest.amount, 9);
});
test('source alias retains downstream printing links and does not merge by name alone', () => {
  const same = { ...card('alias_sord', 'b', '135'), name: 'Sordward & Shielbert' };
  const rows = [same, print('alias_R', 'alias_sord', 'Reverse')];
  assert.equal(importRows('second provider', rows).merged, 2);
  assert.equal(importRows('second provider', rows).merged, 2);
  const other = { ...same, id: 'uncertain_sord', source: 'https://other.test/row' };
  assert.equal(importRows('candidate', [other]).unmatched, 1);
  assert.equal(cardList(1, { q: 'Sordward' }).total, 1);
});

test('catalogue sorting orders the complete selection before paging and prices the selected printing', () => {
  upsertSet(set('sorting', 'SORT'));
  const entries = [
    ['sortZ', '2'],
    ['sortY', '10'],
    ['sortX', 'TG2'],
    ['sortW', 'TG10'],
  ];
  importRows(
    'sort fixture',
    entries
      .flatMap(([id, num]) => [card(id, 'sorting', num), print(id + 'N', id, 'Normal')])
      .concat([print('sortZH', 'sortZ', 'Holo')]),
  );
  const now = new Date().toISOString(),
    old = new Date(Date.now() - 3 * 86400000).toISOString();
  for (const [printing, amount, at, available, currency] of [
    ['sortZN', 100, now, 1, 'CZK'],
    ['sortZH', 3, now, 1, 'CZK'],
    ['sortYN', 12, now, 1, 'CZK'],
    ['sortXN', 1, old, 1, 'CZK'],
    ['sortWN', 1, now, 0, 'CZK'],
    ['sortWN', 2, now, 1, 'EUR'],
  ])
    run(
      'INSERT INTO seller_offers VALUES(?,?,?,?,?,?,?,?,?)',
      src + '/' + printing + currency,
      'Shop',
      printing,
      printing,
      amount,
      currency,
      'NM',
      at,
      available,
    );
  const search = (q) => cardList(1, { set: 'sorting', ...q }).rows;
  assert.deepEqual(
    search({ sort: 'number', limit: 2, page: 2 }).map((c) => c.number),
    ['TG2', 'TG10'],
  );
  assert.deepEqual(
    search({ sort: 'number-desc', limit: 2 }).map((c) => c.number),
    ['TG10', 'TG2'],
  );
  assert.deepEqual(
    search({ sort: 'az' }).map((c) => c.id),
    ['sortW', 'sortX', 'sortY', 'sortZ'],
  );
  assert.deepEqual(
    search({ sort: 'ask-low', variant: 'Normal' }).map((c) => c.ask_czk),
    [12, 100, null, null],
  );
  assert.deepEqual(
    search({ sort: 'ask-high' }).map((c) => c.ask_czk),
    [12, 3, null, null],
  );
  changeQuantity(1, 'sortYN', albumFor(1), 2);
  changeQuantity(1, 'sortZN', albumFor(1), 1);
  assert.deepEqual(
    search({ mode: 'owned', album: albumFor(1), sort: 'copies' }).map((c) => c.copies),
    [2, 1],
  );
  assert.deepEqual(
    search({ mode: 'owned', album: albumFor(1), sort: 'ask-low' }).map((c) => c.ask_czk),
    [12, 100],
  );
  assert.deepEqual(
    search({ mode: 'missingPrints', variant: 'Holo', sort: 'ask-low' }).map((c) => c.ask_czk),
    [3],
  );
  // Market price sorts: newest USD reference per printing, otherwise EUR; the tile gets that price.
  for (const [printing, amount, currency, observed] of [
    ['sortYN', 15, 'USD', '2026-11-20T10:00:00.000Z'],
    ['sortYN', 99, 'USD', '2026-10-01T10:00:00.000Z'],
    ['sortZN', 10, 'EUR', '2026-11-20T10:00:00.000Z'],
    ['sortZH', 2, 'USD', '2026-11-20T10:00:00.000Z'],
  ])
    run(
      'INSERT INTO prices(printing_id,amount,currency,observed,source) VALUES(?,?,?,?,?)',
      printing,
      amount,
      currency,
      observed,
      src + '/price/' + printing,
    );
  const high = search({ sort: 'price-high' });
  assert.deepEqual(high.map((c) => c.id).slice(0, 2), ['sortY', 'sortZ']);
  assert.deepEqual(high.slice(2).map((c) => c.sort_price), [null, null]);
  assert.deepEqual([high[0].sort_price.amount, high[0].sort_price.currency], [15, 'USD']);
  assert.deepEqual([high[1].sort_price.amount, high[1].sort_price.currency], [10, 'EUR']);
  const low = search({ sort: 'price-low' });
  assert.deepEqual(low.map((c) => c.id).slice(0, 2), ['sortZ', 'sortY']);
  assert.equal(low[0].sort_price.label, 'Holo');
  // In the collection only owned printings count: sortZ is owned as Normal (10 EUR), not Holo (2 USD).
  const ownedLow = search({ mode: 'owned', album: albumFor(1), sort: 'price-low' });
  assert.deepEqual(ownedLow.map((c) => c.id), ['sortZ', 'sortY']);
  assert.deepEqual([ownedLow[0].sort_price.amount, ownedLow[0].sort_price.currency], [10, 'EUR']);
  assert.deepEqual(
    search({ mode: 'owned', variant: 'Normal', sort: 'price-high' }).map((c) => c.id),
    ['sortY', 'sortZ'],
  );
});
