// TCG Collector pages the collector saved in their own browser → one CSV for the Import screen.
// Nothing here contacts TCG Collector: its rules forbid automated reading, so the pages come only
// from files the person picked. Scripts in a saved page are never run and its HTML never reaches
// the document. Format as of 2026-12-22; scripts/tcg-pages-to-csv.py is the offline twin.
export const PAGE_SIZE = 120;
const HEADER = 'TCG region,Expansion,Card number,Card name,Card variant,Card language,Quantity';
// Only the language seen on real pages is known; the import shows the others as not matched.
const LANGUAGES = { 1: 'English' };

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = (s) =>
  s
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, x) => {
      if (x[0] !== '#') return ENTITIES[x.toLowerCase()] ?? all;
      const n = /^#x/i.test(x) ? parseInt(x.slice(2), 16) : Number(x.slice(1));
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
    })
    .replace(/\s+/g, ' ')
    .trim();

/** The JSON object after "appState:", found by its brackets. */
function appState(text) {
  const start = /\bappState:\s*(?=\{)/.exec(text);
  if (!start) throw new Error('tcg_format');
  const from = start.index + start[0].length;
  let depth = 0,
    quoted = false;
  for (let i = from; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '\\') i++;
      else if (ch === '"') quoted = false;
    } else if (ch === '"') quoted = true;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0)
      try {
        return JSON.parse(text.slice(from, i + 1));
      } catch {
        break;
      }
  }
  throw new Error('tcg_format');
}
/** Card ID → { title, set, number } from the image grid. */
function gridLabels(html) {
  const out = new Map();
  let card = null,
    number = false,
    last = 0;
  const attr = (tag, name) => decode(new RegExp('\\s' + name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\')', 'i').exec(tag)?.slice(1).find((x) => x != null) ?? '');
  for (const m of html.matchAll(/<\/?[a-z](?:"[^"]*"|'[^']*'|[^'">])*>/gi)) {
    if (number) {
      const value = decode(html.slice(last, m.index));
      if (value) card.number = value;
      number = false;
    }
    last = m.index + m[0].length;
    if (m[0][1] === '/' || !m[0].includes('card-image-grid-item')) continue;
    const classes = attr(m[0], 'class').split(' ');
    if (classes.includes('card-image-grid-item')) {
      const id = attr(m[0], 'data-card-id');
      if (id) {
        if (!out.has(id)) out.set(id, { title: '', set: '', number: '' });
        card = out.get(id);
      }
    }
    if (!card) continue;
    if (classes.includes('card-image-grid-item-link')) card.title = attr(m[0], 'title');
    if (classes.includes('card-image-grid-item-info-overlay-expansion-symbol')) card.set = attr(m[0], 'alt');
    if (classes.includes('card-image-grid-item-info-overlay-number')) number = true;
  }
  return out;
}

/**
 * One saved page → { owner, total, page, cards } where a card is [id, set, number, name, rows] and
 * a row is [variant, language, quantity]. Throws an Error with a tcg_… code.
 */
export function readTcgPage(source) {
  const text = String(source);
  const data = appState(text);
  // The key was renamed after the first conversion in November 2026.
  const variants = data.idToCardVariantTypeDtoMapOfCards || data.idToCardVariantTypeDtoMap;
  const entries = data.cardIdToCardCollectionCardDtoMap;
  if (!variants || !entries || !Number.isInteger(data.totalCardCount) || data.totalCardCount < 1) throw new Error('tcg_format');
  if (data.tcgRegionId != null && data.tcgRegionId !== 1) throw new Error('tcg_region');
  if ((data.cardSource && data.cardSource !== 'inCardCollection') || data.activeCardFilterCount || data.isTotalCardCountCapped) throw new Error('tcg_filtered');
  const owner = data.publicCardCollectionUserDto?.id;
  if (owner == null) throw new Error('tcg_owner');
  const html = text.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, '');
  const labels = gridLabels(html);
  const cards = [];
  // In the order of the page; a card without a label is a changed format, not a card to skip.
  if (Object.keys(entries).some((id) => !labels.has(id))) throw new Error('tcg_format');
  for (const [id, label] of labels) {
    const entry = entries[id];
    if (!entry) continue;
    if (!label.title || !Array.isArray(entry.entries)) throw new Error('tcg_format');
    // "Pikachu (30th Celebration 040/128)": the last bracket holds the set and the number.
    const cut = label.title.lastIndexOf(' (');
    const name = cut > 0 ? label.title.slice(0, cut) : label.title;
    const tail = cut > 0 ? label.title.slice(cut + 2).replace(/\)$/, '') : '';
    const set = label.set || (label.number && tail.endsWith(' ' + label.number) ? tail.slice(0, -label.number.length - 1) : '');
    const rows = new Map();
    for (const x of entry.entries) {
      const variant = variants[x.cardVariantTypeId]?.name;
      if (!variant || !Number.isInteger(x.cardCount) || x.cardCount < 1) throw new Error('tcg_format');
      const lang = LANGUAGES[x.cardLanguageId] || 'Unknown (ID ' + Number(x.cardLanguageId) + ')';
      const key = variant + '\n' + lang;
      rows.set(key, (rows.get(key) || 0) + x.cardCount);
    }
    cards.push([id, set, label.number, name, [...rows].map(([k, n]) => [...k.split('\n'), n])]);
  }
  if (!cards.length) throw new Error('tcg_format');
  const range = /pagination-text-range[^>]*>\s*([\d,.\s]+?)\s*[–-]/.exec(html);
  const first = range ? Number(range[1].replace(/\D/g, '')) : 0;
  const page = first ? Math.floor((first - 1) / PAGE_SIZE) + 1 : data.totalCardCount <= PAGE_SIZE ? 1 : null;
  if (!page) throw new Error('tcg_format');
  return { owner: String(owner), total: data.totalCardCount, page, cards };
}

