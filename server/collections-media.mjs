// Photos of items in own collections (design/SBIRKY-VRSTVY.md §6).
//
// Files live on disk, not in the database: <media>/<2 hex>/<sha256>.<ext> plus a thumbnail
// <sha256>_t.<ext>. The database keeps the hash, size and role. The browser shrinks and re-encodes
// every photo before upload (collections-photos.js), which drops EXIF; the server strips any EXIF
// or XMP that still arrives, so a phone photo never carries the collector's home location.
// Photos are served only to their owner. Files are content-addressed and never deleted on a
// change, so Undo can bring a removed photo back.
import { mkdirSync, writeFileSync, existsSync, readFileSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { one, all, run, str, int, fail, databaseFile } from './db.mjs';
import { register } from './v2/routes.mjs';
import { ownItem, exportCsv, ownSpace } from './collections.mjs';
import { env } from './env.mjs';
import { quotaOf, planOf, photoSettings } from './plans.mjs';

export const mediaRoot = () => env('MEDIA') || join(dirname(databaseFile), 'media');
const MAX_PHOTO = 3 * 1024 * 1024;
const MAX_THUMB = 400 * 1024;
const MAX_PER_ITEM = 12;
export const ROLES = ['front', 'back', 'detail', 'document'];

/** JPEG or WebP only; returns the mime type. */
export function sniff(buf) {
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null;
}

/**
 * Removes metadata that can identify a place or a device: JPEG APP1 (EXIF, XMP), APP13 (IPTC)
 * and COM segments; WebP EXIF and XMP chunks (and their flags in VP8X).
 */
export function stripMetadata(buf, mime) {
  if (mime === 'image/jpeg') {
    const out = [buf.subarray(0, 2)];
    let i = 2;
    while (i + 4 <= buf.length) {
      if (buf[i] !== 0xff) break;
      const marker = buf[i + 1];
      // Start of scan: the rest is image data.
      if (marker === 0xda) {
        out.push(buf.subarray(i));
        return Buffer.concat(out);
      }
      if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
        out.push(buf.subarray(i, i + 2));
        i += 2;
        continue;
      }
      const len = buf.readUInt16BE(i + 2);
      if (len < 2 || i + 2 + len > buf.length) fail('invalid_image');
      const drop = marker === 0xe1 || marker === 0xed || marker === 0xfe;
      if (!drop) out.push(buf.subarray(i, i + 2 + len));
      i += 2 + len;
    }
    fail('invalid_image');
  }
  // WebP: RIFF size, 'WEBP', then chunks (FourCC, little-endian size, data padded to even).
  const chunks = [];
  let i = 12,
    vp8x = null;
  while (i + 8 <= buf.length) {
    const id = buf.subarray(i, i + 4).toString('latin1');
    const size = buf.readUInt32LE(i + 4);
    const end = i + 8 + size + (size & 1);
    if (end > buf.length + 1) fail('invalid_image');
    const chunk = Buffer.from(buf.subarray(i, Math.min(end, buf.length)));
    if (id === 'VP8X') vp8x = chunk;
    if (id !== 'EXIF' && id !== 'XMP ') chunks.push(chunk);
    i = end;
  }
  // VP8X flags: bit 3 EXIF, bit 2 XMP.
  if (vp8x) vp8x[8] &= ~0x0c;
  const body = Buffer.concat(chunks);
  const head = Buffer.alloc(12);
  head.write('RIFF', 0, 'latin1');
  head.writeUInt32LE(4 + body.length, 4);
  head.write('WEBP', 8, 'latin1');
  return Buffer.concat([head, body]);
}

/** Width × height from the image header (JPEG SOF, WebP VP8/VP8L/VP8X). */
export function dimensions(buf, mime) {
  try {
    if (mime === 'image/jpeg') {
      let i = 2;
      while (i + 9 < buf.length) {
        const marker = buf[i + 1];
        const len = buf.readUInt16BE(i + 2);
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
          return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5) };
        i += 2 + len;
      }
      return {};
    }
    const id = buf.subarray(12, 16).toString('latin1');
    if (id === 'VP8X') return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
    if (id === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    if (id === 'VP8L') {
      const b = buf.readUInt32LE(21);
      return { width: (b & 0x3fff) + 1, height: ((b >> 14) & 0x3fff) + 1 };
    }
  } catch {
    /* unknown layout: no dimensions */
  }
  return {};
}

