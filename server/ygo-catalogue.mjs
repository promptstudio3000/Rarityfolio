// Yu-Gi-Oh! in the main catalogue (design/SBIRKY-VRSTVY.md, kap. 12), the same way as Magic
// (server/mtg-catalogue.mjs). data/ygo-catalog.json.gz (scripts/ygo-catalog.mjs, YGOPRODeck + the
// Cardmarket product list) is loaded by seed() into the shared tables with an id prefix:
//   set "ygo-lob" (the print code prefix), card "ygo-lob-en001" (the code printed on the card),
//   printing "ygo-lob-en001:UR:" (one per rarity; the variant is the rarity's name, "Ultra Rare").
// set_games marks the sets as 'ygo'; ygo_prints keeps the Cardmarket product of each printing (or
// the few candidates when the pairing is not sure, see the script), ygo_cards the passcode.
// Only English (TCG) prints: YGOPRODeck lists those. 1st Edition / Unlimited is not a printing yet,
// Cardmarket prices both under one product.
//
// Prices: Cardmarket's public daily price guide for Yu-Gi-Oh! (game 3), one product per rarity of a
// print, in EUR where the pairing is sure; TCGplayer's market price (TCGCSV, category 2) in USD,
// paired exactly by the code and rarity TCGplayer prints on each product, so most printings have
// at least that one. Both are kept, the app shows them like Pokémon's Cardmarket and TCGplayer. Older rows are kept only for printings someone holds, wants, offers or watches (as Magic).
//
// Images: YGOPRODeck forbids hotlinking, so small thumbnails are mirrored once by
// scripts/ygo-images.mjs into public/assets/card-fronts/ygo/<passcode>.jpg (Lubos, 29. 11. 2026).
// A card links its thumbnail only when the file is there, else the app shows its placeholder; the
// loader version counts the files, so new thumbnails relink on the next start.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { db, one, all, run, transaction, gameOf, root } from './db.mjs';
import { env } from './env.mjs';
import { pick, PRICE_METHOD } from './cardmarket-guide.mjs';

export const GAME = 'ygo';
export const PREFIX = 'ygo-';
export const GUIDE_URL = 'https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_3.json';
export const productUrl = (id) => 'https://www.cardmarket.com/en/YuGiOh/Products?idProduct=' + id;
export const CARD_SIZE_MM = [59, 86];
/** Loader version: bump when loadYgoCatalogue writes the same data differently. */
export const YGO_LOADER = 'ygo-loader-2';
export const TCG = 'https://tcgcsv.com/tcgplayer/2/';
export const tcgProductUrl = (id) => 'https://www.tcgplayer.com/product/' + id;
const ROWS = `printing_id LIKE 'ygo-%' AND (source LIKE '${GUIDE_URL}%' OR source LIKE '${TCG}%')`;

