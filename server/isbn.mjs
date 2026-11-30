// Books by ISBN for own collections (Knihy a komiksy, field type barcode): Open Library
// (openlibrary.org, free, no key). Asked only when the collector presses "Doplnit podle ISBN"; the
// answer is kept in catalog_refs (source 'openlibrary') for 30 days, a miss for 1 day, so the same
// book never asks twice. Open Library asks API users to identify themselves with a User-Agent and
// to keep the request rate low.
import { one, run, fail } from './db.mjs';
import { register } from './v2/routes.mjs';
import { normalizeBarcode } from '../public/barcode.js';

const API = 'https://openlibrary.org';
const KEEP_DAYS = 30;
const MISS_DAYS = 1;
const HEADERS = { 'User-Agent': 'Rarityfolio/1.0 (collection app; book lookup)', Accept: 'application/json' };

const text = (v, max = 300) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
/** "1988", "May 1988", "1988-05-01" → 1988. */
const yearOf = (v) => {
  const m = typeof v === 'string' && v.match(/\b(1[4-9]\d\d|20\d\d)\b/);
  return m ? Number(m[1]) : null;
};

/** The parts of an Open Library edition a collection uses. */
export function tidyEdition(ed, authors = []) {
  const cover = Array.isArray(ed.covers) ? ed.covers.find((c) => Number.isInteger(c) && c > 0) : null;
  return {
    title: text([ed.title, ed.subtitle].filter(Boolean).join(': '), 200),
    authors: authors.map((a) => text(a, 120)).filter(Boolean).slice(0, 5),
    publisher: text(Array.isArray(ed.publishers) ? ed.publishers[0] : null, 120),
    year: yearOf(ed.publish_date),
    pages: Number.isInteger(ed.number_of_pages) ? ed.number_of_pages : null,
    edition: text(ed.edition_name, 120),
    series: text(Array.isArray(ed.series) ? ed.series[0] : null, 120),
    cover: cover ? `https://covers.openlibrary.org/b/id/${cover}-M.jpg` : null,
    url: typeof ed.key === 'string' && /^\/books\/OL\d+M$/.test(ed.key) ? API + ed.key : null,
  };
}

function cached(isbn) {
  const r = one("SELECT data,fetched FROM catalog_refs WHERE source='openlibrary' AND external_id=?", isbn);
  return r ? { data: JSON.parse(r.data), fetched: r.fetched } : null;
}
function keep(isbn, data) {
  run(
    `INSERT INTO catalog_refs(source,external_id,data,fetched) VALUES('openlibrary',?,?,datetime('now'))
     ON CONFLICT(source,external_id) DO UPDATE SET data=excluded.data,fetched=excluded.fetched`,
    isbn,
    JSON.stringify(data),
  );
}

/** One book by ISBN: { book } or { book: null } when Open Library does not know it. */
export async function lookupIsbn(raw, { fetchImpl = fetch, now = new Date() } = {}) {
  const n = normalizeBarcode(raw);
  if (!n || n.kind !== 'isbn') fail('invalid_isbn');
  const hit = cached(n.code);
  if (hit) {
    const age = (now - new Date(hit.fetched.replace(' ', 'T') + 'Z')) / 864e5;
    if (age < (hit.data.missing ? MISS_DAYS : KEEP_DAYS)) return { isbn: n.code, book: hit.data.missing ? null : hit.data, cached: true };
  }
  const get = (path) => fetchImpl(API + path, { headers: HEADERS, signal: AbortSignal.timeout(10000) });
  const res = await get(`/isbn/${n.code}.json`);
  if (res.status === 404) {
    keep(n.code, { missing: true });
    return { isbn: n.code, book: null, cached: false };
  }
  if (!res.ok) {
    if (hit && !hit.data.missing) return { isbn: n.code, book: hit.data, cached: true, stale: true };
    fail('isbn_lookup_failed', 502);
  }
  const ed = await res.json();
  // Authors are separate records; at most three more requests, each one optional.
  const authors = [];
  for (const a of (Array.isArray(ed.authors) ? ed.authors : []).slice(0, 3)) {
    if (typeof a?.key !== 'string' || !/^\/authors\/OL\d+A$/.test(a.key)) continue;
    try {
      const r = await get(a.key + '.json');
      if (r.ok) authors.push((await r.json()).name);
    } catch {}
  }
  const book = tidyEdition(ed, authors);
  keep(n.code, book);
  return { isbn: n.code, book, cached: false };
}

register({
  'GET lookup/isbn': { auth: 'user', fn: ({ q }) => lookupIsbn(q.code) },
});
