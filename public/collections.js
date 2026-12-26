// Collections: the top layer of the app (design/SBIRKY-VRSTVY.md §1–4).
//
// Pokémon is one collection; other card games (Magic…) and, from F1b on, coins, stamps and the
// collector's own collections are others. Clicking the logo switches between them. The layout
// stays the same everywhere; a collection changes the palette, the mark, the words ("card",
// "coin", "item") and which sections and tabs exist (its capabilities, `caps`).
//
// The active collection lives in the address as ?sp=<key> (#collection?sp=mtg). Without sp the
// app is in Pokémon, so every existing link, bookmark and shared address keeps working.
// href() in ui.js adds sp by itself while another collection is active (spaceLink below).

import { state, localStore, t, e, icon, spaceLink, api, plural, nounHeading } from './ui.js';
import { PALETTES, paletteCss } from './collections-palettes.js';
import { skinOf } from './collections-skins.js';
import { markSpec, markSvg, morph } from './rf-mark.js';

const STORE = 'rf-space';

/** Everything Pokémon can do today. Other collections list what they share with it. */
const POKEMON_CAPS = {
  // Sbírka
  owned: true, missing: true, goals: true, value: true, copies: true, binder: true, import: true,
  // Skener (scanImage: the image model with Live view and Lot, which knows Pokémon only; scanPages:
  // whole binder pages, for every game whose cards the server can match by picture), Grading
  scan: true, scanImage: true, scanPages: true, grading: true,
  // Market
  market: true, trades: true, wishlist: true, radar: true, products: true, packs: true,
  // Katalog
  catalog: true, pokedex: true, jp: true, timeline: true, calendar: true, artists: true, languages: true,
  cardSize: [63, 88],
};

const spaces = new Map();

/**
 * Adds a built-in collection. Card games register themselves here (Magic: server/mtg*, H0).
 *   key       URL value of sp and the X-Collector-Game value for card games ('mtg')
 *   kind      'pokemon' | 'tcg' | 'coins' | 'stamps' | 'custom'
 *   name      [cs, en]
 *   palette   a key of PALETTES, or null for the default violet
 *   mark      icon name (ui.js icons) or an image URL
 *   noun      { cs: ['karta', 'karty', 'karet'], en: ['card', 'cards'] }
 *   caps      capabilities, see POKEMON_CAPS
 *   game      card games: the value of the X-Collector-Game header
 *   ready     false keeps it in the switcher as "coming soon" (still reachable via ?sp=)
 */
export function registerSpace(def) {
  spaces.set(def.key, { ready: true, position: spaces.size, ...def, caps: { ...def.caps } });
}

registerSpace({
  key: 'pokemon',
  kind: 'pokemon',
  name: ['Pokémon', 'Pokémon'],
  palette: null,
  mark: '/assets/mark.svg?jiskra=2',
  noun: { cs: ['karta', 'karty', 'karet'], en: ['card', 'cards'] },
  caps: POKEMON_CAPS,
});
// Magic: The Gathering (design §12, server/mtg-catalogue.mjs): catalogue from Scryfall, Cardmarket
// prices, import from ManaBox/Moxfield, the scanner's text reader (server/mtg-scan.mjs: set code,
// number and name). The server loads the catalogue with RARITYFOLIO_GAMES=mtg.
registerSpace({
  key: 'mtg',
  kind: 'tcg',
  game: 'mtg',
  name: ['Magic: The Gathering', 'Magic: The Gathering'],
  short: ['Magic', 'Magic'],
  palette: 'sand',
  mark: 'cards',
  noun: { cs: ['karta', 'karty', 'karet'], en: ['card', 'cards'] },
  caps: {
    owned: true, missing: true, value: true, copies: true, binder: true, import: true, scan: true,
    grading: true,
    market: true, trades: true, wishlist: true,
    catalog: true,
    cardSize: [63, 88],
  },
});

