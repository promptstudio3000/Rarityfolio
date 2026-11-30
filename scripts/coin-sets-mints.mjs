#!/usr/bin/env node
// Coin series of national mints for "Missing" (server/coins-sets.mjs): which coins each series has,
// by year and release order. Facts only (names, years, order, face value), written down from the
// mints' public programmes; no mintages, no images. Wikipedia is not reachable from the build
// machine and these series are finished, so the lists live here.
//   U.S. Mint             50 State Quarters, America the Beautiful, American Women, Presidential $1
//   Royal Mint (UK)       London 2012 Olympic 50p, Beatrix Potter 50p, Paddington 50p, Royal Shield 2008
//   Royal Canadian Mint   Canada 125 provincial and territorial quarters 1992
// Output: data/coin-sets-mints.json
//   { sets: [{ key, name:[cs,en], country, currency, value, source, coins:[[id, year, order, name, value?]] }] }
//   key "<mint>-<series>" (usm, rm, rcm), coin id "<mint>:<series>-<year>-<order>"
// Usage: node scripts/coin-sets-mints.mjs
import { writeFileSync } from 'node:fs';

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
  'Maya Angelou', 'Dr. Sally Ride', 'Wilma Mankiller', 'Adelina Otero-Warren', 'Anna May Wong',
  'Bessie Coleman', 'Edith Kanakaʻole', 'Eleanor Roosevelt', 'Jovita Idár', 'Maria Tallchief',
  'Patsy Takemoto Mink', 'Dr. Mary Edwards Walker', 'Rev. Dr. Pauli Murray', 'Zitkala-Ša', 'Celia Cruz',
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
  usm: { country: 'US', currency: 'USD', src: 'https://www.usmint.gov/learn/coin-and-medal-programs/' },
  rm: { country: 'GB', currency: 'GBP', src: 'https://www.royalmint.com/discover/uk-coins/' },
  rcm: { country: 'CA', currency: 'CAD', src: 'https://www.mint.ca/' },
};
const set = (mint, key, name, value, source, rows) => ({
  key: mint + '-' + key,
  name,
  country: MINTS[mint].country,
  currency: MINTS[mint].currency,
  value,
  source: MINTS[mint].src + source,
  coins: rows.map(([year, order, n, v]) => [mint + ':' + key + '-' + year + '-' + order, year, order, n, ...(v != null ? [v] : [])]),
});
const sets = [
  set('usm', 'sq', ['Státní čtvrťáky USA (1999–2009)', '50 State Quarters (1999–2009)'], 0.25, '50-state-quarters', STATES),
  set('usm', 'atb', ['Čtvrťáky America the Beautiful (2010–2021)', 'America the Beautiful Quarters (2010–2021)'], 0.25, 'america-the-beautiful-quarters', PARKS),
  set('usm', 'aw', ['Čtvrťáky American Women (2022–2025)', 'American Women Quarters (2022–2025)'], 0.25, 'american-women-quarters', WOMEN),
  set('usm', 'pd', ['Prezidentské dolary (2007–2020)', 'Presidential $1 Coins (2007–2020)'], 1, 'presidential-dollar-coin', PRESIDENTS),
  set('rm', 'oly', ['Olympijské 50 pence (Londýn 2012)', 'London 2012 Olympic 50p'], 0.5, 'olympic-50p-coins/', OLYMPIC),
  set('rm', 'bp', ['Beatrix Potter 50 pence (2016–2018)', 'Beatrix Potter 50p (2016–2018)'], 0.5, 'beatrix-potter-50p-coins/', POTTER),
  set('rm', 'pad', ['Paddington 50 pence (2018–2019)', 'Paddington 50p (2018–2019)'], 0.5, 'paddington-bear-50p-coins/', PADDINGTON),
  set('rm', 'shd', ['Královský štít (2008)', 'Royal Shield of Arms (2008)'], null, 'royal-shield/', SHIELD),
  set('rcm', 'c125', ['Čtvrťáky provincií Kanada 125 (1992)', 'Canada 125 provincial quarters (1992)'], 0.25, '', PROVINCES),
];
const file = new URL('../data/coin-sets-mints.json', import.meta.url);
writeFileSync(file, JSON.stringify({ created: new Date().toISOString().slice(0, 10), sets }) + '\n');
console.log(sets.map((s) => s.key + ' ' + s.coins.length).join(', '));
