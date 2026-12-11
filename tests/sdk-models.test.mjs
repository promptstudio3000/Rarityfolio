// Card detector delivered by the Spacesnaiper SDK (server/sdk-models.mjs): a published model is taken only
// with a known format, from Spacesnaiper's own origin and with the manifest's size and SHA-256.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { currentModel, syncModel } from '../server/sdk-models.mjs';

const SS = 'https://ss.test';
const bytes = Buffer.from('onnx-bytes-of-a-better-detector');
const sha = createHash('sha256').update(bytes).digest('hex');
const manifest = (over = {}) => ({ name: 'card-quad-detector', version: '5', format: 'quaddet-v1', size: bytes.length, sha256: sha, url: '/v1/sdk/models/card-quad-detector/file', ...over });
const fake = (m, file = bytes) => {
  const calls = [];
  return {
    calls,
    fetchImpl: async (url) => {
      calls.push(String(url));
      if (String(url) === SS + '/v1/sdk/models/card-quad-detector') return m ? Response.json(m) : new Response('{}', { status: 404 });
      if (String(url) === SS + '/v1/sdk/models/card-quad-detector/file') return new Response(new Uint8Array(file));
      return new Response('', { status: 404 });
    },
  };
};

test('without a published model the bundled detector answers', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rf-sdk-'));
  assert.deepEqual(await syncModel('card-quad-detector', { ...fake(null), dir, base: SS }), { name: 'card-quad-detector', changed: false, reason: 'not_published' });
  const c = currentModel('card-quad-detector', dir);
  assert.equal(c.source, 'bundled');
  assert.equal(c.url, '/assets/scan/detector-ft4.onnx');
});

test('a published model is downloaded once, checked and served by its hash', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rf-sdk-'));
  const ss = fake(manifest());
  const r = await syncModel('card-quad-detector', { ...ss, dir, base: SS });
  assert.equal(r.changed, true);
  assert.equal(r.version, '5');
  assert.ok(existsSync(join(dir, sha + '.onnx')));
  assert.deepEqual(readFileSync(join(dir, sha + '.onnx')), bytes);
  const c = currentModel('card-quad-detector', dir);
  assert.deepEqual(c, { name: 'card-quad-detector', source: 'spacesnaiper', version: '5', sha256: sha, format: 'quaddet-v1', url: `/sdk-models/${sha}.onnx` });
  // The same manifest again: no second download.
  const again = await syncModel('card-quad-detector', { ...ss, dir, base: SS });
  assert.equal(again.changed, false);
  assert.equal(ss.calls.filter((u) => u.endsWith('/file')).length, 1);
});

test('a model in another format, from another origin or with a wrong checksum is refused', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rf-sdk-'));
  assert.equal((await syncModel('card-quad-detector', { ...fake(manifest({ format: 'yolo-v8' })), dir, base: SS })).reason, 'format');
  await assert.rejects(syncModel('card-quad-detector', { ...fake(manifest({ url: 'https://evil.test/model.onnx' })), dir, base: SS }), /outside Spacesnaiper/);
  await assert.rejects(syncModel('card-quad-detector', { ...fake(manifest(), Buffer.from('tampered-bytes-of-same-length!!')), dir, base: SS }), /checksum/);
  await assert.rejects(syncModel('card-quad-detector', { ...fake(manifest({ size: 999 * 1024 * 1024 })), dir, base: SS }), /bad manifest/);
  assert.equal(currentModel('card-quad-detector', dir).source, 'bundled');
});
