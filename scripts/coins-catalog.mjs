#!/usr/bin/env node
// Coin catalogue for the Coins collection (design/SBIRKY-VRSTVY.md, kap. 8); read by server/coins-catalogue.mjs.
// Sources, all free and without a key:
//   Wikidata (CC0)   coin types of every country that carry a Numista ID (P10205):
//                    title, face value, diameter, weight. Every type has its Numista N# right away, so the
//                    Numista API is only asked by N# later (getType) and never searched (2 000 requests a month).
//   ČNB              mintages of Czech commemorative and bullion coins since 1993 and of Czechoslovak
//                    commemorative coins 1953–1992 (facts only: nominal, year, name, mintage). No images.
//   ECB              €2 commemorative coins by year (country, feature, volume, issue date). No images:
//                    the ECB states no licence for them.
// Output:
//   data/coins-catalog.json.gz  { version, created, sources, countries, types, sets }
//     countries: { code: [cs, en] }   code = ISO 3166 alpha-2, "CS" for Czechoslovakia, else the Wikidata Q id
//     types: [id, numista, country, title, value, currency, diameter, weight]
//            id "wd:Q…", value in the main unit for cents and haléře (0.5 for 50 haléřů), otherwise as on the coin;
//            currency CZK | CSK | SKK | EUR, elsewhere the unit as Wikidata's label names it ("Mark")
//     sets:  [{ key, name:[cs,en], country, currency, coins: [[id, value, year, order, name, mintStd, mintProof, numista|null]] }]
//            ČNB sets are grouped by nominal ("Pamětní 200 Kč"); id "cnb:200-1994-II". €2 sets by year; id "ecb:2024-LT-1".
//
// Usage: NODE_USE_ENV_PROXY=1 node scripts/coins-catalog.mjs [--out data/] [--countries CZ,CS,SK]  (all countries: ~10 min)
import { writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';

const arg = (name, dflt) => {
  const i = process.argv.indexOf('--' + name);
  return i > 0 ? process.argv[i + 1] : dflt;
};
const UA = { 'User-Agent': 'Rarityfolio/1.0 (coin catalogue build; contact via promptstudio3000 on GitHub)' };
// Wikidata's country items without an ISO code (P297) that stand for one: the Netherlands as a constituent
// country, the island of Ireland, the eurozone (joint issues, same "EU" as the €2 sets).
const COUNTRIES = { Q213: 'CZ', Q33946: 'CS', Q214: 'SK', Q55: 'NL', Q22890: 'IE', Q8268: 'EU' };
const CNB = 'https://www.cnb.cz/cs/bankovky-a-mince/numizmatika/';
const CNB_PAGES = {
  CZ: CNB + 'naklady-ceskych-pametnich-a-obchodnich-minci-od-roku-1993/',
  CS: CNB + 'naklady-ceskoslovenskych-pametnich-stribrnych-a-zlatych-minci-1953-1992/',
};
const ECB = 'https://www.ecb.europa.eu/euro/coins/comm/html/';
const FIRST_ECB_YEAR = 2004;

async function get(url, accept = 'text/html') {
  for (let i = 0; ; i++) {
    const r = await fetch(url, { headers: { ...UA, Accept: accept } });
    if (r.ok) return r.text();
    if (r.status === 404) return null;
    if (i >= 3) throw new Error(url + ' → ' + r.status);
    await new Promise((ok) => setTimeout(ok, 2000 * (i + 1)));
  }
}

const text = (s) =>
  s
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, ' ')
    .trim();
const fold = (s) =>
  String(s)
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();
const count = (s) => {
  const n = Number(String(s).replace(/\s+/g, ''));
  return Number.isFinite(n) ? n : null;
};

