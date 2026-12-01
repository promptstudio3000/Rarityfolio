// Magic: The Gathering in the main catalogue (design/SBIRKY-VRSTVY.md, kap. 12, H0 + H1).
// data/mtg-catalog.json.gz (scripts/mtg-catalog.mjs, Scryfall bulk data) is loaded by seed() into
// the same tables as Pokémon, with an id prefix:
//   set "mtg-blb", card "mtg-blb-280", printing "mtg-blb-280:Foil:" (English) or "mtg-blb-280:Foil::de".
// set_games says which game a set belongs to (a set without a row is Pokémon); mtg_cards keeps what
// only Magic has: Scryfall id, Cardmarket product, artist, finishes, the languages of the print and what
// lists filter by (colours, mana value, formats; the type line is cards.type).
// Only the printings in the card's default language are created up front (~164k); a printing in
// another language is created by ensurePrinting() when a collector adds or imports it, so the
// catalogue does not grow to ~900k printings nobody holds.
// Which game a request sees: X-Collector-Game → withLanguages() → lang_hidden(id) (server/db.mjs).
//
// Prices: Cardmarket's public daily price guide for Magic (game 1). Every Scryfall print carries
// its cardmarket_id, so the link is exact. Base columns = nonfoil, "-foil" columns = foil; an
// etched-only print is priced in "-foil", a product with both foil and etched gives etched no price.
// The guide is per product, so every language of a print has the same price.
// History: unlike Pokémon, older rows are kept only for printings someone holds, wants, offers or
// watches; every other printing keeps just its latest price (agreed 29. 11. 2026, the catalogue is
// ~10× larger than Pokémon's).
//
// Scryfall terms: the data stays free, images come from Scryfall's CDN uncropped and with the
// artist's name (mtgCard() gives both to the card detail).
import { db, one, all, run, transaction, gameOf } from './db.mjs';
import { env } from './env.mjs';

export const GAME = 'mtg';
export const PREFIX = 'mtg-';
export const GUIDE_URL = 'https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_1.json';
export const productUrl = (id) => 'https://www.cardmarket.com/en/Magic/Products?idProduct=' + id;
export const CARD_SIZE_MM = [63, 88];
/** Loader version: bump when loadMtgCatalogue writes the same data differently. */
export const MTG_LOADER = 'mtg-loader-3';
/** Bits of mtg_cards.colors and mtg_cards.legal, in the order of scripts/mtg-catalog.mjs. */
export const COLORS = ['w', 'u', 'b', 'r', 'g'];
export const FORMATS = ['standard', 'pioneer', 'modern', 'legacy', 'vintage', 'commander', 'pauper'];
/** Scryfall set_type → the series a set is listed under; everything else is Supplemental. */
const SET_GROUPS = {
  expansion: 'Expansions', core: 'Expansions',
  commander: 'Commander',
  masters: 'Masters', masterpiece: 'Masters', from_the_vault: 'Masters', spellbook: 'Masters', premium_deck: 'Masters', arsenal: 'Masters', eternal: 'Masters',
  promo: 'Promos', memorabilia: 'Promos', token: 'Promos',
};
const FINISH = { 1: 'Nonfoil', 2: 'Foil', 4: 'Etched' };
const BIT = { Nonfoil: 1, Foil: 2, Etched: 4 };
const SCRYFALL = 'https://scryfall.com/card/';
const ROWS = `printing_id LIKE 'mtg-%' AND source LIKE '${GUIDE_URL}%'`;

export const isMtg = (id) => gameOf(id) === GAME;
export const setId = (code) => PREFIX + code;
export const cardId = (code, number) => PREFIX + code + '-' + number;
export const printingId = (card, variant, lang = 'en') => card + ':' + variant + ':' + (lang === 'en' ? '' : ':' + lang);
/** Scryfall CDN picture of a print (sizes: small, normal, large; face: front, back). */
export const imageUrl = (sid, size = 'normal', face = 'front') =>
  /^[0-9a-f-]{36}$/.test(sid || '') ? `https://cards.scryfall.io/${size}/${face}/${sid[0]}/${sid[1]}/${sid}.jpg` : null;
