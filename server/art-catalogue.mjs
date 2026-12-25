// Art catalogue of the "Art I've seen" collection, offline.
// data/art-catalog.json.gz is built by scripts/art-catalog.mjs from Wikidata (CC0): the best
// known painters, sculptors and printmakers, their paintings and sculptures that hang somewhere,
// their prints that have a page of their own, and the museums. Nothing is fetched at run time; a
// picture is a link to Wikimedia Commons, never a copy.
//
// What it answers, all from memory:
//   searchArt      what the collector types: a title ("night watch"), an artist ("vermeer") or both
//   searchSets     artists and museums by name, for the sets (server/art-sets.mjs)
//   workByRef      one work by its reference ("wd:Q219831")
import { readFileSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const FILE = new URL('../data/art-catalog.json.gz', import.meta.url);
// The sizes Wikimedia keeps ready (its thumbnail steps); any other width is made on request and
// may be refused to a page that links it.
const THUMB = 330;
const MID = 500;
const BIG = 960;

const fold = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
// Japanese has no spaces between words (only "・" between the parts of a foreign name), so what
// is typed in it is looked for anywhere in the text, not at the start of a word.
const wordsOf = (s) => fold(s).split(/[^a-z0-9\u3040-\u30fa\u30fc-\u30ff\u4e00-\u9fff]+/).filter(Boolean);
// Every wording of a name, each between line breaks: "\n the night watch \n night watch \n nocni hlidka \n".
// A leading article is also left out once, so "night watch" is the whole title too.
const ARTICLE = /^(the|a|an|la|le|les|el|los|las|il|lo|der|die|das) /;
function hay(main, others) {
  const seen = new Set();
  for (const text of [main, ...Object.values(others || {})]) {
    const words = wordsOf(text).join(' ');
    if (!words) continue;
    seen.add(words);
    seen.add(words.replace(ARTICLE, ''));
  }
  return '\n ' + [...seen].join(' \n ') + ' \n';
}

/**
 * Wikipedia tells two works of the same name apart by their artist, and Wikidata's titles took
 * that over: "Astronom (Vermeer)". Under the artist's own name the bracket only repeats it.
 */
function plain(title, artist) {
  const m = /^(.+?)\s*[((]([^()()]+)[))]$/.exec(title);
  if (!m) return title;
  const names = [artist.name, ...Object.values(artist.names || {})].map(fold);
  return names.some((n) => n.includes(fold(m[2]))) ? m[1] : title;
}

let cat = null;
/** The catalogue in memory; `file` only for tests. An absent file is an empty catalogue. */
export function catalogue(file = FILE) {
  if (cat && file === FILE) return cat;
  const out = { artists: [], museums: [], series: [], works: [], byRef: new Map(), sets: new Map(), images: '', created: null, version: 0 };
  if (!existsSync(file)) return file === FILE ? (cat = out) : out;
  const raw = JSON.parse(gunzipSync(readFileSync(file)));
  Object.assign(out, { images: raw.images || '', created: raw.created || null, version: raw.version || 0 });
  for (const [q, name, born, died, country, fame, names] of raw.artists) {
    const a = { key: 'a:' + q, kind: 'artist', q, name, born, died, country, fame, names: names || null, works: [] };
    out.artists.push(a);
    out.sets.set(a.key, a);
  }
  for (const [q, name, country, lat, lon, names] of raw.museums) {
    const m = { key: 'm:' + q, kind: 'museum', q, name, country, lat, lon, names: names || null, works: [] };
    out.museums.push(m);
    out.sets.set(m.key, m);
  }
  // The cycles and series whose parts are works here (Los Caprichos, the Sistine ceiling).
  for (const [q, title, titles] of raw.series || []) out.series.push({ q, title, titles: titles || null });
  for (const [q, artist, kind, title, year, museum, img, inv, fame, titles, more, photo, series] of raw.works) {
    const by = out.artists[artist];
    // A print may have no museum (it exists in many impressions); `more` counts the other holders.
    const w = { q, ref: 'wd:' + q, artist: by, museum: out.museums[museum] || null, kind, title: plain(title, by), year, img, inv, fame, titles: titles || null, more: more || 0, photo: photo || null, series: out.series[series - 1] || null };
    if (titles) for (const l of Object.keys(titles)) titles[l] = plain(titles[l], by);
    out.works.push(w);
    out.byRef.set(w.ref, w);
    w.artist.works.push(w);
    w.museum?.works.push(w);
  }
  // Within a set the works everybody knows come first; a museum's fame is that of what it holds.
  const famous = (a, b) => b.fame - a.fame || (a.year ?? 9999) - (b.year ?? 9999) || a.q.localeCompare(b.q);
  for (const s of out.sets.values()) s.works.sort(famous);
  for (const m of out.museums) m.fame = m.works.reduce((n, w) => n + w.fame + 1, 0);
  out.museums.sort((a, b) => b.fame - a.fame || a.q.localeCompare(b.q));
  if (file === FILE) cat = out;
  return out;
}
/** For tests: forget the loaded catalogue. */
export const resetArtCatalogue = () => (cat = null);

/** A name or a title in the collector's language where the catalogue has one, else in English. */
export const nameIn = (x, lang, main = x.name) => (lang && lang !== 'en' && (x.names || x.titles)?.[lang]) || main;

export const KINDS = { p: 'painting', s: 'sculpture', g: 'print' };
// A work is shown only once its maker's rights have run out where they run longest among the
// countries the app is used in: seventy years after the year of death. Commons keeps a file when
// it is free in the United States and at home, which is not everywhere (a mural under Mexico's
// freedom of panorama, an American painting of 1925).
const TERM = 70;
function outOfCopyright(artist, year = new Date().getFullYear()) {
  if (artist.died != null) return year - artist.died > TERM;
  // No year of death on record: only somebody born too long ago to be alive within the term.
  return artist.born != null && year - artist.born > TERM + 100;
}

/**
 * The picture of a work as links to Wikimedia Commons: a small one, a big one and the file's
 * page, where its author and licence are. A photograph of a painting or a print in the public
 * domain adds no right of its own. A photograph of a sculpture is its photographer's: it is
 * shown only when the catalogue has their name and a licence that asks for no more than naming
 * them (`by`, `licence`).
 */
export function pictureOf(w, c = catalogue()) {
  if (!w.img || !outOfCopyright(w.artist)) return null;
  if (w.kind === 's' && !w.photo) return null;
  const file = encodeURIComponent(w.img.replace(/ /g, '_'));
  const at = (width) => c.images + file + '?width=' + width;
  // `item` is the one an item keeps: it serves both its tile and its page.
  return {
    thumb: at(THUMB),
    item: at(MID),
    url: at(BIG),
    page: 'https://commons.wikimedia.org/wiki/File:' + file,
    by: (w.kind === 's' && w.photo[0]) || null,
    licence: (w.kind === 's' && w.photo[1]) || null,
  };
}
/** "Rico Heil, CC BY-SA 3.0": what has to stand by a photograph of a sculpture; null for the rest. */
export const creditOf = (pic) => (pic?.licence ? [pic.by, pic.licence].filter(Boolean).join(', ') : null);

/** What the client gets for one work. */
export function workView(w, lang = 'en', c = catalogue()) {
  const pic = pictureOf(w, c);
  return {
    ref: w.ref,
    kind: KINDS[w.kind] || 'painting',
    title: nameIn(w, lang, w.title),
    year: w.year ?? null,
    artist: nameIn(w.artist, lang),
    artist_key: w.artist.key,
    museum: w.museum ? nameIn(w.museum, lang) : null,
    museum_key: w.museum?.key || null,
    // How many other museums hold the print.
    more: w.more || 0,
    // The cycle or series it is a part of.
    series: w.series ? nameIn(w.series, lang, w.series.title) : null,
    country: w.museum?.country || null,
    inventory: w.inv || null,
    image: pic?.thumb || null,
    // The one an item keeps (pictureOf).
    keep: pic?.item || null,
    picture: pic?.url || null,
    picture_page: pic?.page || null,
    // Whose photograph it is (sculptures): the name and the licence go wherever the picture goes.
    picture_credit: creditOf(pic),
    url: 'https://www.wikidata.org/wiki/' + w.q,
  };
}

export const workByRef = (ref, c = catalogue()) => c.byRef.get(String(ref ?? '')) || null;

// A part is also found by the name of its whole: "caprichos", "thirty-six views".
const titleHay = (w) => (w.hay ??= hay(w.title, w.titles) + (w.series ? (w.series.hay ??= hay(w.series.title, w.series.titles)) : ''));
const setHay = (s) => (s.hay ??= hay(s.name, s.names));
const termsOf = (q) => {
  const terms = wordsOf(q).slice(0, 8);
  return terms.length && terms.some((w) => w.length >= 2 || /[^a-z0-9]/.test(w)) ? terms : null;
};
/** Does the text hold the word, or a word that starts with it ("verm" finds Vermeer)? */
const has = (text, term) => text.includes(/[^a-z0-9]/.test(term) ? term : ' ' + term);

/**
 * Search as the collector types: every word must be found, in the title (in any of the app's
 * languages) or in the artist's name. The works everybody knows come first, so "rembrandt" offers
 * The Night Watch and "david" Michelangelo's before a portrait of somebody called David.
 */
export function searchArt({ q = '', limit = 12 } = {}, c = catalogue()) {
  const terms = termsOf(q);
  if (!terms) return { total: 0, works: [] };
  const whole = '\n ' + terms.join(' ') + ' \n';
  const out = [];
  // Which words the artist's name answers, once per artist.
  const byArtist = new Map(c.artists.map((a) => [a, terms.map((w) => has(setHay(a), w))]));
  for (const w of c.works) {
    const named = byArtist.get(w.artist);
    const text = titleHay(w);
    let inTitle = 0;
    let ok = true;
    for (let i = 0; i < terms.length; i++) {
      if (has(text, terms[i])) inTitle++;
      else if (!named[i]) {
        ok = false;
        break;
      }
    }
    // The title typed in full ("mona lisa") beats a work that only mentions it.
    if (ok) out.push([w, w.fame + (inTitle === terms.length && text.includes(whole) ? 1000 : 0)]);
  }
  out.sort((a, b) => b[1] - a[1] || (a[0].year ?? 9999) - (b[0].year ?? 9999) || a[0].q.localeCompare(b[0].q));
  return { total: out.length, works: out.slice(0, limit).map(([w]) => w) };
}

/** Artists or museums by name; without a name the best known ones. */
export function searchSets({ q = '', by = 'artist', limit = 40 } = {}, c = catalogue()) {
  const list = by === 'museum' ? c.museums : c.artists;
  const terms = termsOf(q);
  if (!terms) return { total: list.length, sets: list.slice(0, limit) };
  const hits = list.filter((s) => terms.every((w) => has(setHay(s), w)));
  return { total: hits.length, sets: hits.slice(0, limit) };
}

/**
 * A work in the shape every search by name answers with (server/find.mjs). `set` replaces what the
 * form holds, `fill` only fills what is still empty.
 */
export function foundArtwork(v) {
  const known = (o) => Object.fromEntries(Object.entries(o).filter(([, x]) => x != null && x !== ''));
  return {
    kind: 'art',
    ref: v.ref,
    title: v.title,
    sub: [v.artist, v.year, v.museum].filter((x) => x != null && x !== ''),
    // The picture goes on with the item (POST items/found, the item form): the size an item keeps.
    image: v.keep,
    source: 'Wikidata',
    // The picture is not Wikidata's: the card names where it is from and links the file's page,
    // and a photograph of a sculpture carries its photographer and licence.
    ...(v.keep ? { image_source: 'Wikimedia Commons', image_page: v.picture_page } : {}),
    credit: (v.keep && v.picture_credit) || null,
    url: v.url,
    set: { title: v.title, catalog_ref: v.ref },
    // The museum's country is not the item's "country of origin": it stays with the museum.
    fill: known({ year_from: v.year, f_artist: v.artist, f_museum: v.museum, f_inventory: v.inventory, f_link: v.url }),
  };
}
