// A book recognised from a photo (server/item-scan.mjs): the model only reads the cover, the facts
// come from the catalogues. An ISBN read on the device costs no AI at all.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'rf-book-scan-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
process.env.RARITYFOLIO_BOOKS_NKP = join(dir, 'no-nkp.sqlite');
process.env.RARITYFOLIO_GOOGLE_BOOKS = 'off';
process.env.OLLAMA_API_KEY = 'test-ollama';

const { db, run } = await import('../server/db.mjs');
const { routes } = await import('../server/v2/index.mjs').then(() => import('../server/v2/routes.mjs'));
const { scanItem } = await import('../server/item-scan.mjs');

const call = (key, u, b = {}, q = {}) => routes.get(key).fn({ u, b, q });
const jpeg = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2000)]).toString('base64');
const json = (o, status = 200) => new Response(JSON.stringify(o), { status });

let ann, books;
before(() => {
  ann = Number(run("INSERT INTO users(handle,password,visible) VALUES('ann','x',1)").lastInsertRowid);
  run('INSERT INTO ai_consent(user_id) VALUES(?)', ann);
  books = call('POST collections', ann, { name: 'Knihy', preset: 'books' }).id;
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

/** The outside world: what the model says it read, Open Library's search and its editions by ISBN. */
function web({ read = null, works = [], editions = {} } = {}) {
  const seen = { ai: 0, search: [], isbn: [], prompts: [] };
  const fetchImpl = async (url, init) => {
    const u = String(url);
    if (u.includes('/api/chat')) {
      seen.ai++;
      seen.prompts.push(JSON.parse(init.body).messages);
      return json({ message: { content: JSON.stringify(read) }, prompt_eval_count: 2100, eval_count: 90 });
    }
    if (u.includes('openlibrary.org/search.json')) {
      seen.search.push(new URL(u).searchParams.get('q'));
      return json({ docs: works });
    }
    const m = u.match(/openlibrary\.org\/isbn\/(\d+)\.json/);
    if (m) {
      seen.isbn.push(m[1]);
      return editions[m[1]] ? json(editions[m[1]]) : json({}, 404);
    }
    if (u.includes('openlibrary.org/authors/')) return json({ name: 'J. R. R. Tolkien' });
    throw new Error('unexpected request ' + u);
  };
  return { seen, fetchImpl };
}
const hobbit = { key: '/works/OL27482W', title: 'The Hobbit', author_name: ['J.R.R. Tolkien'], first_publish_year: 1937, edition_count: 500, cover_i: 14627509 };

test('an ISBN printed on the photo and read on the device finds the book without AI', async () => {
  const { seen, fetchImpl } = web({
    editions: { 9780261103344: { title: 'The Hobbit', publishers: ['HarperCollins'], publish_date: '1995', authors: [{ key: '/authors/OL26320A' }], covers: [8406786] } },
  });
  const r = await scanItem(ann, { space: books, image: jpeg, ocrText: 'HarperCollins\nISBN 978-0-261-10334-4\n£8.99', lang: 'en' }, { fetchImpl });
  assert.equal(seen.ai, 0);
  assert.equal(r.via, 'openlibrary');
  assert.equal(r.form.title, 'The Hobbit');
  assert.equal(r.form.f_isbn, '9780261103344');
  // The catalogue's book comes along as a found item, with its cover by link.
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].sure, true);
  assert.equal(r.items[0].ref, 'isbn:9780261103344');
  assert.match(r.items[0].image, /^https:\/\/covers\.openlibrary\.org\//);
});

test('a cover without an ISBN: the model reads title and author, the catalogue offers the work', async () => {
  const { seen, fetchImpl } = web({
    read: { is_book: true, title: 'The Hobbit', subtitle: 'or There and Back Again', authors: ['J. R. R. Tolkien'], isbn: null, publisher: 'HarperCollins', year: null, series: null, edition: null },
    works: [
      hobbit,
      { key: '/works/OL999W', title: 'The Hobbit Companion', author_name: ['David Day'], first_publish_year: 1997 },
      { key: '/works/OL998W', title: 'The Hobbit', author_name: ['Someone Else'] },
      // A box set by the same author begins the same way: left out while the very title is there.
      { key: '/works/OL997W', title: 'The Hobbit & The Lord of the Rings', author_name: ['J.R.R. Tolkien'] },
    ],
  });
  const r = await scanItem(ann, { space: books, image: jpeg, lang: 'en' }, { fetchImpl });
  assert.equal(seen.ai, 1);
  // The short book question, not the general one with the collection's fields.
  assert.match(seen.prompts[0][0].content, /book covers/);
  assert.doesNotMatch(seen.prompts[0][1].content, /Collection fields/);
  assert.deepEqual(seen.search, ['The Hobbit J. R. R. Tolkien']);
  assert.equal(r.via, 'ai');
  assert.equal(r.status, 'read');
  assert.equal(r.form.title, 'The Hobbit: or There and Back Again');
  assert.equal(r.form.f_author, 'J. R. R. Tolkien');
  assert.equal(r.form.f_publisher, 'HarperCollins');
  assert.equal(r.form.f_isbn, undefined);
  // Only the work with this title and this author; nothing is taken for sure.
  assert.deepEqual(r.items.map((x) => x.ref), ['ol:/works/OL27482W']);
  assert.equal(r.items[0].sure, undefined);
  assert.equal(r.items[0].source, 'Open Library');
});

test('an ISBN the model read is checked and looked up; a wrong one is dropped', async () => {
  const good = web({
    read: { is_book: true, title: 'Hobit', authors: ['J. R. R. Tolkien'], isbn: '978-0-261-10334-4' },
    editions: { 9780261103344: { title: 'The Hobbit', publishers: ['HarperCollins'], publish_date: '1995' } },
  });
  const a = await scanItem(ann, { space: books, image: jpeg, lang: 'cs', forceAi: true }, { fetchImpl: good.fetchImpl });
  assert.equal(good.seen.ai, 1);
  assert.equal(a.form.f_isbn, '9780261103344');
  assert.equal(a.items[0].sure, true);
  assert.equal(a.items[0].title, 'The Hobbit');
  assert.equal(a.items[0].fill.f_isbn, '9780261103344');
  assert.deepEqual(good.seen.search, []);

  // A number that fails its check digit was misread or made up: it is neither kept nor asked for.
  const bad = web({ read: { is_book: true, title: 'Zcela neznámá kniha', authors: [], isbn: '978-0-261-10334-9' }, works: [] });
  const b = await scanItem(ann, { space: books, image: jpeg, lang: 'cs' }, { fetchImpl: bad.fetchImpl });
  assert.equal(b.form.f_isbn, undefined);
  assert.deepEqual(bad.seen.isbn, []);
  assert.deepEqual(b.items, []);
  assert.equal(b.form.title, 'Zcela neznámá kniha');
});

test('a translated edition is not offered under the original title, and no book means nothing read', async () => {
  const cz = web({
    read: { is_book: true, title: 'Malý princ', authors: ['Antoine de Saint-Exupéry'], isbn: null },
    works: [{ key: '/works/OL10263W', title: 'Le Petit Prince', author_name: ['Antoine de Saint-Exupéry'], first_publish_year: 1943 }],
  });
  const r = await scanItem(ann, { space: books, image: jpeg, lang: 'cs' }, { fetchImpl: cz.fetchImpl });
  assert.equal(r.form.title, 'Malý princ');
  assert.deepEqual(r.items, []);

  // The catalogue lists the work with its subtitle only: still the same book.
  const sub = web({
    read: { is_book: true, title: 'Sapiens', authors: ['Yuval Noah Harari'], isbn: null },
    works: [{ key: '/works/OL17075811W', title: 'Sapiens', subtitle: 'A Brief History of Humankind', author_name: ['Yuval Noah Harari'], first_publish_year: 2011 }],
  });
  const s = await scanItem(ann, { space: books, image: jpeg, lang: 'en' }, { fetchImpl: sub.fetchImpl });
  assert.deepEqual(s.items.map((x) => x.title), ['Sapiens: A Brief History of Humankind']);

  const none = web({ read: { is_book: false, title: null, authors: [], isbn: null } });
  const n = await scanItem(ann, { space: books, image: jpeg, lang: 'cs' }, { fetchImpl: none.fetchImpl });
  assert.equal(n.status, 'empty');
  assert.deepEqual(none.seen.search, []);
});

test('capitals printed on a cover are written as ordinary words; what was read in mixed case stays', async () => {
  const shout = web({
    read: { is_book: true, title: 'NADJA', subtitle: 'ROMAN. NOUVELLE ÉDITION', authors: ['ANDRÉ BRETON', "FLANN O'BRIEN", 'JEAN-PAUL SARTRE', 'J. R. R. TOLKIEN'], isbn: null, publisher: 'PENGUIN BOOKS', year: null, series: 'DAW', edition: null },
    works: [{ key: '/works/OL1W', title: 'Nadja', author_name: ['André Breton'], first_publish_year: 1928 }],
  });
  const r = await scanItem(ann, { space: books, image: jpeg, lang: 'en' }, { fetchImpl: shout.fetchImpl });
  assert.equal(r.form.title, 'Nadja: Roman. Nouvelle édition');
  assert.equal(r.form.f_author, "André Breton, Flann O'Brien, Jean-Paul Sartre, J. R. R. Tolkien");
  assert.equal(r.form.f_publisher, 'Penguin Books');
  assert.equal(r.form.f_series, 'DAW', 'an acronym is left alone');
  assert.equal(r.summary, "Nadja: Roman. Nouvelle édition · André Breton, Flann O'Brien, Jean-Paul Sartre, J. R. R. Tolkien");
  assert.deepEqual(r.items.map((x) => x.title), ['Nadja'], 'the catalogue is still asked and matched');
  // The model is told so too, and to keep a publisher's line out of the series.
  const asked = shout.seen.prompts[0].map((m) => m.content).join('\n');
  assert.match(asked, /ordinary capitalisation/);
  assert.match(asked, /not the publisher's imprint/);

  const mixed = web({ read: { is_book: true, title: 'Dragonflight', subtitle: null, authors: ['Anne McCaffrey'], isbn: null, publisher: 'HarperCollins', year: null, series: null, edition: null } });
  const m = await scanItem(ann, { space: books, image: jpeg, lang: 'en' }, { fetchImpl: mixed.fetchImpl });
  assert.equal(m.form.title, 'Dragonflight');
  assert.equal(m.form.f_author, 'Anne McCaffrey');
  assert.equal(m.form.f_publisher, 'HarperCollins');
});

test('the AI can be on for own collections alone: cards, coins and photo import stay off', async () => {
  const { aiEnabled } = await import('../server/scan-ai.mjs');
  const { visionEnabled } = await import('../server/vision-ai.mjs');
  const was = process.env.RARITYFOLIO_SCAN_AI;
  try {
    delete process.env.RARITYFOLIO_SCAN_AI;
    assert.deepEqual([aiEnabled(), visionEnabled()], [true, true]);
    process.env.RARITYFOLIO_SCAN_AI = 'items';
    assert.deepEqual([aiEnabled(), visionEnabled()], [false, true]);
    assert.equal(call('GET items/scan', ann).provider, 'ollama');
    process.env.RARITYFOLIO_SCAN_AI = 'off';
    assert.deepEqual([aiEnabled(), visionEnabled()], [false, false]);
  } finally {
    if (was === undefined) delete process.env.RARITYFOLIO_SCAN_AI;
    else process.env.RARITYFOLIO_SCAN_AI = was;
  }
});
