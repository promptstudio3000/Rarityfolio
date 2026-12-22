import {
  state,
  t,
  e,
  f,
  icon,
  api,
  anchor,
  action,
  label,
  select,
  field,
  input,
  toggle,
  pageHead,
  section,
  segmented,
  empty,
  price,
  source,
  photo,
  money,
  approx,
  date,
  bar,
  pager,
  localStore,
  tipsOn,
  jpOn,
  byShownValue, shownCurrencies, shownCurrency,
  langName,
} from './ui.js';
// The history timeline (history.js) is a screen of its own: loaded only for the links it offers.
const historyLinks = () => import('./history.js').then((m) => m.historyLinks());
import { watchTabs } from './wishlist.js';

/* ================= Scanner ================= */
// The scanner flow (OCR, catalogue match, AI fallback, photo) lives in scan-flow.js.


/* ================= Products ================= */
function sparkline(prices) {
  const cur = prices[0]?.currency;
  const pts = prices.filter((p) => p.currency === cur).slice(0, 30).reverse();
  if (pts.length < 2) return '';
  const vals = pts.map((p) => p.amount),
    min = Math.min(...vals),
    max = Math.max(...vals),
    span = max - min || 1;
  const d = pts
    .map((p, i) => (i ? 'L' : 'M') + ((i / (pts.length - 1)) * 300).toFixed(1) + ' ' + (54 - ((p.amount - min) / span) * 48).toFixed(1))
    .join(' ');
  const up = vals.at(-1) >= vals[0];
  return (
    '<svg viewBox="0 0 300 60" preserveAspectRatio="none" style="width:100%;height:64px;display:block;margin:8px 0 4px" role="img" aria-label="' +
    t('Vývoj ceny', 'Price trend') +
    '"><path d="' +
    d +
    ' L300 60 L0 60 Z" fill="url(#g-accent)" opacity="0.12"/><path d="' +
    d +
    '" fill="none" stroke="' +
    (up ? 'var(--success)' : 'var(--danger)') +
    '" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>'
  );
}
async function compareProducts(list, q) {
  // Products with a known pack pool; the other sealed records have nothing to compare yet.
  const choices = list.map((p) => [p.id, p.name]);
  if (choices.length < 2) return '';
  const form =
    '<form data-form="compare" class="form-grid">' +
    '<div class="split" style="gap:12px">' +
    field(t('První balení', 'First product'), select('first', choices, q.first || choices[0][0])) +
    field(t('Druhé balení', 'Second product'), select('second', choices, q.second || choices[1][0])) +
    '</div><div><button class="btn btn-secondary">' +
    label('trade', t('Porovnat', 'Compare'), 16) +
    '</button></div></form>';
  let result = '';
  if (q.first && q.second) {
    const chosen = [...new Set([q.first, q.second])].map((id) => list.find((p) => p.id === id)).filter(Boolean);
    const columns = await Promise.all(
      chosen.map(async (p) => {
        const [data, detail] = await Promise.all([api('advisor?id=' + encodeURIComponent(p.id)), api('product?id=' + encodeURIComponent(p.id))]);
        const target = data.targets[0];
        return (
          '<article class="panel"><span class="eyebrow">' + e(detail.kind) + '</span><h3>' + anchor('products', { id: p.id }, e(p.name)) + '</h3><div style="margin:8px 0">' + price(detail.prices[0]) + '</div>' +
          data.coverage.map((c) => '<p class="fineprint">' + e(c.name) + ' · ' + t('chybí', 'missing') + ' ' + f(c.total - c.owned) + '/' + f(c.total) + '</p>' + bar(c.owned, c.total)).join('') +
          data.guaranteed.map((c) => '<p class="fineprint" style="margin-top:8px">★ ' + e(c.name) + (c.owned !== null ? ' · ' + t('mám', 'owned') + ' ' + c.owned : '') + '</p>').join('') +
          (target ? '<p class="fineprint" style="margin-top:8px">' + e(target.name) + ' #' + e(target.number) + ' · <b>' + new Intl.NumberFormat(state.lang, { style: 'percent', maximumFractionDigits: 2 }).format(target.chance) + '</b></p>' : '') +
          '</article>'
        );
      }),
    );
    result = '<div class="split" style="margin-top:16px">' + columns.join('') + '</div>';
  }
  return '<details class="panel disclosure" style="padding:4px 20px"' + (q.first ? ' open' : '') + '><summary>' + icon('trade', 18) + t('Porovnat dvě balení', 'Compare two products') + icon('down', 18) + '</summary><div>' + form + result + '</div></details>';
}
/** The product's pictures: one, or a strip to swipe through (a booster has one picture per artwork). */
function productGallery(p) {
  const d = p.details;
  const pictures = [...new Set([p.image, ...(d.gallery || [])])].filter(Boolean);
  if (!d.gallery?.length) return '<div class="product-art">' + photo(p, true) + '</div>';
  const note = {
    edition: t('Razítko edice na dalších obrázcích nemusí odpovídat.', 'The edition stamp on the other pictures may differ.'),
    sleeve: t('Vyobrazený bez kartonového obalu.', 'Shown without its cardboard sleeve.'),
  }[d.gallery_note];
  const many = pictures.length > 1;
  return (
    '<figure class="product-gallery"><div class="product-strip"' +
    (many ? ' tabindex="0" role="group" aria-label="' + t('Podoby obalu', 'Pack artworks') + '"' : '') +
    '>' +
    pictures.map((image, i) => '<div class="product-art">' + (i ? photo({ ...p, image }, true).replace('loading="eager"', 'loading="lazy"') : photo({ ...p, image }, true)) + '</div>').join('') +
    '</div><figcaption class="fineprint">' +
    [many && f(pictures.length) + '× ' + t('podoba obalu, posuň do strany', 'artwork, swipe sideways'), note].filter(Boolean).map((x) => e(x) + ' · ').join('') +
    '© Pokémon · ' + source(d.gallery_source, t('Zdroj obrázků', 'Picture source')) +
    '</figcaption></figure>'
  );
}
export async function productView(q) {
  if (!q.id) {
    const [pageData, choices] = await Promise.all([
      api('product-page?' + new URLSearchParams({kind:q.kind || '',page:q.page || 1})),
      api('product-choices?' + new URLSearchParams({compare:1,first:q.first || '',second:q.second || ''}))
    ]);
    const {items:shown,kinds,pages,page,documented,catalogueTotal} = pageData;
    return (
      pageHead({ title: t('Produkty', 'Sealed products'), sub: f(catalogueTotal) + ' ' + t('balení · obsah doložen u', 'products · contents documented for') + ' ' + f(documented) }) +
      (await compareProducts(choices, q)) +
      '<div class="chip-scroll" style="margin:16px calc(var(--gutter) * -1)">' +
      anchor('products', {}, t('Vše', 'All'), 'pill-link' + (q.kind ? '' : ' is-active')) +
      kinds.map((k) => anchor('products', { kind: k }, e(k), 'pill-link' + (q.kind === k ? ' is-active' : ''))).join('') +
      '</div><div class="product-grid">' +
      shown
        .map((x, i) =>
          anchor(
            'products',
            { id: x.id },
            '<div class="product-art">' + photo(x) + '</div><div class="product-body"><small>' + e(x.kind) + '</small><b>' + e(x.name) + '</b>' + (x.prices[0] ? price(x.prices[0]) : '<span class="fineprint">' + e(date(x.released)) + '</span>') + '</div>',
            'product',
            'style="--i:' + Math.min(i, 16) + '"',
          ),
        )
        .join('') +
      '</div>' +
      pager('products', { kind: q.kind }, page, pages)
    );
  }
  const [p, advisor, links] = await Promise.all([api('product?id=' + encodeURIComponent(q.id)), api('advisor?id=' + encodeURIComponent(q.id)), historyLinks()]);
  const details = p.details;
  const target = advisor.targets.find((x) => x.card_id === q.target) || advisor.targets[0];
  const pctf = (v) => new Intl.NumberFormat(state.lang, { style: 'percent', maximumFractionDigits: 2 }).format(v);
  const latest = p.prices[0];
  const targetBlock = target
    ? '<form data-form="advisor" class="form-grid">' +
      '<div class="toolbar">' +
      select('target', advisor.targets.map((x) => [x.card_id, x.name + ' · #' + x.number]), target.card_id, '', t('Hledaná karta', 'Target card')) +
      '<button class="btn btn-secondary">' + t('Spočítat', 'Calculate') + '</button></div></form>' +
      '<div class="insight-big"><b class="text-gradient">' + pctf(target.chance) + '</b><span class="muted">' + t('šance na aspoň 1 kus', 'chance of at least one') + '</span></div>' +
      '<p class="fineprint">' +
      t('Vlastníš', 'You own') + ' ' + f(target.owned) + '× · ' +
      t('model pro', 'model for') + ' ' + f(target.packs) + ' ' + t('boosterů', 'packs') +
      (target.expected_contribution ? ' · ' + t('příspěvek k očekávané hodnotě', 'contribution to expected value') + ' ' + e(money(target.expected_contribution.amount, target.expected_contribution.currency)) : '') +
      '</p><p class="fineprint">' +
      (target.study.per_pack_probability != null
        ? t('Nezávislé boostery. Zveřejněná zaokrouhlená šance na booster', 'Independent packs. Published rounded per-pack odds') + ' ' + (100 * target.study.per_pack_probability).toLocaleString(state.lang) + ' %, ' + t('vzorek přes', 'sample over') + ' ' + f(target.study.sample_size_exclusive_lower_bound)
        : t('Nezávislé boostery a stejná šance karet v jedné raritě. Vzorek rarity', 'Independent packs and equal odds within a rarity. Rarity sample') + ' ' + target.study.observations + ' / ' + f(target.study.packs_sampled)) +
      ' · ' + e(target.study.published) + ' ' + source(target.study.source, t('Studie', 'Study')) +
      '</p>'
    : '';
  return (
    anchor('products', {}, icon('left', 18) + '<span>' + t('Produkty', 'Products') + '</span>', 'back-link') +
    '<div class="product-hero">' +
    productGallery(p) +
    '<div class="stack"><div><span class="eyebrow">' +
    (links.product[p.kind]
      ? anchor('history', { product: p.kind }, e(p.kind) + ' · ' + t('v historii', 'in history'), 'eyebrow-link')
      : e(p.kind)) +
    '</span><h1>' +
    e(p.name) +
    '</h1><p class="muted" style="margin-top:6px">' +
    t('Vydáno', 'Released') +
    ' ' +
    e(date(p.released)) +
    '</p></div>' +
    (latest
      ? '<div class="panel"><div class="panel-head" style="margin:0"><span class="insight-big"><b>' + e(money(latest.amount, latest.currency)) + '</b></span>' + action('watch', label('radar', t('Sledovat', 'Watch'), 16), 'btn btn-sm btn-soft', 'data-kind="product" data-id="' + e(p.id) + '"') + '</div>' + sparkline(p.prices) + '<p class="fineprint">' + t('Poslední cena', 'Latest price') + ' · ' + e(date(latest.observed)) + ' ' + source(latest.source) + '</p></div>'
      : '<div class="notice">' + icon('info', 18) + '<span>' + t('Cena zatím není dostupná.', 'No price available yet.') + '</span>' + action('watch', t('Sledovat', 'Watch'), 'btn btn-sm btn-secondary', 'data-kind="product" data-id="' + e(p.id) + '"') + '</div>') +
    '<section class="panel">' +
    section(t('Obsah balení', 'Contents')) +
    (details.contents?.length
      ? '<ul class="contents-list">' + details.contents.map((x) => '<li>' + e(typeof x === 'string' ? x : x.name) + '</li>').join('') + '</ul>'
      : '<div class="notice">' + icon('info', 18) + '<span>' + t('Obsah balení zatím není doložen.', 'Contents are not documented yet.') + '</span></div>') +
    '<p style="margin-top:12px">' +
    (details.contents?.length
      ? source(details.contents_source || p.source, t('Doklad obsahu', 'Contents source'))
      : source(p.source, t('Záznam produktu', 'Product record'))) +
    '</p></section></div></div><section class="panel section insight"><div><span class="eyebrow">Pack Advisor</span><h2>' +
    t('Vyplatí se mi to?', 'Is it worth it for me?') +
    '</h2></div>' +
    advisor.guaranteed
      .map((a) => '<div class="notice">' + icon('star', 18) + '<span><b>' + e(a.name) + '</b>' + (a.description ? ' · ' + e(a.description) : '') + ' · ' + t('garantovaně', 'guaranteed') + (a.owned !== null ? ' · ' + t('mám', 'owned') + ' ' + a.owned + '×' : '') + '</span></div>')
      .join('') +
    advisor.coverage
      .map((a) => '<div><div class="panel-head" style="margin-bottom:6px"><span class="row-title">' + e(a.name) + '</span><span class="muted">' + t('chybí', 'missing') + ' ' + f(a.total - a.owned) + ' / ' + f(a.total) + '</span></div>' + bar(a.owned, a.total) + '</div>')
      .join('') +
    targetBlock +
    (advisor.estimates
      ? '<div class="split" style="gap:12px">' +
        '<div class="miss-card"><span>' + t('Aspoň 1 chybějící tisk', 'At least 1 missing printing') + '</span><b>' + (advisor.estimates.at_least_one_missing * 100).toFixed(1) + ' %</b></div>' +
        '<div class="miss-card"><span>' + t('Riziko duplicity na tah', 'Duplicate risk per draw') + '</span><b>' + (advisor.estimates.owned_on_one_draw * 100).toFixed(1) + ' %</b></div>' +
        '</div><p class="fineprint">' + t('Očekávaná hodnota', 'Expected value') + ' ' + (advisor.estimates.expected == null ? '—' : e(money(advisor.estimates.expected, advisor.estimates.currency))) + ' · ' + t('Předpoklad nezávislých tahů podle doloženého rozdělení. Konkrétní výsledek otevření nelze slíbit.', 'Assumes independent draws from the documented distribution. No specific pull can be promised.') + ' ' + source(advisor.estimates.source) + '</p>'
      : '<p class="fineprint">' + t('Pro celkovou očekávanou hodnotu a riziko duplicit chybí úplné rozdělení tisků.', 'A complete printing distribution is needed for total expected value and duplicate risk.') + '</p>') +
    '</section>'
  );
}