// Yu-Gi-Oh! (design §12, server/ygo-catalogue.mjs): catalogue from YGOPRODeck (one card per print
// code, one printing per rarity), Cardmarket and TCGplayer prices, thumbnails mirrored by
// scripts/ygo-images.mjs. The scanner reads the print code (server/ygo-scan.mjs), the importer
// takes TCGplayer, YGOPRODeck, Dragon Shield and Cardmarket exports (server/ygo-import.mjs). The server loads
// the catalogue with RARITYFOLIO_GAMES=…,ygo.
registerSpace({
  key: 'ygo',
  kind: 'tcg',
  game: 'ygo',
  name: ['Yu-Gi-Oh!', 'Yu-Gi-Oh!'],
  short: ['Yu-Gi-Oh!', 'Yu-Gi-Oh!'],
  palette: 'indigo',
  mark: 'cards',
  noun: { cs: ['karta', 'karty', 'karet'], en: ['card', 'cards'] },
  caps: {
    owned: true, missing: true, value: true, copies: true, binder: true, scan: true, import: true,
    grading: true,
    market: true, trades: true, wishlist: true,
    catalog: true,
    cardSize: [59, 86],
  },
});

// One Piece Card Game (design §12, server/op-catalogue.mjs): catalogue and prices from Cardmarket's public
// files (one card per printed code like "OP01-001", one printing per Cardmarket product: regular,
// parallel, reprint, Asian print), refreshed daily. No pictures (no licence), no import yet. The scanner
// reads the printed code on the device (server/op-scan.mjs), with no AI and no paid request.
// The server loads the catalogue with RARITYFOLIO_GAMES=…,op.
registerSpace({
  key: 'op',
  kind: 'tcg',
  game: 'op',
  name: ['One Piece Card Game', 'One Piece Card Game'],
  short: ['One Piece', 'One Piece'],
  palette: 'coral',
  mark: 'cards',
  noun: { cs: ['karta', 'karty', 'karet'], en: ['card', 'cards'] },
  caps: {
    owned: true, missing: true, value: true, copies: true, binder: true, scan: true,
    grading: true,
    market: true, trades: true, wishlist: true,
    catalog: true,
    cardSize: [63, 88],
  },
});

/** What a custom collection can do (F1b); scanning and photos arrive with F1c. */
const CUSTOM_CAPS = { items: true, wanted: true, value: true, albums: true, settings: true };

let order = null;
/** The switcher order: the collector's own (users.space_order), else built-in first. */
export const spaceList = () => {
  const list = [...spaces.values()].filter((s) => !order?.hidden?.includes(s.key) || s === active);
  if (!order?.order?.length) return list.sort((a, b) => a.position - b.position);
  const at = (s) => {
    const i = order.order.indexOf(s.key);
    return i < 0 ? 1000 + s.position : i;
  };
  return list.sort((a, b) => at(a) - at(b));
};

/**
 * Loads the collector's own collections (server/collections.mjs) into the switcher. Called on
 * boot and after a collection is created, changed, hidden or deleted.
 */
export async function loadSpaces() {
  let r;
  try {
    r = await api('v2/collections');
  } catch {
    return;
  }
  for (const [k, s] of spaces) if (s.kind === 'custom' || s.kind === 'coins' || s.kind === 'stamps') spaces.delete(k);
  order = r.order;
  r.spaces.forEach((x, i) =>
    registerSpace({
      key: String(x.id),
      id: x.id,
      kind: x.kind,
      preset: x.preset,
      name: [x.name, x.name],
      palette: x.palette,
      mark: x.mark,
      noun: x.noun ? { cs: x.noun.cs, en: x.noun.en || ['item', 'items'] } : null,
      caps: CUSTOM_CAPS,
      stats: x,
      position: 100 + i,
    }),
  );
}
/** The collection's word for n things: plural(5) → "odznaků"; without its own word "předmětů". */
export function nounOf(s, n) {
  const w = s.noun || { cs: ['předmět', 'předměty', 'předmětů'], en: ['item', 'items'] };
  return plural(n, w.cs, w.en || ['item', 'items']);
}
/** The collection's things as a heading: "Mince", "Odznaky"; without its own word "Předměty". */
export function nounTitle(s = active) {
  const w = s.noun || {};
  const en = (w.en || [])[1] || 'items';
  const x = nounHeading(en) || t((w.cs || [])[1] || 'předměty', en);
  return x.charAt(0).toUpperCase() + x.slice(1);
}
/** Is the active collection one of the collector's own (custom screens instead of the Pokémon ones)? */
export const isOwn = (s = active) => s.kind === 'custom' || s.kind === 'coins' || s.kind === 'stamps';

