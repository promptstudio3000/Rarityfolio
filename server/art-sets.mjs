// "Sady" of an "Art I've seen" collection: the sets of the offline art catalogue (everything by
// one artist, everything in one museum) against the items of one collection, the way "Chybí mi"
// does it for coins (server/coins-sets.mjs). An item counts for a work when its catalog_ref is the
// work ("wd:Q…"). In such a collection "owned" means seen and "wanted" means "want to see": there
// is no third state, only other words (public/art-views.js).
// "Viděno" and "Chci vidět" create the item from the catalogue (or move a wanted one to seen).
import { fail, transaction } from './db.mjs';
import { register } from './v2/routes.mjs';
import { seenSpace, holdings, statusOf, markSeen, seenDay } from './seen-sets.mjs';
import { catalogue, workByRef, workView, nameIn, pictureOf, creditOf, searchSets, searchInSet, worksOnLabel, museumPlaces, KINDS } from './art-catalogue.mjs';

export const ART_SEEN = 'artseen';
const PAGE = 60;
// How many sets one answer lists: the started ones and the best known (or found) ones.
const LISTED = 40;
// How many museums an artist's set names for the works still to be seen, and how many works one
// tap ticks after a visit.
const PLACES = 8;
const MANY = 100;

const artSpace = (u, sp) => seenSpace(u, sp, ART_SEEN, 'not_an_art_collection');

/** "1606–1669" for an artist, the country for a museum. */
const lifeOf = (a) => (a.born != null ? a.born + '–' + (a.died ?? '') : null);

/** One row of the list of sets: its name, how much of it is seen and the picture of its best known work. */
function setRow(s, counts, lang, c) {
  const n = counts.get(s.key) || { seen: 0, wanted: 0 };
  const cover = s.works.find((w) => pictureOf(w, c));
  return {
    key: s.key,
    kind: s.kind,
    name: nameIn(s, lang),
    life: s.kind === 'artist' ? lifeOf(s) : null,
    country: s.country || null,
    total: s.works.length,
    seen: n.seen,
    wanted: n.wanted,
    image: cover ? pictureOf(cover, c).thumb : null,
  };
}

/** key of a set → { seen, wanted } of the collection, for both kinds of sets at once. */
function countsOf(map, c) {
  const counts = new Map();
  let seen = 0;
  let wanted = 0;
  for (const [ref, h] of map) {
    const w = c.byRef.get(ref);
    if (!w) continue;
    const st = h.owned ? 'seen' : 'wanted';
    if (h.owned) seen++;
    else wanted++;
    for (const key of [w.artist.key, w.museum?.key]) {
      if (!key) continue;
      const n = counts.get(key) || { seen: 0, wanted: 0 };
      n[st]++;
      counts.set(key, n);
    }
  }
  return { counts, seen, wanted };
}

/**
 * GET art/sets?sp=&by=artist|museum&q=&lang= — the sets the collector has started (most complete
 * first) and the best known ones, or those whose name answers `q`.
 */
