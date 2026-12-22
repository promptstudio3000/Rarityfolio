// P8 · many-for-many trades: proposals, two-way matching, the trade composer, handover
// confirmation by both sides, reviews, trading region, binder showcase and a counterfeit guide.
import { state, t, e, f, icon, api, action, anchor, href, pageHead, empty, segmented, toast, money, photo, date, modal, close, tr, csOrEn, countryLabel, approx, pager, spaceLink, packText, packChips } from './ui.js';
import { balance } from './v2-trade-math.js';
import { tradePanels } from './features.js';
import { COUNTRIES, CONTINENTS, AREAS, SCOPES, scopesOf, levelName, placeLabel } from './v2-geo.js';
// Report / block (App Store 1.2): the ⋯ menu; v2.js wires the re-exported actions with this module.
import { safetyMenu, safetyError } from './v2-safety.js';
export { safetyActions, safetyForms } from './v2-safety.js';
import { writeButton } from './messages.js';
import { pushOffer } from './v2-calendar.js';
export { pushActions } from './v2-calendar.js';

const czk = (n) => (n == null ? '—' : money(n, 'CZK', 1000));
/** " (120 Kč)" after a count; nothing when the side has no known value. */
const valued = (n) => (n ? ' (' + czk(n) + ')' : '');
const go = (name, q) => {
  const h = href(name, q);
  if (location.hash !== h) location.hash = h;
};
export const REGION = () => ({
  PHA: 'Praha',
  STC: t('Středočeský kraj', 'Central Bohemia'),
  JHC: t('Jihočeský kraj', 'South Bohemia'),
  PLK: t('Plzeňský kraj', 'Plzeň Region'),
  KVK: t('Karlovarský kraj', 'Karlovy Vary Region'),
  ULK: t('Ústecký kraj', 'Ústí Region'),
  LBK: t('Liberecký kraj', 'Liberec Region'),
  HKK: t('Královéhradecký kraj', 'Hradec Králové Region'),
  PAK: t('Pardubický kraj', 'Pardubice Region'),
  VYS: t('Kraj Vysočina', 'Vysočina Region'),
  JHM: t('Jihomoravský kraj', 'South Moravia'),
  OLK: t('Olomoucký kraj', 'Olomouc Region'),
  ZLK: t('Zlínský kraj', 'Zlín Region'),
  MSK: t('Moravskoslezský kraj', 'Moravian-Silesian Region'),
  SK: t('Slovensko', 'Slovakia'),
  EU: t('Jinde v EU', 'Elsewhere in the EU'),
  WORLD: t('Mimo Evropu', 'Outside Europe'),
});
const STATE = () => ({
  proposed: ['accent', t('Návrh', 'Proposed')],
  accepted: ['warn', t('Probíhá předání', 'Handover pending')],
  completed: ['ok', t('Dokončeno', 'Completed')],
  declined: ['', t('Odmítnuto', 'Declined')],
  cancelled: ['', t('Zrušeno', 'Cancelled')],
  countered: ['', t('Nahrazeno protinávrhem', 'Countered')],
});
const stateChip = (s) => '<span class="chip ' + (STATE()[s]?.[0] || '') + '">' + e(STATE()[s]?.[1] || s) + '</span>';
const CONDITIONS = ['MT', 'NM', 'EX', 'GD', 'LP', 'PL', 'PO'];
const errors = {
  invalid_trade: ['Výměnu teď nejde provést. Partner možná skryl profil nebo se stav změnil.', 'This trade cannot go ahead; the partner may have hidden their profile or it changed.'],
  not_offered: ['Partner tuto kartu (v tomto počtu) nenabízí.', 'The partner does not offer this card (in that quantity).'],
  not_enough: ['Některá karta už není k dispozici (prodaná, odstupňovaná nebo rezervovaná jinde).', 'A card is no longer available (sold, graded or reserved elsewhere).'],
  empty_trade: ['Přidej karty na obě strany, nebo doplatek od strany bez karet.', 'Add cards on both sides, or a top-up from the side without cards.'],
  too_many_items: ['Nejvýš 30 položek na stranu.', 'At most 30 items per side.'],
  too_many_open: ['Máš 20 otevřených návrhů. Počkej na odpovědi nebo některé zruš.', 'You have 20 open proposals. Wait for answers or cancel some.'],
  review_exists: ['Hodnocení už jsi poslal.', 'You already reviewed this trade.'],
  member_required: ['Pro výměny si založ účet.', 'Create an account to trade.'],
  trade_disputed: ['Výměna má otevřený spor. Dokončení je pozastaveno do vyřešení.', 'This trade has an open dispute. Completion is paused until resolved.'],
  demo_only: ['Simulátor funguje pouze pro ukázkový účet @demo-trader.', 'The simulator is only available for @demo-trader.'],
  protection_unavailable: ['Tento způsob ochrany obchodu teď není dostupný. Zvol osobní předání nebo ochranu zásilky.', 'This trade protection is not available. Choose in-person or shipping protection.'],
  invalid_near_account: ['Zadej platný NEAR Testnet účet (např. jmeno.testnet).', 'Enter a valid NEAR Testnet account (e.g. name.testnet).'],
  invalid_tx_hash: ['Zadej platný Base58 hash transakce z NEAR Testnetu.', 'Enter a valid NEAR Testnet Base58 transaction hash.'],
  tx_not_found: ['Transakce se na NEAR Testnetu nenašla (zkontroluj hash a účet odesílatele).', 'Transaction was not found on NEAR Testnet (check hash and signer).'],
  tx_failed: ['Transakce na NEAR Testnetu skončila chybou.', 'Transaction failed on NEAR Testnet.'],
  near_rpc_unavailable: ['NEAR Testnet RPC je dočasně nedostupný, zkus to za chvilku.', 'NEAR Testnet RPC is temporarily unavailable; try again shortly.'],
};
const say = (err) =>
  errors[err?.message] ? t(...errors[err.message]) : ['blocked', 'account_suspended'].includes(err?.message) ? safetyError(err) : t('Akci se nepodařilo dokončit', 'Could not complete the action') + (err?.message ? ' (' + err.message + ')' : '');
function trustChips(p) {
  if (!p) return '';
  return (
    '<span class="v2-tags">' +
    '<span class="chip">' +
    icon('trade', 14) +
    f(p.trades) +
    ' ' +
    t('výměn', 'trades') +
    '</span>' +
    (p.reviews ? '<span class="chip ' + (p.rating >= 4 ? 'ok' : p.rating < 3 ? 'warn' : '') + '">★ ' + p.rating + ' · ' + f(p.reviews) + '</span>' : '<span class="chip">' + t('bez hodnocení', 'no reviews') + '</span>') +
    (p.place ? '<span class="chip">' + icon('map', 14) + e(tr(placeLabel(p.place, state.lang))) + '</span>' : p.region ? '<span class="chip">' + icon('map', 14) + e(REGION()[p.region] || p.region) + '</span>' : '') +
    (p.meetup ? '<span class="chip">' + t('osobně', 'in person') + '</span>' : '') +
    (p.post ? '<span class="chip">' + t('poštou', 'by post') + '</span>' : '') +
    '</span>'
  );
}
const variant = (i) => [i.variant, i.edition].filter(Boolean).join(' · ');
const cardLabel = (o) => o.name + ' (' + [o.code, o.number && '#' + o.number].filter(Boolean).join(' ') + ')';
const itemRow = (i, end = '') =>
  '<div class="row v2-trade-item"><span class="row-thumb">' +
  photo(i) +
  '</span><span class="row-main"><span class="row-title">' +
  (i.card_id ? anchor('card', { id: i.card_id }, e(i.name)) : e(i.name || i.printing)) +
  ' <small class="muted">' +
  e((i.code || '') + ' ' + (i.number || '')) +
  '</small></span><span class="row-sub">' +
  e([variant(i), i.condition, packText(i)].filter(Boolean).join(' · ')) +
  (i.value != null ? ' · ' + czk(i.value) : ' · ' + t('bez ceny', 'no price')) +
  '</span></span><span class="row-end">' +
  end +
  '</span></div>';
function memberGate() {
  if (state.user?.member) return '';
  return (
    '<div class="notice">' +
    icon('lock', 18) +
    '<span>' +
    e(t('Výměny jsou pro registrované sběratele. Účet založíš zdarma, sbírka zůstane.', 'Trading is for registered collectors. Sign up for free; your collection stays.')) +
    '</span>' +
    anchor('register', {}, t('Založit účet', 'Sign up'), 'btn btn-sm btn-primary') +
    '</div>'
  );
}

/* ---------- Market: Nabídky and Výměny ---------- */
// Market has four tabs in the section bar (app.js navSections): Nabídky (#trade), Výměny
// (#v2-trades), Hlídám (#wishlist) and Obchody (#v2-shops). Nabídky and Výměny each have one
// small segment inside; where you trade and the counterfeit guide are icons in the header.
const OFFER_TABS = ['offers', 'mine', 'people', 'settings'];
const TRADE_TABS = ['proposals', 'matches'];
/** The Market header: the title and two icons, the counterfeit guide and where you trade. */
function marketHead(me) {
  const city = me ? levelName(me, me.city ? 'city' : me.area ? 'area' : 'country', state.lang) : '';
  return pageHead({
    title: 'Market',
    actions:
      // Where you trade: the city as a chip once set, otherwise a pin icon (the scope bar has no
      // second "set where you trade" button).
      anchor('trade', { tab: 'settings' }, icon('map', 18) + (city ? '<span>' + e(city) + '</span>' : ''), (city ? 'btn btn-sm btn-secondary' : 'icon-btn outlined') + ' v2-mkt-place', 'aria-label="' + e(t('Kde měníš', 'Where you trade') + (city ? ': ' + city : '')) + '"') +
      anchor('v2-fakes', {}, icon('shield', 20), 'icon-btn outlined', 'aria-label="' + e(t('Padělky a bezpečí', 'Fakes & safety')) + '"'),
  });
}
const privateNote = () =>
  state.user?.member && !state.user.visible
    ? '<div class="notice">' + icon('eyeoff', 18) + '<span>' + t('Tvůj profil je soukromý – ostatní tvoje nabídky nevidí.', 'Your profile is private – others cannot see your listings.') + '</span>' + anchor('profile', {}, t('Zveřejnit', 'Make public'), 'btn btn-sm btn-secondary') + '</div>'
    : '';
