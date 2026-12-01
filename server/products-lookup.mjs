// General product barcode lookup for own collections (drinks, figures, games, toys, objects):
// Cascading frugal strategy:
//   1. SQLite cache (catalog_refs, 30 days hit / 1 day miss)
//   2. Open Food Facts API (100% free, no key, ODbL — great for wines, beers, spirits, drinks)
//   3. Open Products Facts API (100% free, no key, ODbL — general packaged goods & toys)
//   4. UPCitemdb free trial API (strict daily app cap RARITYFOLIO_UPCITEMDB_DAY, default 80 < 100/day)
import { db, one, run, fail } from './db.mjs';
import { env } from './env.mjs';
import { register } from './v2/routes.mjs';
import { normalizeBarcode } from '../public/barcode.js';

const KEEP_DAYS = 30;
const MISS_DAYS = 1;
const HEADERS = { 'User-Agent': 'Rarityfolio/1.0 (https://rarityfolio.promptstudio3000.com)', Accept: 'application/json' };
const upcDayCap = () => Number(env('UPCITEMDB_DAY') || 80);

let ready = false;
function ensureTable() {
  if (ready) return;
  db.exec('CREATE TABLE IF NOT EXISTS api_daily_quota(api TEXT NOT NULL, day TEXT NOT NULL, calls INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(api, day))');
  ready = true;
}

export function spendDaily(api, cap, now = new Date()) {
  ensureTable();
  const day = now.toISOString().slice(0, 10);
  const used = one('SELECT calls FROM api_daily_quota WHERE api=? AND day=?', api, day)?.calls ?? 0;
  if (used >= cap) return false;
  run('INSERT INTO api_daily_quota(api,day,calls) VALUES(?,?,1) ON CONFLICT(api,day) DO UPDATE SET calls=calls+1', api, day);
  run('DELETE FROM api_daily_quota WHERE day < ?', new Date(now - 14 * 864e5).toISOString().slice(0, 10));
  return true;
}

const clean = (v, max = 200) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);

/** Parses "700 ml", "0.75 l", "75 cl" → volume in ml. */
export function parseVolumeMl(raw) {
  const s = String(raw || '').replace(',', '.');
  const ml = s.match(/(\d+(?:\.\d+)?)\s*ml\b/i);
  if (ml) return Math.round(Number(ml[1]));
  const cl = s.match(/(\d+(?:\.\d+)?)\s*cl\b/i);
  if (cl) return Math.round(Number(cl[1]) * 10);
  const l = s.match(/(\d+(?:\.\d+)?)\s*l\b/i);
  if (l) return Math.round(Number(l[1]) * 1000);
  return null;
}

export function tidyOpenFacts(p, source, code) {
  if (!p || typeof p !== 'object') return null;
  const title = clean(p.product_name_cs || p.product_name || p.product_name_en || p.generic_name, 200);
  if (!title) return null;
  const brand = clean((p.brands || '').split(',')[0], 120);
  const volume = parseVolumeMl(p.quantity || p.product_quantity);
  const abvNum = Number(p.nutriments?.alcohol_100g ?? p.nutriments?.alcohol);
  const abv = Number.isFinite(abvNum) && abvNum > 0 && abvNum <= 100 ? Math.round(abvNum * 10) / 10 : null;
  const country = clean((p.countries || '').split(',')[0], 60);
  const category = clean((p.categories || '').split(',')[0], 120);
  const image = clean(p.image_front_small_url || p.image_small_url || p.image_url, 500);
  const base = source === 'openfoodfacts' ? 'https://world.openfoodfacts.org/product/' : 'https://world.openproductsfacts.org/product/';
  return { title, brand, category, volume, abv, country, image, source, url: base + encodeURIComponent(code) };
}

export function tidyUpcItem(item) {
  if (!item || typeof item !== 'object') return null;
  const title = clean(item.title, 200);
  if (!title) return null;
  const brand = clean(item.brand, 120);
  const category = clean(item.category, 120);
  const volume = parseVolumeMl(item.size || item.title || item.description);
  const image = Array.isArray(item.images) ? clean(item.images.find((u) => /^https?:\/\//.test(String(u))), 500) : null;
  return { title, brand, category, volume, abv: null, country: null, image, source: 'upcitemdb', url: null };
}

function cached(code) {
  const r = one("SELECT data,fetched FROM catalog_refs WHERE source='barcode-product' AND external_id=?", code);
  return r ? { data: JSON.parse(r.data), fetched: r.fetched } : null;
}

function keep(code, data) {
  run(
    `INSERT INTO catalog_refs(source,external_id,data,fetched) VALUES('barcode-product',?,?,datetime('now'))
     ON CONFLICT(source,external_id) DO UPDATE SET data=excluded.data,fetched=excluded.fetched`,
    code,
    JSON.stringify(data),
  );
}

async function fetchJson(url, fetchImpl) {
  try {
    const res = await fetchImpl(url, { headers: HEADERS, signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

/**
 * Looks up a retail barcode across free open databases first, then quota-capped UPCitemdb.
 */
export async function lookupBarcode(raw, { preset = '', fetchImpl = fetch, now = new Date() } = {}) {
  const n = normalizeBarcode(raw);
  if (!n || n.kind === 'isbn') fail('invalid_barcode');
  const hit = cached(n.code);
  if (hit) {
    const age = (now - new Date(hit.fetched.replace(' ', 'T') + 'Z')) / 864e5;
    if (age < (hit.data.missing ? MISS_DAYS : KEEP_DAYS)) {
      return { code: n.code, product: hit.data.missing ? null : hit.data, cached: true };
    }
  }
  const fields = 'product_name,product_name_cs,product_name_en,generic_name,brands,quantity,product_quantity,countries,categories,nutriments,image_front_small_url,image_small_url,image_url';
  // For drinks check Open Food Facts first; for non-food presets check Open Products Facts first.
  const openOrder =
    preset === 'drinks'
      ? [
          ['openfoodfacts', `https://world.openfoodfacts.org/api/v2/product/${n.code}.json?fields=${fields}`],
          ['openproductsfacts', `https://world.openproductsfacts.org/api/v2/product/${n.code}.json?fields=${fields}`],
        ]
      : [
          ['openproductsfacts', `https://world.openproductsfacts.org/api/v2/product/${n.code}.json?fields=${fields}`],
          ['openfoodfacts', `https://world.openfoodfacts.org/api/v2/product/${n.code}.json?fields=${fields}`],
        ];
  for (const [src, url] of openOrder) {
    const body = await fetchJson(url, fetchImpl);
    if (body?.status === 1 && body.product) {
      const product = tidyOpenFacts(body.product, src, n.code);
      if (product) {
        keep(n.code, product);
        return { code: n.code, product, cached: false };
      }
    }
  }
  // Quota-limited free fallback: UPCitemdb (only when open databases missed).
  if (env('UPCITEMDB') !== 'off' && spendDaily('upcitemdb', upcDayCap(), now)) {
    const body = await fetchJson(`https://api.upcitemdb.com/prod/trial/lookup?upc=${encodeURIComponent(n.code)}`, fetchImpl);
    const product = tidyUpcItem(body?.items?.[0]);
    if (product) {
      keep(n.code, product);
      return { code: n.code, product, cached: false };
    }
  }
  keep(n.code, { missing: true });
  return { code: n.code, product: null, cached: false };
}

register({
  'GET lookup/barcode': { auth: 'user', fn: ({ q }) => lookupBarcode(q.code, { preset: String(q.preset || '') }) },
});
