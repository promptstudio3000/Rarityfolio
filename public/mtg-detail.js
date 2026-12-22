// Magic: The Gathering in the card detail (server/mtg-catalogue.mjs mtgCard()).
// Scryfall terms: the artist's name and Scryfall as the source stay next to the picture, which is
// shown whole (never cropped). Prices are Cardmarket's daily guide per printing, in EUR.
import { t, e, approx } from './ui.js';

const LANG = { en: 'EN', ja: 'JA', fr: 'FR', de: 'DE', es: 'ES', it: 'IT', zhs: '简', pt: 'PT', zht: '繁', ru: 'RU', ko: 'KO', ph: 'PH' };
const FINISH = { Nonfoil: () => t('Bez foilu', 'Non-foil'), Foil: () => 'Foil', Etched: () => 'Etched foil' };
export const isMtg = (c) => !!c?.mtg;
export const finishName = (v) => (FINISH[v] ? FINISH[v]() : v);
export const langChip = (lang) => LANG[lang] || String(lang || 'en').toUpperCase();

/** Artist credit and links under the picture. */
export function mtgCredit(c) {
  const m = c.mtg;
  if (!m) return '';
  return (
    '<p class="fineprint mtg-credit">' +
    t('Ilustrace: ', 'Illustration: ') +
    '<b>' +
    e(m.artist || t('neuveden', 'unknown')) +
    '</b><br>' +
    t('Data a obrázek: ', 'Data and image: ') +
    '<a href="' +
    e(m.scryfall) +
    '" target="_blank" rel="noopener noreferrer">Scryfall</a>' +
    (m.back ? ' · <a href="' + e(m.back) + '" target="_blank" rel="noopener noreferrer">' + t('Rub karty', 'Back face') + '</a>' : '') +
    '</p>'
  );
}

/** Languages the print exists in, as chips (other languages are added on demand). */
export const mtgLangChips = (c) => (c.mtg?.langs || ['en']).map((l) => '<span class="chip">' + e(langChip(l)) + '</span>').join('');

/** Colours and mana value in one chip next to the type line (lands have no mana value to show). */
export function mtgChips(c) {
  const m = c.mtg;
  if (!m || !Array.isArray(m.colors)) return '';
  const dots = (m.colors.length ? m.colors : ['c']).map((k) => '<i class="kind-dot" data-kind="mtg-' + e(k) + '" aria-hidden="true"></i>').join('');
  const land = /\bLand\b/.test(c.type || '');
  if (land && !m.colors.length) return '';
  return (
    '<span class="chip mtg-mana" title="' +
    e(t('Barva a cena many', 'Colour and mana value')) +
    '">' +
    dots +
    (land ? '' : '<span>' + t('Mana', 'Mana') + ' ' + e(String(m.mana_value ?? 0)) + '</span>') +
    '</span>'
  );
}
const FORMAT = { standard: 'Standard', pioneer: 'Pioneer', modern: 'Modern', legacy: 'Legacy', vintage: 'Vintage', commander: 'Commander', pauper: 'Pauper' };
/** Formats the card is legal in, for the "O kartě" tab. */
export function mtgFormats(c) {
  const m = c.mtg;
  if (!m || !Array.isArray(m.formats)) return '';
  return (
    '<p class="about-line"><span class="muted">' +
    t('Hratelná ve formátech', 'Legal in') +
    '</span> ' +
    (m.formats.length ? m.formats.map((k) => '<span class="chip">' + e(FORMAT[k] || k) + '</span>').join(' ') : '<span class="muted">' + t('žádný ze sledovaných', 'none of the tracked ones') + '</span>') +
    '</p>'
  );
}

/** Latest Cardmarket price of every printing, with the link to the product. */
export function mtgPrices(c) {
  const m = c.mtg;
  if (!m) return '';
  const latest = new Map();
  for (const p of c.prices || []) if (p.currency === 'EUR' && !latest.has(p.printing_id)) latest.set(p.printing_id, p);
  const rows = (c.printings || []).map((p) => {
    const q = latest.get(p.id);
    return (
      '<div class="quote"><div class="row-main"><span class="row-title">' +
      e(finishName(p.variant)) +
      ' · ' +
      e(langChip(p.lang)) +
      '</span></div><b>' +
      (q ? e(approx(q.amount, 'EUR')) : '—') +
      '</b></div>'
    );
  });
  return (
    '<div class="mtg-prices">' +
    rows.join('') +
    '</div><p class="fineprint" style="margin:4px 0 12px">' +
    t('Cardmarket, průměr prodejů za 7 a 30 dní v EUR. Cena je za produkt, stejná pro všechny jazyky.', 'Cardmarket, average sales of the last 7 and 30 days in EUR. The price is per product, the same for every language.') +
    (m.cardmarket ? ' <a href="' + e(m.cardmarket) + '" target="_blank" rel="noopener noreferrer">' + t('Otevřít na Cardmarketu', 'Open on Cardmarket') + '</a>' : '') +
    '</p>'
  );
}
