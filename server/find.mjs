// One search by name for own collections ("Jedno hledání"): whatever the collection is, the
// collector types a name or a number and gets the same kind of answer — a picture, a title, one
// line of facts and where it comes from — and picking one fills the item form.
//
// Which collections can be searched, and how, is the table FIND (server/collection-presets.mjs):
//   live  our own catalogue on the server (coins, LEGO, art seen in museums), asked while the
//         collector types;
//   ask   somebody else's free service (Open Library, MusicBrainz, IGDB/Wikidata, iNaturalist/
//         GBIF), asked only when the collector confirms the search, counted by lookupLimit and
//         cached by each lookup for 30 days.
// The search stays inside the active collection: its kind and template pick the catalogue, never
// the request (a coin collection never answers with a LEGO set).
//
// An answer is { kind, ref, title, sub, image, source, url, set, fill }:
//   sub     facts for one line; a number that needs a word in the collector's language comes as
//           { n, unit } ('pcs', 'mintage') and a country code as { country } (public/collections-views.js)
//   set     form values that replace what the form holds (the name the collector searched by)
//   fill    form values for fields that are still empty
//   image_source, image_page   only when the picture comes from elsewhere than the facts (a
//           series' poster from TVmaze): who to name under it and the page there to link
// A coin instead carries `coin`, the catalogue coin the form already knows how to take (its link
// to the catalogue, the Numista line).
//
// The capture screen ("Přidat" opens the camera) asks the same route with a code it read
// (?code=): the answer is the same shape, so the card over the camera and the list of the search
// are one thing. Its "Přidat" saves the item as it stands (POST items/found).
import { fail } from './db.mjs';
import { register } from './v2/routes.mjs';
import { ownSpace, fieldsOf, saveItem } from './collections.mjs';
import { findOf } from './collection-presets.mjs';
import { lookupLimit } from './lookup-quota.mjs';
import { searchCoins, coinView } from './coins-catalogue.mjs';
import { numistaSearch, hitView, numistaAllowed } from './numista.mjs';
import { searchLegoSets, foundSet } from './lego-catalogue.mjs';
import { searchArt, workView, foundArtwork } from './art-catalogue.mjs';
import { searchFilms, filmView, foundSeenFilm } from './film-catalogue.mjs';
import { posterLater } from './film-sets.mjs';
import { lookupLegoBarcode } from './lego.mjs';
import { lookupBarcode } from './products-lookup.mjs';
import { lookupGame } from './games-lookup.mjs';
import { lookupFilm } from './films-lookup.mjs';
import { searchNatureTaxa } from './nature.mjs';
import { searchBooks, lookupIsbn } from './isbn.mjs';
import { searchRecords, lookupRecord } from './music.mjs';
import { normalizeBarcode } from '../public/barcode.js';
import { foundRecord } from '../public/music-release.js';
export { foundRecord };

const facts = (...xs) => xs.filter((x) => x != null && x !== '');
const known = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null && v !== ''));

/** A catalogue coin (coinView) or a Numista hit (hitView). */
export function foundCoin(c) {
  const source = c.kind === 'numista' ? 'Numista' : c.ref.startsWith('cnb:') ? 'ČNB' : c.ref.startsWith('ecb:') ? 'ECB' : 'Wikidata';
  const span = c.years && !c.year && c.years[0] ? c.years[0] + '–' + (c.years[1] || '') : null;
  const mintage = c.mintage ? { n: c.mintage, unit: 'mintage' } : null;
  return {
    kind: 'coin',
    ref: c.ref,
    title: c.title,
    // A €2 commemorative has its country and year in the title: its line is what the coin shows.
    sub: c.ref.startsWith('ecb:')
      ? facts(c.name, mintage)
      : facts(c.country, span, c.numista ? 'N# ' + c.numista : null, mintage),
    image: null,
    source,
    url: c.numista_url || null,
    coin: c,
    // What the form's own pick (pickCoin) writes, for "Přidat" on the card over the camera.
    set: known({ title: c.title, country: c.country, face_value: c.value, face_unit: c.unit, year_from: c.year, year_to: c.year, catalog_ref: c.ref }),
    fill: known({
      year_from: c.years?.[0],
      year_to: c.years?.[1],
      f_diameter: c.diameter,
      f_weight: c.weight,
      f_mintage: c.mintage,
      note: c.ref.startsWith('ecb:') ? c.name : null,
    }),
  };
}

/** A work from Open Library (tidyWork). Its year is the first edition's, so the form does not take it. */
export function foundBook(b) {
  const authors = b.authors.join(', ');
  return {
    kind: 'book',
    ref: 'ol:' + b.key,
    title: b.title,
    sub: facts(authors, b.year),
    image: b.cover,
    source: 'Open Library',
    url: b.url,
    set: { title: b.title },
    fill: { f_author: authors },
  };
}

