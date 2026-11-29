// AI grading G3 · findings → subgrades, score and per-company odds (public/v2-grade-score.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { estimate, grade, mergeFindings, wearFindings, reasons } from '../public/v2-grade-score.js';

const none = { corners: {}, edges: {}, surface: { front: [], back: [] } };
const perfect = { front: { lr: 50.5, tb: 51, err: 0.3 }, back: { lr: 52, tb: 51, err: 0.3 } };

test('a flawless, centred card: all subgrades 10 and a near-certain PSA 10', () => {
  const r = estimate(none, perfect);
  assert.deepEqual(r.subs, { centering: 10, corners: 10, edges: 10, surface: 10 });
  assert.equal(r.score, 10);
  assert.ok(r.companies.psa.p10 > 0.97, 'PSA 10 odds ' + r.companies.psa.p10);
  assert.equal(r.companies.psa.likely.grade, 10);
  // Pristine needs near-perfect centering at TAG (51/49 front, 52/48 back).
  assert.ok(r.companies.tag.dist.some((d) => d.label === 'Pristine'));
  assert.equal(r.reasons.length, 0);
});

test('off-centre front: PSA caps at 9 whatever the condition', () => {
  const r = estimate(none, { front: { lr: 58, tb: 52, err: 0.3 }, back: perfect.back });
  assert.equal(r.companies.psa.likely.grade, 9);
  assert.ok(r.companies.psa.p10 < 0.02);
  assert.ok(r.subs.centering <= 9);
  assert.equal(r.reasons[0].type, 'centering');
});

test('a sure crease caps every company far below 9', () => {
  const f = { ...none, surface: { front: [{ type: 'crease', severity: 1, confidence: 0.95, x: 0.4, y: 0.5 }], back: [] } };
  const r = estimate(f, perfect);
  assert.ok(r.companies.psa.likely.grade <= 4, JSON.stringify(r.companies.psa.likely));
  assert.ok(r.companies.cgc.likely.grade <= 4.5);
  assert.ok(r.subs.surface <= 6);
  assert.equal(r.reasons[0].type, 'crease');
});

test('a whitened corner costs the 10; an unsure finding only shifts the odds', () => {
  const sure = { ...none, corners: { B3: [{ type: 'whitening', severity: 1, confidence: 0.85 }] } };
  const a = estimate(sure, perfect);
  assert.equal(a.subs.corners, 9);
  assert.equal(a.companies.psa.likely.grade, 9);
  const unsure = { ...none, corners: { B3: [{ type: 'whitening', severity: 1, confidence: 0.3 }] } };
  const b = estimate(unsure, perfect);
  assert.equal(b.subs.corners, 10, 'below 0.5 confidence the subgrade ignores it');
  assert.ok(b.companies.psa.p10 > 0.55 && b.companies.psa.p10 < 0.85, 'odds reflect the 30 % ' + b.companies.psa.p10);
});

test('pixel and model findings merge; wear findings map to tile ids', () => {
  const cv = wearFindings({ assessable: true, corners: { tl: { share: 0.06, severity: 1 }, tr: { share: 0, severity: -1 }, br: { share: 0, severity: -1 }, bl: { share: 0, severity: -1 } }, edges: { top: { share: 0.2, severity: 2 }, right: { share: 0, severity: -1 }, bottom: { share: 0, severity: -1 }, left: { share: 0, severity: -1 } } }, 'back');
  assert.deepEqual(Object.keys(cv.corners), ['B1']);
  assert.deepEqual(Object.keys(cv.edges), ['BT']);
  const ai = { corners: { B1: [{ type: 'whitening', severity: 2, confidence: 0.7 }, { type: 'ding', severity: 1, confidence: 0.6 }] }, surface: { front: [{ type: 'scratch', severity: 1, confidence: 0.8 }], back: [] } };
  const m = mergeFindings(cv, ai);
  assert.equal(m.corners.B1.length, 2, 'whitening once, plus the ding');
  assert.equal(m.corners.B1.find((d) => d.type === 'whitening').severity, 2);
  assert.equal(m.surface.front.length, 1);
  const g = grade(m, perfect);
  const r = reasons(m, g);
  assert.ok(r[0].cost >= r[r.length - 1].cost);
  // Same input, same numbers (seeded simulation, browser and server agree).
  assert.deepEqual(estimate(m, perfect), estimate(m, perfect));
});

test('places the model could not see widen the odds instead of counting as clean', () => {
  const blind = { ...none, unassessable: ['F1', 'F2', 'F3', 'F4', 'B1', 'B2', 'B3', 'B4'].map((id) => ({ id, reason: 'blur' })) };
  const r = estimate(blind, perfect);
  assert.equal(r.subs.corners, 10, 'the sure subgrade does not invent defects');
  assert.ok(r.companies.psa.p10 < 0.2, 'eight unseen corners make a 10 unlikely: ' + r.companies.psa.p10);
  assert.equal(r.reasons.length, 0);
});
