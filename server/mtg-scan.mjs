// The scanner's text reader for Magic: The Gathering (design/SBIRKY-VRSTVY.md kap. 12).
// Since 2014 a Magic card prints its collector number, set code and language bottom left
// ("0280 R" over "BLB • EN", older "117/332 U" over "2X2 • EN") and the artist beside them.
// The set code and number name exactly one card; the name at the top only confirms it, the
// artist helps when the name is stylised. Cards from before 2008 print no number: they are
// found by name, and a name with a single printing is certain by itself.
import { all, one, str } from './db.mjs';
import { norm, numberKey, nameScore } from './scan.mjs';
import { ensureTables, ensurePrinting, mtgCard } from './mtg-catalogue.mjs';
import { registerScanReader } from './scan-games.mjs';

/** Language codes printed on the card → Scryfall languages. */
export const PRINTED_LANGS = { EN: 'en', DE: 'de', FR: 'fr', IT: 'it', ES: 'es', PT: 'pt', JP: 'ja', JA: 'ja', RU: 'ru', KO: 'ko', CS: 'zhs', CT: 'zht' };
const LANG_RE = Object.keys(PRINTED_LANGS).join('|');
const STOP = new Set(['the', 'and', 'for', 'with', 'from', 'into', 'wizards', 'coast', 'illus']);

// OCR confusions inside numbers: O/o→0, I/l/|→1, S→5, B→8, Z→2.
const digits = (s) => s.replace(/[Oo]/g, '0').replace(/[Il|]/g, '1').replace(/S/g, '5').replace(/B/g, '8').replace(/Z/g, '2');
/** Every face of a card name: "Delver of Secrets // Insectile Aberration" → both. */
const faces = (name) => String(name).split(' // ');

let index = null;
function catalogue() {
  ensureTables();
  const stamp = one("SELECT count(*) n,max(rowid) m FROM cards WHERE id GLOB 'mtg-*'");
  const key = stamp.n + ':' + stamp.m;
  if (index && index.stamp === key) return index;
  const sets = new Map();
  for (const s of all("SELECT id,code,name,series,released FROM sets WHERE id GLOB 'mtg-*'")) sets.set(s.id, s);
  const byCodeNum = new Map();
  const byName = new Map();
  const byId = new Map();
  for (const c of all(
    "SELECT c.id,c.name,c.number,c.image,c.rarity,c.set_id,c.type,m.artist FROM cards c JOIN mtg_cards m ON m.card_id=c.id WHERE c.id GLOB 'mtg-*'",
  )) {
    const set = sets.get(c.set_id);
    if (!set) continue;
    const card = { ...c, key: numberKey(c.number), set };
    byId.set(c.id, card);
    byCodeNum.set(set.code + '|' + card.key, card);
    for (const f of faces(c.name)) {
      const n = norm(f);
      if (!byName.has(n)) byName.set(n, []);
      byName.get(n).push(card);
    }
  }
  // Word → names, so the name reading scores only names sharing a word with the text.
  const words = new Map();
  for (const n of byName.keys())
    for (const w of n.split(' '))
      if (w.length > 2 && !STOP.has(w)) {
        if (!words.has(w)) words.set(w, []);
        words.get(w).push(n);
      }
  const codes = new Set([...sets.values()].map((s) => s.code));
  index = { stamp: key, byCodeNum, byName, byId, words, codes };
  return index;
}

/** Set codes with the printed language ("BLB • EN"). OCR drops the dot and the spaces, so the code,
 * the language and the artist often come as one word ("KTKENSAMBURLEY"): every length of code is
 * tried before a language, and only codes in the catalogue count. */
export function readMtgCodes(text, known) {
  const raw = String(text ?? '');
  const out = [];
  for (let len = 2; len <= 5; len++) {
    const re = new RegExp('(?<![A-Za-z0-9])([A-Z0-9]{' + len + '})\\s*[•·*.,:-]?\\s*(' + LANG_RE + ')', 'g');
    for (const m of raw.matchAll(re)) {
      const code = m[1].toUpperCase();
      // OCR reads a zero as the letter O in a code ("M2O") and a one as I ("1KO"), and back.
      const fixed = [code, code.replace(/0/g, 'O'), code.replace(/O/g, '0'), code.replace(/1/g, 'I'), code.replace(/I/g, '1')].find((c) => known.has(c));
      if (fixed && !out.some((x) => x.code === fixed)) out.push({ code: fixed, lang: PRINTED_LANGS[m[2]] });
    }
  }
  // Typed by hand ("bolt 2x2 117"): a known code next to a number counts too, in any case.
  if (raw.length <= 80)
    for (const m of raw.matchAll(/(?<![A-Za-z0-9])([A-Za-z0-9]{2,5})\s+[A-Za-z]?\d{1,4}[a-z]?(?![A-Za-z0-9])/g)) {
      const code = m[1].toUpperCase();
      if (known.has(code) && !/^\d+$/.test(code) && !out.some((x) => x.code === code)) out.push({ code, lang: null });
    }
  return out;
}

