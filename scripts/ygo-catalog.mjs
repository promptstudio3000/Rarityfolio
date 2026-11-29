#!/usr/bin/env node
// Yu-Gi-Oh! catalogue for the main tables (design/SBIRKY-VRSTVY.md, kap. 12); loaded by server/ygo-catalogue.mjs.
// Sources (free):
//   YGOPRODeck API v7    https://db.ygoprodeck.com/api/v7/cardinfo.php, cardsets.php (limit 20 requests/s)
//   Cardmarket singles   https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_3.json
//   Cardmarket guide     https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_3.json
// Output:
//   data/ygo-catalog.json.gz  { version, created, source, sets, cards }
//     sets:  [prefix, name, released, printed_count]          prefix = the part of the print code before "-" ("LOB")
//     cards: [code, name, passcode, type, [[rarity, rarityCode, cardmarket_id|null, candidates?]…]]
//       code = the print code on the card ("LOB-EN001"); one card row per code, one printing per rarity.
//   data/ygo-prices.json.gz   { version, created, source, prices: [[idProduct, metric, amount]] }
// Cardmarket has no YGOPRODeck ids. A Cardmarket expansion is paired with the set prefix that shares
// most card names with it, then a print gets a product only when the name is unique on both sides
// (one product of that name in the paired expansions, one rarity of that name under the prefix).
// Everything else stays without a price rather than with a wrong one.
// Images are NOT stored here: YGOPRODeck forbids hotlinking, hosting is a separate decision.
//
// Usage: node scripts/ygo-catalog.mjs [--dir downloads/] [--out data/]
//   --dir holds cardinfo.json, cardsets.json, products_singles_3.json, price_guide_3.json (~55 MB);
//   without it they are downloaded into a temp folder first.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const arg = (name, dflt) => {
  const i = process.argv.indexOf('--' + name);
  return i > 0 ? process.argv[i + 1] : dflt;
};
const UA = { 'User-Agent': 'Rarityfolio/1.0 (catalogue build)', Accept: 'application/json' };
const CM = 'https://downloads.s3.cardmarket.com/productCatalog/';
export const GUIDE_URL = CM + 'priceGuide/price_guide_3.json';
const FILES = {
  'cardinfo.json': 'https://db.ygoprodeck.com/api/v7/cardinfo.php',
  'cardsets.json': 'https://db.ygoprodeck.com/api/v7/cardsets.php',
  'products_singles_3.json': CM + 'productList/products_singles_3.json',
  'price_guide_3.json': GUIDE_URL,
};

