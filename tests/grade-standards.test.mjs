// G0 · grading standards as data and the centering arithmetic (public/v2-grade-standards.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STANDARDS, share, splitText, shareError, meets, effectiveRows, companyGrade, allGrades, measureLines } from '../public/v2-grade-standards.js';

const company = (id) => STANDARDS.companies.find((c) => c.id === id);
const grade = (id, front, back) => companyGrade(company(id), front, back);

test('every row is sourced, dated and ordered from the best grade down', () => {
  assert.match(STANDARDS.checked, /^\d{4}-\d{2}-\d{2}$/);
  assert.deepEqual(
    STANDARDS.companies.map((c) => c.id),
    ['psa', 'bgs', 'cgc', 'tag', 'sgc', 'ace', 'pca'],
  );
  for (const c of [...STANDARDS.companies, STANDARDS.own]) {
    assert.ok(c.rows.length && c.below, c.id);
    for (let i = 0; i < c.rows.length; i++) {
      const r = c.rows[i];
      if (c !== STANDARDS.own) {
        assert.ok(STANDARDS.sources[r.src], c.id + ' ' + r.label + ' has a source');
        assert.ok(['high', 'medium', 'low'].includes(r.conf), c.id + ' ' + r.label);
      }
      assert.ok(r.front >= 50 && r.front <= 100, c.id + ' ' + r.label);
      if (i) {
        const up = c.rows[i - 1];
        assert.ok(up.grade >= r.grade, c.id + ' grades go down');
        assert.ok(up.front <= r.front, c.id + ' front limits only loosen going down');
      }
    }
    // A published back limit never gets stricter going down.
    const backs = effectiveRows(c).map((r) => r.back).filter((v) => v != null);
    assert.deepEqual(backs, [...backs].sort((a, b) => a - b), c.id + ' back limits');
  }
});

test('shares, splits and the rounding rule of published limits', () => {
  assert.equal(share(3, 3), 50);
  assert.equal(share(2, 3), 60);
  assert.equal(share(0, 0), null);
  assert.equal(splitText(2, 3), '40/60');
  assert.equal(splitText(2.9, 3.1, 1), '48,3/51,7');
  // 1 border of 3 mm off by 0.1 mm moves the split by ~0.83 points.
  assert.ok(Math.abs(shareError(3, 3, 0.1, 0) - 0.833) < 0.01);
  assert.equal(meets(55.4, 55), true);
  assert.equal(meets(55.5, 55), false);
  assert.equal(meets(62.4, 62.5), true);
  assert.equal(meets(62.8, 62.5), false);
  assert.equal(meets(59.4, 60, true), true, 'ACE: "less than 60/40"');
  assert.equal(meets(59.6, 60, true), false);
  assert.equal(meets(70, null), true, 'no published limit');
});

test('PSA: the 10 needs 55/45 front and 75/25 back, the worse side limits', () => {
  assert.equal(grade('psa', { lr: 54, tb: 52 }, { lr: 70, tb: 60 }).label, 'GEM MT 10');
  const front = grade('psa', { lr: 57, tb: 52 }, { lr: 60, tb: 60 });
  assert.equal(front.grade, 9);
  assert.equal(front.limiting, 'front');
  const back = grade('psa', { lr: 52, tb: 52 }, { lr: 80, tb: 60 });
  assert.equal(back.grade, 9);
  assert.equal(back.limiting, 'back');
  // 64/36 is an 8 by the table; the 5 % front leeway for 7–9 can make it a 9.
  const leeway = grade('psa', { lr: 64, tb: 50 }, { lr: 60, tb: 60 });
  assert.equal(leeway.grade, 8);
  assert.equal(leeway.lenient.grade, 9);
  // The leeway never reaches a 10.
  assert.equal(grade('psa', { lr: 58, tb: 50 }, null).lenient, null);
  // Uncertainty: 54 ± 1.5 may round to 56 → on the limit.
  assert.equal(grade('psa', { lr: 54, tb: 50, err: 1.5 }, null).borderline, true);
  assert.equal(grade('psa', { lr: 52, tb: 50, err: 0.5 }, null).borderline, false);
  // Worse than every row.
  const bad = grade('psa', { lr: 88, tb: 50 }, null);
  assert.equal(bad.grade, null);
  assert.equal(bad.label, '≤ 4');
  assert.equal(bad.frontOnly, true);
});

