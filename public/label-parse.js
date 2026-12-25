// Proposals for the fields of an own-collection item from text read on a label, a box or a
// copyright page (public/label-scan.js reads it on the device with Tesseract). Pure functions,
// shared with tests; nothing here guesses beyond what the text shows. Each proposal says where it
// came from, and the form fills only what the collector ticks.
import { normalizeBarcode, formatBarcode } from './barcode.js';

const lines = (text) =>
  String(text || '')
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

/** Valid barcodes and ISBNs in the text, ISBNs first: "ISBN 80-7106-112-4", "5 702016 617399". */
export function barcodesIn(text) {
  const out = [];
  const add = (raw) => {
    const n = normalizeBarcode(raw);
    if (n && !out.some((x) => x.code === n.code)) out.push(n);
  };
  const s = String(text || '');
  for (const m of s.matchAll(/ISBN(?:-1[03])?:?\s*([\dXx][\d\s-]{8,20}[\dXx])/g)) add(m[1].replace(/[^\dXx]/g, '').slice(0, 13));
  // Digit runs with the spaces a barcode prints between its groups.
  for (const m of s.matchAll(/\d[\d -]{6,20}\d/g)) {
    const d = m[0].replace(/[ -]/g, '');
    // The whole run first; a longer run (two numbers read as one line) is searched for EAN-13 only.
    if (d.length <= 14) add(d);
    else for (let i = 0; i + 13 <= d.length; i++) add(d.slice(i, i + 13));
  }
  return out.sort((a, b) => (a.kind === 'isbn' ? 0 : 1) - (b.kind === 'isbn' ? 0 : 1));
}

/** A LEGO set number: 4–7 digits, the one printed most often on the box (a year only when nothing else). */
export function legoSetNumber(text) {
  const s = String(text || '');
  const counts = new Map();
  for (const m of s.matchAll(/(?<![\d.,])(\d{4,7})(?:-\d)?(?![\d.,]|\s*(?:pcs|pzs|pz|pièces|teile|db|ks|el|g\b|mm|cm))/gi)) {
    const n = m[1];
    if (normalizeBarcode(n)) continue;
    counts.set(n, (counts.get(n) || 0) + 1);
  }
  const year = (n) => n.length === 4 && Number(n) >= 1949 && Number(n) <= 2040;
  const list = [...counts].sort((a, b) => year(a[0]) - year(b[0]) || b[1] - a[1] || b[0].length - a[0].length);
  return list[0]?.[0] || null;
}

/** Piece counts as boxes print them: "1351 pcs/pzs", "250 Teile", "468 dílků" ("pes" is how the reader often sees "pcs"). */
export function pieceCount(text) {
  const m = String(text || '').match(/(\d{2,5})\s*(?:pcs|pes|pzs|pz|pièces|teile|dílk\w*|db|elementów|pieces)\b/i);
  return m ? Number(m[1]) : null;
}

/** A year 1800–2040 printed as "© 1998", "1998" or in a copyright line; the earliest such. */
export function yearIn(text) {
  const now = new Date().getFullYear() + 1;
  const years = [...String(text || '').matchAll(/(?<!\d)(1[89]\d\d|20\d\d)(?!\d)/g)].map((m) => Number(m[1])).filter((y) => y <= now);
  const marked = String(text || '').match(/(?:©|\(c\)|copyright)\s*(1[89]\d\d|20\d\d)/i);
  return marked ? Number(marked[1]) : years.length ? Math.min(...years) : null;
}

/** The likeliest title: the longest line made mostly of letters (a name, not a code or a warning). */
export function titleIn(text) {
  const good = lines(text).filter((l) => {
    const letters = (l.match(/\p{L}/gu) || []).length;
    return l.length >= 3 && l.length <= 80 && letters / l.length > 0.6 && !/warning|choking|achtung|attention|pozor|ages?\s*\d/i.test(l);
  });
  return good.sort((a, b) => b.length - a.length)[0] || null;
}

