// The scanner's text reader for Yu-Gi-Oh! (design/SBIRKY-VRSTVY.md kap. 12).
// Every Yu-Gi-Oh! card prints its code under the artwork, right ("LOB-EN001", older "LOB-001" or
// "LOB-E001"), and that code names exactly one card of our catalogue. The name at the top confirms
// it. The rarity is not printed (it is the foil), so a code with one rarity is the printing, else
// the collector picks it. A name without a readable code lists its prints, newest first.
import { all, one, str } from './db.mjs';
import { norm, nameScore } from './scan.mjs';
import { ensureTables } from './ygo-catalogue.mjs';
import { registerScanReader } from './scan-games.mjs';

const STOP = new Set(['the', 'and', 'for', 'with', 'from', 'into', 'konami', 'effect', 'monster', 'card', 'spell', 'trap']);
// OCR confusions: in the number part O→0, I/l/|→1, S→5, B→8, Z→2; in the set prefix also 0↔O.
const digits = (s) => s.replace(/[Oo]/g, '0').replace(/[IlL|]/g, '1').replace(/S/g, '5').replace(/B/g, '8').replace(/Z/g, '2');

let index = null;
function catalogue() {
  ensureTables();
  const stamp = one("SELECT count(*) n,max(rowid) m FROM cards WHERE id GLOB 'ygo-*'");
  const key = stamp.n + ':' + stamp.m;
  if (index && index.stamp === key) return index;
  const sets = new Map(all("SELECT id,code,name,series,released FROM sets WHERE id GLOB 'ygo-*'").map((s) => [s.id, s]));
  const byCode = new Map();
  const byName = new Map();
  const byId = new Map();
  const byPasscode = new Map();
  for (const c of all("SELECT c.id,c.name,c.number,c.image,c.rarity,c.set_id,y.passcode FROM cards c LEFT JOIN ygo_cards y ON y.card_id=c.id WHERE c.id GLOB 'ygo-*'")) {
    const set = sets.get(c.set_id);
    if (!set) continue;
    const card = { ...c, set, code: set.code + '-' + c.number };
    byCode.set(card.code, card);
    byId.set(card.id, card);
    if (c.passcode != null) {
      if (!byPasscode.has(String(c.passcode))) byPasscode.set(String(c.passcode), []);
      byPasscode.get(String(c.passcode)).push(card);
    }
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
  index = { stamp: key, byCode, byName, byId, byPasscode, words, prefixes: new Set([...sets.values()].map((s) => s.code)) };
  return index;
}

/**
 * Print codes in OCR text that exist in the catalogue: "LOB-EN001", "LOB EN0O1", "L0B-E001", "lob-en001".
 * The dash may come out as –, —, _, ~, a dot or a space.
 */
export function readYgoCodes(text, known = catalogue().byCode, prefixes = catalogue().prefixes) {
  const out = [];
  const re = /(?<![A-Za-z0-9])([A-Za-z0-9]{2,6})\s*[-–—_~.]?\s*([A-Za-z0-9|]{2,7})(?![0-9A-Za-z])/g;
  for (const m of String(text ?? '').matchAll(re)) {
    const raw = m[1].toUpperCase();
    const tail = m[2].toUpperCase();
    const suffixes = suffixesOf(tail);
    addCodes(out, raw, suffixes, known, prefixes);
  }
  // OCR also drops the dash and the spaces ("LOBEN001"): every split of such a word is tried.
  for (const m of String(text ?? '').matchAll(/(?<![A-Za-z0-9])([A-Za-z0-9|]{6,12})(?![A-Za-z0-9])/g)) {
    const word = m[1].toUpperCase();
    for (let p = 2; p <= Math.min(6, word.length - 3); p++) addCodes(out, word.slice(0, p), suffixesOf(word.slice(p)), known, prefixes);
  }
  return out;
}

/** The region (0–3 letters) and number splits of a code's tail; OCR turns 0 into O, so every split is tried ("ENOO1"). */
function suffixesOf(tail) {
  const out = [];
  for (let k = 0; k <= 3 && k < tail.length; k++) {
    const region = tail.slice(0, k);
    const num = digits(tail.slice(k));
    if (/^[A-Z]*$/.test(region) && /^\d{2,4}$/.test(num)) out.push(region + num);
  }
  return out;
}

function addCodes(out, raw, suffixes, known, prefixes) {
  for (const prefix of new Set([raw, raw.replace(/0/g, 'O'), raw.replace(/O/g, '0')])) {
    if (!prefixes.has(prefix)) continue;
    for (const suffix of suffixes) {
      const code = prefix + '-' + suffix;
      if (known.has(code) && !out.includes(code)) out.push(code);
    }
  }
}

const CERTAIN_NAME = 0.6;

/** Like identify() in scan.mjs, for Yu-Gi-Oh!: { certain, twins, candidates, read }. */
export function identifyYgo(text, hints = {}, filter = {}) {
  const { byCode, byName, byId, words } = catalogue();
  const raw = str(String(text ?? ''), 16000, false);
  const codes = readYgoCodes([hints.code, raw].filter(Boolean).join(' '));
  const nameText = [hints.name, raw].filter(Boolean).join(' ');
  const pool = new Map();
  const consider = (c) => {
    if (filter.set && c.set_id !== filter.set) return;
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
    const nw = n.split(' ');
    const hit = [...textWords].filter((w) => nw.some((x) => x === w || (w.length >= 3 && x.startsWith(w)))).length;
    return hit === textWords.size ? 0.55 : 0;
  };
  const named = [...names]
    .map((n) => ({ n, s: queryScore(n) }))
    .filter((x) => x.s >= (typed ? 0.5 : 0.6))
    .sort((a, b) => b.s - a.s || b.n.length - a.n.length)
    .slice(0, typed ? 10 : 4);
  for (const { n } of named) for (const c of byName.get(n)) consider(c);
  // The prints the picture layer found (server/scan-match.mjs): the printed code picks one of them.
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
  // The picture named the card: a read code that is one of its prints settles which.
  if (!sure && picked.size) {
    const byPicture = scored.filter((s) => picked.has(s.c.id) && s.code);
    if (byPicture.length === 1) sure = byPicture[0];
  }
  const twins = !sure && scored[0] && !codes.length && scored[0].name >= 0.9 ? scored.filter((s) => s.c.name === scored[0].c.name).length - 1 : 0;
  const top = scored.slice(0, 8);
  if (sure && !top.includes(sure)) top.unshift(sure);
  const prints = printingsOf(top.map((s) => s.c));
  const candidates = top.map((s) => candidate(s.c, s, prints.get(s.c.id) || []));
  return {
    certain: sure ? candidates.find((c) => c.id === sure.c.id) : null,
    twins,
    candidates,
    read: { numbers: [], codes, lang: 'en' },
  };
}

function printingsOf(cards) {
  const out = new Map();
  if (!cards.length) return out;
  for (const p of all(
    'SELECT id,card_id,variant,edition,lang FROM printings WHERE card_id IN (SELECT value FROM json_each(?)) ORDER BY rowid',
    JSON.stringify(cards.map((c) => c.id)),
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

/** Picture layer (deploy/scan-service/gallery.py, key = passcode, the artwork): [{ key, sim, name, cards }]. */
export function ygoPicture(top) {
  const { byPasscode } = catalogue();
  return top
    .map(([key, sim]) => {
      const cards = byPasscode.get(String(key)) || [];
      const newest = [...cards].sort((a, b) => (b.set.released || '').localeCompare(a.set.released || '') || a.id.localeCompare(b.id));
      return cards.length && { key: String(key), sim: Number(sim) || 0, name: cards[0].name, cards: newest };
    })
    .filter(Boolean);
}
/** Every print with that name (all its artworks), newest set first. */
export const ygoNamed = (name) =>
  [...(catalogue().byName.get(norm(name)) || [])].sort((a, b) => (b.set.released || '').localeCompare(a.set.released || '') || a.id.localeCompare(b.id));
/** Scanner candidates of catalogue cards, with their printings. */
export function ygoCandidates(cards) {
  const prints = printingsOf(cards);
  return cards.map((c) => candidate(c, { code: false, name: 1, score: 0 }, prints.get(c.id) || []));
}

/** The manual search box's list (scanCandidates in scan.mjs). */
export function scanYgoCandidates(raw, filter = {}) {
  return identifyYgo(raw, {}, filter).candidates.map((c) => ({ ...c, suggestion: c.printings.length === 1 ? c.printings[0] : null }));
}
// A picture gallery of our own card pictures (deploy/scan-service/gallery.py) names the card and its
// artwork; the device's OCR reads the set code, which picks the print. No AI reading.
registerScanReader('ygo', { identify: identifyYgo, candidates: scanYgoCandidates, image: true, picture: { of: ygoPicture, named: ygoNamed, candidates: ygoCandidates } });
