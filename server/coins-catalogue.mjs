// Coin catalogue of the Coins collection (design/SBIRKY-VRSTVY.md, kap. 8 a F4), offline.
// data/coins-catalog.json.gz is built by scripts/coins-catalog.mjs from free sources:
//   types  Wikidata (CC0): coin types of every country (~240) that carry a Numista N#
//   sets   ČNB: Czech commemorative coins since 1993 and Czechoslovak 1953–1992 with mintages;
//          ECB: €2 commemorative coins by year
// Nothing is fetched at run time. Numista (API key, 2 000 requests a month) will only be asked by N#
// for details of a type someone opened; the answer goes to the catalog_refs table (migration 21).
//
// A coin picked from the catalogue is stored on the item as catalog_ref:
//   wd:Q12345      a Wikidata coin type        numista:12345  a Numista type
//   cnb:200-1994-II a ČNB commemorative coin   ecb:2024-LT-1  a €2 commemorative coin
// Images: none here. Numista and ECB images have no stated licence for reuse; Commons images of
// Czech circulation coins are free (zákon 121/2000 Sb., § 3 a)) and can be added per file later.
import { readFileSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { register } from './v2/routes.mjs';
import { cached } from './numista.mjs';

const FILE = new URL('../data/coins-catalog.json.gz', import.meta.url);
// Series of national mints (U.S. Mint, Royal Mint, Royal Canadian Mint, Royal Australian Mint) with
// mintages from Wikipedia's tables, from scripts/coin-sets-mints.mjs.
const MINTS_FILE = new URL('../data/coin-sets-mints.json', import.meta.url);
export const REF = /^(wd:Q\d{1,12}|numista:\d{1,9}|cnb:[\w.~-]{3,40}|ecb:\d{4}-[A-Z]{2}-\d{1,2}|(usm|rm|rcm|ram):[a-z0-9]{2,5}-\d{4}-\d{1,2})$/;
export const numistaUrl = (n) => 'https://en.numista.com/catalogue/pieces' + n + '.html';

/** Country names as the collector writes them into the item (the Country field). */
export const COUNTRY = {
  CZ: ['Česko', 'Czechia'], CS: ['Československo', 'Czechoslovakia'], SK: ['Slovensko', 'Slovakia'],
  AD: ['Andorra', 'Andorra'], AT: ['Rakousko', 'Austria'], BE: ['Belgie', 'Belgium'], BG: ['Bulharsko', 'Bulgaria'],
  HR: ['Chorvatsko', 'Croatia'], CY: ['Kypr', 'Cyprus'], EE: ['Estonsko', 'Estonia'], FI: ['Finsko', 'Finland'],
  FR: ['Francie', 'France'], DE: ['Německo', 'Germany'], GR: ['Řecko', 'Greece'], IE: ['Irsko', 'Ireland'],
  IT: ['Itálie', 'Italy'], LV: ['Lotyšsko', 'Latvia'], LT: ['Litva', 'Lithuania'], LU: ['Lucembursko', 'Luxembourg'],
  MT: ['Malta', 'Malta'], MC: ['Monako', 'Monaco'], NL: ['Nizozemsko', 'Netherlands'], PT: ['Portugalsko', 'Portugal'],
  SM: ['San Marino', 'San Marino'], SI: ['Slovinsko', 'Slovenia'], ES: ['Španělsko', 'Spain'], VA: ['Vatikán', 'Vatican City'],
  EU: ['Eurozóna (společná emise)', 'Euro area (joint issue)'],
};
/** The UI language of a request: any two-letter code ("de", "ja"); English when none is given. */
export const langOf = (lang) => (/^[a-z]{2}$/.test(String(lang || '')) ? String(lang) : 'en');
const regions = new Map();
/** Intl's name of an ISO 3166 region in that language, or null (historic states, unknown codes). */
function intlRegion(code, lang) {
  if (!/^[A-Z]{2}$/.test(code) || code === 'CS' || code === 'EU') return null;
  let d = regions.get(lang);
  if (d === undefined) {
    try {
      d = new Intl.DisplayNames([lang], { type: 'region', fallback: 'none' });
    } catch {
      d = null;
    }
    regions.set(lang, d);
  }
  try {
    return d?.of(code) || null;
  } catch {
    return null;
  }
}
/**
 * A country's name in the UI language: Czech and English from the list above or the catalogue
 * (Wikidata labels); any other language from Intl.DisplayNames, else the English name.
 */
export const countryName = (code, lang = 'en') => {
  lang = langOf(lang);
  const i = lang === 'cs' ? 0 : 1;
  if (lang !== 'cs' && lang !== 'en') {
    const own = intlRegion(code, lang);
    if (own) return own;
  }
  return COUNTRY[code]?.[i] || catalogue().countries[code]?.[i] || code;
};
// Languages whose country names search understands ("Deutschland", "Allemagne", "Niemcy").
const SEARCH_LANGS = ['en', 'cs', 'sk', 'de', 'fr', 'es', 'it', 'pt', 'pl', 'nl', 'hu', 'sv', 'da', 'fi', 'no', 'ru', 'uk', 'ja', 'zh', 'ko'];
let countryWords = null;
/** Country codes whose name in any of SEARCH_LANGS contains the folded word. */
function countriesMatching(w) {
  if (!countryWords) {
    countryWords = [];
    const cat = catalogue();
    for (const code of new Set([...Object.keys(cat.countries), ...Object.keys(COUNTRY)])) {
      const names = new Set([code, ...(COUNTRY[code] || []), ...(cat.countries[code] || [])]);
      for (const l of SEARCH_LANGS) names.add(intlRegion(code, l) || '');
      countryWords.push([code, fold([...names].join(' | '))]);
    }
  }
  const out = new Set();
  if (w.length < 3) return out;
  for (const [code, hay] of countryWords) if (hay.includes(w)) out.add(code);
  return out;
}
/** The unit shown with the face value (items.face_unit). */
export const UNIT = { CZK: 'Kč', CSK: 'Kčs', SKK: 'Sk', EUR: '€', USD: '$', GBP: '£', CAD: '$', AUD: '$' };
// Written with the symbol first, as the currency's own country writes it: "$0.25", "£0.50".
const SYMBOL_FIRST = new Set(['USD', 'GBP', 'CAD', 'AUD']);
/** Who publishes a set's list (shown as its source). */
export const PUBLISHER = { cnb: 'ČNB', ecb: 'ECB', usm: 'U.S. Mint', rm: 'Royal Mint', rcm: 'Royal Canadian Mint', ram: 'Royal Australian Mint' };

let cat = null;
export function catalogue() {
  if (cat) return cat;
  if (!existsSync(FILE)) return (cat = { types: [], sets: [], byRef: new Map(), countries: {}, version: 0 });
  const raw = JSON.parse(gunzipSync(readFileSync(FILE)));
  const byRef = new Map();
  const coins = [];
  for (const [ref, numista, country, title, value, currency, diameter, weight] of raw.types) {
    const c = { ref, numista, country, title, value, currency, diameter, weight, year: null, kind: 'type' };
    byRef.set(ref, c);
    coins.push(c);
  }
  const sets = raw.sets.map((s) => {
    const refs = [];
    for (const row of s.coins) {
      const c =
        s.country === 'EU'
          ? { ref: row[0], value: row[1], year: row[2], country: row[3], title: row[4], mintage: row[5], issued: row[6], currency: 'EUR', numista: null }
          : { ref: row[0], value: row[1], year: row[2], order: row[3], title: row[4], mintage: row[5], proof: row[6], numista: row[7], country: s.country, currency: s.currency };
      c.kind = 'commemorative';
      c.set = s.key;
      if (c.numista) {
        // A paired Wikidata type lends its measurements.
        const t = coins.find((x) => x.kind === 'type' && x.numista === c.numista);
        if (t) Object.assign(c, { diameter: t.diameter, weight: t.weight, type: t.ref });
      }
      byRef.set(c.ref, c);
      coins.push(c);
      refs.push(c.ref);
    }
    return { key: s.key, name: s.name, country: s.country, currency: s.currency, source: s.source, by: PUBLISHER[s.key.split('-')[0]] || null, refs };
  });
  if (existsSync(MINTS_FILE)) {
    for (const s of JSON.parse(readFileSync(MINTS_FILE, 'utf8')).sets) {
      const refs = [];
      for (const [ref, year, order, title, value, mintage] of s.coins) {
        const c = { ref, value: value ?? s.value, year, order: String(order), title, mintage: mintage ?? null, country: s.country, currency: s.currency, numista: null, kind: 'commemorative', set: s.key, setName: s.name[1] };
        byRef.set(ref, c);
        coins.push(c);
        refs.push(ref);
      }
      sets.push({ key: s.key, name: s.name, country: s.country, currency: s.currency, source: s.source, by: PUBLISHER[s.key.split('-')[0]] || null, data: /wikipedia\.org/.test(s.source) ? 'Wikipedia' : null, refs });
    }
  }
  return (cat = { version: raw.version, created: raw.created, countries: raw.countries || {}, types: coins, sets, byRef });
}

const fold = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

/** What the client gets for one catalogue coin: ready to fill the item form. */
export function coinView(c, lang = 'en') {
  lang = langOf(lang);
  return {
    ref: c.ref,
    // €2 coins: the ECB's feature is a long English sentence, so the title is "2 € Lithuania 2024".
    title: c.ref.startsWith('ecb:')
      ? '2 € ' + countryName(c.country, lang) + ' ' + c.year
      : c.kind === 'commemorative'
        ? (c.value != null ? valueText(c, lang) + ' ' : '') + c.title + (c.year ? ' (' + c.year + ')' : '')
        : c.title,
    name: c.title,
    country: countryName(c.country, lang),
    code: c.country,
    value: c.value,
    unit: UNIT[c.currency] || c.currency,
    year: c.year,
    diameter: c.diameter ?? null,
    weight: c.weight ?? null,
    mintage: c.mintage ?? null,
    proof: c.proof ?? null,
    issued: c.issued ?? null,
    numista: c.numista ?? null,
    numista_url: c.numista ? numistaUrl(c.numista) : null,
    set: c.set ?? null,
    kind: c.kind,
  };
}
/** The face value as the UI language writes numbers ("1,000 Kč" in English, "1 000 Kč" in Czech). */
const valueText = (c, lang = 'en') => {
  if (c.value == null) return '';
  if (SYMBOL_FIRST.has(c.currency))
    try {
      return new Intl.NumberFormat(langOf(lang), { style: 'currency', currency: c.currency, currencyDisplay: 'narrowSymbol', minimumFractionDigits: c.value % 1 ? 2 : 0 }).format(c.value);
    } catch {}
  let n;
  try {
    n = c.value.toLocaleString(langOf(lang));
  } catch {
    n = String(c.value);
  }
  return n + ' ' + (UNIT[c.currency] || c.currency);
};

/**
 * Search: every word of q must be found in the title, the country (in ~20 languages) or the face value; a number
 * between 1000 and 2100 also matches the year. Commemorative coins of ČNB/ECB first when they match
 * the year; at most `limit` results.
 */
export function searchCoins({ q = '', country = '', limit = 25 } = {}) {
  const { types } = catalogue();
  const words = fold(q).split(/[\s,]+/).filter(Boolean).slice(0, 8);
  const cc = String(country || '').toUpperCase();
  const byWord = {};
  const out = [];
  for (const c of types) {
    if (cc && c.country !== cc) continue;
    const hay = c.hay ??= fold(c.title + ' ' + (c.setName ? c.setName + ' ' : '') + countryName(c.country, 'cs') + ' ' + countryName(c.country, 'en') + ' ' + c.country + ' ' + (UNIT[c.currency] || '') + ' ' + (c.currency || '') + (c.currency === 'EUR' ? ' euro' : ''));
    let ok = true;
    let score = 0;
    for (const w of words) {
      const n = Number(w.replace(',', '.'));
      if (Number.isFinite(n) && w !== '') {
        if (c.year === n) score += 3;
        else if (c.value === n) score += 2;
        else if (hay.includes(w)) score += 1;
        // Most types carry no year (Wikidata rarely has one): a year asks only of coins that have one.
        else if (n >= 1000 && n <= 2100 && Number.isInteger(n) && c.year == null) score += 0;
        else ok = false;
      } else if (c.currency && fold(c.currency).startsWith(w.slice(0, 4)) && w.length > 2) score += 4;
      else if (hay.includes(w)) score += hay.split(/[^a-z0-9]+/).includes(w) ? 2 : 1;
      // The country in another language: "Deutschland 2 mark", "Japon 100 yen".
      else if ((byWord[w] ??= countriesMatching(w)).has(c.country)) score += 1;
      else ok = false;
      if (!ok) break;
    }
    if (ok) out.push([score + (c.kind === 'commemorative' ? 0.5 : 0), c]);
  }
  out.sort((a, b) => b[0] - a[0] || (a[1].year ?? 0) - (b[1].year ?? 0) || (a[1].value ?? 0) - (b[1].value ?? 0));
  return { total: out.length, coins: out.slice(0, Math.min(Number(limit) || 25, 50)).map(([, c]) => c) };
}

export const coinByRef = (ref) => catalogue().byRef.get(ref) || null;

register({
  'GET coins/catalog': {
    auth: 'user',
    fn: ({ q }) => {
      const r = searchCoins({ q: String(q.q || '').slice(0, 80), country: q.country, limit: q.limit });
      return { total: r.total, coins: r.coins.map((c) => coinView(c, q.lang)) };
    },
  },
  'GET coins/coin': {
    auth: 'user',
    fn: ({ q }) => {
      const ref = String(q.ref || '');
      const c = coinByRef(ref);
      if (c) return { coin: coinView(c, q.lang) };
      // A coin found through the Numista search: its N# (and the title, once someone loaded it).
      const n = /^numista:(\d{1,9})$/.exec(ref)?.[1];
      if (!n) return { coin: null };
      return { coin: { ref, numista: Number(n), numista_url: numistaUrl(n), title: cached(n)?.title || 'N# ' + n, kind: 'numista' } };
    },
  },
});
