// Collectors' offers with a price (server/v2/offer-terms.mjs): the price fields of the offer form, the
// offers on a card page and on a sealed product, and sealed products in the Market. Collectors deal
// directly with each other; the app shows the price and moves no money.
import { state, route, t, e, f, icon, api, action, anchor, href, field, input, select, money, photo, toast, modal, close, message } from './ui.js';
import { safetyMenu } from './v2-safety.js';
import { writeButton } from './messages.js';
import { levelName, placeLabel } from './v2-geo.js';
export { safetyActions, safetyForms } from './v2-safety.js';

const CONDITIONS = ['MT', 'NM', 'EX', 'GD', 'LP', 'PL', 'PO'];
const CURRENCIES = ['CZK', 'EUR', 'USD'];
/** The asking price as the seller wrote it, with the CZK value beside a foreign one in Czech. '' without a price. */
export const askText = (o) =>
  o.ask_amount == null ? '' : money(o.ask_amount, o.ask_currency) + (state.lang === 'cs' && o.ask_currency !== 'CZK' && o.ask_czk != null ? ' (≈ ' + money(o.ask_czk, 'CZK', 1000) + ')' : '');
const priceFields = (amount, currency) =>
  '<div class="v2-pair">' +
  field(t('Cena za kus', 'Price each'), input('price', 'text', 'inputmode="decimal" autocomplete="off" value="' + e(amount ?? '') + '"')) +
  field(t('Měna', 'Currency'), select('currency', CURRENCIES.map((c) => [c, c]), currency || (state.lang === 'cs' ? 'CZK' : 'EUR'))) +
  '</div>';

/* ---------- The offer form on a card ---------- */
export const termFields = () =>
  priceFields() +
  '<p class="fineprint">' + e(t('Bez ceny jen k výměně. Peníze si předáte mezi sebou.', 'No price means trade only. You pay each other directly.')) + '</p>' +
  field(t('Stav karty', 'Condition'), select('condition', CONDITIONS.map((c) => [c, c]), '', t('Neuvedeno', 'Not stated'))) +
  '<label class="btn btn-secondary photo-pick">' + icon('camera', 18) + '<span>' + e(t('Přidat fotku', 'Add a photo')) + '</span><input type="file" name="photo" accept="image/*"></label>' +
  '<label class="choice offer-photo-now" hidden><input type="checkbox" name="photo_off"><span>' + t('Odebrat uloženou fotku', 'Remove the saved photo') + '</span></label>';
// The browser's own file field speaks the browser's language: a button with the picked name instead.
globalThis.document?.addEventListener('change', (ev) => {
  const el = ev.target;
  if (el instanceof HTMLInputElement && el.closest('.photo-pick')) el.previousElementSibling.textContent = el.files?.[0]?.name || t('Přidat fotku', 'Add a photo');
});
/** Fills the fields from a stored offer (null = a new one). */
export function fillTerms(form, l) {
  form.elements.price.value = l?.ask_amount ?? '';
  form.elements.currency.value = l?.ask_currency || (state.lang === 'cs' ? 'CZK' : 'EUR');
  form.elements.condition.value = l?.condition || '';
  form.elements.photo.value = '';
  form.elements.photo.previousElementSibling.textContent = t('Přidat fotku', 'Add a photo');
  form.elements.photo_off.checked = false;
  form.querySelector('.offer-photo-now').hidden = !l?.photo;
}
/** The request fields; a photo is redrawn at most 1400 px large, which also drops its EXIF (place). */
export async function readTerms(form) {
  const out = { price: form.elements.price.value, currency: form.elements.currency.value, condition: form.elements.condition.value };
  const file = form.elements.photo.files?.[0];
  if (file) out.photo = await (await import('./collections-photos.js')).photoBase64(file, 1400, 560000);
  else if (form.elements.photo_off.checked) out.photo = null;
  return out;
}