/* ---------------- Wikidata ---------------- */
// All countries (about 161 000 types in 241 countries, 29. 11. 2026), one query per country so that
// no query runs into the 60 s limit of the query service. --countries CZ,CS,SK limits the build.
const sparql = (q) => get('https://query.wikidata.org/sparql?query=' + encodeURIComponent(q), 'application/sparql-results+json').then((b) => JSON.parse(b).results.bindings);
const COUNTRY_SPARQL = `SELECT ?c ?iso ?lcs ?len (COUNT(?i) AS ?n) WHERE {
  ?i wdt:P10205 ?nid; wdt:P17 ?c.
  OPTIONAL { ?c wdt:P297 ?iso }
  OPTIONAL { ?c rdfs:label ?lcs FILTER(lang(?lcs)="cs") }
  OPTIONAL { ?c rdfs:label ?len FILTER(lang(?len)="en") }
} GROUP BY ?c ?iso ?lcs ?len`;
const typesOf = (q) => `SELECT ?item ?nid ?len ?lcs ?val ?dia ?mass WHERE {
  ?item wdt:P10205 ?nid; wdt:P17 wd:${q}.
  OPTIONAL { ?item rdfs:label ?len FILTER(lang(?len)="en") }
  OPTIONAL { ?item rdfs:label ?lcs FILTER(lang(?lcs)="cs") }
  OPTIONAL { ?item wdt:P3934 ?val }
  OPTIONAL { ?item wdt:P2386 ?dia }
  OPTIONAL { ?item wdt:P2067 ?mass }
}`;
// Medals, tokens, play money and souvenir notes carry a Numista ID too; they are not coins of the country.
// NOT_A_COIN goes always; MAYBE_NOT only without a face value ("Car Wash Token"), because real coins
// can carry the word ("1 Dollar - Elizabeth II (Medal of Bravery)", "500 Tenge (Elk Plaque)").
const NOT_A_COIN = /^(medal|token|0 euro|mint set token|jeton)\b|\beurop ceros\b|\b(play money|spielgeld|toy ?bank|fantasy|banknote|test note|souvenir note|notgeld|elongated|gaming token|casino)\b/i;
const MAYBE_NOT = /\b(token|medal|medallion|m[eé]daille|medaile|jeton|plaque|badge|pin|counter|tag|ticket)\b/i;
const MINOR = /hal[eé]ř|halier|cent/i;

