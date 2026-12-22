// Price history (change points), collection value, daily snapshots and the live TCGCSV refresh.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const dir = mkdtempSync(join(tmpdir(), 'poke-portfolio-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
process.env.RARITYFOLIO_DATA = dir;
const { run, one, albumFor, changeQuantity } = await import('../server/db.mjs');
const { upsertSet, importRows } = await import('../server/importer.mjs');
const { recordHistory, weekAverage, historyFromPrices, cardHistory, importHistoryFile, refreshLive, pragueDay } = await import('../server/price-history.mjs');
const { portfolioHistory, portfolioSummary, snapshotAll } = await import('../server/portfolio.mjs');

const src = 'https://example.test/portfolio';
upsertSet({ id: 'pf', code: 'PF', name: 'Portfolio set', series: 'Test', released: '2026-01-01', source: src });
importRows('portfolio-test', [
  { kind: 'card', id: 'pf-1', set_id: 'pf', number: '1', name: 'Alpha', source: src + '/1' },
  { kind: 'card', id: 'pf-2', set_id: 'pf', number: '2', name: 'Beta', source: src + '/2' },
  { kind: 'printing', id: 'pf-1:N', card_id: 'pf-1', variant: 'Normal', source: src + '/1n' },
  { kind: 'printing', id: 'pf-1:R', card_id: 'pf-1', variant: 'Reverse', source: src + '/1r' },
  { kind: 'printing', id: 'pf-2:H', card_id: 'pf-2', variant: 'Holo', source: src + '/2h' },
]);
run("INSERT INTO users(handle,password) VALUES('Owner','x:y')");
const user = one("SELECT id FROM users WHERE handle='Owner'").id;
run("INSERT INTO albums(user_id,name) VALUES(?,'Binder')", user);
changeQuantity(user, 'pf-1:N', albumFor(user), 2);
changeQuantity(user, 'pf-2:H', albumFor(user), 1);

test('history keeps change points of at least 1 % and reaches the newest covered day', () => {
  recordHistory([
    { printing_id: 'pf-1:N', day: '2026-01-01', amount: 10 },
    { printing_id: 'pf-1:N', day: '2026-01-02', amount: 10.05 }, // 0.5 %: not stored
    { printing_id: 'pf-1:N', day: '2026-01-03', amount: 12 },
    { printing_id: 'pf-2:H', day: '2026-01-02', amount: 100 },
    { printing_id: 'pf-2:H', day: '2026-01-05', amount: 80 },
  ]);
  const h = cardHistory('pf-1');
  assert.deepEqual(h.series['pf-1:N'], [
    ['2026-01-01', 10],
    ['2026-01-03', 12],
    ['2026-01-05', 12],
  ]);
  assert.equal(h.last, '2026-01-05');
});

test('current holdings are valued per day with carried-forward prices', async () => {
  const p = await portfolioHistory(user, 'USD');
  const byDay = Object.fromEntries(p.current.map((x) => [x.day, x.usd]));
  assert.equal(byDay['2026-01-01'], 20); // 2 × 10
  assert.equal(byDay['2026-01-02'], 120); // 2 × 10 + 100
  assert.equal(byDay['2026-01-03'], 124); // 2 × 12 + 100
  assert.equal(byDay['2026-01-05'], 104); // 2 × 12 + 80
  assert.equal(p.current.at(-1).priced, 3);
});

test('a collection change patches the ready series without a rebuild', async () => {
  changeQuantity(user, 'pf-1:N', albumFor(user), 1); // 3 copies now
  const p = await portfolioHistory(user, 'USD');
  const byDay = Object.fromEntries(p.current.map((x) => [x.day, x.usd]));
  assert.equal(byDay['2026-01-01'], 30);
  assert.equal(byDay['2026-01-05'], 116); // 3 × 12 + 80
  changeQuantity(user, 'pf-1:N', albumFor(user), -1);
  const back = Object.fromEntries((await portfolioHistory(user, 'USD')).current.map((x) => [x.day, x.usd]));
  assert.equal(back['2026-01-05'], 104);
});

