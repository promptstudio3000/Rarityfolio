// Lazily loaded reference data shared by V2 features: card traits (Pokédex numbers,
// illustrators, Cardmarket IDs) and TCGplayer product IDs per printing.
import { env } from '../env.mjs';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { root } from '../db.mjs';
import { readData } from '../importer.mjs';

const dataDir = () => env('DATA') || root + 'data';
const cache = new Map();
function load(name, file, build) {
  const path = join(dataDir(), file);
  const key = name + '\u0000' + path;
  if (cache.has(key)) return cache.get(key);
  const value = build(existsSync(path) ? readData(path) : null);
  cache.set(key, value);
  return value;
}

/** card id → { dex?, illustrator?, cm?, names? } */
export const cardTraits = () => load('traits', 'card-traits.json.gz', (data) => data?.cards || {});

/** Cardmarket product id → [card ids] */
export const cardmarketIndex = () =>
  load('cardmarket', 'card-traits.json.gz', (data) => {
    const index = new Map();
    for (const [id, t] of Object.entries(data?.cards || {}))
      for (const cm of t.cm || []) {
        if (!index.has(cm)) index.set(cm, []);
        index.get(cm).push(id);
      }
    return index;
  });

/**
 * TCGplayer product id → [[card id, variant], …]. One product often covers several printings
 * (10k+ products are both Normal/Holo and Reverse), so the export's Printing column decides.
 */
export const tcgplayerIndex = () =>
  load('tcgplayer', 'market-ids.json.gz', (data) => {
    const index = new Map();
    for (const rows of Object.values(data || {}))
      if (Array.isArray(rows))
        for (const [card, variant, product] of rows) {
          const id = Number(product);
          if (!index.has(id)) index.set(id, []);
          index.get(id).push([card, variant]);
        }
    return index;
  });

/**
 * "TCGplayer product|subtype" → printing id for printings with an edition (1st Edition, stamps,
 * separate products for Pokémon Center or prerelease prints), from data/market-ids-exact.json.gz.
 */
export const tcgplayerExact = () =>
  load('tcgplayerExact', 'market-ids-exact.json.gz', (data) => {
    const index = new Map();
    for (const rows of Object.values(data || {}))
      if (Array.isArray(rows)) for (const [printing, product, subtype] of rows) index.set(Number(product) + '|' + subtype, printing);
    return index;
  });

/** TCGplayer group (set) names and codes → catalogue set ids (data/import-set-aliases.json). */
export const setAliases = () =>
  load('setAliases', 'import-set-aliases.json', (data) => {
    const index = new Map();
    const fold = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
    for (const g of data?.groups || [])
      for (const key of [g.name, g.abbreviation ? 'code:' + g.abbreviation : null].filter(Boolean)) {
        const k = fold(key);
        if (!index.has(k)) index.set(k, new Set());
        for (const s of g.sets) index.get(k).add(s);
      }
    return index;
  });

/** Pokémon type, trainer kind and energy kind per card (data/card-types.json.gz). */
export const cardTypes = () => load('types', 'card-types.json.gz', (data) => ({ types: data?.types || {}, trainer: data?.trainer || {}, energy: data?.energy || {} }));

export function resetTraitCache() {
  cache.clear();
}

/** National Pokédex 1–1025: { dex, name, gen, names?, legendary?, mythical? } */
export const speciesList = () => load('species', 'species.json.gz', (data) => data?.species || []);

/** dex → [card ids], illustrator → [card ids], card → [dex] */
export const traitIndex = () =>
  load('traitIndex', 'card-traits.json.gz', (data) => {
    const byDex = new Map(),
      byArtist = new Map(),
      dexOf = new Map(),
      artistOf = new Map();
    for (const [id, t] of Object.entries(data?.cards || {})) {
      for (const d of t.dex || []) {
        if (!byDex.has(d)) byDex.set(d, []);
        byDex.get(d).push(id);
      }
      if (t.dex?.length) dexOf.set(id, t.dex);
      if (t.illustrator) {
        if (!byArtist.has(t.illustrator)) byArtist.set(t.illustrator, []);
        byArtist.get(t.illustrator).push(id);
        artistOf.set(id, t.illustrator);
      }
    }
    return { byDex, byArtist, dexOf, artistOf };
  });
