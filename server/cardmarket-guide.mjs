// Pure helpers for the Cardmarket price guide (no database), shared by server/cardmarket.mjs and
// scripts/sync-cardmarket.mjs.
export const GUIDE_URL = 'https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_6.json';
export const PRODUCTS_URL = 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_6.json';
export const productUrl = (id) => 'https://www.cardmarket.com/en/Pokemon/Products?idProduct=' + id;
// Price trend first; the averages only when Cardmarket has no trend for the product.
const METRICS = ['trend', 'avg30', 'avg7', 'avg'];
const round = (n) => Math.round(n * 100) / 100;

export function pick(row, suffix = '') {
  for (const metric of METRICS) {
    const v = row[metric + suffix];
    if (Number.isFinite(v) && v > 0) return [metric, round(v)];
  }
  return [null, null];
}

/** "2026-11-22T02:43:59+0100" → ISO; null when the stamp is unusable. */
export function guideDate(raw) {
  const t = Date.parse(String(raw || '').replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

/** [[idProduct, metric, amount, reverse metric, reverse amount]] of the given products (all without a list). */
export function compactGuide(guide, productIds = null) {
  const created = guideDate(guide?.createdAt);
  if (!created || !Array.isArray(guide.priceGuides)) throw Error('Unusable Cardmarket price guide');
  const wanted = productIds && new Set(productIds);
  const prices = [];
  for (const g of guide.priceGuides) {
    if (!Number.isInteger(g.idProduct) || (wanted && !wanted.has(g.idProduct))) continue;
    const base = pick(g),
      reverse = pick(g, '-holo');
    if (base[1] || reverse[1]) prices.push([g.idProduct, ...base, ...reverse]);
  }
  return { version: 'cm2-' + created, created, source: GUIDE_URL, prices };
}

