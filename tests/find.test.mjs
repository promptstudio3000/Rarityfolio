// One search by name for own collections (server/find.mjs): every collection answers in the same
// shape, our own catalogues answer while typing, somebody else's service only when asked.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'rf-find-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { db, run } = await import('../server/db.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');
const { PRESETS, FIND, findOf } = await import('../server/collection-presets.mjs');
const { findItems, findByCode, saveFound, foundCoin, foundBook, foundRecord, foundGame, foundTaxon, foundEdition, foundProduct } = await import('../server/find.mjs');
const { foundSet, searchLegoSets } = await import('../server/lego-catalogue.mjs');
const { tidyWork, searchBooks } = await import('../server/isbn.mjs');
const { recordQuery, searchRecords, pace } = await import('../server/music.mjs');
const { tidyInatTaxon } = await import('../server/nature.mjs');
const { resetLookupLimit } = await import('../server/lookup-quota.mjs');

const call = (key, u, b = {}, q = {}) => routes.get(key).fn({ u, b, q });
const answer = (body, ok = true, status = 200) => ({ ok, status, headers: { get: () => null }, json: async () => body });
const SHAPE = ['kind', 'ref', 'title', 'sub', 'image', 'source', 'url'];
const shaped = (it) => {
  for (const k of SHAPE) assert.ok(k in it, it.kind + ' has ' + k);
  assert.equal(typeof it.title, 'string');
  assert.ok(it.title, 'a hit has a title');
  assert.ok(Array.isArray(it.sub));
  for (const x of it.sub) assert.ok(typeof x === 'string' || typeof x === 'number' || (x && typeof x === 'object'), 'a fact is text, a number or a unit');
  // A hit either is a catalogue coin or says what the form takes.
  assert.ok(it.coin || (it.set && it.fill), it.kind + ' says what the form takes');
};

