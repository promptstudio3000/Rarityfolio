// P3 · value and profit of the collection, sealed products.
import {
  state,
  t,
  e,
  f,
  icon,
  api,
  action,
  iconAction,
  label,
  select,
  field,
  input,
  modal,
  close,
  toast,
  money,
  date,
  pageHead,
  anchor,
  empty,
  segmented,
  stat,
} from './ui.js';

const CUR = ['CZK', 'EUR', 'USD'];
const cur = (q) => (CUR.includes(q.currency) ? q.currency : state.lang === 'en' ? 'USD' : 'CZK');
const m = (n, c) => (n == null ? '—' : money(n, c, 1000));
const signed = (n, c) =>
  n == null ? '—' : '<span class="v2-pl ' + (n > 0 ? 'up' : n < 0 ? 'down' : '') + '">' + (n > 0 ? '+' : '') + money(n, c, 1000) + '</span>';
const pctOf = (x) => (x == null ? '' : ' <small class="v2-pl ' + (x > 0 ? 'up' : x < 0 ? 'down' : '') + '">' + (x > 0 ? '+' : '') + (x * 100).toFixed(1) + ' %</small>');
const errors = {
  invalid_price: ['Cena musí být nezáporné číslo.', 'Price must be a non-negative number.'],
  invalid_date: ['Zadejte platné datum.', 'Enter a valid date.'],
  invalid_quantity: ['Zadejte počet aspoň 1.', 'Enter a quantity of at least 1.'],
  product_not_found: ['Vyberte produkt z nabídky.', 'Choose a product from the list.'],
};
const say = (err) =>
  errors[err.message] ? t(...errors[err.message]) : t('Akci se nepodařilo dokončit', 'Could not complete the action') + ' (' + err.message + ')';

function table(rows, c, head) {
  if (!rows.length) return '<p class="muted">' + t('Zatím nic.', 'Nothing yet.') + '</p>';
  return (
    '<div class="v2-table" role="table"><div class="v2-tr v2-th" role="row"><span>' +
    head +
    '</span><span>' +
    t('Kusů', 'Copies') +
    '</span><span>' +
    t('Hodnota', 'Value') +
    '</span><span>' +
    t('Nákup', 'Cost') +
    '</span><span>' +
    t('Zisk', 'Profit') +
    '</span></div>' +
    rows
      .map(
        (r) =>
          '<div class="v2-tr" role="row"><span><b>' +
          e(r.name) +
          '</b>' +
          (r.code ? ' <small class="muted">' + e(r.code) + '</small>' : '') +
          '</span><span>' +
          f(r.copies) +
          '</span><span>' +
          m(r.value, c) +
          '</span><span>' +
          (r.costCopies ? m(r.cost, c) + ' <small class="muted">' + f(r.costCopies) + '×</small>' : '—') +
          '</span><span>' +
          (r.costCopies ? signed(r.pl, c) : '—') +
          '</span></div>',
      )
      .join('') +
    '</div>'
  );
}
function movers(list, c, title) {
  return (
    '<section class="panel"><div class="panel-head"><h2>' +
    title +
    '</h2></div>' +
    (list.length
      ? '<div class="list">' +
        list
          .map((x) =>
            anchor(
              'card',
              { id: x.card_id },
              '<span class="row-main"><span class="row-title">' +
                e(x.name) +
                ' <small class="muted">' +
                e(x.set_code + ' ' + x.number + ' · ' + x.variant + (x.condition ? ' · ' + x.condition : '')) +
                '</small></span><span class="row-sub">' +
                t('Nákup ', 'Bought at ') +
                m(x.cost, c) +
                (x.acquired ? ' · ' + date(x.acquired) : '') +
                ' → ' +
                m(x.value, c) +
                '</span></span><span class="row-end">' +
                signed(x.pl, c) +
                '</span>',
              'row',
            ),
          )
          .join('') +
        '</div>'
      : '<p class="muted">' + t('Zatím žádné kusy s nákupní cenou a tržní cenou.', 'No copies with both a purchase and a market price yet.') + '</p>') +
    '</section>'
  );
}

