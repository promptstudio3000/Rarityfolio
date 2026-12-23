// Vocabulary of other collection apps: how they write printings, languages and grades.
// Sources and header rows are listed in MIGRACE-PLAN.md (verified 2026-11-22 on public exports).
// The importer never guesses a printing from text it does not understand; see parseVariant.

const fold = (s) =>
  String(s ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Printing text → { variant, finish, first, shadowless, unlimited } where variant is the
 * Rarityfolio printing variant (or null when the text names none) and `unknown` marks text that
 * names something the catalogue has no word for (e.g. "Love Ball Reverse Holo").
 *
 * Collectr `Variance` / TCGplayer `Printing`: Normal, Holofoil, Reverse Holofoil,
 *   1st Edition Holofoil, 1st Edition, Unlimited, Unlimited Holofoil, Poke Ball Reverse Holo…
 * TCG Collector `Card variant`: Normal, Non-holo, Holo, Normal Holo, Reverse Holo, Cosmos Holo,
 *   Poké Ball Reverse Holo, Master Ball Reverse Holo, Energy Reverse Holo, Prerelease (Staff)…
 * PriceCharting: the bracket in `product-name`, e.g. "[Reverse Holo]", "[1st Edition]".
 * Dragon Shield `Printing`: Normal, Holo, Reverse Holo, 1st Edition…
 */
export function parseVariant(text) {
  const v = fold(text).replace(/[()[\]]/g, ' ').replace(/\s+/g, ' ').trim();
  const out = { variant: null, finish: null, first: false, shadowless: false, unlimited: false, unknown: false, ball: null };
  if (!v) return out;
  out.first = /\b1st\b|\bfirst ed/.test(v);
  out.shadowless = /shadowless/.test(v);
  out.unlimited = /unlimited/.test(v);
  const holo = /holo|foil/.test(v) && !/non.?holo/.test(v);
  out.finish = holo ? 'holo' : /normal|non.?holo|regular|standard/.test(v) ? 'normal' : null;
  const rules = [
    [/(love|quick|friend|dusk|heal|great|ultra|level|lure|moon|fast|heavy|nest|net|premier|timer|dive|repeat|luxury|safari|sport|park|dream|beast)\s*ball/, null],
    [/master\s*ball/, 'Master Ball'],
    [/poke\s*ball|pokeball/, 'Poké Ball'],
    [/energy\s*(ball|symbol|reverse)/, 'Energy Ball'],
    [/cosmos/, /reverse/.test(v) ? 'Cosmos Reverse' : 'Cosmos'],
    [/reverse/, 'Reverse'],
    [/prerelease/, /staff/.test(v) ? 'Prerelease Staff' : 'Prerelease'],
    [/battle academy/, 'Battle Academy'],
    [/trick or trade/, 'Trick or Trade'],
    [/holiday calendar|advent/, 'Holiday Calendar'],
    [/prize pack|play pokemon prize/, 'Prize Pack'],
    [/gamestop/, 'GameStop stamped'],
    [/eb games/, 'EB Games stamped'],
    [/7-?eleven/, '7-Eleven stamped'],
    [/stamp/, 'Stamped'],
    [/tinsel|metal|jumbo|oversize|error|misprint|signed|alter/, null],
  ];
  for (const [re, variant] of rules)
    if (re.test(v)) {
      out.variant = variant;
      out.unknown = variant == null;
      // "Friend Ball Reverse Holo" is the catalogue's Reverse with the edition "friendball".
      const ball = variant == null && /^([a-z]+)\s*ball\b.*reverse/.exec(v);
      if (ball) out.ball = ball[1] + 'ball';
      return out;
    }
  if (out.first) out.variant = '1st Edition';
  else if (holo) out.variant = 'Holo';
  else if (out.finish === 'normal' || out.unlimited) out.variant = 'Normal';
  else if (!out.shadowless) out.unknown = true;
  return out;
}

/**
 * TCGplayer and Collectr decorate names: "Snorlax - 051 (Pokemon Center Exclusive)",
 * "Clawitzer - XY146 (Prerelease) [Staff]", "Marowak - 78/162 (Pokemon League) [2nd Place]",
 * "Pikachu - 025/128", "Darkness Energy (#22)". Returns the plain name, the tags and a number.
 */
export function splitName(value) {
  let name = String(value ?? '').trim();
  const tags = [];
  name = name.replace(/\s*[([]([^)\]]*)[)\]]/g, (_, t) => {
    if (t.trim()) tags.push(t.trim());
    return ' ';
  });
  let number = '';
  const dash = /\s+-\s+(#?[A-Za-z]{0,6}\d+[A-Za-z]?(?:\/[A-Za-z]{0,4}\d+)?)\s*$/.exec(name);
  if (dash) {
    number = dash[1].replace(/^#/, '');
    name = name.slice(0, dash.index);
  }
  for (const t of tags) if (!number && /^#?\d{1,3}$/.test(t)) number = t.replace('#', '');
  return { name: name.replace(/\s+/g, ' ').trim(), tags: tags.filter((t) => !/^#?\d{1,3}$/.test(t)), number };
}

// Words in tags that name the same thing as an edition tag of the catalogue.
// "(Paldean Fates Stamped)" is the set-logo stamp; "Celebration" stamps say "anniversary".
const TAG_WORDS = { celebration: 'anniversary', anniv: 'anniversary', bab: 'build-a-bear-workshop', pc: 'pokemon-center', worlds: 'world', stamped: 'set-logo' };
// Words that say nothing about a printing (set and group names are full of them).
const STOP = new Set(['the', 'and', 'of', 'set', 'card', 'cards', 'pokemon', 'promo', 'promos', 'product', 'products', 'series', 'black', 'star', 'misc', 'miscellaneous', 'exclusive', 'exclusives', 'edition', 'holo', 'holofoil', 'normal', 'reverse', 'foil', 'non']);
const stem = (w) => (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
const wordsOf = (text) =>
  fold(text)
    .replace(/[’']/g, '')
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
const TAG_STOP = new Set(['the', 'and', 'of', 'holo', 'holofoil', 'normal', 'reverse', 'foil', 'non']);
const collect = (texts, stop) => {
  const words = new Set();
  for (const text of texts)
    for (const w of wordsOf(text)) {
      if (!stop.has(w)) words.add(stem(w));
      if (TAG_WORDS[w]) for (const x of TAG_WORDS[w].split('-')) words.add(stem(x));
    }
  return words;
};
/** Words of name tags for matching catalogue edition tags such as "pokemon-center". */
export function tagWords(...texts) {
  return collect(texts, TAG_STOP);
}
/** Words of a group name that collects many sets ("Jumbo Cards", "Professor Program Promos"). */
tagWords.group = (...texts) => collect(texts, STOP);
// One typo apart: "Cawthon" for "cawthorn".
function close(a, b) {
  if (a === b) return true;
  if (Math.min(a.length, b.length) < 5 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return a.slice(i + (a.length >= b.length ? 1 : 0)) === b.slice(i + (b.length >= a.length ? 1 : 0));
}
/**
 * How well a printing's edition tags fit the words (0 = not at all). A tag counts when 60 % of
 * its words appear (a word one typo off counts too), so "[Professor Kukui]" is not the
 * "professor-program" stamp. Each matched word adds a little, so "(League Cup) [Staff]" prefers
 * "staff-league-cup" over "league-cup".
 */
export function tagScore(edition, words) {
  let score = 0;
  const list = [...words];
  for (const tag of String(edition || '').split(' · ')) {
    if (!tag || ['holo', 'normal', 'reverse', 'unlimited'].includes(tag)) continue;
    const parts = wordsOf(tag)
      .filter((x) => x.length > 1 || /\d/.test(x))
      .map(stem);
    if (!parts.length) continue;
    const hits = parts.filter((x) => words.has(x) || list.some((w) => close(w, x)));
    const share = hits.length / parts.length;
    if (share >= 0.6 && hits.some((x) => x.length >= 3)) score += share + hits.length / 100;
    // A tag the row does not mention ("jumbo") makes the printing a little less likely.
    else score -= 0.05;
  }
  return score;
}

/** Dice similarity of two names (letter pairs), 0–1. */
export function nameSimilarity(a, b) {
  const pairs = (s) => {
    const k = fold(s).replace(/[^a-z0-9]+/g, '');
    const out = new Map();
    for (let i = 0; i < k.length - 1; i++) out.set(k.slice(i, i + 2), (out.get(k.slice(i, i + 2)) || 0) + 1);
    return [out, Math.max(0, k.length - 1)];
  };
  const [x, nx] = pairs(a),
    [y, ny] = pairs(b);
  if (!nx || !ny) return 0;
  let both = 0;
  for (const [p, n] of x) both += Math.min(n, y.get(p) || 0);
  return (2 * both) / (nx + ny);
}

/** Japanese catalogue variants (server/v2/jp.mjs VARIANTS). */
export function jpVariant(want) {
  if (!want?.variant) return null;
  return { '1st Edition': 'firstEdition', Reverse: 'reverse', Holo: 'holo', Normal: 'normal' }[want.variant] || 'other';
}

/** Cardmarket idLanguage (stock export and API) → ISO 639-1. */
export const CARDMARKET_LANGUAGES = {
  1: 'en', 2: 'fr', 3: 'de', 4: 'es', 5: 'it', 6: 'zh', 7: 'ja', 8: 'pt', 9: 'ru', 10: 'ko', 11: 'zh',
};

/** "Mew ex (JP)" → { name: "Mew ex", lang: "ja" } (Collectr marks Asian cards in the name only). */
export function nameLanguage(name) {
  const m = /^(.*?)\s*[([]\s*(jp|jpn|japanese|cn|chn|chinese|s-chinese|t-chinese|kr|kor|korean)\s*[)\]]\s*$/i.exec(String(name ?? ''));
  if (!m) return { name: String(name ?? ''), lang: null };
  const code = m[2].toLowerCase();
  return { name: m[1], lang: code.startsWith('j') ? 'ja' : code.startsWith('k') ? 'ko' : 'zh' };
}

const COMPANIES = ['PSA', 'CGC', 'BGS', 'BECKETT', 'SGC', 'TAG', 'ACE', 'PCA', 'AGS', 'GMA', 'MNT', 'ARS', 'HGA', 'CCG'];
/** "PSA 10.0", "CGC 9.5 Mint+", "BGS 10 Black Label" → { company, grade }; "Ungraded" → null. */
export function gradeText(text) {
  const v = String(text ?? '').trim();
  if (!v || /^(ungraded|raw|none|no|-|n\/a)$/i.test(v)) return null;
  const m = /^([A-Za-z]+)\s*([0-9]{1,2}(?:\.[05])?)?/.exec(v);
  if (!m || !COMPANIES.includes(m[1].toUpperCase())) return { company: null, grade: v.slice(0, 40) };
  const company = m[1].toUpperCase() === 'BECKETT' ? 'BGS' : m[1].toUpperCase();
  const grade = m[2] ? String(Number(m[2])) : '';
  return { company, grade };
}
export const gradeCompany = (text) => {
  const v = String(text ?? '').trim().toUpperCase();
  if (!v) return null;
  return v === 'BECKETT' ? 'BGS' : v.slice(0, 20);
};

/**
 * PriceCharting `product-name` "Charizard [Reverse Holo] #156" → { name, variant, number };
 * `console-name` "Pokemon Base Set" → set "Base Set", "Pokemon Japanese Wild Force" → lang ja.
 */
export function priceChartingProduct(product, consoleName) {
  const s = String(product ?? '').trim();
  const brackets = [...s.matchAll(/\[([^\]]*)\]/g)].map((m) => m[1].trim()).filter(Boolean);
  const number = /#\s*([A-Za-z0-9-]+)\s*$/.exec(s)?.[1] || '';
  const name = s.replace(/\[[^\]]*\]/g, ' ').replace(/#\s*[A-Za-z0-9-]+\s*$/, '').replace(/\s+/g, ' ').trim();
  const c = String(consoleName ?? '').trim();
  const pokemon = /^pok[eé]mon\b/i.test(c);
  let set = c.replace(/^pok[eé]mon\s*/i, '');
  let lang = null;
  const jp = /^(japanese|japan)\s+/i.exec(set);
  if (jp) {
    lang = 'ja';
    set = set.slice(jp[0].length);
  }
  const cn = /^(chinese)\s+/i.exec(set);
  if (cn) {
    lang = 'zh';
    set = set.slice(cn[0].length);
  }
  return { name, variant: brackets.join(' '), number, set, lang, pokemon: pokemon || !c };
}

/** Collectr / TCGplayer sealed products: no card number and a packaging word in the name. */
export const looksSealed = (name, number) =>
  !String(number ?? '').trim() &&
  /\b(booster|box|bundle|elite trainer|etb|tin|blister|collection|pack|deck|display|case|premium|binder|sleeves?)\b/i.test(String(name ?? ''));

/** Set names that carry a printing: TCGplayer "Base Set (Shadowless)", "Base Set (1st Edition)". */
export function setPrinting(set) {
  const s = String(set ?? '');
  const shadowless = /shadowless/i.test(s);
  const first = /1st edition/i.test(s);
  const clean = s.replace(/\(\s*(shadowless|1st edition)\s*\)|\b(shadowless|1st edition)\b/gi, ' ').replace(/\s+/g, ' ').trim();
  return { set: clean, shadowless, first };
}
