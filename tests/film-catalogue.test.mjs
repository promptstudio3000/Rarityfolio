// Films one has seen: the offline catalogue (server/film-catalogue.mjs, built by
// scripts/film-catalog.mjs from Wikidata), its search, the sets by director, film series and
// award against a collection (server/film-sets.mjs) and the template (server/collection-presets.mjs).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'rf-film-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
// Nothing here may ask TVmaze by itself; the test of the poster switches it on with its own answers.
process.env.RARITYFOLIO_TVMAZE = 'off';
const { db, run } = await import('../server/db.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');
const { buildCatalogue, AWARDS } = await import('../scripts/film-catalog.mjs');
const { filmCatalogue, searchFilms, searchFilmSets, filmByRef, filmView, foundSeenFilm, lifeOf, FILM_KINDS } = await import('../server/film-catalogue.mjs');
const { nameIn } = await import('../server/catalogue-text.mjs');
const { resetLookupLimit } = await import('../server/lookup-quota.mjs');
// The capture screen is a browser module; where it cannot be loaded here its test is skipped.
const { photoStepsFor } = await import('../public/item-capture-wizard.js').catch(() => ({ photoStepsFor: null }));
const { findItems, saveFound } = await import('../server/find.mjs');
const { posterFor, withPoster, markFilm } = await import('../server/film-sets.mjs');
const { PRESETS, BRIEF, findOf } = await import('../server/collection-presets.mjs');

