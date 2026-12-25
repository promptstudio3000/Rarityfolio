// LEGO set catalogue of the "LEGO sety" collection, offline.
// data/lego-catalog.json.gz is built by scripts/lego-catalog.mjs from Rebrickable's database
// downloads (free for any purpose, images may be linked). Nothing is fetched at run time, so a set
// is found by its number or its name without any API key; the pictures are links to Rebrickable.
//
// Three ways in, all answered from memory:
//   searchLegoSets   what the collector types: a number ("10258"), a name ("london bus") or both
//   matchLegoText    numbers and words read from a box on the device: which set is it?
//   setByNumber      one set by its number
import { readFileSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';

const FILE = new URL('../data/lego-catalog.json.gz', import.meta.url);

const fold = (s) =>
  String(s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
const wordsOf = (s) => fold(s).split(/[^a-z0-9]+/).filter(Boolean);

let cat = null;
/** The catalogue in memory; `file` only for tests. An absent file is an empty catalogue. */
export function catalogue(file = FILE) {
  if (cat && file === FILE) return cat;
  const empty = { sets: [], byNum: new Map(), byBase: new Map(), themes: {}, images: '', created: null, version: 0 };
  if (!existsSync(file)) return file === FILE ? (cat = empty) : empty;
  const raw = JSON.parse(gunzipSync(readFileSync(file)));
  const out = { ...empty, themes: raw.themes || {}, images: raw.images || '', created: raw.created || null, version: raw.version || 0 };
  for (const [num, name, year, themeId, pieces, minifigs, img] of raw.sets) {
    const dash = num.lastIndexOf('-');
    const base = dash > 0 ? num.slice(0, dash) : num;
    const s = { num, base, variant: dash > 0 ? num.slice(dash + 1) : '1', name, year, themeId, pieces, minifigs, img };
    out.sets.push(s);
    out.byNum.set(num, s);
    const list = out.byBase.get(base);
    if (list) list.push(s);
    else out.byBase.set(base, [s]);
  }
  if (file === FILE) cat = out;
  return out;
}
/** For tests: forget the loaded catalogue. */
export const resetLegoCatalogue = () => (cat = null);

/**
 * "Star Wars", or for a sub-theme the parent first: "Star Wars › Ultimate Collector Series".
 * A sub-theme that already names its parent stands alone ("Creator Expert", not "Creator › Creator Expert").
 */
export function themeName(c, id) {
  const t = c.themes[id];
  if (!t) return null;
  const parent = t[1] != null ? c.themes[t[1]] : null;
  return parent && !t[0].toLowerCase().startsWith(parent[0].toLowerCase()) ? parent[0] + ' › ' + t[0] : t[0];
}

/** What the client gets for one set: ready to fill the item form. */
export function setView(s, c = catalogue()) {
  return {
    // "10258" as printed on the box; another version of the same number keeps its suffix ("0011-2").
    set_number: s.variant === '1' ? s.base : s.num,
    set_num: s.num,
    title: s.name,
    year: s.year ?? null,
    pieces: s.pieces ?? null,
    minifigs: s.minifigs ?? null,
    theme: themeName(c, s.themeId),
    image: s.img ? c.images + s.img : null,
    url: 'https://rebrickable.com/sets/' + encodeURIComponent(s.num) + '/',
    source: 'rebrickable',
  };
}

/** One set by "10258" or "10258-1"; a bare number means its first version. */
export function setByNumber(raw, c = catalogue()) {
  const m = String(raw ?? '').trim().match(/^([A-Za-z0-9]{2,20})(?:-(\d+))?$/);
  if (!m) return null;
  if (m[2]) return c.byNum.get(m[1] + '-' + m[2]) || null;
  const list = c.byBase.get(m[1]);
  return list ? list.find((s) => s.variant === '1') || list[0] : null;
}

const hayOf = (c, s) => (s.hay ??= ' ' + wordsOf(s.name + ' ' + (themeName(c, s.themeId) || '')).join(' ') + ' ');

/**
 * Search as the collector types: every word must be found. A number is the start of a set number
 * (the whole number first) or the year; a word is looked for in the name and the theme.
 * Bigger sets first among equals, so "falcon" offers the well known ones.
 */
/**
 * A set (setView) in the shape every search by name answers with (server/find.mjs): what the list
 * shows, and what the item form takes. `set` replaces what the form holds, `fill` only fills
 * what is still empty.
 */
export function foundSet(v) {
  return {
    kind: 'lego',
    ref: 'lego:' + v.set_num,
    title: v.set_number + ' · ' + v.title,
    sub: [v.theme, v.year, v.pieces ? { n: v.pieces, unit: 'pcs' } : null].filter((x) => x != null && x !== ''),
    image: v.image,
    source: 'Rebrickable',
    url: v.url,
    set: { title: v.title },
    fill: { year_from: v.year, f_set_number: v.set_number, f_pieces: v.pieces, f_minifigs: v.minifigs, f_theme: v.theme, f_link: v.url },
  };
}

export function searchLegoSets({ q = '', limit = 20 } = {}, c = catalogue()) {
  const terms = wordsOf(q).slice(0, 8);
  if (!terms.length || terms.every((w) => w.length < 2)) return { total: 0, sets: [] };
  const out = [];
  for (const s of c.sets) {
    const hay = hayOf(c, s);
    let score = 0;
    let ok = true;
    for (const w of terms) {
      if (/^\d+$/.test(w)) {
        if (s.base === w) score += 10;
        else if (w.length >= 3 && s.base.startsWith(w)) score += 4;
        else if (w.length === 4 && s.year === Number(w)) score += 1;
        else if (hay.includes(' ' + w + ' ')) score += 1;
        else ok = false;
      } else if (hay.includes(' ' + w + ' ')) score += 3;
      else if (hay.includes(' ' + w)) score += 2;
      else if (w.length >= 3 && hay.includes(w)) score += 1;
      else ok = false;
      if (!ok) break;
    }
    if (ok) out.push([score, s]);
  }
  // Among equals: real sets before books and gear (their numbers are not 3–7 digits), then the bigger set.
  const real = (s) => (/^\d{3,7}$/.test(s.base) ? 1 : 0);
  out.sort((a, b) => b[0] - a[0] || real(b[1]) - real(a[1]) || (b[1].pieces ?? 0) - (a[1].pieces ?? 0) || (b[1].year ?? 0) - (a[1].year ?? 0));
  const n = Math.min(Math.max(Number(limit) || 20, 1), 50);
  return { total: out.length, sets: out.slice(0, n).map(([, s]) => setView(s, c)) };
}

// Words that say nothing about which set it is.
const STOP = new Set(['the', 'and', 'with', 'for', 'set', 'lego', 'pack', 'box', 'von', 'der', 'die', 'das', 'les', 'des']);

/**
 * Which set does this box show? `numbers` are the digit runs read from the photo, `words` the
 * other words, `pieces` the count printed next to "pcs" when the reader saw one. A number counts
 * only when a set carries it; what else is printed on the box then tells the candidates apart:
 * words of the set's name, its piece count, its year. When no number fits, the piece count
 * together with a word of the name or the theme still offers the sets it could be.
 * Returns at most three sets, best first, each with `sure` (enough agrees to fill it in unasked).
 */
export function matchLegoText({ numbers = [], words = [], pieces = null } = {}, c = catalogue()) {
  const counts = new Map();
  for (const n of numbers) {
    const d = String(n).replace(/\D/g, '');
    if (d.length >= 3 && d.length <= 7) counts.set(d, (counts.get(d) || 0) + 1);
  }
  const pcs = Number.isInteger(Number(pieces)) && Number(pieces) > 0 ? String(Number(pieces)) : null;
  const seen = new Set(words.flatMap((w) => wordsOf(w)).filter((w) => w.length >= 3));
  const nameOf = (s) => wordsOf(s.name).filter((w) => w.length >= 3 && !STOP.has(w) && !/^\d+$/.test(w));
  const out = [];
  for (const [n, times] of counts) {
    for (const s of c.byBase.get(n) || []) {
      const name = nameOf(s);
      const hits = name.filter((w) => seen.has(w)).length;
      const fits = s.pieces > 0 && String(s.pieces) !== n && (counts.has(String(s.pieces)) || pcs === String(s.pieces));
      const year = s.year != null && String(s.year) !== n && counts.has(String(s.year));
      const looksLikeYear = n.length === 4 && Number(n) >= 1949 && Number(n) <= 2040;
      let score = 1 + Math.min(hits, 3) * 2 + (fits ? 3 : 0) + (year ? 1 : 0) + (n.length >= 5 ? 1 : 0) + (times > 1 ? 1 : 0);
      // A full name read off the box is as good as it gets.
      if (name.length && hits === name.length) score += 1;
      // A bare year, or the piece count itself, that happens to be an old set's number needs something else to agree.
      if ((looksLikeYear || n === pcs) && !hits && !fits) score -= 2;
      if (s.variant !== '1') score -= 0.5;
      // One short number and nothing else (a "244" somewhere on the box) says too little to offer a set.
      if (score >= 2) out.push([score, s]);
    }
  }
  if (!out.length && pcs) {
    for (const s of c.sets) {
      if (String(s.pieces) !== pcs) continue;
      const hits = nameOf(s).filter((w) => seen.has(w)).length;
      const theme = wordsOf(themeName(c, s.themeId) || '').filter((w) => w.length >= 3 && seen.has(w)).length;
      if (hits || theme) out.push([2 + Math.min(hits, 3) * 2 + Math.min(theme, 1), s]);
    }
  }
  out.sort((a, b) => b[0] - a[0] || (b[1].year ?? 0) - (a[1].year ?? 0));
  const best = out[0]?.[0] ?? 0;
  const second = out[1]?.[0] ?? 0;
  return {
    // Only a set found by its own number is filled in unasked; one found by its piece count is offered.
    sets: out.slice(0, 3).map(([score, s], i) => ({ ...setView(s, c), score, sure: i === 0 && counts.has(s.base) && score >= 4 && best - second >= 2 })),
  };
}
