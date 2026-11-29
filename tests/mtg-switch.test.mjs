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

test('Magic is ready in the switcher, with catalogue, import and Market but no scanner yet', () => {
  const m = c.getSpace('mtg');
  assert.equal(m.key, 'mtg');
  assert.equal(m.ready, true);
  assert.equal(m.game, 'mtg');
  for (const cap of ['catalog', 'owned', 'missing', 'value', 'import', 'market', 'wishlist', 'trades', 'grading'])
    assert.equal(m.caps[cap], true, cap);
  for (const cap of ['scan', 'pokedex', 'jp', 'timeline', 'packs']) assert.ok(!m.caps[cap], cap);
  assert.deepEqual(m.caps.cardSize, [63, 88]);
});
