import { FILTER_KEYS } from './game-filters.js';
import { openCatalogueFilters, filterAction, openSetPicker, filterSetPicker, openListSearch, pickSort, pickFilter, countFiltered } from './catalogue-controls.js';
import { installSelectPicker, pickSheet } from './picker.js';
let liveMod = null;
const stopLive = () => liveMod?.stopLive();
const startLive = (main) => (liveMod ? liveMod.startLive(main) : import('./live-scan.js').then((m) => ((liveMod = m), main.isConnected && route().name === 'scanner' && route().q.mode === 'live' && m.startLive(main))));
let lotMod = null;
const stopLot = () => lotMod?.stopLot();
const startLot = (main, opts) =>
  lotMod
    ? lotMod.startLot(main, opts)
    : import('./lot-scan.js').then(
        (m) => ((lotMod = m), main.isConnected && route().name === 'scanner' && route().q.mode === 'lot' && m.startLot(main, opts)),
      );
let binderMod = null;
const stopBinder = () => binderMod?.stopBinder();
const startBinder = async (main) => {
  binderMod ||= await import('./binder-scan.js');
  if (main.isConnected && route().name === 'scanner' && route().q.mode === 'binder') binderMod.startBinder(main);
};
let lotViewMod = null;
const renderLotView = async (q) => ((lotViewMod ||= await import('./lot-view.js')), lotViewMod.lotView(q));
import {
  state,
  t,
  e,
  f,
  icon,
  api,
  href,
  route,
  anchor,
  action,
  iconAction,
  label,
  select,
  field,
  input,
  empty,
  modal,
  close,
  toast,
  message,
  skeleton,
  photo,
  placeholder,
  setSymbol,
  localStore,
  premiumSurvey,
  cardsWord,
  closeTip,
  setTips,
  jpOn,
  setJp, setShownCurrency,
  spaceLink,
  LANGS,
  langName,
  setLang,
  loadLang,
} from './ui.js';
import * as account from './account.js';
const { authView, checkAuthForm, passwordRule, MIN_PASSWORD } = account;
// A previous service worker may still be supplying the previous account module on first load.
const marketReturn = (query) => account.marketReturn?.(query) || null;
import { offlineCatalogue } from './offline.js';
import { home, editions, catalogue, detail, printingsEditor, updateOriginFilter, portfolioView, renderShopList } from './views.js';
// Read through the module object: right after a release a returning browser still holds the previous
// views.js, and a missing named import would stop the whole app.
import * as viewsMod from './views.js';
import { mountCharts, setRange, updateChart } from './chart.js';
import { fabSvg, fabVars } from './fab-skins.js';
import { journalView, journalActions, undoLatest, offerUndo } from './journal.js';
import { cardmarketActions } from './cardmarket-pick.js';
// Screens that are not part of the first paint load the first time they open. The scanner
// (camera, pack and scan-flow), the history timeline and the feature screens are about a third of
// the app's code; index.html preloads only what the start needs (scripts/modulepreload.mjs).
const lazyMods = new Map();
const lazyLoad = (path) => {
  if (!lazyMods.has(path)) lazyMods.set(path, import(path).catch((err) => (lazyMods.delete(path), Promise.reject(err))));
  return lazyMods.get(path);
};
let camMod = null,
  packMod = null,
  histMod = null;
/** The scanner's three modules; camMod / packMod stay null until the scanner was opened once. */
const scanMods = () =>
  Promise.all([lazyLoad('./camera.js'), lazyLoad('./pack.js'), lazyLoad('./scan-flow.js')]).then(([cam, pack, flow]) => {
    camMod = cam;
    packMod = pack;
    return { cam, pack, flow };
  });
const historyMod = () => lazyLoad('./history.js').then((m) => (histMod = m));
const featuresMod = () => lazyLoad('./features.js');
const offersMod = () => lazyLoad('./offers.js');

import {
  activeSpace, can, syncSpace, restoreSpace, preferredSpace, switcherButton, loadSpaces, spaceSections, spaceViews, misplaced, spaceActiveKey, isOwn,
} from './collections.js';

const $ = (s, root = document) => root.querySelector(s);
const desktop = () => matchMedia('(min-width: 1100px)').matches;

/* ---------------- Collector modules ---------------- */
// One app at / (the former /v2/ edition is merged in): v2.js adds the collector navigation,
// views, actions and forms. boot() loads it before the first render.
let ext = {};

/* ---------------- Navigation model ---------------- */
// The sidebar holds a few sections; the related screens of a section are tabs at the top of
// its pages (sectionTabs). The collector's own things come first, browsing and the market after.
// A section: { key, icon, name, tabs: [[route, tab label]], more?: [[route, label]], badge? }. Its
// link opens the first tab. At most four tabs show at the top of a page; the screens in `more`
// (tools and less used views) open from the ⋯ button after them (sectionMore).
// A tab or section may name the capability it needs as a third element / `cap` (collections.js):
// the active collection shows only what it can do. Pokémon can do everything.
function navSections() {
  // An own collection (odznaky, pohlednice…) has its own short navigation (collections.js).
  const own = spaceSections();
  if (own) return own;
  const u = state.user || {};
  const tabs = (list) => list.filter((x) => x && (!x[2] || can(x[2]))).map(([k, text]) => [k, text]);
  const sec = (s) => (s && (!s.cap || can(s.cap)) && s.tabs.length ? s : null);
  return [
    [
      { key: 'dashboard', icon: 'home', name: t('Přehled', 'Overview'), tabs: [['dashboard']] },
      {
        key: 'collection',
        icon: 'binder',
        name: t('Sbírka', 'Collection'),
        tabs: tabs([
          // Owned and missing side by side: the first two tabs switch between them.
          ['collection', t('Vlastním', 'Owned'), 'owned'],
          ['missing', t('Chybí mi', 'Missing'), 'missing'],
          ['v2-value', t('Hodnota', 'Value'), 'value'],
        ]),
        more: tabs([
          ['v2-goals', t('Cíle', 'Goals'), 'goals'],
          ['v2-copies', t('Kusy', 'Copies'), 'copies'],
          ['v2-binder', 'Binder', 'binder'],
          ['v2-import', t('Import', 'Import'), 'import'],
          // Every edit of the collection and its undo; the toasts and ⌘Z undo the latest one.
          ['changes', t('Historie změn', 'Change history'), 'owned'],
          u.externalProfile ? ['unidentified', t('K přiřazení', 'To assign'), 'owned'] : null,
        ]),
      },
      sec({ key: 'scanner', icon: 'scan', name: t('Skener', 'Scanner'), cap: 'scan', tabs: [['scanner']] }),
      sec({ key: 'grades', icon: 'award', name: 'Grading', cap: 'grading', tabs: [['grades']] }),
      sec({
        key: 'market',
        icon: 'trade',
        name: 'Market',
        badge: true,
        cap: 'market',
        // Four views of the market (Nabídky, Výměny, Hlídám, Obchody). Products and pull rates
        // are catalogue screens, the own public profile lives under Profile.
        tabs: tabs([
          ['trade', t('Nabídky', 'Offers'), 'trades'],
          ['v2-trades', t('Výměny', 'Trades'), 'trades'],
          ['wishlist', t('Hlídám', 'Watching'), 'wishlist'],
          ['v2-shops', t('Obchody', 'Shops'), 'market'],
        ]),
      }),
    ].filter(Boolean),
    [
      { key: 'forum', icon: 'chat', name: t('Fórum', 'Forum'), tabs: [['forum']] },
      sec({
        key: 'sets',
        icon: 'layers',
        name: t('Katalog', 'Catalogue'),
        cap: 'catalog',
        tabs: tabs([
          ['sets', t('Edice', 'Expansions')],
          ['cards', t('Karty', 'Cards')],
          ['products', t('Produkty', 'Products'), 'products'],
        ]),
        more: tabs([
          ['v2-packs', t('Balíčky', 'Pull rates'), 'packs'],
          ['v2-dex', 'Pokédex', 'pokedex'],
          // Japanese cards appear only once switched on in Profile → Settings (ui.js jpOn).
          jpOn() ? ['v2-jp', t('Japonské', 'Japanese'), 'jp'] : null,
          ['history', t('Časová osa', 'Timeline'), 'timeline'],
          ['v2-calendar', t('Kalendář', 'Calendar'), 'calendar'],
          ['v2-artists', t('Ilustrátoři', 'Illustrators'), 'artists'],
          ['v2-search', t('Jazyky', 'Languages'), 'languages'],
        ]),
      }),
      u.admin
        ? {
            key: 'admin',
            icon: 'settings',
            name: t('Správa', 'Admin'),
            tabs: [
              ['admin', t('Katalog', 'Catalogue')],
              ['v2-requests', t('Návrhy tisků', 'Printing reports')],
              ['v2-moderation', t('Moderace', 'Moderation')],
            ],
          }
        : null,
    ].filter(Boolean),
  ];
}
/** Screens only some collections have (detail screens included): the capability they need. */
const ROUTE_NEEDS = {
  'v2-dex': 'pokedex', 'v2-species': 'pokedex', 'v2-jp': 'jp', 'v2-jp-set': 'jp', history: 'timeline',
  'v2-calendar': 'calendar', 'v2-artists': 'artists', 'v2-artist': 'artists', 'v2-search': 'languages',
  'v2-packs': 'packs', radar: 'radar', products: 'products', 'v2-goals': 'goals', 'v2-goal': 'goals',
  grades: 'grading', scanner: 'scan', trade: 'trades', 'v2-trades': 'trades', 'v2-shops': 'market', wishlist: 'wishlist', 'v2-binder': 'binder',
  'v2-copies': 'copies', 'v2-value': 'value', 'v2-import': 'import', missing: 'missing', collection: 'owned',
  sets: 'catalog', cards: 'catalog',
};
/** All screens of a section: its tabs, then the ones behind ⋯. */
const screensOf = (s) => [...s.tabs, ...(s.more || [])];
/** The section a navigation entry (route key) belongs to. */
const sectionOf = (key) => navSections().flat().find((s) => screensOf(s).some(([k]) => k === key));
// Owned and Missing are two views of the same collection: the chosen set or series, the search
// text and the variant/rarity filters stay when switching between them (page, sort and binder
// belong to one view only).
const SHARED_FILTERS = ['set', 'series', 'q', ...FILTER_KEYS];
const PAIRED_TABS = new Set(['collection', 'missing']);
function tabQuery(from, to) {
  if (!PAIRED_TABS.has(from.name) || !PAIRED_TABS.has(to)) return {};
  return Object.fromEntries(SHARED_FILTERS.filter((k) => from.q[k]).map((k) => [k, from.q[k]]));
}
/** Tabs of the current section above a page (nothing for one-screen sections and detail screens). */
function sectionTabs(route_) {
  if (isDetail(route_) || route_.name === 'card') return '';
  const key = activeKey(route_.name, route_.q),
    sec = sectionOf(key);
  if (!sec || screensOf(sec).length < 2) return '';
  // A screen from ⋯ is open: it shows as the last tab, highlighted, so the bar says where you are.
  const extra = sec.more?.find(([k]) => k === key);
  return (
    '<nav class="section-tabs" aria-label="' +
    e(sec.name) +
    '">' +
    [...sec.tabs, ...(extra ? [extra] : [])]
      .map(([k, text]) =>
        anchor(
          k,
          k === key ? {} : tabQuery(route_, k),
          '<span>' +
            e(text) +
            '</span>' +
            (BADGES[k] ? badgeHtml(k) : ''),
          k === key ? 'is-active' : '',
          k === key ? 'aria-current="page"' : '',
        ),
      )
      .join('') +
    (sec.more?.length
      ? '<button type="button" class="section-more" data-action="section-more" data-section="' +
        e(sec.key) +
        '" aria-haspopup="dialog" aria-label="' +
        e(t('Další v sekci ', 'More in ') + sec.name) +
        '">' +
        icon('dots', 20) +
        '</button>'
      : '') +
    '</nav>'
  );
}
/** The ⋯ sheet of a section: the screens that are not tabs. */
function sectionMore(key) {
  const sec = navSections().flat().find((s) => s.key === key);
  if (!sec?.more?.length) return;
  const cur = activeKey(route().name, route().q);
  modal(
    '<nav class="list section-more-list">' +
      sec.more
        .map(([k, text]) => anchor(k, {}, '<span class="row-main"><span class="row-title">' + e(text) + '</span></span>' + icon('right', 18), 'row' + (k === cur ? ' is-active' : ''), k === cur ? 'aria-current="page"' : ''))
        .join('') +
      '</nav>',
    { title: sec.name },
  );
}
/** Which navigation entry represents the current route. */
function activeKey(name, q) {
  const own = spaceActiveKey(name) || ext.activeKey?.(name, q);
  if (own) return own;
  if (name === 'cards' && q.set) return 'sets';
  if (name === 'card') return state.lastNav || 'cards';
  return (
    { sourceInventory: 'profile', login: 'profile', register: 'profile', portfolio: 'dashboard' }[name] || name
  );
}
/** Sections with their own place in the phone tab bar; the rest is reached through Menu. */
const TABBAR = new Set(['dashboard', 'collection', 'scanner', 'market']);
/** The phone tab that stands for a navigation entry: its section, or Menu for everything else. */
function tabFor(key) {
  const sec = sectionOf(key)?.key;
  return TABBAR.has(sec) ? sec : 'menu';
}

