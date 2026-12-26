// Builds data/film-catalog.json.gz: the catalogue behind a collection of films one has seen
// (template "filmseen", server/film-sets.mjs). Its sets are what a film fan ticks off: everything
// by one director, a whole film series (James Bond, Studio Ghibli), the winners of an award.
//
// Source: Wikidata (CC0), asked through its SPARQL endpoint. Nothing else is read: no posters
// (those on Wikipedia are not free to reuse), and IMDb only as the id Wikidata holds for a
// series, which the app uses to ask TVmaze for its poster (server/films-lookup.mjs).
//   people   directors with at least MIN_FILMS films, the best known first (Wikipedia sitelinks),
//            up to --directors of them, and past that limit the creators of at least MIN_SHOWS
//            television series. A person is a set only when picked here: only then are all
//            their films asked for, and a set must be the whole of what they made.
//   works    films (also animated, anime and television films), short films and television
//            series, each only when some Wikipedia has a page on it: the films the picked people
//            directed, the series they created, the films of film series and of the AWARDS, and
//            whatever at least POPULAR Wikipedias write about, whoever made it, so that the
//            search knows the films everybody does. A series counts for its creator, not for
//            the directors of its episodes.
//   groups   film series (Wikidata's "part of the series") with MIN_GROUP to MAX_GROUP films
//            here, and the AWARDS below with their winners ("award received").
//
// Output: data/film-catalog.json.gz
//   { version, created, source,
//     people: [[qid, name, born, died, country, fame, names|0, set]],
//     groups: [[qid, kind, name, names|0]],
//     works:  [[qid, kind, title, year, fame, titles|0, [people], [groups], imdb|0]] }
//   kind of a work is 'f' (film), 'k' (short film) or 't' (television series); kind of a group
//   is 's' (film series) or 'w' (award). people and groups of a work are indexes into the lists
//   above. set is 1 for a person whose whole work is here. fame of a work is its number of
//   Wikipedia sitelinks, of a person the geometric mean of their own and those of their five
//   best known works together (it only orders the list of directors). names/titles
//   are { cs, de, es, fr, it, pl, ja } where the language has its own wording. imdb only for a
//   series.
//
// Usage: NODE_USE_ENV_PROXY=1 node scripts/film-catalog.mjs [--out data/] [--directors 3000] [--cache dir]
//   --cache keeps every answer on disk, so a run that Wikidata cut short carries on where it
//   stopped. The full build asks about two thousand questions (an hour).
import { writeFileSync, mkdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';
import { LANGS, arg, qid, chunks, values, labels, langVars, others, asker } from './wikidata.mjs';

const OUT = arg('out', 'data/');
const MAX_DIRECTORS = Number(arg('directors', 3000));
const sparql = asker({ cache: arg('cache', ''), agent: 'Rarityfolio/1.0 (film catalogue build; contact via promptstudio3000 on GitHub)' });

// "Instance of" → the kind of a work. Film, animated film, anime film, television film; short
// film; television series, miniseries, anime series, animated series, animated television series.
const FILMS = { Q11424: 'f', Q202866: 'f', Q20650540: 'f', Q506240: 'f', Q24862: 'k' };
const SHOWS = { Q5398426: 't', Q1259759: 't', Q63952888: 't', Q581714: 't', Q117467246: 't' };
const TYPES = { ...FILMS, ...SHOWS };
// Left out wherever it is found: pornographic film, as a genre.
const ADULT = 'Q185529';
// The awards whose winners make a set: those Wikidata files (nearly) in full. The Academy Awards
// for Best Picture, International Feature and Animated Feature, the Palme d'Or, the Golden Lion,
// the Golden Bear and the European Film Award for Best Film. Left out, as checked in December
// 2026: the Czech Lion for Best Film (24 of 32 winners), the Crystal Globe of Karlovy Vary (36 of
// some 58), the Golden Leopard (four of the last nine missing) and the Academy Award for Best
// Documentary Feature, which Wikidata often files with the producer instead of the film.
export const AWARDS = ['Q102427', 'Q105304', 'Q106800', 'Q179808', 'Q209459', 'Q154590', 'Q777921'];
const MIN_FILMS = 5;
const MIN_SHOWS = 3;
// A creator of series gets in past the --directors limit, but not one only a few Wikipedias know.
const MIN_CREATOR_FAME = 15;
const POPULAR = 15;
// A person needs this many works here to be a set, a film series this many films.
const MIN_SET = 4;
const MIN_GROUP = 3;
// "Part of the series" also files the 1,400 episodes of Tatort: that is a programme, not a set.
const MAX_GROUP = 150;
// Where a film has no title in English: the same wording for all languages, then the app's own.
const TITLE_LANGS = ['mul', ...LANGS];

/* ---------------- people ---------------- */
/** Who directed how many films that have a page, and who created how many series. */
async function candidates() {
  const films = new Map();
  // One type of film at a time: all of them in one question is more than Wikidata answers.
  for (const type of Object.keys(FILMS)) {
    const rows = await sparql(`SELECT ?p (COUNT(DISTINCT ?f) AS ?n) WHERE { ?f wdt:P31 wd:${type}; wdt:P57 ?p; wikibase:sitelinks ?sl . FILTER(?sl > 0) } GROUP BY ?p HAVING(COUNT(DISTINCT ?f) >= 2)`);
    for (const r of rows) films.set(qid(r.p), (films.get(qid(r.p)) || 0) + Number(r.n.value));
  }
  const shows = new Map();
  const rows = await sparql(
    `SELECT ?p (COUNT(DISTINCT ?f) AS ?n) WHERE { VALUES ?t { ${values(Object.keys(SHOWS))} } ?f wdt:P31 ?t; wdt:P170 ?p; wikibase:sitelinks ?sl . FILTER(?sl > 0) } GROUP BY ?p HAVING(COUNT(DISTINCT ?f) >= ${MIN_SHOWS})`,
  );
  for (const r of rows) shows.set(qid(r.p), Number(r.n.value));
  const real = (q) => /^Q\d+$/.test(q);
  return { directors: [...films].filter(([q, n]) => real(q) && n >= MIN_FILMS).map(([q]) => q), creators: [...shows.keys()].filter(real) };
}

/** The people whose whole work the catalogue holds: the best known directors, then creators of series. */
async function pickPeople() {
  const { directors, creators } = await candidates();
  const known = new Set(directors);
  const more = creators.filter((q) => !known.has(q));
  // How well known, and whether a person at all (a studio or a duo filed as one is not a set).
  const fame = new Map();
  for (const part of chunks([...directors, ...more], 400)) {
    const rows = await sparql(`SELECT ?p ?sl WHERE { VALUES ?p { ${values(part)} } ?p wdt:P31 wd:Q5; wikibase:sitelinks ?sl }`);
    for (const r of rows) fame.set(qid(r.p), Number(r.sl.value));
  }
  const rank = (list) => list.filter((q) => fame.has(q)).sort((a, b) => fame.get(b) - fame.get(a) || a.localeCompare(b));
  const best = rank(directors).slice(0, MAX_DIRECTORS);
  const picked = [...best, ...rank(more).filter((q) => fame.get(q) >= MIN_CREATOR_FAME)];
  console.log(`${directors.length} directors of ${MIN_FILMS}+ films, ${creators.length} creators of ${MIN_SHOWS}+ series; keeping the ${best.length} best known directors (down to ${fame.get(best.at(-1))} sitelinks) and ${picked.length - best.length} creators`);
  return { picked, links: fame };
}

/* ---------------- works ---------------- */
/** Which works to describe: those of the picked people, of series and awards, and the popular ones. */
async function workIds(picked) {
  const ids = new Set();
  const films = values(Object.keys(FILMS));
  const shows = values(Object.keys(SHOWS));
  let done = 0;
  // Two plain questions, not one with a UNION: that one Wikidata does not finish.
  for (const part of chunks(picked, 100)) {
    for (const [how, types] of [['P57', films], ['P170', shows]]) {
      const rows = await sparql(`SELECT DISTINCT ?f WHERE { VALUES ?p { ${values(part)} } ?f wdt:${how} ?p . ?f wdt:P31 ?t . VALUES ?t { ${types} } ?f wikibase:sitelinks ?sl . FILTER(?sl > 0) }`);
      for (const r of rows) ids.add(qid(r.f));
    }
    done += part.length;
    if (done % 500 === 0 || done === picked.length) console.log(`works of people: ${done} / ${picked.length}, ${ids.size} works`);
  }
  // Film series and awards: every member with a page, the sets are cut to size in the build.
  const groups = new Map();
  const member = (g, f, kind) => {
    if (!groups.has(g)) groups.set(g, { q: g, kind, works: new Set() });
    groups.get(g).works.add(f);
  };
  for (const type of Object.keys(FILMS)) {
    const rows = await sparql(`SELECT ?f ?s WHERE { ?f wdt:P31 wd:${type}; wdt:P179 ?s; wikibase:sitelinks ?sl . FILTER(?sl > 0) }`);
    for (const r of rows) member(qid(r.s), qid(r.f), 's');
  }
  for (const g of [...groups.values()]) if (g.works.size < MIN_GROUP || g.works.size > MAX_GROUP || !/^Q\d+$/.test(g.q)) groups.delete(g.q);
  const won = await sparql(`SELECT ?f ?a WHERE { VALUES ?a { ${values(AWARDS)} } ?f wdt:P166 ?a }`);
  for (const r of won) member(qid(r.a), qid(r.f), 'w');
  for (const g of groups.values()) for (const f of g.works) ids.add(f);
  for (const type of Object.keys(TYPES)) {
    const rows = await sparql(`SELECT ?f WHERE { ?f wdt:P31 wd:${type}; wikibase:sitelinks ?sl . FILTER(?sl >= ${POPULAR}) }`);
    for (const r of rows) ids.add(qid(r.f));
  }
  console.log(`${ids.size} works to describe, ${groups.size} film series and awards`);
  return { ids: [...ids].filter((q) => /^Q\d+$/.test(q)).sort(), groups: [...groups.values()] };
}

/** What Wikidata says of each work: kind, title, year, fame, who directed or created it. */
async function worksOf(ids) {
  const works = new Map();
  let done = 0;
  for (const part of chunks(ids, 250)) {
    const list = values(part);
    const rows = await sparql(
      `SELECT ?f ?t ?sl ?name ?imdb ?adult ${TITLE_LANGS.map((l) => '?' + l).join(' ')} WHERE { VALUES ?f { ${list} } VALUES ?t { ${values(Object.keys(TYPES))} }
        ?f wdt:P31 ?t; wikibase:sitelinks ?sl .
        OPTIONAL { ?f rdfs:label ?name . FILTER(LANG(?name)="en") }
        OPTIONAL { ?f rdfs:label ?mul . FILTER(LANG(?mul)="mul") }
        OPTIONAL { ?f wdt:P345 ?imdb }
        OPTIONAL { ?f wdt:P136 ?adult . FILTER(?adult = wd:${ADULT}) }
        ${labels('f')} }`,
    );
    for (const r of rows) {
      const q = qid(r.f);
      let w = works.get(q);
      if (!w) {
        const title = (r.name || TITLE_LANGS.map((l) => r[l]).find(Boolean))?.value || null;
        w = { q, kinds: new Set(), title, titles: title ? others(r, title) : 0, year: null, fame: Number(r.sl.value), imdb: r.imdb?.value || null, adult: false, directors: [], creators: [] };
        works.set(q, w);
      }
      w.kinds.add(TYPES[qid(r.t)]);
      if (r.adult) w.adult = true;
    }
    // The first release; a series has a first broadcast or a start instead.
    for (const date of ['P577', 'P580']) {
      const years = await sparql(`SELECT ?f (MIN(YEAR(?d)) AS ?y) WHERE { VALUES ?f { ${list} } ?f wdt:${date} ?d } GROUP BY ?f`);
      for (const r of years) {
        const w = works.get(qid(r.f));
        if (w && r.y) w.year = Math.min(w.year ?? 9999, Number(r.y.value));
      }
    }
    for (const [how, list2] of [['P57', 'directors'], ['P170', 'creators']]) {
      const makers = await sparql(`SELECT ?f ?p WHERE { VALUES ?f { ${list} } ?f wdt:${how} ?p }`);
      for (const r of makers) {
        const w = works.get(qid(r.f));
        if (w && /^Q\d+$/.test(qid(r.p)) && !w[list2].includes(qid(r.p))) w[list2].push(qid(r.p));
      }
    }
    done += part.length;
    if (done % 5000 === 0 || done === ids.length) console.log(`works: ${done} / ${ids.length}`);
  }
  const out = [];
  let untitled = 0;
  let adult = 0;
  for (const w of works.values()) {
    if (w.adult) adult++;
    else if (!w.title) untitled++;
    else {
      // A short film stays one whatever else it is called; a film that is also filed as a series is a film.
      const kind = w.kinds.has('k') ? 'k' : w.kinds.has('f') ? 'f' : 't';
      out.push({ q: w.q, kind, title: w.title, titles: w.titles, year: w.year, fame: w.fame, imdb: kind === 't' ? w.imdb : null, people: kind === 't' ? w.creators : w.directors });
    }
  }
  console.log(`${out.length} works with a title (${untitled} without one, ${adult} adult films left out)`);
  return out;
}

/* ---------------- names ---------------- */
async function peopleOf(ids) {
  const out = new Map();
  for (const part of chunks(ids, 300)) {
    const rows = await sparql(
      `SELECT ?p ?name ?mul ?born ?died ?cc ${langVars} WHERE { VALUES ?p { ${values(part)} }
        OPTIONAL { ?p rdfs:label ?name . FILTER(LANG(?name)="en") }
        OPTIONAL { ?p rdfs:label ?mul . FILTER(LANG(?mul)="mul") }
        OPTIONAL { ?p wdt:P569 ?b . BIND(YEAR(?b) AS ?born) }
        OPTIONAL { ?p wdt:P570 ?d . BIND(YEAR(?d) AS ?died) }
        OPTIONAL { ?p wdt:P27 ?c . ?c wdt:P297 ?cc }
        ${labels('p')} }`,
    );
    for (const r of rows) {
      const q = qid(r.p);
      // A name that is the same in every language is kept once, as "mul".
      const name = (r.name || r.mul)?.value;
      if (out.has(q) || !name) continue;
      out.set(q, { q, name, born: r.born ? Number(r.born.value) : null, died: r.died ? Number(r.died.value) : null, country: r.cc?.value || null, names: others(r, name) });
    }
  }
  return out;
}

async function groupNames(groups) {
  const names = new Map();
  for (const part of chunks(groups.map((g) => g.q), 300)) {
    const rows = await sparql(
      `SELECT ?g ?name ?mul ${langVars} WHERE { VALUES ?g { ${values(part)} }
        OPTIONAL { ?g rdfs:label ?name . FILTER(LANG(?name)="en") }
        OPTIONAL { ?g rdfs:label ?mul . FILTER(LANG(?mul)="mul") }
        ${labels('g')} }`,
    );
    for (const r of rows) {
      // "list of Pixar films" is Wikidata's name for the list; the set is "Pixar films".
      const plain = (r.name || r.mul)?.value.replace(/^list of /i, '');
      const name = plain && plain[0].toUpperCase() + plain.slice(1);
      if (name && !names.has(qid(r.g))) names.set(qid(r.g), { name, names: others(r, name) });
    }
  }
  return groups.filter((g) => names.has(g.q)).map((g) => ({ q: g.q, kind: g.kind, works: [...g.works], ...names.get(g.q) }));
}

/* ---------------- build ---------------- */
/**
 * The catalogue from what Wikidata answered: `people` (peopleOf, a Map; `links` of a person is
 * the number of Wikipedias with a page on them), `picked` the ids of those whose whole work was
 * asked for, `works` (worksOf) and `groups` (groupNames). Pure, so the rules below are tested
 * without the network.
 */
export function buildCatalogue(people, picked, works, groups, created = new Date().toISOString().slice(0, 10)) {
  const byId = new Map(works.map((w) => [w.q, w]));
  // A film series or an award is a set with enough of its films here.
  const keptGroups = groups
    .map((g) => ({ ...g, works: g.works.filter((q) => byId.has(q) && (g.kind === 'w' || byId.get(q).kind !== 't')) }))
    .filter((g) => g.works.length >= (g.kind === 'w' ? 1 : MIN_GROUP));
  // A person is a set when picked, known by name, and with enough works here.
  const made = new Map();
  for (const w of works) for (const p of w.people) made.set(p, [...(made.get(p) || []), w]);
  const sets = new Set([...picked].filter((p) => people.has(p) && (made.get(p) || []).length >= MIN_SET));
  // What stays: the works of a set, and those everybody knows.
  const inGroup = new Map();
  for (const g of keptGroups) for (const q of g.works) inGroup.set(q, [...(inGroup.get(q) || []), g.q]);
  const kept = works
    .filter((w) => w.fame >= POPULAR || inGroup.has(w.q) || w.people.some((p) => sets.has(p)))
    .sort((a, b) => b.fame - a.fame || (a.year ?? 9999) - (b.year ?? 9999) || a.q.localeCompare(b.q));
  // Everybody named by a kept work is listed. How well known a person is as a maker of films:
  // their own name and their five best known works, multiplied, so that it takes both. The works
  // alone put the co-directors of Disney's classics above Hitchcock, the name alone a singer who
  // shot a few films above Kurosawa.
  const named = [...new Set(kept.flatMap((w) => w.people))].filter((p) => people.has(p));
  const fameOf = (p) =>
    Math.round(
      Math.sqrt(
        (people.get(p).links || 1) *
          (made.get(p) || [])
            .map((w) => w.fame)
            .sort((a, b) => b - a)
            .slice(0, 5)
            .reduce((n, x) => n + x, 0),
      ),
    );
  const listed = named
    .map((p) => ({ ...people.get(p), fame: fameOf(p), set: sets.has(p) ? 1 : 0 }))
    .sort((a, b) => b.set - a.set || b.fame - a.fame || a.q.localeCompare(b.q));
  const personIdx = new Map(listed.map((p, i) => [p.q, i]));
  const groupIdx = new Map(keptGroups.map((g, i) => [g.q, i]));
  return {
    version: 1,
    created,
    source: 'Wikidata (CC0)',
    people: listed.map((p) => [p.q, p.name, p.born, p.died, p.country, p.fame, p.names, p.set]),
    groups: keptGroups.map((g) => [g.q, g.kind, g.name, g.names]),
    works: kept.map((w) => [
      w.q,
      w.kind,
      w.title,
      w.year,
      w.fame,
      w.titles,
      w.people.filter((p) => personIdx.has(p)).map((p) => personIdx.get(p)),
      (inGroup.get(w.q) || []).map((g) => groupIdx.get(g)),
      w.imdb || 0,
    ]),
  };
}

async function main() {
  const { picked, links } = await pickPeople();
  const { ids, groups } = await workIds(picked);
  const works = await worksOf(ids);
  const people = await peopleOf([...new Set(works.flatMap((w) => w.people))]);
  for (const [q, p] of people) p.links = links.get(q) || 0;
  const cat = buildCatalogue(people, new Set(picked), works, await groupNames(groups));
  mkdirSync(OUT, { recursive: true });
  const gz = gzipSync(JSON.stringify(cat), { level: 9 });
  writeFileSync(join(OUT, 'film-catalog.json.gz'), gz);
  const n = (k) => cat.works.filter((w) => w[1] === k).length;
  console.log(
    `${cat.people.filter((p) => p[7]).length} people with a set (${cat.people.length} named), ${cat.works.length} works (${n('f')} films, ${n('k')} short films, ${n('t')} series), ` +
      `${cat.groups.filter((g) => g[1] === 's').length} film series, ${cat.groups.filter((g) => g[1] === 'w').length} awards → ${(gz.length / 1e6).toFixed(2)} MB`,
  );
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) await main();
