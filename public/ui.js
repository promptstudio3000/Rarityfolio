// Rarityfolio UI kit. Every view builds its HTML from these helpers so sizes,
// spacing and states stay identical across screens (see design/DESIGN-SYSTEM.md).
import { summaryPrice } from './price-view.js';

export function localStore(key, value) {
  try {
    if (value === undefined) return localStorage.getItem(key);
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    return null;
  }
  return null;
}

/* ---------- Languages ---------- */
// English is the app's own language. Czech is written next to it in every t('cs', 'en') call; the
// other languages are dictionaries in public/i18n/<code>.json keyed by the English text (built by
// scripts/i18n-extract.mjs). A text missing from a dictionary shows in English.
export const LANGS = [
  ['en', 'English'],
  ['cs', 'Čeština'],
  ['de', 'Deutsch'],
  ['es', 'Español'],
  ['fr', 'Français'],
  ['it', 'Italiano'],
  ['pl', 'Polski'],
  ['ja', '日本語'],
];
export const langName = (code) => LANGS.find(([c]) => c === code)?.[1] || code;
const known = (code) => LANGS.some(([c]) => c === code);
/** The first device language the app speaks (Slovak reads Czech), otherwise English. */
export function systemLang() {
  const list = (typeof navigator !== 'undefined' && (navigator.languages?.length ? navigator.languages : [navigator.language])) || [];
  for (const l of list) {
    const code = String(l || '').toLowerCase().split('-')[0];
    if (code === 'sk') return 'cs';
    if (known(code)) return code;
  }
  return 'en';
}
const savedLang = () => {
  const l = localStore('pokelandia-lang');
  return known(l) ? l : null;
};

export const state = {
  user: null,
  opts: { sets: [], albums: [], variants: [], rarities: [], distributions: [] },
  // The language this device picked (Settings, the menu or the sign-in page), else the system's
  // when the app speaks it, else English.
  lang: savedLang() || systemLang(),
  art: {},
  featured: null,
};

let dict = null;
let dictLang = '';
/** Loads the dictionary of the language (nothing to load for English and Czech). */
export async function loadLang(lang = state.lang) {
  if (lang === 'en' || lang === 'cs' || !known(lang)) return void ((dict = null), (dictLang = ''));
  if (dictLang === lang) return;
  try {
    const r = await fetch(new URL('./i18n/' + lang + '.json', import.meta.url));
    dict = r.ok ? await r.json() : null;
  } catch {
    dict = null;
  }
  dictLang = dict ? lang : '';
}
/** Switches the interface language: state, this device's choice, dictionary and <html lang>. */
export async function setLang(lang) {
  state.lang = known(lang) ? lang : 'en';
  localStore('pokelandia-lang', state.lang);
  await loadLang(state.lang);
  if (typeof document !== 'undefined') document.documentElement.lang = state.lang;
}
/** The English text in the dictionary's language, or the English text itself. */
export const tr = (en) => (dict && dictLang === state.lang && typeof en === 'string' && dict[en]) || en;
export const t = (cs, en, values) => {
  const pattern = state.lang === 'cs' ? cs : state.lang === 'en' ? en : tr(en);
  return values ? pattern.replace(/\{(\d+)\}/g, (_, i) =>
    typeof values[i] === 'number' ? f(values[i]) : String(values[i] ?? '')) : pattern;
};
/** A goal's name: the server names an unnamed goal "<set> · všechny karty" (or English); the part after the dot follows the viewer's language. */
const GOAL_MODES = [['základní set', 'base set'], ['všechny karty', 'all cards'], ['master set', 'master set'], ['vlastní výběr', 'custom selection']];
export function goalName(name = '') {
  const at = String(name).lastIndexOf(' · ');
  if (at < 0) return name;
  const mode = GOAL_MODES.find((m) => m.includes(name.slice(at + 3)));
  return mode ? name.slice(0, at) + ' · ' + t(...mode) : name;
}
/** A country's name in the language: the app's own Czech and English names, the browser's for the rest. */
export function countryLabel(code, own = '') {
  if (state.lang === 'cs' || state.lang === 'en' || !/^[A-Z]{2}$/.test(code || '')) return own || code || '';
  try {
    return new Intl.DisplayNames([state.lang], { type: 'region' }).of(code) || own || code;
  } catch {
    return own || code;
  }
}
/** The decimal separator of the language. */
export const decSep = () => (1.5).toLocaleString(state.lang).replace(/\d/g, '')[0] || '.';
/** Czech or not: the server and a few data tables know only Czech and English. */
export const csOrEn = () => (state.lang === 'cs' ? 'cs' : 'en');
/** A decimal number written with the language's separator. */
export const decimal = (v, digits) =>
  v == null || !Number.isFinite(Number(v))
    ? ''
    : new Intl.NumberFormat(state.lang, digits == null ? { maximumFractionDigits: 20 } : { minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false }).format(Number(v));
export const e = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
export const f = (n) => new Intl.NumberFormat(state.lang).format(n || 0);
/** Czech-aware plural: plural(5, ['karta', 'karty', 'karet'], ['card', 'cards']). */
export function plural(n, cs, en) {
  if (state.lang === 'cs') return n === 1 ? cs[0] : n >= 2 && n <= 4 ? cs[1] : cs[2];
  if (state.lang === 'en') return n === 1 ? en[0] : en[1];
  // Other languages: their dictionary gives the plural form (and Polish its "few" form under "en|few").
  const rule = new Intl.PluralRules(state.lang).select(n);
  if (rule === 'one') return tr(en[0]);
  if (rule === 'few' && dict?.[en[1] + '|few']) return dict[en[1] + '|few'];
  return tr(en[1]);
}
/** A plural noun as a heading ("Monety" for "coins"): other languages keep it under "<plural>|title". */
export const nounHeading = (en) => (state.lang !== 'cs' && state.lang !== 'en' && dict?.[en + '|title']) || null;
export const cardsWord = (n) => plural(n, ['karta', 'karty', 'karet'], ['card', 'cards']);
export const pct = (part, total, digits = 0) =>
  new Intl.NumberFormat(state.lang, { maximumFractionDigits: digits }).format(
    total ? (100 * part) / total : 0,
  ) + ' %';
/** Currency amount; whole units once the amount reaches `wholeFrom` (large totals read better). */
export function money(n, c, wholeFrom = Infinity) {
  try {
    // Currencies worth about a crown or less (CZK, JPY, HUF…) read better without decimals from 10 up.
    if (wholeFrom === Infinity && smallUnit(c)) wholeFrom = 10;
    const whole = Math.abs(n) >= wholeFrom;
    return new Intl.NumberFormat(state.lang, {
      style: 'currency',
      currency: c,
      ...(whole ? { maximumFractionDigits: 0, minimumFractionDigits: 0 } : {}),
    }).format(n);
  } catch {
    return n + ' ' + c;
  }
}
export const date = (iso) =>
  iso
    ? new Intl.DateTimeFormat(state.lang, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      }).format(new Date(iso.length === 10 ? iso + 'T12:00:00Z' : iso))
    : '—';

/* ---------- Prices in one currency ---------- */
// Tiles and rankings show prices in one currency: CZK in the Czech interface, USD in the English
// one. Source amounts (TCGplayer in USD, Cardmarket in EUR) are converted with the day's ČNB
// fixing from /api/options and marked "≈". The card page keeps the original amount and its source.
// The display currency is the visitor's choice in Settings (kept on this device); without one it
// follows the language. Every currency of the day's ČNB fixing can be chosen.
const perCzk = (c) => (c === 'CZK' ? 1 : state.opts?.fx?.rates?.[c]);
const smallUnit = (c) => c === 'CZK' || (perCzk(c) > 0 && perCzk(c) < 2);
export const shownCurrencies = () => ['CZK', 'EUR', 'USD', ...Object.keys(state.opts?.fx?.rates || {}).filter((c) => !['EUR', 'USD'].includes(c)).sort()];
/** Without a choice in Settings prices follow the language: crowns in Czech, euros in the euro languages. */
const LANG_CURRENCY = { cs: 'CZK', en: 'USD', de: 'EUR', es: 'EUR', fr: 'EUR', it: 'EUR', pl: 'PLN', ja: 'JPY' };
export function shownCurrency() {
  const pick = localStore('poke-currency');
  if (pick && (pick === 'CZK' || pick === 'USD' || perCzk(pick))) return pick;
  const own = LANG_CURRENCY[state.lang] || 'USD';
  return own === 'CZK' || own === 'USD' || perCzk(own) ? own : 'USD';
}
export function setShownCurrency(code) {
  localStore('poke-currency', shownCurrencies().includes(code) ? code : null);
}
/** For server calls and price summaries that know only the currencies prices come in. */
export const sourceCurrency = () => (['CZK', 'EUR', 'USD'].includes(shownCurrency()) ? shownCurrency() : 'USD');
/** The amount in the display currency, or null when no fixing is known. */
export function inShown(amount, from) {
  const to = shownCurrency();
  if (from === to) return amount;
  return perCzk(from) && perCzk(to) ? (amount * perCzk(from)) / perCzk(to) : null;
}
/**
 * "≈ 433 Kč (17,90 US$)": a converted price with the amount it was converted from in brackets;
 * the plain source amount when no conversion is needed or possible. { short: true } leaves the
 * brackets out (labels over the camera, tight rows).
 */
