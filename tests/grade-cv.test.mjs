// AI grading G1 · centering computer vision (public/v2-grade-cv.js) on synthetic photos whose
// borders are known exactly: a 63 × 88 mm card with rounded corners, photographed slightly
// askew (perspective), antialiased, blurred and noisy, on a dark table.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyse, homography, project, orderCorners, CARD_MM } from '../public/v2-grade-cv.js';
import { photo, rng } from './grade-synthetic.mjs';
import { measureLines, companyGrade, STANDARDS } from '../public/v2-grade-standards.js';

const askew = (w, h) => [
  [0.09 * w, 0.075 * h],
  [0.915 * w, 0.085 * h],
  [0.925 * w, 0.93 * h],
  [0.08 * w, 0.92 * h],
];
const near = (actual, expected, tol, what) => assert.ok(Math.abs(actual - expected) <= tol, `${what}: ${actual.toFixed(3)} vs ${expected} ± ${tol}`);

test('homography maps the four points and orderCorners returns a portrait TL, TR, BR, BL', () => {
  const from = [
      [0, 0],
      [10, 0],
      [10, 20],
      [0, 20],
    ],
    to = [
      [5, 7],
      [30, 9],
      [33, 61],
      [2, 58],
    ];
  const H = homography(from, to);
  for (let i = 0; i < 4; i++) {
    const [x, y] = project(H, ...from[i]);
    near(x, to[i][0], 1e-9, 'x');
    near(y, to[i][1], 1e-9, 'y');
  }
  // A landscape card (wide side on top) is turned so the short side is on top.
  const c = orderCorners([
    [100, 300],
    [900, 320],
    [880, 900],
    [110, 880],
  ]);
  assert.ok(Math.hypot(c[1][0] - c[0][0], c[1][1] - c[0][1]) < Math.hypot(c[2][0] - c[1][0], c[2][1] - c[1][1]));
});

test('front: an off-centre yellow border under perspective is measured to a few hundredths of a mm', () => {
  const frame = { left: 2.4, right: 3.6, top: 3.2, bottom: 2.8 };
  const img = photo({
    width: 1500,
    height: 1950,
    corners: askew(1500, 1950),
    frame,
    border: [232, 200, 62],
    // Artwork: smooth colours with detail, partly close to the border colour.
    paint: (u, v) => [120 + 100 * Math.sin(u / 3), 90 + 60 * Math.cos(v / 4), 150 + 80 * Math.sin((u + v) / 5)],
  });
  const r = analyse(img);
  assert.ok(!r.error, r.error);
  assert.ok(r.quality.sourcePpm > 17 && r.quality.sourcePpm < 22, 'about 19 px/mm');
  assert.ok(r.quality.keystone > 0.005, 'the photo is askew');
  const m = measureLines(r.lines, r.at);
  near(m.left, 2.4, 0.06, 'left');
  near(m.right, 3.6, 0.06, 'right');
  near(m.top, 3.2, 0.06, 'top');
  near(m.bottom, 2.8, 0.06, 'bottom');
  near(m.lr, 60, 0.7, 'left/right share');
  near(m.tb, (100 * 3.2) / 6, 0.7, 'top/bottom share');
  assert.ok(m.err > 0 && m.err < 1.5, 'reported uncertainty ' + m.err);
  assert.ok(m.skewDeg < 0.15, 'no diamond cut: ' + m.skewDeg);
  for (const k of ['outer', 'inner']) for (const e of ['left', 'right', 'top', 'bottom']) assert.notEqual(r.lines[k][e].found, false, k + ' ' + e);
  // 60/40 front: a PSA 9, not a 10.
  assert.equal(companyGrade(STANDARDS.companies[0], { lr: m.lr, tb: m.tb, err: m.err }, null).grade, 9);
});

test('back: the blue border of the card back, nearly centred', () => {
  const frame = { left: 3.0, right: 3.05, top: 2.7, bottom: 3.3 };
  const img = photo({
    width: 1300,
    height: 1700,
    corners: askew(1300, 1700),
    frame,
    border: [28, 58, 140],
    paint: (u, v) => [70 + 25 * Math.sin(u / 2 + v / 5), 110 + 30 * Math.cos(v / 3), 200 + 30 * Math.sin(u / 4)],
    table: [12, 12, 14],
    seed: 7,
  });
  const r = analyse(img);
  assert.ok(!r.error, r.error);
  const m = measureLines(r.lines, r.at);
  near(m.left, 3.0, 0.07, 'left');
  near(m.right, 3.05, 0.07, 'right');
  near(m.top, 2.7, 0.07, 'top');
  near(m.bottom, 3.3, 0.07, 'bottom');
  near(m.tb, 55, 0.8, 'top/bottom share');
});

