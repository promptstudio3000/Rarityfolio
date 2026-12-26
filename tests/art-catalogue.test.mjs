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
const { buildCatalogue, photoCredit, IMAGES } = await import('../scripts/art-catalog.mjs');
const { catalogue, searchArt, searchSets, workByRef, workView, pictureOf, foundArtwork, nameIn } = await import('../server/art-catalogue.mjs');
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
  { q: 'Q500', name: 'A Printmaker', born: 1760, died: 1849, country: 'JP', fame: 50, names: 0 },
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
  // A second sculpture, whose photograph Commons gives under no licence the app can meet.
  work('Q27', 'Q200', 'A Bust', 1, [own('Q1')], { kind: 's' }),
  // A third, where Commons names the sculptor as "the author" of the photograph.
  work('Q28', 'Q200', 'A Relief', 1, [own('Q1')], { kind: 's' }),
  // A cycle whose part is here is left to its parts; one whose parts are not stays as one work.
  work('Q17', 'Q100', 'Cycle of Brides', 9, [own('Q1')], { cycle: true, parts: ['Q12', 'Q998'] }),
  work('Q18', 'Q100', 'The Passion Cycle', 2, [own('Q3')], { cycle: true, parts: ['Q999'] }),
  ...[1, 2, 3, 4, 5].map((i) => work('Q3' + i, 'Q300', 'Sunday Landscape ' + i, 0, [own('Q3')])),
  work('Q41', 'Q400', 'One', 3, [own('Q1')]),
  work('Q42', 'Q400', 'Two', 3, [own('Q1')]),
  // Prints need no place; one that museums hold names the one with the most works here.
  work('Q51', 'Q500', 'The Great Wave', 10, [own('Q5'), own('Q1'), own('Q77')], { kind: 'g', year: 1831 }),
  ...[2, 3, 4, 5].map((i) => work('Q5' + i, 'Q500', 'View ' + i, 10, [], { kind: 'g' })),
];
const credits = new Map([
  ['Woman_Holding_a_Balance.jpg', ['Rico Heil', 'CC BY-SA 3.0', 1]],
  ['A_Relief.jpg', ['Jan Vermeer van Delft', 'CC BY 4.0']],
]);
const raw = buildCatalogue(artists, all, places, '2026-12-25', credits);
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
  assert.deepEqual(small.artists.map((a) => a.name), ['Johannes Vermeer', 'Rembrandt', 'A Printmaker', 'A Statesman']);
  assert.ok(!small.artists.some((a) => a.name === 'Two Works Only'));
  assert.ok(!small.works.some((w) => w.title === 'One'), 'its works go with it');
  const [vermeer, rembrandt, , statesman] = small.artists;
  assert.ok(vermeer.fame > rembrandt.fame && rembrandt.fame > statesman.fame, 'the best known person with art nobody wrote about comes last');
});

