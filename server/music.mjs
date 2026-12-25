// Records by barcode or catalogue number for the music collection (Hudba):
// Cascading strategy:
//   1. SQLite cache (catalog_refs, 30 days hit / 1 day miss)
//   2. MusicBrainz (musicbrainz.org, free, no key, CC0, 1 req/s)
//   3. Discogs API fallback (api.discogs.com, free 60 req/min with DISCOGS_TOKEN — covers vinyl & catno!)
import { one, run, fail, str } from './db.mjs';
import { register } from './v2/routes.mjs';
import { normalizeBarcode } from '../public/barcode.js';
import { lookupLimit } from './lookup-quota.mjs';
import { tidyRelease, barcodeVariants, searchUrl, matching, recordQuery, recordSearchUrl } from '../public/music-release.js';
export { tidyRelease, formatOf, recordQuery } from '../public/music-release.js';

const KEEP_DAYS = 30;
const MISS_DAYS = 1;
const HEADERS = { 'User-Agent': 'Rarityfolio/1.0 ( https://rarityfolio.com )', Accept: 'application/json' };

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

/** Normalises a Discogs database search hit into the same shape as tidyRelease(). */
export function tidyDiscogs(r) {
  if (!r || !r.title) return null;
  const parts = String(r.title).split(' - ');
  const artist = parts.length > 1 ? parts[0].trim().slice(0, 140) : null;
  const title = (parts.length > 1 ? parts.slice(1).join(' - ') : parts[0]).trim().slice(0, 200);
  const fmts = Array.isArray(r.format) ? r.format.join(' ').toLowerCase() : '';
  const format = /cassette/.test(fmts)
    ? 'kazeta'
    : /box set/.test(fmts)
      ? 'box set'
      : /\b7"|7 inch/.test(fmts)
        ? 'EP / SP 7"'
        : /\b10"|10 inch/.test(fmts)
          ? '10"'
          : /vinyl|lp|12"/.test(fmts)
            ? 'LP 12"'
            : /\bcd\b/.test(fmts)
              ? 'CD'
              : null;
  const year = Number(r.year);
  return {
    artist,
    title,
    year: Number.isInteger(year) && year > 1880 && year <= new Date().getFullYear() + 1 ? year : null,
    format,
    discs: null,
    label: Array.isArray(r.label) && r.label[0] ? String(r.label[0]).slice(0, 120) : null,
    catno: r.catno && r.catno !== 'none' ? String(r.catno).slice(0, 80) : null,
    pressing: r.country ? String(r.country).slice(0, 60) : null,
    cover: typeof r.cover_image === 'string' && /^https?:\/\//.test(r.cover_image) && !/spacer\.gif/.test(r.cover_image) ? r.cover_image : null,
    url: r.uri ? 'https://www.discogs.com' + r.uri : null,
    source: 'discogs',
  };
}

async function discogsLookup(params, fetchImpl) {
  const token = process.env.DISCOGS_TOKEN || '';
  if (!token) return null;
  try {
    const qs = new URLSearchParams({ type: 'release', per_page: '3', ...params });
    const res = await fetchImpl('https://api.discogs.com/database/search?' + qs, {
      headers: { ...HEADERS, Authorization: 'Discogs token=' + token },
      signal: AbortSignal.timeout(10000),
    });
    if (!res?.ok) return null;
    const body = await res.json();
    return tidyDiscogs(body?.results?.[0]);
  } catch {
    return null;
  }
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

/** One record by barcode: MusicBrainz first, Discogs fallback when configured. */
export async function lookupRecord(raw, { fetchImpl = fetch, now = new Date() } = {}) {
  const n = normalizeBarcode(raw);
  if (!n || n.kind === 'isbn') fail('invalid_barcode');
  const hit = cached(n.code);
  if (hit) {
    const age = (now - new Date(hit.fetched.replace(' ', 'T') + 'Z')) / 864e5;
    if (age < (hit.data.missing ? MISS_DAYS : KEEP_DAYS)) return { code: n.code, record: hit.data.missing ? null : hit.data, cached: true };
  }
  const variants = barcodeVariants(n);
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
    const dg = await discogsLookup({ barcode: n.code }, fetchImpl);
    if (dg) {
      keep(n.code, dg);
      return { code: n.code, record: dg, cached: false };
    }
    if (hit && !hit.data.missing) return { code: n.code, record: hit.data, cached: true, stale: true };
    fail('music_lookup_failed', 502);
  }
  const releases = matching(await res.json(), variants);
  if (!releases.length) {
    const dg = await discogsLookup({ barcode: n.code }, fetchImpl);
    if (dg) {
      keep(n.code, dg);
      return { code: n.code, record: dg, cached: false };
    }
    keep(n.code, { missing: true });
    return { code: n.code, record: null, cached: false };
  }
  const record = { ...tidyRelease(releases[0]), source: 'musicbrainz' };
  keep(n.code, record);
  return { code: n.code, record, cached: false };
}