/** #trade (Nabídky: everyone's offers or mine) and #v2-trades (Výměny: proposals or matches). */
export async function tradesView(q, name = 'trade') {
  // Old addresses: trade?tab=proposals|matches now live under Výměny.
  if (name === 'trade' && TRADE_TABS.includes(q.tab)) return (location.replace(href('v2-trades', q)), '');
  if (name === 'v2-trades' && !TRADE_TABS.includes(q.tab) && q.tab) return (location.replace(href('trade', q)), '');
  const me = await myPlace();
  const head = marketHead(me);
  if (name === 'v2-trades') {
    const tab = q.tab === 'matches' ? 'matches' : 'proposals';
    const seg = segmented(
      [
        ['v2-trades', {}, t('Návrhy', 'Proposals'), tab === 'proposals'],
        ['v2-trades', { tab: 'matches' }, t('Párování', 'Matches'), tab === 'matches'],
      ],
      t('Výměny', 'Trades'),
    );
    let body = '';
    if (!state.user?.member) body = '';
    else if (tab === 'matches') {
      const sc = scopeOf(q);
      body = scopeBar('matches', me, sc, null, {}, 'v2-trades') + matchesPanel(await api('v2/trade-matches?scope=' + sc));
    } else {
      const v1 = await tradePanels();
      body =
        proposalsPanel(await api('v2/trades')) +
        (v1.legacy
          ? '<section class="panel"><div class="panel-head"><h2>' + icon('trade', 18) + t('Starší návrhy 1 za 1', 'Earlier one-for-one proposals') + '</h2></div>' + v1.legacy + '</section>'
          : '');
    }
    return head + memberGate() + privateNote() + (await pushOffer()) + '<div class="v2-filters">' + seg + '</div>' + body;
  }
  const tab = OFFER_TABS.includes(q.tab) ? q.tab : 'offers';
  if (tab === 'settings') return head + privateNote() + (await settingsPanel());
  const v1 = await tradePanels();
  const seg = segmented(
    [
      ['trade', {}, t('Všechny', 'All'), tab === 'offers'],
      ['trade', { tab: 'mine' }, t('Moje', 'Mine'), tab === 'mine', v1.mine.length],
    ],
    t('Nabídky', 'Offers'),
  );
  // Browsing offers needs no account: the sign-up note belongs to own listings and collectors.
  const body = tab === 'offers' ? await offersPanel(q, me) : memberGate() + '<section class="panel">' + v1.body[tab] + '</section>';
  return head + privateNote() + '<div class="v2-filters">' + seg + '</div>' + body;
}
function proposalsPanel(list) {
  const row = (x) =>
    '<a class="row" href="' +
    e(href('v2-trade', { id: x.id })) +
    '"><span class="row-icon">' +
    icon('trade', 18) +
    '</span><span class="row-main"><span class="row-title">@' +
    e(x.partner || '?') +
    ' · #' +
    x.id +
    '</span><span class="row-sub">' +
    e(
      t('dáváš ', 'you give ') +
        x.give +
        valued(x.giveValue) +
        ' · ' +
        t('dostáváš ', 'you get ') +
        x.get +
        valued(x.getValue) +
        (x.cash ? ' · ' + t('doplatek ', 'top-up ') + czk(Math.abs(x.cash)) : '') +
        ' · ' +
        date(String(x.updated).slice(0, 10)),
    ) +
    '</span></span><span class="row-end">' +
    (x.waiting ? '<span class="chip accent">' + t('Na tobě', 'Your turn') + '</span>' : '') +
    stateChip(x.state) +
    '</span></a>';
  const open = list.filter((x) => ['proposed', 'accepted'].includes(x.state) || (x.state === 'completed' && x.waiting));
  const closed = list.filter((x) => !open.includes(x));
  if (!list.length)
    return (
      '<section class="panel">' +
      empty(
        t('Zatím žádné výměny', 'No trades yet'),
        t('V Párování najdeš sběratele, kteří mají tvé hledané karty a chtějí tvoje.', 'Matches shows collectors who have your wanted cards and want yours.'),
        anchor('v2-trades', { tab: 'matches' }, t('Otevřít párování', 'Open matches'), 'btn btn-primary'),
        'trade',
      ) +
      '</section>'
    );
  return (
    (open.length ? '<section class="panel"><div class="panel-head"><h2>' + t('Otevřené', 'Open') + '</h2></div><div class="list">' + open.map(row).join('') + '</div></section>' : '') +
    (closed.length ? '<section class="panel"><div class="panel-head"><h2>' + t('Uzavřené', 'Closed') + '</h2></div><div class="list">' + closed.map(row).join('') + '</div></section>' : '')
  );
}
function matchesPanel(list) {
  if (!list.length)
    return (
      '<section class="panel">' +
      empty(
        t('Zatím žádná shoda', 'No matches yet'),
        t(
          'Párování porovná tvůj Seznam přání a hledané karty s veřejnými nabídkami ostatních. Přidej hledané karty, nebo nabídni svoje v detailu karty přes ⋯ → Nabídnout nebo hledat.',
          'Matching compares your wishlist and wanted cards with others’ public offers. Add wanted cards, or offer yours on a card page via ⋯ → Offer or request.',
        ),
        anchor('wishlist', {}, t('Seznam přání', 'Wishlist'), 'btn btn-secondary'),
        'trade',
      ) +
      '</section>'
    );
  const mini = (items) =>
    items
      .slice(0, 6)
      .map((i) => '<span class="v2-mini" title="' + e([i.name + ' ' + (i.code || '') + ' ' + (i.number || ''), packText(i)].filter(Boolean).join(' · ')) + '">' + photo(i) + '</span>')
      .join('') + (items.length > 6 ? '<span class="v2-more">+' + (items.length - 6) + '</span>' : '');
  return list
    .map(
      (m) =>
        '<section class="panel v2-match"><div class="panel-head"><h2>' +
        anchor('collector', { handle: m.partner.handle }, '@' + e(m.partner.handle)) +
        (m.both ? ' <span class="chip ok">' + t('oboustranná shoda', 'two-way match') + '</span>' : '') +
        nearChip(m.near) +
        '</h2>' +
        anchor('v2-trade-new', { partner: m.partner.id }, icon('trade', 16) + '<span>' + t('Sestavit výměnu', 'Build a trade') + '</span>', 'btn btn-sm btn-primary') +
        '</div>' +
        trustChips(m.partner) +
        '<div class="v2-match-sides"><div><small class="muted">' +
        e(t('Má {0} z tvých hledaných', 'Has {0} of your wanted', [m.get.length]) + ' · ' + czk(m.balance.get)) +
        '</small><div class="v2-minis">' +
        (m.get.length ? mini(m.get) : '<span class="muted">—</span>') +
        '</div></div><div><small class="muted">' +
        e(t('Chce {0} z tvých karet', 'Wants {0} of your cards', [m.give.length]) + ' · ' + czk(m.balance.give)) +
        '</small><div class="v2-minis">' +
        (m.give.length ? mini(m.give) : '<span class="muted">—</span>') +
        '</div></div></div></section>',
    )
    .join('');
}
/* ---------- Market by place (public/v2-geo.js, server/v2/market-geo.mjs) ---------- */
let placeCache = null;
const myPlace = async () => (placeCache ??= (await api('v2/trade-settings').catch(() => ({}))).place || null);
// A new key: the old one also held the country nobody had picked, which hid most offers.
const SCOPE_KEY = 'rf-market-scope';
/** The scope from the address, the last one picked, or everyone (the nearest come first). */
function scopeOf(q) {
  try {
    if (SCOPES.includes(q.scope)) {
      localStorage.setItem(SCOPE_KEY, q.scope);
      return q.scope;
    }
    const saved = localStorage.getItem(SCOPE_KEY);
    if (SCOPES.includes(saved)) return saved;
  } catch {}
  return SCOPES.includes(q.scope) ? q.scope : 'world';
}
const NEAR = () => ({
  city: t('ve tvém městě', 'in your city'),
  area: t('ve tvém kraji', 'in your region'),
  country: t('ve tvé zemi', 'in your country'),
  continent: t('na tvém kontinentu', 'on your continent'),
});
const nearChip = (near) => (NEAR()[near] ? ' <span class="chip' + (near === 'city' || near === 'area' ? ' ok' : '') + '">' + icon('map', 12) + e(NEAR()[near]) + '</span>' : '');
/** Chips from the whole world down to the user's city; counts when known. */
function scopeBar(tab, me, scope, counts = null, extra = {}, route = 'trade') {
  const levels = scopesOf(me);
  // Without a place in the profile there is only "the whole world": nothing to choose from.
  if (levels.length < 2) return '';
  const active = levels.includes(scope) ? scope : levels[levels.length - 1];
  return (
    '<nav class="v2-scopes" aria-label="' +
    e(t('Jak daleko', 'How far')) +
    '">' +
    levels
      .map((l) =>
        anchor(
          route,
          { tab: tab === 'offers' ? undefined : tab, scope: l, ...extra },
          (l === 'world' ? icon('globe', 14) : l === 'city' ? icon('map', 14) : '') + '<span>' + e(tr(levelName(me, l, state.lang))) + '</span>' + (counts ? '<b>' + f(counts[l] || 0) + '</b>' : ''),
          'v2-scope' + (l === active ? ' is-active' : ''),
          l === active ? 'aria-current="true"' : '',
        ),
      )
      .join('') +
    '</nav>'
  );
}
/** Packaging filter of collectors' offers: sleeved, sealed or '' (any). */
const packOf = (q) => (['sleeved', 'sealed'].includes(q.pack) ? q.pack : '');
/** Offer and shop filters from the address. */
function shopFilters(q) {
  return {
    cont: String(q.cont || '').toUpperCase(),
    channel: ['all', 'shops', 'p2p'].includes(String(q.channel || 'all')) ? String(q.channel || 'all') : 'all',
    sort: ['deal', 'price_asc', 'price_desc', 'newest'].includes(String(q.sort || '')) ? String(q.sort) : 'deal',
    cond: String(q.cond || '').toUpperCase(),
    pack: packOf(q),
    maxCzk: Number(q.maxCzk) > 0 ? String(Math.round(Number(q.maxCzk))) : '',
  };
}
/** The country whose marketplaces and bazaars Obchody shows, picked on this device ('' = from the profile or language). */
const BAZAAR_KEY = 'rf-bazaar-country';
function bazaarCountry() {
  try {
    return localStorage.getItem(BAZAAR_KEY) || '';
  } catch {
    return '';
  }
}
/** The country picker of the marketplaces panel: every country of the place form, grouped by continent. */
function bazaarPicker(market) {
  const cur = bazaarCountry();
  const name = (code) => countryLabel(code, t(COUNTRIES[code].cs, COUNTRIES[code].en));
  const groups = Object.keys(CONTINENTS)
    .map((k) => [k, Object.keys(COUNTRIES).filter((c) => COUNTRIES[c].continent === k)])
    .filter(([, list]) => list.length);
  const auto = market?.country && cur !== market.country ? t('Podle profilu: ', 'From your profile: ') + name(market.country) : t('Podle profilu', 'From your profile');
  return (
    '<label class="v2-mkt-country"><span class="field-label">' +
    e(t('Trhy pro', 'Markets for')) +
    '</span><select class="input" data-bazaar-country aria-label="' +
    e(t('Země trhů a bazarů', 'Country of marketplaces and classifieds')) +
    '"><option value=""' +
    (!cur ? ' selected' : '') +
    '>' +
    e(auto) +
    '</option><option value="ALL"' +
    (cur === 'ALL' ? ' selected' : '') +
    '>' +
    e(t('Celý svět', 'Whole world')) +
    '</option>' +
    groups
      .map(
        ([k, list]) =>
          '<optgroup label="' +
          e(t(CONTINENTS[k][0], CONTINENTS[k][1])) +
          '">' +
          list
            .sort((a, b) => name(a).localeCompare(name(b), state.lang))
            .map((c) => '<option value="' + c + '"' + (cur === c ? ' selected' : '') + '>' + e(name(c)) + '</option>')
            .join('') +
          '</optgroup>',
      )
      .join('') +
    '</select></label>'
  );
}
/** One eBay listing from the official API: picture, title, converted price, link back to eBay. */
const marketRel = (x) => 'noopener noreferrer' + (x.partner ? ' sponsored' : '');
const commission = (x) => x.partner
  ? '<small class="rf-partner">' + t('Partnerský odkaz · z nákupu můžeme získat provizi', 'Partner link · we may earn a commission on purchases') + '</small>'
  : '';
const ebayItem = (x) =>
  '<a class="v2-mkt-ebay-item" href="' +
  e(x.url) +
  '" target="_blank" rel="' + marketRel(x) + '"><span class="v2-mkt-hit-img">' +
  (x.image ? '<img src="' + e(x.image) + '" alt="" loading="lazy" referrerpolicy="no-referrer">' : '') +
  '</span><span><b>' +
  e(x.title) +
  '</b><small class="muted">' +
  (x.amount ? e(approx(x.amount, x.currency)) : '') +
  (x.auction ? ' · ' + e(t('aukce', 'auction')) : '') +
  (x.country ? ' · ' + e(x.country) : '') +
  '</small>' + commission(x) + '</span></a>';
