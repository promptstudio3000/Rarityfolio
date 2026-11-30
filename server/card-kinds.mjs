// The "Typ" filter of card lists (?kind=…): what a kind means in each game. The app's vocabulary of
// the same keys is public/game-filters.js.
//   Pokémon     pokemon · trainer · energy (cards.type) and the energy types (data/card-types.json.gz)
//   Yu-Gi-Oh!   monster · spell · trap and the monster families (inside cards.type, "Synchro Tuner Monster")
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { activeGame } from './db.mjs';

let energy = null;
/** Pokémon energy type per card id ("Grass", two types as "Darkness,Grass"). */
export function energyTypes() {
  if (!energy)
    try {
      energy = JSON.parse(gunzipSync(readFileSync(new URL('../data/card-types.json.gz', import.meta.url)))).types || {};
    } catch {
      energy = {};
    }
  return energy;
}
const ENERGY = ['grass', 'fire', 'water', 'lightning', 'psychic', 'fighting', 'darkness', 'metal', 'dragon', 'fairy', 'colorless'];
const byEnergy = new Map();
/** Ids of the cards of one energy type, as a JSON array for json_each(). */
function energyIds(type) {
  if (!byEnergy.size) {
    const lists = new Map(ENERGY.map((k) => [k, []]));
    for (const [id, value] of Object.entries(energyTypes()))
      for (const one of String(Array.isArray(value) ? value.join(',') : value).split(',')) lists.get(one.trim().toLowerCase())?.push(id);
    for (const [k, ids] of lists) byEnergy.set(k, JSON.stringify(ids));
  }
  return byEnergy.get(type);
}

const POKEMON = { pokemon: 'Pokemon', trainer: 'Trainer', energy: 'Energy' };
const YGO = {
  monster: "c.type LIKE '%Monster%'",
  spell: "c.type='Spell Card'",
  trap: "c.type='Trap Card'",
  normal: "c.type LIKE '%Normal%' AND c.type LIKE '%Monster%'",
  effect: "c.type LIKE '%Effect%'",
  fusion: "c.type LIKE '%Fusion%'",
  ritual: "c.type LIKE '%Ritual%'",
  synchro: "c.type LIKE '%Synchro%'",
  xyz: "c.type LIKE '%XYZ%'",
  pendulum: "c.type LIKE '%Pendulum%'",
  link: "c.type LIKE '%Link%'",
  tuner: "c.type LIKE '%Tuner%'",
};

/** WHERE clause for ?kind= over `cards c` in the active game: { sql, args }, or null when the game has no such kind. */
export function kindClause(kind) {
  const k = String(kind || '').toLowerCase();
  if (!k) return null;
  const game = activeGame();
  if (game === 'pokemon') {
    if (POKEMON[k]) return { sql: 'c.type=?', args: [POKEMON[k]] };
    if (ENERGY.includes(k)) return { sql: 'c.id IN (SELECT value FROM json_each(?))', args: [energyIds(k)] };
  }
  if (game === 'ygo' && YGO[k]) return { sql: '(' + YGO[k] + ')', args: [] };
  // An unknown kind matches nothing rather than everything: the list must not look unfiltered.
  return { sql: '0', args: [] };
}
