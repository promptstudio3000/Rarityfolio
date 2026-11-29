#!/usr/bin/env node
// Coin catalogue for the Coins collection (design/SBIRKY-VRSTVY.md, kap. 8); read by server/coins-catalogue.mjs.
// Sources, all free and without a key:
//   Wikidata (CC0)   coin types of Czechia, Czechoslovakia and Slovakia that carry a Numista ID (P10205):
//                    title, face value, diameter, weight. Every type has its Numista N# right away, so the
//                    Numista API is only asked by N# later (getType) and never searched (2 000 requests a month).
//   ČNB              mintages of Czech commemorative and bullion coins since 1993 and of Czechoslovak
//                    commemorative coins 1953–1992 (facts only: nominal, year, name, mintage). No images.
//   ECB              €2 commemorative coins by year (country, feature, volume, issue date). No images:
//                    the ECB states no licence for them.
// Output:
//   data/coins-catalog.json.gz  { version, created, sources, types, sets }
//     types: [id, numista, country, title, value, currency, diameter, weight]
//            id "wd:Q…", country CZ | CS | SK, value in the main unit (0.5 for 50 haléřů), currency CZK | CSK | SKK | EUR
//     sets:  [{ key, name:[cs,en], country, currency, coins: [[id, value, year, order, name, mintStd, mintProof, numista|null]] }]
//            ČNB sets are grouped by nominal ("Pamětní 200 Kč"); id "cnb:200-1994-II". €2 sets by year; id "ecb:2024-LT-1".
//
// Usage: node scripts/coins-catalog.mjs [--out data/]
import { writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';

const arg = (name, dflt) => {
  const i = process.argv.indexOf('--' + name);
  return i > 0 ? process.argv[i + 1] : dflt;
};
const UA = { 'User-Agent': 'Rarityfolio/1.0 (coin catalogue build; contact via promptstudio3000 on GitHub)' };
const COUNTRIES = { Q213: 'CZ', Q33946: 'CS', Q214: 'SK' };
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
const SPARQL = `SELECT ?item ?nid ?country ?len ?lcs ?val ?dia ?mass WHERE {
  ?item wdt:P10205 ?nid; wdt:P17 ?country.
  VALUES ?country { wd:Q213 wd:Q33946 wd:Q214 }
  OPTIONAL { ?item rdfs:label ?len FILTER(lang(?len)="en") }
  OPTIONAL { ?item rdfs:label ?lcs FILTER(lang(?lcs)="cs") }
  OPTIONAL { ?item wdt:P3934 ?val }
  OPTIONAL { ?item wdt:P2386 ?dia }
  OPTIONAL { ?item wdt:P2067 ?mass }
}`;
// Medals, tokens and "0 euro" souvenir notes carry a Numista ID too; they are not coins of the country.
const NOT_A_COIN = /^(medal|token|0 euro|mint set token)\b|\beurop ceros\b/i;
const MINOR = /hal[eé]ř|halier|cent/i;

function currencyOf(country, title) {
  if (/\beuro/i.test(title)) return 'EUR';
  return { CZ: 'CZK', CS: 'CSK', SK: 'SKK' }[country];
}

async function wikidataTypes() {
  const body = await get('https://query.wikidata.org/sparql?query=' + encodeURIComponent(SPARQL), 'application/sparql-results+json');
  const rows = JSON.parse(body).results.bindings;
  const byItem = new Map();
  for (const r of rows) {
    const q = r.item.value.split('/').pop();
    if (byItem.has(q)) continue; // one row per item; duplicates come from several values of a property
    const title = (r.len?.value || r.lcs?.value || '').replace(/\s*\[Num\d+\]\s*$/, '').trim();
    if (!title || NOT_A_COIN.test(title)) continue;
    const country = COUNTRIES[r.country.value.split('/').pop()];
    let value = r.val ? Number(r.val.value) : null;
    if (value != null && MINOR.test(title)) value = Math.round(value) / 100;
    byItem.set(q, [
      'wd:' + q,
      Number(r.nid.value),
      country,
      title,
      value,
      currencyOf(country, title),
      r.dia ? Number(r.dia.value) : null,
      r.mass ? Number(r.mass.value) : null,
    ]);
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
    const volume = count((field('Issuing volume').match(/[\d\s]+(?:\s*million)?/) || [''])[0].trim());
    const million = /million/i.test(field('Issuing volume'));
    coins.push([`ecb:${year}-${code}-${seen[code]}`, 2, year, code, feature, volume != null ? (million ? volume * 1e6 : volume) : null, field('Issuing date') || null, country]);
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
const types = await wikidataTypes();
console.log('Wikidata types', types.length, Object.entries(Object.groupBy(types, (t) => t[2])).map(([k, v]) => k + ' ' + v.length).join(', '));
const czSets = cnbSets('CZ', await cnbCoins('CZ'));
const csSets = cnbSets('CS', await cnbCoins('CS'));
const paired = pairNumista([...czSets, ...csSets], types);
console.log('ČNB sets', czSets.length + csSets.length, 'coins', [...czSets, ...csSets].reduce((n, g) => n + g.coins.length, 0), 'paired with N#', paired);
const euro = await ecbSets();
console.log('€2 years', euro.length, 'coins', euro.reduce((n, g) => n + g.coins.length, 0));

const out = {
  version: 1,
  created: new Date().toISOString().slice(0, 10),
  sources: {
    types: 'Wikidata (CC0), items with Numista ID P10205, countries Q213 Q33946 Q214',
    cnb: Object.values(CNB_PAGES),
    ecb: ECB + 'index.en.html',
  },
  types,
  sets: [...czSets, ...csSets, ...euro],
};
const file = join(arg('out', 'data'), 'coins-catalog.json.gz');
writeFileSync(file, gzipSync(JSON.stringify(out)));
console.log('wrote', file);