/** Lookup by catalogue number (catno) for vintage LP/CDs without a barcode (MusicBrainz → Discogs). */
export async function lookupMusicCatno(raw, { fetchImpl = fetch, now = new Date() } = {}) {
  const catno = str(raw, 80);
  const key = 'catno:' + catno.toLowerCase().replace(/\s+/g, '');
  const hit = cached(key);
  if (hit) {
    const age = (now - new Date(hit.fetched.replace(' ', 'T') + 'Z')) / 864e5;
    if (age < (hit.data.missing ? MISS_DAYS : KEEP_DAYS)) return { catno, record: hit.data.missing ? null : hit.data, cached: true };
  }
  let record = null;
  try {
    const q = `catno:"${catno.replace(/"/g, '')}"`;
    const res = await inTurn(() =>
      fetchImpl('https://musicbrainz.org/ws/2/release/?fmt=json&limit=3&query=' + encodeURIComponent(q), {
        headers: HEADERS,
        signal: AbortSignal.timeout(10000),
      }),
    );
    if (res?.ok) {
      const first = (await res.json())?.releases?.[0];
      if (first) record = { ...tidyRelease(first), source: 'musicbrainz' };
    }
  } catch {}
  if (!record) record = await discogsLookup({ catno }, fetchImpl);
  keep(key, record || { missing: true });
  return { catno, record, cached: false };
}

/**
 * Records by name (the search by name, server/find.mjs): the cache first (30 days, a miss one
 * day), then one question to MusicBrainz in the same one-a-second queue as the barcodes. The
 * answers are releases, so the collector picks the very pressing: format, label, catalogue number.
 */
export async function searchRecords(raw, { fetchImpl = fetch, now = new Date(), limit = 10 } = {}) {
  const q = str(raw, 120);
  if (q.length < 2 || !recordQuery(q)) fail('query_too_short');
  const key = 'q:' + q.toLowerCase().replace(/\s+/g, ' ');
  const hit = cached(key);
  if (hit) {
    const age = (now - new Date(hit.fetched.replace(' ', 'T') + 'Z')) / 864e5;
    if (age < (hit.data.missing ? MISS_DAYS : KEEP_DAYS)) return { query: q, records: hit.data.missing ? [] : hit.data.records, cached: true };
  }
  // MusicBrainz turns a busy moment away with 503: one more try, then the browser asks it itself.
  let res = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      res = await inTurn(() => fetchImpl(recordSearchUrl(q, limit), { headers: HEADERS, signal: AbortSignal.timeout(10000) }));
    } catch {
      res = null;
    }
    if (res?.ok || (res && res.status !== 503 && res.status !== 429)) break;
    await new Promise((r) => setTimeout(r, 1200 * pace.backoff));
  }
  if (!res?.ok) {
    if (hit && !hit.data.missing) return { query: q, records: hit.data.records, cached: true, stale: true };
    fail('music_lookup_failed', 502);
  }
  const body = await res.json();
  const records = (Array.isArray(body?.releases) ? body.releases : [])
    .map((r) => ({ ...tidyRelease(r), source: 'musicbrainz' }))
    .filter((r) => r.title)
    .slice(0, limit);
  keep(key, records.length ? { records } : { missing: true });
  return { query: q, records, cached: false };
}

register({
  'GET lookup/music': {
    auth: 'user',
    fn: ({ u, q }) => {
      lookupLimit(u);
      return q.catno ? lookupMusicCatno(q.catno) : lookupRecord(q.code);
    },
  },
});