const scryfallUrl = (set, number) => SCRYFALL + encodeURIComponent(set) + '/' + encodeURIComponent(number);

/** Games other than Pokémon switched on for this server (RARITYFOLIO_GAMES=mtg). */
export const mtgEnabled = () => /(^|,)\s*mtg\s*(,|$)/.test(env('GAMES') || '');

let ready = false;
export function ensureTables() {
  if (ready) return;
  db.exec(`CREATE TABLE IF NOT EXISTS set_games(set_id TEXT PRIMARY KEY REFERENCES sets(id), game TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS set_games_game ON set_games(game, set_id);
    CREATE TABLE IF NOT EXISTS mtg_cards(card_id TEXT PRIMARY KEY REFERENCES cards(id), scryfall_id TEXT NOT NULL UNIQUE,
      cardmarket_id INTEGER, artist TEXT NOT NULL DEFAULT '', finishes INTEGER NOT NULL, any_finishes INTEGER NOT NULL,
      langs INTEGER NOT NULL, flags INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS mtg_cards_cm ON mtg_cards(cardmarket_id);
    CREATE TABLE IF NOT EXISTS mtg_langs(position INTEGER PRIMARY KEY, lang TEXT NOT NULL UNIQUE);
    CREATE TABLE IF NOT EXISTS mtg_guide(product_id INTEGER PRIMARY KEY, metric TEXT, amount REAL, fmetric TEXT, famount REAL,
      observed TEXT NOT NULL);`);
  // What lists filter by came later (mtg-loader-2): added to a table that already exists.
  const have = new Set(all('PRAGMA table_info(mtg_cards)').map((c) => c.name));
  for (const col of ['colors', 'mv', 'legal']) if (!have.has(col)) db.exec(`ALTER TABLE mtg_cards ADD COLUMN ${col} INTEGER NOT NULL DEFAULT 0`);
  if (!have.has('finish_pairs')) db.exec("ALTER TABLE mtg_cards ADD COLUMN finish_pairs TEXT NOT NULL DEFAULT '{}'");
  ready = true;
}
const langList = () => all('SELECT lang FROM mtg_langs ORDER BY position').map((r) => r.lang);

// Older snapshots only recorded unions. Keep the combinations logically proved by those data.
function legacyPairs(langs, mask, fin, union) {
  const available = langs.filter((_, i) => mask & (1 << i));
  const primary = available.includes('en') ? 'en' : available.length === 1 ? available[0] : null;
  const pairs = primary ? { [primary]: fin } : {};
  if ([1, 2, 4].includes(union)) for (const lang of available) pairs[lang] = union;
  if (primary && available.length === 2) pairs[available.find((l) => l !== primary)] |= union & ~fin;
  return pairs;
}

