// Magic: The Gathering rows in the import wizard (server/v2/imports.mjs → matchRow → matchMtg).
// ManaBox, Moxfield, Archidekt, Deckbox, Delver Lens, Dragon Shield and Cardmarket exports carry
// a Scryfall id, a set code + collector number, or Cardmarket's idProduct. Order:
//   Scryfall id → set code + number → idProduct (unique) → set name + card name (unique).
// The row's language and finish choose the printing; one in another language than the card's
// default is created on demand (ensurePrinting), checked against what Scryfall knows.
import { one, all } from './db.mjs';
import { ensurePrinting, mtgEnabled, cardId, PREFIX } from './mtg-catalogue.mjs';

/** Scryfall's language code of the row: the importer's code, refined from the raw text for Chinese and Phyrexian. */
export function langOf(r) {
  const raw = low(r.langRaw);
  if (/trad|zht|zh-tw|zh_tw|t-chinese|^ct$/.test(raw)) return 'zht';
  if (/simp|zhs|zh-cn|zh_cn|s-chinese|^cs$|chinese|^zh$/.test(raw)) return 'zhs';
  if (/^(ph|phyrexian)$/.test(raw)) return 'ph';
  return r.lang && r.lang !== 'xx' ? r.lang : raw.length === 2 ? raw : 'en';
}
const SID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const low = (s) => String(s ?? '').trim().toLowerCase();

/** Header of a Magic app export: the importer's format name, or null. */
export function mtgFormat(h) {
  const has = (n) => h.includes(n);
  if (has('manabox id') || (has('scryfall id') && has('set code'))) return 'manabox';
  if (has('tradelist count') && has('edition')) return 'moxfield';
  if (has('scryfall id') || has('scryfall_id')) return 'mtg';
  return null;
}
/** Is the row a Magic card? From the format, a category / product line column or the active game. */
export const isMtgRow = (format, category, game) =>
  mtgEnabled() && (['manabox', 'moxfield', 'mtg'].includes(format) || /magic/.test(category || '') || game === 'mtg');

/** Finish of the row: Etched, Foil or Nonfoil (ManaBox "foil"/"etched", Moxfield "foil"/"etched", true/false). */
export function finishOf(r) {
  const s = low(r.variant) + ' ' + low(r.foilRaw);
  if (/etched/.test(s)) return 'Etched';
  if (r.foil || /\bfoil\b/.test(s)) return 'Foil';
  return 'Nonfoil';
}

function findCard(r) {
  if (SID.test(r.scryfall || '')) {
    const hit = one('SELECT card_id FROM mtg_cards WHERE scryfall_id=?', r.scryfall.toLowerCase());
    if (hit) return [hit.card_id, 'scryfall'];
  }
  const code = low(r.setCode || (/^[a-z0-9]{2,6}$/i.test(r.set || '') ? r.set : ''));
  if (code && r.number) {
    const id = cardId(code, String(r.number).trim());
    if (one('SELECT 1 FROM cards WHERE id=?', id)) return [id, 'set_number'];
    // "0042" vs "42"
    const plain = cardId(code, String(r.number).trim().replace(/^0+(?=\d)/, ''));
    if (one('SELECT 1 FROM cards WHERE id=?', plain)) return [plain, 'set_number'];
  }
  if (/^\d{3,9}$/.test(r.cardmarket || '')) {
    const hits = all('SELECT card_id FROM mtg_cards WHERE cardmarket_id=?', Number(r.cardmarket));
    if (hits.length === 1) return [hits[0].card_id, 'cardmarket'];
  }
  if (r.set && r.name) {
    const hits = all(
      `SELECT c.id FROM cards c JOIN sets s ON s.id=c.set_id WHERE c.id LIKE '${PREFIX}%' AND lower(s.name)=? AND lower(c.name)=?`,
      low(r.setFull || r.set),
      low(r.name),
    );
    if (hits.length === 1) return [hits[0].id, 'set_name'];
    if (hits.length > 1) return [null, 'ambiguous', hits.map((h) => h.id)];
  }
  return [null, 'card'];
}

/** matchRow() for a Magic row: { status, reason, printing?, candidates? }. */
export function matchMtg(r) {
  const [card, how, many] = findCard(r);
  if (!card) {
    if (many) {
      const candidates = many.flatMap((c) => all('SELECT id FROM printings WHERE card_id=?', c).map((p) => p.id)).slice(0, 20);
      return { status: 'ambiguous', reason: 'mtg_card', candidates };
    }
    return { status: 'unmatched', reason: 'mtg_' + how };
  }
  const lang = langOf(r);
  const variant = finishOf(r);
  const printing = ensurePrinting(card, variant, lang);
  if (printing) return { status: 'matched', reason: 'mtg_' + how, printing };
  // Scryfall does not know this finish or language for the print: let the collector choose.
  const candidates = all('SELECT id FROM printings WHERE card_id=?', card).map((p) => p.id);
  return { status: 'ambiguous', reason: 'mtg_printing', candidates };
}