/* ================= Radar ================= */
export async function radarView() {
  const [d, mv, shopsDir] = await Promise.all([
    api('radar'),
    api('market-movers?days=30').catch(() => null),
    api('shops').catch(() => null),
  ]);
  const moverRow = (x) => {
    const up = x.pct >= 0;
    const pctText = (up ? '+' : '') + (x.pct * 100).toFixed(1) + ' %';
    return anchor(
      'card',
      { id: x.card_id },
      '<span class="row-thumb">' +
        photo(x) +
        '</span><span class="row-main"><span class="row-title">' +
        e(x.name) +
        '</span><span class="row-sub">' +
        e([x.code, x.number && '#' + x.number, x.variant].filter(Boolean).join(' · ')) +
        ' · ' +
        f(x.moves) +
        ' ' +
        t('pohybů', 'moves') +
        '</span></span><span class="row-end"><span class="chip ' +
        (up ? 'ok' : 'warn') +
        '">' +
        icon(up ? 'up' : 'downtrend', 12) +
        e(pctText) +
        '</span><b class="num">' +
        e(approx(x.end_usd, 'USD')) +
        '</b></span>',
      'row',
    );
  };
  const moversSection =
    mv && (mv.gainers?.length || mv.liquid?.length || mv.mine?.length)
      ? '<div class="split section">' +
        '<section class="panel">' +
        section(t('Rostoucí na trhu (30 dní)', 'Market gainers (30d)')) +
        (mv.gainers?.length ? '<div class="list">' + mv.gainers.slice(0, 8).map(moverRow).join('') + '</div>' : '<p class="fineprint">' + t('Zatím bez výrazného pohybu.', 'No major movers yet.') + '</p>') +
        '</section><section class="panel">' +
        section(mv.mine?.length ? t('Pohyby v tvojí sbírce (30 dní)', 'Movers in your collection (30d)') : t('Nejlikvidnější karty (30 dní)', 'Most liquid cards (30d)')) +
        '<div class="list">' +
        (mv.mine?.length ? mv.mine : mv.liquid || []).slice(0, 8).map(moverRow).join('') +
        '</div></section></div>'
      : '';
  const watched = d.watched.length
    ? '<div class="list">' +
      d.watched
        .map((w) => {
          const delta = w.old_price != null && w.latest ? w.latest.amount - w.old_price : 0;
          return (
            '<div class="row"><span class="row-icon">' + icon(w.kind === 'product' ? 'box' : 'cards', 18) + '</span><span class="row-main">' +
            anchor(w.kind === 'product' ? 'products' : 'card', { id: w.card_id || w.target }, e(w.name), 'row-title') +
            '<span class="row-sub">' + e(w.variant || t('Produkt', 'Product')) + '</span></span><span class="row-end">' +
            (delta ? '<span class="chip ' + (delta > 0 ? 'ok' : 'warn') + '">' + icon(delta > 0 ? 'up' : 'downtrend', 14) + e(money(Math.abs(delta), w.latest.currency)) + '</span>' : '') +
            price(w.latest) +
            action('unwatch', icon('x', 18), 'icon-btn sm', 'aria-label="' + t('Přestat sledovat', 'Stop watching') + '" data-kind="' + e(w.kind) + '" data-id="' + e(w.target) + '"') +
            '</span></div>'
          );
        })
        .join('') +
      '</div>'
    : empty(t('Zatím nic nesleduješ', 'Nothing watched yet'), t('Sledování zapneš v detailu karty nebo produktu.', 'Start watching from a card or product page.'), anchor('products', {}, t('Procházet produkty', 'Browse products'), 'btn btn-secondary'), 'radar');
  const chase = d.chase.length
    ? '<div class="list">' +
      byShownValue(d.chase)
        .slice(0, 10)
        .map((c, i) => anchor('card', { id: c.id }, '<span class="rank' + (i ? '' : ' gold') + '">' + (i + 1) + '</span><span class="row-thumb">' + photo(c) + '</span><span class="row-main"><span class="row-title">' + e(c.name) + '</span><span class="row-sub">' + e(c.variant) + '</span></span>' + price(c, { shown: true }), 'row'))
        .join('') +
      '</div>'
    : '<p class="fineprint">' + t('Čeká na doložené ceny.', 'Awaiting sourced prices.') + '</p>';
  const linkRows = (rows, name) =>
    '<div class="list">' +
    rows
      .slice(0, 6)
      .map((x) => anchor(name, name === 'cards' ? { set: x.id } : { id: x.id }, '<span class="row-main"><span class="row-title">' + e(x.name) + '</span><span class="row-sub">' + e(date(x.released)) + '</span></span>' + icon('right', 18), 'row'))
      .join('') +
    '</div>';
  const regionMarketsSection =
    shopsDir?.continents?.length
      ? '<section class="panel section">' +
        section(t('Regionální trhy a obchody (EU · Amerika · Asie)', 'Regional markets & shops (EU · Americas · Asia)')) +
        '<div class="shop-cont-grid">' +
        shopsDir.continents
          .map((c) => {
            const list = (shopsDir.shops || []).filter((s) => s.continent === c.id);
            return (
              '<div class="shop-cont-card"><div class="shop-cont-head"><b>' +
              e(t(c.labelCs, c.labelEn)) +
              '</b><span class="chip">' +
              e(c.shopCount + ' ' + t('obchodů', 'shops')) +
              '</span></div><div class="shop-cont-countries">' +
              e(c.countries.join(' · ')) +
              (c.offerCount ? ' · ' + f(c.offerCount) + ' ' + t('živých nabídek', 'live offers') : '') +
              '</div><div class="chip-row" style="margin-top:8px">' +
              list
                .slice(0, 5)
                .map(
                  (s) =>
                    '<a class="pill-link" target="_blank" rel="noopener noreferrer" href="' +
                    e(s.site_url) +
                    '">' +
                    e(s.name) +
                    '</a>',
                )
                .join('') +
              '</div></div>'
            );
          })
          .join('') +
        '</div></section>'
      : '';
  return (
    pageHead({ title: t('Hlídám', 'Watching') }) +
    '<div style="margin-bottom:16px">' +
    watchTabs('radar') +
    '</div>' +
    '<div class="split"><section class="panel">' +
    section(t('Sledované', 'Watchlist') + ' <span class="muted">' + f(d.watched.length) + '</span>') +
    watched +
    '</section><section class="panel">' +
    section(t('Chase karty podle ceny', 'Chase cards by price')) +
    chase +
    '</section></div>' +
    moversSection +
    regionMarketsSection +
    '<div class="split section"><section class="panel">' +
    section(t('Nové edice', 'New expansions')) +
    linkRows(d.news, 'cards') +
    '</section><section class="panel">' +
    section(t('Nové produkty', 'New products')) +
    linkRows(d.releases, 'products') +
    '</section></div>'
  );
}

