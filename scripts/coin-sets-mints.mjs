#!/usr/bin/env node
// Coin series of national mints for "Missing" (server/coins-sets.mjs): which coins each series has,
// by year and release order, with the mintage where Wikipedia's tables give one. Facts only (names,
// years, order, face value, mintage); no images.
//   U.S. Mint             50 State Quarters, America the Beautiful, American Women, Presidential $1
//   Royal Mint (UK)       London 2012 Olympic 50p, Beatrix Potter 50p, Paddington 50p, Royal Shield 2008,
//                         the other circulating commemorative 50p since 1973
//   Royal Canadian Mint   Canada 125 provincial and territorial quarters 1992
//   Royal Australian Mint coloured and commemorative $2, commemorative $1 and 50c
// The order and ids of the hand-written lists below are fixed (items already point at them); Wikipedia
// (en.wikipedia.org, read through its API and cached in --cache) adds mintages to them and gives the
// lists of the UK 50p and Australian commemoratives. Wikipedia rate-limits shared addresses, so
// pages are cached and asked again with long pauses.
// Output: data/coin-sets-mints.json
//   { sets: [{ key, name:[cs,en], country, currency, value, source, coins:[[id, year, order, name, value|null, mintage|null]] }] }
//   key "<mint>-<series>" (usm, rm, rcm, ram), coin id "<mint>:<series>-<year>-<order>"
// Usage: NODE_USE_ENV_PROXY=1 node scripts/coin-sets-mints.mjs [--cache /tmp/wiki] [--offline]
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tables, num } from './lib/wikitable.mjs';

const arg = (name, dflt) => {
  const i = process.argv.indexOf('--' + name);
  return i > 0 ? process.argv[i + 1] : dflt;
};
const CACHE = arg('cache', join(process.env.TMPDIR || '/tmp', 'rarityfolio-wiki'));
const OFFLINE = process.argv.includes('--offline');
const WIKI = 'https://en.wikipedia.org/wiki/';
/** A page's wikitext: from the cache, else the API, asked again after 30 s, 60 s… when rate-limited. */
async function page(title) {
  mkdirSync(CACHE, { recursive: true });
  const file = join(CACHE, title.replace(/[^\w-]+/g, '_') + '.txt');
  if (existsSync(file)) return readFileSync(file, 'utf8');
  if (OFFLINE) throw new Error('not cached: ' + title);
  for (let i = 0; ; i++) {
    const r = await fetch('https://en.wikipedia.org/w/api.php?action=parse&redirects=1&prop=wikitext&format=json&formatversion=2&page=' + encodeURIComponent(title), {
      headers: { 'User-Agent': 'Rarityfolio/1.0 (coin catalogue build; contact via promptstudio3000 on GitHub)' },
    });
    const body = await r.text();
    if (r.ok && body.startsWith('{')) {
      const j = JSON.parse(body);
      if (!j.parse) throw new Error(title + ': ' + (j.error?.info || 'no page'));
      writeFileSync(file, j.parse.wikitext);
      await new Promise((ok) => setTimeout(ok, 3000));
      return j.parse.wikitext;
    }
    if (i >= 6) throw new Error(title + ' → ' + r.status + ' ' + body.slice(0, 80));
    console.log('  ' + title + ': waiting (' + r.status + ')');
    await new Promise((ok) => setTimeout(ok, 30000 * (i + 1)));
  }
}
/** The body rows of a page's i-th table that start with a year. */
const rowsOf = (wiki, i) => tables(wiki)[i].filter((r) => !r.head && /^\d{4}/.test(r.cells[0]));
/** The body rows of a table numbered in column 1 (No.), by that number (some year cells don't parse). */
const numbered = (wiki, i) => {
  const out = [];
  for (const r of tables(wiki)[i]) if (!r.head && /^\d+$/.test(r.cells[1])) out[Number(r.cells[1]) - 1] = r;
  return out;
};
const yearOf = (s) => Number(String(s).match(/\d{4}/)[0]);
/** Mintages added to a hand-written list by position; the first word must agree, else none. */
function withMintage(rows, wikiRows, nameOf, mintOf) {
  return rows.map((r, i) => {
    const w = wikiRows[i];
    const first = (x) => String(x).toLowerCase().replace(/^(dr|rev)\.?\s+/g, '').split(/[^a-z]+/).filter(Boolean)[0];
    if (!w || first(nameOf(w)) !== first(r[2])) {
      if (w) console.log('  no mintage for', r[2], '≠', nameOf(w));
      return r;
    }
    const v = r[3] ?? null;
    return [r[0], r[1], r[2], v, mintOf(w)];
  });
}