function avatar(u, cls = '') {
  return u?.member
    ? '<span class="avatar ' + cls + '">' + e((u.handle || '?').slice(0, 2)) + '</span>'
    : '<span class="avatar guest ' + cls + '">' + icon('user', 18) + '</span>';
}
const themeIcon = () =>
  ({ light: 'sun', dark: 'moon' })[localStore('poke-theme')] || 'auto';
const themeName = () =>
  ({
    light: t('Světlý motiv', 'Light theme'),
    dark: t('Tmavý motiv', 'Dark theme'),
  })[localStore('poke-theme')] || t('Motiv podle systému', 'System theme');

let shellKey = '';
function ensureShell() {
  const u = state.user;
  const key = [state.lang, u.id, u.member, u.admin, !!u.externalProfile, u.handle, jpOn(), activeSpace().key, activeSpace().palette].join('|');
  if (key === shellKey && $('.app')) return;
  shellKey = key;
  document.body.classList.remove('auth-page');
  document.documentElement.lang = state.lang;
  // No title tooltips: the names are always visible (in the rail as small captions under the icons).
  // The phone menu lists only what the tab bar does not already hold (app.css hides the marked
  // sections under 768 px). A collection with nothing else keeps its full list.
  const rest = navSections().flat().some((s) => !TABBAR.has(s.key));
  const inBar = (s) => (rest && TABBAR.has(s.key) ? ' data-in-tabbar' : '');
  const groups = navSections()
    .map(
      (sections) =>
        '<div class="nav-group">' +
        sections
          .map((s) =>
            anchor(
              s.tabs[0][0],
              {},
              icon(s.icon) +
                '<span>' +
                e(s.name) +
                '</span>' +
                (s.badge ? badgeHtml('market') + '<i class="badge-dot" data-badge="market"' + (BADGES.market() ? '' : ' hidden') + '></i>' : ''),
              'nav-item',
              'data-nav="' + s.key + '"' + inBar(s),
            ) +
            // The section's screens right under it (full sidebar and the phone menu): one click to
            // any screen, and a desktop sidebar that is more than a few lonely icons.
            (screensOf(s).length > 1
              ? '<div class="nav-sub"' + inBar(s) + '>' + screensOf(s).map(([k, text]) => anchor(k, {}, '<span>' + e(text) + '</span>', 'nav-sub-item', 'data-sub="' + k + '"')).join('') + '</div>'
              : ''),
          )
          .join('') +
        '</div>',
    )
    .join('');
  const tab = (n, ic, text) =>
    anchor(n, {}, icon(ic, 22) + '<span>' + text + '</span>', 'tab', 'data-tab="' + n + '"');
  $('#shell').innerHTML =
    '<div class="app"><aside class="sidebar" id="app-navigation" aria-label="' +
    t('Hlavní navigace', 'Main navigation') +
    '"><div class="sidebar-head">' +
    // The logo switches collections (collections.js): mark, collection name and ▾.
    switcherButton('side') +
    iconAction('rail', 'panel', t('Sbalit panel', 'Collapse sidebar'), 'rail-toggle sm') +
    iconAction('menu', 'x', t('Zavřít menu', 'Close menu'), 'drawer-close sm') +
    '</div><nav class="nav">' +
    groups +
    '</nav><div class="sidebar-foot"><div class="quick-prefs">' +
    action('language', label('globe', langName(state.lang), 16), 'btn btn-ghost btn-sm', 'aria-haspopup="dialog"') +
    action('theme', label(themeIcon(), t('Motiv', 'Theme'), 16), 'btn btn-ghost btn-sm', 'title="' + e(themeName()) + '"') +
    '</div>' +
    anchor(
      'profile',
      {},
      avatar(u) +
        '<span class="account-text"><b>' +
        e(u.member ? u.handle : t('Host', 'Guest')) +
        '</b><small>' +
        (u.member ? t('Profil a nastavení', 'Profile & settings') : t('Přihlásit nebo registrovat', 'Sign in or register')) +
        '</small></span>',
      'account',
      'data-nav="profile" aria-label="' + e((u.member ? u.handle + ' · ' : '') + t('Profil a nastavení', 'Profile & settings')) + '"',
    ) +
    '</div></aside><div class="scrim" data-action="menu"></div><div class="workspace"><header class="topbar">' +
    switcherButton('top') +
    '<button type="button" class="search-trigger" data-action="search" aria-haspopup="dialog">' +
    icon('search', 18) +
    '<span>' +
    (isOwn() ? t('Hledat ve sbírce', 'Search the collection') : t('Hledat kartu, číslo nebo edici', 'Search card, number or set')) +
    '</span><kbd>/</kbd></button><div class="topbar-actions">' +
    action('language', icon('globe', 18) + e(state.lang.toUpperCase()), 'icon-btn lang', 'aria-haspopup="dialog" aria-label="' + t('Změnit jazyk', 'Change language') + '"') +
    iconAction('theme', themeIcon(), themeName(), 'theme') +
    anchor('profile', {}, avatar(u), 'icon-btn account-btn', 'aria-label="' + e(t('Profil a nastavení', 'Profile & settings')) + '"') +
    '</div></header><main id="main" tabindex="-1" aria-busy="true"></main></div><nav class="tabbar" style="' +
    e(fabVars(activeSpace())) +
    '" aria-label="' +
    t('Rychlá navigace', 'Quick navigation') +
    '">' +
    tab('dashboard', 'home', t('Přehled', 'Home')) +
    // An own collection's list is c-items: #collection needs the card capability "owned" and
    // would bounce back to the overview (audit U02).
    (isOwn()
      ? anchor('c-items', {}, icon('binder', 22) + '<span>' + t('Sbírka', 'Collection') + '</span>', 'tab', 'data-tab="collection"')
      : tab('collection', 'binder', t('Sbírka', 'Collection'))) +
    (isOwn()
      ? anchor('c-add', {}, '<span class="fab">' + fabSvg(activeSpace(), 'plus') + '</span><span>' + t('Přidat', 'Add') + '</span>', 'tab-fab', 'data-tab="scanner"')
      : anchor('scanner', {}, '<span class="fab">' + fabSvg(activeSpace(), 'scan') + '</span><span>' + t('Sken', 'Scan') + '</span>', 'tab-fab', 'data-tab="scanner"')) +
    // Always five places: the fourth is Market where the collection has one, else its wanted list
    // (F1b), so the bar never changes shape.
    (can('market')
      ? anchor('trade', {}, icon('trade', 22) + badgeHtml('market') + '<span>Market</span>', 'tab', 'data-tab="market"')
      : anchor(isOwn() ? 'c-wanted' : 'dashboard', {}, icon('heart', 22) + '<span>' + (['artseen', 'filmseen'].includes(activeSpace().preset) ? t('Chci vidět', 'Want to see') : t('Hledám', 'Wanted')) + '</span>', 'tab', 'data-tab="market"')) +
    '<button type="button" class="tab" data-action="menu" data-tab="menu" aria-controls="app-navigation" aria-expanded="false">' +
    icon('menu', 22) +
    '<span>' +
    t('Menu', 'Menu') +
    '</span></button></nav></div>';
  document.body.classList.toggle('nav-rail', localStore('poke-rail') === '1');
  syncDrawer();
}
/** What waits in the Market: price alerts (Hlídám), trades to answer or hand over (Výměny), both together. */
const BADGES = {
  wishlist: () => state.wishCount || 0,
  'v2-trades': () => state.tradeCount || 0,
  market: () => (state.wishCount || 0) + (state.tradeCount || 0),
};
const badgeHtml = (key) => '<b class="badge" data-badge="' + key + '"' + (BADGES[key]() ? '' : ' hidden') + '>' + f(BADGES[key]()) + '</b>';
function setCounts(r) {
  state.wishCount = r.unread || 0;
  state.tradeCount = r.trades || 0;
}
function syncBadges() {
  for (const el of document.querySelectorAll('[data-badge]')) {
    const n = BADGES[el.dataset.badge]?.() || 0;
    el.hidden = !n;
    if (el.tagName === 'B') el.textContent = f(n);
  }
}
function syncTheme() {
  for (const el of document.querySelectorAll('[data-action=theme]')) {
    const svg = el.querySelector('svg');
    if (svg) svg.outerHTML = icon(themeIcon(), svg.getAttribute('width'));
    el.title = themeName();
    el.setAttribute('aria-label', themeName());
  }
}
function syncShell(name, q) {
  if (name !== 'card') {
    state.lastNav = activeKey(name, q);
    // The exact list (page, set, filters, binder) a card detail was opened from: its back link
    // returns there (views.js detail).
    state.lastList = { name, q };
  }
  const key = activeKey(name, q),
    // The tab bar marks the place that was tapped: Add is the middle button, the wanted list of an
    // own collection the fourth one (U02).
    tab = name === 'c-add' ? 'scanner' : name === 'c-wanted' && !can('market') ? 'market' : tabFor(key),
    section = sectionOf(key)?.key || key;
  for (const el of document.querySelectorAll('[data-nav]')) {
    const on = el.dataset.nav === section;
    el.classList.toggle('is-active', on);
    if (on) el.setAttribute('aria-current', 'page');
    else el.removeAttribute('aria-current');
  }
  for (const el of document.querySelectorAll('[data-sub]')) el.classList.toggle('is-active', el.dataset.sub === key);
  for (const el of document.querySelectorAll('.tabbar [data-tab]'))
    el.classList.toggle('is-active', el.dataset.tab === tab);
  // The current entry of a long navigation stays in view.
  const list = $('.nav'),
    on = list?.querySelector('.nav-item.is-active');
  if (on) {
    const box = list.getBoundingClientRect(),
      r = on.getBoundingClientRect();
    if (r.top < box.top) list.scrollTop -= box.top - r.top + 12;
    else if (r.bottom > box.bottom - 24) list.scrollTop += r.bottom - box.bottom + 36;
  }
}
// Below 768 px the navigation is a drawer (app.css). Closed, it is moved off screen only, so it is
// made inert: out of the Tab order and the accessibility tree (audit U03). Open, it holds the focus
// like a dialog; Esc or a link closes it and the focus returns to the button that opened it.
const drawerQuery = matchMedia('(max-width: 767.98px)');
let navOpener = null;
function syncDrawer() {
  const side = $('#app-navigation');
  if (side) side.inert = drawerQuery.matches && !document.body.classList.contains('nav-open');
}
drawerQuery.addEventListener('change', syncDrawer);
function setNav(open) {
  const was = document.body.classList.contains('nav-open');
  if (open && !was) navOpener = document.activeElement;
  document.body.classList.toggle('nav-open', open);
  for (const b of document.querySelectorAll('[data-action=menu][aria-expanded]'))
    b.setAttribute('aria-expanded', String(open));
  syncDrawer();
  if (!drawerQuery.matches || open === was) return;
  if (open) $('#app-navigation')?.querySelector('a[href],button:not([disabled])')?.focus();
  else if (navOpener?.isConnected && !$('#app-navigation')?.contains(navOpener)) navOpener.focus();
}
document.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Tab' || !drawerQuery.matches || !document.body.classList.contains('nav-open')) return;
  const items = [...($('#app-navigation')?.querySelectorAll('a[href],button:not([disabled]),input,select,[tabindex="0"]') || [])].filter(
    (el) => el.offsetParent !== null,
  );
  if (!items.length) return;
  const first = items[0],
    last = items.at(-1);
  if (!$('#app-navigation').contains(document.activeElement)) {
    ev.preventDefault();
    first.focus();
  } else if (ev.shiftKey && document.activeElement === first) {
    ev.preventDefault();
    last.focus();
  } else if (!ev.shiftKey && document.activeElement === last) {
    ev.preventDefault();
    first.focus();
  }
});

/* ---------------- Page transitions and scroll memory ---------------- */
// Every history entry carries an index (history.state.i). Going to a lower index is a step back:
// the page then returns to the scroll position it was left at and slides the other way.
const nav = { i: history.state?.i ?? 0, kind: 'none', scroll: null, from: { name: '', q: {} } };
const scrollMemo = new Map();
// The address of each history entry this page has seen: a back link whose target is the entry
// right before the current one steps back in history (keeps the scroll position) instead of
// opening that screen anew.
const entryHash = new Map([[nav.i, location.hash]]);
{
  // replaceState always rewrites the current entry, so it keeps that entry's index.
  const replace = history.replaceState.bind(history);
  history.replaceState = (data, title, url) => {
    replace({ ...(data || {}), i: nav.i }, title, url);
    entryHash.set(nav.i, location.hash);
  };
  history.replaceState(history.state, '');
  // The app restores scroll itself, after the returning screen has rendered.
  history.scrollRestoration = 'manual';
}
/** Screens opened from a list: they slide in from the side, and slide back out on return. */
const DETAIL = new Set([
  'card', 'portfolio', 'sourceInventory', 'centering',
  'v2-goal', 'v2-sealed', 'v2-species', 'v2-artist', 'v2-trade', 'v2-trade-new', 'v2-fakes', 'v2-jp-set',
]);
const isDetail = ({ name, q }) => DETAIL.has(name) || (name === 'cards' && !!q.set) || (name === 'v2-packs' && !!q.set);
const calmMotion = matchMedia('(prefers-reduced-motion: reduce)');
const phoneBar = matchMedia('(max-width: 767px)');
/** Phone: the new page slides or fades in; the bar stays still, or rises when the last screen had none. */
function enterPage(kind, run) {
  const shown = () => $('.tabbar')?.getClientRects().length > 0;
  const before = shown();
  run();
  const page = $('#main > .page');
  if (page) page.dataset.enter = kind;
  if (!before && shown())
    $('.tabbar').animate([{ transform: 'translateY(calc(100% + 48px))' }, { transform: 'none' }], {
      duration: 300,
      easing: 'cubic-bezier(0.22, 0.8, 0.3, 1)',
    });
}
/** Called on every hash change, before the new screen renders. */
function trackNavigation() {
  const to = route();
  scrollMemo.set(nav.i, scrollY);
  const known = history.state?.i;
  const back = known != null && known < nav.i;
  if (known == null) {
    for (const k of scrollMemo.keys()) if (k > nav.i) scrollMemo.delete(k);
    for (const k of entryHash.keys()) if (k > nav.i) entryHash.delete(k);
    nav.i += 1;
    history.replaceState(history.state, '');
    nav.scroll = 0;
  } else {
    nav.i = known;
    nav.scroll = scrollMemo.get(known) ?? 0;
  }
  entryHash.set(nav.i, location.hash);
  const from = nav.from;
  nav.kind =
    from.name === to.name && !(isDetail(from) && isDetail(to))
      ? 'none'
      : back
        ? isDetail(from) ? 'back' : 'fade'
        : isDetail(to) ? 'forward' : 'fade';
}
/**
 * Swaps the screen content. The first swap after a navigation runs inside a view transition
 * (cross-fade or slide, see "Page transitions" in app.css). A slow screen first swaps to its
 * skeleton (final = false); the remembered scroll position is applied once the real content is in.
 */
