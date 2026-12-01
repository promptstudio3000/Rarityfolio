// The scanner's text reader for One Piece (design/SBIRKY-VRSTVY.md kap. 12). Works on the device's OCR
// text only: no image model, no AI, no paid request.
// Every One Piece card prints its code bottom right ("OP01-001", "ST10-014", "EB01-061", "PRB01-001",
// "P-001"), and that code names exactly one card of our catalogue; the name confirms it. A code has
// several prints (regular, parallel, reprints, Asian), which look alike in text, so the collector picks
// the print unless only one fits the printed language. A name without a readable code lists its codes.
// The reader reads only "op-…" cards, so a One Piece scan never answers with another game's card.
import { all, one, str } from './db.mjs';
import { norm, nameScore } from './scan.mjs';
import { ensureTables } from './op-catalogue.mjs';
import { registerScanReader } from './scan-games.mjs';

const STOP = new Set(['the', 'and', 'for', 'with', 'from', 'don', 'leader', 'character', 'event', 'stage', 'counter', 'trigger', 'power', 'life', 'bandai']);
// OCR confusions in the number part: O→0, I/l/|→1, S→5, B→8, Z→2.
const digits = (s) => s.replace(/[Oo]/g, '0').replace(/[IlL|]/g, '1').replace(/S/g, '5').replace(/B/g, '8').replace(/Z/g, '2');
// … and in the letter part 0→O, 1→I, 5→S, 8→B.
const letters = (s) => s.replace(/0/g, 'O').replace(/1/g, 'I').replace(/5/g, 'S').replace(/8/g, 'B');
/** Japanese text on the card (kana or kanji): the Asian print. */
const JAPANESE = /[぀-ヿ一-鿿]/;

let index = null;
function catalogue() {
  ensureTables();
  const stamp = one("SELECT count(*) n,max(rowid) m FROM cards WHERE id GLOB 'op-*'");
  const key = stamp.n + ':' + stamp.m;
  if (index && index.stamp === key) return index;
  const sets = new Map(all("SELECT id,code,name,series,released FROM sets WHERE id GLOB 'op-*'").map((s) => [s.id, s]));
  const byCode = new Map();
  const byName = new Map();
  const byId = new Map();
  for (const c of all("SELECT id,name,number,image,rarity,set_id FROM cards WHERE id GLOB 'op-*' AND set_id<>'op-don'")) {
    const set = sets.get(c.set_id);
    if (!set) continue;
    const card = { ...c, set, code: set.code + '-' + c.number };
    byCode.set(card.code, card);
    byId.set(card.id, card);
    const n = norm(c.name);
    if (!byName.has(n)) byName.set(n, []);
    byName.get(n).push(card);
  }
  const words = new Map();
  for (const n of byName.keys())
    for (const w of n.split(' '))
      if (w.length > 2 && !STOP.has(w)) {
        if (!words.has(w)) words.set(w, []);
        words.get(w).push(n);
      }
  index = { stamp: key, byCode, byName, byId, words, prefixes: new Set([...sets.values()].map((s) => s.code)) };
  return index;
}

/**
 * Codes in OCR text that exist in the catalogue: "OP01-001", "0P01-0O1", "OPO1 001", "op01–001", "P-001".
 * The dash may come out as –, —, _, ~, a dot, a space or nothing, and OCR glues the rarity and other
 * marks after the code ("opo211469" = OP02-114 + "69"), so every word is searched for a known prefix
 * followed by three digits. A one-letter prefix ("P-001") needs its dash: "P" + digits is common noise.
 */