const by5 = (from, list) => list.map((name, i) => [from + Math.floor(i / 5), (i % 5) + 1, name]);

// 50 State Quarters 1999–2008 in the order of statehood, then DC and the territories in 2009.
const STATES = by5(1999, [
  'Delaware', 'Pennsylvania', 'New Jersey', 'Georgia', 'Connecticut',
  'Massachusetts', 'Maryland', 'South Carolina', 'New Hampshire', 'Virginia',
  'New York', 'North Carolina', 'Rhode Island', 'Vermont', 'Kentucky',
  'Tennessee', 'Ohio', 'Louisiana', 'Indiana', 'Mississippi',
  'Illinois', 'Alabama', 'Maine', 'Missouri', 'Arkansas',
  'Michigan', 'Florida', 'Texas', 'Iowa', 'Wisconsin',
  'California', 'Minnesota', 'Oregon', 'Kansas', 'West Virginia',
  'Nevada', 'Nebraska', 'Colorado', 'North Dakota', 'South Dakota',
  'Montana', 'Washington', 'Idaho', 'Wyoming', 'Utah',
  'Oklahoma', 'New Mexico', 'Arizona', 'Alaska', 'Hawaii',
]).concat(['District of Columbia', 'Puerto Rico', 'Guam', 'American Samoa', 'U.S. Virgin Islands', 'Northern Mariana Islands'].map((n, i) => [2009, i + 1, n]));

// America the Beautiful Quarters 2010–2021: five sites a year, the last one (Tuskegee Airmen) alone.
const PARKS = by5(2010, [
  'Hot Springs (Arkansas)', 'Yellowstone (Wyoming)', 'Yosemite (California)', 'Grand Canyon (Arizona)', 'Mount Hood (Oregon)',
  'Gettysburg (Pennsylvania)', 'Glacier (Montana)', 'Olympic (Washington)', 'Vicksburg (Mississippi)', 'Chickasaw (Oklahoma)',
  'El Yunque (Puerto Rico)', 'Chaco Culture (New Mexico)', 'Acadia (Maine)', 'Hawaiʻi Volcanoes (Hawaii)', 'Denali (Alaska)',
  'White Mountain (New Hampshire)', "Perry's Victory (Ohio)", 'Great Basin (Nevada)', 'Fort McHenry (Maryland)', 'Mount Rushmore (South Dakota)',
  'Great Smoky Mountains (Tennessee)', 'Shenandoah (Virginia)', 'Arches (Utah)', 'Great Sand Dunes (Colorado)', 'Everglades (Florida)',
  'Homestead (Nebraska)', 'Kisatchie (Louisiana)', 'Blue Ridge Parkway (North Carolina)', 'Bombay Hook (Delaware)', 'Saratoga (New York)',
  'Shawnee (Illinois)', 'Cumberland Gap (Kentucky)', 'Harpers Ferry (West Virginia)', 'Theodore Roosevelt (North Dakota)', 'Fort Moultrie (South Carolina)',
  'Effigy Mounds (Iowa)', 'Frederick Douglass (District of Columbia)', 'Ozark Riverways (Missouri)', 'Ellis Island (New Jersey)', 'George Rogers Clark (Indiana)',
  'Pictured Rocks (Michigan)', 'Apostle Islands (Wisconsin)', 'Voyageurs (Minnesota)', 'Cumberland Island (Georgia)', 'Block Island (Rhode Island)',
  'Lowell (Massachusetts)', 'American Memorial Park (Northern Mariana Islands)', 'War in the Pacific (Guam)', 'San Antonio Missions (Texas)', 'Frank Church River of No Return (Idaho)',
  'National Park of American Samoa', 'Weir Farm (Connecticut)', 'Salt River Bay (U.S. Virgin Islands)', 'Marsh-Billings-Rockefeller (Vermont)', 'Tallgrass Prairie (Kansas)',
  'Tuskegee Airmen (Alabama)',
]);