/* ================= Trades ================= */
/** Listings, public collectors and older one-for-one proposals. The Trades page
 * (v2-trades.js) shows them as tabs next to multi-card proposals and matches. */
export async function tradePanels() {
  const d = await api('trade');
  state.trades = d;
  const mine = d.rows.filter((l) => l.user_id === state.user.id);
  const listingRow = (l, own) =>
    '<div class="row"><span class="row-thumb">' + photo(l) + '</span><span class="row-main">' +
    anchor('card', { id: l.card_id }, e(l.name), 'row-title') +
    '<span class="row-sub">' + (l.ask_amount != null ? '<b>' + e(money(l.ask_amount, l.ask_currency)) + '</b> · ' : '') + e(l.code + ' · ' + l.variant) + ' · ' + (l.kind === 'offer' ? t('nabízí', 'offers') : t('hledá', 'wants')) + ' ' + f(l.qty) + '×' +
    '</span></span><span class="row-end">' +
    (l.ask_amount != null ? '' : price(l.price)) +
    (own
      ? (l.kind === 'offer' ? action('offer-card', t('Upravit', 'Edit'), 'btn btn-sm btn-secondary', 'data-printing="' + e(l.printing_id) + '"') : '') +
        action('del-listing', icon('x', 18), 'icon-btn sm', 'aria-label="' + t('Odebrat', 'Remove') + '" data-kind="' + l.kind + '" data-id="' + e(l.printing_id) + '"')
      : l.kind === 'offer' && state.user.member
        ? anchor('v2-trade-new', { partner: l.user_id, want: l.printing_id }, t('Navrhnout', 'Propose'), 'btn btn-sm btn-soft')
        : '') +
    '</span></div>';
  const states = { pending: t('Čeká', 'Pending'), accept: t('Přijato', 'Accepted'), decline: t('Odmítnuto', 'Declined'), cancel: t('Zrušeno', 'Cancelled') };
  const tradeCard = (x) =>
    '<div class="trade-card"><div class="panel-head" style="margin:0"><b>' + e(x.sender_name) + ' → ' + e(x.recipient_name) + '</b><span class="chip ' + (x.state === 'accept' ? 'ok' : x.state === 'pending' ? 'accent' : '') + '">' + e(states[x.state]) + '</span></div>' +
    '<div class="trade-swap"><div><b>' + f(x.give_qty) + '× ' + e(x.give_name) + '</b><span class="muted">' + e(x.give_variant) + '</span>' + price(x.give_price && { ...x.give_price, amount: x.give_qty * x.give_price.amount }) + '</div>' + icon('trade', 20) +
    '<div><b>' + f(x.want_qty) + '× ' + e(x.want_name) + '</b><span class="muted">' + e(x.want_variant) + '</span>' + price(x.want_price && { ...x.want_price, amount: x.want_qty * x.want_price.amount }) + '</div></div>' +
    (x.state === 'pending'
      ? '<div class="trade-actions">' +
        (x.recipient === state.user.id
          ? action('settle', label('check', t('Přijmout a převést', 'Accept & transfer'), 16), 'btn btn-sm btn-primary', 'data-id="' + x.id + '" data-kind="accept"') + action('settle', t('Odmítnout', 'Decline'), 'btn btn-sm btn-secondary', 'data-id="' + x.id + '" data-kind="decline"')
          : action('settle', t('Zrušit návrh', 'Cancel proposal'), 'btn btn-sm btn-secondary', 'data-id="' + x.id + '" data-kind="cancel"')) +
        '</div>'
      : '') +
    '</div>';
  const body = {
    mine: mine.length
      ? '<div class="list">' + mine.map((l) => listingRow(l, true)).join('') + '</div>'
      : empty(t('Zatím nic nenabízíš', 'No listings yet'), t('Kartu nabídneš nebo poptáš v jejím detailu přes ⋯ → Nabídnout nebo hledat.', 'Offer or request a card from its page via ⋯ → Offer or request.'), anchor('collection', {}, t('Otevřít sbírku', 'Open collection'), 'btn btn-secondary'), 'trade'),
    people:
      '<label class="searchbox" style="margin-bottom:12px">' + icon('search', 18) + '<input class="input" id="people-search" type="search" placeholder="' + t('Hledat sběratele', 'Find a collector') + '"></label>' +
      (d.people.length
        ? d.people
            .map((p) => {
              const rows = d.rows.filter((l) => l.user_id === p.id);
              return '<article data-person="' + e(p.handle.toLowerCase()) + '" style="margin-top:12px"><div class="row" style="border:0"><span class="avatar">' + e(p.handle.slice(0, 2)) + '</span><span class="row-main">' + anchor('collector', { handle: p.handle }, e(p.handle), 'row-title') + '<span class="row-sub">' + f(rows.length) + ' ' + t('položek', 'listings') + '</span></span></div><div class="list">' + rows.map((l) => listingRow(l, false)).join('') + '</div></article>';
            })
            .join('')
        : '<p class="fineprint">' + t('Zatím tu nejsou další veřejné profily.', 'No other public profiles yet.') + '</p>'),
    proposals: d.trades.length ? d.trades.map(tradeCard).join('') : empty(t('Žádné návrhy', 'No proposals'), t('Návrh pošleš u nabídky jiného sběratele.', 'Send a proposal from another collector’s listing.'), '', 'trade'),
  };
  return { d, mine, body, legacy: d.trades.map(tradeCard).join(''), pending: d.trades.filter((x) => x.state === 'pending').length };
}
/* ================= Profile & settings ================= */
/** opts.publicPanel: the public profile panel (v2-profile.js); it carries the visibility switch. */
export function profileView(opts = {}) {
  const u = state.user;
  const theme = localStore('poke-theme') || 'system';
  const seg = (act, value, current, text, name) =>
    '<button type="button" data-action="' + act + '" data-value="' + value + '" class="' + (value === current ? 'is-active' : '') + '" aria-pressed="' + (value === current) + '"' + (name ? ' aria-label="' + e(name) + '" title="' + e(name) + '"' : '') + '>' + text + '</button>';
  const link = (name, ic, title, sub) =>
    anchor(name, {}, '<span class="row-icon">' + icon(ic, 18) + '</span><span class="row-main"><span class="row-title">' + title + '</span><span class="row-sub">' + sub + '</span></span>' + icon('right', 18), 'row');
  return (
    '<section class="profile-hero night on-dark">' +
    (u.member ? '<span class="avatar">' + e(u.handle.slice(0, 2)) + '</span>' : '<span class="avatar guest">' + icon('user', 26) + '</span>') +
    '<div><h1>' +
    e(u.member ? u.handle : t('Host', 'Guest')) +
    '</h1><p>' +
    (u.member ? (u.visible ? (opts.publicPanel ? t('Veřejný profil', 'Public profile') : t('Veřejný profil pro výměny', 'Public trading profile')) : t('Soukromá sbírka', 'Private collection')) : t('Sbírka je zatím jen v tomto prohlížeči', 'Your collection lives in this browser for now')) +
    '</p></div></section>' +
    (!u.member
      ? '<section class="panel" style="margin-bottom:16px"><div class="row" style="border:0;padding-top:0"><span class="row-icon">' + icon('sparkles', 20) + '</span><span class="row-main"><span class="row-title">' + t('Ulož si sbírku k účtu', 'Save your collection to an account') + '</span><span class="row-sub" style="white-space:normal">' + t('Otevřeš ji na telefonu, tabletu i počítači. Ulož si také kód pro obnovu.', 'Open it on phone, tablet and computer. Save your recovery code too.') + '</span></span></div><div class="form-actions">' + anchor('register', {}, t('Vytvořit účet', 'Create account'), 'btn btn-primary') + anchor('login', {}, t('Přihlásit se', 'Sign in'), 'btn btn-secondary') + '</div></section>'
      : '') +
    (opts.storage || '') +
    (u.beta ? '<section class="panel rf-storage"><strong>' + t('Pomoz vylepšit Rarityfolio', 'Help improve Rarityfolio') +
      '</strong><p>' + t('Co jsi chtěl udělat a kde ses zasekl? Připiš typ telefonu nebo prohlížeč. Hesla, kódy a soukromé přílohy si nech pro sebe.',
        'What did you try and where did you get stuck? Mention your device or browser. Do not send passwords, recovery codes or private files.') +
      '</p><a class="btn btn-secondary btn-sm" href="mailto:promptstudio3000@gmail.com?subject=Rarityfolio%20beta">' +
      t('Napsat zpětnou vazbu', 'Send feedback') + '</a></section>' : '') +
    (opts.publicPanel || '') +
    '<section class="panel settings-list" data-settings>' +
    section(t('Nastavení', 'Settings')) +
    '<div class="row"><span class="row-main"><span class="row-title">' + t('Jazyk', 'Language') + '</span></span>' + action('language', label('globe', langName(state.lang), 16) + icon('down', 16), 'btn btn-secondary btn-sm', 'aria-haspopup="dialog"') + '</div>' +
    '<div class="row"><span class="row-main"><span class="row-title">' + t('Měna cen', 'Price currency') + '</span><span class="row-sub">' + t('Ceny se přepočítají denním kurzem ČNB; původní částka zůstává v závorce.', 'Prices are converted at the daily Czech National Bank rate; the original amount stays in brackets.') + '</span></span><select class="input" name="shown-currency" style="width:auto;min-width:9.5em" aria-label="' + e(t('Měna cen', 'Price currency')) + '">' + shownCurrencies().map((c) => '<option value="' + e(c) + '"' + (c === shownCurrency() ? ' selected' : '') + '>' + e(currencyName(c)) + '</option>').join('') + '</select></div>' +
    '<div class="row"><span class="row-main"><span class="row-title">' + t('Motiv', 'Theme') + '</span></span><div class="segmented">' + seg('set-theme', 'system', theme, icon('auto', 16), t('Podle systému', 'Match system')) + seg('set-theme', 'light', theme, icon('sun', 16), t('Světlý', 'Light')) + seg('set-theme', 'dark', theme, icon('moon', 16), t('Tmavý', 'Dark')) + '</div></div>' +
    '<div class="row"><span class="row-main"><span class="row-title">' + t('Rady pro začátek', 'First-run tips') + '</span><span class="row-sub">' + t('Krátká věta u obrazovky, co se na ní dá dělat.', 'A short sentence on each screen about what you can do there.') + '</span></span><div class="segmented">' + seg('set-tips', 'on', tipsOn() ? 'on' : 'off', t('Zapnuto', 'On')) + seg('set-tips', 'off', tipsOn() ? 'on' : 'off', t('Vypnuto', 'Off')) + '</div></div>' +
    '<div class="row" id="jp-setting"><span class="row-main"><span class="row-title">' + t('Japonské karty', 'Japanese cards') + '</span><span class="row-sub">' + (jpOn() ? t('V katalogu, sbírce, Chybí mi i hodnotě', 'In catalogue, collection, Missing and value') : t('Jen na konci Edic, nikam se nepočítají', 'Only at the end of Expansions, never counted')) + '</span></span><div class="segmented">' + seg('set-jp', 'on', jpOn() ? 'on' : 'off', t('Zapnuto', 'On')) + seg('set-jp', 'off', jpOn() ? 'on' : 'off', t('Vypnuto', 'Off')) + '</div></div>' +
    (u.member && !opts.publicPanel ? '<div class="row">' + toggle('visible', t('Veřejný profil pro výměny', 'Public trading profile'), u.visible, t('Ostatní uvidí tvoje nabídky a hledané karty.', 'Others can see your offers and wants.')).replace('class="switch-row"', 'class="switch-row" style="flex:1"') + '</div>' : '') +
    (u.member
      ? '<div class="row"><span class="row-main"><span class="row-title">' +
        t('Kód pro obnovu účtu', 'Account recovery code') +
        '</span><span class="row-sub">' +
        (u.hasRecovery
          ? t('Aktivní — použij při zapomenutí hesla.', 'Active — use it if you forget your password.')
          : t('Vygeneruj jednorázový kód pro případ zapomenutí hesla.', 'Generate a one-time code in case you forget your password.')) +
        '</span></span><span class="row-end">' +
        action('recovery-rotate', u.hasRecovery ? t('Nový kód', 'Rotate code') : t('Vytvořit kód', 'Generate code'), 'btn btn-sm btn-secondary') +
        '</span></div><div class="row"><span class="row-main"><span class="row-title">' +
        t('Heslo', 'Password') +
        '</span></span><span class="row-end">' +
        action('password-open', t('Změnit heslo', 'Change password'), 'btn btn-sm btn-secondary') +
        '</span></div>'
      : '') +
    // AI consent (App Store 5.1.2): card photos go to the AI provider only after the collector agrees.
    ('<div class="row">' +
        toggle(
          'ai-consent',
          t('AI rozpoznání fotek', 'AI photo recognition'),
          u.aiConsent,
          t(
            'Se souhlasem se fotky karet, mincí a předmětů a snímky obrazovky při importu posílají k rozpoznání a hodnocení stavu externí službě Ollama, fotky LEGO dílků službě Brickognize a fotky rostlin případně službě Pl@ntNet. Bez souhlasu skener čte text v telefonu a fotku porovná s katalogem jen na serveru Rarityfolio, který ji neukládá.',
            'With consent, photos of cards, coins and items and import screenshots are sent to the external Ollama service for recognition and condition grading, photos of LEGO parts to Brickognize and plant photos possibly to Pl@ntNet. Without it the scanner reads text on your device and compares the photo with the catalogue only on the Rarityfolio server, which does not keep it.',
          ),
        ).replace('class="switch-row"', 'class="switch-row" style="flex:1"') +
        '</div>') +
    '<div class="row"><span class="row-main"><span class="row-title">' +
    t('Soukromí a podmínky', 'Privacy and terms') +
    '</span><span class="row-sub" style="white-space:normal"><a href="/privacy" target="_blank" rel="noopener">' +
    t('Zásady ochrany soukromí', 'Privacy Policy') +
    '</a> · <a href="/terms" target="_blank" rel="noopener">' +
    t('Podmínky použití', 'Terms of Use') +
    '</a> · <a href="/support" target="_blank" rel="noopener">' + t('Podpora', 'Support') +
    '</a></span></span></div>' +
    // Required notice (docs/appstore/licence-dat.md): unofficial, rights stay with the owners, sources named.
    '<div class="row"><span class="row-main"><span class="row-title">' +
    t('Zdroje a práva', 'Sources and rights') +
    '</span><span class="row-sub" style="white-space:normal;overflow:visible">' +
    t(
      'Rarityfolio je neoficiální aplikace a nemá vazbu na The Pokémon Company, Nintendo, Creatures, GAME FREAK, Wizards of the Coast, Konami, Bandai, Shueisha, Toei Animation ani další vydavatele. Ochranné známky a obrázky karet patří jejich vlastníkům; Rarityfolio je neprodává. Katalog a obrázky: TCGdex, pokemontcg.io, Scryfall, YGOPRODeck, oficiální seznam karet One Piece. Ceny: Cardmarket, TCGplayer.',
      'Rarityfolio is an unofficial app, not affiliated with The Pokémon Company, Nintendo, Creatures, GAME FREAK, Wizards of the Coast, Konami, Bandai, Shueisha, Toei Animation or other publishers. Trademarks and card images belong to their owners; Rarityfolio does not sell them. Catalogue and images: TCGdex, pokemontcg.io, Scryfall, YGOPRODeck, the official One Piece card list. Prices: Cardmarket, TCGplayer.',
    ) +
    ' ' +
    // Wizards' Fan Content Policy wants this text word for word, in English.
    'Rarityfolio is unofficial Fan Content permitted under the Fan Content Policy. Not approved/endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC.' +
    ' <a href="/terms" target="_blank" rel="noopener">' +
    t('Jste vlastník práv? Žádost o odstranění', 'Rights holder? Request removal') +
    '</a>' +
    '</span></span></div>' +
    '</section><section class="panel section list" style="margin-top:16px">' +
    link('grades', 'award', t('Grading a export', 'Grading & export'), t('Certifikáty a inventář pro pojištění', 'Certificates and insurance inventory')) +
    link('trade', 'trade', t('Výměny', 'Trades'), t('Nabídky, sběratelé a návrhy', 'Listings, collectors and proposals')) +
    (u.externalProfile ? link('sourceInventory', 'upload', t('Převod sbírky', 'Collection import'), e(u.externalProfile.provider)) + link('unidentified', 'sparkles', t('K přiřazení', 'To assign'), t('Kusy čekající na určení tisku', 'Copies awaiting a printing')) : '') +
    (u.member ? link('v2-blocked', 'eyeoff', t('Blokovaní sběratelé', 'Blocked collectors'), t('Koho jsi v Marketu zablokoval', 'Who you blocked in the Market')) : '') +
    (u.admin ? link('admin', 'settings', t('Správa katalogu', 'Catalogue admin'), t('Importy a ruční kontrola', 'Imports and manual review')) : '') +
    (u.admin ? link('v2-moderation', 'lock', t('Moderace Marketu', 'Market moderation'), t('Nahlášené profily, nabídky a hodnocení', 'Reported profiles, offers and reviews')) : '') +
    '</section>' +
    (u.member ? '<div style="margin-top:16px">' + action('logout', label('logout', t('Odhlásit se', 'Sign out')), 'btn btn-danger btn-block') + '</div>' : '') +
    // Account deletion in the app (App Store 5.1.1(v)); guests can delete their collection too.
    '<div style="margin-top:12px;text-align:center">' +
    action('account-delete', t('Smazat účet a všechna data', 'Delete account and all data'), 'btn btn-ghost btn-sm') +
    '</div>'
  );
}

