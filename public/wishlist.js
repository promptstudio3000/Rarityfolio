import {
  api,
  t,
  e,
  f,
  state,
  icon,
  pageHead,
  segmented,
  anchor,
  select,
  action,
  label,
  empty,
  money,
  date,
  pager,
  photo,
  price,
  plural,
} from './ui.js';

function deal(r) {
  const { offer, ref, conversion, percent } = r.details;
  return (
    '<article class="panel deal"><div class="deal-top"><span class="row-main">' +
    anchor('card', { id: r.card_id }, e(r.name), 'row-title') +
    '<span class="row-sub">' +
    e([r.code, r.number, r.variant, r.edition].filter(Boolean).join(' · ')) +
    '</span></span><span class="deal-off">−' +
    percent +
    ' %</span></div><div class="split" style="gap:12px"><div class="miss-card"><span>' +
    e(offer.seller) +
    ' · ' +
    e(offer.condition) +
    '</span><b>' +
    e(money(offer.amount, offer.currency)) +
    '</b><span>' +
    e(date(offer.observed)) +
    '</span></div><div class="miss-card"><span>' +
    t('Reference', 'Reference') +
    ' · ' +
    e(ref.provider) +
    '</span><b style="color:var(--text-2)">' +
    e(money(ref.amount, ref.currency)) +
    '</b><span>' +
    (conversion.date
      ? '<a class="source" target="_blank" rel="noreferrer" href="' + e(conversion.source) + '">ČNB ' + e(conversion.date) + '</a>'
      : '&nbsp;') +
    '</span></div></div><div class="form-actions"><a class="btn btn-primary btn-sm" href="' +
    e(offer.source) +
    '" target="_blank" rel="noreferrer">' +
    t('K nabídce', 'View offer') +
    icon('external', 14) +
    '</a><a class="btn btn-secondary btn-sm" href="' +
    e(ref.product_url || ref.source) +
    '" target="_blank" rel="noreferrer">' +
    t('Reference', 'Reference') +
    '</a>' +
    (!r.seen
      ? action('wish-seen', label('check', t('Přečteno', 'Mark read'), 16), 'btn btn-ghost btn-sm', 'data-id="' + e(offer.source) + '"')
      : '') +
    '</div></article>'
  );
}

/**
 * Market → Hlídám: the wishlist (suggestions, the list, deals) and the price radar as one segment.
 * tab is the wishlist tab, or 'radar' on the Radar page (features.js radarView).
 */
