// P7 · pull statistics: published studies (data/pack-studies.json) and community odds from packs
// logged in V1, per rarity class, with Wilson 95 % confidence intervals. Community numbers appear
// only from 30 complete packs by at least 5 collectors who agreed to share.
import { readFileSync } from 'node:fs';
import { one, all, run, str, int, fail, root } from '../db.mjs';
import { register } from './routes.mjs';

export const THRESHOLD = { packs: 30, users: 5 };
const MAX = Number.MAX_SAFE_INTEGER;

/** Wilson score interval for x successes in n trials (95 %). */
export function wilson(x, n, z = 1.96) {
  if (!n) return null;
  const p = x / n;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return { p, low: Math.max(0, c - h), high: Math.min(1, c + h) };
}
const round = (v, digits = 5) => (v == null ? null : Math.round(v * 10 ** digits) / 10 ** digits);
const oneIn = (p) => (p > 0 ? Math.round(1 / p) : null);

let studies = null;
/** Studies of V1 (data/pack-studies.json) plus the per-tier table in data/pull-rates.json. */
function allStudies() {
  if (studies) return studies;
  const v1 = JSON.parse(readFileSync(root + 'data/pack-studies.json', 'utf8'));
  let rates = [];
  try {
    rates = JSON.parse(readFileSync(root + 'data/pull-rates.json', 'utf8')).rates.map((r) => ({
      set_id: r.set_id,
      rarity: r.rarity,
      observations: r.hits,
      packs_sampled: r.packs,
      cards: r.cards,
      published: r.checked,
      source: r.source,
      reconstructed: r.reconstructed,
    }));
  } catch {
    rates = [];
  }
  const key = (s) => s.set_id + '|' + String(s.rarity || '').toLowerCase() + '|' + (s.name || '');
  const seen = new Set(rates.map(key));
  studies = [...rates, ...v1.filter((s) => !seen.has(key(s)))];
  return studies;
}
function published(setId) {
  return allStudies()
    .filter((s) => s.set_id === setId)
    .map((s) => {
      if (Number.isFinite(s.observations) && Number.isFinite(s.packs_sampled)) {
        const ci = wilson(s.observations, s.packs_sampled);
        return {
          rarity: s.rarity,
          name: s.name || null,
          numbers: s.numbers || [],
          hits: s.observations,
          packs: s.packs_sampled,
          rate: round(ci.p),
          low: round(ci.low),
          high: round(ci.high),
          oneIn: oneIn(ci.p),
          // A specific card of the tier, when the tier size is known.
          cards: s.cards || null,
          specificOneIn: s.cards ? oneIn(ci.p / s.cards) : null,
          reconstructed: !!s.reconstructed,
          source: s.source,
          published: s.published,
          kind: 'observed',
        };
      }
      return {
        rarity: s.rarity,
        name: s.name || null,
        numbers: s.numbers || [],
        rate: s.per_pack_probability,
        oneIn: oneIn(s.per_pack_probability),
        packs: s.sample_size_exclusive_lower_bound || null,
        source: s.source,
        published: s.published,
        kind: 'estimate',
      };
    });
}

/** Set a pack came from: explicit metadata, otherwise the set most of its cards belong to. */
function packRows(where, ...args) {
  return all(
    `SELECT o.id,o.user_id,o.opened,o.closed,m.set_id meta_set,m.product_id,coalesce(m.complete,0) complete,
       (SELECT c.set_id FROM pack_pulls i JOIN printings p ON p.id=i.printing_id JOIN cards c ON c.id=p.card_id
        WHERE i.user_id=o.user_id AND i.pack_id=o.id GROUP BY c.set_id ORDER BY sum(i.qty) DESC LIMIT 1) inferred,
       (SELECT coalesce(sum(qty),0) FROM pack_pulls i WHERE i.user_id=o.user_id AND i.pack_id=o.id) cards
     FROM opened_packs o LEFT JOIN pack_meta m ON m.pack_id=o.id WHERE ${where}`,
    ...args,
  ).map((p) => ({ ...p, set_id: p.meta_set || p.inferred || null }));
}
function rarityHits(packIds) {
  if (!packIds.length) return new Map();
  // rarity → number of packs with at least one card of it
  return new Map(
    all(
      `SELECT c.rarity,count(DISTINCT i.pack_id) n FROM pack_pulls i JOIN printings p ON p.id=i.printing_id JOIN cards c ON c.id=p.card_id
       WHERE i.pack_id IN (SELECT value FROM json_each(?)) AND c.rarity IS NOT NULL GROUP BY c.rarity`,
      JSON.stringify(packIds),
    ).map((r) => [r.rarity, r.n]),
  );
}
function classes(packs) {
  const hits = rarityHits(packs.map((p) => p.id));
  return [...hits.entries()]
    .map(([rarity, n]) => {
      const ci = wilson(n, packs.length);
      return { rarity, packs: n, rate: round(ci.p), low: round(ci.low), high: round(ci.high), oneIn: oneIn(ci.p) };
    })
    .sort((a, b) => b.rate - a.rate);
}