function swap(update, final = true) {
  const kind = nav.kind;
  const scroll = nav.scroll;
  nav.kind = 'none';
  if (final) nav.scroll = null;
  // A view transition calls this one frame later; an update that returns false came too late.
  const run = () => {
    if (update() !== false && scroll != null) window.scrollTo(0, final ? scroll : 0);
  };
  if (kind === 'none' || calmMotion.matches) return run();
  // With the tab bar on screen only the page moves. A view transition would swap the bar for a
  // picture without its glass and notch for a moment, which looked like a glitch.
  if (phoneBar.matches) return enterPage(kind, run);
  if (!document.startViewTransition) return run();
  const root = document.documentElement;
  root.dataset.nav = kind;
  const vt = document.startViewTransition(run);
  vt.finished.catch(() => {}).finally(() => {
    if (root.dataset.nav === kind) delete root.dataset.nav;
  });
  return vt.updateCallbackDone.catch(() => {});
}

/* ---------------- Rendering ---------------- */
let renderVersion = 0;
// A new build took over while the scanner was open (see the service worker code at the end): the
// page reloads with the next navigation, before old modules in memory meet new lazily loaded ones.

let optionsGame = '';
const skeletonKind = (name) =>
  ['cards', 'collection', 'missing', 'sets', 'products'].includes(name) ? 'grid' : 'blocks';
/** soft = refresh in place (no enter animation, keeps scroll). */
async function render(soft = false) {
  // The paused stream survives a re-render of the scanner (no new camera prompt).
  histMod?.unmountHistory();
  camMod?.closeCamera(true);
  stopLive();
  stopLot();
  stopBinder();
  const version = ++renderVersion;
  const { name, q } = route();
  const u = state.user;
  document.body.classList.toggle('interest-welcome', name === 'c-interests' && !!q.welcome);
  if (!u.member && (name === 'login' || name === 'register')) {
    document.body.classList.add('auth-page');
    shellKey = '';
    $('#shell').innerHTML = '<main id="main" tabindex="-1">' + authView(name === 'register', q) + '</main>';
    document.title = (name === 'register' ? t('Registrace', 'Create account') : t('Přihlášení', 'Sign in')) + ' · Rarityfolio';
    // Focus the first field only with a mouse or trackpad: on a phone the keyboard would open by
    // itself and cover "Continue without an account".
    if (name === 'login' && q.recover === '1') {
      history.replaceState(history.state, '', '#login');
      $('#main [data-action="recover-open"]')?.click();
    } else if (matchMedia('(pointer: fine)').matches) $('#main input')?.focus({ preventScroll: true });
    return;
  }
  if (u.member && (name === 'login' || name === 'register')) {
    history.replaceState(null, '', '#profile');
    return render();
  }
  // Sets, rarities and variants offered by the filters belong to one game: read them again when the game changes.
  syncSpace(q);
  const game = spaceLink.headers['X-Collector-Game'] || '';
  if (game !== optionsGame) {
    // Clear the previous collection's controls while the requested catalogue is being loaded.
    ensureShell();
    syncShell(name, q);
    const target = $('#main');
    target.innerHTML = skeleton(skeletonKind(name));
    try {
      const [options,wishes] = await Promise.all([api('options'),api('wish-count').catch(() => ({unread:0}))]);
      if (version !== renderVersion) return;
      state.opts = options;
      setCounts(wishes);
      optionsGame = game;
    } catch (error) {
      if (version !== renderVersion) return;
      target.innerHTML = empty(t('Sbírku se nepodařilo načíst','The collection could not load'),message(error),
        action('reload',label('refresh',t('Zkusit znovu','Try again')),'btn btn-primary'),'info');
      return;
    }
  }
  // A screen the collection does not have (an old link, Pokédex in Magic…) opens its overview.
  if ((ROUTE_NEEDS[name] && !can(ROUTE_NEEDS[name])) || misplaced(name)) {
    history.replaceState(history.state, '', href('dashboard'));
    return render(soft);
  }
  ensureShell();
  syncShell(name, q);
  const main = $('#main');
  main.setAttribute('aria-busy', 'true');
  // A slow screen moves to its skeleton after 140 ms; the content then fades in over it.
  let painted = false;
  const pending = soft
    ? 0
    : setTimeout(() => {
        if (version !== renderVersion) return;
        swap(() => {
          if (painted || version !== renderVersion) return false;
          main.innerHTML = '<div class="page">' + sectionTabs({ name, q }) + skeleton(skeletonKind(name)) + '</div>';
        }, false);
      }, 140);
  const views = {
    dashboard: home,
    portfolio: portfolioView,
    sets: () => editions(q),
    cards: () => catalogue('cards', q),
    collection: () => catalogue('collection', q),
    missing: () => catalogue('missing', q),
    card: () => detail(q),
    history: () => historyMod().then((m) => m.historyView(q)),
    changes: () => journalView(q),
    wishlist: () => lazyLoad('./wishlist.js').then((m) => m.wishView(q)),
    scanner: () => scanMods().then(({ pack }) => pack.scanner(q)),
    lot: () => renderLotView(q),
    products: () => featuresMod().then((m) => m.productView(q)),
    radar: () => featuresMod().then((m) => m.radarView()),
    // trade (Market → Nabídky) and grades (Grading) come from v2.js: v2-trades.js, v2-grading.js.
    profile: () => featuresMod().then((m) => m.profileView()),
    unidentified: () => lazyLoad('./identify.js').then((m) => m.unidentifiedView(q)),
    sourceInventory: () => featuresMod().then((m) => m.sourceInventoryView(q)),
    admin: () => featuresMod().then((m) => m.adminView()),
    ...(ext.views?.(q) || {}),
    ...spaceViews(q),
  };
  try {
    const html = await (views[name] || home)();
    clearTimeout(pending);
    if (version !== renderVersion) return;
    await swap(() => {
      if (version !== renderVersion) return false;
      painted = true;
      main.innerHTML = '<div class="page' + (soft ? ' is-soft' : '') + '" data-view="' + e(name) + '">' + sectionTabs({ name, q }) + html + '</div>';
      // A long tab row (phone) shows the current tab in its middle.
      const strip = main.querySelector('.section-tabs'),
        cur = strip?.querySelector('.is-active');
      if (cur) strip.scrollLeft = cur.offsetLeft - (strip.clientWidth - cur.offsetWidth) / 2;
    });
    if (version !== renderVersion) return;
    nav.from = { name, q };
    if (u.givenPassword && ['dashboard', 'profile'].includes(name)) main.querySelector('.page')?.insertAdjacentHTML('afterbegin', givenPasswordNote(u.givenPassword));
    if (name === 'dashboard' && u.beta && u.member && !globalThis.RarityfolioNative) {
      // The collection is usable even if the optional beta panel has no connection.
      api('v2/collection/storage', undefined, {timeout: 5000}).then((storage) => {
        if (version !== renderVersion || state.user?.id !== u.id) return;
        const offer = premiumSurvey(storage, true);
        if (offer) main.querySelector('.page')?.insertAdjacentHTML('afterbegin', offer);
      }).catch(() => {});
    }
    if (name === 'scanner') {
      packMod.scanQuote();
      // The camera starts with the scanner screen (a paused stream is reused, no new prompt).
      if (q.camera) history.replaceState(null, '', href('scanner', { ...q, camera: undefined }));
      // The fine-tuned detector is the default; ?detector=std switches this device back to the
      // original one, ?detector=ft returns. The model is loaded once per page, hence the reload.
      if (q.detector === 'ft' || q.detector === 'std') {
        const want = q.detector === 'std' ? 'std' : null;
        const changed = (localStore('poke-detector') || null) !== want;
        localStore('poke-detector', want);
        history.replaceState(null, '', href('scanner', { ...q, detector: undefined }));
        if (changed) return void location.reload();
      }
      // Live view and Lot only where the image model knows the game (caps.scanImage, pack.js modes()).
      const imageModes = can('scanImage');
      const pages = q.mode === 'binder' && can('scanPages');
      if (!q.pick && (q.mode !== 'lot' || !imageModes) && !pages && q.mode !== 'grade') camMod.openCamera();
      if (!q.pick && pages) startBinder(main);
      if (!q.pick && q.mode === 'live' && imageModes) startLive(main);
      if (!q.pick && q.mode === 'lot' && imageModes) startLot(main, { mode: q.lotMode });
      if (q.find) main.querySelector('[data-form=scan-text] [name=text]')?.focus();
    }
    if (name === 'lot') lotViewMod?.mountLotView(main);
    if (name === 'history') histMod?.mountHistory(main);
    mountCharts(main);
    ext.mounted?.(name, main);
    if (state.bump) {
      const out = main.querySelector('[data-out="' + CSS.escape(state.bump) + '"]');
      out?.classList.add('bump');
      state.bump = null;
    }
    main.setAttribute('aria-busy', 'false');
    document.title = (main.querySelector('h1')?.textContent || 'Rarityfolio') + ' · Rarityfolio';
    offerRecoveryCode(name);
  } catch (err) {
    clearTimeout(pending);
    if (version !== renderVersion) return;
    console.error('view ' + name, err);
    painted = true;
    nav.kind = 'none';
    nav.scroll = null;
    nav.from = { name, q };
    main.innerHTML =
      '<div class="page">' +
      empty(
        t('Tohle se nepovedlo načíst', 'This view could not load'),
        message(err),
        action('reload', label('refresh', t('Zkusit znovu', 'Try again')), 'btn btn-primary') +
          // Profile is where people sign out: keep that way open even when the view fails.
          (name === 'profile' && state.user?.member ? ' ' + action('logout', label('logout', t('Odhlásit se', 'Sign out')), 'btn btn-danger') : ''),
        'offline',
      ) +
      '</div>';
    main.setAttribute('aria-busy', 'false');
  }
}
const refresh = () => (isQuickOpen() ? renderQuick() : render(true));

/* ---------------- Boot ---------------- */
// What the V2 extension may call back into.
const appContext = { render, refresh: () => refresh(), ask, formModal, download, route, href };
/* ---------- Language ---------- */
// The globe in the menu and the top bar opens the list of languages; each row shows the language's
// own name and, under it, the name in the current language ("Deutsch · German").
function pickLanguage(btn) {
  let names = null;
  try {
    names = new Intl.DisplayNames([state.lang], { type: 'language' });
  } catch {
    /* an old browser: own names only */
  }
  pickSheet({
    title: t('Jazyk', 'Language'),
    anchor: btn,
    value: state.lang,
    options: LANGS.map(([value, own]) => {
      const local = names?.of(value);
      return { value, label: own, sub: local && local.toLowerCase() !== own.toLowerCase() ? local : '' };
    }),
    pick: (o) => switchLanguage(o.value),
  });
}
async function switchLanguage(lang) {
  if (!LANGS.some(([c]) => c === lang) || lang === state.lang) return;
  if (state.user) state.user = await api('profile', { lang, visible: state.user.visible });
  await setLang(lang);
  shellKey = '';
  return render(true);
}