/** Collector numbers: "0280", "117/332", "280a", with the rarity glued on ("R0280", "117/332U"),
 * with OCR noise in the digits. Years are skipped, and so are power/toughness ("3/3": both small,
 * no leading zero), which look like "117/332". */
export function readMtgNumbers(text) {
  const out = [];
  for (const m of String(text ?? '').matchAll(/(?<![A-Za-z0-9])(?:[CURMSTLP](?=[0-9OoIl|]))?([0-9OoIlSBZ|]{1,4})([a-z]?)(?:\s*\/\s*([0-9OoIlSBZ|]{1,4}))?(?:[CURMSTLP](?![0-9A-Za-z]))?(?![0-9A-Za-z])/g)) {
    if (!/\d/.test(m[1])) continue;
    const a = digits(m[1]);
    if (!/^\d+$/.test(a) || +a === 0) continue;
    if (!m[3] && /^(19[89]\d|20[0-4]\d)$/.test(a)) continue; // "© 2024 Wizards of the Coast"
    const total = m[3] ? +digits(m[3]) || null : null;
    if (total !== null && +a <= 20 && total <= 20 && !/^0/.test(a)) continue; // power/toughness
    const key = numberKey(a + m[2]);
    if (!out.some((n) => n.key === key)) out.push({ key, total });
  }
  return out;
}

const CERTAIN_NAME = 0.75;
/** Not a token, a front or art card or a basic land: those are never certain from their name alone. */
const plain = (c) => !/Token|^Card$|Basic Land/.test(c.type || '');

/** Like identify() in scan.mjs, for Magic: { certain, twins, candidates, read }. */
export function identifyMtg(text, hints = {}, filter = {}) {
  const { byCodeNum, byName, byId, words, codes } = catalogue();
  const raw = str(String(text ?? ''), 16000, false);
  const read = readMtgCodes(raw, codes);
  if (hints.code && codes.has(String(hints.code).toUpperCase())) read.unshift({ code: String(hints.code).toUpperCase(), lang: null });
  const numbers = readMtgNumbers(raw);
  if (hints.number) numbers.unshift({ key: numberKey(hints.number), total: null });
  const codeList = [...new Set(read.map((r) => r.code))];
  const lang = read.find((r) => r.lang)?.lang || null;
  const nameText = [hints.name, raw].filter(Boolean).join(' ');

  const pool = new Map();
  const consider = (c) => {
    if (filter.set && c.set_id !== filter.set) return;
    if (filter.series && c.set.series !== filter.series) return;
    pool.set(c.id, c);
  };
  for (const code of codeList) for (const n of numbers) if (byCodeNum.has(code + '|' + n.key)) consider(byCodeNum.get(code + '|' + n.key));
  // Names sharing a word with the text, scored; the best few bring their printings.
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
    .slice(0, typed ? 10 : 6);
  for (const { n } of named) for (const c of byName.get(n)) consider(c);
  // The prints the picture layer found (server/mtg-match.mjs): one name, the number picks the print.
  const picked = new Set((Array.isArray(hints.pool) ? hints.pool : []).filter((id) => byId.has(id)).slice(0, 40));
  for (const id of picked) consider(byId.get(id));

  const scored = [];
  for (const c of pool.values()) {
    const num = numbers.some((n) => n.key === c.key);
    // "255/285" is read more reliably than a lone "5" picked out of the noise.
    const withTotal = numbers.some((n) => n.key === c.key && n.total);
    const code = codeList.length ? codeList.includes(c.set.code) : null;
    const name = Math.max(...faces(c.name).map((f) => nameScore(f, nameText)));
    const partial = name >= 0.6 ? name : Math.max(...faces(c.name).map((f) => queryScore(norm(f))));
    const artist = c.artist ? nameScore(c.artist, raw) : 0;
    const score = (num && code ? 70 : num ? 15 : 0) + (code ? 25 : code === false ? -10 : 0) + partial * 30 + (artist >= 0.8 ? 10 : 0) + (withTotal ? 8 : 0);
    scored.push({ c, num, code, name, artist, score });
  }
  scored.sort((a, b) => b.score - a.score || (b.c.set.released || '').localeCompare(a.c.set.released || '') || a.c.id.localeCompare(b.c.id));

  // Certain: exactly one card fits the set code and number and the name (or the artist, when
  // the name is stylised); or the name is read well and Magic printed it only once.
  const located = scored.filter((s) => s.num && s.code && (s.name >= CERTAIN_NAME || s.artist >= 0.8));
  let sure = located.length === 1 ? located[0] : null;
  // 2003–2014 cards print "28/350" but no set code: a name read well and its number, when only one
  // printing of that name has the number.
  if (!sure && !located.length && !codeList.length) {
    const byNumber = scored.filter((s) => s.num && s.name >= 0.9 && plain(s.c));
    if (byNumber.length === 1) sure = byNumber[0];
  }
  // A name Magic printed only once is certain by itself, but only a real, long enough name: short
  // words ("Ape", "Stab"), tokens and front cards turn up in OCR noise.
  if (!sure && !located.length && !codeList.length) {
    const top = scored[0];
    if (top && top.name >= 0.9 && plain(top.c) && norm(top.c.name).length >= 8 && faces(top.c.name).some((f) => (byName.get(norm(f)) || []).length === 1)) {
      const others = scored.filter((s) => s !== top && s.name >= 0.9);
      if (!others.length) sure = top;
    }
  }
  // The picture named the card and its prints: the printed number settles which one, when exactly
  // one of them carries it and the number is not a lone short figure out of the noise.
  if (!sure && picked.size) {
    const byPicture = scored.filter(
      (s) => picked.has(s.c.id) && s.num && s.code !== false && (s.code || numbers.some((n) => n.key === s.c.key && n.total) || s.c.key.length >= 3),
    );
    if (byPicture.length === 1) sure = byPicture[0];
  }
  // Reprints of a read name that nothing else separates: the user picks, the newest first.
  const twins = !sure && scored[0] && scored[0].name >= 0.9 && !codeList.length ? scored.filter((s) => s.c.name === scored[0].c.name).length - 1 : 0;
  const top = scored.slice(0, 8);
  if (sure && !top.includes(sure)) top.unshift(sure);
  const prints = printingsOf(top.map((s) => s.c), lang, sure?.c.id);
  const candidates = top.map((s) => candidate(s.c, s, prints.get(s.c.id) || []));
  return {
    certain: sure ? candidates.find((c) => c.id === sure.c.id) : null,
    twins,
    candidates,
    read: { numbers: numbers.map((n) => n.key + (n.total ? '/' + n.total : '')), codes: codeList, lang },
  };
}

