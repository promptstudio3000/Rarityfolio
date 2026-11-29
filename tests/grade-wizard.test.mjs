// Grading wizard (23. 11. 2026): the live camera check that turns into one tip for the user
// (public/v2-grade-capture.js) and the rough slab values of the result (public/v2-grade-value.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liveCheck, tipText, LIVE } from '../public/v2-grade-capture.js';
import { gradedValues, slabOutlook, multiple, round, psaWord, FLOOR_EUR } from '../public/v2-grade-value.js';
import { photo } from './grade-synthetic.mjs';

// A phone frame in portrait as the live check sees it (longer side SMALL = 420 px).
const W = 315,
  H = 420;
const frame = { left: 3, right: 3, top: 3, bottom: 3 };
const shot = (corners, extra = {}) => photo({ width: W, height: H, corners, frame, border: [230, 200, 64], paint: (u, v) => [70 + (u % 9) * 6, 110, 190 - (v % 7) * 5], ...extra });
/** Card corners for a card of height h px centred in the frame, top edge shrunk by `keystone`. */
const centred = (h, keystone = 0, dx = 0) => {
  const w = (h * 63) / 88;
  const x = (W - w) / 2 + dx,
    y = (H - h) / 2;
  const s = (w * keystone) / 2;
  return [
    [x + s, y],
    [x + w - s, y],
    [x + w, y + h],
    [x, y + h],
  ];
};
const flat = { kind: 'flat' };
const capW = 4032; // a 12 MP phone photo
/** Runs the same frame several times, as the camera loop does, and returns the last result. */
const frames = (img, step, ctx, n = 4) => {
  let r = null;
  for (let i = 0; i < n; i++) r = liveCheck(img, step, ctx);
  return r;
};

test('a card that fills the frame and is held still is ready to shoot', () => {
  const img = shot(centred(300));
  const ctx = { capW };
  const first = liveCheck(img, flat, ctx);
  assert.ok(first.quad, 'card found');
  assert.equal(first.tip, 'steady', 'the first frame cannot know yet whether the phone is still');
  const r = frames(img, flat, ctx);
  assert.equal(r.tip, 'ok');
  assert.equal(r.ok, true);
  assert.ok(r.ppm > LIVE.flat.ppm, 'enough pixels per mm: ' + r.ppm);
});

test('the tip says what to fix, one thing at a time', () => {
  // Nothing on the mat.
  const empty = photo({ width: W, height: H, corners: [[-50, -50], [-40, -50], [-40, -40], [-50, -40]], frame, border: [24, 26, 30], paint: () => [24, 26, 30] });
  assert.equal(liveCheck(empty, flat, { capW }).tip, 'find');
  // Far away: the card is small in the picture.
  assert.equal(frames(shot(centred(140)), flat, { capW }).tip, 'closer');
  // Too close: the card runs off the picture.
  assert.equal(frames(shot(centred(300, 0, 70)), flat, { capW }).tip, 'back');
  // Held at an angle on a flat step.
  assert.equal(frames(shot(centred(300, 0.2)), flat, { capW }).tip, 'flat');
});

test('the limits relax after a while without a photo', () => {
  const img = shot(centred(300, 0.085)); // 8.5 % keystone: over the normal limit, under the relaxed one
  assert.equal(frames(img, flat, { capW }).tip, 'flat');
  assert.equal(frames(img, flat, { capW, relaxed: true }).tip, 'ok');
  assert.ok(LIVE.relaxed.angle > LIVE.flat.angle && LIVE.relaxed.ppm < LIVE.flat.ppm);
});

test('angled steps want the card tilted over the asked axis', () => {
  const tiltH = { kind: 'tilt', axis: 'h' };
  assert.equal(frames(shot(centred(300)), tiltH, { capW }).tip, 'tilt', 'a flat card is not tilted');
  // A slight lean (keystone 0.2, about 14°) is not the 30–45° the tip asks for; 0.32 (about 25°) is.
  assert.equal(frames(shot(centred(300, 0.2)), tiltH, { capW }).tip, 'tilt');
  assert.equal(frames(shot(centred(300, 0.32)), tiltH, { capW }).tip, 'ok');
});

test('every tip has a short instruction and a calmer second line', () => {
  for (const tip of ['find', 'back', 'closer', 'flat', 'glare', 'dark', 'steady', 'ok']) {
    const [main, sub] = tipText(tip, flat);
    assert.ok(main && sub, tip);
    assert.ok(main.length <= 40, 'short: ' + main);
    assert.doesNotMatch(main + sub, /px|mm\b|%/, 'no raw numbers in the tip');
  }
  assert.notEqual(tipText('tilt', { kind: 'tilt', axis: 'h' })[0], tipText('tilt', { kind: 'tilt', axis: 'v' })[0]);
});