/**
 * A collection of what one has seen rather than owns, art in museums ('art') or films ('film'):
 * there "owned" means seen and "wanted" means "want to see", and the catalogue has sets to tick.
 */
export const seenKind = (s = active) => (s.preset === 'artseen' ? 'art' : s.preset === 'filmseen' ? 'film' : null);
/** Is it such a collection? (The name is from when art was the only one.) */
export const seesArt = (s = active) => seenKind(s) != null;
/** What the list of wanted items is called in this collection. */
export const wantedTitle = (s = active) => (seesArt(s) ? t('Chci vidět', 'Want to see') : t('Hledám', 'Wanted'));

/**
 * Navigation of an own collection (design §4): Přehled · Sbírka (Předměty, Hledám, Hodnota; Alba and
 * Nastavení behind ⋯). The same sections as Pokémon, only those it has; null for card games.
 */
export function spaceSections() {
  if (!isOwn()) return null;
  return [
    [
      { key: 'dashboard', icon: 'home', name: t('Přehled', 'Overview'), tabs: [['dashboard']] },
      {
        key: 'collection',
        icon: 'binder',
        name: t('Sbírka', 'Collection'),
        tabs: [
          ['c-items', nounTitle()],
          // Art seen in museums, films seen: the catalogue's sets (an artist, a museum; a director, a film
          // series) against what was seen (server/art-sets.mjs, server/film-sets.mjs).
          ...(seesArt() ? [['c-sets', seenKind() === 'film' ? t('Sady', 'Film sets') : t('Sady', 'Art sets')]] : []),
          ['c-wanted', wantedTitle()],
          // Coins: the catalogue's sets (ČNB commemoratives, €2) against the collection (server/coins-sets.mjs).
          ...(active.kind === 'coins' ? [['c-missing', t('Chybí mi', 'Missing')]] : []),
          // What was seen has no price: its value waits behind ⋯.
          ...(seesArt() ? [] : [['c-value', t('Hodnota', 'Value')]]),
        ],
        // At most four tabs on a phone (like Pokémon): albums and settings are behind ⋯.
        more: [
          ...(seesArt() ? [['c-value', t('Hodnota', 'Value')]] : []),
          ['c-albums', t('Alba', 'Albums')],
          ['c-settings', t('Nastavení', 'Settings')],
        ],
      },
    ],
    [{ key: 'forum', icon: 'chat', name: t('Fórum', 'Forum'), tabs: [['forum']] }],
  ];
}
export const getSpace = (key) => spaces.get(key) || spaces.get('pokemon');

let active = spaces.get('pokemon');
export const activeSpace = () => active;
/** The built-in card games (Pokémon, Magic…), also hidden ones: the interests picker lists them all. */
export const builtinSpaces = () => [...spaces.values()].filter((s) => s.kind === 'pokemon' || s.kind === 'tcg').sort((a, b) => a.position - b.position);
/** Can the active collection do this? navSections() asks for every section and tab. */
export const can = (cap) => !!active.caps[cap];
export const spaceName = (s = active, short = false) => t(...((short && s.short) || s.name));

