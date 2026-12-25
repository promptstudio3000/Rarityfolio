#!/usr/bin/env node
// Czech books by ISBN for the lookup of a book (server/isbn.mjs); read by server/books-nkp.mjs.
// Source: the Czech National Library's open data, the Czech National Bibliography as MARC 21 XML,
//   https://aleph.nkp.cz/data/cnb.xml.gz   (about 500 MB packed, 5–6 GB unpacked, rebuilt every Monday)
// published under CC0 (https://www.nkp.cz/o-knihovne/odborne-cinnosti/otevrena-data). The library
// refuses live questions from servers, the download is the way it offers. No key is needed.
// The file is read as a stream and never kept: only records with an ISBN leave a row.
// Output: one SQLite file (see server/books-nkp.mjs), written beside its final name and moved
// into place when complete, so a running server never reads half a catalogue.
//
// Usage: node scripts/books-nkp.mjs [--from <cnb.xml.gz or cnb.xml>] [--out <books-nkp.sqlite>] [--if-changed]
//        (behind a proxy: NODE_USE_ENV_PROXY=1). Without --out the file goes where the server looks.
// --if-changed is the weekly refresh (deploy/rarityfolio-books.timer): the library is asked only
// for a file newer than the one the catalogue was built from, and a new catalogue that came out
// much smaller than the old one is not put in its place.
import { createReadStream, existsSync, renameSync, rmSync } from 'node:fs';
import { createGunzip } from 'node:zlib';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { marcRecords, tidyMarcBook } from '../server/marc.mjs';
import { normalizeBarcode } from '../public/barcode.js';

export const SOURCE = 'https://aleph.nkp.cz/data/cnb.xml.gz';
const UA = { 'User-Agent': 'Rarityfolio/1.0 (book catalogue build from NK CR open data; https://rarityfolio.com)' };

/** The ISBNs a record is known by (020 $a; a cancelled one in $z is not the book's). */
export function isbnsOf(rec) {
  const out = new Set();
  for (const f of rec.fields) {
    if (f.tag !== '020') continue;
    for (const [code, v] of f.subs) {
      if (code !== 'a') continue;
      const m = v.match(/(?:97[89][-\s]?)?\d[\d\s-]{7,14}[\dXx]/);
      const n = m && normalizeBarcode(m[0].replace(/[\s-]/g, ''));
      if (n?.kind === 'isbn') out.add(n.code);
    }
  }
  return [...out];
}
/** The record's number in the library's catalogue, for the link back to it (015 $a "cnb000002316"). */
const docNumber = (rec) => {
  for (const f of rec.fields) {
    const m = f.tag === '015' && f.subs.find((s) => s[0] === 'a')?.[1].match(/^cnb(\d{9})$/);
    if (m) return m[1];
  }
  return null;
};

/** Unpacks when the bytes are gzip (a server or a client may already have done it). */
async function* unpacked(chunks) {
  const it = chunks[Symbol.asyncIterator]();
  const first = await it.next();
  if (first.done) return;
  const rest = (async function* () {
    yield first.value;
    for (;;) {
      const n = await it.next();
      if (n.done) return;
      yield n.value;
    }
  })();
  if (first.value[0] === 0x1f && first.value[1] === 0x8b) yield* Readable.from(rest).pipe(createGunzip());
  else yield* rest;
}
/** Every <record>…</record> of a MARC XML stream, as text. */
export async function* recordsIn(chunks) {
  const dec = new TextDecoder('utf-8');
  let buf = '';
  for await (const chunk of unpacked(chunks)) {
    buf += dec.decode(chunk, { stream: true });
    let from = 0;
    for (;;) {
      const end = buf.indexOf('</record>', from);
      if (end < 0) break;
      const start = buf.indexOf('<record', from);
      if (start >= 0 && start < end) yield buf.slice(start, end + 9);
      from = end + 9;
    }
    buf = buf.slice(from);
  }
}

/**
 * Builds the catalogue file from a stream of the download. Returns { records, books }.
 * When two records share an ISBN (a reprint), the later year stays.
 */
