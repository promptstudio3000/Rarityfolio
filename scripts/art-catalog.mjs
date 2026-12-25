#!/usr/bin/env node
// Art catalogue for the "Art I've seen" collection; read by server/art-catalogue.mjs.
// Source: Wikidata (CC0), nothing else and no key. Pictures are not downloaded: a work keeps the
// name of its file on Wikimedia Commons and the app links it (works in the public domain only
// have one there, so an artist still in copyright simply has no picture).
//
// What gets in:
//   artists  painters with at least MIN_PAINTINGS paintings and sculptors with at least
//            MIN_SCULPTURES sculptures in Wikidata whose occupation is an artist's, the best
//            known first (Wikipedia sitelinks), up to --artists of them, less the SKIP list
//   works    their paintings and sculptures (frescoes, altarpieces, statues, busts and reliefs
//            too; no prints or drawings) that can be seen somewhere: the work has a collection
//            it is still in (no end date) or a location, and that place has coordinates, stands
//            in a country of today, was not dissolved and is not a town or a country (those
//            carry a population). Old dealers' stock, wartime depots and private collections
//            fall out this way. A work whose authorship Wikidata
//            marks as attributed, disputed or former is left out: a set is what the artist made.
//   museums  those places: name, country, coordinates
//
// An artist's `fame` in the output weighs the person against the art: the geometric mean of the
// person's sitelinks and those of the works. A statesman who painted on Sundays stays in, far
// below Rembrandt, and so does a painter of a thousand pictures nobody wrote about.
//
// Output: data/art-catalog.json.gz
//   { version, created, source, images,
//     artists: [[qid, name, born, died, country, fame, names|0]],
//     museums: [[qid, name, country, lat, lon, names|0]],
//     works:   [[qid, artist, kind, title, year, museum, image, inventory, fame, titles|0]] }
//   artist and museum are indexes into the lists above; kind is 'p' (painting) or 's' (sculpture);
//   names/titles are { cs, de, es, fr, it, pl, ja } where the language has its own wording.
//
// Usage: NODE_USE_ENV_PROXY=1 node scripts/art-catalog.mjs [--out data/] [--artists 1500] [--cache dir]
//   --cache keeps every answer on disk, so a run that Wikidata cut short carries on where it
//   stopped, and a later run with more artists asks only for the new ones. The full build asks
//   Wikidata about 250 questions and takes about a quarter of an hour.
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const arg = (name, dflt) => {
  const i = process.argv.indexOf('--' + name);
  return i > 0 ? process.argv[i + 1] : dflt;
};
const OUT = arg('out', 'data/');
const MAX_ARTISTS = Number(arg('artists', 1500));
const CACHE = arg('cache', '');
const MIN_PAINTINGS = 10;
const MIN_SCULPTURES = 8;
// An artist needs this many works that can be seen somewhere to be a set.
const MIN_SET = 5;
export const IMAGES = 'https://commons.wikimedia.org/wiki/Special:FilePath/';
const LANGS = ['cs', 'de', 'es', 'fr', 'it', 'pl', 'ja'];
const PAINTING = 'Q3305213';
const SCULPTURE = 'Q860861';
// What Wikidata calls the works: Michelangelo's David is a "statue", the Sistine ceiling a "fresco".
// Prints and drawings stay out: a print hangs in twenty museums at once.
const PAINTINGS = [PAINTING, 'Q18761202', 'Q22669139', 'Q21281546', 'Q12043905', 'Q79218', 'Q15711026', 'Q848330', 'Q1964917'];
const SCULPTURES = [SCULPTURE, 'Q179700', 'Q245117', 'Q241045', 'Q837249', 'Q928357', 'Q2293362'];
// Occupations that make someone an artist here: painter, sculptor, printmaker, graphic artist,
// drawer, visual artist, artist, illustrator. A monarch or a poet whose portraits are filed under
// their name as "creator" is not a set.
const OCCUPATIONS = ['Q1028181', 'Q1281618', 'Q11569986', 'Q1925963', 'Q15296811', 'Q3391743', 'Q483501', 'Q644687'];
// Countries Wikidata gives without an ISO code that stand for one.
const COUNTRIES = { Q29999: 'NL', Q55: 'NL' };
// People with enough paintings under their name who are no set to offer.
const SKIP = new Set(['Q352']);
const UA = { 'User-Agent': 'Rarityfolio/1.0 (art catalogue build; contact via promptstudio3000 on GitHub)' };

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** One SPARQL query (POST, so a long VALUES list fits), retried when Wikidata is busy. */
async function sparql(query, keep = true) {
  const file = CACHE && keep ? join(CACHE, createHash('sha1').update(query).digest('hex') + '.json') : null;
  if (file && existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
  for (let i = 0; ; i++) {
    let r = null;
    try {
      r = await fetch('https://query.wikidata.org/sparql', {
        method: 'POST',
        headers: { ...UA, Accept: 'application/sparql-results+json', 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'query=' + encodeURIComponent(query),
        signal: AbortSignal.timeout(90000),
      });
      if (r.ok) {
        // A query cut by the 60 s limit answers 200 with a broken body: JSON.parse throws and we retry.
        const rows = JSON.parse(await r.text()).results.bindings;
        if (file) writeFileSync(file, JSON.stringify(rows));
        await sleep(600);
        return rows;
      }
    } catch (err) {
      if (i >= 5) throw err;
    }
    if (i >= 5) throw new Error('Wikidata → ' + (r ? r.status : 'no answer'));
    await sleep(r?.status === 429 ? 30000 : 4000 * (i + 1));
  }
}
const qid = (b) => b?.value.slice(b.value.lastIndexOf('/') + 1);
const chunks = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));
const values = (ids) => ids.map((q) => 'wd:' + q).join(' ');
const labels = (v) => LANGS.map((l) => `OPTIONAL { ?${v} rdfs:label ?${l} . FILTER(LANG(?${l})="${l}") }`).join(' ');
/** { cs: …, ja: … } of the languages whose wording differs from the main one, or 0. */
function others(row, main) {
  const out = {};
  for (const l of LANGS) if (row[l] && row[l].value !== main) out[l] = row[l].value;
  return Object.keys(out).length ? out : 0;
}