/**
 * Reads the collection from the route and applies it: links, API header, palette, mark.
 * Returns true when it changed (the shell is then built anew).
 */
export function syncSpace(q) {
  // c-new (a new collection) is opened from any collection and keeps the current one.
  const next = spaces.get(q.sp) || spaces.get('pokemon');
  const changed = next !== active;
  active = next;
  spaceLink.sp = next.key === 'pokemon' ? '' : next.key;
  spaceLink.headers = next.game ? { 'X-Collector-Game': next.game } : {};
  // The picture of an empty list (ui.js empty()): Poké Ball only in Pokémon.
  spaceLink.icon = next.key === 'pokemon' ? 'pokeball' : next.kind === 'tcg' ? 'cards' : next.kind === 'coins' ? 'coin' : 'box';
  document.documentElement.dataset.space = next.key;
  document.documentElement.dataset.skin = skinOf(next);
  if (next.palette) document.documentElement.dataset.palette = next.palette;
  else delete document.documentElement.dataset.palette;
  if (changed || !document.querySelector('link[rel=icon][data-space]')) setFavicon(next);
  localStore(STORE, next.key === 'pokemon' ? null : next.key);
  return changed;
}

/**
 * A bare start (no hash, or #dashboard without sp) opens the collection used last on this device.
 * Called once on boot, before the first render.
 */
export function preferredSpace(preferred) {
  const shown = (s) => s && !order?.hidden?.includes(s.key);
  const first = shown(spaces.get(preferred)) ? spaces.get(preferred) : spaceList().find(shown);
  return first && first.key !== 'pokemon' ? first.key : '';
}
export function restoreSpace() {
  const last = preferredSpace(localStore(STORE) || 'pokemon');
  const [name = '', qs = ''] = location.hash.slice(1).split('?');
  if (!last || (name && name !== 'dashboard') || qs) return;
  history.replaceState(history.state, '', '#dashboard?sp=' + encodeURIComponent(last));
}

/* ---------------- Screens of own collections (collections-views.js, loaded on demand) ---------------- */
const OWN_ROUTES = {
  dashboard: 'homeView', 'c-items': 'itemsView', 'c-wanted': 'wantedView', 'c-item': 'itemView', 'c-edit': 'editView', 'c-add': 'addView',
  'c-value': 'valueView', 'c-albums': 'albumsView', 'c-settings': 'settingsView', 'c-missing': 'missingView',
};
/** Views app.js adds to its route table: "+ New collection" always, the rest in an own collection. */
export function spaceViews(q) {
  const lazy = (fn, file = './collections-views.js') => () => import(file).then((m) => m[fn](q));
  // c-capture: the answer from Spacesnaiper (rarityfolio://capture, ios SceneDelegate), whichever collection is open.
  const out = state.user ? { 'c-new': lazy('newView'), 'c-interests': lazy('interestsView'), 'c-capture': lazy('captureReturnView') } : {};
  if (isOwn()) for (const [route, fn] of Object.entries(OWN_ROUTES)) out[route] = lazy(fn);
  if (seenKind() === 'art') out['c-sets'] = lazy('artSetsView', './art-views.js');
  if (seenKind() === 'film') out['c-sets'] = lazy('filmSetsView', './film-views.js');
  return out;
}
/** A c-… screen outside an own collection (an old link) has nothing to show. */
export const misplaced = (name) => /^c-/.test(name) && !['c-new', 'c-interests', 'c-capture'].includes(name) && !isOwn();
/** Navigation entry of the own screens that are not tabs. */
export const spaceActiveKey = (name) => ({ 'c-item': isOwn() ? 'c-items' : null, 'c-edit': 'c-items', 'c-add': 'c-items', 'c-new': 'dashboard', 'c-interests': 'dashboard' })[name] || null;

/* ---------------- Mark, favicon, palette CSS ---------------- */
const isImage = (mark) => mark.includes('/');
/**
 * The collection's mark (rf-mark.js): its vessel, motif and palette. A custom collection keeps the
 * icon its owner picked in the middle.
 */
