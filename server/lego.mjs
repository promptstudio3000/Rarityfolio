// LEGO set lookup + visual brick/minifig/set recognition.
// A set is found in the offline catalogue first (server/lego-catalogue.mjs: by number, by name, from
// the numbers and words read off a box, from the box's barcode), so none of it needs an API key.
// The Rebrickable API (cached in catalog_refs) is only asked for a number the catalogue does not
// have yet, when REBRICKABLE_API_KEY is set. Brickognize (free community vision API) recognises a
// brick or a minifigure from a photo; it requires member auth + AI consent + rate limit.
import { one, run, fail, str } from './db.mjs';
import { env } from './env.mjs';
import { register } from './v2/routes.mjs';
import { requireAiConsent, hasAiConsent } from './account.mjs';
import { photoOf } from './scan-ai.mjs';
import { ownSpace } from './collections.mjs';
import { lookupLimit, spendUserDay } from './lookup-quota.mjs';
import { normalizeBarcode } from '../public/barcode.js';
import { catalogue, setByNumber, setView, searchLegoSets, matchLegoText, foundSet } from './lego-catalogue.mjs';
import { lookupBarcode } from './products-lookup.mjs';

const REBRICKABLE = 'https://rebrickable.com/api/v3/lego';
const BRICKOGNIZE = 'https://api.brickognize.com/predict/';
const KEEP_DAYS = 90;
const MISS_DAYS = 1;
const HEADERS = { 'User-Agent': 'Rarityfolio/1.0 (https://rarityfolio.com)', Accept: 'application/json' };
const rebrickableKey = () => process.env.REBRICKABLE_API_KEY || '';

export function normalizeLegoSet(raw) {
  const m = String(raw || '').trim().match(/^(\d{3,7})(?:-(\d+))?$/);
  if (!m) return null;
  return { base: m[1], full: `${m[1]}-${m[2] || '1'}` };
}

function cached(key) {
  const r = one("SELECT data,fetched FROM catalog_refs WHERE source='rebrickable' AND external_id=?", key);
  return r ? { data: JSON.parse(r.data), fetched: r.fetched } : null;
}

function keep(key, data) {
  run(
    `INSERT INTO catalog_refs(source,external_id,data,fetched) VALUES('rebrickable',?,?,datetime('now'))
     ON CONFLICT(source,external_id) DO UPDATE SET data=excluded.data,fetched=excluded.fetched`,
    key,
    JSON.stringify(data),
  );
}

/** Looks up a LEGO set by set number (e.g. "75192" or "75192-1"): offline catalogue → cache → Rebrickable API. */
export async function lookupLegoSet(raw, { fetchImpl = fetch, now = new Date() } = {}) {
  const s = normalizeLegoSet(raw);
  if (!s) fail('invalid_set_number');
  const own = setByNumber(String(raw).trim());
  if (own) return { set_number: s.base, set: setView(own), cached: true, configured: true };
  const hit = cached(s.full);
  if (hit) {
    const age = (now - new Date(hit.fetched.replace(' ', 'T') + 'Z')) / 864e5;
    if (age < (hit.data.missing ? MISS_DAYS : KEEP_DAYS)) {
      return { set_number: s.base, set: hit.data.missing ? null : hit.data, cached: true };
    }
  }
  const links = {
    bricklink: `https://www.bricklink.com/v2/catalog/catalogitem.page?S=${encodeURIComponent(s.full)}`,
    brickset: `https://brickset.com/sets/${encodeURIComponent(s.full)}`,
    rebrickable: `https://rebrickable.com/sets/${encodeURIComponent(s.full)}/`,
  };
  const key = rebrickableKey();
  if (!key) {
    // With the catalogue on board the number simply is not a known set; without it nothing can be looked up.
    return { set_number: s.base, set: null, cached: false, configured: catalogue().sets.length > 0, links };
  }
  const res = await fetchImpl(`${REBRICKABLE}/sets/${encodeURIComponent(s.full)}/`, {
    headers: { ...HEADERS, Authorization: 'key ' + key },
    signal: AbortSignal.timeout(10000),
  });
  if (res.status === 404) {
    keep(s.full, { missing: true });
    return { set_number: s.base, set: null, cached: false, configured: true, links };
  }
  if (!res.ok) {
    if (hit && !hit.data.missing) return { set_number: s.base, set: hit.data, cached: true, stale: true, links };
    fail('lego_lookup_failed', 502);
  }
  const d = await res.json();
  let theme = null;
  if (Number.isInteger(d.theme_id)) {
    const tHit = cached('theme:' + d.theme_id);
    if (tHit && !tHit.data.missing) theme = tHit.data.name;
    else {
      try {
        const tr = await fetchImpl(`${REBRICKABLE}/themes/${d.theme_id}/`, {
          headers: { ...HEADERS, Authorization: 'key ' + key },
          signal: AbortSignal.timeout(6000),
        });
        if (tr.ok) {
          theme = (await tr.json()).name || null;
          if (theme) keep('theme:' + d.theme_id, { name: theme });
        }
      } catch {}
    }
  }
  const set = {
    set_number: s.base,
    set_num: d.set_num || s.full,
    title: d.name ? String(d.name).slice(0, 200) : null,
    year: Number.isInteger(d.year) ? d.year : null,
    pieces: Number.isInteger(d.num_parts) ? d.num_parts : null,
    theme,
    image: typeof d.set_img_url === 'string' && /^https?:\/\//.test(d.set_img_url) ? d.set_img_url : null,
    url: typeof d.set_url === 'string' && /^https?:\/\//.test(d.set_url) ? d.set_url : links.rebrickable,
    source: 'rebrickable',
  };
  keep(s.full, set);
  return { set_number: s.base, set, cached: false, configured: true, links };
}

