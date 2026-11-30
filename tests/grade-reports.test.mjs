// AI grading G1 · saved centering measurements (server/v2/grade-reports.mjs).
import { test, before, after } from 'node:test';
import './fx-clock.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'poke-grade-report-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
process.env.RARITYFOLIO_DATA = dir;
copyFileSync(new URL('../data/grading-prices.json', import.meta.url), join(dir, 'grading-prices.json'));
const { db, one, run } = await import('../server/db.mjs');
const { upsertSet, importRows } = await import('../server/importer.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');
const { LIMITS } = await import('../server/v2/grade-reports.mjs');

const src = 'https://example.test/fixture';
const call = (key, u, q = {}, b = {}, res) => routes.get(key).fn({ u, q, b, res, user: one('SELECT * FROM users WHERE id=?', u), req: { headers: {} } });
const fails = (fn, message) => assert.throws(fn, (err) => err.message === message);
let u, other, copy;

const vline = (a, b = 0, sigma = 0.02) => ({ a, b, sigma });
/** Card 63 × 88 mm drawn with a 1.5 mm margin; inner frame `l, r, t, btm` mm from the cut. */
const side = (l = 3, r = 3, t = 3, btm = 3) => ({
  lines: {
    outer: { left: vline(1.5), right: vline(64.5), top: vline(1.5), bottom: vline(89.5) },
    inner: { left: vline(1.5 + l), right: vline(64.5 - r), top: vline(1.5 + t), bottom: vline(89.5 - btm) },
  },
  size: { w: 66, h: 91 },
  at: { y: [5.5, 85.5], x: [5.5, 60.5] },
  ppm: 32,
  sourcePpm: 34,
  method: 'auto',
  quality: { residual: 0.4, found: 1 },
});
const jpeg = () => Buffer.concat([Buffer.from([255, 216, 255, 224]), Buffer.alloc(3000, 7)]).toString('base64');