/* ================= Collection import overview ================= */
export async function sourceInventoryView(q) {
  const p = await api('source-inventory?' + new URLSearchParams(q));
  const labels = {
    matched: t('Ve sbírce', 'In collection'),
    set: t('Edice mimo katalog', 'Set outside catalogue'),
    card: t('Karta k ověření', 'Card to verify'),
    variant: t('Tisk k ověření', 'Printing to verify'),
    language: t('Jiný jazyk', 'Other language'),
  };
  const selected = q.status || '';
  return (
    pageHead({
      title: t('Převod sbírky', 'Collection import'),
      sub: f(p.cards) + ' ' + t('různých karet ve zdrojovém profilu', 'distinct cards in the source profile'),
      back: ['profile', {}, t('Profil', 'Profile')],
      actions: p.summary.some((s) => s.reason !== 'matched') ? anchor('unidentified', {}, label('sparkles', t('Přiřadit kusy', 'Assign copies')), 'btn btn-primary btn-sm') : '',
    }) +
    '<div class="chip-scroll" style="margin-bottom:16px">' +
    anchor('sourceInventory', {}, t('Vše', 'All'), 'pill-link' + (selected ? '' : ' is-active')) +
    p.summary.map((s) => anchor('sourceInventory', { status: s.reason }, e(labels[s.reason]) + ' · ' + f(s.copies), 'pill-link' + (selected === s.reason ? ' is-active' : ''))).join('') +
    '</div><section class="panel flush list">' +
    p.rows
      .map(
        (r) =>
          '<div class="row"><span class="row-main">' +
          (r.card_id ? anchor('card', { id: r.card_id }, e(r.name), 'row-title') : '<span class="row-title">' + e(r.name) + '</span>') +
          '<span class="row-sub">' + e([r.set_name, r.number, r.label].filter(Boolean).join(' · ')) + '</span></span><span class="row-end"><span class="chip' + (r.reason === 'matched' ? ' ok' : ' warn') + '">' + f(r.qty) + '× · ' + e(labels[r.reason]) + '</span>' + source(r.url, '') + '</span></div>',
      )
      .join('') +
    '</section>' +
    pager('sourceInventory', { status: selected }, p.page, Math.max(1, Math.ceil(p.total / 50)))
  );
}

