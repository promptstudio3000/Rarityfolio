// Card detail, Prices tab: which Cardmarket product the card is (server/cardmarket.mjs). A card
// without a sure product shows an estimate from the likeliest candidate, the price range of all
// candidates, links to Cardmarket and, for members, a button to confirm the right product.
import { t, e, icon, money, api, toast } from './ui.js';

const WHY = {
  identical: ['Cardmarket vede víc produktů se stejným názvem (třeba běžnou a full art verzi nebo karty z různých balíčků).', 'Cardmarket lists several products with this name (such as a regular and a full art version, or cards from different decks).'],
  several_ids: ['TCGdex uvádí u této karty víc produktů Cardmarketu.', 'TCGdex lists several Cardmarket products for this card.'],
  expansion: ['Edici této sady na Cardmarketu nejde určit jednoznačně.', 'The Cardmarket expansion of this set is not certain.'],
  ai: ['AI kartu se žádným produktem jistě nespárovala.', 'The AI could not match the card to one product for sure.'],
  name: ['Cardmarket píše jméno karty jinak.', 'Cardmarket spells the card name differently.'],
  price_gap: ['Cena na Cardmarketu se od TCGplayeru liší víc než čtyřnásobně, takže produkt nemusí sedět.', 'The Cardmarket price differs from TCGplayer more than fourfold, so the product may be wrong.'],
  claimed_twice: ['Stejný produkt vycházel i pro jinou kartu.', 'The same product also fitted another card.'],
  contradicted: ['Útoky na kartě neodpovídají produktu, který uvádí TCGdex.', 'The attacks on the card do not match the product TCGdex lists.'],
};
const VIA = {
  tcgdex: ['podle TCGdex', 'from TCGdex'],
  name: ['podle jména', 'by name'],
  ai: ['spárovala AI', 'matched by AI'],
  user: ['potvrdil člen', 'confirmed by a member'],
};
const tt = (pair) => (pair ? t(pair[0], pair[1]) : '');
const eur = (n) => (n > 0 ? money(n, 'EUR') : '—');
const out = (href, text) =>
  '<a class="btn btn-sm btn-secondary" target="_blank" rel="noreferrer" href="' + e(href) + '">' + text + icon('external', 14) + '</a>';
const pickBtn = (card, product, text, cls = 'btn-primary') =>
  '<button type="button" class="btn btn-sm ' + cls + '" data-action="cm-pick" data-card="' + e(card) + '" data-product="' + e(product ?? '') + '">' + text + '</button>';

function option(c, info, o) {
  const tags = [
    o.metric && o.metric !== 'trend' ? t('průměr', 'average') : '',
    o.reverse > 0 ? 'reverse ' + eur(o.reverse) : '',
    o.current ? t('vybraný', 'current') : '',
    o.likely ? t('nejpravděpodobnější', 'likeliest') : '',
  ].filter(Boolean);
  return (
    '<div class="quote"><div class="row-main"><span class="row-title">' + e(o.name) + '</span><span class="row-sub">' +
    e([eur(o.amount), ...tags].join(' · ')) + '</span></div>' +
    out(o.url, t('Otevřít', 'Open')) +
    (info.can_pick && !o.current ? pickBtn(c.id, o.product, t('Je to on', 'This one')) : '') +
    '</div>'
  );
}
const list = (c, info) => info.options.map((o) => option(c, info, o)).join('');
const range = (info) => (info.range && info.range[1] > info.range[0] ? eur(info.range[0]) + ' – ' + eur(info.range[1]) : '');

/** HTML for c.cardmarket, or '' when the card has no Cardmarket product at all. */
export function cardmarketBlock(c) {
  const info = c.cardmarket;
  if (!info?.options?.length) return '';
  const current = info.options.find((o) => o.current);
  const head = '<p class="quote-print">' + t('Produkt na Cardmarketu', 'Cardmarket product') + '</p>';
  if (info.status === 'guess') {
    const best = info.options.find((o) => o.likely) || info.options[0];
    return (
      '<div class="cm-pick">' + head +
      '<div class="quote"><div class="row-main"><span class="row-title">≈ ' + e(eur(best.amount)) + '</span><span class="row-sub">' +
      e([t('Odhad', 'Estimate'), range(info)].filter(Boolean).join(' · ')) +
      '</span></div>' + out(info.search, t('Hledat na Cardmarketu', 'Search Cardmarket')) + '</div>' +
      '<p class="fineprint">' + e(tt(WHY[info.why])) + ' ' +
      e(t('Odhad je cena nejpravděpodobnějšího produktu, rozsah pokrývá všechny možné.', 'The estimate is the likeliest product’s price; the range covers all candidates.')) + ' ' +
      e(t('Otevři výpis na Cardmarketu, podle edice a obrázku najdi správný produkt a potvrď ho. Do hodnoty sbírky se cena započítá až potom.', 'Open the listing on Cardmarket, find the right product by its expansion and image, and confirm it. Only then does the price count towards the collection value.')) +
      (info.can_pick ? '' : ' ' + e(t('Potvrdit může přihlášený člen.', 'A signed-in member can confirm it.'))) +
      '</p>' + list(c, info) + '</div>'
    );
  }
  // Matched or confirmed: one line, the alternatives folded away.
  const summary =
    e(current?.name || '') + ' · ' + e(tt(VIA[info.via])) + (info.options.length > 1 ? ' · ' + e(t('změnit', 'change')) : '');
  const reset =
    info.status === 'picked' && info.can_pick
      ? '<p class="fineprint">' + pickBtn(c.id, null, t('Vrátit automatické párování', 'Back to automatic matching'), 'btn-secondary') + '</p>'
      : '';
  if (info.options.length < 2 && !reset)
    return '<div class="cm-pick">' + head + '<p class="fineprint">' + summary + ' ' + out(current.url, t('Otevřít', 'Open')) + '</p></div>';
  return (
    '<div class="cm-pick">' + head + '<details><summary class="fineprint">' + summary + '</summary>' +
    '<p class="fineprint">' + e(t('Cardmarket vede i tyto produkty se stejným nebo podobným názvem. Když karta odpovídá jinému, potvrď ho.', 'Cardmarket also lists these products with the same or a similar name. If the card is another one, confirm it.')) +
    ' ' + out(info.search, t('Hledat na Cardmarketu', 'Search Cardmarket')) + '</p>' +
    list(c, info) + reset + '</details></div>'
  );
}

export const cardmarketActions = {
  'cm-pick': async (btn, ctx) => {
    const product = btn.dataset.product ? Number(btn.dataset.product) : null;
    await api('cardmarket-pick', { card: btn.dataset.card, product });
    toast(
      product
        ? t('Produkt potvrzen, cena se započítá.', 'Product confirmed, the price now counts.')
        : t('Vráceno na automatické párování.', 'Back to automatic matching.'),
    );
    return ctx.render(true);
  },
};
