// Yu-Gi-Oh! in the card detail (server/ygo-catalogue.mjs ygoCard()).
// One printing per rarity of the print code; prices are Cardmarket's daily guide per product, in EUR.
// A rarity whose Cardmarket product is not sure (several products of one name in the set) shows no
// price rather than a wrong one.
import { t, e, approx } from './ui.js';

export const isYgo = (c) => !!c?.ygo;

/** Data credit and the print code under the picture. */
export function ygoCredit(c) {
  const y = c.ygo;
  if (!y) return '';
  return (
    '<p class="fineprint mtg-credit">' +
    t('Kód tisku: ', 'Print code: ') +
    '<b>' +
    e(y.code) +
    '</b><br>' +
    t('Data: ', 'Data: ') +
    '<a href="' +
    e(y.source) +
    '" target="_blank" rel="noopener noreferrer">YGOPRODeck</a> · ' +
    t('Ceny: Cardmarket', 'Prices: Cardmarket') +
    '</p>'
  );
}

/** Latest Cardmarket price of every rarity, each with its product link. */
export function ygoPrices(c) {
  const y = c.ygo;
  if (!y) return '';
  const latest = new Map();
  for (const p of c.prices || []) if (p.currency === 'EUR' && !latest.has(p.printing_id)) latest.set(p.printing_id, p);
  const rows = y.rarities.map((r) => {
    const q = latest.get(r.printing);
    return (
      '<div class="quote"><div class="row-main"><span class="row-title">' +
      e(r.rarity) +
      '</span>' +
      (r.cardmarket
        ? ' <a class="fineprint" href="' + e(r.cardmarket) + '" target="_blank" rel="noopener noreferrer">Cardmarket</a>'
        : r.unsure
          ? ' <span class="fineprint">' + t('produkt na Cardmarketu nejistý', 'Cardmarket product unsure') + '</span>'
          : '') +
      '</div><b>' +
      (q ? e(approx(q.amount, 'EUR')) : '—') +
      '</b></div>'
    );
  });
  return (
    '<div class="mtg-prices">' +
    rows.join('') +
    '</div><p class="fineprint" style="margin:4px 0 12px">' +
    t('Cardmarket, denní ceník (trend v EUR), 1st Edition i Unlimited dohromady.', 'Cardmarket daily price guide (EUR trend), 1st Edition and Unlimited together.') +
    '</p>'
  );
}
