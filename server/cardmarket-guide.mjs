// Pure helpers for the Cardmarket price guide (no database), shared by server/cardmarket.mjs and
// scripts/sync-cardmarket.mjs.
export const GUIDE_URL = 'https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_6.json';
export const PRODUCTS_URL = 'https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_6.json';
export const productUrl = (id) => 'https://www.cardmarket.com/en/Pokemon/Products?idProduct=' + id;
const round = (n) => Math.round(n * 100) / 100;
/**
 * Version of the price formulas (Cardmarket below, the TCGplayer week in price-history.mjs). It is part
 * of the "already saved" marks, so a deploy with a new formula re-prices everything from the same guide.
 */
export const PRICE_METHOD = 'week1';

/**
 * The usual price of one Cardmarket product: half the average sale of the last 7 days, half that of
 * the last 30 days. The month contains the week, so a sale from the last week weighs about five times
 * an older one, while a few cheap (damaged) copies sold this week cannot drag the price down alone.
 * Cardmarket's averages and trend cover every condition; its lowest offer ("low") is never used.
 * A product without recent sales falls back to one average, then to the trend.
 */
export function pick(row, suffix = '') {
  const week = row['avg7' + suffix],
    month = row['avg30' + suffix];
  if (Number.isFinite(week) && week > 0 && Number.isFinite(month) && month > 0) return ['week', round((week + month) / 2)];
  for (const metric of ['avg30', 'avg7', 'trend', 'avg']) {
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