before(() => {
  upsertSet({ id: 'sv3pt5', code: 'MEW', name: '151', series: 'Scarlet & Violet', released: '2023-09-22', source: src });
  importRows('fixture', [
    { kind: 'card', id: 'sv3pt5-199', set_id: 'sv3pt5', number: '199', name: 'Charizard ex', source: src },
    { kind: 'printing', id: 'sv3pt5-199:H', card_id: 'sv3pt5-199', variant: 'Holo', source: src },
  ]);
  u = Number(run("INSERT INTO users(handle,password) VALUES('misty','x')").lastInsertRowid);
  other = Number(run("INSERT INTO users(handle,password) VALUES('brock','x')").lastInsertRowid);
  const album = Number(run("INSERT INTO albums(user_id,name) VALUES(?,'A')", u).lastInsertRowid);
  copy = Number(run('INSERT INTO copies(user_id,printing_id,album_id) VALUES(?,?,?)', u, 'sv3pt5-199:H', album).lastInsertRowid);
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('a measurement saved to a copy gets the card, shares and grades recomputed on the server', () => {
  const r = call('POST grade-report', u, {}, { copy, front: side(2.7, 3.3, 3, 3), back: side(3, 3, 2.5, 3.5), photos: { front: jpeg() } });
  assert.equal(r.card.id, 'sv3pt5-199');
  assert.equal(r.printing.id, 'sv3pt5-199:H');
  assert.equal(r.copy, copy);
  assert.ok(Math.abs(r.measure.front.lr - 55) < 1e-9, '3.3 / 6 = 55 %');
  assert.ok(Math.abs(r.measure.back.tb - 58.333) < 0.01);
  const psa = r.grades.companies.find((g) => g.company === 'psa');
  assert.equal(psa.label, 'GEM MT 10');
  assert.equal(psa.borderline, false, '55.0 ± 0.34 still rounds to 55/45');
  assert.ok(r.measure.front.err > 0.2 && r.measure.front.err < 0.45, "±0.02 mm per line ≈ ±0.34 points");
  assert.equal(r.photos.front, '/api/v2/grade-photo?report=' + r.id + '&kind=front');
  assert.equal(r.photos.back, undefined);
  assert.equal(r.standards.saved, r.standards.current);

  // Updating one side keeps the other one and the photo.
  const again = call('POST grade-report', u, {}, { id: r.id, back: side(3, 3, 3, 3) });
  assert.ok(Math.abs(again.measure.front.lr - 55) < 1e-9);
  assert.equal(again.measure.back.tb, 50);
  assert.ok(again.photos.front);

  const listed = call('GET grade-reports', u, { copy });
  assert.equal(listed.count, 1);
  assert.equal(listed.reports[0].psa.label, 'GEM MT 10');
  assert.equal(listed.reports[0].own, '9,5');
  assert.equal(listed.reports[0].thumb, r.photos.front);

  // The photo is served only to its owner.
  let head = null,
    body = null;
  call('GET grade-photo', u, { report: r.id, kind: 'front' }, {}, { writeHead: (_s, h) => (head = h), end: (b) => (body = b) });
  assert.equal(head['Content-Type'], 'image/jpeg');
  assert.ok(body.length > 1000);
  fails(() => call('GET grade-photo', other, { report: r.id, kind: 'front' }), 'report_not_found');
  fails(() => call('GET grade-report', other, { id: r.id }), 'report_not_found');
  fails(() => call('POST grade-report', other, {}, { id: r.id, front: side() }), 'report_not_found');
});

test('broken lines, foreign copies and bad images are refused', () => {
  fails(() => call('POST grade-report', u, {}, {}), 'invalid_measure');
  const crossed = side();
  crossed.lines.inner.left = vline(0.5); // inner frame outside the cut
  fails(() => call('POST grade-report', u, {}, { front: crossed }), 'invalid_measure');
  const nan = side();
  nan.lines.outer.top.a = 'x';
  fails(() => call('POST grade-report', u, {}, { front: nan }), 'invalid_measure');
  fails(() => call('POST grade-report', other, {}, { copy, front: side() }), 'copy_not_found');
  fails(() => call('POST grade-report', u, {}, { printing: 'nope', front: side() }), 'printing_not_found');
  fails(() => call('POST grade-report', u, {}, { front: side(), photos: { front: Buffer.from('not an image at all').toString('base64') } }), 'invalid_image');
  // A card without a printing is fine (unidentified printing).
  const loose = call('POST grade-report', u, {}, { card: 'sv3pt5-199', front: side() });
  assert.equal(loose.card.id, 'sv3pt5-199');
  assert.equal(loose.printing, null);
  call('POST grade-report-delete', u, {}, { id: loose.id });
  fails(() => call('GET grade-report', u, { id: loose.id }), 'report_not_found');
  assert.equal(one('SELECT count(*) n FROM grade_photos WHERE report_id=?', loose.id).n, 0);
});

test('each account keeps at most LIMITS.reports measurements', () => {
  const keep = LIMITS.reports;
  LIMITS.reports = 2;
  try {
    const have = call('GET grade-reports', u).count;
    for (let i = have; i < 2; i++) call('POST grade-report', u, {}, { front: side() });
    fails(() => call('POST grade-report', u, {}, { front: side() }), 'report_limit');
  } finally {
    LIMITS.reports = keep;
  }
});

test('G2: angled shots with their quality and the issues of each side are stored', () => {
  const front = side(3, 3, 3, 3);
  front.issues = [
    { code: 'glare', level: 'retake', region: 'corner_tl', box: { x: 1 } },
    { code: 'frame_uncertain', level: 'warn', edge: 'left' },
    { code: 'Bad Code', level: 'warn' },
    { code: 'blur', level: 'fatal' },
  ];
  const r = call('POST grade-report', u, {}, {
    card: 'sv3pt5-199',
    front,
    photos: { front: jpeg(), front_tilt_h: jpeg(), front_tilt_v: jpeg(), back_tilt: jpeg() },
    photoQuality: { front_tilt_h: { keystoneTB: 0.21, light: 140, flag: true, issues: [{ code: 'tilt_axis', level: 'warn' }] } },
  });
  assert.deepEqual(r.front.issues, [
    { code: 'glare', level: 'retake', region: 'corner_tl' },
    { code: 'frame_uncertain', level: 'warn', edge: 'left' },
  ]);
  assert.deepEqual(Object.keys(r.photos).sort(), ['front', 'front_tilt_h', 'front_tilt_v'], 'unknown kinds are ignored');
  assert.deepEqual(r.photoQuality.front_tilt_h, { keystoneTB: 0.21, light: 140, issues: [{ code: 'tilt_axis', level: 'warn' }] });
  // null removes one angled shot; the others stay.
  const again = call('POST grade-report', u, {}, { id: r.id, photos: { front_tilt_v: null } });
  assert.deepEqual(Object.keys(again.photos).sort(), ['front', 'front_tilt_h']);
  fails(() => call('GET grade-photo', u, { report: r.id, kind: 'other' }), 'not_found');
  call('POST grade-report-delete', u, {}, { id: r.id });
});

test('G5: the submission plan gives raw prices, services and odds per company', () => {
  run("INSERT INTO prices(printing_id,amount,currency,observed,source) VALUES('sv3pt5-199:H',40,'USD','2026-11-20','https://example.test/fixture')");
  const a = call('POST grade-report', u, {}, { printing: 'sv3pt5-199:H', front: side(3, 3, 3, 3), back: side(3, 3, 3, 3) });
  const b = call('POST grade-report', u, {}, { printing: 'sv3pt5-199:H', front: side(2, 4, 3, 3) });
  const p = call('GET grade-plan', u, { reports: [a.id, b.id, 99999].join(','), currency: 'EUR' });
  assert.equal(p.currency, 'EUR');
  assert.ok(p.services.length >= 1);
  assert.equal(p.rows.length, 2, 'unknown and foreign ids are skipped');
  const [ra, rb] = p.rows;
  assert.ok(ra.raw > 0, 'raw price from the catalogue in EUR');
  assert.ok(ra.odds.psa.p10 > rb.odds.psa.p10, 'the off-centre card has worse odds');
  assert.equal(rb.odds.psa.potential, 'skip', '67/33 front: PSA cannot give a 9');
  assert.equal(ra.centeringOnly, true);
  assert.deepEqual(call('GET grade-plan', other, { reports: String(a.id) }).rows, []);
});

test('another card drops the old printing and copy; without a printing the cheapest latest price counts (N06)', () => {
  importRows('fixture', [
    { kind: 'card', id: 'sv3pt5-6', set_id: 'sv3pt5', number: '6', name: 'Charizard', source: src },
    { kind: 'printing', id: 'sv3pt5-6:X', card_id: 'sv3pt5-6', variant: 'Holo', source: src },
    { kind: 'printing', id: 'sv3pt5-6:Y', card_id: 'sv3pt5-6', variant: 'Normal', source: src },
  ]);
  const price = (printing, amount, observed) =>
    run("INSERT INTO prices(printing_id,source,currency,amount,observed) VALUES(?,?,'EUR',?,?)", printing, src, amount, observed);
  price('sv3pt5-6:X', 1, '2026-01-01');
  price('sv3pt5-6:X', 100, '2026-11-01');
  price('sv3pt5-6:Y', 10, '2026-11-01');
  const r = call('POST grade-report', u, {}, { copy, front: side() });
  assert.equal(r.printing.id, 'sv3pt5-199:H');
  const moved = call('POST grade-report', u, {}, { id: r.id, card: 'sv3pt5-6' });
  assert.equal(moved.card.id, 'sv3pt5-6');
  assert.equal(moved.printing, null, 'no printing picked for the new card yet');
  assert.equal(moved.copy, null);
  const again = call('GET grade-report', u, { id: r.id });
  assert.equal(again.card.id, 'sv3pt5-6', 'after a reload it is still the new card');
  const row = (list) => list.reports.find((x) => x.id === r.id);
  assert.equal(row(call('GET grade-reports', u, { currency: 'EUR' })).raw, 10, 'cheapest latest price, not an old or the highest one');
  assert.equal(call('GET grade-plan', u, { reports: String(r.id), currency: 'EUR' }).rows[0].raw, 10);
  call('POST grade-report', u, {}, { id: r.id, printing: 'sv3pt5-6:X' });
  assert.equal(row(call('GET grade-reports', u, { currency: 'EUR' })).raw, 100, 'a picked printing keeps its own price');
});
