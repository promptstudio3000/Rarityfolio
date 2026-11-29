// AI grading G4 · the catalogue image as a template (public/v2-grade-template.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyse, CARD_MM } from '../public/v2-grade-cv.js';
import { templateCheck, mergeTemplate } from '../public/v2-grade-template.js';
import { measureLines } from '../public/v2-grade-standards.js';
import { photo } from './grade-synthetic.mjs';

// A card design: yellow border 3 mm all round in the template, artwork with detail.
const YELLOW = [232, 200, 62];
const art = (u, v) => [120 + 100 * Math.sin(u / 2.3) * Math.cos(v / 3.1), 90 + 70 * Math.cos((u + v) / 4), 160 + 60 * Math.sin(v / 2)];
/** The official image: the design drawn straight, its bounds = the cut, 10 px/mm. */
function template() {
  const ppm = 10,
    W = CARD_MM.w * ppm,
    H = CARD_MM.h * ppm;
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const u = (x + 0.5) / ppm,
        v = (y + 0.5) / ppm;
      const inside = u > 3 && u < CARD_MM.w - 3 && v > 3 && v < CARD_MM.h - 3;
      const c = inside ? art(u - 3, v - 3) : YELLOW;
      data.set([c[0], c[1], c[2], 255], (y * W + x) * 4);
    }
  return { width: W, height: H, data };
}

test('the template finds the print shift from the artwork and confirms or replaces frame lines', () => {
  // Printed 0.8 mm too far left and 0.5 mm too low: frame 2.2 / 3.8 / 3.5 / 2.5 mm from the cut.
  const frame = { left: 2.2, right: 3.8, top: 3.5, bottom: 2.5 };
  const img = photo({
    width: 1400,
    height: 1850,
    corners: [
      [130, 120],
      [1270, 140],
      [1280, 1720],
      [120, 1700],
    ],
    frame,
    border: YELLOW,
    paint: (u, v) => art(u - frame.left, v - frame.top),
    seed: 9,
  });
  const r = analyse(img);
  assert.ok(!r.error, r.error);
  const check = templateCheck(r.rect, r.lines, template());
  assert.equal(check.ok, true, JSON.stringify(check));
  assert.ok(check.reg.score > 0.5, 'correlation ' + check.reg.score);
  assert.ok(Math.abs(check.reg.dx - -0.8) < 0.06, 'dx ' + check.reg.dx);
  assert.ok(Math.abs(check.reg.dy - 0.5) < 0.06, 'dy ' + check.reg.dy);
  for (const [edge, c] of Object.entries(check.compare)) assert.ok(Math.abs(c.diff) < 0.1, edge + ' A/B differ by ' + c.diff);
  // A frame line that method A lost is replaced by the template's.
  const lost = { ...r.lines, inner: { ...r.lines.inner, left: { ...r.lines.inner.left, a: r.lines.inner.left.a + 1.5, found: false } } };
  const merged = mergeTemplate(lost, check);
  assert.equal(merged.agree.left, 'template');
  const m = measureLines(merged.lines, r.at);
  assert.ok(Math.abs(m.left - 2.2) < 0.08, 'left ' + m.left);
  // A confident but wrong A line is flagged and the template position offered.
  const wrong = { ...r.lines, inner: { ...r.lines.inner, right: { ...r.lines.inner.right, a: r.lines.inner.right.a - 0.6 } } };
  const flagged = mergeTemplate(wrong, check);
  assert.equal(flagged.agree.right, 'differs');
  assert.equal(flagged.lines.inner.right.found, false);
  assert.ok(flagged.alt.right);
});

test('a different card does not match the template', () => {
  const img = photo({
    width: 1200,
    height: 1600,
    corners: [
      [110, 100],
      [1090, 110],
      [1095, 1480],
      [105, 1470],
    ],
    frame: { left: 3, right: 3, top: 3, bottom: 3 },
    border: YELLOW,
    paint: (u, v) => [60 + 150 * ((Math.floor(u / 5) + Math.floor(v / 7)) % 2), 80, 200 - 40 * Math.sin(v)],
    seed: 10,
  });
  const r = analyse(img);
  assert.ok(!r.error, r.error);
  assert.equal(templateCheck(r.rect, r.lines, template()).ok, false);
});
