// A book by ISBN is asked of several catalogues in turn (server/isbn.mjs): Open Library, the national
// library of the book's language area (German for 978-3, French for 978-2 and 979-10, Polish for
// 978-83), Google Books. "Not found" is remembered only when every one of them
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
const { lookupIsbn, isbn10 } = await import('../server/isbn.mjs');
const { marcRecords, tidyMarcBook } = await import('../server/marc.mjs');
const { foundEdition } = await import('../server/find.mjs');
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) });
const xml = (body, status = 200) => ({ ok: status < 400, status, json: async () => ({}), text: async () => body });
/** Answers by host: { ol, dnb, bnf, bnpl, google } are functions of the url, a missing one refuses the connection. */
function web(by) {
  const asked = [];
  const fetchImpl = async (url) => {
    const host = new URL(url).host;
    const who = { 'openlibrary.org': 'ol', 'services.dnb.de': 'dnb', 'catalogue.bnf.fr': 'bnf', 'data.bn.org.pl': 'bnpl', 'www.googleapis.com': 'google' }[host] || host;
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

test('Google turning the server away is a plain "not found" that is not remembered', async () => {
  const isbn = '9788020406958';
  // Open Library has no such book and Google refuses the server (429), as on the live site, where
  // it does so for every book: "a catalogue did not answer, try later" would never come true.
  const refused = web({ ol: () => json({}, 404), google: () => json({ error: { code: 429, status: 'RESOURCE_EXHAUSTED' } }, 429) });
  assert.deepEqual(await lookupIsbn(isbn, { fetchImpl: refused.fetchImpl }), { isbn, book: null, cached: false });
  assert.equal(one("SELECT 1 FROM catalog_refs WHERE source='openlibrary' AND external_id=?", isbn), undefined, 'nothing kept');
  // The next reading asks again, and this time Google answers.
  const ok = web({ ol: () => json({}, 404), google: () => json({ items: [{ volumeInfo: { title: 'Saturnin', authors: ['Zdeněk Jirotka'] } }] }) });
  const r = await lookupIsbn(isbn, { fetchImpl: ok.fetchImpl });
  assert.equal(r.book.title, 'Saturnin');
  assert.equal(r.cached, false);
});

test('a source that fails for a moment still leaves the answer unsure', async () => {
  const isbn = '9788072033805';
  // Google down (503) is not Google refusing: it may know the book in a minute.
  const down = web({ ol: () => json({}, 404), google: () => json({}, 503) });
  assert.deepEqual(await lookupIsbn(isbn, { fetchImpl: down.fetchImpl }), { isbn, book: null, cached: false, unsure: true });
  // Open Library silent and Google refusing: nobody answered at all.
  const none = web({ google: () => json({}, 429) });
  await assert.rejects(lookupIsbn(isbn, { fetchImpl: none.fetchImpl }), /isbn_lookup_failed/);
  // A national library that did not answer keeps the answer unsure, whatever Google does.
  const de = web({ ol: () => json({}, 404), google: () => json({}, 429) });
  assert.equal((await lookupIsbn('9783499228308', { fetchImpl: de.fetchImpl })).unsure, true);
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

// The French National Library answers in UNIMARC, wrapped twice in "record" (SRU and MarcXchange).
const bnfAnswer = (records) =>
  `<?xml version="1.0" encoding="UTF-8"?><srw:searchRetrieveResponse xmlns:srw="http://www.loc.gov/zing/srw/"><srw:version>1.2</srw:version><srw:numberOfRecords>${records.length}</srw:numberOfRecords><srw:records>` +
  records.map((r) => `<srw:record><srw:recordSchema>marcxchange</srw:recordSchema><srw:recordPacking>xml</srw:recordPacking><srw:recordData>${r}</srw:recordData></srw:record>`).join('') +
  '</srw:records></srw:searchRetrieveResponse>';
const PETIT_PRINCE = `<mxc:record xmlns:mxc="info:lc/xmlns/marcxchange-v2" format="UNIMARC" id="ark:/12148/cb41023439w" type="Bibliographic">
    <mxc:leader>     cam  22        450 </mxc:leader>
    <mxc:controlfield tag="001">FRBNF410234390000003</mxc:controlfield>
    <mxc:controlfield tag="003">http://catalogue.bnf.fr/ark:/12148/cb41023439w</mxc:controlfield>
    <mxc:datafield tag="010" ind1=" " ind2=" "><mxc:subfield code="a">978-2-07-061275-8</mxc:subfield><mxc:subfield code="b">br.</mxc:subfield></mxc:datafield>
    <mxc:datafield tag="073" ind1=" " ind2="0"><mxc:subfield code="a">9782070612758</mxc:subfield></mxc:datafield>
    <mxc:datafield tag="100" ind1=" " ind2=" "><mxc:subfield code="a">20070503d2007    a  y0frey50      ba</mxc:subfield></mxc:datafield>
    <mxc:datafield tag="200" ind1="1" ind2=" "><mxc:subfield code="a">&#136;Le &#137;petit prince</mxc:subfield><mxc:subfield code="b">Texte imprimé</mxc:subfield><mxc:subfield code="f">Antoine de Saint-Exupéry</mxc:subfield><mxc:subfield code="g">avec des aquarelles de l'auteur</mxc:subfield></mxc:datafield>
    <mxc:datafield tag="210" ind1=" " ind2=" "><mxc:subfield code="a">[Paris]</mxc:subfield><mxc:subfield code="c">Gallimard</mxc:subfield><mxc:subfield code="d">DL 2007</mxc:subfield></mxc:datafield>
    <mxc:datafield tag="215" ind1=" " ind2=" "><mxc:subfield code="a">1 vol. (113 p.)</mxc:subfield><mxc:subfield code="c">ill., couv. ill. en coul.</mxc:subfield><mxc:subfield code="d">18 cm</mxc:subfield></mxc:datafield>
    <mxc:datafield tag="225" ind1="|" ind2=" "><mxc:subfield code="a">Folio junior</mxc:subfield><mxc:subfield code="v">100</mxc:subfield></mxc:datafield>
    <mxc:datafield tag="700" ind1=" " ind2="|"><mxc:subfield code="3">11923342</mxc:subfield><mxc:subfield code="a">Saint-Exupéry</mxc:subfield><mxc:subfield code="b">Antoine de</mxc:subfield><mxc:subfield code="f">1900-1944</mxc:subfield><mxc:subfield code="4">070</mxc:subfield></mxc:datafield>
    <mxc:datafield tag="701" ind1=" " ind2="|"><mxc:subfield code="a">Lanoux</mxc:subfield><mxc:subfield code="b">Armand</mxc:subfield><mxc:subfield code="4">080</mxc:subfield></mxc:datafield>
  </mxc:record>`;

test('a French book Open Library does not know comes from the French National Library', async () => {
  const questions = [];
  const bnf = (records) => (url) => {
    questions.push(new URL(url).searchParams.get('query'));
    return xml(bnfAnswer(records(questions.at(-1))));
  };
  const w = web({ ol: () => json({}, 404), bnf: bnf(() => [PETIT_PRINCE]), google: () => json({ totalItems: 0 }) });
  const r = await lookupIsbn('978-2-07-061275-8', { fetchImpl: w.fetchImpl });
  assert.deepEqual(r.book, {
    title: 'Le petit prince', authors: ['Antoine de Saint-Exupéry'], publisher: 'Gallimard', year: 2007, pages: 113,
    edition: null, series: 'Folio junior 100', cover: null, url: 'https://catalogue.bnf.fr/ark:/12148/cb41023439w', source: 'bnf',
  });
  assert.deepEqual(w.asked, ['ol', 'bnf'], 'neither the German library nor Google is asked');
  assert.deepEqual(questions, ['bib.isbn adj "9782070612758"']);
  assert.equal(foundEdition(r.book, r.isbn).source, 'BnF');
  // A record from before 2007 holds only the ten-digit number: asked when the first question finds
  // nothing. The slow question by the code under the bars (bib.ean) is not asked at all.
  questions.length = 0;
  const old = web({ ol: () => json({}, 404), bnf: bnf((q) => (q.includes('"2253004227"') ? [PETIT_PRINCE] : [])), google: () => json({ totalItems: 0 }) });
  assert.equal((await lookupIsbn('9782253004226', { fetchImpl: old.fetchImpl })).book.source, 'bnf');
  assert.deepEqual(questions, ['bib.isbn adj "9782253004226"', 'bib.isbn adj "2253004227"']);
  assert.deepEqual(old.asked, ['ol', 'bnf', 'bnf']);
});

test('979-10 goes to the French library too, and its silence is not "no such book"', async () => {
  const isbn = '9791032305560';
  let question = '';
  const none = web({ ol: () => json({}, 404), bnf: (url) => ((question = new URL(url).searchParams.get('query')), xml(bnfAnswer([]))), google: () => json({ totalItems: 0 }) });
  assert.deepEqual(await lookupIsbn(isbn, { fetchImpl: none.fetchImpl }), { isbn, book: null, cached: false });
  assert.deepEqual(none.asked, ['ol', 'bnf', 'google'], 'a 979 number has no ten-digit form: one question');
  assert.equal(question, `bib.isbn adj "${isbn}"`);
  // The library refuses the connection (no `bnf` answer): nothing is remembered.
  const silent = web({ ol: () => json({}, 404), google: () => json({ totalItems: 0 }) });
  const r = await lookupIsbn('9782070360024', { fetchImpl: silent.fetchImpl });
  assert.equal(r.unsure, true);
  assert.equal(one("SELECT 1 FROM catalog_refs WHERE source='openlibrary' AND external_id='9782070360024'"), undefined);
});

// The Polish National Library answers in JSON with the MARC 21 record inside.
const bib = (isbnIssn, fields, more = {}) => ({ id: 1, deleted: false, isbnIssn, marc: { leader: '00000nam a2200000 i 4500', fields }, ...more });
const df = (tag, subs, ind1 = ' ', ind2 = ' ') => ({ [tag]: { ind1, ind2, subfields: subs.map(([c, v]) => ({ [c]: v })) } });
const WIEDZMIN = bib('9788375780635 9788375780710', [
  { '001': 'b000005382027' },
  { '008': '141114s2014    pl            000 f pol  ' },
  df('020', [['a', '9788375780635']]),
  df('100', [['a', 'Sapkowski, Andrzej'], ['d', '(1948- ).']], '1'),
  df('245', [['a', 'Ostatnie życzenie /'], ['c', 'Andrzej Sapkowski.']], '1', '0'),
  df('250', [['a', 'Wydanie I w tej edycji.']]),
  df('260', [['a', 'Warszawa :'], ['b', 'SuperNOWA,'], ['c', 'copyright 2014.']]),
  df('300', [['a', '330, [6] stron ;'], ['c', '20 cm.']]),
  df('490', [['a', 'Wiedźmin / Andrzej Sapkowski']], '1'),
]);
const TRANSLATION = bib('9786171204997 9788375780635', [
  df('020', [['a', '9786171204997']]),
  df('245', [['a', 'Ostannê bažannâ :'], ['b', 'roman /']], '1', '0'),
  df('260', [['a', 'Harkìv :'], ['b', 'Klub sìmejnogo dozvìllâ,'], ['c', '2020.']]),
]);

test('a Polish book comes from the Polish National Library: the record that names the number first', async () => {
  const codes = [];
  const w = web({
    ol: () => json({}, 404),
    bnpl: (url) => {
      const code = new URL(url).searchParams.get('isbnIssn');
      codes.push(code);
      // The translation names the original's number after its own.
      return json({ nextPage: '', bibs: code === '9788375780635' ? [TRANSLATION, WIEDZMIN] : [] });
    },
    google: () => json({ totalItems: 0 }),
  });
  const r = await lookupIsbn('9788375780635', { fetchImpl: w.fetchImpl });
  assert.deepEqual(r.book, {
    title: 'Ostatnie życzenie', authors: ['Andrzej Sapkowski'], publisher: 'SuperNOWA', year: 2014, pages: 330,
    edition: 'Wydanie I w tej edycji.', series: 'Wiedźmin', cover: null, url: null, source: 'bnpl',
  });
  assert.deepEqual(codes.sort(), ['8375780634', '9788375780635'], 'asked by both forms of the number');
  assert.deepEqual(w.asked, ['ol', 'bnpl', 'bnpl']);
  assert.equal(foundEdition(r.book, r.isbn).source, 'BN Polska');
});

test('a Polish book from before 2007 is found by its ten-digit number', async () => {
  const old = bib('838514935X', [
    df('020', [['a', '838514935X']]),
    df('100', [['a', 'Galster, Jan.']], '1'),
    df('245', [['a', 'Podstawy europejskiego prawa wspólnotowego :'], ['b', 'zarys wykładu /']], '1', '0'),
    df('260', [['a', 'Toruń :'], ['b', '"Comer",'], ['c', '1996']]),
    df('300', [['a', '356, [1] s. ;'], ['c', '24 cm.']]),
  ]);
  const w = web({ ol: () => json({}, 404), bnpl: (url) => json({ bibs: new URL(url).searchParams.get('isbnIssn') === '838514935X' ? [old] : [] }), google: () => json({ totalItems: 0 }) });
  const r = await lookupIsbn('83-85149-35-X', { fetchImpl: w.fetchImpl });
  assert.equal(r.isbn, '9788385149354');
  assert.deepEqual([r.book.title, r.book.authors, r.book.publisher, r.book.year, r.book.pages], ['Podstawy europejskiego prawa wspólnotowego: zarys wykładu', ['Jan Galster'], 'Comer', 1996, 356]);
  // One of the two questions fails: the library did not really answer, so nothing is concluded.
  const half = web({ ol: () => json({}, 404), bnpl: (url) => (new URL(url).searchParams.get('isbnIssn').length === 10 ? json({}, 503) : json({ bibs: [] })), google: () => json({ totalItems: 0 }) });
  assert.equal((await lookupIsbn('9788390278544', { fetchImpl: half.fetchImpl })).unsure, true);
});

test('the ten-digit form of an ISBN', () => {
  assert.equal(isbn10('9782070612758'), '2070612759');
  assert.equal(isbn10('9788385149354'), '838514935X');
  assert.equal(isbn10('9780306406157'), '0306406152');
  assert.equal(isbn10('9791032305560'), null);
});
