// Magic in the collection switcher (public/collections.js): ready, with the capabilities H0+H1 bring.
import { test } from 'node:test';
import assert from 'node:assert/strict';
globalThis.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
// collections.js adds its stylesheet on import: a minimal document is enough here.
const el = () => ({ setAttribute() {}, append() {}, appendChild() {}, style: {}, classList: { add() {}, remove() {}, toggle() {}, contains: () => false } });
globalThis.addEventListener ??= () => {};
globalThis.window ??= globalThis;
globalThis.location ??= { search: '', hash: '', pathname: '/' };
globalThis.document ??= { createElement: el, head: el(), body: el(), documentElement: el(), querySelector: () => null, querySelectorAll: () => [], addEventListener() {} };
const c = await import('../public/collections.js');

test('Magic is ready in the switcher, with catalogue, import, Market and the scanner', () => {
  const m = c.getSpace('mtg');
  assert.equal(m.key, 'mtg');
  assert.equal(m.ready, true);
  assert.equal(m.game, 'mtg');
  for (const cap of ['catalog', 'owned', 'missing', 'value', 'import', 'market', 'wishlist', 'trades', 'grading', 'scan'])
    assert.equal(m.caps[cap], true, cap);
  for (const cap of ['pokedex', 'jp', 'timeline', 'packs']) assert.ok(!m.caps[cap], cap);
  assert.deepEqual(m.caps.cardSize, [63, 88]);
});

test('Yu-Gi-Oh! is in the switcher with its own game header, card size and the scanner, no import yet', () => {
  const y = c.getSpace('ygo');
  assert.equal(y.game, 'ygo');
  assert.equal(y.ready, true);
  for (const cap of ['catalog', 'owned', 'missing', 'value', 'market', 'wishlist', 'trades', 'scan']) assert.equal(y.caps[cap], true, cap);
  for (const cap of ['import', 'pokedex', 'jp']) assert.ok(!y.caps[cap], cap);
  assert.deepEqual(y.caps.cardSize, [59, 86]);
});

test('One Piece is in the switcher with its own game header, card size and scanner, no import yet', () => {
  const o = c.getSpace('op');
  assert.equal(o.game, 'op');
  assert.equal(o.ready, true);
  for (const cap of ['catalog', 'owned', 'missing', 'value', 'market', 'wishlist', 'trades']) assert.equal(o.caps[cap], true, cap);
  assert.equal(o.caps.scan, true);
  for (const cap of ['import', 'pokedex', 'jp', 'scanImage']) assert.ok(!o.caps[cap], cap);
  assert.deepEqual(o.caps.cardSize, [63, 88]);
});