export function listSets(u, { sp, by, q, lang = 'en' } = {}) {
  const s = artSpace(u, sp);
  const c = catalogue();
  const kind = by === 'museum' ? 'museum' : 'artist';
  const { counts, seen, wanted } = countsOf(holdings(u, s), c);
  const row = (x) => setRow(x, counts, lang, c);
  const query = String(q || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  // The started sets are listed apart: ask for that many more, so the rest still fills the list.
  const found = searchSets({ q: query, by: kind, limit: LISTED + (query ? 0 : counts.size) }, c);
  const started = query
    ? []
    : [...counts.keys()]
        .map((key) => c.sets.get(key))
        .filter((x) => x.kind === kind)
        .map(row)
        .sort((a, b) => b.seen / b.total - a.seen / a.total || b.seen - a.seen || a.name.localeCompare(b.name))
        .slice(0, LISTED);
  const open = new Set(started.map((x) => x.key));
  return {
    by: kind,
    q: query,
    seen,
    wanted,
    works: c.works.length,
    artists: c.artists.length,
    museums: c.museums.length,
    started,
    sets: found.sets.filter((x) => !open.has(x.key)).slice(0, LISTED).map(row),
    total: found.total,
    created: c.created,
  };
}

/**
 * GET art/set?sp=&key=&lang=&only=missing|seen&kind=painting|sculpture|print&q=&also=&order=visit&page=
 * — one set, its works the best known first. `kinds` says how much of each kind the set has and
 * how much of it is seen; `kind`, `only`, `q` and `also` narrow the list, never the set's own
 * numbers. `q` is what a wall label says (searchInSet). `also` is the key of a second set the
 * works must be in as well: an artist's works in one museum. `order=visit` is for standing in the
 * museum: what the visitor came to see first, then the rest still unseen, the seen last. An
 * artist's set also says in `places` where the works still to be seen hang.
 */
export function setView(u, { sp, key, lang = 'en', only, kind, q, also, order, page } = {}) {
  const s = artSpace(u, sp);
  const c = catalogue();
  const set = c.sets.get(String(key || '')) || fail('set_not_found', 404);
  const map = holdings(u, s);
  let seen = 0;
  let wanted = 0;
  const rows = [];
  const kinds = {};
  const left = new Map();
  const one = Object.values(KINDS).includes(kind) ? kind : null;
  const query = String(q || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const found = query ? searchInSet(set, query) : null;
  const hits = found && new Map(found.map((w, i) => [w, i]));
  const other = (also && also !== set.key && c.sets.get(String(also))) || null;
  for (const w of set.works) {
    const st = statusOf(w, map);
    if (st.owned) seen++;
    else if (st.wanted) wanted++;
    const k = (kinds[KINDS[w.kind]] ||= { total: 0, seen: 0 });
    k.total++;
    if (st.owned) k.seen++;
    if (!st.owned && w.museum && set.kind === 'artist') left.set(w.museum, (left.get(w.museum) || 0) + 1);
    if (one && KINDS[w.kind] !== one) continue;
    if (hits && !hits.has(w)) continue;
    if (other && w.artist !== other && w.museum !== other) continue;
    if (only === 'missing' ? !st.owned : only === 'seen' ? st.owned : true) rows.push([w, st]);
  }
  // The label's own number first; in the museum what one came for; otherwise the set's order.
  if (hits) rows.sort((a, b) => hits.get(a[0]) - hits.get(b[0]));
  const rank = ([, st]) => (st.owned ? 2 : st.wanted ? 0 : 1);
  if (order === 'visit') rows.sort((a, b) => rank(a) - rank(b));
  const places = [...left].sort((a, b) => b[1] - a[1] || b[0].fame - a[0].fame || a[0].q.localeCompare(b[0].q));
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const at = Math.min(Math.max(1, Number(page) || 1), pages);
  return {
    set: {
      key: set.key,
      kind: set.kind,
      name: nameIn(set, lang),
      life: set.kind === 'artist' ? lifeOf(set) : null,
      country: set.country || null,
      total: set.works.length,
      seen,
      wanted,
      kinds,
      url: 'https://www.wikidata.org/wiki/' + set.q,
      // Where a museum stands, for a link to a map.
      ...(set.kind === 'museum' ? { lat: set.lat, lon: set.lon } : {}),
    },
    kind: one,
    q: query,
    also: other && { key: other.key, kind: other.kind, name: nameIn(other, lang) },
    order: order === 'visit' ? 'visit' : null,
    works: rows.slice((at - 1) * PAGE, at * PAGE).map(([w, st]) => ({ ...workView(w, lang, c), ...st })),
    total: rows.length,
    page: at,
    pages,
    // Where the rest hangs: the museums with the most of it first.
    places: places.slice(0, PLACES).map(([m, n]) => ({ key: m.key, name: nameIn(m, lang), country: m.country || null, left: n })),
    places_total: places.length,
  };
}

/**
 * POST art/label { space, key, text, lang } — a wall label the app read from a photograph on the
 * device (only its text comes here): the works of the set it names, as the set lists them.
 * Nothing is saved.
 */
export function labelView(u, b = {}) {
  const s = artSpace(u, b.space);
  const c = catalogue();
  const set = c.sets.get(String(b.key || '')) || fail('set_not_found', 404);
  const map = holdings(u, s);
  const lang = String(b.lang || 'en').slice(0, 5);
  return { works: worksOnLabel(set, b.text).map((w) => ({ ...workView(w, lang, c), ...statusOf(w, map) })) };
}

// The app's languages; anything else is answered in English (a list is kept for each).
const PLACE_LANGS = new Set(['en', 'cs', 'de', 'es', 'fr', 'it', 'pl', 'ja']);
/**
 * GET art/places?lang= — every museum's place, number of works and name, for "V muzeu": the same
 * list for everybody. The app looks for the nearest ones on the device (public/art-near.js), so
 * the position stays there.
 */
export const placesView = ({ lang } = {}) => ({ places: museumPlaces(PLACE_LANGS.has(lang) ? lang : 'en') });

/**
 * GET art/sets/started?sp= — how much of every museum the collection has begun is seen and
 * wanted: { 'm:Q…': [seen, wanted] }. All of them, wherever the visitor is: "V muzeu" puts these
 * numbers beside the museums it found on the device, so the server is never asked about the
 * museums near somebody, which would give the position away as well as the position itself.
 */
export function startedMuseums(u, { sp } = {}) {
  const s = artSpace(u, sp);
  const { counts } = countsOf(holdings(u, s), catalogue());
  const museums = {};
  for (const [key, n] of counts) if (key.startsWith('m:')) museums[key] = [n.seen, n.wanted];
  return { museums };
}

/** What a work gives an item, in the collector's language; `date` is the day it was seen. */
function itemOf(w, lang, date) {
  const v = workView(w, lang);
  const pic = pictureOf(w);
  return {
    title: v.title.slice(0, 200),
    year_from: v.year,
    catalog_ref: v.ref,
    f_artist: v.artist,
    f_museum: v.museum,
    f_inventory: v.inventory,
    f_link: v.url,
    f_seen_date: seenDay(date),
    // The catalogue's picture goes with the item by link, with the page of its file, where the
    // author and the licence are, and the photographer of a sculpture by name (pictureMark).
    picture: pic ? { url: pic.item, via: 'Wikimedia Commons', credit: creditOf(pic), page: pic.page } : '',
  };
}

/**
 * POST art/mark { space, ref, state: 'owned'|'wanted', date, lang } — "Viděno" / "Chci vidět" on a
 * work of a set: a new item from the catalogue, or a wanted one moved to seen (with the day).
 */
export function markWork(u, b = {}) {
  const s = artSpace(u, b.space);
  const w = workByRef(b.ref) || fail('work_not_found', 404);
  const state = b.state === 'wanted' ? 'wanted' : 'owned';
  return markSeen(u, s, w, state, itemOf(w, String(b.lang || 'en').slice(0, 5), state === 'owned' ? b.date : null));
}

/**
 * POST art/mark-many { space, refs: [...], date, lang } — after a visit: every work of the list
 * is seen, on the given day. One request, so one change in the history and one "Vrátit" for all
 * of them. A work already seen is left as it is, a wanted one moves; what the catalogue does not
 * know is skipped.
 */
export function markMany(u, b = {}) {
  const s = artSpace(u, b.space);
  const refs = [...new Set(Array.isArray(b.refs) ? b.refs.map(String) : [])];
  if (!refs.length || refs.length > MANY) fail('invalid_refs');
  const lang = String(b.lang || 'en').slice(0, 5);
  return transaction(() => {
    const out = { ok: true, marked: 0, already: 0, unknown: 0, items: [] };
    for (const ref of refs) {
      const w = workByRef(ref);
      if (!w) {
        out.unknown++;
        continue;
      }
      const it = markSeen(u, s, w, 'owned', itemOf(w, lang, b.date));
      if (it.already) out.already++;
      else out.marked++;
      out.items.push(it.id);
    }
    return out;
  });
}

register({
  'GET art/sets': { auth: 'user', fn: ({ u, q }) => listSets(u, { sp: q.sp, by: q.by, q: q.q, lang: String(q.lang || 'en').slice(0, 5) }) },
  'GET art/set': { auth: 'user', fn: ({ u, q }) => setView(u, { sp: q.sp, key: q.key, lang: String(q.lang || 'en').slice(0, 5), only: q.only, kind: q.kind, q: q.q, also: q.also, order: q.order, page: q.page }) },
  'POST art/mark': { auth: 'user', fn: ({ u, b }) => markWork(u, b) },
  'POST art/mark-many': { auth: 'user', fn: ({ u, b }) => markMany(u, b) },
  'POST art/label': { auth: 'user', fn: ({ u, b }) => labelView(u, b) },
  'GET art/places': { auth: 'user', fn: ({ q }) => placesView({ lang: q.lang }) },
  'GET art/sets/started': { auth: 'user', fn: ({ u, q }) => startedMuseums(u, { sp: q.sp }) },
});