test('the build: a print needs no place, a cycle gives way to its parts, a sculpture keeps its photographer', () => {
  const wave = titled('The Great Wave');
  assert.deepEqual([wave.kind, wave.museum.name, wave.more], ['g', 'Rijksmuseum', 1], 'of the museums that hold it, the one with the most works here; the other is counted');
  assert.deepEqual([titled('View 2').kind, titled('View 2').museum, titled('View 2').more], ['g', null, 0], 'a print nobody is known to hold is still a work of the set');
  assert.equal(small.sets.get('a:Q500').works.length, 5, 'five prints make a set');
  assert.ok(small.sets.get('m:Q1').works.includes(wave), 'the print is in the set of the museum named');
  assert.equal(titled('Cycle of Brides'), undefined, 'its part (The Jewish Bride) is here');
  assert.equal(titled('The Passion Cycle').museum.name, 'Mauritshuis', 'no part of it is here: the cycle is the work');
  // The part carries the name of the cycle it stands for, and is found by it.
  assert.deepEqual(raw.series, [['Q17', 'Cycle of Brides', 0]]);
  assert.equal(raw.works.find((w) => w[0] === 'Q12')[12], 1);
  assert.equal(raw.works.find((w) => w[0] === 'Q11')[12], 0);
  assert.deepEqual(searchArt({ q: 'cycle of brides' }, small).works.map((w) => w.title), ['The Jewish Bride']);
  assert.equal(workView(titled('The Jewish Bride'), 'cs', small).series, 'Cycle of Brides');
  assert.equal(workView(titled('The Night Watch'), 'cs', small).series, null);
  assert.deepEqual(raw.works.find((w) => w[0] === 'Q26').slice(10, 12), [0, ['Rico Heil', 'CC BY-SA 3.0']]);
  assert.deepEqual(raw.works.find((w) => w[0] === 'Q27').slice(10, 12), [0, 0]);
  assert.deepEqual(raw.works.find((w) => w[0] === 'Q28').slice(10, 12), [0, ['', 'CC BY 4.0']], 'the sculptor did not take the photograph: no name, the licence stays');
  assert.deepEqual(raw.works.find((w) => w[0] === 'Q26')[11], ['Rico Heil', 'CC BY-SA 3.0'], 'the mark of a member stays in the build');
  const member = buildCatalogue(artists, all, places, '2026-12-25', new Map([['A_Relief.jpg', ['Johannes of Delft', 'CC BY 4.0', 1]]]));
  assert.deepEqual(member.works.find((w) => w[0] === 'Q28')[11], ['Johannes of Delft', 'CC BY 4.0'], "a member's own name stays, even where it shares a word with the sculptor's");
  assert.deepEqual(raw.works.find((w) => w[0] === 'Q51').slice(5, 6).concat(raw.works.find((w) => w[0] === 'Q52')[5]), [raw.museums.findIndex((m) => m[0] === 'Q1'), null]);
  assert.equal(raw.version, 2);
});

test('the build: whose photograph a sculpture\'s picture is, and when it may be shown', () => {
  const meta = (artist, licence) => ({ Artist: { value: artist }, LicenseShortName: { value: licence } });
  assert.deepEqual(photoCredit(meta('<a href="//commons.wikimedia.org/wiki/User:Jo" title="User:Jo">Jo &amp; Co</a>', 'CC BY-SA 4.0')), ['Jo & Co', 'CC BY-SA 4.0', 1]);
  assert.deepEqual(photoCredit(meta('Photo by Jane Roe', 'CC BY 2.0')), ['Jane Roe', 'CC BY 2.0']);
  assert.deepEqual(photoCredit(meta('', 'Public domain')), ['', 'Public domain']);
  assert.deepEqual(photoCredit(meta('Unknown author', 'CC0')), ['', 'CC0']);
  assert.deepEqual(photoCredit(meta('A'.repeat(80), 'CC BY-SA 3.0'))[0], '', 'a paragraph is no name: the file page says it');
  // Commons' "author" is often the sculptor: the Creator box, a link to their article. Not the photographer.
  assert.deepEqual(photoCredit(meta('<div class="fn value"> Auguste Rodin</div>', 'CC BY-SA 3.0')), ['', 'CC BY-SA 3.0']);
  assert.deepEqual(photoCredit(meta('<bdi><a href="https://en.wikipedia.org/wiki/en:Antonio_Canova" class="extiw" title="w:en:Antonio Canova">Antonio Canova</a></bdi>', 'CC BY 2.5')), ['', 'CC BY 2.5']);
  assert.deepEqual(photoCredit(meta('<a href="https://en.wikipedia.org/wiki/User:Attilios" class="extiw" title="en:User:Attilios">Attilios</a>', 'CC BY-SA 3.0')), ['Attilios', 'CC BY-SA 3.0', 1], 'a user of another wiki is a photographer');
  assert.deepEqual(photoCredit(meta('<div class="fn value">\n<a href="//commons.wikimedia.org/wiki/User:Sailko" title="User:Sailko">sailko</a></div>', 'CC BY 3.0')), ['sailko', 'CC BY 3.0', 1], 'and so is a user in the box where a sculptor often stands');
  assert.deepEqual(photoCredit(meta('Sculpture: A Sculptor picture: <a href="//commons.wikimedia.org/wiki/User:Jo" title="User:Jo">Jo Roe</a>', 'CC BY-SA 3.0')), ['Jo Roe', 'CC BY-SA 3.0', 1], 'the linked name alone');
  assert.deepEqual(photoCredit(meta('<a rel="nofollow" class="external text" href="https://www.flickr.com/people/1234@N00">Jo Roe</a> from Paris, France', 'CC BY 2.0')), ['Jo Roe', 'CC BY 2.0', 1]);
  assert.deepEqual(photoCredit(meta('<span lang="en">Anonymous</span><span style="display:none">Unknown author</span>', 'Public domain')), ['', 'Public domain']);
  assert.deepEqual(photoCredit(meta('http://en.wikipedia.org/wiki/User:Attilios', 'CC BY 3.0')), ['', 'CC BY 3.0']);
  assert.equal(photoCredit(meta('Jo', 'GFDL')), null, 'a licence that asks for its whole text beside the picture');
  assert.equal(photoCredit(meta('Jo', 'CC BY-NC 2.0')), null);
  assert.equal(photoCredit(meta('Jo', '')), null);
  assert.equal(photoCredit(undefined), null);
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
  assert.deepEqual(titles('フェルメール').length, 8, 'the artist in Japanese');
  assert.deepEqual(titles('great wave'), ['The Great Wave'], 'a print is found like any other work');
  assert.deepEqual(titles('x'), []);
  assert.deepEqual(titles('picasso'), []);
  // The whole title beats a better known work that only mentions the word.
  assert.equal(titles('self portrait')[0], 'Self-Portrait');
  assert.equal(searchArt({ q: 'the', limit: 2 }, small).works.length, 2);
  assert.ok(searchArt({ q: 'the' }, small).total > 2, 'the total counts what the limit hides');
});

