// Records by barcode for the music collection (Hudba, field type barcode): MusicBrainz
// (musicbrainz.org, free, no key, data CC0). Asked only when the collector presses "Doplnit podle
// čárového kódu"; the answer is kept in catalog_refs (source 'musicbrainz') for 30 days, a miss for
// 1 day. MusicBrainz asks for a meaningful User-Agent and at most one request per second, so
// requests from all collectors queue behind one another.
import { one, run, fail } from './db.mjs';
import { register } from './v2/routes.mjs';
import { normalizeBarcode } from '../public/barcode.js';

const API = 'https://musicbrainz.org/ws/2';
const KEEP_DAYS = 30;
const MISS_DAYS = 1;
const HEADERS = { 'User-Agent': 'Rarityfolio/1.0 ( https://rarityfolio.promptstudio3000.com )', Accept: 'application/json' };

const text = (v, max = 200) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

/** MusicBrainz medium formats → the Formát options of the music preset. */
export function formatOf(media = []) {
  const f = String(media[0]?.format || '');
  if (/7"/.test(f)) return 'EP / SP 7"';
  if (/10"/.test(f)) return '10"';
  if (/vinyl|12"/i.test(f)) return 'LP 12"';
  if (/CD/.test(f)) return 'CD';
  if (/cassette/i.test(f)) return 'kazeta';
  return null;
}

/** The parts of a MusicBrainz release a collection uses. */
export function tidyRelease(r) {
  const artist = (Array.isArray(r['artist-credit']) ? r['artist-credit'] : []).map((a) => (a?.name || '') + (a?.joinphrase || '')).join('').trim();
  const li = (Array.isArray(r['label-info']) ? r['label-info'] : []).find((x) => x?.label?.name) || {};
  const year = /^\d{4}/.test(r.date || '') ? Number(r.date.slice(0, 4)) : null;
  // XE = Europe, XW = worldwide: not a country, but still the pressing.
  const country = /^[A-Z]{2}$/.test(r.country || '') ? r.country : null;
  const media = Array.isArray(r.media) ? r.media : [];
  const id = /^[0-9a-f-]{36}$/.test(r.id || '') ? r.id : null;
  return {
    title: text(r.title),
    artist: text(artist, 200),
    label: text(li.label?.name, 120),
    catno: text(li['catalog-number'], 60),
    year,
    country,
    format: formatOf(media),
    discs: media.length > 1 ? media.length : null,
    pressing: [country === 'XE' ? 'Evropa' : country === 'XW' ? 'svět' : country, year].filter(Boolean).join(' ') || null,
    cover: id ? `https://coverartarchive.org/release/${id}/front-250` : null,
    url: id ? 'https://musicbrainz.org/release/' + id : null,
  };
}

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
export const pace = { gap: 1100 };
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
  // Releases keep the code as printed: a UPC-A may be stored with or without the leading 0 of its EAN-13.
  const variants = [...new Set([n.code, n.code.replace(/^0(\d{12})$/, '$1'), n.kind === 'upca' ? '0' + n.code : n.code])];
  const query = variants.map((v) => 'barcode:' + v).join(' OR ');
  let res;
  try {
    res = await inTurn(() => fetchImpl(`${API}/release/?query=${encodeURIComponent(query)}&fmt=json&limit=5`, { headers: HEADERS, signal: AbortSignal.timeout(10000) }));
  } catch {
    res = null;
  }
  if (!res?.ok) {
    if (hit && !hit.data.missing) return { code: n.code, record: hit.data, cached: true, stale: true };
    fail('music_lookup_failed', 502);
  }
  const body = await res.json();
  const releases = (Array.isArray(body.releases) ? body.releases : []).filter((r) => variants.includes(String(r.barcode || '')));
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
