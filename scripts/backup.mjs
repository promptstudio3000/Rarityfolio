// Backups that never touch the database they copy (audit D01) and a full backup with the files
// the database refers to (audit D02).
//
// - snapshot(source, file): a consistent SQLite copy through the online backup API, checked
//   before it gets its final name. The source is opened read-only, so a backup neither creates,
//   migrates nor changes it.
// - backupFull(dir): the snapshot plus every file of the media folders (item photos, captures,
//   lot photos, grading videos) and manifest.json with size and SHA-256 of each file. A file the
//   database refers to but the disk lacks is listed under "missing" and the backup reports itself
//   incomplete instead of claiming success.
// - restoreFull(dir, file, media): checks every file against the manifest, then writes the
//   database to a new path and the files to its media folders, which must be empty.
import {
  chmodSync,
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join, relative, sep } from 'node:path';
import { DatabaseSync, backup } from 'node:sqlite';
import { mediaDirs } from '../server/db-file.mjs';

const DB_NAME = 'rarityfolio.sqlite';

function check(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    if (
      db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' ||
      !db.prepare("SELECT name FROM sqlite_master WHERE name='holdings'").get()
    )
      throw new Error('Invalid backup');
    return db.prepare('PRAGMA user_version').get().user_version;
  } finally {
    db.close();
  }
}

/** Opens a database file for reading only; refuses a path that does not exist (no new empty file). */
export function openReadOnly(file) {
  if (!existsSync(file)) throw new Error('No database at ' + file);
  return new DatabaseSync(file, { readOnly: true });
}

/** A checked copy of `source` (a path or an open database) at the new path `file`. */
export async function snapshot(source, file) {
  if (existsSync(file)) throw new Error('Choose a new destination');
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + '.' + process.pid + '.partial';
  const db = typeof source === 'string' ? openReadOnly(source) : source;
  try {
    await backup(db, tmp);
    chmodSync(tmp, 0o600);
    const version = check(tmp);
    linkSync(tmp, file);
    return { file, version };
  } finally {
    if (db !== source) db.close();
    // check() opens the copy, which may leave -wal/-shm files beside it.
    for (const f of [tmp, tmp + '-wal', tmp + '-shm']) if (existsSync(f)) unlinkSync(f);
  }
}

const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex');

function walk(dir, skip = new Set()) {
  if (!existsSync(dir)) return [];
  const out = [];
  const go = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const full = join(d, e.name);
      if (d === dir && skip.has(e.name)) continue;
      if (e.isDirectory()) go(full);
      else if (e.isFile() && !e.name.endsWith('.partial')) out.push(full);
    }
  };
  go(dir);
  return out;
}

const EXT = { 'image/webp': 'webp', 'image/jpeg': 'jpg', 'video/mp4': 'mp4', 'model/gltf-binary': 'glb' };
const captureExt = (role, mime) => EXT[mime] || (role === 'mesh' ? 'glb' : role === 'splat' ? 'splat' : 'bin');
const has = (db, table) => !!db.prepare('SELECT 1 FROM sqlite_master WHERE type=? AND name=?').get('table', table);

/** Files a database refers to, as "set/relative path" (thumbnails are optional and not listed). */
export function referencedFiles(file) {
  const db = openReadOnly(file);
  const out = new Set();
  try {
    if (has(db, 'item_photos'))
      for (const p of db.prepare('SELECT DISTINCT hash,mime FROM item_photos').all())
        out.add('media/' + p.hash.slice(0, 2) + '/' + p.hash + '.' + (p.mime === 'image/webp' ? 'webp' : 'jpg'));
    if (has(db, 'item_capture_files'))
      for (const f of db.prepare('SELECT DISTINCT hash,mime,role FROM item_capture_files').all())
        out.add('media/captures/' + f.hash.slice(0, 2) + '/' + f.hash + '.' + captureExt(f.role, f.mime));
    if (has(db, 'lot_shares'))
      for (const l of db.prepare("SELECT photo_path FROM lot_shares WHERE coalesce(photo_path,'')<>''").all())
        out.add('lots/' + l.photo_path);
    if (has(db, 'grade_videos'))
      for (const v of db.prepare('SELECT bytes FROM grade_videos WHERE length(bytes)<=128').all()) {
        const s = Buffer.from(v.bytes).toString('utf8');
        if (s.startsWith('file:')) out.add('grade-videos/' + s.slice(5));
      }
  } finally {
    db.close();
  }
  return [...out].sort();
}