test('a work as the client gets it: names in its language, a picture only as a link to Commons', () => {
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
  assert.equal(v.picture_credit, null, 'a photograph of a painting adds no right of its own');
  assert.equal(workView(titled('Self-Portrait'), 'en', small).image, null);
  const print = workView(titled('The Great Wave'), 'en', small);
  assert.deepEqual([print.kind, print.museum, print.museum_key, print.more, print.country], ['print', 'Rijksmuseum', 'm:Q1', 1, 'NL']);
  assert.equal(print.image, IMAGES + 'The_Great_Wave.jpg?width=330', 'a print is shown like a painting');
  const loose = workView(titled('View 2'), 'en', small);
  assert.deepEqual([loose.museum, loose.museum_key, loose.country, loose.more], [null, null, null, 0]);
  assert.equal(workByRef('wd:Q11', small).title, 'The Night Watch');
  assert.equal(workByRef('wd:Q999', small), null);
});

test('pictures: a sculpture only with its photographer and licence, nobody\'s work within seventy years of their death', () => {
  const statue = workView(titled('Woman Holding a Balance'), 'en', small);
  assert.equal(statue.kind, 'sculpture');
  assert.equal(statue.image, IMAGES + 'Woman_Holding_a_Balance.jpg?width=330');
  assert.equal(statue.picture_credit, 'Rico Heil, CC BY-SA 3.0');
  assert.deepEqual([pictureOf(titled('Woman Holding a Balance'), small).by, pictureOf(titled('Woman Holding a Balance'), small).licence], ['Rico Heil', 'CC BY-SA 3.0']);
  const bust = workView(titled('A Bust'), 'en', small);
  assert.deepEqual([bust.image, bust.picture, bust.picture_credit], [null, null, null], 'no credit the app can give: no picture');
  // The statesman died in 1965: his landscapes have a file on Commons and no picture here yet.
  const late = workView(titled('Sunday Landscape 1'), 'en', small);
  assert.deepEqual([late.image, late.keep, late.picture_page], [null, null, null]);
  assert.equal(foundArtwork(late).image, null);
  const found = foundArtwork(statue);
  assert.deepEqual([found.credit, found.image_source, found.image_page], ['Rico Heil, CC BY-SA 3.0', 'Wikimedia Commons', 'https://commons.wikimedia.org/wiki/File:Woman_Holding_a_Balance.jpg']);
  assert.equal(workView(titled('A Relief'), 'en', small).picture_credit, 'CC BY 4.0', 'no photographer known: the licence, and the file page for the rest');
});

