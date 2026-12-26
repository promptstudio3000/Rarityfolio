// Films and series by name, from Wikidata (CC0, no key): the search of a film collection
// (server/find.mjs, FIND.films). Three questions per search, all to www.wikidata.org/w/api.php:
//   1. the full-text search, kept to films and series (haswbstatement on "instance of"),
//   2. the entities found: label, original title, first release, director, length, country, genre,
//   3. the names of the people, countries and genres those entities point to.
// What was found is kept for 30 days in catalog_refs (source 'films-lookup'), "nothing found"
// for a day; nothing is kept when Wikidata did not answer (it turns busy addresses away).
// Posters: Wikidata's picture of a film is rarely one, and the posters on Wikipedia are not free
// to reuse, so films have none. A series gets its poster from TVmaze (api.tvmaze.com, no key),
// asked by the IMDb id Wikidata holds: TVmaze lets its pictures be linked straight from its
// picture server and asks to be named as the source (CC BY-SA). Only the link is kept.
// IMDb is linked by its id only, its data are not read.
import { one, run, fail, str } from './db.mjs';
import { env } from './env.mjs';

const KEEP_DAYS = 30;
const MISS_DAYS = 1;
const API = 'https://www.wikidata.org/w/api.php?';
const TVMAZE = 'https://api.tvmaze.com/lookup/shows?imdb=';
const HEADERS = { 'User-Agent': 'Rarityfolio/1.0 (https://rarityfolio.com)', Accept: 'application/json' };
// "Instance of" for what a film collection holds: film, short film, animated film, television
// film, television series, miniseries, anime television series.
const SERIES = new Set(['Q5398426', 'Q1259759', 'Q63952888']);
const KINDS = ['Q11424', 'Q24862', 'Q202866', 'Q506240', ...SERIES];
// Left out of what a search offers: pornographic films (as "instance of" or as a genre).
const ADULT = new Set(['Q185529']);
const MOST = 6;
const LANGS = new Set(['cs', 'en', 'de', 'es', 'fr', 'it', 'pl', 'ja']);

function cached(key) {
  const r = one("SELECT data,fetched FROM catalog_refs WHERE source='films-lookup' AND external_id=?", key);
  return r ? { data: JSON.parse(r.data), fetched: r.fetched } : null;
}
function keep(key, data) {
  run(
    `INSERT INTO catalog_refs(source,external_id,data,fetched) VALUES('films-lookup',?,?,datetime('now'))
     ON CONFLICT(source,external_id) DO UPDATE SET data=excluded.data,fetched=excluded.fetched`,
    key,
    JSON.stringify(data),
  );
}

/** One question to the API: the answer, or null when Wikidata did not answer as it should. */
async function ask(params, fetchImpl) {
  try {
    const res = await fetchImpl(API + new URLSearchParams({ ...params, format: 'json' }), { headers: HEADERS, signal: AbortSignal.timeout(9000) });
    if (!res.ok) return null;
    const d = await res.json();
    return d && !d.error ? d : null;
  } catch {
    return null;
  }
}

/** The values of a property that are not withdrawn, the preferred ones first. */
function values(entity, prop) {
  const list = (entity.claims?.[prop] || []).filter((c) => c.rank !== 'deprecated' && c.mainsnak?.snaktype === 'value');
  list.sort((a, b) => (b.rank === 'preferred') - (a.rank === 'preferred'));
  return list.map((c) => c.mainsnak.datavalue?.value).filter((v) => v != null);
}
const label = (entity, lang) => entity?.labels?.[lang]?.value || entity?.labels?.en?.value || null;

/** A film or a series as the search shows it, from its entity and the names of what it points to. */
export function tidyFilm(entity, names, lang = 'en') {
  const original = values(entity, 'P1476').map((v) => v.text).filter(Boolean)[0] || null;
  const title = label(entity, lang) || original;
  if (!title) return null;
  // The first release anywhere; without one, the year the description names ("2014 short film").
  const years = values(entity, 'P577').map((v) => Number(String(v.time || '').slice(1, 5))).filter((y) => y > 1870 && y < 2100);
  const said = String(entity.descriptions?.en?.value || '').match(/\b(18[89]\d|19\d\d|20\d\d)\b/);
  const named = (prop, most) => [...new Set(values(entity, prop).map((v) => names.get(v.id)).filter(Boolean))].slice(0, most);
  const minutes = values(entity, 'P2047').find((v) => String(v.unit || '').endsWith('/Q7727'));
  const wiki = entity.sitelinks?.[lang + 'wiki'] ? [lang, entity.sitelinks[lang + 'wiki'].title] : entity.sitelinks?.enwiki ? ['en', entity.sitelinks.enwiki.title] : null;
  const imdb = values(entity, 'P345').find((v) => /^tt\d{6,10}$/.test(String(v))) || null;
  return {
    id: entity.id,
    title: String(title).slice(0, 200),
    original: original && original.toLowerCase() !== String(title).toLowerCase() ? String(original).slice(0, 200) : null,
    kind: values(entity, 'P31').some((v) => SERIES.has(v.id)) ? 'series' : 'film',
    year: years.length ? Math.min(...years) : said ? Number(said[1]) : null,
    directors: named('P57', 3),
    countries: named('P495', 2),
    genres: named('P136', 2),
    minutes: minutes && Number(minutes.amount) > 0 ? Math.round(Number(minutes.amount)) : null,
    url: wiki ? 'https://' + wiki[0] + '.wikipedia.org/wiki/' + encodeURIComponent(wiki[1].replace(/ /g, '_')) : 'https://www.wikidata.org/wiki/' + entity.id,
    imdb: imdb ? 'https://www.imdb.com/title/' + imdb + '/' : null,
  };
}

