// "Bez pozadí" in the capture screen (public/photo-cutout.js): what the model kept besides the
// item is cleared before the photo is redone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dropSpecks, piecesIn, piecesOnGround } from '../public/photo-cutout.js';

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

// "Víc kusů": one photo of several items, a frame for each.
const near = (a, b) => Math.abs(a - b) < 0.02;

test('items lying apart get a frame each, in reading order', () => {
  // Drawn bottom row first: the order comes from where they lie, not from how they were found.
  const boxes = piecesIn(mask([24, 18, 34, 27], [4, 18, 14, 27], [22, 3, 34, 12], [3, 2, 13, 12]), W, H);
  assert.equal(boxes.length, 4);
  assert.deepEqual(boxes.map((b) => [b.x < 0.5 ? 'left' : 'right', b.y < 0.5 ? 'top' : 'bottom'].join(' ')), ['left top', 'right top', 'left bottom', 'right bottom']);
  // A frame is the item with a little room around it, in parts of the picture.
  const [first] = boxes;
  assert.ok(near(first.x, 3 / W - 0.015) && near(first.y, 2 / H - 0.015));
  assert.ok(near(first.w, 10 / W + 0.03) && near(first.h, 10 / H + 0.03));
});

test('a speck is not a piece, and frames stay inside the picture', () => {
  const boxes = piecesIn(mask([0, 0, 12, 12], [26, 16, 40, 30], [20, 2, 21, 3]), W, H);
  assert.equal(boxes.length, 2);
  for (const b of boxes) assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.w <= 1 && b.y + b.h <= 1);
});

test('items joined by a weak bridge are told apart at a stricter level', () => {
  const a = mask([3, 8, 15, 22], [25, 8, 37, 22]);
  // What the model was only half sure of between them.
  for (let y = 12; y < 18; y++) for (let x = 15; x < 25; x++) a[y * W + x] = 90;
  assert.equal(piecesIn(a, W, H).length, 2);
});

test('nothing found gives no frames, and the count is capped', () => {
  assert.deepEqual(piecesIn(new Uint8Array(W * H), W, H), []);
  const many = [];
  for (let y = 0; y < 5; y++) for (let x = 0; x < 8; x++) many.push([x * 5, y * 6, x * 5 + 3, y * 6 + 4]);
  assert.equal(piecesIn(mask(...many), W, H).length, 24);
  assert.equal(piecesIn(mask(...many), W, H, { most: 5 }).length, 5);
});

test('a part inside the box of a larger piece is not a piece of its own', () => {
  // A ring-shaped item with something in its middle: one frame.
  const a = mask([4, 4, 30, 26]);
  for (let y = 8; y < 22; y++) for (let x = 8; x < 26; x++) a[y * W + x] = 0;
  for (let y = 12; y < 18; y++) for (let x = 13; x < 21; x++) a[y * W + x] = 255;
  assert.equal(piecesIn(a, W, H).length, 1);
});

/** A picture in RGBA: a ground colour (with a little grain) and filled rectangles [x0, y0, x1, y1, r, g, b]. */
const picture = (ground, ...items) => {
  const px = new Uint8ClampedArray(W * H * 4);
  for (let i = 0; i < W * H; i++) px.set([ground[0] + (i % 3), ground[1] + ((i * 7) % 4), ground[2] + (i % 2), 255], i * 4);
  for (const [x0, y0, x1, y1, r, g, b] of items) for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) px.set([r, g, b, 255], (y * W + x) * 4);
  return px;
};

test('pictures on a plain wall are told apart by colour', () => {
  const wall = [188, 184, 176];
  const boxes = piecesOnGround(picture(wall, [4, 4, 14, 13, 30, 60, 140], [18, 4, 28, 13, 250, 250, 250], [4, 17, 14, 26, 150, 40, 40], [18, 17, 28, 26, 20, 20, 20]), W, H);
  assert.equal(boxes.length, 4);
  assert.ok(boxes[0].x < boxes[1].x && boxes[0].y < boxes[2].y);
});

test('no plain ground, or a single thing on it, gives no frames from colour', () => {
  // The edge of the picture is half one colour and half another: not a ground to read against.
  const split = picture([200, 200, 200], [0, 0, 20, 30, 40, 90, 40], [26, 10, 34, 20, 0, 0, 0]);
  assert.deepEqual(piecesOnGround(split, W, H), []);
  assert.deepEqual(piecesOnGround(picture([200, 200, 200], [10, 8, 30, 22, 30, 60, 140]), W, H), []);
});
