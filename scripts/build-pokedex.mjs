// Builds public/assets/pokedex-151.json: the 151 Pokémon of the first generation with their
// types and evolution families (including relatives added in later generations), for the
// Pokédex view of the History page (public/history-dex.js). Usage:
//   node scripts/build-pokedex.mjs DIR_WITH_POKEAPI_CSV [VYSTUP]
// DIR holds these files from https://github.com/PokeAPI/pokeapi/tree/master/data/v2/csv:
// pokemon_species.csv, pokemon_species_names.csv, pokemon_evolution.csv, evolution_triggers.csv,
// pokemon_types.csv, types.csv, type_names.csv, items.csv, item_names.csv, move_names.csv, moves.csv.
// PokeAPI data is BSD-3-Clause (data/PokeAPI-LICENSE.txt). Pokémon names are trademarks of Nintendo.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCsv } from '../server/v2/csv.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const [dir, outArg] = process.argv.slice(2);
if (!dir || !existsSync(join(dir, 'pokemon_evolution.csv'))) {
  console.error('Zadejte adresář s CSV soubory PokeAPI (pokemon_species.csv, pokemon_evolution.csv, …).');
  process.exit(2);
}
const table = (file) => {
  const { header, rows } = parseCsv(readFileSync(join(dir, file), 'utf8'), { maxRows: 200000 });
  return rows.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i]])));
};
const LANG = { 9: 'en', 6: 'de', 5: 'fr', 8: 'it', 7: 'es', 11: 'ja' };
/** { id: { en, de, … } } from a *_names.csv table. */
function names(file, key) {
  const out = new Map();
  for (const r of table(file)) {
    const lang = LANG[r.local_language_id];
    if (!lang || !r.name) continue;
    if (!out.has(r[key])) out.set(r[key], {});
    out.get(r[key])[lang] = r.name;
  }
  return out;
}
// PokeAPI keeps no region on these rows: they evolve from the Galarian form only.
const REGIONAL = { 863: 'galar', 865: 'galar', 866: 'galar' };
const speciesNames = names('pokemon_species_names.csv', 'pokemon_species_id');
const typeNames = names('type_names.csv', 'type_id');
const itemNames = names('item_names.csv', 'item_id');
const moveNames = names('move_names.csv', 'move_id');
const typeId = new Map(table('types.csv').map((r) => [r.id, r.identifier]));
const itemId = new Map(table('items.csv').map((r) => [r.id, r.identifier]));
const moveId = new Map(table('moves.csv').map((r) => [r.id, r.identifier]));
const trigger = new Map(table('evolution_triggers.csv').map((r) => [r.id, r.identifier]));

const all = table('pokemon_species.csv').map((r) => ({ ...r, id: Number(r.id) }));
const gen1Chains = new Set(all.filter((s) => s.id <= 151).map((s) => s.evolution_chain_id));
const family = all.filter((s) => gen1Chains.has(s.evolution_chain_id));

const types = new Map();
for (const r of table('pokemon_types.csv')) {
  const id = Number(r.pokemon_id);
  if (!types.has(id)) types.set(id, []);
  types.get(id)[Number(r.slot) - 1] = typeId.get(r.type_id);
}
// The first PokeAPI row of each species is the original way to evolve; later rows add other
// regions or games.
const evolution = new Map();
for (const r of table('pokemon_evolution.csv')) {
  const id = Number(r.evolved_species_id);
  if (!evolution.has(id) || Number(r.id) < Number(evolution.get(id).id)) evolution.set(id, r);
}
const usedItems = new Set(),
  usedMoves = new Set(),
  usedTypes = new Set();
/** A short, language-free description of how a species evolves. */
function how(r) {
  if (!r) return { other: 1 };
  const h = { by: trigger.get(r.evolution_trigger_id) || 'other' };
  if (r.minimum_level) h.lv = Number(r.minimum_level);
  if (r.trigger_item_id) usedItems.add((h.item = itemId.get(r.trigger_item_id)));
  if (r.held_item_id) usedItems.add((h.held = itemId.get(r.held_item_id)));
  if (r.known_move_id || r.used_move_id) usedMoves.add((h.move = moveId.get(r.known_move_id || r.used_move_id)));
  if (r.known_move_type_id) usedTypes.add((h.moveType = typeId.get(r.known_move_type_id)));
  if (r.minimum_happiness) h.friend = 1;
  if (r.minimum_affection) h.friend = 1;
  if (r.time_of_day) h.time = r.time_of_day;
  if (r.location_id) h.place = 1;
  if (r.gender_id) h.gender = r.gender_id === '1' ? 'f' : 'm';
  if (r.trade_species_id) h.tradeFor = Number(r.trade_species_id);
  if (r.minimum_steps) h.steps = 1;
  if (r.minimum_damage_taken) h.damage = 1;
  return h;
}
const species = family
  .sort((a, b) => a.id - b.id)
  .map((s) => {
    const n = speciesNames.get(String(s.id)) || {};
    const { en, ...other } = n;
    const t = (types.get(s.id) || []).filter(Boolean);
    t.forEach((x) => usedTypes.add(x));
    const entry = { dex: s.id, name: en || s.identifier, gen: Number(s.generation_id), chain: Number(s.evolution_chain_id), types: t };
    if (Object.keys(other).length) entry.names = other;
    if (s.evolves_from_species_id) {
      entry.from = Number(s.evolves_from_species_id);
      entry.how = how(evolution.get(s.id));
      if (REGIONAL[s.id]) entry.how.region = REGIONAL[s.id];
    }
    if (s.is_baby === '1') entry.baby = 1;
    if (s.is_legendary === '1') entry.legendary = 1;
    if (s.is_mythical === '1') entry.mythical = 1;
    return entry;
  });
const dict = (ids, byName, map) => Object.fromEntries([...ids].filter(Boolean).sort().map((id) => [id, byName.get([...map].find(([, v]) => v === id)?.[0]) || { en: id }]));
const out = resolve(outArg || join(root, 'public', 'assets', 'pokedex-151.json'));
const body = {
  source: 'https://github.com/PokeAPI/pokeapi/tree/master/data/v2/csv',
  license: 'PokeAPI data, BSD-3-Clause (data/PokeAPI-LICENSE.txt). Pokémon and Pokémon character names are trademarks of Nintendo.',
  types: dict(usedTypes, typeNames, typeId),
  items: dict(usedItems, itemNames, itemId),
  moves: dict(usedMoves, moveNames, moveId),
  species,
};
writeFileSync(out, JSON.stringify(body) + '\n');
console.log(JSON.stringify({ species: species.length, gen1: species.filter((s) => s.dex <= 151).length, families: new Set(species.map((s) => s.chain)).size, items: usedItems.size, moves: usedMoves.size }));
