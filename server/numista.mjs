// Numista details of a coin type (design/SBIRKY-VRSTVY.md, kap. 8, F4), asked by N# only.
// The offline catalogue (coins-catalogue.mjs) already gives every type its N#: one GET /v3/types/{N#}
// per coin type, answered once and kept in catalog_refs for everyone (source 'numista'). The free
// API allows 2 000 requests a month for the whole app.
//
// Search (GET /v3/types?q=) only for what the offline catalogue lacks: Wikidata has almost no types of
// the United States, the United Kingdom, Switzerland, Sweden… (Lubos, 30. 11. 2026: "z Numisty až při
// hledání"). Asked only by a click when the offline search found nothing, one call per new query,
// kept for a year for everyone (source 'numista-q'), at most RARITYFOLIO_NUMISTA_SEARCH_DAY (30) new
// queries a day for the whole app, within the same monthly budget and per-collector limit.
//
// Frugal on purpose (Lubos, 30. 11. 2026):
//   - only on request: the detail shows cached details by itself, an uncached type needs a click;
//   - a monthly budget below the free quota (RARITYFOLIO_NUMISTA_MONTHLY, default 1 500) and at most
//     10 new types per collector a day; a cached answer costs nothing;
//   - cached answers are kept for good (10 years).
// Who may ask (RARITYFOLIO_NUMISTA_ACCESS): 'all' (default for now), 'admin', 'off'. A paid coin
// layer will plug in here (numistaAllowed) once payments exist.
//
// Key: RARITYFOLIO_NUMISTA_KEY in /etc/rarityfolio/secrets.env, never in the repository.
// Numista's terms ask for the N# and a link to Numista with its data. Photos belong to their authors
// (picture_copyright): they are passed on only with the author and a link, and only while
// RARITYFOLIO_NUMISTA_IMAGES=on (off by default until the image terms are confirmed).
import { db, one, run, fail } from './db.mjs';
import { env } from './env.mjs';
import { register } from './v2/routes.mjs';
import { profile } from './auth.mjs';

const API = 'https://api.numista.com/v3/';
// Kept for good: a type's data hardly changes, and every refresh costs a call of the shared quota.
const KEEP_DAYS = 3650;
const PER_USER_DAY = 10;
const SEARCH_KEEP_DAYS = 365;
const searchDay = () => Number(env('NUMISTA_SEARCH_DAY') || 30);
const key = () => env('NUMISTA_KEY') || '';
const monthly = () => Number(env('NUMISTA_MONTHLY') || 1500);
export const numistaEnabled = () => !!key() && env('NUMISTA_ACCESS') !== 'off';
export const imagesOn = () => env('NUMISTA_IMAGES') === 'on';

let ready = false;
function ensureTables() {
  if (ready) return;
  db.exec(`CREATE TABLE IF NOT EXISTS numista_usage(month TEXT PRIMARY KEY, calls INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS numista_user_day(user_id INTEGER NOT NULL, day TEXT NOT NULL, calls INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(user_id, day));
    CREATE TABLE IF NOT EXISTS numista_search_day(day TEXT PRIMARY KEY, calls INTEGER NOT NULL DEFAULT 0);`);
  ready = true;
}

export function numistaAllowed(user) {
  if (!numistaEnabled()) return false;
  const access = env('NUMISTA_ACCESS') || 'all';
  if (access === 'admin') return !!profile(one('SELECT * FROM users WHERE id=?', user) || {})?.admin;
  return true;
}

/** Calls used this month and what is left of the budget. */
export function usage(now = new Date()) {
  ensureTables();
  const month = now.toISOString().slice(0, 7);
  const calls = one('SELECT calls FROM numista_usage WHERE month=?', month)?.calls ?? 0;
  return { month, calls, budget: monthly(), left: Math.max(0, monthly() - calls) };
}
function spend(u, now) {
  const { month, left } = usage(now);
  if (left <= 0) fail('numista_budget', 429);
  const day = now.toISOString().slice(0, 10);
  const mine = one('SELECT calls FROM numista_user_day WHERE user_id=? AND day=?', u, day)?.calls ?? 0;
  if (mine >= PER_USER_DAY) fail('try_later', 429);
  run('INSERT INTO numista_usage(month,calls) VALUES(?,1) ON CONFLICT(month) DO UPDATE SET calls=calls+1', month);
  run('INSERT INTO numista_user_day(user_id,day,calls) VALUES(?,?,1) ON CONFLICT(user_id,day) DO UPDATE SET calls=calls+1', u, day);
  run('DELETE FROM numista_user_day WHERE day < ?', new Date(now - 7 * 864e5).toISOString().slice(0, 10));
}