/** Adds a page to those already read. The same page again changes nothing. */
export function addTcgPage(pages, page) {
  const known = pages[0];
  if (known && known.owner !== page.owner) throw new Error('tcg_other_profile');
  if (known && known.total !== page.total) throw new Error('tcg_changed');
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const seen = new Map(pages.flatMap((p) => p.cards.map((c) => [c[0], c])));
  if (page.cards.some((c) => seen.has(c[0]) && !same(seen.get(c[0]), c))) throw new Error('tcg_changed');
  const twin = pages.find((p) => p.page === page.page);
  if (twin) {
    if (page.cards.length !== twin.cards.length || page.cards.some((c) => !twin.cards.some((d) => d[0] === c[0]))) throw new Error('tcg_changed');
    return pages;
  }
  return [...pages, page].sort((a, b) => a.page - b.page);
}

/** What has been read so far; `complete` only when every card of the profile is there. */
export function tcgSummary(pages) {
  const total = pages[0]?.total || 0;
  const count = Math.ceil(total / PAGE_SIZE);
  const have = new Set(pages.map((p) => p.page));
  const cards = new Map(pages.flatMap((p) => p.cards.map((c) => [c[0], c])));
  const copies = [...cards.values()].reduce((n, c) => n + c[4].reduce((m, r) => m + r[2], 0), 0);
  const missing = Array.from({ length: count }, (_, i) => i + 1).filter((n) => !have.has(n));
  return { total, count, have, missing, cards: cards.size, copies, complete: total > 0 && !missing.length && cards.size === total };
}

const cell = (x) => (/[",\n\r;]/.test(String(x)) ? '"' + String(x).replace(/"/g, '""') + '"' : String(x));
export function tcgCsv(pages) {
  const cards = new Map(pages.flatMap((p) => p.cards.map((c) => [c[0], c])));
  const lines = [HEADER];
  for (const [, set, number, name, rows] of cards.values())
    for (const [variant, lang, qty] of rows) lines.push(['Intl', set, number, name, variant, lang, qty].map(cell).join(','));
  return lines.join('\n');
}

/** Profile number from a pasted link or typed by hand, else null. */
export function tcgProfile(value) {
  const s = String(value || '').trim();
  if (/^\d{1,12}$/.test(s)) return s;
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s);
    const id = u.searchParams.get('viewUser') || '';
    return /(^|\.)tcgcollector\.com$/i.test(u.hostname) && /^\d{1,12}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}
export const tcgPageUrl = (profile, page) =>
  'https://www.tcgcollector.com/cards/intl?cardSource=inCardCollection&viewUser=' + encodeURIComponent(profile) + '&displayAs=images&page=' + Number(page);

/* ---------- Unfinished work ---------- */
// Kept in this browser only, one record per Rarityfolio account, until the review is created.
const memory = new Map();
function store(mode, run) {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open('rarityfolio-import', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('tcg');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const tx = open.result.transaction('tcg', mode);
      const req = run(tx.objectStore('tcg'));
      tx.oncomplete = () => {
        open.result.close();
        resolve(req.result);
      };
      tx.onerror = tx.onabort = () => {
        open.result.close();
        reject(tx.error);
      };
    };
  });
}
const blank = () => ({ profile: null, pages: [] });
export async function loadTcg(user) {
  if (memory.has(user)) return memory.get(user);
  const saved = await Promise.resolve()
    .then(() => store('readonly', (s) => s.get(String(user))))
    .catch(() => null);
  const work = saved?.pages ? saved : blank();
  memory.set(user, work);
  return work;
}
/** Saves the work; false when the browser keeps it only until the page is closed. */
export async function saveTcg(user, work) {
  memory.set(user, work);
  try {
    await store('readwrite', (s) => s.put(work, String(user)));
    return true;
  } catch {
    return false;
  }
}
export async function clearTcg(user) {
  memory.delete(user);
  await Promise.resolve()
    .then(() => store('readwrite', (s) => s.delete(String(user))))
    .catch(() => {});
}
