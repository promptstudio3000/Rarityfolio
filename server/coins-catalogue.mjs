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

// Subjects of ČNB coins in other languages (data/coin-titles.json, keyed by the Czech title):
// "Hrad Veveří" reads "Veveří Castle", "Burg Eichhorn"…; personal names stay as they are.
const TITLES_FILE = new URL('../data/coin-titles.json', import.meta.url);
let titles = null;
const titleMap = () => (titles ??= existsSync(TITLES_FILE) ? JSON.parse(readFileSync(TITLES_FILE, 'utf8')).titles : {});
/** A catalogue coin's subject in the UI language: Czech as ČNB writes it, else the translation, else English. */
export function coinTitle(c, lang = 'en') {
  lang = langOf(lang);
  if (lang === 'cs' || !c.ref?.startsWith('cnb:')) return c.title;
  const t = titleMap()[c.title];
  return t?.[lang] || t?.en || c.title;
}
// Series names: { cs, en } from the catalogue; other languages by pattern ("Commemorative 200 Kč").
const SET_WORDS = {
  de: { c: 'Gedenkmünzen', g: 'Goldene Gedenkmünzen', e: '2-€-Gedenkmünzen', d: 'Tschechische Golddukaten' },
  es: { c: 'Conmemorativas', g: 'Conmemorativas de oro', e: '2 € conmemorativas', d: 'Ducados de oro checos' },
  fr: { c: 'Commémoratives', g: 'Commémoratives en or', e: '2 € commémoratives', d: 'Ducats d’or tchèques' },
  it: { c: 'Commemorative', g: 'Commemorative d’oro', e: '2 € commemorative', d: 'Ducati d’oro cechi' },
  pl: { c: 'Okolicznościowe', g: 'Złote okolicznościowe', e: 'Okolicznościowe 2 €', d: 'Czeskie złote dukaty' },
  ja: { c: '記念硬貨', g: '記念金貨', e: '2ユーロ記念硬貨', d: 'チェコ金ドゥカート' },
};
const MINT_SETS = {
  '50 State Quarters': ['50-Staaten-Quarter', 'Quarters de los 50 estados', 'Quarters des 50 États', 'Quarter dei 50 Stati', 'Ćwierćdolarówki 50 stanów', '50州25セント硬貨'],
  'America the Beautiful Quarters': ['America-the-Beautiful-Quarter', 'Quarters America the Beautiful', 'Quarters America the Beautiful', 'Quarter America the Beautiful', 'Ćwierćdolarówki America the Beautiful', 'アメリカ・ザ・ビューティフル25セント硬貨'],
  'American Women Quarters': ['American-Women-Quarter', 'Quarters American Women', 'Quarters American Women', 'Quarter American Women', 'Ćwierćdolarówki American Women', 'アメリカン・ウィメン25セント硬貨'],
  'Presidential $1 Coins': ['Präsidenten-Dollars', 'Dólares presidenciales', 'Dollars présidentiels', 'Dollari presidenziali', 'Dolary prezydenckie', '大統領1ドル硬貨'],
  'London 2012 Olympic 50p': ['Olympia-50p London 2012', '50p olímpicas Londres 2012', '50p olympiques Londres 2012', '50p olimpiche Londra 2012', 'Olimpijskie 50p Londyn 2012', 'ロンドン五輪50ペンス'],
  'Beatrix Potter 50p': ['Beatrix-Potter-50p', '50p Beatrix Potter', '50p Beatrix Potter', '50p Beatrix Potter', '50p Beatrix Potter', 'ビアトリクス・ポター50ペンス'],
  'Paddington 50p': ['Paddington-50p', '50p Paddington', '50p Paddington', '50p Paddington', '50p Paddington', 'パディントン50ペンス'],
  'Commemorative 50p': ['Gedenk-50p', '50p conmemorativas', '50p commémoratives', '50p commemorative', 'Okolicznościowe 50p', '記念50ペンス'],
  'Royal Shield of Arms': ['Königliches Wappenschild', 'Escudo de armas real', 'Bouclier des armoiries royales', 'Scudo delle armi reali', 'Królewska tarcza herbowa', '王室の盾の紋章'],
  'Canada 125 provincial quarters': ['Kanada-125-Provinz-Quarter', 'Quarters provinciales Canadá 125', 'Pièces de 25 cents des provinces Canada 125', 'Quarter delle province Canada 125', 'Ćwierćdolarówki prowincji Kanada 125', 'カナダ125周年州25セント硬貨'],
  'Commemorative and coloured $2': ['Gedenk- und Farbmünzen 2 $', '2 $ conmemorativas y coloreadas', '2 $ commémoratives et colorées', '2 $ commemorative e colorate', 'Okolicznościowe i kolorowe 2 $', '記念・カラー2ドル硬貨'],
  'Commemorative $1': ['Gedenk-1-$', '1 $ conmemorativas', '1 $ commémoratives', '1 $ commemorative', 'Okolicznościowe 1 $', '記念1ドル硬貨'],
  'Commemorative 50c': ['Gedenk-50c', '50c conmemorativas', '50c commémoratives', '50c commemorative', 'Okolicznościowe 50c', '記念50セント硬貨'],
};
const SET_LANGS = ['de', 'es', 'fr', 'it', 'pl', 'ja'];
/** A series name as [Czech, the UI language] for the client's t(): English unless a pattern above fits. */
export function setName(s, lang = 'en') {
  lang = langOf(lang);
  const [cs, en] = s.name;
  const w = SET_WORDS[lang];
  if (!w) return [cs, en];
  let m;
  if (en === 'Czech gold ducats') return [cs, w.d];
  if ((m = /^Gold commemorative (.+)$/.exec(en))) return [cs, lang === 'ja' ? m[1] + ' ' + w.g : w.g + ' ' + m[1]];
  if ((m = /^€2 commemoratives (\d{4})$/.exec(en))) return [cs, w.e + ' ' + m[1]];
  if ((m = /^Commemorative (\d[\d\s]* Kčs?)$/.exec(en))) return [cs, lang === 'ja' ? m[1] + ' ' + w.c : w.c + ' ' + m[1]];
  if ((m = /^(.+?)( \(.+\))?$/.exec(en)) && MINT_SETS[m[1]]) return [cs, MINT_SETS[m[1]][SET_LANGS.indexOf(lang)] + (m[2] || '')];
  return [cs, en];
}

