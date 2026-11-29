// AI grading G6 + G7 · batches of cards, waiting for the AI limit, calibration pairs
// (server/v2/grade-batch.mjs, server/v2/grade-ai.mjs).
import { test, before, after } from 'node:test';
import './fx-clock.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'poke-grade-batch-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
process.env.RARITYFOLIO_DATA = dir;
process.env.OLLAMA_API_KEY = 'test-key';
const { db, one, run, changeQuantity } = await import('../server/db.mjs');
const { upsertSet, importRows } = await import('../server/importer.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');
const { aiTransport, kick, AI_LIMITS, CORNERS_PROMPT } = await import('../server/v2/grade-ai.mjs');
const { CALIBRATION } = await import('../server/v2/grade-batch.mjs');

const src = 'https://example.test/fixture';
const user = (id) => one('SELECT * FROM users WHERE id=?', id);
const call = (key, u, q = {}, b = {}) => routes.get(key).fn({ u, q, b, user: user(u), req: { headers: {} } });
const fails = async (fn, message) => assert.rejects(async () => fn(), (err) => err.message === message);
const vline = (a) => ({ a, b: 0, sigma: 0.02 });
const side = (l = 3, r = 3) => ({
  lines: {
    outer: { left: vline(1.5), right: vline(64.5), top: vline(1.5), bottom: vline(89.5) },
    inner: { left: vline(1.5 + l), right: vline(64.5 - r), top: vline(4.5), bottom: vline(86.5) },
  },
  size: { w: 66, h: 91 },
  at: { y: [5.5, 85.5], x: [5.5, 60.5] },
  ppm: 32,
});
const jpeg = () => Buffer.concat([Buffer.from([255, 216, 255, 224]), Buffer.alloc(2000, 9)]).toString('base64');
const inputs = () => ({ corners: jpeg(), edges: jpeg(), front: jpeg(), back: jpeg() });
let calls = 0;
aiTransport.fetch = async (url, init) => {
  calls++;
  const prompt = JSON.parse(init.body).messages[1].content;
  const clean = Object.fromEntries(['F1', 'F2', 'F3', 'F4', 'B1', 'B2', 'B3', 'B4', 'FT', 'FR', 'FB', 'FL', 'BT', 'BR', 'BB', 'BL'].map((id) => [id, { assessable: true, defects: [] }]));
  const content = prompt === CORNERS_PROMPT ? JSON.stringify({ tiles: clean }) : JSON.stringify({ assessable: { front: true, back: true }, defects: [] });
  return new Response(JSON.stringify({ message: { content } }), { status: 200 });
};

