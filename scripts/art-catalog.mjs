#!/usr/bin/env node
// Art catalogue for the "Art I've seen" collection; read by server/art-catalogue.mjs.
// Sources: Wikidata (CC0) for the catalogue and, for photographs of sculptures only, Wikimedia
// Commons for who took the photograph and under which licence. No key. Pictures are not
// downloaded: a work keeps the name of its file on Wikimedia Commons and the app links it.
//
// What gets in:
//   artists  painters with at least MIN_PAINTINGS paintings and sculptors with at least
//            MIN_SCULPTURES sculptures in Wikidata whose occupation is an artist's, the best
//            known first (Wikipedia sitelinks), up to --artists of them, less the SKIP list;
//            and printmakers with at least MIN_PRINTS prints somebody wrote about
//   works    their paintings and sculptures (frescoes, wall paintings, altarpieces, statues,
//            busts and reliefs too; no drawings) that can be seen somewhere: the work has a
//            collection it is still in (no end date) or a location, and that place has
//            coordinates, stands in a country of today, was not dissolved and is not a town or a
//            country (those carry a population). Old dealers' stock, wartime depots and private
//            collections fall out this way. A work whose authorship Wikidata marks as
//            attributed, disputed or former is left out: a set is what the artist made.
//            Prints only when they have a page of their own somewhere (a Wikipedia article, a
//            Commons category): Wikidata also files every museum's impression of an etching as a
//            work, and a set of two thousand sheets is no set. A print needs no place, it
//            exists in many impressions; where several museums hold one, the museum with the
//            most works here is named and the others are counted.
//            A cycle or a series (the Slav Epic, the Sistine ceiling) is one work unless its
//            parts are here themselves: then the parts are the set and the whole would count twice.
//            The parts carry the name of their whole, so "caprichos" finds Goya's plates.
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
//     series:  [[qid, title, titles|0]],
//     works:   [[qid, artist, kind, title, year, museum, image, inventory, fame, titles|0, more, photo|0, series]] }
//   artist and museum are indexes into the lists above (museum is null for a print nobody is
//   known to hold); kind is 'p' (painting), 's' (sculpture) or 'g' (print); names/titles are
//   { cs, de, es, fr, it, pl, ja } where the language has its own wording; more is how many other
//   museums hold the print; photo is [photographer, licence] of a sculpture's picture; series is
//   the cycle or series the work is a part of, counted from 1 in the list above (0: of none).
//
// Usage: NODE_USE_ENV_PROXY=1 node scripts/art-catalog.mjs [--out data/] [--artists 1500] [--cache dir]
//   --cache keeps every answer on disk, so a run that Wikidata cut short carries on where it
//   stopped, and a later run with more artists asks only for the new ones. The full build asks
//   Wikidata about 350 questions (a quarter of an hour) and Commons about 50, which Commons
//   answers at its own pace: about one a minute once the first dozen are through, and from a
//   data centre far slower. --cached-photos does not wait for it: the photographs whose credit
//   the cache does not hold yet stay out (their sculptures show no picture) until a later run.
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const arg = (name, dflt) => {
  const i = process.argv.indexOf('--' + name);
  return i > 0 ? process.argv[i + 1] : dflt;
};
const OUT = arg('out', 'data/');
const CACHED_PHOTOS = process.argv.includes('--cached-photos');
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
const PAINTINGS = [PAINTING, 'Q18761202', 'Q22669139', 'Q21281546', 'Q12043905', 'Q79218', 'Q15711026', 'Q848330', 'Q1964917'];
const SCULPTURES = [SCULPTURE, 'Q179700', 'Q245117', 'Q241045', 'Q837249', 'Q928357', 'Q2293362'];
// The rarer names, asked in a second question per artist so that the first one stays within
// Wikidata's time limit: Leonardo's Last Supper is a "fresco painting" and a "wall painting", the
// Slav Epic a "cycle of paintings". In order: fresco painting, wall painting, mural, fresco-secco,
// painted ceiling, polyptych, diptych, winged altarpiece; cycle of paintings, cycle of frescoes,
// painting series, group of paintings; bas-relief.
const CYCLES_PAINTED = ['Q16905563', 'Q16905550', 'Q15727816', 'Q18573970'];
const MORE_PAINTINGS = ['Q134194', 'Q99516640', 'Q219423', 'Q2263612', 'Q19573550', 'Q1278452', 'Q475476', 'Q11801536', ...CYCLES_PAINTED];
const MORE_SCULPTURES = ['Q14562306'];
// Prints: print, etching, woodcut, woodblock print, engraving, lithograph, drypoint, copper
// engraving, aquatint, screen print, colour lithograph, poster, series of prints.
const PRINT_SERIES = 'Q19960510';
const PRINTS = ['Q11060274', 'Q18218093', 'Q18219090', 'Q28913685', 'Q11835431', 'Q15123870', 'Q23657281', 'Q18887969', 'Q18396864', 'Q22569957', 'Q23657385', 'Q429785', PRINT_SERIES];
// One museum's sheet of a print ("impression of a print") is not the print.
const IMPRESSION = 'Q75837457';
const CYCLES = new Set([...CYCLES_PAINTED, PRINT_SERIES]);
const SCULPTED = new Set([...SCULPTURES, ...MORE_SCULPTURES]);
const PRINTED = new Set(PRINTS);
const kindOf = (type) => (SCULPTED.has(type) ? 's' : PRINTED.has(type) ? 'g' : 'p');
const MIN_PRINTS = 5;
// A printmaker gets in past the --artists limit (few of them painted), but not an engraver only
// one Wikipedia knows.
const MIN_PRINTMAKER_FAME = 8;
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

