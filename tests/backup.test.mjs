// Audit D01/D02: a backup never changes the database it copies, and a full backup brings the
// photos, captures, lot photos and grading videos back on a clean path.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, readFileSync, existsSync, unlinkSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';

const dir = mkdtempSync(join(tmpdir(), 'rf-backup-'));
after(() => rmSync(dir, { recursive: true, force: true }));
const hash = (f) => createHash('sha256').update(readFileSync(f)).digest('hex');
function manage(env, ...argv) {
  const e = { ...process.env, ...env };
  for (const k of ['RARITYFOLIO_MEDIA', 'POKELANDIA_MEDIA', 'POKELANDIA_DB']) if (!(k in env)) delete e[k];
  return spawnSync(process.execPath, ['scripts/manage.mjs', ...argv], { encoding: 'utf8', env: e });
}

/** A database at schema 0 with the tables a backup looks at, and one photo, capture, lot and video. */
function fixture(name) {
  const base = join(dir, name);
  mkdirSync(base);
  const file = join(base, 'app.sqlite');
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE holdings(id INTEGER PRIMARY KEY, qty INTEGER);
    INSERT INTO holdings VALUES(1,3);
    CREATE TABLE item_photos(id INTEGER PRIMARY KEY, hash TEXT, mime TEXT);
    CREATE TABLE item_capture_files(id INTEGER PRIMARY KEY, hash TEXT, mime TEXT, role TEXT);
    CREATE TABLE lot_shares(slug TEXT PRIMARY KEY, photo_path TEXT);
    CREATE TABLE grade_videos(report_id INTEGER PRIMARY KEY, bytes BLOB);`);
  const photo = 'ab' + '1'.repeat(62),
    cap = 'cd' + '2'.repeat(62);
  db.prepare('INSERT INTO item_photos(hash,mime) VALUES(?,?)').run(photo, 'image/jpeg');
  db.prepare('INSERT INTO item_capture_files(hash,mime,role) VALUES(?,?,?)').run(cap, 'model/gltf-binary', 'mesh');
  db.prepare('INSERT INTO lot_shares VALUES(?,?)').run('lot1', 'lot1.jpg');
  db.prepare('INSERT INTO grade_videos VALUES(?,?)').run(7, Buffer.from('file:report-7.mp4'));
  db.close();
  const media = join(base, 'media');
  const put = (rel, body) => {
    const f = join(media, rel);
    mkdirSync(join(f, '..'), { recursive: true });
    writeFileSync(f, body);
    return f;
  };
  const files = {
    photo: put(`ab/${photo}.jpg`, 'photo bytes'),
    thumb: put(`ab/${photo}_t.jpg`, 'thumb'),
    capture: put(`captures/cd/${cap}.glb`, 'glb bytes'),
    lot: put('lots/lot1.jpg', 'lot photo'),
    video: put('grade-videos/report-7.mp4', Buffer.alloc(5000, 7)),
  };
  return { file, media, files, photo, cap };
}

test('backup reads a schema-0 database without migrating or changing it (D01)', () => {
  const f = fixture('d01');
  const before = hash(f.file);
  const out = join(dir, 'd01-copy.sqlite');
  const res = manage({ RARITYFOLIO_DB: f.file }, 'backup', out);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(hash(f.file), before);
  for (const file of [f.file, out]) {
    const db = new DatabaseSync(file, { readOnly: true });
    assert.equal(db.prepare('PRAGMA user_version').get().user_version, 0);
    assert.equal(db.prepare("SELECT count(*) n FROM sqlite_master WHERE name='users'").get().n, 0);
    db.close();
  }
});

test('restore-copy does not create or migrate the default database next to it (D01)', () => {
  const f = fixture('d01b');
  const unused = join(dir, 'd01b-nothing', 'live.sqlite');
  const out = join(dir, 'd01b-restored.sqlite');
  const res = manage({ RARITYFOLIO_DB: unused }, 'restore-copy', f.file, out);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(existsSync(unused), false);
  assert.equal(existsSync(join(dir, 'd01b-nothing')), false);
  assert.ok(existsSync(out));
});

test('a backup of a missing database fails instead of creating an empty one (D01)', () => {
  const missing = join(dir, 'none', 'x.sqlite');
  const res = manage({ RARITYFOLIO_DB: missing }, 'backup', join(dir, 'none-copy.sqlite'));
  assert.notEqual(res.status, 0);
  assert.equal(existsSync(missing), false);
});

test('full backup restores photos, captures, lots and videos to another place (D02)', () => {
  const f = fixture('d02');
  const bk = join(dir, 'd02-backup');
  let res = manage({ RARITYFOLIO_DB: f.file }, 'backup-full', bk);
  assert.equal(res.status, 0, res.stderr);
  const manifest = JSON.parse(readFileSync(join(bk, 'manifest.json'), 'utf8'));
  assert.equal(manifest.complete, true);
  assert.equal(manifest.files.length, 5);
  // Restore to a new folder with its own RARITYFOLIO_MEDIA for photos and captures.
  const target = join(dir, 'd02-new', 'db', 'restored.sqlite');
  const photos = join(dir, 'd02-new', 'photos');
  res = manage({ RARITYFOLIO_DB: join(dir, 'd02-new', 'unused.sqlite') }, 'restore-full', bk, target, photos);
  assert.equal(res.status, 0, res.stderr);
  assert.equal(readFileSync(join(photos, 'ab', f.photo + '.jpg'), 'utf8'), 'photo bytes');
  assert.equal(readFileSync(join(photos, 'ab', f.photo + '_t.jpg'), 'utf8'), 'thumb');
  assert.equal(readFileSync(join(photos, 'captures', 'cd', f.cap + '.glb'), 'utf8'), 'glb bytes');
  assert.equal(readFileSync(join(dir, 'd02-new', 'db', 'media', 'lots', 'lot1.jpg'), 'utf8'), 'lot photo');
  assert.equal(hash(join(dir, 'd02-new', 'db', 'media', 'grade-videos', 'report-7.mp4')), hash(f.files.video));
  assert.equal(existsSync(join(dir, 'd02-new', 'unused.sqlite')), false);
  // The default layout (no RARITYFOLIO_MEDIA) keeps everything under <db folder>/media.
  const plain = join(dir, 'd02-plain', 'r.sqlite');
  res = manage({ RARITYFOLIO_DB: f.file }, 'restore-full', bk, plain);
  assert.equal(res.status, 0, res.stderr);
  assert.deepEqual(readdirSync(join(dir, 'd02-plain', 'media')).sort(), ['ab', 'captures', 'grade-videos', 'lots']);
  // A second restore into the same media folder is refused.
  res = manage({}, 'restore-full', bk, join(dir, 'd02-plain', 'again.sqlite'));
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /not empty/);
});

test('a backup with a missing referenced file says it is incomplete (D02)', () => {
  const f = fixture('d02b');
  unlinkSync(f.files.lot);
  const bk = join(dir, 'd02b-backup');
  const res = manage({ RARITYFOLIO_DB: f.file }, 'backup-full', bk);
  assert.equal(res.status, 2);
  assert.match(res.stderr, /lots\/lot1\.jpg/);
  const manifest = JSON.parse(readFileSync(join(bk, 'manifest.json'), 'utf8'));
  assert.equal(manifest.complete, false);
  assert.deepEqual(manifest.missing, ['lots/lot1.jpg']);
});

test('restore refuses a backup whose file was changed', () => {
  const f = fixture('d02c');
  const bk = join(dir, 'd02c-backup');
  assert.equal(manage({ RARITYFOLIO_DB: f.file }, 'backup-full', bk).status, 0);
  writeFileSync(join(bk, 'media', 'lots', 'lot1.jpg'), 'tampered');
  const target = join(dir, 'd02c-new', 'r.sqlite');
  const res = manage({}, 'restore-full', bk, target);
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /does not match/);
  assert.equal(existsSync(target), false);
});