test('collection value uses the newest reference price and records one snapshot per day', async () => {
  run("INSERT INTO prices(printing_id,amount,currency,observed,source) VALUES('pf-1:N',5,'USD','2026-02-01T00:00:00Z',?)", src);
  run("INSERT INTO prices(printing_id,amount,currency,observed,source) VALUES('pf-1:N',7,'USD','2026-02-02T00:00:00Z',?)", src);
  run("INSERT INTO prices(printing_id,amount,currency,observed,source) VALUES('pf-2:H',90,'USD','2026-02-02T00:00:00Z',?)", src);
  const s = portfolioSummary(user, 'USD');
  assert.equal(s.usd, 2 * 7 + 90);
  assert.equal(s.priced, 3);
  assert.equal(s.value.currency, 'USD');
  portfolioSummary(user, 'USD');
  assert.equal(snapshotAll(), 1);
  const snaps = (await portfolioHistory(user, 'USD')).actual;
  assert.equal(snaps.length, 1);
  assert.equal(snaps[0].day, pragueDay());
  assert.equal(snaps[0].usd, 104);
});

test('archive file imports change points once per version', async () => {
  writeFileSync(
    join(dir, 'price-history.json.gz'),
    gzipSync(JSON.stringify({ version: 'v1', days: ['2025-12-30', '2025-12-31'], series: [['pf-1', 'Reverse', [[0, 300], [1, 450]]]] })),
  );
  assert.equal(await importHistoryFile(), 2);
  assert.equal(await importHistoryFile(), 0);
  assert.deepEqual(cardHistory('pf-1').series['pf-1:R'][0], ['2025-12-30', 3]);
});

test('live refresh stores the day, adds a changed current price and is idempotent', async () => {
  writeFileSync(join(dir, 'market-ids.json.gz'), gzipSync(JSON.stringify({ 777: [['pf-2', 'Holo', 4242]] })));
  let calls = 0;
  const fetchImpl = async (url) => {
    calls++;
    const body = url.endsWith('last-updated.txt')
      ? '2026-03-01T20:00:00Z'
      : JSON.stringify({ success: true, results: [{ productId: 4242, subTypeName: 'Holofoil', marketPrice: 120 }] });
    return new Response(body, { status: 200 });
  };
  const first = await refreshLive({ fetchImpl, pause: 0 });
  assert.equal(first.saved, 1);
  assert.equal(cardHistory('pf-2').series['pf-2:H'].at(-1)[1], 120);
  // The chart keeps the day's price, the current price is the week's average.
  assert.equal(
    one("SELECT amount FROM prices WHERE printing_id='pf-2:H' AND source LIKE 'https://tcgcsv.com/%' ORDER BY observed DESC LIMIT 1").amount,
    weekAverage('pf-2:H', '2026-03-01'),
  );
  const again = await refreshLive({ fetchImpl, pause: 0 });
  assert.equal(again.skipped, 'current');
  assert.equal(calls, 3);
});

test('a build with a failed group is fetched again and the missing group is saved (M06)', async () => {
  writeFileSync(join(dir, 'market-ids.json.gz'), gzipSync(JSON.stringify({ 777: [['pf-2', 'Holo', 4242]], 888: [['pf-1', 'Reverse', 5151]] })));
  let down = true;
  const urls = [];
  const fetchImpl = async (url) => {
    urls.push(url);
    if (url.endsWith('last-updated.txt')) return new Response('2026-03-02T20:00:00Z', { status: 200 });
    if (url.includes('/888/') && down) return new Response('busy', { status: 503 });
    const results = url.includes('/888/')
      ? [{ productId: 5151, subTypeName: 'Reverse Holofoil', marketPrice: 7 }]
      : [{ productId: 4242, subTypeName: 'Holofoil', marketPrice: 130 }];
    return new Response(JSON.stringify({ success: true, results }), { status: 200 });
  };
  const first = await refreshLive({ fetchImpl, pause: 0 });
  assert.equal(first.failed, 1);
  const holoRows = () => one("SELECT count(*) n FROM prices WHERE printing_id='pf-2:H' AND source LIKE 'https://tcgcsv.com/%'").n;
  const before = holoRows();
  down = false;
  urls.length = 0;
  const second = await refreshLive({ fetchImpl, pause: 0 });
  assert.notEqual(second.skipped, 'current');
  assert.equal(second.failed, 0);
  // Only the missing group was fetched again; the saved one got no second price row.
  assert.ok(!urls.some((u) => u.includes('/777/')));
  assert.equal(holoRows(), before);
  assert.equal(cardHistory('pf-1').series['pf-1:R'].at(-1)[1], 7);
  assert.equal((await refreshLive({ fetchImpl, pause: 0 })).skipped, 'current');
});

