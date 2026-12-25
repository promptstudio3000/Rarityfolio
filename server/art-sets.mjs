// "Sady" of an "Art I've seen" collection: the sets of the offline art catalogue (everything by
// one artist, everything in one museum) against the items of one collection, the way "Chybí mi"
// does it for coins (server/coins-sets.mjs). An item counts for a work when its catalog_ref is the
// work ("wd:Q…"). In such a collection "owned" means seen and "wanted" means "want to see": there
// is no third state, only other words (public/art-views.js).
// "Viděno" and "Chci vidět" create the item from the catalogue (or move a wanted one to seen).
import { all, fail } from './db.mjs';
import { register } from './v2/routes.mjs';
import { ownSpace, saveItem } from './collections.mjs';
import { catalogue, workByRef, workView, nameIn, pictureOf, creditOf, searchSets, KINDS } from './art-catalogue.mjs';

export const ART_SEEN = 'artseen';
const PAGE = 60;
// How many sets one answer lists: the started ones and the best known (or found) ones.
const LISTED = 40;

function artSpace(u, sp) {
  const s = ownSpace(u, sp);
  if (s.preset !== ART_SEEN) fail('not_an_art_collection', 409);
  return s;
}

/** ref → { owned: times seen, wanted, id: the first item, wantedId } for one collection. */
function holdings(u, s) {
  const map = new Map();
  for (const r of all(
    `SELECT id,catalog_ref,state,qty FROM items WHERE space_id=? AND user_id=? AND removed IS NULL AND catalog_ref LIKE 'wd:%' ORDER BY id`,
    s.id,
    u,
  )) {
    const h = map.get(r.catalog_ref) || { owned: 0, wanted: 0, id: null, wantedId: null };
    if (r.state === 'owned') {
      h.owned += r.qty;
      h.id ??= r.id;
    } else {
      h.wanted++;
      h.wantedId ??= r.id;
    }
    map.set(r.catalog_ref, h);
  }
  return map;
}
const NONE = { owned: 0, wanted: 0, id: null, wantedId: null };
const statusOf = (w, map) => {
  const h = map.get(w.ref) || NONE;
  return { owned: h.owned, wanted: h.owned ? 0 : h.wanted, item: h.id, wantedItem: h.wantedId };
};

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
 * GET art/set?sp=&key=&lang=&only=missing|seen&kind=painting|sculpture|print&page= — one set, its
 * works the best known first. `kinds` says how much of each kind the set has and how much of it
 * is seen; `kind` narrows the list, never the set's own numbers.
 */
export function setView(u, { sp, key, lang = 'en', only, kind, page } = {}) {
  const s = artSpace(u, sp);
  const c = catalogue();
  const set = c.sets.get(String(key || '')) || fail('set_not_found', 404);
  const map = holdings(u, s);
  let seen = 0;
  let wanted = 0;
  const rows = [];
  const kinds = {};
  const one = Object.values(KINDS).includes(kind) ? kind : null;
  for (const w of set.works) {
    const st = statusOf(w, map);
    if (st.owned) seen++;
    else if (st.wanted) wanted++;
    const k = (kinds[KINDS[w.kind]] ||= { total: 0, seen: 0 });
    k.total++;
    if (st.owned) k.seen++;
    if (one && KINDS[w.kind] !== one) continue;
    if (only === 'missing' ? !st.owned : only === 'seen' ? st.owned : true) rows.push([w, st]);
  }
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
    },
    kind: one,
    works: rows.slice((at - 1) * PAGE, at * PAGE).map(([w, st]) => ({ ...workView(w, lang, c), ...st })),
    total: rows.length,
    page: at,
    pages,
  };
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
    f_seen_date: /^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) ? date : null,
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
  const st = statusOf(w, holdings(u, s));
  const item = itemOf(w, String(b.lang || 'en').slice(0, 5), state === 'owned' ? b.date : null);
  if (state === 'owned' && !st.owned && st.wantedItem) return saveItem(u, { id: st.wantedItem, state: 'owned', ...(item.f_seen_date ? { f_seen_date: item.f_seen_date } : {}) });
  if (st.owned || (state === 'wanted' && st.wanted)) return { ok: true, already: true, id: st.item || st.wantedItem };
  return saveItem(u, { space: s.id, state, qty: 1, ...item });
}

register({
  'GET art/sets': { auth: 'user', fn: ({ u, q }) => listSets(u, { sp: q.sp, by: q.by, q: q.q, lang: String(q.lang || 'en').slice(0, 5) }) },
  'GET art/set': { auth: 'user', fn: ({ u, q }) => setView(u, { sp: q.sp, key: q.key, lang: String(q.lang || 'en').slice(0, 5), only: q.only, kind: q.kind, page: q.page }) },
  'POST art/mark': { auth: 'user', fn: ({ u, b }) => markWork(u, b) },
});
