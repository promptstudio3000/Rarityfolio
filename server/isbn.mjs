// Books by ISBN for own collections (Knihy a komiksy, field type barcode):
// Cascading strategy:
//   1. SQLite cache (catalog_refs, 30 days hit / 1 day miss)
//   2. Our own copy of the Czech National Library's catalogue (server/books-nkp.mjs, CC0), when
//      the server has one: Czech books at once, with Open Library asked only for the cover
//   3. Open Library (openlibrary.org, 100% free, no key)
//   4. The national library of the book's language area, by the start of the ISBN: the German one
//      for 978-3 (services.dnb.de/sru, CC0 metadata), the French one for 978-2 and 979-10
//      (catalogue.bnf.fr/api/SRU, Licence Ouverte 2.0), the Polish one for 978-83
//      (data.bn.org.pl, free to reuse). All free and without a key.
//   5. Google Books API fallback (googleapis.com/books/v1; without a key it often refuses a server)
// "Not found" is remembered only when every source asked really answered.
import { one, run, fail } from './db.mjs';
import { env } from './env.mjs';
import { register } from './v2/routes.mjs';
import { normalizeBarcode } from '../public/barcode.js';
import { lookupLimit } from './lookup-quota.mjs';
import { marcRecords, marcFromJson, tidyMarcBook, tidyUnimarcBook } from './marc.mjs';
import { nkpBook } from './books-nkp.mjs';

const API = 'https://openlibrary.org';
const GOOGLE_API = 'https://www.googleapis.com/books/v1/volumes';
const DNB_API = 'https://services.dnb.de/sru/dnb';
const BNF_API = 'https://catalogue.bnf.fr/api/SRU';
const BNPL_API = 'https://data.bn.org.pl/api/institutions/bibs.json';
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

// A source answers { book }, { missing: true } (it knows no such book) or null (it did not answer:
// an error, a refusal, a timeout). Only the first two are facts.

/** `brief` leaves the authors' records alone: only the edition is wanted (for its cover). */
async function fromOpenLibrary(isbn, fetchImpl, { brief = false } = {}) {
  const get = (path) => fetchImpl(API + path, { headers: HEADERS, signal: AbortSignal.timeout(brief ? 6000 : 10000) });
  let res = null;
  try {
    res = await get(`/isbn/${isbn}.json`);
  } catch {
    return null;
  }
  if (res?.status === 404) return { missing: true };
  if (!res?.ok) return null;
  let ed;
  try {
    ed = await res.json();
  } catch {
    return null;
  }
  // Authors are separate records; at most three more requests, each one optional.
  const authors = [];
  for (const a of (brief ? [] : Array.isArray(ed.authors) ? ed.authors : []).slice(0, 3)) {
    if (typeof a?.key !== 'string' || !/^\/authors\/OL\d+A$/.test(a.key)) continue;
    try {
      const r = await get(a.key + '.json');
      if (r.ok) authors.push((await r.json()).name);
    } catch {}
  }
  const book = tidyEdition(ed, authors);
  return book.title ? { book } : { missing: true };
}

/** The German National Library's catalogue (SRU, no key; its metadata is CC0): books of the German-language area. */
async function fromDnb(isbn, fetchImpl) {
  try {
    const res = await fetchImpl(`${DNB_API}?version=1.1&operation=searchRetrieve&query=${encodeURIComponent('num=' + isbn)}&recordSchema=MARC21-xml&maximumRecords=1`, {
      headers: { ...HEADERS, Accept: 'text/xml' },
      signal: AbortSignal.timeout(8000),
    });
    if (!res?.ok) return null;
    const xml = await res.text();
    // An answer that is not a search result (an error page, a diagnostic) says nothing about the book.
    const count = xml.match(/<(?:\w+:)?numberOfRecords>\s*(\d+)\s*</)?.[1];
    if (count == null) return null;
    const rec = marcRecords(xml)[0];
    const book = rec ? tidyMarcBook(rec) : null;
    if (!book) return Number(count) === 0 ? { missing: true } : null;
    const id = rec.control['001']?.trim();
    return { book: { ...book, url: id && /^[\dX]+$/i.test(id) ? 'https://d-nb.info/' + id : null, source: 'dnb' } };
  } catch {
    return null;
  }
}