// American Women Quarters 2022–2025.
const WOMEN = by5(2022, [
  'Maya Angelou', 'Dr. Sally Ride', 'Wilma Mankiller', 'Nina Otero-Warren', 'Anna May Wong',
  'Bessie Coleman', 'Edith Kanakaʻole', 'Eleanor Roosevelt', 'Jovita Idár', 'Maria Tallchief',
  'Dr. Pauli Murray', 'Patsy Takemoto Mink', 'Dr. Mary Edwards Walker', 'Celia Cruz', 'Zitkala-Ša',
  'Ida B. Wells', 'Juliette Gordon Low', 'Dr. Vera Rubin', 'Stacey Park Milbern', 'Althea Gibson',
]);

// Presidential $1 Coins 2007–2016 (four a year, three in 2016) and George H. W. Bush in 2020.
const PRESIDENTS = [
  'George Washington', 'John Adams', 'Thomas Jefferson', 'James Madison',
  'James Monroe', 'John Quincy Adams', 'Andrew Jackson', 'Martin Van Buren',
  'William Henry Harrison', 'John Tyler', 'James K. Polk', 'Zachary Taylor',
  'Millard Fillmore', 'Franklin Pierce', 'James Buchanan', 'Abraham Lincoln',
  'Andrew Johnson', 'Ulysses S. Grant', 'Rutherford B. Hayes', 'James A. Garfield',
  'Chester A. Arthur', 'Grover Cleveland (first term)', 'Benjamin Harrison', 'Grover Cleveland (second term)',
  'William McKinley', 'Theodore Roosevelt', 'William Howard Taft', 'Woodrow Wilson',
  'Warren G. Harding', 'Calvin Coolidge', 'Herbert Hoover', 'Franklin D. Roosevelt',
  'Harry S. Truman', 'Dwight D. Eisenhower', 'John F. Kennedy', 'Lyndon B. Johnson',
  'Richard M. Nixon', 'Gerald R. Ford', 'Ronald Reagan',
].map((name, i) => [2007 + Math.floor(i / 4), (i % 4) + 1, name]).concat([[2020, 1, 'George H. W. Bush']]);

// London 2012 Olympic and Paralympic 50p (all dated 2011), in alphabetical order of the sport.
const OLYMPIC = [
  'Aquatics', 'Archery', 'Athletics', 'Badminton', 'Basketball', 'Boccia', 'Boxing', 'Canoeing', 'Cycling', 'Equestrian',
  'Fencing', 'Football', 'Goalball', 'Gymnastics', 'Handball', 'Hockey', 'Judo', 'Modern Pentathlon', 'Rowing', 'Sailing',
  'Shooting', 'Table Tennis', 'Taekwondo', 'Tennis', 'Triathlon', 'Volleyball', 'Weightlifting', 'Wheelchair Rugby', 'Wrestling',
].map((n, i) => [2011, i + 1, n]);

// Beatrix Potter 50p 2016–2018 (2016: the 150th anniversary portrait coin and four characters).
const POTTER = [
  [2016, 1, 'Beatrix Potter 150th anniversary'], [2016, 2, 'Peter Rabbit'], [2016, 3, 'Jemima Puddle-Duck'], [2016, 4, 'Mrs. Tiggy-Winkle'], [2016, 5, 'Squirrel Nutkin'],
  [2017, 1, 'Peter Rabbit'], [2017, 2, 'Benjamin Bunny'], [2017, 3, 'Tom Kitten'], [2017, 4, 'Mr. Jeremy Fisher'],
  [2018, 1, 'Peter Rabbit'], [2018, 2, 'Flopsy Bunny'], [2018, 3, 'Mrs. Tittlemouse'], [2018, 4, 'The Tailor of Gloucester'],
];
const PADDINGTON = [
  [2018, 1, 'Paddington at the Station'], [2018, 2, 'Paddington at the Palace'],
  [2019, 1, 'Paddington at the Tower'], [2019, 2, "Paddington at St Paul's"],
];
// The 2008 reverses: the Royal Arms split across six coins, the whole shield on the pound.
const SHIELD = [[0.01, 'One penny'], [0.02, 'Two pence'], [0.05, 'Five pence'], [0.1, 'Ten pence'], [0.2, 'Twenty pence'], [0.5, 'Fifty pence'], [1, 'One pound, whole shield']].map(([v, n], i) => [2008, i + 1, n, v]);