test('BGS 9.5 needs 50/50 one way, Pristine 50/50 both ways', () => {
  assert.equal(grade('bgs', { lr: 50.3, tb: 54 }, { lr: 58, tb: 55 }).label, 'Gem Mint 9.5');
  assert.equal(grade('bgs', { lr: 50.3, tb: 50.4 }, { lr: 54, tb: 52 }).label, 'Pristine 10');
  assert.equal(grade('bgs', { lr: 52, tb: 54 }, { lr: 58, tb: 55 }).label, 'Mint 9');
});

test('CGC, TAG, SGC, ACE and PCA rows', () => {
  // CGC Pristine has no published back limit: it inherits Gem Mint's 75/25.
  const cgc = grade('cgc', { lr: 50.3, tb: 50.4 }, { lr: 70, tb: 60 });
  assert.equal(cgc.label, 'Pristine 10');
  assert.equal(cgc.derivedBack, true);
  assert.equal(grade('cgc', { lr: 50.3, tb: 50.4 }, { lr: 80, tb: 60 }).label, 'Mint 9');
  assert.equal(grade('cgc', { lr: 61, tb: 50 }, null).scope, 'sports');
  assert.equal(grade('tag', { lr: 51, tb: 50 }, { lr: 52, tb: 51 }).label, 'Pristine 10');
  assert.equal(grade('tag', { lr: 54, tb: 50 }, { lr: 66, tb: 50 }).label, 'Mint 9');
  assert.equal(grade('tag', { lr: 62.4, tb: 50 }, { lr: 80, tb: 50 }).label, 'NM-MT+ 8.5');
  // SGC publishes no back limit at all.
  assert.equal(grade('sgc', { lr: 54, tb: 50 }, { lr: 92, tb: 50 }).label, 'Gem Mint 10');
  assert.equal(grade('ace', { lr: 59.4, tb: 50 }, { lr: 65, tb: 50 }).grade, 10);
  assert.equal(grade('ace', { lr: 59.6, tb: 50 }, { lr: 65, tb: 50 }).grade, 9);
  assert.equal(grade('pca', { lr: 61, tb: 50 }, null).label, '< 10');
  const all = allGrades({ lr: 53, tb: 51 }, { lr: 62, tb: 58 });
  assert.equal(all.own.label, '9,5');
  assert.equal(all.companies.length, 7);
});

test('editor lines → borders at the worse end of each edge, uncertainty and skew', () => {
  const vline = (a, b = 0, sigma = 0) => ({ a, b, sigma });
  const lines = {
    outer: { left: vline(1), right: vline(64), top: vline(1), bottom: vline(89) },
    inner: { left: vline(4), right: vline(61), top: vline(4), bottom: vline(86) },
  };
  const at = { y: [5, 85], x: [5, 60] };
  const even = measureLines(lines, at);
  assert.equal(even.lr, 50);
  assert.equal(even.tb, 50);
  assert.equal(even.skewDeg, 0);
  // The printed frame turns: the left border grows from 3 mm to 3.8 mm down the card.
  lines.inner.left = vline(4 - 0.01 * 5, 0.01, 0.05);
  const tilted = measureLines(lines, at);
  assert.ok(Math.abs(tilted.left - 3.8) < 1e-9, 'worse end counts');
  assert.ok(Math.abs(tilted.lr - (100 * 3.8) / 6.8) < 1e-9);
  assert.ok(tilted.lrErr > 0 && tilted.err === tilted.lrErr);
  assert.ok(tilted.skewDeg > 0.5 && tilted.skewDeg < 0.6);
});
