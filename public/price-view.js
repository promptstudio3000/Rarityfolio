// Browser ES module for catalog tiles, owned-print tiles and card detail. Returns plain text and safe links.
import { tr } from './ui.js';
const strings = {
  cs: {
    market: 'Tržní cena',
    week: 'Průměr za 7 dní',
    average: 'Vážený průměr 7 a 30 dní',
    corrected: 'Upraveno podle dalších zdrojů',
    unsure: 'Nejistá cena',
    trend: 'Cenový trend',
    reference: 'Orientační cena',
    ask: 'Nabídka prodejce',
    askFrom: 'Nabídky od',
    askingAverage: 'Průměr nabídek',
    unpriced: 'Cena nezjištěna',
    prices: 'Ceny',
    check: 'Ověřeno',
    updated: 'Aktualizováno',
    view: 'Otevřít nabídku',
    marketLink: 'Otevřít tržiště',
    source: 'Zdroj ceny',
    old: 'Starší údaj',
    aiMatch: 'produkt spárovala AI',
    userMatch: 'produkt potvrdil člen',
  },
  en: {
    market: 'Market price',
    week: '7-day average',
    average: 'Weighted 7 and 30-day average',
    corrected: 'Adjusted to other sources',
    unsure: 'Uncertain price',
    trend: 'Price trend',
    reference: 'Reference price',
    ask: 'Seller offer',
    askFrom: 'Offers from',
    askingAverage: 'Average asking price',
    unpriced: 'Price unavailable',
    prices: 'Prices',
    check: 'Checked',
    updated: 'Updated',
    view: 'View offer',
    marketLink: 'View marketplace',
    source: 'Price source',
    old: 'Older observation',
    aiMatch: 'product matched by AI',
    userMatch: 'product confirmed by a member',
  },
};
function httpUrl(v) {
  try {
    const u = new URL(v);
    return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password
      ? u.href
      : null;
  } catch {
    return null;
  }
}
function locals(lang) {
  if (!lang || lang === 'cs') return ['cs-CZ', strings.cs];
  if (lang === 'en') return ['en-US', strings.en];
  // Other languages: the English texts through the language's dictionary (ui.js).
  return [lang, Object.fromEntries(Object.entries(strings.en).map(([k, v]) => [k, tr(v)]))];
}
function display(row, lang, now) {
  const [locale, l] = locals(lang);
  const label = (row.market > 0 && l.corrected) || (row.unsure && l.unsure) || l[row.kind] || l.reference;
  const date = new Date(row.observed);
  const format = new Intl.NumberFormat(locale, { style: 'currency', currency: row.currency, currencyDisplay: 'code' });
  const money = format.format(row.amount);
  return {
    kind: row.kind,
    label,
    amount: row.amount,
    currency: row.currency,
    amountText: money,
    // What the site itself says when the shown amount was corrected (server/price-check.mjs).
    marketText: row.market > 0 ? format.format(row.market) : '',
    unsure: !!row.unsure,
    // The AI matcher only chose which product it is; the amount is the provider's own figure.
    provider: [row.provider || row.seller || '', row.matched === 'ai' ? l.aiMatch : row.matched === 'user' ? l.userMatch : ''].filter(Boolean).join(' · '),
    condition: row.condition || '',
    conditionLabel:
      row.condition === 'Scanned Card'
        ? lang === 'cs'
          ? 'Stav na fotografiích'
          : tr('Condition shown in photos')
        : row.condition || '',
    sku: row.sku || '',
    observed: row.observed,
    dateText: new Intl.DateTimeFormat(locale, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
    }).format(date),
    stale: row.kind !== 'ask' && +now - +date > 30 * 86400000,
    source: httpUrl(row.source),
    productUrl: httpUrl(row.product_url),
    productLabel: row.kind === 'ask' ? l.view : l.marketLink,
    sourceLabel: l.source,
    observedLabel: row.kind === 'ask' ? l.check : l.updated,
  };
}
function valid(r) {
  return (
    typeof r.amount === 'number' &&
    Number.isFinite(r.amount) &&
    r.amount > 0 &&
    /^[A-Z]{3}$/.test(r.currency) &&
    Number.isFinite(Date.parse(r.observed))
  );
}

export function printPrices(printings, { lang = 'cs', printingId, now = new Date() } = {}) {
  const filtered = printingId ? printings.filter((p) => p.id === printingId) : printings;
  return filtered.map((p) => ({
    printingId: p.id,
    variant: p.variant,
    edition: p.edition,
    language: p.lang,
    printLabel: [p.variant, p.edition].filter(Boolean).join(' · '),
    offers: (p.offers || []).filter(valid).map((r) => display(r, lang, now)),
    references: (p.references || []).filter(valid).map((r) => display(r, lang, now)),
  }));
}