/** 978… as the ten-digit number books carried until 2007 (older records hold only that one); null for 979. */
export function isbn10(isbn) {
  if (!/^978\d{10}$/.test(isbn)) return null;
  const core = isbn.slice(3, 12);
  const sum = [...core].reduce((a, d, i) => a + Number(d) * (10 - i), 0);
  const check = (11 - (sum % 11)) % 11;
  return core + (check === 10 ? 'X' : String(check));
}

/**
 * The French National Library's catalogue (SRU, no key; its records are free to reuse under the
 * Licence Ouverte 2.0 when the source is named, which the link to the record does): books of the
 * French-language area. Its records are UNIMARC. It can take several seconds to answer.
 */
async function fromBnf(isbn, fetchImpl) {
  // The catalogue is slow at times (a find took 4 to 10 s from our server): its questions together
  // get eight seconds, so a book it does not answer for costs the collector no longer wait.
  const until = Date.now() + 8000;
  const ask = async (index, code) => {
    const left = until - Date.now();
    if (left < 500) return null;
    const res = await fetchImpl(`${BNF_API}?version=1.2&operation=searchRetrieve&query=${encodeURIComponent(`${index} adj "${code}"`)}&recordSchema=unimarcXchange&maximumRecords=3`, {
      headers: { ...HEADERS, Accept: 'text/xml' },
      signal: AbortSignal.timeout(left),
    });
    if (!res?.ok) return null;
    const xml = await res.text();
    const count = xml.match(/<(?:\w+:)?numberOfRecords>\s*(\d+)\s*</)?.[1];
    return count == null ? null : { count: Number(count), rec: marcRecords(xml)[0] };
  };
  try {
    // A record made before 2007 holds only the ten-digit number: it is asked when the first
    // question finds nothing. "Nothing" comes back at once, while one question for "any of these"
    // takes the catalogue several times longer. The few records that hold the number only as the
    // code under the bars (bib.ean) are not asked for: that question took 29 to 36 s from our server.
    const old = isbn10(isbn);
    for (const [index, code] of [['bib.isbn', isbn], ...(old ? [['bib.isbn', old]] : [])]) {
      const r = await ask(index, code);
      if (!r) return null;
      const book = r.rec ? tidyUnimarcBook(r.rec) : null;
      if (book) {
        const ark = r.rec.control['003']?.trim().match(/^https?:\/\/catalogue\.bnf\.fr\/(ark:\/12148\/cb[0-9a-z]+)$/)?.[1];
        return { book: { ...book, url: ark ? 'https://catalogue.bnf.fr/' + ark : null, source: 'bnf' } };
      }
      if (r.count) return null;
    }
    return { missing: true };
  } catch {
    return null;
  }
}

/**
 * The Polish National Library's catalogue (data.bn.org.pl, JSON, no key, "free and ready to be
 * reused"): Polish books. A record holds the number as its book printed it, so a book from before
 * 2007 is found only by the ten-digit one: both are asked at once.
 */
async function fromBnPl(isbn, fetchImpl) {
  const ask = async (code) => {
    const res = await fetchImpl(`${BNPL_API}?isbnIssn=${encodeURIComponent(code)}&limit=5`, { headers: HEADERS, signal: AbortSignal.timeout(8000) });
    if (!res?.ok) return null;
    const body = await res.json();
    return Array.isArray(body?.bibs) ? body.bibs.filter((b) => b && !b.deleted && b.marc) : null;
  };
  try {
    const codes = [isbn, isbn10(isbn)].filter(Boolean);
    const lists = await Promise.all(codes.map((c) => ask(c).catch(() => null)));
    if (lists.some((l) => !l)) return null;
    const bibs = lists.flat();
    // A translation or another edition may name this number too, after its own: the record that
    // names it first is the book itself.
    const first = (b) => String(b.isbnIssn || '').replace(/-/g, '').split(/\s+/)[0];
    const bib = bibs.find((b) => codes.includes(first(b))) || bibs[0];
    const book = bib ? tidyMarcBook(marcFromJson(bib.marc)) : null;
    if (!book) return bibs.length ? null : { missing: true };
    return { book: { ...book, source: 'bnpl' } };
  } catch {
    return null;
  }
}