test('sets by name: artists and museums, the best known first', () => {
  assert.deepEqual(searchSets({ by: 'artist' }, small).sets.map((s) => s.name), ['Johannes Vermeer', 'Rembrandt', 'A Printmaker', 'A Statesman']);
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
  assert.deepEqual([found.image_source, found.image_page, found.credit], ['Wikimedia Commons', 'https://commons.wikimedia.org/wiki/File:The_Night_Watch.jpg', null], 'the picture is Commons\'s, not Wikidata\'s');
  assert.deepEqual(found.set, { title: 'The Night Watch', catalog_ref: 'wd:Q11' });
  assert.deepEqual(found.fill, { year_from: 1642, f_artist: 'Rembrandt', f_museum: 'Rijksmuseum', f_inventory: 'SK-C-5', f_link: 'https://www.wikidata.org/wiki/Q11' });
  assert.equal(found.image, IMAGES + 'The_Night_Watch.jpg?width=500', 'the picture an item keeps');
  const bare = foundArtwork(workView(titled('Self-Portrait'), 'en', small));
  assert.deepEqual([bare.credit, bare.image_source, bare.image_page], [null, undefined, undefined], 'no picture, nobody to name');
  assert.deepEqual(foundArtwork(workView(titled('View 2'), 'en', small)).sub, ['A Printmaker', 1650], 'a print without a museum');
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
  assert.ok(c.works.every((w) => w.title && w.artist && (w.museum || w.kind === 'g')), 'only a print may have no museum');
});

test('the catalogue that ships: wall paintings, cycles, prints and their makers, photographs of sculptures', () => {
  const c = catalogue();
  const supper = workByRef('wd:Q128910');
  assert.deepEqual([supper.title, supper.artist.name, supper.kind], ['The Last Supper', 'Leonardo da Vinci', 'p'], 'a "fresco painting" on a refectory wall');
  assert.equal(searchArt({ q: 'last supper' }).works[0], supper);
  const wave = workByRef('wd:Q252485');
  assert.deepEqual([wave.kind, wave.artist.name], ['g', 'Katsushika Hokusai']);
  assert.equal(searchArt({ q: 'great wave kanagawa' }).works[0], wave);
  assert.equal(workByRef('wd:Q1362177')?.artist.name, 'Albrecht Dürer', 'Melencolia I');
  assert.ok(c.sets.get('a:Q1470'), 'M. C. Escher, who made prints and hardly a painting');
  assert.ok(c.sets.get('a:Q317736').works.filter((w) => w.kind === 'g').length > 100, 'Utagawa Kuniyoshi, known for his prints');
  assert.ok(!workByRef('wd:Q844675') && workByRef('wd:Q500242'), 'the Sistine ceiling is its scenes (The Creation of Adam), not one more work');
  assert.equal(workByRef('wd:Q499643')?.title, 'The Slav Epic', 'a cycle whose canvases are not here is the work');
  // A series is found through its parts: Goya's plates by "caprichos", the Great Wave by its series.
  assert.ok(searchArt({ q: 'caprichos' }).total >= 70, 'Los Caprichos');
  assert.equal(searchArt({ q: 'thirty-six views of mount fuji' }).works[0], wave);
  assert.equal(workView(wave, 'en').series, 'Thirty-six Views of Mount Fuji');
  const prints = c.works.filter((w) => w.kind === 'g');
  assert.ok(prints.length > 1500 && prints.length < 6000, 'prints with a page of their own, not every museum\'s sheet: ' + prints.length);
  // A photograph of a sculpture names its photographer and a licence.
  const shown = c.works.filter((w) => w.kind === 's' && pictureOf(w));
  assert.ok(shown.length > 1000, shown.length + ' sculptures with a picture');
  assert.ok(shown.every((w) => w.photo && /^(CC BY|CC0|Public domain|PD|No restrictions|Attribution|Copyrighted free use|FAL)/i.test(w.photo[1])));
  assert.match(workView(workByRef('wd:Q179900')).picture_credit || '', /CC|Public domain/, 'Michelangelo\'s David');
  const fold = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  assert.ok(shown.every((w) => !w.photo[0] || !fold(w.photo[0]).includes(fold(w.artist.name).split(' ').pop())), 'no sculptor is named as the photographer of their own work');
  // Nobody whose rights still run has a picture.
  const year = new Date().getFullYear();
  assert.ok(c.works.every((w) => !pictureOf(w) || (w.artist.died != null ? year - w.artist.died > 70 : year - w.artist.born > 170)));
  assert.equal(workView(searchArt({ q: 'nighthawks hopper' }).works[0]).image, null, 'Edward Hopper died in 1967');
});