// Canada 125 (1992): a quarter for each province and territory, one a month.
const PROVINCES = [
  'New Brunswick', 'Northwest Territories', 'Newfoundland', 'Manitoba', 'Yukon', 'Alberta',
  'Prince Edward Island', 'Ontario', 'Nova Scotia', 'Quebec', 'Saskatchewan', 'British Columbia',
].map((n, i) => [1992, i + 1, n]);

const MINTS = {
  usm: { country: 'US', currency: 'USD' },
  rm: { country: 'GB', currency: 'GBP' },
  rcm: { country: 'CA', currency: 'CAD' },
  ram: { country: 'AU', currency: 'AUD' },
};
const set = (mint, key, name, value, source, rows) => ({
  key: mint + '-' + key,
  name,
  country: MINTS[mint].country,
  currency: MINTS[mint].currency,
  value,
  source: WIKI + source,
  coins: rows.map(([year, order, n, v, mintage]) => [mint + ':' + key + '-' + year + '-' + order, year, order, n, v ?? null, mintage ?? null]),
});

/* ---- Wikipedia: mintages for the fixed lists, the UK 50p and Australian commemoratives ---- */
const sum = (...xs) => (xs.some((x) => x != null) ? xs.reduce((a, x) => a + (x || 0), 0) : null);
const sq = await page('50 State quarters');
const states = withMintage(STATES.slice(0, 50), numbered(sq, 0), (w) => w.cells[2], (w) => sum(num(w.cells[7]), num(w.cells[8]))).concat(STATES.slice(50));
const atb = await page('America the Beautiful quarters');
const parks = withMintage(PARKS, numbered(atb, 0), (w) => w.cells[3], (w) => num(w.cells[12]));
const aw = await page('American Women quarters');
const women = withMintage(WOMEN, numbered(aw, 0), (w) => w.cells[2], (w) => num(w.cells[11]));
const pd = await page('Presidential dollar coin');
const presRows = tables(pd)[0].filter((r) => !r.head && /^\d+$/.test(r.cells[0]));
const presidents = withMintage(PRESIDENTS, presRows, (w) => w.cells[2], (w) => num(w.cells[6]));

const fifty = await page('Fifty pence (British coin)');
const olyRows = tables(fifty)[3].filter((r) => !r.head && num(r.cells[1]) != null);
const olympic = withMintage(OLYMPIC, olyRows, (w) => w.cells[0], (w) => num(w.cells[1]));
const c50All = rowsOf(fifty, 0);
const c50Mint = (name, year) => {
  const k = name.toLowerCase().replace(/^the /, '');
  const w = c50All.find((r) => yearOf(r.cells[0]) === year && r.cells[1].toLowerCase().replace(/^beatrix potter: /, '').replace(/mrs\. /, 'mrs ').includes(k.replace(/mrs\. /, 'mrs ').replace(/^mr\. /, '').slice(0, 14)));
  return w ? num(w.cells[4]) : null;
};
const potter = POTTER.map(([y, o, n]) => [y, o, n, null, c50Mint(n === 'Beatrix Potter 150th anniversary' ? '150th anniversary of the birth' : n, y)]);
const paddington = PADDINGTON.map(([y, o, n]) => [y, o, n, null, c50Mint({ 'Paddington at the Station': '60th anniversary of the publication', 'Paddington at the Tower': 'Paddington at the Tower', "Paddington at St Paul's": "Paddington at St Paul's" }[n] || n, y)]);
// The other circulating commemorative 50p: not the Olympic sports (own set), Beatrix Potter or Paddington.
const perYear = {};
const ukComm = c50All
  .filter((r) => !/olympics|beatrix potter|paddington/i.test(r.cells[1]))
  .map((r) => {
    const y = yearOf(r.cells[0]);
    perYear['gb' + y] = (perYear['gb' + y] || 0) + 1;
    return [y, perYear['gb' + y], r.cells[1], null, num(r.cells[4])];
  });

