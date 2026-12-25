// Czech books by ISBN from our own copy of the Czech National Library's open data
// (scripts/books-nkp.mjs builds the file, server/books-nkp.mjs reads it, server/isbn.mjs asks it
// before anybody else). The download itself is never made here: the input is a few records.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'rf-books-nkp-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { db } = await import('../server/db.mjs');
await import('../server/v2/index.mjs');
const { buildNkp, recordsIn, isbnsOf, refreshNkp, nkpMeta, SOURCE } = await import('../scripts/books-nkp.mjs');
const { nkpBook, nkpFile, nkpInfo, resetNkp } = await import('../server/books-nkp.mjs');
const { lookupIsbn } = await import('../server/isbn.mjs');
const { foundEdition } = await import('../server/find.mjs');
const { marcRecords } = await import('../server/marc.mjs');
after(() => {
  resetNkp();
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const rec = (fields) => '<record>\n<leader>-----nam-a22------i-4500</leader>\n' + fields.join('\n') + '\n</record>\n';
const df = (tag, subs, ind2 = ' ') => `<datafield tag="${tag}" ind1=" " ind2="${ind2}">` + subs.map(([c, v]) => `<subfield code="${c}">${v}</subfield>`).join('') + '</datafield>';
const XML =
  '<?xml version="1.0" encoding="UTF-8"?>\n<collection xmlns="http://www.loc.gov/MARC21/slim">\n' +
  // An old record without an ISBN leaves no row.
  rec(['<controlfield tag="001">ck0000001</controlfield>', df('245', [['a', 'Babička /'], ['c', 'Božena Němcová']])]) +
  rec([
    '<controlfield tag="001">nkc20213290000</controlfield>',
    '<controlfield tag="008">210310s2021    xr     g      000 f cze  </controlfield>',
    df('015', [['a', 'cnb003290000']]),
    df('020', [['a', '978-80-257-4830-5'], ['q', '(vázáno)']]),
    df('020', [['z', '978-80-000-0000-2']]),
    df('100', [['a', 'Mornštajnová, Alena,'], ['d', '1963-'], ['4', 'aut']]),
    df('245', [['a', 'Listopád /'], ['c', 'Alena Mornštajnová']]),
    df('250', [['a', 'Vydání první']]),
    df('264', [['a', 'Brno :'], ['b', 'Host,'], ['c', '2021']], '1'),
    df('300', [['a', '298 stran ;'], ['c', '21 cm']]),
  ]) +
  // A reprint under the same ISBN: the later year stays, whatever the order in the file.
  rec([df('020', [['a', '80-7203-123-6 (brož.) :']]), df('245', [['a', 'Saturnin /']]), df('260', [['b', 'Šulc a spol.,'], ['c', '1999']])]) +
  rec([df('020', [['a', '80-7203-123-6']]), df('100', [['a', 'Jirotka, Zdeněk,']]), df('245', [['a', 'Saturnin /']]), df('260', [['b', 'Šulc a spol.,'], ['c', '2003']])]) +
  rec([df('020', [['a', '80-7203-123-6']]), df('245', [['a', 'Saturnin (starý dotisk)']]), df('260', [['c', '1998']])]) +
  '</collection>\n';
/** The input in small pieces, cut anywhere (also inside a character and inside a tag). */
async function* pieces(buf, size) {
  for (let i = 0; i < buf.length; i += size) yield buf.subarray(i, i + size);
}

test('the catalogue file is built from the packed download, read as a stream', async () => {
  assert.equal(nkpBook('9788025748305'), undefined, 'no file yet: nobody is asked here');
  assert.equal(nkpInfo(), null);
  const out = nkpFile();
  assert.equal(out, join(dir, 'books-nkp.sqlite'), 'beside the database unless the server says otherwise');
  const r = await buildNkp(pieces(gzipSync(Buffer.from(XML)), 97), out);
  assert.deepEqual(r, { records: 5, books: 2 });
  assert.equal(existsSync(out + '.building'), false);
  resetNkp();
  assert.deepEqual(nkpBook('9788025748305'), {
    title: 'Listopád', authors: ['Alena Mornštajnová'], publisher: 'Host', year: 2021, pages: 298, edition: 'Vydání první', series: null, cover: null,
    url: 'https://aleph.nkp.cz/F/?func=direct&local_base=CNB&doc_number=003290000', source: 'nkp',
  });
  // ISBN-10 with a note after it is the same book as its ISBN-13.
  assert.deepEqual([nkpBook('9788072031238').year, nkpBook('9788072031238').authors], [2003, ['Zdeněk Jirotka']]);
  assert.equal(nkpBook('9788000000002'), null, 'a cancelled ISBN (020 $z) is not the book');
  assert.equal(nkpBook('9780261103344'), null);
  assert.equal(nkpInfo().books, 2);
  // Unpacked input works the same, whatever the size of the pieces.
  const plain = [];
  for await (const t of recordsIn(pieces(Buffer.from(XML), 13))) plain.push(t);
  assert.equal(plain.length, 5);
  assert.deepEqual(isbnsOf(marcRecords(plain[1])[0]), ['9788025748305']);
  // An input without a single book replaces nothing.
  await assert.rejects(buildNkp(pieces(Buffer.from('<collection></collection>'), 50), out), /nothing replaced/);
  assert.equal(nkpBook('9788025748305').title, 'Listopád');
});

test('a Czech book is answered from our own copy; Open Library is asked only for the cover', async () => {
  const asked = [];
  const cover = async (url) => {
    asked.push(url);
    if (url.endsWith('/isbn/9788025748305.json')) return { ok: true, status: 200, json: async () => ({ title: 'Listopad', covers: [777], authors: [{ key: '/authors/OL1A' }] }) };
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const r = await lookupIsbn('978-80-257-4830-5', { fetchImpl: cover });
  assert.equal(r.book.title, 'Listopád', "the library's record, not Open Library's");
  assert.equal(r.book.cover, 'https://covers.openlibrary.org/b/id/777-M.jpg');
  assert.deepEqual(asked, ['https://openlibrary.org/isbn/9788025748305.json'], 'one question, no author records, nobody else');
  const card = foundEdition(r.book, r.isbn);
  assert.equal(card.source, 'NK ČR');
  assert.deepEqual(card.fill, { year_from: 2021, f_author: 'Alena Mornštajnová', f_publisher: 'Host', f_edition: 'Vydání první', f_series: null, f_pages: 298 });
  // Open Library silent or without the book: the answer stands, without a cover.
  const down = async () => {
    throw new Error('refused');
  };
  const s = await lookupIsbn('8072031236', { fetchImpl: down });
  assert.deepEqual([s.book.title, s.book.cover, s.book.source], ['Saturnin', null, 'nkp']);
  assert.equal((await lookupIsbn('9788072031238', { fetchImpl: down })).cached, true);
});

// The weekly refresh (deploy/rarityfolio-books.timer): scripts/books-nkp.mjs --if-changed.
/** A valid ISBN-13 of a made-up Czech book number `n`. */
const isbn13 = (n) => {
  const d = '97880' + String(1000000 + n);
  const sum = [...d].reduce((a, c, i) => a + Number(c) * (i % 2 ? 3 : 1), 0);
  return d + ((10 - (sum % 10)) % 10);
};
const shelf = (count) => '<collection>' + Array.from({ length: count }, (_, i) => rec([df('020', [['a', isbn13(i)]]), df('245', [['a', 'Kniha ' + i]])])).join('') + '</collection>';
/** The library's answers, one per call, and what was asked of it. */
const library = (...answers) => {
  const asked = [];
  const fetchImpl = async (url, { headers }) => {
    asked.push({ url, headers });
    return answers.shift()();
  };
  return { asked, fetchImpl };
};
const file = (xml, etag, modified) => () => new Response(gzipSync(Buffer.from(xml)), { status: 200, headers: { etag, 'last-modified': modified } });

test('the weekly refresh downloads only a newer file and never puts a broken catalogue in place', async () => {
  const out = join(dir, 'refresh.sqlite');
  const monday = 'Mon, 21 Dec 2026 22:34:49 GMT';
  // No catalogue yet: a plain download, and the file remembers what it was built from.
  const first = library(file(shelf(20), '"week-1"', monday));
  assert.deepEqual(await refreshNkp(out, { fetchImpl: first.fetchImpl }), { records: 20, books: 20 });
  assert.equal(first.asked[0].url, SOURCE);
  assert.equal(first.asked[0].headers['If-None-Match'], undefined);
  assert.deepEqual([nkpMeta(out).etag, nkpMeta(out).modified, nkpMeta(out).books], ['"week-1"', monday, '20']);
  const built = nkpMeta(out).built;

  // The same week again: the library is asked with the condition and sends nothing.
  const same = library(() => new Response(null, { status: 304 }));
  assert.deepEqual(await refreshNkp(out, { fetchImpl: same.fetchImpl }), { unchanged: true });
  assert.deepEqual([same.asked[0].headers['If-None-Match'], same.asked[0].headers['If-Modified-Since']], ['"week-1"', monday]);
  // A server that ignores the condition: the same file is not built again.
  assert.deepEqual(await refreshNkp(out, { fetchImpl: library(file(shelf(20), '"week-1"', monday)).fetchImpl }), { unchanged: true });
  assert.equal(nkpMeta(out).built, built);

  // A download cut short (far fewer books), and a library that is down: the old catalogue stays.
  await assert.rejects(refreshNkp(out, { fetchImpl: library(file(shelf(5), '"week-2"', 'Mon, 28 Dec 2026 22:30:00 GMT')).fetchImpl }), /nothing replaced/);
  await assert.rejects(refreshNkp(out, { fetchImpl: library(() => new Response('busy', { status: 503 })).fetchImpl }), /HTTP 503/);
  assert.deepEqual([nkpMeta(out).etag, nkpMeta(out).books], ['"week-1"', '20']);
  assert.equal(existsSync(out + '.building'), false);

  // A newer file with a few more books replaces it.
  assert.deepEqual(await refreshNkp(out, { fetchImpl: library(file(shelf(23), '"week-2"', 'Mon, 28 Dec 2026 22:30:00 GMT')).fetchImpl }), { records: 23, books: 23 });
  assert.deepEqual([nkpMeta(out).etag, nkpMeta(out).books], ['"week-2"', '23']);
});