function mountShops(main) {
  main.querySelector('[data-bazaar-country]')?.addEventListener('change', (ev) => {
    try {
      if (ev.target.value) localStorage.setItem(BAZAAR_KEY, ev.target.value);
      else localStorage.removeItem(BAZAAR_KEY);
    } catch {}
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
  main.querySelector('[data-ebay-live]')?.addEventListener('click', async (ev) => {
    const btn = ev.currentTarget,
      box = main.querySelector('[data-ebay-items]');
    if (!box) return;
    btn.disabled = true;
    box.innerHTML = '<p class="muted">' + e(t('Načítám nabídky z eBay…', 'Loading eBay listings…')) + '</p>';
    try {
      const r = await api('v2/market-ebay?' + new URLSearchParams({ q: btn.dataset.q, lang: state.lang, ...(bazaarCountry() && bazaarCountry() !== 'ALL' ? { country: bazaarCountry() } : {}) }));
      box.innerHTML = r.items.length
        ? '<div class="v2-mkt-ebay-list">' + r.items.map(ebayItem).join('') + '</div><p class="fineprint">' + e(r.site + ': ' + t('nabídky přes oficiální API eBay, ceny přepočtené orientačně. Nakupuje se přímo na eBay.', 'listings via the official eBay API, prices converted as a guide. You buy directly on eBay.')) + '</p>'
        : '<p class="muted">' + e(t('Na eBay teď nic takového není.', 'Nothing like that on eBay right now.')) + '</p>';
    } catch (err) {
      box.innerHTML = '<p class="muted">' + e(/quota/.test(err?.message || '') ? t('Dnešní limit dotazů na eBay je vyčerpaný, zkus to zítra.', 'Today’s eBay lookup limit is used up; try tomorrow.') : t('eBay teď neodpovídá.', 'eBay is not answering right now.')) + '</p>';
      btn.disabled = false;
    }
  });
}
/** The parts of the market: collectors' offers and lots (Nabídky), shops and marketplaces (Obchody). */
async function marketParts(q, withPeople) {
  const scope = scopeOf(q);
  const { cont, channel, sort, cond, maxCzk, pack } = shopFilters(q);

  const [d, hub] = await Promise.all([
    withPeople ? api('v2/market-offers?' + new URLSearchParams({ scope, q: q.q || '', ...(pack ? { pack } : {}) })) : { q: q.q || '', people: [] },
    api(
      'v2/market-hub?' +
        new URLSearchParams({
          q: q.q || '',
          page: q.page || 1,
          continent: cont,
          channel,
          sort,
          condition: cond,
          ...(maxCzk ? { maxCzk } : {}),
          ...(pack ? { pack } : {}),
          lang: state.lang,
          ...(bazaarCountry() ? { country: bazaarCountry() } : {}),
        }),
    ).catch(() => null),
  ]);

  // 1. Marketplaces & bazaars of the user's country (server/bazaars.mjs): Cardmarket in Europe, TCGplayer in North America, the local eBay and classifieds.
  const platformCard = (p) => {
    const countHtml =
      p.count != null
        ? '<b class="v2-mkt-num">' + f(p.count) + '</b><small class="muted">' + e(t(p.countLabelCs, p.countLabelEn)) + '</small>'
        : '<small class="muted">' + e(t(p.countLabelCs, p.countLabelEn)) + '</small>';
    const actionsHtml = p.links
      ? '<div class="v2-mkt-links">' +
        p.links
          .map((l) => '<a class="btn btn-sm btn-secondary" href="' + e(l.url) + '" target="_blank" rel="noopener noreferrer">' + e(l.name) + ' ↗</a>')
          .join('') +
        '</div>'
      : '<div class="v2-mkt-links">' +
        '<a class="btn btn-sm btn-secondary" href="' +
        e(p.url) +
        '" target="_blank" rel="' + marketRel(p) + '">' +
        e(t('Výpis karet ↗', 'Browse listings ↗')) +
        '</a>' +
        (p.soldUrl
          ? '<a class="btn btn-sm btn-ghost" href="' + e(p.soldUrl) + '" target="_blank" rel="' + marketRel(p) + '">' + e(t('Prodané ↗', 'Sold ↗')) + '</a>'
          : '') +
        (p.live
          ? '<button type="button" class="btn btn-sm btn-primary" data-ebay-live data-q="' + e(q.q || '') + '">' + e(t('Ukázat nabídky tady', 'Show listings here')) + '</button>'
          : '') +
        '</div>' +
        (p.live ? '<div data-ebay-items></div>' : '');
    return (
      '<article class="v2-mkt-card">' +
      '<div class="v2-mkt-top"><strong>' +
      e(p.name) +
      '</strong><span class="chip">' +
      e(t(p.badgeCs, p.badgeEn)) +
      '</span></div>' +
      '<div class="v2-mkt-mid">' +
      countHtml +
      '</div>' +
      commission(p) + actionsHtml +
      '</article>'
    );
  };

  const matchedStrip = hub?.matchedCards?.length
    ? '<div class="v2-mkt-matched"><small class="field-label">' +
      e(!hub.market?.region || hub.market.region === 'EU' ? t('Přímé odkazy na katalog a Cardmarket', 'Direct catalogue & Cardmarket links') : t('Karty v katalogu', 'Cards in the catalogue')) +
      '</small><div class="v2-mkt-matched-row">' +
      hub.matchedCards
        .map(
          (c) =>
            '<div class="v2-mkt-hit">' +
            '<a class="v2-mkt-hit-card" href="' +
            e(href('card', { id: c.id })) +
            '">' +
            '<span class="v2-mkt-hit-img">' +
            photo(c) +
            '</span>' +
            '<span><b>' +
            e(c.name) +
            '</b><small class="muted">' +
            e((c.code || '') + ' ' + (c.number || '')) +
            (c.eur ? ' · ' + money(c.eur, 'EUR') : c.usd ? ' · ' + money(c.usd, 'USD') : '') +
            '</small></span></a>' +
            // Cardmarket sells within Europe: outside it the card page is the useful link.
            (!hub.market?.region || hub.market.region === 'EU'
              ? '<a class="btn btn-sm btn-ghost" href="' +
                e(
                  c.cm_url ||
                    'https://www.cardmarket.com/en/' +
                      ({ mtg: 'Magic', ygo: 'YuGiOh', op: 'OnePiece' }[spaceLink.headers?.['X-Collector-Game']] || 'Pokemon') +
                      '/Products/Search?searchString=' +
                      encodeURIComponent(c.name + ' ' + (c.number || '')),
                ) +
                '" target="_blank" rel="noopener noreferrer">CM ↗</a>'
              : '') +
            '</div>',
        )
        .join('') +
      '</div></div>'
    : '';

  const marketplacesPanel = hub
    ? '<section class="panel v2-mkt-hub">' +
      '<div class="panel-head"><h2>' +
      icon('globe', 18) +
      e(t('Tržiště, aukce a bazary', 'Marketplaces, auctions & bazaars')) +
      '</h2>' +
      '<span class="v2-tags">' +
      '<span class="chip">' +
      f(hub.summary.p2pListings) +
      ' ' +
      e(t('P2P nabídek', 'P2P offers')) +
      '</span>' +
      '<span class="chip">' +
      f(hub.summary.shopTotal) +
      ' ' +
      e(t('skladem v e-shopech', 'in-stock shop offers')) +
      '</span></span></div>' +
      bazaarPicker(hub.market) +
      '<div class="v2-mkt-grid">' +
      hub.platforms.map(platformCard).join('') +
      '</div>' +
      matchedStrip +
      '</section>'
    : '';

  // 2. Unified sortable & filterable live offers (e-shops + P2P) + continental shop directory.
  const liveList = hub?.offers || hub?.shopOffers || [];
  const offerItemCard = (o) => {
    const dealChip =
      o.dealPct != null && o.channel === 'shop'
        ? '<span class="chip ' +
          (o.dealPct <= -8 ? 'ok' : o.dealPct >= 20 ? 'warn' : '') +
          '">' +
          (o.dealPct <= 0 ? o.dealPct + ' %' : '+' + o.dealPct + ' %') +
          '</span>'
        : o.isDemo
          ? '<span class="chip accent">DEMO</span>'
          : '';
    const cta =
      o.channel === 'shop' && o.buyUrl
        ? '<a class="btn btn-sm btn-primary" href="' +
          e(o.buyUrl) +
          '" target="_blank" rel="' + marketRel(o) + '">' +
          e(t('Koupit ↗', 'Buy ↗')) +
          '</a>' + commission(o)
        : o.channel === 'p2p' && state.user?.member && o.userId === state.user.id
          ? anchor('card', { id: o.card_id, tab: 'copies' }, e(t('Moje nabídka', 'My offer')), 'btn btn-sm btn-secondary')
          : o.channel === 'p2p' && state.user?.member
          ? anchor('v2-trade-new', { partner: o.userId, want: o.printing_id }, e(t('Výměna', 'Trade')), 'btn btn-sm btn-primary') + writeButton(o.handle, cardLabel(o), 'btn btn-sm btn-ghost')
          : anchor('card', { id: o.card_id }, e(t('Detail', 'Detail')), 'btn btn-sm btn-secondary');
    return (
      '<article class="v2-shop-card">' +
      '<a class="v2-shop-art" href="' +
      e(href('card', { id: o.card_id })) +
      '">' +
      photo(o) +
      '</a>' +
      '<div class="v2-shop-info">' +
      '<a class="v2-shop-title" href="' +
      e(href('card', { id: o.card_id })) +
      '"><b>' +
      e(o.name) +
      '</b></a>' +
      '<small class="muted">' +
      e([o.code, o.number && '#' + o.number, o.condition].filter(Boolean).join(' · ')) +
      '</small>' +
      (packText(o) ? '<div class="v2-tags">' + packChips(o) + '</div>' : '') +
      '<div class="v2-shop-price"><strong>' +
      e(o.czk ? czk(o.czk) : o.amount ? money(o.amount, o.currency) : o.channel === 'p2p' ? t('K výměně', 'For trade') : '—') +
      '</strong>' +
      dealChip +
      '<span class="chip">' +
      e(o.seller + (o.continent ? ' · ' + o.continent : '')) +
      '</span></div>' +
      '<div class="v2-shop-foot">' +
      (o.marketCzk && (o.channel === 'shop' || !o.czk)
        ? '<small class="muted">' + e((o.channel === 'p2p' ? t('Odhad trhu ≈ ', 'Market estimate ≈ ') : t('Trh ≈ ', 'Market ≈ ')) + czk(o.marketCzk)) + '</small>'
        : '<small class="muted">' + e(o.channel === 'p2p' ? t('Sběratel', 'Collector') : o.country || '') + '</small>') +
      cta +
      (o.channel === 'p2p' ? safetyMenu({ user: o.userId, handle: o.handle, kind: 'offer', ref: o.printing_id, cls: 'icon-btn ghost btn-sm' }) : '') +
      '</div></div></article>'
    );
  };

  const shopOffersHtml = hub
    ? '<section class="panel v2-mkt-shops">' +
      '<div class="panel-head"><h2>' +
      icon('tag', 18) +
      e(t('Živé nabídky karet', 'Live card offers')) +
      ' <small class="muted">(' +
      f(hub.total ?? liveList.length) +
      ')</small></h2>' +
      anchor('radar', {}, e(t('Všechny e-shopy', 'All shops')), 'btn btn-sm btn-ghost') +
      '</div>' +
      (liveList.length
        ? '<div class="v2-shop-grid">' + liveList.map(offerItemCard).join('') + '</div>'
        : '<p class="fineprint">' +
          e(
            t('Pro zadané filtry teď nemáme žádnou skladovou ani P2P nabídku. Zkus uvolnit filtr nebo proklikni e-shopy níže:', 'No offers match the current filters. Try loosening the filters or check the regional shops below:'),
          ) +
          '</p>') +
      pager('v2-shops',q,hub.page || 1,hub.pages || 1) +
      (hub.shops.length
        ? '<div class="v2-shop-pills">' +
          hub.shops
            .slice(0, 14)
            .map(
              (s) =>
                '<a class="chip v2-shop-pill" href="' +
                e(s.searchHref || s.site_url) +
                '" target="_blank" rel="' + marketRel(s) + '">' +
                e(s.name) +
                ' <small>' +
                e(s.continent + '·' + s.country) +
                '</small> ↗' + commission(s) + '</a>',
            )
            .join('') +
          '</div>'
        : '') +
      '</section>'
    : '';

  // 3. Public collector lots (`/lot/<slug>`).
  const modeLabel = (m) => ({ sell: t('Prodej', 'For sale'), trade: t('Výměna', 'For trade'), buyback: t('Výkup', 'Buyback') }[m] || m);
  const lotsHtml = hub?.lots?.length
    ? '<section class="panel v2-mkt-lots">' +
      '<div class="panel-head"><h2>' +
      icon('layers', 18) +
      e(t('Veřejné balíky a hromady od sběratelů', 'Public collector lots & bundles')) +
      '</h2></div>' +
      '<div class="v2-lot-grid">' +
      hub.lots
        .map(
          (l) =>
            '<a class="v2-lot-card" href="/lot/' +
            e(l.slug) +
            '"><div class="v2-lot-thumbs">' +
            l.preview
              .map((x) => '<span class="v2-mini" title="' + e(x.name || '') + '">' + (x.image ? '<img src="' + e(x.image) + '" alt="" loading="lazy">' : '') + '</span>')
              .join('') +
            '</div><div class="v2-lot-body"><strong>' +
            e(l.title) +
            '</strong><small class="muted">@' +
            e(l.handle) +
            (l.handle === 'demo-trader' ? ' · DEMO' : '') +
            ' · ' +
            f(l.count) +
            ' ' +
            e(t('karet', 'cards')) +
            '</small><div class="v2-tags"><span class="chip">' +
            e(modeLabel(l.mode)) +
            '</span>' +
            (l.asking ? '<span class="chip ok">' + e(money(l.asking, l.currency || 'CZK')) + '</span>' : '<span class="chip">' + l.pct + ' %</span>') +
            '</div></div></a>',
        )
        .join('') +
      '</div></section>'
    : '';

  // 4. P2P collector listings (with highlighted `@demo-trader` sandbox badge).
  const card = (o) =>
    '<a class="v2-offer" href="' +
    e(href('card', { id: o.card_id })) +
    '" title="' +
    e([o.name, (o.code || '') + ' ' + (o.number || ''), packText(o)].filter(Boolean).join(' · ')) +
    '"><span class="v2-offer-art">' +
    photo(o) +
    (o.qty > 1 ? '<b class="v2-offer-qty">' + f(o.qty) + '×</b>' : '') +
    (o.sealed || o.sleeved ? '<span class="v2-offer-pack">' + (o.sealed ? icon('box', 14) : '') + (o.sleeved ? icon('shield', 14) : '') + '</span>' : '') +
    '</span><small>' +
    e(o.name) +
    '</small>' +
    (packText(o) ? '<small class="v2-offer-packed">' + e(packText(o)) + '</small>' : '') +
    '</a>';
  const person = (p) => {
    const isDemo = p.trader.handle === 'demo-trader';
    return (
      '<section class="panel v2-match v2-nearby' +
      (isDemo ? ' v2-demo-panel' : '') +
      '"><div class="panel-head"><h2>' +
      anchor('collector', { handle: p.trader.handle }, '@' + e(p.trader.handle)) +
      (isDemo ? ' <span class="chip accent">' + e(t('DEMO · interaktivní test', 'DEMO · interactive sandbox')) + '</span>' : '') +
      nearChip(p.near) +
      '</h2><span class="safety-head">' +
      (state.user?.member
        ? anchor('v2-trade-new', { partner: p.trader.id, want: p.total === 1 ? p.offers[0].printing : undefined }, icon('trade', 16) + '<span>' + t('Sestavit výměnu', 'Build a trade') + '</span>', 'btn btn-sm btn-primary') + writeButton(p.trader.handle, p.total === 1 ? cardLabel(p.offers[0]) : '')
        : anchor('register', {}, t('Přihlásit k výměně', 'Sign in to trade'), 'btn btn-sm btn-secondary')) +
      safetyMenu({ user: p.trader.id, handle: p.trader.handle }) +
      '</span></div>' +
      (isDemo
        ? '<p class="fineprint">' +
          e(
            t(
              'Ukázkový sběratel pro otestování celého procesu: sestav návrh a zkus si ochranu zásilky (kód PK-XXXX).',
              'Sandbox collector to try the full trade flow: propose a swap and test shipping protection (PK-XXXX).',
            ),
          ) +
          '</p>'
        : '') +
      trustChips(p.trader) +
      '<div class="v2-offers">' +
      p.offers.map(card).join('') +
      (p.total > p.offers.length ? anchor('collector', { handle: p.trader.handle }, '+' + f(p.total - p.offers.length), 'v2-offer v2-offer-more') : '') +
      '</div></section>'
    );
  };
  const circle = d.scope || scope; // the server widens it for a collector without a place
  const none = d.people.length
    ? ''
    : '<section class="panel">' +
      empty(
        pack ? t('Žádná nabídka s tímto balením', 'No offers packed like this') : d.q ? t('Žádný sběratel teď tuhle kartu nenabízí', 'No collector offers that card right now') : t('Tady zatím nikdo ze sběratelů nenabízí', 'No collector offers here yet'),
        circle !== 'world'
          ? t('Zkus širší okruh, třeba celou zemi nebo celý svět.', 'Try a wider circle, e.g. the whole country or world.')
          : t('Nabídni svoje karty v detailu karty přes ⋯ → Nabídnout nebo hledat. Uvidí je sběratelé z okolí.', 'Offer your cards on a card page via ⋯ → Offer or request; collectors nearby will see them.'),
        '<div class="rf-empty-actions">' +
        (circle !== 'world' ? anchor('trade', { scope: 'world', q: d.q || undefined, pack: pack || undefined }, t('Celý svět', 'Whole world'), 'btn btn-secondary') : '') +
        anchor('v2-shops', { q: d.q || undefined }, t('Prohledat obchody', 'Search shops'), 'btn btn-primary') +
        anchor('wishlist', {}, t('Hlídám', 'Watching'), 'btn btn-ghost') + '</div>',
        'trade',
      ) +
      '</section>';
  return {
    d,
    scope: d.scope || scope,
    hub,
    marketplacesPanel,
    shopOffersHtml,
    // Lots say nothing about packaging, so they would not answer the filter.
    lotsHtml: withPeople && pack ? '' : lotsHtml,
    people: scopeBar('offers', d.me, scope, d.counts, { ...(d.q ? { q: d.q } : {}), ...(pack ? { pack } : {}) }) + packBar(scope, d, pack) + none + d.people.map(person).join(''),
  };
}
/** Any offer, sleeved cards only, or sealed ones only. */
function packBar(scope, d, pack) {
  if (!d.people.length && !pack) return '';
  return (
    '<nav class="v2-scopes" aria-label="' +
    e(t('Balení karty', 'Card packaging')) +
    '">' +
    [
      ['', t('Všechny', 'All')],
      ['sleeved', icon('shield', 14) + e(t('Sleeved', 'Sleeved'))],
      ['sealed', icon('box', 14) + e(t('Zabalené', 'Sealed'))],
    ]
      .map(([v, text]) => anchor('trade', { scope, q: d.q || undefined, pack: v || undefined }, text, 'v2-scope' + (v === pack ? ' is-active' : ''), v === pack ? 'aria-current="true"' : ''))
      .join('') +
    '</nav>'
  );
}
/** Nabídky: a search, how far to look, then collectors' offers and public lots. */
async function offersPanel(q) {
  const p = await marketParts(q, true);
  const search =
    '<form class="v2-offer-search v2-mkt-filterbar" data-form="v2-offer-search" role="search"><input type="hidden" name="scope" value="' +
    e(p.scope) +
    '">' +
    (packOf(q) ? '<input type="hidden" name="pack" value="' + packOf(q) + '">' : '') +
    '<label class="searchbox">' +
    icon('search', 18) +
    '<input class="input" name="q" type="search" enterkeyhint="search" value="' +
    e(p.d.q || '') +
    '" placeholder="' +
    e(t('Hledat kartu, kód edice nebo sběratele…', 'Search a card, set code or collector…')) +
    '" aria-label="' +
    e(t('Hledat v nabídkách', 'Search offers')) +
    '"></label></form>';
  return search + p.people + p.lotsHtml;
}
const SHOP_LABELS = () => ({
  channel: { shops: t('Jen e-shopy', 'Shops only'), p2p: t('Jen sběratelé', 'Collectors only') },
  pack: { sleeved: t('Sleeved', 'Sleeved'), sealed: t('Zabalené', 'Sealed') },
  sort: { price_asc: t('Nejlevnější', 'Cheapest'), price_desc: t('Nejdražší', 'Most expensive'), newest: t('Nejnovější', 'Newest') },
  cont: { EU: t('Evropa', 'Europe'), NA: t('Amerika', 'Americas'), ASIA: t('Asie', 'Asia') },
});
/** Obchody (#v2-shops): live shop offers with filters behind one icon, then marketplaces and bazaars. */
export async function shopsView(q) {
  const [p, me] = await Promise.all([marketParts(q, false), myPlace()]);
  const fl = shopFilters(q);
  const L = SHOP_LABELS();
  const opt = (name, list, cur) =>
    '<select class="input" name="' + name + '">' + list.map(([v, l]) => '<option value="' + v + '"' + (cur === v ? ' selected' : '') + '>' + e(l) + '</option>').join('') + '</select>';
  const field = (text, control) => '<label class="field"><span class="field-label">' + e(text) + '</span>' + control + '</label>';
  // Active filters as chips under the search; each chip removes its own filter.
  const base = { q: q.q || undefined, cont: fl.cont || undefined, channel: fl.channel !== 'all' ? fl.channel : undefined, sort: fl.sort !== 'deal' ? fl.sort : undefined, cond: fl.cond || undefined, maxCzk: fl.maxCzk || undefined, pack: fl.pack || undefined };
  const active = [
    fl.channel !== 'all' && ['channel', L.channel[fl.channel]],
    fl.cont && ['cont', L.cont[fl.cont] || fl.cont],
    fl.cond && ['cond', t('Stav ', 'Condition ') + fl.cond],
    fl.pack && ['pack', L.pack[fl.pack]],
    fl.maxCzk && ['maxCzk', t('do ', 'up to ') + czk(Number(fl.maxCzk))],
    fl.sort !== 'deal' && ['sort', L.sort[fl.sort]],
  ].filter(Boolean);
  const chips = active.length
    ? '<div class="v2-mkt-chips">' +
      active.map(([k, text]) => anchor('v2-shops', { ...base, [k]: undefined }, '<span>' + e(text) + '</span>' + icon('x', 14), 'chip v2-mkt-chip', 'aria-label="' + e(t('Zrušit filtr ', 'Remove filter ') + text) + '"')).join('') +
      '</div>'
    : '';
  const count = active.filter(([k]) => k !== 'sort').length;
  const hidden = (k, v) => (v ? '<input type="hidden" name="' + k + '" value="' + e(v) + '">' : '');
  // The search keeps the filters; the filter sheet (#dialog, ui.js modal) keeps the search text.
  const form =
    '<div class="v2-mkt-filterbar"><form class="searchbox" data-form="v2-shop-search" role="search">' +
    icon('search', 18) +
    '<input class="input" name="q" type="search" enterkeyhint="search" value="' +
    e(q.q || '') +
    '" placeholder="' +
    e(t('Hledat kartu nebo kód edice…', 'Search a card or set code…')) +
    '" aria-label="' +
    e(t('Hledat v obchodech', 'Search shops')) +
    '">' +
    hidden('cont', fl.cont) +
    hidden('channel', fl.channel !== 'all' && fl.channel) +
    hidden('sort', fl.sort !== 'deal' && fl.sort) +
    hidden('cond', fl.cond) +
    hidden('maxCzk', fl.maxCzk) +
    hidden('pack', fl.pack) +
    '</form>' +
    action('v2-shop-filters', icon('sliders', 20) + (count ? '<b class="badge">' + f(count) + '</b>' : ''), 'icon-btn outlined v2-mkt-filter-btn', 'aria-haspopup="dialog" aria-label="' + e(t('Filtry', 'Filters') + (count ? ' (' + count + ')' : '')) + '"') +
    '</div><template id="v2-shop-filters"><form class="v2-mkt-sheet-form" data-form="v2-shop-search">' +
    hidden('q', q.q) +
    field(t('Zdroj', 'Source'), opt('channel', [['all', t('E-shopy i sběratelé', 'Shops and collectors')], ['shops', L.channel.shops], ['p2p', L.channel.p2p]], fl.channel)) +
    field(t('Kontinent', 'Continent'), opt('cont', [['', t('Všechny', 'All')], ...Object.entries(L.cont)], fl.cont)) +
    field(t('Stav karty', 'Condition'), opt('cond', [['', t('Jakýkoli', 'Any')], ...['MT', 'NM', 'EX', 'GD', 'LP', 'PL'].map((c) => [c, c])], fl.cond)) +
    field(t('Balení karty', 'Card packaging'), opt('pack', [['', t('Jakékoli', 'Any')], ...Object.entries(L.pack)], fl.pack)) +
    field(t('Nejvyšší cena (Kč)', 'Max price (CZK)'), '<input class="input" type="number" name="maxCzk" min="0" step="50" inputmode="numeric" value="' + e(fl.maxCzk) + '">') +
    field(t('Řazení', 'Sort by'), opt('sort', [['deal', t('Největší sleva vs. trh', 'Best deal vs. market')], ['price_asc', L.sort.price_asc], ['price_desc', L.sort.price_desc], ['newest', L.sort.newest]], fl.sort)) +
    '<div class="v2-actions">' +
    (count || fl.sort !== 'deal' ? action('v2-shop-clear', t('Zrušit filtry', 'Clear filters'), 'btn btn-ghost', 'data-q="' + e(q.q || '') + '"') : '') +
    '<button class="btn btn-primary" type="submit">' +
    e(t('Použít', 'Apply')) +
    '</button></div></form></template>';
  return marketHead(me) + form + chips + p.shopOffersHtml + p.marketplacesPanel;
}
/** Country (or just a continent), region and city of the settings form. */
function placeFields(p) {
  const lang = csOrEn();
  const byCont = Object.keys(CONTINENTS).map((k) => [k, Object.entries(COUNTRIES).filter(([, c]) => c.continent === k)]);
  const value = p?.country || (p?.continent ? 'C:' + p.continent : '');
  return (
    '<div class="v2-place"><label class="field"><span class="field-label">' +
    t('Země', 'Country') +
    '</span><select class="input" name="country" data-place-country><option value="">' +
    t('Neuvádět', 'Not shown') +
    '</option>' +
    byCont
      .map(
        ([k, list]) =>
          '<optgroup label="' +
          e(t(...CONTINENTS[k])) +
          '"><option value="C:' +
          k +
          '"' +
          (value === 'C:' + k ? ' selected' : '') +
          '>' +
          e(t('Jen {0}', '{0} only', [t(CONTINENTS[k][0].toLowerCase(), CONTINENTS[k][1])])) +
          '</option>' +
          list
            .map(([code, c]) => [code, countryLabel(code, c[lang])])
            .sort((a, b) => a[1].localeCompare(b[1], state.lang))
            .map(([code, name]) => '<option value="' + code + '"' + (value === code ? ' selected' : '') + '>' + e(name) + '</option>')
            .join('') +
          '</optgroup>',
      )
      .join('') +
    '</select></label><span data-place-rest>' +
    placeRest(p?.country, p) +
    '</span></div><p class="fineprint">' +
    e(t('Ostatní uvidí jen město a kraj, nikdy adresu. Čím přesněji, tím líp najdeš výměny osobně.', 'Others see only the city and region, never an address. The more precise, the easier it is to trade in person.')) +
    '</p>'
  );
}
function placeRest(country, p = {}) {
  if (!country || country.startsWith('C:')) return '';
  const list = AREAS[country];
  const i = state.lang === 'cs' ? 0 : 1;
  return (
    '<label class="field"><span class="field-label">' +
    t('Kraj / region', 'Region / state') +
    '</span>' +
    (list
      ? '<select class="input" name="area"><option value="">' +
        t('Neuvádět', 'Not shown') +
        '</option>' +
        Object.entries(list)
          .map(([code, n]) => '<option value="' + code + '"' + (p?.area === code ? ' selected' : '') + '>' + e(n[i]) + '</option>')
          .join('') +
        '</select>'
      : '<input class="input" name="area" maxlength="60" value="' + e(p?.area || '') + '" placeholder="' + e(t('např. Bavorsko', 'e.g. Ontario')) + '">') +
    '</label><label class="field"><span class="field-label">' +
    t('Město', 'City') +
    '</span><input class="input" name="city" maxlength="60" autocomplete="address-level2" value="' +
    e(p?.city || '') +
    '" placeholder="' +
    e(t('např. Brno', 'e.g. Toronto')) +
    '"></label>'
  );
}
function mountPlace(main) {
  // The chosen circle stays in view in the scrolling chip row on phones.
  const bar = main.querySelector('.v2-scopes'),
    on = bar?.querySelector('.is-active');
  if (bar && on) bar.scrollLeft = Math.max(0, on.offsetLeft - bar.offsetLeft - (bar.clientWidth - on.offsetWidth) / 2);
  const sel = main.querySelector('[data-place-country]');
  sel?.addEventListener('change', () => {
    const rest = main.querySelector('[data-place-rest]');
    if (rest) rest.innerHTML = placeRest(sel.value, {});
  });
}

async function settingsPanel() {
  const s = await api('v2/trade-settings');
  const regions = REGION();
  return (
    (!s.visible && s.member
      ? '<div class="notice">' +
        icon('eyeoff', 18) +
        '<span>' +
        e(t('Tvůj profil je soukromý. Ostatní nevidí tvoje nabídky, region ani vitrínu.', 'Your profile is private: others don’t see your offers, region or showcase.')) +
        '</span>' +
        anchor('profile', {}, t('Zveřejnit', 'Make public'), 'btn btn-sm btn-primary') +
        '</div>'
      : '') +
    '<section class="panel"><div class="panel-head"><h2>' +
    icon('map', 18) +
    t('Kde měníš', 'Where you trade') +
    '</h2>' +
    (state.user?.member ? anchor('collector', {}, t('Můj veřejný profil', 'My public profile'), 'btn btn-sm btn-ghost') : '') +
    '</div><form data-form="v2-trade-settings" class="v2-trade-settings">' +
    placeFields(s.place) +
    '<label class="choice"><input type="checkbox" name="meetup"' +
    (s.region ? (s.region.meetup ? ' checked' : '') : ' checked') +
    '><span>' +
    t('Předání osobně', 'Meet in person') +
    '</span></label><label class="choice"><input type="checkbox" name="post"' +
    (s.region ? (s.region.post ? ' checked' : '') : ' checked') +
    '><span>' +
    t('Poštou', 'By post') +
    '</span></label><p class="field-label v2-showcase-label">' +
    t('Vitrína: alba, která uvidí ostatní na tvém profilu (nejvýš 6)', 'Showcase: binders others see on your profile (up to 6)') +
    '</p><div class="v2-tags">' +
    s.albums
      .map((a) => '<label class="choice"><input type="checkbox" name="showcase" value="' + a.id + '"' + (a.shown ? ' checked' : '') + '><span>' + e(a.name) + ' · ' + f(a.items) + '</span></label>')
      .join('') +
    '</div><div class="v2-actions"><button class="btn btn-primary" type="submit"' +
    (s.member ? '' : ' disabled') +
    '>' +
    t('Uložit', 'Save') +
    '</button></div></form></section>'
  );
}

/* ---------- Composer ---------- */
let draft = null;
let found = [];
function syncDraft(form) {
  if (!draft || !form) return;
  for (const el of form.elements) {
    const [kind, printing] = (el.name || '').split('|');
    if (kind === 'want' && draft.want.has(printing)) draft.want.get(printing).qty = Number(el.value) || 0;
    if (kind === 'give' && draft.give.has(printing)) draft.give.get(printing).qty = Number(el.value) || 0;
    if (kind === 'cond' && draft.give.has(printing)) draft.give.get(printing).condition = el.value || null;
  }
  draft.cash = Math.round(Number(form.elements.cash?.value) || 0);
  draft.note = form.elements.note?.value || '';
  if (form.elements.protection?.value) draft.protection = form.elements.protection.value;
}
const qtyInput = (name, value, max) =>
  '<input class="input v2-qty" type="number" inputmode="numeric" min="0" max="' + max + '" step="1" name="' + e(name) + '" value="' + value + '" aria-label="' + e(t('Počet', 'Quantity')) + '">';
function summary() {
  const give = [...draft.give.values()].filter((i) => i.qty > 0),
    get = [...draft.want.values()].filter((i) => i.qty > 0);
  const b = balance({ give, get, cash: draft.cash, mine: 'a' });
  return (
    '<div class="v2-trade-sum"><div><small>' +
    t('Dáváš', 'You give') +
    (b.cashOut ? t(' (vč. doplatku)', ' (incl. top-up)') : '') +
    '</small><b>' +
    czk(b.out) +
    '</b></div><div><small>' +
    t('Dostáváš', 'You get') +
    (b.cashIn ? t(' (vč. doplatku)', ' (incl. top-up)') : '') +
    '</small><b>' +
    czk(b.in) +
    '</b></div><div><small>' +
    t('Bilance', 'Balance') +
    '</small><b class="v2-pl ' +
    (b.diff > 0 ? 'up' : b.diff < 0 ? 'down' : '') +
    '">' +
    (b.diff === 0 ? t('vyrovnáno', 'even') : czk(b.diff)) +
    '</b></div></div>' +
    (b.unbalanced ? '<p class="v2-alert">' + e(t('Dostáváš méně než 40 % hodnoty toho, co dáváš.', 'You get less than 40 % of the value you give.')) + '</p>' : '') +
    (b.unpriced ? '<p class="fineprint">' + e(t('{0} ks bez tržní ceny, hodnotu ověř sám.', '{0} pcs without a market price; check their value yourself.', [b.unpriced])) + '</p>' : '')
  );
}
function composer() {
  const d = draft;
  const p = d.partner;
  const wantRows = d.offers
    .map((o) => itemRow(o, (o.wanted ? '<span class="chip ok">' + t('hledáš', 'wanted') + '</span>' : '') + (d.want.get(o.printing)?.qty ? qtyInput('want|' + o.printing, d.want.get(o.printing).qty, o.qty) : action('v2-trade-add', icon('plus', 16) + '<span>' + t('Přidat', 'Add') + '</span>', 'btn btn-sm btn-soft', 'data-printing="' + e(o.printing) + '" data-from="offers"'))))
    .join('');
  const giveRows = [...d.give.values()]
    .map((g) =>
      itemRow(
        g,
        '<select class="input v2-cond" name="cond|' +
          e(g.printing) +
          '" aria-label="' +
          e(t('Stav', 'Condition')) +
          '"><option value="">' +
          t('stav', 'cond.') +
          '</option>' +
          CONDITIONS.map((c) => '<option' + (g.condition === c ? ' selected' : '') + '>' + c + '</option>').join('') +
          '</select>' +
          qtyInput('give|' + g.printing, g.qty, g.free),
      ),
    )
    .join('');
  const suggestions = d.theirWants.filter((w) => !d.give.has(w.printing));
  return (
    '<form data-form="v2-trade-send" class="v2-compose"><div class="v2-compose-grid"><section class="panel"><div class="panel-head"><h2>' +
    t('Dostaneš od @', 'You get from @') +
    e(p.handle) +
    '</h2></div>' +
    (wantRows ? '<div class="list">' + wantRows + '</div>' : '<p class="muted">' + e(t('Partner teď nic veřejně nenabízí. Můžeš nabídnout karty za doplatek.', 'The partner offers nothing publicly right now; you can offer cards for a top-up.')) + '</p>') +
    '</section><section class="panel"><div class="panel-head"><h2>' +
    t('Dáš', 'You give') +
    '</h2></div>' +
    (giveRows ? '<div class="list">' + giveRows + '</div>' : '<p class="muted">' + e(t('Přidej karty z vyhledávání níže.', 'Add cards from the search below.')) + '</p>') +
    (suggestions.length
      ? '<p class="field-label">' +
        t('@{0} hledá od tebe', '@{0} wants from you', [p.handle]) +
        '</p><div class="list">' +
        suggestions.map((w) => itemRow(w, action('v2-trade-add', icon('plus', 16) + '<span>' + t('Přidat', 'Add') + '</span>', 'btn btn-sm btn-soft', 'data-printing="' + e(w.printing) + '" data-from="wants"'))).join('') +
        '</div>'
      : '') +
    '</section></div><section class="panel v2-compose-sum"><div class="panel-head"><h2>' +
    t('Vyrovnání', 'Settlement') +
    '</h2></div><div class="v2-sum-live">' +
    summary() +
    '</div><div class="v2-pair"><label class="field"><span class="field-label">' +
    t('Doplatek v CZK', 'Top-up in CZK') +
    '</span><input class="input" type="number" step="1" name="cash" value="' +
    (d.cash || 0) +
    '"><small class="field-hint">' +
    e(t('kladné = doplácíš ty, záporné = doplácí partner; aplikace peníze nepřevádí, jen zapíše dohodu', 'positive = you pay, negative = the partner pays; the app moves no money, it only records the deal')) +
    '</small></label><label class="field"><span class="field-label">' +
    t('Zpráva pro partnera', 'Message to the partner') +
    '</span><textarea class="input" name="note" rows="3" maxlength="1000" placeholder="' +
    e(t('Např. předání v Brně, stav karet, fotky…', 'E.g. meeting place, card condition, photos…')) +
    '">' +
    e(d.note || '') +
    '</textarea></label></div>' +
    '<div class="v2-prot-pick"><span class="field-label">' +
    e((d.modes || []).includes('escrow_near') ? t('Ochrana obchodu / nekustodiální escrow', 'Trade protection / non-custodial escrow') : t('Ochrana obchodu', 'Trade protection')) +
    '</span><div class="v2-prot-options">' +
    [
      ['direct', t('Osobní předání / bez úschovy', 'In-person / direct'), t('Karty se převedou až po oboustranném potvrzení.', 'Cards move only once both sides confirm.')],
      ['tracked', t('Ochrana zásilky (kód PK-XXXX)', 'Shipping protection (PK-XXXX)'), t('Kód do videa balení, sledování dopravce, lhůty 5 + 17 dní a spor.', 'Packing code, carrier tracking, 5+17d deadlines & disputes.')],
      ['escrow_near', t('Nekustodiální escrow · NEAR USDC', 'Non-custodial escrow · NEAR USDC'), t('Smart kontrakt + platba kartou / výplata na IBAN (EU partner). Rarityfolio peníze nedrží. [Sandbox]', 'Smart contract + card on-ramp / IBAN off-ramp (EU partner). Zero custody. [Sandbox]')],
      ['escrow_card', t('Licencovaný fiat escrow (karta)', 'Licensed fiat escrow (card)'), t('Platba kartou CZK/EUR s ochranou kupujícího přes partnera (Trustap rail). Rarityfolio peníze nedrží. [Sandbox]', 'Card payment with buyer protection via licensed partner rail. Zero custody. [Sandbox]')],
    ]
      .filter(([val]) => !d.modes || d.modes.includes(val))
      .map(
        ([val, title, desc]) =>
          '<label class="v2-prot-opt"><input type="radio" name="protection" value="' +
          val +
          '"' +
          ((d.protection || 'tracked') === val ? ' checked' : '') +
          '><span><b>' +
          e(title) +
          '</b><small class="muted">' +
          e(desc) +
          '</small></span></label>',
      )
      .join('') +
    '</div></div><p class="form-error" role="alert"></p><div class="v2-actions">' +
    action('v2-trade-even', t('Vyrovnat doplatkem', 'Even out with a top-up'), 'btn btn-secondary') +
    '<button class="btn btn-primary" type="submit">' +
    icon('trade', 18) +
    '<span>' +
    (d.parent ? t('Poslat protinávrh', 'Send counter-offer') : t('Poslat návrh', 'Send proposal')) +
    '</span></button></div></section></form>'
  );
}
/** What a proposal still needs before it can go out, in words; '' when it is complete (the server checks the same). */
function missingPart(give, want, cash) {
  const p = '@' + draft.partner.handle;
  if (!give.length && !want.length) return t('Vyber aspoň jednu kartu: u karty, kterou chceš od {0}, klepni na Přidat.', 'Pick at least one card: tap Add next to the card you want from {0}.', [p]);
  if (!give.length && cash <= 0) return t('Za karty od {0} ještě nic nenabízíš. Přidej svou kartu, nebo vyplň doplatek (Vyrovnat doplatkem ho spočítá).', 'You offer nothing for the cards from {0} yet. Add a card of yours or fill in a top-up (Even out with a top-up works it out).', [p]);
  if (!want.length && cash >= 0) return t('Za svoje karty zatím nic nechceš. Vyber kartu od {0}, nebo napiš doplatek se znaménkem minus.', 'You ask for nothing for your cards yet. Pick a card from {0} or enter a top-up with a minus sign.', [p]);
  return '';
}
export async function composeView(q) {
  // A trade is always composed with someone: without a partner the list of trades opens instead.
  if (!q.partner && !q.parent) {
    location.replace(href('trade'));
    return '';
  }
  const key = (q.partner || '') + ':' + (q.parent || '') + ':' + (q.want || '');
  if (!draft || draft.key !== key) {
    const c = await api('v2/trade-compose?' + new URLSearchParams({ partner: q.partner || '', ...(q.parent ? { parent: q.parent } : {}) }));
    const offers = new Map(c.offers.map((o) => [o.printing, o]));
    draft = {
      key,
      partner: c.partner,
      parent: c.parent,
      offers: c.offers,
      theirWants: c.theirWants,
      give: new Map(c.mine.map((g) => [g.printing, { ...g, qty: Math.min(g.qty, g.free), condition: g.condition || null }])),
      want: new Map(c.offers.map((o) => [o.printing, { ...o, qty: c.prefill.want.find((w) => w.printing === o.printing)?.qty || 0 }])),
      cash: c.prefill.cash || 0,
      note: '',
      modes: c.protectionModes || null,
      protection: c.partner?.handle === 'demo-trader' && (c.protectionModes || []).includes('escrow_near') ? 'escrow_near' : 'tracked',
    };
    for (const w of c.prefill.want) if (!offers.has(w.printing)) draft.want.delete(w.printing);
    // A card clicked in the market comes in alone with one copy (audit M05): what the partner wants
    // from me stays a suggestion. A single offer needs no click at all.
    const clicked = draft.want.get(q.want) || (c.offers.length === 1 && !c.parent ? draft.want.get(c.offers[0].printing) : null);
    if (q.want && clicked) {
      for (const w of draft.want.values()) w.qty = 0;
      draft.give.clear();
    }
    if (clicked && !clicked.qty) clicked.qty = 1;
    found = [];
  }
  return (
    pageHead({
      back: ['v2-trades', {}, t('Výměny', 'Trades')],
      eyebrow: draft.parent ? t('Protinávrh k #', 'Counter-offer to #') + draft.parent : '',
      title: t('Výměna s @', 'Trade with @') + e(draft.partner.handle),
      sub: trustChips(draft.partner),
    }) +
    composer() +
    '<section class="panel"><div class="panel-head"><h2>' +
    icon('search', 18) +
    t('Přidat moje karty', 'Add my cards') +
    '</h2></div><form data-form="v2-trade-search" class="v2-copyline"><input class="input" name="q" type="search" minlength="2" placeholder="' +
    e(t('Jméno, číslo nebo kód edice', 'Name, number or set code')) +
    '"><button class="btn btn-secondary" type="submit">' +
    t('Hledat', 'Search') +
    '</button></form>' +
    (found.length
      ? '<div class="list">' +
        found
          .map((r) =>
            itemRow(
              r,
              draft.give.has(r.printing)
                ? '<span class="chip ok">' + t('přidáno', 'added') + '</span>'
                : '<small class="muted">' + t('volné ', 'free ') + r.free + '</small>' + action('v2-trade-add', icon('plus', 16) + '<span>' + t('Přidat', 'Add') + '</span>', 'btn btn-sm btn-soft', 'data-printing="' + e(r.printing) + '" data-from="found"'),
            ),
          )
          .join('') +
        '</div>'
      : '') +
    '</section>'
  );
}
export function mountTrades(name, main) {
  if (name === 'trade' || name === 'v2-trades') mountPlace(main);
  if (name === 'v2-shops') mountShops(main);
  if (name !== 'v2-trade-new') return;
  const form = main.querySelector('form[data-form="v2-trade-send"]');
  if (!form) return;
  form.addEventListener('input', () => {
    syncDraft(form);
    const live = form.querySelector('.v2-sum-live');
    if (live) live.innerHTML = summary();
  });
}

/* ---------- Trade detail ---------- */
function warningText(w) {
  return {
    unbalanced: t('Dostáváš jen {0} % hodnoty toho, co dáváš (pod 40 %). Ověř, že je to záměr.', 'You get only {0} % of the value you give (below 40 %). Make sure that is intended.', [Math.round((w.ratio || 0) * 100)]),
    unpriced: t('{0} ks nemá tržní cenu, hodnotu ověř sám.', '{0} pcs have no market price; check their value yourself.', [w.count]),
    new_trader: t('Partner zatím nemá žádnou dokončenou výměnu.', 'The partner has no completed trade yet.'),
    new_account: t('Účet partnera existuje teprve {0} dní.', 'The partner’s account is only {0} days old.', [w.days]),
    low_rating: t('Partner má nízké hodnocení ({0}/5).', 'The partner has a low rating ({0}/5).', [w.rating]),
    no_region: t('Partner neuvádí region. Domluvte si předání předem.', 'The partner shows no region; agree on the handover first.'),
    high_value: t('Výměna za {0}: předávej osobně na veřejném místě, nebo pojištěnou zásilkou s videem balení.', 'Trade worth {0}: meet in a public place or use insured shipping and film the packing.', [czk(w.value)]),
  }[w.code];
}
let nearWalletInfo = null;

function protectionPanel(d, near = null) {
  const p = d.protection;
  if (!p) return '';
  const modeMeta = {
    direct: [t('Osobní předání / přímá výměna', 'Direct / in-person'), t('Oboustranné potvrzení převzetí bez úschovy.', 'Mutual confirmation without escrow.')],
    tracked: [t('Ochrana zásilky (fáze E1)', 'Shipping protection (Phase E1)'), t('Unikátní kód balení, sledování dopravce, lhůty 5 + 17 dní a otevření sporu.', 'Unique packing code, carrier tracking, 5+17d deadlines & dispute lock.')],
    escrow_near: [
      t('NEAR Testnet Escrow (živý test)', 'NEAR Testnet Escrow (live test)'),
      t('Nekustodiální smart kontrakt na NEAR (passkey bez seed fráze). V ostrém provozu platba kartou → USDC → výplata na IBAN. Rarityfolio nikdy nedrží peníze.', 'Non-custodial NEAR smart contract (passkey, no seed). In production: card → USDC → IBAN payout. Rarityfolio never holds funds.'),
    ],
    escrow_card: [
      t('Licencovaný fiat escrow (karta CZK/EUR)', 'Licensed fiat escrow (CZK/EUR card)'),
      t('Platba kartou s ochranou kupujícího přes licencovaného escrow partnera (Trustap rail). Rarityfolio peníze nedrží.', 'Card payment with buyer protection via licensed escrow partner rail. Rarityfolio never holds funds.'),
    ],
  }[p.mode] || [p.mode, ''];

  const isEscrow = p.mode === 'escrow_near' || p.mode === 'escrow_card';
  const isNear = p.mode === 'escrow_near';
  const accepted = ['accepted', 'completed'].includes(d.state);
  const funded = ['funded', 'shipped', 'delivered', 'released'].includes(p.status);
  const shipped = ['shipped', 'delivered', 'released'].includes(p.status) || !!p.trackingNo;
  const released = d.state === 'completed' || p.status === 'released';
  const disputed = p.status === 'disputed';

  const stepCls = (done, active) => (done ? 'is-done' : active ? 'is-active' : '');
  const stepper =
    '<ol class="v2-stepper' +
    (disputed ? ' is-disputed' : '') +
    '">' +
    '<li class="' + stepCls(accepted, d.state === 'proposed') + '"><b>1</b><span>' + e(t('Přijato', 'Accepted')) + '</span></li>' +
    '<li class="' + stepCls(isEscrow ? funded : accepted, isEscrow && d.state === 'accepted' && !funded) + '"><b>2</b><span>' + e(isEscrow ? t('Escrow', 'Escrow') : t('Kód', 'Code')) + '</span></li>' +
    '<li class="' + stepCls(shipped, d.state === 'accepted' && (!isEscrow || funded) && !shipped) + '"><b>3</b><span>' + e(t('Odesláno', 'Shipped')) + '</span></li>' +
    '<li class="' + stepCls(released, d.state === 'accepted' && shipped && !disputed) + '"><b>4</b><span>' + e(disputed ? t('Spor', 'Dispute') : t('Kontrola', 'Inspect')) + '</span></li>' +
    '<li class="' + stepCls(released, false) + '"><b>5</b><span>' + e(t('Uvolněno', 'Released')) + '</span></li>' +
    '</ol>';

  const disputeReasonLabel = {
    not_received: t('Zásilka nedorazila', 'Parcel not received'),
    wrong_card: t('Přišla jiná karta', 'Wrong card received'),
    counterfeit: t('Podezření na padělek', 'Suspected counterfeit'),
    worse_condition: t('Horší stav než domluveno', 'Condition worse than agreed'),
    damaged: t('Poškozeno přepravou', 'Damaged in transit'),
    no_show: t('Partner nepřišel / nekomunikuje', 'Partner no-show / unresponsive'),
  };

  const demoBar =
    d.isDemoPartner && ['proposed', 'accepted'].includes(d.state)
      ? '<div class="v2-demo-bar">' +
        '<div><strong>' +
        e(t('Demo simulátor (@demo-trader)', 'Demo simulator (@demo-trader)')) +
        '</strong><small class="muted">' +
        e(t('Vyzkoušej si reakci druhé strany na 1 klik bez druhého účtu:', 'Trigger the partner’s next step in 1 click:')) +
        '</small></div><div class="v2-actions">' +
        (d.state === 'proposed'
          ? action('v2-trade-demo', t('1. @demo-trader přijme návrh', '1. @demo-trader accepts'), 'btn btn-sm btn-primary', 'data-id="' + d.id + '" data-step="accept"')
          : '') +
        (d.state === 'accepted' && p.status === 'awaiting_deposit'
          ? action('v2-trade-demo', t('2. @demo-trader zamkne escrow', '2. @demo-trader locks escrow'), 'btn btn-sm btn-primary', 'data-id="' + d.id + '" data-step="fund"')
          : '') +
        (d.state === 'accepted' && !p.trackingNo && !disputed
          ? action('v2-trade-demo', t('3. @demo-trader odešle Zásilkovnou', '3. @demo-trader ships via Packeta'), 'btn btn-sm btn-secondary', 'data-id="' + d.id + '" data-step="ship"')
          : '') +
        (d.state === 'accepted' && !d.doneThem && !disputed
          ? action('v2-trade-demo', t('4. @demo-trader potvrdí převzetí', '4. @demo-trader confirms handover'), 'btn btn-sm btn-secondary', 'data-id="' + d.id + '" data-step="done"')
          : '') +
        '</div></div>'
      : '';

  const nearCard = isNear
    ? '<div class="v2-near-card">' +
      '<div class="v2-near-head"><span class="v2-near-dot' +
      (near?.online ? ' is-on' : '') +
      '"></span><strong>' +
      e(near?.online ? t('NEAR Testnet online', 'NEAR Testnet online') + (near.latestBlock ? ' · blok #' + f(near.latestBlock) : '') : t('NEAR Testnet připraven', 'NEAR Testnet ready')) +
      '</strong><span class="chip">' +
      e(near?.contractId || 'escrow.pokelandia.testnet') +
      '</span></div>' +
      '<div class="v2-near-flow">' +
      '<span>1. ' + e(t('Karta / NEAR Testnet', 'Card / NEAR Testnet')) + '</span>' +
      '<span>→ 2. ' + e(t('Smart kontrakt (0 % úschovy)', 'Smart contract (zero custody)')) + '</span>' +
      '<span>→ 3. ' + e(t('Kód {0} & doručení', 'Code {0} & delivery', [p.tradeCode])) + '</span>' +
      '<span>→ 4. ' + e(t('Uvolnění na účet / IBAN', 'Release to wallet / IBAN')) + '</span>' +
      '</div>' +
      '<form class="v2-near-wallet" data-form="v2-near-lookup">' +
      '<input class="input" name="accountId" maxlength="64" placeholder="' +
      e(t('Volitelné: tvůj účet *.testnet (ověříme zůstatek živě)', 'Optional: your *.testnet account (live balance check)')) +
      '" value="' +
      e(nearWalletInfo?.accountId || '') +
      '"><button class="btn btn-sm btn-secondary" type="submit">' +
      e(t('Ověřit účet', 'Check account')) +
      '</button>' +
      '<a class="btn btn-sm btn-ghost" href="' +
      e(near?.walletUrl || 'https://testnet.mynearwallet.com') +
      '" target="_blank" rel="noopener noreferrer">MyNearWallet ↗</a>' +
      '<a class="btn btn-sm btn-ghost" href="' +
      e(near?.faucetUrl || 'https://near-faucet.io/') +
      '" target="_blank" rel="noopener noreferrer">' +
      e(t('Faucet zdarma ↗', 'Free faucet ↗')) +
      '</a></form>' +
      (nearWalletInfo
        ? '<p class="fineprint v2-near-res">' +
          (nearWalletInfo.exists
            ? '✓ <b>' +
              e(nearWalletInfo.accountId) +
              '</b> · ' +
              e(t('Zůstatek na NEAR Testnetu: ', 'NEAR Testnet balance: ')) +
              '<b>' +
              e(nearWalletInfo.nearBalance) +
              ' NEAR</b> · <a href="' +
              e(nearWalletInfo.explorerUrl) +
              '" target="_blank" rel="noopener noreferrer">NearBlocks ↗</a>'
            : e(t('Účet ', 'Account ')) +
              '<b>' +
              e(nearWalletInfo.accountId) +
              '</b> ' +
              e(t('zatím na Testnetu neexistuje — zdarma ho založíš v ', 'does not exist on Testnet yet — create one free in ')) +
              '<a href="' +
              e(nearWalletInfo.walletCreateUrl || 'https://testnet.mynearwallet.com/create') +
              '" target="_blank" rel="noopener noreferrer">MyNearWallet Testnet ↗</a>.') +
          '</p>'
        : '') +
      '</div>'
    : '';

  const escrowBlock = isEscrow
    ? '<div class="v2-prot-box">' +
      nearCard +
      '<div class="v2-tags">' +
      '<span class="chip accent">' + e(isNear ? 'NEAR Testnet · USDC / NEAR' : 'EU Fiat Escrow · Card') + '</span>' +
      (p.amountCzk ? '<span class="chip">' + czk(p.amountCzk) + (p.amountEur ? ' · ≈ ' + p.amountEur + ' ' + e(p.asset) : '') + '</span>' : '') +
      (p.onChainVerified
        ? '<span class="chip ok">' + e(t('Ověřeno on-chain', 'Verified on-chain')) + '</span>'
        : p.escrowRef
          ? '<span class="chip ok">Ref: ' + e(p.escrowRef) + '</span>'
          : '<span class="chip warn">' + e(t('Čeká na vklad do úschovy', 'Awaiting deposit')) + '</span>') +
      '</div>' +
      (p.nearExplorerUrl
        ? '<p style="margin-top:8px"><a class="btn btn-sm btn-secondary" href="' +
          e(p.nearExplorerUrl) +
          '" target="_blank" rel="noopener noreferrer">' +
          e(t('Zobrazit transakci v NearBlocks Testnet Exploreru ↗', 'View transaction on NearBlocks Testnet Explorer ↗')) +
          '</a></p>'
        : '') +
      (d.state === 'accepted' && p.status === 'awaiting_deposit'
        ? '<div class="v2-actions">' +
          action(
            'v2-trade-prot',
            icon('lock', 16) +
              '<span>' +
              e(isNear ? t('Zamknout v NEAR Testnet escrow (1 klik · test)', 'Lock in NEAR Testnet escrow (1-click test)') : t('Zaplatit do fiat escrow (Sandbox · karta)', 'Pay into fiat escrow (Sandbox · card)')) +
              '</span>',
            'btn btn-primary btn-sm',
            'data-id="' + d.id + '" data-act="fund"',
          ) +
          '</div>' +
          (isNear
            ? '<details class="v2-dispute-box"><summary>' +
              e(t('Mám vlastní NEAR Testnet transakci → ověřit živě on-chain', 'Have a real NEAR Testnet transaction? Verify on-chain')) +
              '</summary><form data-form="v2-near-verify"><input type="hidden" name="tradeId" value="' +
              d.id +
              '"><div class="v2-pair"><label class="field"><span class="field-label">' +
              e(t('Účet odesílatele (*.testnet)', 'Signer account (*.testnet)')) +
              '</span><input class="input" name="signerId" value="' +
              e(nearWalletInfo?.accountId || '') +
              '" placeholder="jmeno.testnet" required></label><label class="field"><span class="field-label">' +
              e(t('Transaction Hash (Base58)', 'Transaction Hash (Base58)')) +
              '</span><input class="input" name="txHash" placeholder="např. 8sQ9… (z MyNearWallet)" required></label></div><div class="v2-actions"><button class="btn btn-sm btn-primary" type="submit">' +
              e(t('Ověřit na NEAR Testnet RPC a zamknout', 'Verify via NEAR Testnet RPC & lock')) +
              '</button></div></form></details>'
            : '')
        : '') +
      '</div>'
    : '';

  const shipBlock = p.trackingNo
    ? '<div class="v2-prot-box">' +
      '<div class="v2-tags">' +
      '<span class="chip ok">' + e(p.carrierName || p.carrier || t('Odesláno', 'Shipped')) + '</span>' +
      '<span class="chip">' + e(p.trackingNo) + '</span>' +
      (p.inspectDeadline ? '<span class="chip">' + e(t('Kontrola do ', 'Inspect by ') + date(String(p.inspectDeadline).slice(0, 10))) + '</span>' : '') +
      '</div>' +
      (p.packingNote ? '<p class="fineprint">' + e(p.packingNote) + '</p>' : '') +
      (p.trackingUrl
        ? '<p><a class="btn btn-sm btn-secondary" href="' + e(p.trackingUrl) + '" target="_blank" rel="noopener noreferrer">' + e(t('Sledovat zásilku u dopravce ↗', 'Track parcel with carrier ↗')) + '</a></p>'
        : '') +
      '</div>'
    : d.state === 'accepted' && !disputed
      ? '<form class="v2-prot-form" data-form="v2-trade-ship"><input type="hidden" name="id" value="' +
        d.id +
        '"><p class="field-label">' +
        e(t('Zadat odeslání zásilky (natoč video balení s kódem {0})', 'Record shipment (film packing with code {0})', [p.tradeCode])) +
        '</p><div class="v2-pair"><label class="field"><span class="field-label">' +
        e(t('Dopravce', 'Carrier')) +
        '</span><select class="input" name="carrier">' +
        [
          ['zasilkovna', 'Zásilkovna (Packeta)'],
          ['balikovna', 'Balíkovna / Česká pošta'],
          ['ppl', 'PPL'],
          ['dpd', 'DPD'],
          ['dhl', 'DHL'],
          ['meetup', t('Osobní předání', 'In-person meetup')],
        ]
          .map(([k, l]) => '<option value="' + k + '">' + e(l) + '</option>')
          .join('') +
        '</select></label><label class="field"><span class="field-label">' +
        e(t('Podací / sledovací číslo', 'Tracking number')) +
        '</span><input class="input" name="tracking" maxlength="80" placeholder="' +
        e(t('Např. Z 1234 5678 90', 'E.g. Z 1234 5678 90')) +
        '" required></label></div><label class="field"><span class="field-label">' +
        e(t('Poznámka k balení / odkaz na fotku (nepovinné)', 'Packing note (optional)')) +
        '</span><input class="input" name="packingNote" maxlength="400" placeholder="' +
        e(t('Karta v toploaderu, video s kódem {0}', 'Card in toploader, video with code {0}', [p.tradeCode])) +
        '"></label><div class="v2-actions"><button class="btn btn-sm btn-secondary" type="submit">' +
        e(t('Zapsat odeslání', 'Save shipment')) +
        '</button></div></form>'
      : '';

  const disputeBlock = disputed
    ? '<div class="v2-alert v2-dispute-alert"><strong>' +
      e(t('Otevřený spor: ', 'Open dispute: ') + (disputeReasonLabel[p.disputeReason] || p.disputeReason || '')) +
      '</strong><p>' +
      e(p.disputeNote || '') +
      '</p><p class="fineprint">' +
      e(t('Dokončení obchodu a uvolnění úschovy je pozastaveno, dokud spor nevyřešíte.', 'Trade completion and escrow release are paused until the dispute is resolved.')) +
      '</p><div class="v2-actions">' +
      action('v2-trade-prot', t('Stáhnout spor a pokračovat', 'Withdraw dispute & resume'), 'btn btn-sm btn-secondary', 'data-id="' + d.id + '" data-act="close_dispute"') +
      '</div></div>'
    : d.state === 'accepted'
      ? '<details class="v2-dispute-box"><summary>' +
        e(t('Nahlásit problém / Otevřít spor', 'Report an issue / Open dispute')) +
        '</summary><form data-form="v2-trade-dispute"><input type="hidden" name="id" value="' +
        d.id +
        '"><label class="field"><span class="field-label">' +
        e(t('Důvod', 'Reason')) +
        '</span><select class="input" name="reason">' +
        Object.entries(disputeReasonLabel)
          .map(([k, l]) => '<option value="' + k + '">' + e(l) + '</option>')
          .join('') +
        '</select></label><label class="field"><span class="field-label">' +
        e(t('Popis problému (uveď kód {0})', 'Describe the issue (include code {0})', [p.tradeCode])) +
        '</span><textarea class="input" name="note" rows="2" maxlength="600" required></textarea></label><div class="v2-actions"><button class="btn btn-sm btn-secondary" type="submit">' +
        e(t('Otevřít spor a pozastavit', 'Open dispute & pause')) +
        '</button></div></form></details>'
      : '';

  return (
    '<section class="panel v2-prot-panel">' +
    '<div class="panel-head"><h2>' +
    icon('lock', 18) +
    e(modeMeta[0]) +
    '</h2><span class="v2-tags"><span class="chip accent">' +
    e(t('Kód balení: ', 'Code: ') + p.tradeCode) +
    '</span>' +
    (p.nonCustodial ? '<span class="chip ok">' + e(t('0 % úschovy u Rarityfolia', 'Non-custodial')) + '</span>' : '') +
    '</span></div>' +
    '<p class="fineprint">' +
    e(modeMeta[1]) +
    '</p>' +
    stepper +
    demoBar +
    escrowBlock +
    shipBlock +
    disputeBlock +
    '</section>'
  );
}

export async function tradeView(q) {
  const d = await api('v2/trade?id=' + encodeURIComponent(q.id || ''));
  const near = d.protection?.mode === 'escrow_near' ? await api('v2/near/status').catch(() => null) : null;
  const cash =
    d.cash === 0
      ? ''
      : (d.me === 'a') === d.cash > 0
        ? t('Doplácíš ', 'You pay ') + czk(Math.abs(d.cash))
        : t('Partner doplácí ', 'The partner pays ') + czk(Math.abs(d.cash));
  const side = (title, items, total) =>
    '<section class="panel"><div class="panel-head"><h2>' +
    title +
    '</h2><b>' +
    czk(total) +
    '</b></div>' +
    (items.length ? '<div class="list">' + items.map((i) => itemRow(i, '<b>' + i.qty + '×</b>')).join('') + '</div>' : '<p class="muted">' + t('Bez karet', 'No cards') + '</p>') +
    '</section>';
  const btn = {
    accept: action('v2-trade-act', icon('check', 18) + '<span>' + t('Přijmout', 'Accept') + '</span>', 'btn btn-primary', 'data-id="' + d.id + '" data-act="accept"'),
    decline: action('v2-trade-act', t('Odmítnout', 'Decline'), 'btn btn-secondary', 'data-id="' + d.id + '" data-act="decline"'),
    counter: anchor('v2-trade-new', { partner: d.partner.id, parent: d.id }, t('Protinávrh', 'Counter-offer'), 'btn btn-secondary'),
    cancel: action('v2-trade-act', t('Zrušit výměnu', 'Cancel trade'), 'btn btn-ghost', 'data-id="' + d.id + '" data-act="cancel"'),
    done: action('v2-trade-act', icon('check', 18) + '<span>' + t('Předáno a převzato', 'Handed over & received') + '</span>', 'btn btn-primary', 'data-id="' + d.id + '" data-act="done"'),
    undo: action('v2-trade-act', t('Vzít potvrzení zpět', 'Withdraw confirmation'), 'btn btn-ghost', 'data-id="' + d.id + '" data-act="undo"'),
  };
  const status = {
    proposed: d.me === 'b' ? t('@{0} ti navrhuje výměnu. Přijetím se karty obou stran rezervují.', '@{0} proposes a trade. Accepting reserves both sides’ cards.', [d.partner.handle]) : t('Čeká se na odpověď @{0}.', 'Waiting for @{0}.', [d.partner.handle]),
    accepted: t('Karty jsou rezervované. Až si je předáte a zkontrolujete, potvrďte to oba – teprve pak se přesunou mezi sbírkami.', 'Cards are reserved. Once you have exchanged and checked them, both confirm; only then do they move between collections.'),
    completed: t('Výměna je dokončená a karty jsou převedené.', 'The trade is complete and the cards have moved.'),
    declined: t('Návrh byl odmítnut.', 'The proposal was declined.'),
    cancelled: t('Výměna byla zrušena, nic se nepřesunulo.', 'The trade was cancelled; nothing moved.'),
    countered: t('Nahrazeno protinávrhem.', 'Replaced by a counter-offer.'),
  }[d.state];
  return (
    pageHead({
      back: ['v2-trades', {}, t('Výměny', 'Trades')],
      eyebrow: '#' + d.id + ' · ' + date(String(d.created).slice(0, 10)),
      title: t('Výměna s @', 'Trade with @') + e(d.partner.handle),
      sub: stateChip(d.state) + ' ' + trustChips(d.partner),
      actions:
        writeButton(d.partner.handle, '', 'btn btn-secondary') +
        anchor('collector', { handle: d.partner.handle }, t('Profil', 'Profile'), 'btn btn-secondary') +
        safetyMenu({ user: d.partner.id, handle: d.partner.handle, kind: 'trade', ref: d.id }),
    }) +
    (['proposed', 'accepted'].includes(d.state) ? await pushOffer() : '') +
    '<section class="panel v2-trade-status"><p>' +
    e(status) +
    '</p>' +
    (d.state === 'accepted'
      ? '<div class="v2-tags"><span class="chip ' + (d.doneMe ? 'ok' : '') + '">' + t('Ty: ', 'You: ') + (d.doneMe ? t('potvrzeno', 'confirmed') : t('čeká', 'pending')) + '</span><span class="chip ' + (d.doneThem ? 'ok' : '') + '">@' + e(d.partner.handle) + ': ' + (d.doneThem ? t('potvrzeno', 'confirmed') : t('čeká', 'pending')) + '</span></div>'
      : '') +
    (d.note ? '<blockquote class="v2-note-quote">' + e(d.note) + '</blockquote>' : '') +
    (d.parent ? '<p class="fineprint">' + anchor('v2-trade', { id: d.parent }, t('Původní návrh #', 'Original proposal #') + d.parent) + '</p>' : '') +
    (d.child ? '<p class="fineprint">' + anchor('v2-trade', { id: d.child }, t('Protinávrh #', 'Counter-offer #') + d.child) + '</p>' : '') +
    (d.actions.filter((a) => btn[a]).length ? '<div class="v2-actions">' + d.actions.map((a) => btn[a] || '').join('') + '</div>' : '') +
    '</section>' +
    protectionPanel(d, near) +
    (d.warnings.length
      ? '<section class="panel v2-trust"><div class="panel-head"><h2>' +
        icon('info', 18) +
        t('Na co si dát pozor', 'Things to check') +
        '</h2>' +
        anchor('v2-fakes', {}, t('Průvodce bezpečnou výměnou', 'Safe trading guide'), 'btn btn-sm btn-ghost') +
        '</div><ul class="v2-warn">' +
        d.warnings.map((w) => '<li>' + e(warningText(w)) + '</li>').join('') +
        '</ul></section>'
      : '') +
    '<div class="v2-compose-grid">' +
    side(t('Dáváš', 'You give'), d.give, d.balance.give) +
    side(t('Dostáváš', 'You get'), d.get, d.balance.get) +
    '</div><section class="panel"><div class="v2-trade-sum"><div><small>' +
    t('Dáváš celkem', 'You give in total') +
    '</small><b>' +
    czk(d.balance.out) +
    '</b></div><div><small>' +
    t('Dostáváš celkem', 'You get in total') +
    '</small><b>' +
    czk(d.balance.in) +
    '</b></div><div><small>' +
    t('Bilance', 'Balance') +
    '</small><b class="v2-pl ' +
    (d.balance.diff > 0 ? 'up' : d.balance.diff < 0 ? 'down' : '') +
    '">' +
    czk(d.balance.diff) +
    '</b></div></div>' +
    (cash ? '<p>' + icon('tag', 16) + ' ' + e(cash) + ' <small class="muted">' + e(t('(dohoda, aplikace peníze nepřevádí)', '(agreement; the app moves no money)')) + '</small></p>' : '') +
    '<p class="fineprint">' +
    e(t('Hodnoty jsou tržní reference v CZK ke dni návrhu.', 'Values are CZK market references as of the proposal.')) +
    '</p></section>' +
    (d.actions.includes('review')
      ? '<section class="panel"><div class="panel-head"><h2>' +
        icon('star', 18) +
        t('Ohodnoť @', 'Review @') +
        e(d.partner.handle) +
        '</h2></div><form data-form="v2-trade-review"><input type="hidden" name="id" value="' +
        d.id +
        '"><div class="v2-tags v2-stars">' +
        [5, 4, 3, 2, 1].map((n) => '<label class="choice"><input type="radio" name="rating" value="' + n + '"' + (n === 5 ? ' checked' : '') + ' required><span>' + '★'.repeat(n) + '</span></label>').join('') +
        '</div><label class="field"><span class="field-label">' +
        t('Komentář (nepovinné)', 'Comment (optional)') +
        '</span><textarea class="input" name="comment" rows="2" maxlength="300"></textarea></label><div class="v2-actions"><button class="btn btn-primary" type="submit">' +
        t('Odeslat hodnocení', 'Send review') +
        '</button></div></form></section>'
      : '') +
    (d.reviews.length
      ? '<section class="panel"><div class="panel-head"><h2>' +
        t('Hodnocení', 'Reviews') +
        '</h2></div><div class="list">' +
        d.reviews.map((r) => '<div class="row"><span class="row-main"><span class="row-title">' + '★'.repeat(r.rating) + ' · ' + (r.mine ? t('tvoje', 'yours') : '@' + e(d.partner.handle)) + '</span><span class="row-sub">' + e(r.comment || '') + '</span></span></div>').join('') +
        '</div></section>'
      : '')
  );
}

/* The public trader page is the collector profile in v2-profile.js (#collector, #v2-trader). */

/* ---------- Counterfeits & safe trading ---------- */
export function fakesView() {
  const block = (ic, title, items) =>
    '<section class="panel"><div class="panel-head"><h2>' + icon(ic, 18) + e(title) + '</h2></div><ol class="v2-steps">' + items.map((x) => '<li>' + e(x) + '</li>').join('') + '</ol></section>';
  return (
    pageHead({
      back: ['v2-trades', {}, t('Výměny', 'Trades')],
      title: t('Padělky a bezpečná výměna', 'Fakes and safe trading'),
      hint: ['fakes', t('Krátký kontrolní seznam před každou výměnou nebo nákupem.', 'A short checklist before every trade or purchase.')],
    }) +
    block('eye', t('Jak poznat padělek', 'Spotting a fake'), [
      t('Porovnej kartu s fotkou v katalogu: barvu a odstín zadní strany, ostrost tisku, rozložení textu.', 'Compare the card with the catalogue photo: back colour and shade, print sharpness, text layout.'),
      t('Hledej překlepy, jiné písmo, posunuté symboly energií, chybějící © a číslo karty.', 'Look for typos, a different font, shifted energy symbols, a missing © line or card number.'),
      t('Hologram má u originálu hloubku a vzor typický pro edici. Padělky bývají ploché, přehnaně lesklé nebo duhové po celé ploše.', 'Genuine holo has depth and the set’s pattern. Fakes are often flat, overly glossy or rainbow all over.'),
      t('Posviť na kartu zezadu baterkou: originál propustí jen málo světla díky tmavé vnitřní vrstvě, padělky často prosvítají.', 'Shine a torch through the card: genuine cards let little light through thanks to a dark core layer; fakes often glow.'),
      t('Okraj a tuhost: originál má čistý řez a typickou pružnost. Padělky bývají tenčí, kluzké nebo naopak plastové.', 'Edges and stiffness: genuine cards have a clean cut and typical flex. Fakes are often thinner, slick or plasticky.'),
      t('Slaby: ověř číslo certifikátu přímo u společnosti (u PSA v Gradingu) a zkontroluj štítek a pouzdro. Padělané slaby existují.', 'Slabs: verify the certificate number with the company (PSA in Grading) and check the label and case. Fake slabs exist.'),
      t('Cena výrazně pod trhem je varování. Pokud dostáváš méně než 40 % hodnoty, aplikace tě upozorní.', 'A price far below market is a warning sign. The app warns you when you get less than 40 % of the value.'),
    ]) +
    block('trade', t('Bezpečná výměna', 'Safe trading'), [
      t('Osobně se potkejte na veřejném místě, ideálně v obchodě s kartami nebo v nákupním centru přes den.', 'Meet in a public place, ideally a card shop or shopping centre in daylight.'),
      t('Před odesláním si vyměňte fotky karet s lístkem s datem a přezdívkou.', 'Before posting, swap photos of the cards with a note showing the date and username.'),
      t('Posílej doporučeně a pojištěně, natoč balení i rozbalení zásilky.', 'Send registered and insured, and film both packing and unpacking.'),
      t('U doplatků používej platbu s ochranou kupujícího. Aplikace peníze nepřevádí, jen zapíše dohodu.', 'Use a payment method with buyer protection for top-ups. The app moves no money; it only records the deal.'),
      t('V aplikaci potvrď předání až po kontrole karet. Dokud nepotvrdíte oba, nic se nepřesune a výměnu jde zrušit.', 'Confirm the handover only after checking the cards. Until both confirm, nothing moves and the trade can be cancelled.'),
      t('Po výměně ohodnoť partnera, pomůžeš tím ostatním.', 'Review your partner afterwards to help others.'),
    ]) +
    '<p class="fineprint v2-note">' +
    e(t('Rady jsou obecné a nenahrazují ověření u odborníka nebo gradingové společnosti.', 'General advice only; it does not replace checking with an expert or a grading company.')) +
    '</p>'
  );
}

/* ---------- Actions and forms ---------- */
export const tradeActions = {
  'v2-shop-clear': (btn) => {
    close();
    go('v2-shops', { q: btn.dataset.q || undefined });
  },
  'v2-shop-filters': () => {
    const tpl = document.querySelector('#v2-shop-filters');
    if (tpl) modal(tpl.innerHTML, { title: t('Filtry', 'Filters') });
  },
  'v2-trade-act': async (btn, app) => {
    const act = btn.dataset.act;
    const confirmText = {
      accept: t('Přijmout výměnu? Karty obou stran se rezervují.', 'Accept the trade? Both sides’ cards get reserved.'),
      done: t('Potvrdit, že jste si karty předali a zkontrolovali? Až potvrdí i partner, karty se přesunou.', 'Confirm you exchanged and checked the cards? Once the partner confirms too, the cards move.'),
      cancel: t('Zrušit výměnu? Rezervace se uvolní.', 'Cancel the trade? Reservations are released.'),
      decline: t('Odmítnout návrh?', 'Decline the proposal?'),
    }[act];
    if (confirmText && !(await app.ask(confirmText, t('Potvrdit', 'Confirm'), act === 'cancel' || act === 'decline'))) return;
    try {
      const d = await api('v2/trade-action', { id: Number(btn.dataset.id), action: act });
      window.dispatchEvent(new Event('rf-counts'));
      toast(d.state === 'completed' ? t('Výměna dokončena, karty jsou ve sbírkách', 'Trade complete; the cards are in the collections') : t('Uloženo', 'Saved'));
    } catch (err) {
      toast(say(err));
    }
    await app.render(true);
  },
  'v2-trade-add': (btn, app) => {
    const form = document.querySelector('form[data-form="v2-trade-send"]');
    syncDraft(form);
    if (btn.dataset.from === 'offers') {
      const w = draft.want.get(btn.dataset.printing);
      if (w) w.qty = 1;
      return app.render(true);
    }
    const src = (btn.dataset.from === 'wants' ? draft.theirWants : found).find((x) => x.printing === btn.dataset.printing);
    if (src && !draft.give.has(src.printing)) draft.give.set(src.printing, { ...src, qty: 1, condition: null });
    app.render(true);
  },
  'v2-trade-even': () => {
    const form = document.querySelector('form[data-form="v2-trade-send"]');
    syncDraft(form);
    const give = [...draft.give.values()].filter((i) => i.qty > 0),
      get = [...draft.want.values()].filter((i) => i.qty > 0);
    draft.cash = balance({ give, get, mine: 'a' }).even;
    form.elements.cash.value = draft.cash;
    form.querySelector('.v2-sum-live').innerHTML = summary();
  },
  'v2-trade-prot': async (btn, app) => {
    try {
      await api('v2/trade-protection', { id: Number(btn.dataset.id), action: btn.dataset.act });
      toast(
        btn.dataset.act === 'fund'
          ? t('Úschova zamčena (sandbox)', 'Escrow funded (sandbox)')
          : btn.dataset.act === 'close_dispute'
            ? t('Spor stažen, můžeš pokračovat', 'Dispute withdrawn; you can continue')
            : t('Uloženo', 'Saved'),
      );
    } catch (err) {
      toast(say(err));
    }
    await app.render(true);
  },
  'v2-trade-demo': async (btn, app) => {
    try {
      const d = await api('v2/trade-demo-step', { id: Number(btn.dataset.id), step: btn.dataset.step });
      toast(
        d.state === 'completed'
          ? t('@demo-trader potvrdil převzetí · výměna dokončena!', '@demo-trader confirmed · trade complete!')
          : t('@demo-trader provedl krok: {0}', '@demo-trader completed step: {0}', [btn.dataset.step]),
      );
    } catch (err) {
      toast(say(err));
    }
    await app.render(true);
  },
};
export const tradeForms = {
  'v2-trade-search': async (b, _form, app) => {
    const form = document.querySelector('form[data-form="v2-trade-send"]');
    syncDraft(form);
    found = await api('v2/trade-mine?q=' + encodeURIComponent(b.q || ''));
    if (!found.length) toast(t('Nic volného k výměně nenalezeno', 'No free cards found'));
    await app.render(true);
  },
  'v2-trade-send': async (_b, form) => {
    syncDraft(form);
    const give = [...draft.give.values()].filter((i) => i.qty > 0).map((i) => ({ printing: i.printing, qty: i.qty, condition: i.condition || undefined }));
    const want = [...draft.want.values()].filter((i) => i.qty > 0).map((i) => ({ printing: i.printing, qty: i.qty }));
    const out = form.querySelector('.form-error');
    const missing = missingPart(give, want, draft.cash);
    out.textContent = missing;
    if (missing) return out.scrollIntoView({ block: 'center' });
    try {
      const r = await api('v2/trade', {
        partner: draft.partner.id,
        parent: draft.parent || undefined,
        give,
        want,
        cash: draft.cash,
        note: draft.note,
        protection: draft.protection || 'tracked',
      });
      draft = null;
      found = [];
      toast(t('Návrh odeslán', 'Proposal sent'));
      go('v2-trade', { id: r.id });
    } catch (err) {
      out.textContent = say(err);
      out.scrollIntoView({ block: 'center' });
    }
  },
  'v2-trade-ship': async (b, _form, app) => {
    try {
      await api('v2/trade-protection', {
        id: Number(b.id),
        action: 'ship',
        carrier: b.carrier || 'zasilkovna',
        tracking: b.tracking || '',
        packingNote: b.packingNote || '',
      });
      toast(t('Odeslání zásilky uloženo', 'Shipment saved'));
    } catch (err) {
      toast(say(err));
    }
    await app.render(true);
  },
  'v2-trade-dispute': async (b, _form, app) => {
    try {
      await api('v2/trade-protection', {
        id: Number(b.id),
        action: 'dispute',
        reason: b.reason || 'not_received',
        note: b.note || '',
      });
      toast(t('Spor otevřen, uvolnění pozastaveno', 'Dispute opened; release paused'));
    } catch (err) {
      toast(say(err));
    }
    await app.render(true);
  },
  'v2-trade-review': async (b, _form, app) => {
    try {
      await api('v2/trade-review', { id: Number(b.id), rating: Number(b.rating), comment: b.comment || '' });
      toast(t('Díky za hodnocení', 'Thanks for the review'));
    } catch (err) {
      toast(say(err));
    }
    await app.render(true);
  },
  'v2-near-lookup': async (b, _form, app) => {
    try {
      nearWalletInfo = await api('v2/near/account?id=' + encodeURIComponent(String(b.accountId || '').trim()));
      toast(
        nearWalletInfo.exists
          ? t('NEAR Testnet: {0} ({1} NEAR)', 'NEAR Testnet: {0} ({1} NEAR)', [nearWalletInfo.accountId, nearWalletInfo.nearBalance])
          : t('Účet na Testnetu zatím neexistuje', 'Account does not exist on Testnet yet'),
      );
    } catch (err) {
      toast(say(err));
    }
    await app.render(true);
  },
  'v2-near-verify': async (b, _form, app) => {
    try {
      await api('v2/near/verify-tx', {
        tradeId: Number(b.tradeId),
        signerId: String(b.signerId || '').trim(),
        txHash: String(b.txHash || '').trim(),
      });
      toast(t('Transakce ověřena na NEAR Testnetu · úschova zamčena!', 'Transaction verified on NEAR Testnet · escrow funded!'));
    } catch (err) {
      toast(say(err));
    }
    await app.render(true);
  },
  'v2-offer-search': async (_b, form) => {
    const fd = new FormData(form);
    go('trade', { scope: fd.get('scope') || undefined, q: String(fd.get('q') || '').trim() || undefined, pack: fd.get('pack') || undefined });
  },
  'v2-shop-search': async (_b, form) => {
    const fd = new FormData(form);
    const ch = String(fd.get('channel') || 'all');
    const srt = String(fd.get('sort') || 'deal');
    close();
    go('v2-shops', {
      q: String(fd.get('q') || '').trim() || undefined,
      cont: fd.get('cont') || undefined,
      channel: ch !== 'all' ? ch : undefined,
      sort: srt !== 'deal' ? srt : undefined,
      cond: fd.get('cond') || undefined,
      maxCzk: String(fd.get('maxCzk') || '').trim() || undefined,
      pack: fd.get('pack') || undefined,
    });
  },
  'v2-trade-settings': async (_b, form, app) => {
    const fd = new FormData(form);
    try {
      const where = String(fd.get('country') || '');
      const place = !where ? null : where.startsWith('C:') ? { continent: where.slice(2) } : { country: where, area: String(fd.get('area') || ''), city: String(fd.get('city') || '') };
      await api('v2/trade-settings', { place, meetup: fd.has('meetup'), post: fd.has('post'), showcase: fd.getAll('showcase').map(Number) });
      placeCache = null;
      toast(t('Uloženo', 'Saved'));
    } catch (err) {
      toast(say(err));
    }
    await app.render(true);
  },
};
