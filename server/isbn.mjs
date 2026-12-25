// Books by ISBN for own collections (Knihy a komiksy, field type barcode):
// Cascading strategy:
//   1. SQLite cache (catalog_refs, 30 days hit / 1 day miss)
//   2. Open Library (openlibrary.org, 100% free, no key)
//   3. Google Books API fallback (googleapis.com/books/v1, works free; huge coverage of Czech & EU books!)
import { one, run, fail } from './db.mjs';
import { env } from './env.mjs';
import { register } from './v2/routes.mjs';
import { normalizeBarcode } from '../public/barcode.js';
import { lookupLimit } from './lookup-quota.mjs';

const API = 'https://openlibrary.org';
const GOOGLE_API = 'https://www.googleapis.com/books/v1/volumes';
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

/** The parts of a Google Books volume a collection uses (fallback for Czech / EU / newer books). */
export function tidyGoogleBook(vol) {
  const info = vol?.volumeInfo;
  if (!info || !info.title) return null;
  const thumb = info.imageLinks?.thumbnail || info.imageLinks?.smallThumbnail || null;
  return {
    title: text([info.title, info.subtitle].filter(Boolean).join(': '), 200),
    authors: (Array.isArray(info.authors) ? info.authors : []).map((a) => text(a, 120)).filter(Boolean).slice(0, 5),
    publisher: text(info.publisher, 120),
    year: yearOf(info.publishedDate),
    pages: Number.isInteger(info.pageCount) && info.pageCount > 0 ? info.pageCount : null,
    edition: null,
    series: null,
    cover: thumb ? String(thumb).replace(/^http:/, 'https:').slice(0, 500) : null,
    url: typeof info.infoLink === 'string' && /^https?:\/\//.test(info.infoLink) ? info.infoLink : null,
    source: 'googlebooks',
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

async function googleBooksFallback(isbn, fetchImpl) {
  if (env('GOOGLE_BOOKS') === 'off') return null;
  try {
    const key = process.env.GOOGLE_BOOKS_API_KEY ? `&key=${encodeURIComponent(process.env.GOOGLE_BOOKS_API_KEY)}` : '';
    const res = await fetchImpl(`${GOOGLE_API}?q=isbn:${encodeURIComponent(isbn)}&maxResults=1${key}`, {
      headers: HEADERS,
      signal: AbortSignal.timeout(8000),
    });
    if (!res?.ok) return null;
    const body = await res.json();
    return tidyGoogleBook(body?.items?.[0]);
  } catch {
    return null;
  }
}

/** One book by ISBN: { book } or { book: null } when neither Open Library nor Google Books knows it. */
export async function lookupIsbn(raw, { fetchImpl = fetch, now = new Date() } = {}) {
  const n = normalizeBarcode(raw);
  if (!n || n.kind !== 'isbn') fail('invalid_isbn');
  const hit = cached(n.code);
  if (hit) {
    const age = (now - new Date(hit.fetched.replace(' ', 'T') + 'Z')) / 864e5;
    if (age < (hit.data.missing ? MISS_DAYS : KEEP_DAYS)) return { isbn: n.code, book: hit.data.missing ? null : hit.data, cached: true };
  }
  const get = (path) => fetchImpl(API + path, { headers: HEADERS, signal: AbortSignal.timeout(10000) });
  let res = null;
  try {
    res = await get(`/isbn/${n.code}.json`);
  } catch {
    res = null;
  }
  if (res?.status === 404) {
    const gb = await googleBooksFallback(n.code, fetchImpl);
    if (gb) {
      keep(n.code, gb);
      return { isbn: n.code, book: gb, cached: false };
    }
    keep(n.code, { missing: true });
    return { isbn: n.code, book: null, cached: false };
  }
  if (!res?.ok) {
    const gb = await googleBooksFallback(n.code, fetchImpl);
    if (gb) {
      keep(n.code, gb);
      return { isbn: n.code, book: gb, cached: false };
    }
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

/** A work from Open Library's search (search.json) as the search by name shows it. */
export function tidyWork(d) {
  const title = text([d?.title, d?.subtitle].filter(Boolean).join(': '), 200);
  if (!title || typeof d.key !== 'string' || !/^\/works\/OL\d+W$/.test(d.key)) return null;
  return {
    key: d.key,
    title,
    authors: (Array.isArray(d.author_name) ? d.author_name : []).map((a) => text(a, 120)).filter(Boolean).slice(0, 3),
    // The year the work first came out, not the year of the collector's edition.
    year: Number.isInteger(d.first_publish_year) ? d.first_publish_year : null,
    editions: Number.isInteger(d.edition_count) ? d.edition_count : null,
    cover: Number.isInteger(d.cover_i) && d.cover_i > 0 ? `https://covers.openlibrary.org/b/id/${d.cover_i}-M.jpg` : null,
    url: API + d.key,
  };
}

const WORK_FIELDS = 'key,title,subtitle,author_name,first_publish_year,edition_count,cover_i';
/**
 * Books by title and author (the search by name, server/find.mjs): the cache first (30 days,
 * a miss one day), then one question to Open Library. Works, not editions: the collector's own
 * edition (publisher, year, ISBN) still comes from the ISBN or from the book itself.
 */
export async function searchBooks(raw, { fetchImpl = fetch, now = new Date(), limit = 8 } = {}) {
  const q = String(raw || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (q.length < 2) fail('query_too_short');
  const key = 'q:' + q.toLowerCase();
  const hit = cached(key);
  if (hit) {
    const age = (now - new Date(hit.fetched.replace(' ', 'T') + 'Z')) / 864e5;
    if (age < (hit.data.missing ? MISS_DAYS : KEEP_DAYS)) return { query: q, books: hit.data.missing ? [] : hit.data.books, cached: true };
  }
  let res = null;
  try {
    res = await fetchImpl(`${API}/search.json?${new URLSearchParams({ q, limit: String(limit), fields: WORK_FIELDS })}`, {
      headers: HEADERS,
      signal: AbortSignal.timeout(10000),
    });
  } catch {}
  if (!res?.ok) {
    if (hit && !hit.data.missing) return { query: q, books: hit.data.books, cached: true, stale: true };
    fail('isbn_lookup_failed', 502);
  }
  const body = await res.json();
  const books = (Array.isArray(body?.docs) ? body.docs : []).map(tidyWork).filter(Boolean).slice(0, limit);
  keep(key, books.length ? { books } : { missing: true });
  return { query: q, books, cached: false };
}

register({
  'GET lookup/isbn': {
    auth: 'user',
    fn: ({ u, q }) => {
      lookupLimit(u);
      return lookupIsbn(q.code);
    },
  },
});