/* ---------------- artists ---------------- */
async function artistCounts(type, min) {
  const rows = await sparql(`SELECT ?a (COUNT(?w) AS ?n) WHERE { ?w wdt:P31 wd:${type}; wdt:P170 ?a } GROUP BY ?a HAVING(COUNT(?w) >= ${min})`);
  return new Map(rows.map((r) => [qid(r.a), Number(r.n.value)]));
}

async function pickArtists() {
  const paintings = await artistCounts(PAINTING, MIN_PAINTINGS);
  const sculptures = await artistCounts(SCULPTURE, MIN_SCULPTURES);
  const ids = [...new Set([...paintings.keys(), ...sculptures.keys()])];
  console.log(`${paintings.size} painters, ${sculptures.size} sculptors with enough works`);
  // Fame and whether it is a person at all (anonymous masters, workshops and "unknown" are not sets).
  const fame = new Map();
  for (const part of chunks(ids, 400)) {
    const rows = await sparql(
      `SELECT DISTINCT ?a ?sl WHERE { VALUES ?a { ${values(part)} } VALUES ?o { ${values(OCCUPATIONS)} } ?a wdt:P31 wd:Q5; wdt:P106 ?o; wikibase:sitelinks ?sl }`,
    );
    for (const r of rows) if (!SKIP.has(qid(r.a))) fame.set(qid(r.a), Number(r.sl.value));
  }
  const picked = [...fame.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, MAX_ARTISTS)
    .map(([q]) => q);
  console.log(`${fame.size} of them are artists; keeping the ${picked.length} best known (down to ${fame.get(picked.at(-1))} sitelinks)`);
  const out = [];
  for (const part of chunks(picked, 150)) {
    const rows = await sparql(
      `SELECT ?a ?name ?mul ?born ?died ?cc ${LANGS.map((l) => '?' + l).join(' ')} WHERE { VALUES ?a { ${values(part)} }
        OPTIONAL { ?a rdfs:label ?name . FILTER(LANG(?name)="en") }
        OPTIONAL { ?a rdfs:label ?mul . FILTER(LANG(?mul)="mul") }
        OPTIONAL { ?a wdt:P569 ?b . BIND(YEAR(?b) AS ?born) }
        OPTIONAL { ?a wdt:P570 ?d . BIND(YEAR(?d) AS ?died) }
        OPTIONAL { ?a wdt:P27 ?c . ?c wdt:P297 ?cc }
        ${labels('a')} }`,
    );
    const seen = new Set();
    for (const r of rows) {
      const q = qid(r.a);
      // A name that is the same in every language is kept once, as "mul" (Albrecht Dürer).
      const name = (r.name || r.mul)?.value;
      if (seen.has(q) || !name) continue;
      seen.add(q);
      out.push({ q, name, born: r.born ? Number(r.born.value) : null, died: r.died ? Number(r.died.value) : null, country: r.cc?.value || null, fame: fame.get(q), names: others(r, name) });
    }
  }
  return out.sort((a, b) => b.fame - a.fame || a.q.localeCompare(b.q));
}