const call = (key, u, b = {}, q = {}) => routes.get(key).fn({ u, b, q });
let ann, ben, seen, discs;
before(() => {
  ann = Number(run("INSERT INTO users(handle,password,visible) VALUES('ann','x',1)").lastInsertRowid);
  ben = Number(run("INSERT INTO users(handle,password,visible) VALUES('ben','x',1)").lastInsertRowid);
  seen = call('POST collections', ann, { name: 'Seen', preset: 'filmseen', lang: 'en' }).id;
  discs = call('POST collections', ann, { name: 'Discs', preset: 'films', lang: 'en' }).id;
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

/* ---------------- The build: who is a set, which works stay ---------------- */
const person = (q, name, extra = {}) => [q, { q, name, born: 1928, died: 1999, country: 'US', names: 0, ...extra }];
const people = new Map([
  person('P1', 'Stanley Tester', { names: { ja: 'スタンリー・テスター' }, links: 50 }),
  person('P2', 'One Hit'),
  person('P3', 'Two Films'),
]);
const work = (q, title, kind, fame, makers, extra = {}) => ({ q, kind, title, titles: 0, year: 1960, fame, imdb: null, people: makers, ...extra });
const works = [
  work('F1', 'The Long Corridor', 'f', 40, ['P1'], { year: 1980, titles: { cs: 'Dlouhá chodba' } }),
  work('F2', 'A Space Trip', 'f', 20, ['P1'], { year: 1968 }),
  work('F3', 'Paths', 'f', 10, ['P1'], { year: 1957 }),
  work('F4', 'An Early One', 'f', 3, ['P1'], { year: 1953 }),
  work('F5', 'A Day at the Ring', 'k', 1, ['P1'], { year: 1951 }),
  // A series counts for who created it.
  work('S1', 'The Corridor Show', 't', 5, ['P1'], { year: 1990, imdb: 'tt0000001' }),
  // Everybody knows it: in the catalogue although its director is no set.
  work('F6', 'The Hit', 'f', 30, ['P2'], { year: 1975 }),
  // Picked, but two films make no set: the one nobody knows goes, the award winner stays.
  work('F7', 'Forgotten', 'f', 2, ['P3']),
  work('F9', 'Awarded Once', 'f', 3, ['P3'], { year: 1962 }),
  work('F8', 'A Lonely Sequel', 'f', 1, []),
];
const groups = [
  { q: 'G1', kind: 's', name: 'Corridor Trilogy', names: { cs: 'Trilogie chodeb' }, works: ['F1', 'F2', 'F3', 'F404'] },
  // Two of its films are here: no set (and its lonely sequel is not kept for it).
  { q: 'G2', kind: 's', name: 'A Pair', names: 0, works: ['F8', 'F4'] },
  { q: 'A1', kind: 'w', name: 'Golden Test', names: 0, works: ['F6', 'F9'] },
];
const raw = buildCatalogue(people, new Set(['P1', 'P3']), works, groups, '2026-12-25');
const file = pathToFileURL(join(dir, 'film.json.gz'));
writeFileSync(file, gzipSync(JSON.stringify(raw)));
const small = filmCatalogue(file);
const titled = (name) => small.works.find((w) => w.title === name);

test('the build: a picked person with enough works is a set, the others are only named', () => {
  assert.deepEqual(raw.people.map((p) => [p[0], p[7]]), [['P1', 1], ['P2', 0], ['P3', 0]]);
  // How well known a person is: their own name and their five best known works, multiplied.
  assert.equal(raw.people[0][5], Math.round(Math.sqrt(50 * (40 + 20 + 10 + 5 + 3))));
  assert.equal(raw.people[1][5], Math.round(Math.sqrt(30)), 'nobody counted the pages on them: their work alone');
  assert.deepEqual(raw.works.map((w) => w[0]).sort(), ['F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F9', 'S1']);
  assert.deepEqual(raw.groups.map((g) => [g[0], g[1]]), [['G1', 's'], ['A1', 'w']]);
  const f1 = raw.works.find((w) => w[0] === 'F1');
  assert.deepEqual(f1.slice(1), ['f', 'The Long Corridor', 1980, 40, { cs: 'Dlouhá chodba' }, [0], [0], 0]);
  assert.equal(raw.works.find((w) => w[0] === 'S1')[8], 'tt0000001', 'a series keeps its IMDb id, for its poster');
  assert.deepEqual(raw.works.find((w) => w[0] === 'F9').slice(6, 8), [[2], [1]], 'named by its director, a member of the award');
  assert.equal(AWARDS.length, new Set(AWARDS).size);
});

test('the catalogue: sets by director, film series and award, each in its own order', () => {
  assert.deepEqual([...small.sets.keys()].sort(), ['d:P1', 's:G1', 'w:A1']);
  assert.deepEqual(small.sets.get('d:P1').works.map((w) => w.title), ['The Long Corridor', 'A Space Trip', 'Paths', 'The Corridor Show', 'An Early One', 'A Day at the Ring'], 'the best known first');
  assert.deepEqual(small.sets.get('s:G1').works.map((w) => w.year), [1957, 1968, 1980], 'a series in the order of the years');
  assert.deepEqual(small.sets.get('w:A1').works.map((w) => w.title), ['Awarded Once', 'The Hit']);
  assert.deepEqual([small.directors.length, small.series.length, small.awards.length], [1, 1, 1]);
  assert.equal(filmByRef('wd:F6', small).title, 'The Hit');
  assert.equal(filmByRef('wd:F7', small), null);
});

test('search: a title in any language, a director, or both; the whole title first', () => {
  const titles = (q) => searchFilms({ q }, small).works.map((w) => w.title);
  assert.deepEqual(titles('corridor'), ['The Long Corridor', 'The Corridor Show']);
  assert.deepEqual(titles('dlouha chodba'), ['The Long Corridor'], 'the Czech title, without its accents');
  assert.deepEqual(titles('tester space'), ['A Space Trip'], 'the director and a word of the title');
  assert.deepEqual(titles('スタンリー').length, 6, 'the director in Japanese');
  assert.deepEqual(titles('hit'), ['The Hit']);
  assert.deepEqual(titles('one hit'), ['The Hit'], 'a director who is no set is still a name to search by');
  assert.deepEqual(titles('x'), [], 'one letter is nothing to look for');
  assert.deepEqual(searchFilmSets({ q: 'stan' }, small).sets.map((s) => s.name), ['Stanley Tester']);
  assert.deepEqual(searchFilmSets({ q: 'trilog', by: 'series' }, small).sets.map((s) => s.name), ['Corridor Trilogy']);
  assert.deepEqual(searchFilmSets({ by: 'award' }, small).sets.map((s) => s.name), ['Golden Test']);
  assert.equal(searchFilmSets({ q: 'hit' }, small).total, 0);
});

test('a film as the app shows it: its makers with their set, its series and award, the links', () => {
  const v = filmView(titled('The Long Corridor'), 'cs');
  assert.deepEqual(
    { ref: v.ref, kind: v.kind, title: v.title, original: v.original, year: v.year, people: v.people, groups: v.groups, url: v.url, imdb: v.imdb },
    {
      ref: 'wd:F1', kind: 'film', title: 'Dlouhá chodba', original: 'The Long Corridor', year: 1980,
      people: [{ name: 'Stanley Tester', key: 'd:P1' }],
      groups: [{ name: 'Trilogie chodeb', key: 's:G1', kind: 'series' }],
      url: 'https://www.wikidata.org/wiki/F1', imdb: null,
    },
  );
  assert.deepEqual(filmView(titled('The Hit')).people, [{ name: 'One Hit', key: null }], 'no set to go to');
  const show = filmView(titled('The Corridor Show'));
  assert.deepEqual([show.kind, show.imdb], ['series', 'https://www.imdb.com/title/tt0000001/']);
  assert.equal(filmView(titled('A Day at the Ring')).kind, 'short');
  const found = foundSeenFilm(v);
  assert.deepEqual(found, {
    kind: 'film', ref: 'wd:F1', title: 'Dlouhá chodba', sub: ['The Long Corridor', 1980, 'Stanley Tester'], image: null, source: 'Wikidata', url: 'https://www.wikidata.org/wiki/F1',
    set: { title: 'Dlouhá chodba', catalog_ref: 'wd:F1' }, fill: { year_from: 1980, f_director: 'Stanley Tester', f_link: 'https://www.wikidata.org/wiki/F1' },
  });
});

/* ---------------- The catalogue that ships ---------------- */
const KUBRICK = 'd:Q2001';
const ODYSSEY = 'wd:Q103474';
const SHINING = 'wd:Q186341';
const BOND = 's:Q2484680';
const BEST_PICTURE = 'w:Q102427';
const BREAKING_BAD = 'wd:Q1079';

test('the catalogue that ships has the directors, film series and awards everybody knows', () => {
  const c = filmCatalogue();
  assert.ok(c.directors.length >= 3000 && c.works.length > 60000 && c.series.length > 500, 'data/film-catalog.json.gz is there');
  const k = c.sets.get(KUBRICK);
  assert.deepEqual([k.name, lifeOf(k), k.country, k.works[0].ref], ['Stanley Kubrick', '1928–1999', 'US', ODYSSEY]);
  assert.equal(k.works.filter((w) => w.kind === 'f').length, 13, 'his thirteen features, the short films apart');
  assert.equal(filmByRef(ODYSSEY).titles.cs, '2001: Vesmírná odysea');
  // The best known are makers of films first: neither Disney's co-directors nor a singer with a camera.
  const top = c.directors.slice(0, 30).map((d) => d.name);
  for (const name of ['Alfred Hitchcock', 'Stanley Kubrick', 'Steven Spielberg', 'Akira Kurosawa', 'Hayao Miyazaki', 'Martin Scorsese']) assert.ok(top.includes(name), name + ' is among the first');
  assert.ok(c.sets.get('d:Q51525'), 'Miloš Forman');
  // A series is its creator's, and keeps the id its poster is asked by.
  const show = filmByRef(BREAKING_BAD);
  assert.deepEqual([show.kind, show.imdb, show.people.map((p) => p.name)], ['t', 'tt0903747', ['Vince Gilligan']]);
  const bond = c.sets.get(BOND);
  assert.ok(bond.works.length >= 25 && bond.works.some((w) => w.title === 'Goldfinger'));
  assert.deepEqual(bond.works.map((w) => w.year), bond.works.map((w) => w.year).sort((a, b) => a - b), 'a series in the order of the years');
  const oscars = c.sets.get(BEST_PICTURE);
  assert.deepEqual([oscars.works[0].title, nameIn(oscars, 'cs')], ['Wings', 'Oscar za nejlepší film']);
  assert.deepEqual(c.awards.map((a) => a.q).sort(), [...AWARDS].sort());
  for (const a of c.awards) assert.ok(a.works.length >= 20, a.name + ' has its winners');
  assert.ok(c.works.every((w) => w.title && FILM_KINDS[w.kind]));
  assert.ok(c.directors.every((d) => d.works.length >= 4), 'a set is worth ticking off');
  assert.ok(c.series.every((g) => g.works.length >= 3 && g.works.every((w) => w.kind !== 't')), 'a film series is made of films');
  assert.equal(searchFilms({ q: 'alien' }).works[0].year, 1979, 'the film everybody means, before its sequels');
  assert.equal(searchFilms({ q: 'cesta do fantazie' }).works[0].title, 'Spirited Away');
  assert.equal(searchFilms({ q: 'vertigo hitchcock' }).works[0].year, 1958);
  assert.deepEqual(searchFilmSets({ q: 'kubrick' }).sets.map((x) => x.key), [KUBRICK]);
  assert.equal(searchFilmSets({ q: 'james bond', by: 'series' }).sets[0].key, BOND);
  assert.equal(searchFilmSets({ q: 'zlatá palma', by: 'award' }).sets[0].name, "Palme d'Or");
});

/* ---------------- Search by name in a collection ---------------- */
const claim = (value, type) => ({ mainsnak: { snaktype: 'value', datavalue: { value, type } }, rank: 'normal' });
const UNKNOWN = {
  id: 'Q999000111',
  labels: { en: { language: 'en', value: 'A Film Nobody Filed' } },
  descriptions: { en: { language: 'en', value: '2024 film' } },
  claims: { P31: [claim({ 'entity-type': 'item', id: 'Q11424' }, 'wikibase-entityid')], P577: [claim({ time: '+2024-03-01T00:00:00Z', precision: 11 }, 'time')] },
  sitelinks: {},
};
/** Wikidata as server/films-lookup.mjs asks it: the search, the entities, the names. */
function wikidata() {
  const asked = [];
  const fetchImpl = async (url) => {
    const q = new URL(url).searchParams;
    asked.push(q.get('action'));
    const body = q.get('action') === 'query' ? { query: { search: [{ ns: 0, title: UNKNOWN.id }] } } : q.get('props') === 'labels' ? { entities: {} } : { entities: { [UNKNOWN.id]: UNKNOWN } };
    return { ok: true, status: 200, json: async () => body };
  };
  return { asked, fetchImpl };
}

test('one search by name answers from the catalogue in a collection of seen films; Wikidata only when asked', async () => {
  const r = await call('GET items/find', ann, {}, { sp: seen, q: 'space odyssey kubrick', lang: 'cs' });
  assert.deepEqual([r.mode, r.ask, r.asked], ['live', 'Wikidata', false]);
  const [hit] = r.items;
  assert.deepEqual(
    { kind: hit.kind, ref: hit.ref, title: hit.title, sub: hit.sub, image: hit.image, source: hit.source, set: hit.set, fill: hit.fill },
    {
      kind: 'film', ref: ODYSSEY, title: '2001: Vesmírná odysea', sub: ['2001: A Space Odyssey', 1968, 'Stanley Kubrick'], image: null, source: 'Wikidata',
      set: { title: '2001: Vesmírná odysea', catalog_ref: ODYSSEY }, fill: { year_from: 1968, f_director: 'Stanley Kubrick', f_link: 'https://www.wikidata.org/wiki/Q103474' },
    },
  );
  // The films on the shelf are another collection: nothing of the catalogue, a question only when asked.
  const shelf = await call('GET items/find', ann, {}, { sp: discs, q: 'space odyssey' });
  assert.deepEqual([shelf.items.length, shelf.ask], [0, 'Wikidata']);
  // What the catalogue does not hold is asked for at Wikidata, and still linked to its entry there.
  resetLookupLimit();
  const wd = wikidata();
  const typed = await findItems(ann, { sp: seen, q: 'a film nobody filed' }, { fetchImpl: wd.fetchImpl });
  assert.deepEqual([typed.items.length, typed.ask, wd.asked.length], [0, 'Wikidata', 0]);
  const asked = await findItems(ann, { sp: seen, q: 'a film nobody filed', ask: true }, { fetchImpl: wd.fetchImpl });
  assert.equal(asked.asked, true);
  assert.deepEqual([asked.items[0].title, asked.items[0].set.catalog_ref, asked.items[0].fill.year_from], ['A Film Nobody Filed', 'wd:Q999000111', 2024]);
  const down = async () => ({ ok: false, status: 429, json: async () => ({}) });
  await assert.rejects(findItems(ann, { sp: seen, q: 'another unknown film', ask: true }, { fetchImpl: down }), /catalog_lookup_failed/);
});

test('"Přidat" on a found film saves it as seen, linked to the catalogue', async () => {
  const [hit] = (await call('GET items/find', ann, {}, { sp: seen, q: 'the shining', lang: 'en' })).items;
  assert.equal(hit.ref, SHINING);
  const it = call('POST items/found', ann, { space: seen, op: 'film-found-1', item: hit });
  assert.deepEqual(
    { title: it.title, state: it.state, ref: it.catalog_ref, year: it.year_from, ident: it.ident, director: it.fields.director, link: it.fields.link, picture: it.picture },
    { title: 'The Shining', state: 'owned', ref: SHINING, year: 1980, ident: 'identified', director: 'Stanley Kubrick', link: 'https://www.wikidata.org/wiki/Q186341', picture: null },
  );
});

/* ---------------- Sets ---------------- */
test('sets: the started ones first, then the best known; directors, film series and awards apart', () => {
  const r = call('GET film/sets', ann, {}, { sp: seen, lang: 'en' });
  assert.equal(r.by, 'director');
  assert.deepEqual([r.seen, r.wanted], [1, 0]);
  assert.deepEqual(r.started.map((s) => [s.name, s.life, s.seen]), [['Stanley Kubrick', '1928–1999', 1]]);
  assert.ok(r.sets.length === 40 && !r.sets.some((s) => s.key === KUBRICK), 'a started set is not listed twice');
  assert.ok(r.sets.every((s) => s.kind === 'director' && s.total >= 4 && s.seen === 0));
  assert.deepEqual([r.directors, r.series, r.awards], [filmCatalogue().directors.length, filmCatalogue().series.length, AWARDS.length]);
  const series = call('GET film/sets', ann, {}, { sp: seen, by: 'series', q: 'james bond', lang: 'cs' });
  assert.deepEqual([series.by, series.sets[0].key, series.sets[0].name, series.sets[0].life], ['series', BOND, 'Bondovky', null]);
  assert.deepEqual(series.started, [], 'a search lists what it found, nothing else');
  const awards = call('GET film/sets', ann, {}, { sp: seen, by: 'award', lang: 'cs' });
  assert.equal(awards.sets.length, AWARDS.length);
  assert.ok(awards.sets.some((s) => s.name === 'Zlatá palma'));
  // An award Wikidata lists only in part would be a set nobody can finish: it is none.
  assert.equal(call('GET film/sets', ann, {}, { sp: seen, by: 'award', q: 'český lev', lang: 'cs' }).total, 0);
  assert.equal(call('GET film/sets', ann, {}, { sp: seen, by: 'studio' }).by, 'director', 'an unknown kind of set is the directors');
});

test('a set, and "Viděno" / "Chci vidět" on its films', async () => {
  const set = (q = {}) => call('GET film/set', ann, {}, { sp: seen, key: KUBRICK, lang: 'en', ...q });
  const first = set();
  assert.deepEqual({ name: first.set.name, life: first.set.life, seen: first.set.seen, url: first.set.url }, { name: 'Stanley Kubrick', life: '1928–1999', seen: 1, url: 'https://www.wikidata.org/wiki/Q2001' });
  assert.equal(first.works[0].ref, ODYSSEY, 'the best known film first');
  assert.deepEqual([first.set.kinds.film.total, first.set.kinds.film.seen, first.set.kinds.short.total], [13, 1, first.set.total - 13]);
  assert.equal(first.total, first.set.total);
  // Want to see, then seen: the wanted item moves, no second one.
  const wanted = await call('POST film/mark', ann, { space: seen, ref: ODYSSEY, state: 'wanted', lang: 'cs' });
  assert.deepEqual({ title: wanted.title, state: wanted.state, date: wanted.fields.seen_date, ident: wanted.ident }, { title: '2001: Vesmírná odysea', state: 'wanted', date: undefined, ident: 'identified' });
  assert.equal((await call('POST film/mark', ann, { space: seen, ref: ODYSSEY, state: 'wanted' })).already, true);
  assert.deepEqual([set().set.seen, set().set.wanted, set().works[0].wanted], [1, 1, 1]);
  const done = await call('POST film/mark', ann, { space: seen, ref: ODYSSEY, state: 'owned', date: '2026-12-25' });
  assert.deepEqual(
    { id: done.id, state: done.state, date: done.fields.seen_date, director: done.fields.director, year: done.year_from, link: done.fields.link },
    { id: wanted.id, state: 'owned', date: '2026-12-25', director: 'Stanley Kubrick', year: 1968, link: 'https://www.wikidata.org/wiki/Q103474' },
  );
  const again = await call('POST film/mark', ann, { space: seen, ref: ODYSSEY, state: 'owned' });
  assert.deepEqual([again.already, again.id], [true, wanted.id], 'seen is seen: a second tap makes no second item');
  const after = set();
  assert.deepEqual([after.set.seen, after.set.wanted, after.works[0].owned, after.works[0].item], [2, 0, 1, wanted.id]);
  // Only what is still to be seen; one kind of work; a page past the end.
  const missing = set({ only: 'missing' });
  assert.equal(missing.total, after.set.total - 2);
  assert.ok(!missing.works.some((w) => w.ref === ODYSSEY || w.ref === SHINING));
  const shorts = set({ kind: 'short' });
  assert.deepEqual([shorts.kind, shorts.total, shorts.set.total], ['short', after.set.kinds.short.total, after.set.total]);
  assert.ok(shorts.works.every((w) => w.kind === 'short'));
  assert.equal(set({ kind: 'trailer' }).kind, null, 'an unknown kind is all of them');
  assert.equal(set({ page: '999' }).page, 1);
  // The same film counts in every set it belongs to: Goldfinger for James Bond and for its director.
  const goldfinger = filmCatalogue().sets.get(BOND).works.find((w) => w.title === 'Goldfinger');
  await call('POST film/mark', ann, { space: seen, ref: goldfinger.ref, state: 'owned', date: 'yesterday' });
  const bond = call('GET film/set', ann, {}, { sp: seen, key: BOND, lang: 'en' });
  assert.deepEqual([bond.set.kind, bond.set.life, bond.set.seen], ['series', null, 1]);
  assert.ok(bond.works.find((w) => w.ref === goldfinger.ref).people[0].name, 'in a series every film names its director');
  const sets = call('GET film/sets', ann, {}, { sp: seen, by: 'series' });
  assert.ok(sets.started.some((s) => s.key === BOND));
  assert.deepEqual([sets.seen, sets.wanted], [3, 0]);
});

test('the sets belong to a collection of seen films and to its owner', () => {
  assert.throws(() => call('GET film/sets', ann, {}, { sp: discs }), { message: 'not_a_film_collection' });
  assert.throws(() => call('POST film/mark', ann, { space: discs, ref: ODYSSEY }), { message: 'not_a_film_collection' });
  assert.throws(() => call('GET film/sets', ben, {}, { sp: seen }), { message: 'collection_not_found' });
  assert.throws(() => call('GET film/set', ann, {}, { sp: seen, key: 'd:Q0' }), { message: 'set_not_found' });
  assert.throws(() => call('POST film/mark', ann, { space: seen, ref: 'wd:Q1' }), { message: 'work_not_found' });
});

/* ---------------- The poster of a series ---------------- */
test('a series ticked as seen gets its poster from TVmaze: by link, named, with its page, in the same change', async () => {
  const show = filmByRef(BREAKING_BAD);
  const asked = [];
  const tvmaze = (body, status = 200) => async (url) => (asked.push(String(url)), { ok: status === 200, status, json: async () => body });
  const poster = { image: { medium: 'https://static.tvmaze.com/uploads/images/medium_portrait/1/2.jpg' }, url: 'https://www.tvmaze.com/shows/169/breaking-bad' };
  const picture = { url: poster.image.medium, via: 'TVmaze', page: poster.url };
  const mark = (state, fetchImpl) => markFilm(ann, { space: seen, ref: BREAKING_BAD, state, date: '2026-12-25' }, { fetchImpl });
  assert.equal(await posterFor(show, tvmaze(poster)), null, 'switched off: nobody is asked');
  assert.equal(asked.length, 0);
  delete process.env.RARITYFOLIO_TVMAZE;
  try {
    assert.equal(await posterFor(show, tvmaze({}, 503)), undefined, 'silence is not "no poster"');
    assert.equal(asked.length, 2, 'a question that failed is asked once more, and no more than that');
    assert.equal(await posterFor(show, tvmaze({}, 404)), null, 'TVmaze does not know the series');
    assert.equal(asked.length, 3, '"no such series" is an answer: nothing to ask again');
    assert.equal(await posterFor(show, () => new Promise(() => {}), 20), undefined, 'an answer that does not come is not waited for');
    // A refusal or a broken connection the first time: the second question brings the poster.
    let tries = 0;
    const shaky = (url) => (++tries === 1 ? Promise.reject(new Error('socket hang up')) : tvmaze(poster)(url));
    assert.deepEqual(await posterFor(show, shaky), picture);
    assert.equal(tries, 2);
    // A failure that comes after the wait is over is not followed by another question.
    let slow = 0;
    const tardy = () => (slow++, new Promise((ok) => setTimeout(() => ok({ ok: false, status: 503, json: async () => ({}) }), 40)));
    assert.equal(await posterFor(show, tardy, 10), undefined);
    await new Promise((ok) => setTimeout(ok, 60));
    assert.equal(slow, 1);
    assert.deepEqual(await posterFor(show, tvmaze(poster)), picture);
    assert.equal(asked.at(-1), 'https://api.tvmaze.com/lookup/shows?imdb=tt0903747');
    assert.equal(await posterFor(filmByRef(ODYSSEY), tvmaze(poster)), null, 'a film has no poster to ask for');
    // Kept for later while TVmaze is silent: the item is made all the same, without a picture.
    const wanted = await mark('wanted', tvmaze({}, 503));
    assert.deepEqual([wanted.state, wanted.picture], ['wanted', null]);
    // Seen: the same item moves, and this time the poster comes with it.
    const done = await mark('owned', tvmaze(poster));
    assert.deepEqual([done.id, done.state, done.picture], [wanted.id, 'owned', { ...picture, credit: null }]);
    // It is there: a second tap asks nobody.
    const before = asked.length;
    assert.equal((await mark('owned', tvmaze(poster))).already, true);
    assert.equal(asked.length, before);
    // Found by name and saved from the list: the poster the same way, its own picture left alone.
    call('POST items/remove', ann, { id: done.id });
    const [hit] = (await call('GET items/find', ann, {}, { sp: seen, q: 'breaking bad' })).items;
    assert.deepEqual([hit.ref, hit.image], [BREAKING_BAD, null]);
    const found = await withPoster(ann, saveFound(ann, { space: seen, item: hit }), hit.set.catalog_ref, tvmaze(poster));
    assert.deepEqual(found.picture, { ...picture, credit: null });
    assert.equal((await withPoster(ann, found, hit.set.catalog_ref, tvmaze({ image: { medium: 'https://static.tvmaze.com/uploads/images/other.jpg' } }))).picture.url, poster.image.medium);
    call('POST items/remove', ann, { id: found.id });
  } finally {
    process.env.RARITYFOLIO_TVMAZE = 'off';
  }
});

/* ---------------- The template ---------------- */
test('the template of seen films: its fields, its short form and its search', () => {
  const list = call('GET collections', ann).presets;
  const p = list.find((x) => x.key === 'filmseen');
  assert.deepEqual([p.group, p.mark, p.name], ['media', 'film', ['Viděné filmy', 'Films I have seen']]);
  assert.deepEqual(PRESETS.filmseen.fields.map((x) => x[0]), ['director', 'seen_date', 'rating', 'genre', 'runtime', 'link']);
  assert.deepEqual(BRIEF.filmseen, ['director', 'seen_date', 'rating', '@year']);
  assert.deepEqual(findOf({ kind: 'custom', preset: 'filmseen' }), { mode: 'live', ask: 'Wikidata' });
  // What the search of the discs fills in has a field to land in here too.
  for (const key of ['director', 'genre', 'runtime', 'link']) assert.ok(PRESETS.films.fields.some((x) => x[0] === key), key);
});

test('guided photos of a seen film: the poster or the ticket, and where it was shown', { skip: !photoStepsFor }, () => {
  assert.deepEqual(photoStepsFor('filmseen', 'custom').map((x) => [x.role, x.title[1]]), [['front', 'The poster or the ticket'], ['detail', 'Where it was shown']]);
  assert.equal(photoStepsFor('films', 'custom').length, 4, 'the discs on the shelf keep the four views of any item');
});
