// AI grading · proof video (migration 14): chunked upload, container check, byte ranges, delete.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'poke-gvideo-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { db, one, run } = await import('../server/db.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');
const { sniff, VIDEO } = await import('../server/v2/grade-video.mjs');

const call = (key, u, b = {}, q = {}, extra = {}) => routes.get(key).fn({ u, b, q, ...extra });
let ash, misty, report;
// A fake MP4: 'ftyp' at byte 4, then filler.
const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(5000, 7)]);
before(() => {
  ash = Number(run("INSERT INTO users(handle,password,visible) VALUES('ash','x',1)").lastInsertRowid);
  misty = Number(run("INSERT INTO users(handle,password,visible) VALUES('misty','x',1)").lastInsertRowid);
  report = Number(run("INSERT INTO grade_reports(user_id,status,standards) VALUES(?,'measured','t')", ash).lastInsertRowid);
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

/** Minimal response object for the streaming route. */
function fakeRes() {
  const r = { code: 0, headers: {}, body: null };
  r.writeHead = (code, h = {}) => ((r.code = code), Object.assign(r.headers, h));
  r.end = (b) => (r.body = b ? Buffer.from(b) : Buffer.alloc(0));
  return r;
}

test('migration 14 creates grade_videos', () => {
  assert.ok(one("SELECT 1 x FROM sqlite_master WHERE name='grade_videos'"));
  assert.equal(sniff(mp4), 'video/mp4');
  assert.equal(sniff(Buffer.from([0x1a, 0x45, 0xdf, 0xa3, ...Buffer.alloc(20)])), 'video/webm');
  assert.equal(sniff(Buffer.from('not a video at all, really')), null);
});

test('a clip uploaded in parts is joined, checked and listed with the report', () => {
  const a = mp4.subarray(0, 3000).toString('base64'),
    b = mp4.subarray(3000).toString('base64');
  const first = call('POST grade-video', ash, { report, upload: 'u1', part: 0, parts: 2, data: a, duration: 12.34 });
  assert.deepEqual(first, { done: false, got: 1, parts: 2 });
  const done = call('POST grade-video', ash, { report, upload: 'u1', part: 1, parts: 2, data: b, duration: 12.34 });
  assert.equal(done.done, true);
  assert.equal(done.video.mime, 'video/mp4');
  assert.equal(done.video.size, mp4.length);
  assert.equal(done.video.duration, 12.3);
  assert.equal(call('GET grade-report', ash, {}, { id: report }).video.url, '/api/v2/grade-video?report=' + report);
  const row = call('GET grade-reports', ash, {}, { currency: 'CZK' }).reports.find((r) => r.id === report);
  assert.equal(row.video.size, mp4.length);
});

test('only the owner can upload or watch; other files and oversized parts are refused', () => {
  assert.throws(() => call('POST grade-video', misty, { report, data: mp4.toString('base64') }), /report_not_found/);
  assert.throws(() => call('GET grade-video', misty, {}, { report }, { req: { headers: {} }, res: fakeRes() }), /report_not_found/);
  assert.throws(() => call('POST grade-video', ash, { report, data: Buffer.alloc(4000, 1).toString('base64') }), /invalid_video/);
  assert.throws(() => call('POST grade-video', ash, { report, data: 'A'.repeat(Math.ceil(VIDEO.part / 3) * 4 + 100) }), /too_large/);
  assert.throws(() => call('POST grade-video', ash, { report, part: 3, parts: 2, data: 'AAAA' }), /invalid_video/);
});

test('the clip streams whole and in byte ranges (Safari needs ranges)', () => {
  const whole = fakeRes();
  call('GET grade-video', ash, {}, { report }, { req: { headers: {} }, res: whole });
  assert.equal(whole.code, 200);
  assert.equal(whole.headers['Accept-Ranges'], 'bytes');
  assert.ok(whole.body.equals(mp4));
  const part = fakeRes();
  call('GET grade-video', ash, {}, { report }, { req: { headers: { range: 'bytes=0-1' } }, res: part });
  assert.equal(part.code, 206);
  assert.equal(part.headers['Content-Range'], 'bytes 0-1/' + mp4.length);
  assert.equal(part.body.length, 2);
  const tail = fakeRes();
  call('GET grade-video', ash, {}, { report }, { req: { headers: { range: 'bytes=-10' } }, res: tail });
  assert.ok(tail.body.equals(mp4.subarray(mp4.length - 10)));
  const bad = fakeRes();
  call('GET grade-video', ash, {}, { report }, { req: { headers: { range: 'bytes=999999-' } }, res: bad });
  assert.equal(bad.code, 416);
});

test('deleting the video or the whole report removes the clip', () => {
  call('POST grade-video-delete', ash, { report });
  assert.equal(call('GET grade-report', ash, {}, { id: report }).video, null);
  call('POST grade-video', ash, { report, data: mp4.toString('base64') });
  call('POST grade-report-delete', ash, { id: report });
  assert.equal(one('SELECT count(*) n FROM grade_videos').n, 0);
});