/** seed() handler for mtg-catalog.json.gz: upserts the Magic sets, cards and default printings. */
export function loadMtgCatalogue(raw) {
  ensureTables();
  const langs = raw.langs || ['en'];
  transaction(() => {
    for (const v of Object.values(FINISH)) run('INSERT OR IGNORE INTO variants VALUES(?)', v);
    langs.forEach((l, i) => run('INSERT INTO mtg_langs VALUES(?,?) ON CONFLICT(position) DO UPDATE SET lang=excluded.lang', i, l));
    const known = new Set();
    for (const [code, name, type, released] of raw.sets || []) {
      if (!/^[a-z0-9]{2,8}$/.test(code)) continue;
      // Series = the kind of product (five groups), so a collector picks "Commander" instead of
      // reading 290 parent expansions. The app names the groups in its language (game-filters.js).
      const series = 'Magic · ' + (SET_GROUPS[type] || 'Supplemental');
      run(
        `INSERT INTO sets VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET code=excluded.code,name=excluded.name,
         series=excluded.series,released=excluded.released,logo=excluded.logo,source=excluded.source`,
        setId(code),
        code.toUpperCase(),
        String(name || code),
        series,
        released || '',
        `https://svgs.scryfall.io/sets/${code}.svg`,
        'https://scryfall.com/sets/' + code,
      );
      run("INSERT INTO set_games(set_id,game) VALUES(?,'mtg') ON CONFLICT(set_id) DO UPDATE SET game='mtg'", setId(code));
      known.add(code);
    }
    for (const [sid, set, number, name, rarity, cm, artist, finishes, mask, flags, any, colors, mv, type, legal, exactPairs, primary] of raw.cards || []) {
      if (!known.has(set) || !number || !imageUrl(sid)) continue;
      const id = cardId(set, number);
      const source = scryfallUrl(set, number);
      run(
        `INSERT INTO cards VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET set_id=excluded.set_id,number=excluded.number,
         name=excluded.name,rarity=excluded.rarity,type=excluded.type,image=excluded.image,source=excluded.source`,
        id,
        setId(set),
        String(number),
        String(name || number),
        rarity || '',
        String(type || ''),
        imageUrl(sid),
        source,
      );
      const fin = finishes || 1;
      const pairs = exactPairs ?? legacyPairs(langs, mask || 1, fin, (any || 0) | fin);
      run(
        `INSERT INTO mtg_cards(card_id,scryfall_id,cardmarket_id,artist,finishes,any_finishes,langs,flags,colors,mv,legal,finish_pairs)
         VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(card_id) DO UPDATE SET scryfall_id=excluded.scryfall_id,
         cardmarket_id=excluded.cardmarket_id,artist=excluded.artist,finishes=excluded.finishes,any_finishes=excluded.any_finishes,
         langs=excluded.langs,flags=excluded.flags,colors=excluded.colors,mv=excluded.mv,legal=excluded.legal,finish_pairs=excluded.finish_pairs`,
        id,
        sid,
        Number.isInteger(cm) ? cm : null,
        artist || '',
        fin,
        (any || 0) | fin,
        mask || 1,
        flags || 0,
        colors || 0,
        mv || 0,
        legal || 0,
        JSON.stringify(pairs),
      );
      // Default language: English when Scryfall has the English print, else the first it has.
      const defaultLang = primary || (pairs.en ? 'en' : Object.keys(pairs).find((l) => pairs[l]) || null);
      for (const bit of [1, 2, 4])
        if (defaultLang && pairs[defaultLang] & bit)
          run(
            "INSERT OR IGNORE INTO printings(id,card_id,variant,edition,lang,source,rule_id) VALUES(?,?,?,'',?,?,NULL)",
            printingId(id, FINISH[bit], defaultLang),
            id,
            FINISH[bit],
            defaultLang,
            source,
          );
    }
  });
}

/** The amount of a guide row for one printing variant, or [null, null] when it is not sure. */
function amountFor(row, variant, finishes) {
  if (variant === 'Nonfoil') return [row.metric, row.amount];
  const foils = (finishes & 2 ? 1 : 0) + (finishes & 4 ? 1 : 0);
  if (variant === 'Foil' || (variant === 'Etched' && foils === 1)) return [row.fmetric, row.famount];
  return [null, null];
}

const LATEST = `SELECT amount FROM prices WHERE printing_id=? AND currency='EUR' AND source LIKE '${GUIDE_URL}%' ORDER BY observed DESC,id DESC LIMIT 1`;
function writePrices(created, cards) {
  let saved = 0;
  for (const c of cards) {
    const g = one('SELECT * FROM mtg_guide WHERE product_id=?', c.cardmarket_id);
    if (!g) continue;
    for (const p of all('SELECT id,variant FROM printings WHERE card_id=?', c.card_id)) {
      const [metric, amount] = amountFor(g, p.variant, c.any_finishes);
      if (!(amount > 0) || one(LATEST, p.id)?.amount === amount) continue;
      run(
        `INSERT INTO prices(printing_id,amount,currency,observed,source,seller) VALUES(?,?,'EUR',?,?,?)
         ON CONFLICT DO UPDATE SET amount=excluded.amount,seller=excluded.seller`,
        p.id,
        amount,
        created,
        GUIDE_URL + '#' + metric,
        productUrl(c.cardmarket_id),
      );
      saved++;
    }
  }
  return saved;
}

