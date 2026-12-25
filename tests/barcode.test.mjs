// Barcodes of own collections (public/barcode.js, field type barcode, migration 25) and books by
// ISBN from Open Library (server/isbn.mjs). Open Library is never asked here: fetch is a stub.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { normalizeBarcode, formatBarcode } from '../public/barcode.js';
const dir = mkdtempSync(join(tmpdir(), 'rf-barcode-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { db, run, one } = await import('../server/db.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');
const { lookupIsbn, tidyEdition } = await import('../server/isbn.mjs');

const call = (key, u, b = {}, q = {}) => routes.get(key).fn({ u, b, q });
let ann;
before(() => {
  ann = Number(run("INSERT INTO users(handle,password,visible) VALUES('ann','x',1)").lastInsertRowid);
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('normalizeBarcode: EAN-13, EAN-8, UPC-A, GTIN-14 and ISBN with check digits', () => {
  assert.deepEqual(normalizeBarcode('5 901234 123457'), { code: '5901234123457', kind: 'ean13' });
  assert.deepEqual(normalizeBarcode('96385074'), { code: '96385074', kind: 'ean8' });
  assert.deepEqual(normalizeBarcode('036000291452'), { code: '036000291452', kind: 'upca' });
  assert.deepEqual(normalizeBarcode('00012345600012'), { code: '00012345600012', kind: 'gtin14' });
  assert.deepEqual(normalizeBarcode('978-0-14-032872-1'), { code: '9780140328721', kind: 'isbn' });
  assert.deepEqual(normalizeBarcode('ISBN 0-14-032872-X'.replace('X', '9')), null, 'a wrong ISBN-10 check digit');
  assert.deepEqual(normalizeBarcode('ISBN-10: 0140328726'), { code: '9780140328721', kind: 'isbn' }, 'ISBN-10 becomes ISBN-13');
  assert.deepEqual(normalizeBarcode('080442957X'), { code: '9780804429573', kind: 'isbn' }, 'X check digit');
  assert.equal(normalizeBarcode('5901234123458'), null, 'wrong check digit');
  assert.equal(normalizeBarcode('12345'), null);
  assert.equal(normalizeBarcode('abc'), null);
  assert.equal(normalizeBarcode(null), null);
  assert.equal(formatBarcode('9780140328721'), '978 0140 32872 1');
  assert.equal(formatBarcode('036000291452'), '0 36000 29145 2');
  assert.equal(formatBarcode('96385074'), '9638 5074');
});

test('migration 25 and the barcode field: stored as digits, a wrong code is refused', () => {
  const books = call('POST collections', ann, { name: 'Knihy', preset: 'books' });
  const fields = call('GET collection', ann, {}, { sp: books.id }).fields;
  assert.equal(fields.find((f) => f.key === 'isbn').type, 'barcode');
  const b = call('POST items', ann, { space: books.id, title: 'Fantastic Mr Fox', f_isbn: 'ISBN 0-14-032872-6' });
  assert.equal(b.fields.isbn, '9780140328721');
  assert.throws(() => call('POST items', ann, { id: b.id, f_isbn: '9780140328722' }), /invalid_barcode/);
  assert.equal(call('POST items', ann, { id: b.id, f_isbn: '' }).fields.isbn, undefined, 'empty clears it');
  const own = call('POST collections', ann, { name: 'Věci', preset: 'objects' });
  const f = call('POST collection/field', ann, { space: own.id, label: 'EAN', type: 'barcode' }).fields.at(-1);
  assert.equal(f.type, 'barcode');
  const it = call('POST items', ann, { space: own.id, title: 'Krabice', ['f_' + f.key]: '5901234123457' });
  assert.equal(it.fields[f.key], '5901234123457');
});

const edition = {
  key: '/books/OL7353617M', title: 'Fantastic Mr. Fox', subtitle: '', publishers: ['Puffin'], publish_date: 'October 1, 1988',
  number_of_pages: 96, covers: [8739161], authors: [{ key: '/authors/OL34184A' }, { key: '../evil' }],
};
function stub(routes) {
  const asked = [];
  const fetchImpl = async (url) => {
    asked.push(url);
    // Google Books answers "no such book" unless the test says otherwise.
    if (url.startsWith('https://www.googleapis.com/')) return { ok: true, status: 200, json: async () => routes.google ?? { totalItems: 0 } };
    const path = url.replace('https://openlibrary.org', '');
    const body = routes[path];
    if (body === undefined) return { ok: false, status: 404, json: async () => ({}) };
    if (typeof body === 'number') return { ok: false, status: body, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => body };
  };
  return { asked, fetchImpl };
}

test('ISBN lookup: Open Library edition and authors, kept 30 days, a miss for one day', async () => {
  const s = stub({ '/isbn/9780140328721.json': edition, '/authors/OL34184A.json': { name: 'Roald Dahl' } });
  const r = await lookupIsbn('0-14-032872-6', { fetchImpl: s.fetchImpl });
  assert.equal(r.isbn, '9780140328721');
  assert.deepEqual(r.book, {
    title: 'Fantastic Mr. Fox', authors: ['Roald Dahl'], publisher: 'Puffin', year: 1988, pages: 96, edition: null, series: null,
    cover: 'https://covers.openlibrary.org/b/id/8739161-M.jpg', url: 'https://openlibrary.org/books/OL7353617M',
  });
  assert.deepEqual(s.asked, ['https://openlibrary.org/isbn/9780140328721.json', 'https://openlibrary.org/authors/OL34184A.json'], 'an odd author key is not asked');
  const again = await lookupIsbn('9780140328721', { fetchImpl: s.fetchImpl });
  assert.equal(again.cached, true);
  assert.equal(s.asked.length, 2, 'the second time comes from catalog_refs');
  const later = new Date(Date.now() + 31 * 864e5);
  const down = stub({ '/isbn/9780140328721.json': 503 });
  const stale = await lookupIsbn('9780140328721', { fetchImpl: down.fetchImpl, now: later });
  assert.equal(stale.stale, true, 'an old answer is better than none while Open Library is down');
  assert.equal(stale.book.title, 'Fantastic Mr. Fox');

  const miss = stub({});
  assert.deepEqual(await lookupIsbn('9780804429573', { fetchImpl: miss.fetchImpl }), { isbn: '9780804429573', book: null, cached: false });
  assert.equal((await lookupIsbn('9780804429573', { fetchImpl: miss.fetchImpl })).cached, true);
  assert.equal(miss.asked.length, 2, 'Open Library then Google Books fallback');
  await lookupIsbn('9780804429573', { fetchImpl: miss.fetchImpl, now: new Date(Date.now() + 2 * 864e5) });
  assert.equal(miss.asked.length, 4, 'a miss is asked again after a day');
  assert.ok(one("SELECT 1 FROM catalog_refs WHERE source='openlibrary' AND external_id='9780804429573'"));

  await assert.rejects(lookupIsbn('5901234123457', { fetchImpl: miss.fetchImpl }), /invalid_isbn/, 'an EAN that is not a book');
  const down500 = async () => ({ ok: false, status: 500, json: async () => ({}) });
  await assert.rejects(lookupIsbn('9781234567897', { fetchImpl: down500 }), /isbn_lookup_failed/, 'nobody answered');
  assert.ok(routes.get('GET lookup/isbn'), 'route registered');
});

test('tidyEdition keeps only safe, short values', () => {
  const b = tidyEdition({ title: ' X '.repeat(200), key: 'javascript:alert(1)', covers: [-1, 'a'], publish_date: 'n.d.', number_of_pages: '96' }, ['A', '', null]);
  assert.equal(b.title.length, 200);
  assert.equal(b.url, null);
  assert.equal(b.cover, null);
  assert.equal(b.year, null);
  assert.equal(b.pages, null);
  assert.deepEqual(b.authors, ['A']);
});