export function approx(amount, from, { short = false } = {}) {
  const v = inShown(amount, from),
    to = shownCurrency();
  if (v == null || from === to) return money(amount, from);
  return '≈ ' + money(v, to) + (short ? '' : ' (' + money(amount, from) + ')');
}
/** Ranking rows { amount, currency, qty? } ordered by value in the display currency, highest first. */
export function byShownValue(rows) {
  const value = (x) => (inShown(x.amount, x.currency) ?? x.amount) * (x.qty || 1);
  return [...rows].sort((a, b) => value(b) - value(a));
}

/**
 * Price observation with its date; observations older than 30 days are flagged.
 * With { shown: true } the amount is converted into the display currency (lists and rankings).
 */
export function price(p, opts = {}) {
  if (!p || p.amount == null || !p.currency) return '<span class="muted">—</span>';
  const stale = p.observed ? Date.now() - Date.parse(p.observed) > 30 * 86400000 : false;
  // A list shows one currency; the source amount and the day of the price wait in the tooltip.
  // An old price says so, a fresh one outside a list shows its day.
  return (
    '<span class="price"' +
    (opts.shown || stale ? ' title="' + e(money(p.amount, p.currency) + (p.observed ? ' · ' + date(p.observed.slice(0, 10)) : '')) + '"' : '') +
    '><b>' +
    e(opts.shown ? approx(p.amount, p.currency, { short: true }) : money(p.amount, p.currency)) +
    '</b>' +
    (p.observed && (stale || !opts.shown)
      ? '<small>' +
        (stale ? '<span class="stale">' + t('starší cena', 'older price') + '</span>' : e(date(p.observed.slice(0, 10)))) +
        '</small>'
      : '') +
    '</span>'
  );
}

/* ---------- Icons · 24px grid, 1.75 stroke, round caps ---------- */
const icons = {
  home: 'M3.5 10.5 12 3.5l8.5 7V20a1 1 0 0 1-1 1H15v-6.5H9V21H4.5a1 1 0 0 1-1-1z',
  layers: 'M12 2.8 21.2 7.6 12 12.4 2.8 7.6z M2.8 12 12 16.8l9.2-4.8 M2.8 16.4 12 21.2l9.2-4.8',
  cards:
    'M8.5 3.5h10a1.5 1.5 0 0 1 1.5 1.5v12.5a1.5 1.5 0 0 1-1.5 1.5h-10A1.5 1.5 0 0 1 7 17.5V5a1.5 1.5 0 0 1 1.5-1.5z M4 7v12a2.5 2.5 0 0 0 2.5 2.5h9',
  binder:
    'M5.5 3H19v15H5.5A1.5 1.5 0 0 0 4 19.5V4.5A1.5 1.5 0 0 1 5.5 3z M4 19.5A1.5 1.5 0 0 0 5.5 21H19v-3 M9 7.5h6',
  missing:
    'M7 3h2.5 M14.5 3H17 M3 7v2.5 M21 7v2.5 M3 14.5V17 M21 14.5V17 M7 21h2.5 M14.5 21H17 M3.6 4.2l.6-.6 M19.8 3.6l.6.6 M3.6 19.8l.6.6 M20.4 19.8l-.6.6 M9 12h6',
  heart:
    'M12 20.5s-8.5-5-8.5-11A4.7 4.7 0 0 1 8.2 4.8c1.6 0 3 .8 3.8 2 .8-1.2 2.2-2 3.8-2a4.7 4.7 0 0 1 4.7 4.7c0 6-8.5 11-8.5 11z',
  scan: 'M3 8V5.5A2.5 2.5 0 0 1 5.5 3H8 M16 3h2.5A2.5 2.5 0 0 1 21 5.5V8 M21 16v2.5a2.5 2.5 0 0 1-2.5 2.5H16 M8 21H5.5A2.5 2.5 0 0 1 3 18.5V16 M7 12h10',
  box: 'M20.5 7.8 12 3.2 3.5 7.8v8.4l8.5 4.6 8.5-4.6z M3.5 7.8 12 12.4l8.5-4.6 M12 12.4v8.4 M7.8 5.5l8.4 4.6',
  radar: 'M12 12l6.5-6.5 M20.5 12A8.5 8.5 0 1 1 12 3.5 M16.2 12A4.2 4.2 0 1 1 12 7.8',
  trade: 'M4 8h15l-3.5-3.5 M20 16H5l3.5 3.5',
  chat: 'M4 5.5A2.5 2.5 0 0 1 6.5 3h11A2.5 2.5 0 0 1 20 5.5v8a2.5 2.5 0 0 1-2.5 2.5H10l-4.5 4v-4A2.5 2.5 0 0 1 4 13.5z M8.5 8.5h7 M8.5 11.5h4.5',
  coin: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M12 16.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9z',
  // Marks of own collections (collection modes, server/collections.mjs PRESETS).
  car: 'M3 16v-3l2.2-5.2A1.5 1.5 0 0 1 6.6 7h10.8a1.5 1.5 0 0 1 1.4.8L21 13v3a1 1 0 0 1-1 1h-1 M5 17H4a1 1 0 0 1-1-1 M9 17h6 M3.5 13h17 M7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z M17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
  disc: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4z M7.5 12a4.5 4.5 0 0 1 4.5-4.5',
  book: 'M4 19.5V5a2 2 0 0 1 2-2h14v14H6a2 2 0 0 0-2 2.5 2 2 0 0 0 2 2.5h14v-5 M8 7h8',
  bottle: 'M10 2h4 M10 2v4.5c0 .8-.4 1.4-1 2-1.2 1-2 2.4-2 4V20a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2v-7.5c0-1.6-.8-3-2-4-.6-.6-1-1.2-1-2V2 M7 14h10',
  gamepad: 'M7 8h10a5 5 0 0 1 4.6 7l-.4 1a2.4 2.4 0 0 1-4 .6L15.5 15h-7l-1.7 1.6a2.4 2.4 0 0 1-4-.6l-.4-1A5 5 0 0 1 7 8z M8 10.5v3 M6.5 12h3 M15.5 11h.01 M17.5 13h.01',
  award: 'M12 15a6 6 0 1 0 0-12 6 6 0 0 0 0 12z M8.6 14.2 7 21l5-2.6 5 2.6-1.6-6.8',
  user: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M4.5 20.5a7.5 7.5 0 0 1 15 0',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14z M20 20l-3.9-3.9',
  plus: 'M12 5v14 M5 12h14',
  edit: 'M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17v3z M14.5 7.5l2 2',
  trash: 'M4 7h16 M9.5 7V4.5h5V7 M6 7l1 13h10l1-13 M10 11v5.5 M14 11v5.5',
  minus: 'M5 12h14',
  x: 'M6 6l12 12 M18 6 6 18',
  check: 'm5 12.5 4.5 4.5L19 7',
  right: 'm9 6 6 6-6 6',
  left: 'm15 6-6 6 6 6',
  down: 'm6 9 6 6 6-6',
  menu: 'M4 7h16 M4 12h16 M4 17h11',
  sliders:
    'M4 6.5h9 M17 6.5h3 M4 12h3 M11 12h9 M4 17.5h11 M19 17.5h1 M15 4.5v4 M9 10v4 M17 15.5v4',
  sort: 'M7 4v16 M3.5 16.5 7 20l3.5-3.5 M17 20V4 M13.5 7.5 17 4l3.5 3.5',
  globe:
    'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M3 12h18 M12 3c2.4 2.6 3.6 5.6 3.6 9s-1.2 6.4-3.6 9c-2.4-2.6-3.6-5.6-3.6-9S9.6 5.6 12 3z',
  sun: 'M12 16.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9z M12 2.5v1.5 M12 20v1.5 M5.3 5.3l1 1 M17.7 17.7l1 1 M2.5 12H4 M20 12h1.5 M5.3 18.7l1-1 M17.7 6.3l1-1',
  moon: 'M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z',
  auto: 'M4 4.5h16a1 1 0 0 1 1 1V15a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5.5a1 1 0 0 1 1-1z M8.5 20h7 M12 16v4',
  watch: 'M8.5 6.6 9.5 2.5h5l1 4.1 M8.5 17.4l1 4.1h5l1-4.1 M12 18a6 6 0 1 0 0-12 6 6 0 0 0 0 12z M12 9v3l2 1.5',
  film:
    'M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z M7 4v16 M17 4v16 M3 8h4 M3 12h4 M3 16h4 M17 8h4 M17 12h4 M17 16h4',
  camera:
    'M4 7.5h3l1.8-2.5h6.4L17 7.5h3a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8.5a1 1 0 0 1 1-1z M12 17a3.8 3.8 0 1 0 0-7.6 3.8 3.8 0 0 0 0 7.6z',
  image:
    'M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z M3 16l5-5 4 4 3-3 6 6 M15.5 8.5h.01',
  sparkles:
    'M11 3.5l1.7 4.8 4.8 1.7-4.8 1.7L11 16.5l-1.7-4.8L4.5 10l4.8-1.7z M18.5 14.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z',
  pokeball:
    'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M3 12h6 M15 12h6 M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  logout: 'M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3 M10 8l-4 4 4 4 M6 12h10',
  settings:
    'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z M19.4 13.5a7.6 7.6 0 0 0 0-3l2-1.6-2-3.4-2.4 1a7.5 7.5 0 0 0-2.6-1.5L14 2.5h-4l-.4 2.5A7.5 7.5 0 0 0 7 6.5l-2.4-1-2 3.4 2 1.6a7.6 7.6 0 0 0 0 3l-2 1.6 2 3.4 2.4-1a7.5 7.5 0 0 0 2.6 1.5l.4 2.5h4l.4-2.5a7.5 7.5 0 0 0 2.6-1.5l2.4 1 2-3.4z',
  download: 'M12 4v11 M7.5 10.5 12 15l4.5-4.5 M4 19.5h16',
  upload: 'M12 15V4 M7.5 8.5 12 4l4.5 4.5 M4 19.5h16',
  external: 'M14 4h6v6 M20 4l-8.5 8.5 M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  shield: 'M12 3 4.5 6v5.5c0 4.6 3.2 8.4 7.5 9.5 4.3-1.1 7.5-4.9 7.5-9.5V6z M9 12l2 2 4-4',
  eyeoff:
    'M3 3l18 18 M10.6 5.6c.5-.1.9-.1 1.4-.1 6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-2.9 3.7 M6.6 6.6C4 8.3 2.5 12 2.5 12S6 18.5 12 18.5c1.8 0 3.3-.5 4.6-1.2 M9.9 9.9a3 3 0 0 0 4.2 4.2',
  bell: 'M6 16v-5a6 6 0 1 1 12 0v5l1.5 2h-15z M10 21h4',
  up: 'M3 17l6-6 4 4 8-8 M15 7h6v6',
  send: 'M12 19.5V5 M5.5 11.5 12 5l6.5 6.5',
  downtrend: 'M3 7l6 6 4-4 8 8 M15 17h6v-6',
  grid: 'M4 4h7v7H4z M13 4h7v7h-7z M4 13h7v7H4z M13 13h7v7h-7z',
  info: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M12 11v5 M12 7.5h.01',
  note: 'M4 20h4L19 9l-4-4L4 16z M13.5 6.5l4 4',
  lock: 'M6 10h12a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1z M8 10V7a4 4 0 0 1 8 0v3',
  tag: 'M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9z M7.5 7.5h.01',
  folder: 'M3 6a1 1 0 0 1 1-1h5l2 2.5h9a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z M12 7v5l3 2',
  dots: 'M5 12h.01 M12 12h.01 M19 12h.01',
  panel: 'M4 4h16a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z M9.5 4v16',
  star: 'm12 3 2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 16.8l-5.4 2.9 1.1-6.1-4.5-4.2 6.1-.8z',
  refresh:
    'M20 11a8 8 0 0 0-14.6-4.5L3.5 9 M3.5 4v5h5 M4 13a8 8 0 0 0 14.6 4.5l1.9-2.5 M20.5 20v-5h-5',
  offline:
    'M2 8.5A15 15 0 0 1 6 6 M10 5.1A15 15 0 0 1 22 8.5 M5 12a10 10 0 0 1 3-1.8 M14 10.4A10 10 0 0 1 19 12 M8.5 15.5a5 5 0 0 1 6.2-.6 M12 19.5h.01 M3 3l18 18',
  map: 'M9 4 3.5 6v14L9 18l6 2 5.5-2V4L15 6z M9 4v14 M15 6v14',
  // Booster pack with crimped edges: "I pulled this card".
  pack: 'M6.5 5h11v14h-11z M6.5 5l1.4-1.6 1.4 1.6 1.4-1.6 1.3 1.6 1.4-1.6 1.4 1.6 1.4-1.6 1.3 1.6 M6.5 19l1.4 1.6 1.4-1.6 1.4 1.6 1.3-1.6 1.4 1.6 1.4-1.6 1.4 1.6 1.3-1.6 M12 8.5l.9 2.6 2.6.9-2.6.9-.9 2.6-.9-2.6-2.6-.9 2.6-.9z',
  // Change history (Historie změn): undo and redo arrows.
  undo: 'M9 14 4 9l5-5 M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
  redo: 'M15 14l5-5-5-5 M20 9H9.5a5.5 5.5 0 0 0 0 11H13',
};
export const icon = (name, size = 20) =>
  '<svg class="i" aria-hidden="true" width="' +
  size +
  '" height="' +
  size +
  '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="' +
  (icons[name] || icons.dots) +
  '"/></svg>';