export function readOpCodes(text, known = catalogue().byCode, prefixes = catalogue().prefixes) {
  const out = [];
  const add = (code) => known.has(code) && !out.includes(code) && out.push(code);
  const raw = String(text ?? '');
  // "OP01 001", "0P01 – 0O1": the prefix and the number as two words.
  for (const m of raw.matchAll(/(?<![A-Za-z0-9])([A-Za-z0-9]{1,5})\s*[-–—_~.]?\s+([0-9OoIlL|SBZ]{3})(?![0-9A-Za-z])/g)) {
    const prefix = matchPrefix(m[1].toUpperCase(), 0, prefixes, true);
    if (prefix && prefix.end === m[1].length) add(prefix.code + '-' + digits(m[2]));
  }
  for (const word of raw.toUpperCase().split(/\s+/)) {
    for (let i = 0; i < word.length; i++) {
      const prefix = matchPrefix(word, i, prefixes, false);
      if (!prefix) continue;
      if (prefix.code.length === 1 && i && /[A-Z]/.test(word[i - 1])) continue; // "P" inside a word
      let j = prefix.end;
      const dash = /[-–—_~.]/.test(word[j] || '');
      if (dash) j++;
      if (prefix.code.length === 1 && !dash) continue;
      const number = digits(word.slice(j, j + 3));
      if (/^\d{3}$/.test(number)) add(prefix.code + '-' + number);
    }
  }
  return out;
}

/** The catalogue prefix ("OP01", "ST10", "EB01", "PRB01", "P") that the word spells at position i,
 * with OCR confusions: letters read as digits and back. */
function matchPrefix(word, i, prefixes, whole) {
  let best = null;
  for (const p of prefixes) {
    if (i + p.length > word.length || (best && best.code.length >= p.length)) continue;
    let ok = true;
    for (let k = 0; k < p.length && ok; k++) {
      const t = word[i + k];
      ok = t === p[k] || letters(t) === p[k] || digits(t) === p[k];
    }
    if (ok && (!whole || i + p.length === word.length)) best = { code: p, end: i + p.length };
  }
  return best;
}

const CERTAIN_NAME = 0.6;

/** Like identify() in scan.mjs, for One Piece: { certain, twins, candidates, read }. */
export function identifyOp(text, hints = {}, filter = {}) {
  const { byCode, byName, byId, words } = catalogue();
  const raw = str(String(text ?? ''), 16000, false);
  const lang = JAPANESE.test(raw) ? 'ja' : 'en';
  const codes = readOpCodes([hints.code, raw].filter(Boolean).join(' '));
  const nameText = [hints.name, raw].filter(Boolean).join(' ');
  const pool = new Map();
  const consider = (c) => {
    if (!c || (filter.set && c.set_id !== filter.set)) return;
    pool.set(c.id, c);
  };
  for (const code of codes) consider(byCode.get(code));
  const textWords = new Set(norm(nameText).split(' ').filter((w) => w.length > 2 && !STOP.has(w)));
  const names = new Set();
  for (const w of textWords) for (const n of words.get(w) || []) names.add(n);
  const typed = raw.length <= 40;
  const queryScore = (n) => {
    const base = nameScore(n, nameText);
    if (base >= 0.6 || !typed || !textWords.size) return base;
    // Manual search ("Luffy", "Zoro", "Ace"): match multi-word names like "Monkey.D.Luffy".
    const nw = n.split(' ');
    const hit = [...textWords].filter((w) => nw.some((x) => x === w || (w.length >= 3 && x.startsWith(w)))).length;
    return hit === textWords.size ? 0.55 : 0;
  };
  const named = [...names]
    .map((n) => ({ n, s: queryScore(n) }))
    .filter((x) => x.s >= (typed ? 0.5 : 0.6))
    .sort((a, b) => b.s - a.s || b.n.length - a.n.length)
    .slice(0, typed ? 12 : 4);
  for (const { n } of named) for (const c of byName.get(n)) consider(c);
  // The cards the picture layer found (server/scan-match.mjs): the printed code picks one of them.
  const picked = new Set((Array.isArray(hints.pool) ? hints.pool : []).filter((id) => byId.has(id)).slice(0, 40));
  for (const id of picked) consider(byId.get(id));

  const scored = [...pool.values()].map((c) => {
    const code = codes.includes(c.code);
    const name = nameScore(c.name, nameText);
    const partial = name >= 0.6 ? name : queryScore(norm(c.name));
    return { c, code, name, score: (code ? 70 : 0) + partial * 30 + (picked.has(c.id) ? 20 : 0) };
  });
  scored.sort((a, b) => b.score - a.score || (b.c.set.released || '').localeCompare(a.c.set.released || '') || a.c.id.localeCompare(b.c.id));
  // Certain: one code read that fits the name; a typed code alone, when it is the only one, too.
  // A code alone is enough only when it was typed (a short query): in a photo's text OCR can misread
  // one digit of the set ("OPOS" for OP09) and the name must agree.
  const located = scored.filter((s) => s.code && (s.name >= CERTAIN_NAME || (typed && codes.length === 1)));
  let sure = located.length === 1 ? located[0] : null;
  // The picture named the card: a read code that is one of its cards settles which.
  if (!sure && picked.size) {
    const byPicture = scored.filter((s) => picked.has(s.c.id) && s.code);
    if (byPicture.length === 1) sure = byPicture[0];
  }
  const twins = !sure && scored[0] && !codes.length && scored[0].name >= 0.9 ? scored.filter((s) => s.c.name === scored[0].c.name).length - 1 : 0;
  const top = scored.slice(0, 8);
  if (sure && !top.includes(sure)) top.unshift(sure);
  const prints = printingsOf(top.map((s) => s.c), lang);
  const candidates = top.map((s) => candidate(s.c, s, prints.get(s.c.id) || []));
  return {
    certain: sure ? candidates.find((c) => c.id === sure.c.id) : null,
    twins,
    candidates,
    read: { numbers: [], codes, lang },
  };
}

