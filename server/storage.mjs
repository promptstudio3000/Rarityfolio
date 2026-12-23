// Uploaded media retained for an account. Catalogue art, generated thumbnails and temporary
// recognition input do not count. Shared content-addressed files count once per collector.
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { all, one, fail } from './db.mjs';
import { mediaDirs } from './db-file.mjs';
import { quotaOf } from './plans.mjs';

function originalSize(dir, name) {
  if (!name || !/^[\w.-]+$/.test(name) || name.includes('..')) return 0;
  try { return statSync(join(dir, name)).size; } catch (e) {
    if (e.code === 'ENOENT') return 0;
    throw e;
  }
}

export function mediaUsage(u) {
  const personal = one(
    `SELECT coalesce(sum(bytes),0) n FROM (
      SELECT p.hash,p.bytes FROM item_photos p JOIN items i ON i.id=p.item_id WHERE i.user_id=?
      UNION SELECT f.hash,f.bytes FROM item_capture_files f JOIN item_captures c ON c.id=f.capture_id WHERE c.user_id=?)`,
    u, u).n;
  const cards = one('SELECT coalesce(sum(length(p.bytes)),0) n FROM copy_photos p JOIN copies c ON c.id=p.copy_id WHERE c.user_id=?',u).n;
  const offers = one('SELECT coalesce(sum(length(photo)),0) n FROM listing_terms WHERE user_id=?',u).n;
  let grading = one('SELECT coalesce(sum(length(p.bytes)),0) n FROM grade_photos p JOIN grade_reports r ON r.id=p.report_id WHERE r.user_id=?',u).n;
  // File sizes stay correct across replacements, restores and rollbacks to earlier servers.
  // Grade videos may be legacy BLOBs or pointers. Never load a full clip to count it.
  let lots = 0;
  const dirs = mediaDirs();
  for (const v of all(`SELECT length(bytes) size, CASE WHEN length(bytes)<=128 THEN CAST(bytes AS TEXT) END ref
    FROM grade_videos WHERE user_id=?`,u))
    grading += v.ref?.startsWith('file:') ? originalSize(dirs['grade-videos'],v.ref.slice(5)) : v.size;
  for (const l of all('SELECT photo_path FROM lot_shares WHERE user_id=? AND photo_path IS NOT NULL',u))
    lots += originalSize(dirs.lots,l.photo_path);
  return { used: personal + cards + offers + grading + lots, breakdown:{ personal, cards: cards + offers, grading, lots } };
}
export const usedBytes = (u) => mediaUsage(u).used;

export function requireRoom(u, delta) {
  // Existing content, deletions and replacements that save space remain available after downgrade.
  if (delta > 0 && usedBytes(u) + delta > quotaOf(u)) fail('storage_full', 413);
}
