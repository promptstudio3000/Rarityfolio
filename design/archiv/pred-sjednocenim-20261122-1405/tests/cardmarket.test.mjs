// Cardmarket price guide: snapshot, printing rules, labels in the price view and the daily refresh.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const dir = mkdtempSync(join(tmpdir(), 'poke-cardmarket-'));
process.env.POKELANDIA_DB = join(dir, 'db.sqlite');
process.env.POKELANDIA_DATA = dir;
const { db, run, one, all } = await import('../server/db.mjs');
const { upsertSet, importRows } = await import('../server/importer.mjs');
const cm = await import('../server/cardmarket.mjs');
const { pricesForCards } = await import('../server/market-data.mjs');
const { printPrices } = await import('../public/price-view.js');

const src = 'https://example.test/cm';
upsertSet({ id: 'cm', code: 'CM', name: 'Cardmarket set', series: 'Test', released: '2026-01-01', source: src });
importRows('cardmarket-test', [
  { kind: 'card', id: 'cm-1', set_id: 'cm', number: '1', name: 'Alpha', source: src + '/1' },
  { kind: 'card', id: 'cm-2', set_id: 'cm', number: '2', name: 'Beta', source: src + '/2' },
  { kind: 'card', id: 'cm-3', set_id: 'cm', number: '3', name: 'Gamma', source: src + '/3' },
  { kind: 'card', id: 'cm-4', set_id: 'cm', number: '4', name: 'Delta', source: src + '/4' },
  { kind: 'card', id: 'cm-5', set_id: 'cm', number: '5', name: 'Eps', source: src + '/5' },
  { kind: 'card', id: 'cm-6', set_id: 'cm', number: '6', name: 'Zeta', source: src + '/6' },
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
};
writeFileSync(join(dir, 'cardmarket-ids.json.gz'), gzipSync(JSON.stringify(mapping)));
const guide = (createdAt, trend = 2.5) => ({
  version: 1,
  createdAt,
  priceGuides: [
    { idProduct: 101, trend, avg30: 9, 'trend-holo': 4.444, 'avg-holo': 1 },
    { idProduct: 102, trend: 3 },
    { idProduct: 103, trend: null, avg30: 12.345, avg: 1 },
    { idProduct: 104, trend: 50 },
    { idProduct: 105, trend: 7 },
    { idProduct: 999, trend: 1 },
  ],
});

test('the snapshot keeps mapped products, trend first, averages as fallback, reverse from the -holo columns', () => {
  const s = cm.compactGuide(guide('2026-11-22T02:43:59+0100'), cm.mappedProducts(mapping));
  assert.equal(s.created, '2026-11-22T01:43:59.000Z');
  assert.deepEqual(s.prices.find((r) => r[0] === 101), [101, 'trend', 2.5, 'trend', 4.44]);
  assert.deepEqual(s.prices.find((r) => r[0] === 103), [103, 'avg30', 12.35, null, null]);
  assert.ok(!s.prices.some((r) => r[0] === 999));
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

test('the price view labels Cardmarket trend, AI matches and keeps TCGplayer first', () => {
  run(
    "INSERT INTO prices(printing_id,amount,currency,observed,source,seller) VALUES('cm-1:N',3.1,'USD','2026-11-20T20:06:00.000Z','https://tcgcsv.com/tcgplayer/3/1/prices','https://www.tcgplayer.com/product/1')",
  );
  const quotes = pricesForCards(db, ['cm-1', 'cm-3', 'cm-4'], new Date('2026-11-22T12:00:00Z'));
  const normal = quotes.get('cm-1').find((p) => p.id === 'cm-1:N');
  assert.deepEqual(normal.references.map((r) => [r.provider, r.kind, r.currency]), [
    ['TCGplayer', 'market', 'USD'],
    ['Cardmarket', 'trend', 'EUR'],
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
