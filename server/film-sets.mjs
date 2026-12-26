// "Sady" of a "Films I've seen" collection: the sets of the offline film catalogue (everything
// by one director, a whole film series, the winners of an award) against the items of one
// collection, the way server/art-sets.mjs does it for art seen in museums. An item counts for a
// film when its catalog_ref is the film ("wd:Q…"); "owned" means seen and "wanted" means "want
// to see". "Viděno" and "Chci vidět" create the item from the catalogue.
import { fail } from './db.mjs';
import { env } from './env.mjs';
import { register } from './v2/routes.mjs';
import { saveItem } from './collections.mjs';
import { posterOf } from './films-lookup.mjs';
import { seenSpace, holdings, statusOf, markSeen, seenDay } from './seen-sets.mjs';
import { filmCatalogue, filmByRef, filmView, searchFilmSets, setKind, lifeOf, FILM_KINDS } from './film-catalogue.mjs';
import { nameIn } from './catalogue-text.mjs';

export const FILM_SEEN = 'filmseen';
const PAGE = 60;
// How many sets one answer lists: the started ones and the best known (or found) ones.
const LISTED = 40;

const filmSpace = (u, sp) => seenSpace(u, sp, FILM_SEEN, 'not_a_film_collection');

/** One row of the list of sets: its name and how much of it is seen. */
function setRow(s, counts, lang) {
  const n = counts.get(s.key) || { seen: 0, wanted: 0 };
  return {
    key: s.key,
    kind: s.kind,
    name: nameIn(s, lang),
    life: s.kind === 'director' ? lifeOf(s) : null,
    country: s.country || null,
    total: s.works.length,
    seen: n.seen,
    wanted: n.wanted,
  };
}

/** key of a set → { seen, wanted } of the collection, for every kind of set at once. */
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
    for (const s of [...w.people.filter((p) => p.set), ...w.groups]) {
      const n = counts.get(s.key) || { seen: 0, wanted: 0 };
      n[st]++;
      counts.set(s.key, n);
    }
  }
  return { counts, seen, wanted };
}

/**
 * GET film/sets?sp=&by=director|series|award&q=&lang= — the sets the collector has started (most
 * complete first) and the best known ones, or those whose name answers `q`.
 */
export function listFilmSets(u, { sp, by, q, lang = 'en' } = {}) {
  const s = filmSpace(u, sp);
  const c = filmCatalogue();
  const kind = setKind(by);
  const { counts, seen, wanted } = countsOf(holdings(u, s), c);
  const row = (x) => setRow(x, counts, lang);
  const query = String(q || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  // The started sets are listed apart: ask for that many more, so the rest still fills the list.
  const found = searchFilmSets({ q: query, by: kind, limit: LISTED + (query ? 0 : counts.size) }, c);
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
    directors: c.directors.length,
    series: c.series.length,
    awards: c.awards.length,
    started,
    sets: found.sets.filter((x) => !open.has(x.key)).slice(0, LISTED).map(row),
    total: found.total,
    created: c.created,
  };
}

/**
 * GET film/set?sp=&key=&lang=&only=missing|seen&kind=film|short|series&page= — one set. `kinds`
 * says how much of each kind the set has and how much of it is seen; `kind` narrows the list,
 * never the set's own numbers.
 */
export function filmSetView(u, { sp, key, lang = 'en', only, kind, page } = {}) {
  const s = filmSpace(u, sp);
  const c = filmCatalogue();
  const set = c.sets.get(String(key || '')) || fail('set_not_found', 404);
  const map = holdings(u, s);
  let seen = 0;
  let wanted = 0;
  const rows = [];
  const kinds = {};
  const one = Object.values(FILM_KINDS).includes(kind) ? kind : null;
  for (const w of set.works) {
    const st = statusOf(w, map);
    if (st.owned) seen++;
    else if (st.wanted) wanted++;
    const k = (kinds[FILM_KINDS[w.kind]] ||= { total: 0, seen: 0 });
    k.total++;
    if (st.owned) k.seen++;
    if (one && FILM_KINDS[w.kind] !== one) continue;
    if (only === 'missing' ? !st.owned : only === 'seen' ? st.owned : true) rows.push([w, st]);
  }
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const at = Math.min(Math.max(1, Number(page) || 1), pages);
  return {
    set: {
      key: set.key,
      kind: set.kind,
      name: nameIn(set, lang),
      life: set.kind === 'director' ? lifeOf(set) : null,
      country: set.country || null,
      total: set.works.length,
      seen,
      wanted,
      kinds,
      url: 'https://www.wikidata.org/wiki/' + set.q,
    },
    kind: one,
    works: rows.slice((at - 1) * PAGE, at * PAGE).map(([w, st]) => ({ ...filmView(w, lang), ...st })),
    total: rows.length,
    page: at,
    pages,
  };
}