test('a dark border on a dark mat with a bright inside: the cut is the outermost edge, not the frame', () => {
  // Inside the edge search window the frame (bright → dark blue) drops more than the cut (dark
  // blue → mat); the cut must still win.
  const frame = { left: 2.6, right: 3.4, top: 3.0, bottom: 3.0 };
  const img = photo({
    width: 1300,
    height: 1700,
    corners: [
      [150, 120],
      [1150, 95],
      [1195, 1490],
      [175, 1520],
    ],
    frame,
    border: [28, 58, 140],
    paint: (u, v) => [150 + 60 * Math.cos(u / 9), 200 + 40 * Math.sin(v / 7), 255],
    table: [27, 29, 34],
    seed: 11,
  });
  const r = analyse(img);
  assert.ok(!r.error, r.error);
  const m = measureLines(r.lines, r.at);
  near(m.left, 2.6, 0.08, 'left');
  near(m.right, 3.4, 0.08, 'right');
  near(m.lr, 56.67, 0.9, 'left/right share');
});

test('a busy background (no plain mat): the card is found from its straight edges', () => {
  // Background: a diagonal colour ramp with blotches, no single table colour; a "thumb" of skin
  // colour overlaps the left edge of the card.
  const frame = { left: 3.1, right: 2.7, top: 3.0, bottom: 3.2 };
  const base = photo({
    width: 1400,
    height: 1800,
    corners: [
      [260, 210],
      [1150, 240],
      [1130, 1480],
      [235, 1455],
    ],
    frame,
    border: [226, 196, 70],
    paint: (u, v) => [90 + 80 * Math.sin(u / 4), 140 + 50 * Math.cos(v / 6), 200],
    // A diagonal colour ramp with blotches: no single table colour.
    table: (x, y) => (Math.sin(x / 90) * Math.cos(y / 70) > 0.4 ? [150, 60, 40] : [60 + (x / 1400) * 140, 90 + (y / 1800) * 60, 160 - (x / 1400) * 100]),
    seed: 5,
  });
  const d = base.data;
  // Thumb over the left edge, lower third.
  for (let y = 1050; y < 1250; y++)
    for (let x = 150; x < 330; x++) {
      if ((x - 240) ** 2 / 90 ** 2 + (y - 1150) ** 2 / 100 ** 2 > 1) continue;
      const i = (y * base.width + x) * 4;
      d[i] = 222;
      d[i + 1] = 172;
      d[i + 2] = 140;
    }
  const r = analyse(base);
  assert.ok(!r.error, r.error);
  const m = measureLines(r.lines, r.at);
  near(m.right, 2.7, 0.08, 'right');
  near(m.top, 3.0, 0.08, 'top');
  near(m.bottom, 3.2, 0.08, 'bottom');
  // The thumb covers part of the left cut: measured from the clean part, or flagged.
  assert.ok(Math.abs(m.left - 3.1) <= 0.1 || r.lines.outer.left.found === false || r.lines.inner.left.found === false, 'left ' + m.left);
});

test('a photo without a card is reported, not measured', () => {
  const rand = rng(3);
  const data = new Uint8ClampedArray(400 * 300 * 4).map((_, i) => (i % 4 === 3 ? 255 : 30 + rand() * 6));
  const r = analyse({ width: 400, height: 300, data });
  assert.ok(r.error);
});

test('close-up photo where the card fills ~94% of the frame is still found and measured', () => {
  // Edges sit ~18-24 px from the photo border (1.5-2% margin), where an unclamped 4% search window
  // used to step outside the image and reject the whole card.
  const w = 1000,
    h = 1380;
  const frame = { left: 2.8, right: 3.2, top: 3.0, bottom: 3.0 };
  const img = photo({
    width: w,
    height: h,
    corners: [
      [24, 22],
      [w - 22, 26],
      [w - 20, h - 22],
      [22, h - 26],
    ],
    frame,
    border: [226, 198, 72],
    paint: (u, v) => [100 + 80 * Math.sin(u / 4), 120 + 60 * Math.cos(v / 5), 180],
    table: [25, 27, 32],
    seed: 19,
  });
  const r = analyse(img);
  assert.ok(!r.error, r.error);
  const m = measureLines(r.lines, r.at);
  near(m.left, 2.8, 0.1, 'left');
  near(m.right, 3.2, 0.1, 'right');
});

