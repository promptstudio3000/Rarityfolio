// Rarity and category of One Piece cards from the official card list (scripts/op-rarity.mjs writes
// data/op-traits.json). Pure parsing and naming here; server/op-catalogue.mjs applies them to the cards.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from './env.mjs';

/** The official card list (credited under each card with its pictures). */
export const CARD_LIST_URL = 'https://en.onepiece-cardgame.com/cardlist/';

/** The rarity marks printed on the cards, as the filter shows them. */
export const RARITY = {
  L: 'Leader',
  C: 'Common',
  UC: 'Uncommon',
  R: 'Rare',
  SR: 'Super Rare',
  SEC: 'Secret Rare',
  P: 'Promo',
  SP: 'Special',
  'SP CARD': 'Special',
  TR: 'Treasure Rare',
};
export const rarityName = (mark) => RARITY[String(mark || '').trim().toUpperCase()] || String(mark || '').trim();
/** "LEADER" → "Leader"; "CHARACTER" → "Character". */
export const categoryName = (c) => String(c || '').trim().toLowerCase().replace(/^./, (x) => x.toUpperCase());

const decode = (s) =>
  String(s)
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();

/** One card list page → [[code, rarity mark, category]] for the regular prints (parallels left out). */
export function parseCardList(html) {
  const out = [];
  const re = /<dl class="modalCol" id="([^"]+)">[\s\S]*?<div class="infoCol">\s*<span>([^<]*)<\/span>\s*\|\s*<span>([^<]*)<\/span>\s*\|\s*<span>([^<]*)<\/span>/g;
  for (const m of String(html || '').matchAll(re)) {
    const id = decode(m[1]);
    if (id.includes('_')) continue;
    const code = decode(m[2]);
    if (code !== id || !/^[A-Z]+\d*-\d{3}$/.test(code)) continue;
    out.push([code, decode(m[3]), decode(m[4])]);
  }
  return out;
}

/** data/op-traits.json as a Map code → { rarity, type }; empty when the file is missing. */
export function loadOpTraits(path = join(env('DATA') || fileURLToPath(new URL('../data', import.meta.url)), 'op-traits.json')) {
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8'));
    return new Map(Object.entries(raw.cards || {}).map(([code, [mark, category]]) => [code, { rarity: rarityName(mark), type: categoryName(category) }]));
  } catch {
    return new Map();
  }
}