/* ---------- Data ---------- */
/**
 * opts.timeout (ms, default 45 s) ends a request that hangs on a bad connection with Error('timeout');
 * opts.signal lets the caller drop it (Error('aborted')), e.g. when the scanner screen is left.
 */
export async function api(path, data, opts = {}) {
  const ctl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => ((timedOut = true), ctl.abort()), opts.timeout || 45000);
  const onAbort = () => ctl.abort();
  if (opts.signal?.aborted) ctl.abort();
  else opts.signal?.addEventListener('abort', onAbort, { once: true });
  let res, json;
  try {
    // Japanese cards switched on in this browser: the server then includes them everywhere.
    const lang = { ...(jpOn() ? { 'X-Pokelandia-Jp': '1' } : {}), ...spaceLink.headers };
    res = await fetch('/api/' + path, {
      ...(globalThis.RarityfolioNative ? { rarityfolioOwner: state.user?.id, rarityfolioHandle: state.user?.handle } : {}),
      method: data === undefined ? 'GET' : 'POST',
      ...(data === undefined
        ? { headers: lang }
        : { headers: { 'Content-Type': 'application/json', ...lang }, body: JSON.stringify(data) }),
      cache: 'no-store',
      signal: ctl.signal,
    });
    try {
      json = await res.json();
    } catch (err) {
      if (ctl.signal.aborted) throw err;
      throw Object.assign(new Error('request_failed'), {status:res.status});
    }
  } catch (err) {
    if (ctl.signal.aborted) throw new Error(timedOut ? 'timeout' : 'aborted');
    throw err;
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener('abort', onAbort);
  }
  if (!res.ok) {
    if (json?.error === 'storage_full' && state.user?.beta && state.user.member && !globalThis.RarityfolioNative)
      showUploadLimit(state.user.id).catch(() => {});
    throw Object.assign(new Error(json.error || 'request_failed'), {status:res.status});
  }
  // The change this request recorded in the history (journal.js offers Undo for it).
  if (data !== undefined) state.lastChange = Number(res.headers.get('X-Pokelandia-Change')) || null;
  return json;
}
const errors = {
  offline: ['Server teď není dostupný. Zkontroluj připojení a zkus to znovu.', 'The server cannot be reached. Check your connection and try again.'],
  timeout: ['Server neodpověděl včas. Zkus to znovu.', 'The server did not answer in time. Please try again.'],
  assignment_changed: [
    'Položka se mezitím změnila. Otevři ji znovu.',
    'This entry has changed. Please reopen it.',
  ],
  source_item_not_found: ['Zdrojová položka není dostupná.', 'Source entry unavailable.'],
  price_provider_unavailable: [
    'Cenový zdroj teď neodpovídá. Uložené ceny zůstávají.',
    'The price provider is unavailable. Saved prices remain.',
  ],
  invalid_quantity: ['Tolik kusů není k dispozici.', 'That quantity is not available.'],
  invalid_handle: [
    'Jméno: 3–40 znaků, písmena, číslice, tečka, pomlčka.',
    'Handle: 3–40 letters, digits, dot or dash.',
  ],
  handle_space: [
    'Jméno sběratele nesmí obsahovat mezery. Použij třeba tečku nebo pomlčku (Jan.Novak).',
    'The handle cannot contain spaces. Use a dot or dash instead (Jan.Novak).',
  ],
  password_required: ['Zadej heslo.', 'Enter a password.'],
  invalid_password: ['Heslo je moc krátké: potřebuje alespoň 8 znaků.', 'The password is too short: use at least 8 characters.'],
  wrong_password: ['Současné heslo nesedí.', 'The current password is incorrect.'],
  same_password: ['Nové heslo musí být jiné než to současné.', 'The new password must differ from the current one.'],
  bad_credentials: [
    'Jméno nebo heslo nesedí. Jsi tu poprvé? Přepni nahoře na Registraci.',
    'Handle or password is incorrect. New here? Switch to Register above.',
  ],
  invalid_recovery_code: ['Jméno nebo kód obnovy nesedí.', 'Handle or recovery code is incorrect.'],
  handle_taken: ['Toto jméno už někdo používá.', 'That handle is taken.'],
  terms_required: ['Pro vytvoření účtu potvrď souhlas s podmínkami použití.', 'Accept the Terms of Use to create an account.'],
  text_not_allowed: ['Text obsahuje nevhodné slovo. Uprav ho prosím.', 'The text contains an objectionable word. Please change it.'],
  ai_consent_required: [
    'AI rozpoznání je vypnuté. Zapneš ho v Profilu → Nastavení → AI rozpoznání fotek.',
    'AI recognition is off. Turn it on in Profile → Settings → AI photo recognition.',
  ],
  confirm_required: ['Potvrď smazání účtu.', 'Confirm the account deletion.'],
  guest_required: ['Nejdřív se odhlas.', 'Sign out first.'],
  member_required: ['Pro výměny si založ účet.', 'Create an account to trade.'],
  graded_copy: ['Certifikovaný kus nelze odebrat.', 'A graded copy cannot be removed.'],
  certificate_exists: ['Tento certifikát už je evidovaný.', 'This certificate is already saved.'],
  album_exists: ['Album s tímto názvem už máš.', 'You already have that binder.'],
  last_album: ['Poslední album smazat nejde.', 'Your last binder cannot be deleted.'],
  album_not_empty: ['Vyber album, kam karty přesunout.', 'Choose a binder for the cards.'],
  album_not_found: ['Album už neexistuje.', 'That binder no longer exists.'],
  invalid_trade: ['Nabídka už neplatí.', 'This proposal is no longer valid.'],
  pack_changed: [
    'Balíček se změnil. Otevři skener znovu.',
    'The pack changed. Reopen the scanner.',
  ],
  too_large: ['Soubor je příliš velký.', 'The file is too large.'],
  invalid_image: ['Použij fotografii JPG nebo PNG.', 'Use a JPG or PNG photo.'],
  try_later: ['Zkus to za chvíli.', 'Please try again shortly.'],
  wrong_collection: ['Tohle rozpoznávání do této sbírky nepatří.', 'This recognition does not belong to this collection.'],
  login_required: [
    'Relace vypršela. Načti aplikaci znovu.',
    'Session expired. Reload the app.',
  ],
  request_failed: ['Server neodpověděl.', 'The server did not respond.'],
  // Own collections (server/collections*.mjs).
  pick_one: ['Vyber aspoň jeden zájem, nebo napiš vlastní sbírku.', 'Pick at least one interest or name a collection of your own.'],
  pending_changes: ['Změny zůstaly v zařízení. Připoj se a počkej na synchronizaci.', 'Changes are still on this device. Connect and wait for sync.'],
  offline_owner_changed: ['Změny patří jinému účtu. Zkontroluj přihlášení.', 'These edits belong to another account. Check your sign-in.'],
  interest_unavailable: ['Průzkum už není dostupný.', 'The survey is no longer available.'],
  storage_full: ['Soubor by překročil limit. Uvolni místo nebo pokračuj bez přílohy. Přehled a možnosti najdeš v profilu.', 'File exceeds your remaining storage. Free up space or continue without it. See your profile for options.'],
  too_many_photos: ['Předmět už má 12 fotek.', 'The item already has 12 photos.'],
  field_exists: ['Podobné pole už ve sbírce je.', 'A similar field already exists.'],
  field_type_locked: ['Pole už obsahuje data, typ změnit nejde. Přidej nové pole.', 'The field holds data; its type cannot change. Add a new field.'],
  options_required: ['Zadej aspoň jednu možnost.', 'Enter at least one option.'],
  confirm_name: ['Název nesouhlasí, sbírka zůstala.', 'The name does not match; nothing was deleted.'],
  collection_not_found: ['Sbírka neexistuje.', 'Collection not found.'],
  // What the item form and its lookups can answer (server/collections.mjs, lego.mjs, the lookups).
  title_or_photo: ['Napiš název, nebo přidej fotku a název doplníš později.', 'Add a title, or add a photo and name it later.'],
  title_required: ['Napiš název.', 'Add a title.'],
  invalid_text: ['Některé pole je prázdné nebo moc dlouhé.', 'A field is empty or too long.'],
  invalid_number: ['Některé číslo nedává smysl. Zkontroluj ho.', 'A number does not look right. Please check it.'],
  invalid_choice: ['Vybraná možnost už neplatí. Vyber jinou.', 'That choice is no longer valid. Pick another.'],
  invalid_date: ['Datum nedává smysl. Zkontroluj ho.', 'The date does not look right. Please check it.'],
  invalid_url: ['Odkaz nedává smysl. Má začínat https://', 'The link does not look right. It should start with https://'],
  invalid_dimensions: ['Rozměry zadej jako čísla.', 'Enter the dimensions as numbers.'],
  invalid_set_number: ['Tohle není číslo setu.', 'That is not a set number.'],
  too_many_items: ['Sbírka je plná. Víc předmětů se do ní nevejde.', 'The collection is full. It cannot hold more items.'],
  too_many_fields: ['Sbírka už má maximum polí.', 'The collection already has the most fields it can.'],
  nothing_to_split: ['Není co oddělit, je tu jen jeden kus.', 'Nothing to split, there is only one piece.'],
  camera_unavailable: ['Kamera není k dispozici. Kód vyfoť nebo ho opiš.', 'No camera available. Take a photo of the code or type it in.'],
  camera_denied: ['Aplikace nemá povolenou kameru. Povol ji v nastavení, nebo kód vyfoť.', 'The app may not use the camera. Allow it in settings, or take a photo of the code.'],
  barcode_reader_missing: ['Čtečku kódů se nepodařilo načíst. Zkus to znovu.', 'The barcode reader did not load. Please try again.'],
  lego_lookup_failed: ['Set se teď nepodařilo načíst. Zkus to za chvíli.', 'The set could not be loaded right now. Try again shortly.'],
  lego_visual_failed: ['Rozpoznání kostky teď nefunguje. Zkus to za chvíli.', 'Brick recognition is not working right now. Try again shortly.'],
  lego_visual_unavailable: ['Rozpoznání kostek je teď vypnuté.', 'Brick recognition is switched off right now.'],
  ai_unavailable: ['Rozpoznání fotkou teď není k dispozici. Hledej v katalogu nebo údaje vyplň ručně.', 'Photo recognition is not available right now. Search the catalogue or fill in the details by hand.'],
  query_too_short: ['Napiš aspoň dva znaky.', 'Type at least two characters.'],
  item_not_found: ['Předmět neexistuje.', 'Item not found.'],
  item_removed_since: ['Tento předmět už byl uložen a mezitím smazán. Obnov ho přes Vrátit, nebo založ nový.', 'This item was saved before and deleted since. Restore it with Undo or create a new one.'],
  too_many_collections: ['Víc sbírek už založit nejde.', 'No more collections can be created.'],
  invalid_years: ['Rok do musí být stejný nebo pozdější než rok od.', 'Year to must not be before year from.'],
  invalid_barcode: ['Čárový kód nesedí. Zkontroluj číslice (EAN, UPC nebo ISBN).', 'The barcode does not check out. Check the digits (EAN, UPC or ISBN).'],
  invalid_isbn: ['To není platné ISBN.', 'That is not a valid ISBN.'],
  capture_not_found: ['Tento požadavek na záznam už neplatí. Spusť záznam znovu.', 'This record request is no longer valid. Start the recording again.'],
  invalid_capture: ['Odpověď ze Spacesnaiperu nesedí.', 'The answer from Spacesnaiper does not match.'],
  too_many_captures: ['Předmět už má 20 záznamů. Nějaký odeber.', 'The item already has 20 records. Remove one.'],
  invalid_3d_file: ['Nepodporovaný 3D soubor. Nahraj .glb, .usdz, .spz, .splat nebo .ply (do 50 MB).', 'Unsupported 3D file. Upload .glb, .usdz, .spz, .splat or .ply (up to 50 MB).'],
  invalid_video: ['Nepodporovaný formát videa. Podporujeme MP4 a WebM (do 50 MB).', 'Unsupported video format. MP4 and WebM up to 50 MB are supported.'],
  isbn_lookup_failed: ['Open Library teď neodpovídá. Zkus to později.', 'Open Library is not answering. Try again later.'],
  catalog_lookup_failed: ['Katalog teď neodpovídá. Zkus to za chvíli.', 'The catalogue is not answering. Try again shortly.'],
  music_lookup_failed: ['MusicBrainz je teď přetížený a neodpověděl. Zkus to za chvíli, nebo nahrávku vyplň ručně.', 'MusicBrainz is busy and did not answer. Try again in a moment, or fill the record in by hand.'],
};
/** fetch() found no server: every browser words it its own way (Chrome, Safari, Firefox). */
const unreachable = (err) => err instanceof TypeError && /failed to fetch|load failed|network/i.test(err.message);
export const message = (err) =>
  errors[err.message] || unreachable(err)
    ? t(...(errors[err.message] || errors.offline))
    : t('Akci se nepodařilo dokončit', 'Could not complete the action') + ' (' + err.message + ')';