export function spaceMark(s = active, size = 34) {
  const own = s.kind === 'custom' && s.mark && !isImage(s.mark);
  return (
    '<span class="rf-mark" data-space-mark="' + e(s.key) + '" style="--mark:' + size + 'px">' +
    markSvg(markSpec(s, PALETTES), size, { hasIcon: own }) +
    (own ? '<span class="rf-mark-icon">' + icon(s.mark, Math.round(size * (size >= 48 ? 0.34 : 0.46))) + '</span>' : '') +
    '</span>'
  );
}
/** The vessel the switcher showed last, so the next one pours out of it. */
let shownVessel = null;
function pourSwitcher() {
  const from = shownVessel;
  shownVessel = markSpec(active, PALETTES).vessel;
  if (!from || from === shownVessel) return;
  requestAnimationFrame(() => {
    for (const svg of document.querySelectorAll('.space-switch .rf-mark-svg')) morph(svg, from);
  });
}
function setFavicon(s) {
  const link = document.querySelector('link[rel=icon]');
  if (!link) return;
  link.dataset.space = s.key;
  link.dataset.original ??= link.getAttribute('href');
  link.setAttribute('type', 'image/svg+xml');
  link.setAttribute('href', 'data:image/svg+xml,' + encodeURIComponent(markSvg(markSpec(s, PALETTES), 32, { standalone: true })));
}
{
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = '/collections.css';
  document.head.append(css);
  const skins = document.createElement('link');
  skins.rel = 'stylesheet';
  skins.href = '/skins.css';
  document.head.append(skins);
  const style = document.createElement('style');
  style.id = 'collection-palettes';
  // Palette marks in the switcher show their own colours whatever collection is active.
  style.textContent =
    paletteCss() +
    '\n' +
    Object.entries(PALETTES)
      .map(([k, p]) => `.space-mark[data-palette='${k}'] { --mark-grad: linear-gradient(135deg, ${p.grad[0]}, ${p.grad[2]}); }`)
      .join('\n');
  document.head.append(style);
}

/* ---------------- The switcher ---------------- */
/** The logo as a button: mark + collection name + ▾. Used in the sidebar and the phone top bar. */
export function switcherButton(where) {
  pourSwitcher();
  return (
    '<button type="button" class="brand space-switch" data-space-open="' + where + '" aria-haspopup="true" aria-expanded="false" aria-controls="space-menu" aria-label="' +
    e(t('Sbírka: ', 'Collection: ') + spaceName() + t('. Přepnout sbírku', '. Switch collection')) +
    '">' +
    spaceMark(active, where === 'top' ? 32 : 34) +
    '<b><span>' + e(spaceName(active, true)) + '</span></b>' +
    icon('down', 16).replace('<svg', '<svg class="space-caret"') +
    '</button>'
  );
}

