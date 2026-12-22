// One Piece in the card detail (server/op-catalogue.mjs opCard()).
// Every Cardmarket product of the printed code is a printing: the regular print, parallel versions
// ("V.2"), reprints in other products and the Asian (Japanese) prints. Prices are Cardmarket's daily
// guide per product, in EUR.
import { t, e, approx } from './ui.js';

export const isOp = (c) => !!c?.op;

/** Data credit and the printed code under the picture. */
export function opCredit(c) {
  const o = c.op;
  if (!o) return '';
  return (
    '<p class="fineprint mtg-credit">' +
    (o.code ? t('Kód na kartě: ', 'Code on the card: ') + '<b>' + e(o.code) + '</b><br>' : '') +
    t('Data a ceny: ', 'Data and prices: ') +
    '<a href="' +
    e(o.source) +
    '" target="_blank" rel="noopener noreferrer">Cardmarket</a>' +
    // The picture and the rarity are the publisher's: credited, linked to the official card list, never
    // sold (Lubos, 30. 11. 2026).
    (o.image || o.rarity
      ? '<br>' +
        (o.image ? t('Obrázek a rarita: ', 'Picture and rarity: ') : t('Rarita: ', 'Rarity: ')) +
        '<a href="' +
        e(o.card_list) +
        '" target="_blank" rel="noopener noreferrer">' +
        t('oficiální seznam karet', 'official card list') +
        '</a> · ©Eiichiro Oda/Shueisha, Toei Animation · ©BANDAI. ' +
        t('Rarityfolio není oficiální aplikace.', 'Rarityfolio is not an official app.')
      : '') +
    '</p>'
  );
}

/** Latest Cardmarket price of every print, each with its product link; English prints first. */
export function opPrices(c) {
  const o = c.op;
  if (!o) return '';
  const latest = new Map();
  for (const p of c.prices || []) if (p.currency === 'EUR' && !latest.has(p.printing_id)) latest.set(p.printing_id, p);
  const prints = [...o.prints].sort((a, b) => (a.lang === b.lang ? 0 : a.lang === 'en' ? -1 : 1));
  const rows = prints.map((p) => {
    const q = latest.get(p.printing);
    return (
      '<div class="quote"><div class="row-main"><span class="row-title">' +
      e(p.label) +
      '</span> <a class="fineprint" href="' +
      e(p.cardmarket) +
      '" target="_blank" rel="noopener noreferrer">Cardmarket</a></div><b>' +
      (q ? e(approx(q.amount, 'EUR')) : '—') +
      '</b></div>'
    );
  });
  return (
    '<div class="mtg-prices">' +
    rows.join('') +
    '</div><p class="fineprint" style="margin:4px 0 12px">' +
    t(
      'Cardmarket, průměr prodejů za 7 a 30 dní v EUR. „V.2“ a dál jsou paralelní verze, „(Asia)“ asijský tisk.',
      'Cardmarket, average sales of the last 7 and 30 days in EUR. "V.2" and up are parallel versions, "(Asia)" the Asian print.',
    ) +
    '</p>'
  );
}
