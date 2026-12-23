// P2 · CSV import from Collectr, TCGplayer, PriceCharting, Dex, TCG Collector, Dragon Shield,
// Cardmarket or any spreadsheet. Columns are recognised by header names; every row is matched to
// a catalogue printing (or to a card of the Japanese catalogue), shown in a preview, fixable by
// hand and committed in one transaction, i.e. one step in Historie změn that reverts as a whole.
// The export formats of other apps are described in MIGRACE-PLAN.md (section 1).
import { createHash } from 'node:crypto';
import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import { one, all, run, transaction, str, int, fail, albumFor, changeQuantity, activeGame, pokemonOnly } from '../db.mjs';
import { mtgFormat, isMtgRow, matchMtg } from '../mtg-import.mjs';
import { isYgoRow, matchYgo } from '../ygo-import.mjs';
import { register } from './routes.mjs';
import { parseCsv } from './csv.mjs';
import { cardmarketIndex, tcgplayerIndex, tcgplayerExact, setAliases, cardTraits } from './traits.mjs';
import { CONDITIONS } from './copies.mjs';
import { jpCatalog } from './jp.mjs';
import { jaPrinting } from '../jp-catalogue.mjs';
import {
  parseVariant,
  jpVariant,
  CARDMARKET_LANGUAGES,
  nameLanguage,
  gradeText,
  gradeCompany,
  priceChartingProduct,
  looksSealed,
  setPrinting,
  splitName,
  tagWords,
  tagScore,
  nameSimilarity,
} from './import-vocab.mjs';

/* ---------- Columns ---------- */
// Each field takes the first header that matches, in the order of its synonyms.
const SYNONYMS = {
  name: ['name', 'card name', 'product name', 'product-name', 'english name', 'card', 'cardname', 'pokemon'],
  set: ['set', 'set name', 'expansion', 'exp. name', 'expansion name', 'edition', 'setname', 'group', 'console-name'],
  setCode: ['set code', 'exp.', 'exp', 'setcode', 'code', 'set id', 'abbreviation', 'cardcode', 'card code', 'print code'],
  number: ['number', 'card number', 'collector number', 'no', 'no.', '#', 'num', 'card no', 'card #', 'nr'],
  variant: ['variant', 'variance', 'printing', 'card variant', 'finish', 'version', 'print', 'type'],
  foil: ['foil', 'foil?', 'is foil', 'isfoil', 'reverse', 'reverse holo', 'isreverseholo', 'reverse holo?', 'is reverse holo'],
  qty: ['quantity', 'qty', 'amount', 'count', 'copies', 'pocet', 'počet', 'have', 'cardq'],
  condition: ['condition', 'card condition', 'cond', 'stav', 'condition-string'],
  lang: ['language', 'lang', 'card language', 'jazyk'],
  price: ['average cost paid', 'purchase price', 'price paid', 'price bought', 'buy price', 'cost', 'paid', 'price', 'cena'],
  pennies: ['cost-basis-in-pennies'],
  currency: ['currency', 'currency code', 'purchase price currency', 'měna', 'mena'],
  date: ['date purchased', 'date-purchased', 'purchase date', 'date added', 'date', 'added', 'acquired', 'datum', 'date-entered'],
  note: ['notes', 'note', 'comments', 'comment', 'poznámka', 'poznamka'],
  tcgplayer: ['tcgplayer id', 'tcgplayer product id', 'product id', 'productid', 'tcgplayerid'],
  cardmarket: ['idproduct', 'cardmarket id', 'cardmarket product id', 'cm id'],
  grade: ['grade', 'graded', 'grading'],
  company: ['grading-company', 'grading company', 'grader'],
  cert: ['grading-cert-id', 'cert', 'cert number', 'cert #', 'certificate', 'certification number'],
  album: ['portfolio name', 'folder', 'binder', 'album', 'collection name', 'list name'],
  category: ['category', 'product line'],
  watchlist: ['watchlist'],
  region: ['tcg region'],
  scryfall: ['scryfall id', 'scryfall_id', 'scryfallid'],
  rarity: ['rarity', 'card rarity', 'cardrarity', 'set rarity', 'set_rarity'],
};
const norm = (s) =>
  String(s ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
export function mapColumns(header) {
  const h = header.map((x) => norm(x).replace(/\s+/g, ' '));
  const columns = {};
  const used = new Set();
  for (const [field, names] of Object.entries(SYNONYMS))
    for (const n of names) {
      const i = h.findIndex((x, j) => x === n && !used.has(j));
      if (i >= 0) {
        columns[field] = i;
        used.add(i);
        break;
      }
    }
  const has = (n) => h.includes(n);
  let format = 'generic';
  // Magic apps (ManaBox, Moxfield…): server/mtg-import.mjs.
  const mtg = mtgFormat(h);
  if (mtg) format = mtg;
  else if (has('product-name') && has('console-name')) format = 'pricecharting';
  else if (has('tcg region') || has('card number sorting order')) format = 'tcgcollector';
  else if (has('trade quantity') && (has('printing') || has('card name'))) format = 'dragonshield';
  else if (has('portfolio name') || has('average cost paid') || has('variance')) format = 'collectr';
  else if (has('idproduct') || has('idarticle') || has('exp. name')) format = 'cardmarket';
  else if (has('simple name') || (has('product id') && has('sku')) || has('tcgplayer id') || (has('product line') && has('set name')))
    format = 'tcgplayer';
  else if (has('dex') || h.some((x) => x.startsWith('dex '))) format = 'dex';
  // A bare "Price" in an app export is the market price (Collectr, TCGplayer) or the asking
  // price of an offer (Cardmarket stock), never what the collector paid.
  const priceHeader = columns.price == null ? '' : h[columns.price];
  if (['price', 'cena'].includes(priceHeader) && format !== 'generic') delete columns.price;
  if (format !== 'pricecharting') delete columns.pennies;
  return { columns, format };
}
export const defaultCurrency = (format) =>
  ({ cardmarket: 'EUR', collectr: 'USD', tcgplayer: 'USD', dex: 'USD', pricecharting: 'USD', dragonshield: 'USD' })[format] || 'CZK';

/* ---------- Normalising values ---------- */
const LANGS = {
  en: 'en', english: 'en', eng: 'en', anglictina: 'en',
  ja: 'ja', jp: 'ja', japanese: 'ja', japonstina: 'ja',
  de: 'de', german: 'de', deutsch: 'de', nemcina: 'de',
  fr: 'fr', french: 'fr', francais: 'fr',
  it: 'it', italian: 'it', italiano: 'it',
  es: 'es', spanish: 'es', espanol: 'es',
  pt: 'pt', portuguese: 'pt', 'portuguese (brazil)': 'pt',
  ko: 'ko', korean: 'ko', kr: 'ko',
  zh: 'zh', chinese: 'zh', 's-chinese': 'zh', 't-chinese': 'zh', 'simplified chinese': 'zh', 'traditional chinese': 'zh',
  nl: 'nl', dutch: 'nl', pl: 'pl', polish: 'pl', ru: 'ru', russian: 'ru',
};
const ASIAN = new Set(['ja', 'ko', 'zh']);
const COND = [
  [/^(mt|mint|m|gem mint)$/, 'MT'],
  [/^(nm|near mint|nm-mt|near-mint|nm\/m)$/, 'NM'],
  [/^(ex|excellent|ex\+|lightly played\+)$/, 'EX'],
  [/^(gd|good|gd\+|very good)$/, 'GD'],
  [/^(lp|light played|lightly played|lp\+)$/, 'LP'],
  [/^(pl|played|mp|moderately played)$/, 'PL'],
  [/^(po|poor|hp|heavily played|damaged|dmg)$/, 'PO'],
];
export function condition(value) {
  // "NearMint", "LightPlayed" (Dragon Shield); "Near Mint Holofoil" (TCGplayer SKU names).
  const v = norm(String(value ?? '').replace(/([a-z])([A-Z])/g, '$1 $2'))
    .replace(/\s+/g, ' ')
    .replace(/\s+(1st edition|unlimited|reverse holofoil|reverse holo|holofoil|foil|normal)\b.*$/, '');
  if (!v) return null;
  if (CONDITIONS.includes(v.toUpperCase())) return v.toUpperCase();
  for (const [re, code] of COND) if (re.test(v)) return code;
  return null;
}
export function language(value) {
  const v = norm(value);
  return v ? LANGS[v] || LANGS[v.split(/[\s(]/)[0]] || 'xx' : null;
}
export function money(value) {
  let s = String(value ?? '').replace(/[^\d,.\-]/g, '');
  if (!s) return null;
  if (s.includes(',') && s.includes('.')) s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (s.includes(',')) s = /,\d{3}$/.test(s) && !/^0,/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 && n < 1e9 ? Math.round(n * 100) / 100 : null;
}
export function day(value) {
  const s = String(value ?? '').trim();
  let m;
  let y, mo, d;
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s))) [, y, mo, d] = m;
  else if ((m = /^(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/.exec(s))) [, d, mo, y] = m;
  else if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s))) [, mo, d, y] = m;
  else return null;
  const iso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const t = Date.parse(iso + 'T12:00:00Z');
  if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== iso) return null;
  return iso > new Date().toISOString().slice(0, 10) ? null : iso;
}
const truthy = (v) => ['1', 'y', 'yes', 'true', 'x', 'foil', 'ano', 'reverse', 'reverse holo'].includes(norm(v));