export function setStats(u, setId) {
  const set = one('SELECT id,code,name,series,released FROM sets WHERE id=?', str(setId, 60));
  if (!set) fail('set_not_found', 404);
  const community = packRows(
    'o.closed IS NOT NULL AND coalesce(m.complete,0)=1 AND o.user_id IN (SELECT user_id FROM stats_consent WHERE packs=1)',
  ).filter((p) => p.set_id === set.id && p.cards > 0);
  const users = new Set(community.map((p) => p.user_id)).size;
  const enough = community.length >= THRESHOLD.packs && users >= THRESHOLD.users;
  const mine = packRows('o.user_id=? AND o.closed IS NOT NULL AND coalesce(m.complete,0)=1', u).filter((p) => p.set_id === set.id && p.cards > 0);
  return {
    set,
    threshold: THRESHOLD,
    published: published(set.id),
    community: { packs: community.length, users, enough, classes: enough ? classes(community) : [] },
    mine: { packs: mine.length, classes: classes(mine) },
  };
}

export function statsOverview(u) {
  const studies = allStudies();
  const counts = new Map();
  const bump = (id, key) => {
    if (!id) return;
    if (!counts.has(id)) counts.set(id, { studies: 0, community: 0, mine: 0 });
    counts.get(id)[key]++;
  };
  for (const s of studies) bump(s.set_id, 'studies');
  const consent = new Set(all('SELECT user_id FROM stats_consent WHERE packs=1').map((r) => r.user_id));
  for (const p of packRows('o.closed IS NOT NULL AND coalesce(m.complete,0)=1')) {
    if (consent.has(p.user_id)) bump(p.set_id, 'community');
    if (p.user_id === u) bump(p.set_id, 'mine');
  }
  const sets = new Map(all('SELECT id,code,name,released FROM sets WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify([...counts.keys()])).map((s) => [s.id, s]));
  const packs = packRows('o.user_id=?', u)
    .sort((a, b) => b.id - a.id)
    .slice(0, 50)
    .map((p) => ({ ...p, set: sets.get(p.set_id) || (p.set_id ? one('SELECT id,code,name FROM sets WHERE id=?', p.set_id) : null) }));
  return {
    threshold: THRESHOLD,
    consent: !!one('SELECT packs FROM stats_consent WHERE user_id=?', u)?.packs,
    sets: [...counts.entries()]
      .filter(([id]) => sets.has(id))
      .map(([id, c]) => ({ ...sets.get(id), ...c }))
      .sort((a, b) => String(b.released).localeCompare(String(a.released))),
    packs,
  };
}

function saveMeta(u, b) {
  const pack = one('SELECT id FROM opened_packs WHERE id=? AND user_id=?', int(Number(b.pack), 1, MAX), u);
  if (!pack) fail('pack_not_found', 404);
  const set = b.set ? one('SELECT id FROM sets WHERE id=?', str(b.set, 60))?.id || fail('set_not_found', 404) : null;
  const product = b.product ? one('SELECT id FROM products WHERE id=?', str(b.product, 200))?.id || fail('product_not_found', 404) : null;
  run(
    `INSERT INTO pack_meta(pack_id,user_id,set_id,product_id,complete) VALUES(?,?,?,?,?)
     ON CONFLICT(pack_id) DO UPDATE SET set_id=excluded.set_id,product_id=excluded.product_id,complete=excluded.complete,updated=CURRENT_TIMESTAMP`,
    pack.id,
    u,
    set,
    product,
    Number(!!b.complete),
  );
  return { ok: true };
}

register({
  'GET pack-stats': { auth: 'user', fn: ({ u, q }) => (q.set ? setStats(u, q.set) : statsOverview(u)) },
  'POST pack-meta': { auth: 'user', fn: ({ u, b }) => saveMeta(u, b) },
  'POST pack-consent': {
    auth: 'user',
    fn: ({ u, b }) => {
      run(
        'INSERT INTO stats_consent(user_id,packs) VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET packs=excluded.packs,updated=CURRENT_TIMESTAMP',
        u,
        Number(!!b.share),
      );
      return { consent: !!b.share };
    },
  },
});