/** Who made at least MIN_PRINTS prints that have a page of their own (see the top of the file). */
async function printmakers() {
  const by = new Map();
  // One kind of print at a time: all of them in one question is more than Wikidata answers.
  for (const type of PRINTS) {
    const rows = await sparql(`SELECT ?w ?a WHERE { ?w wdt:P31 wd:${type}; wikibase:sitelinks ?sl . FILTER(?sl > 0) ?w wdt:P170 ?a }`);
    for (const r of rows) {
      const a = qid(r.a);
      if (!by.has(a)) by.set(a, new Set());
      by.get(a).add(qid(r.w));
    }
  }
  return new Set([...by.entries()].filter(([a, works]) => /^Q\d+$/.test(a) && works.size >= MIN_PRINTS).map(([a]) => a));
}

async function pickArtists() {
  const paintings = await artistCounts(PAINTING, MIN_PAINTINGS);
  const sculptures = await artistCounts(SCULPTURE, MIN_SCULPTURES);
  const ids = [...new Set([...paintings.keys(), ...sculptures.keys()])];
  const known = new Set(ids);
  const printers = [...(await printmakers())].filter((q) => !known.has(q));
  console.log(`${paintings.size} painters, ${sculptures.size} sculptors with enough works, ${printers.length} more who made prints`);
  // Fame and whether it is a person at all (anonymous masters, workshops and "unknown" are not sets).
  const fame = new Map();
  for (const part of [...chunks(ids, 400), ...chunks(printers, 400)]) {
    const rows = await sparql(
      `SELECT DISTINCT ?a ?sl WHERE { VALUES ?a { ${values(part)} } VALUES ?o { ${values(OCCUPATIONS)} } ?a wdt:P31 wd:Q5; wdt:P106 ?o; wikibase:sitelinks ?sl }`,
    );
    for (const r of rows) if (!SKIP.has(qid(r.a))) fame.set(qid(r.a), Number(r.sl.value));
  }
  const best = [...fame.entries()]
    .filter(([q]) => known.has(q))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, MAX_ARTISTS)
    .map(([q]) => q);
  const picked = [...best, ...printers.filter((q) => fame.get(q) >= MIN_PRINTMAKER_FAME)];
  console.log(`${fame.size} of them are artists; keeping the ${best.length} best known (down to ${fame.get(best.at(-1))} sitelinks) and ${picked.length - best.length} printmakers`);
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
// The two questions asked about every artist; the answers kept by --cache are per artist under
// `name`, so raise its number when the question changes. `match` says which works; prints only
// with a page of their own, and never one museum's sheet. The second question asks for no
// inventory number: a print has one in every museum that holds it, and every number times every
// museum is a quarter of a million rows for Dürer alone.
const typed = (types) => `VALUES ?t { ${types.map((q) => 'wd:' + q).join(' ')} } ?w wdt:P31 ?t; wikibase:sitelinks ?sl .`;
const QUESTIONS = [
  { name: 'works-3', match: typed([...PAINTINGS, ...SCULPTURES]), inventory: true },
  {
    name: 'more-2',
    match: `{ ${typed([...MORE_PAINTINGS, ...MORE_SCULPTURES])} } UNION { ${typed(PRINTS)} FILTER(?sl > 0) FILTER NOT EXISTS { ?w wdt:P31 wd:${IMPRESSION} } }`,
    inventory: false,
  },
];
// Where a work has no title in the app's languages: the same wording for all, then the languages
// of the museums that describe their own holdings (Dutch, Norwegian, Swedish, Danish…).
const TITLE_LANGS = ['mul', 'nl', 'nb', 'sv', 'da', 'pt', 'ru', 'fi', 'hu'];