/** Printings of the candidates; for a read language other than English, the certain card's
 * printings in that language are created (ensurePrinting) and listed instead. */
function printingsOf(cards, lang, certainId) {
  const out = new Map();
  if (!cards.length) return out;
  for (const p of all(
    "SELECT id,card_id,variant,edition,lang FROM printings WHERE card_id IN (SELECT value FROM json_each(?)) AND lang='en' ORDER BY rowid",
    JSON.stringify(cards.map((c) => c.id)),
  )) {
    if (!out.has(p.card_id)) out.set(p.card_id, []);
    out.get(p.card_id).push({ id: p.id, variant: p.variant, edition: p.edition, lang: p.lang });
  }
  if (lang && lang !== 'en' && certainId) {
    const variants = mtgCard(certainId)?.finishesByLanguage?.[lang] || [];
    const local = variants.map((variant) => ({ id: ensurePrinting(certainId, variant, lang), variant, edition: '', lang }));
    out.set(certainId, local.filter((p) => p.id));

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
    released: c.set.released,
    total: null,
    artist: c.artist,
    score: s ? Math.round(s.score) : null,
    evidence: s ? { number: s.num && s.code === true, total: null, code: s.code, name: Math.round(s.name * 100) / 100, artist: s.artist >= 0.8 } : null,
    printings,
  };
}

/** Catalogue cards of the picture layer's Scryfall prints, best first: [{ card, sim }] (unknown ones dropped). */
export function mtgPrintsOf(top) {
  const { byId } = catalogue();
  const sims = new Map();
  for (const [sid, sim] of top) if (typeof sid === 'string' && !sims.has(sid)) sims.set(sid, Number(sim) || 0);
  if (!sims.size) return [];
  const ids = new Map(
    all('SELECT scryfall_id,card_id FROM mtg_cards WHERE scryfall_id IN (SELECT value FROM json_each(?))', JSON.stringify([...sims.keys()])).map((r) => [
      r.scryfall_id,
      r.card_id,
    ]),
  );
  return [...sims]
    .map(([sid, sim]) => ({ card: byId.get(ids.get(sid)), sim }))
    .filter((x) => x.card);
}

/** Every print of a card's name (its faces), newest set first. */
export function mtgPrintsNamed(card, max = 40) {
  const { byName } = catalogue();
  const out = new Map();
  for (const f of faces(card.name)) for (const c of byName.get(norm(f)) || []) out.set(c.id, c);
  return [...out.values()].sort((a, b) => (b.set.released || '').localeCompare(a.set.released || '') || a.id.localeCompare(b.id)).slice(0, max);
}

/** Scanner candidates of catalogue cards (the shape identifyMtg returns), with their English printings. */
export function mtgCandidates(cards) {
  const prints = printingsOf(cards, null, null);
  return cards.map((c) => candidate(c, null, prints.get(c.id) || []));
}

/** The manual search box's list (scanCandidates in scan.mjs). */
export function scanMtgCandidates(raw, filter = {}) {
  return identifyMtg(raw, {}, filter).candidates.map((c) => ({ ...c, suggestion: c.printings.length === 1 ? c.printings[0] : null }));
}
// Magic has a picture layer (server/mtg-match.mjs, the Tithies models in deploy/scan-service) and
// no AI reading; the device's OCR of the number picks the print among the prints the picture found.
registerScanReader('mtg', { identify: identifyMtg, candidates: scanMtgCandidates, image: true });