/* ================= Catalogue administration ================= */
export async function adminView() {
  if (!state.user?.admin) return empty(t('Jen pro správce katalogu', 'Catalogue admins only'), '', '', 'lock');
  const page = Math.max(1, Number(new URLSearchParams(location.hash.split('?')[1]).get('page')) || 1);
  const [jobs, rows, takedowns, interest] = await Promise.all([
    api('admin/imports'),
    api('admin/reviews?offset=' + (page - 1) * 50),
    api('v2/admin/takedowns').catch(() => ({ takedowns: [] })),
    state.user.beta ? api('v2/admin/premium-interest').catch(() => null) : null,
  ]);
  return (
    pageHead({ title: t('Správa katalogu', 'Catalogue admin'), sub: t('Opakovatelný import a ruční kontrola sporných tisků.', 'Repeatable import and manual review of disputed printings.') }) +
    (interest ? '<section class="panel rf-storage"><strong>' + t('Beta · nezávazný zájem o Premium', 'Beta · non-binding Premium interest') + '</strong><span>' +
      t('Zahájené zkoušky', 'Trials started') + ' ' + interest.trials + ' · ' + t('79 Kč měsíčně', 'CZK 79 monthly') + ' ' + interest.monthly +
      ' · ' + t('690 Kč ročně', 'CZK 690 yearly') + ' ' + interest.yearly + '</span></section>' : '') +
    '<div class="split"><form class="panel form-grid" data-form="import">' +
    section(t('Importovat dávku', 'Import a batch')) +
    field(t('Označení zdroje', 'Source identifier'), input('source', 'text', 'required placeholder="' + t('např. tcgdex-2026-11', 'e.g. tcgdex-2026-11') + '"'), t('Při opakování použij stejné označení.', 'Reuse the same identifier when repeating.')) +
    field('JSON', input('file', 'file', 'accept=".json" required')) +
    '<p class="form-error" role="alert"></p><div><button class="btn btn-primary">' +
    label('upload', t('Zpracovat', 'Process')) +
    '</button></div></form><section class="panel">' +
    section(t('Importní běhy', 'Import runs') + ' <span class="muted">' + f(jobs.length) + '</span>') +
    jobs
      .map((x) => '<details class="disclosure"><summary><span class="chip">#' + x.id + '</span>' + e(x.source) + ' <span class="muted">' + e(date(x.created)) + '</span>' + icon('down', 18) + '</summary><div><pre>' + e(JSON.stringify(x.report, null, 2)) + '</pre></div></details>')
      .join('') +
    '</section></div><section class="panel section">' +
    section(t('Ruční kontrola', 'Manual review') + ' <span class="muted">' + f(rows.length) + (rows.length === 50 ? '+' : '') + '</span>') +
    (rows.length
      ? rows
          .map(
            (x) =>
              '<details class="disclosure"><summary>' + e(x.source_key) + ' <span class="chip warn">' + e(x.reason) + '</span>' + icon('down', 18) + '</summary><div class="form-grid"><pre>' + e(x.raw) + '</pre><form data-form="resolve" class="toolbar"><input name="id" type="hidden" value="' + e(x.id) + '"><input class="input" name="target" required placeholder="' + t('Ověřené cílové ID', 'Verified target ID') + '" aria-label="' + t('Ověřené cílové ID', 'Verified target ID') + '"><button class="btn btn-primary">' + t('Potvrdit', 'Confirm') + '</button></form></div></details>',
          )
          .join('')
      : empty(t('Nic ke kontrole', 'Nothing to review'), '', '', 'check')) +
    '<nav class="pager">' +
    (page > 1 ? anchor('admin', { page: page - 1 }, icon('left', 18), 'icon-btn', 'aria-label="' + t('Předchozí', 'Previous') + '"') : '') +
    '<span class="pager-label">' + f(page) + '</span>' +
    (rows.length === 50 ? anchor('admin', { page: page + 1 }, icon('right', 18), 'icon-btn', 'aria-label="' + t('Další', 'Next') + '"') : '') +
    '</nav></section>' +
    takedownPanel(takedowns.takedowns)
  );
}