let ann, bob, sp;
before(() => {
  pace.gap = 0;
  pace.backoff = 0;
  ann = Number(run("INSERT INTO users(handle,password,visible) VALUES('ann','x',1)").lastInsertRowid);
  bob = Number(run("INSERT INTO users(handle,password,visible) VALUES('bob','x',1)").lastInsertRowid);
  sp = {};
  for (const preset of ['coins', 'lego', 'books', 'music', 'games', 'plants', 'pins', 'blank'])
    sp[preset] = call('POST collections', ann, { name: preset, preset, lang: 'en' }).id;
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('every searchable collection is a template, and the collection says how it is searched', () => {
  for (const [preset, f] of Object.entries(FIND)) {
    assert.ok(PRESETS[preset], preset + ' is a template');
    assert.ok(['live', 'ask'].includes(f.mode));
    if (f.mode === 'ask') assert.ok(f.ask, preset + ' names the service it asks');
  }
  assert.deepEqual(call('GET collection', ann, {}, { sp: sp.lego }).find, { mode: 'live', ask: null });
  assert.equal(call('GET collection', ann, {}, { sp: sp.books }).find.mode, 'ask');
  assert.equal(call('GET collection', ann, {}, { sp: sp.coins }).find.mode, 'live');
  assert.equal(call('GET collection', ann, {}, { sp: sp.pins }).find, null);
  assert.equal(call('GET collection', ann, {}, { sp: sp.blank }).find, null);
  assert.equal(findOf({ kind: 'coins', preset: null }).mode, 'live');
});

test('our own catalogues answer while typing, in one shape', async () => {
  const lego = await call('GET items/find', ann, {}, { sp: sp.lego, q: 'london bus' });
  assert.equal(lego.mode, 'live');
  assert.ok(lego.total >= 1);
  assert.equal(lego.ask, null);
  lego.items.forEach(shaped);
  const bus = lego.items.find((x) => x.ref === 'lego:10258-1');
  assert.ok(bus, 'the London Bus is among the hits');
  assert.equal(bus.title, '10258 · London Bus');
  assert.equal(bus.source, 'Rebrickable');
  assert.deepEqual(bus.set, { title: 'London Bus' });
  assert.equal(bus.fill.f_set_number, '10258');
  assert.equal(bus.fill.f_pieces, 1686);
  assert.ok(bus.sub.some((x) => x?.unit === 'pcs' && x.n === 1686), 'the piece count waits for its word');
  assert.match(bus.image, /^https:\/\/cdn\.rebrickable\.com\//);

  const coins = await call('GET items/find', ann, {}, { sp: sp.coins, q: '2 euro 2024', lang: 'en' });
  assert.equal(coins.mode, 'live');
  assert.ok(coins.total >= 1);
  coins.items.forEach(shaped);
  assert.ok(coins.items.every((x) => x.kind === 'coin' && x.coin.ref === x.ref));
  // A collection is searched in its own catalogue only.
  assert.ok(lego.items.every((x) => x.kind === 'lego'));
  assert.equal((await call('GET items/find', ann, {}, { sp: sp.coins, q: 'london bus 10258' })).items.filter((x) => x.kind !== 'coin').length, 0);
});

test('a short query, a collection without a catalogue and a stranger get nothing', async () => {
  assert.deepEqual((await call('GET items/find', ann, {}, { sp: sp.lego, q: 'l' })).items, []);
  const pins = await call('GET items/find', ann, {}, { sp: sp.pins, q: 'prague 1968' });
  assert.deepEqual([pins.mode, pins.items, pins.ask], [null, [], null]);
  await assert.rejects(async () => call('GET items/find', bob, {}, { sp: sp.lego, q: 'london bus' }), /collection_not_found/);
});

test('somebody else\'s service is asked only on a confirmed search', async () => {
  let calls = 0;
  const fetchImpl = async (url) => {
    calls++;
    assert.match(String(url), /^https:\/\/openlibrary\.org\/search\.json\?/);
    assert.match(String(url), /q=The\+Hobbit&limit=8&fields=key/);
    return answer({
      numFound: 2,
      docs: [
        { key: '/works/OL27482W', title: 'The Hobbit', author_name: ['J.R.R. Tolkien'], first_publish_year: 1937, edition_count: 500, cover_i: 14627509 },
        { key: '/works/OL1W', title: 'There and Back', subtitle: 'A Guide', author_name: ['A', 'B', 'C', 'D'], cover_i: -1 },
        { key: '/authors/OL1A', title: 'Not a work' },
      ],
    });
  };
  const typed = await findItems(ann, { sp: sp.books, q: 'The  Hobbit' }, { fetchImpl });
  assert.deepEqual([typed.mode, typed.items, typed.ask, typed.asked, calls], ['ask', [], 'Open Library', false, 0]);
  resetLookupLimit();
  const asked = await findItems(ann, { sp: sp.books, q: 'The  Hobbit', ask: true }, { fetchImpl });
  assert.equal(calls, 1);
  assert.equal(asked.asked, true);
  assert.equal(asked.ask, null);
  assert.equal(asked.items.length, 2);
  asked.items.forEach(shaped);
  const [hobbit, guide] = asked.items;
  assert.deepEqual(hobbit, {
    kind: 'book',
    ref: 'ol:/works/OL27482W',
    title: 'The Hobbit',
    sub: ['J.R.R. Tolkien', 1937],
    image: 'https://covers.openlibrary.org/b/id/14627509-M.jpg',
    source: 'Open Library',
    url: 'https://openlibrary.org/works/OL27482W',
    set: { title: 'The Hobbit' },
    // The first edition's year is not the collector's edition: the form does not take it.
    fill: { f_author: 'J.R.R. Tolkien' },
  });
  assert.equal(guide.title, 'There and Back: A Guide');
  assert.equal(guide.image, null);
  assert.equal(guide.fill.f_author, 'A, B, C');
  // The same words again come from the cache.
  await findItems(ann, { sp: sp.books, q: 'the hobbit', ask: true }, { fetchImpl });
  assert.equal(calls, 1);
  assert.equal(tidyWork({ key: '/works/OL1W' }), null);
});

test('a confirmed search counts against the lookup limit, typing in our catalogues does not', async () => {
  resetLookupLimit();
  const fetchImpl = async () => answer({ docs: [] });
  for (let i = 0; i < 60; i++) await findItems(ann, { sp: sp.lego, q: 'london bus' });
  for (let i = 0; i < 60; i++) await findItems(ann, { sp: sp.books, q: 'typed ' + i }, { fetchImpl });
  for (let i = 0; i < 40; i++) await findItems(ann, { sp: sp.books, q: 'asked ' + i, ask: true }, { fetchImpl });
  await assert.rejects(findItems(ann, { sp: sp.books, q: 'one too many', ask: true }, { fetchImpl }), /try_later/);
  resetLookupLimit();
});

test('a service that does not answer is an error, not an empty catalogue', async () => {
  resetLookupLimit();
  await assert.rejects(findItems(ann, { sp: sp.books, q: 'never asked before', ask: true }, { fetchImpl: async () => answer(null, false, 503) }), /isbn_lookup_failed/);
  await assert.rejects(searchBooks('x'), /query_too_short/);
  // Species and games ask two services each: when neither answers, nothing is remembered as
  // "no such thing", so the same search works again once they are back.
  const down = async () => answer(null, false, 503);
  await assert.rejects(findItems(ann, { sp: sp.plants, q: 'english oak', ask: true, lang: 'en' }, { fetchImpl: down }), /catalog_lookup_failed/);
  await assert.rejects(findItems(ann, { sp: sp.games, q: 'metal gear solid', ask: true }, { fetchImpl: down }), /catalog_lookup_failed/);
  const up = async () => answer({ results: [{ id: 56133, name: 'Quercus robur', rank: 'species', preferred_common_name: 'English oak' }] });
  const oak = await findItems(ann, { sp: sp.plants, q: 'english oak', ask: true, lang: 'en' }, { fetchImpl: up });
  assert.equal(oak.items[0].title, 'English oak');
  assert.deepEqual(oak.items[0].sub, ['Quercus robur']);
  // A service that answers "nothing" is believed: the list is empty and it is not asked again.
  let asked = 0;
  const none = async () => (asked++, answer({ results: [] }));
  assert.deepEqual((await findItems(ann, { sp: sp.plants, q: 'zzqq nothing', ask: true, lang: 'en' }, { fetchImpl: none })).items, []);
  const before = asked;
  assert.deepEqual((await findItems(ann, { sp: sp.plants, q: 'zzqq nothing', ask: true, lang: 'en' }, { fetchImpl: none })).items, []);
  assert.equal(asked, before);
});

test('records are found by name, artist or catalogue number', async () => {
  assert.equal(recordQuery('Pink Floyd'), '(release:Pink OR artist:Pink OR catno:Pink) AND (release:Floyd OR artist:Floyd OR catno:Floyd)');
  // Nothing of the query language survives: quotes, colons and brackets only split words.
  assert.equal(recordQuery('a:"b" (c)'), ['a', 'b', 'c'].map((w) => `(release:${w} OR artist:${w} OR catno:${w})`).join(' AND '));
  assert.equal(recordQuery(' - '), '');
  let url = '';
  const fetchImpl = async (u) => {
    url = String(u);
    return answer({
      releases: [
        {
          id: 'b84ee12a-09ef-421b-82de-0441a926375b',
          title: 'The Dark Side of the Moon',
          'artist-credit': [{ name: 'Pink Floyd' }],
          date: '1973-03-24',
          country: 'GB',
          'label-info': [{ 'catalog-number': 'SHVL 804', label: { name: 'Harvest' } }],
          media: [{ format: '12" Vinyl' }],
        },
        { id: 'x', title: '' },
      ],
    });
  };
  resetLookupLimit();
  const r = await findItems(ann, { sp: sp.music, q: 'pink floyd dark side', ask: true }, { fetchImpl });
  assert.match(url, /^https:\/\/musicbrainz\.org\/ws\/2\/release\/\?fmt=json&limit=10&query=/);
  assert.equal(r.items.length, 1);
  shaped(r.items[0]);
  assert.deepEqual(r.items[0], {
    kind: 'record',
    ref: 'https://musicbrainz.org/release/b84ee12a-09ef-421b-82de-0441a926375b',
    title: 'Pink Floyd – The Dark Side of the Moon',
    sub: ['12" Vinyl', 'Harvest', 'SHVL 804', { country: 'GB' }, 1973],
    image: 'https://coverartarchive.org/release/b84ee12a-09ef-421b-82de-0441a926375b/front-250',
    source: 'MusicBrainz',
    url: 'https://musicbrainz.org/release/b84ee12a-09ef-421b-82de-0441a926375b',
    set: { title: 'Pink Floyd – The Dark Side of the Moon' },
    fill: { year_from: 1973, f_artist: 'Pink Floyd', f_album: 'The Dark Side of the Moon', f_format: 'LP 12"', f_label: 'Harvest', f_catno: 'SHVL 804', f_pressing: 'GB 1973' },
  });
  await assert.rejects(searchRecords('never asked', { fetchImpl: async () => answer(null, false, 503) }), /music_lookup_failed/);
});

test('games and species keep their sources and say what the form takes', () => {
  const igdb = foundGame({ title: 'Metal Gear Solid', year: 1998, platform: 'PlayStation', cover: 'https://images.igdb.com/c.jpg', url: 'https://www.igdb.com/games/mgs', source: 'igdb' });
  shaped(igdb);
  assert.deepEqual([igdb.source, igdb.fill.f_platform, igdb.fill.year_from], ['IGDB', 'PlayStation', 1998]);
  // Wikidata only has a description where IGDB has platforms: it is shown, not put into the form.
  const wd = foundGame({ title: 'Metal Gear Solid', year: 1998, platform: '1998 video game', cover: null, url: 'https://www.wikidata.org/wiki/Q6582527', source: 'wikidata' });
  assert.deepEqual([wd.source, wd.fill.f_platform, wd.sub], ['Wikidata', null, [1998, '1998 video game']]);

  const open = tidyInatTaxon({ id: 56133, name: 'Quercus robur', preferred_common_name: 'English Oak', default_photo: { square_url: 'https://inaturalist-open-data.s3.amazonaws.com/photos/1/square.jpg', license_code: 'cc-by', attribution: '(c) Jane, some rights reserved (CC BY)' } });
  const oak = foundTaxon(open);
  shaped(oak);
  assert.deepEqual([oak.title, oak.sub, oak.source], ['English Oak', ['Quercus robur'], 'iNaturalist']);
  assert.deepEqual(oak.set, { title: 'English Oak', f_latin: 'Quercus robur' });
  assert.equal(oak.image, 'https://inaturalist-open-data.s3.amazonaws.com/photos/1/square.jpg');
  assert.equal(oak.credit, '(c) Jane, some rights reserved (CC BY)');
  // A photo nobody may reuse, or one whose licence is unknown (an older cached answer), is not shown.
  for (const license_code of ['cc-by-nc', null, undefined]) {
    const closed = foundTaxon(tidyInatTaxon({ id: 1, name: 'Boletus edulis', default_photo: { square_url: 'https://static.inaturalist.org/photos/2/square.jpg', license_code } }));
    assert.deepEqual([closed.image, closed.credit, closed.title, closed.sub], [null, null, 'Boletus edulis', []]);
  }
  assert.equal(foundTaxon({ id: 'gbif:5', latin: 'Erithacus rubecula', family: 'Muscicapidae', source: 'gbif', url: 'https://www.gbif.org/species/5' }).source, 'GBIF');
});

test('a coin keeps its catalogue link, a set its number, a book and a record their page', () => {
  const coin = foundCoin({ ref: 'ecb:2024-LT-1', title: '2 € Lithuania 2024', name: 'Straw gardens', country: 'Lithuania', year: 2024, mintage: 500000 });
  shaped(coin);
  assert.deepEqual([coin.source, coin.sub], ['ECB', ['Straw gardens', { n: 500000, unit: 'mintage' }]]);
  const numista = foundCoin({ ref: 'numista:42', title: '1 Dollar', name: '1 Dollar', country: 'Canada', year: null, years: [1987, 2011], numista: 42, numista_url: 'https://en.numista.com/catalogue/pieces42.html', kind: 'numista' });
  assert.deepEqual([numista.source, numista.url, numista.sub], ['Numista', 'https://en.numista.com/catalogue/pieces42.html', ['Canada', '1987–2011', 'N# 42']]);
  const set = foundSet(searchLegoSets({ q: '10258' }).sets[0]);
  shaped(set);
  assert.equal(set.url, 'https://rebrickable.com/sets/10258-1/');
  shaped(foundBook({ key: '/works/OL1W', title: 'T', authors: [], year: null, cover: null, url: 'https://openlibrary.org/works/OL1W' }));
  shaped(foundRecord({ title: 'T', artist: null, url: null, cover: null }));
});

test('the LEGO tools answer in the same shape as the search', async () => {
  const box = await call('POST lookup/lego/box', ann, { numbers: ['10258'], words: ['London', 'Bus'], pieces: 1686 });
  assert.equal(box.items.length, box.sets.length);
  assert.equal(box.items[0].ref, 'lego:10258-1');
  assert.equal(box.items[0].sure, true);
  shaped(box.items[0]);
  const byNumber = await call('GET lookup/lego', ann, {}, { set: '10258' });
  assert.equal(byNumber.item.title, '10258 · London Bus');
  assert.equal((await call('GET lookup/lego', ann, {}, { set: '9999999' })).item, null);
  const code = await call('GET lookup/lego/barcode', ann, {}, { code: '5702016111361' }).catch((e) => e);
  // No table of codes ships with the app: an unknown code has no set and no item.
  if (!(code instanceof Error)) assert.equal(code.item, code.set ? code.item : null);
});

// ---- The capture screen: a code read by the camera, and "Přidat" on the card of what it found ----
test('a code read by the camera answers in the shape of the search, inside the collection', async () => {
  resetLookupLimit();
  // LEGO: nobody maps a box code to a set, so the pair is one a member taught us.
  const ean = '5702016111309';
  call('POST lookup/lego/barcode', ann, { code: ean, set: '10258-1' });
  const lego = await findByCode(ann, { sp: sp.lego, code: ean }, { fetchImpl: async () => answer(null, false, 404) });
  assert.equal(lego.code, ean);
  assert.equal(lego.items[0].ref, 'lego:10258-1');
  shaped(lego.items[0]);
  // The code goes into the collection's own code field with the rest of the set.
  const codeField = call('GET collection', ann, {}, { sp: sp.lego }).fields.find((f) => f.type === 'barcode');
  assert.equal(lego.items[0].fill['f_' + codeField.key], ean);
  // A code nobody knows is an empty answer, not an error; an ISBN is no LEGO box.
  assert.deepEqual((await findByCode(ann, { sp: sp.lego, code: '4006381333931' }, { fetchImpl: async () => answer(null, false, 404) })).items, []);
  assert.deepEqual((await findByCode(ann, { sp: sp.lego, code: '9780261102217' })).items, []);

  // A book by its ISBN: one edition, with the publisher the name search does not have.
  const openLibrary = async (u) => {
    const url = String(u);
    if (/\/isbn\/9780261102217\.json$/.test(url))
      return answer({ key: '/books/OL1M', title: 'The Hobbit', publishers: ['HarperCollins'], publish_date: '1996', number_of_pages: 310, covers: [77], authors: [{ key: '/authors/OL26320A' }] });
    if (/\/authors\/OL26320A\.json$/.test(url)) return answer({ name: 'J.R.R. Tolkien' });
    return answer(null, false, 404);
  };
  const book = (await findByCode(ann, { sp: sp.books, code: '978-0-261-10221-7' }, { fetchImpl: openLibrary })).items[0];
  shaped(book);
  assert.equal(book.title, 'The Hobbit');
  assert.deepEqual(book.sub, ['J.R.R. Tolkien', 'HarperCollins', 1996]);
  assert.equal(book.source, 'Open Library');
  assert.equal(book.fill.f_publisher, 'HarperCollins');

  // A collection that keeps no code asks nobody, and a coin collection never does.
  let asked = 0;
  const count = async () => (asked++, answer(null, false, 404));
  assert.deepEqual((await findByCode(ann, { sp: sp.pins, code: ean }, { fetchImpl: count })).items, []);
  assert.deepEqual((await findByCode(ann, { sp: sp.coins, code: ean }, { fetchImpl: count })).items, []);
  assert.equal(asked, 0);
  await assert.rejects(findByCode(ann, { sp: sp.lego, code: 'not a code' }), /invalid_barcode/);
  await assert.rejects(findByCode(bob, { sp: sp.lego, code: ean }), /collection_not_found/);
  // The route takes ?code= next to ?q=.
  assert.equal((await call('GET items/find', ann, {}, { sp: sp.lego, code: ean })).items[0].ref, 'lego:10258-1');
});

test('a product and an edition keep their source and say what the form takes', () => {
  const p = foundProduct({ title: 'Lagavulin 16', brand: 'Lagavulin', volume: 700, abv: 43, country: 'United Kingdom', image: null, source: 'openfoodfacts', url: 'https://world.openfoodfacts.org/product/5000281005408' }, '5000281005408');
  shaped(p);
  assert.deepEqual(p.sub, ['Lagavulin', '700 ml', '43 %']);
  assert.equal(p.source, 'Open Food Facts');
  assert.equal(p.fill.f_volume, 700);
  const b = foundEdition({ title: 'Saturnin', authors: ['Zdeněk Jirotka'], publisher: null, year: 1942, source: 'googlebooks' }, '9788020406958');
  assert.equal(b.source, 'Google Books');
  assert.deepEqual(b.sub, ['Zdeněk Jirotka', 1942]);
  assert.equal(foundRecord({ artist: 'Pink Floyd', title: 'Animals', source: 'discogs' }).source, 'Discogs');
});

test('"Přidat" on the card saves the found item as the catalogue has it', () => {
  const set = foundSet(searchLegoSets({ q: '10258', limit: 1 }).sets[0]);
  const op = 'capture-op-0001';
  const it = call('POST items/found', ann, { space: sp.lego, op, item: { ...set, fill: { ...set.fill, f_build: 'Sealed', f_nonsense: 'x', f_pieces: 'many' } } });
  // The item is named as the form would name it: the set's name, its number in its own field.
  assert.equal(it.title, 'London Bus');
  assert.equal(it.fields.set_number, '10258');
  assert.equal(it.fields.build, 'Sealed');
  // A value that does not fit its field is left out; a field the collection does not have is ignored.
  assert.equal(it.fields.pieces, undefined);
  assert.equal(it.fields.nonsense, undefined);
  assert.equal(it.year_from, 2017);
  // Picked by the collector on the card: nothing is "suggested".
  assert.deepEqual(it.suggested || [], []);
  // The same tap again returns the same item.
  assert.equal(call('POST items/found', ann, { space: sp.lego, op, item: set }).id, it.id);
  // A choice in the template's other language lands on the collection's own wording.
  const cs = call('POST collections', ann, { name: 'lego cs', preset: 'lego', lang: 'cs' }).id;
  assert.equal(call('POST items/found', ann, { space: cs, op: 'capture-op-0002', item: { ...set, fill: { f_build: 'Sealed' } } }).fields.build, 'zapečetěno');
  assert.throws(() => call('POST items/found', ann, { space: sp.lego, item: { set: {}, fill: {} } }), /title_required/);
  // A coin is added with its catalogue link, as the form's own pick would save it.
  const coin = foundCoin({ ref: 'ecb:2024-LT-1', title: '2 € Lithuania 2024', name: 'Straw gardens', country: 'LT', year: 2024, value: 2, unit: 'EUR', mintage: 500000 });
  assert.deepEqual(coin.set, { title: '2 € Lithuania 2024', country: 'LT', face_value: 2, face_unit: 'EUR', year_from: 2024, year_to: 2024, catalog_ref: 'ecb:2024-LT-1' });
  assert.equal(coin.fill.note, 'Straw gardens');
  const saved = call('POST items/found', ann, { space: sp.coins, op: 'capture-op-0003', item: { set: coin.set, fill: coin.fill } });
  assert.deepEqual([saved.title, saved.catalog_ref, saved.year_from, saved.note], ['2 € Lithuania 2024', 'ecb:2024-LT-1', 2024, 'Straw gardens']);
  assert.throws(() => call('POST items/found', bob, { space: sp.lego, item: set }), /collection_not_found/);
});

test("the catalogue's picture goes with the item by link, until the collector has a photo of their own", () => {
  const book = foundEdition({ title: 'The Hobbit', authors: ['J. R. R. Tolkien'], publisher: 'HarperCollins', year: 1999, cover: 'https://covers.openlibrary.org/b/id/14627060-M.jpg' }, '9780261103344');
  const it = call('POST items/found', ann, { space: sp.books, op: 'capture-op-0101', item: book });
  assert.deepEqual(it.picture, { url: 'https://covers.openlibrary.org/b/id/14627060-M.jpg', via: 'Open Library', credit: null });
  assert.deepEqual(it.ai_fields, [], 'the picture is no suggested value');
  // The list has what a tile needs: the picture, and what the first photo shows.
  const row = call('GET items', ann, {}, { sp: sp.books }).items.find((x) => x.id === it.id);
  assert.equal(row.picture.url, it.picture.url);
  assert.equal(row.photo, null);
  assert.equal(row.photo_role, null);
  // A later save that says nothing about the picture keeps it, with the suggestions of the form.
  const again = call('POST items', ann, { id: it.id, note: 'signed', suggested: JSON.stringify([{ key: 'note', source: 'ai' }]) });
  assert.equal(again.picture.url, it.picture.url);
  assert.deepEqual(again.ai_fields, [{ key: 'note', source: 'ai' }]);
  assert.equal(call('POST items', ann, { id: it.id, picture: '' }).picture, null, "'' takes it off");
  // Only the picture hosts of the catalogues the app asks; anything else is left out, the item is saved.
  for (const image of ['https://evil.example/x.jpg', 'http://covers.openlibrary.org/b/id/1-M.jpg', 'javascript:alert(1)', 'https://covers.openlibrary.org.evil.example/x.jpg', 'https://user@covers.openlibrary.org/x.jpg']) {
    const odd = call('POST items/found', ann, { space: sp.books, op: 'capture-op-' + String(image.length).padStart(4, '0') + 'x', item: { ...book, image } });
    assert.equal(odd.picture, null, image);
    assert.equal(odd.title, 'The Hobbit');
  }
  // A species photo keeps its credit line.
  const credited = call('POST items', ann, { space: sp.books, title: 'x', picture: { url: 'https://inaturalist-open-data.s3.amazonaws.com/photos/1/medium.jpg', via: 'iNaturalist', credit: '(c) Ann, CC BY' } });
  assert.deepEqual(credited.picture, { url: 'https://inaturalist-open-data.s3.amazonaws.com/photos/1/medium.jpg', via: 'iNaturalist', credit: '(c) Ann, CC BY' });
});
