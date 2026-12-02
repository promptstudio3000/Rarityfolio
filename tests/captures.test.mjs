// Spacesnaiper records of own-collection items (server/collections-captures.mjs, migration 26):
// the request link, the answer through rarityfolio://capture, and who may answer what.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as stream from 'node:stream';
const require_ = () => stream;
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'rf-captures-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { db, run, one } = await import('../server/db.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');
const { pickExport, capturePath, previewQueue } = await import('../server/collections-captures.mjs');
const queued = [];
previewQueue.run = (id) => queued.push(id); // never reach the real Spacesnaiper from tests
const { existsSync, readFileSync } = await import('node:fs');

const call = (key, u, b = {}, q = {}) => routes.get(key).fn({ u, b, q });
let ann, ben, item, space;
before(() => {
  const user = (h) => Number(run("INSERT INTO users(handle,password,visible) VALUES(?,'x',1)", h).lastInsertRowid);
  ann = user('ann');
  ben = user('ben');
  space = call('POST collections', ann, { name: 'LEGO', preset: 'lego' }).id;
  item = call('POST items', ann, { space, title: 'Hogwarts Castle 71043' }).id;
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const answer = (link, extra) => {
  const q = new URL(link).searchParams;
  const back = new URL(q.get('return'));
  back.searchParams.set('state', q.get('state'));
  back.searchParams.set('ref', q.get('ref'));
  for (const [k, v] of Object.entries(extra)) back.searchParams.set(k, v);
  return back.href;
};

test('a request link matches what Spacesnaiper parses (app-handoff.ts)', () => {
  const r = call('POST items/capture', ann, { item, mode: 'object' });
  const url = new URL(r.link);
  assert.equal(url.protocol, 'spacesnaiper-capture:');
  assert.equal(url.hostname, 'object');
  const q = url.searchParams;
  assert.equal(q.get('client'), 'rarityfolio');
  assert.equal(q.get('return'), 'rarityfolio://capture');
  assert.equal(q.get('ref'), 'item:' + item);
  assert.equal(q.get('title'), 'Hogwarts Castle 71043');
  assert.match(q.get('state'), /^[A-Za-z0-9_-]{32,200}$/);
  assert.match(q.get('challenge'), /^[A-Za-z0-9_-]{43}$/);
  const row = one('SELECT * FROM item_captures WHERE state=?', q.get('state'));
  assert.equal(createHash('sha256').update(row.verifier).digest('base64url'), q.get('challenge'), 'S256 of the kept verifier');
  assert.deepEqual(r.captures.map((c) => [c.mode, c.status]), [['object', 'pending']]);
  assert.equal('verifier' in r.captures[0] || 'state' in r.captures[0], false, 'secrets never leave the server');
  assert.throws(() => call('POST items/capture', ann, { item, mode: 'room' }), /invalid_choice/);
  assert.throws(() => call('POST items/capture', ben, { item, mode: 'video' }), /item_not_found/);
});

test('the answer is saved once, only for its own user and request', async () => {
  const { link } = call('POST items/capture', ann, { item, mode: 'spin' });
  const url = answer(link, { status: 'captured', space: 'sp_8f2a', revision: 'rev-1' });
  await assert.rejects(call('POST items/capture-return', ben, { url }), /capture_not_found/, "another user's state is unknown");
  await assert.rejects(call('POST items/capture-return', ann, { url: url.replace('rarityfolio://capture', 'evil://capture') }), /invalid_capture/);
  await assert.rejects(call('POST items/capture-return', ann, { url: answer(link, { status: 'captured' }) }), /invalid_capture/, 'captured needs a space');
  await assert.rejects(call('POST items/capture-return', ann, { url: answer(link, { status: 'captured', space: '../x y' }) }), /invalid_capture/);
  await assert.rejects(call('POST items/capture-return', ann, { url: answer(link, { status: 'done', space: 'a' }) }), /invalid_capture/);
  const r = await call('POST items/capture-return', ann, { url });
  assert.equal(r.item, item);
  assert.equal(r.space, space);
  const c = r.captures.find((x) => x.id === r.capture);
  assert.deepEqual([c.mode, c.status, c.remote_space, c.remote_revision], ['spin', 'captured', 'sp_8f2a', 'rev-1']);
  const again = await call('POST items/capture-return', ann, { url: answer(link, { status: 'failed' }) });
  assert.equal(again.again, true, 'a second answer changes nothing');
  assert.equal(one('SELECT status FROM item_captures WHERE id=?', r.capture).status, 'captured');
  assert.equal(call('GET item', ann, {}, { id: item }).captures.length, 2, 'the item detail lists its records');
});

test('cancelled and failed answers, removal, and cleanup with the collection', async () => {
  const { link } = call('POST items/capture', ann, { item, mode: 'video' });
  const failed = await call('POST items/capture-return', ann, { url: answer(link, { status: 'failed', error: 'Kamera\nnení k dispozici' }) });
  const c = failed.captures.find((x) => x.id === failed.capture);
  assert.equal(c.error, 'Kamera není k dispozici');
  assert.throws(() => call('POST items/capture-remove', ben, { id: c.id }), /capture_not_found/);
  assert.equal(call('POST items/capture-remove', ann, { id: c.id }).captures.some((x) => x.id === c.id), false);
  // An old request that never came back is dropped with the next one.
  run("UPDATE item_captures SET created=datetime('now','-8 days') WHERE status='pending'");
  call('POST items/capture', ann, { item, mode: 'object' });
  assert.equal(one("SELECT count(*) n FROM item_captures WHERE status='pending' AND created < datetime('now','-7 days')").n, 0);
  call('POST collections/remove', ann, { id: space, confirm: 'LEGO' });
  assert.equal(one('SELECT count(*) n FROM item_captures').n, 0);
});

const sha = (buf) => createHash('sha256').update(buf).digest('hex');
const asset = (id, name, kind, mime, buf) => ({ id, name, kind, mime, size: buf.length, sha256: sha(buf) });
const SPACE = '7b1d0a3e-0000-4000-8000-000000000001';
const video = Buffer.from('fake mp4 bytes');
const poster = Buffer.from([0xff, 0xd8, 0xff, 1, 2, 3]);
const frames = Array.from({ length: 10 }, (_, i) => Buffer.from('frame ' + i));
const original = Buffer.alloc(64, 7);
const remote = {
  id: SPACE,
  assets: [
    asset('a-video', 'rarityfolio-video.mp4', 'video', 'video/mp4', video),
    asset('a-poster', 'rarityfolio-poster.jpg', 'photo', 'image/jpeg', poster),
    ...frames.map((f, i) => asset('a-f' + i, 'rarityfolio-spin-' + String(i + 1).padStart(3, '0') + '.webp', 'photo', 'image/webp', f)),
    asset('a-raw', 'lidar-dataset.zip', 'dataset', 'application/zip', original),
  ],
};
function spacesnaiper({ exchange = 200, tamper = '' } = {}) {
  const asked = [];
  const bodies = { 'a-video': video, 'a-poster': poster, 'a-raw': original, ...Object.fromEntries(frames.map((f, i) => ['a-f' + i, f])) };
  const fetchImpl = async (url, init = {}) => {
    asked.push({ url, init });
    if (url.endsWith('/v1/requests/exchange')) {
      if (exchange !== 200) return { ok: false, status: exchange, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => ({ format: 'spacesnaiper', version: 1, space: remote, accessToken: 'T'.repeat(43) }) };
    }
    const id = decodeURIComponent(url.split('/v1/assets/')[1]);
    assert.equal(init.headers.Authorization, 'Bearer ' + 'T'.repeat(43));
    const buf = id === tamper ? Buffer.from('changed') : bodies[id];
    return { ok: true, status: 200, arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length) };
  };
  return { asked, fetchImpl };
}

test('pickExport takes only the light export, in order, within limits', () => {
  const picked = pickExport(remote);
  assert.deepEqual(picked.map((p) => p.role + p.position), ['video0', 'poster0', ...frames.map((_, i) => 'frame' + (i + 1))]);
  assert.equal(picked.some((p) => p.id === 'a-raw'), false, 'originals stay in Spacesnaiper');
  const few = { assets: remote.assets.filter((a) => !a.name.includes('spin-0') || a.name.endsWith('001.webp')) };
  assert.equal(pickExport(few).some((p) => p.role === 'frame'), false, 'a spin needs enough frames');
  const big = { assets: [{ ...remote.assets[0], size: 61 * 1024 ** 2 }] };
  assert.deepEqual(pickExport(big), [], 'a video over 60 MB is left out');
  assert.deepEqual(pickExport({ assets: [{ ...remote.assets[0], mime: 'text/html' }] }), []);
  assert.deepEqual(pickExport(null), []);
});

test('previews: exchange with the verifier, download with the grant, check the hashes', async () => {
  const sp2 = call('POST collections', ann, { name: 'Figurky', preset: 'figures' }).id;
  const it = call('POST items', ann, { space: sp2, title: 'Labubu' }).id;
  const { link } = call('POST items/capture', ann, { item: it, mode: 'spin' });
  const s = spacesnaiper();
  const url = answer(link, { status: 'exported', space: SPACE, request: '0f6c3d2e-1111-4222-8333-444455556666', code: 'c'.repeat(43) });
  const r = await routes.get('POST items/capture-return').fn({ u: ann, b: { url }, q: {} });
  assert.deepEqual(queued, [r.capture], 'the answer queues the previews');
  assert.equal(r.captures[0].preview, 'queued');
  const { importPreviews, resumePreviews } = await import('../server/collections-captures.mjs');
  queued.length = 0;
  resumePreviews();
  assert.ok(queued.includes(r.capture), 'a fresh process finds the queued capture');
  assert.equal(await importPreviews(r.capture, { fetchImpl: s.fetchImpl }), 'ready');
  const ex = JSON.parse(s.asked[0].init.body);
  const row = one('SELECT * FROM item_captures WHERE id=?', r.capture);
  assert.equal(ex.verifier, row.verifier);
  assert.equal(ex.state, row.state);
  assert.equal(ex.code, 'c'.repeat(43));
  assert.equal(ex.clientId, 'rarityfolio');
  assert.equal(row.remote_code, null, 'the one-time code is not kept');
  assert.equal(s.asked.some((a) => a.url.endsWith('/a-raw')), false, 'the dataset is never downloaded');
  const c = call('GET item', ann, {}, { id: it }).captures[0];
  assert.equal(c.preview, 'ready');
  assert.deepEqual(c.files.filter((f) => f.role !== 'frame').map((f) => f.role).sort(), ['poster', 'video']);
  assert.equal(c.files.filter((f) => f.role === 'frame').length, 10);
  assert.ok(existsSync(capturePath(sha(video), 'mp4')));
  // Served to the owner only, with byte ranges for the video.
  const vid = c.files.find((f) => f.role === 'video').id;
  const { sendFile } = await import('../server/collections-captures.mjs');
  assert.throws(() => sendFile(ben, vid, { headers: {} }, {}), /not_found/);
  const out = await new Promise((resolve) => {
    const { PassThrough } = require_();
    const sink = new PassThrough();
    const parts = [];
    sink.on('data', (d) => parts.push(d));
    sink.on('end', () => resolve({ head: sink.head, body: Buffer.concat(parts) }));
    sink.writeHead = (code, h) => (sink.head = [code, h]);
    sendFile(ann, vid, { headers: { range: 'bytes=5-7' } }, sink);
  });
  assert.equal(out.head[0], 206);
  assert.equal(out.head[1]['Content-Range'], 'bytes 5-7/' + video.length);
  assert.equal(out.body.toString(), video.subarray(5, 8).toString());
  assert.equal(readFileSync(capturePath(sha(poster), 'jpg')).length, poster.length);
});

test('previews fail safely: refused exchange, changed file, removal deletes rows', async () => {
  const { importPreviews } = await import('../server/collections-captures.mjs');
  const sp3 = call('POST collections', ann, { name: 'Auta', preset: 'cars' }).id;
  const it = call('POST items', ann, { space: sp3, title: 'Mustang' }).id;
  const make = async () => {
    const { link } = call('POST items/capture', ann, { item: it, mode: 'video' });
    const st = new URL(link).searchParams.get('state');
    run("UPDATE item_captures SET status='exported',remote_space=?,remote_request='r1',preview='queued',remote_code='x' WHERE state=?", SPACE, st);
    return one('SELECT id FROM item_captures WHERE state=?', st).id;
  };
  const a = await make();
  assert.equal(await importPreviews(a, { fetchImpl: spacesnaiper({ exchange: 403 }).fetchImpl }), 'failed');
  assert.equal(one('SELECT preview_error e FROM item_captures WHERE id=?', a).e, 'exchange_403');
  assert.equal(await importPreviews(a, { fetchImpl: spacesnaiper().fetchImpl }), null, 'a spent request is not tried again');
  const b = await make();
  assert.equal(await importPreviews(b, { fetchImpl: spacesnaiper({ tamper: 'a-poster' }).fetchImpl }), 'failed');
  assert.equal(one('SELECT preview_error e FROM item_captures WHERE id=?', b).e, 'asset_mismatch');
  assert.equal(one('SELECT count(*) n FROM item_capture_files WHERE capture_id=?', b).n, 0, 'nothing half-stored');
  const c = await make();
  assert.equal(await importPreviews(c, { fetchImpl: spacesnaiper().fetchImpl }), 'ready');
  call('POST items/capture-remove', ann, { id: c });
  assert.equal(one('SELECT count(*) n FROM item_capture_files WHERE capture_id=?', c).n, 0);
});

test('local 360° spin and chunked 3D / Gaussian Splat uploads work safely', async () => {
  const { sniffModel } = await import('../server/collections-captures.mjs');
  const sp4 = call('POST collections', ann, { name: 'LEGO Local', preset: 'lego' }).id;
  const it = call('POST items', ann, { space: sp4, title: 'Millennium Falcon 75192' }).id;

  // 1. Local 360° spin (start + 4 JPEG frames)
  const started = call('POST items/capture-local-start', ann, { item: it, mode: 'spin' });
  assert.ok(started.capture > 0);
  // Minimal valid JPEG (SOI + SOS + data)
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0xff, 0xd9]);
  for (let i = 0; i < 4; i++) {
    const fRes = call('POST items/capture-local-frame', ann, { capture: started.capture, position: i, image: jpeg.toString('base64') });
    assert.equal(fRes.ok, true);
  }
  assert.throws(() => call('POST items/capture-local-frame', ben, { capture: started.capture, position: 0, image: jpeg.toString('base64') }), /capture_not_found/);
  assert.throws(() => call('POST items/capture-local-frame', ann, { capture: started.capture, position: 0, image: Buffer.from('not-an-image').toString('base64') }), /invalid_image/);

  const detail1 = call('GET item', ann, {}, { id: it });
  const spinRec = detail1.captures.find((c) => c.id === started.capture);
  assert.equal(spinRec.remote_space, 'local');
  assert.equal(spinRec.preview, 'ready');
  assert.equal(spinRec.files.filter((f) => f.role === 'frame').length, 4);
  assert.equal(spinRec.files.filter((f) => f.role === 'poster').length, 1);

  // 2. Local GLB mesh upload (single part)
  const glb = Buffer.concat([Buffer.from('glTF', 'latin1'), Buffer.alloc(64, 1)]);
  assert.deepEqual(sniffModel(glb, 'falcon.glb'), { role: 'mesh', mime: 'model/gltf-binary' });
  const glbRes = call('POST items/capture-local-model', ann, { item: it, part: 0, parts: 1, filename: 'falcon.glb', data: glb.toString('base64') });
  assert.equal(glbRes.role, 'mesh');
  assert.equal(glbRes.bytes, glb.length);

  // 3. Local PLY Gaussian Splat upload (chunked 2 parts)
  const ply = Buffer.from('ply\nformat binary_little_endian 1.0\nend_header\n' + 'x'.repeat(64), 'latin1');
  const p0 = ply.subarray(0, 32);
  const p1 = ply.subarray(32);
  const up0 = call('POST items/capture-local-model', ann, { item: it, upload: 'u_test_1234', part: 0, parts: 2, filename: 'set.ply', data: p0.toString('base64') });
  assert.equal(up0.ok, true);
  const up1 = call('POST items/capture-local-model', ann, { item: it, upload: 'u_test_1234', part: 1, parts: 2, filename: 'set.ply', data: p1.toString('base64') });
  assert.equal(up1.role, 'splat');
  assert.equal(up1.bytes, ply.length);

  // 4. Rejects non-3D files & foreign items
  assert.throws(() => call('POST items/capture-local-model', ann, { item: it, part: 0, parts: 1, filename: 'evil.html', data: Buffer.from('<html>nope</html>').toString('base64') }), /invalid_3d_file/);
  assert.throws(() => call('POST items/capture-local-model', ben, { item: it, part: 0, parts: 1, filename: 'falcon.glb', data: glb.toString('base64') }), /item_not_found/);

  // 5. Local masked video upload (MP4 + WebM chunked, rejects non-video)
  const webm = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(48, 2)]);
  const v0 = call('POST items/capture-local-video', ann, { item: it, upload: 'v_test_1234', part: 0, parts: 2, data: webm.subarray(0, 24).toString('base64') });
  assert.equal(v0.ok, true);
  const v1 = call('POST items/capture-local-video', ann, { item: it, upload: 'v_test_1234', part: 1, parts: 2, data: webm.subarray(24).toString('base64') });
  assert.equal(v1.mime, 'video/webm');
  assert.equal(v1.bytes, webm.length);
  assert.throws(() => call('POST items/capture-local-video', ann, { item: it, part: 0, parts: 1, data: Buffer.from('not-a-video-file-data').toString('base64') }), /invalid_video/);
  assert.throws(() => call('POST items/capture-local-video', ben, { item: it, part: 0, parts: 1, data: webm.toString('base64') }), /item_not_found/);
});