/**
 * Superseded Magic guide rows go at once for printings nobody follows, after 45 days for the ones
 * someone holds, wants, offers or watches. A Radar baseline and the latest row always stay.
 */
export function pruneMtgPrices(now = Date.now()) {
  return run(
    `DELETE FROM prices WHERE ${ROWS}
     AND id NOT IN (SELECT base_price FROM watches WHERE base_price IS NOT NULL)
     AND id NOT IN (SELECT max(id) FROM prices WHERE ${ROWS} GROUP BY printing_id)
     AND (observed<? OR printing_id NOT IN (
       SELECT printing_id FROM holdings UNION SELECT printing_id FROM wish_items UNION SELECT printing_id FROM listings
       UNION SELECT target FROM watches UNION SELECT p.id FROM printings p JOIN watches w ON w.target=p.card_id))`,
    new Date(now - 45 * 86400000).toISOString(),
  ).changes;
}

/** seed() handler and daily refresh: the compact guide { created, prices: [[id, metric, amount, fmetric, famount]] }. */
export function saveMtgPrices(snapshot) {
  ensureTables();
  const created = snapshot?.created;
  if (!created || !Array.isArray(snapshot.prices)) throw Error('Unusable Magic price guide');
  return transaction(() => {
    const save = db.prepare(
      `INSERT INTO mtg_guide VALUES(?,?,?,?,?,?) ON CONFLICT(product_id) DO UPDATE SET metric=excluded.metric,amount=excluded.amount,
       fmetric=excluded.fmetric,famount=excluded.famount,observed=excluded.observed WHERE excluded.observed>=mtg_guide.observed`,
    );
    for (const [id, metric, amount, fmetric, famount] of snapshot.prices) save.run(id, metric, amount, fmetric, famount, created);
    // A product shared by several prints (serialized, promo bundles) prices none of them.
    const cards = all(`SELECT card_id,cardmarket_id,any_finishes FROM mtg_cards WHERE cardmarket_id IN
      (SELECT cardmarket_id FROM mtg_cards WHERE cardmarket_id IS NOT NULL GROUP BY cardmarket_id HAVING count(*)=1)`);
    const saved = writePrices(created, cards);
    const pruned = pruneMtgPrices();
    run("INSERT INTO meta VALUES('mtg-prices-live',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", created);
    return { observed: created, saved, pruned };
  });
}

