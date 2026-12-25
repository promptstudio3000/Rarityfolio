// Art seen in museums: the offline catalogue (server/art-catalogue.mjs, built by
// scripts/art-catalog.mjs from Wikidata), its search, the sets by artist and by museum against a
// collection (server/art-sets.mjs) and the four art templates (server/collection-presets.mjs).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'rf-art-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { db, run } = await import('../server/db.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');
const { buildCatalogue, IMAGES } = await import('../scripts/art-catalog.mjs');
const { catalogue, searchArt, searchSets, workByRef, workView, foundArtwork, nameIn } = await import('../server/art-catalogue.mjs');
const { PRESETS, BRIEF, findOf } = await import('../server/collection-presets.mjs');
const { photoStepsFor } = await import('../public/item-capture-wizard.js').catch(() => ({ photoStepsFor: null }));

const call = (key, u, b = {}, q = {}) => routes.get(key).fn({ u, b, q });
let ann, ben, seen, owned;
before(() => {
  const user = (h) => Number(run("INSERT INTO users(handle,password,visible) VALUES(?,'x',1)", h).lastInsertRowid);
  ann = user('ann');
  ben = user('ben');
  seen = call('POST collections', ann, { name: 'Museums', preset: 'artseen', lang: 'en' }).id;
  owned = call('POST collections', ann, { name: 'At home', preset: 'art', lang: 'en' }).id;
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

/* ---------------- The build: which place a work is seen at, who makes a set ---------------- */
// What Wikidata would answer, in the shapes scripts/art-catalog.mjs passes to buildCatalogue.
const place = (q, name, museum, extra = {}) => [q, { q, name, country: 'NL', lat: 52.36, lon: 4.88, museum, parents: [], names: 0, ...extra }];
const places = new Map([
  place('Q1', 'Rijksmuseum', true, { names: { cs: 'Rijksmuseum Amsterdam' } }),
  place('Q2', 'City of Amsterdam', false),
  place('Q3', 'Mauritshuis', true),
  place('Q4', 'Department of Paintings', false, { parents: ['Q9', 'Q5'] }),
  place('Q5', 'Louvre', true, { country: 'FR' }),
  place('Q6', 'Gallery of Honour', false),
]);
const work = (q, artist, title, fame, placesOf, extra = {}) => ({ q, artist, kind: 'p', title, year: 1650, image: title.replace(/ /g, '_') + '.jpg', inv: null, fame, titles: 0, places: placesOf, ...extra });
const own = (q) => ({ q, first: true });
const at = (q) => ({ q, first: false });
const artists = [
  { q: 'Q100', name: 'Rembrandt', born: 1606, died: 1669, country: 'NL', fame: 200, names: 0 },
  { q: 'Q200', name: 'Johannes Vermeer', born: 1632, died: 1675, country: 'NL', fame: 150, names: { ja: 'ヨハネス・フェルメール' } },
  { q: 'Q300', name: 'A Statesman', born: 1874, died: 1965, country: 'GB', fame: 400, names: 0 },
  { q: 'Q400', name: 'Two Works Only', born: 1800, died: 1850, country: 'NL', fame: 90, names: 0 },
];
const all = [
  // Owned by the city, hangs in the museum: seen in the museum.
  work('Q11', 'Q100', 'The Night Watch', 60, [own('Q2'), at('Q1')], { year: 1642, inv: 'SK-C-5', titles: { cs: 'Noční hlídka', ja: '夜警' } }),
  // The museum's own, and Wikidata also names the room: a room is no place to go to.
  work('Q12', 'Q100', 'The Jewish Bride', 30, [own('Q1'), at('Q6')]),
  work('Q13', 'Q100', 'The Anatomy Lesson', 45, [own('Q3')]),
  // A department of a museum counts as the museum.
  work('Q14', 'Q100', 'Bathsheba at Her Bath', 20, [own('Q4')]),
  work('Q15', 'Q100', 'Self-Portrait', 5, [own('Q1')], { image: null }),
  // Nowhere on the map (a private collection): left out.
  work('Q16', 'Q100', 'Lost Landscape', 1, [own('Q77')]),
  work('Q21', 'Q200', 'Girl with a Pearl Earring', 70, [own('Q3')]),
  work('Q22', 'Q200', 'The Milkmaid', 44, [own('Q1')]),
  work('Q23', 'Q200', 'View of Delft', 40, [own('Q3')]),
  work('Q24', 'Q200', 'The Little Street', 20, [own('Q1')]),
  work('Q25', 'Q200', 'The Astronomer', 33, [own('Q4')]),
  work('Q26', 'Q200', 'Woman Holding a Balance', 12, [own('Q1')], { kind: 's' }),
  ...[1, 2, 3, 4, 5].map((i) => work('Q3' + i, 'Q300', 'Sunday Landscape ' + i, 0, [own('Q3')])),
  work('Q41', 'Q400', 'One', 3, [own('Q1')]),
  work('Q42', 'Q400', 'Two', 3, [own('Q1')]),
];
const raw = buildCatalogue(artists, all, places, '2026-12-25');
const file = pathToFileURL(join(dir, 'art.json.gz'));
writeFileSync(file, gzipSync(JSON.stringify(raw)));
const small = catalogue(file);
const titled = (name) => small.works.find((w) => w.title === name);

test('the build: a work goes where it hangs, a department is its museum, a room and an unknown owner are not places', () => {
  assert.equal(titled('The Night Watch').museum.name, 'Rijksmuseum', 'the museum it hangs in beats the city that owns it');
  assert.equal(titled('The Jewish Bride').museum.name, 'Rijksmuseum', 'a room is not a place');
  assert.equal(titled('Bathsheba at Her Bath').museum.name, 'Louvre', 'the department is the museum it is part of');
  assert.equal(titled('Lost Landscape'), undefined, 'nowhere on the map');
  assert.deepEqual(small.museums.map((m) => m.name).sort(), ['Louvre', 'Mauritshuis', 'Rijksmuseum'], 'only places that hold a kept work');
  assert.equal(raw.images, IMAGES);
  assert.deepEqual(raw.works.find((w) => w[0] === 'Q11').slice(2, 5), ['p', 'The Night Watch', 1642]);
});

test('the build: too few works make no set, and fame weighs the person against the art', () => {
  assert.deepEqual(small.artists.map((a) => a.name), ['Johannes Vermeer', 'Rembrandt', 'A Statesman']);
  assert.ok(!small.artists.some((a) => a.name === 'Two Works Only'));
  assert.ok(!small.works.some((w) => w.title === 'One'), 'its works go with it');
  const [vermeer, rembrandt, statesman] = small.artists;
  assert.ok(vermeer.fame > rembrandt.fame && rembrandt.fame > statesman.fame, 'the best known person with art nobody wrote about comes last');
});

/* ---------------- The catalogue in memory ---------------- */
test('search: by title, by artist, by both, in the collector\'s language; what everybody knows comes first', () => {
  const titles = (q) => searchArt({ q }, small).works.map((w) => w.title);
  assert.deepEqual(titles('night watch'), ['The Night Watch']);
  assert.deepEqual(titles('noční hlídka'), ['The Night Watch'], 'the Czech title, accents or not');
  assert.deepEqual(titles('nocni hlid'), ['The Night Watch'], 'the start of a word is enough');
  assert.deepEqual(titles('夜警'), ['The Night Watch']);
  assert.deepEqual(titles('rembrandt').slice(0, 3), ['The Night Watch', 'The Anatomy Lesson', 'The Jewish Bride'], 'an artist: the best known works first');
  assert.deepEqual(titles('vermeer milk'), ['The Milkmaid'], 'artist and title together');
  assert.deepEqual(titles('フェルメール').length, 6, 'the artist in Japanese');
  assert.deepEqual(titles('x'), []);
  assert.deepEqual(titles('picasso'), []);
  // The whole title beats a better known work that only mentions the word.
  assert.equal(titles('self portrait')[0], 'Self-Portrait');
  assert.equal(searchArt({ q: 'the', limit: 2 }, small).works.length, 2);
  assert.ok(searchArt({ q: 'the' }, small).total > 2, 'the total counts what the limit hides');
});

test('a work as the client gets it: names in its language, a picture only as a link to Commons, sculptures without one', () => {
  const v = workView(titled('The Night Watch'), 'cs', small);
  assert.deepEqual(
    { ref: v.ref, kind: v.kind, title: v.title, year: v.year, artist: v.artist, museum: v.museum, country: v.country, inv: v.inventory, url: v.url },
    { ref: 'wd:Q11', kind: 'painting', title: 'Noční hlídka', year: 1642, artist: 'Rembrandt', museum: 'Rijksmuseum Amsterdam', country: 'NL', inv: 'SK-C-5', url: 'https://www.wikidata.org/wiki/Q11' },
  );
  assert.equal(v.image, IMAGES + 'The_Night_Watch.jpg?width=330');
  assert.equal(v.picture, IMAGES + 'The_Night_Watch.jpg?width=960');
  assert.equal(v.picture_page, 'https://commons.wikimedia.org/wiki/File:The_Night_Watch.jpg');
  assert.equal(workView(titled('The Night Watch'), 'de', small).title, 'The Night Watch', 'no German title: the English one');
  assert.equal(nameIn(small.artists[0], 'ja'), 'ヨハネス・フェルメール');
  const statue = workView(titled('Woman Holding a Balance'), 'en', small);
  assert.equal(statue.kind, 'sculpture');
  assert.equal(statue.image, null, 'a photograph of a sculpture needs its photographer named: not yet');
  assert.equal(workView(titled('Self-Portrait'), 'en', small).image, null);
  assert.equal(workByRef('wd:Q11', small).title, 'The Night Watch');
  assert.equal(workByRef('wd:Q999', small), null);
});

test('sets by name: artists and museums, the best known first', () => {
  assert.deepEqual(searchSets({ by: 'artist' }, small).sets.map((s) => s.name), ['Johannes Vermeer', 'Rembrandt', 'A Statesman']);
  assert.deepEqual(searchSets({ by: 'museum' }, small).sets.map((s) => s.name), ['Rijksmuseum', 'Mauritshuis', 'Louvre'], 'a museum is as known as what it holds');
  assert.deepEqual(searchSets({ by: 'artist', q: 'verm' }, small).sets.map((s) => s.key), ['a:Q200']);
  assert.deepEqual(searchSets({ by: 'museum', q: 'rijksmuseum amsterdam' }, small).sets.map((s) => s.key), ['m:Q1'], 'the Czech name of a museum');
  assert.equal(searchSets({ by: 'museum', q: 'prado' }, small).total, 0);
  assert.equal(small.sets.get('a:Q100').works[0].title, 'The Night Watch', 'within a set the best known work first');
});

test('a found work: what the search list shows and what the item form takes', () => {
  const found = foundArtwork(workView(titled('The Night Watch'), 'en', small));
  assert.deepEqual(found.sub, ['Rembrandt', 1642, 'Rijksmuseum']);
  assert.equal(found.source, 'Wikidata');
  assert.equal(found.credit, 'Wikimedia Commons');
  assert.deepEqual(found.set, { title: 'The Night Watch', catalog_ref: 'wd:Q11' });
  assert.deepEqual(found.fill, { year_from: 1642, f_artist: 'Rembrandt', f_museum: 'Rijksmuseum', f_inventory: 'SK-C-5', f_link: 'https://www.wikidata.org/wiki/Q11' });
  assert.equal(found.image, IMAGES + 'The_Night_Watch.jpg?width=500', 'the picture an item keeps');
  assert.equal(foundArtwork(workView(titled('Self-Portrait'), 'en', small)).credit, null, 'no picture, no credit');
});

/* ---------------- The catalogue that ships, and a collection against it ---------------- */
const NIGHT_WATCH = 'wd:Q219831';
const PEARL = 'wd:Q185372';
const REMBRANDT = 'a:Q5598';
const RIJKS = 'm:Q190804';

test('the catalogue that ships has the artists and works everybody knows, where they hang', () => {
  const c = catalogue();
  assert.ok(c.artists.length >= 900 && c.works.length > 100000 && c.museums.length > 3000, 'data/art-catalog.json.gz is there');
  const w = workByRef(NIGHT_WATCH);
  assert.deepEqual([w.title, w.artist.name, w.museum.name, w.year, w.inv], ['The Night Watch', 'Rembrandt', 'Rijksmuseum', 1642, 'SK-C-5']);
  assert.equal(w.titles.cs, 'Noční hlídka');
  assert.equal(searchArt({ q: 'mona lisa' }).works[0].artist.name, 'Leonardo da Vinci');
  assert.equal(searchArt({ q: 'mona lisa' }).works[0].museum.name, 'Louvre', 'not its Department of Paintings');
  assert.equal(searchArt({ q: 'girl pearl earring' }).works[0].ref, PEARL);
  assert.equal(searchArt({ q: 'david michelangelo' }).works[0].kind, 's', 'a statue is a sculpture');
  assert.ok(c.sets.get('a:Q5580'), 'Albrecht Dürer, whose name Wikidata keeps once for all languages');
  const top = c.artists.slice(0, 30).map((a) => a.name);
  for (const name of ['Vincent van Gogh', 'Rembrandt', 'Leonardo da Vinci', 'Michelangelo', 'Claude Monet', 'Johannes Vermeer']) assert.ok(top.includes(name), name + ' is among the first');
  // No place that is not one: a wartime depot, a museum that was only planned.
  assert.ok(!c.museums.some((m) => /Collecting Point|Führermuseum/.test(m.name)));
  assert.ok(c.museums.every((m) => /^[A-Z]{2}$/.test(m.country) && m.works.length), 'every museum is in a country of today and holds something');
  assert.ok(c.works.every((w) => w.title && w.artist && w.museum));
});

test('one search by name answers with works in a collection of seen art, and only there', async () => {
  const r = await call('GET items/find', ann, {}, { sp: seen, q: 'night watch rembrandt', lang: 'cs' });
  assert.equal(r.mode, 'live');
  assert.equal(r.ask, null, 'our own catalogue: nobody else is asked');
  const hit = r.items[0];
  assert.deepEqual({ kind: hit.kind, ref: hit.ref, title: hit.title, source: hit.source, credit: hit.credit }, { kind: 'art', ref: NIGHT_WATCH, title: 'Noční hlídka', source: 'Wikidata', credit: 'Wikimedia Commons' });
  assert.match(hit.image, /^https:\/\/commons\.wikimedia\.org\/wiki\/Special:FilePath\/.+\?width=500$/);
  assert.equal(hit.set.catalog_ref, NIGHT_WATCH);
  assert.equal(hit.fill.f_artist, 'Rembrandt');
  const none = await call('GET items/find', ann, {}, { sp: owned, q: 'night watch' });
  assert.equal(none.mode, null, 'art you own is not in a catalogue');
  assert.deepEqual(none.items, []);
});

test('"Přidat" on a found work saves it as seen, linked to the catalogue, with the picture by link', async () => {
  const [hit] = (await call('GET items/find', ann, {}, { sp: seen, q: 'girl pearl earring' })).items;
  const it = call('POST items/found', ann, { space: seen, op: 'art-found-1', item: hit });
  assert.deepEqual({ title: it.title, state: it.state, ref: it.catalog_ref, year: it.year_from, country: it.country }, { title: 'Girl with a Pearl Earring', state: 'owned', ref: PEARL, year: 1665, country: null });
  assert.deepEqual({ artist: it.fields.artist, museum: it.fields.museum }, { artist: 'Johannes Vermeer', museum: 'Mauritshuis' });
  assert.equal(it.picture.credit, 'Wikimedia Commons');
  assert.match(it.picture.url, /^https:\/\/commons\.wikimedia\.org\//);
});

test('sets: the started ones first, then the best known; a name finds the rest', () => {
  const r = call('GET art/sets', ann, {}, { sp: seen, lang: 'en' });
  assert.equal(r.by, 'artist');
  assert.deepEqual([r.seen, r.wanted], [1, 0]);
  assert.deepEqual(r.started.map((s) => [s.name, s.seen]), [['Johannes Vermeer', 1]]);
  assert.ok(r.sets.length === 40 && !r.sets.some((s) => s.name === 'Johannes Vermeer'), 'a started set is not listed twice');
  assert.ok(r.sets.every((s) => s.total >= 5 && s.seen === 0));
  assert.match(r.sets[0].image, /\?width=330$/);
  const museums = call('GET art/sets', ann, {}, { sp: seen, by: 'museum', lang: 'en' });
  assert.deepEqual(museums.started.map((s) => [s.name, s.seen, s.country]), [['Mauritshuis', 1, 'NL']]);
  const found = call('GET art/sets', ann, {}, { sp: seen, q: 'rembr' });
  assert.deepEqual(found.sets.map((s) => s.key), [REMBRANDT]);
  assert.deepEqual(found.started, [], 'a search lists what it found, nothing else');
  assert.equal(call('GET art/sets', ann, {}, { sp: seen, by: 'museum', q: 'národní galerie praha', lang: 'cs' }).q, 'národní galerie praha');
});

test('a set, and "Viděno" / "Chci vidět" on its works', () => {
  const set = () => call('GET art/set', ann, {}, { sp: seen, key: REMBRANDT, lang: 'en' });
  const first = set();
  assert.deepEqual({ name: first.set.name, life: first.set.life, seen: first.set.seen }, { name: 'Rembrandt', life: '1606–1669', seen: 0 });
  assert.equal(first.works[0].ref, NIGHT_WATCH, 'the best known work first');
  assert.equal(first.works.length, 60);
  assert.ok(first.pages > 1 && first.total === first.set.total);
  // Want to see, then seen: the wanted item moves, no second one.
  const wanted = call('POST art/mark', ann, { space: seen, ref: NIGHT_WATCH, state: 'wanted', lang: 'cs' });
  assert.deepEqual({ title: wanted.title, state: wanted.state, date: wanted.fields.seen_date }, { title: 'Noční hlídka', state: 'wanted', date: undefined });
  assert.equal(call('POST art/mark', ann, { space: seen, ref: NIGHT_WATCH, state: 'wanted' }).already, true);
  assert.deepEqual([set().set.seen, set().set.wanted, set().works[0].wanted], [0, 1, 1]);
  const done = call('POST art/mark', ann, { space: seen, ref: NIGHT_WATCH, state: 'owned', date: '2026-12-25' });
  assert.deepEqual({ id: done.id, state: done.state, date: done.fields.seen_date, museum: done.fields.museum, inv: done.fields.inventory }, { id: wanted.id, state: 'owned', date: '2026-12-25', museum: 'Rijksmuseum', inv: 'SK-C-5' });
  assert.equal(done.picture.via, 'Wikidata');
  assert.match(done.picture.url, /\?width=500$/);
  const again = call('POST art/mark', ann, { space: seen, ref: NIGHT_WATCH, state: 'owned' });
  assert.deepEqual([again.already, again.id], [true, wanted.id], 'seen is seen: a second tap makes no second item');
  const after = set();
  assert.deepEqual([after.set.seen, after.set.wanted, after.works[0].owned, after.works[0].item], [1, 0, 1, wanted.id]);
  // Only what is still to be seen, and the same work in its museum's set.
  const missing = call('GET art/set', ann, {}, { sp: seen, key: REMBRANDT, only: 'missing' });
  assert.equal(missing.total, after.set.total - 1);
  assert.ok(!missing.works.some((w) => w.ref === NIGHT_WATCH));
  const rijks = call('GET art/set', ann, {}, { sp: seen, key: RIJKS, lang: 'en' });
  assert.deepEqual([rijks.set.name, rijks.set.country, rijks.set.seen], ['Rijksmuseum', 'NL', 1]);
  assert.equal(call('GET art/set', ann, {}, { sp: seen, key: REMBRANDT, page: '999' }).page, first.pages, 'a page past the end is the last one');
  const sets = call('GET art/sets', ann, {}, { sp: seen });
  assert.deepEqual([sets.seen, sets.wanted], [2, 0]);
});

test('the sets belong to a collection of seen art and to its owner', () => {
  assert.throws(() => call('GET art/sets', ann, {}, { sp: owned }), { message: 'not_an_art_collection' });
  assert.throws(() => call('POST art/mark', ann, { space: owned, ref: NIGHT_WATCH }), { message: 'not_an_art_collection' });
  assert.throws(() => call('GET art/sets', ben, {}, { sp: seen }), { message: 'collection_not_found' });
  assert.throws(() => call('GET art/set', ann, {}, { sp: seen, key: 'a:Q0' }), { message: 'set_not_found' });
  assert.throws(() => call('POST art/mark', ann, { space: seen, ref: 'wd:Q1' }), { message: 'work_not_found' });
});

/* ---------------- Templates ---------------- */
test('four art templates: seen, owned, my own work, antiques; each with a short draft', () => {
  for (const key of ['artseen', 'art', 'myart', 'antiques']) {
    const p = PRESETS[key];
    assert.equal(p.group, 'art', key);
    const keys = p.fields.map((x) => x[0]);
    assert.equal(new Set(keys).size, keys.length, key + ': no field twice');
    assert.ok(BRIEF[key].length <= 4 && BRIEF[key].every((k) => k.startsWith('@') || keys.includes(k)), key + ': the short draft names fields the template has');
  }
  assert.deepEqual(PRESETS.artseen.fields.map((x) => x[0]), ['artist', 'museum', 'seen_date', 'inventory', 'link']);
  assert.deepEqual(findOf({ kind: 'custom', preset: 'artseen' }), { mode: 'live', ask: null });
  assert.equal(findOf({ kind: 'custom', preset: 'myart' }), null);
  // A collection made from "Art and antiques" before keeps its fields under the same keys and texts.
  for (const [key, cs] of [['artist', 'Autor / dílna'], ['period', 'Datace / období'], ['technique', 'Technika / materiál'], ['provenance', 'Provenience']])
    assert.equal(PRESETS.art.fields.find((x) => x[0] === key)[1].cs, cs);
  const flags = (key) => PRESETS[key].fields.filter((x) => x[5] === 'private').map((x) => x[0]);
  assert.deepEqual([flags('art'), flags('myart'), flags('antiques')], [['provenance'], ['holder'], ['provenance']], 'who it came from and who has it stay out of a shared view');
});

test('a new collection of seen art has the template\'s fields, and its short draft', () => {
  const d = call('GET collection', ann, {}, { sp: seen });
  assert.deepEqual(d.fields.map((x) => [x.key, x.type]), [['artist', 'text'], ['museum', 'text'], ['seen_date', 'date'], ['inventory', 'text'], ['link', 'url']]);
  assert.deepEqual(d.brief, ['artist', 'museum', 'seen_date', '@year']);
  assert.deepEqual(d.find, { mode: 'live', ask: null });
});

test('guided photos: a seen work with its wall label, an owned one with its back and papers', { skip: !photoStepsFor }, () => {
  assert.deepEqual(photoStepsFor('artseen', 'custom').map((s) => s.role), ['front', 'document', 'detail']);
  for (const key of ['art', 'myart', 'antiques']) assert.deepEqual(photoStepsFor(key, 'custom').map((s) => s.role), ['front', 'back', 'detail', 'document'], key);
  assert.equal(photoStepsFor('art', 'custom')[1].title[1], 'The back');
});
