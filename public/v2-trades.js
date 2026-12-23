// P8 · many-for-many trades: proposals, two-way matching, the trade composer, handover
// confirmation by both sides, reviews, trading region, binder showcase and a counterfeit guide.
import { state, t, e, f, icon, api, action, anchor, href, pageHead, empty, segmented, toast, money, photo, date, modal, close, tr, csOrEn, countryLabel, approx, pager, spaceLink, plural } from './ui.js';
import { balance } from './v2-trade-math.js';
import { tradePanels } from './features.js';
import { COUNTRIES, CONTINENTS, AREAS, cleanWhere, inWhere, placesOf, flagOf, levelName, placeLabel } from './v2-geo.js';
import { pickSheet } from './picker.js';
// Report / block (App Store 1.2): the ⋯ menu; v2.js wires the re-exported actions with this module.
import { safetyMenu, safetyError } from './v2-safety.js';
export { safetyActions, safetyForms } from './v2-safety.js';
import { writeButton } from './messages.js';
import { pushOffer } from './v2-calendar.js';
import { askText, noPrice, sealedMark, offerNewButton, mySealed, mySealedPanel } from './offers.js';
export { offerActions, offerForms } from './offers.js';
export { pushActions } from './v2-calendar.js';

const czk = (n) => (n == null ? '—' : money(n, 'CZK', 1000));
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
  accepted: ['warn', t('Předání', 'Handover')],
  completed: ['ok', t('Dokončeno', 'Completed')],
  declined: ['', t('Odmítnuto', 'Declined')],
  cancelled: ['', t('Zrušeno', 'Cancelled')],
  countered: ['', t('Protinávrh', 'Countered')],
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
/** One quiet line about the partner: rating, trades, place and how they hand cards over. */
function trustLine(p) {
  if (!p) return '';
  const facts = [
    p.reviews ? '<b>★ ' + f(p.rating) + '</b> (' + f(p.reviews) + ')' : '',
    p.trades ? f(p.trades) + ' ' + plural(p.trades, ['výměna', 'výměny', 'výměn'], ['trade', 'trades']) : t('zatím bez výměn', 'no trades yet'),
    e(placeShort(p)),
    p.meetup && p.post ? t('osobně i poštou', 'in person or by post') : p.meetup ? t('osobně', 'in person') : p.post ? t('poštou', 'by post') : '',
  ];
  return '<span class="v2-facts">' + facts.filter(Boolean).join(' · ') + '</span>';
}
const variant = (i) => [i.variant, i.edition].filter(Boolean).join(' · ');
const cardLabel = (o) => o.name + ' (' + [o.code, o.number && '#' + o.number].filter(Boolean).join(' ') + ')';
const itemRow = (i, end = '') =>
  '<div class="row v2-trade-item"><span class="row-thumb">' +
  photo(i) +
  '</span><span class="row-main"><span class="row-title" title="' +
  e(i.name || '') +
  '">' +
  (i.card_id ? anchor('card', { id: i.card_id }, e(i.name)) : e(i.name || i.printing)) +
  '</span><span class="row-sub">' +
  // The price comes before the variant: a long variant name may end with dots, a price must not.
  [
    e([i.code, i.number].filter(Boolean).join(' ')),
    i.ask_amount != null ? '<b>' + t('cena ', 'price ') + e(askText(i)) + '</b>' : '',
    i.value != null ? (i.ask_amount != null ? t('trh ', 'market ') : '') + czk(i.value) : t('bez ceny', 'no price'),
    e(variant(i)),
    e(i.condition || ''),
  ]
    .filter(Boolean)
    .join(' · ') +
  '</span></span><span class="row-end">' +
  end +
  '</span></div>';
function memberGate(next) {
  if (state.user?.member) return '';
  return (
    '<div class="notice">' +
    icon('lock', 18) +
    '<span>' +
    e(t('Výměny jsou pro registrované sběratele. Účet založíš zdarma, sbírka zůstane.', 'Trading is for registered collectors. Sign up for free; your collection stays.')) +
    '</span>' +
    anchor('register', { next }, t('Založit účet', 'Sign up'), 'btn btn-sm btn-primary') +
    '</div>'
  );
}

/* ---------- Market: Nabídky and Výměny ---------- */
// Market has four tabs in the section bar (app.js navSections): Nabídky (#trade), Výměny
// (#v2-trades), Hlídám (#wishlist) and Obchody (#v2-shops). Everything a tab needs above its list
// sits in one low bar: its segment, the search, the place, filters and the counterfeit guide.
const OFFER_TABS = ['offers', 'mine', 'people', 'settings'];
const TRADE_TABS = ['proposals', 'matches'];
/** The bar of a Market tab: one row on a computer, two on a phone (v2.css .v2-mkt-bar). */
const marketBar = ({ seg = '', search = '', place = '', filter = '', offer = '' } = {}) =>
  '<header class="v2-mkt-bar"><h1>Market</h1>' +
  seg +
  search +
  place +
  offer +
  filter +
  anchor('v2-fakes', {}, icon('shield', 18), 'icon-btn outlined v2-mkt-safe', 'aria-label="' + e(t('Padělky a bezpečí', 'Fakes & safety')) + '" title="' + e(t('Padělky a bezpečí', 'Fakes & safety')) + '"') +
  '</header>';