export const isYgo = (id) => gameOf(id) === GAME;
/** "LOB-EN001" → "ygo-lob-en001"; the set is the part before the dash. */
export const cardId = (code) => PREFIX + String(code).toLowerCase();
export const setId = (prefix) => PREFIX + String(prefix).toLowerCase();
export const printingId = (card, rarityCode) => card + ':' + rarityCode + ':';
export const IMAGES = '/assets/card-fronts/ygo/';
/** Pictures of the sets' packaging (scripts/ygo-images.mjs --packs), <set code in lower case>.jpg; used as the set's logo. */
export const PACKS = '/assets/card-fronts/sealed/ygo/';
const packFiles = () => {
  const dir = join(root, 'public', PACKS);
  return existsSync(dir) ? new Set(readdirSync(dir).filter((f) => f.endsWith('.jpg'))) : new Set();
};
const imageDir = () => join(root, 'public', IMAGES);
const imageFiles = () => (existsSync(imageDir()) ? new Set(readdirSync(imageDir()).filter((f) => f.endsWith('.jpg'))) : new Set());
/** seed() version suffix: the loader and how many thumbnails are present. */
export const ygoLoaderVersion = () => YGO_LOADER + '@' + imageFiles().size + '+' + packFiles().size;
/** YGOPRODeck writes some names with HTML entities ("Legendary 5D&apos;s Decks"). */
const ENTITIES = { amp: '&', apos: "'", quot: '"', lt: '<', gt: '>', '#39': "'", '#039': "'" };
export const plainName = (text) => String(text || '').replace(/&(amp|apos|quot|lt|gt|#0?39);/g, (_, k) => ENTITIES[k]);
const packUrl = (name) => 'https://ygoprodeck.com/pack/' + encodeURIComponent(name);
/** A print code as printed: 2–6 letters or digits, a dash, then region + number ("EN001", "E001", "001"). */
export const CODE = /\b([A-Z0-9]{2,6})-([A-Z]{0,3}\d{1,4}[A-Z]?|[A-Z]{2}[A-Z]\d{2})\b/;

/** Yu-Gi-Oh! switched on for this server (RARITYFOLIO_GAMES=mtg,ygo). */
export const ygoEnabled = () => /(^|,)\s*ygo\s*(,|$)/.test(env('GAMES') || '');

let ready = false;
export function ensureTables() {
  if (ready) return;
  db.exec(`CREATE TABLE IF NOT EXISTS set_games(set_id TEXT PRIMARY KEY REFERENCES sets(id), game TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS set_games_game ON set_games(game, set_id);
    CREATE TABLE IF NOT EXISTS ygo_cards(card_id TEXT PRIMARY KEY REFERENCES cards(id), passcode INTEGER, type TEXT NOT NULL DEFAULT '');
    CREATE TABLE IF NOT EXISTS ygo_prints(printing_id TEXT PRIMARY KEY REFERENCES printings(id), card_id TEXT NOT NULL,
      rarity_code TEXT NOT NULL, cardmarket_id INTEGER, candidates TEXT);
    CREATE INDEX IF NOT EXISTS ygo_prints_cm ON ygo_prints(cardmarket_id);
    CREATE INDEX IF NOT EXISTS ygo_prints_card ON ygo_prints(card_id);
    CREATE TABLE IF NOT EXISTS ygo_guide(product_id INTEGER PRIMARY KEY, metric TEXT, amount REAL, observed TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS ygo_tcg(product_id INTEGER PRIMARY KEY, subtype TEXT NOT NULL, amount REAL NOT NULL, observed TEXT NOT NULL);`);
  // TCGplayer columns came after the first catalogue (a database that has ygo_prints without them).
  const cols = new Set(all('PRAGMA table_info(ygo_prints)').map((c) => c.name));
  if (!cols.has('tcgplayer_id')) db.exec('ALTER TABLE ygo_prints ADD COLUMN tcgplayer_id INTEGER');
  if (!cols.has('tcg_group')) db.exec('ALTER TABLE ygo_prints ADD COLUMN tcg_group INTEGER');
  db.exec('CREATE INDEX IF NOT EXISTS ygo_prints_tcg ON ygo_prints(tcgplayer_id)');
  ready = true;
}

/** seed() handler for ygo-catalog.json.gz: upserts sets, cards (one per print code) and a printing per rarity. */
export function loadYgoCatalogue(raw) {
  ensureTables();
  const images = imageFiles();
  const packs = packFiles();
  transaction(() => {
    const names = new Map();
    for (const [prefix, name, released] of raw.sets || []) {
      if (!/^[A-Z0-9]{2,6}$/.test(prefix || '')) continue;
      names.set(prefix, plainName(name || prefix));
      run(
        `INSERT INTO sets VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET code=excluded.code,name=excluded.name,
         series=excluded.series,released=excluded.released,logo=excluded.logo,source=excluded.source`,
        setId(prefix),
        prefix,
        names.get(prefix),
        'Yu-Gi-Oh!',
        released || '',
        packs.has(prefix.toLowerCase() + '.jpg') ? PACKS + prefix.toLowerCase() + '.jpg' : null,
        packUrl(names.get(prefix)),
      );
      run("INSERT INTO set_games(set_id,game) VALUES(?,'ygo') ON CONFLICT(set_id) DO UPDATE SET game='ygo'", setId(prefix));
    }
    for (const [code, name, passcode, type, rarities] of raw.cards || []) {
      const [prefix, number] = String(code || '').split('-');
      if (!names.has(prefix) || !number || !rarities?.length) continue;
      const id = cardId(code);
      const source = packUrl(names.get(prefix)) + '#' + code;
      const image = Number.isInteger(passcode) && images.has(passcode + '.jpg') ? IMAGES + passcode + '.jpg' : null;
      run(
        `INSERT INTO cards VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET set_id=excluded.set_id,number=excluded.number,
         name=excluded.name,rarity=excluded.rarity,type=excluded.type,image=excluded.image,source=excluded.source`,
        id,
        setId(prefix),
        number,
        String(name || code),
        rarities[0][0] || '',
        String(type || ''),
        image,
        source,
      );
      run(
        'INSERT INTO ygo_cards VALUES(?,?,?) ON CONFLICT(card_id) DO UPDATE SET passcode=excluded.passcode,type=excluded.type',
        id,
        Number.isInteger(passcode) ? passcode : null,
        String(type || ''),
      );
      const used = new Set();
      for (const [rarity, rc, cm, cands, tcg, group] of rarities) {
        // Two rarities with the same short code in one print get "SR", "SR2".
        let short = String(rc || '?').replace(/[^A-Za-z0-9]/g, '') || '?';
        for (let i = 2; used.has(short); i++) short = short.replace(/\d+$/, '') + i;
        used.add(short);
        const pid = printingId(id, short);
        run('INSERT OR IGNORE INTO variants VALUES(?)', rarity);
        run(
          "INSERT OR IGNORE INTO printings(id,card_id,variant,edition,lang,source,rule_id) VALUES(?,?,?,'','en',?,NULL)",
          pid,
          id,
          rarity,
          source,
        );
        run(
          `INSERT INTO ygo_prints(printing_id,card_id,rarity_code,cardmarket_id,candidates,tcgplayer_id,tcg_group) VALUES(?,?,?,?,?,?,?)
           ON CONFLICT(printing_id) DO UPDATE SET rarity_code=excluded.rarity_code,cardmarket_id=excluded.cardmarket_id,
           candidates=excluded.candidates,tcgplayer_id=excluded.tcgplayer_id,tcg_group=excluded.tcg_group`,
          pid,
          id,
          short,
          Number.isInteger(cm) ? cm : null,
          Array.isArray(cands) && cands.length ? JSON.stringify(cands.filter(Number.isInteger)) : null,
          Number.isInteger(tcg) ? tcg : null,
          Number.isInteger(group) ? group : null,
        );
      }
    }
  });
}

const LATEST = `SELECT amount,source FROM prices WHERE printing_id=? AND currency=? AND source LIKE ? ORDER BY observed DESC,id DESC LIMIT 1`;
/** rows: { printing_id, amount, source, seller }; currency EUR (Cardmarket) or USD (TCGplayer). */
function writePrices(created, rows, currency = 'EUR') {
  let saved = 0;
  const feed = currency === 'EUR' ? GUIDE_URL + '%' : TCG + '%';
  for (const p of rows) {
    const last = one(LATEST, p.printing_id, currency, feed);
    if (!(p.amount > 0) || (last?.amount === p.amount && last.source === p.source)) continue;
    run(
      `INSERT INTO prices(printing_id,amount,currency,observed,source,seller) VALUES(?,?,?,?,?,?)
       ON CONFLICT DO UPDATE SET amount=excluded.amount,seller=excluded.seller`,
      p.printing_id,
      p.amount,
      currency,
      created,
      p.source,
      p.seller,
    );
    saved++;
  }
  return saved;
}
const cmRows = () =>
  all(`SELECT y.printing_id,y.cardmarket_id,g.metric,g.amount FROM ygo_prints y
    JOIN ygo_guide g ON g.product_id=y.cardmarket_id WHERE y.cardmarket_id IS NOT NULL`).map((r) => ({
    ...r,
    source: GUIDE_URL + '#' + r.metric,
    seller: productUrl(r.cardmarket_id),
  }));
const tcgRows = () =>
  all(`SELECT y.printing_id,y.tcgplayer_id,y.tcg_group,t.subtype,t.amount FROM ygo_prints y
    JOIN ygo_tcg t ON t.product_id=y.tcgplayer_id WHERE y.tcgplayer_id IS NOT NULL`).map((r) => ({
    ...r,
    source: TCG + r.tcg_group + '/prices#' + encodeURIComponent(r.subtype),
    seller: tcgProductUrl(r.tcgplayer_id),
  }));
/** TCGplayer quotes { created, tcg: [[productId, subType, market]] } → ygo_tcg and prices. */
function saveTcg(created, quotes, complete = true) {
  const save = db.prepare(
    `INSERT INTO ygo_tcg VALUES(?,?,?,?) ON CONFLICT(product_id) DO UPDATE SET subtype=excluded.subtype,amount=excluded.amount,
     observed=excluded.observed WHERE excluded.observed>=ygo_tcg.observed`,
  );
  for (const [id, sub, amount] of quotes) if (Number.isInteger(id) && amount > 0) save.run(id, String(sub), amount, created);
  // A run with failed groups is not the finished build (audit M06): the next run fetches it again.
  if (complete) run("INSERT INTO meta VALUES('ygo-tcg-live',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", created);
  return writePrices(created, tcgRows(), 'USD');
}

/** Superseded guide rows go at once for printings nobody follows, after 45 days for followed ones. */
export function pruneYgoPrices(now = Date.now()) {
  return run(
    `DELETE FROM prices WHERE ${ROWS}
     AND id NOT IN (SELECT base_price FROM watches WHERE base_price IS NOT NULL)
     AND id NOT IN (SELECT max(id) FROM prices WHERE ${ROWS} GROUP BY printing_id,currency)
     AND (observed<? OR printing_id NOT IN (
       SELECT printing_id FROM holdings UNION SELECT printing_id FROM wish_items UNION SELECT printing_id FROM listings
       UNION SELECT target FROM watches UNION SELECT p.id FROM printings p JOIN watches w ON w.target=p.card_id))`,
    new Date(now - 45 * 86400000).toISOString(),
  ).changes;
}

/** seed() handler and daily refresh: the compact guide { created, prices: [[idProduct, metric, amount]] }. */
export function saveYgoPrices(snapshot) {
  ensureTables();
  const created = snapshot?.created;
  if (!created || !Array.isArray(snapshot.prices)) throw Error('Unusable Yu-Gi-Oh! price guide');
  return transaction(() => {
    const save = db.prepare(
      `INSERT INTO ygo_guide VALUES(?,?,?,?) ON CONFLICT(product_id) DO UPDATE SET metric=excluded.metric,amount=excluded.amount,
       observed=excluded.observed WHERE excluded.observed>=ygo_guide.observed`,
    );
    for (const [id, metric, amount] of snapshot.prices) save.run(id, metric, amount, created);
    let saved = writePrices(created, cmRows());
    if (Array.isArray(snapshot.tcg) && snapshot.tcgCreated) saved += saveTcg(snapshot.tcgCreated, snapshot.tcg);
    const pruned = pruneYgoPrices();
    run(`INSERT INTO meta VALUES('ygo-prices-live-${PRICE_METHOD}',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, created);
    return { observed: created, saved, pruned };
  });
}

/** The raw Cardmarket guide → the compact snapshot, limited to `wanted` product ids when given. */
export function compactYgoGuide(guide, wanted = null) {
  const at = Date.parse(String(guide?.createdAt || '').replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  if (!Number.isFinite(at) || !Array.isArray(guide.priceGuides)) throw Error('Unusable Cardmarket price guide');
  const prices = [];
  for (const g of guide.priceGuides) {
    if (!Number.isInteger(g.idProduct) || (wanted && !wanted.has(g.idProduct))) continue;
    const [metric, amount] = pick(g);
    if (amount) prices.push([g.idProduct, metric, amount]);
  }
  const created = new Date(at).toISOString();
  return { version: 'cm3-' + created, created, source: GUIDE_URL, prices };
}

/** Daily refresh in production (one ~18 MB download per new Cardmarket build). */
export async function refreshYgoPrices({ fetchImpl = fetch } = {}) {
  ensureTables();
  if (!one('SELECT 1 FROM ygo_prints LIMIT 1')) return { skipped: 'no-catalogue' };
  const modified = one(`SELECT value FROM meta WHERE key='ygo-prices-modified-${PRICE_METHOD}'`)?.value;
  const res = await fetchImpl(GUIDE_URL, {
    headers: { 'User-Agent': 'Rarityfolio/1.0', Accept: 'application/json', ...(modified ? { 'If-Modified-Since': modified } : {}) },
    signal: AbortSignal.timeout(120000),
  });
  if (res.status === 304) return { skipped: 'not-modified' };
  if (!res.ok) throw Error('Cardmarket HTTP ' + res.status);
  const wanted = new Set(all('SELECT cardmarket_id id FROM ygo_prints WHERE cardmarket_id IS NOT NULL').map((r) => r.id));
  const snapshot = compactYgoGuide(await res.json(), wanted);
  const lastModified = res.headers.get('last-modified');
  // If-Modified-Since only after the prices are saved (audit M06): a failed save is fetched again.
  const mark = () =>
    lastModified && run(`INSERT INTO meta VALUES('ygo-prices-modified-${PRICE_METHOD}',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, lastModified);
  if (one(`SELECT value FROM meta WHERE key='ygo-prices-live-${PRICE_METHOD}'`)?.value === snapshot.created) return mark(), { skipped: 'current' };
  const out = saveYgoPrices(snapshot);
  mark();
  return out;
}

/**
 * Daily TCGplayer refresh: the prices of every group holding a linked product (~650 small files from
 * TCGCSV, one build a day), the same edition rule as scripts/ygo-catalog.mjs.
 */
export async function refreshYgoTcg({ fetchImpl = fetch, pause = 100 } = {}) {
  ensureTables();
  const text = async (url) => {
    const r = await fetchImpl(url, { headers: { 'User-Agent': 'Rarityfolio/1.0' }, signal: AbortSignal.timeout(60000) });
    if (!r.ok) throw Error('TCGCSV HTTP ' + r.status);
    return r.text();
  };
  const groups = all('SELECT DISTINCT tcg_group g FROM ygo_prints WHERE tcg_group IS NOT NULL').map((r) => r.g);
  if (!groups.length) return { skipped: 'no-catalogue' };
  const created = new Date((await text('https://tcgcsv.com/last-updated.txt')).trim()).toISOString();
  if (one("SELECT value FROM meta WHERE key='ygo-tcg-live'")?.value === created) return { skipped: 'current' };
  const wanted = new Set(all('SELECT tcgplayer_id id FROM ygo_prints WHERE tcgplayer_id IS NOT NULL').map((r) => r.id));
  const best = new Map();
  let failed = 0;
  for (const g of groups) {
    try {
      const data = JSON.parse(await text(TCG + g + '/prices'));
      for (const x of data.results || []) {
        const rank = TCG_EDITIONS.indexOf(x.subTypeName);
        if (!wanted.has(x.productId) || rank < 0 || !(x.marketPrice > 0)) continue;
        const had = best.get(x.productId);
        if (!had || rank < had[0]) best.set(x.productId, [rank, x.subTypeName, Math.round(x.marketPrice * 100) / 100]);
      }
    } catch {
      failed++;
    }
    if (pause) await new Promise((r) => setTimeout(r, pause));
  }
  return transaction(() => {
    const saved = saveTcg(created, [...best].map(([id, [, sub, v]]) => [id, sub, v]), failed === 0);
    return { observed: created, saved, groups: groups.length, failed, pruned: pruneYgoPrices() };
  });
}
/** TCGplayer edition preference for the one printing we keep per rarity. */
export const TCG_EDITIONS = ['Unlimited', '1st Edition', 'Limited', 'Normal'];

/**
 * Cards whose print code matches, for the scanner and search: "LOB-EN001", "lob en001", "LOB-E001".
 * Returns [{ card_id, code, name, set_id, printings: [{ id, variant, cardmarket }] }].
 */
export function findByCode(text) {
  ensureTables();
  const m = String(text || '').toUpperCase().replace(/[\s_]+/g, '-').match(CODE);
  if (!m) return [];
  const id = cardId(m[1] + '-' + m[2]);
  const card = one('SELECT id,set_id,number,name FROM cards WHERE id=?', id);
  if (!card) return [];
  const printings = all(
    'SELECT p.id,p.variant,y.cardmarket_id FROM printings p JOIN ygo_prints y ON y.printing_id=p.id WHERE p.card_id=? ORDER BY p.rowid',
    id,
  ).map((p) => ({ id: p.id, variant: p.variant, cardmarket: p.cardmarket_id ? productUrl(p.cardmarket_id) : null }));
  return [{ card_id: card.id, code: m[1] + '-' + m[2], name: card.name, set_id: card.set_id, printings }];
}

/** What the card detail shows for a Yu-Gi-Oh! card: print code, type, rarities and their Cardmarket links. */
export function ygoCard(card) {
  if (!isYgo(card)) return null;
  ensureTables();
  const c = one('SELECT y.*,k.set_id,k.number,k.source FROM ygo_cards y JOIN cards k ON k.id=y.card_id WHERE y.card_id=?', card);
  if (!c) return null;
  const prints = all(
    'SELECT p.id,p.variant,y.rarity_code,y.cardmarket_id,y.candidates,y.tcgplayer_id FROM printings p JOIN ygo_prints y ON y.printing_id=p.id WHERE p.card_id=? ORDER BY p.rowid',
    card,
  );
  return {
    game: GAME,
    code: c.set_id.slice(PREFIX.length).toUpperCase() + '-' + c.number,
    passcode: c.passcode,
    type: c.type,
    source: c.source,
    rarities: prints.map((p) => ({
      printing: p.id,
      rarity: p.variant,
      code: p.rarity_code,
      cardmarket: p.cardmarket_id ? productUrl(p.cardmarket_id) : null,
      tcgplayer: p.tcgplayer_id ? tcgProductUrl(p.tcgplayer_id) : null,
      unsure: !p.cardmarket_id && !!p.candidates,
    })),
    size_mm: CARD_SIZE_MM,
    credit: 'Data: YGOPRODeck · Ceny: Cardmarket, TCGplayer',
  };
}
