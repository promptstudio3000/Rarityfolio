// One Piece Card Game catalogue built from Cardmarket's public product files alone (design/SBIRKY-VRSTVY.md,
// kap. 12). Used by scripts/op-catalog.mjs for data/op-catalog.json.gz and by the daily refresh in
// server/op-catalogue.mjs, so a new booster appears without a rebuild. Pure: no network, no database.
//
// Why Cardmarket only: every One Piece single on Cardmarket carries the code printed on the card in its
// name ("Roronoa Zoro (OP01-001)"), and every product is one printing with its own price. optcgapi.com
// (the community API) has no published terms and lags behind new sets, and Bandai has no API.
//   set      = the code prefix ("OP01", "ST01", "EB01", "PRB01", "P" for promos), named after its
//              English booster on Cardmarket ("Romance Dawn")
//   card     = one printed code ("OP01-001"), its most common name
//   printing = one Cardmarket product: the regular print, the parallel (alt-art) versions, reprints in
//              other products (Premium Booster, pre-release packs) and the Asian (Japanese) prints.
//              The label is the product's expansion, with "V.2", "V.3" for further versions in it.
// DON!! cards have no code; each DON!! product is a card of its own in the set "DON".
// Images and rarities are not on Cardmarket's lists and are not invented here.

export const CM = 'https://downloads.s3.cardmarket.com/productCatalog/';
export const SINGLES_URL = CM + 'productList/products_singles_18.json';
export const NONSINGLES_URL = CM + 'productList/products_nonsingles_18.json';
export const GUIDE_URL = CM + 'priceGuide/price_guide_18.json';

/** The code at the end of a product name: "Uta ( ST11-001)" → ["ST11", "001"]. */
const CODE = /\(\s*([A-Z]{1,5}\d{0,3})\s*-\s*(\d{2,3})\s*\)/g;
export function codeOf(name) {
  const all = [...String(name || '').matchAll(CODE)];
  if (!all.length) return null;
  const m = all[all.length - 1];
  return { prefix: m[1], number: m[2], code: m[1] + '-' + m[2], name: clean(name.slice(0, m.index) + name.slice(m.index + m[0].length)) };
}

/** Cardmarket sells the Japanese (Asia) prints as separate expansions with these markers. */
const ASIA = /\((Non-English|Asia Region Lega?l?|Japanese)\)/i;
const clean = (s) =>
  String(s || '')
    .replace(ASIA, '')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/""/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
const strip = (s) =>
  clean(s)
    .replace(/\s+(Sleeved\s+)?Booster( Box)?( Case)?(?=\s*(\(|$))/i, '')
    .replace(/\s+Deck Pack$/i, '')
    .replace(/\s+Vol\.?\s*$/i, '')
    .replace(/[\s:–-]+$/, '')
    .trim();

/**
 * The expansion's name from its sealed products: the booster box or the deck, else what all names share
 * ("Judge Pack Vol.1…8" → "Judge Pack"), else the one or two products it sells. Cardmarket's promo
 * buckets (many unrelated packs, hundreds of singles) get null and are named "Promo <month>" later.
 */
export function expansionName(names, singles = 0) {
  const list = names.map(clean).filter(Boolean);
  if (!list.length) return null;
  const box = list.filter((n) => / Booster Box( \([^)]*\))?$/i.test(n) && !/^Double Pack/i.test(n)).sort((a, b) => a.length - b.length)[0];
  if (box) return strip(box);
  const deck = list.filter((n) => /^(Starter|Ultimate|Ultra) Deck/i.test(n) && !/Pack$/i.test(n)).sort((a, b) => a.length - b.length)[0];
  if (deck) return strip(deck);
  if (list.length > 1) {
    let p = list[0];
    for (const n of list) while (!n.startsWith(p)) p = p.slice(0, -1);
    // Cut a shared half word ("Vol.1", "Vol.2" share "Vol."; "Pack A", "Pack B" share "Pack ").
    if (!list.every((n) => n.length === p.length || /\s/.test(n[p.length]))) p = p.replace(/\S*$/, '');
    p = strip(p);
    if (p.length >= 5) return p;
  }
  if (list.length > 2 || singles > 120) return null;
  return strip(list.sort((a, b) => a.length - b.length)[0]);
}

/** a ranks before b: the first differing element is larger. */
const before = (a, b) => {
  const i = a.findIndex((v, k) => v !== b[k]);
  return i >= 0 && a[i] > b[i];
};
const byCount = (m) => [...m.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0];

/**
 * singles / nonsingles = the products[] of products_singles_18 / products_nonsingles_18.
 * → { sets: [[prefix, name, released]], cards: [[code, name, [[idProduct, label, lang]…]]], stats }
 */