function menuHtml() {
  const list = spaceList();
  const rows = list
    .map((s, i) => {
      const on = s === active;
      const soon = !s.ready && !on;
      return (
        '<a class="space-row' + (on ? ' is-active' : '') + (soon ? ' is-soon' : '') + '" role="menuitemradio" aria-checked="' + on + '"' +
        (soon ? ' aria-disabled="true"' : ' href="' + e(spaceHref(s)) + '"') +
        ' data-space-key="' + e(s.key) + '" tabindex="-1">' +
        spaceMark(s, 36) +
        '<span class="space-row-text"><b>' + e(spaceName(s)) + '</b><small>' +
        e(soon ? t('Připravujeme', 'Coming soon') : rowLine(s)) +
        '</small></span>' +
        (on ? icon('check', 18) : i < 9 && !soon ? '<kbd class="space-key">' + (navigator.platform?.includes('Mac') ? '⌘' : 'Ctrl+') + (i + 1) + '</kbd>' : '') +
        '</a>'
      );
    })
    .join('');
  return (
    '<div class="space-menu-head"><b>' + t('Sbírky', 'Collections') + '</b>' +
    '<button type="button" class="icon-btn sm" data-space-close aria-label="' + e(t('Zavřít', 'Close')) + '">' + icon('x') + '</button></div>' +
    '<div class="space-list" role="menu" aria-label="' + e(t('Sbírky', 'Collections')) + '">' + rows + '</div>' +
    '<div class="space-menu-foot">' +
    (state.user
      ? '<a class="space-row" role="menuitem" tabindex="-1" href="#c-new' + (spaceLink.sp ? '?sp=' + encodeURIComponent(spaceLink.sp) : '') + '">' +
        '<span class="space-mark space-mark-add">' + icon('plus', 20) + '</span>' +
        '<span class="space-row-text"><b>' + t('Nová sbírka', 'New collection') + '</b><small>' +
        t('Odznaky, pohlednice, sportovní karty, vlastní…', 'Pins, postcards, sports cards, your own…') + '</small></span></a>' +
        '<a class="space-row" role="menuitem" tabindex="-1" href="#c-interests' + (spaceLink.sp ? '?sp=' + encodeURIComponent(spaceLink.sp) : '') + '">' +
        '<span class="space-mark space-mark-add">' + icon('sliders', 20) + '</span>' +
        '<span class="space-row-text"><b>' + t('Spravovat zájmy', 'Manage interests') + '</b><small>' +
        t('Co se ukáže v přepínači', 'What the switcher shows') + '</small></span></a>'
      : '') +
    '</div>'
  );
}
/** One line of numbers under a collection's name; Pokémon shows its card count when known. */
function rowLine(s) {
  if (s.stats) return s.stats.pieces + ' ' + nounOf(s, s.stats.pieces) + (s.stats.wanted ? ' · ' + (seesArt(s) ? t('chci vidět ', 'want to see ') : t('hledám ', 'wanted ')) + s.stats.wanted : '');
  if (s.kind === 'pokemon' && state.user?.member && state.user.cards != null)
    return state.user.cards + ' ' + t('karet', 'cards');
  return { pokemon: t('Karetní hra', 'Trading card game'), tcg: t('Karetní hra', 'Trading card game') }[s.kind] || '';
}
/** The same screen in another collection when it has it there, else its overview. */
export function spaceHref(s) {
  const [name] = location.hash.slice(1).split('?');
  const keep = ['dashboard', 'collection', 'missing', 'v2-value', 'v2-copies', 'v2-binder', 'v2-import', 'scanner', 'grades', 'trade', 'wishlist', 'sets', 'cards'];
  const own = ['c-items', 'c-wanted', 'c-value', 'c-albums', 'c-settings'];
  if (s.kind === 'coins') own.push('c-missing');
  if (seesArt(s)) own.push('c-sets');
  const to = isOwn(s) ? (own.includes(name) && isOwn() ? name : 'dashboard') : keep.includes(name) && sameCaps(name, s) && !isOwn() ? name : 'dashboard';
  return '#' + to + (s.key === 'pokemon' ? '' : '?sp=' + encodeURIComponent(s.key));
}
const ROUTE_CAP = {
  collection: 'owned', missing: 'missing', 'v2-value': 'value', 'v2-copies': 'copies', 'v2-binder': 'binder',
  'v2-import': 'import', scanner: 'scan', grades: 'grading', trade: 'market', wishlist: 'wishlist', sets: 'catalog', cards: 'catalog',
};
const sameCaps = (name, s) => !ROUTE_CAP[name] || !!s.caps[ROUTE_CAP[name]];

let menu = null,
  opener = null;
