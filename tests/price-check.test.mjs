// The TCGplayer price against the current listings and Cardmarket (server/price-check.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkPrice } from '../server/price-check.mjs';
import { printPrices } from '../public/price-view.js';

test('an ordinary price stays, also when only one other source disagrees', () => {
  assert.deepEqual(checkPrice({ market: 10, mid: 11, low: 8, cardmarket: 7 }), { amount: 10 });
  assert.deepEqual(checkPrice({ market: 10, mid: 60, low: 40, cardmarket: 7 }), { amount: 10 });
  assert.deepEqual(checkPrice({ market: 10, mid: 11, low: 8, cardmarket: 90 }), { amount: 10 });
  assert.deepEqual(checkPrice({ market: 0.1, mid: 0.9, low: 0.5, cardmarket: 0.8 }), { amount: 0.1 });
  assert.deepEqual(checkPrice({ market: 10 }), { amount: 10 });
});

test('a price far from both sources moves to the nearer one', () => {
  // Too high: listings 21.2 → 20, Cardmarket 5 → 7.25.
  assert.deepEqual(checkPrice({ market: 150, mid: 21.2, low: 15, cardmarket: 5 }), { amount: 20, corrected: true });
  // Too low: raised, but never above the cheapest copy on sale, and not lowered by it either.
  assert.deepEqual(checkPrice({ market: 500, mid: 1350, low: 700, cardmarket: 1120 }), { amount: 700, corrected: true });
  assert.deepEqual(checkPrice({ market: 159, mid: 822, low: 145, cardmarket: 364 }), { amount: 159 });
});

test('without Cardmarket a price far below every listing is only marked as uncertain', () => {
  assert.deepEqual(checkPrice({ market: 500, mid: 100000, low: 100000 }), { amount: 500, unsure: true });
  assert.deepEqual(checkPrice({ market: 500, mid: 900, low: 700 }), { amount: 500 });
});

test('the price view says what was adjusted and what is uncertain', () => {
  const row = { kind: 'week', provider: 'TCGplayer', amount: 20, currency: 'USD', observed: '2026-12-22T00:00:00.000Z', source: 'https://tcgcsv.com/x' };
  const view = (extra) => printPrices([{ id: 'p', variant: 'Holo', references: [{ ...row, ...extra }] }], { lang: 'en' })[0].references[0];
  assert.equal(view({}).label, '7-day average');
  assert.equal(view({ market: 150 }).label, 'Adjusted to other sources');
  assert.match(view({ market: 150 }).marketText, /150/);
  assert.equal(view({ unsure: true }).label, 'Uncertain price');
});