export function buildOpCatalogue(singles, nonsingles = []) {
  const stats = { products: 0, coded: 0, don: 0, skipped: 0 };
  // 1. Expansions: name, region, first listing, which prefixes they hold.
  const sealed = new Map();
  for (const p of nonsingles) if (Number.isInteger(p.idExpansion)) sealed.set(p.idExpansion, [...(sealed.get(p.idExpansion) || []), p.name]);
  const exps = new Map();
  const exp = (id) => {
    let x = exps.get(id);
    if (!x) {
      const names = sealed.get(id) || [];
      // Asian when most of its sealed products are; mixed promo buckets count as English.
      exps.set(id, (x = { id, names, asia: names.filter((n) => ASIA.test(n)).length * 2 > names.length, singles: 0, first: '9', prefixes: new Map() }));
    }
    return x;
  };
  const rows = [];
  for (const p of singles) {
    if (!Number.isInteger(p.idProduct) || !Number.isInteger(p.idExpansion)) continue;
    stats.products++;
    const x = exp(p.idExpansion);
    x.singles++;
    const date = String(p.dateAdded || '').slice(0, 10);
    if (date && date < x.first) x.first = date;
    const c = codeOf(p.name);
    if (c) {
      x.prefixes.set(c.prefix, (x.prefixes.get(c.prefix) || 0) + 1);
      rows.push({ ...c, id: p.idProduct, exp: x });
    } else if (/^don!!/i.test(String(p.name).trim())) rows.push({ prefix: 'DON', number: null, code: null, name: clean(p.name), id: p.idProduct, exp: x });
    else stats.skipped++;
  }
  // Promo buckets (no sealed product of their own, or many unrelated packs) are all "Promo": one card's
  // prints in them are counted together, "Promo", "Promo V.2", … in Cardmarket's order (new products
  // get higher ids, so a label never changes once given).
  for (const x of exps.values()) {
    x.name = expansionName(x.names, x.singles) || 'Promo';
    x.label = x.name + (x.asia ? ' (Asia)' : '');
  }
  // 2. Each prefix's home: the expansion made mostly of its codes (its booster or deck), English before
  //    Asian; reprint products (Premium Booster, Dash Packs) hold many prefixes and lose.
  const home = new Map();
  for (const x of exps.values()) {
    const total = [...x.prefixes.values()].reduce((a, n) => a + n, 0);
    for (const [prefix, n] of x.prefixes) {
      const c = { x, n, share: n / total, main: n / total >= 0.5 };
      const h = home.get(prefix);
      const rank = (v) => [v.main ? 1 : 0, v.main && !v.x.asia ? 1 : 0, v.main ? v.n : v.share, -Date.parse(v.x.first) || 0];
      if (!h || before(rank(c), rank(h))) home.set(prefix, c);
    }
  }
  // 3. Cards by code, printings by product.
  const cards = new Map();
  for (const r of rows.sort((a, b) => a.id - b.id)) {
    const code = r.code || 'DON-' + r.id;
    let c = cards.get(code);
    if (!c) cards.set(code, (c = { code, prefix: r.prefix, names: new Map(), homeNames: new Map(), prints: [] }));
    c.names.set(r.name, (c.names.get(r.name) || 0) + 1);
    if (home.get(r.prefix)?.x === r.exp) c.homeNames.set(r.name, (c.homeNames.get(r.name) || 0) + 1);
    c.prints.push(r);
  }
  const sets = new Map();
  const out = [];
  for (const c of [...cards.values()].sort((a, b) => (a.code < b.code ? -1 : 1))) {
    const perExp = new Map();
    const labels = new Set();
    const prints = c.prints.map((r) => {
      const n = (perExp.get(r.exp.label) || 0) + 1;
      perExp.set(r.exp.label, n);
      let label = r.exp.label + (n > 1 ? ' V.' + n : '');
      for (let k = 2; labels.has(label); k++) label = label.replace(/ \(\d+\)$/, '') + ' (' + k + ')';
      labels.add(label);
      return [r.id, label, r.exp.asia ? 'ja' : 'en'];
    });
    // The set's own English print leads (the detail lists printings in this order), then English, then Asian.
    const rank = (r) => (home.get(c.prefix)?.x === r.exp && !r.exp.asia ? 0 : r.exp.asia ? 2 : 1);
    const ranked = c.prints.map((r, i) => [rank(r), i]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    prints.splice(0, prints.length, ...ranked.map(([, i]) => prints[i]));
    if (c.prefix === 'DON') stats.don++;
    else stats.coded++;
    out.push([c.code, byCount(c.homeNames.size ? c.homeNames : c.names), prints]);
    if (!sets.has(c.prefix)) {
      const h = home.get(c.prefix);
      sets.set(c.prefix, [c.prefix, c.prefix === 'DON' ? 'DON!!' : h?.x.name === 'Promo' || c.prefix === 'P' ? 'Promo' : h?.x.name || c.prefix, h?.x.first || '']);
    }
  }
  const order = (s) => (s[0] === 'DON' ? 'zz' : s[0] === 'P' ? 'zy' : s[0]);
  return { sets: [...sets.values()].sort((a, b) => (order(a) < order(b) ? -1 : 1)), cards: out, stats };
}

const round = (n) => Math.round(n * 100) / 100;
/** The raw guide → { created, prices: [[idProduct, metric, amount]] } for the wanted products. */
export function compactOpGuide(guide, wanted = null) {
  const at = Date.parse(String(guide?.createdAt || '').replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  if (!Number.isFinite(at) || !Array.isArray(guide.priceGuides)) throw Error('Unusable Cardmarket price guide');
  const prices = [];
  for (const g of guide.priceGuides) {
    if (!Number.isInteger(g.idProduct) || (wanted && !wanted.has(g.idProduct))) continue;
    for (const m of ['trend', 'avg30', 'avg7', 'avg'])
      if (Number.isFinite(g[m]) && g[m] > 0) {
        prices.push([g.idProduct, m, round(g[m])]);
        break;
      }
  }
  const created = new Date(at).toISOString();
  return { version: 'cm18-' + created, created, source: GUIDE_URL, prices };
}