const side = (s) =>
  s && {
    lettering: s.lettering || null,
    translation: s.lettering_translation || null,
    description: s.description || null,
    engravers: s.engravers || [],
    picture: s.picture || null,
    thumbnail: s.thumbnail || null,
    copyright: s.picture_copyright || null,
    copyright_url: s.picture_copyright_url || null,
    license: s.picture_license_name || null,
    license_url: s.picture_license_url || null,
  };
/** The parts of a Numista type the app uses (the raw answer is not kept). */
export function tidyType(t) {
  return {
    id: t.id,
    url: t.url || 'https://en.numista.com/catalogue/pieces' + t.id + '.html',
    title: t.title,
    type: t.type || null,
    category: t.category || null,
    issuer: t.issuer?.name || null,
    issuer_code: t.issuer?.code || null,
    years: [t.min_year ?? null, t.max_year ?? null],
    ruler: (t.ruler || []).map((r) => r.name).filter(Boolean),
    value: t.value?.text || null,
    numeric_value: t.value?.numeric_value ?? null,
    currency: t.value?.currency?.full_name || t.value?.currency?.name || null,
    composition: t.composition?.text || null,
    technique: t.technique?.text || null,
    weight: t.weight ?? null,
    size: t.size ?? null,
    thickness: t.thickness ?? null,
    shape: t.shape || null,
    orientation: t.orientation || null,
    demonetized: t.demonetization?.is_demonetized ?? null,
    topic: t.commemorated_topic || null,
    obverse: side(t.obverse),
    reverse: side(t.reverse),
    edge: t.edge ? { description: t.edge.description || null, lettering: t.edge.lettering || null } : null,
    mints: (t.mints || []).map((m) => m.name).filter(Boolean),
    references: (t.references || []).map((r) => (r.catalogue?.code ? r.catalogue.code + ' ' + r.number : r.number)).filter(Boolean),
  };
}

export function cached(n) {
  const r = one("SELECT data,fetched FROM catalog_refs WHERE source='numista' AND external_id=?", String(n));
  return r ? { ...JSON.parse(r.data), fetched: r.fetched } : null;
}
/** What the client gets: photos only while allowed, always with their author. */
export function publicView(t) {
  if (!t) return null;
  if (imagesOn()) return t;
  const strip = (s) => s && { ...s, picture: null, thumbnail: null };
  return { ...t, obverse: strip(t.obverse), reverse: strip(t.reverse) };
}

/** One type by N#: from the cache, else (when asked to) one API call within the budget. */
export async function numistaType(u, n, { fetch: fetchNew = false, fetchImpl = fetch, now = new Date() } = {}) {
  const id = Number(n);
  if (!Number.isInteger(id) || id < 1 || id > 1e9) fail('invalid_number');
  ensureTables();
  const hit = cached(id);
  const fresh = hit && now - new Date(hit.fetched + 'Z') < KEEP_DAYS * 864e5;
  if (hit && (fresh || !fetchNew)) return { type: hit, cached: true, stale: !fresh };
  if (!fetchNew) return { type: null, cached: false };
  if (!numistaAllowed(u)) fail('numista_unavailable', 503);
  spend(u, now);
  const res = await fetchImpl(API + 'types/' + id + '?lang=en', {
    headers: { 'Numista-API-Key': key(), 'User-Agent': 'Rarityfolio/1.0', Accept: 'application/json' },
    signal: AbortSignal.timeout(15000),
  });
  if (res.status === 404) fail('coin_not_found', 404);
  if (!res.ok) {
    if (hit) return { type: hit, cached: true, stale: true };
    fail('numista_http_' + res.status, 502);
  }
  const t = tidyType(await res.json());
  run(
    `INSERT INTO catalog_refs(source,external_id,data,fetched) VALUES('numista',?,?,datetime('now'))
     ON CONFLICT(source,external_id) DO UPDATE SET data=excluded.data,fetched=excluded.fetched`,
    String(id),
    JSON.stringify(t),
  );
  return { type: { ...cached(id) }, cached: false };
}

