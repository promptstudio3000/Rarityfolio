// AI grading G2 · photo quality checks and retake requests (public/v2-grade-quality.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyse } from '../public/v2-grade-cv.js';
import { assess, edgeBlur, glareMap, LIMITS } from '../public/v2-grade-quality.js';
import { photo } from './grade-synthetic.mjs';

const frame = { left: 3, right: 3, top: 3, bottom: 3 };
const card = (extra = {}) =>
  photo({
    width: 1300,
    height: 1700,
    corners: [
      [120, 110],
      [1180, 125],
      [1190, 1590],
      [110, 1580],
    ],
    frame,
    border: [230, 200, 64],
    paint: (u, v) => [120 + 90 * Math.sin(u / 3), 100 + 50 * Math.cos(v / 4), 170],
    ...extra,
  });
/** Extra box blur of radius r (an out-of-focus photo). */
function blur(img, r) {
  const { width: w, height: h, data } = img;
  const out = new Uint8ClampedArray(data.length);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      for (let k = 0; k < 4; k++) {
        let s = 0,
          n = 0;
        for (let dy = -r; dy <= r; dy += 2)
          for (let dx = -r; dx <= r; dx += 2) {
            const xx = x + dx,
              yy = y + dy;
            if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
            s += data[(yy * w + xx) * 4 + k];
            n++;
          }
        out[(y * w + x) * 4 + k] = s / n;
      }
  return { width: w, height: h, data: out };
}
const codes = (r) => r.issues.map((i) => i.code + ':' + i.level);

test('a sharp, evenly lit straight photo needs no retake', () => {
  const r = analyse(card());
  assert.ok(!r.error, r.error);
  const q = assess(r);
  assert.equal(q.retake, false, codes(q).join(' '));
  const b = edgeBlur(r.rect, r.lines);
  assert.ok(b.mm < LIMITS.blur.warn, 'edge width ' + b.mm);
  assert.ok(glareMap(r.rect).total < 0.001);
});

test('an out-of-focus photo asks for a retake because of blur', () => {
  const r = analyse(blur(card({ seed: 2 }), 12));
  assert.ok(!r.error, r.error);
  const q = assess(r);
  const b = q.issues.find((i) => i.code === 'blur');
  assert.ok(b, codes(q).join(' '));
  assert.equal(b.level, 'retake');
});

test('glare over a corner is reported with the corner to retake', () => {
  const img = card({ seed: 3 });
  // A white highlight over the top-left corner of the card.
  for (let y = 100; y < 260; y++)
    for (let x = 110; x < 290; x++) {
      if ((x - 180) ** 2 + (y - 170) ** 2 > 75 ** 2) continue;
      const i = (y * img.width + x) * 4;
      img.data[i] = img.data[i + 1] = img.data[i + 2] = 255;
    }
  const r = analyse(img);
  assert.ok(!r.error, r.error);
  const q = assess(r);
  const g = q.issues.find((i) => i.code === 'glare');
  assert.ok(g, codes(q).join(' '));
  assert.equal(g.level, 'retake');
  assert.equal(g.region, 'corner_tl');
  assert.ok(g.box.x < 15 && g.box.y < 15, 'box near the top-left corner');
});

test('angled shots: the card must be tilted over the asked axis', () => {
  // Tilted over the horizontal axis: the far (top) edge is shorter.
  const tilted = photo({
    width: 1300,
    height: 1500,
    corners: [
      [270, 140],
      [1030, 140],
      [1180, 1330],
      [120, 1330],
    ],
    frame,
    border: [230, 200, 64],
    paint: (u, v) => [120 + 90 * Math.sin(u / 3), 100 + 50 * Math.cos(v / 4), 170],
    seed: 4,
  });
  const r = analyse(tilted, { tilt: true });
  assert.ok(!r.error, r.error);
  assert.ok(r.quality.keystoneTB > 0.2, 'top/bottom differ: ' + r.quality.keystoneTB);
  assert.ok(!r.lines, 'angled shots carry no border lines');
  assert.equal(assess(r, { kind: 'tilt', axis: 'h' }).retake, false, codes(assess(r, { kind: 'tilt', axis: 'h' })).join(' '));
  // The same photo as a vertical-axis shot is not tilted enough that way.
  const v = assess(r, { kind: 'tilt', axis: 'v' });
  assert.ok(v.issues.some((i) => i.code === 'tilt_more' && i.level === 'retake'), codes(v).join(' '));
  // A flat photo offered as an angled shot.
  const flat = analyse(card({ seed: 5 }), { tilt: true });
  assert.ok(assess(flat, { kind: 'tilt', axis: 'h' }).issues.some((i) => i.code === 'tilt_more'));
});
