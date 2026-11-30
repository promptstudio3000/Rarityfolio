#!/usr/bin/env node
// US Mint coin programmes for "Missing" (server/coins-sets.mjs): which coins each programme has, by
// year and release order. Facts only (names, years, order), written down from the programmes'
// public schedules; no mintages, no images. Wikipedia is not reachable from the build machine and
// these lists do not change any more (2021, 2025, 2016/2020 are their last years), so they live here.
// Output: data/coin-sets-us.json  { sets: [{ key, name:[cs,en], country, currency, value, source, coins:[[id, year, order, name]] }] }
// Usage: node scripts/coin-sets-us.mjs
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

const SRC = 'https://www.usmint.gov/learn/coin-and-medal-programs/';
const set = (key, name, value, source, rows) => ({
  key: 'usm-' + key,
  name,
  country: 'US',
  currency: 'USD',
  value,
  source: SRC + source,
  coins: rows.map(([year, order, n]) => ['usm:' + key + '-' + year + '-' + order, year, order, n]),
});
const sets = [
  set('sq', ['Státní čtvrťáky USA (1999–2009)', '50 State Quarters (1999–2009)'], 0.25, '50-state-quarters', STATES),
  set('atb', ['Čtvrťáky America the Beautiful (2010–2021)', 'America the Beautiful Quarters (2010–2021)'], 0.25, 'america-the-beautiful-quarters', PARKS),
  set('aw', ['Čtvrťáky American Women (2022–2025)', 'American Women Quarters (2022–2025)'], 0.25, 'american-women-quarters', WOMEN),
  set('pd', ['Prezidentské dolary (2007–2020)', 'Presidential $1 Coins (2007–2020)'], 1, 'presidential-dollar-coin', PRESIDENTS),
];
const file = new URL('../data/coin-sets-us.json', import.meta.url);
writeFileSync(file, JSON.stringify({ created: new Date().toISOString().slice(0, 10), sets }) + '\n');
console.log(sets.map((s) => s.key + ' ' + s.coins.length).join(', '));