/**
 * Full backup into the new folder `dir`: database snapshot, the media files and a manifest.
 * Returns the manifest; manifest.complete is false when a referenced file was missing.
 */
export async function backupFull(dir, { db = undefined, dbFile, media = mediaDirs(dbFile) } = {}) {
  if (existsSync(dir)) throw new Error('Choose a new destination');
  const tmp = dir + '.' + process.pid + '.partial';
  rmSync(tmp, { recursive: true, force: true });
  mkdirSync(tmp, { recursive: true, mode: 0o700 });
  try {
    const { version } = await snapshot(db || dbFile, join(tmp, DB_NAME));
    const files = [];
    // The photo folder holds lots/ and grade-videos/ too when RARITYFOLIO_MEDIA is not set.
    const nested = new Set(['lots', 'grade-videos'].filter((s) => media[s] === join(media.media, s)));
    for (const [set, from] of Object.entries(media)) {
      for (const full of walk(from, set === 'media' ? nested : undefined)) {
        const rel = relative(from, full).split(sep).join('/');
        const to = join(tmp, 'media', set, rel);
        mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
        copyFileSync(full, to);
        files.push({ path: set + '/' + rel, bytes: statSync(to).size, sha256: sha256(to) });
      }
    }
    const present = new Set(files.map((f) => f.path));
    const missing = referencedFiles(join(tmp, DB_NAME)).filter((p) => !present.has(p));
    const manifest = {
      format: 'rarityfolio-backup/1',
      created: new Date().toISOString(),
      database: { file: DB_NAME, user_version: version, bytes: statSync(join(tmp, DB_NAME)).size, sha256: sha256(join(tmp, DB_NAME)) },
      files,
      missing,
      complete: missing.length === 0,
    };
    writeFileSync(join(tmp, 'manifest.json'), JSON.stringify(manifest, null, 1) + '\n', { mode: 0o600 });
    renameSync(tmp, dir);
    return manifest;
  } catch (error) {
    rmSync(tmp, { recursive: true, force: true });
    throw error;
  }
}

const empty = (d) => !existsSync(d) || readdirSync(d).length === 0;

/**
 * Restores a full backup: the database to the new path `file`, the files to its media folders
 * (`media` = the RARITYFOLIO_MEDIA the restored server will use, '' for <db folder>/media).
 */
export async function restoreFull(dir, file, media = '') {
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'));
  if (manifest.format !== 'rarityfolio-backup/1') throw new Error('Unknown backup format');
  if (existsSync(file)) throw new Error('Choose a new destination');
  const target = mediaDirs(file, media);
  // lots/ and grade-videos/ sit inside the photo folder when it is the default one.
  for (const [set, d] of Object.entries(target)) {
    const inside = existsSync(d) ? readdirSync(d) : [];
    if (inside.some((n) => set !== 'media' || target[n] !== join(d, n) || !empty(join(d, n))))
      throw new Error('Media folder is not empty: ' + d);
  }
  const src = join(dir, manifest.database.file);
  if (sha256(src) !== manifest.database.sha256) throw new Error('Database file does not match the manifest');
  for (const f of manifest.files) {
    const from = join(dir, 'media', ...f.path.split('/'));
    if (!existsSync(from) || statSync(from).size !== f.bytes || sha256(from) !== f.sha256)
      throw new Error('File does not match the manifest: ' + f.path);
  }
  const { version } = await snapshot(src, file);
  for (const f of manifest.files) {
    const [set, ...rest] = f.path.split('/');
    if (!target[set]) throw new Error('Unknown media set: ' + set);
    const to = join(target[set], ...rest);
    mkdirSync(dirname(to), { recursive: true, mode: 0o700 });
    copyFileSync(join(dir, 'media', ...f.path.split('/')), to);
  }
  return { file, version, files: manifest.files.length, missing: manifest.missing, complete: manifest.complete, media: target };
}