/** Reloads the app at `hash`, dropping everything the previous account left in memory. */
function restartAt(hash) {
  recoveryCodeSaved();
  history.replaceState(null, '', hash);
  location.reload();
  return new Promise(() => {});
}
async function boot() {
  // This browser knows the app: / opens it from now on, not the landing page (server/landing.mjs).
  document.cookie = 'rf_app=1; path=/; max-age=31536000; samesite=lax';
  try {
    const flash = sessionStorage.getItem('rf-flash');
    if (flash) {
      sessionStorage.removeItem('rf-flash');
      setTimeout(() => toast(flash), 600);
    }
  } catch {
    /* no storage */
  }
  // Coming over from the app's earlier address with its sign-in (public/move.js).
  if (location.pathname === '/move') {
    await loadLang();
    return (await import('./move.js')).arrive();
  }
  // A shared profile link /u/<handle> opens that collector's profile (#collector) in the app.
  const shared = /^\/u\/([^/]+)\/?$/.exec(location.pathname);
  if (shared) {
    let handle = shared[1];
    try {
      handle = decodeURIComponent(shared[1]);
    } catch {
      /* malformed link: the profile view reports an unknown collector */
    }
    history.replaceState(null, '', '/' + (location.hash || href('collector', { handle })));
  }
  // Výloha (server/showcase.mjs): /s/<token> opens the shared collection.
  const sharedShowcase = /^\/s\/([A-Za-z0-9_-]{16,32})\/?$/.exec(location.pathname);
  if (sharedShowcase) history.replaceState(null, '', '/' + (location.hash || href('showcase', { t: sharedShowcase[1] })));
  const sharedLot = /^\/lot\/([a-zA-Z0-9_-]{4,24})\/?$/.exec(location.pathname);
  if (sharedLot) {
    history.replaceState(null, '', '/' + (location.hash || href('lot', { slug: sharedLot[1] })));
  }
  // Boot asks the server as few times in a row as it can: the extension module, the dictionary and
  // the session go together, then everything that only needs the session goes together.
  const extLoad = import('./v2.js').catch(() => null);
  document.documentElement.lang = state.lang;
  const langLoad = loadLang();
  try {
    const [, user] = await Promise.all([langLoad, api('start', { lang: state.lang })]);
    if (user.moveTo && (await import('./move.js').then((m) => m.leave(user.moveTo)).catch(() => false))) return;
    ext = (await extLoad)?.default || {};
    ext.init?.(appContext);
    state.user = user;
    if (!user.member && !localStore('poke-guest') && !location.hash)
      history.replaceState(null, '', '#c-interests?welcome=1');
    if (!user.member && ['login','register'].includes(route().name)) {
      // The form can open immediately even when optional catalogue services are unavailable.
      state.featured ||= { cards: [] };
      fetch('/assets/featured.json', { priority: 'low' }).then((r) => r.ok ? r.json() : null).then((featured) => {
        if (featured) { state.featured = featured; state.art = featured.images || {}; }
      }).catch(() => {});
      return render();
    }
    let wish;
    [state.opts, state.featured, wish] = await Promise.all([
      api('options'),
      fetch('/assets/featured.json', { cache: 'no-cache' })
        .then((r) => (r.ok ? r.json() : { cards: [] }))
        .catch(() => ({ cards: [] })),
      api('wish-count').catch(() => ({unread:0})),
      setLang(state.user.lang || state.lang),
      loadSpaces(),
    ]);
    optionsGame = spaceLink.headers['X-Collector-Game'] || '';
    state.art = state.featured.images || {};
    setCounts(wish);
    restoreSpace();
    await render();
  } catch (error) {
    if (!ext.init) (ext = (await extLoad)?.default || {}), ext.init?.(appContext);
    // The dictionary may still be on its way when the session request fails first.
    await langLoad.catch(() => {});
    document.body.classList.add('auth-page');
    $('#shell').innerHTML = '<main id="main" class="page"></main>';
    if (navigator.onLine !== false && !(error instanceof TypeError)) {
      $('#main').innerHTML = empty(t('Služba neodpovídá','Service unavailable'),message(error),
        action('reconnect',label('refresh',t('Zkusit znovu','Try again')),'btn btn-primary'),'info');
      return;
    }
    try {
      await offlineCatalogue();
    } catch {
      $('#main').innerHTML = empty(
        // The device may well be online while only the server is out of reach.
        navigator.onLine === false ? t('Jsi offline', 'You are offline') : t('Server není dostupný', 'Server unreachable'),
        t('Pro sbírku je potřeba spojení se serverem.', 'Your collection needs a connection to the server.'),
        action('reconnect', label('refresh', t('Připojit znovu', 'Reconnect')), 'btn btn-primary'),
        'offline',
      );
    }
  }
}
const albumId = () => {
  const saved = Number(localStore('poke-album'));
  return state.opts.albums.some((a) => a.id === saved) ? saved : state.opts.albums[0]?.id;
};
state.albumId = albumId;

/* ---------------- Search palette ---------------- */
const recent = () => {
  try {
    return JSON.parse(localStore('poke-recent') || '[]');
  } catch {
    return [];
  }
};
function remember(q) {
  if (!q) return;
  localStore('poke-recent', JSON.stringify([q, ...recent().filter((x) => x !== q)].slice(0, 6)));
}
function openSearch() {
  // An own collection searches its items on its Items screen.
  if (isOwn()) {
    const there = route().name === 'c-items';
    if (!there) location.hash = href('c-items');
    // The search box of the filter bar (one chip on a phone, opened by openListSearch), once the
    // list is really on screen, also on a slow answer (U02).
    const started = Date.now();
    const ready = () =>
      route().name === 'c-items' && $('#main')?.getAttribute('aria-busy') !== 'true' && $('#main [data-view="c-items"]')
        ? openListSearch()
        : Date.now() - started < 8000 && setTimeout(ready, 60);
    setTimeout(ready, there ? 0 : 60);
    return;
  }
  const d = $('#search');
  d.setAttribute('aria-label', t('Hledat', 'Search'));
  d.innerHTML =
    '<div class="palette"><div class="palette-bar"><form data-form="search" class="searchbox" role="search">' +
    icon('search', 20) +
    '<input class="input" name="q" type="search" enterkeyhint="search" autocomplete="off" spellcheck="false" aria-controls="palette-results" placeholder="' +
    t('Název nebo číslo karty…', 'Card name or number…') +
    '"></form>' +
    action('search-close', t('Zavřít', 'Close'), 'btn btn-ghost btn-sm') +
    '</div><div class="palette-body" id="palette-results" role="listbox"></div></div>';
  paletteIdle();
  d.showModal();
  $('input', d).focus();
}
function paletteIdle() {
  const list = recent();
  const sample = ['Pikachu', 'Charizard', 'Umbreon', '151', 'Mega'];
  $('#palette-results').innerHTML =
    (list.length
      ? '<p class="palette-label">' + t('Nedávno hledané', 'Recent') + '</p><div class="palette-hint">' +
        list.map((x) => '<button type="button" class="pill-link" data-action="palette-fill" data-q="' + e(x) + '">' + icon('clock', 14) + e(x) + '</button>').join('') +
        '</div>'
      : '') +
    '<p class="palette-label">' + t('Zkuste', 'Try') + '</p><div class="palette-hint">' +
    sample.map((x) => '<button type="button" class="pill-link" data-action="palette-fill" data-q="' + e(x) + '">' + e(x) + '</button>').join('') +
    '</div><p class="palette-label">' + t('Tip', 'Tip') + '</p><p class="fineprint">' +
    t('Hledej i podle čísla, např. „199/165“ nebo „Pikachu 160“ – stejné názvy rozliší edice a číslo.', 'Search by number too, e.g. “199/165” or “Pikachu 160” – identical names are told apart by set and number.') +
    '</p>';
}
let searchTimer = 0,
  searchVersion = 0;
async function livesearch(raw) {
  const v = ++searchVersion;
  const box = $('#palette-results');
  if (!box) return;
  if (!raw.trim()) return paletteIdle();
  const q = raw.trim();
  const list = await api('cards?' + new URLSearchParams({ q, limit: 8 }));
  if (v !== searchVersion || !box.isConnected) return;
  const rows = list.rows;
  const needle = raw.trim().toLowerCase();
  const sets = state.opts.sets
    .filter((s) => (s.name + ' ' + s.code).toLowerCase().includes(needle))
    .slice(0, 3);
  box.innerHTML =
    (sets.length
      ? '<p class="palette-label">' + t('Edice', 'Expansions') + '</p>' +
        sets.map((s) => anchor('cards', { set: s.id }, '<span class="row-icon row-sym">' + setSymbol(s, 26) + '</span><span class="row-main"><span class="row-title">' + e(s.name) + '</span><span class="row-sub">' + e(s.code + ' · ' + s.series) + '</span></span>' + icon('right', 18), 'row', 'role="option"')).join('')
      : '') +
    '<p class="palette-label">' + t('Karty', 'Cards') + '</p>' +
    (rows.length
      ? rows.slice(0, 8).map((c) =>
          anchor('card', { id: c.id }, '<span class="row-thumb">' + photo(c) + '</span><span class="row-main"><span class="row-title">' + e(c.name) + '</span><span class="row-sub">' + setSymbol(c.set_id, 14) + e(c.code + ' · ' + c.number + ' · ' + c.set_name) + '</span></span>' + (c.copies ? '<span class="chip ok">' + f(c.copies) + '×</span>' : icon('right', 18)), 'row', 'role="option"'),
        ).join('') +
        (list.total > rows.length ? anchor('cards', { q }, label('search', t('Zobrazit všechny výsledky', 'Show all results') + ' (' + f(list.total) + ')'), 'btn btn-secondary btn-block palette-all') : '')
      : '<p class="fineprint">' + t('Nic jsme nenašli. Zkus jiný název nebo číslo.', 'Nothing found. Try another name or number.') + '</p>');
}

/* ---------------- Quick add sheet ---------------- */
let quickCard = null,
  quickDirty = false,
  quickMode = 'add';
const isQuickOpen = () => $('#dialog')?.open && $('#dialog [data-quick]');
async function renderQuick() {
  const c = await api('card?id=' + encodeURIComponent(quickCard));
  state.card = c;
  const body = $('#dialog .sheet-body');
  const html =
    '<div data-quick class="stack">' +
    '<div class="row" style="border:0;padding-top:0"><span class="row-thumb" style="width:56px">' + photo(c) + '</span><span class="row-main"><span class="row-title">' + e(c.name) + '</span><span class="row-sub">' + e(c.set_name + ' · ' + c.number) + '</span></span></div>' +
    (quickMode === 'pull'
      ? '<p class="fineprint pull-hint">' + icon('pack', 16) + t('Který tisk jsi vylosoval? Klepni na balíček u tisku.', 'Which printing did you pull? Tap the pack next to it.') + '</p>'
      : '') +
    printingsEditor(c, albumId()) +
    anchor('card', { id: c.id }, label('right', t('Otevřít detail karty', 'Open card details')), 'btn btn-secondary btn-block') +
    '</div>';
  if (body && isQuickOpen()) body.innerHTML = html;
  else modal(html, { title: quickMode === 'pull' ? t('Vylosoval jsem', 'I pulled this') : t('Přidat do sbírky', 'Add to collection') });
  if (state.bump) {
    $('#dialog [data-out="' + CSS.escape(state.bump) + '"]')?.classList.add('bump');
    state.bump = null;
  }
}
$('#dialog').addEventListener('close', () => {
  if (quickDirty) {
    quickDirty = false;
    render(true);
  }
});

/* ---------------- Confirm sheet ---------------- */
function ask(text, ok, danger = false) {
  return new Promise((resolve) => {
    let d = $('#confirm');
    if (!d) {
      d = document.createElement('dialog');
      d.id = 'confirm';
      d.className = 'sheet-dialog';
      document.body.append(d);
    }
    d.innerHTML =
      '<form method="dialog" class="sheet"><div class="sheet-grab"></div><div class="sheet-body" style="padding-top:20px"><h2>' +
      e(text) +
      '</h2><div class="sheet-foot" style="position:static;margin:20px 0 0;padding:0;border:0"><button class="btn btn-secondary" value="no">' +
      t('Zpět', 'Back') +
      '</button><button class="btn ' +
      (danger ? 'btn-danger' : 'btn-primary') +
      '" value="yes">' +
      e(ok) +
      '</button></div></div></form>';
    d.onclose = () => resolve(d.returnValue === 'yes');
    d.returnValue = '';
    d.showModal();
  });
}

/* ---------------- Actions ---------------- */
const optPrint = (owned = false) =>
  state.card.printings
    .filter((p) => !owned || p.qty > 0)
    .map((p) => [p.id, [p.variant, p.edition].filter(Boolean).join(' · ')]);