/** A search as it is cached: folded, single spaces, at most 60 characters. */
export const searchKey = (q) =>
  String(q ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}.,/ ]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);

/** The few fields of a search hit the app keeps (a type's full data comes by N# later). */
const tidyHit = (t) => ({
  id: t.id,
  title: t.title,
  issuer: t.issuer?.name || null,
  issuer_code: t.issuer?.code || null,
  years: [t.min_year ?? null, t.max_year ?? null],
});

export function cachedSearch(q, now = new Date()) {
  const k = searchKey(q);
  if (k.length < 3) return null;
  const r = one("SELECT data,fetched FROM catalog_refs WHERE source='numista-q' AND external_id=?", k);
  if (!r || now - new Date(r.fetched + 'Z') > SEARCH_KEEP_DAYS * 864e5) return null;
  return JSON.parse(r.data);
}

/**
 * Coins of Numista for a query: from the cache (free), else (when asked to) one API call within the
 * monthly budget, the collector's daily limit and the app's daily search cap.
 */
export async function numistaSearch(u, q, { fetch: fetchNew = false, fetchImpl = fetch, now = new Date() } = {}) {
  const k = searchKey(q);
  if (k.length < 3) fail('query_too_short');
  ensureTables();
  const hit = cachedSearch(k, now);
  if (hit) return { coins: hit.coins, total: hit.total, cached: true };
  if (!fetchNew) return { coins: [], total: 0, cached: false };
  if (!numistaAllowed(u)) fail('numista_unavailable', 503);
  const day = now.toISOString().slice(0, 10);
  if ((one('SELECT calls FROM numista_search_day WHERE day=?', day)?.calls ?? 0) >= searchDay()) fail('try_later', 429);
  spend(u, now);
  run('INSERT INTO numista_search_day(day,calls) VALUES(?,1) ON CONFLICT(day) DO UPDATE SET calls=calls+1', day);
  run('DELETE FROM numista_search_day WHERE day < ?', new Date(now - 7 * 864e5).toISOString().slice(0, 10));
  const url = API + 'types?' + new URLSearchParams({ q: k, category: 'coin', lang: 'en', count: '25' });
  const res = await fetchImpl(url, {
    headers: { 'Numista-API-Key': key(), 'User-Agent': 'Rarityfolio/1.0', Accept: 'application/json' },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) fail('numista_http_' + res.status, 502);
  const body = await res.json();
  const data = { total: Number(body.count) || 0, coins: (body.types || []).slice(0, 25).map(tidyHit) };
  run(
    `INSERT INTO catalog_refs(source,external_id,data,fetched) VALUES('numista-q',?,?,datetime('now'))
     ON CONFLICT(source,external_id) DO UPDATE SET data=excluded.data,fetched=excluded.fetched`,
    k,
    JSON.stringify(data),
  );
  return { ...data, cached: false };
}

/** A Numista search hit in the shape of a catalogue coin (coinView), ready for the item form. */
export function hitView(h) {
  const [from, to] = h.years || [];
  return {
    ref: 'numista:' + h.id,
    title: h.title,
    name: h.title,
    country: h.issuer,
    code: null,
    value: null,
    unit: null,
    year: from && from === to ? from : null,
    years: [from ?? null, to ?? null],
    numista: h.id,
    numista_url: 'https://en.numista.com/catalogue/pieces' + h.id + '.html',
    kind: 'numista',
  };
}

register({
  'GET coins/numista/search': {
    auth: 'user',
    fn: async ({ u, q }) => {
      const r = await numistaSearch(u, q.q, { fetch: q.fetch === '1' });
      return { total: r.total, cached: r.cached, coins: r.coins.map(hitView), can: numistaAllowed(u) };
    },
  },
  'GET coins/numista': {
    auth: 'user',
    fn: async ({ u, q }) => {
      const r = await numistaType(u, q.n, { fetch: q.fetch === '1' });
      return { ...r, type: publicView(r.type), can: numistaAllowed(u) };
    },
  },
  'GET coins/numista/usage': { auth: 'admin', fn: () => usage() },
});