const privateNote = () =>
  state.user?.member && !state.user.visible
    ? '<div class="notice">' + icon('eyeoff', 18) + '<span>' + t('Tvůj profil je soukromý – ostatní tvoje nabídky nevidí.', 'Your profile is private – others cannot see your listings.') + '</span>' + anchor('profile', {}, t('Zveřejnit', 'Make public'), 'btn btn-sm btn-secondary') + '</div>'
    : '';
/** #trade (Nabídky: everyone's offers or mine) and #v2-trades (Výměny: proposals or matches). */
export async function tradesView(q, name = 'trade') {
  // Old addresses: trade?tab=proposals|matches now live under Výměny.
  if (name === 'trade' && TRADE_TABS.includes(q.tab)) return (location.replace(href('v2-trades', q)), '');
  if (name === 'v2-trades' && !TRADE_TABS.includes(q.tab) && q.tab) return (location.replace(href('trade', q)), '');
  if (name === 'v2-trades') {
    const tab = q.tab === 'matches' ? 'matches' : 'proposals';
    const seg = segmented(
      [
        ['v2-trades', {}, t('Návrhy', 'Proposals'), tab === 'proposals'],
        ['v2-trades', { tab: 'matches' }, t('Párování', 'Matches'), tab === 'matches'],
      ],
      t('Výměny', 'Trades'),
    );
    let body = '',
      place = '';
    if (!state.user?.member) body = '';
    else if (tab === 'matches') {
      const [list, me] = await Promise.all([api('v2/trade-matches'), myPlace()]);
      const where = cleanWhere(q.where);
      place = placeButton({ route: 'v2-trades', q: { tab: 'matches' }, where, me, places: placesOf(list.map((m) => ({ place: m.partner?.place, n: 1 }))) });
      body = matchesPanel(list.filter((m) => inWhere(where, m.partner?.place)));
    } else {
      const v1 = await tradePanels();
      body =
        proposalsPanel(await api('v2/trades')) +
        (v1.legacy
          ? '<section class="panel"><div class="panel-head"><h2>' + icon('trade', 18) + t('Starší návrhy 1 za 1', 'Earlier one-for-one proposals') + '</h2></div>' + v1.legacy + '</section>'
          : '');
    }
    return marketBar({ seg, place }) + memberGate(tab) + privateNote() + (await pushOffer()) + body;
  }
  const tab = OFFER_TABS.includes(q.tab) ? q.tab : 'offers';
  if (tab === 'settings') return marketBar() + privateNote() + (await settingsPanel());
  // Start the feed and personal counts together. Guests need only the feed.
  const [v1, sealed, feed] = await Promise.all([
    tab === 'mine' || state.user?.member ? tradePanels().catch(err => {
      if (tab === 'mine') throw err;
      return { mine: [] };
    }) : { mine: [] },
    state.user?.member ? mySealed().catch(err => {
      if (tab === 'mine') throw err;
      return [];
    }) : [],
    tab === 'offers' ? offersPanel(q) : null,
  ]);
  const seg = segmented(
    [
      ['trade', {}, t('Všechny', 'All'), tab === 'offers'],
      ['trade', { tab: 'mine' }, t('Moje', 'Mine'), tab === 'mine', v1.mine.length + sealed.length || undefined],
    ],
    t('Nabídky', 'Offers'),
  );
  // Browsing offers needs no account: the sign-up note belongs to own listings and collectors.
  if (tab === 'offers') {
    const { bar, body } = feed;
    return marketBar({ seg, offer: offerNewButton(), ...bar }) + privateNote() + body;
  }
  return marketBar({ seg, offer: offerNewButton() }) + privateNote() + memberGate('mine') + '<section class="panel">' + v1.body[tab] + '</section>' + (tab === 'mine' ? mySealedPanel(sealed) : '');
}
function proposalsPanel(list) {
  const row = (x) =>
    '<a class="row" href="' +
    e(href('v2-trade', { id: x.id })) +
    '" title="' +
    e('#' + x.id + ' · ' + date(String(x.updated).slice(0, 10)) + ' · ' + t('dáváš ', 'you give ') + czk(x.giveValue) + ' · ' + t('dostáváš ', 'you get ') + czk(x.getValue)) +
    '"><span class="row-main"><span class="row-title">@' +
    e(x.partner || '?') +
    '</span><span class="row-sub">' +
    e(
      t('dáváš ', 'you give ') +
        x.give +
        ' · ' +
        t('dostáváš ', 'you get ') +
        x.get +
        (x.cash ? ' · ' + t('doplatek ', 'top-up ') + czk(Math.abs(x.cash)) : ''),
    ) +
    '</span></span><span class="row-end">' +
    // One chip: whose turn it is matters more than the state.
    (x.waiting ? '<span class="chip is-turn">' + t('Na tobě', 'Your turn') + '</span>' : stateChip(x.state)) +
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
      .map((i) => '<span class="v2-mini" title="' + e(i.name + ' ' + (i.code || '') + ' ' + (i.number || '')) + '">' + photo(i) + '</span>')
      .join('') + (items.length > 6 ? '<span class="v2-more">+' + (items.length - 6) + '</span>' : '');
  return list
    .map(
      (m) =>
        '<section class="panel v2-match">' +
        sellerHead(m.partner, {
          actions: writeButton(m.partner.handle, '', 'btn btn-sm btn-secondary v2-write') + tradeButton({ partner: m.partner.id }),
        }) +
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
/** The name of a place filter: '' is the whole world, 'C:EU' a continent, 'CZ' a country. */
const whereName = (w) => (!w ? t('Celý svět', 'Whole world') : w.startsWith('C:') ? t(...CONTINENTS[w.slice(2)]) : countryLabel(w, COUNTRIES[w][csOrEn()]));
const lead = (html) => '<span class="v2-lead" aria-hidden="true">' + html + '</span>';
const whereLead = (w) => lead(w && !w.startsWith('C:') ? flagOf(w) : icon(w ? 'map' : 'globe', 18));
// What the sheets of the open Market page offer (openPlaces, 'v2-offer-kind').
let menu = null;
/** The place as one button. The page always starts with the whole world, never with a saved choice. */
function placeButton(m) {
  menu = m;
  const name = whereName(m.where);
  return action('v2-where', whereLead(m.where) + '<span>' + e(name) + '</span>' + icon('down', 16), 'btn btn-sm btn-secondary v2-mkt-where' + (m.where ? ' is-on' : ''), 'aria-haspopup="dialog" aria-label="' + e(t('Odkud: ', 'From: ') + name) + '"');
}
/** The whole world, then the continents and countries where somebody offers something, with counts. */
function openPlaces(btn) {
  const { route, q, where, me, places } = menu;
  const row = (value, n, inset = false) => ({ value, label: whereName(value), lead: whereLead(value), end: f(n), inset });
  const options = [row('', places.total), ...places.continents.flatMap((c) => [row('C:' + c.code, c.n), ...c.countries.map((x) => row(x.code, x.n, true))])];
  if (where && !options.some((o) => o.value === where)) options.push(row(where, 0));
  if (state.user?.member)
    options.push({
      value: 'mine',
      group: t('Kde měníš', 'Where you trade'),
      label: me ? tr(placeLabel(me, state.lang)) : t('Nastavit moje místo', 'Set my place'),
      sub: t('Nejbližší sběratelé jsou nahoře.', 'The nearest collectors come first.'),
      lead: lead(icon('edit', 18)),
    });
  pickSheet({
    title: t('Odkud', 'From where'),
    options,
    value: where,
    anchor: btn,
    pick: (o) => (o.value === 'mine' ? go('trade', { tab: 'settings' }) : go(route, { ...q, where: o.value || undefined })),
  });
}
/** "🇨🇿 Brno": the flag and the most specific name the collector shows. */
function placeShort(p) {
  if (!p.place) return p.region ? REGION()[p.region] || '' : '';
  const level = ['city', 'area', 'country', 'continent'].find((l) => levelName(p.place, l, state.lang));
  return [flagOf(p.place.country), tr(levelName(p.place, level, state.lang))].filter(Boolean).join(' ');
}
const tradeButton = (q) =>
  anchor(state.user?.member ? 'v2-trade-new' : 'register', state.user?.member ? q : { next: 'swap', ...q }, icon('trade', 16) + '<span>' + t('Výměna', 'Trade') + '</span>', 'btn btn-sm btn-primary');
/** A collector in the Market: the name with the main buttons, and one quiet line of facts under it. */
function sellerHead(p, { badge = '', actions = '' } = {}) {
  const facts = [
    p.reviews ? '<b>★ ' + f(p.rating) + '</b> (' + f(p.reviews) + ')' : '',
    p.trades ? f(p.trades) + ' ' + plural(p.trades, ['výměna', 'výměny', 'výměn'], ['trade', 'trades']) : t('zatím bez výměn', 'no trades yet'),
    e(placeShort(p)),
  ].filter(Boolean);
  return (
    '<div class="v2-seller"><h2>' +
    anchor('collector', { handle: p.handle }, '@' + e(p.handle)) +
    '</h2><span class="v2-seller-do">' +
    actions +
    '</span><div class="v2-seller-facts">' +
    badge +
    '<span>' +
    facts.join(' · ') +
    '</span>' +
    safetyMenu({ user: p.id, handle: p.handle, cls: 'icon-btn ghost sm' }) +
    '</div></div>'
  );
}
/** What an offer can be: a single card, or a sealed product such as a booster. */
const KINDS = () => ({ card: t('Karty', 'Cards'), sealed: t('Zabalené', 'Sealed') });
const photoMark = () => '<span class="v2-offer-photo" title="' + e(t('Vlastní fotka prodejce', 'Seller’s own photo')) + '">' + icon('camera', 12) + '</span>';
const offerHref = (o, seller) => o.kind === 'sealed'
  ? href('products', { id: o.product_id })
  : href('card', { id: o.card_id, seller, want: seller ? o.printing : undefined });
const offerName = (o) => (o.kind === 'sealed' ? o.name : cardLabel(o));
const filterButton = (act, count) =>
  action(act, icon('sliders', 18) + (count ? '<b class="badge">' + f(count) + '</b>' : ''), 'icon-btn outlined v2-mkt-filter-btn', 'aria-haspopup="dialog" aria-label="' + e(t('Filtry', 'Filters') + (count ? ' (' + count + ')' : '')) + '"');
/** Active filters under the bar; each chip removes its own. rows: [query key, text]. */
const filterChips = (route, base, rows) =>
  rows.length
    ? '<div class="v2-mkt-chips">' +
      rows.map(([k, text]) => anchor(route, { ...base, [k]: undefined }, '<span>' + e(text) + '</span>' + icon('x', 14), 'chip v2-mkt-chip', 'aria-label="' + e(t('Zrušit filtr ', 'Remove filter ') + text) + '"')).join('') +
      '</div>'
    : '';
const hidden = (k, v) => (v ? '<input type="hidden" name="' + k + '" value="' + e(v) + '">' : '');
/** Offer and shop filters from the address. */
function shopFilters(q) {
  return {
    cont: String(q.cont || '').toUpperCase(),
    channel: ['all', 'shops', 'p2p'].includes(String(q.channel || 'all')) ? String(q.channel || 'all') : 'all',
    sort: ['deal', 'price_asc', 'price_desc', 'newest'].includes(String(q.sort || '')) ? String(q.sort) : 'deal',
    cond: String(q.cond || '').toUpperCase(),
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
  const where = cleanWhere(q.where);
  const kind = KINDS()[q.kind] ? q.kind : '';
  const { cont, channel, sort, cond, maxCzk } = shopFilters(q);

  const [d, hub] = await Promise.all([
    withPeople ? api('v2/market-offers?' + new URLSearchParams({ q: q.q || '', lots: '1', ...(where ? { where } : {}), ...(kind ? { kind } : {}) })) : { q: q.q || '', people: [] },
    withPeople ? null : api(
      'v2/market-hub?' +
        new URLSearchParams({
          q: q.q || '',
          page: q.page || 1,
          continent: cont,
          channel,
          sort,
          condition: cond,
          ...(maxCzk ? { maxCzk } : {}),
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
      e(t('Tržiště a bazary', 'Marketplaces')) +
      '</h2></div>' +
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
    const link = o.kind === 'sealed' ? href('products', { id: o.product_id }) : href('card', { id: o.card_id });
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
    const mine = o.channel === 'p2p' && state.user?.member && o.userId === state.user.id;
    const cta =
      o.channel === 'shop' && o.buyUrl
        ? '<a class="btn btn-sm btn-soft" href="' +
          e(o.buyUrl) +
          '" target="_blank" rel="' + marketRel(o) + '">' +
          e(t('Koupit ↗', 'Buy ↗')) +
          '</a>'
        : mine && o.kind !== 'sealed'
          ? anchor('card', { id: o.card_id, tab: 'copies' }, e(t('Moje nabídka', 'My offer')), 'btn btn-sm btn-secondary')
          : o.channel === 'p2p' && state.user?.member && !mine
            ? o.kind === 'sealed'
              ? writeButton(o.handle, o.name, 'btn btn-sm btn-soft')
              : anchor('v2-trade-new', { partner: o.userId, want: o.printing_id }, e(o.ask_amount != null ? t('Koupit', 'Buy') : t('Výměna', 'Trade')), 'btn btn-sm btn-soft')
            : '<a class="btn btn-sm btn-secondary" href="' + e(offerHref(o)) + '">' + e(t('Detail', 'Detail')) + '</a>';
    return (
      '<article class="v2-shop-card">' +
      '<a class="v2-shop-art" href="' +
      e(offerHref(o)) +
      '">' +
      photo(o) +
      '</a><div class="v2-shop-info"><div class="v2-shop-top"><a class="v2-shop-title" href="' +
      e(offerHref(o)) +
      '"><b>' +
      e(o.name) +
      '</b><small class="muted">' +
      e([o.code, o.number && '#' + o.number, o.condition].filter(Boolean).join(' · ')) +
      '</small>' +
      (o.kind === 'sealed' ? sealedMark() : '') +
      '</a>' +
      cta +
      '</div><div class="v2-shop-price">' +
      (o.czk || o.amount
        ? '<strong>' + e(o.czk ? czk(o.czk) : money(o.amount, o.currency)) + '</strong>'
        : '<span>' + e(o.channel === 'p2p' ? noPrice(o) : '—') + '</span>') +
      dealChip +
      (o.marketCzk ? '<small class="muted">' + e((o.channel === 'p2p' ? t('odhad ', 'est. ') : t('trh ', 'market ')) + czk(o.marketCzk)) + '</small>' : '') +
      '</div><div class="v2-shop-foot"><small class="muted">' +
      e([COUNTRIES[o.country] ? flagOf(o.country) : '', o.seller].filter(Boolean).join(' ')) +
      '</small>' +
      (o.channel === 'shop' && o.buyUrl ? commission(o) : '') +
      (o.photo ? photoMark() : '') +
      (o.channel === 'p2p' && !mine && o.kind !== 'sealed' && state.user?.member ? writeButton(o.handle, cardLabel(o), 'icon-btn ghost sm v2-write') : '') +
      (o.channel === 'p2p' ? safetyMenu({ user: o.userId, handle: o.handle, ...(o.kind === 'sealed' ? {} : { kind: 'offer', ref: o.printing_id }), cls: 'icon-btn ghost sm' }) : '') +
      '</div></div></article>'
    );
  };

  const shopOffersHtml = hub
    ? '<section class="panel v2-mkt-shops">' +
      '<div class="panel-head"><h2>' +
      icon('tag', 18) +
      e(t('Živé nabídky', 'Live offers')) +
      ' <small class="muted">' +
      f(hub.total ?? liveList.length) +
      '</small></h2>' +
      anchor('radar', {}, e(t('E-shopy', 'All shops')), 'btn btn-sm btn-ghost') +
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
  const lots = d.lots || hub?.lots || [];
  const lotsHtml = lots.length
    ? '<section class="panel v2-mkt-lots">' +
      '<div class="panel-head"><h2>' +
      icon('layers', 18) +
      e(t('Veřejné balíky a hromady od sběratelů', 'Public collector lots & bundles')) +
      '</h2></div>' +
      '<div class="v2-lot-grid">' +
      lots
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
  // The asking price, the condition and the seller's photo are optional; without them the tile keeps its shape.
  const tile = (o, solo, seller) => {
    const printing = solo && o.kind !== 'sealed' ? [o.code, o.number && '#' + o.number, o.variant, o.edition].filter(Boolean).join(' · ') : '';
    return '<a class="v2-offer" href="' +
    e(offerHref(o, seller)) +
    '" title="' +
    e(offerName(o)) +
    '"><span class="v2-offer-art">' +
    photo(o, false, '') +
    (o.qty > 1 ? '<b class="v2-offer-qty">' + f(o.qty) + '×</b>' : '') +
    (o.photo ? photoMark() : '') +
    '</span>' + (solo ? '<span class="v2-offer-copy">' : '') +
    '<span class="v2-offer-name">' + e(o.name) + '</span>' +
    (printing ? '<small>' + e(printing) + '</small>' : '') +
    (o.ask_amount != null ? '<b class="v2-offer-price">' + e(money(o.ask_amount, o.ask_currency)) + '</b>' : '<small class="v2-offer-terms">' + e(noPrice(o)) + '</small>') +
    (o.kind === 'sealed' ? sealedMark() : o.condition ? '<small>' + e(o.condition) + '</small>' : '') +
    (solo ? '</span>' : '') + '</a>';
  };
  const person = (p) => {
    const isDemo = p.trader.handle === 'demo-trader';
    const only = p.total === 1 ? p.offers[0] : null;
    // A trade proposal holds cards only; a sealed product is agreed on in messages.
    const cards = p.offers.some((o) => o.kind !== 'sealed');
    return (
      '<section class="panel v2-match' +
      (isDemo ? ' v2-demo-panel' : '') +
      '">' +
      sellerHead(p.trader, {
        badge: isDemo ? '<span class="chip accent">DEMO</span>' : '',
        actions:
          writeButton(p.trader.handle, only ? offerName(only) : '', 'btn btn-sm v2-write ' + (cards ? 'btn-secondary' : 'btn-primary')) +
          (cards ? tradeButton({ partner: p.trader.id, want: only?.printing }) : ''),
      }) +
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
      '<div class="v2-offers' + (only ? ' v2-one-offer' : '') + '">' +
      p.offers.map(o => tile(o, !!only, p.trader.id)).join('') +
      (p.total > p.offers.length
        ? anchor('collector', { handle: p.trader.handle }, '<span class="v2-offer-art">+' + f(p.total - p.offers.length) + '</span><span class="v2-offer-name">' + t('Všechny', 'All') + '</span>', 'v2-offer v2-offer-more')
        : '') +
      '</div></section>'
    );
  };
  const none = d.people.length
    ? ''
    : '<section class="panel">' +
      empty(
        d.q ? t('Žádný sběratel teď tuhle kartu nenabízí', 'No collector offers that card right now') : t('Tady zatím nikdo ze sběratelů nenabízí', 'No collector offers here yet'),
        where || kind
          ? t('Zkus celý svět nebo zruš filtr.', 'Try the whole world or remove the filter.')
          : t('Nabídni svoje karty v detailu karty přes ⋯ → Nabídnout nebo hledat. Uvidí je sběratelé z okolí.', 'Offer your cards on a card page via ⋯ → Offer or request; collectors nearby will see them.'),
        '<div class="rf-empty-actions">' +
        (where ? anchor('trade', { q: d.q || undefined, kind: kind || undefined }, t('Celý svět', 'Whole world'), 'btn btn-secondary') : '') +
        (kind ? anchor('trade', { q: d.q || undefined, where: where || undefined }, t('Zrušit filtr ', 'Remove filter ') + e(KINDS()[kind]), 'btn btn-secondary') : '') +
        anchor('v2-shops', { q: d.q || undefined }, t('Prohledat obchody', 'Search shops'), 'btn btn-primary') +
        anchor('wishlist', {}, t('Hlídám', 'Watching'), 'btn btn-ghost') + '</div>',
        'trade',
      ) +
      '</section>';
  return {
    d,
    where,
    kind,
    hub,
    marketplacesPanel,
    shopOffersHtml,
    lotsHtml,
    people: none + d.people.map(person).join(''),
  };
}
/** Nabídky: the parts of its bar, then collectors' offers and public lots. */
async function offersPanel(q) {
  const { d, where, kind, people, lotsHtml } = await marketParts(q, true);
  const base = { q: d.q || undefined, where: where || undefined, kind: kind || undefined };
  const search =
    '<form class="v2-mkt-search" data-form="v2-offer-search" role="search">' +
    hidden('where', where) +
    hidden('kind', kind) +
    '<label class="searchbox">' +
    icon('search', 18) +
    '<input class="input" name="q" type="search" enterkeyhint="search" value="' +
    e(d.q || '') +
    '" placeholder="' +
    e(t('Karta, edice, sběratel…', 'Card, set, collector…')) +
    '" aria-label="' +
    e(t('Hledat v nabídkách', 'Search offers')) +
    '"></label></form>';
  return {
    bar: {
      search,
      place: placeButton({ route: 'trade', q: base, where, me: d.me, places: d.places, kinds: d.kinds }),
      // Nothing to filter until somebody offers a sealed product.
      filter: d.kinds?.sealed || kind ? filterButton('v2-offer-kind', kind ? 1 : 0) : '',
    },
    body: filterChips('trade', base, [d.q && ['q', d.q], kind && ['kind', KINDS()[kind]]].filter(Boolean)) + people + lotsHtml,
  };
}
const SHOP_LABELS = () => ({
  channel: { shops: t('Jen e-shopy', 'Shops only'), p2p: t('Jen sběratelé', 'Collectors only') },
  sort: { price_asc: t('Nejlevnější', 'Cheapest'), price_desc: t('Nejdražší', 'Most expensive'), newest: t('Nejnovější', 'Newest') },
  cont: { EU: t('Evropa', 'Europe'), NA: t('Amerika', 'Americas'), ASIA: t('Asie', 'Asia') },
});
/** Obchody (#v2-shops): live shop offers with filters behind one icon, then marketplaces and bazaars. */
export async function shopsView(q) {
  const p = await marketParts(q, false);
  const fl = shopFilters(q);
  const L = SHOP_LABELS();
  const opt = (name, list, cur) =>
    '<select class="input" name="' + name + '">' + list.map(([v, l]) => '<option value="' + v + '"' + (cur === v ? ' selected' : '') + '>' + e(l) + '</option>').join('') + '</select>';
  const field = (text, control) => '<label class="field"><span class="field-label">' + e(text) + '</span>' + control + '</label>';
  // Active filters as chips under the search; each chip removes its own filter.
  const base = { q: q.q || undefined, cont: fl.cont || undefined, channel: fl.channel !== 'all' ? fl.channel : undefined, sort: fl.sort !== 'deal' ? fl.sort : undefined, cond: fl.cond || undefined, maxCzk: fl.maxCzk || undefined };
  const active = [
    fl.channel !== 'all' && ['channel', L.channel[fl.channel]],
    fl.cont && ['cont', L.cont[fl.cont] || fl.cont],
    fl.cond && ['cond', t('Stav ', 'Condition ') + fl.cond],
    fl.maxCzk && ['maxCzk', t('do ', 'up to ') + czk(Number(fl.maxCzk))],
    fl.sort !== 'deal' && ['sort', L.sort[fl.sort]],
  ].filter(Boolean);
  const chips = filterChips('v2-shops', base, active);
  const count = active.filter(([k]) => k !== 'sort').length;
  // The search keeps the filters; the filter sheet (#dialog, ui.js modal) keeps the search text.
  const search =
    '<form class="v2-mkt-search searchbox" data-form="v2-shop-search" role="search">' +
    icon('search', 18) +
    '<input class="input" name="q" type="search" enterkeyhint="search" value="' +
    e(q.q || '') +
    '" placeholder="' +
    e(t('Karta nebo kód edice…', 'Card or set code…')) +
    '" aria-label="' +
    e(t('Hledat v obchodech', 'Search shops')) +
    '">' +
    hidden('cont', fl.cont) +
    hidden('channel', fl.channel !== 'all' && fl.channel) +
    hidden('sort', fl.sort !== 'deal' && fl.sort) +
    hidden('cond', fl.cond) +
    hidden('maxCzk', fl.maxCzk) +
    '</form>';
  const sheet =
    '<template id="v2-shop-filters"><form class="v2-mkt-sheet-form" data-form="v2-shop-search">' +
    hidden('q', q.q) +
    field(t('Zdroj', 'Source'), opt('channel', [['all', t('E-shopy i sběratelé', 'Shops and collectors')], ['shops', L.channel.shops], ['p2p', L.channel.p2p]], fl.channel)) +
    field(t('Kontinent', 'Continent'), opt('cont', [['', t('Všechny', 'All')], ...Object.entries(L.cont)], fl.cont)) +
    field(t('Stav karty', 'Condition'), opt('cond', [['', t('Jakýkoli', 'Any')], ...['MT', 'NM', 'EX', 'GD', 'LP', 'PL'].map((c) => [c, c])], fl.cond)) +
    field(t('Nejvyšší cena (Kč)', 'Max price (CZK)'), '<input class="input" type="number" name="maxCzk" min="0" step="50" inputmode="numeric" value="' + e(fl.maxCzk) + '">') +
    field(t('Řazení', 'Sort by'), opt('sort', [['deal', t('Největší sleva vs. trh', 'Best deal vs. market')], ['price_asc', L.sort.price_asc], ['price_desc', L.sort.price_desc], ['newest', L.sort.newest]], fl.sort)) +
    '<div class="v2-actions">' +
    (count || fl.sort !== 'deal' ? action('v2-shop-clear', t('Zrušit filtry', 'Clear filters'), 'btn btn-ghost', 'data-q="' + e(q.q || '') + '"') : '') +
    '<button class="btn btn-primary" type="submit">' +
    e(t('Použít', 'Apply')) +
    '</button></div></form></template>';
  return marketBar({ search, filter: filterButton('v2-shop-filters', count) }) + sheet + chips + p.shopOffersHtml + p.marketplacesPanel;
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
  const cash = Math.round(Number(form.elements.cash?.value) || 0);
  if (cash !== draft.cash) draft.cashSet = true; // typed by hand: asking prices no longer fill it in
  draft.cash = cash;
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
/** Buying for the asking price: with nothing given in return, the top-up is what the seller asks. */
function fillCash() {
  if (draft.cashSet || draft.parent) return;
  const give = [...draft.give.values()].some((i) => i.qty > 0);
  draft.cash = give ? 0 : [...draft.want.values()].reduce((n, i) => n + (i.ask_czk || 0) * (i.qty || 0), 0);
}
function composer() {
  fillCash();
  const d = draft;
  const p = d.partner;
  const rank = (o) => (d.want.get(o.printing)?.qty ? 0 : o.wanted ? 1 : 2);
  // A long offer starts with what the collector picked or looks for, the rest waits behind a button.
  const first = d.all ? d.offers : [...d.offers].sort((a, b) => rank(a) - rank(b)).slice(0, OFFERS_FIRST);
  const wantRows = first
    .map((o) => itemRow(o, (o.wanted ? '<span class="chip ok">' + t('hledáš', 'wanted') + '</span>' : '') + (d.want.get(o.printing)?.qty ? qtyInput('want|' + o.printing, d.want.get(o.printing).qty, o.qty) : action('v2-trade-add', icon('plus', 18), 'icon-btn soft', 'aria-label="' + e(t('Přidat', 'Add')) + '" title="' + e(t('Přidat', 'Add')) + '" data-printing="' + e(o.printing) + '" data-from="offers"'))))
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
  const rest = d.offers.length - first.length;
  const suggestions = d.theirWants.filter((w) => !d.give.has(w.printing));
  return (
    '<form data-form="v2-trade-send" class="v2-compose"><div class="v2-compose-grid"><section class="panel"><div class="panel-head"><h2>' +
    t('Dostaneš od @', 'You get from @') +
    e(p.handle) +
    '</h2></div>' +
    (wantRows ? '<div class="list">' + wantRows + '</div>' + (rest ? action('v2-trade-all', t('Ukázat všechny ({0})', 'Show all ({0})', [f(d.offers.length)]), 'btn btn-sm btn-secondary btn-block') : '') : '<p class="muted">' + e(t('Partner teď nic veřejně nenabízí. Můžeš nabídnout karty za doplatek.', 'The partner offers nothing publicly right now; you can offer cards for a top-up.')) + '</p>') +
    '</section><section class="panel"><div class="panel-head"><h2>' +
    t('Dáš', 'You give') +
    '</h2></div>' +
    (giveRows ? '<div class="list">' + giveRows + '</div>' : '<p class="muted">' + e(t('Přidej karty z vyhledávání níže.', 'Add cards from the search below.')) + '</p>') +
    (suggestions.length
      ? '<p class="field-label">' +
        t('@{0} hledá od tebe', '@{0} wants from you', [p.handle]) +
        '</p><div class="list">' +
        suggestions.map((w) => itemRow(w, action('v2-trade-add', icon('plus', 18), 'icon-btn soft', 'aria-label="' + e(t('Přidat', 'Add')) + '" title="' + e(t('Přidat', 'Add')) + '" data-printing="' + e(w.printing) + '" data-from="wants"'))).join('') +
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
    e(t('S mínusem doplácí partner', 'With a minus the partner pays')) +
    '</small></label><label class="field"><span class="field-label">' +
    t('Zpráva', 'Message') +
    '</span><textarea class="input" name="note" rows="2" maxlength="1000" placeholder="' +
    e(t('Např. předání v Brně, stav karet, fotky…', 'E.g. meeting place, card condition, photos…')) +
    '">' +
    e(d.note || '') +
    '</textarea></label></div>' +
    '<div class="v2-prot-pick"><span class="field-label">' +
    e((d.modes || []).includes('escrow_near') ? t('Ochrana obchodu / nekustodiální escrow', 'Trade protection / non-custodial escrow') : t('Ochrana obchodu', 'Trade protection')) +
    '</span><div class="v2-prot-options">' +
    [
      ['direct', t('Přímá výměna', 'Direct trade'), t('Převzetí potvrdíte oba.', 'You both confirm the handover.')],
      ['tracked', t('Ochrana zásilky', 'Shipping protection'), t('Kód balení, sledování a lhůty.', 'Packing code, tracking and deadlines.')],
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
const OFFERS_FIRST = 12;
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
      sub: trustLine(draft.partner),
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
                : '<small class="muted">' + t('volné ', 'free ') + r.free + '</small>' + action('v2-trade-add', icon('plus', 18), 'icon-btn soft', 'aria-label="' + e(t('Přidat', 'Add')) + '" title="' + e(t('Přidat', 'Add')) + '" data-printing="' + e(r.printing) + '" data-from="found"'),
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
  // Resume only the picker, never publish or send anything on the user's behalf.
  if (name === 'trade' && state.user?.member && new URLSearchParams(location.hash.split('?')[1]).get('compose') === '1') {
    const offer = main.querySelector('[data-action="offer-new"]');
    const open = () => {
      if (!offer?.isConnected || !location.hash.startsWith('#trade?')) return;
      history.replaceState(history.state, '', href('trade'));
      offer.click();
    };
    const dialog = document.querySelector('#dialog');
    if (dialog?.open) dialog.addEventListener('close', open, { once: true });
    else open();
  }
  if (name === 'v2-shops') mountShops(main);
  if (name !== 'v2-trade-new') return;
  const form = main.querySelector('form[data-form="v2-trade-send"]');
  if (!form) return;
  form.addEventListener('input', () => {
    syncDraft(form);
    fillCash();
    if (document.activeElement !== form.elements.cash) form.elements.cash.value = draft.cash;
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
    direct: [t('Přímá výměna', 'Direct trade'), t('Převzetí potvrdíte oba.', 'You both confirm the handover.')],
    tracked: [t('Ochrana zásilky', 'Shipping protection'), t('Kód balení a sledování zásilky.', 'Packing code and shipment tracking.')],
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
    '<li class="' + stepCls(released, false) + '"><b>5</b><span>' + e(t('Hotovo', 'Done')) + '</span></li>' +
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
        e(t('Natoč balení s kódem {0}', 'Film the packing with code {0}', [p.tradeCode])) +
        '</p><div class="v2-pair"><label class="field"><span class="field-label">' +
        e(t('Dopravce', 'Carrier')) +
        '</span><span class="select"><select name="carrier">' +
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
        '</select>' + icon('down', 16) + '</span></label><label class="field"><span class="field-label">' +
        e(t('Číslo zásilky', 'Tracking number')) +
        '</span><input class="input" name="tracking" maxlength="80" placeholder="' +
        e('Z 1234 5678 90') +
        '" required></label></div><label class="field"><span class="field-label">' +
        e(t('Poznámka (nepovinná)', 'Note (optional)')) +
        '</span><input class="input" name="packingNote" maxlength="400" placeholder="' +
        e(t('Třeba karta v toploaderu', 'E.g. card in a toploader')) +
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
        e(t('Nahlásit problém', 'Report an issue')) +
        '</summary><form data-form="v2-trade-dispute"><input type="hidden" name="id" value="' +
        d.id +
        '"><label class="field"><span class="field-label">' +
        e(t('Důvod', 'Reason')) +
        '</span><span class="select"><select name="reason">' +
        Object.entries(disputeReasonLabel)
          .map(([k, l]) => '<option value="' + k + '">' + e(l) + '</option>')
          .join('') +
        '</select>' + icon('down', 16) + '</span></label><label class="field"><span class="field-label">' +
        e(t('Popis problému', 'Describe the issue')) +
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
    e(t('Kód: ', 'Code: ') + p.tradeCode) +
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
    done: action('v2-trade-act', icon('check', 18) + '<span>' + t('Předáno', 'Handed over') + '</span>', 'btn btn-primary', 'data-id="' + d.id + '" data-act="done"'),
    undo: action('v2-trade-act', t('Vzít potvrzení zpět', 'Withdraw confirmation'), 'btn btn-ghost', 'data-id="' + d.id + '" data-act="undo"'),
  };
  const status = {
    proposed: d.me === 'b' ? t('@{0} ti navrhuje výměnu. Přijetím se karty obou stran rezervují.', '@{0} proposes a trade. Accepting reserves both sides’ cards.', [d.partner.handle]) : t('Čeká se na odpověď @{0}.', 'Waiting for @{0}.', [d.partner.handle]),
    accepted: t('Karty jsou rezervované. Po předání to oba potvrďte, pak se přesunou.', 'Cards are reserved. Both confirm after the handover, then they move.'),
    completed: t('Výměna je dokončená a karty jsou převedené.', 'The trade is complete and the cards have moved.'),
    declined: t('Návrh byl odmítnut.', 'The proposal was declined.'),
    cancelled: t('Výměna byla zrušena, nic se nepřesunulo.', 'The trade was cancelled; nothing moved.'),
    countered: t('Nahrazeno protinávrhem.', 'Replaced by a counter-offer.'),
  }[d.state];
  return (
    pageHead({
      back: ['v2-trades', {}, t('Výměny', 'Trades')],
      eyebrow: stateChip(d.state) + '<span>#' + d.id + ' · ' + date(String(d.created).slice(0, 10)) + '</span>',
      title: t('Výměna s @', 'Trade with @') + e(d.partner.handle),
      sub: trustLine(d.partner),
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
        anchor('v2-fakes', {}, t('Průvodce', 'Guide'), 'btn btn-sm btn-ghost') +
        '</div><ul class="v2-warn">' +
        d.warnings.map((w) => '<li>' + e(warningText(w)) + '</li>').join('') +
        '</ul></section>'
      : '') +
    '<div class="v2-compose-grid">' +
    side(t('Dáváš', 'You give'), d.give, d.balance.give) +
    side(t('Dostáváš', 'You get'), d.get, d.balance.get) +
    '</div><section class="panel"><div class="v2-trade-sum"><div><small>' +
    t('Dáváš', 'You give') +
    '</small><b>' +
    czk(d.balance.out) +
    '</b></div><div><small>' +
    t('Dostáváš', 'You get') +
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
      hint: ['fakes', t('Projdi si před výměnou nebo nákupem.', 'Read before a trade or a purchase.')],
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
  'v2-where': (btn) => openPlaces(btn),
  'v2-offer-kind': (btn) => {
    const { q, kinds } = menu;
    pickSheet({
      title: t('Co ukázat', 'What to show'),
      options: [
        { value: '', label: t('Vše', 'All') },
        { value: 'card', label: KINDS().card, lead: lead(icon('cards', 18)), end: f(kinds?.card) },
        { value: 'sealed', label: KINDS().sealed, sub: t('Boostery, boxy a další neotevřené produkty', 'Boosters, boxes and other unopened products'), lead: lead(icon('box', 18)), end: f(kinds?.sealed) },
      ],
      value: q.kind || '',
      anchor: btn,
      pick: (o) => go('trade', { ...q, kind: o.value || undefined }),
    });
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
  'v2-trade-all': (btn, app) => {
    syncDraft(document.querySelector('form[data-form="v2-trade-send"]'));
    draft.all = true;
    app.render(true);
  },
  'v2-trade-even': () => {
    const form = document.querySelector('form[data-form="v2-trade-send"]');
    syncDraft(form);
    const give = [...draft.give.values()].filter((i) => i.qty > 0),
      get = [...draft.want.values()].filter((i) => i.qty > 0);
    draft.cash = balance({ give, get, mine: 'a' }).even;
    draft.cashSet = true;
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
    go('trade', { where: fd.get('where') || undefined, kind: fd.get('kind') || undefined, q: String(fd.get('q') || '').trim() || undefined });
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