const foldedCurrencies = new Map();
let cat = null;
export function catalogue() {
  if (cat) return cat;
  if (!existsSync(FILE)) return (cat = { types: [], sets: [], byRef: new Map(), countries: {}, version: 0 });
  const raw = JSON.parse(gunzipSync(readFileSync(FILE)));
  const byRef = new Map();
  const coins = [];
  const typesByNumista = new Map();
  for (const [ref, numista, country, title, value, currency, diameter, weight] of raw.types) {
    const c = { ref, numista, country, title, value, currency, diameter, weight, year: null, kind: 'type' };
    byRef.set(ref, c);
    if (numista && !typesByNumista.has(numista)) typesByNumista.set(numista, c);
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
        const t = typesByNumista.get(c.numista);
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
  for (const c of coins) if (c.currency && !foldedCurrencies.has(c.currency)) foldedCurrencies.set(c.currency, fold(c.currency));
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
        ? (c.value != null ? valueText(c, lang) + ' ' : '') + coinTitle(c, lang) + (c.year ? ' (' + c.year + ')' : '')
        : c.title,
    name: coinTitle(c, lang),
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
  const terms = words.map((w) => ({ w, n: Number(w.replace(',', '.')) }));
  const cc = String(country || '').toUpperCase();
  const byWord = {};
  const out = [];
  for (const c of types) {
    if (cc && c.country !== cc) continue;
    const hay = c.hay ??= fold(c.title + ' ' + (c.ref.startsWith('cnb:') ? Object.values(titleMap()[c.title] || {}).join(' ') + ' ' : '') + (c.setName ? c.setName + ' ' : '') + countryName(c.country, 'cs') + ' ' + countryName(c.country, 'en') + ' ' + c.country + ' ' + (UNIT[c.currency] || '') + ' ' + (c.currency || '') + (c.currency === 'EUR' ? ' euro' : ''));
    let ok = true;
    let score = 0;
    for (const { w, n } of terms) {
      if (Number.isFinite(n) && w !== '') {
        if (c.year === n) score += 3;
        else if (c.value === n) score += 2;
        else if (hay.includes(w)) score += 1;
        // Most types carry no year (Wikidata rarely has one): a year asks only of coins that have one.
        else if (n >= 1000 && n <= 2100 && Number.isInteger(n) && c.year == null) score += 0;
        else ok = false;
      } else if (w.length > 2 && c.currency && (foldedCurrencies.get(c.currency) || '').startsWith(w.slice(0, 4))) score += 4;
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