/** Volume on bottle labels: "700 ml", "0.75 l", "75 cl" → ml. */
export function volumeMlIn(text) {
  const s = String(text || '').replace(',', '.');
  const ml = s.match(/(\d{2,4}(?:\.\d+)?)\s*ml\b/i);
  if (ml) return Math.round(Number(ml[1]));
  const cl = s.match(/(\d{1,3}(?:\.\d+)?)\s*cl\b/i);
  if (cl) return Math.round(Number(cl[1]) * 10);
  const l = s.match(/(\d(?:\.\d+)?)\s*l\b/i);
  if (l && Number(l[1]) <= 10) return Math.round(Number(l[1]) * 1000);
  return null;
}

/** Alcohol by volume on bottle labels: "40% vol", "13.5 % alc". */
export function abvIn(text) {
  const m = String(text || '').replace(',', '.').match(/(\d{1,2}(?:\.\d)?)\s*%\s*(?:vol|alc|abv|obj)/i);
  const n = m ? Number(m[1]) : null;
  return n && n > 0 && n <= 96 ? n : null;
}

/** Model car scale: "1:64", "1:43", "1:18", "1/24". */
export function scaleIn(text) {
  const m = String(text || '').match(/\b1\s*[:/]\s*(12|18|24|43|64)\b/);
  return m ? '1:' + m[1] : null;
}

/** Scientific binomial name on plaques/tags (e.g. "Quercus robur", "Boletus edulis"). */
export function latinNameIn(text) {
  const m = String(text || '').match(/\b([A-Z][a-z]{3,18}\s+[a-z]{3,20})\b/);
  if (!m) return null;
  if (/^(Made|Printed|Product|Warning|Copyright|Edition|Volume|Limited|Original|Series)\b/i.test(m[1])) return null;
  return m[1];
}

/**
 * Proposals for the item form: [{ name, label, value, shown, why }]. `fields` are the collection's
 * template fields ({ key, label, type }); `preset` its preset key; `t` the translation helper.
 * Common fields (title, year) come last and only when the text shows them.
 */
export function proposals(text, fields, preset, t = (cs, en) => en) {
  const out = [];
  const add = (name, label, value, why, shown = value) => value != null && value !== '' && !out.some((x) => x.name === name) && out.push({ name, label, value: String(value), shown: String(shown), why });
  const codes = barcodesIn(text);
  for (const f of fields) {
    if (f.type === 'barcode' && codes.length) {
      const c = f.key === 'isbn' ? codes.find((x) => x.kind === 'isbn') || codes[0] : codes[0];
      add('f_' + f.key, f.label, c.code, c.kind === 'isbn' ? t('ISBN s platnou kontrolní číslicí', 'ISBN with a valid check digit') : t('Čárový kód s platnou kontrolní číslicí', 'Barcode with a valid check digit'), formatBarcode(c.code));
    }
    if (preset === 'lego' && f.key === 'set_number') add('f_' + f.key, f.label, legoSetNumber(text), t('Číslo, které je na krabici nejčastěji', 'The number printed most often on the box'));
    if (f.key === 'pieces') add('f_' + f.key, f.label, pieceCount(text), t('Počet u „pcs“ nebo „dílků“', 'The count next to “pcs”'));
    if (f.key === 'volume') add('f_' + f.key, f.label, volumeMlIn(text), t('Objem na etiketě', 'Volume on the label'));
    if (f.key === 'abv') add('f_' + f.key, f.label, abvIn(text), t('Obsah alkoholu na etiketě', 'Alcohol content on the label'));
    if (f.key === 'scale') add('f_' + f.key, f.label, scaleIn(text), t('Měřítko na krabičce', 'Scale on the box'));
    if (f.key === 'latin') add('f_' + f.key, f.label, latinNameIn(text), t('Latinský název na štítku', 'Scientific name on the plaque'));
  }
  add('title', t('Název', 'Title'), titleIn(text), t('Nejdelší řádek s písmeny', 'The longest line of words'));
  add('year_from', t('Rok od', 'Year from'), yearIn(text), t('Rok uvedený na štítku', 'The year printed on the label'));
  return out;
}
