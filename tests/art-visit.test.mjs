// At a museum: the museums around the visitor worked out on the device (public/art-near.js) from
// the catalogue's places, a museum's set in the order of a visit, the search by what a wall label
// says, a label read from a photograph, several works ticked at once as one change, and where
// the rest of an artist's work hangs (server/art-sets.mjs, server/art-catalogue.mjs).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'rf-visit-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { db, run, one } = await import('../server/db.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');
const { installJournal, asChange, undoLast } = await import('../server/journal.mjs');
const { catalogue, searchInSet, worksOnLabel, museumPlaces } = await import('../server/art-catalogue.mjs');
const { metresBetween, museumsAround, distanceText, HERE, AROUND } = await import('../public/art-near.js');

const call = (key, u, b = {}, q = {}) => routes.get(key).fn({ u, b, q });
let ann, ben, seen, owned;
before(() => {
  installJournal();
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

const NIGHT_WATCH = 'wd:Q219831';
const MILKMAID = 'wd:Q167605';
const LITTLE_STREET = 'wd:Q586035';
const REMBRANDT = 'a:Q5598';
const VERMEER = 'a:Q41264';
const RIJKS = 'm:Q190804';
const VAN_GOGH_MUSEUM = 'm:Q224124';
// The Museumplein side of the Rijksmuseum, and a place with no museum for hours around.
const AMSTERDAM = [52.3598, 4.8852];
const OCEAN = [30, -40];
const set = (key, q = {}) => call('GET art/set', ann, {}, { sp: seen, key, ...q });
const item = (id) => one('SELECT state,fields,catalog_ref FROM items WHERE id=? AND removed IS NULL', id);

test('a wall label: the inventory number however it is typed, the title, the artist, the museum', () => {
  const c = catalogue();
  const rijks = c.sets.get(RIJKS);
  for (const typed of ['SK-C-5', 'sk c 5', 'SKC5']) assert.equal(searchInSet(rijks, typed)[0].ref, NIGHT_WATCH, typed);
  const vermeer = searchInSet(rijks, 'vermeer').map((w) => w.ref);
  assert.ok(vermeer.includes(MILKMAID) && vermeer.includes(LITTLE_STREET));
  assert.ok(searchInSet(rijks, 'vermeer').every((w) => w.artist.key === VERMEER || /vermeer/i.test(w.title)));
  assert.deepEqual(searchInSet(rijks, 'milkmaid vermeer').map((w) => w.ref), [MILKMAID]);
  // In an artist's set the museum's name narrows it to what hangs there.
  const there = searchInSet(c.sets.get(REMBRANDT), 'rijksmuseum');
  assert.ok(there.length > 5 && there.every((w) => w.museum.key === RIJKS));
  assert.equal(searchInSet(rijks, 'x'), null);
  assert.equal(searchInSet(rijks, '  '), null);
  assert.deepEqual(searchInSet(rijks, 'zzzz no such thing'), []);
});

test('a label read from a photograph: the number settles it, else the title, the named artist\'s works first', () => {
  const c = catalogue();
  const rijks = c.sets.get(RIJKS);
  const on = (text, set = rijks) => worksOnLabel(set, text).map((w) => w.ref);
  // As the reader gives it: lines of the label, the number among them.
  assert.deepEqual(on('Rembrandt van Rijn (1606-1669)\nThe Night Watch\n1642\noil on canvas\nSK-C-5'), [NIGHT_WATCH]);
  assert.deepEqual(on('Inv. no. SK C 5'), [NIGHT_WATCH]);
  // No number: the title and its artist; no other work of his is dragged in by "the".
  assert.deepEqual(on('Johannes Vermeer (1632-1675)\nThe Milkmaid\nc. 1660\noil on canvas'), [MILKMAID]);
  // A title in the collector's language, read without its accents.
  assert.deepEqual(on('Jan Vermeer\nDojicka\nkolem 1660\nolej na platne'), [MILKMAID]);
  // A letter misread here and there in long words.
  assert.equal(c.byRef.get(on('the threatned swan\njan asseliin 1650')[0]).title, 'The Threatened Swan');
  // Only the artist and a word of the title: that artist's works with the word, nobody else's.
  const selfPortraits = worksOnLabel(rijks, 'Rembrandt\nSelf-portrait\n1628');
  assert.ok(selfPortraits.length > 1 && selfPortraits.length <= 6);
  assert.ok(selfPortraits.every((w) => w.artist.key === REMBRANDT));
  assert.match(selfPortraits[0].title, /self-portrait/i);
  // Without an artist the works of that very title.
  assert.ok(worksOnLabel(rijks, 'Self-portrait').every((w) => /^self.portrait$/i.test(w.title)));
  // A title of one word alone is no reason, and neither is a sign on the wall.
  assert.deepEqual(on('Cloakroom\nPlease leave bags here'), []);
  assert.deepEqual(on('Exit'), []);
  assert.deepEqual(on(''), []);
  assert.deepEqual(on(null), []);
  // In an artist's set the same label finds the work too, the one everybody knows before a copy of that name.
  assert.equal(on('The Night Watch 1642', c.sets.get(REMBRANDT))[0], NIGHT_WATCH);
});

test('the label\'s text asks the server about one set of one\'s own collection, and nothing is saved', () => {
  const items = () => one('SELECT count(*) n FROM items').n;
  const before = items();
  const r = call('POST art/label', ann, { space: seen, key: RIJKS, text: 'The Night Watch\nSK-C-5', lang: 'cs' });
  assert.equal(r.works.length, 1);
  assert.equal(r.works[0].ref, NIGHT_WATCH);
  assert.equal(r.works[0].title, 'Noční hlídka');
  assert.equal(r.works[0].owned, 0);
  assert.deepEqual(call('POST art/label', ann, { space: seen, key: RIJKS, text: '' }).works, []);
  assert.deepEqual(call('POST art/label', ann, { space: seen, key: RIJKS }).works, []);
  assert.equal(items(), before);
  assert.throws(() => call('POST art/label', ann, { space: seen, key: 'm:Q0', text: 'x' }), /set_not_found/);
  assert.throws(() => call('POST art/label', ben, { space: seen, key: RIJKS, text: 'x' }), /collection_not_found/);
});

test('a museum\'s set answers the search, and narrows to one artist with "also"', () => {
  const byNumber = set(RIJKS, { q: 'SK-A-2344' });
  assert.equal(byNumber.q, 'SK-A-2344');
  assert.equal(byNumber.works[0].ref, MILKMAID);
  assert.equal(byNumber.total, 1);
  // The set's own numbers stay those of the whole museum.
  assert.equal(byNumber.set.total, catalogue().sets.get(RIJKS).works.length);
  assert.ok(Number.isFinite(byNumber.set.lat) && Number.isFinite(byNumber.set.lon));

  const rembrandts = set(RIJKS, { also: REMBRANDT });
  assert.deepEqual(rembrandts.also, { key: REMBRANDT, kind: 'artist', name: 'Rembrandt' });
  assert.ok(rembrandts.total > 5 && rembrandts.works.every((w) => w.artist_key === REMBRANDT));
  assert.equal(set(REMBRANDT, { also: RIJKS }).total, rembrandts.total);
  // A key that is no set, or the set's own, narrows nothing.
  assert.equal(set(RIJKS, { also: 'm:Q0' }).also, null);
  assert.equal(set(RIJKS, { also: RIJKS }).total, byNumber.set.total);
  assert.equal(set(REMBRANDT).set.lat, undefined);
});

test('after a visit: several works are seen in one change, and one "Vrátit" takes them all back', () => {
  const wanted = call('POST art/mark', ann, { space: seen, ref: LITTLE_STREET, state: 'wanted' });
  const before = call('POST art/mark', ann, { space: seen, ref: MILKMAID, state: 'owned', date: '2026-01-05' });
  const r = asChange(ann, 'art-visit', () =>
    call('POST art/mark-many', ann, { space: seen, refs: [NIGHT_WATCH, LITTLE_STREET, MILKMAID, 'wd:Q0', NIGHT_WATCH], date: '2026-12-24', lang: 'en' }),
  );
  assert.deepEqual({ marked: r.marked, already: r.already, unknown: r.unknown }, { marked: 2, already: 1, unknown: 1 });
  assert.equal(r.items.length, 3);
  // The work kept for later is the same item, now seen on the day of the visit.
  assert.ok(r.items.includes(wanted.id));
  assert.equal(item(wanted.id).state, 'owned');
  assert.equal(JSON.parse(item(wanted.id).fields).seen_date, '2026-12-24');
  // What was seen before keeps its own day.
  assert.equal(JSON.parse(item(before.id).fields).seen_date, '2026-01-05');
  const page = set(RIJKS);
  assert.equal(page.set.seen, 3);

  undoLast(ann);
  assert.equal(item(wanted.id).state, 'wanted');
  assert.equal(set(RIJKS).set.seen, 1);
  assert.ok(item(before.id));
});

test('ticking many: only a list of works, a hundred at most, in one\'s own collection of seen art', () => {
  assert.throws(() => call('POST art/mark-many', ann, { space: seen, refs: [] }), /invalid_refs/);
  assert.throws(() => call('POST art/mark-many', ann, { space: seen, refs: 'wd:Q219831' }), /invalid_refs/);
  assert.throws(() => call('POST art/mark-many', ann, { space: seen, refs: Array.from({ length: 101 }, (_, i) => 'wd:Q' + (i + 1)) }), /invalid_refs/);
  assert.throws(() => call('POST art/mark-many', ben, { space: seen, refs: [NIGHT_WATCH] }), /collection_not_found/);
  assert.throws(() => call('POST art/mark-many', ann, { space: owned, refs: [NIGHT_WATCH] }), /not_an_art_collection/);
});

test('in the museum the works one came for are first and the seen ones last', () => {
  // From the test above: The Milkmaid is seen, The Little Street is kept for later.
  const visit = set(RIJKS, { order: 'visit' });
  assert.equal(visit.order, 'visit');
  assert.equal(visit.works[0].ref, LITTLE_STREET);
  const rank = (w) => (w.owned ? 2 : w.wanted ? 0 : 1);
  const ranks = visit.works.map(rank);
  assert.deepEqual(ranks, [...ranks].sort((a, b) => a - b));
  const last = set(RIJKS, { order: 'visit', page: visit.pages });
  assert.equal(last.works.at(-1).ref, MILKMAID);
  // Without it the best known work leads, seen or not.
  assert.equal(set(RIJKS).works[0].ref, NIGHT_WATCH);
  assert.equal(set(RIJKS).order, null);
});

test('an artist\'s set says where the rest hangs, the museum with the most of it first', () => {
  const c = catalogue();
  const page = set(VERMEER);
  const unseen = c.sets.get(VERMEER).works.filter((w) => w.ref !== MILKMAID);
  const hangs = (key) => unseen.filter((w) => w.museum?.key === key).length;
  // The eight museums with the most of it are named; the number says how many there are in all.
  assert.equal(page.places.length, 8);
  assert.ok(page.places.every((p) => p.left === hangs(p.key) && p.left > 0));
  assert.equal(page.places_total, new Set(unseen.filter((w) => w.museum).map((w) => w.museum.key)).size);
  assert.ok(page.places_total > 8);
  const lefts = page.places.map((p) => p.left);
  assert.deepEqual(lefts, [...lefts].sort((a, b) => b - a));
  const rijks = page.places.find((p) => p.key === RIJKS);
  // Four Vermeers hang in the Rijksmuseum; one of them is seen.
  assert.deepEqual(rijks, { key: RIJKS, name: 'Rijksmuseum', country: 'NL', left: 3 });
  // Opening a place from that list shows exactly those works.
  assert.equal(set(VERMEER, { also: RIJKS, only: 'missing' }).total, 3);
  // A museum's own set has no such list.
  assert.deepEqual(set(RIJKS).places, []);
});

test('where the museums stand and what they are called: one list for everybody, in the collector\'s language', () => {
  const { places } = call('GET art/places', ann, {}, {});
  assert.equal(places.length, catalogue().museums.length);
  assert.equal(places, museumPlaces());
  const works = catalogue().sets.get(RIJKS).works.length;
  assert.deepEqual(places.find(([q]) => q === 'Q190804'), ['Q190804', 52.36, 4.8853, works, 'Rijksmuseum']);
  assert.ok(places.every(([, lat, lon, n, name]) => Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && n > 0 && name));
  // The name in the language asked for; an unknown language gets the English list.
  const cs = call('GET art/places', ann, {}, { lang: 'cs' }).places;
  assert.equal(cs.find(([q]) => q === 'Q224124')[4], 'Van Goghovo muzeum');
  assert.equal(places.find(([q]) => q === 'Q224124')[4], 'Van Gogh Museum');
  assert.equal(call('GET art/places', ann, {}, { lang: 'xx' }).places, places);
  // The list does not depend on who asks or from where: the route takes no collection and no place.
  assert.equal(call('GET art/places', ben, {}, { lang: 'cs', lat: 52.36, lon: 4.88 }).places, cs);
});

test('how much of every museum is begun: all of them at once, so no list of nearby museums is ever asked for', () => {
  // From the tests above: The Milkmaid is seen and The Little Street is kept for later, both in the Rijksmuseum.
  const { museums } = call('GET art/sets/started', ann, {}, { sp: seen });
  assert.deepEqual(museums, { [RIJKS]: [1, 1] });
  // A work seen elsewhere adds its museum; artists' sets are not part of this answer.
  const pearl = call('POST art/mark', ann, { space: seen, ref: 'wd:Q185372', state: 'owned' });
  const more = call('GET art/sets/started', ann, {}, { sp: seen }).museums;
  assert.deepEqual(Object.keys(more).sort(), [RIJKS, 'm:Q221092'].sort());
  assert.deepEqual(more['m:Q221092'], [1, 0]);
  assert.ok(Object.keys(more).every((key) => key.startsWith('m:')));
  call('POST items/remove', ann, { id: pearl.id });
  assert.throws(() => call('GET art/sets/started', ben, {}, { sp: seen }), /collection_not_found/);
  assert.throws(() => call('GET art/sets/started', ann, {}, { sp: owned }), /not_an_art_collection/);
  // The request that named the museums near the visitor is gone.
  assert.equal(routes.get('GET art/sets/pick'), undefined);
});

test('on the device: the museum one stands in comes first, the big ones around after it', () => {
  const places = museumPlaces();
  // The Rijksmuseum and the Van Gogh Museum are a few minutes' walk apart.
  const walk = metresBetween(52.36, 4.8853, 52.3584, 4.8811);
  assert.ok(walk > 250 && walk < 450, String(walk));
  assert.equal(Math.round(metresBetween(0, 0, 0, 1) / 1000), 111);

  const { here, near } = museumsAround(places, ...AMSTERDAM);
  assert.equal(here[0][0], 'Q190804');
  assert.ok(here[0][1] < 100);
  assert.ok(here.length <= 6 && here.every(([, d]) => d <= HERE));
  assert.deepEqual(here.map(([, d]) => d), here.map(([, d]) => d).sort((a, b) => a - b));
  assert.ok(here.some(([q]) => 'm:' + q === VAN_GOGH_MUSEUM));
  assert.ok(near.length > 0 && near.length <= 8 && near.every(([, d]) => d > 0 && d <= AROUND));
  assert.deepEqual(near.map(([, d]) => d), near.map(([, d]) => d).sort((a, b) => a - b));
  const both = [...here, ...near].map(([q]) => q);
  assert.equal(new Set(both).size, both.length);
  // Of what is further away the big houses are offered, not the nearest door with one picture.
  const works = new Map(places.map(([q, , , n]) => [q, n]));
  assert.ok(near.every(([q]) => works.get(q) >= 5), JSON.stringify(near.map(([q]) => works.get(q))));

  assert.deepEqual(museumsAround(places, ...OCEAN), { here: [], near: [] });
  assert.deepEqual(museumsAround(places, ...AMSTERDAM, { hereMax: 1, nearMax: 2 }).here.length, 1);
});

test('a distance as a sign gives it', () => {
  assert.equal(distanceText(4), '10 m');
  assert.equal(distanceText(143), '140 m');
  assert.equal(distanceText(949), '950 m');
  assert.equal(distanceText(1240), '1.2 km');
  assert.equal(distanceText(9960), '10 km');
  assert.equal(distanceText(14400), '14 km');
  assert.equal(distanceText(1240, (n) => String(n).replace('.', ',')), '1,2 km');
});