/** Collector number key: "135/163" → "135", "TG01" → "TG1", "SWSH001" → "SWSH1". */
export function numberKey(value) {
  const s = String(value ?? '')
    .split('/')[0]
    .replace(/^#/, '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
  const m = /^([A-Z-]*?)0*(\d+)([A-Z]*)$/.exec(s);
  return m ? m[1] + m[2] + m[3] : s;
}
const nameKey = (s) =>
  norm(String(s ?? '').replace(/♂/g, ' m').replace(/♀/g, ' f'))
    .replace(/[’'`]/g, '')
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '');
const SERIES_PREFIX = /^(scarletandviolet|scarletviolet|swordandshield|swordshield|megaevolution|sunandmoon|sunmoon|pokemon)/;
/** Set name key without TCGplayer-style prefixes such as "SWSH05:" or "SV:". */
export function setKey(value) {
  const raw = norm(value).replace(/^(swsh|sv|sm|me|xy|bw|dp)[0-9.]*[a-z]?\s*[:\-–—]\s*/, '');
  const k = nameKey(raw);
  // "Base Set" is a set of its own and would lose its whole name.
  return k === 'baseset' ? 'base' : k.replace(/(baseset|set)$/, '');
}

/** The card's name or its German, French, Spanish, Italian or Portuguese name fits ("Évoli", "Nachtara-ex"). */
function sameName(card, name) {
  const want = nameKey(name);
  if (!want) return false;
  if (nameKey(card.name) === want) return true;
  const names = cardTraits()[card.id]?.names;
  return !!names && Object.values(names).some((n) => nameKey(n) === want);
}

/* ---------- Catalogue index ---------- */
function catalogue() {
  // Other games (ids "mtg-…", "ygo-…", "op-…") are matched by their own adapter (server/mtg-import.mjs), never here.
  const sets = all(`SELECT id,code,name FROM sets WHERE ${pokemonOnly('id')}`);
  const byKey = new Map();
  const add = (k, id) => {
    if (!k) return;
    if (!byKey.has(k)) byKey.set(k, new Set());
    byKey.get(k).add(id);
  };
  for (const s of sets) {
    add('id:' + s.id.toLowerCase(), s.id);
    add('code:' + s.code.toLowerCase(), s.id);
    const k = setKey(s.name);
    // "Mega Evolution" and "Sun & Moon" are nothing but a series name: without it no key is left,
    // and an empty key would join every such set into one.
    if (k) add('name:' + k, s.id);
    const short = k.replace(SERIES_PREFIX, '');
    if (short) add('name:' + short, s.id);
  }
  // Promo sets under their marketplace names.
  for (const [alias, id] of [
    ['swordshieldpromocards', 'swshp'], ['swshpromocards', 'swshp'], ['swordandshieldpromocards', 'swshp'],
    ['scarletvioletpromocards', 'svp'], ['svpromocards', 'svp'], ['scarletandvioletpromocards', 'svp'],
    ['megaevolutionpromocards', 'mep'], ['mepromocards', 'mep'],
  ])
    if (sets.some((s) => s.id === id)) add('name:' + alias, id);
  // Japanese cards ("ja-…") are matched against the Japanese catalogue (matchJp), never here.
  const cards = all(`SELECT id,set_id,number,name FROM cards WHERE id NOT LIKE 'ja-%' AND ${pokemonOnly('id')}`);
  const bySetNumber = new Map(),
    byNameNumber = new Map(),
    bySetName = new Map(),
    byName = new Map(),
    cardById = new Map();
  const push = (map, k, c) => {
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(c);
  };
  for (const c of cards) {
    cardById.set(c.id, c);
    push(bySetNumber, c.set_id + '\u0000' + numberKey(c.number), c);
    push(byNameNumber, nameKey(c.name) + '\u0000' + numberKey(c.number), c);
    push(bySetName, c.set_id + '\u0000' + nameKey(c.name), c);
    push(byName, nameKey(c.name), c);
  }
  const printings = new Map(),
    printingIds = new Set();
  for (const p of all(`SELECT id,card_id,variant,edition FROM printings WHERE lang='en' AND ${pokemonOnly('id')} ORDER BY rowid`)) {
    if (!printings.has(p.card_id)) printings.set(p.card_id, []);
    printings.get(p.card_id).push(p);
    printingIds.add(p.id);
  }
  const setNames = new Map(sets.map((s) => [s.id, s.id + ' ' + s.name]));
  return { byKey, bySetNumber, byNameNumber, bySetName, byName, cardById, printings, printingIds, setNames };
}
function findSets(cat, r) {
  if (r.forceSets) return r.forceSets;
  const hits = new Set();
  const take = (k) => cat.byKey.get(k)?.forEach((id) => hits.add(id));
  if (r.setCode) {
    take('code:' + norm(r.setCode));
    take('id:' + norm(r.setCode));
    const m = /^(swsh|sv|sm|me)0*(\d+(?:\.\d+)?)([a-z]*)$/.exec(norm(r.setCode).replace(/\s+/g, ''));
    if (m) for (const id of [m[1] + m[2] + m[3], m[1] + m[2].padStart(2, '0') + m[3]]) take('id:' + id);
  }
  if (r.set) {
    const code = /^(swsh|sv|sm|me)0*(\d+(?:\.\d+)?)\s*:/i.exec(String(r.set).trim());
    const k = setKey(r.set);
    if (!hits.size) {
      if (k) take('name:' + k);
      const short = k.replace(SERIES_PREFIX, '');
      if (short) take('name:' + short);
    }
    if (!hits.size && code) for (const id of [code[1].toLowerCase() + code[2], code[1].toLowerCase() + code[2].padStart(2, '0')]) take('id:' + id);
  }
  // TCGplayer group names (Collectr uses them too): "EX Dragon", "SM Promos", "World Championship Decks".
  if (!hits.size) for (const id of aliasSets(r)) if (cat.byKey.has('id:' + id.toLowerCase())) hits.add(id);
  return [...hits];
}
/** Catalogue sets of a TCGplayer group name or code, the main set first. */
function aliasSets(r) {
  const aliases = setAliases();
  const fold = (s) => norm(s).replace(/\s+/g, ' ');
  for (const k of [r.setFull && fold(r.setFull), r.set && fold(r.set), r.setCode && 'code:' + fold(r.setCode)]) if (k && aliases.has(k)) return [...aliases.get(k)];
  return [];
}

/* ---------- Choosing the printing ---------- */
// Printing edition tags that do not make a printing special: finish, the unlimited print run and
// (for 1st Edition, which is always shadowless in Base Set) the missing shadow.
const editionTags = (p) => (p.edition || '').split(' · ').filter(Boolean);
const finishOf = (p) => ['holo', 'normal', 'reverse'].find((f) => editionTags(p)[0] === f) || null;
const special = (p, want) =>
  editionTags(p).filter(
    (t) => !['holo', 'normal', 'unlimited'].includes(t) && !(t === 'shadowless' && (want?.shadowless || p.variant === '1st Edition')),
  );
function refine(pool, want, assumed) {
  if (!pool.length) return { candidates: [] };
  if (want?.shadowless && pool.some((p) => p.variant !== '1st Edition')) {
    const s = pool.filter((p) => editionTags(p).includes('shadowless'));
    if (!s.length) return { candidates: pool };
    pool = s;
  }
  if (pool.length === 1) return { printing: pool[0], assumed };
  const plain = pool.filter((p) => !special(p, want).length);
  if (plain.length === 1) return { printing: plain[0], assumed: true };
  return { candidates: pool };
}
/** Picks a printing of one card for the wanted variant (parseVariant output). */
export function pickPrinting(list, want) {
  if (!list.length) return { candidates: [] };
  const v = want?.variant || null;
  if (!v) {
    if (list.length === 1) return { printing: list[0] };
    const base = refine(
      list.filter((p) => ['Normal', 'Holo'].includes(p.variant)),
      want,
      true,
    );
    return base.printing ? base : { candidates: list };
  }
  let pool = list.filter((p) => p.variant === v);
  if (v === '1st Edition' && want.finish) {
    const f = pool.filter((p) => finishOf(p) === want.finish);
    if (f.length) pool = f;
  }
  if (pool.length) return refine(pool, want, false);
  // 1st Edition never falls back to an Unlimited printing.
  if (v === '1st Edition') return { candidates: list };
  // A foil flag on a holo rare without a reverse printing means the holo.
  if (want.fromFoil) {
    const holo = refine(
      list.filter((p) => p.variant === 'Holo'),
      want,
      false,
    );
    if (holo.printing) return holo;
  }
  // Most marketplaces have no separate "Holo" vs "Normal" choice for a holo rare.
  if (v === 'Holo' || v === 'Normal') {
    const base = refine(
      list.filter((p) => ['Normal', 'Holo'].includes(p.variant)),
      want,
      true,
    );
    if (base.printing) return base;
  }
  return { candidates: list };
}
// Name tags that describe the printing itself ("(Prerelease) [Staff]", "(Cosmos Holo)").
const VARIANT_TAG = /prerelease|staff|cosmos|reverse|holo|foil|poke ?ball|master ?ball|1st edition|shadowless|unlimited/i;
function wanted(r) {
  // TCGplayer-style names carry pattern printings: "Bulbasaur (Poke Ball Pattern)".
  const tags = (r.tags || []).filter((t) => VARIANT_TAG.test(t));
  const w = parseVariant([r.pattern, ...tags, r.variant].filter(Boolean).join(' '));
  if (!w.variant && !w.unknown && r.foil) {
    w.variant = 'Reverse';
    w.fromFoil = true;
  }
  if (r.shadowless) w.shadowless = true;
  if (r.first && (!w.variant || w.variant === 'Holo' || w.variant === 'Normal')) {
    w.finish = w.finish || (w.variant === 'Holo' ? 'holo' : null);
    w.variant = '1st Edition';
  }
  return w;
}
const PLAIN_FINISH = { Normal: 'normal', Holo: 'holo', Reverse: 'reverse' };
/** A printing that fits the wanted variant: the same variant, or a stamp with the same finish. */
function compatible(p, want) {
  if (!want.variant || p.variant === want.variant) return true;
  const fin = PLAIN_FINISH[want.variant];
  return !!fin && p.variant === 'Stamped' && (finishOf(p) || fin) === fin;
}
// Printings that are a stamp or a product line of their own; a plain finish word can be one of them.
const SPECIAL = new Set(['Stamped', 'Battle Academy', 'Prize Pack', 'Trick or Trade', 'Holiday Calendar', 'GameStop stamped', 'EB Games stamped', '7-Eleven stamped', 'Prerelease', 'Prerelease Staff', 'Cosmos', 'Cosmos Reverse']);
// Holo and reverse are both foil: TCGplayer calls a crosshatch league stamp "Reverse Holofoil".
const foilFits = (a, b) => !a || !b || a === b || (a !== 'normal' && b !== 'normal');
/**
 * The best printing for tag words, when exactly one scores highest. Stamps count for any plain
 * finish (TCGplayer calls a crosshatch league stamp "Reverse Holofoil"); the same finish only
 * breaks ties.
 */
function byTags(list, want, words) {
  if (!words?.size || list.length < 2) return null;
  const fin = PLAIN_FINISH[want.variant] || want.finish;
  const scored = list
    .filter((p) => !want.variant || p.variant === want.variant || (PLAIN_FINISH[want.variant] && SPECIAL.has(p.variant) && foilFits(finishOf(p), fin)))
    .map((p) => {
      const name = SPECIAL.has(p.variant) && p.variant !== 'Stamped' ? tagScore(p.variant.toLowerCase().replace(/ /g, '-'), words) : 0;
      const finish = fin && (finishOf(p) === fin || (!finishOf(p) && p.variant === want.variant)) ? 0.01 : 0;
      return [p, tagScore(p.edition, words) + name, finish];
    })
    .filter(([, s]) => s > 0)
    .map(([p, s, f]) => [p, s + f])
    .sort((a, b) => b[1] - a[1]);
  return scored.length && (scored.length === 1 || scored[0][1] > scored[1][1]) ? scored[0][0] : null;
}
function decide(cat, card, want, how, words) {
  const list = cat.printings.get(card.id) || [];
  // A ball pattern is that one printing or a question, never the plain Reverse.
  if (want.ball) {
    const exact = list.filter((p) => p.variant === 'Reverse' && editionTags(p).includes(want.ball));
    return exact.length === 1 ? { status: 'matched', reason: how, printing: exact[0].id } : { status: 'ambiguous', reason: 'variant', candidates: list.map((p) => p.id) };
  }
  // "(Pokemon Center Exclusive)", "(City Championships)", "[2nd Place]": stamped printings.
  const tagged = byTags(list, want, words);
  if (tagged) return { status: 'matched', reason: 'tags', printing: tagged.id };
  // A variant the importer does not understand needs a human choice, never a guess.
  if (want.unknown && list.length > 1) return { status: 'ambiguous', reason: 'variant', candidates: list.map((p) => p.id) };
  const pick = want.unknown ? pickPrinting(list, null) : pickPrinting(list, want);
  if (pick.printing) return { status: 'matched', reason: pick.assumed ? 'assumed_variant' : how, printing: pick.printing.id };
  // A plain finish without a printing of its own: the one stamp with that finish
  // (EX-era reverse holos carry the set logo, 30th Celebration cards the anniversary stamp).
  const fin = PLAIN_FINISH[want.variant];
  if (fin) {
    const stamps = list.filter((p) => p.variant === 'Stamped' && finishOf(p) === fin);
    if (stamps.length === 1) return { status: 'matched', reason: 'finish', printing: stamps[0].id };
  }
  return { status: 'ambiguous', reason: 'variant', candidates: (pick.candidates?.length ? pick.candidates : list).map((p) => p.id) };
}

/* ---------- Japanese cards ---------- */
let jpIndex = null;
function jpSets() {
  const jp = jpCatalog();
  if (jpIndex?.src === jp) return jpIndex;
  const byCode = new Map(),
    byName = new Map();
  for (const s of jp.sets.values()) {
    byCode.set(s.id.toLowerCase(), s.id);
    if (s.name) byName.set(nameKey(s.name) || s.name, s.id);
  }
  jpIndex = { src: jp, byCode, byName };
  return jpIndex;
}
/** Japanese rows go to Japanese printings (ids "ja-…"), never to English ones. */
function matchJp(r, want) {
  const jp = jpCatalog();
  if (!jp.cards.length) return { status: 'unmatched', reason: 'language' };
  const idx = jpSets();
  const ids = new Set();
  // "SV2a: Pokemon Card 151" (Collectr, TCGplayer), a set code column, or the set id itself.
  const prefix = /^\s*([A-Za-z]{1,6}\d{0,3}[a-zA-Z]?)\s*[:\-–—]/.exec(r.set || '')?.[1];
  for (const c of [r.setCode, prefix, r.set]) {
    const k = String(c || '').toLowerCase().trim();
    if (k && idx.byCode.has(k)) ids.add(idx.byCode.get(k));
  }
  if (!ids.size && r.set) {
    const id = idx.byName.get(nameKey(r.set) || r.set);
    if (id) ids.add(id);
  }
  if (!ids.size) return { status: 'unmatched', reason: 'jp_set' };
  if (!r.number) return { status: 'unmatched', reason: 'number' };
  const cards = [...ids].flatMap((id) => (jp.bySet.get(id) || []).filter((c) => numberKey(c.number) === numberKey(r.number)));
  if (cards.length !== 1) return { status: 'unmatched', reason: 'jp_card' };
  const c = cards[0];
  if (want.unknown && r.variant) return { status: 'unmatched', reason: 'jp_variant' };
  let variant = jpVariant(want);
  if (!variant) {
    const base = (c.variants || ['normal']).filter((v) => v === 'normal' || v === 'holo');
    variant = base.length === 1 ? base[0] : c.variants?.length === 1 ? c.variants[0] : null;
  }
  if (!variant || variant === 'other' || (c.variants && !c.variants.includes(variant))) return { status: 'unmatched', reason: 'jp_variant' };
  return { status: 'matched', reason: 'jp', jp: { card: c.id, variant } };
}

/** Matches one normalised row to a printing (or to a Japanese card, then `jp` is set). */
export function matchRow(cat, r) {
  const out = (status, reason, extra = {}) => ({ status, reason, ...extra });
  if (r.game === 'mtg') return matchMtg(r);
  if (r.game === 'ygo') return matchYgo(r);
  const want = wanted(r);
  if (r.lang === 'ja') return matchJp(r, want);
  if (r.lang && ASIAN.has(r.lang)) return out('unmatched', 'language');
  if (r.lang === 'xx') return out('unmatched', 'language');
  // Tags of the name; the group name too when it collects many sets ("Jumbo Cards",
  // "Battle Academy", "Professor Program Promos"), never a plain set name ("SM - Ultra Prism").
  const tagged = tagWords(...(r.tags || []));
  const words = new Set(tagged);
  if (aliasSets(r).length > 1) for (const w of tagWords.group(r.setFull || r.set || '')) words.add(w);
  if (r.tcgplayer) {
    // Printings with an edition have a product and subtype of their own (1st Edition Holofoil,
    // Pokémon Center stamps…). "Unlimited" is left to the rules below: TCGplayer does not tell
    // the copyright lines of an unlimited print run apart.
    const exact = r.variant && !/^unlimited/i.test(r.variant) ? tcgplayerExact().get(Number(r.tcgplayer) + '|' + r.variant.trim()) : null;
    if (exact && cat.printingIds.has(exact)) return out('matched', 'tcgplayer', { printing: exact });
    // One TCGplayer product often covers Normal/Holo and Reverse: the Printing column decides.
    const hits = tcgplayerIndex().get(Number(r.tcgplayer)) || [];
    const ids = [...new Set(hits.map((h) => h[0]))];
    const card = ids.length === 1 ? cat.cardById.get(ids[0]) : null;
    if (card) {
      // A product of its own for a pattern or stamp printing (Poké Ball, Master Ball…) wins over
      // a generic finish such as "Holofoil" in the Printing column.
      const plain = ['Normal', 'Holo', 'Reverse'];
      const own = hits.length === 1 && (!plain.includes(hits[0][1]) ? !want.variant || plain.includes(want.variant) : !r.variant && !r.foil && !r.first && !r.shadowless);
      if (own) {
        const exactly = (cat.printings.get(card.id) || []).filter((p) => p.variant === hits[0][1]);
        if (exactly.length === 1) return out('matched', 'tcgplayer', { printing: exactly[0].id });
      }
      return decide(cat, card, want, 'tcgplayer', words);
    }
  }
  let cards = [];
  if (r.cardmarket) cards = (cardmarketIndex().get(Number(r.cardmarket)) || []).map((id) => cat.cardById.get(id)).filter(Boolean);
  let how = cards.length ? 'cardmarket' : '';
  let sets = [];
  const inSets = (list) => list.flatMap((s) => cat.bySetName.get(s + '\u0000' + nameKey(r.name)) || []);
  if (!cards.length && (r.number || r.name)) {
    sets = findSets(cat, r);
    if (r.number) for (const s of sets) cards.push(...(cat.bySetNumber.get(s + '\u0000' + numberKey(r.number)) || []));
    how = sets.length ? 'set' : '';
    if (cards.length > 1 && r.name) {
      const named = cards.filter((c) => sameName(c, r.name));
      if (named.length) cards = named;
    }
    const fits = (c) => sameName(c, r.name) || nameSimilarity(c.name, r.name) >= 0.75;
    if (r.name && !cards.some(fits)) {
      const global = r.number ? cat.byNameNumber.get(nameKey(r.name) + '\u0000' + numberKey(r.number)) || [] : [];
      const named = sets.length ? inSets(sets) : [];
      // A set of its own: another numbering (30th Classic Collection, prefixed promos) → the name
      // within the set. A group of many sets (Deck Exclusives…): the same name and number anywhere first.
      const order = sets.length <= 2 ? [[named, 'name_in_set'], [global, 'name']] : [[global, 'name'], [named, 'name_in_set']];
      for (const [list, kind] of order)
        if (kind === 'name' && cards.length && sets.length <= 2) continue;
        else if (list.length === 1 || (list.length > 1 && kind === 'name' && !cards.length)) {
          cards = list;
          how = kind;
          break;
        }
    }
  }
  if (!cards.length) return out('unmatched', !r.number ? 'number' : sets.length ? 'card' : 'set');
  if (cards.length > 1 && tagged.size) {
    // League, championship and World Championship cards share number and name across sets:
    // the stamp or the set (year, deck) named in the tags decides.
    const score = (c) => {
      const printings = Math.max(0, ...(cat.printings.get(c.id) || []).map((p) => tagScore(p.edition, tagged)));
      const set = [...tagWords(cat.setNames.get(c.set_id) || '')].filter((w) => tagged.has(w)).length;
      return printings * 10 + set;
    };
    const order = sets.length ? new Map(sets.map((s, i) => [s, i])) : new Map();
    const ranked = cards.map((c) => [c, score(c) - (order.get(c.set_id) ?? sets.length) / 1000]).sort((a, b) => b[1] - a[1]);
    if (ranked[0][1] > 0.5 && ranked[0][1] - ranked[1][1] > 0.5) cards = [ranked[0][0]];
  }
  if (cards.length > 1) {
    const candidates = cards.flatMap((c) => cat.printings.get(c.id) || []).slice(0, 12);
    return out('ambiguous', 'card', { candidates: candidates.map((p) => p.id) });
  }
  const card = cards[0];
  if (r.name && how !== 'name' && how !== 'name_in_set') {
    const a = nameKey(card.name),
      b = nameKey(r.name);
    // "Speed L Energy" for "Speed Lightning Energy": close enough on the same set and number.
    if (a !== b && !a.includes(b) && !b.includes(a) && nameSimilarity(card.name, r.name) < 0.75 && !sameName(card, r.name))
      return out('ambiguous', 'name', { candidates: (cat.printings.get(card.id) || []).map((p) => p.id) });
  }
  return decide(cat, card, want, how || 'set', words);
}

/** Reads one CSV row into normalised fields using the detected columns and format. */
export function normalise(cells, columns, format = 'generic') {
  const get = (f) => (columns[f] == null ? '' : String(cells[columns[f]] ?? '').trim());
  const qtyRaw = get('qty');
  const qty = qtyRaw === '' ? 1 : Math.trunc(Number(qtyRaw.replace(/\s/g, '').replace(',', '.')));
  let name = get('name'),
    set = get('set'),
    number = get('number'),
    variant = get('variant'),
    skip = null;
  const langRaw = get('lang');
  let lang = format === 'cardmarket' && /^\d{1,2}$/.test(langRaw) ? CARDMARKET_LANGUAGES[Number(langRaw)] || 'xx' : language(langRaw);
  if (format === 'pricecharting') {
    const p = priceChartingProduct(name, set);
    name = p.name;
    set = p.set;
    number = number || p.number;
    variant = variant || p.variant;
    if (p.lang && (!lang || lang === 'en')) lang = p.lang;
    if (!p.pokemon) skip = 'other_game';
  }
  // Collectr marks Japanese and Chinese cards only in the name: "Mew ex (JP)".
  const tagged = nameLanguage(name);
  if (tagged.lang) {
    name = tagged.name;
    if (!lang || lang === 'en') lang = tagged.lang;
  }
  const pattern = /\s*\(((?:poke ?ball|poké ball|master ?ball|energy|cosmos)[^)]*)\)\s*$/i.exec(name);
  if (pattern) name = name.slice(0, pattern.index);
  // "Snorlax - 051 (Pokemon Center Exclusive)": plain name, tags for the stamp, number if missing.
  const fullName = get('name');
  const split = splitName(name);
  name = split.name || name;
  const tags = split.tags.slice(0, 8);
  if (!number && split.number) number = split.number;
  else if (split.number && numberKey(split.number) !== numberKey(number)) tags.push(split.number); // a year: "Ultra Ball - 2013 (…)"
  const category = norm(get('category'));
  if (category) {
    if (!/pokemon/.test(category) && !isMtgRow(format, category) && !isYgoRow(category)) skip = skip || 'other_game';
    else if (/japan/.test(category) && (!lang || lang === 'en')) lang = 'ja';
  }
  if (/^(jp|ja|japan|japanese)$/i.test(get('region')) && (!lang || lang === 'en')) lang = 'ja';
  if (truthy(get('watchlist'))) skip = skip || 'watchlist';
  const setFull = set;
  const printed = setPrinting(set);
  if (!skip && ['collectr', 'tcgplayer'].includes(format) && looksSealed(name, number)) skip = 'sealed';
  const g = gradeText(get('grade'));
  const company = gradeCompany(get('company')) || g?.company || null;
  const cert = /^[A-Za-z0-9-]{4,24}$/.test(get('cert')) ? get('cert') : '';
  const grade = g?.grade || (cert ? /\b(\d{1,2}(?:\.5)?)\b/.exec(get('condition'))?.[1] || '' : '');
  const gradeNote = g && !(cert && company) ? 'Grade: ' + [g.company, g.grade].filter(Boolean).join(' ') : '';
  const pennies = Number(get('pennies'));
  const price = format === 'pricecharting' ? (pennies > 0 && pennies < 1e11 ? Math.round(pennies) / 100 : null) : money(get('price'));
  return {
    name: name.slice(0, 200),
    fullName: fullName !== name ? fullName.slice(0, 200) : undefined,
    tags: tags.length ? tags.map((t) => t.slice(0, 60)) : undefined,
    set: printed.set.slice(0, 200),
    setFull: setFull !== printed.set ? setFull.slice(0, 200) : undefined,
    setCode: get('setCode').slice(0, 40),
    number: number.slice(0, 40),
    variant: variant.slice(0, 80),
    pattern: pattern ? pattern[1].slice(0, 40) : '',
    foil: truthy(get('foil')),
    first: printed.first,
    shadowless: printed.shadowless,
    qty: Number.isSafeInteger(qty) ? qty : NaN,
    condition: condition(get('condition')),
    conditionRaw: get('condition').slice(0, 40),
    lang,
    price,
    currency: ['CZK', 'EUR', 'USD'].includes(get('currency').toUpperCase()) ? get('currency').toUpperCase() : null,
    date: day(get('date')),
    note: [get('note'), gradeNote].filter(Boolean).join(' · ').slice(0, 1000),
    tcgplayer: /^\d{3,9}$/.test(get('tcgplayer')) ? get('tcgplayer') : '',
    cardmarket: /^\d{3,9}$/.test(get('cardmarket')) ? get('cardmarket') : '',
    company: cert ? company : null,
    cert: company ? cert : '',
    grade,
    album: get('album').slice(0, 70),
    // Magic rows go to server/mtg-import.mjs (Scryfall id, raw finish text, game).
    scryfall: get('scryfall').slice(0, 40) || undefined,
    foilRaw: isMtgRow(format, category, activeGame()) ? get('foil').slice(0, 20) : undefined,
    langRaw: isMtgRow(format, category, activeGame()) ? langRaw.slice(0, 30) : undefined,
    game: isMtgRow(format, category, activeGame()) ? 'mtg' : isYgoRow(category, activeGame()) ? 'ygo' : undefined,
    // Yu-Gi-Oh! rows (server/ygo-import.mjs) pick the printing by rarity.
    rarity: isYgoRow(category, activeGame()) ? get('rarity').slice(0, 60) || undefined : undefined,
    skip,
  };
}

/** Stable identity of a source row, so a later import of the same export adds only what is new. */
function sourceKey(format, r) {
  const parts = [format, r.album, norm(r.setCode), setKey(r.set), numberKey(r.number), nameKey(r.name), norm(r.variant), norm(r.pattern), (r.tags || []).join('|'), r.foil ? 'f' : '', r.first ? '1' : '', r.shadowless ? 's' : '', r.lang || '', r.condition || r.conditionRaw || '', r.cert || '', r.tcgplayer || r.cardmarket || ''];
  return createHash('sha1').update(JSON.stringify(parts)).digest('hex').slice(0, 20);
}

/* ---------- Import lifecycle ---------- */
function ownImport(u, id) {
  const imp = one('SELECT * FROM user_imports WHERE id=? AND user_id=?', int(Number(id), 1, Number.MAX_SAFE_INTEGER), u);
  if (!imp) fail('import_not_found', 404);
  return imp;
}
function newImport(u, format, filename, columns, header) {
  if (one("SELECT count(*) n FROM user_imports WHERE user_id=? AND state='preview'", u).n >= 5) {
    run("UPDATE user_imports SET state='cancelled' WHERE user_id=? AND state='preview' AND id=(SELECT min(id) FROM user_imports WHERE user_id=? AND state='preview')", u, u);
  }
  const id = run(
    'INSERT INTO user_imports(user_id,format,filename,columns,header) VALUES(?,?,?,?,?)',
    u,
    format,
    str(filename || '', 200, false),
    JSON.stringify(columns),
    JSON.stringify(header.slice(0, 60)),
  ).lastInsertRowid;
  return one('SELECT * FROM user_imports WHERE id=?', id);
}
function openImport(u, id) {
  const imp = ownImport(u, id);
  if (imp.state !== 'preview') fail('import_closed', 409);
  return imp;
}
/**
 * Matches normalised rows and adds them to an import in preview. Rows read from a screenshot
 * (format "screenshot") always wait for the collector's confirmation, and the same card seen on
 * two overlapping screenshots counts once unless the app showed a quantity.
 */
function addRows(u, imp, rows) {
  const vision = imp.format === 'screenshot';
  const start = one('SELECT coalesce(max(n),0) n FROM user_import_rows WHERE import_id=?', imp.id).n;
  if (start + rows.length > 20000) fail('too_many_rows', 413);
  const cat = catalogue();
  // Identical rows (TCG Collector repeats them) are told apart by their occurrence.
  const seen = new Map();
  for (const { k } of all("SELECT json_extract(raw,'$.key') k FROM user_import_rows WHERE import_id=?", imp.id)) {
    const [base, occ] = String(k || '').split(':');
    if (base) seen.set(base, Math.max(seen.get(base) || 0, Number(occ) || 0));
  }
  const prior = new Map(all('SELECT source_key,qty FROM import_source_items WHERE user_id=? AND source=?', u, imp.format).map((p) => [p.source_key, p.qty]));
  let n = start,
    added = 0;
  for (const r of rows) {
    let m;
    if (r.skip) m = { status: 'skipped', reason: r.skip };
    else if (!Number.isFinite(r.qty) || r.qty < 1 || r.qty > 9999) m = { status: 'skipped', reason: 'quantity' };
    else m = matchRow(cat, r);
    if (m.jp) r.jp = m.jp;
    if (m.status === 'unmatched' && ['set', 'card', 'number'].includes(m.reason)) {
      const s = suggest(cat, r);
      if (s.length) m = { ...m, candidates: s };
    }
    if (vision && m.status === 'matched' && m.printing) m = { status: 'ambiguous', reason: 'vision', candidates: [m.printing] };
    delete r.skip;
    let qty = Number.isFinite(r.qty) ? Math.max(0, Math.min(r.qty, 9999)) : 0;
    if (m.status === 'matched' || m.status === 'ambiguous') {
      const base = sourceKey(imp.format, r);
      if (vision && seen.has(base) && !r.qtyShown) continue;
      const occ = (seen.get(base) || 0) + 1;
      seen.set(base, occ);
      r.key = base + ':' + occ;
      const prev = prior.get(r.key) || 0;
      if (prev >= qty) {
        r.prev = prev;
        r.was = m.status;
        m = { ...m, status: 'skipped', reason: 'already_imported' };
      } else if (prev) {
        r.prev = prev;
        r.total = qty;
        qty -= prev;
      }
    }
    run(
      'INSERT INTO user_import_rows(import_id,n,raw,status,reason,printing_id,candidates,qty) VALUES(?,?,?,?,?,?,?,?)',
      imp.id,
      ++n,
      JSON.stringify(r),
      m.status,
      m.reason,
      m.printing || null,
      JSON.stringify(m.candidates || []),
      qty,
    );
    added++;
  }
  return added;
}
export function addImportText(u, b) {
  const text = str(b.text, 4500000);
  const parsed = parseCsv(text, { maxRows: 20000 });
  return transaction(() => {
    let imp;
    if (b.id) imp = openImport(u, b.id);
    else {
      const { columns, format } = mapColumns(parsed.header);
      if (columns.name == null && columns.number == null && columns.tcgplayer == null && columns.cardmarket == null) fail('unknown_columns', 400);
      imp = newImport(u, format, b.filename, columns, parsed.header);
    }
    const columns = JSON.parse(imp.columns);
    // Several files with the same header (TCGplayer lists): each file is a binder of its own.
    const fileAlbum = b.fileAlbum ? String(b.fileAlbum).slice(0, 70) : '';
    const rows = parsed.rows.map((cells) => {
      const r = normalise(cells, columns, imp.format);
      if (!r.album && fileAlbum) r.album = fileAlbum;
      return r;
    });
    addRows(u, imp, rows);
    return importView(u, imp.id);
  });
}
/**
 * Rows read elsewhere (a screenshot): { name, set, number, variant, qty, lang } each. They go
 * through the same normalisation as a CSV row with these columns.
 */
export function addImportRows(u, { id, format, filename, rows }) {
  const header = ['Name', 'Set', 'Number', 'Variant', 'Quantity', 'Language'];
  const { columns } = mapColumns(header);
  return transaction(() => {
    const imp = id ? openImport(u, id) : newImport(u, format, filename, columns, header);
    if (imp.format !== format) fail('import_closed', 409);
    const list = rows.slice(0, 500).map((x) => {
      const cells = [x.name, x.set, x.number, x.variant, x.qty == null ? '' : String(x.qty), x.lang || ''].map((v) => String(v ?? '').slice(0, 200));
      const r = normalise(cells, columns, 'generic');
      if (x.qty != null) r.qtyShown = true;
      if (x.confidence != null) r.confidence = Math.max(0, Math.min(1, Number(x.confidence) || 0));
      if (x.source) r.source = String(x.source).slice(0, 40);
      return r;
    });
    const added = addRows(u, imp, list);
    return { ...importView(u, imp.id), added };
  });
}
/* ---------- A shared Google spreadsheet ---------- */
// Only Google Sheets links, read as CSV; every redirect must stay on Google hosts with public addresses.
const SHEET_HOSTS = [/^docs\.google\.com$/, /^[a-z0-9-]+\.googleusercontent\.com$/];
/** A Google Sheets link (edit, view or "publish to web") → its CSV export URL. */
export function sheetCsvUrl(value) {
  let u;
  try {
    u = new URL(String(value || '').trim());
  } catch {
    fail('sheet_url');
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.hostname !== 'docs.google.com') fail('sheet_url');
  const gid = /[#&?]gid=(\d+)/.exec(u.hash + '&' + u.search)?.[1];
  const published = /^\/spreadsheets\/d\/e\/([\w-]{20,})\//.exec(u.pathname);
  if (published) return `https://docs.google.com/spreadsheets/d/e/${published[1]}/pub?output=csv${gid ? '&gid=' + gid : ''}`;
  const doc = /^\/spreadsheets\/d\/([\w-]{20,})/.exec(u.pathname);
  if (doc) return `https://docs.google.com/spreadsheets/d/${doc[1]}/export?format=csv${gid ? '&gid=' + gid : ''}`;
  fail('sheet_url');
}
/** Private, loopback, link-local and other non-public addresses (IPv4 and IPv6). */
export function privateAddress(ip) {
  const v = String(ip).toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v);
  if (mapped) return privateAddress(mapped[1]);
  if (isIP(v) === 4) {
    const [a, b] = v.split('.').map(Number);
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  if (isIP(v) === 6) return v === '::' || v === '::1' || /^f[cd]/.test(v) || /^fe[89ab]/.test(v);
  return true;
}
const resolveHost = async (host) => (await dnsLookup(host, { all: true })).map((a) => a.address);
async function fetchSheet(url, { fetchImpl = fetch, resolve = resolveHost } = {}) {
  let current = url;
  for (let hop = 0; hop < 5; hop++) {
    const u = new URL(current);
    if (u.protocol !== 'https:' || !SHEET_HOSTS.some((re) => re.test(u.hostname))) fail('host_not_allowed', 400);
    const addresses = await resolve(u.hostname).catch(() => []);
    if (!addresses.length || addresses.some(privateAddress)) fail('host_not_allowed', 400);
    const res = await fetchImpl(current, { redirect: 'manual', signal: AbortSignal.timeout(20000), headers: { Accept: 'text/csv,text/plain' } });
    const next = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
    if (!next) return res;
    current = new URL(next, current).href;
  }
  fail('host_not_allowed', 400);
}
/** Imports a Google spreadsheet shared with "anyone with the link" or published to the web. */
export async function importFromUrl(u, b, opts = {}) {
  const res = await fetchSheet(sheetCsvUrl(b.url), opts);
  if ([401, 403, 404].includes(res.status)) fail('sheet_not_public', 400);
  if (!res.ok) fail('sheet_unavailable', 502);
  if (/html/i.test(res.headers.get('content-type') || '')) fail('sheet_not_public', 400);
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    if (size > 4400000) fail('too_large', 413);
    chunks.push(chunk);
  }
  return addImportText(u, { text: Buffer.concat(chunks).toString('utf8'), filename: 'Google Sheets' });
}

const LABEL_SQL = `SELECT p.id,p.variant,p.edition,c.id card_id,c.name,c.number,s.code set_code,s.name set_name
  FROM printings p JOIN cards c ON c.id=p.card_id JOIN sets s ON s.id=c.set_id WHERE p.id=?`;
function jpLabel(jp) {
  const c = jp && jpCatalog().byId.get(jp.card);
  return c ? { card: c.id, name: c.name, set: c.set, number: c.number, variant: jp.variant } : null;
}
export function importView(u, id, q = {}) {
  const imp = ownImport(u, id);
  const counts = Object.fromEntries(
    all('SELECT status,count(*) n,coalesce(sum(qty),0) copies FROM user_import_rows WHERE import_id=? GROUP BY status', imp.id).map((r) => [r.status, { rows: r.n, copies: r.copies }]),
  );
  const previous = one(
    "SELECT count(*) rows,coalesce(sum(qty),0) copies FROM user_import_rows WHERE import_id=? AND reason='already_imported' AND json_extract(raw,'$.was')='matched'",
    imp.id,
  );
  const albums = one(
    "SELECT count(DISTINCT json_extract(raw,'$.album')) n FROM user_import_rows WHERE import_id=? AND coalesce(json_extract(raw,'$.album'),'')<>''",
    imp.id,
  ).n;
  // Open rows the automatic guess can settle, and guesses made so far.
  const guessable = one(
    "SELECT count(*) n FROM user_import_rows WHERE import_id=? AND qty>0 AND (status='ambiguous' AND candidates<>'[]' OR status='unmatched' AND candidates<>'[]')",
    imp.id,
  ).n;
  const guesses = one("SELECT count(*) n FROM user_import_rows WHERE import_id=? AND reason='auto_guess'", imp.id).n;
  const status = ['matched', 'ambiguous', 'unmatched', 'skipped'].includes(q.status) ? q.status : null;
  const page = Math.max(1, Math.min(1000, Number(q.page) || 1));
  const filter = status ? 'status=?' : "status IN ('ambiguous','unmatched')";
  const rows = all(
    `SELECT n,raw,status,reason,printing_id,candidates,qty FROM user_import_rows WHERE import_id=? AND ${filter} ORDER BY n LIMIT 50 OFFSET ?`,
    imp.id,
    ...(status ? [status] : []),
    (page - 1) * 50,
  ).map((r) => {
    const raw = JSON.parse(r.raw);
    return {
      ...r,
      raw,
      printing: r.printing_id ? one(LABEL_SQL, r.printing_id) : null,
      jp: raw.jp ? jpLabel(raw.jp) : null,
      candidates: JSON.parse(r.candidates).map((p) => one(LABEL_SQL, p)).filter(Boolean),
    };
  });
  return {
    id: imp.id,
    format: imp.format,
    filename: imp.filename,
    state: imp.state,
    created: imp.created,
    columns: JSON.parse(imp.columns),
    header: JSON.parse(imp.header || '[]'),
    currency: defaultCurrency(imp.format),
    counts,
    previous,
    albums,
    guessable,
    guesses,
    report: imp.report ? JSON.parse(imp.report) : null,
    status,
    page,
    rows,
  };
}
/** Cards of the same name anywhere in the catalogue, the same number first (for unmatched rows). */
function suggest(cat, r) {
  if (!r.name) return [];
  const cards = [...(cat.byName.get(nameKey(r.name)) || [])];
  if (!cards.length || cards.length > 40) return [];
  const n = numberKey(r.number);
  cards.sort((a, b) => (numberKey(b.number) === n) - (numberKey(a.number) === n));
  return cards.slice(0, 6).flatMap((c) => (cat.printings.get(c.id) || []).map((p) => p.id)).slice(0, 12);
}
const PRINTING_SQL = 'SELECT p.id,p.variant,p.edition,c.id card_id,c.set_id,c.name FROM printings p JOIN cards c ON c.id=p.card_id WHERE p.id=?';
// Edition tags that make a printing special (no finish, no unlimited run).
const specialTags = (edition) => (edition || '').split(' · ').filter((t) => t && !['holo', 'normal', 'reverse', 'unlimited'].includes(t)).join(' · ');
const setRow = (imp, n, printing, reason, raw) =>
  run(
    `UPDATE user_import_rows SET status='matched',reason=?,printing_id=?${raw ? ',raw=?' : ''} WHERE import_id=? AND n=?`,
    reason,
    printing,
    ...(raw ? [JSON.stringify(raw)] : []),
    imp.id,
    n,
  );
/**
 * One hand-made choice settles similar open rows: rows with the same unknown set text get that
 * set, rows with the same variant wording get the same kind of printing.
 */
function applySimilar(imp, row, chosen) {
  const raw = JSON.parse(row.raw);
  const open = all("SELECT * FROM user_import_rows WHERE import_id=? AND n<>? AND status IN ('ambiguous','unmatched')", imp.id, row.n);
  let cat = null,
    applied = 0;
  const sameSet = ['set', 'card'].includes(row.reason) || row.status === 'unmatched';
  for (const o of open) {
    const r = JSON.parse(o.raw);
    if (sameSet && (r.setFull || r.set) && (r.setFull || r.set) === (raw.setFull || raw.set) && (o.status === 'unmatched' || o.reason === 'card')) {
      cat ??= catalogue();
      const m = matchRow(cat, { ...r, forceSets: [chosen.set_id] });
      if (m.status === 'matched' && m.printing) {
        setRow(imp, o.n, m.printing, 'similar');
        applied++;
        continue;
      }
    }
    if (o.reason === 'variant' && norm(r.variant) === norm(raw.variant) && (r.tags || []).join('|') === (raw.tags || []).join('|')) {
      const pick = JSON.parse(o.candidates)
        .map((id) => one(PRINTING_SQL, id))
        .filter((p) => p && p.variant === chosen.variant && specialTags(p.edition) === specialTags(chosen.edition));
      if (pick.length === 1) {
        setRow(imp, o.n, pick[0].id, 'similar');
        applied++;
      }
    }
  }
  return applied;
}
function resolveRow(u, b) {
  return transaction(() => {
    const imp = ownImport(u, b.id);
    if (imp.state !== 'preview') fail('import_closed', 409);
    const n = int(Number(b.n), 1, 100000);
    const row = one('SELECT * FROM user_import_rows WHERE import_id=? AND n=?', imp.id, n);
    if (!row) fail('row_not_found', 404);
    if (b.printing == null || b.printing === '') {
      run("UPDATE user_import_rows SET status='skipped',reason='by_user',printing_id=NULL WHERE import_id=? AND n=?", imp.id, n);
      return { ok: true, similar: 0 };
    }
    const p = str(b.printing, 500);
    const chosen = one(PRINTING_SQL, p);
    if (!chosen) fail('printing_not_found', 404);
    if (row.qty < 1) fail('invalid_quantity');
    // A hand-picked English printing replaces a Japanese match.
    const raw = JSON.parse(row.raw);
    delete raw.jp;
    setRow(imp, n, p, 'by_user', raw);
    return { ok: true, similar: b.similar === false ? 0 : applySimilar(imp, row, chosen) };
  });
}
/**
 * "Doplnit zbytek odhadem": every open row with candidates gets its most likely printing — the
 * base printing for an unclear variant, the closest name for an unclear card. Marked as a guess.
 */
function autoResolve(u, b) {
  return transaction(() => {
    const imp = ownImport(u, b.id);
    if (imp.state !== 'preview') fail('import_closed', 409);
    let resolved = 0,
      left = 0;
    for (const o of all("SELECT * FROM user_import_rows WHERE import_id=? AND status IN ('ambiguous','unmatched') AND qty>0", imp.id)) {
      const r = JSON.parse(o.raw);
      const cands = JSON.parse(o.candidates)
        .map((id) => one(PRINTING_SQL, id))
        .filter(Boolean);
      const cards = [...new Set(cands.map((p) => p.card_id))];
      let pick = null;
      if (cands.length) {
        // The closest card by name (and number), then its base printing.
        const score = (p) => nameSimilarity(p.name, r.name || p.name) + (numberKey(p.card_id.split('-').pop()) === numberKey(r.number) ? 0.1 : 0);
        const best = cards.length > 1 ? [...cands].sort((a, b) => score(b) - score(a))[0].card_id : cards[0];
        const mine = cands.filter((p) => p.card_id === best);
        const want = wanted(r);
        pick =
          mine.find((p) => want.variant && p.variant === want.variant && !specialTags(p.edition)) ||
          mine.find((p) => ['Normal', 'Holo'].includes(p.variant) && !specialTags(p.edition)) ||
          mine.find((p) => !specialTags(p.edition)) ||
          mine[0];
      }
      if (pick && (o.status === 'ambiguous' || cards.length === 1)) {
        setRow(imp, o.n, pick.id, 'auto_guess');
        resolved++;
      } else left++;
    }
    return { resolved, left };
  });
}
const yes = (v) => v === true || v === 1 || ['1', 'on', 'true', 'yes'].includes(String(v ?? ''));
function commitImport(u, b) {
  return transaction(() => {
    const imp = ownImport(u, b.id);
    if (imp.state !== 'preview') fail('import_closed', 409);
    const newAlbum = (base) => {
      let name = base.slice(0, 70);
      for (let i = 2; one('SELECT id FROM albums WHERE user_id=? AND name=?', u, name); i++) name = `${base.slice(0, 64)} (${i})`;
      return Number(run('INSERT INTO albums(user_id,name) VALUES(?,?)', u, name).lastInsertRowid);
    };
    let fallback = null;
    const defaultAlbum = () =>
      (fallback ??= b.album
        ? albumFor(u, int(Number(b.album), 1, Number.MAX_SAFE_INTEGER))
        : newAlbum(str(b.albumName || `Import ${imp.format} ${new Date().toISOString().slice(0, 10)}`, 70)));
    // "Alba podle zdroje": Collectr portfolios, PriceCharting folders and similar become binders.
    const bySource = b.albums === 'source';
    const sourceAlbums = new Map();
    const albumOf = (r) => {
      if (!bySource || !r.album) return defaultAlbum();
      if (!sourceAlbums.has(r.album)) sourceAlbums.set(r.album, sourceAlbums.size < 50 ? newAlbum(r.album) : defaultAlbum());
      return sourceAlbums.get(r.album);
    };
    const include = yes(b.include_previous);
    const currency = ['CZK', 'EUR', 'USD'].includes(b.currency) ? b.currency : defaultCurrency(imp.format);
    const rows = all(
      `SELECT * FROM user_import_rows WHERE import_id=? AND (status='matched'${
        include ? " OR (reason='already_imported' AND json_extract(raw,'$.was')='matched')" : ''
      }) ORDER BY n`,
      imp.id,
    );
    const remember = (r, qty) =>
      r.key &&
      run(
        `INSERT INTO import_source_items(user_id,source,source_key,qty,import_id) VALUES(?,?,?,?,?)
         ON CONFLICT(user_id,source,source_key) DO UPDATE SET qty=qty+excluded.qty,import_id=excluded.import_id,updated=CURRENT_TIMESTAMP`,
        u,
        imp.format,
        r.key,
        qty,
        imp.id,
      );
    let copies = 0,
      described = 0,
      jp = 0,
      graded = 0,
      committed = 0;
    // The difference to earlier imports is counted again now (audit D03): two previews of the same
    // file made before either was confirmed must not both add the copies the source lists once.
    const priorQty = (key) => (key ? one('SELECT qty FROM import_source_items WHERE user_id=? AND source=? AND source_key=?', u, imp.format, key)?.qty || 0 : 0);
    let already = 0;
    for (const row of rows) {
      const r = JSON.parse(row.raw);
      let qty = include && r.total ? r.total : row.qty;
      if (!include && r.key) {
        const source = r.total || row.qty + (r.prev || 0);
        const fresh = Math.max(0, source - priorQty(r.key));
        already += Math.max(0, qty - fresh);
        qty = Math.min(qty, fresh);
      }
      if (qty < 1) continue;
      if (!row.printing_id) {
        if (!r.jp) continue;
        // Japanese cards are printings of the main catalogue (server/jp-catalogue.mjs).
        const printing = jaPrinting(r.jp.card, r.jp.variant);
        if (!one('SELECT 1 FROM printings WHERE id=?', printing)) continue;
        changeQuantity(u, printing, albumOf(r), qty);
        jp += qty;
        committed++;
        remember(r, qty);
        continue;
      }
      const album = albumOf(r);
      changeQuantity(u, row.printing_id, album, qty);
      copies += qty;
      committed++;
      remember(r, qty);
      const lang = r.lang && r.lang !== 'en' ? r.lang : null;
      const has = r.condition || lang || r.price != null || r.date || r.note || r.cert;
      if (!has) continue;
      let first = null;
      for (let i = 0; i < Math.min(qty, 500); i++) {
        const id = run(
          `INSERT INTO copies(user_id,printing_id,album_id,condition,lang,price_amount,price_currency,acquired,origin,origin_note,note)
           VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
          u,
          row.printing_id,
          album,
          r.condition,
          lang,
          r.price,
          r.price == null ? null : r.currency || currency,
          r.date,
          null,
          'Import ' + imp.format,
          r.note || null,
        ).lastInsertRowid;
        first ??= Number(id);
        described++;
      }
      // A certificate becomes a grading record of the first copy (PriceCharting, cert columns).
      if (r.cert && r.company && first && !one('SELECT 1 FROM grades WHERE user_id=? AND company=? AND certificate=?', u, r.company, r.cert)) {
        const grade = Number(
          run('INSERT INTO grades(user_id,printing_id,company,grade,certificate) VALUES(?,?,?,?,?)', u, row.printing_id, r.company, r.grade || '', r.cert)
            .lastInsertRowid,
        );
        run('UPDATE copies SET grade_id=? WHERE id=?', grade, first);
        graded++;
      }
    }
    const report = { album: fallback ?? sourceAlbums.values().next().value ?? null, albums: new Set([fallback, ...sourceAlbums.values()].filter(Boolean)).size, rows: committed, copies, described, jp, graded, already };
    run("UPDATE user_imports SET state='committed',committed=CURRENT_TIMESTAMP,album_id=?,report=? WHERE id=?", report.album, JSON.stringify(report), imp.id);
    return report;
  });
}

register({
  'POST import': { auth: 'user', fn: ({ u, b }) => addImportText(u, b) },
  'GET import': { auth: 'user', fn: ({ u, q }) => importView(u, q.id, q) },
  'GET imports': {
    auth: 'user',
    fn: ({ u }) =>
      all(
        `SELECT i.id,i.format,i.filename,i.state,i.created,i.report,(SELECT count(*) FROM user_import_rows r WHERE r.import_id=i.id) rows
         FROM user_imports i WHERE i.user_id=? AND i.state!='cancelled' ORDER BY i.id DESC LIMIT 20`,
        u,
      ).map((i) => ({ ...i, report: i.report ? JSON.parse(i.report) : null })),
  },
  'POST import-resolve': { auth: 'user', fn: ({ u, b }) => resolveRow(u, b) },
  'POST import-auto': { auth: 'user', fn: ({ u, b }) => autoResolve(u, b) },
  'POST import-url': { auth: 'user', fn: ({ u, b }) => importFromUrl(u, b) },
  'POST import-commit': { auth: 'user', fn: ({ u, b }) => commitImport(u, b) },
  'POST import-cancel': {
    auth: 'user',
    fn: ({ u, b }) => {
      const imp = ownImport(u, b.id);
      if (imp.state === 'preview') run("UPDATE user_imports SET state='cancelled' WHERE id=?", imp.id);
      return { ok: true };
    },
  },
});
