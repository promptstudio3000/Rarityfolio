// Screens of a custom collection (design/SBIRKY-VRSTVY.md §4–5): overview, items, wanted, value,
// albums, item detail, the item form, the collection settings and "+ New collection".
// Data: server/collections.mjs (/api/v2/collections, collection/*, items). Loaded on demand.
//
// Forms and buttons of these screens carry data-form="c-…" / data-c-action and are handled here
// (own listeners), so the shared handlers in app.js stay untouched.
import {
  state, t, e, f, api, href, anchor, icon, pageHead, empty, field, input, select, toggle, money, date, toast,
  pager, plural, message, route, tr, localStore, action, langName, storagePanel,
} from './ui.js';
import { homeSpec, markSvg } from './rf-mark.js';
import { pickSheet } from './picker.js';
import { activeSpace, loadSpaces, spaceMark, nounOf, nounTitle, builtinSpaces, spaceName, seesArt, wantedTitle } from './collections.js';
import { PALETTES, CUSTOM_PALETTES } from './collections-palettes.js';
import { offerUndo } from './journal.js';
import { chartBlock } from './chart.js';
import { normalizeBarcode, formatBarcode } from './barcode.js';

const CURRENCIES = ['CZK', 'EUR', 'USD'];
const MARKS = ['box', 'star', 'tag', 'award', 'image', 'folder', 'sparkles', 'cards', 'pack', 'heart', 'coin', 'car', 'disc', 'book', 'gamepad', 'bottle', 'watch', 'film', 'camera'];
const ORIGINS = [
  ['shop', ['Obchod', 'Shop']],
  ['auction', ['Aukce', 'Auction']],
  ['trade', ['Výměna', 'Trade']],
  ['gift', ['Dar', 'Gift']],
  ['inheritance', ['Dědictví', 'Inheritance']],
  ['pack', ['Balíček', 'Pack']],
  ['other', ['Jiné', 'Other']],
];
const IDENT = [
  ['unknown', ['Neurčeno', 'Unidentified']],
  ['identified', ['Určeno', 'Identified']],
  ['verified', ['Ověřeno', 'Verified']],
];
const label = (list, key) => {
  const x = list.find(([k]) => k === key);
  return x ? t(...x[1]) : '';
};

/** Groups of own-collection presets on "+ New collection" (preset.group in server/collections.mjs). */
const PRESET_GROUPS = [
  ['toys', ['Hračky a modely', 'Toys and models']],
  ['media', ['Hudba, knihy a hry', 'Music, books and games']],
  ['art', ['Umění a starožitnosti', 'Art and antiques']],
  ['nature', ['Příroda a nálezy', 'Nature and sightings']],
  ['paper', ['Karty, pohlednice a samolepky', 'Cards, postcards and stickers']],
  ['other', ['Cokoliv dalšího', 'Anything else']],
];
const NATURE_PRESETS = new Set(['plants', 'animals', 'mushrooms']);
// A collection of art seen in museums says "seen" and "want to see" where the others say "have"
// and "wanted" (collections.js seesArt); the states stay the same two.
const gotText = (long = false) => (seesArt() ? t('Viděno', 'Seen') : long ? t('Mám ho', 'Got it') : t('Mám', 'Got it'));
const wantedCount = (n) => (seesArt() ? t('chci vidět ', 'want to see ') : t('hledám ', 'wanted ')) + f(n);
// The caution server/nature.mjs asks for with every identification of a plant or a mushroom.
const NATURE_CAUTION = {
  plants: [
    'Automatické určení rostliny slouží jen jako pomůcka. Nikdy nejez neznámé rostliny bez ověření odborníkem.',
    'Automated plant identification is a guide only. Never eat wild plants without expert verification.',
  ],
  mushrooms: [
    'Pozor: automatické určení hub může být chybné. Nikdy nejez houby jen podle aplikace nebo AI, vždy je ověř u mykologa.',
    'Warning: automated mushroom identification can be wrong. Never eat a mushroom based on an app or AI alone; always have it checked by an expert.',
  ],
};
const TITLE_PLACEHOLDER = {
  books: ['Např. 1984 · George Orwell', 'e.g. 1984 · George Orwell'],
  music: ['Např. Pink Floyd – Dark Side of the Moon', 'e.g. Pink Floyd – Dark Side of the Moon'],
  lego: ['Např. Millennium Falcon 75192', 'e.g. Millennium Falcon 75192'],
  games: ['Např. The Legend of Zelda: Ocarina of Time', 'e.g. The Legend of Zelda: Ocarina of Time'],
  drinks: ['Např. Lagavulin 16yo Single Malt', 'e.g. Lagavulin 16yo Single Malt'],
  watches: ['Např. Seiko SKX007', 'e.g. Seiko SKX007'],
  cars: ['Např. Škoda 110 R 1:43', 'e.g. Porsche 911 GT3 1:43'],
  cameras: ['Např. Olympus OM-1', 'e.g. Olympus OM-1'],
  plants: ['Např. Dub letní', 'e.g. English oak'],
  animals: ['Např. Červenka obecná', 'e.g. European robin'],
  mushrooms: ['Např. Hřib smrkový', 'e.g. Penny bun'],
  films: ['Např. Pelíšky (Blu-ray)', 'e.g. Blade Runner (4K UHD)'],
  pins: ['Např. Odznak Praha 1968', 'e.g. Prague pin 1968'],
  postcards: ['Např. Karlův most 1935', 'e.g. Charles Bridge 1935'],
  coasters: ['Např. Pilsner Urquell 1995', 'e.g. Pilsner Urquell 1995'],
  figures: ['Např. Darth Vader Black Series', 'e.g. Darth Vader Black Series'],
  sports: ['Např. Jaromír Jágr 1990 Upper Deck', 'e.g. Wayne Gretzky Rookie'],
};
const sp = () => activeSpace().id;
const word = (n) => nounOf(activeSpace(), n);
/** "128 odznaků" in the collection's own words. */
const count = (n) => f(n) + ' ' + word(n);
/** Template field types offered in the settings (server/collections.mjs FIELD_TYPES). */
const FIELD_TYPES = () => [
  ['text', t('Text', 'Text')], ['longtext', t('Delší text', 'Long text')], ['number', t('Číslo', 'Number')],
  ['dimensions', t('Rozměry D × Š × V', 'Dimensions L × W × H')], ['date', t('Datum', 'Date')],
  ['select', t('Výběr', 'Choice')], ['bool', t('Ano / ne', 'Yes / no')], ['url', t('Odkaz', 'Link')],
  ['barcode', t('Čárový kód / ISBN', 'Barcode / ISBN')],
];
const DIMS = [['l', ['D', 'L']], ['w', ['Š', 'W']], ['h', ['V', 'H']]];
/** "38 × 26 × 19 cm"; a missing side shows as "?". */
const dimsText = (v, unit) =>
  v && typeof v === 'object' ? DIMS.map(([k]) => (v[k] == null ? '?' : f(v[k]))).join(' × ') + (unit ? ' ' + unit : '') : '';
/** A template value as HTML for the item detail. */
export function tplValue(x, v) {
  if (x.type === 'bool') return e(v ? t('Ano', 'Yes') : t('Ne', 'No'));
  if (x.type === 'date') return e(date(v));
  if (x.type === 'select') return e(optionText(x, String(v)));
  if (x.type === 'dimensions') return e(dimsText(v, x.unit));
  if (x.type === 'barcode') return '<span class="c-code">' + e(formatBarcode(v)) + '</span>';
  if (x.type === 'longtext') return '<span class="c-longtext">' + e(String(v)).replace(/\n/g, '<br>') + '</span>';
  if (x.type === 'url' && /^https?:\/\//.test(v)) {
    let host = v;
    try {
      host = new URL(v).host.replace(/^www\./, '');
    } catch {}
    return '<a href="' + e(v) + '" target="_blank" rel="noopener noreferrer nofollow">' + e(host) + icon('external', 14) + '</a>';
  }
  return e(String(v) + (x.unit ? ' ' + x.unit : ''));
}
const refresh = () => dispatchEvent(new HashChangeEvent('hashchange'));
/** Stored option → the shown text, and any language's text → the stored option, per field key. */
const OPTION_ALIAS = new Map();
/**
 * The collection with its preset fields in the viewer's language (server presetTexts()): labels,
 * units and option texts are shown translated, stored values stay as they are. The field actions
 * in the settings fetch the collection again, untranslated, so a rename starts from the stored text.
 */
async function collectionData() {
  const d = await api('v2/collection?sp=' + sp());
  localizeFields([...(d.fields || []), ...(d.retired || [])]);
  return d;
}
/** Preset field labels, units and options in the viewer's language (also the showcase, showcase.js). */
export function localizeFields(list) {
  for (const x of list) {
    const tr_ = x.i18n;
    if (!tr_) continue;
    if (tr_.label) x.label = t(...tr_.label);
    if (tr_.unit) x.unit = t(...tr_.unit);
    if (tr_.options && x.options) {
      const shown = new Map();
      const alias = new Map();
      x.options.forEach((o, i) => {
        const pair = tr_.options[i];
        if (!pair) return;
        shown.set(o, t(...pair));
        for (const v of pair) alias.set(v, o);
      });
      x.optionText = (o) => shown.get(o) ?? o;
      OPTION_ALIAS.set('f_' + x.key, alias);
    }
  }
  return list;
}
const optionText = (x, o) => (x.optionText ? x.optionText(o) : o);
const go = (name, q = {}) => {
  const h = href(name, q);
  if (location.hash === h) refresh();
  else location.hash = h;
};
const ctx = { refresh: async () => refresh() };

/* ---------------- Shared pieces ---------------- */
const photoUrl = (id, small = true) => '/api/v2/items/photo?id=' + id + (small ? '&thumb=1' : '');
/** The cover photo, or the collection's mark on a soft tint while the item has none. */
function thumb(it, size = 'tile') {
  const id = it.photo ?? it.photos?.[0]?.id;
  // The catalogue's picture (a link, never a copy) stands in while the collector has no photo of
  // the item itself: none at all, or only one of its label or code.
  if (it.picture?.url && (!id || (it.photo_role ?? it.photos?.[0]?.role) === 'document'))
    return (
      '<span class="c-thumb c-thumb-' + size + ' has-photo is-linked"><img src="' + e(it.picture.url) + '" alt="' + e(it.title) + '" loading="' + (size === 'big' ? 'eager' : 'lazy') +
      '" decoding="async" referrerpolicy="no-referrer" data-c-linked-pic="' + (id ? photoUrl(id, size !== 'big') : '') + '"></span>'
    );
  if (id)
    return '<span class="c-thumb c-thumb-' + size + ' has-photo"><img src="' + photoUrl(id, size !== 'big') + '" alt="' + e(it.title) + '" loading="' + (size === 'big' ? 'eager' : 'lazy') + '" decoding="async"></span>';
  const face = coinFace(it, size) || titleFace(it, size);
  return '<span class="c-thumb c-thumb-' + size + (face ? ' is-face' : '') + '">' + (face || icon(activeSpace().mark, size === 'tile' ? 34 : 20)) + '</span>';
}
/**
 * A film or a work of art one has seen, without a picture, shows its name like a title card: the
 * catalogue had no picture to give, so nothing is missing. Other collections keep the icon, which
 * says a photo is still to be taken.
 */
function titleFace(it, size = 'tile') {
  if (size === 'row' || !seesArt() || !it.title) return '';
  const year = years(it);
  // A film's card has the shape of a poster, so it sits level with the series that have one.
  return '<span class="c-title-face' + (activeSpace().preset === 'filmseen' ? ' is-poster' : '') + '"><b>' + e(titleOf(it)) + '</b>' + (year ? '<i>' + e(year) + '</i>' : '') + '</span>';
}
/** A coin without a photo shows what is struck on it: the face value, and the year under it. */
function coinFace(it, size = 'tile') {
  if (activeSpace().kind !== 'coins' || it.face_value == null) return '';
  const year = size === 'row' ? '' : years(it);
  return (
    '<span class="c-coin-face"><span><b>' + e(f(it.face_value)) + '</b>' + (it.face_unit ? '<small>' + e(it.face_unit) + '</small>' : '') + '</span>' +
    (year ? '<i>' + e(year) + '</i>' : '') + '</span>'
  );
}
/** "Vyfotit" on phones opens the camera; on a computer it picks files. */
const photoButton = (item, text = t('Vyfotit nebo přidat fotku', 'Take or add a photo'), cls = 'btn btn-ghost') =>
  '<label class="' + cls + ' c-photo-btn">' + icon('camera', 18) + '<span>' + e(text) + '</span>' +
  '<input type="file" accept="image/*" multiple data-c-photo="' + (item || '') + '" hidden></label>';
const years = (it) => (it.year_from == null ? '' : it.year_to != null && it.year_to !== it.year_from ? it.year_from + '–' + it.year_to : String(it.year_from));
/** Countries no longer on the map, and the euro area: Intl has no name for them. */
const OLD_COUNTRIES = {
  CS: ['Československo', 'Czechoslovakia'], SU: ['Sovětský svaz', 'Soviet Union'], DD: ['NDR', 'East Germany'],
  YU: ['Jugoslávie', 'Yugoslavia'], EU: ['Eurozóna', 'Euro area'],
};
/** A two-letter country code as a name ("CZ" → Česko); anything else is the collector's own text. */
export function countryName(code) {
  if (!/^[A-Z]{2}$/.test(code || '')) return code || '';
  if (OLD_COUNTRIES[code]) return t(...OLD_COUNTRIES[code]);
  try {
    const name = new Intl.DisplayNames([state.lang], { type: 'region' }).of(code);
    return name && name !== code ? name : code;
  } catch {
    return code;
  }
}
const meta = (it) => [years(it), countryName(it.country), it.condition].filter(Boolean).join(' · ');
// Estimates are round numbers by nature: crowns without hellers from ten up (ui.js money).
const est = (it) => (it.est_amount != null ? money(it.est_amount * (it.qty || 1), it.est_currency) : '');

/** Year, country and condition, without what the title already says ("2 € Slovensko 2024"). */
const metaShort = (it) => {
  const title = it.title.toLowerCase();
  return [years(it), countryName(it.country), it.condition].filter((x) => x && !title.includes(String(x).toLowerCase())).join(' · ');
};
/** An item saved from its photos alone has no name yet (server/collections.mjs UNTITLED): say so in the viewer's language. */
const titleOf = (it) => (it.todo ? t('Bez názvu', 'Untitled') : it.title);
/** The same shape as a card tile (ui.js cardTile): picture, name, one line with the estimate and the rest. */
/**
 * Where a tile or a row leads: to the item, or, in the list of those that wait for their name
 * (`run`), straight to its form, from which saving goes on to the next one.
 */
const itemLink = (it, run) => (run === true && it.todo ? ['c-edit', { id: it.id, run: 1 }] : ['c-item', { id: it.id }]);
// The waiting items already shown in this walk through them, so that one saved without a name is not offered again.
const runSeen = new Set();
function tile(it, i, run) {
  const value = est(it);
  return (
    '<article class="tile c-tile" style="--i:' + (i % 24) + '">' +
    anchor(...itemLink(it, run),
      '<span class="c-tile-art">' + thumb(it) +
      (it.qty > 1 ? '<span class="tile-qty" title="' + e(t('Počet kusů', 'Quantity')) + '">' + f(it.qty) + '×</span>' : '') +
      (it.todo
        ? '<span class="tile-prints c-unknown c-todo">' + t('K doplnění', 'To complete') + '</span>'
        : it.ident === 'unknown' ? '<span class="tile-prints c-unknown">' + t('Neurčeno', 'Unidentified') + '</span>' : '') +
      '</span><span class="c-tile-body"><b>' + e(titleOf(it)) + '</b><span class="tile-line">' +
      '<span class="tile-price' + (value ? '' : ' is-none') + '">' + e(value || '—') + '</span>' +
      '<span class="tile-num">' + e(metaShort(it)) + '</span></span></span>', 'tile-link') +
    (it.state === 'wanted'
      ? '<button type="button" class="btn btn-sm btn-ghost c-got" data-c-action="got" data-id="' + it.id + '">' + icon('check', 16) + '<span>' + gotText() + '</span></button>'
      : '') +
    '</article>'
  );
}
function row(it, run) {
  return anchor(
    ...itemLink(it, run),
    '<span class="row-thumb c-row-thumb">' + thumb(it, 'row') + '</span><span class="row-main"><span class="row-title">' + e(titleOf(it)) +
      (it.qty > 1 ? ' <small class="muted">' + f(it.qty) + '×</small>' : '') + '</span>' +
      (it.todo ? '<span class="row-sub">' + e(t('K doplnění', 'To complete')) + '</span>' : metaShort(it) ? '<span class="row-sub">' + e(metaShort(it)) + '</span>' : '') +
      '</span><span class="row-end">' + e(est(it)) + '</span>',
    'row',
  );
}
const addButton = (state_ = 'owned', cls = 'btn btn-primary') =>
  anchor(state_ === 'wanted' ? 'c-edit' : 'c-add', state_ === 'wanted' ? { state: 'wanted' } : {}, icon('plus', 18) + '<span>' + (state_ === 'wanted' ? t('Hledaný', 'Wanted') : t('Přidat', 'Add')) + '</span>', cls);

/* ---------------- Overview ---------------- */
export async function homeView() {
  const o = await api('v2/collection/overview?sp=' + sp());
  const s = o.space;
  if (!s.owned && !s.wanted) {
    const hint = {
      coins: t('Vyfoť obě strany mince nebo zapiš zemi a rok ražby.', 'Photograph both sides of the coin or enter the country and year.'),
      lego: t('Zadej číslo setu z krabice nebo návodu. Stav a kompletnost doplníš později.', 'Use the set number on the box or instructions. Add condition and completeness later.'),
      books: t('Zkus ISBN ze zadní strany knihy. Knihu můžeš přidat i podle názvu.', 'Try the ISBN on the back of your book or enter the title.'),
      music: t('Začni čárovým kódem na obalu nebo napiš název alba.', 'Start with the barcode on the sleeve or enter the album title.'),
      artseen: t('Vyber si v Sadách autora nebo muzeum a odškrtávej, co už znáš.', 'Pick an artist or a museum in the sets and tick what you have seen.'),
      filmseen: t('Vyber si v Sadách režiséra, sérii nebo cenu a odškrtávej, co už znáš.', 'Pick a director, a series or an award in the sets and tick what you have seen.'),
    }[activeSpace().preset];
    return (
      pageHead({ title: s.name }) +
      '<section class="panel c-first">' + spaceMark(activeSpace(), 64) +
      '<h2>' + e(t('Sbírka je prázdná', 'The collection is empty')) + '</h2><p class="muted">' +
      e(hint || t('Stačí název. Rok, země, odhad hodnoty a další údaje doplníš kdykoli později.', 'A name is enough. Year, country, estimate and the rest can follow any time.')) +
      // A collection of things seen starts in its sets; any other with its first item.
      '</p><div class="form-actions">' +
      (seesArt()
        ? anchor('c-sets', {}, icon('check', 18) + '<span>' + t('Otevřít sady', 'Open the sets') + '</span>', 'btn btn-primary') + addButton('owned', 'btn btn-ghost')
        : addButton() + anchor('c-settings', {}, icon('settings', 18) + '<span>' + t('Upravit pole sbírky', 'Edit fields') + '</span>', 'btn btn-ghost')) +
      '</div></section>'
    );
  }
  const v = o.value;
  const hero =
    '<section class="c-hero"><div class="hero-top">' + spaceMark(activeSpace(), 56) +
    '<div><span class="hero-greet">' + e(t('Moje sbírka', 'My collection')) + '</span><h1>' + e(s.name) + '</h1><p>' +
    e(count(s.pieces)) + (s.wanted ? ' · ' + e(wantedCount(s.wanted)) : '') +
    '</p></div></div><div class="stats">' +
    statBox(v.priced ? money(v.amount, v.currency, 100) : '—', t('Hodnota', 'Value'), ['c-value', {}]) +
    statBox(f(v.priced) + ' / ' + f(v.items), t('Oceněno', 'Priced'), ['c-items', { unpriced: '1' }]) +
    statBox(f(o.unidentified), t('Neurčeno', 'Unidentified'), ['c-items', { ident: 'unknown' }]) +
    '</div></section>';
  const quick =
    '<div class="c-quick">' + addButton() + addButton('wanted', 'btn btn-ghost') +
    anchor('c-items', {}, icon('grid', 18) + '<span>' + t('Vše', 'All') + '</span>', 'btn btn-ghost') + '</div>';
  const newest = o.newest.length
    ? '<section class="panel"><div class="panel-head"><h2>' + t('Nejnovější', 'Newest') + '</h2>' +
      anchor('c-items', {}, t('Vše', 'All'), 'btn btn-sm btn-ghost') + '</div><div class="card-grid c-grid">' + o.newest.map(tile).join('') + '</div></section>'
    : '';
  const groups = [
    o.albums.length ? group(t('Podle alb', 'By album'), o.albums.map((a) => [a.name, a.items, ['c-items', { album: a.id }]])) : '',
    o.countries.length ? group(t('Podle zemí', 'By country'), o.countries.map((c) => [countryName(c.country), c.n, ['c-items', { country: c.country }]])) : '',
    o.decades.length ? group(t('Podle období', 'By period'), o.decades.map((d) => [d.decade + '–' + (d.decade + 9), d.n, ['c-items', { decade: d.decade }]])) : '',
  ].join('');
  return hero + quick + newest + (groups ? '<div class="c-groups">' + groups + '</div>' : '');
}
const statBox = (value, caption, link) =>
  '<a class="stat" href="' + e(href(...link)) + '"><span class="stat-value">' + e(value) + '</span><span class="stat-label">' + e(caption) + '</span></a>';
const group = (title, rows) =>
  '<section class="panel"><div class="panel-head"><h2>' + e(title) + '</h2></div><div class="list">' +
  rows.map(([name, n, link]) => anchor(link[0], link[1], '<span class="row-main"><span class="row-title">' + e(name) + '</span></span><span class="row-end">' + f(n) + '</span>', 'row')).join('') +
  '</div></section>';

/* ---------------- Items and wanted ---------------- */
const VIEW_KEY = 'rf-items-view';
export async function itemsView(q, wanted = false) {
  const [d, r] = await Promise.all([
    collectionData(),
    api('v2/items?' + new URLSearchParams({ ...clean(q), sp: sp(), state: wanted ? 'wanted' : 'owned' })),
  ]);
  const view = q.view || (localStorage.getItem?.(VIEW_KEY) ?? 'grid');
  const route_ = wanted ? 'c-wanted' : 'c-items';
  const filters = filterRow(d, q, route_, r.total);
  // In "K doplnění" a tap opens the form at once, and saving goes on to the next waiting item.
  const run = !wanted && !!q.todo;
  if (run) runSeen.clear();
  const list = r.items.length
    ? view === 'list'
      ? '<div class="panel"><div class="list">' + r.items.map((it) => row(it, run)).join('') + '</div></div>'
      : '<div class="card-grid c-grid">' + r.items.map((it, i) => tile(it, i, run)).join('') + '</div>'
    : anyFilter(q)
      ? empty(t('Nic neodpovídá filtrům', 'Nothing matches the filters'), '', anchor(route_, {}, t('Zrušit filtry', 'Clear filters'), 'btn btn-ghost'), 'search')
      : wanted
        ? empty(t('Zatím nic nehledáš', 'Nothing on your wanted list'), t('Hledaný předmět nemusí mít fotku. Až ho seženeš, jedním klepnutím ho přesuneš do sbírky.', 'A wanted item needs no photo. Once you get it, one tap moves it into the collection.'), addButton('wanted'), 'heart')
        : empty(t('Sbírka je prázdná', 'The collection is empty'), '', addButton(), activeSpace().mark);
  return (
    pageHead({
      title: wanted ? wantedTitle() : nounTitle(),
      // While a filter is on, the count line under the bar says how many match.
      sub: anyFilter(q) ? '' : e(count(r.total)),
      // On a phone the + in the tab bar adds to the collection, so only Wanted keeps its button.
      actions: wanted ? addButton('wanted') : addButton('owned', 'btn btn-primary not-phone'),
    }).replace('class="page-head"', 'class="page-head is-compact"') +
    filters +
    list +
    pager(route_, q, r.page, r.pages)
  );
}
const clean = (q) => Object.fromEntries(Object.entries(q).filter(([k, v]) => v !== '' && v != null && k !== 'sp' && k !== 'view'));
const anyFilter = (q) => ['q', 'album', 'tag', 'country', 'ident', 'unpriced', 'todo', 'face', 'decade'].some((k) => q[k]) || Object.keys(q).some((k) => k.startsWith('f_') && q[k]);

const SORT_NAMES = () => [
  ['', t('Nejnovější', 'Newest')],
  ['title', t('Název A–Z', 'Title A–Z')],
  ['year', t('Rok', 'Year')],
  ['value', t('Hodnota', 'Value')],
];
const faceText = (x) => (x.face_value == null ? '' : f(x.face_value) + (x.face_unit ? ' ' + x.face_unit : ''));
/**
 * What this collection filters by, in the order of the bar: { key, caption, all, rows: [[value, label]] }.
 * The collector's own sorting first (album), then the common fields that have something to choose
 * from, then the template's own select and yes/no fields.
 */