// Tile always labels the selected printing. Preference for a currency never converts an amount.
export function tilePrice(printings, { lang = 'cs', printingId, currency, now = new Date() } = {}) {
  const [, l] = locals(lang);
  const candidates = printPrices(printings, { lang, printingId, now });
  // The usual market price leads, as in the collection value; a shop's asking price (often the
  // cheapest, played copy) stands in only for a card no market prices.
  for (const type of ['references', 'offers']) {
    for (const preferred of currency ? [currency, null] : [null]) {
      for (const p of candidates) {
        const filtered = p[type].filter((q) => !preferred || q.currency === preferred);
        if (!filtered.length) continue;
        // Never sort unlike currencies: with no preference use the first available currency for this printing.
        const same = filtered.filter((q) => q.currency === filtered[0].currency);
        const q = type === 'offers' ? [...same].sort((a, b) => a.amount - b.amount)[0] : same[0];
        const prefix = type === 'offers' && same.length > 1 ? l.askFrom : q.label;
        return {
          ...q,
          printingId: p.printingId,
          printLabel: p.printLabel,
          headline: prefix + ' · ' + q.amountText,
        };
      }
    }
  }
  return { kind: 'unavailable', headline: l.unpriced, printingId: printingId || null };
}

// Compare distinct purchasable listings only within one printing, currency and identical seller-described condition.
// A group consisting of one offer displays that offer with its seller instead of suggesting several sellers.
export function comparableAsks(printings, options = {}) {
  const [locale, labels] = locals(options.lang);
  const groups = [];
  for (const p of printPrices(printings, options)) {
    const buckets = new Map();
    for (const o of p.offers) {
      if (
        !/^(?:Mint|Near Mint|Excellent|Lightly Played|Moderately Played|Heavily Played|Damaged|Played|Poor)[+-]?$/i.test(
          o.condition,
        ) ||
        !o.sku ||
        !o.provider ||
        !o.productUrl
      )
        continue;
      const key = JSON.stringify([o.currency, o.condition]);
      if (!buckets.has(key)) buckets.set(key, new Map());
      const items = buckets.get(key),
        id = JSON.stringify([o.provider, o.sku]);
      if (!items.has(id) || Date.parse(items.get(id).observed) < Date.parse(o.observed))
        items.set(id, o);
    }
    for (const items of buckets.values()) {
      const offers = [...items.values()],
        first = offers[0];
      const average = offers.reduce((sum, o) => sum + o.amount, 0) / offers.length;
      groups.push({
        printingId: p.printingId,
        printLabel: p.printLabel,
        language: p.language,
        condition: first.condition,
        currency: first.currency,
        count: offers.length,
        sellers: new Set(offers.map((o) => o.provider)).size,
        amount: average,
        amountText: new Intl.NumberFormat(locale, {
          style: 'currency',
          currency: first.currency,
          currencyDisplay: 'code',
        }).format(average),
        label: offers.length === 1 ? labels.ask : labels.askingAverage,
        offers,
      });
    }
  }
  return groups;
}

/** The one price a card shows: the usual market price, else what shops ask for an undamaged copy. */
export function summaryPrice(rows, opts) {
  const usual = tilePrice(rows, opts);
  if (usual.kind !== 'ask') return usual;
  const mint = (g) => /^(?:near )?mint[+-]?$/i.test(g.condition);
  const groups = comparableAsks(rows, opts).sort(
    (a, b) => mint(b) - mint(a) || (b.currency === opts.currency) - (a.currency === opts.currency) || b.count - a.count,
  );
  if (!groups.length) return usual;
  const g = groups[0],
    first = g.offers[0];
  return { ...first, ...g, kind: 'ask', headline: g.label + ' · ' + g.amountText };
}

/**
 * Rows of the "prices from the sites" table: every market price and shop offer of every printing,
 * the shown price's printing first and markets before shops. `used` marks the price the card shows.
 */
export function priceTable(printings, options = {}) {
  const shown = summaryPrice(printings, options);
  const rows = printPrices(printings, options).flatMap((p) =>
    [...p.references, ...p.offers].map((q) => ({
      ...q,
      printingId: p.printingId,
      printLabel: p.printLabel,
      used:
        p.printingId === shown.printingId && q.kind === shown.kind && q.currency === shown.currency && q.provider === shown.provider &&
        q.amount === shown.amount,
    })),
  );
  return rows
    .map((r, i) => [r, i])
    .sort(([a, i], [b, j]) => (b.printingId === shown.printingId) - (a.printingId === shown.printingId) || i - j)
    .map(([r]) => r);
}