/** A game from IGDB, or from Wikidata, whose "platform" is only a description and is not taken. */
export function foundGame(g) {
  const igdb = g.source === 'igdb';
  return {
    kind: 'game',
    ref: g.url || 'game:' + g.title,
    title: g.title,
    sub: facts(g.year, g.platform),
    image: g.cover || null,
    source: igdb ? 'IGDB' : 'Wikidata',
    url: g.url || null,
    set: { title: g.title },
    fill: { year_from: g.year, f_platform: igdb ? g.platform : null },
  };
}

/**
 * A film or a series from Wikidata (tidyFilm). A series may carry its poster from TVmaze, named
 * as the picture's own source with a link to its page there; a film has no picture, the
 * collector's own photo of the disc is one.
 */
export function foundFilm(f) {
  return {
    kind: 'film',
    ref: 'wd:' + f.id,
    title: f.title,
    sub: facts(f.original, f.year, f.directors.slice(0, 2).join(', ') || f.genres[0]),
    image: f.poster || null,
    ...(f.poster ? { image_source: 'TVmaze', image_page: f.poster_page || null } : {}),
    source: 'Wikidata',
    url: f.url,
    set: { title: f.title },
    fill: known({ year_from: f.year, f_director: f.directors.join(', '), f_genre: f.genres.join(', '), f_runtime: f.minutes, f_link: f.url }),
  };
}

// A species photo is shown only when its licence lets anyone reuse it, with its credit line.
const OPEN_PHOTO = new Set(['cc0', 'cc-by', 'cc-by-sa', 'pd']);
// iNaturalist's broad groups as the animal template's "Group" names them (the collection's own
// wording is found by choiceOf); anything else in the animal kingdom is "Other".
const ANIMAL_GROUP = { Aves: 'Birds', Mammalia: 'Mammals', Insecta: 'Insects', Reptilia: 'Reptiles', Amphibia: 'Amphibians', Actinopterygii: 'Fish', Animalia: 'Other', Mollusca: 'Other', Arachnida: 'Other' };
/** A species from iNaturalist or GBIF (tidyInatTaxon, tidyGbifSpecies). */
export function foundTaxon(x) {
  const open = !!x.image && OPEN_PHOTO.has(x.image_license);
  const title = x.common || x.latin;
  return {
    kind: 'taxon',
    ref: String(x.id),
    title,
    sub: facts(x.common ? x.latin : null, x.family),
    image: open ? x.image : null,
    credit: open ? x.image_credit || null : null,
    source: x.source === 'gbif' ? 'GBIF' : 'iNaturalist',
    url: x.url || null,
    set: { title, f_latin: x.latin },
    fill: known({ f_family: x.family, f_group: ANIMAL_GROUP[x.group], f_link: x.url }),
  };
}

// Who a book's data came from, as the card and the form name it (server/isbn.mjs sets `source`).
export const BOOK_SOURCE = { googlebooks: 'Google Books', dnb: 'DNB', nkp: 'NK ČR', bnf: 'BnF', bnpl: 'BN Polska' };
/** One edition of a book found by its ISBN (tidyEdition, tidyMarcBook, tidyGoogleBook). */
export function foundEdition(b, code) {
  const authors = (b.authors || []).join(', ');
  return {
    kind: 'book',
    ref: 'isbn:' + code,
    title: b.title,
    sub: facts(authors, b.publisher, b.year),
    image: b.cover || null,
    source: BOOK_SOURCE[b.source] || 'Open Library',
    url: b.url || null,
    set: { title: b.title },
    fill: { year_from: b.year, f_author: authors, f_publisher: b.publisher, f_edition: b.edition, f_series: b.series, f_pages: b.pages },
  };
}

const PRODUCT_SOURCE = { openfoodfacts: 'Open Food Facts', openproductsfacts: 'Open Products Facts' };
/** A retail product found by its EAN or UPC (tidyOpenFacts, tidyUpcItem). */
export function foundProduct(p, code) {
  return {
    kind: 'product',
    ref: 'ean:' + code,
    title: p.title,
    sub: facts(p.brand, p.volume ? p.volume + ' ml' : null, p.abv ? p.abv + ' %' : null),
    image: p.image || null,
    source: PRODUCT_SOURCE[p.source] || 'UPCitemdb',
    url: p.url || null,
    set: { title: p.title },
    fill: { country: p.country, f_brand: p.brand, f_producer: p.brand, f_maker: p.brand, f_volume: p.volume, f_abv: p.abv },
  };
}