function listFilters(d) {
  const own = d.fields.filter((x) => !x.retired && (x.type === 'select' || x.type === 'bool'));
  return [
    d.albums.length && {
      key: 'album',
      caption: t('Album', 'Album'),
      all: t('Všechna alba', 'All albums'),
      rows: [...d.albums.map((a) => [String(a.id), a.name]), ['none', t('Bez alba', 'No album')]],
    },
    { key: 'country', caption: t('Země', 'Country'), all: t('Všechny země', 'All countries'), rows: d.countries.map((c) => [c.country, countryName(c.country)]) },
    { key: 'face', caption: t('Nominál', 'Face value'), all: t('Všechny nominály', 'All face values'), rows: (d.faces || []).map((x) => [x.face_value + ' ' + (x.face_unit || ''), faceText(x)]) },
    // Only the values some item really has, in the template's order; a field nobody filled offers no filter.
    ...own.map((x) => {
      const used = d.field_values?.[x.key];
      const has = (v) => !used || used.some((u) => String(u) === String(v));
      return {
        key: 'f_' + x.key,
        caption: x.label,
        all: t('Vše', 'All'),
        rows: x.type === 'bool' ? (used && !used.length ? [] : [['1', t('Ano', 'Yes')], ['0', t('Ne', 'No')]]) : (x.options || []).filter(has).map((o) => [o, optionText(x, o)]),
        always: true,
      };
    }),
    { key: 'decade', caption: t('Období', 'Period'), all: t('Všechna období', 'All periods'), rows: (d.decades || []).map((x) => [String(x.decade), x.decade + '–' + (x.decade + 9)]) },
    { key: 'tag', caption: t('Štítek', 'Tag'), all: t('Všechny štítky', 'All tags'), rows: d.tags.map((x) => [x.tag, x.tag]) },
    { key: 'ident', caption: t('Určení', 'Identification'), all: t('Vše', 'All'), rows: IDENT.map(([k, l]) => [k, t(...l)]), always: true },
  ].filter((x) => x && (x.rows.length > 1 || (x.always && x.rows.length)));
}
let barFilters = []; // the filters of the list on screen, for the chip pickers
/** One filter bar like the card lists have: search, the order, a chip per filter, the view switch. */
function filterRow(d, q, route_, total) {
  barFilters = listFilters(d);
  const view = q.view || localStorage.getItem?.(VIEW_KEY) || 'grid';
  const sortName = SORT_NAMES().find(([v]) => v === (q.sort || ''))?.[1] || SORT_NAMES()[0][1];
  const pick = (key, text, attrs = '') =>
    '<button type="button" data-c-action="pick" data-key="' + e(key) + '" aria-haspopup="dialog" ' + attrs + '>' + text + '</button>';
  const chip = ({ key, caption, rows }) => {
    const value = q[key] ? rows.find(([v]) => v === String(q[key]))?.[1] || String(q[key]) : '';
    // A yes/no field reads as "Prošlá poštou: Ano".
    const shown = value && rows.length === 2 && key.startsWith('f_') ? caption + ': ' + value : value;
    if (!value)
      return pick(key, '<span>' + e(caption) + '</span>' + icon('down', 14), 'class="pill-link filter-chip" aria-label="' + e(caption) + '"');
    return (
      '<span class="pill-link filter-chip is-on">' +
      pick(key, '<span>' + e(shown) + '</span>', 'aria-label="' + e(caption + ': ' + value) + '"') +
      anchor(route_, { ...q, [key]: undefined, page: undefined }, icon('x', 14), 'filter-chip-x', 'aria-label="' + e(t('Odebrat filtr', 'Remove filter') + ' ' + value) + '"') +
      '</span>'
    );
  };
  return (
    '<section class="filter-bar' + (q.q ? ' is-searching' : '') + '" data-filter-bar aria-label="' + e(t('Hledání a filtry', 'Search and filters')) + '">' +
    '<form class="searchbox filter-search" data-form="c-filter" data-route="' + route_ + '" role="search">' + icon('search', 18) +
    '<input class="input" type="search" name="q" enterkeyhint="search" autocomplete="off" value="' + e(q.q || '') + '" aria-label="' +
    e(t('Hledat v názvu, poznámce a štítcích', 'Search title, note and tags')) + '" placeholder="' + e(t('Název, poznámka, štítek', 'Title, note, tag')) + '"></form>' +
    '<div class="filter-chips chip-scroll">' +
    '<button type="button" data-action="filter-search" class="pill-link filter-chip only-phone" aria-label="' + e(t('Hledat v seznamu', 'Search this list')) + '">' + icon('search', 18) + '</button>' +
    pick('sort', icon('sort', 16) + '<span>' + e(sortName) + '</span>' + icon('down', 14), 'class="pill-link filter-chip' + (q.sort ? ' is-set' : '') + '" aria-label="' + e(t('Řazení', 'Sort') + ': ' + sortName) + '"') +
    // Items saved from photos alone that still wait for their name: one tap lists them.
    (route_ === 'c-items' && (d.todo || q.todo)
      ? anchor(route_, { ...q, todo: q.todo ? undefined : 1, page: undefined },
          '<span>' + e(t('K doplnění', 'To complete')) + (q.todo ? '' : ' · ' + f(d.todo)) + '</span>' + (q.todo ? icon('x', 14) : ''),
          'pill-link filter-chip' + (q.todo ? ' is-on' : ''), 'aria-pressed="' + (q.todo ? 'true' : 'false') + '"')
      : '') +
    // What is switched on comes first, so it stays in sight on a phone.
    [...barFilters.filter((x) => q[x.key]), ...barFilters.filter((x) => !q[x.key])].map(chip).join('') +
    anchor(route_, { ...q, view: view === 'list' ? 'grid' : 'list' }, icon(view === 'list' ? 'grid' : 'menu', 16) + '<span>' + (view === 'list' ? t('Mřížka', 'Grid') : t('Seznam', 'List')) + '</span>',
      'pill-link filter-chip', 'data-c-view="' + (view === 'list' ? 'grid' : 'list') + '"') +
    '</div></section>' +
    (anyFilter(q)
      ? '<div class="toolbar-meta"><span class="result-count"><b>' + f(total) + '</b> ' + e(word(total)) + '</span>' +
        anchor(route_, { sort: q.sort, view: q.view }, t('Zrušit filtry', 'Clear filters'), 'link-more') + '</div>'
      : '')
  );
}
/** A chip of the bar opens its choices in the picker sheet. */
function pickFilter(btn) {
  const { name, q } = route();
  const key = btn.dataset.key;
  const def = key === 'sort' ? { caption: t('Řazení', 'Sort'), rows: SORT_NAMES() } : barFilters.find((x) => x.key === key);
  if (!def) return;
  pickSheet({
    title: def.caption,
    options: [...(key === 'sort' ? [] : [{ value: '', label: def.all }]), ...def.rows.map(([value, label]) => ({ value, label }))],
    value: q[key] || '',
    anchor: btn.closest('.filter-chip') || btn,
    search: def.rows.length > 16,
    pick: (o) => go(name, { ...clean(q), view: q.view, [key]: o.value || undefined, page: undefined }),
  });
}

/* ---------------- Detail ---------------- */
export async function itemView(q) {
  const [it, d, sc] = await Promise.all([
    api('v2/item?id=' + encodeURIComponent(q.id)),
    collectionData(),
    api('v2/collection/showcase/item?id=' + encodeURIComponent(q.id)).catch(() => null),
  ]);
  const coin = it.catalog_ref ? (await api('v2/coins/coin?ref=' + encodeURIComponent(it.catalog_ref) + '&lang=' + state.lang).catch(() => null))?.coin : null;
  const rows = (pairs) =>
    pairs.filter(([, v]) => v !== '' && v != null && v !== false).map(([k, v]) => '<div class="c-dl-row"><dt>' + e(k) + '</dt><dd>' + v + '</dd></div>').join('');
  const groupDl = (title, pairs) => {
    const body = rows(pairs);
    return body ? '<section class="c-dl"><h3>' + e(title) + '</h3><dl>' + body + '</dl></section>' : '';
  };
  // Values a tool filled in and nobody confirmed yet (suggest() by the form) say so.
  const sugg = new Map(suggestedOf(it).map((m) => [m.key, m]));
  const chip = (key) => (sugg.has(key) ? ' <small class="c-sugg-chip" title="' + e(suggestedBy(sugg.get(key))) + '">' + t('navrženo', 'suggested') + '</small>' : '');
  const tpl = d.fields
    .map((x) => {
      const v = it.fields[x.key];
      if (v == null || v === '') return [x.label, ''];
      // Private values (a serial number) stay hidden until asked for, e.g. when the screen is shown to someone.
      if (x.private)
        return [x.label, '<span class="c-private" data-c-private><span class="c-private-mask" aria-hidden="true">••••••</span><span class="c-private-value" hidden>' + tplValue(x, v) + '</span>' +
          '<button type="button" class="icon-btn sm" data-c-reveal aria-label="' + e(t('Ukázat soukromé pole', 'Show private field')) + '">' + icon('eye', 16) + '</button></span>' + chip('f_' + x.key)];
      return [x.label, tplValue(x, v) + chip('f_' + x.key)];
    });
  const back = it.state === 'wanted' ? ['c-wanted', {}, wantedTitle()] : ['c-items', {}, nounTitle()];
  return (
    pageHead({
      title: titleOf(it),
      sub: e([it.todo ? t('K doplnění', 'To complete') : '', meta(it), it.qty > 1 ? f(it.qty) + ' ' + t('ks', 'pcs') : ''].filter(Boolean).join(' · ')),
      back,
      actions:
        anchor('c-edit', { id: it.id }, icon('edit', 18) + '<span>' + (it.todo ? t('Doplnit', 'Add details') : t('Upravit', 'Edit')) + '</span>', 'btn btn-primary') +
        (it.state === 'wanted' ? '<button type="button" class="btn btn-ghost" data-c-action="got" data-id="' + it.id + '">' + icon('check', 18) + '<span>' + gotText(true) + '</span></button>' : ''),
    }) +
    '<div class="c-detail"><div class="c-detail-art">' + (activeSpace().kind === 'coins' ? coinSides(it) : thumb(it, 'big') + pictureSource(it)) + gallery(it) + capturesBox(it) + '</div><div class="c-detail-body">' +
    (sugg.size
      ? '<p class="c-sugg-bar"><span>' + e(suggestedText([...sugg.values()])) + '</span><button type="button" class="btn btn-ghost sm" data-c-action="confirm" data-id="' + it.id + '">' + icon('check', 16) + '<span>' + t('Potvrdit', 'Confirm') + '</span></button></p>'
      : '') +
    groupDl(t('Určení', 'Identity'), [
      [t('Rok', 'Year'), years(it) ? e(years(it)) + chip('year_from') : ''],
      [t('Země / původ', 'Country / origin'), it.country ? e(countryName(it.country)) + chip('country') : ''],
      [t('Určení', 'Identification'), e(label(IDENT, it.ident))],
      [t('Katalog', 'Catalogue'), it.catalog_ref ? coinRef(coin, it.catalog_ref) : ''],
    ]) +
    groupDl(t('Šablona sbírky', 'Collection fields'), tpl) +
    groupDl(t('Kus', 'Piece'), [
      [t('Počet', 'Quantity'), f(it.qty)],
      [t('Stav', 'Condition'), it.condition ? e(it.condition) + chip('condition') : ''],
      [t('Štítky', 'Tags'), it.tags.map((x) => anchor('c-items', { tag: x }, e(x), 'chip')).join(' ')],
    ]) +
    groupDl(t('Hodnota', 'Value'), [
      [t('Nominál', 'Face value'), it.face_value != null ? e(f(it.face_value) + (it.face_unit ? ' ' + it.face_unit : '')) + chip('face_value') : ''],
      [t('Odhad za kus', 'Estimate per piece'), it.est_amount != null ? e(money(it.est_amount, it.est_currency)) + (it.est_source ? ' <small class="muted">' + e(it.est_source) + '</small>' : '') + (it.est_date ? ' <small class="muted">' + e(date(it.est_date)) + '</small>' : '') : ''],
    ]) +
    groupDl(t('Pořízení', 'Acquired'), [
      [t('Datum', 'Date'), it.acquired ? e(date(it.acquired)) : ''],
      [t('Cena', 'Price'), it.paid_amount != null ? e(money(it.paid_amount, it.paid_currency)) : ''],
      [t('Odkud', 'From'), e(label(ORIGINS, it.origin))],
    ]) +
    groupDl(t('Umístění', 'Location'), [
      [t('Album', 'Album'), it.album ? anchor('c-items', { album: it.album_id }, e(it.album)) : ''],
      [t('Kde', 'Where'), e(it.location || '')],
    ]) +
    (coin?.numista ? numistaBox(coin.numista) : '') +
    (it.note ? '<section class="c-dl"><h3>' + t('Poznámka', 'Note') + '</h3><p class="c-note">' + e(it.note) + '</p></section>' : '') +
    '<div class="form-actions c-detail-actions">' +
    // K06: a showcase of picked items shows this one only once it is added here.
    (sc?.on && sc.scope === 'picked' && sc.owned
      ? '<button type="button" class="btn btn-ghost" data-c-action="showcase-pick" data-id="' + it.id + '" data-on="' + (sc.picked ? '0' : '1') + '" aria-pressed="' + sc.picked + '">' +
        icon(sc.picked ? 'eyeoff' : 'eye', 18) + '<span>' + (sc.picked ? t('Odebrat z výlohy', 'Remove from showcase') : t('Přidat do výlohy', 'Add to showcase')) + '</span></button>'
      : '') +
    (it.qty > 1 ? '<button type="button" class="btn btn-ghost" data-c-action="split" data-id="' + it.id + '">' + icon('layers', 18) + '<span>' + t('Rozdělit', 'Split') + '</span></button>' : '') +
    anchor('c-edit', { copy: it.id }, icon('plus', 18) + '<span>' + t('Duplikovat', 'Duplicate') + '</span>', 'btn btn-ghost') +
    '<button type="button" class="btn btn-ghost c-danger" data-c-action="remove" data-id="' + it.id + '">' + icon('trash', 18) + '<span>' + t('Smazat', 'Delete') + '</span></button>' +
    '</div></div></div>'
  );
}

/**
 * A coin has two sides: obverse and reverse next to each other, each round. A side without a
 * photo is a place to add one (the obverse shows the face value meanwhile). A second photo taken
 * before sides were told apart counts as the reverse.
 */
function coinSides(it) {
  const front = it.photos.find((p) => p.role === 'front') || it.photos.find((p) => p.role !== 'back');
  const back = it.photos.find((p) => p.role === 'back') || it.photos.find((p) => p !== front && p.role === 'front');
  const side = (p, role, caption) =>
    '<figure class="c-side">' +
    (p
      ? '<a class="c-side-coin has-photo" href="' + photoUrl(p.id, false) + '" target="_blank" rel="noopener"><img src="' + photoUrl(p.id, false) + '" alt="' + e(caption + ' · ' + it.title) + '"></a>'
      : '<label class="c-side-coin is-empty c-photo-btn" title="' + e(t('Vyfotit nebo přidat fotku', 'Take or add a photo')) + '">' +
        ((role === 'front' && coinFace(it, 'big')) || icon('camera', 26)) +
        '<input type="file" accept="image/*" data-c-photo="' + it.id + '" data-role="' + role + '" hidden></label>') +
    '<figcaption>' + e(caption) + (p ? '' : ' <small class="muted">' + icon('plus', 12) + t('fotka', 'photo') + '</small>') + '</figcaption></figure>';
  return '<div class="c-sides">' + side(front, 'front', t('Líc', 'Obverse')) + side(back, 'back', t('Rub', 'Reverse')) + '</div>';
}

/** Whose picture the item page shows while it is the catalogue's, with its credit when it has one. */
function pictureSource(it) {
  const p = it.picture;
  if (!p?.url || (it.photos.length && it.photos[0].role !== 'document')) return '';
  const line = e(t('Obrázek: {0}', 'Picture: {0}', [[p.via, p.credit].filter(Boolean).join(' · ') || t('katalog', 'catalogue')]));
  // A source that asks for a link back (TVmaze) gets the line as a link to the picture's page there.
  return '<p class="c-pic-src muted">' + (p.page ? '<a href="' + e(p.page) + '" target="_blank" rel="noopener">' + line + '</a>' : line) + '</p>';
}
function gallery(it) {
  const ROLE = { front: t('Líc / přední', 'Front'), back: t('Rub / zadní', 'Back'), detail: t('Detail', 'Detail'), document: t('Doklad', 'Document') };
  const linked = !!pictureSource(it);
  return (
    (it.photos.length > 1 || it.photos.length
      ? '<div class="c-gallery">' +
        it.photos
          .map((p, i) =>
            '<figure class="c-shot' + (i === 0 ? ' is-cover' : '') + '"><a href="' + photoUrl(p.id, false) + '" target="_blank" rel="noopener"><img src="' + photoUrl(p.id) + '" alt="" loading="lazy"></a>' +
            // While the catalogue's picture stands above, a photo of the label is no cover.
            '<figcaption><small>' + e(i === 0 && !linked ? t('Titulní', 'Cover') : ROLE[p.role]) + '</small>' +
            (i ? '<button type="button" class="icon-btn sm" data-c-action="photo-first" data-id="' + p.id + '" aria-label="' + e(t('Nastavit jako titulní', 'Make cover')) + '">' + icon('star', 14) + '</button>' : '') +
            '<button type="button" class="icon-btn sm" data-c-action="photo-remove" data-id="' + p.id + '" aria-label="' + e(t('Smazat fotku', 'Delete photo')) + '">' + icon('trash', 14) + '</button></figcaption></figure>')
          .join('') +
        '</div>'
      : '') +
    photoButton(it.id, it.photos.length ? t('Přidat fotku', 'Add a photo') : t('Vyfotit nebo přidat fotku', 'Take or add a photo')) +
    '<p class="c-upload" aria-live="polite"></p>'
  );
}

/* ---------------- 3D and video records (server/collections-captures.mjs) ----------------
   Recorded in the app itself (item-capture-wizard.js); Spacesnaiper only works in the background.
   The third entry is the wizard mode a button opens. */
const CAPTURE_MODES = [
  ['object', ['Obejít předmět', 'Walk around'], 'sparkles', 'scan3d'],
  ['video', ['Video', 'Video'], 'camera', 'video'],
  ['spin', ['Otáčení na podložce', 'Turntable spin'], 'layers', 'spin'],
];
const CAPTURE_STATUS = {
  // Only the former hand-over to the Spacesnaiper app left records waiting; they can no longer finish.
  pending: ['Nedokončeno', 'Not finished'],
  captured: ['Nahráno', 'Recorded'],
  exported: ['Připraveno', 'Ready'],
  cancelled: ['Zrušeno', 'Cancelled'],
  failed: ['Nepovedlo se', 'Failed'],
};
const captureFile = (id) => '/api/v2/items/capture-file?id=' + id;
/** Light previews of a record: poster, video, a spin to drag through, the 3D file (server importPreviews). */
function capturePreview(c) {
  if (c.preview === 'queued') return '<p class="c-capture-preview muted">' + t('Stahuji náhledy ze Spacesnaiperu…', 'Fetching previews from Spacesnaiper…') + '</p>';
  if (c.preview === 'failed')
    return '<p class="c-capture-preview muted">' + t('Náhledy se nepodařilo stáhnout. Originál je ve Spacesnaiperu.', 'The previews could not be fetched. The original is in Spacesnaiper.') + '</p>';
  if (c.preview !== 'ready' || !c.files?.length) return '';
  const by = (role) => c.files.filter((f) => f.role === role);
  const poster = by('poster')[0];
  const video = by('video')[0];
  const frames = by('frame');
  const model = by('splat')[0] || by('mesh')[0];
  if (!video && frames.length > 1) preloadSpinFrames(frames.map((f) => f.id).join(','));
  return (
    '<div class="c-capture-preview">' +
    (video
      ? '<video controls playsinline preload="metadata" src="' + captureFile(video.id) + '"' + (poster ? ' poster="' + captureFile(poster.id) + '"' : '') + '></video>'
      : frames.length
        ? '<figure class="c-spin" data-c-spin="' + e(frames.map((f) => f.id).join(',')) + '"><img src="' + captureFile(frames[0].id) + '" alt="' + e(t('Otáčení předmětu', 'Item spin')) + '" draggable="false">' +
          '<input type="range" min="0" max="' + (frames.length - 1) + '" value="0" aria-label="' + e(t('Otočit předmět', 'Turn the item')) + '"></figure>'
        : poster
          ? '<img src="' + captureFile(poster.id) + '" alt="" loading="lazy">'
          : '') +
    (model
      ? (model.mime === 'model/vnd.usdz+zip'
          ? '<div class="c-3d-actions"><a class="btn btn-ghost sm" rel="ar" href="' + captureFile(model.id) + '">' + icon('box', 16) + '<span>' + t('Otevřít ve 3D / AR', 'Open in 3D / AR') + ' · ' + e(f(Math.round(model.bytes / 1024 / 1024 * 10) / 10)) + ' MB</span></a></div>'
          : '<div class="c-3d" data-c-3d="' + model.id + '" data-kind="' + (model.role === 'splat' ? 'splat' : 'mesh') + '" hidden></div>' +
            '<div class="c-3d-actions"><button type="button" class="btn btn-ghost sm" data-c-3d-open="' + model.id + '">' + icon('box', 16) + '<span>' + t('Prohlédnout ve 3D', 'View in 3D') + '</span></button>' +
            '<a class="btn btn-ghost sm" href="' + captureFile(model.id) + '" download>' + icon('download', 16) + '<span>' + (model.role === 'splat' ? t('3D splat', '3D splat') : t('3D model (GLB)', '3D model (GLB)')) + ' · ' + e(f(Math.round(model.bytes / 1024 / 1024 * 10) / 10)) + ' MB</span></a></div>')
      : '') +
    '</div>'
  );
}
document.addEventListener('click', (ev) => {
  const btn = ev.target.closest?.('[data-c-reveal]');
  if (!btn) return;
  const box = btn.closest('[data-c-private]');
  const shown = !box.querySelector('.c-private-value').hidden;
  box.querySelector('.c-private-value').hidden = shown;
  box.querySelector('.c-private-mask').hidden = !shown;
  btn.setAttribute('aria-label', shown ? t('Ukázat soukromé pole', 'Show private field') : t('Skrýt soukromé pole', 'Hide private field'));
  btn.innerHTML = icon(shown ? 'eye' : 'eyeoff', 16);
});
/** "View in 3D" loads the viewer (and its libraries) only on demand; a second press closes it. */
const closers = new WeakMap();
document.addEventListener('click', async (ev) => {
  const btn = ev.target.closest?.('[data-c-3d-open]');
  if (!btn) return;
  const box = btn.closest('.c-capture-preview')?.querySelector('[data-c-3d="' + btn.dataset.c3dOpen + '"]');
  if (!box) return;
  const label = btn.querySelector('span');
  if (closers.has(box)) {
    closers.get(box)();
    closers.delete(box);
    box.hidden = true;
    box.replaceChildren();
    label.textContent = t('Prohlédnout ve 3D', 'View in 3D');
    return;
  }
  box.hidden = false;
  box.textContent = t('Načítám 3D…', 'Loading 3D…');
  btn.disabled = true;
  try {
    const { open3d } = await import('./capture-3d.js');
    const close = await open3d(box, captureFile(box.dataset.c3d), box.dataset.kind);
    if (!box.isConnected) { close(); return; }
    const observer = new MutationObserver(() => { if (!box.isConnected) dispose(); });
    function dispose() { observer.disconnect(); close(); closers.delete(box); }
    observer.observe(document.querySelector('#shell') || document.body,{childList:true,subtree:true});
    closers.set(box, dispose);
    label.textContent = t('Zavřít 3D', 'Close 3D');
  } catch (err) {
    console.warn('3d', err);
    box.textContent = t('3D náhled se nepodařilo otevřít. Soubor jde stáhnout.', 'The 3D preview could not be opened. The file can be downloaded.');
  } finally {
    btn.disabled = false;
  }
});
/** Preload all frames of a 360° spin once so first drag/scrub is instant 60 FPS with zero flicker. */
const preloadedSpins = new Set();
function preloadSpinFrames(idsCsv) {
  if (!idsCsv || preloadedSpins.has(idsCsv)) return;
  preloadedSpins.add(idsCsv);
  const ids = String(idsCsv).split(',').filter(Boolean);
  for (let i = 1; i < ids.length; i++) {
    const img = new Image();
    img.decoding = 'async';
    img.src = captureFile(ids[i]);
  }
}
/** Dragging over a spin (or its slider) shows the next frame; all frames preload smoothly. */
function spinTo(fig, i) {
  preloadSpinFrames(fig.dataset.cSpin);
  const ids = fig.dataset.cSpin.split(',');
  const n = ((i % ids.length) + ids.length) % ids.length;
  fig.querySelector('img').src = captureFile(ids[n]);
  fig.querySelector('input').value = n;
}
document.addEventListener('input', (ev) => {
  const fig = ev.target.closest?.('[data-c-spin]');
  if (fig && ev.target.type === 'range') spinTo(fig, Number(ev.target.value));
});
document.addEventListener('pointerdown', (ev) => {
  const fig = ev.target.closest?.('[data-c-spin]');
  if (!fig || ev.target.type === 'range') return;
  preloadSpinFrames(fig.dataset.cSpin);
  const x0 = ev.clientX;
  const start = Number(fig.querySelector('input').value);
  const step = Math.max(4, fig.clientWidth / fig.dataset.cSpin.split(',').length);
  const move = (m) => spinTo(fig, start + Math.round((x0 - m.clientX) / step));
  const up = () => (removeEventListener('pointermove', move), removeEventListener('pointerup', up));
  addEventListener('pointermove', move);
  addEventListener('pointerup', up);
});
let previewTimer = 0;
function capturesBox(it) {
  const list = it.captures || [];
  // Previews download in the background: look again shortly while one is on its way.
  clearTimeout(previewTimer);
  if (list.some((c) => c.preview === 'queued')) {
    const here = location.hash;
    previewTimer = setTimeout(() => location.hash === here && refresh(), 3000);
  }
  const modeName = (m) => t(...(CAPTURE_MODES.find(([k]) => k === m)?.[1] || ['', '']));
  return (
    '<section class="c-captures" data-c-captures="' + it.id + '"><h3>' + t('3D a video', '3D and video') + '</h3>' +
    (list.length
      ? '<ul class="c-capture-list">' +
        list
          .map((c) =>
            '<li><span><b>' + e(modeName(c.mode)) + '</b> ' +
            '<span class="chip' + (c.status === 'failed' ? ' c-danger' : c.status === 'pending' ? '' : ' ok') + '">' + e(t(...CAPTURE_STATUS[c.status])) + '</span>' +
            '<br><small class="muted">' + e(date(c.updated.slice(0, 10))) + (c.error ? ' · ' + e(c.error) : '') +
            (c.status === 'pending' ? ' · ' + e(t('Starší záznam, který se nedokončil. Můžeš ho odebrat.', 'An older record that never finished. You can remove it.')) : '') + '</small></span>' +
            '<button type="button" class="icon-btn sm" data-c-capture-remove="' + c.id + '" aria-label="' + e(t('Odebrat záznam', 'Remove the record')) + '">' + icon('trash', 14) + '</button>' +
            capturePreview(c) + '</li>')
          .join('') +
        '</ul>'
      : '') +
    '<div class="c-capture-modes">' +
    CAPTURE_MODES.map(([, l, ic, mode]) =>
      '<button type="button" class="btn btn-ghost sm" data-c-wizard-open="' + mode + '"' + (mode === 'spin' ? '' : ' data-direct="1"') + ' data-item="' + it.id + '" data-title="' + e(it.title) + '">' + icon(ic, 16) + '<span>' + e(t(...l)) + '</span></button>').join('') +
    '</div><small class="muted">' + t('Záznam vznikne přímo v aplikaci a uloží se k předmětu.', 'The record is made in the app and saved with the item.') + '</small>' +
    '<p class="c-capture-note" aria-live="polite"></p></section>'
  );
}
document.addEventListener('click', async (ev) => {
  const del = ev.target.closest('[data-c-capture-remove]');
  if (!del) return;
  const note = del.closest('[data-c-captures]').querySelector('.c-capture-note');
  try {
    await api('v2/items/capture-remove', { id: Number(del.dataset.cCaptureRemove) });
    refresh();
  } catch (err) {
    note.textContent = message(err);
  }
});
document.addEventListener('click', async (ev) => {
  const btn = ev.target.closest?.('[data-c-wizard-open]');
  if (!btn) return;
  const s = activeSpace();
  const form = btn.closest('form[data-form="c-item"]');
  const itemId = Number(btn.dataset.item || form?.elements?.id?.value || 0) || null;
  const draftTitle = String(btn.dataset.title || form?.elements?.title?.value || '').trim();
  const initialMode = btn.dataset.cWizardOpen || 'photos';
  const directMode = btn.dataset.direct === '1';
  const { openCaptureWizard } = await import('./item-capture-wizard.js');
  openCaptureWizard({
    itemId,
    spaceId: s?.id || null,
    spaceKey: s?.key || '',
    title: draftTitle,
    preset: s?.preset || 'objects',
    kind: s?.kind || 'own',
    initialMode,
    directMode,
    onPhotosReady({ files, identify }) {
      if (form && form.isConnected) {
        const dt = new DataTransfer();
        for (const fl of files) dt.items.add(fl);
        const inp = form.querySelector('.c-form-photo [data-c-photo]') || form.querySelector('[data-c-photo]');
        if (inp) {
          inp.files = dt.files;
          inp.dispatchEvent(new Event('change', { bubbles: true }));
        }
        if (identify && files[0]) {
          const aiInp = form.querySelector('[data-c-ai-item-file]') || form.querySelector('[data-c-nature-file]') || form.querySelector('[data-c-label-file]');
          if (aiInp) {
            const dt1 = new DataTransfer();
            dt1.items.add(files[0]);
            aiInp.files = dt1.files;
            aiInp.dispatchEvent(new Event('change', { bubbles: true }));
          }
        }
        return;
      }
      const via = identify ? (NATURE_PRESETS.has(s?.preset) ? 'nature' : 'ai-item') : s?.kind === 'coins' ? 'coin' : 'photo';
      handoff = { via, files };
      location.hash = href('c-edit', { via });
    },
    onSaved({ itemId: savedId }) {
      const target = href('c-item', { id: savedId });
      if (location.hash === target) refresh();
      else location.hash = target;
    },
  });
});
/** #c-capture?url=rarityfolio://capture?… (from ios SceneDelegate): saves the answer, opens the item. */
export async function captureReturnView(q) {
  try {
    const r = await api('v2/items/capture-return', q.url ? { url: q.url } : q);
    location.replace('#c-item?id=' + r.item + '&sp=' + encodeURIComponent(r.space));
    return '';
  } catch (err) {
    return pageHead({ title: t('Záznam ze Spacesnaiperu', 'Record from Spacesnaiper') }) + '<p class="panel form-error">' + e(message(err)) + '</p>';
  }
}

