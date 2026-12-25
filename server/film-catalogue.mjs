// Film catalogue of the "Films I've seen" collection, offline.
// data/film-catalog.json.gz is built by scripts/film-catalog.mjs from Wikidata (CC0): the best
// known directors with all their films, the creators of television series with theirs, film
// series, the winners of the main awards, and the films and series everybody knows. Nothing is
// fetched at run time and the catalogue has no pictures.
//
// What it answers, all from memory:
//   searchFilms     what the collector types: a title ("vertigo"), a director ("hitchcock") or both
//   searchFilmSets  directors, film series and awards by name, for the sets (server/film-sets.mjs)
//   filmByRef       one work by its reference ("wd:Q202548")
import { readFileSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { hay, termsOf, has, nameIn } from './catalogue-text.mjs';

const FILE = new URL('../data/film-catalog.json.gz', import.meta.url);
/** The kinds of works, as the catalogue files them → as the app names them. */
export const FILM_KINDS = { f: 'film', k: 'short', t: 'series' };
/** The kinds of sets, as the app names them → the list of the catalogue that holds them. */
const LISTS = { director: 'directors', series: 'series', award: 'awards' };
export const setKind = (by) => (LISTS[by] ? by : 'director');

let cat = null;
/** The catalogue in memory; `file` only for tests. An absent file is an empty catalogue. */
export function filmCatalogue(file = FILE) {
  if (cat && file === FILE) return cat;
  const out = { people: [], directors: [], series: [], awards: [], works: [], byRef: new Map(), sets: new Map(), created: null, version: 0 };
  if (!existsSync(file)) return out;
  const raw = JSON.parse(gunzipSync(readFileSync(file)));
  Object.assign(out, { created: raw.created || null, version: raw.version || 0 });
  // Everybody a work names; a set only those whose whole work the catalogue holds.
  for (const [q, name, born, died, country, fame, names, set] of raw.people) {
    const p = { key: 'd:' + q, kind: 'director', q, name, born, died, country, fame, names: names || null, set: !!set, works: [] };
    out.people.push(p);
    if (!p.set) continue;
    out.directors.push(p);
    out.sets.set(p.key, p);
  }
  const groups = raw.groups.map(([q, kind, name, names]) => {
    const g = { key: (kind === 'w' ? 'w:' : 's:') + q, kind: kind === 'w' ? 'award' : 'series', q, name, names: names || null, fame: 0, works: [] };
    out[kind === 'w' ? 'awards' : 'series'].push(g);
    out.sets.set(g.key, g);
    return g;
  });
  for (const [q, kind, title, year, fame, titles, people, inGroups, imdb] of raw.works) {
    const w = { q, ref: 'wd:' + q, kind, title, year, fame, titles: titles || null, people: people.map((i) => out.people[i]), groups: inGroups.map((i) => groups[i]), imdb: imdb || null };
    out.works.push(w);
    out.byRef.set(w.ref, w);
    for (const p of w.people) p.works.push(w);
    for (const g of w.groups) g.works.push(w);
  }
  // A director's films the best known first; a film series and an award in the order of the years.
  const famous = (a, b) => b.fame - a.fame || (a.year ?? 9999) - (b.year ?? 9999) || a.q.localeCompare(b.q);
  const inTime = (a, b) => (a.year ?? 9999) - (b.year ?? 9999) || a.q.localeCompare(b.q);
  for (const p of out.directors) p.works.sort(famous);
  for (const g of groups) {
    g.works.sort(inTime);
    // The fame of a series is that of its five best known films, like a director's.
    g.fame = g.works.map((w) => w.fame).sort((a, b) => b - a).slice(0, 5).reduce((n, x) => n + x, 0);
  }
  const known = (a, b) => b.fame - a.fame || a.q.localeCompare(b.q);
  out.directors.sort(known);
  out.series.sort(known);
  out.awards.sort(known);
  if (file === FILE) cat = out;
  return out;
}
/** For tests: forget the loaded catalogue. */
export const resetFilmCatalogue = () => (cat = null);

/** "1899–1980" for a director. */
export const lifeOf = (p) => (p.born != null ? p.born + '–' + (p.died ?? '') : null);

/**
 * A work as the app shows it. Who directed a film (created a series) comes with the key of their
 * set where they have one; `imdb` is a link by the id Wikidata holds, IMDb's data are not read.
 */
export function filmView(w, lang = 'en') {
  return {
    ref: w.ref,
    kind: FILM_KINDS[w.kind] || 'film',
    title: nameIn(w, lang, w.title),
    // The English title too where the collector's language words it differently.
    original: nameIn(w, lang, w.title) !== w.title ? w.title : null,
    year: w.year ?? null,
    people: w.people.map((p) => ({ name: nameIn(p, lang), key: p.set ? p.key : null })),
    groups: w.groups.map((g) => ({ name: nameIn(g, lang), key: g.key, kind: g.kind })),
    url: 'https://www.wikidata.org/wiki/' + w.q,
    imdb: w.imdb && /^tt\d+$/.test(w.imdb) ? 'https://www.imdb.com/title/' + w.imdb + '/' : null,
    imdb_id: w.imdb && /^tt\d+$/.test(w.imdb) ? w.imdb : null,
  };
}

export const filmByRef = (ref, c = filmCatalogue()) => c.byRef.get(String(ref ?? '')) || null;

const titleHay = (w) => (w.hay ??= hay(w.title, w.titles));
const nameHay = (s) => (s.hay ??= hay(s.name, s.names));

/**
 * Search as the collector types: every word must be found, in the title (in any of the app's
 * languages) or in the name of who made it. The works everybody knows come first, so "alien"
 * offers the film of 1979 before its sequels, and "kubrick" his best known films.
 */
export function searchFilms({ q = '', limit = 12 } = {}, c = filmCatalogue()) {
  const terms = termsOf(q);
  if (!terms) return { total: 0, works: [] };
  const whole = '\n ' + terms.join(' ') + ' \n';
  // Which words a person's name answers, once per person.
  const byPerson = new Map();
  const named = (p) => byPerson.get(p) || (byPerson.set(p, terms.map((w) => has(nameHay(p), w))), byPerson.get(p));
  const out = [];
  for (const w of c.works) {
    const text = titleHay(w);
    let inTitle = 0;
    let ok = true;
    for (let i = 0; i < terms.length; i++) {
      if (has(text, terms[i])) inTitle++;
      else if (!w.people.some((p) => named(p)[i])) {
        ok = false;
        break;
      }
    }
    // The title typed in full ("the birds") beats a work that only mentions it.
    if (ok) out.push([w, w.fame + (inTitle === terms.length && text.includes(whole) ? 1000 : 0)]);
  }
  out.sort((a, b) => b[1] - a[1] || (a[0].year ?? 9999) - (b[0].year ?? 9999) || a[0].q.localeCompare(b[0].q));
  return { total: out.length, works: out.slice(0, limit).map(([w]) => w) };
}

/** Directors, film series or awards by name; without a name the best known ones. */
export function searchFilmSets({ q = '', by = 'director', limit = 40 } = {}, c = filmCatalogue()) {
  const list = c[LISTS[setKind(by)]];
  const terms = termsOf(q);
  if (!terms) return { total: list.length, sets: list.slice(0, limit) };
  const hits = list.filter((s) => terms.every((w) => has(nameHay(s), w)));
  return { total: hits.length, sets: hits.slice(0, limit) };
}

/**
 * A work in the shape every search by name answers with (server/find.mjs). `set` replaces what the
 * form holds, `fill` only fills what is still empty. No picture: the catalogue has none.
 */
export function foundSeenFilm(v) {
  const known = (o) => Object.fromEntries(Object.entries(o).filter(([, x]) => x != null && x !== ''));
  const by = v.people.map((p) => p.name);
  return {
    kind: 'film',
    ref: v.ref,
    title: v.title,
    sub: [v.original, v.year, by.slice(0, 2).join(', ')].filter((x) => x != null && x !== ''),
    image: null,
    source: 'Wikidata',
    url: v.url,
    set: { title: v.title, catalog_ref: v.ref },
    fill: known({ year_from: v.year, f_director: by.join(', '), f_link: v.url }),
  };
}
