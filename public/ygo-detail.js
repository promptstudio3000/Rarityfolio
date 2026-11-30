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

/**
 * Latest price of every rarity: Cardmarket in EUR where the product is sure, TCGplayer in USD
 * (paired by the printed code and rarity, so exact), each with its product link.
 */
export function ygoPrices(c) {
  const y = c.ygo;
  if (!y) return '';
  const latest = new Map();
  for (const p of c.prices || []) {
    const k = p.printing_id + '|' + p.currency;
    if ((p.currency === 'EUR' || p.currency === 'USD') && !latest.has(k)) latest.set(k, p);
  }
  const link = (href, label) => ' <a class="fineprint" href="' + e(href) + '" target="_blank" rel="noopener noreferrer">' + label + '</a>';
  const rows = y.rarities.map((r) => {
    const eur = latest.get(r.printing + '|EUR'),
      usd = latest.get(r.printing + '|USD');
    const amounts = [eur && approx(eur.amount, 'EUR'), usd && approx(usd.amount, 'USD')].filter(Boolean);
    return (
      '<div class="quote"><div class="row-main"><span class="row-title">' +
      e(r.rarity) +
      '</span>' +
      (r.cardmarket ? link(r.cardmarket, 'Cardmarket') : '') +
      (r.tcgplayer ? link(r.tcgplayer, 'TCGplayer') : '') +
      (!r.cardmarket && r.unsure && !usd ? ' <span class="fineprint">' + t('produkt na Cardmarketu nejistý', 'Cardmarket product unsure') + '</span>' : '') +
      '</div><b>' +
      (amounts.length ? amounts.map(e).join(' · ') : '—') +
      '</b></div>'
    );
  });
  return (
    '<div class="mtg-prices">' +
    rows.join('') +
    '</div><p class="fineprint" style="margin:4px 0 12px">' +
    t(
      'Cardmarket: denní ceník (trend v EUR), 1st Edition i Unlimited dohromady. TCGplayer: tržní cena v USD, edice Unlimited, jinak 1st Edition.',
      'Cardmarket: daily price guide (EUR trend), 1st Edition and Unlimited together. TCGplayer: USD market price, Unlimited, else 1st Edition.',
    ) +
    '</p>'
  );
}