export async function buildNkp(chunks, out, { log = () => {}, modified = null, etag = null, least = 1 } = {}) {
  const tmp = out + '.building';
  rmSync(tmp, { force: true });
  const db = new DatabaseSync(tmp);
  db.exec('PRAGMA journal_mode=OFF; PRAGMA synchronous=OFF; CREATE TABLE books(isbn TEXT PRIMARY KEY, year INTEGER, data TEXT NOT NULL) WITHOUT ROWID; CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);');
  const put = db.prepare('INSERT INTO books(isbn,year,data) VALUES(?,?,?) ON CONFLICT(isbn) DO UPDATE SET year=excluded.year,data=excluded.data WHERE COALESCE(excluded.year,0)>=COALESCE(books.year,0)');
  let records = 0;
  let withIsbn = 0;
  db.exec('BEGIN');
  for await (const text of recordsIn(chunks)) {
    records++;
    if (records % 200000 === 0) {
      db.exec('COMMIT; BEGIN');
      log(records + ' records, ' + withIsbn + ' with an ISBN');
    }
    if (!text.includes('tag="020"')) continue;
    const rec = marcRecords(text)[0];
    if (!rec) continue;
    const isbns = isbnsOf(rec);
    if (!isbns.length) continue;
    const b = tidyMarcBook(rec);
    if (!b) continue;
    withIsbn++;
    const d = { t: b.title };
    if (b.authors.length) d.a = b.authors;
    if (b.publisher) d.p = b.publisher;
    if (b.year) d.y = b.year;
    if (b.pages) d.n = b.pages;
    if (b.edition) d.e = b.edition;
    if (b.series) d.s = b.series;
    const id = docNumber(rec);
    if (id) d.id = id;
    const data = JSON.stringify(d);
    for (const isbn of isbns) put.run(isbn, b.year ?? null, data);
  }
  db.exec('COMMIT');
  const books = db.prepare('SELECT count(*) n FROM books').get().n;
  const meta = db.prepare('INSERT INTO meta(key,value) VALUES(?,?)');
  for (const [k, v] of Object.entries({ source: SOURCE, licence: 'CC0', built: new Date().toISOString(), modified: modified || '', etag: etag || '', records, books })) meta.run(k, String(v));
  db.close();
  if (!books) {
    rmSync(tmp, { force: true });
    throw new Error('no book with an ISBN in the input: nothing replaced');
  }
  if (books < least) {
    rmSync(tmp, { force: true });
    throw new Error('only ' + books + ' ISBNs where at least ' + least + ' were expected: nothing replaced');
  }
  renameSync(tmp, out);
  return { records, books };
}

/** What a catalogue file says about itself ({} when there is none or it cannot be read). */
export function nkpMeta(file) {
  if (!existsSync(file)) return {};
  try {
    const db = new DatabaseSync(file, { readOnly: true });
    const meta = Object.fromEntries(db.prepare('SELECT key,value FROM meta').all().map((r) => [r.key, r.value]));
    db.close();
    return meta;
  } catch {
    return {};
  }
}

/**
 * The weekly refresh: downloads the library's file only when it is newer than the one the
 * catalogue at `out` was built from, and builds a new catalogue in its place. The old one stays
 * when the library has nothing new, when the download or the build fails, and when the new
 * catalogue has under nine tenths of the old one's books (a download cut short).
 * Returns { unchanged: true } or { records, books }.
 */
export async function refreshNkp(out, { fetchImpl = fetch, log = () => {} } = {}) {
  const old = nkpMeta(out);
  const headers = { ...UA };
  if (old.etag) headers['If-None-Match'] = old.etag;
  if (old.modified) headers['If-Modified-Since'] = old.modified;
  const res = await fetchImpl(SOURCE, { headers });
  if (res.status === 304) return { unchanged: true };
  if (!res.ok || !res.body) throw new Error('download failed: HTTP ' + res.status);
  const modified = res.headers.get('last-modified');
  const etag = res.headers.get('etag');
  // A server that ignores the condition still says which file this is.
  if ((etag && etag === old.etag) || (!etag && modified && modified === old.modified)) {
    await res.body.cancel?.();
    return { unchanged: true };
  }
  return buildNkp(Readable.fromWeb(res.body), out, { log, modified, etag, least: Math.floor((Number(old.books) || 0) * 0.9) });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = (name) => {
    const i = process.argv.indexOf('--' + name);
    return i > 0 ? process.argv[i + 1] : null;
  };
  const out = arg('out') || (await import('../server/books-nkp.mjs')).nkpFile();
  const from = arg('from');
  const log = (m) => console.log(m);
  const t0 = Date.now();
  let r;
  if (process.argv.includes('--if-changed') && !from) r = await refreshNkp(out, { log });
  else {
    let chunks;
    let modified = null;
    let etag = null;
    if (from) chunks = createReadStream(from);
    else {
      const res = await fetch(SOURCE, { headers: UA });
      if (!res.ok || !res.body) throw new Error('download failed: HTTP ' + res.status);
      modified = res.headers.get('last-modified');
      etag = res.headers.get('etag');
      chunks = Readable.fromWeb(res.body);
    }
    r = await buildNkp(chunks, out, { log, modified, etag });
  }
  if (r.unchanged) console.log(`${out}: the library has nothing newer, the catalogue stays`);
  else console.log(`${out}: ${r.books} ISBNs from ${r.records} records in ${Math.round((Date.now() - t0) / 1000)} s`);
}