/**
 * The poster of a series at TVmaze, by the IMDb address tidyFilm gives: { poster, poster_page },
 * null when TVmaze has no such series or no picture of it, undefined when it did not answer.
 */
export async function posterOf(imdb, fetchImpl = fetch) {
  const id = imdb?.match(/\/title\/(tt\d{6,10})\//)?.[1];
  if (!id) return null;
  try {
    // The answer is a redirect to the series, which fetch follows.
    const res = await fetchImpl(TVMAZE + id, { headers: HEADERS, signal: AbortSignal.timeout(5000) });
    if (res.status === 404) return null;
    if (!res.ok) return undefined;
    const show = await res.json();
    const poster = show?.image?.medium;
    if (typeof poster !== 'string' || !/^https:\/\/static\.tvmaze\.com\/uploads\/images\/[\w/.-]+$/.test(poster)) return null;
    const page = typeof show.url === 'string' && /^https:\/\/www\.tvmaze\.com\/shows\/\d+(?:\/[\w-]*)?$/.test(show.url) ? show.url : null;
    return { poster, poster_page: page };
  } catch {
    return undefined;
  }
}

/**
 * Films and series whose name matches `raw`, with labels in `lang` where Wikidata has them.
 * Returns { query, films, cached } and `failed: true` when Wikidata did not answer.
 */
export async function lookupFilm(raw, { lang = 'en', fetchImpl = fetch, now = new Date() } = {}) {
  const q = str(raw, 120);
  if (q.length < 2) fail('query_too_short');
  const lg = LANGS.has(lang) ? lang : 'en';
  const key = lg + ':' + q.toLowerCase().replace(/\s+/g, ' ');
  const hit = cached(key);
  if (hit) {
    const age = (now - new Date(hit.fetched.replace(' ', 'T') + 'Z')) / 864e5;
    // An answer whose posters could not be asked for is kept only as long as "nothing found".
    if (age < (hit.data.missing || hit.data.partial ? MISS_DAYS : KEEP_DAYS)) return { query: q, films: hit.data.missing ? [] : hit.data.films, cached: true };
  }
  const failed = { query: q, films: [], cached: false, failed: true };
  // The words as written; search operators in them would change the question.
  const words = q.replace(/["|:]/g, ' ').replace(/\s+/g, ' ').trim();
  const found = await ask({ action: 'query', list: 'search', srsearch: words + ' haswbstatement:' + KINDS.map((k) => 'P31=' + k).join('|'), srlimit: String(MOST), srprop: '' }, fetchImpl);
  if (!found) return failed;
  const ids = (found.query?.search || []).map((x) => x.title).filter((t) => /^Q\d+$/.test(t));
  if (!ids.length) {
    keep(key, { missing: true });
    return { query: q, films: [], cached: false };
  }
  const languages = lg === 'en' ? 'en' : lg + '|en';
  const got = await ask({ action: 'wbgetentities', ids: ids.join('|'), props: 'labels|descriptions|claims|sitelinks', languages, sitefilter: lg === 'en' ? 'enwiki' : lg + 'wiki|enwiki' }, fetchImpl);
  if (!got?.entities) return failed;
  const entities = ids
    .map((id) => got.entities[id])
    .filter((x) => x && x.missing == null && ![...values(x, 'P31'), ...values(x, 'P136')].some((v) => ADULT.has(v.id)));
  // The people, countries and genres named by id: their names in one more question.
  const refs = [...new Set(entities.flatMap((x) => [...values(x, 'P57').slice(0, 3), ...values(x, 'P495').slice(0, 2), ...values(x, 'P136').slice(0, 2)].map((v) => v.id)).filter(Boolean))].slice(0, 50);
  const names = new Map();
  if (refs.length) {
    const r = await ask({ action: 'wbgetentities', ids: refs.join('|'), props: 'labels', languages }, fetchImpl);
    // Without the names a film would be kept for a month with no director: ask again next time.
    if (!r?.entities) return failed;
    for (const id of refs) {
      const name = label(r.entities[id], lg);
      if (name) names.set(id, name);
    }
  }
  const films = entities.map((x) => tidyFilm(x, names, lg)).filter(Boolean);
  // Posters of the series among them, all asked at once (TVmaze allows 20 questions in 10 seconds).
  let partial = false;
  if (env('TVMAZE') !== 'off') {
    await Promise.all(
      films.map(async (f) => {
        if (f.kind !== 'series' || !f.imdb) return;
        const p = await posterOf(f.imdb, fetchImpl);
        if (p === undefined) partial = true;
        else if (p) Object.assign(f, p);
      }),
    );
  }
  keep(key, films.length ? { films, ...(partial ? { partial: true } : {}) } : { missing: true });
  return { query: q, films, cached: false };
}