let u, other, album;
before(() => {
  upsertSet({ id: 'base1', code: 'BS', name: 'Base Set', series: 'Base', released: '1999-01-09', source: src });
  upsertSet({ id: 'base2', code: 'JU', name: 'Jungle', series: 'Base', released: '1999-06-16', source: src });
  importRows('fixture', [
    { kind: 'card', id: 'base1-4', set_id: 'base1', number: '4', name: 'Charizard', source: src },
    { kind: 'printing', id: 'base1-4:H', card_id: 'base1-4', variant: 'Holo', source: src },
    { kind: 'card', id: 'base1-58', set_id: 'base1', number: '58', name: 'Pikachu', source: src },
    { kind: 'printing', id: 'base1-58:N', card_id: 'base1-58', variant: 'Normal', source: src },
    { kind: 'card', id: 'base2-12', set_id: 'base2', number: '12', name: 'Vaporeon', source: src },
    { kind: 'printing', id: 'base2-12:H', card_id: 'base2-12', variant: 'Holo', source: src },
  ]);
  for (const [p, a] of [
    ['base1-4:H', 400],
    ['base1-58:N', 4],
    ['base2-12:H', 30],
  ])
    run("INSERT INTO prices(printing_id,amount,currency,observed,source) VALUES(?,?,'USD','2026-11-20',?)", p, a, src);
  u = Number(run("INSERT INTO users(handle,password) VALUES('sabrina','x')").lastInsertRowid);
  other = Number(run("INSERT INTO users(handle,password) VALUES('blaine','x')").lastInsertRowid);
  for (const id of [u, other]) run('INSERT INTO ai_consent(user_id) VALUES(?)', id);
  album = Number(run("INSERT INTO albums(user_id,name) VALUES(?,'A')", u).lastInsertRowid);
  for (const p of ['base1-4:H', 'base1-58:N', 'base2-12:H']) changeQuantity(u, p, album, 1);
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('candidates are owned printings, most valuable first, filterable by set and price', () => {
  const all = call('GET grade-batch-candidates', u, { currency: 'EUR' });
  assert.deepEqual(all.items.map((x) => x.printing), ['base1-4:H', 'base2-12:H', 'base1-58:N']);
  assert.equal(all.sets.length, 2);
  assert.deepEqual(call('GET grade-batch-candidates', u, { set: 'base1' }).items.map((x) => x.card), ['base1-4', 'base1-58']);
  assert.equal(call('GET grade-batch-candidates', u, { min: 20, currency: 'EUR' }).items.length, 2);
  assert.equal(call('GET grade-batch-candidates', other).items.length, 0);
});

test('a batch makes draft reports; measured cards queue for the AI and wait for the limit', async () => {
  await fails(() => call('POST grade-batch', other, {}, { items: [{ printing: 'base1-4:H' }] }), 'not_owned');
  const b = call('POST grade-batch', u, {}, { title: 'Base Set holos', items: [{ printing: 'base1-4:H' }, { printing: 'base2-12:H' }] });
  assert.equal(b.items.length, 2);
  assert.equal(b.counts.draft, 2);
  assert.equal(call('GET grade-reports', u).count, 0, 'drafts are not listed as measurements');
  // Measure the first card (the centering screen saves into the draft).
  const r1 = b.items[0].report;
  call('POST grade-report', u, {}, { id: r1, front: side(), back: side() });
  assert.equal(call('GET grade-batch', u, { id: b.id }).counts.measured, 1);
  // The hourly limit is used up: a batch card waits instead of failing.
  const keep = AI_LIMITS.memberHour;
  AI_LIMITS.memberHour = 0;
  try {
    const s = call('POST grade-ai', u, {}, { report: r1, inputs: inputs(), batch: b.id });
    assert.equal(s.status, 'queued');
    await kick();
    assert.equal(calls, 0, 'nothing runs while the limit is used up');
    assert.equal(call('GET grade-batch', u, { id: b.id }).items[0].waiting, true);
    // Outside a batch the same situation is an error.
    const lone = call('POST grade-report', u, {}, { printing: 'base1-58:N', front: side() });
    await fails(() => call('POST grade-ai', u, {}, { report: lone.id, inputs: inputs() }), 'ai_quota');
  } finally {
    AI_LIMITS.memberHour = keep;
  }
  // The limit frees up: the waiting card runs and is charged then.
  await kick();
  assert.equal(calls, 2);
  const v = call('GET grade-batch', u, { id: b.id });
  assert.equal(v.items[0].status, 'done');
  assert.ok(v.items[0].score.p10 > 0.5, 'clean, centred card');
  assert.equal(call('GET grade-ai-quota', u).used.hour, 1);
  // Deleting the batch drops the untouched draft and keeps the measured card.
  call('POST grade-batch-delete', u, {}, { id: b.id });
  assert.equal(one('SELECT count(*) n FROM grade_reports WHERE id=?', b.items[1].report).n, 0);
  assert.equal(one('SELECT batch_id FROM grade_reports WHERE id=?', r1).batch_id, null);
});

test('calibration pairs a report of a copy with the certificate the copy got later', () => {
  const empty = call('GET grade-calibration', u);
  assert.equal(empty.pairs, 0);
  assert.equal(empty.published, false);
  // A copy with an AI-graded report, then a real PSA 9 certificate on that copy.
  const copy = Number(run('INSERT INTO copies(user_id,printing_id,album_id) VALUES(?,?,?)', u, 'base2-12:H', album).lastInsertRowid);
  const r = call('POST grade-report', u, {}, { copy, front: side(), back: side() });
  run('UPDATE grade_reports SET score=? WHERE id=?', JSON.stringify({ companies: { psa: { likely: { grade: 9, label: '9' }, p10: 0.2 } } }), r.id);
  const g = Number(run("INSERT INTO grades(user_id,printing_id,company,grade,certificate) VALUES(?,?,'PSA','9','123456')", u, 'base2-12:H').lastInsertRowid);
  run('UPDATE copies SET grade_id=? WHERE id=?', g, copy);
  const c = call('GET grade-calibration', u);
  assert.equal(c.pairs, 1);
  assert.equal(c.published, false, 'rates only from ' + CALIBRATION.publish + ' pairs');
  const keep = CALIBRATION.publish;
  CALIBRATION.publish = 1;
  try {
    const p = call('GET grade-calibration', u);
    assert.equal(p.companies.psa.exact, 1);
    assert.ok(Math.abs(p.companies.psa.brier - 0.04) < 1e-9);
  } finally {
    CALIBRATION.publish = keep;
  }
});