/* ---------- Feedback ---------- */
/**
 * Toast with an optional single action, e.g. { label: 'Undo', run: fn }. It slides in under the
 * top bar (never over the tab bar), leaves after about 2 s and waits while a finger or the
 * pointer rests on it, so Undo stays reachable.
 */
export function toast(msg, opts = {}) {
  const el = document.querySelector('#toast');
  if (!el) return;
  el.innerHTML =
    '<span class="toast-icon">' +
    icon(opts.tone === 'error' ? 'info' : 'check', 18) +
    '</span><span class="toast-text">' +
    e(msg) +
    '</span>' +
    (opts.action
      ? '<button type="button" class="toast-action">' + e(opts.action.label) + '</button>'
      : '');
  el.dataset.tone = opts.tone || 'ok';
  el.classList.remove('show');
  void el.offsetWidth;
  el.classList.add('show');
  const btn = el.querySelector('.toast-action');
  if (btn)
    btn.onclick = async () => {
      el.classList.remove('show');
      try {
        await opts.action.run();
      } catch (err) {
        toast(message(err), { tone: 'error' });
      }
    };
  const ms = opts.action ? 2800 : 2000;
  const hide = () => {
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => el.classList.remove('show'), ms);
  };
  el.onpointerenter = el.onfocusin = () => clearTimeout(toast.timer);
  el.onpointerleave = el.onfocusout = hide;
  hide();
}