test('slab values grow with the grade and never fall under the floor', () => {
  for (const raw of [0.2, 3, 20, 80, 400, 3000]) {
    const v = gradedValues(raw, { eur: 1 });
    assert.ok(v[10] > v[9] && v[9] >= v[8] && v[8] >= v.low, 'ordered at ' + raw);
    assert.ok(v[10] >= raw, 'a 10 is worth at least the raw card at ' + raw);
    for (const g of ['10', '9', '8', 'low']) assert.ok(v[g] >= FLOOR_EUR[g] - 0.05, 'floor ' + g + ' at ' + raw);
  }
  // Cheap cards gain more by grading than dear ones.
  assert.ok(multiple(5, '10') > multiple(300, '10'));
  assert.ok(multiple(300, '10') > multiple(5000, '10'));
  // Smooth between the anchors: no jump at a tier boundary.
  assert.ok(Math.abs(multiple(49.9, '10') - multiple(50.1, '10')) < 0.01);
  // Czech crowns: the same estimate, 25 Kč to the euro.
  const eur = gradedValues(120, { eur: 1 }),
    czk = gradedValues(120 * 25, { eur: 25 });
  assert.ok(Math.abs(czk[10] / 25 - eur[10]) / eur[10] < 0.03);
  assert.equal(gradedValues(0), null);
  assert.equal(gradedValues(null), null);
});

test('the expected slab value sits between its grades', () => {
  const v = gradedValues(100);
  const o = slabOutlook(v, { p10: 0.2, p9: 0.5, p8: 0.2, pLow: 0.1 });
  assert.ok(o.expected > v.low && o.expected < v[10]);
  assert.ok(o.ifNot10 < o.expected, 'without the 10 the slab is worth less');
  assert.equal(slabOutlook(v, { p10: 1, p9: 0, p8: 0, pLow: 0 }).expected, v[10]);
  assert.equal(slabOutlook(null, {}), null);
});

test('rounding and grade names for the slab label', () => {
  assert.equal(round(1234), 1200);
  assert.equal(round(57.3), 57);
  assert.equal(round(8.47), 8.5);
  assert.equal(psaWord(10), 'GEM MT');
  assert.equal(psaWord(9), 'MINT');
  assert.equal(psaWord(8.5), 'NM-MT');
  assert.equal(psaWord('x'), '');
});

test('a pitch-dark frame asks for light, a dark mat does not', () => {
  const black = photo({ width: W, height: H, corners: [[-50, -50], [-40, -50], [-40, -40], [-50, -40]], frame, border: [4, 4, 5], paint: () => [4, 4, 5], table: [4, 4, 5] });
  assert.equal(liveCheck(black, flat, { capW }).tip, 'dark');
  const mat = photo({ width: W, height: H, corners: [[-50, -50], [-40, -50], [-40, -40], [-50, -40]], frame, border: [24, 26, 30], paint: () => [24, 26, 30] });
  assert.equal(liveCheck(mat, flat, { capW }).tip, 'find');
  const [main] = tipText('glare_torch', flat);
  assert.ok(main);
});

test('a busy table outside the guide frame does not hide the card', () => {
  // Bright stripes around the card: with the search limited to the frame, the card is found.
  const corners = centred(300);
  const img = shot(corners, { table: (x, y) => ((Math.floor(x / 23) + Math.floor(y / 31)) % 2 ? [220, 60, 40] : [30, 160, 220]) });
  const w = (300 * 63) / 88;
  const roi = { x: (W - w) / 2 - 25, y: (H - 300) / 2 - 25, w: w + 50, h: 350 };
  const r = frames(img, flat, { capW, roi });
  assert.ok(r.quad, 'card found');
  const cx = r.quad.reduce((a, p) => a + p[0], 0) / 4;
  assert.ok(Math.abs(cx - W / 2) < 10, 'the card, not the stripes: ' + cx);
});

test('the tilt meter reads the angle from the outline', async () => {
  const { tiltOf } = await import('../public/v2-grade-capture.js');
  const square = [[100, 100], [200, 100], [200, 240], [100, 240]];
  assert.ok(tiltOf(square, 420).total < 0.5, 'a straight card is flat');
  // Top edge 20 % shorter: the top is further away; the angle grows with the foreshortening.
  const a = tiltOf([[110, 100], [190, 100], [200, 240], [100, 240]], 420);
  const b = tiltOf([[125, 100], [175, 100], [200, 240], [100, 240]], 420);
  assert.ok(a.pitch > 5 && b.pitch > a.pitch && Math.abs(a.yaw) < 1);
  // Left edge shorter: the left side is further away (yaw > 0).
  assert.ok(tiltOf([[100, 120], [200, 100], [200, 240], [100, 220]], 420).yaw > 5);
});