const au2 = await page('Australian two-dollar coin');
const au2Rows = tables(au2)[1].filter((r) => !r.head && /^\d{4}$/.test(r.cells[0]));
const auRows = (rows, label, key) =>
  rows.map((r) => {
    const y = yearOf(r.cells[0]);
    perYear[key + y] = (perYear[key + y] || 0) + 1;
    // "21,900,000 (2014) 1,400,000 (2015)…": several coins in one row, no single mintage.
    const m = r.cells.at(-1);
    return [y, perYear[key + y], label(r), null, (m.match(/\d[\d,]{3,}/g) || []).length > 1 ? null : num(m)];
  });
const au2c = auRows(au2Rows, (r) => r.cells[1].replace(/\*+$/, '').trim() + (r.cells[2] ? ' – ' + r.cells[2].replace(/\.$/, '') : ''), 'a2');
const au1 = await page('Australian one-dollar coin');
const au1c = auRows(tables(au1)[0].filter((r) => !r.head && /^\d{4}/.test(r.cells[0])), (r) => r.cells[1], 'a1');
const au50 = await page('Australian fifty-cent coin');
const au50c = auRows(tables(au50)[0].filter((r) => !r.head && /^\d{4}/.test(r.cells[0])), (r) => r.cells[1], 'a50');

const range = (rows) => {
  const ys = rows.map((r) => r[0]);
  return Math.min(...ys) + '–' + Math.max(...ys);
};
const sets = [
  set('usm', 'sq', ['Státní čtvrťáky USA (1999–2009)', '50 State Quarters (1999–2009)'], 0.25, '50_State_quarters', states),
  set('usm', 'atb', ['Čtvrťáky America the Beautiful (2010–2021)', 'America the Beautiful Quarters (2010–2021)'], 0.25, 'America_the_Beautiful_quarters', parks),
  set('usm', 'aw', ['Čtvrťáky American Women (2022–2025)', 'American Women Quarters (2022–2025)'], 0.25, 'American_Women_quarters', women),
  set('usm', 'pd', ['Prezidentské dolary (2007–2020)', 'Presidential $1 Coins (2007–2020)'], 1, 'Presidential_dollar_coin', presidents),
  set('rm', 'oly', ['Olympijské 50 pence (Londýn 2012)', 'London 2012 Olympic 50p'], 0.5, 'Fifty_pence_(British_coin)', olympic),
  set('rm', 'bp', ['Beatrix Potter 50 pence (2016–2018)', 'Beatrix Potter 50p (2016–2018)'], 0.5, 'Fifty_pence_(British_coin)', potter),
  set('rm', 'pad', ['Paddington 50 pence (2018–2019)', 'Paddington 50p (2018–2019)'], 0.5, 'Fifty_pence_(British_coin)', paddington),
  set('rm', 'c50', ['Pamětní 50 pence (' + range(ukComm) + ')', 'Commemorative 50p (' + range(ukComm) + ')'], 0.5, 'Fifty_pence_(British_coin)', ukComm),
  set('rm', 'shd', ['Královský štít (2008)', 'Royal Shield of Arms (2008)'], null, 'Coins_of_the_pound_sterling', SHIELD),
  set('rcm', 'c125', ['Čtvrťáky provincií Kanada 125 (1992)', 'Canada 125 provincial quarters (1992)'], 0.25, 'Quarter_(Canadian_commemorative_coin)', PROVINCES),
  set('ram', 'c2', ['Pamětní a barevné 2 dolary (' + range(au2c) + ')', 'Commemorative and coloured $2 (' + range(au2c) + ')'], 2, 'Australian_two-dollar_coin', au2c),
  set('ram', 'c1', ['Pamětní 1 dolar (' + range(au1c) + ')', 'Commemorative $1 (' + range(au1c) + ')'], 1, 'Australian_one-dollar_coin', au1c),
  set('ram', 'c50', ['Pamětní 50 centů (' + range(au50c) + ')', 'Commemorative 50c (' + range(au50c) + ')'], 0.5, 'Australian_fifty-cent_coin', au50c),
];
const file = new URL('../data/coin-sets-mints.json', import.meta.url);
writeFileSync(file, JSON.stringify({ created: new Date().toISOString().slice(0, 10), sets }) + '\n');
console.log(sets.map((s) => s.key + ' ' + s.coins.length + ' (' + s.coins.filter((c) => c[5] != null).length + ' with mintage)').join(', '));