export function watchTabs(tab, d = {}) {
  return segmented(
    [
      ['wishlist', { tab: 'suggest' }, t('Návrhy', 'Suggestions'), tab === 'suggest'],
      ['wishlist', { tab: 'watch' }, t('Seznam', 'List'), tab === 'watch', d.watching],
      ['wishlist', { tab: 'alerts' }, t('Výhodné', 'Deals'), tab === 'alerts', d.alerts?.length],
      ['radar', {}, t('Ceny', 'Prices'), tab === 'radar'],
    ],
    t('Hlídám', 'Watching'),
  );
}
export async function wishView(q) {
  let d = await api('wishlist?' + new URLSearchParams(q)),
    tab = q.tab || 'suggest';
  // Collectors who already watch something land on their list, newcomers on the suggestions.
  if (!q.tab && d.watching) {
    tab = 'watch';
    q = { ...q, tab };
    d = await api('wishlist?' + new URLSearchParams(q));
  }
  const head =
    pageHead({ title: t('Hlídám', 'Watching') }).replace('class="page-head"', 'class="page-head is-compact"') + '<div style="margin-bottom:12px">' + watchTabs(tab, d) + '</div>';
  if (tab === 'alerts')
    return (
      head +
      (d.alerts.length
        ? '<div class="stack">' + d.alerts.map(deal).join('') + '</div>'
        : empty(
            t('Zatím žádná výhodná nabídka', 'No deals yet'),
            t('Hlídač kontroluje schválené tisky i při zavřené aplikaci.', 'Approved printings are checked even when the app is closed.'),
            '',
            'bell',
          ))
    );
  const sets = state.opts.sets,
    series = [...new Set(sets.map((s) => s.series))];
  const activeFilters = ['series', 'set'].filter((k) => q[k]).length + (q.mode === 'cards' ? 1 : 0);
  const filters =
    '<form data-form="wish-filter" class="form-grid" style="margin-bottom:12px"><div class="toolbar"><label class="searchbox">' +
    icon('search', 18) +
    '<input class="input" type="search" name="q" enterkeyhint="search" placeholder="' +
    t('Název nebo číslo karty', 'Card name or number') +
    '" value="' +
    e(q.q) +
    '"></label><button class="btn btn-secondary not-phone" aria-label="' +
    t('Hledat', 'Search') +
    '">' +
    icon('search', 18) +
    '</button></div><details class="disclosure" style="border:0"' +
    (activeFilters ? ' open' : '') +
    '><summary style="min-height:36px;font-size:var(--fs-sm);color:var(--text-2)">' +
    icon('sliders', 16) +
    t('Filtry', 'Filters') +
    (activeFilters ? ' <span class="badge">' + activeFilters + '</span>' : '') +
    icon('down', 16) +
    '</summary><div class="split" style="gap:8px">' +
    select('series', series.map((v) => [v, v]), q.series, t('Všechny série', 'All series')) +
    select('set', sets.filter((s) => !q.series || s.series === q.series || s.id === q.set).map((v) => [v.id, v.name]), q.set, t('Všechny edice', 'All sets')) +
    (tab === 'suggest'
      ? select('mode', [['prints', t('Chybějící tisky', 'Missing printings')], ['cards', t('Jen chybějící karty', 'Missing cards only')]], q.mode || 'prints')
      : '') +
    '<button class="btn btn-secondary">' +
    t('Použít', 'Apply') +
    '</button></div></details></form>';
  const rows = d.rows
    .map(
      (r) =>
        '<div class="row wish-row">' +
        (tab === 'suggest'
          ? '<input type="checkbox" class="check" name="ids" value="' + e(r.printing) + '" aria-label="' + e([r.name, r.variant, r.edition].join(' ')) + '">'
          : '') +
        '<span class="row-thumb">' +
        photo(r) +
        '</span><span class="row-main">' +
        anchor('card', { id: r.id }, e(r.name), 'row-title') +
        '<span class="row-sub">' +
        e([r.code, r.number, r.variant, r.edition].filter(Boolean).join(' · ')) +
        '</span></span><span class="row-end">' +
        (r.price ? price(r.price, { shown: true }) : '') +
        (tab === 'watch'
          ? '<span class="chip ' + (r.owned ? 'ok' : 'accent') + '">' + (r.owned ? t('Mám', 'Owned') : '−' + r.discount + ' %') + '</span>' +
            action('wish-remove', icon('x', 18), 'icon-btn sm', 'aria-label="' + t('Přestat hlídat', 'Stop watching') + '" data-id="' + e(r.printing) + '"')
          : '') +
        '</span></div>',
    )
    .join('');
  const picks = rows
    ? '<form class="panel" data-form="wish-approve">' +
      (tab === 'suggest'
        ? '<label class="row" style="min-height:44px;cursor:pointer"><input type="checkbox" class="check" data-toggle="wish-page"><span class="row-main"><span class="row-title">' + t('Vybrat vše na stránce', 'Select this page') + '</span></span><span class="muted">' + f(d.total) + ' ' + plural(d.total, ['návrh', 'návrhy', 'návrhů'], ['suggestion', 'suggestions']) + '</span></label>'
        : '') +
      '<div class="list">' +
      rows +
      '</div>' +
      (tab === 'suggest'
        ? '<div class="toolbar" style="margin-top:16px;padding-top:16px;border-top:1px solid var(--border)">' +
          select('discount', [[5, '−5 %'], [10, '−10 %'], [15, '−15 %'], [20, '−20 %'], [30, '−30 %']], 10, '', t('Upozornit při slevě alespoň', 'Alert at a discount of'), '') +
          '<button class="btn btn-primary">' +
          label('heart', t('Hlídat vybrané', 'Watch selected'), 16) +
          '</button></div>'
        : '') +
      '</form>'
    : empty(
        tab === 'watch' ? t('Zatím nic nehlídáš', 'Nothing watched yet') : t('Žádné návrhy', 'No suggestions'),
        tab === 'watch'
          ? t('Vyber tisky v Návrzích nebo v detailu karty.', 'Pick printings in Suggestions or on a card page.')
          : t('Zkus jiný filtr.', 'Try another filter.'),
        '',
        'heart',
      );
  return head + filters + picks + pager('wishlist', q, d.page, d.pages);
}
