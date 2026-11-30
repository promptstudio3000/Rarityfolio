// Skins of the collections: the look beyond the colour palette (collections-palettes.js), so a
// collection feels like its own hobby while the layout stays the same. A skin sets the hero
// pattern, the frame of the tiles and a typographic touch; public/skins.css holds the rules,
// keyed by :root[data-skin]. Abstract motifs only, never a game's logo, symbols or card frame
// (trademarks, App Store review).
//
//   spark   Pokémon: holo sparkles, foil edge on hover
//   arcane  Magic and other fantasy card games: astrolabe lines, double frame, serif headings
//   duel    Yu-Gi-Oh! and other duel games: hexagon grid, cut corner, tight capitals
//   mint    coins: guilloche rings, round photo with a metal rim, serif numerals
//   post    stamps: postmark waves, perforated edge
//   plain   custom collections: a dot grid in the collection's colour

export const SKINS = ['spark', 'arcane', 'duel', 'mint', 'post', 'plain'];

const BY_KEY = { pokemon: 'spark', mtg: 'arcane', ygo: 'duel' };
const BY_KIND = { pokemon: 'spark', tcg: 'arcane', coins: 'mint', stamps: 'post' };

/** The skin of a collection: its own choice, else by key (built-in games), else by kind. */
export function skinOf(s) {
  if (s?.skin && SKINS.includes(s.skin)) return s.skin;
  return BY_KEY[s?.key] || BY_KIND[s?.kind] || 'plain';
}