const ext = (mime) => (mime === 'image/webp' ? 'webp' : 'jpg');
export const pathOf = (hash, mime, thumb = false) => join(mediaRoot(), hash.slice(0, 2), hash + (thumb ? '_t.' : '.') + ext(mime));

function decode(b64, max) {
  const buf = Buffer.from(str(String(b64 || ''), Math.ceil((max * 4) / 3) + 8), 'base64');
  if (!buf.length) fail('invalid_image');
  if (buf.length > max) fail('too_large', 413);
  const mime = sniff(buf) || fail('invalid_image');
  return { buf: stripMetadata(buf, mime), mime };
}

/** Bytes this collector's photos and Spacesnaiper previews take (each file once, also when shared). */
export function usedBytes(u) {
  return (
    one(
      `SELECT coalesce(sum(bytes),0) n FROM (SELECT DISTINCT p.hash,p.bytes FROM item_photos p
       JOIN items i ON i.id=p.item_id WHERE i.user_id=?
       UNION SELECT DISTINCT f.hash,f.bytes FROM item_capture_files f
       JOIN item_captures c ON c.id=f.capture_id WHERE c.user_id=?)`,
      u,
      u,
    ).n || 0
  );
}

/** POST v2/items/photo {item, photo (base64), thumb (base64), role?} */
export function addPhoto(u, b) {
  const it = ownItem(u, b.item);
  const role = b.role == null || b.role === '' ? 'front' : ROLES.includes(b.role) ? b.role : fail('invalid_choice');
  if (one('SELECT count(*) n FROM item_photos WHERE item_id=?', it.id).n >= MAX_PER_ITEM) fail('too_many_photos', 409);
  const main = decode(b.photo, MAX_PHOTO);
  const small = b.thumb ? decode(b.thumb, MAX_THUMB) : null;
  if (small && small.mime !== main.mime) fail('invalid_image');
  const hash = createHash('sha256').update(main.buf).digest('hex');
  // A retried upload (lost answer, page reloaded) sends the same bytes: keep the photo already there.
  const same = one('SELECT id,role,position,width,height FROM item_photos WHERE item_id=? AND hash=?', it.id, hash);
  if (same) return { ...same, item: it.id, used: usedBytes(u), quota: quotaOf(u) };
  const known = one('SELECT 1 FROM item_photos p JOIN items i ON i.id=p.item_id WHERE p.hash=? AND i.user_id=?', hash, u);
  if (!known && usedBytes(u) + main.buf.length > quotaOf(u)) fail('storage_full', 413);
  const file = pathOf(hash, main.mime);
  mkdirSync(dirname(file), { recursive: true });
  if (!existsSync(file)) writeFileSync(file, main.buf);
  if (small && !existsSync(pathOf(hash, main.mime, true))) writeFileSync(pathOf(hash, main.mime, true), small.buf);
  const { width, height } = dimensions(main.buf, main.mime);
  const position = (one('SELECT max(position) m FROM item_photos WHERE item_id=?', it.id).m ?? -1) + 1;
  const id = Number(
    run(
      'INSERT INTO item_photos(item_id,role,position,hash,mime,width,height,bytes) VALUES(?,?,?,?,?,?,?,?)',
      it.id,
      role,
      position,
      hash,
      main.mime,
      width || null,
      height || null,
      main.buf.length,
    ).lastInsertRowid,
  );
  run('UPDATE items SET updated=CURRENT_TIMESTAMP WHERE id=?', it.id);
  return { id, item: it.id, role, position, width, height, used: usedBytes(u), quota: quotaOf(u) };
}

const ownPhoto = (u, id) =>
  one(
    `SELECT p.* FROM item_photos p JOIN items i ON i.id=p.item_id WHERE p.id=? AND i.user_id=? AND i.removed IS NULL`,
    int(Number(id), 1, Number.MAX_SAFE_INTEGER),
    u,
  ) || fail('photo_not_found', 404);