/**
 * What the collection's catalogue knows for a code read by the camera: the set of a LEGO box, the
 * edition of a book, the pressing of a record, a retail product. A collection that keeps no code
 * (no barcode field, and it is not LEGO) answers nothing, and nothing is asked anywhere. The code
 * goes into the item's own code field with the rest.
 */
export async function findByCode(u, { sp, code } = {}, { fetchImpl = fetch, now = new Date() } = {}) {
  const s = ownSpace(u, sp);
  const n = normalizeBarcode(String(code || '')) || fail('invalid_barcode');
  const field = fieldsOf(s.id).find((f) => f.type === 'barcode');
  const lego = s.preset === 'lego';
  const base = { mode: 'code', code: n.code, kind: n.kind, items: [], total: 0 };
  if (s.kind === 'coins' || (!lego && !field) || (lego && n.kind === 'isbn')) return base;
  lookupLimit(u);
  const opts = { fetchImpl, now };
  let item = null;
  if (lego) {
    const r = await lookupLegoBarcode(n.code, opts);
    item = r.set ? foundSet(r.set) : null;
  } else if (n.kind === 'isbn') {
    const b = (await lookupIsbn(n.code, opts)).book;
    item = b ? foundEdition(b, n.code) : null;
  } else if (s.preset === 'music') {
    const r = (await lookupRecord(n.code, opts)).record;
    item = r ? foundRecord(r) : null;
  } else {
    const p = (await lookupBarcode(n.code, { preset: s.preset || '', ...opts })).product;
    item = p ? foundProduct(p, n.code) : null;
  }
  if (!item) return base;
  if (field) item = { ...item, fill: { ...item.fill, ['f_' + field.key]: n.code } };
  return { ...base, items: [item], total: 1 };
}

// What an answer may put straight into an item besides the collection's own fields.
const COMMON = ['title', 'year_from', 'year_to', 'country', 'catalog_ref', 'face_value', 'face_unit', 'note'];
/** A choice as the collection words it: the catalogue may say it in the template's other language. */
function choiceOf(f, v) {
  const want = String(v).trim().toLowerCase();
  const own = f.options?.find((o) => o.toLowerCase() === want);
  if (own) return own;
  const pair = f.i18n?.options?.find((p) => p.some((o) => o.toLowerCase() === want));
  return pair ? f.options.find((o) => pair.includes(o)) ?? null : null;
}
/**
 * "Přidat" on the card of an item the camera found: saves it as the catalogue has it, without a
 * form. Only what this collection has a place for is taken, and a value that does not fit its
 * field (a choice the collection does not offer, a number that is not one) is left out instead of
 * failing the save. `op` makes a repeated tap return the same item (saveItem).
 */
export function saveFound(u, b = {}) {
  const s = ownSpace(u, b.space);
  const it = b.item && typeof b.item === 'object' ? b.item : fail('invalid_item');
  const vals = { ...(it.fill && typeof it.fill === 'object' ? it.fill : {}), ...(it.set && typeof it.set === 'object' ? it.set : {}) };
  const given = (k) => vals[k] != null && vals[k] !== '' && typeof vals[k] !== 'object';
  const body = { space: s.id, op: b.op, qty: 1, state: 'owned' };
  // The catalogue's picture goes with the item by link (pictureMark keeps only the hosts it knows).
  if (typeof it.image === 'string' && it.image) body.picture = { url: it.image, via: it.image_source || it.source, credit: it.credit, page: it.image_page };
  for (const k of COMMON) if (given(k)) body[k] = vals[k];
  if (!String(body.title || '').trim()) fail('title_required');
  for (const f of fieldsOf(s.id)) {
    const k = 'f_' + f.key;
    if (!given(k) || f.type === 'dimensions') continue;
    const v = vals[k];
    if (f.type === 'select') {
      const o = choiceOf(f, v);
      if (o != null) body[k] = o;
    } else if (f.type === 'number') {
      if (Number.isFinite(Number(v))) body[k] = Number(v);
    } else if (f.type === 'barcode') {
      if (normalizeBarcode(String(v))) body[k] = String(v);
    } else if (f.type === 'url') {
      if (/^https?:\/\/\S+$/i.test(String(v))) body[k] = String(v);
    } else if (f.type === 'date') {
      if (/^\d{4}-\d{2}-\d{2}$/.test(String(v))) body[k] = String(v);
    } else if (f.type === 'bool') body[k] = v === true || v === 'true' || v === '1' ? '1' : '';
    else body[k] = String(v).slice(0, f.type === 'longtext' ? 4000 : 500);
  }
  return saveItem(u, body);
}