function openMenu(btn) {
  closeMenu(false);
  opener = btn;
  menu = document.createElement('div');
  menu.id = 'space-menu';
  menu.className = 'space-menu';
  menu.setAttribute('role', 'dialog');
  menu.setAttribute('aria-label', t('Přepnout sbírku', 'Switch collection'));
  menu.innerHTML = menuHtml();
  const sheet = !matchMedia('(min-width: 768px)').matches;
  menu.classList.toggle('is-sheet', sheet);
  document.body.append(menu);
  if (sheet) {
    const scrim = document.createElement('div');
    scrim.className = 'space-scrim';
    scrim.dataset.spaceClose = '';
    document.body.append(scrim);
  } else {
    // Under the logo; in the collapsed rail to the right of it.
    const r = btn.getBoundingClientRect();
    const rail = document.body.classList.contains('nav-rail') && matchMedia('(min-width: 1100px)').matches;
    menu.style.top = (rail ? r.top : r.bottom + 6) + 'px';
    menu.style.left = (rail ? r.right + 10 : Math.max(8, r.left)) + 'px';
  }
  btn.setAttribute('aria-expanded', 'true');
  // Fresh numbers under the names (items added since the last load).
  if (state.user)
    loadSpaces().then(() => {
      const list = menu?.querySelector('.space-list');
      if (!list) return;
      const focused = document.activeElement?.dataset?.spaceKey;
      list.outerHTML = new DOMParser().parseFromString('<div>' + menuHtml() + '</div>', 'text/html').querySelector('.space-list').outerHTML;
      if (focused) menu.querySelector('[data-space-key="' + CSS.escape(focused) + '"]')?.focus();
    });
  requestAnimationFrame(() => {
    menu?.classList.add('is-open');
    (menu?.querySelector('.space-row.is-active') || menu?.querySelector('.space-row'))?.focus();
  });
}
function closeMenu(focus = true) {
  if (!menu) return;
  menu.remove();
  document.querySelector('.space-scrim')?.remove();
  menu = null;
  opener?.setAttribute('aria-expanded', 'false');
  if (focus) opener?.focus();
}

document.addEventListener('click', (ev) => {
  const open = ev.target.closest('[data-space-open]');
  if (open) {
    ev.preventDefault();
    return menu ? closeMenu() : openMenu(open);
  }
  if (!menu) return;
  if (ev.target.closest('[data-space-close]')) return closeMenu();
  const row = ev.target.closest('.space-row');
  if (row?.getAttribute('aria-disabled') === 'true') return ev.preventDefault();
  // A row is a plain link: the hash change re-renders in the other collection.
  if (row) return closeMenu(false);
  if (!ev.target.closest('#space-menu')) closeMenu(false);
});
document.addEventListener(
  'keydown',
  (ev) => {
    const typing = ['INPUT', 'TEXTAREA', 'SELECT'].includes(ev.target.tagName) || ev.target.isContentEditable;
    // Ctrl/⌘ + 1…9: the n-th collection (desktop).
    if ((ev.metaKey || ev.ctrlKey) && !ev.altKey && !ev.shiftKey && /^[1-9]$/.test(ev.key) && !typing) {
      const s = spaceList()[Number(ev.key) - 1];
      if (!s || !s.ready || !state.user || document.body.classList.contains('auth-page')) return;
      ev.preventDefault();
      closeMenu(false);
      location.hash = spaceHref(s).slice(1);
      return;
    }
    if (!menu) return;
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      return closeMenu();
    }
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp' || ev.key === 'Home' || ev.key === 'End') {
      ev.preventDefault();
      const rows = [...menu.querySelectorAll('.space-row')];
      const i = rows.indexOf(document.activeElement);
      const n =
        ev.key === 'Home' ? 0 : ev.key === 'End' ? rows.length - 1 : (i + (ev.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length;
      rows[n]?.focus();
    } else if (ev.key === 'Tab') {
      closeMenu(false);
    }
  },
  true,
);
addEventListener('hashchange', () => closeMenu(false));
addEventListener('resize', () => closeMenu(false));
