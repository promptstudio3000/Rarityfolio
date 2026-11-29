// Packs the Cardmarket price guide for the products in data/cardmarket-ids.json.gz into
// data/cardmarket.json.gz (seeded at start-up; production then refreshes it daily).
//   node scripts/sync-cardmarket.mjs [--guide price_guide_6.json]
// Without --guide it downloads the public guide once (about 16 MB). Node 24, no dependencies.
import { readFileSync, writeFileSync, renameSync } from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { GUIDE_URL, compactGuide } from '../server/cardmarket-guide.mjs';

const args = process.argv.slice(2);
const local = args.includes('--guide') ? args[args.indexOf('--guide') + 1] : null;
const dir = fileURLToPath(new URL('../data/', import.meta.url));
const mapping = JSON.parse(gunzipSync(readFileSync(dir + 'cardmarket-ids.json.gz')));
let guide;
if (local) guide = JSON.parse(readFileSync(local));
else {
  const res = await fetch(GUIDE_URL, { headers: { 'User-Agent': 'Pokelandia/1.0' }, signal: AbortSignal.timeout(120000) });
  if (!res.ok) throw Error('Cardmarket HTTP ' + res.status);
  guide = await res.json();
}
const ids = [...new Set(Object.values(mapping.cards).map(([id]) => id))];
const snapshot = { ...compactGuide(guide, ids), mapping: mapping.version };
const path = dir + 'cardmarket.json.gz';
writeFileSync(path + '.partial', gzipSync(JSON.stringify(snapshot)));
renameSync(path + '.partial', path);
console.log(JSON.stringify({ version: snapshot.version, created: snapshot.created, products: ids.length, priced: snapshot.prices.length }));
