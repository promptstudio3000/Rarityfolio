// The generated Rarityfolio mark (public/rf-mark.js): one vessel per kind of collection, a stable
// pattern per custom collection, and outlines that can morph (same sample count everywhere).
import test from 'node:test';
import assert from 'node:assert/strict';
import { markSpec, markSvg, radii, cells, homeSpec, levelFor } from '../public/rf-mark.js';
import { PALETTES } from '../public/collections-palettes.js';

test('each layer gets its own vessel', () => {
  const v = (s) => markSpec(s, PALETTES).vessel;
  assert.equal(v({ key: 'pokemon', kind: 'pokemon' }), 'spark');
  assert.equal(v({ key: 'mtg', kind: 'tcg', palette: 'sand' }), 'arch');
  assert.equal(v({ key: 'ygo', kind: 'tcg', palette: 'indigo' }), 'hexagon');
  assert.equal(v({ key: 'op', kind: 'tcg', palette: 'coral' }), 'wheel');
  assert.equal(v({ key: '7', id: 7, kind: 'coins', palette: 'gold' }), 'coin');
  assert.equal(v({ key: '8', id: 8, kind: 'custom', palette: 'ruby' }), 'squircle');
  assert.equal(homeSpec().vessel, 'circle');
});

test('outlines share one sample count, so any two morph', () => {
  const lengths = new Set(['circle', 'spark', 'arch', 'hexagon', 'wheel', 'coin', 'stamp', 'squircle'].flatMap((k) => [0, 1, 2].map((l) => radii(k, l).length)));
  assert.equal(lengths.size, 1);
  for (const r of [radii('arch', 2), radii('spark', 1)]) for (const x of r) assert.ok(Number.isFinite(x) && x > 0);
});

test('a custom collection keeps its pattern', () => {
  assert.deepEqual(cells('42'), cells('42'));
  assert.ok(cells('42').filter(Boolean).length >= 3);
});

test('svg uses unique gradient ids and the palette colours', () => {
  const s = { key: '8', id: 8, kind: 'custom', palette: 'ruby' };
  const a = markSvg(markSpec(s, PALETTES), 48);
  const b = markSvg(markSpec(s, PALETTES), 48);
  const id = (x) => x.match(/id="(rfm\d+)a"/)[1];
  assert.notEqual(id(a), id(b));
  assert.match(a, new RegExp(PALETTES.ruby.grad[1]));
  assert.equal(levelFor(16), 0);
  assert.equal(levelFor(34), 1);
  assert.equal(levelFor(64), 2);
});