export async function valueView(q) {
  const c = cur(q);
  const r = await api('v2/value?currency=' + c);
  const tt = r.totals;
  const coverage = tt.copies ? Math.round((100 * tt.costCopies) / tt.copies) : 0;
  return (
    pageHead({
      eyebrow: 'V2',
      title: t('Hodnota a zisk', 'Value & profit'),
      sub: e(
        t(
          'Tržní reference (TCGplayer, jinak Cardmarket) proti nákupním cenám, které jste zapsali ke kusům. Vývoj hodnoty v čase je na Přehledu.',
          'Market references (TCGplayer, otherwise Cardmarket) against the purchase prices you recorded per copy. Value over time is on the Overview.',
        ),
      ),
      actions: segmented(CUR.map((x) => ['v2-value', { currency: x }, x, x === c]), t('Měna', 'Currency')),
    }) +
    (r.fxMissing
      ? '<p class="notice">' + e(t('Kurz ČNB není čerstvý, částky nejde převést. Zkuste USD.', 'No fresh ČNB rate; amounts cannot be converted. Try USD.')) + '</p>'
      : '') +
    '<div class="stats v2-stats">' +
    stat('binder', t('Hodnota sbírky', 'Collection value'), m(tt.value, c)) +
    stat('tag', t('Nákup kusů s cenou', 'Cost of priced copies'), m(tt.cost, c)) +
    stat('up', t('Zisk / ztráta', 'Profit / loss'), signed(tt.costCopies ? tt.pl : null, c) + pctOf(tt.plPct)) +
    stat('box', 'Sealed', m(r.sealed.value, c)) +
    '</div><p class="fineprint">' +
    e(
      t(
        `Oceněno ${f(tt.priced)} z ${f(tt.copies)} kusů. Nákupní cenu má ${f(tt.costCopies)} kusů (${coverage} %); zisk se počítá jen z nich.`,
        `${f(tt.priced)} of ${f(tt.copies)} copies have a market price. ${f(tt.costCopies)} copies (${coverage} %) have a purchase price; profit uses only those.`,
      ) +
        (r.fx ? t(' Kurz ČNB ze dne ', ' ČNB rate of ') + date(r.fx.date) + '.' : '') +
        (r.unconverted ? t(` ${f(r.unconverted)} cen nešlo převést.`, ` ${f(r.unconverted)} prices could not be converted.`) : ''),
    ) +
    '</p>' +
    (tt.costCopies
      ? ''
      : '<p class="notice">' +
        e(t('Zisk uvidíte, až ke kusům zapíšete nákupní cenu (detail karty → Moje kusy) nebo je naimportujete.', 'Profit appears once copies have a purchase price (card page → My copies) or come from an import.')) +
        ' ' +
        anchor('v2-import', {}, t('Import', 'Import')) +
        '</p>') +
    '<div class="v2-split">' +
    movers(r.gainers, c, t('Největší zisky', 'Biggest gains')) +
    movers(r.losers, c, t('Největší ztráty', 'Biggest losses')) +
    '</div><section class="panel"><div class="panel-head"><h2>' +
    t('Podle alb', 'By binder') +
    '</h2></div>' +
    table(r.albums, c, t('Album', 'Binder')) +
    '</section><section class="panel"><div class="panel-head"><h2>' +
    t('Podle edic', 'By set') +
    '</h2></div>' +
    table(r.sets, c, t('Edice', 'Set')) +
    '</section><section class="panel"><div class="panel-head"><h2>Sealed</h2>' +
    anchor('v2-sealed', { currency: c }, t('Spravovat', 'Manage'), 'btn btn-sm btn-ghost') +
    '</div><p>' +
    f(r.sealed.items) +
    ' ' +
    t('balení', 'products') +
    ' · ' +
    m(r.sealed.value, c) +
    (r.sealed.cost ? ' · ' + t('nákup ', 'cost ') + m(r.sealed.cost, c) + ' · ' + signed(r.sealed.pl, c) : '') +
    '</p></section>'
  );
}