/* ---------------- Přidat / Skenovat: one entry for an own collection ---------------- */
/**
 * The middle button of an own collection (#c-add) opens the capture screen (openCapture below):
 * the camera, the ways to record under the shutter, the search by name. What the collector
 * leaves it with (photos, a found item, a typed name) goes to the item form through `handoff`
 * (c-edit?via=…), which takes it up there (applyHandoff).
 * Card games keep their own scanner; nothing here talks to the card readers.
 */
let handoff = null;
/**
 * Whether photo recognition can run for this member here: the server has an AI service (or, for
 * plants, Pl@ntNet) and the visitor is a member. Consent is not part of it: without consent the
 * button stays and explains where to turn it on. Asked once a session; a failure hides nothing.
 */
let recognisers = null;
async function photoRecognition() {
  recognisers ||= Promise.all([api('v2/items/scan').catch(() => null), api('v2/nature/identify').catch(() => null)]).then(([item, nature]) => ({
    item: !item || (!!item.provider && item.member !== false),
    nature: !nature || ((nature.ai || nature.plantnet) && nature.member !== false),
  }));
  return recognisers;
}
export async function addView() {
  // "Přidat" opens the camera (openCapture below). This page is what is under it: the same ways
  // in without a camera — the search by name, photos from the device, an empty form — for a
  // computer, a camera that was refused, or after the camera is closed.
  const [d, can] = await Promise.all([collectionData(), photoRecognition()]);
  const coins = activeSpace().kind === 'coins';
  const body = (ic, title, sub) =>
    '<span class="row-icon">' + icon(ic, 20) + '</span><span class="row-main"><span class="row-title">' + e(title) + '</span><span class="row-sub">' + e(sub) + '</span></span>' + icon('right', 18);
  const file = (via, ic, title, sub) =>
    '<label class="row c-add-opt">' + body(ic, title, sub) + '<input type="file" accept="image/*" multiple data-c-add="' + via + '" hidden></label>';
  const link = (q, ic, title, sub) => anchor('c-edit', q, body(ic, title, sub), 'row c-add-opt');
  const preset = activeSpace().preset || '';
  const model =
    '<label class="row c-add-opt">' +
    body('upload', t('Nahrát 3D soubor', 'Upload a 3D file'), t('GLB, USDZ, SPZ, PLY nebo SPLAT.', 'GLB, USDZ, SPZ, PLY or SPLAT.')) +
    '<input type="file" accept=".glb,.usdz,.spz,.splat,.ply,model/gltf-binary,model/vnd.usdz+zip,application/octet-stream" data-c-add-model hidden></label>';
  if (route().q.cam !== '0' && captureAuto()) queueCapture(d, can);
  return (
    pageHead({ title: t('Přidat do sbírky', 'Add to the collection'), back: ['c-items', {}, nounTitle()] }) +
    '<section class="panel">' + (d.find ? findBox(d.find) : '') + '<div class="list c-add">' +
    (canCapture()
      ? '<button type="button" class="row c-add-opt" data-c-capture-open>' + body('camera', t('Otevřít kameru', 'Open the camera'), t('Fotí, čte kód a hledá v katalogu.', 'Photos, codes and the catalogue.')) + '</button>'
      : '') +
    (coins
      ? file('coin', 'image', t('Nahrát fotky mince', 'Upload photos of the coin'), t('Líc a rub, najde se v katalogu.', 'Both sides, found in the catalogue.'))
      : file('photo', 'image', t('Nahrát fotky', 'Upload photos'), t('Nejdřív fotky, údaje doplníš potom.', 'Photos first, details afterwards.'))) +
    link({}, 'edit', t('Zadat ručně', 'Enter by hand'), t('Prázdný formulář.', 'An empty form.')) +
    (seesArt()
      ? link({ state: 'wanted' }, 'heart', t('Přidat, co chci vidět', 'Add one to see'), t('Bez fotky, jen do seznamu.', 'No photo, just on the list.'))
      : link({ state: 'wanted' }, 'heart', t('Přidat hledaný kus', 'Add a wanted one'), t('Bez fotky, jen do seznamu Hledám.', 'No photo, just on the wanted list.'))) +
    (coins || NATURE_PRESETS.has(preset) ? '' : model) +
    '</div><p class="form-error c-add-note" role="alert"></p></section>'
  );
}

/* ---------------- The capture screen: "Přidat" opens the camera ---------------- */
/**
 * One screen for every own collection, in the shape of the card scanner: the camera at once, the
 * ways to record in a strip under the shutter, the search by name at the bottom. This file gives
 * the screen (public/item-capture-wizard.js) what belongs to the collection: which ways fit it,
 * its catalogue for a code or a box the camera reads, and what happens with the result — the card
 * of a found item saves it straight away, Hotovo opens the item draft with the photos.
 * The scanner of card games is another screen and nothing here talks to it.
 */
const MEDIA_PRESETS = new Set(['books', 'music', 'films', 'games']);
const CAPTURE_OFF = 'rf-capture-off';
const captureModeKey = () => 'rf-capture-mode:' + activeSpace().id;
const canCapture = () => !!navigator.mediaDevices?.getUserMedia && globalThis.isSecureContext !== false;
/** The camera opens by itself on a phone or tablet; a computer gets the page and a button. */
const captureAuto = () =>
  canCapture() && sessionStorage.getItem(CAPTURE_OFF) !== '1' && (!!globalThis.Capacitor?.isNativePlatform?.() || matchMedia('(pointer: coarse)').matches);
let captureScreen = null;
const captureOpen = () => (captureScreen && document.querySelector('.cw') ? captureScreen : null);
function queueCapture(d, can) {
  const at = location.hash;
  setTimeout(() => {
    if (location.hash === at && !document.querySelector('.cw')) openCapture(d, can).catch((err) => toast(message(err), { tone: 'error' }));
  }, 0);
}
/** The sets a LEGO box's text points to (server/lego-catalogue.mjs matchLegoText), best first. */
async function legoBoxSets(text) {
  const numbers = text.match(/(?<!\d)\d{3,7}(?!\d)/g) || [];
  const words = [...new Set(text.split(/[^\p{L}]+/u).filter((w) => w.length >= 3))].slice(0, 300);
  const { pieceCount } = await import('./label-parse.js');
  return (await api('v2/lookup/lego/box', { numbers: numbers.slice(0, 80), words, pieces: pieceCount(text) }).catch(() => null))?.items || [];
}
/** What the catalogue finds for the text of a photo just taken: a LEGO set by its box, a book by its printed ISBN. */
async function photoItems(file, preset) {
  const { readLabel } = await import('./label-scan.js');
  const text = (await readLabel(file)).trim();
  if (!text) return [];
  if (preset === 'lego') {
    const sets = await legoBoxSets(text);
    // Only a set the box names for sure comes up over the camera; a guess waits for the form.
    return sets[0]?.sure ? sets : [];
  }
  const { barcodesIn } = await import('./label-parse.js');
  const isbn = barcodesIn(text).find((c) => c.kind === 'isbn');
  return isbn ? (await api('v2/items/find?sp=' + sp() + '&code=' + encodeURIComponent(isbn.code))).items : [];
}
async function openCapture(d, can) {
  const s = activeSpace();
  const preset = s.preset || '';
  const coins = s.kind === 'coins';
  const isNature = NATURE_PRESETS.has(preset);
  // A LEGO box is found by its code whether or not the collection keeps the code in a field.
  const codes = !coins && (preset === 'lego' || d.fields.some((x) => x.type === 'barcode' && !x.retired));
  const modes = coins || isNature ? ['photos', 'multi'] : MEDIA_PRESETS.has(preset) ? ['photos', 'code', 'multi'] : ['photos', 'spin', '3d', 'multi', 'code'];
  const { openCaptureWizard } = await import('./item-capture-wizard.js');
  if (route().name !== 'c-add' || activeSpace().id !== s.id) return;
  captureScreen = openCaptureWizard({
    capture: true,
    spaceId: s.id,
    spaceKey: s.key || '',
    preset: preset || 'objects',
    kind: s.kind || 'own',
    spaceName: spaceName(s),
    spaceIcon: MARKS.includes(s.mark) ? s.mark : coins ? 'coin' : 'box',
    initialMode: codes && sessionStorage.getItem(captureModeKey()) === 'code' ? 'code' : 'photos',
    modes,
    // Coins are recognised by the form itself once it has both sides.
    ai: coins ? false : isNature ? can.nature : can.item,
    findHtml: d.find ? findBox(d.find) : '',
    cardHtml: (item) => {
      const line = foundLine(item);
      return foundArt(item) + '<span class="c-found-text"><b>' + e(item.title) + '</b>' + (line ? '<small>' + e(line) + '</small>' : '') + '<small>' + foundSource(item) + '</small></span>';
    },
    readCode: codes ? (n) => api('v2/items/find?sp=' + s.id + '&code=' + encodeURIComponent(n.code)).then((r) => r.items) : null,
    readPhoto: preset === 'lego' || preset === 'books' ? (file) => photoItems(file, preset) : null,
    /** "Přidat" on the card: saved as the catalogue has it, with the photos taken so far. */
    async addFound(item, { files = [], roles = [], via = '', code = '' } = {}) {
      // A code nobody knew, read before the item was found by name, stays with it in the collection's code field.
      const own = d.fields.find((x) => x.type === 'barcode' && !x.retired);
      const fill = own && code && item.fill?.['f_' + own.key] == null ? { ...item.fill, ['f_' + own.key]: code } : item.fill;
      // One operation key per card, so a second tap after a failed photo makes no second item.
      const it = await api('v2/items/found', { space: s.id, op: (item._op ||= newOp()), item: { set: item.set, fill, image: item.image, source: item.source, credit: item.credit, image_source: item.image_source, image_page: item.image_page } });
      const { uploadPhoto } = await import('./collections-photos.js');
      item._sent ||= new WeakSet();
      for (let i = 0; i < files.length; i++) {
        if (item._sent.has(files[i])) continue;
        await uploadPhoto(it.id, files[i], roles[i] || 'front');
        item._sent.add(files[i]);
      }
      // A LEGO code read before its set was known: remember the pair, so the code alone finds the set next time.
      if (item.kind === 'lego' && code && via !== 'barcode' && state.user?.member) api('v2/lookup/lego/barcode', { code, set: item.ref.slice(5) }).catch(() => {});
      return it;
    },
    /**
     * Víc kusů: every frame of the photo becomes an item that waits for its name ("K doplnění"),
     * with that part of the photo. A second press after a failure adds only what is missing.
     */
    async addSeveral(files, say) {
      const { uploadPhoto } = await import('./collections-photos.js');
      let n = 0;
      for (const file of files) {
        say?.(t('Přidávám {0} z {1}…', 'Adding {0} of {1}…', [n + 1, files.length]));
        const it = (file._item ||= await api('v2/items', { space: s.id, op: (file._op ||= newOp()), untitled: '1', state: 'owned', qty: 1 }));
        if (!file._sent) await uploadPhoto(it.id, file, 'front');
        file._sent = true;
        n++;
      }
      return n;
    },
    onSeveral(n) {
      toast(t('Přidáno {0}. Čekají v K doplnění.', 'Added {0}. They wait under To complete.', [n]));
      location.hash = href('c-items', { todo: 1 });
    },
    /** Hotovo, or "Upravit" on the card: the item draft, with the photos and what was found. */
    onPhotosReady({ files = [], roles = [], identify = false, found = null, via = '', code = '', spin = [], clip = null }) {
      const how = identify ? (isNature ? 'nature' : 'ai-item') : coins ? 'coin' : 'photo';
      // Found by the camera, not picked from a list: its values are suggestions in the draft.
      // A pick from the search is the collector's own choice and carries no mark.
      const mark = found && via !== 'search' ? { source: via === 'barcode' ? 'barcode' : 'photo', via: found.source } : null;
      handoff = { via: how, files, roles, item: found, mark, code, spin, clip, capture: true };
      location.hash = href('c-edit', { via: how });
    },
    onSaved({ itemId }) {
      location.hash = href('c-item', { id: itemId });
    },
    onMode: (m) => sessionStorage.setItem(captureModeKey(), m),
    // Refused or missing: next time "Přidat" shows the page with its button instead of asking again.
    onNoCamera: () => sessionStorage.setItem(CAPTURE_OFF, '1'),
    onClose({ added }) {
      captureScreen = null;
      // Something was added: to the list where it is. Nothing: to the ways without a camera.
      if (added) go('c-items');
      else location.replace(href('c-add', { cam: 0 }));
    },
  });
}
document.addEventListener('click', async (ev) => {
  const btn = ev.target.closest?.('[data-c-capture-open]');
  if (!btn) return;
  sessionStorage.removeItem(CAPTURE_OFF);
  const [d, can] = await Promise.all([collectionData(), photoRecognition()]);
  openCapture(d, can).catch((err) => {
    const note = btn.closest('.panel')?.querySelector('.c-add-note');
    if (note) note.textContent = message(err);
  });
});
document.addEventListener('change', async (ev) => {
  const el = ev.target;
  if (el.matches?.('[data-c-add-model]') && el.files?.[0]) {
    const file = el.files[0];
    el.value = '';
    const s = activeSpace();
    const { openCaptureWizard } = await import('./item-capture-wizard.js');
    openCaptureWizard({
      spaceId: s?.id || null,
      spaceKey: s?.key || '',
      preset: s?.preset || 'objects',
      kind: s?.kind || 'own',
      initialMode: 'hub',
      importFile: file,
      onSaved({ itemId }) {
        location.hash = href('c-item', { id: itemId });
      },
    });
    return;
  }
  if (!el.matches?.('[data-c-add]') || !el.files?.length) return;
  handoff = { via: el.dataset.cAdd, files: [...el.files] };
  location.hash = href('c-edit', { via: el.dataset.cAdd });
});
/**
 * Auto in the camera saw a walk around the item (item-capture-wizard.js keepOrbitFrame): the draft
 * offers its frames as a 360° spin. Off until ticked, and the small picture plays it, so the
 * collector can judge it first.
 */
