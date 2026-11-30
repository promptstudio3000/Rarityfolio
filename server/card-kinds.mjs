// What card lists filter by beyond rarity and variant, per game. The app's vocabulary of the same
// keys is public/game-filters.js.
//   ?kind=    Pokémon     pokemon · trainer · energy (cards.type) and the energy types (data/card-types.json.gz)
//             Yu-Gi-Oh!   monster · spell · trap and the monster families (inside cards.type, "Synchro Tuner Monster")
//             Magic       the card types of the type line (cards.type, "Legendary Artifact Creature")
//   ?color=   Magic       w u b r g · c colourless · m multicolour (mtg_cards.colors)
//   ?mv=      Magic       mana value 0…6, 7 = seven and more (mtg_cards.mv)
//   ?format=  Magic       where the card is legal (mtg_cards.legal)
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { activeGame } from './db.mjs';
import { COLORS, FORMATS } from './mtg-catalogue.mjs';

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

const MTG = ['creature', 'instant', 'sorcery', 'artifact', 'enchantment', 'land', 'planeswalker', 'battle', 'token', 'legendary'];
const mtg = (test) => `EXISTS(SELECT 1 FROM mtg_cards mt WHERE mt.card_id=c.id AND ${test})`;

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
  if (game === 'mtg' && MTG.includes(k)) return { sql: "c.type LIKE ?", args: ['%' + k[0].toUpperCase() + k.slice(1) + '%'] };
  // An unknown kind matches nothing rather than everything: the list must not look unfiltered.
  return { sql: '0', args: [] };
}

const NOTHING = { sql: '0', args: [] };
/** WHERE clauses of the game's own filters in a list query `q` (over `cards c`): [{ sql, args }]. */
export function gameClauses(q) {
  const list = [kindClause(q.kind)];
  if (q.color || q.mv || q.format) {
    if (activeGame() !== 'mtg') return [NOTHING];
    if (q.color) {
      const k = String(q.color).toLowerCase();
      const bit = COLORS.indexOf(k);
      list.push(bit >= 0 ? { sql: mtg('mt.colors & ' + (1 << bit)), args: [] } : k === 'c' ? { sql: mtg('mt.colors=0'), args: [] } : k === 'm' ? { sql: mtg('(mt.colors & (mt.colors-1))<>0'), args: [] } : NOTHING);
    }
    if (q.mv) {
      const n = Number(q.mv);
      list.push(Number.isInteger(n) && n >= 0 && n <= 7 ? { sql: mtg(n === 7 ? 'mt.mv>=7' : 'mt.mv=?'), args: n === 7 ? [] : [n] } : NOTHING);
    }
    if (q.format) {
      const bit = FORMATS.indexOf(String(q.format).toLowerCase());
      list.push(bit >= 0 ? { sql: mtg('mt.legal & ' + (1 << bit)), args: [] } : NOTHING);
    }
  }
  return list.filter(Boolean);
}