const round = (n) => Math.round(n * 100) / 100;
function pick(row, suffix = '') {
  for (const m of ['trend', 'avg30', 'avg7', 'avg']) {
    const v = row[m + suffix];
    if (Number.isFinite(v) && v > 0) return [m, round(v)];
  }
  return [null, null];
}
/** The raw Cardmarket guide → the compact snapshot, limited to `wanted` product ids when given. */
export function compactMtgGuide(guide, wanted = null) {
  const at = Date.parse(String(guide?.createdAt || '').replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  if (!Number.isFinite(at) || !Array.isArray(guide.priceGuides)) throw Error('Unusable Cardmarket price guide');
  const prices = [];
  for (const g of guide.priceGuides) {
    if (!Number.isInteger(g.idProduct) || (wanted && !wanted.has(g.idProduct))) continue;
    const base = pick(g),
      foil = pick(g, '-foil');
    if (base[1] || foil[1]) prices.push([g.idProduct, ...base, ...foil]);
  }
  const created = new Date(at).toISOString();
  return { version: 'cm1-' + created, created, source: GUIDE_URL, prices };
}

/** Daily refresh in production (one ~27 MB download per new Cardmarket build). */
export async function refreshMtgPrices({ fetchImpl = fetch } = {}) {
  ensureTables();
  if (!one('SELECT 1 FROM mtg_cards LIMIT 1')) return { skipped: 'no-catalogue' };
  const modified = one("SELECT value FROM meta WHERE key='mtg-prices-modified'")?.value;
  const res = await fetchImpl(GUIDE_URL, {
    headers: { 'User-Agent': 'Rarityfolio/1.0', Accept: 'application/json', ...(modified ? { 'If-Modified-Since': modified } : {}) },
    signal: AbortSignal.timeout(120000),
  });
  if (res.status === 304) return { skipped: 'not-modified' };
  if (!res.ok) throw Error('Cardmarket HTTP ' + res.status);
  const wanted = new Set(all('SELECT cardmarket_id id FROM mtg_cards WHERE cardmarket_id IS NOT NULL').map((r) => r.id));
  const snapshot = compactMtgGuide(await res.json(), wanted);
  const lastModified = res.headers.get('last-modified');
  // If-Modified-Since only after the prices are saved (audit M06): a failed save is fetched again.
  const mark = () =>
    lastModified && run("INSERT INTO meta VALUES('mtg-prices-modified',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", lastModified);
  if (one("SELECT value FROM meta WHERE key='mtg-prices-live'")?.value === snapshot.created) return mark(), { skipped: 'current' };
  const out = saveMtgPrices(snapshot);
  mark();
  return out;
}

/**
 * The printing of a Magic card in a finish and language, created when a collector needs it; null
 * when Scryfall does not know the print in that language or finish. Its price comes along.
 */
export function ensurePrinting(card, variant, lang = 'en') {
  ensureTables();
  const c = one('SELECT * FROM mtg_cards WHERE card_id=?', card);
  if (!c || !BIT[variant] || !(JSON.parse(c.finish_pairs)[lang] & BIT[variant])) return null;
  const id = printingId(card, variant, lang);
  if (one('SELECT 1 FROM printings WHERE id=?', id)) return id;
  const set = one('SELECT set_id,number FROM cards WHERE id=?', card);
  transaction(() => {
    run(
      "INSERT OR IGNORE INTO printings(id,card_id,variant,edition,lang,source,rule_id) VALUES(?,?,?,'',?,?,NULL)",
      id,
      card,
      variant,
      lang,
      scryfallUrl(set.set_id.slice(PREFIX.length), set.number),
    );
    const g = c.cardmarket_id && one('SELECT observed FROM mtg_guide WHERE product_id=?', c.cardmarket_id);
    const shared = c.cardmarket_id && one('SELECT count(*) n FROM mtg_cards WHERE cardmarket_id=?', c.cardmarket_id).n > 1;
    if (g && !shared) writePrices(g.observed, [{ ...c, card_id: card }]);
  });
  return id;
}

/** What the card detail shows for a Magic card: artist credit, Scryfall link, languages, finishes. */
export function mtgCard(card) {
  if (!isMtg(card)) return null;
  ensureTables();
  const c = one('SELECT m.*,k.set_id,k.number FROM mtg_cards m JOIN cards k ON k.id=m.card_id WHERE m.card_id=?', card);
  if (!c) return null;
  const langs = langList().filter((_, i) => c.langs & (1 << i));
  return {
    game: GAME,
    artist: c.artist,
    scryfall: scryfallUrl(c.set_id.slice(PREFIX.length), c.number),
    image: imageUrl(c.scryfall_id, 'large'),
    back: c.flags & 1 ? imageUrl(c.scryfall_id, 'large', 'back') : null,
    cardmarket: c.cardmarket_id ? productUrl(c.cardmarket_id) : null,
    finishes: Object.entries(FINISH).filter(([b]) => c.any_finishes & b).map(([, v]) => v),
    langs,
    finishesByLanguage: Object.fromEntries(Object.entries(JSON.parse(c.finish_pairs)).map(([lang, bits]) =>
      [lang, Object.entries(FINISH).filter(([b]) => bits & b).map(([, v]) => v)])),
    size_mm: CARD_SIZE_MM,
    colors: COLORS.filter((_, i) => c.colors & (1 << i)),
    mana_value: c.mv,
    formats: FORMATS.filter((_, i) => c.legal & (1 << i)),
    credit: 'Data a obrázky: Scryfall · Ilustrace: ' + (c.artist || 'neuveden'),
  };
}
