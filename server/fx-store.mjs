// The one ČNB fixing every part of the server converts with. It starts from the newer of the
// fixing saved next to the database (the last one fetched in production) and the one shipped in
// data/fixing.json, and every successful refresh is saved there again, so a restart or an outage
// of the ČNB service keeps the last known rate instead of losing all conversions.
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { databaseFile, root } from './db.mjs';
import { refreshFx, usableFx } from './cnb-fx.mjs';

const shippedFile = root + 'data/fixing.json';
export const savedFxFile = join(dirname(databaseFile), 'fixing.json');

function read(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}
function newer(a, b) {
  const okA = usableFx(a),
    okB = usableFx(b);
  if (okA && okB) return a.date >= b.date ? a : b;
  return okA ? a : okB ? b : (a ?? b ?? null);
}

let fx = newer(read(savedFxFile), read(shippedFile));
let pending = null;

/** The last known fixing (null only when none was ever available). */
export const currentFx = () => fx;

/** Fetches today's fixing; keeps and returns the last known one when ČNB is unavailable. */
export function refreshCurrentFx(options) {
  pending ||= refreshFx(fx, options)
    .then((next) => {
      if (next && next !== fx && (!usableFx(fx) || next.date >= fx.date)) {
        fx = next;
        try {
          writeFileSync(savedFxFile + '.tmp', JSON.stringify(fx, null, 2) + '\n', { mode: 0o600 });
          renameSync(savedFxFile + '.tmp', savedFxFile);
        } catch (e) {
          console.error('fixing not saved', e.message);
        }
      }
      return fx;
    })
    .finally(() => (pending = null));
  return pending;
}