/** CZK, CSK, SKK and EUR as codes; elsewhere the unit as the label names it ("Mark", "Kopecks"). */
function currencyOf(country, title) {
  if (/\beuro/i.test(title)) return 'EUR';
  const own = { CZ: 'CZK', CS: 'CSK', SK: 'SKK' }[country];
  if (own) return own;
  const m = title.match(/^[\d.,/\s½¼¾]+\s*([^\d(\[-][^(\[-]*?)\s*(?:[(\[-]|$)/);
  return m ? m[1].trim().slice(0, 30) : null;
}

async function wikidataCountries(only) {
  const rows = await sparql(COUNTRY_SPARQL);
  const out = new Map();
  for (const r of rows) {
    const q = r.c.value.split('/').pop();
    if (out.has(q)) continue;
    // Czechoslovakia keeps "CS" (ČSR, ČSSR, ČSFR); a historic state without an ISO code keeps its Q id.
    const code = COUNTRIES[q] || r.iso?.value || q;
    if (only && !only.includes(code)) continue;
    out.set(q, { code, name: [r.lcs?.value || r.len?.value || code, r.len?.value || r.lcs?.value || code], n: Number(r.n.value) });
  }
  return out;
}

async function wikidataTypes(countries) {
  const byItem = new Map();
  let done = 0;
  for (const [q, c] of countries) {
    let rows;
    for (let i = 0; ; i++) {
      try {
        rows = await sparql(typesOf(q));
        break;
      } catch (err) {
        if (i >= 3) throw err;
        await new Promise((ok) => setTimeout(ok, 15000 * (i + 1)));
      }
    }
    for (const r of rows) {
      const id = r.item.value.split('/').pop();
      if (byItem.has(id)) continue; // one row per item; duplicates come from several values of a property
      const title = (r.len?.value || r.lcs?.value || '').replace(/\s*\[Num\d+\]\s*$/, '').trim();
      let value = r.val ? Number(r.val.value) : null;
      if (!title || NOT_A_COIN.test(title) || (value == null && MAYBE_NOT.test(title))) continue;
      if (value != null && MINOR.test(title)) value = Math.round(value) / 100;
      byItem.set(id, ['wd:' + id, Number(r.nid.value), c.code, title, value, currencyOf(c.code, title), r.dia ? Number(r.dia.value) : null, r.mass ? Number(r.mass.value) : null]);
    }
    if (++done % 20 === 0) console.log('  countries', done, '/', countries.size, 'types', byItem.size);
    await new Promise((ok) => setTimeout(ok, 1000));
  }
  return [...byItem.values()].sort((a, b) => a[2].localeCompare(b[2]) || (a[4] ?? 0) - (b[4] ?? 0) || a[3].localeCompare(b[3]));
}

/* ---------------- ČNB ---------------- */
// "200 Kč 1994 II" → value 200, year 1994, order II; "Jednodukát 2024" → a ducat (value null).
const DUCATS = { jednodukat: 1, dukat: 1, dvoudukat: 2, ctyrdukat: 4, petidukat: 5, desetidukat: 10 };
function parseIssue(s) {
  const m = s.match(/^([\d\s]+)\s*(Kčs|Kč)\s+(\d{4})(?:\s+([IVX]+))?/);
  if (m) return { value: count(m[1]), year: Number(m[3]), order: m[4] || '' };
  const d = s.match(/^(\S+)\s+(\d{4})(?:\s+([IVX]+))?/);
  if (d && DUCATS[fold(d[1])]) return { value: null, ducats: DUCATS[fold(d[1])], year: Number(d[2]), order: d[3] || '' };
  return null;
}

async function cnbCoins(country) {
  const html = await get(CNB_PAGES[country]);
  const table = html.match(/<table[\s\S]*?<\/table>/)[0];
  const coins = [];
  for (const tr of table.match(/<tr[\s\S]*?<\/tr>/g)) {
    const cells = [...tr.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((m) => text(m[1]));
    if (cells.length < 6) continue;
    const issue = parseIssue(cells[0]);
    if (!issue) continue;
    coins.push({ ...issue, name: cells[1], std: count(cells[2]), proof: count(cells[3]) });
  }
  return coins;
}

function cnbSets(country, coins) {
  const cur = country === 'CZ' ? 'CZK' : 'CSK';
  const unit = country === 'CZ' ? 'Kč' : 'Kčs';
  const groups = new Map();
  for (const c of coins) {
    // The one-piece 100 000 000 Kč coin (2019) is not something to collect.
    if (c.value != null && c.value >= 1e6) continue;
    const key = c.value != null ? `cnb-${country.toLowerCase()}-${c.value}` : `cnb-${country.toLowerCase()}-dukaty`;
    if (!groups.has(key)) {
      const v = c.value != null ? c.value.toLocaleString('cs-CZ') + ' ' + unit : null;
      const gold = c.value != null && (country === 'CZ' ? c.value >= 1000 : false);
      groups.set(key, {
        key,
        name:
          c.value != null
            ? [(gold ? 'Zlaté pamětní ' : 'Pamětní ') + v, (gold ? 'Gold commemorative ' : 'Commemorative ') + v]
            : [country === 'CZ' ? 'Zlaté dukáty ČR' : 'Zlaté dukáty ČSSR', country === 'CZ' ? 'Czech gold ducats' : 'Czechoslovak gold ducats'],
        country,
        currency: cur,
        source: CNB_PAGES[country],
        coins: [],
      });
    }
    const id = 'cnb:' + (c.value != null ? c.value : c.ducats + 'd') + '-' + c.year + (c.order ? '-' + c.order : '');
    const g = groups.get(key);
    // The same nominal, year and order can appear twice (with and without a frieze): keep both, number them.
    const dup = g.coins.filter((x) => x[0] === id || x[0].startsWith(id + '~')).length;
    g.coins.push([dup ? id + '~' + (dup + 1) : id, c.value, c.year, c.order, c.name, c.std, c.proof, null]);
  }
  for (const g of groups.values()) g.coins.sort((a, b) => a[2] - b[2] || a[3].localeCompare(b[3], 'en', { numeric: true }));
  return [...groups.values()].sort((a, b) => (a.coins[0][1] ?? 1e9) - (b.coins[0][1] ?? 1e9));
}

/* Pair a ČNB coin with a Wikidata type (→ Numista N#) by country, nominal and the words of the name. */
const STOP = new Set(['a', 'v', 've', 'na', 'z', 'ze', 'do', 'of', 'the', 'and', 'let', 'years', 'vyroci', 'narozeni', 'umrti', 'sv']);
const words = (s) => new Set(fold(s).split(/[^a-z0-9]+/).filter((w) => w.length > 2 && !STOP.has(w)));
function pairNumista(sets, types) {
  let paired = 0;
  for (const g of sets) {
    const pool = types.filter((t) => t[2] === g.country && t[5] === g.currency);
    for (const c of g.coins) {
      if (c[1] == null) continue;
      const want = words(c[4]);
      let best = null;
      let bestScore = 0;
      let tie = false;
      for (const t of pool) {
        if (t[4] !== c[1]) continue;
        const inner = (t[3].match(/\(([^)]*)\)/) || [])[1];
        if (!inner) continue;
        const have = words(inner);
        let hit = 0;
        for (const w of want) if (have.has(w) || [...have].some((h) => h.length > 4 && w.length > 4 && (h.startsWith(w.slice(0, 5)) || w.startsWith(h.slice(0, 5))))) hit++;
        const score = hit / Math.max(want.size, 1);
        if (score > bestScore) [best, bestScore, tie] = [t, score, false];
        else if (score === bestScore && score > 0) tie = true;
      }
      // Only a clear match: most of the words, and no second type as good.
      if (best && bestScore >= 0.6 && !tie) {
        c[7] = best[1];
        paired++;
      }
    }
  }
  return paired;
}

/* ---------------- ECB €2 commemoratives ---------------- */
const ISO = {
  Andorra: 'AD', Austria: 'AT', Belgium: 'BE', Bulgaria: 'BG', Croatia: 'HR', Cyprus: 'CY', Estonia: 'EE', Finland: 'FI',
  France: 'FR', Germany: 'DE', Greece: 'GR', Ireland: 'IE', Italy: 'IT', Latvia: 'LV', Lithuania: 'LT', Luxembourg: 'LU',
  Malta: 'MT', Monaco: 'MC', Netherlands: 'NL', Portugal: 'PT', 'San Marino': 'SM', Slovakia: 'SK', Slovenia: 'SI',
  Spain: 'ES', 'Vatican City': 'VA', Vatican: 'VA', 'Vatican City State': 'VA',
};
async function ecbYear(year) {
  const html = await get(ECB + `comm_${year}.en.html`);
  if (!html) return null;
  const main = html.slice(html.indexOf('<main'));
  const coins = [];
  const seen = {};
  for (const box of main.split('<div class="box">').slice(1)) {
    const h3 = box.match(/<h3>([\s\S]*?)<\/h3>/);
    if (!h3) continue;
    const country = text(h3[1]).replace(/^The /, '');
    const field = (label) => {
      const m = box.match(new RegExp('<strong>\\s*' + label + ':?\\s*</strong>:?([\\s\\S]*?)</p>', 'i'));
      return m ? text(m[1]).replace(/^:\s*/, '') : '';
    };
    const feature = field('Feature');
    if (!feature) continue;
    const code = ISO[country] || (/joint|all euro/i.test(country) ? 'EU' : country.slice(0, 2).toUpperCase());
    seen[code] = (seen[code] || 0) + 1;
    const rawVol = field('Issuing volume');
    const milMatch = rawVol.match(/(\d+(?:[.,]\d+)?)\s*million/i);
    const thouMatch = rawVol.match(/(\d+(?:[.,]\d+)?)\s*thousand/i);
    const plainMatch = rawVol.match(/(\d[\d,\s.]*\d|\d+)/);
    const volume = milMatch
      ? Math.round(Number(milMatch[1].replace(',', '.')) * 1e6)
      : thouMatch
        ? Math.round(Number(thouMatch[1].replace(',', '.')) * 1e3)
        : plainMatch
          ? count(plainMatch[1].replace(/,/g, ''))
          : null;
    coins.push([`ecb:${year}-${code}-${seen[code]}`, 2, year, code, feature, volume && volume > 0 ? volume : null, field('Issuing date') || null, country]);
  }
  return coins;
}

async function ecbSets() {
  const sets = [];
  for (let y = FIRST_ECB_YEAR; y <= new Date().getFullYear() + 1; y++) {
    const coins = await ecbYear(y);
    if (!coins?.length) continue;
    sets.push({ key: 'ecb-2e-' + y, name: ['2 € pamětní ' + y, '€2 commemoratives ' + y], country: 'EU', currency: 'EUR', source: ECB + `comm_${y}.en.html`, coins });
    await new Promise((ok) => setTimeout(ok, 500));
  }
  return sets;
}

/* ---------------- Main ---------------- */
const only = arg('countries', '') ? arg('countries').split(',') : null;
const countries = await wikidataCountries(only);
const types = await wikidataTypes(countries);
console.log('Wikidata types', types.length, 'in', countries.size, 'countries');
const czSets = cnbSets('CZ', await cnbCoins('CZ'));
const csSets = cnbSets('CS', await cnbCoins('CS'));
const paired = pairNumista([...czSets, ...csSets], types);
console.log('ČNB sets', czSets.length + csSets.length, 'coins', [...czSets, ...csSets].reduce((n, g) => n + g.coins.length, 0), 'paired with N#', paired);
const euro = await ecbSets();
console.log('€2 years', euro.length, 'coins', euro.reduce((n, g) => n + g.coins.length, 0));

const out = {
  version: 2,
  created: new Date().toISOString().slice(0, 10),
  sources: {
    types: 'Wikidata (CC0), items with Numista ID P10205 and a country (P17)',
    cnb: Object.values(CNB_PAGES),
    ecb: ECB + 'index.en.html',
  },
  countries: Object.fromEntries([...countries.values()].map((c) => [c.code, c.name])),
  types,
  sets: [...czSets, ...csSets, ...euro],
};
const file = join(arg('out', 'data'), 'coins-catalog.json.gz');
writeFileSync(file, gzipSync(JSON.stringify(out)));
console.log('wrote', file);