function formModal(title, form, content, submit, extra = '') {
  modal(
    '<form data-form="' + form + '" class="form-grid" ' + extra + '>' + content +
      '<p class="form-error" role="alert"></p><div class="sheet-foot"><button class="btn btn-primary btn-lg">' + submit + '</button></div></form>',
    { title },
  );
}
/** The listing dialog shows what is already listed, so saving again does not lose the price. */
function listingForm(fillTerms) {
  const form = document.querySelector('#dialog form[data-form="listing"]');
  const mine = state.card.listings || [];
  const fill = () => {
    const kind = form.elements.kind.value;
    const l = mine.find((x) => x.printing_id === form.elements.printing.value && x.kind === kind);
    form.elements.qty.value = l?.qty || 1;
    form.querySelector('.list-terms').hidden = kind !== 'offer';
    fillTerms(form, l);
  };
  if (mine.length) {
    const first = mine.find((x) => x.kind === 'offer') || mine[0];
    form.elements.printing.value = first.printing_id;
    form.elements.kind.value = first.kind;
  }
  form.addEventListener('change', (ev) => ['printing', 'kind'].includes(ev.target.name) && fill());
  fill();
}
/* ---------------- Binders ---------------- */
let albumRows = [];
const albumCount = (n) => (n ? f(n) + ' ' + cardsWord(n) : t('Prázdné', 'Empty'));
async function albumsSheet() {
  albumRows = await api('albums');
  modal(
    '<div class="action-list">' +
      albumRows
        .map((a) =>
          action(
            'album-edit',
            '<span class="row-icon">' + icon('binder', 18) + '</span><span class="row-main"><span class="row-title">' + e(a.name) + '</span><span class="row-sub">' + albumCount(a.cards) + '</span></span>' + icon('edit', 18),
            'row',
            'data-id="' + a.id + '" aria-label="' + e(t('Upravit album', 'Edit binder') + ' ' + a.name) + '"',
          ),
        )
        .join('') +
      '</div><div class="sheet-foot">' +
      action('new-album', label('plus', t('Nové album', 'New binder')), 'btn btn-secondary btn-lg') +
      '</div>',
    { title: t('Alba', 'Binders') },
  );
}
function albumEdit(id) {
  const a = albumRows.find((x) => x.id === id);
  if (!a) return albumsSheet();
  const last = albumRows.length < 2;
  modal(
    '<form data-form="album-rename" class="form-grid"><input type="hidden" name="album" value="' + a.id + '">' +
      field(t('Název alba', 'Binder name'), input('name', 'text', 'required maxlength="70" autocomplete="off" value="' + e(a.name) + '"')) +
      '<p class="muted" style="margin:0">' + albumCount(a.cards) + (last ? ' · ' + t('Poslední album smazat nejde.', 'Your last binder cannot be deleted.') : '') + '</p>' +
      '<p class="form-error" role="alert"></p><div class="sheet-foot">' +
      (last ? '' : action('album-delete', label('trash', t('Smazat', 'Delete')), 'btn btn-danger btn-lg', 'data-id="' + a.id + '"')) +
      '<button class="btn btn-primary btn-lg">' + t('Uložit', 'Save') + '</button></div></form>',
    { title: t('Upravit album', 'Edit binder') },
  );
}
async function albumDelete(id) {
  const a = albumRows.find((x) => x.id === id),
    others = albumRows.filter((x) => x.id !== id);
  if (!a || !others.length) return;
  if (!a.cards) {
    if (!(await ask(t('Smazat album „', 'Delete binder “') + a.name + t('“?', '”?'), t('Smazat album', 'Delete binder'), true))) return;
    return albumDeleted(await api('album-delete', { album: id }), a);
  }
  modal(
    '<form data-form="album-delete" class="form-grid"><input type="hidden" name="album" value="' + a.id + '">' +
      '<p style="margin:0">' + t('Karty z alba (', 'The cards in this binder (') + albumCount(a.cards) + t(') se přesunou i se stavem a poznámkami do vybraného alba. Pak se album smaže.', ') move with their condition and notes to the chosen binder. Then the binder is deleted.') + '</p>' +
      field(t('Přesunout do', 'Move to'), select('into', others.map((o) => [o.id, o.name]), others[0].id, '', t('Cílové album', 'Target binder'), 'required')) +
      '<p class="form-error" role="alert"></p><div class="sheet-foot">' +
      action('album-edit', t('Zpět', 'Back'), 'btn btn-secondary btn-lg', 'data-id="' + a.id + '"') +
      '<button class="btn btn-danger btn-lg">' + t('Přesunout a smazat', 'Move and delete') + '</button></div></form>',
    { title: t('Smazat „', 'Delete “') + a.name + t('“', '”') },
  );
}
async function albumDeleted(result, a) {
  state.opts = await api('options');
  if (localStore('poke-album') === String(a.id)) localStore('poke-album', null);
  close();
  const into = state.opts.albums.find((x) => x.id === result.into)?.name;
  offerUndo(result.moved && into ? t('Album smazáno, karty jsou v albu ', 'Binder deleted, cards moved to ') + into : t('Album smazáno', 'Binder deleted'), appContext);
  const r = route();
  if (r.q.album === String(a.id)) location.hash = href(r.name, { ...r.q, album: undefined, page: undefined });
  else render(true);
}
function download(name, data) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
function applyTheme(next) {
  localStore('poke-theme', next === 'system' ? null : next);
  if (next === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = next;
}
async function changeQuantity(btn) {
  const printing = btn.dataset.id,
    album = Number(btn.dataset.album),
    delta = Number(btn.dataset.delta);
  const out = document.querySelector('[data-out="' + CSS.escape(printing) + '"]');
  const shown = out ? Number(out.textContent) : null;
  if (out) {
    out.textContent = String(Math.max(0, shown + delta));
    out.setAttribute('aria-busy', 'true');
  }
  state.bump = printing;
  // One press is one operation (audit D05): a lost answer is asked again with the same key, which
  // the server recognises, so it never counts twice; a refused write puts the confirmed number back.
  const body = { printing, album, delta, key: crypto.randomUUID() };
  try {
    for (let attempt = 0; ; attempt++) {
      try {
        await api('holding', body);
        break;
      } catch (err) {
        const unsure = err instanceof TypeError || ['timeout', 'request_failed'].includes(err.message);
        if (!unsure || attempt >= 2) throw err;
        await new Promise((ok) => setTimeout(ok, 800 * (attempt + 1)));
      }
    }
  } catch (err) {
    if (out?.isConnected && shown != null) out.textContent = String(shown);
    state.bump = null;
    throw err;
  } finally {
    out?.removeAttribute('aria-busy');
  }
  if (isQuickOpen()) quickDirty = true;
  // Undo reverts exactly this step through the change history (Historie změn).
  offerUndo((delta > 0 ? t('Přidán kus', 'Copy added') : t('Odebrán kus', 'Copy removed')) + ' · ' + btn.dataset.label, appContext);
  // The new view must not throw away a note the collector is still writing on the same card.
  const draft = $('#main form[data-form="note"] textarea');
  const kept = draft && draft.value !== draft.defaultValue ? { card: draft.form.elements.card?.value, note: draft.value } : null;
  await refresh();
  const again = kept && $('#main form[data-form="note"] textarea');
  if (again && again.form.elements.card?.value === kept.card) again.value = kept.note;
}
/* "Vylosoval jsem": one more copy with origin "pack" through the V2 copies API; Undo removes
   exactly that copy again (copy-remove with reduce also lowers the holding). */
async function pullCopy(printing, album, name) {
  const { id } = await api('v2/copy', { printing, album, add: true, origin: 'pack' });
  state.bump = printing;
  if (isQuickOpen()) quickDirty = true;
  toast(t('Vylosováno', 'Pulled') + ' · ' + name, {
    action: {
      label: t('Vrátit', 'Undo'),
      run: async () => {
        await api('v2/copy-remove', { id, reduce: true });
        await refresh();
      },
    },
  });
  await refresh();
}
/** Tile action: adds straight away when the printing is clear, otherwise asks which one. */
async function quickPull(cardId) {
  const c = await api('card?id=' + encodeURIComponent(cardId));
  const owned = c.printings.filter((p) => p.qty > 0);
  const only = c.printings.length === 1 ? c.printings[0] : owned.length === 1 ? owned[0] : null;
  if (!only) {
    quickCard = cardId;
    quickMode = 'pull';
    return renderQuick();
  }
  const held = c.holdings.filter((h) => h.printing_id === only.id);
  const album = (held.find((h) => String(h.album_id) === route().q.album) || held[0])?.album_id || albumId();
  return pullCopy(only.id, album, c.name + ' · ' + [only.variant, only.edition].filter(Boolean).join(' · '));
}
async function clicked(btn) {
  const a = btn.dataset.action,
    id = btn.dataset.id;
  if (ext.actions?.[a]) return ext.actions[a](btn, appContext);
  if (a.startsWith('history-')) {
    const m = await historyMod();
    if (m.historyActions[a]) return m.historyActions[a](btn);
  }
  if (cardmarketActions[a]) return cardmarketActions[a](btn, appContext);
  if (journalActions[a]) return journalActions[a](btn, appContext);
  switch (a) {
    case 'menu':
      if (desktop()) return toggleRail();
      return setNav(!document.body.classList.contains('nav-open'));
    case 'rail':
      return desktop() ? toggleRail() : setNav(!document.body.classList.contains('nav-open'));
    case 'search':
      return openSearch();
    case 'search-close':
      return $('#search').close();
    case 'palette-fill': {
      const inp = $('#search input');
      inp.value = btn.dataset.q;
      inp.focus();
      return livesearch(inp.value);
    }
    case 'theme': {
      const order = ['system', 'light', 'dark'];
      const now = localStore('poke-theme') || 'system';
      applyTheme(order[(order.indexOf(now) + 1) % 3]);
      syncTheme();
      return toast(themeName());
    }
    case 'tip-close': {
      // One tip closes for good; the toast offers to switch all of them off.
      const el = btn.closest('.tip');
      closeTip(btn.dataset.key);
      el?.classList.add('is-leaving');
      setTimeout(() => el?.remove(), 240);
      return toast(t('Rada skryta', 'Tip hidden'), {
        action: {
          label: t('Skrýt všechny', 'Hide all'),
          run: () => {
            setTips(false);
            for (const x of document.querySelectorAll('.tip')) x.remove();
            toast(t('Rady jsou vypnuté. Zapneš je v profilu.', 'Tips are off. Turn them on in your profile.'));
          },
        },
      });
    }
    case 'set-tips':
      setTips(btn.dataset.value === 'on');
      return render(true);
    case 'set-jp':
      setJp(btn.dataset.value === 'on');
      if (btn.dataset.toast) toast(jpOn() ? t('Japonské karty jsou zapnuté', 'Japanese cards are on') : t('Japonské karty jsou vypnuté', 'Japanese cards are off'));
      return render(true);
    case 'set-theme':
      applyTheme(btn.dataset.value);
      syncTheme();
      return render(true);
    case 'language':
      return pickLanguage(btn);
    case 'set-lang':
      return switchLanguage(btn.dataset.value);
    case 'premium-dismiss': {
      localStore(btn.dataset.key, '1');
      btn.closest('[data-premium-survey]')?.remove();
      return;
    }
    case 'premium-interest': {
      if (!state.user?.member || globalThis.RarityfolioNative) return;
      const panel = btn.closest('[data-premium-survey]');
      if (!panel || panel.hasAttribute('aria-busy')) return;
      panel.setAttribute('aria-busy','true');
      try {
        const choice = btn.dataset.value === 'cancel' ? null : btn.dataset.value;
        await api('v2/collection/premium-interest', { choice });
        toast(choice ? t('Zájem zapsán. Nic neplatíš.', 'Interest recorded. No payment.') : t('Zájem odvolán', 'Preference removed'));
        if (panel.closest('#rf-limit')) panel.closest('dialog').close();
        else if (panel.hasAttribute('data-compact')) panel.remove();
        else if (panel.isConnected) await render(true);
      } finally {
        panel.removeAttribute('aria-busy');
      }
      return;
    }
    case 'guest':
      localStore('poke-guest', '1');
      return restartAt(marketReturn(route().q) ? '#trade' : '#dashboard');
    case 'toggle-password': {
      const inp = btn.parentElement.querySelector('input');
      const show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      btn.innerHTML = icon(show ? 'eyeoff' : 'eye', 18);
      btn.setAttribute('aria-pressed', String(show));
      return;
    }
    case 'detail-tab': {
      state.detailTab = btn.dataset.tab;
      const root = btn.closest('.panel');
      for (const b of root.querySelectorAll('[data-action=detail-tab]')) {
        const on = b === btn;
        b.classList.toggle('is-active', on);
        b.tabIndex = on ? 0 : -1;
        b.setAttribute('aria-selected', String(on));
      }
      for (const panel of root.querySelectorAll('[data-panel]')) panel.hidden = panel.dataset.panel !== state.detailTab;
      mountCharts(root);
      return;
    }
    case 'chart-range':
      return setRange(btn);
    case 'shop-continent': {
      const cont = btn.dataset.continent || 'EU';
      state.shopContinent = cont;
      localStore('poke-shop-continent', cont);
      const wrap = btn.closest('[data-shop-region]');
      if (!wrap || !state.card?.shops) return;
      for (const b of wrap.querySelectorAll('[data-action=shop-continent]')) {
        const on = b === btn;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', String(on));
      }
      const listEl = wrap.querySelector('[data-shop-list]');
      if (listEl) listEl.innerHTML = renderShopList(state.card.shops, cont);
      return;
    }
    case 'price-print': {
      state.histPrint = id;
      const p = state.card.printings.find((x) => x.id === id);
      const name = [p.variant, p.edition].filter(Boolean).join(' · ');
      for (const b of btn.parentElement.querySelectorAll('[data-action=price-print]')) {
        const on = b === btn;
        b.classList.toggle('is-active', on);
        b.setAttribute('aria-pressed', String(on));
      }
      const block = btn.closest('.tab-panel').querySelector('.chart-block');
      return updateChart(block, {
        label: state.card.name + ' ' + name,
        series: [{ key: id, label: name, cls: 's1', points: state.cardHistory.series[id] }],
      });
    }
    case 'close':
      return close();
    case 'section-more':
      return sectionMore(btn.dataset.section);
    case 'reload':
      return render();
    case 'reconnect':
      return boot();
    case 'catalog-filters':
      return openCatalogueFilters();
    case 'filter-search':
      return openListSearch();
    case 'pick-sort':
      return pickSort(btn);
    case 'pick-filter':
      return pickFilter(btn);
    case 'filter-reset':
      return filterAction(a);
    case 'set-picker':
      return openSetPicker();
    case 'set-pick-series':
      return filterSetPicker(btn.dataset.series);
    case 'camera-shutter':
      return (await scanMods()).cam.captureCard();
    case 'scan-opts': {
      const box = document.getElementById('scan-opts');
      if (!box) return;
      box.hidden = !box.hidden;
      btn.setAttribute('aria-expanded', String(!box.hidden));
      if (!box.hidden) box.querySelector('select, input')?.focus();
      return;
    }
    case 'dismiss':
      return btn.closest('[data-dismiss]')?.remove();
    case 'capture-file':
      return document.getElementById(btn.dataset.input)?.click();
    case 'quick-add':
      quickCard = id;
      quickMode = 'add';
      return renderQuick();
    case 'quick-pull':
      return quickPull(id);
    case 'scan-alts': {
      const alts = $('#scan-alts');
      if (!alts) return;
      alts.open = true;
      return alts.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    }
    case 'pull':
      return pullCopy(id, Number(btn.dataset.album), (state.card?.name ? state.card.name + ' · ' : '') + btn.dataset.label);
    case 'quantity':
      return changeQuantity(btn);
    case 'remove-printing': {
      const n = Number(btn.dataset.qty);
      if (!(await ask(t('Odebrat všech {0} kusů tohoto tisku z alba?', 'Remove all {0} copies of this printing from the binder?', [n]), t('Odebrat', 'Remove'), true)))
        return;
      await api('remove-printing', { album: Number(btn.dataset.album), printing: id, expected: n });
      if (isQuickOpen()) quickDirty = true;
      offerUndo(t('Tisk odebrán z alba', 'Printing removed from binder'), appContext);
      return refresh();
    }
    case 'refresh-prices': {
      const result = await api('refresh-prices', { card: btn.dataset.card || state.card.id });
      toast(
        result.cached
          ? t('Ceny byly ověřeny během posledních 6 hodin.', 'Prices were checked in the last 6 hours.')
          : result.matched
            ? t('Ceny aktualizovány', 'Prices updated')
            : t('Zdroj zatím neuvádí cenu tohoto tisku.', 'The source lists no matching price yet.'),
      );
      return render(true);
    }
    case 'watch':
    case 'unwatch':
      await api('watch', { kind: btn.dataset.kind, target: id, on: a === 'watch' });
      toast(a === 'watch' ? t('Přidáno do Radaru', 'Added to Radar') : t('Odebráno z Radaru', 'Removed from Radar'));
      return render(true);
    case 'albums':
      return albumsSheet();
    case 'album-edit':
      return albumEdit(Number(btn.dataset.id));
    case 'album-delete':
      return albumDelete(Number(btn.dataset.id));
    case 'new-album':
      return formModal(
        t('Nové album', 'New binder'),
        'album',
        field(t('Název alba', 'Binder name'), input('name', 'text', 'required maxlength="70" autocomplete="off" placeholder="' + t('Např. Scarlet & Violet', 'e.g. Scarlet & Violet') + '"')),
        t('Vytvořit album', 'Create binder'),
      );
    case 'price-sources':
      return modal(viewsMod.priceSources?.(state.card) || '', { title: t('Ceny podle zdroje', 'Prices by source') });
    case 'card-actions':
      return cardActions();
    case 'wish-dialog':
      return formModal(
        t('Hlídat cenu tisku', 'Watch a printing'),
        'wish-card',
        field(t('Tisk', 'Printing'), select('printing', optPrint(), '', '', '', 'required')) +
          field(
            t('Upozornit při slevě alespoň', 'Alert at a discount of'),
            select('discount', [[5, '5 %'], [10, '10 %'], [20, '20 %'], [30, '30 %']], 10),
          ),
        label('heart', t('Přidat do wishlistu', 'Add to wishlist')),
      );
    case 'track-dialog':
      return formModal(
        t('Sledovat v Radaru', 'Track in Radar'),
        'track',
        field(t('Tisk', 'Printing'), select('target', optPrint(), '')),
        label('radar', t('Sledovat cenu', 'Track price')),
      );
    case 'list-dialog':
      if (!state.user.member) {
        close();
        location.hash = 'register';
        return;
      }
      const offerFields = await offersMod();
      formModal(
        t('Nabídnout nebo hledat', 'Offer or request'),
        'listing',
        field(t('Tisk', 'Printing'), select('printing', optPrint(), '')) +
          '<div class="segmented full" role="radiogroup">' +
          ['offer', 'want']
            .map((k, i) => '<label class="choice" style="flex:1"><input type="radio" name="kind" value="' + k + '"' + (i ? '' : ' checked') + '><span style="width:100%;justify-content:center">' + (k === 'offer' ? t('Nabízím', 'Offering') : t('Hledám', 'Looking for')) + '</span></label>')
            .join('') +
          '</div>' +
          field(t('Počet kusů', 'Copies'), input('qty', 'number', 'min="1" max="9999" value="1" required inputmode="numeric"')) +
          '<div class="list-terms">' +
          offerFields.termFields() +
          '</div>',
        t('Uložit', 'Save'),
      );
      listingForm(offerFields.fillTerms);
      return;
    case 'grade-dialog':
      if (!optPrint(true).length)
        return toast(t('Nejdřív přidej kus do sbírky.', 'Add a copy to your collection first.'));
      return formModal(
        t('Přidat certifikát', 'Add certificate'),
        'grade',
        field(t('Tisk', 'Printing'), select('printing', optPrint(true), '')) +
          '<div class="split">' +
          field(t('Společnost', 'Company'), input('company', 'text', 'placeholder="PSA / CGC / BGS" required list="grade-companies"')) +
          field(t('Známka', 'Grade'), input('grade', 'text', 'required placeholder="10"')) +
          '</div><datalist id="grade-companies"><option value="PSA"><option value="CGC"><option value="BGS"><option value="SGC"></datalist>' +
          field(t('Číslo certifikátu', 'Certificate number'), input('certificate', 'text', 'required')) +
          field(t('Fotografie (nepovinné)', 'Photo (optional)'), input('file', 'file', 'accept="image/jpeg,image/png"'), t('JPG nebo PNG do 2,5 MB', 'JPG or PNG up to 2.5 MB')),
        t('Uložit certifikát', 'Save certificate'),
      );
    case 'ungrade':
      if (await ask(t('Odpojit certifikát od kusu?', 'Detach this certificate?'), t('Odpojit', 'Detach'), true)) {
        await api('ungrade', { id: Number(id) });
        toast(t('Certifikát odpojen', 'Certificate detached'));
        await render(true);
      }
      return;
    case 'export':
      download('Rarityfolio-inventory.json', JSON.stringify(await api('inventory'), null, 2));
      return toast(t('Inventář stažen', 'Inventory downloaded'));
    case 'logout': {
      // This device stops getting the account's notifications (other devices keep theirs), and
      // the page starts anew so nothing of the account stays in memory: live-scan history and
      // previews, Pokédex counts, the open card (audit N03).
      const sub = await navigator.serviceWorker
        ?.getRegistration('/')
        .then((r) => r?.pushManager?.getSubscription())
        .catch(() => null);
      await api('logout', sub ? { endpoint: sub.endpoint } : {});
      await sub?.unsubscribe().catch(() => {});
      localStore('poke-guest', null);
      return restartAt('#login');
    }
    case 'account-delete':
      return formModal(
        t('Smazat účet', 'Delete account'),
        'account-delete',
        '<p class="muted" style="margin:0">' +
          t(
            'Smaže se celá sbírka, alba, fotky, wishlist, nabídky, veřejný profil i nastavení. Nedá se to vrátit. Dokončené výměny zůstanou druhé straně bez tvého jména. Před smazáním si můžeš sbírku exportovat v Gradingu a exportu.',
            'Your whole collection, binders, photos, wishlist, listings, public profile and settings are deleted. This cannot be undone. Finished trades stay for the other member without your name. You can export your collection first under Grading & export.',
          ) +
          '</p>' +
          (state.user?.member
            ? field(t('Heslo pro potvrzení', 'Password to confirm'), input('password', 'password', 'required maxlength="256" autocomplete="current-password"'))
            : '<label class="check-row" style="display:flex;gap:10px"><input type="checkbox" name="confirm" required><span>' + t('Ano, smazat sbírku v tomto prohlížeči', 'Yes, delete the collection in this browser') + '</span></label>'),
        t('Smazat natrvalo', 'Delete permanently'),
      );
    case 'recover-open':
      return formModal(
        t('Obnovit heslo', 'Reset password'),
        'reset-password',
        '<p class="muted" style="margin:0">' +
          t('Zadej své jméno sběratele, jednorázový kód obnovy a nové heslo.', 'Enter your handle, one-time recovery code and a new password.') +
          '</p>' +
          field(t('Jméno sběratele', 'Collector handle'), input('handle', 'text', 'required minlength="3" maxlength="40" autocomplete="username" autocapitalize="none"')) +
          field(t('Kód obnovy', 'Recovery code'), input('code', 'text', 'required maxlength="64" placeholder="PK-XXXX-XXXX-XXXX-XXXX" autocomplete="off" autocapitalize="characters"')) +
          field(t('Nové heslo', 'New password'), input('password', 'password', 'required minlength="' + MIN_PASSWORD + '" maxlength="256" autocomplete="new-password" placeholder="' + t('Alespoň {0} znaků', 'At least {0} characters', [MIN_PASSWORD]) + '"')),
        t('Nastavit nové heslo', 'Set new password'),
      );
    case 'password-open':
      return formModal(
        t('Změnit heslo', 'Change password'),
        'password',
        field(t('Současné heslo', 'Current password'), input('current', 'password', 'required maxlength="256" autocomplete="current-password"' + (state.user?.givenPassword ? ' value="' + e(state.user.givenPassword) + '"' : ''))) +
          field(t('Nové heslo', 'New password'), input('password', 'password', 'required minlength="' + MIN_PASSWORD + '" maxlength="256" autocomplete="new-password" placeholder="' + t('Alespoň {0} znaků', 'At least {0} characters', [MIN_PASSWORD]) + '"')) +
          '<p class="fineprint">' + t('Na ostatních zařízeních se pak přihlásíš znovu.', 'You will sign in again on your other devices.') + '</p>',
        t('Nastavit nové heslo', 'Set new password'),
      );
    case 'recovery-rotate': {
      if (state.user?.hasRecovery && !(await ask(t('Starý kód přestane platit. Vygenerovat nový?', 'The old code will stop working. Generate a new one?'), t('Vygenerovat', 'Generate')))) return;
      const r = await api('recovery-code', {});
      if (state.user) state.user.hasRecovery = true;
      showRecoveryCode(r.recoveryCode);
      return;
    }
    case 'recovery-copy': {
      const code = btn.dataset.code || '';
      try {
        await navigator.clipboard.writeText(code);
        recoveryCodeSaved();
        toast(t('Kód zkopírován', 'Code copied'));
      } catch {
        toast(code);
      }
      return;
    }
    case 'wish-remove':
    case 'wish-seen':
      await api('wishlist', a === 'wish-remove' ? { action: 'remove', ids: [id] } : { action: 'seen', source: id });
      setCounts(await api('wish-count'));
      syncBadges();
      return render(true);
    case 'del-listing':
      await api('listing', { printing: id, kind: btn.dataset.kind, qty: 0 });
      return render(true);
    case 'settle':
      if (await ask(t('Potvrdit změnu stavu výměny?', 'Confirm this trade update?'), t('Potvrdit', 'Confirm'), btn.dataset.kind !== 'accept')) {
        await api('settle', { id: Number(id), action: btn.dataset.kind });
        toast(t('Výměna aktualizována', 'Trade updated'));
        await render(true);
      }
      return;
  }
}
/**
 * The code of a new account waits in this tab until its owner has seen it. It used to open while the
 * app was moving to the first screen, and that change of address closed it at once, unread.
 */
let recoveryCode = '';
function keepRecoveryCode(code) {
  recoveryCode = code;
  try {
    sessionStorage.setItem('rf-recovery', code);
  } catch {
    /* no storage: kept in memory */
  }
}
/** After a screen is drawn: shows the waiting code, except over the first question ("What do you collect?"). */
function offerRecoveryCode(name) {
  if (!state.user?.member || ['c-interests', 'scanner'].includes(name) || $('#dialog').open) return;
  let code = recoveryCode;
  try {
    code ||= sessionStorage.getItem('rf-recovery') || '';
  } catch {
    /* no storage */
  }
  if (code) showRecoveryCode(code);
}
function recoveryCodeSaved() {
  recoveryCode = '';
  try {
    sessionStorage.removeItem('rf-recovery');
  } catch {
    /* no storage */
  }
}
function showRecoveryCode(code) {
  modal(
    '<div class="stack">' +
      '<p class="muted">' +
      t(
        'Ulož si tento jednorázový kód na bezpečné místo (např. do správce hesel). Zobrazuje se jen teď — pomůže ti obnovit účet, kdybys zapomněl heslo.',
        'Save this one-time code somewhere safe (e.g. a password manager). It is shown only once and lets you recover your account if you forget your password.',
      ) +
      '</p><div class="recovery-code"><code>' +
      e(code) +
      '</code>' +
      action('recovery-copy', label('check', t('Kopírovat', 'Copy'), 15), 'btn btn-secondary btn-sm', 'data-code="' + e(code) + '"') +
      '</div><div class="sheet-foot"><button type="button" class="btn btn-primary" data-close data-recovery-saved>' +
      t('Mám uloženo', 'I saved it') +
      '</button></div></div>',
    { title: t('Kód pro obnovu účtu', 'Account recovery code') },
  );
}
function toggleRail() {
  const on = document.body.classList.toggle('nav-rail');
  localStore('poke-rail', on ? '1' : null);
}
async function cardActions() {
  // The menu acts on the card on screen (audit D04): the quick-add sheet or a late answer may have
  // left another card in state.card.
  const shown = $('#main [data-card-id]')?.dataset.cardId;
  if (shown && state.card?.id !== shown) state.card = await api('card?id=' + encodeURIComponent(shown));
  const c = state.card;
  const item = (act, ic, title, sub, attrs = '') =>
    action(act, '<span class="row-icon">' + icon(ic, 18) + '</span><span class="row-main"><span class="row-title">' + title + '</span><span class="row-sub">' + sub + '</span></span>' + icon('right', 18), 'row', attrs);
  // A link row like item(): AI grading opens its own full-screen guide.
  const grade = can('grading')
    ? anchor(
        'centering',
        { card: c.id },
        '<span class="row-icon">' + icon('scan', 18) + '</span><span class="row-main"><span class="row-title">' + t('Ohodnotit kartu (AI)', 'Grade the card (AI)') + '</span><span class="row-sub">' + t('Centrování, rohy a odhad známky', 'Centering, corners and a grade estimate') + '</span></span>' + icon('right', 18),
        'row',
      )
    : '';
  modal(
    '<div class="action-list">' +
      item('wish-dialog', 'heart', 'Wishlist', t('Upozornění na výhodnou nabídku', 'Alert me about a good deal')) +
      item('track-dialog', 'radar', t('Sledovat v Radaru', 'Track in Radar'), t('Vývoj ceny vybraného tisku', 'Price trend of a printing')) +
      item('list-dialog', 'trade', t('Nabídnout nebo hledat', 'Offer or request'), t('Zveřejnit pro výměny', 'List it for trading')) +
      grade +
      item('grade-dialog', 'award', t('Přidat certifikát', 'Add certificate'), t('PSA, CGC a další', 'PSA, CGC and more')) +
      item('refresh-prices', 'refresh', t('Ověřit ceny u zdroje', 'Check prices at source'), t('Nejvýše jednou za 6 hodin', 'At most once per 6 hours'), 'data-card="' + e(c.id) + '"') +
      '</div>',
    { title: c.name },
  );
}

/** The owner of an account whose password was set for them reads it here until they pick their own. */
const givenPasswordNote = (password) =>
  '<section class="panel rf-storage" data-given-password><strong>' +
  t('Tvoje heslo je teď {0}', 'Your password is now {0}', ['<code>' + e(password) + '</code>']) +
  '</strong><p>' +
  t('Nastavili jsme ho testerům, sbírka zůstala beze změny. Změň si ho prosím na vlastní.', 'We set it for our testers; your collection has not changed. Please pick one of your own.') +
  '</p>' +
  action('password-open', t('Změnit heslo', 'Change password'), 'btn btn-primary btn-sm') +
  '</section>';

/* ---------------- Forms ---------------- */
async function submitted(form) {
  const b = Object.fromEntries(new FormData(form)),
    k = form.dataset.form;
  if (ext.forms?.[k]) return ext.forms[k](b, form, appContext);
  if (k.startsWith('history-')) {
    const m = await historyMod();
    if (m.historyForms[k]) return m.historyForms[k](b, form);
  }
  const nav = (n, q) => {
    const h = href(n, q);
    if (location.hash === h) render(true);
    else location.hash = h;
  };
  if (k === 'search') {
    const q = (b.q || '').trim();
    remember(q);
    const hits = /\d/.test(q) ? (await api('cards?' + new URLSearchParams({ q, limit: 2 }))).rows : [];
    $('#search').close();
    // An exact name + number match opens the card straight away.
    if (hits.length === 1) return nav('card', { id: hits[0].id });
    return nav('cards', { q });
  }
  if (k === 'compare') return nav('products', { first: b.first, second: b.second });
  if (k === 'advisor') return nav('products', { id: route().q.id, target: b.target });
  if (k === 'identify-filter') return nav('unidentified', { q: b.q });
  if (k === 'identify-search')
    return nav('unidentified', { ...route().q, q: b.q, set: b.set, series: b.series, results: 1 });
  if (k === 'identify-save') {
    const row = route().q;
    await api('assign-source', {
      source_card: row.source_card,
      source_variant: Number(row.source_variant),
      source_lang: Number(row.source_lang),
      printing: b.printing,
      qty: Number(b.qty),
      album: Number(b.album),
      request_key: form.dataset.key,
      expected_remaining: Number(form.dataset.remaining),
    });
    toast(t('Kusy přidány do alba', 'Copies added to the binder'));
    return nav('unidentified', { q: row.filter, page: row.from });
  }
  if (k === 'wish-filter') return nav('wishlist', { ...b, tab: route().q.tab });
  if (k === 'wish-approve' || k === 'wish-card') {
    const ids = k === 'wish-card' ? [b.printing] : new FormData(form).getAll('ids');
    if (!ids.length || !ids[0]) return toast(t('Vyber alespoň jeden tisk.', 'Select at least one printing.'));
    await api('wishlist', { action: 'approve', ids, discount: Number(b.discount || 10) });
    setCounts(await api('wish-count'));
    syncBadges();
    close();
    toast(t('Přidáno do wishlistu', 'Added to wishlist'));
    return render(true);
  }
  if (k === 'catalog-search') return nav(route().name, { ...route().q, q: b.q, page: undefined });
  if (k === 'catalog-filters') {
    close();
    // Missing cards are not in any binder: the binder filter only applies to owned cards.
    if (b.mode === 'missing') b.album = '';
    return nav(route().name, { ...route().q, ...b, page: undefined });
  }
  if (k === 'scan-add') {
    const qty = Number(b.qty),
      album = Number(b.album),
      printing = b.printing;
    if (!printing) return packMod?.askPrinting(form);
    if (!form.elements.qty.reportValidity()) return;
    // One copy can carry the scanned photo and its origin (V2 copy details); the rest are plain.
    const shot = b.photo ? (await scanMods()).flow.scanPhoto(state.scanCard.id) : null;
    // One press of "Add" is one intent (audit D06): a copy created by an earlier, interrupted try of
    // this form is reused, the rest goes with the form's own key (the server counts it once), and
    // the photo is reported for what it is.
    const intent = printing + '|' + album + '|' + qty;
    if (form.dataset.intent !== intent) {
      form.dataset.intent = intent;
      delete form.dataset.copy;
      delete form.dataset.photo;
      form.dataset.key = crypto.randomUUID();
    }
    let copy = Number(form.dataset.copy) || null;
    if (!copy && state.user?.member && (shot || b.origin)) {
      copy = await api('v2/copy', { printing, album, add: true, origin: b.origin || null })
        .then((r) => r.id)
        .catch((err) => {
          // No answer (timeout, connection lost): the copy may or may not exist. Adding the full
          // count on top could add one card too many, so stop here and let the user look.
          if (err?.message === 'timeout' || err instanceof TypeError) throw new Error('timeout');
          return null; // refused by the server: the copies are added as plain ones below
        });
      if (copy) form.dataset.copy = String(copy);
      else form.dataset.copy = '0';
    }
    let photoSaved = form.dataset.photo === '1';
    if (copy && shot && !photoSaved) {
      photoSaved = await api('v2/copy-photo', { id: copy, photo: shot.b64 })
        .then(() => true)
        .catch(() => false);
      if (photoSaved) form.dataset.photo = '1';
    }
    const rest = copy ? qty - 1 : qty;
    if (rest) await api('holding', { printing, album, delta: rest, key: form.dataset.key });
    // Done: the next press of the same form is a new, deliberate addition.
    delete form.dataset.intent;
    localStore('poke-album', String(album));
    if (b.origin != null) localStore('poke-origin', b.origin || null);
    const name = state.scanCard.name + ' · ' + form.querySelector('input[name=printing]:checked').closest('label').textContent.replace(/\s*\d+×$/, '');
    toast(t('Přidáno', 'Added') + ' · ' + name + (copy && shot ? ' · ' + (photoSaved ? t('s fotkou', 'with photo') : t('fotka se neuložila, přidej ji v detailu kusu', 'photo not saved, add it in the copy details')) : ''), {
      tone: copy && shot && !photoSaved ? 'error' : undefined,
      action: {
        label: t('Vrátit', 'Undo'),
        run: async () => {
          if (copy) await api('v2/copy-remove', { id: copy, reduce: true });
          if (rest) await api('holding', { printing, album, delta: -rest, key: crypto.randomUUID() });
          await render(true);
        },
      },
    });
    if (copy && shot && photoSaved) shot.saved = true;
    // Stay on the card so the new count is visible; keep the chosen printing.
    if (route().q.print !== printing) return nav('scanner', { ...route().q, print: printing });
    return render(true);
  }
  if (k === 'scan-text') return (await scanMods()).flow.showMatches(b.text);
  if (k === 'register' || k === 'login') {
    const next = marketReturn(route().q);
    const res = await api(k, checkAuthForm(b, k === 'register'));
    const code = res.recoveryCode;
    delete res.recoveryCode;
    if (code) keepRecoveryCode(code);
    else recoveryCodeSaved();
    state.user = res;
    localStore('poke-guest', null);
    // A new account (or first sign-in with an empty collection) starts with the guided onboarding hub.
    const obKey = 'poke-onboarded:' + (state.user.handle || state.user.id);
    let showWelcome = k === 'register';
    // Options, dictionary, the account's own collections and the onboarding check go together.
    const [opts, , , dash, interests] = await Promise.all([
      api('options'),
      setLang(state.user.lang),
      loadSpaces(),
      !next && !showWelcome && !localStore(obKey) ? api('dashboard').catch(() => null) : null,
      next ? null : api('v2/collections/interests').catch(() => null),
    ]);
    state.opts = opts;
    if (dash && (dash.totals?.copies || 0) === 0) showWelcome = true;
    toast(k === 'register' ? t('Účet vytvořen. Vítej!', 'Account created. Welcome!') : t('Vítej zpět, ', 'Welcome back, ') + (k === 'login' ? state.user.handle : ''));
    shellKey = '';
    if (next) {
      // Replace the credential screen so Back returns to the original search.
      history.replaceState(history.state, '', href(...next));
      return render();
    }
    localStore(obKey, '1');
    // Keep the guest’s chosen collection on registration. Never carry it into somebody else’s account.
    if (showWelcome && interests && !interests.done) await nav('c-interests', { welcome: 1 });
    else await nav('dashboard', { sp: preferredSpace(k === 'register' ? activeSpace().key : '') });
    return;
  }
  if (k === 'account-delete') {
    await api('account/delete', state.user?.member ? { password: b.password || '' } : { confirm: !!b.confirm });
    close();
    localStore('poke-guest', null);
    try {
      sessionStorage.setItem('rf-flash', t('Účet byl smazán', 'Your account was deleted'));
    } catch {
      /* no storage: no message */
    }
    return restartAt('#login');
  }
  if (k === 'password') {
    state.user = await api('password', b);
    close();
    toast(t('Heslo změněno', 'Password updated'));
    return render(true);
  }
  if (k === 'reset-password') {
    const res = await api('reset-password', b);
    const code = res.recoveryCode;
    delete res.recoveryCode;
    state.user = res;
    localStore('poke-guest', null);
    state.opts = await api('options');
    await setLang(state.user.lang);
    close();
    shellKey = '';
    toast(t('Heslo změněno', 'Password updated'));
    await nav('dashboard', {});
    if (code) showRecoveryCode(code);
    return;
  }
  if (k === 'album') {
    const { id } = await api('album', b);
    state.opts = await api('options');
    localStore('poke-album', String(id));
  }
  if (k === 'album-rename') {
    await api('album-rename', { album: Number(b.album), name: b.name });
    state.opts = await api('options');
  }
  if (k === 'album-delete') {
    const a = albumRows.find((x) => x.id === Number(b.album)) || { id: Number(b.album) };
    return albumDeleted(await api('album-delete', { album: a.id, into: Number(b.into) }), a);
  }
  if (k === 'note') await api('note', { card: b.card || state.card.id, note: b.note });
  if (k === 'listing') {
    const { photo_off, ...listed } = b;
    const { readTerms, askPublish } = await offersMod();
    await api('listing', { ...listed, photo: undefined, ...(b.kind === 'offer' ? await readTerms(form) : {}), qty: Number(b.qty) });
    await askPublish(ask);
  }
  if (k === 'track') await api('watch', { kind: 'printing', target: b.target, on: true });
  if (k === 'grade') {
    let photoData = '',
      mime = '';
    if (b.file?.size) {
      if (b.file.size > 2500000) throw new Error('too_large');
      const data = await new Promise((ok, no) => {
        const fr = new FileReader();
        fr.onload = () => ok(fr.result);
        fr.onerror = no;
        fr.readAsDataURL(b.file);
      });
      photoData = data.split(',')[1];
      mime = b.file.type;
    }
    delete b.file;
    await api('grade', { ...b, photo: photoData, mime });
  }
  if (k === 'import') await api('admin/import', { source: b.source, rows: JSON.parse(await b.file.text()) });
  if (k === 'resolve') await api('admin/resolve', b);
  if (k === 'takedown') await api('v2/admin/takedown', b);
  if (k === 'takedown-remove') await api('v2/admin/takedown-remove', b);
  close();
  toast(k === 'note' ? t('Poznámka uložena', 'Note saved') : t('Uloženo', 'Saved'));
  return render(true);
}

/* ---------------- Global listeners ---------------- */
document.addEventListener('submit', async (ev) => {
  const form = ev.target;
  if (form.method === 'dialog') return;
  ev.preventDefault();
  const btn = ev.submitter;
  if (btn) btn.disabled = true;
  // A form with tools that print their own errors names the place for its own ([data-form-error]).
  const out = form.querySelector('[data-form-error]') || form.querySelector('.form-error');
  if (out) out.textContent = '';
  try {
    await submitted(form);
  } catch (err) {
    if (out) out.textContent = message(err);
    else toast(message(err), { tone: 'error' });
  } finally {
    if (btn) btn.disabled = false;
  }
});
document.addEventListener('click', async (ev) => {
  // Switching account modes is still one step in history. Keep only the handle.
  const mode = ev.target.closest('.auth-switch a');
  if (mode && !ev.metaKey && !ev.ctrlKey && !ev.shiftKey && !ev.altKey) {
    ev.preventDefault();
    if (mode.hasAttribute('aria-current') || $('.auth-form button[type=submit]:disabled, .auth-form .btn-primary:disabled')) return;
    const handle = $('.auth-form [name=handle]')?.value || '';
    history.replaceState(history.state, '', mode.getAttribute('href'));
    await render();
    const input = $('.auth-form [name=handle]');
    if (input) input.value = handle;
    return;
  }
  // "← Collection" on a card detail: when that list is the previous history entry, step back so
  // the list returns on the same page and scroll position.
  const back = ev.target.closest('a[data-back]');
  if (back && !ev.metaKey && !ev.ctrlKey && !ev.shiftKey && nav.i > 0 && entryHash.get(nav.i - 1) === back.getAttribute('href')) {
    ev.preventDefault();
    history.back();
    return;
  }
  const b = ev.target.closest('[data-action]');
  if (!b) {
    if (ev.target.closest('.sidebar a') && document.body.classList.contains('nav-open')) setNav(false);
    return;
  }
  if (b.tagName === 'A') ev.preventDefault();
  if (b.disabled) return;
  b.disabled = true;
  try {
    await clicked(b);
  } catch (err) {
    toast(message(err), { tone: 'error' });
  } finally {
    b.disabled = false;
  }
});
document.addEventListener('change', async (ev) => {
  const el = ev.target;
  if (ext.change?.(el, appContext)) return;
  if (el.name === 'origin-printing') return updateOriginFilter(el.value);
  if (el.closest('[data-form=catalog-filters]')) return countFiltered();
  if (el.name === 'catalog-order') {
    location.hash = href(route().name, { ...route().q, sort: el.value, page: undefined });
    return;
  }
  if (el.dataset.toggle === 'wish-page')
    el.form.querySelectorAll('[name=ids]').forEach((box) => (box.checked = el.checked));
  if (el.name === 'printing' && el.closest('[data-form=scan-add]')) packMod?.scanQuote();
  if (['album', 'qty', 'origin'].includes(el.name) && el.closest('[data-form=scan-add]')) packMod?.scanAddSummary();
  if (el.name === 'album-pick') {
    localStore('poke-album', el.value);
    return refresh();
  }
  if (el.name === 'shown-currency') {
    setShownCurrency(el.value);
    shellKey = '';
    return render(true);
  }
  if (el.name === 'ai-consent' && el.closest('[data-settings]')) {
    try {
      const r = await api('account/ai-consent', { granted: el.checked });
      if (state.user) state.user.aiConsent = r.aiConsent;
      toast(r.aiConsent ? t('AI rozpoznání zapnuto', 'AI recognition on') : t('AI rozpoznání vypnuto', 'AI recognition off'));
    } catch (err) {
      el.checked = !el.checked;
      toast(message(err), { tone: 'error' });
    }
    return;
  }
  if (el.name === 'visible' && el.closest('[data-settings]')) {
    try {
      state.user = await api('profile', { lang: state.lang, visible: el.checked });
      toast(el.checked ? t('Profil je veřejný pro výměny', 'Profile is public for trading') : t('Profil je soukromý', 'Profile is private'));
    } catch (err) {
      el.checked = !el.checked;
      toast(message(err), { tone: 'error' });
    }
    return;
  }
  if (el.id === 'scan-file') {
    const file = el.files[0];
    // The uploaded photo replaces the preview while it is being recognised.
    const { cam, flow } = await scanMods();
    if (file?.type.startsWith('image/')) {
      cam.freeze(URL.createObjectURL(file));
      // The stage owns this address and frees it with the next photo (camera.js resumeCamera).
      const still = document.querySelector('#scan-stage .scan-still');
      if (still) still.dataset.own = '1';
    }
    try {
      await flow.runScan(file);
    } catch (err) {
      toast(message(err), { tone: 'error' });
      const s = document.querySelector('#scan-status');
      if (s) s.textContent = t('Zkus jinou fotku nebo hledej podle názvu.', 'Try another photo or search by name.');
    } finally {
      el.value = ''; // the same file can be chosen again
    }
  }
});
document.addEventListener('input', (ev) => {
  const el = ev.target;
  if (el.closest('#search') && el.name === 'q') {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => livesearch(el.value).catch(() => {}), 180);
    return;
  }
  if (el.id === 'history-q') return histMod?.historyInput(el);
  if (el.id === 'set-pick-q') return filterSetPicker();
  if (el.name === 'password' && el.closest('[data-form=register]')) {
    const rule = el.closest('form').querySelector('[data-password-rule]');
    if (rule) {
      rule.textContent = passwordRule(el.value.length);
      rule.classList.toggle('is-ok', el.value.length >= MIN_PASSWORD);
    }
  }
  if (el.id === 'people-search')
    for (const p of document.querySelectorAll('[data-person]'))
      p.hidden = !p.dataset.person.includes(el.value.toLowerCase());
  if (el.id === 'set-filter') {
    const needle = el.value.trim().toLowerCase();
    let shown = 0;
    for (const tile of document.querySelectorAll('[data-set-name]')) {
      const hit = tile.dataset.setName.includes(needle);
      tile.hidden = !hit;
      shown += hit;
    }
    const n = document.querySelector('#set-count');
    if (n) n.textContent = f(shown);
    // A match among the announced sets opens their folded section.
    const later = document.querySelector('.announced-sets');
    if (later && needle) later.open = !!later.querySelector('[data-set-name]:not([hidden])');
  }
});
document.addEventListener(
  'error',
  (ev) => {
    const img = ev.target;
    if (!(img instanceof HTMLImageElement)) return;
    const src = img.getAttribute('src') || '';
    if (src.startsWith('/assets/card-fronts/') && src.endsWith('.thumb.webp')) {
      img.src = src.replace(/\.thumb\.webp$/, '.webp');
      return;
    }
    // A missing file shows the placeholder of its item type (set symbol, set, product, card).
    const sym = img.closest('.set-sym');
    if (sym) {
      sym.classList.add('is-ph');
      img.outerHTML = icon('layers', Math.round(sym.offsetWidth * 0.7) || 14);
      return;
    }
    img.outerHTML = placeholder(img.closest('.set-logo') ? 'set' : img.closest('.product-art') ? 'product' : 'card');
  },
  true,
);
document.addEventListener('keydown', (ev) => {
  if (ev.target.matches?.('[data-action=detail-tab]') && !ev.altKey && !ev.metaKey && !ev.ctrlKey) {
    const buttons = [...ev.target.closest('[role=tablist]').querySelectorAll('[role=tab]')];
    const i = buttons.indexOf(ev.target);
    const n = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: buttons.length - 1 }[ev.key];
    if (n !== undefined) {
      ev.preventDefault();
      const next = buttons[(n + buttons.length) % buttons.length];
      next.click();
      // The delegated click handler briefly disables the button during the update.
      requestAnimationFrame(() => next.focus({ preventScroll: true }));
      return;
    }
  }
  const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(ev.target.tagName);
  if ((ev.key === '/' && !typing) || ((ev.metaKey || ev.ctrlKey) && ev.key.toLowerCase() === 'k')) {
    if (!state.user || document.body.classList.contains('auth-page')) return;
    ev.preventDefault();
    if (!$('#search').open) openSearch();
    return;
  }
  // ⌘Z / Ctrl+Z outside text fields and dialogs: undo the latest collection change.
  if ((ev.metaKey || ev.ctrlKey) && !ev.shiftKey && !ev.altKey && ev.key.toLowerCase() === 'z') {
    if (typing || ev.target.isContentEditable || document.querySelector('dialog[open]')) return;
    if (!state.user || document.body.classList.contains('auth-page')) return;
    ev.preventDefault();
    undoLatest(appContext);
    return;
  }
  if ($('#search').open && ['ArrowDown', 'ArrowUp', 'Enter'].includes(ev.key)) {
    const rows = [...document.querySelectorAll('#palette-results .row')];
    if (!rows.length) return;
    let i = rows.findIndex((r) => r.getAttribute('aria-selected') === 'true');
    if (ev.key === 'Enter') {
      if (i >= 0) {
        ev.preventDefault();
        rows[i].click();
        $('#search').close();
      }
      return;
    }
    ev.preventDefault();
    i = ev.key === 'ArrowDown' ? Math.min(rows.length - 1, i + 1) : Math.max(0, i - 1);
    rows.forEach((r, j) => r.setAttribute('aria-selected', String(i === j)));
    rows[i].scrollIntoView({ block: 'nearest' });
    return;
  }
  if (ev.key === 'Escape' && document.body.classList.contains('nav-open')) {
    setNav(false);
    if (!document.activeElement || document.activeElement === document.body) document.querySelector('.tabbar [data-action=menu]')?.focus();
  }
});
$('#search').addEventListener('click', (ev) => {
  if (ev.target.id === 'search') ev.target.close();
  if (ev.target.closest('#palette-results a')) {
    const q = $('#search input')?.value.trim();
    remember(q);
    $('#search').close();
  }
});
installSelectPicker();
$('#dialog').addEventListener('click', (ev) => {
  if (ev.target.closest('[data-recovery-saved]')) {
    recoveryCodeSaved();
    close();
    return;
  }
  if (ev.target.id === 'dialog') close();
});
/* One card and at most one update per frame. Never animate over a touch gesture. */
let tiltCard = null, tiltFrame = 0, pointerX = 0, pointerY = 0;
function resetTilt() {
  if (tiltFrame) cancelAnimationFrame(tiltFrame);
  tiltFrame = 0;
  if (!tiltCard) return;
  tiltCard.classList.remove('is-tilting');
  for (const property of ['--rx', '--ry', '--mx', '--my']) tiltCard.style.removeProperty(property);
  tiltCard = null;
}
function paintTilt() {
  tiltFrame = 0;
  if (!tiltCard?.isConnected || calmMotion.matches) return resetTilt();
  const r = tiltCard.getBoundingClientRect();
  if (!r.width || !r.height) return resetTilt();
  const x = Math.max(0, Math.min(1, (pointerX - r.left) / r.width));
  const y = Math.max(0, Math.min(1, (pointerY - r.top) / r.height));
  tiltCard.classList.add('is-tilting');
  tiltCard.style.setProperty('--ry', ((x - 0.5) * 11).toFixed(2) + 'deg');
  tiltCard.style.setProperty('--rx', ((0.5 - y) * 9).toFixed(2) + 'deg');
  tiltCard.style.setProperty('--mx', (x * 100).toFixed(1) + '%');
  tiltCard.style.setProperty('--my', (y * 100).toFixed(1) + '%');
}
document.addEventListener('pointermove', (ev) => {
  if (ev.pointerType !== 'mouse' || calmMotion.matches) return;
  const card = ev.target.closest?.('.card3d');
  if (tiltCard !== card) resetTilt();
  if (!card) return;
  tiltCard = card;
  pointerX = ev.clientX;
  pointerY = ev.clientY;
  if (!tiltFrame) tiltFrame = requestAnimationFrame(paintTilt);
}, { passive: true });
document.documentElement.addEventListener('pointerleave', resetTilt);
calmMotion.addEventListener('change', resetTilt);
addEventListener('blur', resetTilt);
addEventListener('hashchange', resetTilt);
addEventListener(
  'scroll',
  () => document.body.classList.toggle('scrolled', scrollY > 4),
  { passive: true },
);
addEventListener('hashchange', () => {
  close();
  if ($('#search').open) $('#search').close();
  setNav(false);
  trackNavigation();
  if (state.user) render();
  else window.scrollTo(0, 0);
});
matchMedia('(min-width: 768px)').addEventListener('change', () => setNav(false));
if ('serviceWorker' in navigator) {
  navigator.serviceWorker
    .register('/sw.js', { scope: '/' })
    .then((reg) => {
      let lastCheck = Date.now();
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden && Date.now() - lastCheck > 120_000) {
          lastCheck = Date.now();
          reg.update().catch(() => {});
        }
      });
    })
    .catch(() => {});
}
boot();

async function updateWishBadge() {
  if (!state.user || document.hidden || !navigator.onLine) return;
  try {
    const r = await api('wish-count');
    const { unread } = r;
    const trades = r.trades || 0;
    if (unread === state.wishCount && trades === state.tradeCount) return;
    if (trades > state.tradeCount) toast(t('Máš výměnu, která čeká na tebe', 'A trade is waiting for you'));
    else if (unread > state.wishCount) toast(t('Wishlist má novou nabídku', 'New wishlist deal available'));
    setCounts(r);
    syncBadges();
    if (route().name === 'wishlist' && route().q.tab === 'alerts') await render(true);
  } catch {
    /* polling is best effort */
  }
}
setInterval(updateWishBadge, 60000);
document.addEventListener('visibilitychange', updateWishBadge);
// A trade was sent or answered here (v2-trades.js): the Market count follows at once.
window.addEventListener('rf-counts', updateWishBadge);

window.addEventListener('rf-download-failed', () => toast(t('Stažení selhalo', 'Download failed'), { tone: 'warn' }));