/** Every row Wikidata has for the works of these artists, per artist; kept on disk by --cache. */
async function workRows(ids, question) {
  const file = (q) => join(CACHE, `${question.name}-${q}.json`);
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
        VALUES ?a { ${values(part)} }
        ?w p:P170 ?by . ?by ps:P170 ?a; a wikibase:BestRank .
        FILTER NOT EXISTS { ?by pq:P5102 [] } FILTER NOT EXISTS { ?by pq:P1480 [] }
        ${question.match}
        OPTIONAL { ?w rdfs:label ?title . FILTER(LANG(?title)="en") }
        OPTIONAL { ?w wdt:P571 ?d . BIND(YEAR(?d) AS ?year) }
        OPTIONAL { ?w wdt:P18 ?img }
        OPTIONAL { ?w p:P195 ?s . ?s ps:P195 ?c . FILTER NOT EXISTS { ?s pq:P582 [] } }
        OPTIONAL { ?w wdt:P276 ?loc }
        ${question.inventory ? 'OPTIONAL { ?w wdt:P217 ?inv }' : ''}
        ${labels('w')} }`,
      false,
    );
    for (const q of part) out.set(q, []);
    for (const r of rows) out.get(qid(r.a))?.push(r);
    if (CACHE) for (const q of part) writeFileSync(file(q), JSON.stringify(out.get(q)));
    done += part.length;
    console.log(`${question.name}: ${done} / ${ids.length} artists`);
  }
  return out;
}

async function worksOf(artists) {
  const works = new Map();
  const ids = artists.map((a) => a.q);
  const answers = [];
  for (const question of QUESTIONS) answers.push(await workRows(ids, question));
  for (const a of artists) {
    // The first question first: what Wikidata calls a painting and a mural is a painting.
    for (const r of answers.flatMap((rowsOf) => rowsOf.get(a.q))) {
      const q = qid(r.w);
      let w = works.get(q);
      if (!w) {
        const title = r.title?.value || LANGS.map((l) => r[l]?.value).find(Boolean) || null;
        w = { q, artist: qid(r.a), kind: kindOf(qid(r.t)), title, year: r.year ? Number(r.year.value) : null, image: null, inv: null, fame: Number(r.sl.value), titles: title ? others(r, title) : 0, places: [], parts: [] };
        works.set(q, w);
      }
      if (CYCLES.has(qid(r.t))) w.cycle = true;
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
  // What a cycle or a series consists of, said from either side.
  const cycles = [...works.values()].filter((w) => w.cycle);
  for (const part of chunks(cycles, 200)) {
    const rows = await sparql(
      `SELECT ?s ?part WHERE { VALUES ?s { ${values(part.map((w) => w.q))} } { ?part wdt:P361 ?s } UNION { ?part wdt:P179 ?s } UNION { ?s wdt:P527 ?part } }`,
    );
    for (const r of rows) works.get(qid(r.s)).parts.push(qid(r.part));
  }
  const out = [...works.values()].filter((w) => w.title);
  console.log(`${works.size} works (${cycles.length} cycles and series), ${untitled.length} without a title in the app's languages, ${works.size - out.length} left out for having none`);
  return out;
}

/* ---------------- photographs of sculptures ---------------- */
// A photograph of a painting in the public domain adds no right of its own; a photograph of a
// sculpture is its photographer's. It is shown only with the name and the licence Commons gives,
// and only under a licence that asks for no more than that.
const FREE = /^(CC BY|CC0|Public domain|PD\b|No restrictions|Attribution|Copyrighted free use|FAL)/i;
const ENTITIES = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ' };
const text = (html) =>
  String(html ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, c) => (c[0] === '#' ? String.fromCodePoint(c[1] === 'x' || c[1] === 'X' ? parseInt(c.slice(2), 16) : Number(c.slice(1))) : (ENTITIES[c.toLowerCase()] ?? m)))
    .replace(/\s+/g, ' ')
    .trim();

/**
 * What Commons says of one file, as [photographer, licence], or null when it may not be shown.
 * Commons has one field for "the author", and under a photograph of a sculpture it often names
 * the sculptor: in the box of the Creator template, or as a link to their article. That is not
 * who took the photograph, and neither is "Anonymous", an address or a paragraph: then the name
 * stays empty and the picture carries its licence and the link to the file's page, which says
 * the rest. A name linked to the page of a wiki user or a Flickr member is the photographer's
 * for certain, whatever stands around it ("Sculpture: Aristide Maillol, picture: …"): the
 * linked name alone is taken, and such a credit ends with a 1.
 */