test('pale silver-border card on an uneven-lit light wood desk is found by the multi-detector ensemble', () => {
  const w = 1200,
    h = 1600;
  const frame = { left: 3.0, right: 3.0, top: 2.9, bottom: 3.1 };
  const img = photo({
    width: w,
    height: h,
    corners: [
      [180, 160],
      [1020, 175],
      [1010, 1345],
      [170, 1330],
    ],
    frame,
    // Modern Scarlet & Violet silver border on a warm light-wood desk with lighting gradient + wood grain.
    border: [192, 194, 198],
    paint: (u, v) => [40 + 110 * Math.abs(Math.sin(u / 4)), 65 + 90 * Math.abs(Math.cos(v / 5)), 150 + 70 * Math.sin((u + v) / 6)],
    table: (x, y) => {
      const grad = (x / w) * 32 - (y / h) * 18;
      const grain = 10 * Math.sin(y / 14 + Math.sin(x / 85) * 2);
      return [178 + grad + grain, 152 + grad + grain * 0.8, 122 + grad + grain * 0.6];
    },
    seed: 23,
  });
  const r = analyse(img);
  assert.ok(!r.error, r.error);
  const m = measureLines(r.lines, r.at);
  near(m.left, 3.0, 0.12, 'left');
  near(m.right, 3.0, 0.12, 'right');
});

test('full-art / holo card with uneven border brightness and neural corners is measured, not rejected', () => {
  const w = 1000,
    h = 1350;
  const corners = [
    [130, 110],
    [875, 118],
    [868, 1155],
    [122, 1148],
  ];
  const img = photo({
    width: w,
    height: h,
    corners,
    frame: { left: 2.7, right: 3.3, top: 3.0, bottom: 3.0 },
    border: [185, 188, 195],
    paint: (u, v) => [80 + 120 * Math.sin(u / 3), 60 + 130 * Math.cos(v / 3), 140 + 90 * Math.sin((u - v) / 4)],
    table: [40, 42, 46],
    seed: 31,
  });
  // Simulate strong rainbow/lamp holo sheen across the right and bottom borders (varies borderBands wildly).
  const d = img.data;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (x > 780 && x < 880 && y > 110 && y < 1160) {
        const i = (y * w + x) * 4;
        d[i] = Math.min(255, d[i] + 55);
        d[i + 1] = Math.max(0, d[i + 1] - 40);
        d[i + 2] = Math.min(255, d[i + 2] + 65);
      }
      if (y > 1070 && y < 1160 && x > 120 && x < 880) {
        const i = (y * w + x) * 4;
        d[i] = Math.max(0, d[i] - 80);
        d[i + 1] = Math.min(255, d[i + 1] + 45);
      }
    }
  // Slightly perturbed neural QuadDet corners (realistic 5-8 px error) -> refined + measured without false rejection.
  const aiCorners = corners.map(([x, y], idx) => [x + (idx % 2 ? 6 : -5), y + (idx < 2 ? -5 : 6)]);
  const r = analyse(img, { aiCorners });
  assert.ok(!r.error, r.error);
  assert.ok(r.lines && r.rect);
});

test('Yu-Gi-Oh! uses its 59 × 86 mm dimensions throughout the measurement', () => {
  const cardMm = { w: 59, h: 86 };
  const corners = askew(620, 920);
  const image = photo({ width: 620, height: 920, corners, cardMm,
    frame: { left: 2, right: 3, top: 3, bottom: 2 }, border: [240, 196, 60], paint: () => [70, 100, 150] });
  const r = analyse(image, { corners, cardMm });
  assert.ok(!r.error, r.error);
  assert.deepEqual(r.rect.size, { w: 67, h: 94 });
  assert.deepEqual(r.at, { x: [8, 59], y: [8, 86] });
  const measured = measureLines(r.lines, r.at);
  near(measured.left, 2, 0.18, 'left mm');
  near(measured.right, 3, 0.18, 'right mm');
});