/* ---------- Offers of one card or product ---------- */
const where = (p) => (p ? placeLabel(p, state.lang === 'cs' ? 'cs' : 'en') : '');
const cardName = (c) => c.name + ' (' + [c.code, c.number && '#' + c.number].filter(Boolean).join(' ') + ')';
function row(o, { sub, thumb, cta, about, report }) {
  return (
    '<div class="row offer-row"><span class="row-thumb">' + thumb + '</span><span class="row-main"><span class="row-title">' +
    anchor('collector', { handle: o.handle }, '@' + e(o.handle)) + '</span><span class="row-sub">' + e(sub.filter(Boolean).join(' · ')) + '</span><b class="offer-ask">' +
    e(askText(o) || noPrice(o)) + '</b></span><span class="row-end offer-ends">' + cta + writeButton(o.handle, about, cta ? 'icon-btn ghost sm v2-write' : 'btn btn-sm btn-secondary') + safetyMenu({ user: o.user_id, handle: o.handle, ...report, cls: 'icon-btn ghost btn-sm' }) + '</span></div>'
  );
}
/** Pin the exact offer from the feed, never a different printing or a different seller. */
export function selectedOfferFirst(list, { seller, want }) {
  const i = list.findIndex(o => String(o.user_id) === seller && o.printing === want);
  return i < 1 ? list : [list[i], ...list.slice(0, i), ...list.slice(i + 1)];
}
/** On a visit from the Market, show offers first. Else keep the collection controls first. */
export async function mountCardOffers(main) {
  const card = state.card;
  const own = main.querySelector('.detail .own-panel');
  if (!own || !card?.id) return;
  const q = route().q;
  const list = selectedOfferFirst(await api('v2/card-offers?card=' + encodeURIComponent(card.id)), q);
  if (!own.isConnected || state.card?.id !== card.id) return;
  main.querySelector('[data-card-offers]')?.remove();
  if (!list.length) return;
  const trade = (o) => anchor(state.user?.member ? 'v2-trade-new' : 'register', { next: state.user?.member ? undefined : 'swap', partner: o.user_id, want: o.printing }, o.ask_amount != null ? t('Koupit', 'Buy') : t('Výměna', 'Trade'), 'btn btn-sm btn-primary');
  const html = (n) =>
    '<div class="panel-head"><h2>' + icon('trade', 18) + t('Nabízejí sběratelé', 'Offered by collectors') + ' <small class="muted">' + f(list.length) + '</small></h2></div><div class="list">' +
    list.slice(0, n).map((o) =>
      row(o, {
        sub: [o.qty > 1 ? f(o.qty) + '×' : '', [o.variant, o.edition].filter(Boolean).join(' '), o.condition, where(o.place)],
        thumb: o.photo ? '<a href="' + e(o.photo) + '" target="_blank" rel="noopener" aria-label="' + e(t('Fotka od prodejce', 'Seller’s photo')) + '"><img src="' + e(o.photo) + '" alt="" loading="lazy"></a>' : photo(card),
        cta: trade(o),
        about: cardName(card),
        report: { kind: 'offer', ref: o.printing },
      }),
    ).join('') + '</div>' +
    (list.length > n ? '<button type="button" class="btn btn-sm btn-ghost" data-more>' + t('Ukázat všechny', 'Show all') + '</button>' : '');
  const el = document.createElement('section');
  el.className = 'panel';
  el.dataset.cardOffers = '';
  el.innerHTML = html(4);
  el.querySelector('[data-more]')?.addEventListener('click', () => (el.innerHTML = html(list.length)));
  if (q.seller && q.want) own.before(el);
  else own.after(el);
}
const productRow = (o) =>
  row(o, {
    sub: [f(o.qty) + '×', where(o.place)],
    thumb: productArt(o),
    cta: '',
    about: o.name,
    report: {},
  });