/** Card names compared across sources: no accents, case, quotes or punctuation. */
export const norm = (s) =>
  String(s || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
/** "(ScR)" → "ScR"; a rarity without a code gets its initials ("Starfoil Rare" → "SR"). */
export const rarityCode = (rarity, code) =>
  String(code || '').replace(/[()]/g, '').trim() ||
  String(rarity || '?')
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .toUpperCase();

const round = (n) => Math.round(n * 100) / 100;
export function pick(row) {
  for (const m of ['trend', 'avg30', 'avg7', 'avg']) {
    const v = row[m];
    if (Number.isFinite(v) && v > 0) return [m, round(v)];
  }
  return [null, null];
}

/**
 * The catalogue from the raw sources; pure, so tests can feed it small fixtures.
 * info = cardinfo.php data[], sets = cardsets.php, products = products_singles_3 products[].
 */
export function buildCatalogue(info, setsRaw, products) {
  const stats = { prints: 0, codes: 0, nameClash: 0, linked: 0, ambiguous: 0 };
  // 1. Prints by code. The same code under two names is a YGOPRODeck slip; the first name wins.
  const codes = new Map();
  for (const c of info) {
    for (const s of c.card_sets || []) {
      const code = String(s.set_code || '').trim().toUpperCase();
      if (!/^[A-Z0-9]{2,6}-[A-Z0-9]{1,8}$/.test(code)) continue;
      stats.prints++;
      let row = codes.get(code);
      if (!row) codes.set(code, (row = { code, name: c.name, passcode: c.id, type: c.type || '', rarities: new Map(), setName: s.set_name }));
      else if (row.name !== c.name) {
        stats.nameClash++;
        continue;
      }
      const r = String(s.set_rarity || '').trim() || 'Common';
      if (!row.rarities.has(r)) row.rarities.set(r, rarityCode(r, s.set_rarity_code));
    }
  }
  stats.codes = codes.size;
  // 2. Sets by prefix. Several YGOPRODeck sets can share a prefix (a set and its Special Edition);
  //    the name with most prints names it, the earliest date dates it.
  const meta = new Map(setsRaw.map((s) => [s.set_name, s]));
  const prefixes = new Map();
  for (const row of codes.values()) {
    const prefix = row.code.split('-')[0];
    let p = prefixes.get(prefix);
    if (!p) prefixes.set(prefix, (p = { prefix, names: new Map(), dates: [], cards: [] }));
    p.names.set(row.setName, (p.names.get(row.setName) || 0) + 1);
    const d = meta.get(row.setName)?.tcg_date;
    if (d) p.dates.push(d);
    p.cards.push(row);
  }
  // 3. Cardmarket expansion → prefix by shared names.
  const byExp = new Map();
  for (const x of products) {
    if (!Number.isInteger(x.idProduct) || !Number.isInteger(x.idExpansion)) continue;
    let m = byExp.get(x.idExpansion);
    if (!m) byExp.set(x.idExpansion, (m = new Map()));
    const k = norm(x.name);
    m.set(k, [...(m.get(k) || []), x.idProduct]);
  }
  const prefixNames = new Map([...prefixes.values()].map((p) => [p.prefix, new Set(p.cards.map((c) => norm(c.name)))]));
  const nameToPrefixes = new Map();
  for (const [prefix, names] of prefixNames)
    for (const n of names) nameToPrefixes.set(n, [...(nameToPrefixes.get(n) || []), prefix]);
  const expOf = new Map(); // prefix → [expansion…]
  for (const [exp, names] of byExp) {
    const score = new Map();
    for (const n of names.keys()) for (const p of nameToPrefixes.get(n) || []) score.set(p, (score.get(p) || 0) + 1);
    let best = null,
      bestN = 0;
    for (const [p, n] of score) if (n > bestN || (n === bestN && best && p < best)) [best, bestN] = [p, n];
    // At least half of the smaller side must match; tiny promo expansions need two names.
    const need = Math.max(names.size === 1 ? 1 : 2, Math.ceil(Math.min(names.size, prefixNames.get(best)?.size || 0) / 2));
    if (best && bestN >= need) expOf.set(best, [...(expOf.get(best) || []), exp]);
  }
  // 4. Products for prints: unique name on both sides.
  const sets = [],
    cards = [];
  for (const p of [...prefixes.values()].sort((a, b) => (a.prefix < b.prefix ? -1 : 1))) {
    const name = [...p.names.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0][0];
    sets.push([p.prefix, name, p.dates.sort()[0] || '', p.cards.length]);
    const exps = expOf.get(p.prefix) || [];
    // Regional codes of one print (LOB-001, LOB-E001, LOB-EN001) are one Cardmarket product, so a name
    // is unique when it has one rarity under the prefix, however many codes carry it.
    const perName = new Map();
    for (const c of p.cards) {
      const k = norm(c.name);
      perName.set(k, new Set([...(perName.get(k) || []), ...c.rarities.keys()]));
    }
    for (const c of p.cards.sort((a, b) => (a.code < b.code ? -1 : 1))) {
      const ids = exps.flatMap((e) => byExp.get(e).get(norm(c.name)) || []);
      const unique = ids.length === 1 && perName.get(norm(c.name)).size === 1;
      if (unique) stats.linked++;
      else if (ids.length) stats.ambiguous++;
      // An unsure print keeps its few candidates, so a collector can later pick the right product.
      const cands = !unique && ids.length > 1 && ids.length <= 8 ? ids : null;
      cards.push([
        c.code,
        c.name,
        c.passcode,
        c.type,
        [...c.rarities].map(([r, code]) => (cands ? [r, code, null, cands] : [r, code, unique ? ids[0] : null])),
      ]);
    }
  }
  stats.expansionsPaired = [...expOf.values()].reduce((a, v) => a + v.length, 0);
  stats.expansions = byExp.size;
  return { sets, cards, stats };
}

/** The raw guide → { created, prices } for the wanted products. */
export function compactGuide(guide, wanted) {
  const at = Date.parse(String(guide?.createdAt || '').replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  if (!Number.isFinite(at) || !Array.isArray(guide.priceGuides)) throw Error('Unusable Cardmarket price guide');
  const prices = [];
  for (const g of guide.priceGuides) {
    if (!Number.isInteger(g.idProduct) || (wanted && !wanted.has(g.idProduct))) continue;
    const [m, v] = pick(g);
    if (v) prices.push([g.idProduct, m, v]);
  }
  const created = new Date(at).toISOString();
  return { version: 'cm3-' + created, created, source: GUIDE_URL, prices };
}

async function main() {
  let dir = arg('dir');
  if (!dir) {
    dir = mkdtempSync(join(tmpdir(), 'ygo-'));
    console.error('downloading into', dir);
    for (const [file, url] of Object.entries(FILES)) {
      const r = await fetch(url, { headers: UA });
      if (!r.ok) throw Error(url + ' → ' + r.status);
      writeFileSync(join(dir, file), Buffer.from(await r.arrayBuffer()));
    }
  }
  const read = (f) => JSON.parse(readFileSync(join(dir, f), 'utf8'));
  const info = read('cardinfo.json').data;
  const singles = read('products_singles_3.json');
  const { sets, cards, stats } = buildCatalogue(info, read('cardsets.json'), singles.products || []);
  const wanted = new Set(cards.flatMap((c) => c[4].map((r) => r[2])).filter(Boolean));
  const prices = compactGuide(read('price_guide_3.json'), wanted);
  stats.priced = prices.prices.length;
  const created = new Date().toISOString();
  const catalog = {
    version: 'ygo-' + created.slice(0, 10) + '-' + cards.length,
    created,
    source: 'https://db.ygoprodeck.com/api-guide/ (' + created.slice(0, 10) + '), Cardmarket products ' + (singles.createdAt || ''),
    sets,
    cards,
  };
  const out = arg('out', 'data');
  const a = gzipSync(JSON.stringify(catalog), { level: 9 }),
    b = gzipSync(JSON.stringify(prices), { level: 9 });
  writeFileSync(join(out, 'ygo-catalog.json.gz'), a);
  writeFileSync(join(out, 'ygo-prices.json.gz'), b);
  console.log(JSON.stringify({ ...stats, sets: sets.length, cards: cards.length, catalogBytes: a.length, pricesBytes: b.length }));
}
if (import.meta.url === 'file://' + process.argv[1]) main().catch((e) => {
  console.error(e);
  process.exit(1);
});
