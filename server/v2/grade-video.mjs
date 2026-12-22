// AI grading · proof video of a graded card (migration 14). The phone films the card lying on
// a table while the camera circles it once (public/v2-grade-video.js); clips are stored as files
// beside the database (never bloating SQLite with 20 MB BLOBs) and streamed in partial byte ranges
// without loading the whole clip into RAM. Legacy SQLite BLOB rows remain transparently readable.
import { closeSync, existsSync, mkdirSync, openSync, readSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { one, run, fail } from '../db.mjs';
import { mediaDirs } from '../db-file.mjs';
import { requireRoom } from '../storage.mjs';
import { register } from './routes.mjs';

export const VIDEO = { bytes: 20000000, part: 2100000, parts: 12, seconds: 30 };
const MAX_ACTIVE_PER_USER = 2;
const MAX_ACTIVE_TOTAL = 50;
const FILE_PREFIX = 'file:';
const uploads = new Map(); // `${user}:${report}:${upload}` → { user, parts: Buffer[], at }
const ownReport = (u, id) => one('SELECT id FROM grade_reports WHERE id=? AND user_id=?', Number(id) || 0, u) || fail('report_not_found', 404);

function videoDir() {
  const dir = mediaDirs()['grade-videos'];
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function filePathFor(ref) {
  if (!ref || typeof ref !== 'string' || !ref.startsWith(FILE_PREFIX)) return null;
  const name = ref.slice(FILE_PREFIX.length);
  if (!/^[\w.-]+$/.test(name) || name.includes('..')) return null;
  return join(mediaDirs()['grade-videos'], name);
}

function refOfBytes(bytes) {
  if (!bytes || !bytes.length || bytes.length > 128) return null;
  const s = Buffer.from(bytes).toString('utf8');
  return s.startsWith(FILE_PREFIX) ? s : null;
}

/** Removes the on-disk video file for a report (if stored on disk). */
export function removeVideoFile(reportId) {
  const row = one('SELECT bytes FROM grade_videos WHERE report_id=?', reportId);
  const path = row ? filePathFor(refOfBytes(row.bytes)) : null;
  if (path && existsSync(path)) {
    try {
      unlinkSync(path);
    } catch {}
  }
}

/** The container from the first bytes, so a mislabelled upload is refused. */
export function sniff(buf) {
  if (buf.length > 12 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'video/webm';
  if (buf.length > 12 && buf.subarray(4, 8).toString('latin1') === 'ftyp') return 'video/mp4';
  return null;
}

/** What a report view says about its video (null when there is none). */
export function videoOf(reportId) {
  const v = one('SELECT mime,bytes,length(bytes) raw_size,duration,created FROM grade_videos WHERE report_id=?', reportId);
  if (!v) return null;
  const path = filePathFor(refOfBytes(v.bytes));
  let size = v.raw_size;
  if (path) {
    if (!existsSync(path)) return null;
    size = statSync(path).size;
  }
  return { url: '/api/v2/grade-video?report=' + reportId, mime: v.mime, size, duration: v.duration, created: v.created };
}

export function saveVideo(u, b) {
  const r = ownReport(u, b.report);
  const parts = Number(b.parts ?? 1),
    part = Number(b.part ?? 0);
  if (!Number.isSafeInteger(parts) || parts < 1 || parts > VIDEO.parts || !Number.isSafeInteger(part) || part < 0 || part >= parts) fail('invalid_video');
  if (typeof b.data !== 'string' || b.data.length > Math.ceil(VIDEO.part / 3) * 4 + 8) fail('too_large', 413);
  const chunk = Buffer.from(b.data, 'base64');
  if (!chunk.length) fail('invalid_video');
  const now = Date.now();
  for (const [k, x] of uploads) if (now - x.at > 10 * 60000) uploads.delete(k);
  const key = u + ':' + r.id + ':' + String(b.upload || '').slice(0, 40);
  let up = uploads.get(key);
  if (!up) {
    let userActive = 0;
    for (const x of uploads.values()) if (x.user === u) userActive++;
    if (userActive >= MAX_ACTIVE_PER_USER || uploads.size >= MAX_ACTIVE_TOTAL) fail('try_later', 429);
    up = { user: u, parts: new Array(parts).fill(null), at: now };
  }
  if (up.parts.length !== parts) fail('invalid_video');
  up.parts[part] = chunk;
  up.at = now;
  uploads.set(key, up);
  if (up.parts.some((x) => !x)) return { done: false, got: up.parts.filter(Boolean).length, parts };
  uploads.delete(key);
  const buf = Buffer.concat(up.parts);
  if (buf.length < 1000) fail('invalid_video');
  if (buf.length > VIDEO.bytes) fail('too_large', 413);
  const mime = sniff(buf);
  if (!mime) fail('invalid_video');
  const duration = Number(b.duration);
  const secs = Number.isFinite(duration) && duration > 0 ? Math.min(VIDEO.seconds, Math.round(duration * 10) / 10) : null;
  // The old clip stays until the new one is on disk and recorded (audit N08): a failed write
  // leaves the previous video playable.
  const old = one('SELECT bytes FROM grade_videos WHERE report_id=?', r.id);
  requireRoom(u, buf.length - (old ? videoOf(r.id)?.size || 0 : 0));
  const oldPath = old ? filePathFor(refOfBytes(old.bytes)) : null;
  const ext = mime === 'video/webm' ? '.webm' : '.mp4';
  const filename = `report-${r.id}${ext}`;
  const target = join(videoDir(), filename);
  const tmp = target + '.' + process.pid + '.partial';
  writeFileSync(tmp, buf, { mode: 0o600 });
  renameSync(tmp, target);
  run(
    'INSERT INTO grade_videos(report_id,user_id,mime,bytes,duration) VALUES(?,?,?,?,?) ON CONFLICT(report_id) DO UPDATE SET mime=excluded.mime,bytes=excluded.bytes,duration=excluded.duration,created=CURRENT_TIMESTAMP',
    r.id,
    u,
    mime,
    Buffer.from(FILE_PREFIX + filename),
    secs,
  );
  if (oldPath && oldPath !== target && existsSync(oldPath)) {
    try {
      unlinkSync(oldPath);
    } catch {}
  }
  return { done: true, video: videoOf(r.id) };
}

function readDiskSlice(path, start, length) {
  const out = Buffer.allocUnsafe(length);
  const fd = openSync(path, 'r');
  try {
    let offset = 0;
    while (offset < length) {
      const n = readSync(fd, out, offset, length - offset, start + offset);
      if (!n) break;
      offset += n;
    }
    return offset === length ? out : out.subarray(0, offset);
  } finally {
    closeSync(fd);
  }
}

/** Streams only the requested byte range from disk (zero 20 MB heap copy per Safari range request). */
function sendVideo(u, q, req, res) {
  const r = ownReport(u, q.report);
  const v = one('SELECT mime,bytes FROM grade_videos WHERE report_id=?', r.id) || fail('not_found', 404);
  const path = filePathFor(refOfBytes(v.bytes));
  let total = 0;
  let legacyBuf = null;
  if (path) {
    if (!existsSync(path)) fail('not_found', 404);
    total = statSync(path).size;
  } else {
    legacyBuf = Buffer.from(v.bytes);
    total = legacyBuf.length;
  }
  const head = { 'Content-Type': v.mime, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store' };
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (m && (m[1] || m[2])) {
    let start = m[1] ? Number(m[1]) : total - Number(m[2]);
    let end = m[1] && m[2] ? Number(m[2]) : total - 1;
    start = Math.max(0, start);
    end = Math.min(total - 1, end);
    if (start > end) {
      res.writeHead(416, { 'Content-Range': 'bytes */' + total });
      return res.end();
    }
    const len = end - start + 1;
    res.writeHead(206, { ...head, 'Content-Range': `bytes ${start}-${end}/${total}`, 'Content-Length': len });
    return res.end(path ? readDiskSlice(path, start, len) : legacyBuf.subarray(start, end + 1));
  }
  res.writeHead(200, { ...head, 'Content-Length': total });
  res.end(path ? readDiskSlice(path, 0, total) : legacyBuf);
}

register({
  'POST grade-video': { auth: 'user', fn: ({ u, b }) => saveVideo(u, b) },
  'GET grade-video': { auth: 'user', fn: ({ u, q, req, res }) => sendVideo(u, q, req, res) },
  'POST grade-video-delete': {
    auth: 'user',
    fn: ({ u, b }) => {
      const r = ownReport(u, b.report);
      removeVideoFile(r.id);
      run('DELETE FROM grade_videos WHERE report_id=?', r.id);
      return { ok: true };
    },
  },
});