test('one search by name answers with works in a collection of seen art, and only there', async () => {
  const r = await call('GET items/find', ann, {}, { sp: seen, q: 'night watch rembrandt', lang: 'cs' });
  assert.equal(r.mode, 'live');
  assert.equal(r.ask, null, 'our own catalogue: nobody else is asked');
  const hit = r.items[0];
  assert.deepEqual({ kind: hit.kind, ref: hit.ref, title: hit.title, source: hit.source, credit: hit.credit }, { kind: 'art', ref: NIGHT_WATCH, title: 'Noční hlídka', source: 'Wikidata', credit: null });
  assert.equal(hit.image_source, 'Wikimedia Commons');
  assert.match(hit.image_page, /^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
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
  assert.deepEqual([it.picture.via, it.picture.credit], ['Wikimedia Commons', null]);
  assert.match(it.picture.url, /^https:\/\/commons\.wikimedia\.org\//);
  assert.match(it.picture.page, /^https:\/\/commons\.wikimedia\.org\/wiki\/File:/, 'the file\'s page, where its author and licence are');
});

test('a found sculpture is saved with its photographer and licence beside the picture', async () => {
  const [hit] = (await call('GET items/find', ann, {}, { sp: seen, q: 'david michelangelo' })).items;
  assert.match(hit.credit, /CC|Public domain/);
  const it = call('POST items/found', ann, { space: seen, op: 'art-found-2', item: hit });
  assert.deepEqual([it.picture.via, it.picture.credit], ['Wikimedia Commons', hit.credit]);
  assert.equal(it.picture.page, hit.image_page);
  call('POST items/remove', ann, { id: it.id });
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
  assert.equal(done.picture.via, 'Wikimedia Commons');
  assert.match(done.picture.url, /\?width=500$/);
  assert.match(done.picture.page, /^https:\/\/commons\.wikimedia\.org\/wiki\/File:/);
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

test('a set by kind: paintings, sculptures and prints apart, the set\'s own numbers unchanged', () => {
  const DURER = 'a:Q5580';
  const all = call('GET art/set', ann, {}, { sp: seen, key: DURER, lang: 'en' });
  assert.ok(all.set.kinds.painting.total > 0 && all.set.kinds.print.total > 0, 'Dürer painted and made prints');
  assert.equal(all.set.kinds.painting.total + all.set.kinds.print.total + (all.set.kinds.sculpture?.total || 0), all.set.total);
  assert.equal(all.kind, null);
  const prints = call('GET art/set', ann, {}, { sp: seen, key: DURER, kind: 'print', lang: 'en' });
  assert.deepEqual([prints.kind, prints.total, prints.set.total], ['print', all.set.kinds.print.total, all.set.total]);
  assert.ok(prints.works.every((w) => w.kind === 'print'));
  assert.equal(call('GET art/set', ann, {}, { sp: seen, key: DURER, kind: 'photo' }).kind, null, 'an unknown kind is all of them');
  // A print nobody is known to hold can be ticked like any other work, and counts for its artist only.
  const loose = catalogue().sets.get(DURER).works.find((w) => w.kind === 'g' && !w.museum);
  if (loose) {
    const it = call('POST art/mark', ann, { space: seen, ref: loose.ref, state: 'owned', date: '2026-12-25' });
    assert.deepEqual([it.state, it.fields.museum], ['owned', undefined]);
    assert.equal(call('GET art/set', ann, {}, { sp: seen, key: DURER }).set.seen, 1);
    call('POST items/remove', ann, { id: it.id });
  }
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
