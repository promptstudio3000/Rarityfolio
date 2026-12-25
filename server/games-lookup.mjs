// Video game lookup for the Games collection:
// Cascading strategy:
//   1. SQLite cache (catalog_refs, 30 days hit / 1 day miss)
//   2. IGDB API (free with Twitch IGDB_CLIENT_ID + IGDB_CLIENT_SECRET)
//   3. Wikidata Search + Entity API fallback (100% free, no API key!)
import { one, run, fail, str } from './db.mjs';
import { register } from './v2/routes.mjs';
import { lookupLimit } from './lookup-quota.mjs';

const KEEP_DAYS = 30;
const MISS_DAYS = 1;
const HEADERS = { 'User-Agent': 'Rarityfolio/1.0 (https://rarityfolio.com)', Accept: 'application/json' };

let igdbToken = { token: '', exp: 0 };

async function getIgdbToken(fetchImpl) {
  const id = process.env.IGDB_CLIENT_ID || '';
  const secret = process.env.IGDB_CLIENT_SECRET || '';
  if (!id || !secret) return null;
  if (igdbToken.token && Date.now() < igdbToken.exp - 60000) return { id, token: igdbToken.token };
  const res = await fetchImpl(
    `https://id.twitch.tv/oauth2/token?client_id=${encodeURIComponent(id)}&client_secret=${encodeURIComponent(secret)}&grant_type=client_credentials`,
    { method: 'POST', signal: AbortSignal.timeout(8000) },
  );
  if (!res.ok) return null;
  const d = await res.json();
  if (!d.access_token) return null;
  igdbToken = { token: d.access_token, exp: Date.now() + (Number(d.expires_in) || 3600) * 1000 };
  return { id, token: d.access_token };
}

function cached(key) {
  const r = one("SELECT data,fetched FROM catalog_refs WHERE source='games-lookup' AND external_id=?", key);
  return r ? { data: JSON.parse(r.data), fetched: r.fetched } : null;
}

function keep(key, data) {
  run(
    `INSERT INTO catalog_refs(source,external_id,data,fetched) VALUES('games-lookup',?,?,datetime('now'))
     ON CONFLICT(source,external_id) DO UPDATE SET data=excluded.data,fetched=excluded.fetched`,
    key,
    JSON.stringify(data),
  );
}

async function searchIgdb(query, fetchImpl) {
  const auth = await getIgdbToken(fetchImpl).catch(() => null);
  if (!auth) return null;
  try {
    const safe = query.replace(/"/g, '');
    const res = await fetchImpl('https://api.igdb.com/v4/games', {
      method: 'POST',
      headers: { ...HEADERS, 'Client-ID': auth.id, Authorization: 'Bearer ' + auth.token, 'Content-Type': 'text/plain' },
      body: `search "${safe}"; fields name,first_release_date,platforms.name,cover.url,url; limit 6;`,
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) return null;
    const rows = await res.json();
    if (!Array.isArray(rows) || !rows.length) return [];
    return rows.map((g) => ({
      title: String(g.name || '').slice(0, 200),
      year: g.first_release_date ? new Date(g.first_release_date * 1000).getUTCFullYear() : null,
      platform: Array.isArray(g.platforms) ? g.platforms.map((p) => p.name).filter(Boolean).slice(0, 4).join(', ') : null,
      cover: g.cover?.url ? 'https:' + g.cover.url.replace('t_thumb', 't_cover_small') : null,
      url: g.url || null,
      source: 'igdb',
    }));
  } catch {
    return null;
  }
}

async function searchWikidataGames(query, fetchImpl) {
  try {
    const url = 'https://www.wikidata.org/w/api.php?' + new URLSearchParams({
      action: 'wbsearchentities',
      search: query,
      language: 'en',
      type: 'item',
      limit: '8',
      format: 'json',
    });
    const res = await fetchImpl(url, { headers: HEADERS, signal: AbortSignal.timeout(8000) });
    // null: Wikidata did not answer (it turns busy addresses away), which is not "no such game".
    if (!res.ok) return null;
    const data = await res.json();
    return (data.search || [])
      .filter((x) => /video game|computer game|console|game/i.test(String(x.description || '')))
      .slice(0, 6)
      .map((x) => {
        const ym = String(x.description || '').match(/\b(19[789]\d|20[0-3]\d)\b/);
        return {
          title: String(x.label || '').slice(0, 200),
          year: ym ? Number(ym[1]) : null,
          platform: x.description ? String(x.description).slice(0, 120) : null,
          cover: null,
          url: x.concepturi || `https://www.wikidata.org/wiki/${x.id}`,
          source: 'wikidata',
        };
      });
  } catch {
    return null;
  }
}

export async function lookupGame(raw, { fetchImpl = fetch, now = new Date() } = {}) {
  const q = str(raw, 120);
  if (q.length < 2) fail('query_too_short');
  const key = q.toLowerCase().replace(/\s+/g, ' ');
  const hit = cached(key);
  if (hit) {
    const age = (now - new Date(hit.fetched.replace(' ', 'T') + 'Z')) / 864e5;
    if (age < (hit.data.missing ? MISS_DAYS : KEEP_DAYS)) {
      return { query: q, games: hit.data.missing ? [] : hit.data.games, cached: true };
    }
  }
  let games = await searchIgdb(q, fetchImpl);
  let answered = games !== null;
  if (games === null || !games.length) {
    const wd = await searchWikidataGames(q, fetchImpl);
    if (wd !== null) answered = true;
    if (wd?.length) games = wd;
    else games = games || [];
  }
  // Nothing is remembered when nobody answered, so the next try asks again.
  if (!games.length && !answered) return { query: q, games, cached: false, failed: true };
  keep(key, games.length ? { games } : { missing: true });
  return { query: q, games, cached: false };
}

register({
  'GET lookup/game': {
    auth: 'user',
    fn: ({ u, q }) => {
      lookupLimit(u);
      return lookupGame(q.q);
    },
  },
});
