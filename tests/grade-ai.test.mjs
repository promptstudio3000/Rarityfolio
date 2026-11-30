// AI grading G3 · AI jobs, model replies, limits and the score (server/v2/grade-ai.mjs).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'poke-grade-ai-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
process.env.RARITYFOLIO_DATA = dir;
process.env.OLLAMA_API_KEY = 'test-key';
delete process.env.RARITYFOLIO_GRADE_AI;
const { db, one, run } = await import('../server/db.mjs');
const { upsertSet, importRows } = await import('../server/importer.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');
const { aiTransport, kick, AI_LIMITS, cleanTiles, cleanSurface, CORNERS_PROMPT } = await import('../server/v2/grade-ai.mjs');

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
const inputs = () => ({ corners: jpeg(), edges: jpeg(), front: jpeg(), back: jpeg(), front_tilt_h: jpeg() });

// A fake vision model: corners/edges and surface answers by prompt; counts calls.
let calls = [],
  mode = 'ok';
aiTransport.fetch = async (url, init) => {
  const body = JSON.parse(init.body);
  assert.equal(init.headers.Authorization, 'Bearer test-key');
  const prompt = body.messages[1].content;
  calls.push({ corners: prompt === CORNERS_PROMPT, images: body.messages[1].images.length });
  if (mode === 'down') return new Response('{}', { status: 502 });
  const content =
    prompt === CORNERS_PROMPT
      ? 'Here you go:\n```json\n' +
        JSON.stringify({
          tiles: {
            F1: { assessable: true, defects: [] },
            B3: { assessable: true, defects: [{ type: 'whitening', severity: 1, confidence: 0.9, note: 'white specks on the tip' }] },
            B4: { assessable: false, reason: 'glare' },
            FT: { assessable: true, defects: [{ type: 'laser', severity: 7, confidence: 3 }] },
          },
        }) +
        '\n```'
      : JSON.stringify({ assessable: { front: true, back: true }, defects: [{ side: 'front', type: 'holo_scratch', severity: 1, x: 0.4, y: 0.3, confidence: 0.8, seen_on: [1, 2] }] });
  return new Response(JSON.stringify({ message: { content } }), { status: 200 });
};