/**
 * What a collection's catalogue knows for `q`. `ask` is the collector's confirmed search: only
 * then does a question leave for somebody else's service. Returns
 * { mode, q, items, total, ask, asked }: `ask` names the service a confirmed search would go to
 * (null when there is none, or it has just answered).
 */
export async function findItems(u, { sp, q, ask = false, lang = 'en' } = {}, { fetchImpl = fetch, now = new Date() } = {}) {
  const s = ownSpace(u, sp);
  const find = findOf(s);
  const query = String(q || '').replace(/\s+/g, ' ').trim().slice(0, 120);
  const base = { mode: find?.mode || null, q: query, items: [], total: 0, ask: null, asked: false };
  if (!find || query.length < 2) return base;
  const key = s.kind === 'coins' ? 'coins' : s.preset;
  if (key === 'coins') {
    const r = searchCoins({ q: query.slice(0, 80), limit: 12 });
    if (r.total) return { ...base, total: r.total, items: r.coins.map((c) => foundCoin(coinView(c, lang))) };
    // Nothing of our own (the United States, the UK, Switzerland… are thin on Wikidata): what
    // Numista answered to the same words before costs nothing, a new question only when asked for.
    if (query.length < 3) return base;
    if (ask) lookupLimit(u);
    const n = await numistaSearch(u, query, { fetch: ask, fetchImpl, now });
    return { ...base, total: n.total, items: n.coins.map((h) => foundCoin(hitView(h))), ask: !ask && !n.coins.length && numistaAllowed(u) ? find.ask : null, asked: ask };
  }
  if (key === 'lego') {
    const r = searchLegoSets({ q: query.slice(0, 80), limit: 8 });
    return { ...base, total: r.total, items: r.sets.map(foundSet) };
  }
  if (key === 'artseen') {
    const r = searchArt({ q: query.slice(0, 80), limit: 12 });
    return { ...base, total: r.total, items: r.works.map((w) => foundArtwork(workView(w, lang))) };
  }
  if (key === 'filmseen') {
    // The catalogue holds the films of its directors and the ones everybody knows; any other film
    // Wikidata is asked for when the collector confirms. Found there, it keeps its reference.
    if (!ask) {
      const r = searchFilms({ q: query.slice(0, 80), limit: 12 });
      return { ...base, total: r.total, items: r.works.map((w) => foundSeenFilm(filmView(w, lang))), ask: find.ask };
    }
    lookupLimit(u);
    const r = await lookupFilm(query, { lang, fetchImpl, now });
    if (r.failed) fail('catalog_lookup_failed', 502);
    const items = r.films.map(foundFilm).map((it) => ({ ...it, set: { ...it.set, catalog_ref: it.ref } }));
    return { ...base, total: items.length, items, asked: true };
  }
  if (!ask) return { ...base, ask: find.ask };
  lookupLimit(u);
  let items;
  if (key === 'books') items = (await searchBooks(query, { fetchImpl, now })).books.map(foundBook);
  else if (key === 'music') items = (await searchRecords(query, { fetchImpl, now })).records.map(foundRecord);
  else {
    const r =
      key === 'games' ? await lookupGame(query, { fetchImpl, now })
      : key === 'films' ? await lookupFilm(query, { lang, fetchImpl, now })
      : await searchNatureTaxa(query, { kind: key, lang, fetchImpl, now });
    // A service that did not answer is an error to show, not an empty catalogue.
    if (r.failed) fail('catalog_lookup_failed', 502);
    items = key === 'games' ? r.games.map(foundGame) : key === 'films' ? r.films.map(foundFilm) : r.taxa.map(foundTaxon);
  }
  // A choice comes in the catalogue's words; the form takes it only in the collection's own.
  const choices = fieldsOf(s.id).filter((f) => f.type === 'select');
  for (const it of items) {
    for (const f of choices) {
      const k = 'f_' + f.key;
      if (it.fill?.[k] != null) it.fill[k] = choiceOf(f, it.fill[k]);
    }
  }
  return { ...base, total: items.length, items, asked: true };
}

register({
  'GET items/find': {
    auth: 'user',
    fn: ({ u, q }) => (q.code != null ? findByCode(u, { sp: q.sp, code: q.code }) : findItems(u, { sp: q.sp, q: q.q, ask: q.ask === '1', lang: String(q.lang || 'en').slice(0, 5) })),
  },
  // A series found in the film catalogue has no picture there: its poster is asked for once it is saved.
  'POST items/found': { auth: 'user', fn: ({ u, b }) => posterLater(u, saveFound(u, b), b.item?.set?.catalog_ref) },
});
