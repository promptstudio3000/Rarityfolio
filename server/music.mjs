// Records by barcode for the music collection (Hudba, field type barcode): MusicBrainz
// (musicbrainz.org, free, no key, data CC0). Asked only when the collector presses "Doplnit podle
// čárového kódu"; the answer is kept in catalog_refs (source 'musicbrainz') for 30 days, a miss for
// 1 day. MusicBrainz asks for a meaningful User-Agent and at most one request per second, so
// requests from all collectors queue behind one another.
import { one, run, fail } from './db.mjs';
import { register } from './v2/routes.mjs';
import { normalizeBarcode } from '../public/barcode.js';
import { tidyRelease, barcodeVariants, searchUrl, matching } from '../public/music-release.js';
export { tidyRelease, formatOf } from '../public/music-release.js';

const KEEP_DAYS = 30;
const MISS_DAYS = 1;
const HEADERS = { 'User-Agent': 'Rarityfolio/1.0 ( https://rarityfolio.promptstudio3000.com )', Accept: 'application/json' };

function cached(code) {
  const r = one("SELECT data,fetched FROM catalog_refs WHERE source='musicbrainz' AND external_id=?", code);
  return r ? { data: JSON.parse(r.data), fetched: r.fetched } : null;
}
function keep(code, data) {
  run(
    `INSERT INTO catalog_refs(source,external_id,data,fetched) VALUES('musicbrainz',?,?,datetime('now'))
     ON CONFLICT(source,external_id) DO UPDATE SET data=excluded.data,fetched=excluded.fetched`,
    code,
    JSON.stringify(data),
  );
}

// One request per second for the whole server (MusicBrainz rate limit).
let queue = Promise.resolve();
export const pace = { gap: 1100, backoff: 1 };
const inTurn = (task) => {
  const next = queue.then(task, task);
  queue = next.then(
    () => new Promise((r) => setTimeout(r, pace.gap)),
    () => new Promise((r) => setTimeout(r, pace.gap)),
  );
  return next;
};

/** One record by barcode: { record } or { record: null } when MusicBrainz does not know it. */
export async function lookupRecord(raw, { fetchImpl = fetch, now = new Date() } = {}) {
  const n = normalizeBarcode(raw);
  if (!n || n.kind === 'isbn') fail('invalid_barcode');
  const hit = cached(n.code);
  if (hit) {
    const age = (now - new Date(hit.fetched.replace(' ', 'T') + 'Z')) / 864e5;
    if (age < (hit.data.missing ? MISS_DAYS : KEEP_DAYS)) return { code: n.code, record: hit.data.missing ? null : hit.data, cached: true };
  }
  const variants = barcodeVariants(n);
  // MusicBrainz answers 503 when it is busy or the server's address asks too often: wait as told
  // (Retry-After, at most 3 s) and try twice more, still one request per second.
  let res = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      res = await inTurn(() => fetchImpl(searchUrl(variants), { headers: HEADERS, signal: AbortSignal.timeout(10000) }));
    } catch {
      res = null;
    }
    if (res?.ok || (res && res.status !== 503 && res.status !== 429)) break;
    const wait = Math.min(3, Number(res?.headers?.get?.('retry-after')) || attempt + 1);
    await new Promise((r) => setTimeout(r, wait * 1000 * pace.backoff));
  }
  if (!res?.ok) {
    if (hit && !hit.data.missing) return { code: n.code, record: hit.data, cached: true, stale: true };
    fail('music_lookup_failed', 502);
  }
  const releases = matching(await res.json(), variants);
  if (!releases.length) {
    keep(n.code, { missing: true });
    return { code: n.code, record: null, cached: false };
  }
  const record = tidyRelease(releases[0]);
  keep(n.code, record);
  return { code: n.code, record, cached: false };
}

register({
  'GET lookup/music': { auth: 'user', fn: ({ q }) => lookupRecord(q.code) },
});
