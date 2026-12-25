// Czech books by ISBN from our own copy of the Czech National Library's catalogue (Česká národní
// bibliografie). The library takes no live questions from a server, but hands the whole catalogue
// out as open data under CC0 (https://www.nkp.cz/o-knihovne/odborne-cinnosti/otevrena-data), so
// scripts/books-nkp.mjs turns the weekly download into one SQLite file and this module reads it:
//   books(isbn TEXT PRIMARY KEY, year INTEGER, data TEXT)   data = { t, a, p, y, n, e, s, id }
//   meta(key, value)                                        built, records, books, source, licence
// The file lives next to the database (or where RARITYFOLIO_BOOKS_NKP says) and may be missing:
// then nobody is asked here and the other sources answer as before. A rebuilt file replaces the
// old one by rename and is picked up within a minute, without a restart.
import { DatabaseSync } from 'node:sqlite';
import { statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { databaseFile } from './db-file.mjs';
import { env } from './env.mjs';

export const nkpFile = () => env('BOOKS_NKP') || join(dirname(databaseFile), 'books-nkp.sqlite');
const RECORD_URL = 'https://aleph.nkp.cz/F/?func=direct&local_base=CNB&doc_number=';

let cur = null; // { file, stamp, db, get } of the file in use
let looked = 0;
function catalogue(now = Date.now()) {
  const file = nkpFile();
  if (cur && cur.file === file && now - looked < 60000) return cur.db ? cur : null;
  looked = now;
  let stamp = null;
  try {
    const st = statSync(file);
    stamp = st.ino + ':' + st.mtimeMs + ':' + st.size;
  } catch {}
  if (cur && cur.file === file && cur.stamp === stamp) return cur.db ? cur : null;
  try {
    cur?.db?.close();
  } catch {}
  cur = { file, stamp, db: null, get: null };
  if (!stamp) return null;
  try {
    const db = new DatabaseSync(file, { readOnly: true });
    cur.get = db.prepare('SELECT data FROM books WHERE isbn=?');
    cur.db = db;
  } catch {
    // Not a catalogue (half written, another file): as if there were none.
    return null;
  }
  return cur;
}
/** Forget the open file (tests build a new one under the same name). */
export function resetNkp() {
  try {
    cur?.db?.close();
  } catch {}
  cur = null;
  looked = 0;
}

/** What the catalogue file says about itself, or null when there is none. */
export function nkpInfo() {
  const c = catalogue();
  if (!c) return null;
  const meta = Object.fromEntries(c.db.prepare('SELECT key,value FROM meta').all().map((r) => [r.key, r.value]));
  return { file: c.file, built: meta.built || null, books: Number(meta.books) || 0, records: Number(meta.records) || 0 };
}

/**
 * One book by its ISBN-13: the book shaped like tidyEdition (server/isbn.mjs), null when the
 * catalogue has no such book, undefined when there is no catalogue on this server.
 */
export function nkpBook(isbn) {
  const c = catalogue();
  if (!c) return undefined;
  const row = c.get.get(String(isbn));
  if (!row) return null;
  let d;
  try {
    d = JSON.parse(row.data);
  } catch {
    return null;
  }
  if (!d?.t) return null;
  return {
    title: d.t,
    authors: Array.isArray(d.a) ? d.a : [],
    publisher: d.p ?? null,
    year: d.y ?? null,
    pages: d.n ?? null,
    edition: d.e ?? null,
    series: d.s ?? null,
    cover: null,
    url: d.id ? RECORD_URL + d.id : null,
    source: 'nkp',
  };
}
