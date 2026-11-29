// Builds data/card-types.json.gz: the Pokémon type (Grass, Fire…), trainer kind (Supporter,
// Item…) and energy kind of catalogue cards, from TCGdex list filters (one request per value,
// data MIT). Used by the V2 binder planner to filter and sort a binder for a deck.
//   node scripts/build-card-types.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const API = 'https://api.tcgdex.net/v2/en/';
const get = async (path) => {
  const res = await fetch(API + path, { headers: { Accept: 'application/json', 'User-Agent': 'rarityfolio-catalog-build' }, signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(path + ': ' + res.status);
  await new Promise((r) => setTimeout(r, 200));
  return res.json();
};
// Catalogue ids share TCGdex ids for cards that came from TCGdex (card-traits keys).
const known = new Set(Object.keys(JSON.parse(gunzipSync(readFileSync(join(root, 'data', 'card-traits.json.gz')))).cards));
const types = {},
  trainer = {},
  energy = {};
for (const type of await get('types')) {
  for (const c of await get('cards?types=' + encodeURIComponent(type))) {
    if (!known.has(c.id)) continue;
    types[c.id] = types[c.id] ? [].concat(types[c.id], type) : type;
  }
}
for (const kind of await get('trainer-types'))
  for (const c of await get('cards?trainerType=' + encodeURIComponent(kind))) if (known.has(c.id)) trainer[c.id] = kind;
for (const kind of await get('energy-types'))
  for (const c of await get('cards?energyType=' + encodeURIComponent(kind))) if (known.has(c.id)) energy[c.id] = kind;
const payload = {
  built: new Date().toISOString(),
  source: API + 'cards?types=…, trainerType=…, energyType=… (TCGdex, MIT)',
  stats: { typed: Object.keys(types).length, trainers: Object.keys(trainer).length, energies: Object.keys(energy).length },
  types,
  trainer,
  energy,
};
writeFileSync(join(root, 'data', 'card-types.json.gz'), gzipSync(JSON.stringify(payload)));
console.log(JSON.stringify(payload.stats), '→ data/card-types.json.gz');