async function fromGoogleBooks(isbn, fetchImpl) {
  try {
    const key = process.env.GOOGLE_BOOKS_API_KEY ? `&key=${encodeURIComponent(process.env.GOOGLE_BOOKS_API_KEY)}` : '';
    const res = await fetchImpl(`${GOOGLE_API}?q=isbn:${encodeURIComponent(isbn)}&maxResults=1${key}`, {
      headers: HEADERS,
      signal: AbortSignal.timeout(8000),
    });
    // Without a key Google turns a server's address away (429, 403), for days on end: that is no
    // answer, but no reason to tell the collector to try later either (lookupIsbn).
    if (res?.status === 429 || res?.status === 403) return { refused: true };
    if (!res?.ok) return null;
    const body = await res.json();
    const book = tidyGoogleBook(body?.items?.[0]);
    return book ? { book } : { missing: true };
  } catch {
    return null;
  }
}

// Who is asked, in this order, and for which books. The start of an ISBN is its language area:
// 978-3 German, 978-2 and 979-10 French, 978-83 Poland.
const SOURCES = [
  { ask: fromOpenLibrary, takes: () => true },
  { ask: fromDnb, takes: (isbn) => env('DNB') !== 'off' && /^9783/.test(isbn) },
  { ask: fromBnf, takes: (isbn) => env('BNF') !== 'off' && /^(?:9782|97910)/.test(isbn) },
  { ask: fromBnPl, takes: (isbn) => env('BNPL') !== 'off' && /^97883/.test(isbn) },
  { ask: fromGoogleBooks, takes: () => env('GOOGLE_BOOKS') !== 'off' },
];
// A miss kept before every source had to answer (a refused Google counted as "no such book")
// is asked again: only a miss carrying this mark is trusted for a day.
const MISS_MARK = 2;

/**
 * One book by ISBN: { book } or { book: null } when no source knows it. "Not found" is kept for a
 * day only when every source asked really answered; when one of them did not (unsure: true), the
 * next reading of the same code asks again. Google turning the server away is neither: the answer
 * is a plain "not found", which is not kept.
 */
export async function lookupIsbn(raw, { fetchImpl = fetch, now = new Date() } = {}) {
  const n = normalizeBarcode(raw);
  if (!n || n.kind !== 'isbn') fail('invalid_isbn');
  const hit = cached(n.code);
  if (hit) {
    const age = (now - new Date(hit.fetched.replace(' ', 'T') + 'Z')) / 864e5;
    const miss = !!hit.data.missing;
    if (miss ? hit.data.v === MISS_MARK && age < MISS_DAYS : age < KEEP_DAYS) return { isbn: n.code, book: miss ? null : hit.data, cached: true };
  }
  // Our own copy of the Czech National Library's catalogue answers at once and asks nobody. It
  // has no covers, so Open Library is still asked for one; no answer there changes nothing.
  const own = nkpBook(n.code);
  if (own) {
    const ol = await fromOpenLibrary(n.code, fetchImpl, { brief: true });
    const book = ol?.book?.cover ? { ...own, cover: ol.book.cover } : own;
    keep(n.code, book);
    return { isbn: n.code, book, cached: false };
  }
  let silent = 0;
  let asked = 0;
  let refused = false;
  for (const s of SOURCES) {
    if (!s.takes(n.code)) continue;
    asked++;
    const r = await s.ask(n.code, fetchImpl);
    if (r?.book) {
      keep(n.code, r.book);
      return { isbn: n.code, book: r.book, cached: false };
    }
    // The last resort turned us away: it counts as not asked, so the others' "no such book" stands.
    if (r?.refused) {
      refused = true;
      asked--;
    } else if (!r) silent++;
  }
  if (!silent) {
    // After a refusal the miss is not remembered: the book is found as soon as that source answers again.
    if (!refused) keep(n.code, { missing: true, v: MISS_MARK });
    return { isbn: n.code, book: null, cached: false };
  }
  // Somebody did not answer: an old answer is better than none, and nothing new is remembered.
  if (hit && !hit.data.missing) return { isbn: n.code, book: hit.data, cached: true, stale: true };
  if (silent === asked) fail('isbn_lookup_failed', 502);
  return { isbn: n.code, book: null, cached: false, unsure: true };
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
