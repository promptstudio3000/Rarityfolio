// Yu-Gi-Oh! rows in the import wizard (server/v2/imports.mjs → matchRow → matchYgo).
// TCGplayer, YGOPRODeck, Dragon Shield and Cardmarket exports carry the print code ("LOB-EN001")
// in a number or code column, often the rarity, sometimes TCGplayer's product id or
// Cardmarket's idProduct. Order:
//   TCGplayer product id → Cardmarket idProduct (unique) → print code + rarity → print code alone
//   when it has one rarity. A code with several rarities and no rarity column goes to the collector.
import { all } from './db.mjs';
import { ygoEnabled, findByCode } from './ygo-catalogue.mjs';

const low = (s) => String(s ?? '').trim().toLowerCase();
/** Is the row a Yu-Gi-Oh! card? From a category / product line column or the active game. */
export const isYgoRow = (category, game) => ygoEnabled() && (/yu-?gi-?oh/.test(category || '') || game === 'ygo');

/** Rarity names as apps write them → as YGOPRODeck does ("UR", "Ultra", "Secret" …). */
function sameRarity(a, b) {
  const x = low(a).replace(/[^a-z0-9']/g, ''),
    y = low(b).replace(/[^a-z0-9']/g, '');
  return !!x && (x === y || x + 'rare' === y || x === y + 'rare');
}

/** matchRow() for a Yu-Gi-Oh! row: { status, reason, printing?, candidates? }. */
export function matchYgo(r) {
  if (/^\d{3,9}$/.test(r.tcgplayer || '')) {
    const hit = all('SELECT printing_id FROM ygo_prints WHERE tcgplayer_id=?', Number(r.tcgplayer));
    if (hit.length === 1) return { status: 'matched', reason: 'ygo_tcgplayer', printing: hit[0].printing_id };
  }
  if (/^\d{3,9}$/.test(r.cardmarket || '')) {
    const hit = all('SELECT printing_id FROM ygo_prints WHERE cardmarket_id=?', Number(r.cardmarket));
    if (hit.length === 1) return { status: 'matched', reason: 'ygo_cardmarket', printing: hit[0].printing_id };
  }
  const text = [r.number, r.setCode, r.fullName, r.name, r.setFull, r.set].filter(Boolean).join(' ');
  const [card] = findByCode(text);
  if (!card) return { status: 'unmatched', reason: 'ygo_code' };
  const rarity = r.rarity || r.variant;
  const fit = rarity ? card.printings.filter((p) => sameRarity(p.variant, rarity) || sameRarity(code(p.id), rarity)) : [];
  if (fit.length === 1) return { status: 'matched', reason: 'ygo_code_rarity', printing: fit[0].id };
  if (card.printings.length === 1) return { status: 'matched', reason: 'ygo_code', printing: card.printings[0].id };
  return { status: 'ambiguous', reason: 'ygo_rarity', candidates: card.printings.map((p) => p.id) };
}
/** "ygo-lob-en005:ScR:" → "ScR" (the short code apps also use). */
const code = (printing) => String(printing).split(':')[1] || '';