/**
 * Stažení obrázků (server/takedown.mjs): a rights holder's request removes the pictures of a game, a
 * set or one card at once; card data and collections stay. Lifting it puts them back.
 */
function takedownPanel(list) {
  const scopes = [['game', t('Celá hra', 'Whole game')], ['set', t('Edice', 'Set')], ['card', t('Karta', 'Card')]];
  return (
    '<section class="panel section" style="margin-top:16px">' +
    section(t('Stažení obrázků', 'Picture takedowns') + ' <span class="muted">' + f(list.length) + '</span>') +
    '<p class="muted">' +
    t(
      'Na žádost vlastníka práv zmizí obrázky hned všude v aplikaci. Data karet a sbírky zůstanou. Hra: pokemon, mtg, ygo, op. Edice a karta: ID z adresy (např. op-op01, op-op01-001).',
      'At a rights holder’s request the pictures disappear everywhere in the app at once. Card data and collections stay. Game: pokemon, mtg, ygo, op. Set and card: the id from the address (e.g. op-op01, op-op01-001).',
    ) +
    '</p><form class="form-grid" data-form="takedown">' +
    field(t('Rozsah', 'Scope'), select('scope', scopes, 'card', '', t('Rozsah', 'Scope'))) +
    field(t('Cíl', 'Target'), input('target', 'text', 'required placeholder="op-op01-001"')) +
    field(t('Poznámka (kdo žádal, kdy)', 'Note (who asked, when)'), input('note', 'text', 'maxlength="500"')) +
    '<p class="form-error" role="alert"></p><div><button class="btn btn-danger">' +
    label('eyeoff', t('Stáhnout obrázky', 'Take pictures down')) +
    '</button></div></form>' +
    (list.length
      ? '<div class="list">' +
        list
          .map(
            (x) =>
              '<form class="row" data-form="takedown-remove"><input type="hidden" name="id" value="' + e(x.id) + '"><span class="row-main"><span class="row-title">' +
              e(scopes.find(([k]) => k === x.scope)?.[1] || x.scope) + ': ' + e(x.target) +
              '</span><span class="row-sub">' + e(date(x.created)) + ' · ' + f(x.pictures) + ' ' + t('obrázků', 'pictures') + (x.note ? ' · ' + e(x.note) : '') +
              '</span></span><span class="row-end"><button class="btn btn-sm btn-ghost">' + t('Vrátit', 'Restore') + '</button></span></form>',
          )
          .join('') +
        '</div>'
      : '') +
    '</section>'
  );
}

/** "USD – americký dolar": the code with the currency's name in the interface language. */
function currencyName(code) {
  try {
    return code + ' – ' + new Intl.DisplayNames([state.lang], { type: 'currency' }).of(code);
  } catch {
    return code;
  }
}
