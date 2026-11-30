// Card identification from what a scan reads: the collector number with the printed set size
// ("148/193", "TG05/TG30"), the set code printed on 2023+ cards ("PAL EN") and the name.
// The number and set size decide the set; the name only confirms it, so OCR noise in the
// name never picks another card. A card is "certain" only when exactly one card fits all.
import { env } from './env.mjs';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { all, one, str, root, pokemonOnly } from './db.mjs';
import { printedCounts } from './set-printed-counts.mjs';
import { registerScanReader } from './scan-games.mjs';

const dataDir = () => env('DATA') || root + 'data';
export const norm = (v) =>
  String(v ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
/** "SWSH001" → "SWSH1", "025" → "25", "XY67a" → "XY67A", "No. 001" → "NO1". */
export const numberKey = (v) => {
  const m = String(v ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .match(/^([A-Z]*?)0*(\d+)([A-Z]?)$/);
  return m ? m[1] + m[2] + m[3] : String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
};

// OCR confusions inside numbers: O/o→0, I/l/|→1, S→5, B→8, Z→2.
const digits = (s) => s.replace(/[Oo]/g, '0').replace(/[Il|]/g, '1').replace(/S/g, '5').replace(/B/g, '8').replace(/Z/g, '2');
const PREFIX = 'SWSH|HGSS|SVP|SV|SM|XY|BW|DP|TG|GG|RC|SL|SH|CC|H';

/** Collector numbers a text contains, most specific first. */
export function readNumbers(text) {
  const raw = String(text ?? '');
  const out = [];
  const seen = new Set();
  const push = (n) => {
    const id = n.key + '/' + (n.total ? n.total.prefix + n.total.n : '');
    if (!seen.has(id)) seen.add(id), out.push(n);
  };
  // 148/193 · 025/165 · TG05/TG30 · SV49/SV94 · RC5/RC32 · H12/H32, with OCR noise in the digits.
  const slash = new RegExp(
    '(?<![A-Za-z0-9])(' + PREFIX + ')?\\s?([0-9OoIl|SBZ]{1,4})([a-z]?)\\s*[/\\\\]\\s*(' + PREFIX + ')?\\s?([0-9OoIl|SBZ]{1,4})(?![0-9])',
    'g',
  );
  for (const m of raw.matchAll(slash)) {
    const a = digits(m[2]),
      b = digits(m[5]);
    if (!/^\d+$/.test(a) || !/^\d+$/.test(b) || +b === 0) continue;
    push({ key: numberKey((m[1] || '') + a + m[3]), total: { prefix: m[4] || '', n: +b }, raw: m[0].trim() });
  }
  // Promo numbers without a set size: SWSH123, SM210, XY120, BW45, DP12, HGSS05, SVP 045.
  for (const m of raw.matchAll(/(?<![A-Za-z0-9])(SWSH|HGSS|SM|XY|BW|DP)\s?0*(\d{1,3})(?![0-9/])/g))
    push({ key: numberKey(m[1] + m[2]), total: null, promo: m[1], raw: m[0] });
  // 2023+ promos print the set code and a number without a size: "SVP EN 045", "MEP EN 012".
  for (const m of raw.matchAll(/(?<![A-Za-z])([A-Z]{3})\s*EN\s*0*(\d{1,3})(?![0-9]|\s*[/\\])/g))
    push({ key: numberKey(m[2]), total: null, promo: m[1], raw: m[0] });
  // A bare number typed by hand ("148" or "148/193" handled above).
  if (/^\s*[A-Za-z]{0,4}\d{1,4}[A-Za-z]?\s*$/.test(raw)) push({ key: numberKey(raw.trim()), total: null, raw: raw.trim() });
  return out;
}

/** Set codes printed beside the number on 2023+ cards: "PAL EN", "OBF EN 125/197". */
export function readCodes(text) {
  return [...String(text ?? '').matchAll(/(?<![A-Za-z])([A-Z]{3})\s*(?:EN|DE|FR|IT|ES|PT|NL|PL)(?![A-Za-z])/g)].map((m) => m[1]);
}

function levenshtein(a, b) {
  if (a === b) return 0;
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return row[b.length];
}
/** 0–1: how well a card name appears in the read text, tolerant to OCR errors. */
export function nameScore(name, text) {
  const n = norm(name),
    t = ' ' + norm(text) + ' ';
  if (!n) return 0;
  if (t.includes(' ' + n + ' ')) return 1;
  const words = t.trim().split(' '),
    size = n.split(' ').length;
  let best = 0;
  for (let w = Math.max(1, size - 1); w <= size + 1; w++)
    for (let i = 0; i + w <= words.length; i++) {
      const part = words.slice(i, i + w).join(' ');
      if (Math.abs(part.length - n.length) > Math.max(3, n.length / 3)) continue;
      best = Math.max(best, 1 - levenshtein(part, n) / Math.max(part.length, n.length));
    }
  return best;
}

let index = null;
function catalogue() {
  const stamp = one(`SELECT count(*) n,max(rowid) m FROM cards WHERE ${pokemonOnly('id')}`);
  if (index && index.stamp === stamp.n + ':' + stamp.m) return index;
  let totals = {};
  const file = join(dataDir(), 'set-totals.json');
  if (existsSync(file)) totals = JSON.parse(readFileSync(file, 'utf8')).totals || {};
  const sets = new Map();
  // Other games ("mtg-…", "ygo-…", "op-…") have readers of their own (design/SBIRKY-VRSTVY.md kap. 12); this one is Pokémon's.
  for (const s of all(`SELECT id,code,name,series,released FROM sets WHERE ${pokemonOnly('id')}`)) {
    sets.set(s.id, { ...s, total: totals[s.id] || printedCounts[s.id] || null, prefixes: new Map() });
  }
  const cards = all(
    `SELECT c.id,c.name,c.number,c.image,c.rarity,c.set_id FROM illustrated_cards c WHERE ${pokemonOnly('c.id')}`,
  ).map((c) => {
    const set = sets.get(c.set_id);
    const key = numberKey(c.number);
    const prefix = key.match(/^[A-Z]*/)[0];
    set.prefixes.set(prefix, (set.prefixes.get(prefix) || 0) + 1);
    return { ...c, key, prefix, norm: norm(c.name), set };
  });
  // Japanese cards ("ja-…", server/jp-catalogue.mjs) are found by the picture matcher with its
  // language model (scan-match.mjs); the text reading here keeps to English cards and set codes.
  const byId = new Map(cards.map((c) => [c.id, c]));
  const english = cards.filter((c) => !c.id.startsWith('ja-'));
  const byKey = new Map();
  for (const c of english) byKey.set(c.key, [...(byKey.get(c.key) || []), c]);
  const codes = new Map();
  for (const s of sets.values()) if (s.released >= '2023-01-01' && !s.id.startsWith('ja-')) codes.set(s.code.toUpperCase(), s.id);
  index = { stamp: stamp.n + ':' + stamp.m, cards: english, byId, byKey, codes };
  return index;
}

/** Does a printed set size ("193", "TG30") fit this card's set? null when the size is unknown. */
function totalFits(card, total, promo) {
  // Promo numbers carry their set in the prefix (SWSH020, SM210); "SVP 045" names the set code.
  if (promo) return /^(SWSH|HGSS|SM|XY|BW|DP)$/.test(promo) ? card.prefix === promo : card.set.code.toUpperCase() === promo;
  if (!total) return null;
  // Subsets print their own size (TG05/TG30, SV49/SV94): the set's printed size or its count of that prefix.
  if (total.prefix) return card.prefix === total.prefix && (card.set.total === total.n || card.set.prefixes.get(total.prefix) === total.n);
  if (!card.set.total) return null;
  return card.set.total === total.n;
}

const CERTAIN_NAME = 0.75;

/**
 * hints (optional, e.g. from the AI reading): { name, number, total, code, wcd, signature, year }.
 * Returns { certain, candidates, read } where certain is a card or null.
 */
export function identify(text, hints = {}, filter = {}) {
  const { cards, byKey, codes } = catalogue();
  const raw = str(String(text ?? ''), 16000, false);
  const numbers = readNumbers(raw);
  if (hints.number) {
    const t = hints.total ? String(hints.total).toUpperCase().match(/^([A-Z]*)0*(\d+)$/) : null;
    numbers.unshift({ key: numberKey(hints.number), total: t ? { prefix: t[1], n: +t[2] } : null, raw: 'hint' });
  }
  const codeList = [...new Set([...(hints.code ? [String(hints.code).toUpperCase()] : []), ...readCodes(raw)])].filter((c) => codes.has(c));
  const nameText = [hints.name, raw].filter(Boolean).join(' ');
  const pool = new Map();
  const consider = (c) => {
    if (filter.set && c.set_id !== filter.set) return;
    if (filter.series && c.set.series !== filter.series) return;
    if (!pool.has(c.id)) pool.set(c.id, c);
  };
  for (const n of numbers) for (const c of byKey.get(n.key) || []) consider(c);
  // One misread digit (GG89 for GG69): the same name with a number one character away, in a set
  // the read size fits, joins as a candidate. It never becomes certain (its number did not match).
  const target = norm(hints.name || '');
  const oneOff = (a, b) => a.length === b.length && a !== b && [...a].filter((ch, i) => ch !== b[i]).length === 1;
  if (target && ![...pool.values()].some((c) => c.norm === target))
    for (const c of cards)
      if (c.norm === target && numbers.some((n) => oneOff(c.key, n.key) && totalFits(c, n.total, n.promo) !== false)) consider(c);
  // Without a usable number, fall back to the name (prefiltered by a shared word).
  if (!pool.size) {
    const words = new Set(norm(nameText).split(' ').filter((w) => w.length > 2));
    for (const c of cards) if (c.norm.split(' ').some((w) => words.has(w) || (w.length > 4 && [...words].some((x) => x.length > 4 && x.slice(0, 4) === w.slice(0, 4))))) consider(c);
  }
  // World Championships decks reuse the original numbers; a gold border or a player signature
  // points to them (2013+ decks are own sets, 2004–2012 decks are printings named by player).
  const surname = hints.signature ? norm(hints.signature).split(' ').filter((w) => w.length > 2).at(-1) || '' : '';
  const wcd = !!(hints.wcd || surname);
  const signed = (c) =>
    !!surname && !!one("SELECT 1 x FROM printings WHERE card_id=? AND lower(edition) LIKE ?", c.id, '%' + surname + '%');
  const year = /^\d{4}$/.test(String(hints.year || '')) ? +hints.year : 0;
  const scored = [];
  for (const c of pool.values()) {
    const num = numbers.find((n) => n.key === c.key);
    const worlds = /world championships/i.test(c.set.name);
    let fits = num ? totalFits(c, num.total, num.promo) : null;
    if (wcd && num && worlds) fits = true;
    const code = codeList.length ? codeList.includes(c.set.code.toUpperCase()) : null;
    const name = nameScore(c.name, nameText);
    if (num && fits === false && code !== true && !numbers.some((n) => n.key === c.key && n.total == null)) {
      // A read set size that does not fit rules the set out unless the set code says otherwise.
      if (name < 0.95) continue;
    }
    const wcdOk = !wcd || worlds || signed(c);
    const released = +String(c.set.released || '').slice(0, 4);
    const score =
      (num ? 40 : 0) +
      (fits ? 30 : 0) +
      (code ? 25 : code === false ? -20 : 0) +
      name * 30 +
      (wcd ? (wcdOk ? 35 : -25) : 0) +
      (year && released >= year && released <= year + 1 ? 10 : 0);
    if (!num && name < 0.6) continue;
    scored.push({ c, num: !!num, fits, code, name, score, wcdOk });
  }
  scored.sort((a, b) => b.score - a.score || (b.c.set.released || '').localeCompare(a.c.set.released || '') || a.c.id.localeCompare(b.c.id));
  // Certain: exactly one card fits the number with its set size or code AND the name (≥ 0.75).
  // No looser rule: OCR noise reaches 0.5 against unrelated names ("Fraxure" in an Umbreon VMAX
  // read), and a number fragment ("15/20" out of "215/203") then made a wrong card certain.
  const located = scored.filter((s) => s.num && (s.fits || s.code) && s.wcdOk);
  const strong = located.filter((s) => s.name >= CERTAIN_NAME);
  const certainHit = strong.length === 1 ? strong[0] : null;
  // Twins: the same name and number in another set (World Championships decks reprint cards
  // with their original numbers). Reading cannot tell them apart, only the image can.
  // A card the read set size or set code rules out is not a twin.
  const hitNumber = certainHit && numbers.find((n) => n.key === certainHit.c.key);
  const twins = certainHit
    ? (byKey.get(certainHit.c.key) || []).filter(
        (c) =>
          c.id !== certainHit.c.id &&
          c.norm === certainHit.c.norm &&
          totalFits(c, hitNumber?.total, hitNumber?.promo) !== false &&
          !(codeList.length && c.set.released >= '2023-01-01' && !/world championships/i.test(c.set.name) && !codeList.includes(c.set.code.toUpperCase())),
      )
    : [];
  let top = scored.slice(0, 8);
  if (certainHit && !top.includes(certainHit)) top.unshift(certainHit);
  if (twins.length) {
    const ids = new Set(twins.map((c) => c.id));
    top = [certainHit, ...scored.filter((s) => ids.has(s.c.id)), ...top.filter((s) => s !== certainHit && !ids.has(s.c.id))].slice(0, 8);
  }
  const sure = twins.length ? null : certainHit;
  const out = (s) => candidate(s.c, s);
  const candidates = top.map(out);
  return {
    certain: sure ? candidates.find((c) => c.id === sure.c.id) : null,
    twins: twins.length,
    candidates,
    read: { numbers: numbers.map((n) => n.key + (n.total ? '/' + n.total.prefix + n.total.n : '')), codes: codeList },
  };
}

function candidate(c, s = null) {
  return {
    id: c.id,
    name: c.name,
    number: c.number,
    image: c.image,
    rarity: c.rarity,
    set_id: c.set_id,
    set_name: c.set.name,
    code: c.set.code,
    released: c.set.released,
    total: c.set.total,
    score: s ? Math.round(s.score) : null,
    evidence: s ? { number: s.num, total: s.fits, code: s.code, name: Math.round(s.name * 100) / 100 } : null,
    printings: all('SELECT id,variant,edition FROM printings WHERE card_id=? ORDER BY rowid', c.id),
  };
}
/** One catalogue card in the scanner's candidate shape (O(1) lookup by id). */
export function scanCard(id) {
  const c = catalogue().byId.get(id);
  return c ? candidate(c) : null;
}
/** Batch lookup of catalogue cards with printings in one SQL query (used by scan-match). */
export function scanCards(ids) {
  const { byId } = catalogue();
  const list = [...new Set(ids)].map((id) => byId.get(id)).filter(Boolean);
  if (!list.length) return new Map();
  const prints = new Map();
  for (const p of all(
    'SELECT id,card_id,variant,edition FROM printings WHERE card_id IN (SELECT value FROM json_each(?)) ORDER BY rowid',
    JSON.stringify(list.map((c) => c.id)),
  )) {
    let arr = prints.get(p.card_id);
    if (!arr) prints.set(p.card_id, (arr = []));
    arr.push({ id: p.id, variant: p.variant, edition: p.edition });
  }
  return new Map(
    list.map((c) => [
      c.id,
      {
        id: c.id,
        name: c.name,
        number: c.number,
        image: c.image,
        rarity: c.rarity,
        set_id: c.set_id,
        set_name: c.set.name,
        code: c.set.code,
        released: c.set.released,
        total: c.set.total,
        score: null,
        evidence: null,
        printings: prints.get(c.id) || [],
      },
    ]),
  );
}
/** Kept for the manual search box: the candidate list of identify(). */
export function scanCandidates(raw, filter = {}) {
  const r = identify(raw, {}, filter);
  return r.candidates.map((c) => ({
    ...c,
    suggestion: c.printings.length === 1 ? c.printings[0] : null,
  }));
}
registerScanReader('pokemon', { identify, candidates: scanCandidates, image: true, ai: true, live: true });