/* ---------- Sealed ---------- */
let productCache = null;
async function products() {
  productCache ||= await api('products');
  return productCache;
}
export async function sealedView(q) {
  const c = cur(q);
  const items = await api('v2/sealed?currency=' + c);
  const owned = items.filter((s) => s.qty > 0);
  const opened = items.filter((s) => s.qty === 0);
  const row = (s) =>
    '<div class="row v2-sealed"><span class="row-thumb">' +
    (s.image ? '<img src="' + e(s.image) + '" alt="" loading="lazy">' : icon('box', 22)) +
    '</span><span class="row-main"><span class="row-title">' +
    e(s.name) +
    '</span><span class="row-sub">' +
    e(
      [
        s.qty + '×',
        s.opened ? t('otevřeno ', 'opened ') + s.opened : '',
        s.cost != null ? t('nákup ', 'cost ') + money(s.cost, c) : '',
        s.unit != null ? t('trh ', 'market ') + money(s.unit, c) : t('bez tržní ceny', 'no market price'),
        s.acquired ? date(s.acquired) : '',
      ]
        .filter(Boolean)
        .join(' · '),
    ) +
    '</span></span><span class="row-end">' +
    (s.pl != null ? signed(s.pl, c) : '') +
    (s.qty ? action('v2-sealed-open', t('Otevřeno', 'Opened'), 'btn btn-sm btn-ghost', 'data-id="' + s.id + '" title="' + e(t('Odečte jeden kus', 'Counts one down')) + '"') : '') +
    iconAction('v2-sealed-edit', 'note', t('Upravit', 'Edit'), 'sm', 'data-id="' + s.id + '"') +
    '</span></div>';
  state.v2sealed = items;
  return (
    pageHead({
      back: ['v2-value', { currency: c }, t('Hodnota a zisk', 'Value & profit')],
      eyebrow: 'V2',
      title: t('Sealed ve sbírce', 'Sealed collection'),
      sub: e(t('Booster boxy, ETB a kolekce, které máte doma neotevřené.', 'Booster boxes, ETBs and collections you keep sealed.')),
      actions: action('v2-sealed-new', label('plus', t('Přidat balení', 'Add product')), 'btn btn-primary'),
    }) +
    '<section class="panel">' +
    (owned.length
      ? '<div class="list">' + owned.map(row).join('') + '</div>'
      : empty(t('Zatím žádné balení', 'No sealed products yet'), t('Přidejte produkt z katalogu balení.', 'Add a product from the sealed catalogue.'), action('v2-sealed-new', label('plus', t('Přidat balení', 'Add product')), 'btn btn-primary'), 'box')) +
    '</section>' +
    (opened.length
      ? '<section class="panel"><div class="panel-head"><h2>' + t('Otevřená', 'Opened') + '</h2></div><div class="list">' + opened.map(row).join('') + '</div></section>'
      : '')
  );
}
async function sealedForm(s = null) {
  const list = await products();
  const today = new Date().toISOString().slice(0, 10);
  modal(
    '<form data-form="v2-sealed" class="form-grid">' +
      (s ? '<input type="hidden" name="id" value="' + s.id + '"><p class="muted">' + e(s.name) + '</p>' : field(t('Produkt', 'Product'), select('product', list.map((p) => [p.id, p.name]), '', t('Vyberte produkt', 'Choose a product'), '', 'required'))) +
      '<div class="v2-pair">' +
      field(t('Počet', 'Quantity'), input('qty', 'number', 'min="' + (s ? 0 : 1) + '" max="9999" required value="' + (s ? s.qty : 1) + '"')) +
      field(t('Datum pořízení', 'Acquired on'), input('acquired', 'date', 'max="' + today + '" value="' + e(s?.acquired || '') + '"')) +
      '</div><div class="v2-pair">' +
      field(t('Nákupní cena za kus', 'Purchase price each'), input('price', 'text', 'inputmode="decimal" value="' + e(s?.price_amount ?? '') + '"')) +
      field(t('Měna', 'Currency'), select('currency', CUR.map((x) => [x, x]), s?.price_currency || (state.lang === 'en' ? 'USD' : 'CZK'))) +
      '</div>' +
      field(t('Poznámka', 'Note'), input('note', 'text', 'maxlength="500" value="' + e(s?.note || '') + '"')) +
      '<p class="form-error" role="alert"></p>' +
      (s ? '<div class="v2-form-more">' + action('v2-sealed-remove', t('Odebrat ze sbírky', 'Remove'), 'btn btn-sm btn-ghost v2-danger', 'data-id="' + s.id + '"') + '</div>' : '') +
      '<div class="sheet-foot"><button class="btn btn-primary btn-lg">' +
      t('Uložit', 'Save') +
      '</button></div></form>',
    { title: s ? t('Upravit balení', 'Edit product') : t('Přidat sealed balení', 'Add a sealed product') },
  );
}

export const valueActions = {
  'v2-sealed-new': () => sealedForm(),
  'v2-sealed-edit': (btn) => sealedForm((state.v2sealed || []).find((s) => String(s.id) === btn.dataset.id)),
  'v2-sealed-open': async (btn, app) => {
    await api('v2/sealed-open', { id: Number(btn.dataset.id) });
    toast(t('Odečten jeden kus', 'One counted down'));
    await app.refresh();
  },
  'v2-sealed-remove': async (btn, app) => {
    if (!(await app.ask(t('Odebrat balení ze sbírky?', 'Remove this product?'), t('Odebrat', 'Remove'), true))) return;
    await api('v2/sealed-remove', { id: Number(btn.dataset.id) });
    close();
    await app.refresh();
  },
};
export const valueForms = {
  'v2-sealed': async (b, form, app) => {
    try {
      await api('v2/sealed', { ...b, id: b.id ? Number(b.id) : undefined, qty: Number(b.qty) });
    } catch (err) {
      const out = form.querySelector('.form-error');
      if (out) out.textContent = say(err);
      return;
    }
    close();
    toast(t('Uloženo', 'Saved'));
    await app.refresh();
  },
};