/** POST v2/items/photo-edit {id, role?, first?: true, remove?: true} */
export function editPhoto(u, b) {
  const p = ownPhoto(u, b.id);
  if (b.remove) {
    run('DELETE FROM item_photos WHERE id=?', p.id);
    return { ok: true, item: p.item_id };
  }
  if (b.role) run('UPDATE item_photos SET role=? WHERE id=?', ROLES.includes(b.role) ? b.role : fail('invalid_choice'), p.id);
  // "Titulní": this one first, the rest keep their order after it.
  if (b.first) {
    const ids = all('SELECT id FROM item_photos WHERE item_id=? ORDER BY position,id', p.item_id).map((r) => r.id);
    [p.id, ...ids.filter((x) => x !== p.id)].forEach((x, i) => run('UPDATE item_photos SET position=? WHERE id=?', i, x));
  }
  return { ok: true, item: p.item_id };
}

export function photoFile(u, id, thumb = false) {
  const p = ownPhoto(u, id);
  const small = thumb && existsSync(pathOf(p.hash, p.mime, true));
  const file = pathOf(p.hash, p.mime, small);
  if (!existsSync(file)) fail('not_found', 404);
  return { file, mime: p.mime, hash: p.hash + (small ? '_t' : '') };
}

/* ---------------- ZIP export: CSV + photos (stored, no compression; photos are compressed) ---------------- */
const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
export function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
/** A ZIP archive of [name, Buffer] entries (UTF-8 names, method 0). */
export function zip(entries) {
  const locals = [],
    centrals = [];
  let offset = 0;
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  for (const [name, data] of entries) {
    const n = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8 names
    local.writeUInt16LE(0, 8);
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(n.length, 26);
    locals.push(local, n, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(dosTime, 12);
    central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(n.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, n);
    offset += 30 + n.length + data.length;
  }
  const dir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

/** The collection as items.csv plus photos/<item id>-<n>-<role>.<ext>. */
export function exportZip(u, sp) {
  const s = ownSpace(u, sp);
  const { name, csv } = exportCsv(u, s.id);
  const entries = [['items.csv', Buffer.from(csv, 'utf8')]];
  const photos = all(
    `SELECT p.item_id,p.role,p.hash,p.mime,p.position FROM item_photos p JOIN items i ON i.id=p.item_id
     WHERE i.space_id=? AND i.user_id=? AND i.removed IS NULL ORDER BY p.item_id,p.position,p.id`,
    s.id,
    u,
  );
  const seen = new Map();
  for (const p of photos) {
    const file = pathOf(p.hash, p.mime);
    if (!existsSync(file)) continue;
    const n = (seen.get(p.item_id) || 0) + 1;
    seen.set(p.item_id, n);
    entries.push([`photos/${p.item_id}-${n}-${p.role}.${ext(p.mime)}`, readFileSync(file)]);
  }
  return { name, data: zip(entries) };
}

/* ---------------- Routes ---------------- */
register({
  'POST items/photo': { auth: 'user', fn: ({ u, b }) => addPhoto(u, b) },
  'POST items/photo-edit': { auth: 'user', fn: ({ u, b }) => editPhoto(u, b) },
  'GET items/photo': {
    auth: 'user',
    fn: ({ u, q, req, res }) => {
      const { file, mime, hash } = photoFile(u, q.id, q.thumb === '1');
      // Content-addressed: the same id always serves the same bytes until the photo is removed.
      const tag = '"' + hash + '"';
      if (req?.headers?.['if-none-match'] === tag) {
        res.writeHead(304, { ETag: tag });
        return void res.end();
      }
      res.writeHead(200, {
        'Content-Type': mime,
        'Content-Length': statSync(file).size,
        'Cache-Control': 'private, max-age=86400',
        ETag: tag,
      });
      res.end(readFileSync(file));
    },
  },
  'GET collection/export-zip': {
    auth: 'user',
    fn: ({ u, q, res }) => {
      const { name, data } = exportZip(u, q.sp);
      const file = (name.normalize('NFD').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '') || 'sbirka') + '.zip';
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${file}"`,
        'Content-Length': data.length,
        'Cache-Control': 'no-store',
      });
      res.end(data);
    },
  },
  'GET collection/storage': { auth: 'user', fn: ({ u }) => ({ used: usedBytes(u), quota: quotaOf(u), plan: planOf(u), photo: photoSettings(u) }) },
});