function offerSpin(form, frames) {
  form._spin = frames?.length >= 8 ? frames : null;
  const at = form.querySelector('.c-form-photo');
  if (!form._spin || !at) return;
  const urls = form._spin.map((x) => URL.createObjectURL(x));
  at.insertAdjacentHTML(
    'beforeend',
    '<label class="c-check c-spin-offer"><input type="checkbox" data-c-spin-use><img src="' + urls[0] + '" alt="">' +
      '<span>' + e(t('Otáčení 360° z {0} snímků', '360° spin from {0} frames', [urls.length])) + '</span></label>',
  );
  const img = at.querySelector('.c-spin-offer img');
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let i = 0;
  const timer = setInterval(() => {
    if (!img.isConnected) {
      clearInterval(timer);
      for (const u of urls) URL.revokeObjectURL(u);
    } else if (!still) img.src = urls[(i = (i + 1) % urls.length)];
  }, 220);
}
/** The short video of the same walk ({ file, seconds, poster }), offered under the spin; nothing is uploaded unless ticked. */
function offerClip(form, clip) {
  form._clip = clip?.file?.size ? clip : null;
  const at = form.querySelector('.c-form-photo');
  if (!form._clip || !at) return;
  const poster = clip.poster ? URL.createObjectURL(clip.poster) : '';
  const mb = Math.max(1, Math.round(clip.file.size / 1e6));
  at.insertAdjacentHTML(
    'beforeend',
    '<label class="c-check c-spin-offer c-clip-offer"><input type="checkbox" data-c-clip-use>' + (poster ? '<img src="' + poster + '" alt="">' : '') +
      '<span>' + e(t('Video z obcházení · {0} s · {1} MB', 'Video of the walk · {0} s · {1} MB', [clip.seconds, mb])) + '</span></label>',
  );
  // The preview picture is needed only while the form shows it.
  if (poster) at.querySelector('.c-clip-offer img').addEventListener('load', () => URL.revokeObjectURL(poster), { once: true });
}
/** Runs the step picked on #c-add in the item form once it is on screen. */
function applyHandoff(via) {
  const h = handoff?.via === via ? handoff : null;
  handoff = null;
  if (!h) return;
  // The form comes once the collection has answered, which takes a while on a slow line or after
  // "Zkusit znovu": what was picked waits for it as long as this screen is the one asked for.
  const at = location.hash;
  const until = Date.now() + 60000;
  const put = (input, files) => {
    if (!input || !files.length) return;
    const dt = new DataTransfer();
    for (const f of files) dt.items.add(f);
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const tick = () => {
    const form = document.querySelector('form[data-form=c-item]');
    if (!form) return location.hash === at && Date.now() < until && requestAnimationFrame(tick);
    // "Uložit a další" of a draft that came from the camera goes back to the camera.
    form._fromCapture = !!h.capture;
    // What each photo from the camera shows (the label a code was read on is no cover photo).
    form._roles = h.capture && h.roles?.length ? new Map(h.files.map((x, i) => [x.name, h.roles[i]])) : null;
    offerSpin(form, h.capture ? h.spin : null);
    offerClip(form, h.capture ? h.clip : null);
    // Picked in the search of #c-add, or typed there and added without the catalogue.
    if (via === 'found' && h.item) return useFound(form, h.item);
    if (via === 'typed' && h.title) {
      form.elements.title.value = h.title;
      form.elements.title.dispatchEvent(new Event('input', { bubbles: true }));
      // Typed in the camera's search: the photos taken before come along.
      return put(form.querySelector('.c-form-photo [data-c-photo]'), h.files || []);
    }
    // What the camera found goes in before the photos, so the form does not read them again.
    if (h.item) useFound(form, h.item, null, h.mark);
    else if (h.capture && h.code) keepCode(form, h.code);
    if (via === 'photo') put(form.querySelector('.c-form-photo [data-c-photo]'), h.files);
    if (via === 'ai-item') {
      put(form.querySelector('.c-form-photo [data-c-photo]'), h.capture ? h.files : h.files.slice(0, 2));
      if (!h.item) put(form.querySelector('[data-c-ai-item-file]'), h.files.slice(0, 1));
    }
    if (via === 'nature') {
      put(form.querySelector('.c-form-photo [data-c-photo]'), h.capture ? h.files : h.files.slice(0, 2));
      if (!h.item) put(form.querySelector('[data-c-nature-file]'), h.files.slice(0, 1));
    }
    if (via === 'coin') {
      put(form.querySelector('[data-c-photo][data-role=front]'), h.files.slice(0, 1));
      put(form.querySelector('[data-c-photo][data-role=back]'), h.files.slice(1, 2));
      // A coin already found by name needs no recognising.
      if (!h.item) setTimeout(() => form.querySelector('[data-c-coin-scan-go]:not([disabled])')?.click(), 50);
    }
  };
  requestAnimationFrame(tick);
}
/** A code the camera read that no catalogue knew: it stays with the draft. */
function keepCode(form, code) {
  // LEGO: once the set is picked by name, the pair is remembered (useFound).
  if (activeSpace()?.preset === 'lego') return void (form._legoCode = code);
  const n = normalizeBarcode(code);
  const box = form.querySelector('[data-c-barcode]');
  if (!n || !box) return;
  const grp = box.closest('details.c-group');
  if (grp) grp.open = true;
  box.querySelector('input.input').value = formatBarcode(n.code);
  barcodeChanged(box);
}

/* ---------------- Item form ---------------- */
export async function editView(q) {
  if (q.via && !q.id) applyHandoff(q.via);
  const [d, can] = await Promise.all([collectionData(), photoRecognition()]);
  const src = q.id || q.copy ? await api('v2/item?id=' + encodeURIComponent(q.id || q.copy)) : null;
  const it = src || { state: q.state === 'wanted' ? 'wanted' : 'owned', qty: 1, fields: {}, tags: [] };
  // An item that waits for its name shows an empty title to fill in, not the stand-in.
  const val = (k) => (it[k] == null || (k === 'title' && it.todo) ? '' : e(String(it[k])));
  const inp = (name, type = 'text', extra = '') => input(name, type, 'value="' + val(name) + '" ' + extra);
  const curSel = (name) => select(name, CURRENCIES.map((c) => [c, c]), it[name] || 'CZK', '', t('Měna', 'Currency'));
  const tplField = (x) => {
    const v = it.fields?.[x.key];
    const name = 'f_' + x.key;
    if (x.type === 'bool') return '<input type="hidden" name="' + name + '" value="">' + toggle(name, x.label, !!v);
    if (x.type === 'select') return field(x.label, select(name, x.options.map((o) => [o, optionText(x, o)]), v ?? '', '—', x.label));
    if (x.type === 'longtext')
      return field(x.label, '<textarea class="input c-textarea" name="' + name + '" rows="4" maxlength="4000">' + e(v ?? '') + '</textarea>');
    if (x.type === 'barcode') return barcodeField(x, v);
    if (x.type === 'url') return field(x.label, input(name, 'url', 'value="' + e(v ?? '') + '" inputmode="url" autocomplete="off" placeholder="https://…"'));
    if (x.type === 'dimensions')
      // The empty f_<key> tells the server the field was in the form, so clearing all three sides clears it.
      return (
        '<fieldset class="field c-dims"><legend class="field-label">' + e(x.label + ' (' + t('D × Š × V', 'L × W × H') + (x.unit ? ', ' + x.unit : '') + ')') + '</legend>' +
        '<input type="hidden" name="' + name + '" value=""><div class="c-dims-row">' +
        DIMS.map(([k, l]) => input(name + '__' + k, 'number', 'value="' + e(v?.[k] ?? '') + '" step="any" min="0" inputmode="decimal" placeholder="' + e(t(...l)) + '" aria-label="' + e(t(...l)) + '"')).join('') +
        '</div></fieldset>'
      );
    const type = x.type === 'number' ? 'number' : x.type === 'date' ? 'date' : 'text';
    return field(x.label + (x.unit ? ' (' + x.unit + ')' : ''), input(name, type, 'value="' + e(v ?? '') + '"' + (type === 'number' ? ' step="any" inputmode="decimal"' : '')));
  };
  const box = (title, inner, open = false) => '<details class="c-group"' + (open ? ' open' : '') + '><summary>' + e(title) + icon('down', 16) + '</summary><div class="c-group-body">' + inner + '</div></details>';
  const filled = (...keys) => keys.some((k) => it[k] != null && it[k] !== '');
  const editing = !!q.id;
  const coins = activeSpace().kind === 'coins';
  const preset = activeSpace().preset || '';
  const isNature = NATURE_PRESETS.has(preset);
  const titleHint = coins ? t('Např. 2 € Slovensko 2024', 'e.g. €2 Slovakia 2024') : t(...(TITLE_PLACEHOLDER[preset] || ['Např. Název položky', 'e.g. Item title']));
  const sideSlot = (role, caption) =>
    '<figure class="c-side"><label class="c-side-coin is-empty c-photo-btn" aria-label="' + e(caption) + '">' + icon('camera', 26) +
    '<input type="file" accept="image/*" data-c-photo="" data-role="' + role + '" aria-label="' + e(caption) + '" hidden></label><figcaption>' + e(caption) + '</figcaption></figure>';
  const photoDrop = () =>
    '<div class="c-form-photo"><label class="c-drop c-photo-btn">' + icon('camera', 24) + '<b>' + t('Vyfotit nebo přidat fotky', 'Take or add photos') + '</b>' +
    '<small class="muted">' + t('První bude titulní.', 'The first one becomes the cover.') + '</small>' +
    '<input type="file" accept="image/*" multiple data-c-photo="" hidden></label><div class="c-picked" aria-live="polite"></div></div>';
  // The short draft: the title, the quantity and at most four fields of the collection (d.brief,
  // server briefOf). Everything else waits under "Více údajů", for a new item and an edited one.
  const brief = d.brief || [];
  const inBrief = (k) => brief.includes(k);
  const byKey = new Map(d.fields.map((x) => [x.key, x]));
  const yearTo = () => field(t('Rok do', 'Year to'), inp('year_to', 'number', 'inputmode="numeric"'));
  const countryField = () => field(t('Země / původ', 'Country / origin'), inp('country', 'text', 'maxlength="60" list="c-countries"'));
  const conditionField = () => field(t('Stav', 'Condition'), inp('condition', 'text', 'maxlength="40"'));
  const common = { '@year': () => field(t('Rok', 'Year'), inp('year_from', 'number', 'inputmode="numeric"')), '@country': countryField, '@condition': conditionField };
  const narrow = (k) => k === '@year' || ['number', 'select', 'date', 'bool'].includes(byKey.get(k)?.type);
  // Two narrow fields (a number, a choice, a switch) share a row, on a phone too.
  const briefFields = () => {
    const out = [];
    let wait = '';
    for (const k of brief) {
      const html = common[k] ? common[k]() : byKey.has(k) ? tplField(byKey.get(k)) : '';
      if (!html) continue;
      if (!narrow(k)) {
        if (wait) out.push(wait);
        wait = '';
        out.push(html);
      } else if (wait) {
        out.push('<div class="c-brief-pair">' + wait + html + '</div>');
        wait = '';
      } else wait = html;
    }
    return out.join('') + wait;
  };
  const rest = d.fields.filter((x) => !inBrief(x.key));
  // One search by name: the title of a new item is the search itself, an item that already has
  // its name gets a search field of its own (to link it to the catalogue afterwards).
  const find = !d.find ? '' : !editing || it.todo ? 'title' : 'box';
  draftReady(it.ai_fields);
  // One of several that wait for their name, opened from "K doplnění": saving goes on to the next.
  const run = !!(editing && it.todo && q.run);
  if (run) runSeen.add(it.id);
  return (
    pageHead({
      title: editing
        ? it.todo
          ? t('Doplnit', 'Add details') + (run && d.todo > 1 ? ' · ' + t('zbývá {0}', '{0} left', [f(d.todo)]) : '')
          : t('Upravit', 'Edit') + ' · ' + it.title
        : it.state === 'wanted' ? t('Přidat hledaný', 'Add a wanted one') : t('Přidat do sbírky', 'Add to the collection'),
      back: run ? ['c-items', { todo: 1 }, t('K doplnění', 'To complete')] : editing ? ['c-item', { id: it.id }, titleOf(it)] : ['c-items', {}, nounTitle()],
    }) +
    '<form class="panel form-grid c-form" data-form="c-item"' + (editing && it.todo ? ' data-todo="1"' : '') + (run ? ' data-run="1"' : '') + (find === 'title' ? findAttrs(d.find) : '') + ' novalidate>' +
    (editing ? '<input type="hidden" name="id" value="' + it.id + '">' : '') +
    '<input type="hidden" name="state" value="' + e(it.state) + '">' +
    // A work picked from the art catalogue keeps its link to it: the sets count it as seen.
    (seesArt() ? '<input type="hidden" name="catalog_ref" value="' + e(it.catalog_ref || '') + '">' : '') +
    // A new one starts with its photo: a coin with both sides, anything else with as many as needed.
    (editing ? '' : coins ? '<div class="c-form-photo c-sides">' + sideSlot('front', t('Líc', 'Obverse')) + sideSlot('back', t('Rub', 'Reverse')) + '</div>' : photoDrop()) +
    // An item that waits for its name is known by its photo alone: show which one is being named.
    (editing && it.todo && (it.photo ?? it.photos?.[0]?.id) ? '<div class="c-todo-pic">' + thumb(it, 'big') + '</div>' : '') +
    (find === 'box' ? findBox(d.find) : '') +
    (coins ? coinFinder(it, !editing) : '') +
    (isNature && can.nature ? natureFinder(preset) : '') +
    (preset === 'lego' ? legoTools() : '') +
    labelReader(d.fields, preset, !coins && can.item) +
    // Filled in by a tool and not confirmed yet (suggest() below); empty and hidden otherwise.
    '<p class="c-sugg-bar" hidden><span data-c-sugg-text></span><button type="button" class="btn btn-ghost sm" data-c-sugg-ok>' + icon('check', 16) + '<span>' + t('Potvrdit', 'Confirm') + '</span></button></p>' +
    '<div class="c-form-quick">' +
    // No star: a new item may be saved from its photos alone and named later (save() below).
    field(t('Název', 'Title'), inp('title', 'text', 'maxlength="200" autocomplete="off" placeholder="' + e(titleHint) + '"' + (editing && !it.todo ? '' : ' autofocus') + (find === 'title' ? ' data-c-find-q' : ''))) +
    field(t('Počet', 'Quantity'), inp('qty', 'number', 'min="1" max="999999" inputmode="numeric"')) +
    '</div>' +
    // What the catalogue offers for the name being typed, and the item picked from it.
    (find === 'title' ? '<div class="c-find-out" aria-live="polite"></div>' : '') +
    (brief.length ? '<div class="c-brief">' + briefFields() + '</div>' : '') +
    '<details class="c-rest"><summary><span>' + t('Více údajů', 'More details') + '</span><small class="muted" data-c-rest-count></small>' + icon('down', 16) + '</summary><div class="c-rest-body">' +
    (rest.length ? '<div class="c-rest-fields">' + rest.map(tplField).join('') + '</div>' : '') +
    box(t('Určení', 'Identity'),
      (inBrief('@year') ? yearTo() : '<div class="c-pair">' + field(t('Rok od', 'Year from'), inp('year_from', 'number', 'inputmode="numeric"')) + yearTo() + '</div>') +
      (inBrief('@country') ? '' : countryField()) +
      // Empty = automatic: identified once the item is a catalogue's entry, or once country and year are filled (server/collections.mjs).
      field(t('Určení', 'Identification'), select('ident', IDENT.map(([k, l]) => [k, t(...l)]), editing ? it.ident : '', t('Automaticky', 'Automatic'), t('Určení', 'Identification'))),
      filled(...(inBrief('@year') ? ['year_to'] : ['year_from']), ...(inBrief('@country') ? [] : ['country']))) +
    box(t('Kus', 'Piece'),
      (inBrief('@condition') ? '' : conditionField()) +
      field(t('Štítky', 'Tags'), input('tags', 'text', 'value="' + e(it.tags.join(', ')) + '" placeholder="' + e(t('oddělené čárkou', 'comma separated')) + '"')),
      it.tags.length > 0 || (!inBrief('@condition') && filled('condition'))) +
    box(t('Hodnota', 'Value'),
      '<div class="c-pair">' + field(t('Nominál', 'Face value'), inp('face_value', 'number', 'step="any" inputmode="decimal"')) + field(t('Jednotka', 'Unit'), inp('face_unit', 'text', 'maxlength="12" placeholder="Kč"')) + '</div>' +
      '<div class="c-pair">' + field(t('Odhad hodnoty za kus', 'Estimate per piece'), inp('est_amount', 'number', 'step="any" min="0" inputmode="decimal"')) + field(t('Měna', 'Currency'), curSel('est_currency')) + '</div>' +
      '<div class="c-pair">' + field(t('Zdroj odhadu', 'Estimate source'), inp('est_source', 'text', 'maxlength="120"')) + field(t('Datum odhadu', 'Estimate date'), inp('est_date', 'date')) + '</div>',
      filled('est_amount', 'face_value')) +
    box(t('Pořízení (soukromé)', 'Acquisition (private)'),
      '<div class="c-pair">' + field(t('Cena', 'Price'), inp('paid_amount', 'number', 'step="any" min="0" inputmode="decimal"')) + field(t('Měna', 'Currency'), curSel('paid_currency')) + '</div>' +
      '<div class="c-pair">' + field(t('Datum', 'Date'), inp('acquired', 'date')) + field(t('Odkud', 'From'), select('origin', ORIGINS.map(([k, l]) => [k, t(...l)]), it.origin || '', '—', t('Odkud', 'From'))) + '</div>',
      filled('paid_amount', 'acquired')) +
    box(t('Umístění', 'Location'),
      (d.albums.length ? field(t('Album', 'Album'), select('album', d.albums.map((a) => [a.id, a.name]), it.album_id || '', t('Bez alba', 'No album'), t('Album', 'Album'))) : '<input type="hidden" name="album" value="">') +
      field(t('Kde', 'Where'), inp('location', 'text', 'maxlength="120" placeholder="' + e(t('str. 4, řada 2 · krabice B', 'page 4, row 2 · box B')) + '"')),
      filled('album_id', 'location')) +
    box(t('Poznámka', 'Note'), '<textarea class="input c-textarea" name="note" rows="4" maxlength="4000">' + val('note') + '</textarea>', filled('note')) +
    '</div></details>' +
    '<datalist id="c-countries">' + d.countries.map((c) => '<option value="' + e(c.country) + '">').join('') + '</datalist>' +
    // Save stays in reach: the bar sticks above the tab bar while the form scrolls under it.
    '<div class="c-form-save"><p class="form-error" role="alert" data-form-error></p><div class="form-actions">' +
    '<button class="btn btn-primary" type="submit" name="next" value="detail">' + icon('check', 18) + '<span>' + t('Uložit', 'Save') + '</span></button>' +
    (editing ? '' : '<button class="btn btn-ghost" type="submit" name="next" value="again">' + icon('plus', 18) + '<span>' + t('Uložit a další', 'Save and next') + '</span></button>') +
    '</div>' +
    '</div></form>'
  );
}

/* ---------------- Label reader (public/label-scan.js, public/label-parse.js) ---------------- */
/**
 * "Přečíst štítek": a photo of a label, box or copyright page is read on the device and offers
 * values for the form. A field that already holds something is offered unticked, so nothing the
 * collector typed is overwritten without asking.
 */
function labelReader(fields, preset = '', aiOn = true) {
  const spec = fields.filter((x) => !x.retired).map((x) => ({ key: x.key, label: x.label, type: x.type }));
  const isNature = NATURE_PRESETS.has(preset);
  const ocrTip =
    preset === 'lego'
      ? t('Set se najde podle čísla na krabici.', 'The set is found by the number on its box.')
      : preset === 'books'
        ? t('Vyfoť obálku nebo tiráž. ISBN, název a rok se přečtou v zařízení.', 'Photograph the cover or copyright page. The ISBN, title and year are read on the device.')
        : t('Text se čte v zařízení, AI jen na požádání.', 'Read on your device, AI only when you ask.');
  return (
    '<div class="c-label" data-c-label data-fields="' + e(JSON.stringify(spec)) + '">' +
    '<div class="c-label-btns">' +
    '<label class="btn btn-ghost c-photo-btn">' + icon('scan', 18) + '<span>' + (preset === 'lego' ? t('Přečíst krabici', 'Read the box') : t('Přečíst štítek', 'Read a label')) + '</span>' +
    '<input type="file" accept="image/*" capture="environment" data-c-label-file hidden></label>' +
    (!isNature && aiOn
      ? '<label class="btn btn-ghost c-photo-btn">' + icon('sparkles', 18) + '<span>' + t('Rozpoznat předmět ✦', 'Identify the item ✦') + '</span>' +
        '<input type="file" accept="image/*" capture="environment" data-c-ai-item-file hidden></label>'
      : '') +
    '</div>' +
    '<small class="muted">' + e(ocrTip) + '</small>' +
    '<div class="c-label-out" aria-live="polite"></div></div>'
  );
}
/**
 * The photo an item's details were read from stays with the new item as the photo of its label
 * (role "document"), so a catalogue's picture remains the one shown for it (thumb()).
 */
function keepReadPhoto(form, file) {
  const inp = form.querySelector('.c-form-photo [data-c-photo]');
  // Only where photos wait for Save, and each read photo once ("Otočit a přečíst znovu" reads it again).
  if (!inp || inp.dataset.cPhoto || (form._read ||= new WeakSet()).has(file) || [...inp.files].includes(file)) return;
  form._read.add(file);
  // A name of its own: a phone calls every camera photo "image.jpg", and roles go by name.
  const kept = new File([file], 'label-' + Date.now() + '.jpg', { type: file.type || 'image/jpeg', lastModified: file.lastModified });
  const dt = new DataTransfer();
  for (const f of inp.files) dt.items.add(f);
  dt.items.add(kept);
  inp.files = dt.files;
  (form._roles ||= new Map()).set(kept.name, 'document');
  showPicked(inp);
}
async function readLabelInto(box, file, turn = 0) {
  const out = box.querySelector('.c-label-out');
  box._file = file;
  box._turn = turn;
  out.innerHTML = '<p class="muted">' + e(t('Čtu text…', 'Reading the text…')) + '</p>';
  const [{ readLabel }, { proposals }] = await Promise.all([import('./label-scan.js'), import('./label-parse.js')]);
  const text = await readLabel(file, turn);
  const form = box.closest('form');
  box._text = text.trim();
  const tail =
    '<div class="form-actions c-label-actions">' +
    '<button type="button" class="btn btn-ghost sm" data-c-label-turn>' + icon('refresh', 16) + '<span>' + t('Otočit a přečíst znovu', 'Turn and read again') + '</span></button>' +
    '</div>';
  // A LEGO box: the numbers and words read from it are matched against the set catalogue, so the
  // name, theme, year and pieces come from there and never from the read text.
  if (legoCode() && text.trim()) {
    const numbers = text.match(/(?<!\d)\d{3,7}(?!\d)/g) || [];
    const words = [...new Set(text.split(/[^\p{L}]+/u).filter((w) => w.length >= 3))].slice(0, 300);
    const { pieceCount, barcodesIn } = await import('./label-parse.js');
    const sets = (await api('v2/lookup/lego/box', { numbers: numbers.slice(0, 80), words, pieces: pieceCount(text) }).catch(() => null))?.items || [];
    if (sets[0]?.sure) {
      // Found by the reader, not picked: the values are suggestions until the collector confirms them.
      useFound(form, sets[0], out, { source: 'photo', via: 'Rebrickable' });
      if (sets.length > 1) out.insertAdjacentHTML('beforeend', '<details class="c-label-text"><summary>' + e(t('Je to jiný set?', 'Is it another set?')) + '</summary>' + foundList(sets.slice(1)) + '</details>');
      return;
    }
    if (sets.length) {
      out.innerHTML = '<p class="c-label-head">' + e(t('Který set to je?', 'Which set is it?')) + '</p>' + foundList(sets) + tail;
      return;
    }
    const code = barcodesIn(text)[0];
    if (code) return runLegoBarcode(form, code.code);
  }
  if (legoCode()) {
    out.innerHTML =
      '<p class="muted">' + e(t('Číslo setu jsem na fotce nenašel. Vyfoť přední stranu krabice zblízka, nebo set najdi podle názvu.', 'No set number found in the photo. Photograph the front of the box up close, or find the set by name.')) + '</p>' + tail;
    return;
  }
  // A book's ISBN printed on its cover or copyright page finds the book at once, as its barcode
  // does: nobody has to tick the number and then ask the catalogue for it. The words read from the
  // label are offered below only when no catalogue knows the number.
  const codeField = JSON.parse(box.dataset.fields || '[]').find((x) => x.type === 'barcode');
  if (codeField && text.trim()) {
    const { barcodesIn } = await import('./label-parse.js');
    const isbn = barcodesIn(text).find((c) => c.kind === 'isbn');
    if (isbn) {
      out.innerHTML = '<p class="muted">' + e(t('Hledám knihu…', 'Looking the book up…')) + '</p>';
      const book = (await api('v2/items/find?sp=' + sp() + '&code=' + encodeURIComponent(isbn.code)).catch(() => null))?.items?.[0];
      if (book) {
        // Found by the reader, not picked: the values are suggestions until the collector confirms them.
        useFound(form, book, out, { source: 'photo', via: book.source });
        const code = form.elements['f_' + codeField.key]?.closest('[data-c-barcode]');
        if (code) {
          // The catalogue was asked about this number already.
          code._asked = isbn.code;
          barcodeChanged(code);
        }
        keepReadPhoto(form, file);
        return;
      }
    }
  }
  const list = proposals(text, JSON.parse(box.dataset.fields || '[]'), activeSpace()?.preset, t);
  const current = (name) => form.elements[name]?.value?.trim() || '';
  out.innerHTML =
    (list.length
      ? '<p class="c-label-head">' + e(t('Návrhy ze štítku. Zaškrtni, co sedí:', 'Suggestions from the label. Tick what is right:')) + '</p>' +
        '<div class="c-label-list">' +
        list.filter((x) => form.elements[x.name]).map((x) => {
          const now = current(x.name);
          const same = now && now.replace(/\s/g, '') === x.value;
          // The read title is offered unticked: the longest line on a box is rarely its name.
          return '<label class="c-check c-label-row"><input type="checkbox" data-c-label-pick="' + e(x.name) + '" value="' + e(x.value) + '"' + (!now && x.name !== 'title' ? ' checked' : '') + (same ? ' disabled' : '') + '>' +
            '<span><b>' + e(x.label) + ':</b> ' + e(x.shown) + '<small class="muted"> · ' + e(same ? t('už vyplněno', 'already filled') : now ? t('teď: ', 'now: ') + now : x.why) + '</small></span></label>';
        }).join('') + '</div>'
      : '<p class="muted">' + e(t('Ze štítku jsem nic nepoznal. Zkus fotku otočit, přiblížit, nebo vyplň údaje ručně.', 'Nothing recognised on the label. Try turning or closing in on the photo, or fill in the details by hand.')) + '</p>') +
    '<div class="form-actions c-label-actions">' +
    (list.length ? '<button type="button" class="btn btn-primary sm" data-c-label-apply>' + icon('check', 16) + '<span>' + t('Doplnit vybrané', 'Fill in the ticked') + '</span></button>' : '') +
    '<button type="button" class="btn btn-ghost sm" data-c-label-turn>' + icon('refresh', 16) + '<span>' + t('Otočit a přečíst znovu', 'Turn and read again') + '</span></button>' +
    (text.trim() && form.elements.note ? '<button type="button" class="btn btn-ghost sm" data-c-label-note>' + icon('edit', 16) + '<span>' + t('Text do poznámky', 'Text to the note') + '</span></button>' : '') +
    '</div>' +
    (text.trim() ? '<details class="c-label-text"><summary>' + e(t('Přečtený text', 'Text read')) + '</summary><pre>' + e(text.trim()) + '</pre></details>' : '');
}
document.addEventListener('change', (ev) => {
  const el = ev.target;
  if (!el.matches?.('[data-c-label-file]') || !el.files?.[0]) return;
  ev.stopImmediatePropagation();
  const box = el.closest('[data-c-label]');
  readLabelInto(box, el.files[0]).catch((err) => (box.querySelector('.c-label-out').innerHTML = '<p class="form-error">' + e(message(err)) + '</p>'));
  el.value = '';
}, true);
document.addEventListener('click', (ev) => {
  const box = ev.target.closest('[data-c-label]');
  if (!box) return;
  const form = box.closest('form');
  if (ev.target.closest('[data-c-label-turn]') && box._file)
    return readLabelInto(box, box._file, ((box._turn || 0) + 1) % 4).catch((err) => toast(message(err), { tone: 'error' }));
  if (ev.target.closest('[data-c-label-note]')) {
    const note = form.elements.note;
    note.value = (note.value.trim() ? note.value.trim() + '\n\n' : '') + box._text;
    for (const d of form.querySelectorAll('details.c-group')) if (d.contains(note)) d.open = true;
    return toast(t('Text je v poznámce', 'The text is in the note'));
  }
  if (!ev.target.closest('[data-c-label-apply]')) return;
  let n = 0;
  for (const c of box.querySelectorAll('[data-c-label-pick]:checked:not(:disabled)')) {
    const el = form.elements[c.dataset.cLabelPick];
    if (!el) continue;
    el.value = c.value;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    const group = el.closest('details.c-group');
    if (group) group.open = true;
    // A code read from the label is looked up like one written by hand: its answer shows under the field.
    const code = el.closest('[data-c-barcode]');
    if (code) {
      barcodeChanged(code);
      lookupSoon(code, true);
    }
    n++;
  }
  // The label that gave the item its details stays with it.
  if (n && box._file) keepReadPhoto(form, box._file);
  box.querySelector('.c-label-out').innerHTML = '<p class="muted">' + e(n ? t('Doplněno: ', 'Filled in: ') + n + '. ' + t('Zkontroluj a ulož.', 'Check and save.') : t('Nic nebylo vybráno.', 'Nothing was ticked.')) + '</p>';
});

/* ---------------- Barcodes, ISBN, Music & General Product Lookup ---------------- */
const isIsbn = (v) => normalizeBarcode(v)?.kind === 'isbn';
/** A record's EAN/UPC in the music collection offers "Doplnit podle čárového kódu" (MusicBrainz / Discogs). */
const isRecordCode = (v) => activeSpace()?.preset === 'music' && !!normalizeBarcode(v) && !isIsbn(v);
/** Any other retail EAN/UPC offers "Doplnit produkt" (Open Food/Products Facts → UPCitemdb). */
const isProductCode = (v) => activeSpace()?.preset !== 'music' && !!normalizeBarcode(v) && !isIsbn(v);
/** Digits typed or read from a live camera / photo; triggers the right free catalogue cascade. */
function barcodeField(x, v) {
  const name = 'f_' + x.key;
  return (
    '<div class="field c-barcode" data-c-barcode>' +
    '<label class="field-label" for="c-' + e(name) + '">' + e(x.label) + '</label>' +
    '<div class="c-barcode-row">' +
    input(name, 'text', 'id="c-' + e(name) + '" value="' + e(v ? formatBarcode(v) : '') + '" inputmode="numeric" autocomplete="off" maxlength="24" placeholder="' + e(t('EAN, UPC nebo ISBN', 'EAN, UPC or ISBN')) + '"') +
    '<div class="c-barcode-btns">' +
    '<button type="button" class="btn btn-ghost" data-c-barcode-live title="' + e(t('Skenovat živou kamerou', 'Scan with live camera')) + '">' + icon('camera', 18) + '<span>' + t('Kamera', 'Camera') + '</span></button>' +
    '<label class="btn btn-ghost c-photo-btn">' + icon('scan', 18) + '<span>' + t('Z fotky', 'Photo') + '</span>' +
    '<input type="file" accept="image/*" capture="environment" data-c-barcode-scan hidden></label>' +
    '</div></div>' +
    '<button type="button" class="btn btn-ghost sm c-isbn-btn" data-c-isbn' + (isIsbn(v) ? '' : ' hidden') + '>' + icon('book', 16) + '<span>' + t('Doplnit podle ISBN', 'Fill in from the ISBN') + '</span></button>' +
    '<button type="button" class="btn btn-ghost sm c-isbn-btn" data-c-music' + (isRecordCode(v) ? '' : ' hidden') + '>' + icon('disc', 16) + '<span>' + t('Doplnit podle čárového kódu', 'Fill in from the barcode') + '</span></button>' +
    '<button type="button" class="btn btn-ghost sm c-isbn-btn" data-c-product' + (isProductCode(v) ? '' : ' hidden') + '>' + icon('search', 16) + '<span>' + t('Doplnit podle čárového kódu', 'Fill in from the barcode') + '</span></button>' +
    '<small class="c-barcode-note muted" aria-live="polite"></small>' +
    '</div>'
  );
}
function barcodeChanged(box) {
  const v = box.querySelector('input.input').value;
  box.querySelector('[data-c-isbn]').hidden = !isIsbn(v);
  box.querySelector('[data-c-music]').hidden = !isRecordCode(v);
  const prod = box.querySelector('[data-c-product]');
  if (prod) prod.hidden = !isProductCode(v);
}
function applyScannedBarcode(box, n) {
  const note = box.querySelector('.c-barcode-note');
  box.querySelector('input.input').value = formatBarcode(n.code);
  note.textContent = (n.kind === 'isbn' ? 'ISBN ' : t('Kód ', 'Code ')) + formatBarcode(n.code);
  barcodeChanged(box);
  if (n.kind === 'isbn') fillFromIsbn(box);
  else if (isRecordCode(n.code)) fillFromMusic(box);
  else if (isProductCode(n.code)) fillFromProduct(box);
}
/** In a LEGO collection the box's code finds the set (server/lego.mjs), not a product in a general database. */
const legoCode = () => activeSpace()?.preset === 'lego';
async function scanBarcode(fileInput) {
  const box = fileInput.closest('[data-c-barcode]');
  const note = box.querySelector('.c-barcode-note');
  const file = fileInput.files[0];
  fileInput.value = '';
  if (!file) return;
  note.textContent = t('Hledám čárový kód…', 'Looking for the barcode…');
  const { readBarcode } = await import('./barcode-scan.js');
  const n = await readBarcode(file);
  if (!n) {
    note.textContent = t('Kód jsem na fotce nenašel. Zkus ho vyfotit zblízka a rovně, nebo ho opiš.', 'No barcode found. Take the photo closer and straight on, or type it in.');
    return;
  }
  applyScannedBarcode(box, n);
}
async function scanBarcodeWithCamera(btn) {
  const box = btn.closest('[data-c-barcode]');
  const note = box.querySelector('.c-barcode-note');
  const { scanBarcodeLive } = await import('./barcode-scan.js');
  let n = null;
  try {
    n = await scanBarcodeLive({
      title: t('Načíst čárový kód', 'Scan barcode'),
      closeLabel: t('Zavřít', 'Close'),
      hint: t('Namiř kameru na čárový kód nebo ISBN — načte se sám.', 'Point the camera at a barcode or ISBN — it reads automatically.'),
    });
  } catch (err) {
    note.textContent = message(err);
    return;
  }
  if (n) applyScannedBarcode(box, n);
}
/** Fills empty fields of a product/bottle/toy from Open Food/Products Facts → UPCitemdb. */
async function fillFromProduct(box) {
  const form = box.closest('form');
  const note = box.querySelector('.c-barcode-note');
  const code = box.querySelector('input.input').value;
  if (legoCode()) return runLegoBarcode(form, normalizeBarcode(code).code);
  note.textContent = t('Hledám produkt podle čárového kódu…', 'Looking up the product from the barcode…');
  const r = await api('v2/lookup/barcode?code=' + encodeURIComponent(code) + '&preset=' + encodeURIComponent(activeSpace()?.preset || ''));
  const p = r.product;
  if (!p) {
    note.textContent = t('Produkt s tímto kódem v otevřených databázích není. Vyplň ho ručně nebo zkus AI.', 'No product with this barcode in open databases. Fill in by hand or try AI.');
    return;
  }
  const filled = [];
  const set = (name, v) => {
    const el = form.elements[name];
    if (!el || v == null || v === '' || el.value) return;
    el.value = v;
    filled.push(name);
  };
  set('title', p.title);
  set('country', p.country);
  set('f_brand', p.brand);
  set('f_producer', p.brand);
  set('f_maker', p.brand);
  set('f_volume', p.volume);
  set('f_abv', p.abv);
  for (const d of form.querySelectorAll('details.c-group')) if (filled.some((n) => d.querySelector('[name="' + n + '"]'))) d.open = true;
  const srcName = p.source === 'openfoodfacts' ? 'Open Food Facts' : p.source === 'openproductsfacts' ? 'Open Products Facts' : 'UPCitemdb';
  suggest(form, filled, { source: 'barcode', via: srcName });
  note.innerHTML =
    (p.image ? '<img class="c-isbn-cover" src="' + e(p.image) + '" alt="" loading="lazy" data-c-hide-broken>' : '') +
    '<span>' + e([p.brand, p.title].filter(Boolean).join(' · ')) +
    '<br>' + (filled.length ? t('Doplněno z ', 'Filled in from ') : t('Pole už jsou vyplněná. Zdroj: ', 'Fields are already filled. Source: ')) +
    (p.url ? '<a href="' + e(p.url) + '" target="_blank" rel="noopener">' + e(srcName) + '</a>' : e(srcName)) + '</span>';
}
async function musicFromBrowser(code) {
  const { tidyRelease, barcodeVariants, searchUrl, matching } = await import('./music-release.js');
  const variants = barcodeVariants(normalizeBarcode(code));
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(searchUrl(variants), { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
      if (res.ok) return matching(await res.json(), variants).map(tidyRelease)[0] || null;
    } catch {}
    await new Promise((ok) => setTimeout(ok, 1500));
  }
  throw new Error('music_lookup_failed');
}
/** Fills empty fields of a record from MusicBrainz; what the collector already wrote stays. */
async function fillFromMusic(box) {
  const form = box.closest('form');
  const note = box.querySelector('.c-barcode-note');
  const code = box.querySelector('input.input').value;
  note.textContent = t('Hledám nahrávku v MusicBrainz…', 'Looking the record up in MusicBrainz…');
  let r;
  try {
    r = (await api('v2/lookup/music?code=' + encodeURIComponent(code))).record;
  } catch (err) {
    // MusicBrainz sometimes turns the server's address away (503): ask it from this device instead.
    if (err.message !== 'music_lookup_failed') throw err;
    r = await musicFromBrowser(code);
  }
  if (!r) {
    note.textContent = t('MusicBrainz tento kód nezná. Vyplň nahrávku ručně.', 'MusicBrainz does not know this code. Fill the record in by hand.');
    return;
  }
  const filled = [];
  const set = (name, v) => {
    const el = form.elements[name];
    if (!el || v == null || v === '' || el.value) return;
    // A choice is set only to one of its own options.
    // A preset option may come in the other language (MusicBrainz → "kazeta" in an English collection).
    if (el.tagName === 'SELECT') v = OPTION_ALIAS.get(name)?.get(String(v)) ?? v;
    if (el.tagName === 'SELECT' && ![...el.options].some((o) => o.value === String(v))) return;
    el.value = v;
    filled.push(name);
  };
  set('title', [r.artist, r.title].filter(Boolean).join(' – '));
  set('year_from', r.year);
  set('f_artist', r.artist);
  set('f_album', r.title);
  set('f_format', r.discs && r.discs > 2 ? 'box set' : r.format);
  set('f_label', r.label);
  set('f_catno', r.catno);
  set('f_pressing', r.pressing);
  for (const d of form.querySelectorAll('details.c-group')) if (filled.some((n) => d.querySelector('[name="' + n + '"]'))) d.open = true;
  const srcLabel = r.source === 'discogs' ? 'Discogs' : 'MusicBrainz';
  suggest(form, filled, { source: 'barcode', via: srcLabel });
  // The record's cover goes with the item by link (the server keeps only hosts it knows).
  if (r.cover) form._picture = { url: r.cover, via: srcLabel };
  note.innerHTML =
    (r.cover ? '<img class="c-isbn-cover" src="' + e(r.cover) + '" alt="" loading="lazy" data-c-hide-broken>' : '') +
    '<span>' + e([r.artist, r.title, r.year].filter(Boolean).join(' · ')) +
    '<br>' + (filled.length ? t('Doplněno z ', 'Filled in from ') : t('Nic k doplnění, pole už jsou vyplněná. Zdroj: ', 'Nothing to fill, the fields are already set. Source: ')) +
    (r.url ? '<a href="' + e(r.url) + '" target="_blank" rel="noopener">' + e(srcLabel) + '</a>' : e(srcLabel)) + '</span>';
}
// Cover Art Archive has no front cover for every release: drop the empty picture.
document.addEventListener('error', (ev) => ev.target.matches?.('[data-c-hide-broken]') && ev.target.remove(), true);
// A catalogue picture that no longer loads gives way to the collector's own photo, or to the mark.
// On window, so it comes before the app's placeholder for any broken picture (app.js).
window.addEventListener('error', (ev) => {
  const img = ev.target;
  if (!img?.matches?.('[data-c-linked-pic]')) return;
  ev.stopImmediatePropagation();
  const own = img.dataset.cLinkedPic;
  img.removeAttribute('data-c-linked-pic');
  const box = img.closest('.c-thumb');
  box?.classList.remove('is-linked');
  if (own) img.src = own;
  else if (box) {
    box.classList.remove('has-photo');
    box.innerHTML = icon(activeSpace().mark, box.classList.contains('c-thumb-row') ? 20 : 34);
  }
}, true);
/** Fills empty fields of the form from the book catalogues (server/isbn.mjs); what the collector already wrote stays. */
async function fillFromIsbn(box) {
  const form = box.closest('form');
  const note = box.querySelector('.c-barcode-note');
  const code = box.querySelector('input.input').value;
  note.textContent = t('Hledám knihu…', 'Looking the book up…');
  const r = await api('v2/lookup/isbn?code=' + encodeURIComponent(code));
  const b = r.book;
  if (!b) {
    // `unsure`: a catalogue did not answer, so "no such book" is not known yet.
    note.textContent = r.unsure
      ? t('Katalog teď neodpověděl. Zkus to později.', 'A catalogue did not answer. Try again later.')
      : t('Tuhle knihu žádný katalog nezná. Vyplň ji ručně.', 'No catalogue knows this book. Fill it in by hand.');
    return;
  }
  const filled = [];
  const set = (name, v) => {
    const el = form.elements[name];
    if (!el || v == null || v === '' || el.value) return;
    el.value = v;
    filled.push(name);
  };
  set('title', b.title);
  set('year_from', b.year);
  set('f_author', b.authors.join(', '));
  set('f_publisher', b.publisher);
  set('f_edition', b.edition);
  set('f_series', b.series);
  set('f_pages', b.pages);
  for (const d of form.querySelectorAll('details.c-group')) if (filled.some((n) => d.querySelector('[name="' + n + '"]'))) d.open = true;
  const srcLabel = { googlebooks: 'Google Books', dnb: 'DNB', nkp: 'NK ČR', bnf: 'BnF', bnpl: 'BN Polska' }[b.source] || 'Open Library';
  suggest(form, filled, { source: 'barcode', via: srcLabel });
  // The catalogue's cover goes with the item by link, as when the book is picked from the search.
  if (b.cover) form._picture = { url: b.cover, via: srcLabel };
  note.innerHTML =
    (b.cover ? '<img class="c-isbn-cover" src="' + e(b.cover) + '" alt="" loading="lazy" data-c-hide-broken>' : '') +
    '<span>' + e([b.title, b.authors.join(', '), b.year].filter(Boolean).join(' · ')) +
    '<br>' + (filled.length ? t('Doplněno z ', 'Filled in from ') : t('Nic k doplnění, pole už jsou vyplněná. Zdroj: ', 'Nothing to fill, the fields are already set. Source: ')) +
    (b.url ? '<a href="' + e(b.url) + '" target="_blank" rel="noopener">' + e(srcLabel) + '</a>' : e(srcLabel)) + '</span>';
}
document.addEventListener('change', (ev) => {
  const el = ev.target;
  if (!el.matches?.('[data-c-barcode-scan]')) return;
  ev.stopImmediatePropagation();
  scanBarcode(el).catch((err) => {
    el.closest('[data-c-barcode]').querySelector('.c-barcode-note').textContent = message(err);
  });
}, true);
/**
 * A whole code written or pasted by hand is looked up by itself, once, a moment after the last
 * key: nobody has to find the button under the field. Enter asks at once.
 */
function lookupSoon(box, now = false) {
  clearTimeout(box._soon);
  const btn = [...box.querySelectorAll('[data-c-isbn], [data-c-music], [data-c-product]')].find((x) => !x.hidden && !x.disabled);
  const code = box.querySelector('input.input').value.replace(/[^0-9Xx]/g, '');
  if (!btn || box._asked === code) return false;
  box._soon = setTimeout(
    () => {
      if (!btn.isConnected || btn.hidden || btn.disabled) return;
      box._asked = code;
      btn.click();
    },
    now ? 0 : 700,
  );
  return true;
}
document.addEventListener('input', (ev) => {
  const box = ev.target.closest?.('[data-c-barcode]');
  if (!box || !ev.target.matches('input.input')) return;
  barcodeChanged(box);
  // Only what a person writes: a code the camera put in was asked about already.
  if (ev.isTrusted) lookupSoon(box);
});
document.addEventListener('keydown', (ev) => {
  const box = ev.key === 'Enter' && ev.target.closest?.('[data-c-barcode]');
  // Enter on a code not asked about yet asks the catalogue instead of saving a half-filled item.
  if (box && ev.target.matches('input.input') && lookupSoon(box, true)) ev.preventDefault();
});
document.addEventListener('click', (ev) => {
  const liveBtn = ev.target.closest('[data-c-barcode-live]');
  if (liveBtn) return void scanBarcodeWithCamera(liveBtn).catch((err) => toast(message(err), { tone: 'error' }));
  const btn = ev.target.closest('[data-c-isbn], [data-c-music], [data-c-product]');
  if (!btn) return;
  const box = btn.closest('[data-c-barcode]');
  btn.disabled = true;
  const runLookup = btn.matches('[data-c-music]') ? fillFromMusic(box) : btn.matches('[data-c-product]') ? fillFromProduct(box) : fillFromIsbn(box);
  runLookup
    .catch((err) => {
      box.querySelector('.c-barcode-note').textContent = message(err);
    })
    .finally(() => {
      btn.disabled = false;
    });
});

/* ---------------- Coin catalogue (server/coins-catalogue.mjs) ---------------- */
/** "N# 12345" linked to Numista (their terms ask for the N#), else what the catalogue calls it. */
function coinRef(c, ref) {
  if (!c) return e(ref);
  const src = ref.startsWith('cnb:') ? 'ČNB' : ref.startsWith('ecb:') ? 'ECB' : 'Wikidata';
  return (
    (c.numista ? '<a href="' + e(c.numista_url) + '" target="_blank" rel="noopener">Numista N# ' + c.numista + '</a>' : e(src)) +
    (c.mintage ? ' <small class="muted">' + t('náklad ', 'mintage ') + f(c.mintage) + (c.proof ? ' + ' + f(c.proof) + ' proof' : '') + '</small>' : '')
  );
}
function coinFinder(it, fresh = false) {
  return (
    '<section class="c-coin-find" data-c-coin>' +
    '<div class="c-coin-scan">' +
    // A new coin is read from the photos taken above; an existing one from photos picked here.
    (fresh
      ? '<button type="button" class="btn btn-ghost" data-c-coin-scan-go disabled>' + icon('scan', 18) + '<span>' + t('Rozpoznat z fotek ✦', 'Recognise from the photos ✦') + '</span></button>' +
        '<small class="muted">' + t('Nejdřív vyfoť líc, bez blesku.', 'Photograph the obverse first, no flash.') + '</small>'
      : '<label class="btn btn-ghost c-photo-btn">' + icon('scan', 18) + '<span>' + t('Rozpoznat z fotky ✦', 'Recognise from a photo ✦') + '</span>' +
        '<input type="file" accept="image/*" multiple data-c-coin-scan hidden></label>' +
        '<small class="muted">' + t('Líc, případně i rub (2 fotky). Rozptýlené světlo, ne blesk.', 'Obverse, optionally reverse (2 photos). Diffuse light, no flash.') + '</small>') +
    '</div>' +
    '<input type="hidden" name="catalog_ref" value="' + e(it.catalog_ref || '') + '">' +
    '<div class="c-coin-results" aria-live="polite"></div>' +
    '<p class="c-coin-ref muted">' + (it.catalog_ref ? e(t('Napojeno na katalog: ', 'Linked to the catalogue: ') + it.catalog_ref) : '') + '</p>' +
    '</section>'
  );
}
/* What the coin scanner offers (the search by name has its own list, foundList). */
let coinHits = [];
function hitList(coins, total = coins.length, none = '') {
  coinHits = coins;
  return coins.length
    ? '<ul class="c-coin-list">' +
      coins
        .map((c, i) =>
          '<li><button type="button" class="c-coin-hit" data-c-coin-pick="' + i + '"><b>' + e(c.title) + '</b><small>' +
          (c.ref.startsWith('ecb:') ? e(c.name) + '<br>' : '') +
          e([countryName(c.country), c.years && !c.year && c.years[0] ? c.years[0] + '–' + (c.years[1] || '') : '', c.numista ? 'N# ' + c.numista : '', c.mintage ? t('náklad ', 'mintage ') + f(c.mintage) : ''].filter(Boolean).join(' · ')) +
          '</small></button></li>')
        .join('') +
      '</ul>' + (total > coins.length ? '<small class="muted">' + t('Zobrazeno ', 'Showing ') + coins.length + t(' z ', ' of ') + f(total) + t('. Upřesni hledání.', '. Refine the search.') + '</small>' : '')
    : none || '<p class="muted">' + t('V katalogu nic. Zkus jinak napsat zemi nebo nominál, případně minci vyplň ručně.', 'Nothing in the catalogue. Try another spelling of the country or face value, or fill the coin in by hand.') + '</p>';
}
/* Coin scanner (server/coins-scan.mjs): only in a coin collection, never the card scanner. */
let coinRead = null;
/** A photo as a JPEG data URL of at most 1280 px on the long side, respecting EXIF orientation. */
async function shrink(file) {
  let img;
  try {
    img = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    const url = URL.createObjectURL(file);
    try {
      img = new Image();
      img.src = url;
      await img.decode();
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  try {
    const k = Math.min(1, 1280 / Math.max(img.width, img.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(img.width * k));
    c.height = Math.max(1, Math.round(img.height * k));
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85);
  } finally {
    img.close?.();
  }
}
/** Photos waiting in the two slots of a new coin (obverse first); they upload on Save. */
const slotFiles = (form) =>
  ['front', 'back'].map((role) => form.querySelector('[data-c-photo=""][data-role=' + role + ']')?.files?.[0]).filter(Boolean);
async function scanCoin(form, picked, input = null) {
  const box = form.querySelector('.c-coin-results');
  const files = [...picked].slice(0, 2);
  if (!files.length) return;
  box.innerHTML = '<p class="muted">' + t('Čtu minci…', 'Reading the coin…') + '</p>';
  const [front, back] = await Promise.all(files.map(shrink));
  const r = await api('v2/coins/scan', { space: sp(), front, back, lang: state.lang });
  if (input) input.value = '';
  coinRead = r.form;
  if (r.status === 'not_coin')
    return (box.innerHTML = '<p class="form-error">' + e(r.read.what_else === 'card'
      ? t('Tohle vypadá na kartu, ne na minci. Karty skenuj ve sbírce karet.', 'This looks like a card, not a coin. Scan cards in a card collection.')
      : t('Na fotce nevidím minci. Zkus ji vyfotit zblízka a ostře.', 'No coin in the photo. Try closer and sharper.')) + '</p>');
  if (r.status === 'failed') return (box.innerHTML = '<p class="form-error">' + t('Čtení se nepovedlo, zkus to znovu nebo vyplň ručně.', 'Reading failed; try again or fill in by hand.') + '</p>');
  const d = r.read;
  const said = [countryName(d.country), d.value != null ? f(d.value) + ' ' + (d.unit || '') : '', d.year, d.mint].filter(Boolean).join(' · ');
  box.innerHTML =
    '<p class="c-coin-read">✦ ' + e(t('Přečteno: ', 'Read: ') + (said || t('nic jistého', 'nothing certain'))) + (d.notes ? '<br><small class="muted">' + e(d.notes) + '</small>' : '') + '</p>' +
    hitList(r.candidates, r.candidates.length, '<p class="muted">' + t('V katalogu jsem ji nenašel.', 'Not found in the catalogue.') + '</p>') +
    '<button type="button" class="btn btn-ghost sm" data-c-coin-use>' + icon('check', 16) + '<span>' + t('Použít přečtené údaje', 'Use what was read') + '</span></button>';
}
document.addEventListener('change', (ev) => {
  const el = ev.target;
  if (!el.matches?.('[data-c-coin-scan]')) return;
  ev.stopImmediatePropagation();
  scanCoin(el.closest('form'), el.files, el).catch((err) => {
    el.closest('form').querySelector('.c-coin-results').innerHTML = '<p class="form-error">' + e(aiGateMessage(err)) + '</p>';
  });
}, true);
document.addEventListener('click', (ev) => {
  const go = ev.target.closest?.('[data-c-coin-scan-go]');
  if (!go) return;
  const form = go.closest('form');
  go.disabled = true;
  scanCoin(form, slotFiles(form))
    .catch((err) => {
      form.querySelector('.c-coin-results').innerHTML = '<p class="form-error">' + e(aiGateMessage(err)) + '</p>';
    })
    .finally(() => {
      go.disabled = false;
    });
});

/** Fills the form from a catalogue coin; only empty fields, so the collector's own entries stay. */
function pickCoin(form, c) {
  const set = (name, v, always = false) => {
    const el = form.elements[name];
    if (!el || v == null || v === '') return;
    if (always || !el.value) el.value = v;
  };
  set('title', c.title, true);
  set('country', c.country, true);
  set('face_value', c.value, true);
  set('face_unit', c.unit, true);
  if (c.year) {
    set('year_from', c.year, true);
    set('year_to', c.year, true);
  } else if (c.years?.[0]) {
    set('year_from', c.years[0]);
    set('year_to', c.years[1]);
  }
  set('f_diameter', c.diameter);
  set('f_weight', c.weight);
  set('f_mintage', c.mintage);
  if (c.ref.startsWith('ecb:')) set('note', c.name);
  form.elements.catalog_ref.value = c.ref;
  const find = form.querySelector('[data-c-coin]');
  find.querySelector('.c-coin-results').innerHTML = '';
  find.querySelector('.c-coin-ref').innerHTML =
    e(t('Z katalogu: ', 'From the catalogue: ') + c.title) + (c.numista ? ' · <a href="' + e(c.numista_url) + '" target="_blank" rel="noopener">N# ' + c.numista + '</a>' : '') +
    ' <button type="button" class="btn btn-ghost sm" data-c-coin-unlink>' + t('Zrušit vazbu', 'Unlink') + '</button>';
  for (const d of form.querySelectorAll('details.c-group')) if (d.querySelector('[name=year_from],[name=face_value]')) d.open = true;
  refreshDraft(form);
}
document.addEventListener('click', (ev) => {
  const pick = ev.target.closest('[data-c-coin-pick]');
  if (pick) return pickCoin(pick.form || pick.closest('form'), coinHits[Number(pick.dataset.cCoinPick)]);
  const use = ev.target.closest('[data-c-coin-use]');
  if (use && coinRead) {
    const form = use.closest('form');
    for (const [k, v] of Object.entries(coinRead)) {
      const el = form.elements[k];
      if (!el || v == null || v === '') continue;
      // Selects only take one of their options (Materiál); the rest are text and number inputs.
      const val = el.tagName === 'SELECT' ? OPTION_ALIAS.get(k)?.get(String(v)) ?? v : v;
      if (el.tagName === 'SELECT' && ![...el.options].some((o) => o.value === String(val))) continue;
      el.value = val;
      suggest(form, [k], { source: 'ai' });
    }
    for (const d of form.querySelectorAll('details.c-group')) if (d.querySelector('[name=year_from],[name=note]')) d.open = true;
    refreshDraft(form);
    use.remove();
    return;
  }
  const un = ev.target.closest('[data-c-coin-unlink]');
  if (un) {
    const form = un.closest('form');
    form.elements.catalog_ref.value = '';
    un.closest('.c-coin-ref').textContent = '';
  }
});

/* ---------------- Smart Category Tools (LEGO, Games, Nature, Universal OCR + AI) ---------------- */
/** Fills the form's empty fields from a tool's answer; with a mark they are "navrženo" (suggest()). */
function applyFormMap(form, data, mark = null) {
  const done = [];
  for (const [k, v] of Object.entries(data || {})) {
    const el = form.elements[k];
    if (!el || v == null || v === '') continue;
    if (el.type === 'checkbox') {
      el.checked = !!v && v !== '0';
      done.push(k);
      continue;
    }
    if (el.value) continue;
    const val = el.tagName === 'SELECT' ? OPTION_ALIAS.get(k)?.get(String(v)) ?? v : v;
    if (el.tagName === 'SELECT' && ![...el.options].some((o) => o.value === String(val))) continue;
    el.value = String(val);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    done.push(k);
  }
  for (const d of form.querySelectorAll('details.c-group')) {
    if (Object.keys(data || {}).some((k) => d.querySelector('[name="' + k + '"]'))) d.open = true;
  }
  suggest(form, done, mark);
  refreshDraft(form);
  return done.length;
}

/* ---------------- The item draft: suggested values and "Více údajů" ---------------- */
/**
 * A value a tool filled in by itself (a catalogue match from a photo, a lookup by barcode, AI) is
 * "navrženo" until the collector confirms or rewrites it: the field carries data-sugg (how it was
 * found) and data-sugg-via (who said so), the form sends the list with every save and the server
 * keeps it in items.ai_fields (server/collections.mjs marksOf). What the collector picked from a
 * list or ticked is theirs and carries no mark.
 */
const SUGGESTED_BY = { photo: () => t('podle fotky', 'from the photo'), barcode: () => t('podle kódu', 'from the code'), ai: () => 'AI', catalog: () => t('z katalogu', 'from the catalogue') };
const suggestedBy = (m) => m.via || (SUGGESTED_BY[m.source] || SUGGESTED_BY.catalog)();
const suggestedText = (marks) => '✦ ' + t('Navrženo', 'Suggested') + ' · ' + [...new Set(marks.map(suggestedBy))].join(', ');
/** How a scan answer names its source (server/item-scan.mjs, server/nature.mjs `via`) → the mark of what it filled in. */
const VIA_NAMES = { openlibrary: 'Open Library', googlebooks: 'Google Books', dnb: 'DNB', nkp: 'NK ČR', bnf: 'BnF', bnpl: 'BN Polska', musicbrainz: 'MusicBrainz', discogs: 'Discogs', openfoodfacts: 'Open Food Facts', openproductsfacts: 'Open Products Facts', upcitemdb: 'UPCitemdb', rebrickable: 'Rebrickable', plantnet: 'Pl@ntNet', taxonomy: 'iNaturalist' };
const markOfVia = (via) => (!via || via === 'ai' || via === 'local-model' ? { source: 'ai' } : { source: 'photo', via: VIA_NAMES[via] || '' });
const suggestedOf = (it) => (it.ai_fields || []).filter((m) => m.source !== 'placeholder');
const fieldBox = (el) => el.closest('.field, .switch-row') || el;
function suggest(form, names, mark) {
  if (!mark || !form) return;
  for (const name of names) {
    const raw = form.elements[name];
    // A switch comes with a hidden twin of the same name.
    const el = raw instanceof RadioNodeList ? [...raw].find((x) => x.type !== 'hidden') : raw;
    if (!el?.dataset || el.type === 'hidden') continue;
    el.dataset.sugg = mark.source;
    el.dataset.suggVia = mark.via || '';
    const box = fieldBox(el);
    box.classList.add('is-suggested');
    // The word shows after the field's caption (collections.css reads it from there).
    (box.querySelector('.field-label, b') || box).dataset.suggLabel = t('navrženo', 'suggested');
  }
  refreshDraft(form);
}
function confirmSuggested(form, only = null) {
  for (const el of only ? [only] : form.querySelectorAll('[data-sugg]')) {
    delete el.dataset.sugg;
    delete el.dataset.suggVia;
    fieldBox(el).classList.remove('is-suggested');
  }
  refreshDraft(form);
}
const suggestedIn = (form) => [...form.querySelectorAll('[data-sugg]')].map((el) => ({ key: el.name, source: el.dataset.sugg, via: el.dataset.suggVia || undefined }));
/** The strip above the title and the count on "Více údajů" follow what the form holds. */
function refreshDraft(form) {
  const marks = suggestedIn(form);
  const bar = form.querySelector('.c-sugg-bar');
  if (bar) {
    bar.hidden = !marks.length;
    bar.querySelector('[data-c-sugg-text]').textContent = marks.length ? suggestedText(marks) : '';
  }
  const count = form.querySelector('[data-c-rest-count]');
  if (!count) return;
  const names = new Set();
  for (const el of form.querySelectorAll('.c-rest :is(input, select, textarea)[name]')) {
    if (el.type === 'hidden' || el.type === 'file' || el.name === 'ident' || /_currency$/.test(el.name)) continue;
    if (el.type === 'checkbox' ? el.checked : el.value.trim()) names.add(el.name.split('__')[0]);
  }
  count.textContent = names.size ? t('vyplněno: {0}', 'filled: {0}', [names.size]) : '';
}
/** Once the form editView() returned is on the page: the stored suggestions and the count. */
function draftReady(marks = []) {
  const until = Date.now() + 3000;
  const tick = () => {
    const form = document.querySelector('form[data-form=c-item]:not([data-draft])');
    if (!form) return Date.now() < until && requestAnimationFrame(tick);
    form.dataset.draft = '1';
    for (const m of marks || []) if (m.source !== 'placeholder') suggest(form, [m.key], m);
    refreshDraft(form);
  };
  requestAnimationFrame(tick);
}
document.addEventListener('click', (ev) => {
  const ok = ev.target.closest?.('[data-c-sugg-ok]');
  if (ok) confirmSuggested(ok.closest('form'));
});
// Typing into a suggested field makes the value the collector's own.
for (const type of ['input', 'change'])
  document.addEventListener(type, (ev) => {
    const form = ev.target.closest?.('form[data-form=c-item]');
    if (!form) return;
    if (ev.target.name === 'title') ev.target.removeAttribute('aria-invalid');
    if (ev.isTrusted && ev.target.dataset?.sugg) return confirmSuggested(form, ev.target);
    refreshDraft(form);
  });

/* ---------------- One search by name (server/find.mjs) ---------------- */
/**
 * "Jedno hledání": a collection with a catalogue (d.find) is searched the same way wherever the
 * collector types — the field on top of #c-add, the title of a new item, the search field of an
 * item that already has its name. Every answer is a row with a picture, a title, one line of
 * facts and its source, and picking one fills the form (useFound). Our own catalogues answer
 * while typing; somebody else's service waits for Enter or its button, so no keystroke leaves
 * for it.
 */
const FIND_HINT = {
  coins: ['např. 2 € 2024 Litva · 100 yen', 'e.g. €2 2024 Lithuania · 100 yen'],
  lego: ['Název nebo číslo, např. 10258', 'Name or number, e.g. 10258'],
  books: ['Název nebo autor', 'Title or author'],
  music: ['Interpret, album nebo číslo', 'Artist, album or number'],
  games: ['např. Metal Gear Solid', 'e.g. Metal Gear Solid'],
  plants: ['např. dub letní, Quercus robur', 'e.g. English oak, Quercus robur'],
  mushrooms: ['např. hřib smrkový, Boletus edulis', 'e.g. penny bun, Boletus edulis'],
  animals: ['např. liška obecná, Vulpes vulpes', 'e.g. red fox, Vulpes vulpes'],
};
const findKey = () => (activeSpace()?.kind === 'coins' ? 'coins' : activeSpace()?.preset || '');
/** How the collection is searched, on the element the search lives in (runFind reads it). */
const findAttrs = (find) => ' data-c-find="' + e(find.mode) + '"' + (find.ask ? ' data-c-find-source="' + e(find.ask) + '"' : '');
/** The search field of #c-add and of an item that already has its name. */
function findBox(find) {
  const hint = FIND_HINT[findKey()];
  const label = t('Hledat podle názvu', 'Search by name');
  return (
    '<div class="c-find"' + findAttrs(find) + '>' +
    '<label class="c-find-field">' + icon('search', 18) +
    '<input class="input" type="search" data-c-find-q autocomplete="off" enterkeyhint="search" aria-label="' + e(label) + '" placeholder="' + e(hint ? t(...hint) : label) + '"></label>' +
    '<div class="c-find-out" aria-live="polite"></div>' +
    '</div>'
  );
}
const FOUND_ICON = { coin: 'coin', lego: 'box', book: 'book', record: 'disc', game: 'gamepad', film: 'film', taxon: 'image' };
/** One fact of the line under a hit: text as it is, a count with its word, a country by its name. */
const foundFact = (x) =>
  x == null || typeof x !== 'object'
    ? String(x ?? '')
    : x.unit === 'pcs'
      ? f(x.n) + ' ' + t('dílků', 'pcs')
      : x.unit === 'mintage'
        ? t('náklad ', 'mintage ') + f(x.n)
        : x.country === 'XE'
          ? t('Evropa', 'Europe')
          : x.country === 'XW'
            ? t('Svět', 'Worldwide')
            : x.country
              ? countryName(x.country)
              : '';
const foundLine = (item) => (item.sub || []).map(foundFact).filter(Boolean).join(' · ');
const foundNoArt = (kind) => '<span class="c-found-art is-none">' + icon(FOUND_ICON[kind] || 'box', 20) + '</span>';
const foundArt = (item) =>
  item.image
    ? '<img class="c-found-art" src="' + e(item.image) + '" alt="" loading="lazy" data-c-found-art="' + e(item.kind || '') + '"' + (item.credit ? ' title="' + e(item.credit) + '"' : '') + '>'
    : foundNoArt(item.kind);
const foundSource = (item) => (item.url ? '<a href="' + e(item.url) + '" target="_blank" rel="noopener">' + e(item.source) + '</a>' : e(item.source || ''));
// A list remembers its items, so a click finds the one it means; only the last few lists are kept.
const foundLists = new Map();
let foundSeq = 0;
/** Hits to pick from: a picture, the title and one line of facts each, their source underneath. */
function foundList(items, total = items.length) {
  const id = String(++foundSeq);
  foundLists.set(id, items);
  if (foundLists.size > 12) foundLists.delete(foundLists.keys().next().value);
  // A picture may come from elsewhere than the facts (a series' poster): both are named.
  const sources = [...new Set(items.flatMap((x) => [x.source, x.image && x.image_source]).filter(Boolean))].join(', ');
  const foot = [sources ? t('Zdroj: ', 'Source: ') + sources : '', total > items.length ? t('{0} z {1}', '{0} of {1}', [items.length, f(total)]) : ''].filter(Boolean).join(' · ');
  return (
    '<ul class="c-coin-list c-found-list" data-c-found-list="' + id + '">' +
    items
      .map((x, i) => {
        const line = foundLine(x);
        return (
          '<li><button type="button" class="c-coin-hit c-found-hit" data-c-found="' + i + '">' + foundArt(x) +
          '<span class="c-found-text"><b>' + e(x.title) + '</b>' + (line ? '<small>' + e(line) + '</small>' : '') +
          // A photo under a licence that asks for its author's name carries it in the row.
          (x.image && x.credit ? '<small class="c-found-credit">' + e(x.credit) + '</small>' : '') + '</span></button></li>'
        );
      })
      .join('') +
    '</ul>' +
    (foot ? '<small class="muted c-found-foot">' + e(foot) + '</small>' : '')
  );
}
/** What a picked or found item leaves in place of the list: the item, what happened, its source. */
function foundCard(item, n) {
  const line = foundLine(item);
  return (
    '<div class="c-smart-hit c-found-picked">' + foundArt(item) +
    '<span class="c-found-text"><b>' + e(item.title) + '</b>' + (line ? '<small class="muted">' + e(line) + '</small>' : '') +
    '<small class="muted">' + e(n ? t('Doplněno', 'Filled in') : t('Už vyplněno', 'Already filled')) + (item.source ? ' · ' + foundSource(item) : '') + '</small>' +
    (item.credit ? '<small class="muted">' + e(item.credit) + '</small>' : '') +
    // A picture from another source than the facts names it, with the link back that source asks for.
    (item.image && item.image_source
      ? '<small class="muted">' +
        (item.image_page ? '<a href="' + e(item.image_page) + '" target="_blank" rel="noopener">' : '') +
        e(t('Obrázek: {0}', 'Picture: {0}', [item.image_source])) + (item.image_page ? '</a>' : '') + '</small>'
      : '') +
    '</span></div>'
  );
}
/**
 * Puts a catalogue item into the form. Picked by the collector (no mark): the name they searched
 * by gives way to the catalogue's (`set`), so do values a tool only suggested, and the rest fills
 * what is empty. Found by a tool (a mark: the box reader, a code): only empty fields are filled,
 * as suggestions.
 */
function useFound(form, item, out = null, mark = null) {
  const root = form.matches('[data-c-find]') ? form : form.querySelector('[data-c-find]');
  const own = root?.querySelector('.c-find-out') || null;
  out ||= own;
  if (item.coin) {
    pickCoin(form, item.coin);
    if (out) out.innerHTML = '';
  } else {
    let n = 0;
    if (!mark) {
      for (const k of Object.keys({ ...item.set, ...item.fill })) {
        const el = form.elements[k];
        if (!el?.dataset?.sugg) continue;
        el.value = '';
        confirmSuggested(form, el);
      }
      for (const [k, v] of Object.entries(item.set || {})) {
        const el = form.elements[k];
        if (!el || v == null || v === '' || el.value === String(v)) continue;
        el.value = String(v);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        n++;
      }
    }
    n += applyFormMap(form, mark ? { ...item.set, ...item.fill } : item.fill, mark);
    // The catalogue's picture goes with the item by link (the server keeps only hosts it knows).
    if (item.image) form._picture = { url: item.image, via: item.image_source || item.source, credit: item.credit, page: item.image_page };
    // A LEGO code scanned before its set was known: remember the pair, so the code alone finds the set next time.
    if (item.kind === 'lego' && form._legoCode && state.user?.member) api('v2/lookup/lego/barcode', { code: form._legoCode, set: item.ref.slice(5) }).catch(() => {});
    form._legoCode = null;
    if (out) out.innerHTML = foundCard(item, n);
  }
  if (!root) return;
  // After a pick the name is the collector's to finish: the search waits until it is cleared.
  root.dataset.picked = '1';
  const q = root.querySelector('input[type=search][data-c-find-q]');
  if (q) q.value = '';
  if (own && own !== out) own.innerHTML = '';
}
/** MusicBrainz sometimes turns the server's address away (503): this device asks it instead. */
async function recordsFromBrowser(q) {
  const { tidyRelease, recordSearchUrl, foundRecord } = await import('./music-release.js');
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(recordSearchUrl(q), { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
      if (res.ok) {
        const items = ((await res.json()).releases || []).map(tidyRelease).filter((x) => x.title).map(foundRecord);
        return { mode: 'ask', q, items, total: items.length, ask: null, asked: true };
      }
    } catch {}
    await new Promise((ok) => setTimeout(ok, 1500));
  }
  return null;
}
const findError = (err) =>
  err.message === 'numista_budget' || err.message === 'numista_unavailable' || (err.message === 'try_later' && findKey() === 'coins')
    ? t('Na Numistu se dnes už ptát nemůžu (šetříme limit dotazů). Zkus to zítra, nebo minci vyplň ručně.', 'Numista can\'t be asked again today (we save its request quota). Try tomorrow or fill the coin in by hand.')
    : message(err);
/**
 * What the search shows for an answer; on #c-add the last row adds the typed name as it is
 * (the fixed words first, so a long name is what gets cut).
 */
function foundHtml(r, q, adding) {
  const none = !r.items.length;
  return (
    (none ? '' : foundList(r.items, r.total)) +
    (none && !r.ask ? '<p class="muted">' + e(t('Nic jsme nenašli. Zkus to napsat jinak.', 'Nothing found. Try other words.')) + '</p>' : '') +
    (none && r.ask && r.mode === 'live' ? '<p class="muted">' + e(t('V offline katalogu nic.', 'Nothing in the offline catalogue.')) + '</p>' : '') +
    (r.ask ? '<button type="button" class="btn btn-ghost c-find-more" data-c-find-ask>' + icon('search', 16) + '<span>' + e(t('Hledat v katalogu {0}', 'Search {0}', [r.ask])) + '</span></button>' : '') +
    (adding ? '<button type="button" class="btn btn-ghost c-find-more" data-c-find-typed="' + e(q) + '">' + icon('plus', 16) + '<span>' + e(t('Přidat bez katalogu: {0}', 'Add without catalogue: {0}', [q])) + '</span></button>' : '')
  );
}
let findTimer = 0;
let findRun = 0;
/** Searches for what the field holds; `ask` is a confirmed search, which may go to an outside service. */
async function runFind(input, ask = false) {
  const root = input.closest('[data-c-find]');
  const out = root?.querySelector('.c-find-out');
  if (!out) return;
  const q = input.value.trim();
  const run = ++findRun;
  if (root.dataset.picked) {
    if (q) return;
    delete root.dataset.picked;
  }
  if (q.length < 2) return void (out.innerHTML = '');
  // An outside catalogue is asked only on a confirmed search: until then the answer is its button,
  // and what is being typed does not leave the device.
  if (!ask && root.dataset.cFind === 'ask') return void (out.innerHTML = foundHtml({ mode: 'ask', items: [], ask: root.dataset.cFindSource }, q, !input.form));
  if (ask) out.innerHTML = '<p class="muted">' + e(t('Hledám…', 'Searching…')) + '</p>';
  let r = null;
  try {
    r = await api('v2/items/find?sp=' + sp() + '&q=' + encodeURIComponent(q) + '&lang=' + encodeURIComponent(state.lang) + (ask ? '&ask=1' : ''));
  } catch (err) {
    if (err.message === 'music_lookup_failed') r = await recordsFromBrowser(q);
    if (!r) return void (run === findRun && (out.innerHTML = '<p class="form-error">' + e(findError(err)) + '</p>'));
  }
  if (run !== findRun || input.value.trim() !== q) return; // a newer search is on its way
  out.innerHTML = foundHtml(r, q, !input.form);
}
document.addEventListener('input', (ev) => {
  const el = ev.target;
  // Only what the collector types: a value a tool or a pick put in does not search again.
  if (!ev.isTrusted || !el.matches?.('[data-c-find-q]')) return;
  clearTimeout(findTimer);
  findTimer = setTimeout(() => runFind(el).catch(() => {}), 250);
});
document.addEventListener('keydown', (ev) => {
  const el = ev.target;
  if (!el.matches?.('[data-c-find-q]')) return;
  const root = el.closest('[data-c-find]');
  if (ev.key === 'Escape' && !root.dataset.picked) return void (root.querySelector('.c-find-out').innerHTML = '');
  // Enter in a search field searches and never saves the form; in the title it saves, as before.
  if (ev.key !== 'Enter' || el.type !== 'search') return;
  ev.preventDefault();
  clearTimeout(findTimer);
  // Our own catalogue has answered already; an outside service is asked now. (Numista, the coins'
  // second source, costs a request of a small budget and is asked by its button only.)
  runFind(el, root.dataset.cFind === 'ask').catch(() => {});
});
document.addEventListener('click', (ev) => {
  const hit = ev.target.closest?.('[data-c-found]');
  if (hit) {
    const item = foundLists.get(hit.closest('[data-c-found-list]')?.dataset.cFoundList)?.[Number(hit.dataset.cFound)];
    if (!item) return;
    const form = hit.closest('form[data-form=c-item]');
    if (form) return useFound(form, item, hit.closest('.c-find-out, .c-smart-out, .c-label-out'));
    // In the camera: the pick comes up as the card over the shutter, to add at once or after a photo.
    const cam = hit.closest('.cw') && captureOpen();
    if (cam) return cam.found([item]);
    // On #c-add: the item form opens with the pick in it (applyHandoff).
    handoff = { via: 'found', item };
    location.hash = href('c-edit', { via: 'found' });
    return;
  }
  const ask = ev.target.closest?.('[data-c-find-ask]');
  if (ask) {
    ask.disabled = true;
    return void runFind(ask.closest('[data-c-find]').querySelector('[data-c-find-q]'), true).catch(() => {});
  }
  const typed = ev.target.closest?.('[data-c-find-typed]');
  if (typed) {
    const cam = typed.closest('.cw') && captureOpen();
    handoff = { via: 'typed', title: typed.dataset.cFindTyped, files: cam ? cam.photos() : [], capture: !!cam };
    location.hash = href('c-edit', { via: 'typed' });
  }
});
// A picture that does not load gives way to the icon of its kind, so the row keeps its shape.
// On window, so it comes before the app's placeholder for any broken picture (app.js), which is
// sized for a card and pushes the text out of the row.
window.addEventListener('error', (ev) => {
  const img = ev.target;
  if (!img?.matches?.('[data-c-found-art]')) return;
  ev.stopImmediatePropagation();
  img.outerHTML = foundNoArt(img.dataset.cFoundArt);
}, true);

function aiGateMessage(err) {
  if (err?.message === 'member_required') return t('Rozpoznávání pomocí AI je pro členy. Založ si účet zdarma, nebo zatím přečti štítek.', 'AI recognition is for members. Create a free account, or read the label for now.');
  if (err?.message === 'ai_consent_required') return t('Zapni souhlas s AI rozpoznáváním v Profilu → Nastavení.', 'Turn on AI recognition consent in Profile → Settings.');
  if (err?.message === 'ai_unavailable') return t('Rozpoznávání pomocí AI teď není k dispozici. Přečti štítek nebo hledej v katalogu.', 'AI recognition is not available right now. Read the label or search the catalogue.');
  return message(err);
}

/* ---- LEGO: offline set catalogue (server/lego-catalogue.mjs) + Brickognize visual recognition ---- */
function legoTools() {
  return (
    '<section class="c-smart-box" data-c-lego>' +
    '<div class="c-smart-out" aria-live="polite"></div>' +
    '<div class="c-smart-row">' +
    '<label class="btn btn-ghost sm c-photo-btn">' + icon('camera', 16) + '<span>' + t('Rozpoznat kostku ✦', 'Identify a brick ✦') + '</span>' +
    '<input type="file" accept="image/*" capture="environment" data-c-lego-visual hidden></label>' +
    '</div>' +
    '</section>'
  );
}
let legoHits = [];
/** A set number typed into its field offers the set it belongs to. */
async function offerLegoSet(box, number) {
  const out = box.querySelector('.c-smart-out');
  const r = await api('v2/lookup/lego?set=' + encodeURIComponent(number));
  out.innerHTML = r.item
    ? foundList([r.item])
    : '<p class="muted">' + e(t('Set {0} v katalogu není. Zkontroluj číslo, nebo údaje vyplň ručně.', 'Set {0} is not in the catalogue. Check the number or fill in the details by hand.', [r.set_number])) + '</p>';
}
/** The code on the box: the set it belongs to, or a way on when nobody knows the code yet. */
async function runLegoBarcode(form, code) {
  const box = form.querySelector('[data-c-lego]');
  const out = box.querySelector('.c-smart-out');
  const own = form.elements.f_code;
  if (own && !own.value) own.value = formatBarcode(code);
  out.innerHTML = '<p class="muted">' + e(t('Hledám set podle kódu…', 'Looking up the set from the code…')) + '</p>';
  const r = await api('v2/lookup/lego/barcode?code=' + encodeURIComponent(code));
  if (r.item) return useFound(form, r.item, out, { source: 'barcode', via: 'Rebrickable' });
  form._legoCode = r.code;
  out.innerHTML =
    '<p class="muted">' +
    e(t('Kód {0} ještě neznáme. Najdi set podle názvu nebo čísla z krabice a příště ho poznáme i podle kódu.', 'We do not know the code {0} yet. Find the set by its name or the number on the box, and next time the code will be enough.', [formatBarcode(r.code)])) +
    '</p>';
  form.querySelector('[data-c-find-q]')?.focus();
}
async function runLegoVisual(box, file) {
  const out = box.querySelector('.c-smart-out');
  out.innerHTML = '<p class="muted">' + e(t('Rozpoznávám LEGO dílek / minifigurku…', 'Identifying LEGO brick / minifigure…')) + '</p>';
  const image = await shrink(file);
  const r = await api('v2/lookup/lego/visual', { space: sp(), image });
  legoHits = r.items || [];
  if (!legoHits.length) {
    out.innerHTML = '<p class="muted">' + e(t('Brickognize nenašel jasnou shodu. Zkus ostřejší fotku na jednobarevném pozadí.', 'Brickognize found no clear match. Try a sharper photo on a plain background.')) + '</p>';
    return;
  }
  out.innerHTML =
    '<ul class="c-coin-list">' +
    legoHits
      .map((it, i) => '<li><button type="button" class="c-coin-hit" data-c-lego-pick="' + i + '"><b>' + e(it.name) + '</b><small>' + e([it.id, it.type, it.category, Math.round(it.score * 100) + ' %'].filter(Boolean).join(' · ')) + '</small></button></li>')
      .join('') +
    '</ul>';
}

/* ---- Nature (Plants, Animals, Mushrooms): Free iNaturalist/GBIF first → local → Pl@ntNet → AI ---- */
function natureFinder(preset) {
  const organSel =
    preset === 'plants'
      ? select('nature_organ', [['auto', t('Celá rostlina (auto)', 'Whole plant (auto)')], ['leaf', t('List', 'Leaf')], ['flower', t('Květ', 'Flower')], ['fruit', t('Plod', 'Fruit')], ['bark', t('Kůra', 'Bark')]], 'auto', '', t('Část rostliny', 'Plant organ'))
      : '';
  return (
    '<section class="c-smart-box" data-c-nature data-kind="' + e(preset) + '">' +
    '<div class="c-smart-row">' +
    organSel +
    '<label class="btn btn-ghost sm c-photo-btn">' + icon('camera', 16) + '<span>' + t('Určit z fotky ✦', 'Identify from a photo ✦') + '</span>' +
    '<input type="file" accept="image/*" capture="environment" data-c-nature-file hidden></label>' +
    '</div>' +
    '<small class="muted">' + e(t('Vyhledání podle názvu je zdarma. Určení z fotky pošle fotku k rozpoznání a druh ověří v katalogu.', 'Searching by name is free. Identifying from a photo sends it for recognition and checks the species against the catalogue.')) + '</small>' +
    '<div class="c-smart-out" aria-live="polite"></div>' +
    '</section>'
  );
}
let natureHits = [];
let natureForm = null;
let natureVia = '';
async function runNatureIdentify(box, file) {
  const out = box.querySelector('.c-smart-out');
  const kind = box.dataset.kind || 'plants';
  const organ = box.querySelector('[name=nature_organ]')?.value || 'auto';
  const hint = box.closest('form')?.elements.title?.value.trim() || '';
  out.innerHTML = '<p class="muted">' + e(t('Určuji druh z fotky…', 'Identifying the species…')) + '</p>';
  const image = await shrink(file);
  const r = await api('v2/nature/identify', { space: sp(), kind, organ, hint, image, forceVisual: true, lang: state.lang });
  natureHits = r.candidates || [];
  natureForm = r.form || null;
  natureVia = r.via || '';
  const caution = NATURE_CAUTION[r.warning];
  const warn = caution ? '<p class="notice c-nature-warn">' + icon('info', 16) + '<span>' + e(t(...caution)) + '</span></p>' : '';
  if (r.status === 'not_match') {
    out.innerHTML = warn + '<p class="form-error">' + e(t('Na fotce jsem odpovídající přírodní nález nerozpoznal.', 'Could not recognise a matching organism in the photo.')) + '</p>';
    return;
  }
  if (r.status === 'failed') {
    out.innerHTML = warn + '<p class="form-error">' + e(t('Rozpoznání selhalo. Zkus ostřejší fotku nebo vyhledej druh ručně.', 'Identification failed. Try a sharper photo or search by hand.')) + '</p>';
    return;
  }
  const viaLabel = { taxonomy: 'iNaturalist / GBIF', 'local-model': t('Lokální model', 'Local model'), plantnet: 'Pl@ntNet', ai: 'AI + iNaturalist' }[r.via] || r.via;
  out.innerHTML =
    warn +
    '<p class="c-coin-read">✦ ' + e(t('Zdroj: ', 'Source: ') + viaLabel) + '</p>' +
    (natureHits.length
      ? '<ul class="c-coin-list">' +
        natureHits.map((tx, i) => '<li><button type="button" class="c-coin-hit" data-c-nature-pick="' + i + '"><b>' + e(tx.common || tx.latin) + '</b><small>' + e([tx.latin, tx.family, tx.score ? Math.round(tx.score * 100) + ' %' : '', tx.source].filter(Boolean).join(' · ')) + '</small></button></li>').join('') +
        '</ul>'
      : '') +
    (natureForm && Object.values(natureForm).some(Boolean)
      ? '<button type="button" class="btn btn-ghost sm" data-c-nature-use>' + icon('check', 16) + '<span>' + t('Použít rozpoznané údaje', 'Use identified details') + '</span></button>'
      : '');
}

/* ---- Universal OCR + AI Item Scanner ---- */
/** What the photo says goes straight into the empty fields, as suggestions the collector can change. */
async function runAiItemScan(box, file) {
  const out = box.querySelector('.c-label-out');
  out.innerHTML = '<p class="muted">' + e(t('Čtu čárový kód a text v zařízení…', 'Reading the barcode and text on the device…')) + '</p>';
  let barcode = '';
  let ocrText = '';
  try {
    const [{ readBarcode }, { readLabel }] = await Promise.all([import('./barcode-scan.js'), import('./label-scan.js')]);
    const bc = await readBarcode(file).catch(() => null);
    if (bc) barcode = bc.code;
    ocrText = await readLabel(file, 0).catch(() => '');
  } catch {}
  out.innerHTML = '<p class="muted">' + e(t('Hledám v katalozích, případně se ptám AI…', 'Checking the catalogues, then AI if needed…')) + '</p>';
  const image = await shrink(file);
  const r = await api('v2/items/scan', { space: sp(), image, ocrText, barcode, lang: state.lang });
  const read = r.form || {};
  const items = r.items || [];
  if (r.status === 'failed' || (!Object.keys(read).length && !items.length)) {
    out.innerHTML = '<p class="form-error">' + e(t('Předmět se nepodařilo rozpoznat. Zkus lepší světlo nebo zadej údaje ručně.', 'Could not identify the item. Try better lighting or enter details by hand.')) + '</p>';
    return;
  }
  const form = box.closest('form');
  const mark = markOfVia(r.via);
  // A book whose ISBN was on the photo: the catalogue's edition goes in first, as found by a tool,
  // and what was read fills the rest. Everything lands in empty fields only, marked as suggested.
  if (items[0]?.sure) {
    useFound(form, items[0], out, { source: 'photo', via: items[0].source });
    applyFormMap(form, read, mark);
    return;
  }
  const n = applyFormMap(form, read, mark);
  const via = r.via === 'ai' ? 'AI' : VIA_NAMES[r.via] || r.via;
  out.innerHTML =
    '<p class="c-coin-read">✦ ' + e((r.summary || t('Údaje přečteny', 'Details read')) + ' · ' + via) + '</p>' +
    // Books the catalogue has under the title and author that were read: a pick takes its name and cover.
    (items.length ? '<p class="c-label-head">' + e(t('Je to některá z nich?', 'Is it one of these?')) + '</p>' + foundList(items) : '');
  toast(n ? t('Údaje doplněny. Zkontroluj a ulož.', 'Details filled in. Check and save.') : t('Všechna rozpoznaná pole už byla vyplněná.', 'All recognised fields were already filled.'));
}

document.addEventListener('change', (ev) => {
  const el = ev.target;
  if (el.name !== 'f_set_number' || !el.value.trim() || !legoCode()) return;
  const box = el.form?.querySelector('[data-c-lego]');
  // A number that cannot be a set number is simply left as typed.
  if (box && !el.form.elements.title?.value.trim()) offerLegoSet(box, el.value.trim()).catch(() => {});
});
document.addEventListener('change', (ev) => {
  const el = ev.target;
  if (el.matches?.('[data-c-ai-item-file]') && el.files?.[0]) {
    ev.stopImmediatePropagation();
    const box = el.closest('[data-c-label]');
    const f0 = el.files[0];
    el.value = '';
    runAiItemScan(box, f0).catch((err) => (box.querySelector('.c-label-out').innerHTML = '<p class="form-error">' + e(aiGateMessage(err)) + '</p>'));
    return;
  }
  if (el.matches?.('[data-c-lego-visual]') && el.files?.[0]) {
    ev.stopImmediatePropagation();
    const box = el.closest('[data-c-lego]');
    const f0 = el.files[0];
    el.value = '';
    runLegoVisual(box, f0).catch((err) => (box.querySelector('.c-smart-out').innerHTML = '<p class="form-error">' + e(aiGateMessage(err)) + '</p>'));
    return;
  }
  if (el.matches?.('[data-c-nature-file]') && el.files?.[0]) {
    ev.stopImmediatePropagation();
    const box = el.closest('[data-c-nature]');
    const f0 = el.files[0];
    el.value = '';
    runNatureIdentify(box, f0).catch((err) => (box.querySelector('.c-smart-out').innerHTML = '<p class="form-error">' + e(aiGateMessage(err)) + '</p>'));
  }
}, true);

document.addEventListener('click', (ev) => {
  const legoPick = ev.target.closest('[data-c-lego-pick]');
  if (legoPick) {
    const it = legoHits[Number(legoPick.dataset.cLegoPick)];
    if (!it) return;
    const n = applyFormMap(legoPick.closest('form'), { title: it.name, f_set_number: it.type === 'set' ? it.id.replace(/-\d+$/, '') : '', f_theme: it.category, f_link: it.url });
    toast(n ? t('Údaje doplněny. Zkontroluj a ulož.', 'Details filled in. Check and save.') : t('Pole už jsou vyplněná.', 'Fields are already filled.'));
    return;
  }
  const natPick = ev.target.closest('[data-c-nature-pick]');
  if (natPick) {
    const tx = natureHits[Number(natPick.dataset.cNaturePick)];
    if (!tx) return;
    const form = natPick.closest('form');
    if (form.elements.title) form.elements.title.value = tx.common || tx.latin;
    if (form.elements.f_latin && tx.latin) form.elements.f_latin.value = tx.latin;
    applyFormMap(form, { f_family: tx.family, f_link: tx.url });
    toast(t('Druh doplněn. Zkontroluj a ulož.', 'Species filled in. Check and save.'));
    return;
  }
  const natUse = ev.target.closest('[data-c-nature-use]');
  if (natUse && natureForm) {
    applyFormMap(natUse.closest('form'), natureForm, markOfVia(natureVia));
    natUse.remove();
    toast(t('Údaje doplněny. Zkontroluj a ulož.', 'Details filled in. Check and save.'));
    return;
  }
});

/* ---------------- Numista details (server/numista.mjs), asked by N# only ---------------- */
/** A placeholder the detail fills from the cache; an uncached type waits for a click (2 000 calls a month). */
const numistaBox = (n) => '<section class="c-dl c-numista" data-c-numista="' + n + '"><h3>Numista</h3><p class="muted">' + t('Načítám…', 'Loading…') + '</p></section>';
function numistaHtml(r, n) {
  const ty = r.type;
  if (!ty)
    return '<h3>Numista</h3>' + (r.can
      ? '<p class="muted">' + t('Podrobnosti (opis, materiál, roky ražby, mincovny) se načtou z Numisty na vyžádání.', 'Details (legend, composition, years, mints) load from Numista on request.') + '</p>' +
        '<button type="button" class="btn btn-ghost sm" data-c-numista-load="' + n + '">' + icon('download', 16) + '<span>' + t('Načíst z Numisty', 'Load from Numista') + '</span></button>'
      : '<p class="muted"><a href="https://en.numista.com/catalogue/pieces' + n + '.html" target="_blank" rel="noopener">N# ' + n + '</a></p>');
  const yrs = ty.years[0] ? ty.years[0] + (ty.years[1] && ty.years[1] !== ty.years[0] ? '–' + ty.years[1] : '') : '';
  const sideHtml = (label, sd) =>
    sd && (sd.lettering || sd.description || sd.thumbnail)
      ? '<div class="c-dl-row"><dt>' + e(label) + '</dt><dd>' +
        (sd.thumbnail ? '<figure class="c-nm-pic"><img src="' + e(sd.thumbnail) + '" alt="" loading="lazy"><figcaption><small>© ' + e(sd.copyright || 'Numista') + (sd.license ? ', ' + e(sd.license) : '') + '</small></figcaption></figure>' : '') +
        (sd.lettering ? '<span class="c-nm-legend">' + e(sd.lettering) + '</span>' : '') +
        (sd.translation && sd.translation !== sd.lettering ? '<br><small class="muted">' + e(sd.translation) + '</small>' : '') +
        (sd.description ? '<br><small class="muted">' + e(sd.description) + '</small>' : '') +
        '</dd></div>'
      : '';
  const row = (k, v) => (v ? '<div class="c-dl-row"><dt>' + e(k) + '</dt><dd>' + e(String(v)) + '</dd></div>' : '');
  return (
    '<h3>Numista</h3><dl>' +
    row(t('Typ', 'Type'), ty.title) +
    row(t('Vydavatel', 'Issuer'), ty.issuer) +
    row(t('Roky ražby', 'Years'), yrs) +
    row(t('Panovník', 'Ruler'), ty.ruler.join(', ')) +
    row(t('Materiál', 'Composition'), ty.composition) +
    row(t('Hmotnost', 'Weight'), ty.weight != null ? ty.weight + ' g' : '') +
    row(t('Průměr', 'Diameter'), ty.size != null ? ty.size + ' mm' : '') +
    row(t('Tloušťka', 'Thickness'), ty.thickness != null ? ty.thickness + ' mm' : '') +
    sideHtml(t('Líc', 'Obverse'), ty.obverse) +
    sideHtml(t('Rub', 'Reverse'), ty.reverse) +
    row(t('Hrana', 'Edge'), ty.edge?.lettering || ty.edge?.description) +
    row(t('Mincovny', 'Mints'), ty.mints.join(', ')) +
    row(t('Katalogy', 'References'), ty.references.join(', ')) +
    '</dl><p class="muted"><small>' + t('Zdroj: ', 'Source: ') + '<a href="' + e(ty.url) + '" target="_blank" rel="noopener">Numista N# ' + ty.id + '</a></small></p>'
  );
}
async function fillNumista(box, fetchNew = false) {
  const n = box.dataset.cNumista;
  try {
    const r = await api('v2/coins/numista?n=' + n + (fetchNew ? '&fetch=1' : ''));
    box.innerHTML = numistaHtml(r, n);
  } catch (err) {
    box.innerHTML = '<h3>Numista</h3><p class="form-error">' + e(err.message === 'numista_budget' ? t('Měsíční limit dotazů na Numistu je vyčerpaný. Zkus to příští měsíc.', 'This month\'s Numista quota is used up. Try next month.') : message(err)) + '</p>';
  }
}
new MutationObserver(() => {
  for (const box of document.querySelectorAll('[data-c-numista]:not([data-done])')) {
    box.dataset.done = '1';
    fillNumista(box);
  }
}).observe(document.documentElement, { childList: true, subtree: true });
document.addEventListener('click', (ev) => {
  const b = ev.target.closest('[data-c-numista-load]');
  if (!b) return;
  b.disabled = true;
  fillNumista(b.closest('[data-c-numista]'), true);
});

/* ---------------- Chybí mi (server/coins-sets.mjs) ---------------- */
const SET_GROUPS = [
  ['EU', ['Pamětní 2 €', '€2 commemoratives']],
  ['US', ['USA (U.S. Mint)', 'United States (U.S. Mint)']],
  ['GB', ['Velká Británie (Royal Mint)', 'United Kingdom (Royal Mint)']],
  ['CA', ['Kanada (Royal Canadian Mint)', 'Canada (Royal Canadian Mint)']],
  ['AU', ['Austrálie (Royal Australian Mint)', 'Australia (Royal Australian Mint)']],
  ['CZ', ['Česko (ČNB od 1993)', 'Czechia (ČNB since 1993)']],
  ['CS', ['Československo (1953–1993)', 'Czechoslovakia (1953–1993)']],
];
const progress = (owned, total) =>
  '<span class="c-progress" role="img" aria-label="' + e(owned + ' / ' + total) + '"><span style="width:' + (total ? Math.round((owned / total) * 100) : 0) + '%"></span></span>';

export async function missingView(q) {
  if (activeSpace().kind !== 'coins') return empty(t('Jen ve sbírce mincí', 'Only in a coin collection'), '', '', 'coin');
  if (q.set) return missingSet(q);
  const r = await api('v2/coins/sets?sp=' + sp() + '&lang=' + state.lang);
  const tileOf = (x) =>
    anchor('c-missing', { set: x.key },
      '<span class="c-set-text"><b>' + e(t(...x.name)) + '</b><small>' + e((x.from === x.to ? x.from : x.from + '–' + x.to) + ' · ' + x.owned + ' / ' + x.total + (x.wanted ? ' · ' + t('hledám ', 'wanted ') + x.wanted : '')) + '</small></span>' +
      progress(x.owned, x.total), 'c-set');
  return (
    pageHead({
      title: t('Chybí mi', 'Missing'),
      sub: e(t('Řady a pamětní mince od mincoven a centrálních bank. Odškrtni, co máš, nebo přidej do Hledám.', 'Coin series and commemoratives from mints and central banks. Tick what you have or add to Wanted.')),
    }) +
    SET_GROUPS.map(([cc, name]) => {
      const sets = r.sets.filter((x) => x.country === cc);
      if (!sets.length) return '';
      // The €2 sets, newest year first; ČNB by nominal.
      if (cc === 'EU') sets.reverse();
      return '<h2 class="c-subhead">' + e(t(...name)) + '</h2><div class="c-sets">' + sets.map(tileOf).join('') + '</div>';
    }).join('')
  );
}

async function missingSet(q) {
  const r = await api('v2/coins/set?sp=' + sp() + '&key=' + encodeURIComponent(q.set) + '&lang=' + state.lang);
  const only = q.only === 'missing';
  const owned = r.coins.filter((c) => c.owned).length;
  const rows = r.coins.filter((c) => !only || !c.owned);
  const euro = r.set.country === 'EU';
  const row = (c) =>
    '<li class="c-miss' + (c.owned ? ' is-owned' : c.wanted ? ' is-wanted' : '') + '">' +
    '<span class="c-miss-year">' + e(String(c.year)) + (c.order ? ' <small>' + e(c.order) + '</small>' : '') + '</span>' +
    '<span class="c-miss-name"><b>' + e(euro ? countryName(c.country) : c.name) + '</b><small>' +
    e([euro ? c.name : '', c.mintage ? t('náklad ', 'mintage ') + f(c.mintage) + (c.proof ? ' + ' + f(c.proof) + ' proof' : '') : '', c.numista ? 'N# ' + c.numista : ''].filter(Boolean).join(' · ')) +
    '</small></span><span class="c-miss-act">' +
    (c.owned
      ? anchor('c-item', { id: c.item }, icon('check', 16) + '<span>' + (c.owned > 1 ? c.owned + '× ' : '') + t('Mám', 'Have') + '</span>', 'btn btn-sm btn-ghost is-on')
      : '<button type="button" class="btn btn-sm btn-primary" data-c-coin-mark="owned" data-ref="' + e(c.ref) + '">' + icon('plus', 16) + '<span>' + t('Mám', 'Have') + '</span></button>' +
        (c.wanted
          ? '<span class="chip">' + icon('heart', 14) + t('Hledám', 'Wanted') + '</span>'
          : '<button type="button" class="btn btn-sm btn-ghost" data-c-coin-mark="wanted" data-ref="' + e(c.ref) + '">' + icon('heart', 16) + '<span>' + t('Hledám', 'Want') + '</span></button>')) +
    '</span></li>';
  return (
    pageHead({
      title: t(...r.set.name),
      sub: e(owned + ' / ' + r.coins.length + ' · ' + t('zdroj ', 'source ') + (r.set.by || (euro ? 'ECB' : 'ČNB'))),
      back: ['c-missing', {}, t('Chybí mi', 'Missing')],
      actions: anchor('c-missing', { set: q.set, ...(only ? {} : { only: 'missing' }) }, icon(only ? 'menu' : 'missing', 18) + '<span>' + (only ? t('Ukázat vše', 'Show all') : t('Jen chybějící', 'Missing only')) + '</span>', 'btn btn-ghost'),
    }) +
    progress(owned, r.coins.length) +
    (rows.length
      ? '<ul class="panel c-miss-list">' + rows.map(row).join('') + '</ul>'
      : empty(t('Máš je všechny', 'You have them all'), '', '', 'check')) +
    '<p class="muted c-source"><small>' + t('Údaje: ', 'Data: ') + '<a href="' + e(r.set.source) + '" target="_blank" rel="noopener">' + e(r.set.data || r.set.by || (euro ? 'ECB' : 'ČNB')) + '</a>. ' + t('N# odkazuje do katalogu Numista.', 'N# refers to the Numista catalogue.') + '</small></p>'
  );
}
document.addEventListener('click', async (ev) => {
  const b = ev.target.closest('[data-c-coin-mark]');
  if (!b || b.disabled) return;
  ev.preventDefault();
  b.disabled = true;
  try {
    const it = await api('v2/coins/mark', { space: sp(), ref: b.dataset.ref, state: b.dataset.cCoinMark, lang: state.lang });
    if (it.id) offerUndo(b.dataset.cCoinMark === 'wanted' ? t('Přidáno do Hledám: ', 'Added to Wanted: ') + it.title : t('Přidáno: ', 'Added: ') + it.title, ctx);
    refresh();
  } catch (err) {
    toast(message(err), { tone: 'error' });
    b.disabled = false;
  }
});

/* ---------------- Value ---------------- */
// The value over time: one point a day stored with the account (server/collections.mjs
// recordPoint), drawn once there are two days; until then a line says when it starts.
function historyChart(v, cur) {
  const h = v.history || [];
  if (h.length > 1)
    return (
      '<section class="panel">' +
      chartBlock({
        id: 'c-value-history',
        currency: cur,
        label: t('Vývoj hodnoty sbírky', 'Collection value over time'),
        series: [{ key: 'value', label: t('Odhad hodnoty', 'Estimated value'), cls: 's1', points: h.map((x) => [x.day, x.amount]) }],
        range: 0,
      }) +
      '</section>'
    );
  if (!v.items || v.unconverted || !state.user?.member) return '';
  return '<p class="fineprint">' + e(t('Graf vývoje se ukáže od druhého dne.', 'The chart appears from the second day.')) + '</p>';
}
export async function valueView(q) {
  const cur = CURRENCIES.includes(q.currency) ? q.currency : 'CZK';
  const v = await api('v2/collection/value?sp=' + sp() + '&currency=' + cur);
  const missing = v.items - v.priced;
  return (
    pageHead({
      title: t('Hodnota', 'Value'),
      actions: '<nav class="segmented">' + CURRENCIES.map((c) => anchor('c-value', { currency: c }, c, c === cur ? 'is-active' : '')).join('') + '</nav>',
    }) +
    '<div class="stats c-stats">' +
    statBox(v.priced ? money(v.amount, cur, 100) : '—', t('Hodnota', 'Value'), ['c-items', { sort: 'value' }]) +
    statBox(f(v.priced) + ' / ' + f(v.items), t('Oceněno', 'Priced'), ['c-items', { unpriced: '1' }]) +
    statBox(v.paid ? money(v.paid, cur, 100) : '—', t('Nákup', 'Paid'), ['c-items', {}]) +
    '</div>' +
    historyChart(v, cur) +
    (missing
      ? '<p class="notice">' + e(t('{0} {1} odhad. Do součtu se nepočítají jako nula, jen chybí.', '{0} {1} no estimate; they are left out, not counted as zero.', [missing, t(plural(missing, ['předmět nemá', 'předměty nemají', 'předmětů nemá'], ['item has', 'items have']), plural(missing, ['', ''], ['item has', 'items have']))])) + ' ' + anchor('c-items', { unpriced: '1' }, t('Doplnit', 'Add estimates')) + '</p>'
      : '') +
    (v.unconverted ? '<p class="notice">' + e(t('Kurz ČNB není čerstvý, část odhadů nejde převést.', 'No fresh ČNB rate; some estimates cannot be converted.')) + '</p>' : '') +
    (v.top.length
      ? '<section class="panel"><div class="panel-head"><h2>' + t('Nejcennější', 'Most valuable') + '</h2></div><div class="list">' +
        v.top.map((x) => anchor('c-item', { id: x.id }, '<span class="row-main"><span class="row-title">' + e(x.title) + (x.qty > 1 ? ' <small class="muted">' + f(x.qty) + '×</small>' : '') + '</span></span><span class="row-end">' + e(money(x.amount, cur)) + '</span>', 'row')).join('') +
        '</div></section>'
      : empty(t('Zatím nic oceněného', 'Nothing priced yet'), t('Odhad hodnoty zadáš ve formuláři předmětu.', 'Add an estimate in the item form.'), '', 'downtrend'))
  );
}

/* ---------------- Albums ---------------- */
export async function albumsView() {
  const d = await collectionData();
  return (
    pageHead({ title: t('Alba', 'Albums'), sub: e(t('Album je místo uvnitř sbírky: zásobník, krabice, šanon.', 'An album is a place inside the collection: a binder, a box, a folder.')) }) +
    '<form class="panel c-inline-form" data-form="c-album"><input class="input" name="name" maxlength="60" required placeholder="' + e(t('Nové album', 'New album')) + '"><button class="btn btn-primary" type="submit">' + icon('plus', 18) + '<span>' + t('Přidat', 'Add') + '</span></button></form>' +
    (d.albums.length
      ? '<section class="panel"><div class="list">' +
        d.albums.map((a) =>
          '<div class="row c-album-row">' + anchor('c-items', { album: a.id }, '<span class="row-main"><span class="row-title">' + e(a.name) + '</span><span class="row-sub">' + e(count(a.items)) + '</span></span>', 'c-album-link') +
          '<span class="row-end"><button type="button" class="icon-btn sm" data-c-action="album-rename" data-id="' + a.id + '" data-name="' + e(a.name) + '" aria-label="' + e(t('Přejmenovat', 'Rename')) + '">' + icon('edit', 16) + '</button>' +
          '<button type="button" class="icon-btn sm" data-c-action="album-remove" data-id="' + a.id + '" aria-label="' + e(t('Smazat album', 'Delete album')) + '">' + icon('trash', 16) + '</button></span></div>').join('') +
        '</div></section>'
      : empty(t('Žádná alba', 'No albums'), t('Předměty můžeš mít i bez alba.', 'Items can live without an album too.'), '', 'folder'))
  );
}

/* ---------------- Collection settings ---------------- */
export async function settingsView() {
  const [d, storage, sc, show] = await Promise.all([
    collectionData(),
    api('v2/collection/storage').catch(() => null),
    api('v2/collection/showcase?sp=' + sp()).catch(() => null),
    import('./showcase.js'),
  ]);
  const s = d.space;
  const noun = s.noun?.cs || ['', '', ''];
  const types = FIELD_TYPES();
  return (
    pageHead({ title: t('Nastavení sbírky', 'Collection settings'), sub: e(s.name) }) +
    '<form class="panel form-grid" data-form="c-space"><input type="hidden" name="id" value="' + s.id + '">' +
    field(t('Název', 'Name'), input('name', 'text', 'value="' + e(s.name) + '" maxlength="40" required')) +
    palettePicker(s.palette) + markPicker(s.mark, s.palette) +
    '<fieldset class="c-noun"><legend>' + t('Jak se jmenuje jeden předmět (1 · 2 · 5)', 'What one item is called (1 · 2 · 5)') + '</legend><div class="c-pair c-triple">' +
    input('noun1', 'text', 'value="' + e(noun[0]) + '" placeholder="předmět" maxlength="30"') + input('noun2', 'text', 'value="' + e(noun[1]) + '" placeholder="předměty" maxlength="30"') + input('noun5', 'text', 'value="' + e(noun[2]) + '" placeholder="předmětů" maxlength="30"') +
    '</div></fieldset><p class="form-error" role="alert"></p><div class="form-actions"><button class="btn btn-primary" type="submit">' + icon('check', 18) + '<span>' + t('Uložit', 'Save') + '</span></button></div></form>' +
    '<section class="panel"><div class="panel-head"><h2>' + t('Pole šablony', 'Template fields') + '</h2></div><p class="fineprint">' +
    e(t('Vlastní pole navíc k názvu, roku, stavu a dalším společným.', 'Your own fields on top of the common ones such as title, year and condition.')) +
    '</p><div class="list">' +
    d.fields.map((x) =>
      '<div class="row"><span class="row-main"><span class="row-title">' + e(x.label) + (x.unit ? ' <small class="muted">' + e(x.unit) + '</small>' : '') + (x.private ? ' <small class="muted">' + icon('lock', 12) + ' ' + t('soukromé', 'private') + '</small>' : '') + '</span><span class="row-sub">' + e(types.find(([k]) => k === x.type)[1] + (x.options ? ': ' + x.options.map((o) => optionText(x, o)).join(', ') : '')) + '</span></span>' +
      '<span class="row-end"><button type="button" class="icon-btn sm" data-c-action="field-edit" data-key="' + e(x.key) + '" aria-label="' + e(t('Upravit pole', 'Edit field')) + '">' + icon('edit', 16) + '</button>' +
      '<button type="button" class="icon-btn sm" data-c-action="field-private" data-key="' + e(x.key) + '" aria-pressed="' + !!x.private + '" aria-label="' + e(x.private ? t('Zrušit soukromé', 'Make not private') : t('Označit jako soukromé', 'Mark as private')) + '">' + icon(x.private ? 'lock' : 'shield', 16) + '</button>' +
      '<button type="button" class="icon-btn sm" data-c-action="field-retire" data-key="' + e(x.key) + '" aria-label="' + e(t('Skrýt pole', 'Hide field')) + '">' + icon('eyeoff', 16) + '</button></span></div>').join('') +
    d.retired.map((x) => '<div class="row is-muted"><span class="row-main"><span class="row-title">' + e(x.label) + '</span><span class="row-sub">' + t('skryté, data zůstávají', 'hidden, data kept') + '</span></span><span class="row-end"><button type="button" class="btn btn-sm btn-ghost" data-c-action="field-restore" data-key="' + e(x.key) + '">' + t('Vrátit', 'Restore') + '</button></span></div>').join('') +
    '</div><form class="form-grid c-field-form" data-form="c-field">' +
    '<div class="c-pair">' + field(t('Nové pole', 'New field'), input('label', 'text', 'maxlength="40" required placeholder="' + e(t('Např. Výrobce', 'e.g. Maker')) + '"')) + field(t('Typ', 'Type'), select('type', types, 'text', '', t('Typ', 'Type'), 'data-c-type')) + '</div>' +
    '<div class="c-pair">' + field(t('Jednotka', 'Unit'), input('unit', 'text', 'maxlength="12" placeholder="mm, g, cm…"'), t('U rozměrů mm, cm, m nebo in', 'For dimensions mm, cm, m or in')) + field(t('Možnosti (u výběru)', 'Options (choice)'), input('options', 'text', 'placeholder="' + e(t('oddělené čárkou', 'comma separated')) + '"')) + '</div>' +
    '<label class="c-check"><input type="checkbox" name="private" value="1"> ' + t('Soukromé: v detailu skryté, v CSV k předání chybí', 'Private: hidden in the detail, left out of the CSV to share') + '</label>' +
    '<p class="form-error" role="alert"></p><div class="form-actions"><button class="btn btn-ghost" type="submit">' + icon('plus', 18) + '<span>' + t('Přidat pole', 'Add field') + '</span></button></div></form></section>' +
    (sc && state.user?.member ? show.showcaseSettings(s, sc) : '') +
    '<section class="panel"><div class="panel-head"><h2>' + t('Export a správa', 'Export and management') + '</h2></div><div class="form-actions">' +
    '<a class="btn btn-ghost" href="/api/v2/collection/export?sp=' + s.id + '" download>' + icon('download', 18) + '<span>' + t('Export CSV', 'Export CSV') + '</span></a>' +
    '<a class="btn btn-ghost" href="/api/v2/collection/export?sp=' + s.id + '&private=0" download>' + icon('download', 18) + '<span>' + t('CSV k předání', 'CSV to share') + '</span></a>' +
    '<a class="btn btn-ghost" href="/api/v2/collection/export-zip?sp=' + s.id + '" download>' + icon('download', 18) + '<span>' + t('Osobní ZIP s fotkami', 'Personal ZIP with photos') + '</span></a>' +
    '<a class="btn btn-ghost" href="/api/v2/collection/export-zip?sp=' + s.id + '&private=0" download>' + icon('download', 18) + '<span>' + t('ZIP k předání bez dokumentů', 'ZIP to share without documents') + '</span></a>' +
    '<button type="button" class="btn btn-ghost" data-c-action="space-hide">' + icon('eyeoff', 18) + '<span>' + t('Skrýt sbírku', 'Hide collection') + '</span></button>' +
    '<button type="button" class="btn btn-ghost c-danger" data-c-action="space-delete" data-name="' + e(s.name) + '">' + icon('trash', 18) + '<span>' + t('Smazat sbírku', 'Delete collection') + '</span></button>' +
    '</div><p class="fineprint">' + e(t('Skrytá sbírka zmizí z přepínače, data zůstanou. Smazání je odstraní, předtím si stáhni export.', 'A hidden collection leaves the switcher and keeps its data. Deleting removes it, so download the export first.')) + '</p>' +
    '<p class="fineprint">' + e(t('CSV k předání je bez nákupů, umístění, poznámek a soukromých polí.', 'The CSV to share leaves out purchases, location, notes and private fields.')) + '</p>' +
    (storage ? storagePanel(storage) : '') +
    '</section>'
  );
}
function palettePicker(value) {
  return (
    '<fieldset class="c-swatches"><legend>' + t('Barva', 'Colour') + '</legend>' +
    (CUSTOM_PALETTES.includes(value) || !PALETTES[value] ? CUSTOM_PALETTES : [value, ...CUSTOM_PALETTES]).map((k) => {
      const p = PALETTES[k];
      return '<label class="c-swatch" style="--sw:linear-gradient(135deg,' + p.grad[0] + ',' + p.grad[2] + ')"><input type="radio" name="palette" value="' + k + '"' + (k === value ? ' checked' : '') + '><span></span><small>' + e(t(...p.name)) + '</small></label>';
    }).join('') +
    '</fieldset>'
  );
}
function markPicker(value, palette) {
  return (
    '<fieldset class="c-marks"><legend>' + t('Značka', 'Mark') + '</legend>' +
    MARKS.map((m) => '<label class="c-mark-pick"><input type="radio" name="mark" value="' + m + '"' + (m === value ? ' checked' : '') + '><span class="space-mark" data-palette="' + e(palette) + '" style="--mark:40px">' + icon(m, 22) + '</span></label>').join('') +
    '</fieldset>'
  );
}

/* ---------------- Co sbíráš? (server/interests.mjs) ---------------- */
/**
 * The interests picker: after the first sign-in (?welcome=1) and from the switcher ("Spravovat
 * zájmy"). Card games, coins and every preset are tiles to tick; a name of their own makes a blank
 * collection. Unticking only hides: the data stays and comes back when ticked again.
 */
export async function interestsView(q) {
  const [r, mine] = await Promise.all([api('v2/collections?lang=' + state.lang), api('v2/collections/interests')]);
  const welcome = !!q.welcome;
  // The landing page (public/assets/landing/landing.js) hands over what was ticked there.
  const picked = new Set([...mine.picked, ...(welcome && !mine.done ? String(q.pick || '').split(',').filter(Boolean) : [])]);
  const tile = (key, mark, title, sub) =>
    '<label class="c-kind c-pick" data-pick-text="' + e((title + ' ' + sub).toLowerCase()) + '">' +
    '<input type="checkbox" name="picked" value="' + e(key) + '"' + (picked.has(key) ? ' checked' : '') + '>' +
    mark + '<span class="c-kind-text"><b>' + e(title) + '</b><small>' + e(sub) + '</small></span>' +
    '<span class="c-pick-box" aria-hidden="true">' + icon('check', 16) + '</span></label>';
  const own = (x) => '<span class="space-mark" data-palette="' + e(x.palette) + '" style="--mark:44px">' + icon(x.mark, 24) + '</span>';
  const gameTile = (s) => tile(s.key, spaceMark(s, 44), spaceName(s), t('Katalog, ceny, skener a Market', 'Catalogue, prices, scanner and Market'));
  // A newcomer sees Pokémon and Magic (Lubos, 2026-12-22); everything else is one tap away under them.
  const popular = new Set(welcome ? ['pokemon', 'mtg'] : []);
  const games = builtinSpaces().filter((s) => !popular.has(s.key)).map(gameTile);
  const highlights = builtinSpaces().filter((s) => popular.has(s.key)).map(gameTile).join('');
  const more = q.more || [...picked].some((k) => !popular.has(k));
  const coins = r.presets.find((x) => x.kind === 'coins');
  const groups = PRESET_GROUPS.map(([g, title]) => {
    const list = r.presets.filter((x) => x.kind === 'custom' && x.key !== 'blank' && !popular.has(x.key) && (x.group || 'other') === g);
    return list.length
      ? '<h2 class="c-subhead">' + e(t(...title)) + '</h2><div class="c-kinds">' +
          list.map((x) => tile(x.key, own(x), t(...x.name), x.fields.length ? x.fields.slice(0, 4).map(tr).join(' · ') : '')).join('') + '</div>'
      : '';
  }).join('');
  return (
    (welcome ? '<div class="c-welcome-head"><strong>' + markSvg(homeSpec(), 34) + 'Rarityfolio</strong>' +
      action('language', icon('globe', 16) + e(langName(state.lang)), 'btn btn-sm btn-ghost') +
      (!state.user.member ? anchor('login', {}, t('Přihlásit se', 'Sign in'), 'btn btn-sm btn-secondary') : '') + '</div>' : '') +
    pageHead({
      title: t('Co sbíráš?', 'What do you collect?'),
      sub: welcome ? e(t('Vyber si jednu nebo víc sbírek. Kdykoli můžeš přidat další.', 'Choose one or more collections. You can always add more.')) : e(t('Zaškrtni všechno, co tě zajímá. Výběr kdykoli změníš, skrytá sbírka si nechá svá data.', 'Tick everything you are into. You can change it any time; a hidden collection keeps its data.')),
    }) +
    '<form class="c-interests" data-form="c-interests">' +
    (welcome ? '<input type="hidden" name="welcome" value="1">' +
      (!state.user.member ? '<p class="c-guest-hint">' + icon('info', 16) + '<span>' +
        t('Začni zdarma bez účtu. Pro přístup z jiného zařízení si pak tady založ účet.', 'Start free as a guest. Register here later to keep your collections on other devices.') + '</span></p>' : '') : '') +
    (welcome ? '<div class="c-kinds c-popular">' + highlights + '</div><details class="c-more"' + (more ? ' open' : '') + '><summary>' + icon('plus', 18) + '<span>' + t('Další hry, mince a cokoli jiného', 'More games, coins and anything else') + '</span></summary>' : '') +
    '<input class="input c-pick-search" type="search" data-pick-search placeholder="' + e(t('Hledat, např. LEGO nebo mince', 'Search, e.g. LEGO or coins')) + '" aria-label="' + e(t('Hledat zájem', 'Search interests')) + '">' +
    '<h2 class="c-subhead">' + (welcome ? t('Další hry a mince', 'More games and coins') : t('Karetní hry a mince', 'Card games and coins')) + '</h2><div class="c-kinds">' +
    games.join('') +
    (coins ? tile('coins', own(coins), t('Mince', 'Coins'), t('Světový katalog mincí, rozpoznání z fotky', 'World coin catalogue, photo recognition')) : '') +
    '</div>' + groups +
    '<h2 class="c-subhead">' + t('Něco jiného', 'Something else') + '</h2>' +
    field(t('Vlastní sbírka', 'A collection of your own'), input('custom', 'text', 'maxlength="40" placeholder="' + e(t('Např. Hrnky po babičce', 'e.g. Grandma’s mugs')) + '"'), t('Založí prázdnou sbírku, pole si přidáš sám.', 'Makes an empty collection; you add the fields.')) +
    (welcome ? '</details>' : '') +
    '<p class="form-error" role="alert"></p>' +
    '<div class="form-actions c-pick-actions"><button class="btn btn-primary" type="submit">' + icon('check', 18) + '<span>' + (welcome ? t('Pokračovat', 'Continue') : t('Uložit zájmy', 'Save interests')) + '</span></button>' +
    '<span class="muted" data-pick-count aria-live="polite">' + (picked.size ? f(picked.size) : '') + '</span>' +
    (welcome ? (!state.user.member
      ? action('guest', t('Jen prohlížet', 'Just browse'), 'btn btn-ghost btn-sm')
      : anchor('dashboard', {}, t('Přeskočit', 'Skip'), 'btn btn-ghost btn-sm')) : '') + '</div></form>'
  );
}
function pickCount(form) {
  const n = form.querySelectorAll('input[name=picked]:checked').length;
  const out = form.querySelector('[data-pick-count]');
  if (out) out.textContent = n ? t('Vybráno: ', 'Picked: ') + n : '';
}
document.addEventListener('input', (ev) => {
  const box = ev.target.closest?.('[data-pick-search]');
  if (!box) return;
  const q = box.value.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const form = box.form;
  for (const el of form.querySelectorAll('.c-pick')) el.hidden = !!q && !el.dataset.pickText.normalize('NFD').replace(/[\u0300-\u036f]/g, '').includes(q);
  const top = form.querySelector('.c-popular');
  if (top) top.hidden = ![...top.children].some((x) => !x.hidden);
  for (const h of form.querySelectorAll('.c-subhead')) {
    const grid = h.nextElementSibling;
    if (grid?.classList.contains('c-kinds')) h.hidden = grid.hidden = ![...grid.children].some((x) => !x.hidden);
  }
});
document.addEventListener('change', (ev) => {
  if (ev.target.matches?.('.c-pick input[name=picked]')) pickCount(ev.target.form);
});

/* ---------------- New collection ---------------- */
export async function newView(q) {
  const r = await api('v2/collections?lang=' + state.lang);
  const presets = r.presets;
  const p = presets.find((x) => x.key === q.preset);
  if (!p)
    return (
      pageHead({ title: t('Nová sbírka', 'New collection'), sub: e(t('Vyber, co sbíráš. Všechno půjde později změnit.', 'Pick what you collect. Everything can be changed later.')) }) +
      '<div class="c-kinds">' +
      (presets.find((x) => x.kind === 'coins')
        ? kindTile('coins', 'coin', t('Mince', 'Coins'), t('140 000 typů z 240 zemí, rozpoznání z fotky', '140,000 types from 240 countries, photo recognition'), 'gold')
        : kindTile(null, 'award', t('Mince', 'Coins'), t('Připravujeme.', 'Coming soon.'), 'gold')) +
      kindTile(null, 'image', t('Známky', 'Stamps'), t('Připravujeme.', 'Coming soon.'), 'post') +
      '</div>' +
      PRESET_GROUPS.map(([g, title]) => {
        const list = presets.filter((x) => x.kind === 'custom' && (x.group || 'other') === g);
        return list.length
          ? '<h2 class="c-subhead">' + e(t(...title)) + '</h2><div class="c-kinds">' +
              list.map((x) => kindTile(x.key, x.mark, t(...x.name), x.fields.length ? x.fields.map(tr).join(' · ') : t('Jen společná pole, vlastní přidáš.', 'Common fields only; add your own.'), x.palette)).join('') +
              '</div>'
          : '';
      }).join('') +
      '<p class="fineprint">' + e(t('Každou sbírku si upravíš: pole přidáš, přejmenuješ nebo skryješ v Nastavení sbírky.', 'Every collection can be adjusted: add, rename or hide fields in the collection settings.')) + '</p>'
    );
  return (
    pageHead({ title: t('Nová sbírka', 'New collection') + ' · ' + t(...p.name), back: ['c-new', {}, t('Zpět na výběr', 'Back to the choice')] }) +
    '<form class="panel form-grid" data-form="c-new"><input type="hidden" name="preset" value="' + e(p.key) + '">' +
    field(t('Název', 'Name'), input('name', 'text', 'value="' + e(t(...p.name)) + '" maxlength="40" required autofocus')) +
    palettePicker(p.palette) + markPicker(p.mark, p.palette) +
    '<p class="form-error" role="alert"></p><div class="form-actions"><button class="btn btn-primary" type="submit">' + icon('check', 18) + '<span>' + t('Založit sbírku', 'Create collection') + '</span></button></div></form>'
  );
}
function kindTile(preset, mark, title, sub, palette) {
  const inner = '<span class="space-mark" data-palette="' + e(palette) + '" style="--mark:44px">' + icon(mark, 24) + '</span><span class="c-kind-text"><b>' + e(title) + '</b><small>' + e(sub) + '</small></span>';
  return preset ? anchor('c-new', { preset }, inner, 'c-kind') : '<span class="c-kind is-soon" aria-disabled="true">' + inner + '</span>';
}

/* ---------------- Forms and actions ---------------- */
const newOp = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 12));
async function save(form) {
  const k = form.dataset.form;
  const b = Object.fromEntries(new FormData(form));
  if (k === 'c-filter') {
    // The search box of the filter bar: the chips keep their choices in the address.
    const q = route().q;
    return go(form.dataset.route, { ...clean(q), view: q.view, q: b.q || undefined, page: undefined });
  }
  if (k === 'c-item') {
    const next = form.querySelector('button[name=next]:focus')?.value || form._next || 'detail';
    delete b.next;
    const picked = [...form.querySelectorAll('[data-c-photo]')].filter((x) => x.files?.length);
    for (const [key, v] of Object.entries(b)) if (v instanceof File) delete b[key];
    // No name: fine with photos (the item waits as "K doplnění"), and for an item that already
    // waits. Otherwise say what is missing instead of sending it to the server.
    if (!String(b.title || '').trim()) {
      if (!b.id && picked.length) b.untitled = '1';
      else if (!form.dataset.todo) {
        // The field itself says what is missing; the words are by the Save button.
        form.elements.title?.setAttribute('aria-invalid', 'true');
        form.elements.title?.focus();
        throw new Error(b.id ? 'title_required' : 'title_or_photo');
      }
    }
    if (!b.id) {
      b.space = sp();
      // One operation key per new item: saving again after a failed photo upload returns the
      // same item, and only the photos not yet sent go up (server/collections.mjs saveItem).
      b.op = form._op ||= newOp();
    }
    // What a tool filled in and nobody confirmed or rewrote stays "navrženo" (suggest()).
    b.suggested = JSON.stringify(suggestedIn(form));
    if (form._picture) b.picture = JSON.stringify(form._picture);
    // Empty number fields mean "not filled"; the server keeps types strict.
    const it = await api('v2/items', b);
    // Undo in the toast reverts this save, not the last photo upload after it (audit D09).
    const saved = state.lastChange;
    if (picked.length) {
      const out = form.querySelector('[data-form-error]') || form.querySelector('.form-error');
      const { uploadAll } = await import('./collections-photos.js');
      form._sent ||= new WeakSet();
      // Obverse before reverse, so the obverse is the cover.
      const say = () => out && (out.textContent = t('Nahrávám fotky…', 'Uploading photos…'));
      for (const x of picked) {
        if (!form._roles) await uploadAll(it.id, x.files, say, x.dataset.role || 'front', form._sent);
        else for (const file of x.files) await uploadAll(it.id, [file], say, form._roles.get(file.name) || x.dataset.role || 'front', form._sent);
      }
      if (out) out.textContent = '';
    }
    // The walk around the item that Auto saw, if the collector ticked it in the draft.
    if (form._spin && form.querySelector('[data-c-spin-use]')?.checked) {
      const out = form.querySelector('[data-form-error]') || form.querySelector('.form-error');
      if (out) out.textContent = t('Nahrávám otáčení…', 'Uploading the spin…');
      try {
        const { saveSpinFrames } = await import('./item-capture-wizard.js');
        await saveSpinFrames(it.id, form._spin);
      } catch (err) {
        // The item and its photos are saved; the spin can be recorded again from the item.
        toast(message(err));
      }
      if (out) out.textContent = '';
    }
    // And the short video of that walk.
    if (form._clip && form.querySelector('[data-c-clip-use]')?.checked) {
      const out = form.querySelector('[data-form-error]') || form.querySelector('.form-error');
      try {
        const { saveClip } = await import('./item-capture-wizard.js');
        await saveClip(it.id, form._clip.file, form._clip.poster, (p, parts) => out && (out.textContent = t('Nahrávám video ({0} %)…', 'Uploading video ({0}%)…', [Math.round((p / parts) * 100)])));
      } catch (err) {
        // The item is saved; a video can be recorded again from the item.
        toast(message(err));
      }
      if (out) out.textContent = '';
    }
    form._op = form._sent = form._picture = form._roles = form._spin = form._clip = null;
    state.lastChange = saved;
    offerUndo(b.id ? t('Uloženo', 'Saved') : it.todo ? t('Přidáno, název doplníš později', 'Added, name it later') : t('Přidáno: ', 'Added: ') + it.title, ctx);
    // From the camera: the next one starts there too, in the way that was used last.
    if (next === 'again' && form._fromCapture) return go('c-add');
    if (next === 'again') {
      form.reset();
      confirmSuggested(form);
      for (const x of form.querySelectorAll('[data-c-photo]')) showPicked(x);
      form.querySelector('[name=title]')?.focus();
      return;
    }
    if (form.dataset.run) {
      // The next one that waits and was not shown yet; when none is left, back to the list.
      const more = await api('v2/items?' + new URLSearchParams({ sp: sp(), state: 'owned', todo: 1 })).catch(() => ({ items: [] }));
      const following = more.items.find((x) => !runSeen.has(x.id));
      if (following) return go('c-edit', { id: following.id, run: 1 });
      return go('c-items', more.items.length ? { todo: 1 } : {});
    }
    return go('c-item', { id: it.id });
  }
  if (k === 'c-album') {
    await api('v2/collection/album', { space: sp(), name: b.name });
    offerUndo(t('Album přidáno', 'Album added'), ctx);
    return refresh();
  }
  if (k === 'c-field') {
    await api('v2/collection/field', { space: sp(), ...b });
    offerUndo(t('Pole přidáno', 'Field added'), ctx);
    return refresh();
  }
  if (k === 'c-showcase') {
    const fields = [...form.querySelectorAll('input[name=fields]:checked')].map((x) => x.value);
    const r = await api('v2/collection/showcase', { sp: b.sp, intro: b.intro, fields, show_value: !!b.show_value, show_photos: !!b.show_photos, scope: b.scope || 'picked' });
    toast(t('Výloha uložena', 'Showcase saved'));
    await refresh();
    if (r.path) document.getElementById('c-showcase')?.scrollIntoView({ block: 'start' });
    return;
  }
  if (k === 'c-field-edit') {
    await api('v2/collection/field', { space: sp(), ...b });
    document.querySelector('#dialog')?.close();
    return refresh();
  }
  if (k === 'c-space') {
    const noun = b.noun1 ? JSON.stringify({ cs: [b.noun1, b.noun2 || b.noun1, b.noun5 || b.noun2 || b.noun1], en: null }) : '';
    await api('v2/collections', { id: b.id, name: b.name, palette: b.palette, mark: b.mark, noun });
    await loadSpaces();
    offerUndo(t('Sbírka uložena', 'Collection saved'), ctx);
    return refresh();
  }
  if (k === 'c-interests') {
    const picked = [...form.querySelectorAll('input[name=picked]:checked')].map((x) => x.value);
    if (!picked.length && !b.custom?.trim()) {
      form.querySelector('[data-pick-count]').textContent = t('Vyber zájem', 'Pick an interest');
      throw new Error('pick_one');
    }
    const res = await api('v2/collections/interests', { picked, custom: b.custom || '', lang: state.lang });
    await loadSpaces();
    toast(b.welcome ? t('Hotovo, můžeme začít', 'Done, let’s start') : t('Zájmy uloženy', 'Interests saved'));
    if (!state.user.member) localStore('poke-guest', '1');
    const target = href('dashboard', { sp: !res.first || res.first === 'pokemon' ? '' : res.first });
    if (b.welcome) location.replace(target);
    else location.hash = target;
    return;
  }
  if (k === 'c-new') {
    // The server takes the kind from the preset (coins); the other presets are custom collections.
    const s = await api('v2/collections', { name: b.name, preset: b.preset, palette: b.palette, mark: b.mark, kind: 'custom', lang: state.lang });
    await loadSpaces();
    toast(t('Sbírka založena', 'Collection created'));
    location.hash = '#dashboard?sp=' + s.id;
  }
}
document.addEventListener(
  'submit',
  async (ev) => {
    const form = ev.target;
    if (!form.dataset?.form?.startsWith('c-')) return;
    ev.preventDefault();
    ev.stopImmediatePropagation();
    if (ev.submitter?.name === 'next') form._next = ev.submitter.value;
    const out = form.querySelector('.form-error');
    if (out) out.textContent = '';
    const btn = ev.submitter;
    if (btn) btn.disabled = true;
    try {
      await save(form);
    } catch (err) {
      if (out) out.textContent = message(err);
      else toast(message(err), { tone: 'error' });
    } finally {
      if (btn) btn.disabled = false;
    }
  },
  true,
);
document.addEventListener('change', (ev) => {
  const el = ev.target;
  if (el.matches?.('[data-c-photo]')) {
    ev.stopImmediatePropagation();
    const n = el.files.length;
    // In the new-item form the photos wait for Save; on the detail they upload at once.
    if (!el.dataset.cPhoto) {
      showPicked(el);
      // LEGO: the first photo of a set that has no name yet is read for the number on its box.
      const box = legoCode() && n && !el.form?.elements.title?.value.trim() ? el.form.querySelector('[data-c-label]') : null;
      if (box) readLabelInto(box, el.files[0]).catch(() => (box.querySelector('.c-label-out').innerHTML = ''));
      return;
    }
    return uploadHere(el);
  }
  if (el.name === 'palette' && el.closest('[data-form=c-new],[data-form=c-space]'))
    for (const m of el.form.querySelectorAll('.c-marks .space-mark')) m.dataset.palette = el.value;
});
document.addEventListener('click', async (ev) => {
  const view = ev.target.closest('[data-c-view]');
  if (view) {
    try {
      localStorage.setItem(VIEW_KEY, view.dataset.cView);
    } catch {
      /* private mode: the choice lasts for this link only */
    }
    return;
  }
  const b = ev.target.closest('[data-c-action]');
  if (!b) return;
  ev.preventDefault();
  if (b.disabled) return;
  b.disabled = true;
  try {
    await act(b.dataset.cAction, b);
  } catch (err) {
    toast(message(err), { tone: 'error' });
  } finally {
    b.disabled = false;
  }
});
/** Photos picked in the new-item form, shown at once: a coin side fills its circle, others line up. */
function showPicked(el) {
  const form = el.closest('form');
  for (const u of el._urls || []) URL.revokeObjectURL(u);
  el._urls = [...el.files].filter((x) => x.type.startsWith('image/')).map((x) => URL.createObjectURL(x));
  if (el.dataset.role) {
    const slot = el.closest('.c-side-coin');
    slot.querySelector('img')?.remove();
    slot.classList.toggle('has-photo', !!el._urls.length);
    slot.classList.toggle('is-empty', !el._urls.length);
    if (el._urls.length) slot.insertAdjacentHTML('afterbegin', '<img src="' + el._urls[0] + '" alt="">');
    const go = form?.querySelector('[data-c-coin-scan-go]');
    if (go) go.disabled = !slotFiles(form).length;
    return;
  }
  const out = form?.querySelector('.c-picked');
  if (out) out.innerHTML = el._urls.map((u) => '<img src="' + u + '" alt="">').join('');
}
async function uploadHere(el) {
  const out = el.closest('.c-detail-art')?.querySelector('.c-upload');
  const { uploadAll } = await import('./collections-photos.js');
  try {
    await uploadAll(el.dataset.cPhoto, el.files, (i, n) => out && (out.textContent = t('Nahrávám fotku ', 'Uploading photo ') + (i + 1) + ' / ' + n), el.dataset.role || 'front');
    offerUndo(t('Fotka přidána', 'Photo added'), ctx);
    refresh();
  } catch (err) {
    if (out) out.textContent = '';
    toast(message(err), { tone: 'error' });
  }
}
async function act(a, b) {
  const id = b.dataset.id;
  if (a === 'pick') return pickFilter(b);
  if (a === 'confirm') {
    // The suggested values are the collector's own from now on (an empty list, server marksOf).
    await api('v2/items', { id, suggested: '[]' });
    offerUndo(t('Potvrzeno', 'Confirmed'), ctx);
    return refresh();
  }
  if (a === 'got') {
    await api('v2/items', { id, state: 'owned' });
    offerUndo(t('Přesunuto do sbírky', 'Moved into the collection'), ctx);
    return refresh();
  }
  if (a === 'showcase-pick') {
    const on = b.dataset.on === '1';
    await api('v2/collection/showcase/item', { id, on });
    toast(on ? t('Přidáno do výlohy', 'Added to the showcase') : t('Odebráno z výlohy', 'Removed from the showcase'));
    return refresh();
  }
  if (a === 'remove') {
    const r = await api('v2/items/remove', { id });
    offerUndo(t('Smazáno', 'Deleted'), ctx);
    return go('c-items', {}, r);
  }
  if (a === 'split') {
    const r = await api('v2/items/split', { id, qty: 1 });
    offerUndo(t('Jeden kus oddělen do samostatného záznamu', 'One piece split into its own record'), ctx);
    return go('c-item', { id: r.item.id });
  }
  if (a === 'photo-first' || a === 'photo-remove') {
    await api('v2/items/photo-edit', a === 'photo-first' ? { id, first: true } : { id, remove: true });
    offerUndo(a === 'photo-first' ? t('Titulní fotka změněna', 'Cover changed') : t('Fotka smazána', 'Photo deleted'), ctx);
    return refresh();
  }
  if (a === 'album-rename') {
    const name = prompt(t('Nový název alba', 'New album name'), b.dataset.name);
    if (!name || name === b.dataset.name) return;
    await api('v2/collection/album', { space: sp(), id, name });
    offerUndo(t('Album přejmenováno', 'Album renamed'), ctx);
    return refresh();
  }
  if (a === 'album-remove') {
    if (!confirm(t('Smazat album? Předměty zůstanou, jen bez alba.', 'Delete the album? Its items stay, without an album.'))) return;
    await api('v2/collection/album-remove', { space: sp(), id });
    offerUndo(t('Album smazáno', 'Album deleted'), ctx);
    return refresh();
  }
  if (a === 'field-retire' || a === 'field-restore') {
    await api('v2/collection/field-retire', { space: sp(), key: b.dataset.key, restore: a === 'field-restore' });
    offerUndo(a === 'field-retire' ? t('Pole skryto, data zůstávají', 'Field hidden, data kept') : t('Pole vráceno', 'Field restored'), ctx);
    return refresh();
  }
  if (a === 'field-edit') {
    const d = await api('v2/collection?sp=' + sp());
    const x = d.fields.find((y) => y.key === b.dataset.key);
    const label_ = prompt(t('Popisek pole', 'Field label'), x.label);
    if (!label_ || label_ === x.label) return;
    await api('v2/collection/field', { space: sp(), key: x.key, label: label_, type: x.type, unit: x.unit || '', options: x.options || '' });
    offerUndo(t('Pole přejmenováno', 'Field renamed'), ctx);
    return refresh();
  }
  if (a === 'field-private') {
    const d = await api('v2/collection?sp=' + sp());
    const x = d.fields.find((y) => y.key === b.dataset.key);
    await api('v2/collection/field', { space: sp(), key: x.key, label: x.label, type: x.type, unit: x.unit || '', options: x.options || '', private: !x.private });
    offerUndo(x.private ? t('Pole už není soukromé', 'Field is no longer private') : t('Pole je soukromé', 'Field is private'), ctx);
    return refresh();
  }
  if (a === 'showcase-copy') {
    const { shareLink } = await import('./showcase.js');
    return shareLink(b.dataset.link, spaceName());
  }
  if (a === 'showcase-revoke') {
    if (!confirm(t('Zrušit odkaz? Kdo ho má, výlohu už neuvidí. Nový odkaz bude jiný.', 'Revoke the link? Anyone who has it will no longer see the showcase. A new link will be different.'))) return;
    await api('v2/collection/showcase/revoke', { sp: sp() });
    toast(t('Odkaz zrušen', 'Link revoked'));
    return refresh();
  }
  if (a === 'space-hide') {
    await api('v2/collections/remove', { id: sp(), mode: 'hide' });
    await loadSpaces();
    offerUndo(t('Sbírka skryta. Data zůstala.', 'Collection hidden. The data stays.'), { refresh: async () => (await loadSpaces(), refresh()) });
    location.hash = '#dashboard';
    return;
  }
  if (a === 'space-delete') {
    const typed = prompt(t('Smazání je trvalé. Pro potvrzení napiš název sbírky:', 'Deleting is permanent. Type the collection name to confirm:') + ' ' + b.dataset.name);
    if (typed == null) return;
    await api('v2/collections/remove', { id: sp(), confirm: typed });
    await loadSpaces();
    offerUndo(t('Sbírka smazána', 'Collection deleted'), { refresh: async () => (await loadSpaces(), refresh()) });
    location.hash = '#dashboard';
  }
}

export const wantedView = (q) => itemsView(q, true);
