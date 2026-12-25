// "Bez pozadí" in the capture screen (public/photo-cutout.js): what the model kept besides the
// item is cleared before the photo is redone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dropSpecks } from '../public/photo-cutout.js';

const W = 40;
const H = 30;
/** A mask with filled rectangles [x0, y0, x1, y1]. */
const mask = (...boxes) => {
  const a = new Uint8Array(W * H);
  for (const [x0, y0, x1, y1] of boxes) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) a[y * W + x] = 255;
  return a;
};
const filled = (a) => a.reduce((n, v) => n + (v ? 1 : 0), 0);

test('a small island beside the item is cleared, the item stays whole', () => {
  const out = dropSpecks(mask([5, 5, 25, 25], [34, 2, 36, 4]), W, H);
  assert.equal(filled(out), 20 * 20);
  assert.equal(out[2 * W + 34], 0);
});

test('an item in several pieces keeps its pieces', () => {
  const out = dropSpecks(mask([2, 5, 14, 25], [22, 5, 34, 25], [17, 12, 19, 16]), W, H);
  // Two halves of 240 and a part of 8 between them: under a twentieth of the largest, so it goes.
  assert.equal(filled(out), 2 * 12 * 20);
  // A part a tenth the size of the largest stays.
  assert.equal(filled(dropSpecks(mask([2, 5, 14, 25], [22, 5, 34, 25], [16, 10, 20, 16]), W, H)), 2 * 240 + 24);
});

test('an empty mask stays empty', () => {
  assert.equal(filled(dropSpecks(new Uint8Array(W * H), W, H)), 0);
});
