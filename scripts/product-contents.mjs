// Parser of sealed-product contents lists (TCGplayer "CardText"): bullet lines → facts.
// Pure functions shared by scripts/build-product-extra.mjs and the tests.
const WORDS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const number = (s) => (s == null ? null : /^\d+$/.test(s) ? Number(s) : WORDS[String(s).toLowerCase()] ?? null);
const clean = (s) =>
  s
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&#39;|&rsquo;|’/g, "'")
    .replace(/&quot;|&ldquo;|&rdquo;|[“”]/g, '"')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const COUNT = '(\\d+|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)';
const ITEMS = [
  ['sleeves', /card sleeves?/i],
  ['energy', /energy cards?/i],
  ['dice', /dice|\bdie\b/i],
  ['coin', /\bcoins?\b/i],
  ['code', /code card|tcgo code|online code/i],
  ['box', /collector'?s box|storage box|deck box|box to hold/i],
  ['guide', /guide|rulebook|rules booklet|booklet|strategy sheet|tip sheet|reference cards?/i],
  ['markers', /markers?|damage counters?/i],
  ['playmat', /playmat|play mat/i],
  ['figure', /figure/i],
  ['pin', /\bpins?\b/i],
  ['binder', /binder|portfolio/i],
  ['sticker', /sticker/i],
  ['poster', /poster/i],
  ['art', /art card|oversize card|jumbo card/i],
];
/** One contents line → a structured fact. */
export function parseLine(line) {
  const t = clean(line).replace(/^[•\-*·]\s*/, '');
  let m = new RegExp('^' + COUNT + '\\s+(?:Pok[ée]mon\\s+TCG:?\\s*)?(.*?)\\s*booster packs?\\b', 'i').exec(t);
  if (m) {
    const expansion = m[2].replace(/^Pok[ée]mon(\s+TCG)?\s*/i, '').trim();
    return { kind: 'packs', count: number(m[1]), expansion: expansion || null, text: t };
  }
  m = new RegExp('^' + COUNT + '\\s+(.*?)promo cards?\\s+featuring\\s+(.+)$', 'i').exec(t);
  if (m) {
    const hint = m[2].toLowerCase();
    let names = m[3];
    let stamp = null;
    const w = / with (?:a |an )?(.+)$/i.exec(names);
    if (w) {
      stamp = w[1];
      names = names.slice(0, w.index);
    }
    return {
      kind: 'promo',
      count: number(m[1]),
      // "A, B, and C" are all inside; "A or B" means one of them (choice marked).
      choice: /\s+or\s+/i.test(names),
      ...(() => {
        const parts = names
          .replace(/^TAG TEAM Pok[ée]mon:\s*/i, '')
          .split(/,\s*|\s+and\s+|\s+or\s+/)
          .map((n) => n.replace(/^(?:and|or|plus)\s+/i, '').replace(/^(?:a|an|the)\s+/i, '').replace(/[.!]$/, '').trim())
          .filter((n) => n && !/^\d/.test(n) && n.length <= 70);
        // "Pikachu (SM86)": the promo number printed on the box, when given.
        const code = (n) => /\((?:[A-Za-z ]*Promo\s*)?#?\s*((?:SM|SWSH|SVP?|XY|BW|HGSS|DP|MEP?)?\s*\d{1,3})\)\s*$/i.exec(n)?.[1].replace(/\s+/g, '').toUpperCase() || null;
        return { names: parts.map((n) => n.replace(/\s*\([^)]*\)\s*$/, '').trim()), numbers: parts.map(code) };
      })(),
      oversize: /oversize|jumbo/.test(hint),
      etched: /etched/.test(hint),
      stamp,
      text: t,
    };
  }
  m = /(\d+)-card\b.*\bdeck\b/i.exec(t);
  if (m) return { kind: 'deck', count: 1, cards: Number(m[1]), text: t };
  // Deck lists of theme decks: "3 Diglett", "14 Fighting Energy".
  m = /^(\d{1,2})\s+([A-Z][A-Za-zÀ-ž0-9'.:♀♂\- ]{1,40})$/.exec(t);
  if (m && !ITEMS.some(([, re]) => re.test(m[2])) && !/cards?$|packs?$|sheets?$/i.test(m[2]))
    return { kind: 'card', count: Number(m[1]), name: m[2].trim(), text: t };
  const item = ITEMS.find(([, re]) => re.test(t));
  const c = new RegExp('^' + COUNT + '\\b', 'i').exec(t);
  return { kind: item ? item[0] : 'other', count: c ? number(c[1]) : null, text: t };
}
export function parseContents(html) {
  const lines = String(html || '')
    .split(/<br\s*\/?>|\r?\n|<\/li>|<li>/i)
    .map(clean)
    .filter((l) => /^[•\-*·]/.test(l))
    .map((l) => l.replace(/^[•\-*·]\s*/, ''))
    .filter((l) => l.length > 2 && l.length < 220);
  return lines.map(parseLine);
}
