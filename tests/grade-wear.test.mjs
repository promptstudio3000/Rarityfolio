// AI grading G3 · whitening along the edges and on the corners (public/v2-grade-wear.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyse } from '../public/v2-grade-cv.js';
import { whitening } from '../public/v2-grade-wear.js';
import { photo } from './grade-synthetic.mjs';

const BLUE = [28, 58, 140];
const back = (border, seed = 1) =>
  photo({
    width: 1300,
    height: 1750,
    corners: [
      [120, 120],
      [1180, 130],
      [1185, 1600],
      [115, 1590],
    ],
    frame: { left: 3, right: 3, top: 3, bottom: 3 },
    border,
    paint: (u, v) => [70 + 25 * Math.sin(u / 2), 110 + 30 * Math.cos(v / 3), 210],
    table: [14, 14, 16],
    seed,
  });

test('a clean blue back shows no whitening', () => {
  const r = analyse(back(BLUE));
  assert.ok(!r.error, r.error);
  const w = whitening(r.rect, r.lines);
  assert.equal(w.assessable, true);
  for (const [k, v] of Object.entries({ ...w.edges, ...w.corners })) assert.ok(v.severity <= 0, k + ' ' + JSON.stringify(v));
});

test('white paper along the left edge and on the top-left corner is found and graded', () => {
  const worn = (u, v) => {
    if (u < 0.45 && v > 25 && v < 50) return [236, 236, 240]; // 25 mm of edge wear
    if (u + v < 4.4 && (u < 0.5 || v < 0.5 || u + v < 4.0)) return [240, 240, 244]; // chipped corner
    return BLUE;
  };
  const r = analyse(back(worn, 2));
  assert.ok(!r.error, r.error);
  const w = whitening(r.rect, r.lines);
  assert.ok(w.edges.left.severity >= 2, 'left edge ' + JSON.stringify(w.edges.left));
  assert.ok(w.edges.right.severity <= 0, 'right edge ' + JSON.stringify(w.edges.right));
  assert.ok(w.corners.tl.severity >= 2, 'top-left corner ' + JSON.stringify(w.corners.tl));
  assert.ok(w.corners.br.severity <= 0, 'bottom-right corner ' + JSON.stringify(w.corners.br));
});

test('a grey (silver) border cannot show whitening', () => {
  const r = analyse(back([196, 198, 200], 3));
  assert.ok(!r.error, r.error);
  assert.equal(whitening(r.rect, r.lines).assessable, false);
});

test('a clean blue back on a light wood/beige desk does not report fake corner whitening', () => {
  const onLightDesk = photo({
    width: 1300,
    height: 1750,
    corners: [
      [120, 120],
      [1180, 130],
      [1185, 1600],
      [115, 1590],
    ],
    frame: { left: 3, right: 3, top: 3, bottom: 3 },
    border: BLUE,
    paint: (u, v) => [70 + 25 * Math.sin(u / 2), 110 + 30 * Math.cos(v / 3), 210],
    table: [188, 168, 140],
    seed: 7,
  });
  const r = analyse(onLightDesk);
  assert.ok(!r.error, r.error);
  const w = whitening(r.rect, r.lines);
  assert.equal(w.assessable, true);
  for (const [k, v] of Object.entries({ ...w.edges, ...w.corners })) {
    assert.ok(v.severity <= 0, 'light desk false whitening on ' + k + ': ' + JSON.stringify(v));
  }
});
