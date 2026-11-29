// Printed set sizes (the number after the slash on a card, e.g. 148/193 → 193) for the scanner.
//   node scripts/build-set-totals.mjs
// Source: TCGdex set list, field cardCount.official. Sets TCGdex does not list (CardCorpus decks,
// energies) have no printed size here; the scanner then relies on name, number and set code.
import { writeFileSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const source = 'https://api.tcgdex.net/v2/en/sets';
const data = (p) => fileURLToPath(new URL('../data/' + p, import.meta.url));
const response = await fetch(source, { headers: { 'User-Agent': 'Rarityfolio/1.0' }, signal: AbortSignal.timeout(30000) });
if (!response.ok) throw Error('TCGdex HTTP ' + response.status);
const list = await response.json();
const catalogue = JSON.parse(gunzipSync(readFileSync(data('catalog.json.gz'))));
const known = new Set(catalogue.sets.map((s) => s.id));
const totals = {};
for (const s of list) if (known.has(s.id) && s.cardCount?.official > 0) totals[s.id] = s.cardCount.official;
writeFileSync(
  data('set-totals.json'),
  JSON.stringify({ source, fetched: new Date().toISOString().slice(0, 10), totals }, null, 0) + '\n',
);
console.log(Object.keys(totals).length + ' of ' + known.size + ' catalogue sets have a printed size');
