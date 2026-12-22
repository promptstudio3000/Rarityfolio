// Cardmarket price guide: snapshot, printing rules, labels in the price view and the daily refresh.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const dir = mkdtempSync(join(tmpdir(), 'poke-cardmarket-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
process.env.RARITYFOLIO_DATA = dir;
const { db, run, one, all } = await import('../server/db.mjs');
const { upsertSet, importRows } = await import('../server/importer.mjs');
const cm = await import('../server/cardmarket.mjs');
const { pricesForCards } = await import('../server/market-data.mjs');
const { printPrices, summaryPrice, priceTable } = await import('../public/price-view.js');

const src = 'https://example.test/cm';
upsertSet({ id: 'cm', code: 'CM', name: 'Cardmarket set', series: 'Test', released: '2026-01-01', source: src });
importRows('cardmarket-test', [
  { kind: 'card', id: 'cm-1', set_id: 'cm', number: '1', name: 'Alpha', source: src + '/1' },
  { kind: 'card', id: 'cm-2', set_id: 'cm', number: '2', name: 'Beta', source: src + '/2' },
  { kind: 'card', id: 'cm-3', set_id: 'cm', number: '3', name: 'Gamma', source: src + '/3' },
  { kind: 'card', id: 'cm-4', set_id: 'cm', number: '4', name: 'Delta', source: src + '/4' },
  { kind: 'card', id: 'cm-5', set_id: 'cm', number: '5', name: 'Eps', source: src + '/5' },
  { kind: 'card', id: 'cm-6', set_id: 'cm', number: '6', name: 'Zeta', source: src + '/6' },
  { kind: 'card', id: 'cm-7', set_id: 'cm', number: '7', name: 'Beta', source: src + '/7' },
  { kind: 'printing', id: 'cm-1:N', card_id: 'cm-1', variant: 'Normal', source: src + '/1n' },
  { kind: 'printing', id: 'cm-1:R', card_id: 'cm-1', variant: 'Reverse', source: src + '/1r' },
  { kind: 'printing', id: 'cm-1:1st', card_id: 'cm-1', variant: 'Normal', edition: '1st Edition', source: src + '/1e' },
  // Normal and Holo both plain: the regular column is ambiguous.
  { kind: 'printing', id: 'cm-2:N', card_id: 'cm-2', variant: 'Normal', source: src + '/2n' },
  { kind: 'printing', id: 'cm-2:H', card_id: 'cm-2', variant: 'Holo', source: src + '/2h' },
  // The only printing of the card.
  { kind: 'printing', id: 'cm-3:C', card_id: 'cm-3', variant: 'Cosmos', source: src + '/3c' },
  { kind: 'printing', id: 'cm-4:H', card_id: 'cm-4', variant: 'Holo', source: src + '/4h' },
  { kind: 'printing', id: 'cm-5:H', card_id: 'cm-5', variant: 'Holo', source: src + '/5h' },
  { kind: 'printing', id: 'cm-6:H', card_id: 'cm-6', variant: 'Holo', source: src + '/6h' },
  { kind: 'printing', id: 'cm-7:N', card_id: 'cm-7', variant: 'Normal', source: src + '/7n' },
  { kind: 'printing', id: 'cm-7:R', card_id: 'cm-7', variant: 'Reverse', source: src + '/7r' },
]);
const mapping = {
  version: 'cmids-test',
  cards: {
    'cm-1': [101, 'tcgdex'],
    'cm-2': [102, 'tcgdex'],
    'cm-3': [103, 'name'],
    'cm-4': [104, 'ai'],
    // One product for two cards prices neither.
    'cm-5': [105, 'tcgdex'],
    'cm-6': [105, 'name'],
  },
  // A card without a sure product: its candidates and the likeliest one.
  candidates: { 'cm-7': { c: [106, 107], best: 106, why: 'identical' } },
};
writeFileSync(join(dir, 'cardmarket-ids.json.gz'), gzipSync(JSON.stringify(mapping)));
writeFileSync(
  join(dir, 'cardmarket-products.json.gz'),
  gzipSync(
    JSON.stringify({
      products: [
        [101, 'Alpha [Tackle]', 9],
        [108, 'Alpha [Growl]', 9],
        [102, 'Beta', 9],
        [103, 'Gamma', 9],
        [104, 'Delta', 9],
        [105, 'Eps', 9],
        [106, 'Beta [Splash]', 7],
        [107, 'Beta [Splash]', 7],
      ],
    }),
  ),
);
const guide = (createdAt, trend = 2.5) => ({
  version: 1,
  createdAt,
  priceGuides: [
    { idProduct: 101, low: 0.02, trend: 1, avg7: trend - 1, avg30: trend + 1, 'trend-holo': 4.444, 'avg-holo': 1 },
    { idProduct: 102, trend: 3 },
    { idProduct: 103, trend: null, avg30: 12.345, avg: 1 },
    { idProduct: 104, trend: 50 },
    { idProduct: 105, trend: 7 },
    { idProduct: 106, trend: 2 },
    { idProduct: 107, trend: 30, 'trend-holo': 40 },
    { idProduct: 108, trend: 0.5 },
    { idProduct: 999, trend: 1 },
  ],
});