/* ---------------- works ---------------- */
// Raise when the query below changes: the answers kept by --cache are per artist under this number.
const WORKS_QUERY = 3;
// Where a work has no title in the app's languages: the same wording for all, then the languages
// of the museums that describe their own holdings (Dutch, Norwegian, Swedish, Danish…).
const TITLE_LANGS = ['mul', 'nl', 'nb', 'sv', 'da', 'pt', 'ru', 'fi', 'hu'];

/** Every row Wikidata has for the works of these artists, per artist; kept on disk by --cache. */
async function workRows(ids) {
  const file = (q) => join(CACHE, `works-${WORKS_QUERY}-${q}.json`);
  const out = new Map();
  const ask = [];
  for (const q of ids) {
    if (CACHE && existsSync(file(q))) out.set(q, JSON.parse(readFileSync(file(q), 'utf8')));
    else ask.push(q);
  }
  let done = ids.length - ask.length;
  for (const part of chunks(ask, 12)) {
    const rows = await sparql(
      `SELECT ?w ?a ?t ?title ?year ?img ?c ?loc ?inv ?sl ${LANGS.map((l) => '?' + l).join(' ')} WHERE {
        VALUES ?a { ${values(part)} } VALUES ?t { ${values([...PAINTINGS, ...SCULPTURES])} }
        ?w p:P170 ?by . ?by ps:P170 ?a; a wikibase:BestRank .
        FILTER NOT EXISTS { ?by pq:P5102 [] } FILTER NOT EXISTS { ?by pq:P1480 [] }
        ?w wdt:P31 ?t; wikibase:sitelinks ?sl .
        OPTIONAL { ?w rdfs:label ?title . FILTER(LANG(?title)="en") }
        OPTIONAL { ?w wdt:P571 ?d . BIND(YEAR(?d) AS ?year) }
        OPTIONAL { ?w wdt:P18 ?img }
        OPTIONAL { ?w p:P195 ?s . ?s ps:P195 ?c . FILTER NOT EXISTS { ?s pq:P582 [] } }
        OPTIONAL { ?w wdt:P276 ?loc }
        OPTIONAL { ?w wdt:P217 ?inv }
        ${labels('w')} }`,
      false,
    );
    for (const q of part) out.set(q, []);
    for (const r of rows) out.get(qid(r.a))?.push(r);
    if (CACHE) for (const q of part) writeFileSync(file(q), JSON.stringify(out.get(q)));
    done += part.length;
    console.log(`works: ${done} / ${ids.length} artists`);
  }
  return out;
}

