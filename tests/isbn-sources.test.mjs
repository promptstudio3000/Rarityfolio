// A book by ISBN is asked of several catalogues in turn (server/isbn.mjs): Open Library, the German
// National Library for 978-3, Google Books. "Not found" is remembered only when every one of them
// really answered. Nothing leaves the test: fetch is a stub.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'rf-isbn-sources-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { db, run, one } = await import('../server/db.mjs');
await import('../server/v2/index.mjs');
const { lookupIsbn } = await import('../server/isbn.mjs');
const { marcRecords, tidyMarcBook } = await import('../server/marc.mjs');
const { foundEdition } = await import('../server/find.mjs');
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
const xml = (body, status = 200) => ({ ok: status < 400, status, json: async () => ({}), text: async () => body });
/** Answers by host: { ol, dnb, google } are functions of the url, a missing one refuses the connection. */
function web(by) {
  const asked = [];
  const fetchImpl = async (url) => {
    const host = new URL(url).host;
    const who = host === 'openlibrary.org' ? 'ol' : host === 'services.dnb.de' ? 'dnb' : host === 'www.googleapis.com' ? 'google' : host;
    asked.push(who);
    if (!by[who]) throw new Error('refused');
    return by[who](url);
  };
  return { asked, fetchImpl };
}
const dnbAnswer = (records) =>
  `<?xml version="1.0" encoding="UTF-8"?><searchRetrieveResponse xmlns="http://www.loc.gov/zing/srw/"><version>1.1</version><numberOfRecords>${records.length}</numberOfRecords><records>` +
  records.map((r) => `<record><recordSchema>MARC21-xml</recordSchema><recordPacking>xml</recordPacking><recordData>${r}</recordData><recordPosition>1</recordPosition></record>`).join('') +
  '</records></searchRetrieveResponse>';
const HOBBIT = `<record xmlns="http://www.loc.gov/MARC21/slim" type="Bibliographic">
    <leader>00000nam a2200000 c 4500</leader>
    <controlfield tag="001">1022176293</controlfield>
    <controlfield tag="008">120509s2012    gw ||||| |||| 00||||ger  </controlfield>
    <datafield tag="020" ind1=" " ind2=" "><subfield code="a">9783423214124</subfield><subfield code="c">kart. : EUR 7.95 (DE)</subfield></datafield>
    <datafield tag="100" ind1="1" ind2=" "><subfield code="a">Tolkien, J. R. R.</subfield><subfield code="d">1892-1973</subfield><subfield code="4">aut</subfield></datafield>
    <datafield tag="245" ind1="1" ind2="4"><subfield code="a">&#152;Der&#156; kleine Hobbit</subfield><subfield code="c">J. R. R. Tolkien. Dt. von Walter Scherf</subfield></datafield>
    <datafield tag="250" ind1=" " ind2=" "><subfield code="a">Neuausg.</subfield></datafield>
    <datafield tag="264" ind1=" " ind2="1"><subfield code="a">München</subfield><subfield code="b">Dt. Taschenbuch-Verl.</subfield><subfield code="c">2012</subfield></datafield>
    <datafield tag="300" ind1=" " ind2=" "><subfield code="a">333 S.</subfield><subfield code="b">Kt.</subfield><subfield code="c">20 cm</subfield></datafield>
    <datafield tag="490" ind1="0" ind2=" "><subfield code="a">dtv</subfield><subfield code="v">21412</subfield></datafield>
    <datafield tag="700" ind1="1" ind2=" "><subfield code="a">Scherf, Walter</subfield><subfield code="e">Übersetzer</subfield><subfield code="4">trl</subfield></datafield>
  </record>`;

test('a German book Open Library does not know comes from the German National Library', async () => {
  const w = web({ ol: () => json({}, 404), dnb: () => xml(dnbAnswer([HOBBIT])), google: () => json({ totalItems: 0 }) });
  const r = await lookupIsbn('978-3-423-21412-4', { fetchImpl: w.fetchImpl });
  assert.deepEqual(r.book, {
    title: 'Der kleine Hobbit', authors: ['J. R. R. Tolkien'], publisher: 'Dt. Taschenbuch-Verl.', year: 2012, pages: 333,
    edition: 'Neuausg.', series: 'dtv 21412', cover: null, url: 'https://d-nb.info/1022176293', source: 'dnb',
  });
  assert.deepEqual(w.asked, ['ol', 'dnb'], 'Google is not asked once the book is found');
  const card = foundEdition(r.book, r.isbn);
  assert.equal(card.source, 'DNB');
  assert.deepEqual(card.fill, { year_from: 2012, f_author: 'J. R. R. Tolkien', f_publisher: 'Dt. Taschenbuch-Verl.', f_edition: 'Neuausg.', f_series: 'dtv 21412', f_pages: 333 });
  assert.equal((await lookupIsbn('9783423214124', { fetchImpl: web({}).fetchImpl })).cached, true, 'kept like any other answer');
});

test('the German library is asked only about 978-3', async () => {
  const w = web({ ol: () => json({}, 404), dnb: () => xml(dnbAnswer([])), google: () => json({ totalItems: 0 }) });
  await lookupIsbn('9788025748305', { fetchImpl: w.fetchImpl });
  assert.deepEqual(w.asked, ['ol', 'google']);
  const de = web({ ol: () => json({}, 404), dnb: () => xml(dnbAnswer([])), google: () => json({ totalItems: 0 }) });
  assert.equal((await lookupIsbn('9783161484100', { fetchImpl: de.fetchImpl })).book, null);
  assert.deepEqual(de.asked, ['ol', 'dnb', 'google']);
});

