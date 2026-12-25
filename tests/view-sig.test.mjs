// Auto in the capture screen takes one photo per view (public/item-capture-wizard.js): a view is
// told from another by a coarse picture of the middle of the frame (public/view-sig.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { viewSig, sameView } from '../public/view-sig.js';

const W = 160;
const H = 120;
/** A frame from a function of (x, y) → brightness 0–255. */
const frame = (f) => Float32Array.from({ length: W * H }, (_, i) => f(i % W, Math.floor(i / W)));
const box = (x0, y0, x1, y1, on = 220, off = 60) => (x, y) => (x >= x0 && x < x1 && y >= y0 && y < y1 ? on : off);

test('the same view stays the same under another exposure and a little shake', () => {
  const a = viewSig(frame(box(50, 30, 110, 90)), W, H);
  assert.equal(a.length, 16 * 12);
  assert.ok(sameView(a, a) > 0.999);
  // Darker overall (the camera changed its exposure): still the same view.
  assert.ok(sameView(a, viewSig(frame(box(50, 30, 110, 90, 150, 30)), W, H)) > 0.95);
  // Two pixels of hand shake.
  assert.ok(sameView(a, viewSig(frame(box(52, 31, 112, 91)), W, H)) > 0.8);
});

test('another side of the item is another view, whatever stays the same around it', () => {
  const a = viewSig(frame(box(50, 30, 110, 90)), W, H);
  // A different shape in the middle, the same edges of the picture.
  const tall = viewSig(frame(box(70, 20, 90, 100)), W, H);
  assert.ok(sameView(a, tall) < 0.8);
  // Only the edge of the picture changes (somebody walks by): the item in the middle is the same view.
  const edge = viewSig(frame((x, y) => (x < 20 ? 255 : box(50, 30, 110, 90)(x, y))), W, H);
  assert.ok(sameView(a, edge) > 0.95);
  // A flat picture has nothing to compare: it is no view of anything, and never NaN.
  const flat = viewSig(frame(() => 128), W, H);
  assert.ok(Number.isFinite(sameView(flat, a)));
});