async function worksOf(artists) {
  const works = new Map();
  const rowsOf = await workRows(artists.map((a) => a.q));
  for (const a of artists) {
    for (const r of rowsOf.get(a.q)) {
      const q = qid(r.w);
      let w = works.get(q);
      if (!w) {
        const title = r.title?.value || LANGS.map((l) => r[l]?.value).find(Boolean) || null;
        w = { q, artist: qid(r.a), kind: SCULPTURES.includes(qid(r.t)) ? 's' : 'p', title, year: r.year ? Number(r.year.value) : null, image: null, inv: null, fame: Number(r.sl.value), titles: title ? others(r, title) : 0, places: [] };
        works.set(q, w);
      }
      if (!w.image && r.img) w.image = decodeURIComponent(r.img.value.slice(r.img.value.lastIndexOf('/') + 1));
      if (!w.inv && r.inv && r.inv.value.length <= 40) w.inv = r.inv.value;
      // The collection it is in comes before a plain location (which may be a room or a city).
      for (const [p, first] of [[r.c, true], [r.loc, false]]) {
        const place = qid(p);
        if (place && !w.places.some((x) => x.q === place)) w.places.push({ q: place, first });
      }
    }
  }
  // Works left without a title get one more chance in other languages.
  const untitled = [...works.values()].filter((w) => !w.title);
  for (const part of chunks(untitled, 300)) {
    const rows = await sparql(
      `SELECT ?w ?l WHERE { VALUES ?w { ${values(part.map((w) => w.q))} } ?w rdfs:label ?l . FILTER(LANG(?l) IN (${TITLE_LANGS.map((l) => `"${l}"`).join(',')})) }`,
    );
    const found = new Map();
    for (const r of rows) {
      const at = TITLE_LANGS.indexOf(r.l['xml:lang']);
      const had = found.get(qid(r.w));
      if (at >= 0 && (!had || at < had[0])) found.set(qid(r.w), [at, r.l.value]);
    }
    for (const w of part) w.title = found.get(w.q)?.[1] || null;
  }
  const out = [...works.values()].filter((w) => w.title);
  console.log(`${works.size} works, ${untitled.length} without a title in the app's languages, ${works.size - out.length} left out for having none`);
  return out;
}

/* ---------------- museums ---------------- */
/**
 * The places the works name, as far as one can go there: it has coordinates, stands in a country
 * of today (which leaves out a wartime depot in "allied-occupied Germany" and a museum planned by
 * the "German Reich"), was not dissolved and is no town or country (those carry a population).
 * `museum` says whether Wikidata calls it a museum; `parent` what it is part of.
 */
async function museumsOf(works) {
  const out = new Map();
  const asked = new Set();
  let ids = [...new Set(works.flatMap((w) => w.places.map((p) => p.q)))];
  // A second round for what those places are part of (the Louvre of its departments).
  for (let round = 0; round < 2 && ids.length; round++) {
    for (const part of chunks(ids, 200)) {
      const rows = await sparql(
        `SELECT ?m ?name ?mul ?c ?cc ?lat ?lon ?parent ?museum ${LANGS.map((l) => '?' + l).join(' ')} WHERE { VALUES ?m { ${values(part)} }
        ?m p:P625/psv:P625 ?pos . ?pos wikibase:geoLatitude ?lat; wikibase:geoLongitude ?lon .
        FILTER NOT EXISTS { ?m wdt:P1082 [] } FILTER NOT EXISTS { ?m wdt:P576 [] }
        OPTIONAL { ?m rdfs:label ?name . FILTER(LANG(?name)="en") }
        OPTIONAL { ?m rdfs:label ?mul . FILTER(LANG(?mul)="mul") }
        OPTIONAL { ?m wdt:P17 ?c . OPTIONAL { ?c wdt:P297 ?cc } }
        OPTIONAL { ?m wdt:P361 ?parent }
        BIND(EXISTS { ?m wdt:P31/wdt:P279* wd:Q33506 } AS ?museum)
        ${labels('m')} }`,
      );
      for (const r of rows) {
        const q = qid(r.m);
        const name = (r.name || r.mul)?.value;
        const country = r.cc?.value || COUNTRIES[qid(r.c)] || null;
        if (!name || !country) continue;
        const had = out.get(q);
        // One row per country and parent: a place between two keeps the first that counts.
        if (had) {
          had.parents.add(qid(r.parent));
          continue;
        }
        out.set(q, {
          q,
          name,
          country,
          lat: Math.round(Number(r.lat.value) * 1e4) / 1e4,
          lon: Math.round(Number(r.lon.value) * 1e4) / 1e4,
          museum: r.museum.value === 'true',
          parents: new Set([qid(r.parent)]),
          names: others(r, name),
        });
      }
    }
    for (const q of ids) asked.add(q);
    ids = [...new Set([...out.values()].flatMap((m) => [...m.parents]))].filter((q) => q && !asked.has(q));
  }
  for (const m of out.values()) m.parents = [...m.parents].filter(Boolean);
  return out;
}

