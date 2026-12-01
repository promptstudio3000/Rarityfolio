// Photos of own collections (server/collections-media.mjs): EXIF and XMP never reach the disk,
// files are content-addressed outside the database, served only to the owner, counted against the
// quota, and exported with the CSV in a ZIP.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, existsSync, writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWriteStream } from 'node:fs';
import { execFileSync } from 'node:child_process';
const dir = mkdtempSync(join(tmpdir(), 'rf-media-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
process.env.RARITYFOLIO_MEDIA_QUOTA = String(200 * 1024);
const { db, run, one } = await import('../server/db.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');
const { stripMetadata, sniff, dimensions, mediaRoot, pathOf } = await import('../server/collections-media.mjs');

const call = (key, u, b = {}, q = {}) => routes.get(key).fn({ u, b, q });
const seg = (marker, payload) => {
  const b = Buffer.alloc(4);
  b[0] = 0xff;
  b[1] = marker;
  b.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([b, payload]);
};
/** A JPEG-shaped file: SOI, APP0 JFIF, APP1 EXIF with GPS text, SOF0 640×480, SOS, data, EOI. */
function jpeg(fill = 0) {
  const sof = Buffer.from([8, 0x01, 0xe0, 0x02, 0x80, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    seg(0xe0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'latin1')),
    seg(0xe1, Buffer.from('Exif\0\0GPSLatitude 50.0755 GPSLongitude 14.4378', 'latin1')),
    seg(0xc0, sof),
    seg(0xda, Buffer.from([3, 1, 0, 2, 0x11, 3, 0x11, 0, 0x3f, 0])),
    Buffer.alloc(2000, fill),
    Buffer.from([0xff, 0xd9]),
  ]);
}
/** A WebP-shaped file with VP8X (EXIF + XMP flags), VP8 and EXIF and XMP chunks. */
function webp() {
  const chunk = (id, data) => {
    const h = Buffer.alloc(8);
    h.write(id, 0, 'latin1');
    h.writeUInt32LE(data.length, 4);
    return Buffer.concat([h, data, data.length & 1 ? Buffer.alloc(1) : Buffer.alloc(0)]);
  };
  const vp8x = Buffer.alloc(10);
  vp8x[0] = 0x0c;
  vp8x.writeUIntLE(799, 4, 3);
  vp8x.writeUIntLE(599, 7, 3);
  const body = Buffer.concat([
    chunk('VP8X', vp8x),
    chunk('VP8 ', Buffer.alloc(120, 7)),
    chunk('EXIF', Buffer.from('GPSLatitude 50.0755', 'latin1')),
    chunk('XMP ', Buffer.from('<x:xmpmeta>home</x:xmpmeta>', 'latin1')),
  ]);
  const head = Buffer.alloc(12);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(4 + body.length, 4);
  head.write('WEBP', 8, 'latin1');
  return Buffer.concat([head, body]);
}

let ann, ben, sp, item;
before(() => {
  const user = (h) => Number(run("INSERT INTO users(handle,password,visible) VALUES(?,'x',1)", h).lastInsertRowid);
  ann = user('ann');
  ben = user('ben');
  sp = call('POST collections', ann, { name: 'Odznaky', preset: 'pins' }).id;
  item = call('POST items', ann, { space: sp, title: 'Praha 1968' }).id;
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('EXIF, XMP and comments are stripped from JPEG and WebP; the image stays readable', () => {
  const j = stripMetadata(jpeg(), 'image/jpeg');
  assert.equal(sniff(j), 'image/jpeg');
  assert.ok(!j.includes(Buffer.from('Exif')), 'no EXIF segment');
  assert.ok(!j.includes(Buffer.from('GPSLatitude')));
  assert.deepEqual(dimensions(j, 'image/jpeg'), { width: 640, height: 480 });
  const w = stripMetadata(webp(), 'image/webp');
  assert.equal(sniff(w), 'image/webp');
  assert.ok(!w.includes(Buffer.from('GPSLatitude')) && !w.includes(Buffer.from('xmpmeta')));
  assert.equal(w.readUInt32LE(4), w.length - 8, 'RIFF size matches');
  assert.equal(w[20] & 0x0c, 0, 'VP8X no longer announces EXIF or XMP');
  assert.deepEqual(dimensions(w, 'image/webp'), { width: 800, height: 600 });
});

test('upload: stored on disk without EXIF, listed on the item, served only to the owner', () => {
  const r = call('POST items/photo', ann, { item, photo: jpeg().toString('base64'), thumb: jpeg(1).toString('base64') });
  assert.equal(r.width, 640);
  const p = one('SELECT hash,bytes FROM item_photos WHERE id=?', r.id);
  const file = join(mediaRoot(), p.hash.slice(0, 2), p.hash + '.jpg');
  assert.ok(existsSync(file));
  assert.ok(!readFileSync(file).includes(Buffer.from('GPSLatitude')), 'the file on disk has no GPS');
  assert.ok(existsSync(join(mediaRoot(), p.hash.slice(0, 2), p.hash + '_t.jpg')));
  assert.equal(one('SELECT count(*) n FROM sqlite_master WHERE sql LIKE ? AND name=?', '%BLOB%', 'item_photos').n, 0, 'no image bytes in the database');
  assert.deepEqual(call('GET item', ann, {}, { id: item }).photos.map((x) => x.id), [r.id]);
  assert.equal(call('GET items', ann, {}, { sp }).items[0].photo, r.id, 'the list shows the cover photo');
  const res = { writeHead(s, h) { this.status = s; this.head = h; }, end(b) { this.body = b; } };
  routes.get('GET items/photo').fn({ u: ann, q: { id: r.id, thumb: '1' }, res });
  assert.equal(res.status, 200);
  assert.equal(res.head['Cache-Control'], 'private, max-age=86400');
  assert.throws(() => routes.get('GET items/photo').fn({ u: ben, q: { id: r.id }, res }), /photo_not_found/);
  assert.throws(() => call('POST items/photo', ben, { item, photo: jpeg().toString('base64') }), /item_not_found/);
  assert.throws(() => call('POST items/photo', ann, { item, photo: Buffer.from('GIF89a....').toString('base64') }), /invalid_image/);
});

test('an upload retried with the same bytes keeps one photo', () => {
  const it = call('POST items', ann, { space: sp, title: 'Opakování' }).id;
  const a = call('POST items/photo', ann, { item: it, photo: jpeg(901).toString('base64') });
  const b = call('POST items/photo', ann, { item: it, photo: jpeg(901).toString('base64') });
  assert.equal(a.id, b.id);
  assert.equal(one('SELECT count(*) n FROM item_photos WHERE item_id=?', it).n, 1);
});

test('D12 retries at the 12-photo limit and honours the chosen cover', () => {
  const it = call('POST items', ann, { space: sp, title: 'Twelve' }).id;
  const upload = (n) => call('POST items/photo', ann, { item: it, photo: jpeg(n).toString('base64') });
  const photos = Array.from({ length: 12 }, (_, i) => upload(150 + i));
  assert.equal(upload(155).id, photos[5].id);
  assert.throws(() => upload(190), /too_many_photos/);
  call('POST items/photo-edit', ann, { id: photos[5].id, first: true });
  assert.equal(call('GET item', ann, {}, { id: it }).photos[0].id, photos[5].id);
  assert.equal(call('GET items', ann, {}, { sp }).items.find((x) => x.id === it).photo, photos[5].id);
});

test('the plan sets the quota and the photo size: free by default, Premium from user_plans', async () => {
  const { setPlan, PLANS } = await import('../server/plans.mjs');
  const free = call('GET collection/storage', ben);
  assert.equal(free.plan, 'free');
  assert.equal(free.quota, 200 * 1024, 'MEDIA_QUOTA overrides the free quota in tests');
  assert.deepEqual(free.photo, PLANS.free.photo);
  assert.ok(PLANS.free.photo.max < PLANS.premium.photo.max && PLANS.free.photo.quality < PLANS.premium.photo.quality);
  assert.equal(PLANS.premium.quota, 5 * 1024 * 1024 * 1024);
  setPlan(ben, 'premium');
  assert.equal(call('GET collection/storage', ben).plan, 'premium');
  assert.equal(call('GET collection/storage', ben).quota, PLANS.premium.quota);
  setPlan(ben, 'premium', { until: '2000-01-01 00:00:00' });
  assert.equal(call('GET collection/storage', ben).plan, 'free', 'an ended Premium is free again');
  setPlan(ben, 'free');
  assert.equal(one('SELECT count(*) n FROM user_plans WHERE user_id=?', ben).n, 0);
});

test('cover, role and removal; the quota counts each file once and stops new uploads', () => {
  const a = call('POST items/photo', ann, { item, photo: jpeg(2).toString('base64'), role: 'back' });
  call('POST items/photo-edit', ann, { id: a.id, first: true });
  assert.equal(call('GET item', ann, {}, { id: item }).photos[0].id, a.id);
  call('POST items/photo-edit', ann, { id: a.id, role: 'detail' });
  assert.equal(one('SELECT role FROM item_photos WHERE id=?', a.id).role, 'detail');
  // The same bytes again do not count twice.
  const used = call('GET collection/storage', ann).used;
  call('POST items/photo', ann, { item, photo: jpeg(2).toString('base64') });
  assert.equal(call('GET collection/storage', ann).used, used);
  // 200 kB quota in this test: about 90 distinct 2 kB photos fit, then storage_full.
  let it = call('POST items', ann, { space: sp, title: 'Další' }).id;
  assert.throws(() => {
    for (let i = 3; i < 250; i++) {
      if (one('SELECT count(*) n FROM item_photos WHERE item_id=?', it).n >= 12) it = call('POST items', ann, { space: sp, title: 'X' + i }).id;
      call('POST items/photo', ann, { item: it, photo: jpeg(i).toString('base64') });
    }
  }, /storage_full/);
  call('POST items/photo-edit', ann, { id: a.id, remove: true });
  assert.ok(!call('GET item', ann, {}, { id: item }).photos.some((x) => x.id === a.id));
});

test('ZIP export holds the CSV and the photos and opens with unzip', async () => {
  const absent = one("SELECT p.id,p.hash,p.mime FROM item_photos p WHERE p.item_id<>? ORDER BY p.id DESC LIMIT 1", item);
  call('POST items/photo-edit', ann, { id: absent.id, role: 'document' });
  unlinkSync(pathOf(absent.hash, absent.mime));
  const file = join(dir, 'out.zip');
  const res = createWriteStream(file);
  res.writeHead = (status, headers) => { res.status = status; res.head = headers; };
  await routes.get('GET collection/export-zip').fn({ u: ann, q: { sp }, res });
  assert.equal(res.head['Content-Type'], 'application/zip');
  assert.equal(res.head['Content-Length'], undefined);
  let list;
  try {
    list = execFileSync('unzip', ['-l', file], { encoding: 'utf8' });
  } catch {
    list = execFileSync('python3', ['-c', 'import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); z.testzip(); print("\\n".join(z.namelist()))', file], { encoding: 'utf8' });
  }
  assert.match(list, /items\.csv/);
  assert.match(list, new RegExp('photos/' + item + '-1-'));
  assert.throws(() => routes.get('GET collection/export-zip').fn({ u: ben, q: { sp }, res }), /collection_not_found/);
  const verified = execFileSync('python3', ['-c', [
    'import sys,zipfile,json',
    'z=zipfile.ZipFile(sys.argv[1])',
    'assert z.testzip() is None',
    'rows=[json.loads(line) for line in z.read("manifest.ndjson").splitlines()]',
    'assert any(r["status"]=="included" and r["path"] in z.namelist() for r in rows)',
    'assert any(r["photo"]==int(sys.argv[2]) and r["status"]=="missing" and r["path"] not in z.namelist() for r in rows)',
    'assert z.read("items.csv").startswith(bytes.fromhex("efbbbf"))',
    'print("ok")'
  ].join('\n'), file, String(absent.id)], { encoding:'utf8' });
  assert.equal(verified.trim(), 'ok');
  const shared = join(dir, 'shared.zip'), output = createWriteStream(shared);
  output.writeHead = () => {};
  await routes.get('GET collection/export-zip').fn({ u: ann, q: { sp, private: '0' }, res: output });
  execFileSync('python3', ['-c', [
    'import csv, io, json, sys, zipfile',
    'with zipfile.ZipFile(sys.argv[1]) as z:',
    '  assert z.testzip() is None',
    '  rows = [json.loads(line) for line in z.read("manifest.ndjson").splitlines()]',
    '  assert rows and all(r["photo"] != int(sys.argv[2]) for r in rows)',
    '  assert not any("-document." in path for path in z.namelist())',
    '  columns = next(csv.reader(io.StringIO(z.read("items.csv").decode("utf-8-sig"))))',
    '  assert "název" in columns and not {"cena pořízení", "poznámka", "umístění"}.intersection(columns)',
  ].join('\n'), shared, String(absent.id)]);
});

test('Premium ends at its moment whatever way the end was written (L02)', async () => {
  const { setPlan, planOf } = await import('../server/plans.mjs');
  const { run } = await import('../server/db.mjs');
  const u = Number(run("INSERT INTO users(handle,password) VALUES('l02','x')").lastInsertRowid);
  const at = (ms) => new Date(Date.now() + ms);
  setPlan(u, 'premium', { until: at(-1000).toISOString() });
  assert.equal(planOf(u), 'free', 'a second after the end');
  setPlan(u, 'premium', { until: at(60000).toISOString() });
  assert.equal(planOf(u), 'premium');
  const plus2 = at(-1000 * 60 * 30).toISOString().replace('Z', '+00:00');
  setPlan(u, 'premium', { until: plus2 });
  assert.equal(planOf(u), 'free', 'an offset is understood');
  // A row written as text before this fix is still compared as a moment.
  run("UPDATE user_plans SET until=? WHERE user_id=?", at(-1000).toISOString(), u);
  assert.equal(planOf(u), 'free');
  assert.throws(() => setPlan(u, 'premium', { until: 'zítra' }), /invalid end time/);
});