/** Offers of the open sealed product. */
export async function mountProductOffers(main, id) {
  const inside = main.querySelector('.page[data-view="products"] section.panel');
  if (!inside || !id) return;
  const list = await api('v2/sealed-offers?product=' + encodeURIComponent(id));
  if (!inside.isConnected) return;
  main.querySelector('[data-product-offers]')?.remove();
  const own = state.user?.member ? sealedOfferButton({ product_id: id }) : '';
  if (!list.length && !own) return;
  const el = document.createElement('section');
  el.className = 'panel';
  el.dataset.productOffers = '';
  el.innerHTML =
    '<div class="panel-head"><h2>' + icon('trade', 18) + t('Nabízejí sběratelé', 'Offered by collectors') + '</h2>' + own + '</div>' +
    (list.length ? '<div class="list">' + list.map(productRow).join('') + '</div>' : '<p class="muted">' + e(t('Tenhle produkt teď nikdo nenabízí.', 'Nobody offers this product right now.')) + '</p>');
  inside.before(el); // under the price, above what is inside
}

/* ---------- Sealed products in the Market ---------- */
export const productArt = (o) => (o.image ? '<img src="' + e(o.image) + '" alt="" loading="lazy">' : icon('box', 22));
export const noPrice = (o) => (o.kind === 'sealed' ? t('Cena dohodou', 'Price on request') : t('K výměně', 'For trade'));
export const sealedMark = () => '<small class="v2-offer-sealed">' + icon('box', 12) + e(t('Zabalené', 'Sealed')) + '</small>';
const sealedTile = (o) =>
  '<a class="v2-offer" href="' + e(href('products', { id: o.product_id })) + '" title="' + e(o.name) + '"><span class="v2-offer-art">' + productArt(o) +
  (o.qty > 1 ? '<b class="v2-offer-qty">' + f(o.qty) + '×</b>' : '') + '</span><span class="v2-offer-name">' + e(o.name) + '</span>' +
  (o.ask_amount != null ? '<b class="v2-offer-price">' + e(askText(o)) + '</b>' : '<small>' + e(noPrice(o)) + '</small>') + sealedMark() + '</a>';
/** Sealed products on a collector's profile. */
export const sealedPanel = (p) =>
  p.sealed?.length
    ? '<section class="panel cp-list"><div class="panel-head"><h2>' + icon('box', 18) + t('Nabízí zabalené', 'Offers sealed') + ' <small class="muted">' + f(p.sealed.length) + '</small></h2>' +
      (p.self ? '' : writeButton(p.handle, p.sealed.length === 1 ? p.sealed[0].name : '')) + '</div><div class="v2-offers">' + p.sealed.map(sealedTile).join('') + '</div></section>'
    : '';
/** Own sealed offers under Market → Mine. */
export const mySealed = () => api('v2/sealed-offers?mine=1');
export function mySealedPanel(list) {
  if (!list.length) return '';
  return (
    '<section class="panel"><div class="panel-head"><h2>' + icon('box', 18) + t('Moje zabalené produkty', 'My sealed products') + '</h2></div><div class="list">' +
    list
      .map(
        (o) =>
          '<div class="row"><span class="row-thumb">' + productArt(o) + '</span><span class="row-main">' + anchor('products', { id: o.product_id }, e(o.name), 'row-title') +
          '<span class="row-sub">' + f(o.qty) + '× · ' + e(askText(o) || t('Cena dohodou', 'Price on request')) + '</span></span><span class="row-end">' + sealedOfferButton({ ...o, offer: o }) + '</span></div>',
      )
      .join('') +
    '</div></section>'
  );
}

/* ---------- Offering: one dialog for a card or a sealed product ---------- */
export const sealedOfferButton = (s) =>
  s.qty !== 0 && state.user?.member
    ? action('offer-sealed', s.offer ? t('Upravit nabídku', 'Edit offer') : t('Nabídnout', 'Offer'), 'btn btn-sm btn-secondary', 'data-product="' + e(s.product_id) + '"')
    : '';
export const offerNewButton = () =>
  state.user?.member
    ? action('offer-new', icon('plus', 18) + '<span>' + t('Nabídnout', 'Offer') + '</span>', 'btn btn-primary v2-mkt-offer', 'aria-label="' + e(t('Nabídnout v Marketu', 'Offer in the Market')) + '"')
    : anchor('register', { next: 'offer' }, icon('plus', 18) + '<span>' + t('Nabídnout', 'Offer') + '</span>', 'btn btn-primary v2-mkt-offer', 'aria-label="' + e(t('Nabídnout v Marketu', 'Offer in the Market')) + '"');