test('"not found" is not remembered when a source did not answer', async () => {
  const isbn = '9788020406958';
  // Open Library has no such book and Google refuses the server (429), as on the live site.
  const refused = web({ ol: () => json({}, 404), google: () => json({ error: { code: 429, status: 'RESOURCE_EXHAUSTED' } }, 429) });
  assert.deepEqual(await lookupIsbn(isbn, { fetchImpl: refused.fetchImpl }), { isbn, book: null, cached: false, unsure: true });
  assert.equal(one("SELECT 1 FROM catalog_refs WHERE source='openlibrary' AND external_id=?", isbn), undefined, 'nothing kept');
  // The next reading asks again, and this time Google answers.
  const ok = web({ ol: () => json({}, 404), google: () => json({ items: [{ volumeInfo: { title: 'Saturnin', authors: ['Zdeněk Jirotka'] } }] }) });
  const r = await lookupIsbn(isbn, { fetchImpl: ok.fetchImpl });
  assert.equal(r.book.title, 'Saturnin');
  assert.equal(r.cached, false);
});

test('a miss kept by the older lookup is asked again; a new one holds for a day', async () => {
  const isbn = '9788025748305';
  run("INSERT INTO catalog_refs(source,external_id,data,fetched) VALUES('openlibrary',?,?,datetime('now')) ON CONFLICT(source,external_id) DO UPDATE SET data=excluded.data,fetched=excluded.fetched", isbn, JSON.stringify({ missing: true }));
  const w = web({ ol: () => json({}, 404), google: () => json({ totalItems: 0 }) });
  assert.equal((await lookupIsbn(isbn, { fetchImpl: w.fetchImpl })).cached, false);
  assert.equal(w.asked.length, 2, 'the unmarked miss did not stop the question');
  assert.equal((await lookupIsbn(isbn, { fetchImpl: w.fetchImpl })).cached, true, 'every source answered: remembered');
  assert.equal(w.asked.length, 2);
  await lookupIsbn(isbn, { fetchImpl: w.fetchImpl, now: new Date(Date.now() + 2 * 864e5) });
  assert.equal(w.asked.length, 4, 'and asked again after a day');
});

test('an answer that is not a search result says nothing about the book', async () => {
  // A catalogue may refuse with 200 and an HTML page (the Czech one does): that is no "not found".
  const w = web({ ol: () => json({}, 404), dnb: () => xml('<html><title>Error 403</title><h1>Error 403 Forbidden</h1></html>'), google: () => json({ totalItems: 0 }) });
  const r = await lookupIsbn('9783826655487', { fetchImpl: w.fetchImpl });
  assert.equal(r.unsure, true);
  assert.equal(one("SELECT 1 FROM catalog_refs WHERE source='openlibrary' AND external_id='9783826655487'"), undefined);
});

test('MARC as the Czech National Library writes it: signs between parts are dropped', () => {
  const rec = marcRecords(`<collection xmlns="http://www.loc.gov/MARC21/slim"><record>
    <controlfield tag="001">ck8302297</controlfield>
    <controlfield tag="008">830905s1976    xr a          0|1 | dut  </controlfield>
    <datafield tag="020" ind1=" " ind2=" "><subfield code="a">90-6057-164-9</subfield><subfield code="q">(váz.)</subfield></datafield>
    <datafield tag="100" ind1="1" ind2=" "><subfield code="a">Starý, František,</subfield><subfield code="d">1925-2017</subfield><subfield code="4">aut</subfield></datafield>
    <datafield tag="245" ind1="1" ind2="0"><subfield code="a">Geneeskruiden :</subfield><subfield code="b">atlas &amp; gids /</subfield><subfield code="c">Fr. Starý en V. Jirásek</subfield></datafield>
    <datafield tag="260" ind1=" " ind2=" "><subfield code="a">Amsterdam :</subfield><subfield code="b">Omega Boek Produkties,</subfield><subfield code="c">1976</subfield></datafield>
    <datafield tag="300" ind1=" " ind2=" "><subfield code="a">190 s. :</subfield><subfield code="b">barev. obr., tb. ;</subfield><subfield code="c">19 cm</subfield></datafield>
    <datafield tag="700" ind1="1" ind2=" "><subfield code="a">Jirásek, Václav,</subfield><subfield code="4">aut</subfield></datafield>
    <datafield tag="700" ind1="1" ind2=" "><subfield code="a">Severa, František,</subfield><subfield code="4">ill</subfield></datafield>
  </record><record><controlfield tag="001">x</controlfield></record></collection>`);
  assert.equal(rec.length, 2);
  assert.deepEqual(tidyMarcBook(rec[0]), {
    title: 'Geneeskruiden: atlas & gids', authors: ['František Starý', 'Václav Jirásek'], publisher: 'Omega Boek Produkties', year: 1976, pages: 190,
    edition: null, series: null, cover: null, url: null,
  });
  assert.equal(tidyMarcBook(rec[1]), null, 'a record without a title is no book');
});