let member, guest, other, report;
before(() => {
  upsertSet({ id: 'base1', code: 'BS', name: 'Base Set', series: 'Base', released: '1999-01-09', source: src });
  importRows('fixture', [
    { kind: 'card', id: 'base1-4', set_id: 'base1', number: '4', name: 'Charizard', source: src },
    { kind: 'printing', id: 'base1-4:H', card_id: 'base1-4', variant: 'Holo', source: src },
  ]);
  member = Number(run("INSERT INTO users(handle,password) VALUES('erika','x')").lastInsertRowid);
  other = Number(run("INSERT INTO users(handle,password) VALUES('koga','x')").lastInsertRowid);
  guest = Number(run('INSERT INTO users(handle,password) VALUES(NULL,NULL)').lastInsertRowid);
  for (const id of [member, other, guest]) run('INSERT INTO ai_consent(user_id) VALUES(?)', id);
  report = call('POST grade-report', member, {}, { printing: 'base1-4:H', front: side(3, 3), back: side(3, 3) }).id;
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('model replies are cleaned: unknown types, out-of-range numbers, missing tiles', () => {
  const t = cleanTiles({ tiles: { F1: { assessable: true, defects: [{ type: 'laser', severity: 9, confidence: 4 }] }, B2: { assessable: false, reason: 'xyz' } } });
  assert.deepEqual(t.corners.F1, [{ type: 'other', severity: 3, confidence: 1, source: 'ai' }]);
  assert.ok(t.unassessable.some((x) => x.id === 'B2' && x.reason === 'unclear'));
  assert.ok(t.unassessable.some((x) => x.id === 'FT' && x.reason === 'missing'));
  const s = cleanSurface({ defects: [{ side: 'back', type: 'dent', x: 3, y: -1 }] }, ['front']);
  assert.equal(s.surface.back.length, 0, 'a side without photos gets no findings');
});

test('an AI job runs two questions, stores the findings and the score, and deletes its inputs', async () => {
  const q0 = call('GET grade-ai-quota', member);
  assert.equal(q0.enabled, true);
  assert.equal(q0.limits.hour, AI_LIMITS.memberHour);
  const wear = { assessable: true, edges: { top: { share: 0.2, severity: 2 } }, corners: { tl: { share: 0.06, severity: 1 } } };
  const s0 = call('POST grade-ai', member, {}, { report, inputs: inputs(), metrics: { wear: { back: wear } } });
  assert.ok(['queued', 'ai_running'].includes(s0.status));
  await kick();
  assert.equal(calls.length, 2);
  assert.equal(calls.find((c) => c.corners).images, 2);
  assert.equal(calls.find((c) => !c.corners).images, 3, 'front, angled shot, back');
  const s = call('GET grade-ai', member, { report });
  assert.equal(s.status, 'done');
  assert.equal(s.job.status, 'done');
  assert.equal(s.ai.partial, false);
  const f = s.score.findings;
  assert.equal(f.corners.B3[0].type, 'whitening', 'from the model');
  assert.equal(f.corners.B1[0].source, 'cv', 'pixel whitening of the back');
  assert.equal(f.edges.BT[0].severity, 2);
  assert.equal(f.edges.FT[0].type, 'other', 'unknown type cleaned');
  assert.ok(f.unassessable.some((x) => x.id === 'B4' && x.reason === 'glare'));
  assert.equal(f.surface.front[0].type, 'holo_scratch');
  assert.ok(s.score.subs.corners < 10 && s.score.subs.edges < 10);
  assert.ok(s.score.companies.psa.p10 < 0.2, 'whitening and a scratch keep PSA 10 unlikely');
  assert.equal(one('SELECT count(*) n FROM grade_ai_inputs').n, 0, 'inputs deleted');
  assert.equal(call('GET grade-ai-quota', member).used.hour, 1);
  // The report view carries the score; moving a line later recomputes it.
  const v = call('GET grade-report', member, { id: report });
  assert.equal(v.score.score, s.score.score);
  const moved = call('POST grade-report', member, {}, { id: report, front: side(2, 4) });
  assert.ok(moved.score.subs.centering < s.score.subs.centering, 'off-centre front lowers the centering subgrade');
  assert.equal(moved.status, 'done');
  // A retake of the same report is free.
  call('POST grade-ai', member, {}, { report, inputs: inputs() });
  await kick();
  assert.equal(call('GET grade-ai-quota', member).used.hour, 1);
});

test('limits: guests 3 a day, a failed job gives the card back, foreign reports are refused', async () => {
  const mine = () => call('POST grade-report', guest, {}, { card: 'base1-4', front: side() }).id;
  for (let i = 0; i < AI_LIMITS.guestDay; i++) call('POST grade-ai', guest, {}, { report: mine(), inputs: inputs() });
  await kick();
  await fails(() => call('POST grade-ai', guest, {}, { report: mine(), inputs: inputs() }), 'ai_quota');
  await fails(() => call('POST grade-ai', other, {}, { report, inputs: inputs() }), 'report_not_found');
  await fails(() => call('POST grade-ai', member, {}, { report, inputs: { corners: jpeg() } }), 'ai_inputs');
  // The model is down: two attempts, then failed, and the card does not count.
  mode = 'down';
  const r2 = call('POST grade-report', other, {}, { card: 'base1-4', front: side() }).id;
  call('POST grade-ai', other, {}, { report: r2, inputs: inputs() });
  await kick();
  await kick();
  const s = call('GET grade-ai', other, { report: r2 });
  assert.equal(s.job.status, 'failed');
  assert.equal(s.status, 'failed');
  assert.equal(call('GET grade-ai-quota', other).used.day, 0);
  assert.equal(one('SELECT count(*) n FROM grade_ai_inputs').n, 0);
  mode = 'ok';
});

test('without a key the AI is reported unavailable, measuring still works', async () => {
  const key = process.env.OLLAMA_API_KEY;
  delete process.env.OLLAMA_API_KEY;
  try {
    assert.equal(call('GET grade-ai-quota', member).enabled, false);
    await fails(() => call('POST grade-ai', member, {}, { report, inputs: inputs() }), 'ai_unavailable');
  } finally {
    process.env.OLLAMA_API_KEY = key;
  }
});

test('a queued job whose owner withdrew consent sends no photo (N05)', async () => {
  await kick();
  const before = calls.length;
  const r2 = Number(run("INSERT INTO grade_reports(user_id,status,centering,standards) SELECT user_id,'measured',centering,standards FROM grade_reports WHERE id=?", report).lastInsertRowid);
  // A job that waited in the queue (capacity, limit) while the member withdrew consent.
  const job = Number(run("INSERT INTO grade_ai_jobs(user_id,report_id,status,charged) VALUES(?,?,'queued',0)", member, r2).lastInsertRowid);
  run("INSERT INTO grade_ai_inputs(job_id,kind,mime,bytes) VALUES(?,'front','image/jpeg',?)", job, Buffer.from('jpeg'));
  run('DELETE FROM ai_consent WHERE user_id=?', member);
  await kick();
  assert.equal(calls.length, before);
  assert.equal(one('SELECT status,error FROM grade_ai_jobs WHERE report_id=?', r2).error, 'ai_consent_withdrawn');
  assert.equal(one('SELECT count(*) n FROM grade_ai_inputs').n, 0);
  run('INSERT OR IGNORE INTO ai_consent(user_id) VALUES(?)', member);
});