/**
 * Visual recognition of a LEGO brick, minifigure or set via Brickognize API (free).
 * Guarded by member auth + AI consent because the photo leaves the device.
 */
export async function recognizeLegoVisual(u, b, { fetchImpl = fetch, now = new Date() } = {}) {
  // Only from the member's own LEGO collection: the scanner never runs for another kind of item.
  if (ownSpace(u, b.space).preset !== 'lego') fail('wrong_collection', 409);
  requireAiConsent(u);
  if (env('BRICKOGNIZE') === 'off') fail('lego_visual_unavailable', 503);
  const b64 = photoOf(b.image);
  spendUserDay(u, 'brickognize', 30, now);
  const buf = Buffer.from(b64, 'base64');
  const form = new FormData();
  form.append('query_image', new Blob([buf], { type: 'image/jpeg' }), 'query.jpg');
  const kind = ['parts', 'figs', 'sets'].includes(b.kind) ? b.kind + '/' : '';
  const res = await fetchImpl(BRICKOGNIZE + kind, {
    method: 'POST',
    headers: { 'User-Agent': HEADERS['User-Agent'], Accept: 'application/json' },
    body: form,
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) fail('lego_visual_failed', 502);
  const data = await res.json();
  const items = (Array.isArray(data.items) ? data.items : []).slice(0, 6).map((it) => ({
    id: String(it.id || ''),
    name: String(it.name || '').slice(0, 200),
    type: String(it.type || 'part'),
    category: it.category ? String(it.category).slice(0, 120) : null,
    score: Number(it.score) || 0,
    image: typeof it.img_url === 'string' && /^https?:\/\//.test(it.img_url) ? it.img_url : null,
    url: Array.isArray(it.external_sites) && it.external_sites[0]?.url ? it.external_sites[0].url : null,
  }));
  return { items, source: 'brickognize' };
}

/* ---- The box's barcode → the set ---- */
// LEGO prints an EAN/UPC on the box, and no free database maps it to the set number. So the answer
// comes from (1) what collectors taught the app: someone scanned the code and then picked the set,
// and (2) an open product database whose product name carries the set number. A code that nobody
// knows yet is learned the first time its set is picked.
const eanRow = (code) => {
  const r = one("SELECT data FROM catalog_refs WHERE source='lego-ean' AND external_id=?", code);
  return r ? JSON.parse(r.data) : null;
};
/** The set most collectors named for this code (the earliest wins a tie). */
function learnedSet(code) {
  const votes = eanRow(code)?.votes || {};
  let best = null;
  for (const [num, users] of Object.entries(votes)) if (!best || users.length > best[1]) best = [num, users.length];
  return best ? setByNumber(best[0]) : null;
}
/** One member's word that this code is on the box of this set; a member has one vote per code. */
export function learnLegoBarcode(u, raw, setNum) {
  const n = normalizeBarcode(raw);
  if (!n || n.kind === 'isbn') fail('invalid_barcode');
  const set = setByNumber(setNum) || fail('invalid_set_number');
  const data = eanRow(n.code) || { votes: {} };
  for (const k of Object.keys(data.votes)) {
    data.votes[k] = data.votes[k].filter((x) => x !== u);
    if (!data.votes[k].length) delete data.votes[k];
  }
  (data.votes[set.num] ||= []).push(u);
  run(
    `INSERT INTO catalog_refs(source,external_id,data,fetched) VALUES('lego-ean',?,?,datetime('now'))
     ON CONFLICT(source,external_id) DO UPDATE SET data=excluded.data,fetched=excluded.fetched`,
    n.code,
    JSON.stringify(data),
  );
  return { ok: true };
}
/** The set a box's barcode belongs to, or null with the code, so the form can ask for the number. */
export async function lookupLegoBarcode(raw, { fetchImpl = fetch, now = new Date() } = {}) {
  const n = normalizeBarcode(raw);
  if (!n || n.kind === 'isbn') fail('invalid_barcode');
  const known = learnedSet(n.code);
  if (known) return { code: n.code, set: setView(known), source: 'collectors' };
  const p = (await lookupBarcode(n.code, { preset: 'lego', fetchImpl, now }).catch(() => null))?.product;
  if (p) {
    const text = [p.brand, p.title].filter(Boolean).join(' ');
    const hit = matchLegoText({ numbers: text.match(/\d{3,7}/g) || [], words: text.split(/\s+/) }).sets[0];
    // The product's name must agree with the set's name, not only carry some number.
    if (hit && hit.score >= 4) return { code: n.code, set: hit, source: p.source };
  }
  return { code: n.code, set: null, source: null };
}

// The same sets in the shape every search answers with (foundSet): the form shows and takes those.
const withItem = (r) => ({ ...r, item: r.set ? foundSet(r.set) : null });
const withItems = (r) => ({ ...r, items: r.sets.map((s) => ({ ...foundSet(s), sure: !!s.sure })) });

register({
  // The set search before "Jedno hledání" (GET items/find): kept for app shells that are still cached.
  'GET lego/catalog': {
    auth: 'user',
    fn: ({ q }) => searchLegoSets({ q: str(String(q.q || ''), 80, false), limit: q.limit }),
  },
  // Numbers and words read off a box on the device (public/label-scan.js): which set is it?
  'POST lookup/lego/box': {
    auth: 'user',
    fn: ({ u, b }) => {
      lookupLimit(u);
      const list = (v, max) => (Array.isArray(v) ? v : []).slice(0, max).map((x) => String(x).slice(0, 40));
      return withItems(matchLegoText({ numbers: list(b.numbers, 80), words: list(b.words, 300), pieces: b.pieces }));
    },
  },
  'GET lookup/lego/barcode': {
    auth: 'user',
    fn: ({ u, q }) => {
      lookupLimit(u);
      return lookupLegoBarcode(q.code).then(withItem);
    },
  },
  // Only members teach the shared table, so a throwaway guest cannot point a code at a wrong set.
  'POST lookup/lego/barcode': {
    auth: 'member',
    fn: ({ u, b }) => {
      lookupLimit(u);
      return learnLegoBarcode(u, b.code, b.set);
    },
  },
  'GET lookup/lego': {
    auth: 'user',
    fn: ({ u, q }) => {
      lookupLimit(u);
      return lookupLegoSet(q.set).then(withItem);
    },
  },
  'GET lookup/lego/visual': {
    auth: 'user',
    fn: ({ u, user }) => ({ enabled: env('BRICKOGNIZE') !== 'off' && !!user?.password && hasAiConsent(u), consent: hasAiConsent(u), member: !!user?.password }),
  },
  'POST lookup/lego/visual': {
    auth: 'member',
    fn: ({ u, b }) => {
      lookupLimit(u);
      return recognizeLegoVisual(u, { space: b.space, image: b.image, kind: str(String(b.kind || ''), 10, false) });
    },
  },
});