/* ---------------- build ---------------- */
/**
 * The catalogue from what Wikidata answered: `artists` (pickArtists), `all` their works with every
 * place each one names (worksOf) and `places`, those of the places that can be found on a map
 * (museumsOf). Pure, so the rules below are tested without the network.
 */
export function buildCatalogue(artists, all, places, created = new Date().toISOString().slice(0, 10)) {
  // A work is kept when one of its places can be found on a map. Where it hangs comes before who
  // owns it (a city's painting on loan to a museum is seen in the museum, and a state collection
  // has many houses), but only when that location is a museum, or a place other works name as
  // their collection: a room with coordinates is not a place to go to. What is no museum itself
  // but part of one counts as that museum (the Louvre's Department of Paintings is the Louvre).
  const holders = new Set(all.flatMap((w) => w.places.filter((p) => p.first).map((p) => p.q)));
  const whole = (q) => {
    const m = places.get(q);
    const parent = m.museum ? null : m.parents.find((p) => places.get(p)?.museum);
    return parent || q;
  };
  const museumIdx = new Map();
  const museums = [];
  const works = [];
  for (const w of all) {
    const onMap = w.places.filter((p) => places.has(p.q));
    const place = onMap.find((p) => !p.first && (places.get(p.q).museum || holders.has(p.q))) || onMap.find((p) => p.first) || onMap[0];
    if (!place) continue;
    works.push({ ...w, place: whole(place.q) });
  }
  // Artists left with too few works to make a set are dropped with their works. The rest are
  // ordered by their fame and that of their art together (see the top of the file).
  const perArtist = new Map();
  const artFame = new Map();
  for (const w of works) {
    perArtist.set(w.artist, (perArtist.get(w.artist) || 0) + 1);
    artFame.set(w.artist, (artFame.get(w.artist) || 0) + w.fame);
  }
  const keptArtists = artists
    .filter((a) => (perArtist.get(a.q) || 0) >= MIN_SET)
    .map((a) => ({ ...a, fame: Math.round(Math.sqrt(a.fame * (1 + artFame.get(a.q)))) }))
    .sort((a, b) => b.fame - a.fame || a.q.localeCompare(b.q));
  const artistIdx = new Map(keptArtists.map((a, i) => [a.q, i]));
  const keptWorks = works
    .filter((w) => artistIdx.has(w.artist))
    .sort((a, b) => artistIdx.get(a.artist) - artistIdx.get(b.artist) || (a.year ?? 9999) - (b.year ?? 9999) || a.q.localeCompare(b.q));
  for (const w of keptWorks) {
    if (museumIdx.has(w.place)) continue;
    museumIdx.set(w.place, museums.length);
    museums.push(places.get(w.place));
  }
  return {
    version: 1,
    created,
    source: 'Wikidata (CC0)',
    images: IMAGES,
    artists: keptArtists.map((a) => [a.q, a.name, a.born, a.died, a.country, a.fame, a.names]),
    museums: museums.map((m) => [m.q, m.name, m.country, m.lat, m.lon, m.names]),
    works: keptWorks.map((w) => [w.q, artistIdx.get(w.artist), w.kind, w.title, w.year, museumIdx.get(w.place), w.image, w.inv, w.fame, w.titles]),
  };
}

async function main() {
  if (CACHE) mkdirSync(CACHE, { recursive: true });
  const artists = await pickArtists();
  const all = await worksOf(artists);
  const places = await museumsOf(all);
  const catalogue = buildCatalogue(artists, all, places);
  const gz = gzipSync(JSON.stringify(catalogue), { level: 9 });
  writeFileSync(join(OUT, 'art-catalog.json.gz'), gz);
  console.log(`${catalogue.artists.length} artists, ${catalogue.works.length} works (${all.length} before the place rule), ${catalogue.museums.length} museums → ${(gz.length / 1e6).toFixed(2)} MB`);
}
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) await main();