let kind = 'card';
let results = [];
let searchNo = 0;
const switcher = () =>
  '<div class="segmented full" role="group" aria-label="' + e(t('Co nabízíš', 'What you offer')) + '">' +
  [['card', t('Karta', 'Card')], ['sealed', t('Zabalený produkt', 'Sealed product')]]
    .map(([k, name]) => action('offer-kind', e(name), k === kind ? 'is-active' : '', 'data-kind="' + k + '" aria-pressed="' + (k === kind) + '"'))
    .join('') +
  '</div>';
const itemKey = (i) => i.printing || i.product_id;
const itemLine = (i, end) =>
  '<div class="row"><span class="row-thumb">' + (i.printing ? photo(i) : productArt(i)) + '</span><span class="row-main"><span class="row-title">' + e(i.name) + '</span><span class="row-sub">' +
  e(
    (i.printing
      ? [[i.code, i.number].filter(Boolean).join(' '), [i.variant, i.edition].filter(Boolean).join(' '), t('volné ', 'free ') + i.free]
      : [i.type, i.code, i.owned ? t('máš ', 'you have ') + f(i.owned) + '×' : '']
    ).filter(Boolean).join(' · '),
  ) + '</span></span><span class="row-end">' + end + '</span></div>';
const show = (html) => modal(html, { title: t('Nabídnout v Marketu', 'Offer in the Market') });
function resultList(q) {
  const el = document.querySelector('#dialog [data-offer-results]');
  if (!el) return;
  const none =
    kind === 'card'
      ? q.length < 2
        ? t('Napiš jméno, číslo nebo kód edice karty, kterou máš ve sbírce.', 'Type the name, number or set code of a card in your collection.')
        : t('Takovou volnou kartu ve sbírce nemáš.', 'You have no such free card in your collection.')
      : q
        ? t('Takový produkt v katalogu není.', 'No such product in the catalogue.')
        : t('Napiš název, třeba „Surging Sparks booster box“.', 'Type a name, e.g. “Surging Sparks booster box”.');
  el.innerHTML = results.length
    ? '<div class="list">' + results.map((i) => itemLine(i, action('offer-pick', i.offer ? t('Upravit', 'Edit') : t('Vybrat', 'Choose'), 'btn btn-sm btn-soft', 'data-key="' + e(itemKey(i)) + '"'))).join('') + '</div>'
    : '<p class="muted">' + e(none) + '</p>';
}
async function find(q) {
  const no = ++searchNo;
  const path = kind === 'card' ? (q.length < 2 ? '' : 'v2/trade-mine?q=' + encodeURIComponent(q)) : 'v2/sealed-find?q=' + encodeURIComponent(q);
  const list = path ? await api(path) : [];
  if (no !== searchNo) return; // a newer search is on its way
  results = list;
  resultList(q);
}
function searchStep() {
  results = [];
  show(
    switcher() + '<label class="searchbox offer-find">' + icon('search', 18) + '<input class="input" type="search" autocomplete="off" aria-label="' + e(t('Hledat', 'Search')) + '" placeholder="' +
      e(kind === 'card' ? t('Karta z tvojí sbírky', 'A card from your collection') : t('Booster, box, ETB, kolekce…', 'Booster, box, ETB, collection…')) + '"></label><div data-offer-results></div>',
  );
  const box = document.querySelector('#dialog .offer-find input');
  const go = () => find(box.value.trim()).catch((err) => toast(message(err), { tone: 'error' }));
  let wait;
  box.addEventListener('input', () => {
    clearTimeout(wait);
    wait = setTimeout(go, 250);
  });
  box.focus();
  go();
}
function formStep(i) {
  const card = !!i.printing;
  const o = i.offer;
  show(
    '<form data-form="' + (card ? 'listing' : 'sealed-offer') + '" class="form-grid">' +
      itemLine(i, action('offer-kind', t('Změnit', 'Change'), 'btn btn-sm btn-ghost', 'data-kind="' + (card ? 'card' : 'sealed') + '"')) +
      (card ? '<input type="hidden" name="printing" value="' + e(i.printing) + '"><input type="hidden" name="kind" value="offer">' : '<input type="hidden" name="product" value="' + e(i.product_id) + '">') +
      field(t('Počet kusů', 'Copies'), input('qty', 'number', 'min="1" max="' + (card ? i.free : 9999) + '" required inputmode="numeric" value="' + (o?.qty || 1) + '"')) +
      (card
        ? termFields()
        : priceFields(o?.ask_amount, o?.ask_currency) +
          '<p class="fineprint">' + e(t('Bez ceny se ukáže „Cena dohodou“. Peníze si předáte mezi sebou.', 'No price shows “Price on request”. You pay each other directly.')) + '</p>') +
      '<p class="form-error" role="alert"></p><div class="sheet-foot">' +
      (o ? action('offer-off', t('Stáhnout', 'Withdraw'), 'btn btn-ghost', card ? 'data-printing="' + e(i.printing) + '"' : 'data-product="' + e(i.product_id) + '"') : '') +
      '<button class="btn btn-primary btn-lg">' + t('Uložit', 'Save') + '</button></div></form>',
  );
  if (card) fillTerms(document.querySelector('#dialog form'), o);
}
/** An offer on a private profile is seen by nobody, so the choice comes right after saving. */
export async function askPublish(ask) {
  if (
    !state.user.visible &&
    (await ask(
      t(
        'Uloženo, ale tvůj profil je soukromý, takže to nikdo neuvidí. Zveřejnit profil? Ostatní uvidí přezdívku, nabídky, hledané karty a vybrané části sbírky.',
        'Saved, but your profile is private, so nobody will see it. Make your profile public? Others will see your handle, offers, wanted cards and chosen parts of your collection.',
      ),
      t('Zveřejnit', 'Make public'),
    ))
  )
    state.user = await api('profile', { lang: state.lang, visible: true });
}
export const offerActions = {
  'offer-new': (btn) => {
    kind = btn.dataset.kind || 'card';
    searchStep();
  },
  'offer-kind': (btn) => {
    kind = btn.dataset.kind;
    searchStep();
  },
  'offer-pick': (btn) => {
    const i = results.find((x) => String(itemKey(x)) === btn.dataset.key);
    if (i) formStep(i);
  },
  'offer-sealed': async (btn) => {
    kind = 'sealed';
    const [i] = await api('v2/sealed-find?product=' + encodeURIComponent(btn.dataset.product));
    if (i) formStep(i);
  },
  'offer-card': async (btn) => {
    kind = 'card';
    const [i] = await api('v2/trade-mine?printing=' + encodeURIComponent(btn.dataset.printing));
    if (i) formStep(i);
    else toast(t('Všechny kusy jsou teď v domluvené výměně nebo v gradingu.', 'All copies are in an agreed trade or graded right now.'));
  },
  'offer-off': async (btn, app) => {
    if (btn.dataset.product) await api('v2/sealed-offer', { product: btn.dataset.product, qty: 0 });
    else await api('listing', { printing: btn.dataset.printing, kind: 'offer', qty: 0 });
    close();
    toast(t('Nabídka stažena', 'Offer withdrawn'));
    await app.refresh();
  },
};
export const offerForms = {
  'sealed-offer': async (b, form, app) => {
    try {
      await api('v2/sealed-offer', { product: b.product, qty: Number(b.qty), price: b.price, currency: b.currency, add: true });
    } catch (err) {
      form.querySelector('.form-error').textContent = err.message === 'invalid_price' ? t('Zadej cenu, třeba 1200, nebo ji nech prázdnou.', 'Enter a price, e.g. 45, or leave it empty.') : message(err);
      return;
    }
    close();
    toast(t('Uloženo', 'Saved'));
    await askPublish(app.ask);
    await app.refresh();
  },
};