const MEMBER = /<a\b[^>]*href="[^"]*(?:[/:]User:|flickr\.com\/(?:people|photos)\/)[^"]*"[^>]*>([\s\S]*?)<\/a>/i;
export function photoCredit(meta) {
  const licence = text(meta?.LicenseShortName?.value);
  if (!FREE.test(licence) || /\b(NC|ND)\b/.test(licence)) return null;
  const raw = String(meta?.Artist?.value ?? '');
  const member = raw.match(MEMBER);
  const maker = !member && /class="fn value"|id="creator|vcard|class="extiw"/.test(raw);
  let by = member ? text(member[1]) : maker ? '' : text(raw).replace(/^(photo(graph)?( taken)? by|by|author:)\s+/i, '');
  if (by.length > 60 || /^(unknown|anonymous|anon\b|not provided|see )/i.test(by) || /https?:|www\./i.test(by)) by = '';
  return member && by ? [by, licence.slice(0, 30), 1] : [by, licence.slice(0, 30)];
}
const fold = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
/** Does the "author" of a photograph name the sculptor again? Any longer word of the artist's name says so. */
function namesArtist(by, artist) {
  const said = fold(by);
  return [artist.name, ...Object.values(artist.names || {})].some((name) =>
    fold(name)
      .split(/[^\p{L}\p{N}]+/u)
      .some((word) => word.length >= 4 && said.includes(word)),
  );
}

/** file → [photographer, licence] for the pictures of sculptures, asked 50 files at a time. */
async function photoCredits(files) {
  const out = new Map();
  let done = 0;
  let left = 0;
  for (const part of chunks(files, 50)) {
    const titles = part.map((f) => 'File:' + f).join('|');
    const file = CACHE ? join(CACHE, 'photos-' + createHash('sha1').update(titles).digest('hex') + '.json') : null;
    let pages = file && existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
    if (!pages && CACHED_PHOTOS) {
      left += part.length;
      continue;
    }
    for (let i = 0; !pages; i++) {
      let r = null;
      try {
        r = await fetch('https://commons.wikimedia.org/w/api.php', {
          method: 'POST',
          headers: { ...UA, 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ action: 'query', format: 'json', formatversion: '2', redirects: '1', prop: 'imageinfo', iiprop: 'extmetadata', iiextmetadatafilter: 'Artist|LicenseShortName', titles }).toString(),
          signal: AbortSignal.timeout(60000),
        });
        if (r.ok) {
          const q = (await r.json()).query || {};
          // The file as we asked for it → what Commons says of the file it is today (renamed files redirect).
          const now = new Map();
          for (const x of [...(q.normalized || []), ...(q.redirects || [])]) now.set(x.to, [...(now.get(x.to) || []), x.from]);
          pages = [];
          for (const p of q.pages || []) {
            const meta = p.imageinfo?.[0]?.extmetadata;
            if (!meta) continue;
            const names = new Set([p.title]);
            for (let grew = true; grew; ) {
              grew = false;
              for (const n of [...names]) for (const from of now.get(n) || []) if (!names.has(from)) grew = names.add(from) && true;
            }
            for (const n of names) pages.push([n.replace(/^File:/, ''), meta]);
          }
          if (file) writeFileSync(file, JSON.stringify(pages));
          await sleep(2500);
          break;
        }
      } catch (err) {
        if (i >= 40) throw err;
        console.log(`photographs: ${err.message}, trying again`);
      }
      if (i >= 40) throw new Error('Commons → ' + (r ? r.status : 'no answer'));
      // Commons lets a burst of questions through and then about one a minute (HTTP 429 in
      // between); asking sooner only makes the wait longer.
      const wait = Math.max(Number(r?.headers.get('retry-after')) || 0, 60);
      if (r && !r.ok) console.log(`photographs: Commons → ${r.status}, waiting ${wait} s`);
      await sleep(wait * 1000);
    }
    for (const [name, meta] of pages) {
      const credit = photoCredit(meta);
      if (credit) out.set(name, credit);
    }
    done += part.length;
    console.log(`photographs: ${done} / ${files.length}`);
  }
  if (left) console.log(`photographs: ${left} left for a later run (--cached-photos)`);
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
export function buildCatalogue(artists, all, places, created = new Date().toISOString().slice(0, 10), credits = new Map()) {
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
  let works = [];
  const held = new Map();
  for (const w of all) {
    if (w.kind === 'g') continue;
    const onMap = w.places.filter((p) => places.has(p.q));
    const place = onMap.find((p) => !p.first && (places.get(p.q).museum || holders.has(p.q))) || onMap.find((p) => p.first) || onMap[0];
    if (!place) continue;
    works.push({ ...w, place: whole(place.q) });
    held.set(whole(place.q), (held.get(whole(place.q)) || 0) + 1);
  }
  // A print exists in many impressions and needs no place. Where museums hold it, the one with
  // the most works here stands for them and the rest are counted.
  for (const w of all) {
    if (w.kind !== 'g') continue;
    const at = [...new Set(w.places.filter((p) => places.has(p.q)).map((p) => whole(p.q)))].sort((a, b) => (held.get(b) || 0) - (held.get(a) || 0) || a.localeCompare(b));
    works.push({ ...w, place: at[0] || null, more: Math.max(0, at.length - 1) });
  }
  // A cycle whose parts are here is left to its parts, and they carry its name: the plates of
  // Los Caprichos are found by "caprichos". The whole need not have been a work here itself (a
  // cycle no museum holds as one); a part of two wholes names the better known.
  const here = new Set(works.map((w) => w.q));
  const wholeOf = new Map();
  for (const s of all.filter((w) => w.parts?.length).sort((a, b) => b.fame - a.fame || a.q.localeCompare(b.q)))
    for (const q of s.parts) if (q !== s.q && here.has(q) && !wholeOf.has(q)) wholeOf.set(q, s);
  works = works.filter((w) => !(w.parts || []).some((q) => here.has(q)));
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
  const artistOf = new Map(keptArtists.map((a) => [a.q, a]));
  /** [photographer, licence] of a sculpture's picture; the name only when it is not the sculptor's. */
  const photoOf = (w) => {
    const credit = w.kind === 's' && w.image && credits.get(w.image);
    if (!credit) return 0;
    const [by, licence, member] = credit;
    return [by && !member && namesArtist(by, artistOf.get(w.artist)) ? '' : by, licence];
  };
  for (const w of keptWorks) {
    if (!w.place || museumIdx.has(w.place)) continue;
    museumIdx.set(w.place, museums.length);
    museums.push(places.get(w.place));
  }
  // The wholes the kept works are parts of, each once.
  const series = [];
  const seriesIdx = new Map();
  const seriesOf = (w) => {
    const s = wholeOf.get(w.q);
    if (!s) return 0;
    if (!seriesIdx.has(s.q)) seriesIdx.set(s.q, series.push([s.q, s.title, s.titles || 0]));
    return seriesIdx.get(s.q);
  };
  const rows = keptWorks.map((w) => [
    w.q,
    artistIdx.get(w.artist),
    w.kind,
    w.title,
    w.year,
    w.place ? museumIdx.get(w.place) : null,
    w.image,
    w.inv,
    w.fame,
    w.titles,
    w.more || 0,
    photoOf(w),
    seriesOf(w),
  ]);
  return {
    version: 2,
    created,
    source: 'Wikidata (CC0)',
    images: IMAGES,
    artists: keptArtists.map((a) => [a.q, a.name, a.born, a.died, a.country, a.fame, a.names]),
    museums: museums.map((m) => [m.q, m.name, m.country, m.lat, m.lon, m.names]),
    series,
    works: rows,
  };
}

async function main() {
  if (CACHE) mkdirSync(CACHE, { recursive: true });
  const artists = await pickArtists();
  const all = await worksOf(artists);
  const places = await museumsOf(all);
  // Only the sculptures that stay are asked about at Commons.
  const photos = [...new Set(buildCatalogue(artists, all, places).works.filter((w) => w[2] === 's' && w[6]).map((w) => w[6]))];
  const credits = await photoCredits(photos);
  const catalogue = buildCatalogue(artists, all, places, undefined, credits);
  const gz = gzipSync(JSON.stringify(catalogue), { level: 9 });
  writeFileSync(join(OUT, 'art-catalog.json.gz'), gz);
  const count = (kind) => catalogue.works.filter((w) => w[2] === kind).length;
  console.log(`${catalogue.artists.length} artists, ${catalogue.works.length} works (${count('p')} paintings, ${count('s')} sculptures, ${count('g')} prints; ${all.length} before the place rule), ${catalogue.museums.length} museums, ${credits.size} of ${photos.length} photographs of sculptures with a credit → ${(gz.length / 1e6).toFixed(2)} MB`);
}
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) await main();