/** Prints of each card, those in the printed language first, each in the catalogue's order. */
function printingsOf(cards, lang) {
  const out = new Map();
  if (!cards.length) return out;
  for (const p of all(
    'SELECT id,card_id,variant,edition,lang FROM printings WHERE card_id IN (SELECT value FROM json_each(?)) ORDER BY (lang<>?),rowid',
    JSON.stringify(cards.map((c) => c.id)),
    lang,
  )) {
    if (!out.has(p.card_id)) out.set(p.card_id, []);
    out.get(p.card_id).push({ id: p.id, variant: p.variant, edition: p.edition, lang: p.lang });
  }
  return out;
}

function candidate(c, s, printings) {
  return {
    id: c.id,
    name: c.name,
    number: c.number,
    image: c.image,
    rarity: c.rarity,
    set_id: c.set_id,
    set_name: c.set.name,
    code: c.set.code,
    print_code: c.code,
    released: c.set.released,
    total: null,
    score: Math.round(s.score),
    evidence: { number: s.code, total: null, code: s.code, name: Math.round(s.name * 100) / 100 },
    printings,
  };
}

/** Picture layer (deploy/scan-service/gallery.py, key = printed code): [{ key, sim, name, cards }], best first. */
export function opPicture(top) {
  const { byCode } = catalogue();
  return top
    .map(([key, sim]) => {
      const c = byCode.get(String(key).toUpperCase());
      return c && { key: c.code, sim: Number(sim) || 0, name: c.name, cards: [c] };
    })
    .filter(Boolean);
}
/** Every card with that name, newest set first. */
export const opNamed = (name) =>
  [...(catalogue().byName.get(norm(name)) || [])].sort((a, b) => (b.set.released || '').localeCompare(a.set.released || '') || a.id.localeCompare(b.id));
/** Scanner candidates of catalogue cards, with their prints. */
export function opCandidates(cards) {
  const prints = printingsOf(cards, 'en');
  return cards.map((c) => candidate(c, { code: false, name: 1, score: 0 }, prints.get(c.id) || []));
}

/** The manual search box's list (scanCandidates in scan.mjs); one print in the read language is the suggestion. */
export function scanOpCandidates(raw, filter = {}) {
  const r = identifyOp(raw, {}, filter);
  return r.candidates.map((c) => {
    const mine = c.printings.filter((p) => p.lang === r.read.lang);
    return { ...c, suggestion: c.printings.length === 1 ? c.printings[0] : mine.length === 1 ? mine[0] : null };
  });
}
// A picture gallery of our own card pictures (deploy/scan-service/gallery.py) names the card; the
// device's OCR reads the code. No AI reading.
registerScanReader('op', { identify: identifyOp, candidates: scanOpCandidates, image: true, picture: { of: opPicture, named: opNamed, candidates: opCandidates } });