test('the day point does not depend on the Japanese switch and drops to zero after selling out (M02)', async () => {
  const { withLanguages } = await import('../server/db.mjs');
  const { snapshot } = await import('../server/portfolio.mjs');
  upsertSet({ id: 'ja-pf', code: 'JPF', name: 'JP set', series: 'Test', released: '2026-01-01', source: src });
  importRows('portfolio-test', [
    { kind: 'card', id: 'ja-pf-1', set_id: 'ja-pf', number: '1', name: 'JP', source: src + '/j1' },
    { kind: 'printing', id: 'ja-pf-1:N', card_id: 'ja-pf-1', variant: 'Normal', source: src + '/j1n' },
  ]);
  run("INSERT INTO users(handle,password) VALUES('M02','x:y')");
  const u = one("SELECT id FROM users WHERE handle='M02'").id;
  run("INSERT INTO albums(user_id,name) VALUES(?,'B')", u);
  changeQuantity(u, 'pf-2:H', albumFor(u), 1);
  changeQuantity(u, 'ja-pf-1:N', albumFor(u), 1);
  run("INSERT INTO prices(printing_id,amount,currency,observed,source) VALUES('ja-pf-1:N',10,'USD','2026-02-02T00:00:00Z',?)", src);
  const point = () => ({ ...one('SELECT usd,copies FROM portfolio_snapshots WHERE user_id=? AND day=?', u, pragueDay()) });
  withLanguages(true, () => snapshot(u));
  const withJp = point();
  withLanguages(false, () => snapshot(u));
  assert.deepEqual(point(), withJp);
  assert.equal(withJp.copies, 2);
  changeQuantity(u, 'pf-2:H', albumFor(u), -1);
  changeQuantity(u, 'ja-pf-1:N', albumFor(u), -1);
  withLanguages(false, () => snapshot(u));
  assert.deepEqual(point(), { usd: 0, copies: 0 });
});

test('the week average weighs each day with the price that held on it, and never becomes history', () => {
  run("DELETE FROM price_history WHERE printing_id='pf-1:N'");
  const put = (day, amount) => run('INSERT INTO price_history(printing_id,day,amount) VALUES(?,?,?)', 'pf-1:N', day, amount);
  put('2026-05-01', 10);
  assert.equal(weekAverage('pf-1:N', '2026-05-20'), 10);
  put('2026-05-20', 80); // one odd day: 6 × 10 + 80
  assert.equal(weekAverage('pf-1:N', '2026-05-20'), 20);
  assert.equal(weekAverage('pf-1:N', '2026-05-26'), 80);
  assert.equal(weekAverage('pf-1:N', '2026-04-01'), null);
  run("INSERT INTO prices(printing_id,amount,currency,observed,source) VALUES('pf-1:N',20,'USD','2026-05-21T00:00:00.000Z','https://tcgcsv.com/tcgplayer/3/1/prices#avg7')");
  historyFromPrices();
  assert.equal(one("SELECT count(*) n FROM price_history WHERE printing_id='pf-1:N' AND day='2026-05-21'").n, 0);
});

test('the daily refresh corrects a price both other sources contradict and keeps the raw one in the history', async () => {
  const { pricesForCards } = await import('../server/market-data.mjs');
  const { db } = await import('../server/db.mjs');
  const { convertFx } = await import('../server/cnb-fx.mjs');
  const { currentFx } = await import('../server/fx-store.mjs');
  assert.ok(convertFx(1, 'EUR', 'USD', currentFx()), 'the bundled fixing converts EUR');
  writeFileSync(join(dir, 'market-ids.json.gz'), gzipSync(JSON.stringify({ 999: [['pf-1', 'Reverse', 5151]] })));
  run("INSERT INTO prices(printing_id,amount,currency,observed,source) VALUES('pf-1:R',5,'EUR','2026-06-01T00:00:00.000Z','https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_6.json#week')");
  run("DELETE FROM price_history WHERE printing_id='pf-1:R'");
  const fetchImpl = async (url) =>
    new Response(
      url.endsWith('last-updated.txt')
        ? '2026-06-02T20:00:00Z'
        : JSON.stringify({ success: true, results: [{ productId: 5151, subTypeName: 'Reverse Holofoil', marketPrice: 150, midPrice: 21.2, lowPrice: 15 }] }),
    );
  assert.equal((await refreshLive({ fetchImpl, pause: 0 })).corrected, 1);
  const usd = pricesForCards(db, ['pf-1']).get('pf-1').find((p) => p.id === 'pf-1:R').references.find((r) => r.currency === 'USD');
  assert.deepEqual([usd.kind, usd.amount, usd.market], ['week', 20, 150]);
  historyFromPrices();
  assert.equal(cardHistory('pf-1').series['pf-1:R'].at(-1)[1], 150);
});