/* ---------- Celebration: a card was identified ---------- */
// Rarity picks the animation, the Pokémon energy type its colours. Canvas particles over the page,
// 0.75–1.9 s, no particles with prefers-reduced-motion (only the short CSS accent).
const ENERGY_COLORS = {
  Fire: ['#ff5a1f', '#ffb020', '#ff2d55', '#ffd166'],
  Water: ['#1e90ff', '#4fd1ff', '#a5f3fc', '#3b82f6'],
  Grass: ['#22c55e', '#84cc16', '#bbf7d0', '#10b981'],
  Lightning: ['#facc15', '#fde047', '#fff3a3', '#f59e0b'],
  Psychic: ['#a855f7', '#ec4899', '#f0abfc', '#c084fc'],
  Fighting: ['#ea580c', '#f59e0b', '#b45309', '#fdba74'],
  Darkness: ['#7c3aed', '#64748b', '#a78bfa', '#312e81'],
  Metal: ['#94a3b8', '#cbd5e1', '#e2e8f0', '#64748b'],
  Dragon: ['#d4a017', '#0ea5e9', '#7c3aed', '#fbbf24'],
  Fairy: ['#f472b6', '#fbcfe8', '#f9a8d4', '#e879f9'],
  Colorless: ['#e5e7eb', '#ffffff', '#a3a3a3', '#c4b5fd'],
};
const MASTER_BALL = ['#8b5cf6', '#b03fe0', '#ec4899', '#f5b82e', '#c4b5fd'];
const RAINBOW = ['#ff3b6b', '#ff9f1c', '#ffe14d', '#2ee59d', '#3ab7ff', '#8b5cf6', '#ff6ad5', '#ffd700'];
const CELEBRATION = {
  common: { ms: 750 }, // "Jiskra": a ring wave and a pop of sparks
  rare: { ms: 1150, badge: ['Vzácná!', 'Rare!'] }, // "Konfety": a confetti burst in the type colours
  promo: { ms: 1250 }, // "Razítko": a PROMO stamp slams down, sparks fly
  ultra: { ms: 1500, badge: ['Ultra vzácná!', 'Ultra rare!'] }, // "Holo vlna": light rays, holo sweep, confetti
  secret: { ms: 1900, badge: ['Jackpot!', 'Jackpot!'] }, // "Ohňostroj": flash, rainbow fireworks, gold rain
};
export function celebrate(level, target, energy = '') {
  if (!target?.isConnected) return;
  if (!CELEBRATION[level]) level = 'common';
  const { ms, badge } = CELEBRATION[level];
  const cls = ['cele', 'cele-' + level];
  target.classList.remove(...cls);
  void target.offsetWidth;
  target.classList.add(...cls);
  const extras = [];
  const add = (html) => {
    target.insertAdjacentHTML('beforeend', html);
    extras.push(target.lastElementChild);
  };
  if (badge) add('<span class="cele-badge" aria-hidden="true">' + e(t(...badge)) + '</span>');
  if (level === 'promo') add('<span class="cele-stamp" aria-hidden="true">PROMO</span>');
  setTimeout(() => {
    target.classList.remove(...cls);
    for (const x of extras) x.remove();
  }, ms + 450);
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const colors = level === 'secret' ? RAINBOW : ENERGY_COLORS[energy] || MASTER_BALL;
  const dpr = Math.min(2, devicePixelRatio || 1);
  const canvas = document.createElement('canvas');
  canvas.className = 'cele-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  canvas.width = innerWidth * dpr;
  canvas.height = innerHeight * dpr;
  document.body.append(canvas);
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  const box = target.getBoundingClientRect();
  const cx = box.left + box.width / 2,
    cy = box.top + box.height * 0.45;
  const rnd = (a, b) => a + Math.random() * (b - a);
  const pick = (list = colors) => list[(Math.random() * list.length) | 0];
  const parts = [],
    rings = [];
  const burst = (x, y, n, kind, speed, delay = 0, palette = colors) => {
    for (let i = 0; i < n; i++) {
      const a = rnd(0, Math.PI * 2),
        v = rnd(speed * 0.3, speed);
      parts.push({
        kind,
        x,
        y,
        vx: Math.cos(a) * v,
        vy: Math.sin(a) * v - (kind === 'confetti' ? speed * 0.45 : 0),
        rot: rnd(0, 6.3),
        spin: rnd(-14, 14),
        size: kind === 'confetti' ? rnd(6, 10) : rnd(3, 7),
        color: pick(palette),
        born: delay,
        life: rnd(0.6, 1) * (ms - delay),
      });
    }
  };
  const ring = (delay, width) => rings.push({ born: delay, life: 560, max: width });
  let rays = 0,
    flash = 0;
  switch (level) {
    case 'common':
      ring(0, box.width * 0.75);
      burst(cx, cy, 18, 'spark', 300);
      break;
    case 'rare':
      ring(0, box.width * 0.9);
      burst(cx, cy, 80, 'confetti', 620);
      burst(cx, cy, 14, 'spark', 320);
      break;
    case 'promo':
      // The stamp lands at ~220 ms (CSS); the debris follows it.
      ring(220, box.width * 0.8);
      burst(cx, cy, 26, 'spark', 380, 220, ['#e11d48', '#f5b82e', ...colors]);
      burst(cx, cy, 40, 'confetti', 460, 220);
      break;
    case 'ultra':
      rays = 1;
      ring(0, box.width);
      ring(260, box.width * 1.3);
      burst(cx, cy, 100, 'confetti', 700, 0, [...colors, '#7df9ff', '#ff7ae6', '#fff6a8']);
      burst(cx, cy, 26, 'spark', 420, 240);
      break;
    case 'secret': {
      flash = 1;
      rays = 1;
      const spots = [
        [cx - box.width * 0.6, cy - box.height * 0.35],
        [cx + box.width * 0.6, cy - box.height * 0.45],
        [cx, cy - box.height * 0.7],
        [cx - box.width * 0.35, cy + box.height * 0.1],
        [cx + box.width * 0.4, cy + box.height * 0.05],
      ];
      spots.forEach(([x, y], i) => burst(x, y, 44, 'trail', 460, 120 + i * 210, RAINBOW));
      for (let i = 0; i < 90; i++)
        parts.push({
          kind: 'confetti',
          x: rnd(0, innerWidth),
          y: rnd(-40, -10),
          vx: rnd(-40, 40),
          vy: rnd(120, 320),
          rot: rnd(0, 6.3),
          spin: rnd(-10, 10),
          size: rnd(6, 10),
          color: pick(['#ffd700', '#ffe14d', '#f5b82e', '#ffffff', ...RAINBOW]),
          born: rnd(0, 700),
          life: ms,
        });
      break;
    }
  }
  const start = performance.now();
  let last = start;
  const frame = (now) => {
    const age = now - start,
      dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    if (flash && age < 260) {
      ctx.fillStyle = 'rgba(255,255,255,' + (0.55 * (1 - age / 260)).toFixed(3) + ')';
      ctx.fillRect(0, 0, innerWidth, innerHeight);
    }
    if (rays && age < 1100) {
      const k = Math.sin((Math.PI * age) / 1100);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(age / 900);
      for (let i = 0; i < 12; i++) {
        ctx.rotate((Math.PI * 2) / 12);
        const g = ctx.createLinearGradient(0, 0, 0, -box.height * 1.4);
        g.addColorStop(0, 'rgba(255,255,255,' + (0.38 * k).toFixed(3) + ')');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(-box.width * 0.12, -box.height * 1.4);
        ctx.lineTo(box.width * 0.12, -box.height * 1.4);
        ctx.fill();
      }
      ctx.restore();
    }
    for (const r of rings) {
      const p = (age - r.born) / r.life;
      if (p < 0 || p > 1) continue;
      ctx.strokeStyle = colors[0];
      ctx.globalAlpha = 1 - p;
      ctx.lineWidth = 3 * (1 - p) + 1;
      ctx.beginPath();
      ctx.arc(cx, cy, r.max * (0.25 + 0.75 * p), 0, Math.PI * 2);
      ctx.stroke();
    }
    for (const p of parts) {
      const t0 = age - p.born;
      if (t0 < 0 || t0 > p.life) continue;
      const fade = 1 - t0 / p.life;
      if (p.kind === 'confetti') {
        p.vy += 900 * dt;
        p.vx *= 0.985;
        p.vy *= 0.985;
      } else {
        p.vx *= 0.9;
        p.vy = p.vy * 0.9 + (p.kind === 'trail' ? 240 * dt : 0);
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.spin * dt;
      ctx.globalAlpha = Math.min(1, fade * 1.6);
      ctx.fillStyle = ctx.strokeStyle = p.color;
      if (p.kind === 'confetti') {
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillRect(-p.size / 2, -p.size * 0.3, p.size, p.size * 0.6 * Math.abs(Math.cos(p.rot * 1.7)) + 1);
        ctx.restore();
      } else if (p.kind === 'trail') {
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(p.x - p.vx * 0.05, p.y - p.vy * 0.05);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();
      } else {
        const s = p.size * (0.6 + fade);
        ctx.beginPath();
        for (let i = 0; i < 8; i++) {
          const rr = i % 2 ? s * 0.35 : s,
            a = (i * Math.PI) / 4 + p.rot;
          ctx.lineTo(p.x + Math.cos(a) * rr, p.y + Math.sin(a) * rr);
        }
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
    if (age < ms + 150) requestAnimationFrame(frame);
    else canvas.remove();
  };
  requestAnimationFrame(frame);
}

/* ---------- Routing ---------- */
export function route() {
  const [name = 'dashboard', qs = ''] = location.hash.slice(1).split('?');
  return { name: name || 'dashboard', q: Object.fromEntries(new URLSearchParams(qs)) };
}
// The active collection (collections.js): links carry ?sp=<key> while it is not Pokémon, and API
// requests of a card game carry its X-Collector-Game header.
export const spaceLink = { sp: '', headers: {}, icon: 'pokeball' };
export function href(name, q = {}) {
  if (spaceLink.sp && q.sp === undefined) q = { ...q, sp: spaceLink.sp };
  const params = new URLSearchParams(Object.entries(q).filter(([, v]) => v !== '' && v != null));
  return '#' + name + (params.size ? '?' + params : '');
}

/* ---------- Primitives ---------- */
export const anchor = (name, q, text, cl = '', attrs = '') =>
  '<a class="' + cl + '" href="' + e(href(name, q)) + '" ' + attrs + '>' + text + '</a>';
export const action = (a, txt, cls = '', attrs = '') =>
  '<button type="button" class="' +
  cls +
  '" data-action="' +
  a +
  '" ' +
  attrs +
  '>' +
  txt +
  '</button>';
/** Button content: icon + text. */
export const label = (ic, text, size = 18) =>
  (ic ? icon(ic, size) : '') + '<span>' + text + '</span>';
export const iconAction = (a, ic, name, cls = '', attrs = '') =>
  action(
    a,
    icon(ic),
    'icon-btn ' + cls,
    'aria-label="' + e(name) + '" title="' + e(name) + '" ' + attrs,
  );
export const select = (name, rows, value, placeholder = '', aria = '', attrs = '') =>
  '<span class="select"><select aria-label="' +
  e(aria || placeholder || name) +
  '" name="' +
  name +
  '" ' +
  attrs +
  '>' +
  (placeholder ? '<option value="">' + e(placeholder) + '</option>' : '') +
  rows
    .map(
      ([v, l]) =>
        '<option value="' +
        e(v) +
        '"' +
        (String(v) === String(value ?? '') ? ' selected' : '') +
        '>' +
        e(l) +
        '</option>',
    )
    .join('') +
  '</select>' +
  icon('down', 16) +
  '</span>';
export const input = (name, type = 'text', extra = '') =>
  '<input class="input" name="' + name + '" type="' + type + '" ' + extra + '>';
export const field = (caption, inner, hint = '') =>
  '<label class="field"><span class="field-label">' +
  e(caption) +
  '</span>' +
  inner +
  (hint ? '<small class="field-hint">' + e(hint) + '</small>' : '') +
  '</label>';
export const toggle = (name, caption, checked, hint = '') =>
  '<label class="switch-row"><span><b>' +
  e(caption) +
  '</b>' +
  (hint ? '<small>' + e(hint) + '</small>' : '') +
  '</span><input type="checkbox" role="switch" class="switch" name="' +
  name +
  '"' +
  (checked ? ' checked' : '') +
  '></label>';
export const empty = (title, detail = '', cta = '', ic = spaceLink.icon) =>
  '<div class="empty"><div class="empty-art">' +
  icon(ic, 28) +
  '</div><strong>' +
  e(title) +
  '</strong>' +
  (detail ? '<p>' + e(detail) + '</p>' : '') +
  cta +
  '</div>';
export const source = (s, text) =>
  s && /^https:\/\//.test(s)
    ? '<a class="source" target="_blank" rel="noreferrer" href="' +
      e(s) +
      '">' +
      icon('external', 13) +
      '<span>' +
      (text || t('Doklad', 'Source')) +
      '</span></a>'
    : '';

/* ---------- Overlays ---------- */
/** Dialog renders as a bottom sheet on phones and a centred modal on larger screens. */
export function modal(html, { title = '', wide = false } = {}) {
  const d = document.querySelector('#dialog');
  d.classList.toggle('wide', wide);
  d.innerHTML =
    '<div class="sheet"><div class="sheet-grab" aria-hidden="true"></div><div class="sheet-head">' +
    (title ? '<h2 id="dialog-title">' + e(title) + '</h2>' : '<span></span>') +
    iconAction('close', 'x', t('Zavřít', 'Close'), 'ghost') +
    '</div><div class="sheet-body">' +
    html +
    '</div></div>';
  if (title) d.setAttribute('aria-labelledby', 'dialog-title');
  else d.removeAttribute('aria-labelledby');
  if (!d.open) d.showModal();
}
export function close() {
  const d = document.querySelector('#dialog');
  if (d?.open) d.close();
}

/* ---------- Card artwork ---------- */
/** Placeholder for a missing image, by item type: card, set or sealed product. */
const PLACEHOLDER = { card: 'cards', set: 'layers', product: 'box' };
export const placeholder = (kind = 'card', size = 22) =>
  '<span class="art-missing" data-kind="' + kind + '">' + icon(PLACEHOLDER[kind] || 'image', size) + '</span>';
export const art = (card) =>
  card.image?.startsWith('/assets/card-fronts/')
    ? card.image
    : state.art[card.id] || card.image || '';
export function photo(card, detail = false, alt = card.name) {
  let src = art(card);
  if (!src) return placeholder(card.kind != null && card.number == null && card.rarity == null ? 'product' : 'card');
  if (!detail && src.startsWith('/assets/card-fronts/'))
    src = src.replace(/\.webp$/, '.thumb.webp');
  return (
    '<img loading="' +
    (detail ? 'eager' : 'lazy') +
    '" decoding="async" referrerpolicy="no-referrer" alt="' +
    e(alt) +
    '" src="' +
    e(src) +
    '">'
  );
}
/** Rarity → visual tier used by tiles and dots. */
export function tier(rarity = '') {
  const r = String(rarity || '').toLowerCase();
  if (/special illustration|hyper|secret|mega attack|black white|shiny ultra/.test(r))
    return 'secret';
  if (
    /ultra|illustration|double|full art|ace spec|radiant|amazing|vmax|vstar|holo rare v|shiny|rgb|futuristic|classic|mythic/.test(
      r,
    )
  )
    return 'ultra';
  if (/promo/.test(r)) return 'promo';
  if (/rare|holo/.test(r)) return 'rare';
  return 'common';
}
// Magic keeps Scryfall's lower-case rarities in the catalogue; the other games print theirs in English.
const RARITY_NAMES = {
  common: ['Běžná', 'Common'],
  uncommon: ['Neobvyklá', 'Uncommon'],
  rare: ['Vzácná', 'Rare'],
  mythic: ['Mýtická', 'Mythic'],
  special: ['Speciální', 'Special'],
};
export const RARITY_ORDER = Object.keys(RARITY_NAMES);
export const rarityName = (rarity) => (RARITY_NAMES[rarity] ? t(...RARITY_NAMES[rarity]) : rarity);
export const rarityChip = (rarity) =>
  rarity && rarity !== 'None'
    ? '<span class="chip chip-rarity" data-tier="' +
      tier(rarity) +
      '"><i></i>' +
      e(rarityName(rarity)) +
      '</span>'
    : '';

export function liquidityChip(liq) {
  // History is measured for the most active printing. It cannot establish how fast a card sells.
  if (!liq?.level || !liq.moves90) return '';
  const trend = Number.isFinite(liq.change30) && liq.changeDays > 0;
  const percent = trend ? new Intl.NumberFormat(state.lang, {
    style: 'percent', maximumFractionDigits: 1, signDisplay: 'exceptZero',
  }).format(liq.change30) : '';
  const text = trend
    ? t('Změna ceny', 'Price change') + ' ' + percent + ' · ' + f(liq.changeDays) + ' ' +
      plural(liq.changeDays, ['den', 'dny', 'dní'], ['day', 'days'])
    : t('Cenové změny za 30 dní', 'Price moves in 30 days') + ' · ' + f(liq.moves30);
  const tip = t('Podle cen nejaktivnějšího tisku karty. Počet prodejů neznáme.',
    'Based on prices for the most active printing. Sales volume is unknown.');
  return '<span class="chip liq-chip" title="' + e(tip) + '">' +
    icon(trend && liq.change30 < 0 ? 'downtrend' : trend && liq.change30 > 0 ? 'up' : 'tag', 12) + e(text) + '</span>';
}

function tileValue(c) {
  // Sorted by price: the tile shows the very price the order used (server/catalog.mjs sortPrice).
  if (c.sort_price)
    return (
      '<span class="tile-price" title="' +
      e([c.sort_price.label, c.sort_price.provider, money(c.sort_price.amount, c.sort_price.currency)].filter(Boolean).join(' · ')) +
      '">' +
      e(approx(c.sort_price.amount, c.sort_price.currency, { short: true })) +
      '</span>'
    );
  // Sorted by Czech shop offers: the offer when there is one, the usual price otherwise.
  if (c.ask_czk != null)
    return '<span class="tile-price">' + e(approx(c.ask_czk, 'CZK', { short: true })) + '</span>';
  const summary = summaryPrice(c.quotes || [], {
    lang: state.lang,
    currency: sourceCurrency(),
  });
  if (summary.kind === 'unavailable') return '';
  return (
    '<span class="tile-price" title="' +
    e(
      summary.label +
        ' · ' +
        summary.printLabel +
        (summary.condition ? ' · ' + summary.condition : '') +
        ' · ' +
        summary.amountText,
    ) +
    '">' +
    e(approx(summary.amount, summary.currency, { short: true })) +
    '</span>'
  );
}

/**
 * Card tile: picture, then name and one line with the price and the number. opts: { album, dim,
 * quick, pull, missing: [printings], index, bare: the set is said above the list, so only the number }. The tile is one link; the actions are sibling
 * buttons laid over the picture (shown on hover, "+" always on touch; a long press lists them all,
 * tile-menu.js).
 */
export function cardTile(c, opts = {}) {
  const owned = c.copies > 0;
  const complete = c.printings > 0 && (c.owned_prints || 0) >= c.printings;
  // Owned printings, on cards the collector has (or in the list of missing printings). One printing
  // says nothing ("1/1"), and "0/4" on a card not owned is noise.
  const printsTitle = t('Máš ', 'Owned ') + f(c.owned_prints || 0) + ' / ' + f(c.printings || 0) + ' ' + t('tisků', 'printings');
  const prints =
    c.printings === 0
      ? '<span class="tile-prints" title="' +
        e(t('Tisk čeká na ověření', 'Printing awaiting review')) +
        '">' +
        t('ověřuje se', 'in review') +
        '</span>'
      : c.printings > 1 && (owned || opts.missing)
        ? '<span class="tile-prints' +
          (complete ? ' is-complete' : owned ? ' is-partial' : '') +
          '" title="' +
          e(printsTitle) +
          '">' +
          f(c.owned_prints || 0) +
          '/' +
          f(c.printings) +
          '</span>'
        : '';
  const missing = opts.missing?.length
    ? '<div class="tile-missing">' +
      opts.missing
        .map((p) => {
          const text = e(p.variant) + (p.edition ? ' · ' + e(p.edition) : '');
          return /^https:\/\//.test(p.source || '')
            ? '<a class="mini-chip" target="_blank" rel="noreferrer" href="' +
                e(p.source) +
                '" title="' +
                e(t('Doklad zařazení tisku', 'Why this printing is expected')) +
                '">' +
                text +
                icon('external', 11) +
                '</a>'
            : '<span class="mini-chip">' + text + '</span>';
        })
        .join('') +
      '</div>'
    : '';
  const pull = opts.pull
    ? action(
        'quick-pull',
        icon('pack', 18),
        'tile-add tile-pull',
        'data-id="' +
          e(c.id) +
          '" aria-label="' +
          e(t('Vylosoval jsem: ', 'I pulled: ') + c.name) +
          '" title="' +
          e(t('Vylosoval jsem', 'I pulled this')) +
          '"',
      )
    : '';
  const actions =
    opts.quick || opts.pull
      ? '<div class="tile-actions">' +
        pull +
        (opts.quick
          ? action(
              'quick-add',
              icon('plus', 16),
              'tile-add',
              'data-id="' +
                e(c.id) +
                '" aria-label="' +
                e(t('Přidat do sbírky: ', 'Add to collection: ') + c.name) +
                '"',
            )
          : '') +
        '</div>'
      : '';
  const priceHtml = tileValue(c);
  return (
    '<article class="tile' +
    (owned ? ' is-owned' : '') +
    (opts.dim && !owned ? ' is-dim' : '') +
    '" data-tier="' +
    tier(c.rarity) +
    '" style="--i:' +
    Math.min(opts.index || 0, 16) +
    '"><a class="tile-link" href="' +
    e(href('card', { id: c.id, album: opts.album || undefined })) +
    '"><div class="tile-art">' +
    photo(c) +
    '<span class="tile-shine" aria-hidden="true"></span>' +
    (owned
      ? '<span class="tile-qty" title="' +
        e(t('Kusů ve sbírce', 'Copies owned')) +
        '">' +
        f(c.copies) +
        '×</span>'
      : '') +
    prints +
    '</div><div class="tile-body"><b class="tile-name" title="' +
    e(c.name) +
    '">' +
    e(c.name) +
    '</b><span class="tile-line">' +
    (priceHtml || '<span class="tile-price is-none">—</span>') +
    '<span class="tile-num">' +
    e(opts.bare ? (c.number ? '#' + c.number : '') : [c.code, c.number].filter(Boolean).join(' · ')) +
    '</span></span></div></a>' +
    missing +
    actions +
    '</article>'
  );
}
export const grid = (items, cls = '') =>
  '<div class="card-grid ' + cls + '">' + items.join('') + '</div>';

/* ---------- Layout ---------- */
/** Page header: optional back link, title, one supporting line and actions. */
/* ---------- First-run tips ---------- */
// One short sentence under a page title that tells a newcomer what the screen is for. A tip can
// be closed on its own, or all tips switched off (Profile → Settings); both stay in this browser.
const tipsClosed = () => {
  try {
    return new Set(JSON.parse(localStore('poke-tips-closed') || '[]'));
  } catch {
    return new Set();
  }
};
export const tipsOn = () => localStore('poke-tips') !== 'off';
/** Switching tips back on also brings back the ones closed one by one. */
export function setTips(on) {
  localStore('poke-tips', on ? null : 'off');
  if (on) localStore('poke-tips-closed', null);
}
/* ---------- Japanese cards ---------- */
// Japanese cards are part of the main catalogue (server/jp-catalogue.mjs) but stay in the
// background until switched on in Profile → Settings: off, Japanese sets sit in a collapsed
// section at the end of Expansions, search shows them in their own group after English results,
// and they never count in Missing, set completion, value or stats. On, every API request carries
// X-Pokelandia-Jp: 1 and they are part of everything. Like tips, it is kept in this browser.
export const jpOn = () => localStore('poke-jp') === '1';
export function setJp(on) {
  localStore('poke-jp', on ? '1' : null);
}
// A tip is a first-run hint: it shows on the first visit of its screen and stays for the rest of
// that session (a re-render or a step back keeps it), then never again on this device.
const tipsSeen = new Set();
const keepClosed = (key) => localStore('poke-tips-closed', JSON.stringify([...tipsClosed().add(key)]));
/** Closed with its ×: gone at once, also for the rest of this session. */
export function closeTip(key) {
  tipsSeen.delete(key);
  keepClosed(key);
}
/** tip('collection', 'Plain sentence') → HTML, or '' when the tip is closed or tips are off. */
export function tip(key, text) {
  if (!text || !tipsOn() || (tipsClosed().has(key) && !tipsSeen.has(key))) return '';
  if (!tipsSeen.has(key)) {
    tipsSeen.add(key);
    keepClosed(key);
  }
  return (
    '<p class="tip" data-tip="' +
    e(key) +
    '">' +
    icon('sparkles', 16) +
    '<span>' +
    text +
    '</span><button type="button" class="tip-x" data-action="tip-close" data-key="' +
    e(key) +
    '" aria-label="' +
    t('Skrýt radu', 'Hide tip') +
    '" title="' +
    t('Skrýt radu', 'Hide tip') +
    '">' +
    icon('x', 14) +
    '</button></p>'
  );
}

/** Page header. `hint` is [key, sentence]: a closable first-run tip shown under the title. */
export function pageHead({ title, sub = '', actions = '', back = null, eyebrow = '', hint = null }) {
  return (
    '<header class="page-head">' +
    (back
      ? anchor(back[0], back[1] || {}, icon('left', 18) + '<span>' + e(back[2]) + '</span>', 'back-link')
      : '') +
    '<div class="page-head-row"><div class="page-title">' +
    (eyebrow ? '<span class="eyebrow">' + eyebrow + '</span>' : '') +
    '<h1>' +
    e(title) +
    '</h1>' +
    (sub ? '<p>' + sub + '</p>' : '') +
    '</div>' +
    (actions ? '<div class="page-actions">' + actions + '</div>' : '') +
    '</div>' +
    (hint ? tip(hint[0], hint[1]) : '') +
    '</header>'
  );
}
/** Legacy signature kept for small modules: header(label, title, desc, extra). */
export const header = (_label, title, desc = '', extra = '') =>
  pageHead({ title, sub: e(desc), actions: extra });
export const section = (title, link = '', cls = '') =>
  '<div class="section-head ' + cls + '"><h2>' + title + '</h2>' + link + '</div>';
export const more = (name, q, text) =>
  anchor(name, q, '<span>' + text + '</span>' + icon('right', 16), 'link-more');
/** Segmented navigation; items: [routeName, query, label, active, count?]. */
export const segmented = (items, aria = '') =>
  '<nav class="segmented" aria-label="' +
  e(aria) +
  '">' +
  items
    .map(([n, q, text, active, count]) =>
      anchor(
        n,
        q,
        '<span>' + text + '</span>' + (count != null ? '<b>' + f(count) + '</b>' : ''),
        active ? 'is-active' : '',
        active ? 'aria-current="page"' : '',
      ),
    )
    .join('') +
  '</nav>';
/** Circular progress. */
export function ring(part, total, size = 56, caption = '') {
  const r = 16,
    c = 2 * Math.PI * r,
    v = total ? Math.min(1, part / total) : 0;
  return (
    '<span class="ring" style="--size:' +
    size +
    'px" role="img" aria-label="' +
    e((caption ? caption + ' ' : '') + pct(part, total)) +
    '"><svg viewBox="0 0 40 40" aria-hidden="true"><circle class="ring-track" cx="20" cy="20" r="' +
    r +
    '"/><circle class="ring-value" cx="20" cy="20" r="' +
    r +
    '" stroke-dasharray="' +
    c.toFixed(2) +
    '" style="--offset:' +
    (c * (1 - v)).toFixed(2) +
    ';--full:' +
    c.toFixed(2) +
    '"/></svg><b aria-hidden="true">' +
    (v > 0 && v < 0.1
      ? new Intl.NumberFormat(state.lang, { maximumFractionDigits: 1 }).format(v * 100)
      : Math.floor(v * 100)) +
    '<small>%</small></b></span>'
  );
}
export const bar = (part, total, aria = '') =>
  '<span class="bar" role="progressbar" aria-label="' +
  e(aria) +
  '" aria-valuemin="0" aria-valuemax="' +
  Math.max(1, total) +
  '" aria-valuenow="' +
  part +
  '"><i style="--w:' +
  (total ? Math.min(100, (100 * part) / total) : 0).toFixed(2) +
  '%"></i></span>';
export const stat = (ic, caption, value, link) =>
  (link ? '<a class="stat" href="' + e(href(...link)) + '">' : '<div class="stat">') +
  '<span class="stat-icon">' +
  icon(ic, 18) +
  '</span><span class="stat-value">' +
  value +
  '</span><span class="stat-label">' +
  caption +
  '</span>' +
  (link ? '</a>' : '</div>');
export const skeleton = (kind = 'grid') =>
  '<div class="skeleton-page" aria-hidden="true"><div class="sk sk-title"></div><div class="sk sk-line"></div>' +
  (kind === 'grid'
    ? '<div class="card-grid">' + '<div class="sk sk-tile"></div>'.repeat(8) + '</div>'
    : '<div class="sk sk-block"></div><div class="sk sk-block"></div>') +
  '</div>';
export const pager = (name, q, page, pages) =>
  pages > 1
    ? '<nav class="pager" aria-label="' +
      t('Stránkování', 'Pagination') +
      '">' +
      (page > 1
        ? anchor(
            name,
            { ...q, page: page - 1 },
            icon('left', 18),
            'icon-btn',
            'aria-label="' + t('Předchozí', 'Previous') + '"',
          )
        : '<span class="icon-btn is-placeholder" aria-hidden="true"></span>') +
      '<span class="pager-label">' +
      f(page) +
      ' / ' +
      f(pages) +
      '</span>' +
      (page < pages
        ? anchor(
            name,
            { ...q, page: page + 1 },
            icon('right', 18),
            'icon-btn',
            'aria-label="' + t('Další', 'Next') + '"',
          )
        : '<span class="icon-btn is-placeholder" aria-hidden="true"></span>') +
      '</nav>'
    : '';
export const setLogo = (set) => {
  if (!set) return '';
  const src = state.featured?.logos?.[set.id] || set.logo;
  return src
    ? '<img loading="lazy" decoding="async" src="' + e(src) + '" alt="">'
    : '<span class="set-code">' + icon('layers', 18) + '<b>' + e(set.code) + '</b></span>';
};
let symbolSets = null,
  symbolIndex = new Map();
/** Symbol asset of a set object or set id ('' when none is published). */
export function symbolOf(set) {
  if (set && typeof set === 'object' && set.symbol !== undefined) return set.symbol;
  if (symbolSets !== state.opts.sets) {
    symbolSets = state.opts.sets;
    symbolIndex = new Map(symbolSets.map((s) => [s.id, s.symbol || '']));
  }
  return symbolIndex.get(typeof set === 'object' ? set?.id : set) || '';
}
/** Expansion symbol shown next to a set name; a set placeholder where none is published. */
export function setSymbol(set, size = 20) {
  const src = symbolOf(set);
  return (
    '<span class="set-sym' +
    (src ? '' : ' is-ph') +
    '" style="--sym:' +
    size +
    'px" aria-hidden="true">' +
    (src ? '<img loading="lazy" decoding="async" src="' + e(src) + '" alt="">' : icon('layers', Math.round(size * 0.7))) +
    '</span>'
  );
}

/** The native app shares links pointing to its configured web server. */
export const publicUrl = (path) => (globalThis.RarityfolioNative?.base || location.origin) + path;

/** Membership is server-owned. In beta a preference is a revocable survey response only. */
const size = (n) => new Intl.NumberFormat(state.lang, { maximumFractionDigits: 1 }).format(n / (n >= 2 ** 30 ? 2 ** 30 : 2 ** 20)) + (n >= 2 ** 30 ? ' GB' : ' MB');
export const interestKey = (s) => 'rf-interest-hide-' + state.user?.id + '-' + (s.used >= s.quota ? 'full' : 'week');
export function premiumSurvey(s, compact = false) {
  if (!s.beta || s.plan === 'premium' || !state.user?.member || globalThis.RarityfolioNative) return '';
  const full = s.failedUpload || s.used >= s.quota;
  if (compact && (s.interest || (!full && !s.trialEnded) || localStore(interestKey(s)))) return '';
  const heading = full ? t('Na další soubor už není dost místa', 'Not enough room for this upload') :
    s.trialEnded ? t('První týden je za tebou', 'Your first week is complete') : t('Chceš víc místa?', 'Need more space?');
  const subtitle = full ? t('Pro další soubory uvolni místo. Zájem o Premium limit v betě nezvýší.', 'Free up space to upload more files. Expressing interest does not increase the beta limit.') :
    t('Zdarma ti zůstává ', 'Keep ') + size(s.quota) + t(', všechny skeny, stejná kvalita fotek a export.', ' for free, with scanning, unchanged photo quality and export.');
  const choice = (value, label) => action('premium-interest', label,
    'btn btn-secondary btn-sm', 'data-value="' + value + '" aria-pressed="' + (s.interest === value) + '"');
  return '<section class="rf-survey' + (compact ? ' panel' : '') + '" data-premium-survey' + (compact ? ' data-compact' : '') + '>' +
    '<strong>' + heading + '</strong><p>' + subtitle + '</p>' +
    '<p><b>Premium · ' + size(s.plusQuota) + '</b> · ' + t('Která cena by ti vyhovovala?', 'Which price would work for you?') + '</p>' +
    '<p class="muted">' + t('Jen nezávazný průzkum. Nic neplatíš a nevzniká předplatné.', 'Non-binding beta survey. No charge or subscription.') + '</p>' +
    '<div class="rf-survey-actions">' +
    choice('monthly', t('79 Kč měsíčně', 'CZK 79 monthly')) + choice('yearly', t('690 Kč ročně', 'CZK 690 yearly')) +
    (s.interest ? action('premium-interest', t('Odvolat zájem', 'Withdraw interest'), 'btn btn-ghost btn-sm', 'data-value="cancel"') :
      compact ? action('premium-dismiss', t('Pokračovat zdarma', 'Continue free'), 'btn btn-ghost btn-sm', 'data-key="' + e(interestKey(s)) + '"') : '') +
    '</div><p role="status">' + (s.interest ? t('Zájem uložen. Volbu můžeš změnit v profilu.', 'Preference saved. You can change it in your profile.') : '') + '</p></section>';
}

export function storagePanel(s, profile = false) {
  const ratio = s.used / s.quota;
  const usage = size(s.used) + ' / ' + size(s.quota);
  const notice = ratio >= 1
    ? t('Limit je vyčerpaný. Položky bez souborů i export zůstávají dostupné.', 'Storage is full. Adding items without files and exporting still work.')
    : ratio >= 0.8 ? t('Zbývá nanejvýš pětina místa.', 'At most a fifth of your storage is left.') : '';
  const names = { personal: t('Vlastní sbírky', 'Personal collections'), cards: t('Fotky karet', 'Card photos'), grading: t('Hodnocení', 'Grading'), lots: t('Nabídky', 'Listings') };
  const details = Object.entries(s.breakdown || {}).filter(([,n])=>n>0).map(([k,n])=>names[k]+' '+size(n)).join(' · ');
  return '<section class="rf-storage' + (profile ? ' panel' : '') + '">' +
    '<strong>' + t('Moje úložiště', 'My storage') + ' · ' + (s.plan === 'premium' ? 'Premium' : t('Zdarma', 'Free')) + '</strong>' +
    '<span>' + e(usage) + '</span><progress max="1" value="' + Math.min(1, ratio) + '" aria-label="' + e(usage) + '"></progress>' +
    (details ? '<small class="muted">' + e(details) + '</small>' : '') +
    (notice ? '<strong>' + notice + '</strong>' : '') +
    (s.trialUntil && s.beta ? '<p>' + t('První týden končí ', 'Your first week ends on ') + e(new Date(s.trialUntil).toLocaleString(state.lang)) +
      t('. Limit platí od začátku. Potom můžeš dál sbírat zdarma ve stejné kvalitě.', '. The storage limit applies from day one. Continue free afterwards at the same quality.') + '</p>' : '') +
    (profile ? premiumSurvey(s) : ratio >= 0.8 ? anchor('profile', {}, t('Spravovat úložiště', 'Manage storage'), 'btn btn-secondary btn-sm') : '') + '</section>';
}

// A separate dialog keeps an in-progress item or capture form mounted underneath it.
async function showUploadLimit(owner) {
  const page = location.hash;
  const s = await api('v2/collection/storage', undefined, {timeout: 5000});
  if (page !== location.hash || state.user?.id !== owner || document.querySelector('#rf-limit') || !s.beta || s.plan === 'premium') return;
  const d = document.createElement('dialog');
  d.id = 'rf-limit';
  d.setAttribute('aria-label', t('Limit úložiště', 'Storage limit'));
  d.innerHTML = '<div class="panel"><p>' + t('Volné místo', 'Space left') + ' · ' + e(size(Math.max(0, s.quota - s.used))) +
    '</p>' + premiumSurvey({...s, failedUpload:true}) +
    '<form method="dialog"><button class="btn btn-ghost" autofocus>' + t('Vrátit se k úpravám', 'Back to editing') + '</button></form></div>';
  function leave() { d.close(); }
  d.addEventListener('close', () => { window.removeEventListener('hashchange', leave); d.remove(); }, { once:true });
  document.body.append(d);
  window.addEventListener('hashchange', leave, { once:true });
  d.showModal();
}
