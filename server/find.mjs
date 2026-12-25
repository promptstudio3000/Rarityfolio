// One search by name for own collections ("Jedno hledání"): whatever the collection is, the
// collector types a name or a number and gets the same kind of answer — a picture, a title, one
// line of facts and where it comes from — and picking one fills the item form.
//
// Which collections can be searched, and how, is the table FIND (server/collection-presets.mjs):
//   live  our own catalogue on the server (coins, LEGO), asked while the collector types;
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
// A coin instead carries `coin`, the catalogue coin the form already knows how to take (its link
// to the catalogue, the Numista line).
import { fail } from './db.mjs';
import { register } from './v2/routes.mjs';
import { ownSpace } from './collections.mjs';
import { findOf } from './collection-presets.mjs';
import { lookupLimit } from './lookup-quota.mjs';
import { searchCoins, coinView } from './coins-catalogue.mjs';
import { numistaSearch, hitView, numistaAllowed } from './numista.mjs';
import { searchLegoSets, foundSet } from './lego-catalogue.mjs';
import { lookupGame } from './games-lookup.mjs';
import { searchNatureTaxa } from './nature.mjs';
import { searchBooks } from './isbn.mjs';
import { searchRecords } from './music.mjs';
import { foundRecord } from '../public/music-release.js';
export { foundRecord };

const facts = (...xs) => xs.filter((x) => x != null && x !== '');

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

// A species photo is shown only when its licence lets anyone reuse it, with its credit line.
const OPEN_PHOTO = new Set(['cc0', 'cc-by', 'cc-by-sa', 'pd']);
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
    fill: { f_family: x.family, f_link: x.url },
  };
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
  if (!ask) return { ...base, ask: find.ask };
  lookupLimit(u);
  let items;
  if (key === 'books') items = (await searchBooks(query, { fetchImpl, now })).books.map(foundBook);
  else if (key === 'music') items = (await searchRecords(query, { fetchImpl, now })).records.map(foundRecord);
  else {
    const r = key === 'games' ? await lookupGame(query, { fetchImpl, now }) : await searchNatureTaxa(query, { kind: key, lang, fetchImpl, now });
    // A service that did not answer is an error to show, not an empty catalogue.
    if (r.failed) fail('catalog_lookup_failed', 502);
    items = key === 'games' ? r.games.map(foundGame) : r.taxa.map(foundTaxon);
  }
  return { ...base, total: items.length, items, asked: true };
}

register({
  'GET items/find': {
    auth: 'user',
    fn: ({ u, q }) => findItems(u, { sp: q.sp, q: q.q, ask: q.ask === '1', lang: String(q.lang || 'en').slice(0, 5) }),
  },
});