test('the snapshot keeps mapped products, week and month blended, the trend as fallback, reverse from the -holo columns', () => {
  const s = cm.compactGuide(guide('2026-11-22T02:43:59+0100'), cm.mappedProducts(mapping));
  assert.equal(s.created, '2026-11-22T01:43:59.000Z');
  assert.deepEqual(s.prices.find((r) => r[0] === 101), [101, 'week', 2.5, 'trend', 4.44]);
  assert.deepEqual(s.prices.find((r) => r[0] === 103), [103, 'avg30', 12.35, null, null]);
  assert.ok(!s.prices.some((r) => r[0] === 999));
  assert.ok(cm.compactGuide(guide('2026-11-22T02:43:59+0100')).prices.some((r) => r[0] === 999));
  assert.throws(() => cm.compactGuide({ createdAt: 'x', priceGuides: [] }, []));
});

test('prices go only to an unambiguous printing', () => {
  const s = cm.compactGuide(guide('2026-11-22T02:43:59+0100'), cm.mappedProducts(mapping));
  assert.equal(cm.saveCardmarket(s, cm.loadMapping()), 4);
  const rows = all("SELECT printing_id,amount,currency,source,seller FROM prices WHERE source LIKE 'https://downloads.s3.cardmarket.com/%' ORDER BY printing_id");
  assert.deepEqual(
    rows.map((r) => [r.printing_id, r.amount, r.currency]),
    [
      ['cm-1:N', 2.5, 'EUR'],
      ['cm-1:R', 4.44, 'EUR'],
      ['cm-3:C', 12.35, 'EUR'],
      ['cm-4:H', 50, 'EUR'],
    ],
  );
  assert.equal(rows[0].seller, 'https://www.cardmarket.com/en/Pokemon/Products?idProduct=101');
  assert.match(rows.find((r) => r.printing_id === 'cm-3:C').source, /#avg30$/);
  assert.match(rows.find((r) => r.printing_id === 'cm-4:H').source, /#trend&match=ai$/);
  // Unchanged amounts are not written again.
  assert.equal(cm.saveCardmarket(s, cm.loadMapping(), { onlyChanged: true }), 0);
});

test('the price view labels the Cardmarket average, AI matches and keeps TCGplayer first', () => {
  run(
    "INSERT INTO prices(printing_id,amount,currency,observed,source,seller) VALUES('cm-1:N',3.1,'USD','2026-11-20T20:06:00.000Z','https://tcgcsv.com/tcgplayer/3/1/prices','https://www.tcgplayer.com/product/1')",
  );
  const quotes = pricesForCards(db, ['cm-1', 'cm-3', 'cm-4'], new Date('2026-11-22T12:00:00Z'));
  const normal = quotes.get('cm-1').find((p) => p.id === 'cm-1:N');
  assert.deepEqual(normal.references.map((r) => [r.provider, r.kind, r.currency]), [
    ['TCGplayer', 'market', 'USD'],
    ['Cardmarket', 'average', 'EUR'],
  ]);
  assert.equal(quotes.get('cm-3')[0].references[0].kind, 'reference');
  const ai = quotes.get('cm-4')[0].references[0];
  assert.equal(ai.matched, 'ai');
  const [shown] = printPrices(quotes.get('cm-4'), { lang: 'cs' });
  assert.equal(shown.references[0].provider, 'Cardmarket · produkt spárovala AI');
  assert.equal(shown.references[0].label, 'Cenový trend');
});

test('daily refresh: conditional download, new build saved once, failures reported', async () => {
  const calls = [];
  const fake = (status, body, modified) => async (url, opts) => {
    calls.push(opts.headers['If-Modified-Since'] || null);
    return {
      status,
      ok: status === 200,
      headers: { get: (h) => (h === 'last-modified' ? modified : null) },
      json: async () => body,
    };
  };
  const first = await cm.refreshCardmarket({
    fetchImpl: fake(200, guide('2026-11-23T02:40:00+0100', 2.75), 'Mon, 23 Nov 2026 01:40:10 GMT'),
  });
  assert.deepEqual(first, { observed: '2026-11-23T01:40:00.000Z', saved: 1 });
  assert.equal(one("SELECT amount FROM prices WHERE printing_id='cm-1:N' AND currency='EUR' ORDER BY observed DESC LIMIT 1").amount, 2.75);
  assert.deepEqual(await cm.refreshCardmarket({ fetchImpl: fake(304, null, null) }), { skipped: 'not-modified' });
  assert.equal(calls.at(-1), 'Mon, 23 Nov 2026 01:40:10 GMT');
  assert.deepEqual(
    await cm.refreshCardmarket({ fetchImpl: fake(200, guide('2026-11-23T02:40:00+0100', 2.75), 'x') }),
    { skipped: 'current' },
  );
  await assert.rejects(cm.refreshCardmarket({ fetchImpl: fake(503, null, null) }), /503/);
});

test('a card without a sure product shows the likeliest candidate, the range and links; members confirm it', () => {
  const s = cm.compactGuide(guide('2026-11-22T02:43:59+0100'));
  cm.storeGuide(s);
  run("INSERT INTO users(handle,password) VALUES('Member','x:y'),('Guest',NULL)");
  const member = one("SELECT * FROM users WHERE handle='Member'");
  const guest = one("SELECT * FROM users WHERE handle='Guest'");
  const info = cm.cardmarketInfo('cm-7', member);
  assert.equal(info.status, 'guess');
  assert.equal(info.why, 'identical');
  assert.deepEqual(info.range, [2, 30]);
  assert.deepEqual(info.options.map((o) => [o.product, o.likely, o.amount]), [
    [106, true, 2],
    [107, false, 30],
  ]);
  assert.equal(info.can_pick, true);
  assert.match(info.search, /Products\/Search\?searchString=Beta$/);
  assert.equal(cm.cardmarketInfo('cm-7', guest).can_pick, false);
  // An estimate is not a price yet: nothing counts before a member confirms the product.
  assert.equal(one("SELECT count(*) n FROM prices WHERE printing_id LIKE 'cm-7:%'").n, 0);
  // A matched card offers same-name products of its expansion to switch to.
  assert.deepEqual(cm.cardmarketInfo('cm-1').options.map((o) => [o.product, o.current]), [
    [101, true],
    [108, false],
  ]);

  assert.throws(() => cm.pickCardmarket(guest, { card: 'cm-7', product: 107 }), /member_required/);
  assert.throws(() => cm.pickCardmarket(member, { card: 'cm-7', product: 999 }), /invalid_product/);
  const picked = cm.pickCardmarket(member, { card: 'cm-7', product: 107 });
  assert.equal(picked.status, 'picked');
  assert.equal(picked.picked_by_you, true);
  assert.equal(picked.options.find((o) => o.current).product, 107);
  assert.deepEqual(
    all("SELECT printing_id,amount FROM prices WHERE printing_id LIKE 'cm-7:%' ORDER BY printing_id").map((r) => [r.printing_id, r.amount]),
    [['cm-7:N', 30], ['cm-7:R', 40]],
  );
  // Changing the choice replaces the card's Cardmarket prices.
  cm.pickCardmarket(member, { card: 'cm-7', product: 106 });
  assert.deepEqual(all("SELECT amount FROM prices WHERE printing_id LIKE 'cm-7:%'").map((r) => r.amount), [2]);
  // A confirmed product prices the card even when the matcher gave it to another card too.
  cm.pickCardmarket(member, { card: 'cm-5', product: 105 });
  const eps = one("SELECT amount,source FROM prices WHERE printing_id='cm-5:H' AND source LIKE 'https://downloads.s3.cardmarket.com/%'");
  assert.equal(eps.amount, 7);
  assert.match(eps.source, /#trend&match=user$/);
  const [shown] = printPrices(pricesForCards(db, ['cm-5']).get('cm-5'), { lang: 'cs' });
  assert.equal(shown.references[0].provider, 'Cardmarket · produkt potvrdil člen');
  // Back to automatic: the shared product prices neither card again.
  cm.pickCardmarket(member, { card: 'cm-5', product: null });
  assert.equal(one("SELECT count(*) n FROM prices WHERE printing_id='cm-5:H' AND source LIKE 'https://downloads.s3.cardmarket.com/%'").n, 0);
  assert.equal(cm.cardmarketInfo('cm-5').status, 'matched');
});

test('Cardmarket copies from TCGdex give way to the price guide', async () => {
  const { saveMarketObservations } = await import('../server/seed.mjs');
  const tcgdex = {
    card_id: 'cm-4',
    variant: 'Holo',
    currency: 'EUR',
    amount: 99,
    observed: '2026-11-23T00:00:00.000Z',
    source: 'https://api.tcgdex.net/v2/en/cards/cm-4',
    seller: 'https://www.cardmarket.com/en/Pokemon/Products?idProduct=999',
    market: 'Cardmarket trend',
  };
  assert.equal(saveMarketObservations([tcgdex]), 0);
  // An older row stored before the guide existed is hidden next to the guide's own row.
  run(
    'INSERT INTO prices(printing_id,amount,currency,observed,source,seller) VALUES(?,?,?,?,?,?)',
    'cm-4:H', 99, 'EUR', tcgdex.observed, tcgdex.source, tcgdex.seller,
  );
  const refs = pricesForCards(db, ['cm-4']).get('cm-4')[0].references;
  assert.deepEqual(refs.map((r) => [r.provider, r.amount]), [['Cardmarket', 50]]);
});

test('a week of cheap damaged sales moves the price only half way, the lowest offer never counts', () => {
  assert.deepEqual(cm.pick({ low: 1, trend: 12, avg7: 10, avg30: 30, avg: 5 }), ['week', 20]);
  assert.deepEqual(cm.pick({ low: 1, trend: 12, avg7: 0, avg30: 30 }), ['avg30', 30]);
  assert.deepEqual(cm.pick({ low: 1, trend: 12, avg7: null, avg30: null, avg: 5 }), ['trend', 12]);
  assert.deepEqual(cm.pick({ low: 1 }), [null, null]);
});

test('a row saved by the older trend formula gives way to the average: one Cardmarket price per printing', () => {
  const url = cm.GUIDE_URL;
  run("DELETE FROM prices WHERE printing_id='cm-1:N' AND currency='EUR'");
  const add = (amount, day, tag) =>
    run('INSERT INTO prices(printing_id,amount,currency,observed,source,seller) VALUES(?,?,?,?,?,?)', 'cm-1:N', amount, 'EUR', day, url + tag, cm.productUrl(101));
  add(1, '2026-11-22T01:00:00.000Z', '#trend');
  add(2, '2026-11-22T01:00:00.000Z', '#week');
  const eur = pricesForCards(db, ['cm-1']).get('cm-1').find((p) => p.id === 'cm-1:N').references.filter((r) => r.currency === 'EUR');
  assert.deepEqual(eur.map((r) => [r.kind, r.amount]), [['average', 2]]);
});

test('the shown price is the market price, not the cheapest shop offer, and the table marks it', () => {
  const at = '2026-12-20T00:00:00.000Z';
  const ask = (amount, condition, sku) => ({ kind: 'ask', seller: 'Shop', sku, condition, amount, currency: 'CZK', observed: at, product_url: 'https://shop.example/' + sku, source: 'https://shop.example/' + sku });
  const market = { kind: 'week', provider: 'TCGplayer', amount: 20, currency: 'USD', observed: at, source: 'https://tcgcsv.com/tcgplayer/3/1/prices#avg7', product_url: 'https://www.tcgplayer.com/product/1' };
  const offers = [ask(50, 'Damaged', 'a'), ask(60, 'Damaged', 'b'), ask(400, 'Near Mint', 'c')];
  const print = (references) => [{ id: 'p', variant: 'Holo', edition: '', lang: 'en', references, offers }];
  const opts = { lang: 'cs', currency: 'CZK', now: new Date(at) };
  const shown = summaryPrice(print([market]), opts);
  assert.deepEqual([shown.provider, shown.label, shown.amount], ['TCGplayer', 'Průměr za 7 dní', 20]);
  const table = priceTable(print([market]), opts);
  assert.deepEqual(table.map((r) => [r.provider, r.amount, r.used]), [['TCGplayer', 20, true], ['Shop', 50, false], ['Shop', 60, false], ['Shop', 400, false]]);
  // No market prices the card: the undamaged copy speaks for it, not the two damaged ones.
  assert.equal(summaryPrice(print([]), opts).amount, 400);
});