/** What a film gives an item, in the collector's language; `date` is the day it was seen. */
function itemOf(w, lang, date) {
  const v = filmView(w, lang);
  return {
    title: v.title.slice(0, 200),
    year_from: v.year,
    catalog_ref: v.ref,
    f_director: v.people.map((p) => p.name).join(', ').slice(0, 200),
    f_link: v.url,
    f_seen_date: seenDay(date),
  };
}

/**
 * The poster of a series, from TVmaze by the IMDb id the catalogue keeps, as the picture an item
 * takes: by link, with TVmaze named and its page of the series linked, as its licence asks. No
 * longer than `wait` altogether: null when there is none to take, undefined when TVmaze did not
 * answer in time, which does not mean it has none.
 *
 * The first question of a while pays for a new connection and a redirect (1.2 to 1.4 s measured,
 * 0.3 s after it), and a refusal or a broken connection comes at once, so the wait is 4 s and a
 * question that failed is asked once more inside it. Two questions for one series at most
 * (TVmaze allows 20 in 10 s).
 */
export async function posterFor(w, fetchImpl = fetch, wait = 4000) {
  if (w?.kind !== 't' || !w.imdb || env('TVMAZE') === 'off') return null;
  const address = 'https://www.imdb.com/title/' + w.imdb + '/';
  let timer;
  let over = false;
  const late = new Promise((ok) => (timer = setTimeout(() => ((over = true), ok()), wait)));
  const asked = posterOf(address, fetchImpl).then((p) => (p === undefined && !over ? posterOf(address, fetchImpl) : p));
  const p = await Promise.race([asked, late]);
  clearTimeout(timer);
  over = true;
  return p ? { url: p.poster, via: 'TVmaze', page: p.poster_page } : p;
}
/**
 * A series just saved as an item gets its poster before the answer leaves, so that the tick and
 * its picture are one change in the history and "Vrátit" takes both back. Only then is the answer
 * a promise: a film, an item that has a picture or one that was there already is handed back as
 * it is. TVmaze being silent costs nothing but the wait.
 */
export function withPoster(u, it, ref, fetchImpl = fetch) {
  const w = filmByRef(ref);
  if (!it?.id || it.already || it.picture || w?.kind !== 't' || !w.imdb || env('TVMAZE') === 'off') return it;
  return posterFor(w, fetchImpl).then(
    (picture) => (picture ? saveItem(u, { id: it.id, picture }) : it),
    () => it,
  );
}

/**
 * POST film/mark { space, ref, state: 'owned'|'wanted', date, lang } — "Viděno" / "Chci vidět" on
 * a film of a set: a new item from the catalogue, or a wanted one moved to seen (with the day).
 */
export function markFilm(u, b = {}, { fetchImpl = fetch } = {}) {
  const s = filmSpace(u, b.space);
  const w = filmByRef(b.ref) || fail('work_not_found', 404);
  const state = b.state === 'wanted' ? 'wanted' : 'owned';
  const it = markSeen(u, s, w, state, itemOf(w, String(b.lang || 'en').slice(0, 5), state === 'owned' ? b.date : null));
  return withPoster(u, it, w.ref, fetchImpl);
}

register({
  'GET film/sets': { auth: 'user', fn: ({ u, q }) => listFilmSets(u, { sp: q.sp, by: q.by, q: q.q, lang: String(q.lang || 'en').slice(0, 5) }) },
  'GET film/set': { auth: 'user', fn: ({ u, q }) => filmSetView(u, { sp: q.sp, key: q.key, lang: String(q.lang || 'en').slice(0, 5), only: q.only, kind: q.kind, page: q.page }) },
  'POST film/mark': { auth: 'user', fn: ({ u, b }) => markFilm(u, b) },
});
