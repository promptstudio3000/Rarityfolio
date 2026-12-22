// One Piece Card Game in the main catalogue (design/SBIRKY-VRSTVY.md, kap. 12), the same way as Magic and
// Yu-Gi-Oh! (server/mtg-catalogue.mjs, server/ygo-catalogue.mjs). data/op-catalog.json.gz (scripts/op-catalog.mjs,
// built by server/op-build.mjs from Cardmarket's public product lists) is loaded by seed() into the shared
// tables with an id prefix:
//   set "op-op01" (the code prefix), card "op-op01-001" (the code printed on the card),
//   printing "op-op01-001:cm690368:" (one per Cardmarket product: regular, parallel, reprint, Asian print).
// set_games marks the sets as 'op'; op_prints keeps each printing's Cardmarket product. A product is a
// printing, so every printing has its exact price (no pairing by name as for Yu-Gi-Oh!).
//
// Frugal by design: no API key, no AI and no per-card requests. The daily job downloads Cardmarket's three
// One Piece files (~5 MB, skipped when unchanged): the product lists refresh the catalogue, so a new booster
// appears without a rebuild, and the price guide the prices. Older price rows are kept only for printings
// someone holds, wants, offers or watches (as Magic and Yu-Gi-Oh!). Nothing is ever deleted from the
// catalogue, so a collection never loses a card.
//
// Images: Cardmarket's lists have none. Lubos decided (30. 11. 2026) to show the official card pictures
// as other collector apps do: never sold, credited to their owners with a link to Bandai's card list, the
// app marked unofficial, removed at once if the owner asks. scripts/op-images.mjs downloads one small
// picture per printed code from the official card list into public/assets/card-fronts/op/<CODE>.jpg
// (gitignored, shipped like Pokémon art); a card links its picture only when the file is there, so
// deleting the folder takes them all down.
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { db, one, all, run, transaction, gameOf } from './db.mjs';
import { env } from './env.mjs';
import { PRICE_METHOD } from './cardmarket-guide.mjs';
import { buildOpCatalogue, compactOpGuide, GUIDE_URL, SINGLES_URL, NONSINGLES_URL } from './op-build.mjs';
import { loadOpTraits, CARD_LIST_URL } from './op-traits.mjs';

export { GUIDE_URL };
export const GAME = 'op';
export const PREFIX = 'op-';
export const productUrl = (id) => 'https://www.cardmarket.com/en/OnePiece/Products?idProduct=' + id;
export const CARD_SIZE_MM = [63, 88];
/** Loader version: bump when loadOpCatalogue writes the same data differently. */
export const OP_LOADER = 'op-loader-3';
export const IMAGES = '/assets/card-fronts/op/';
/** The official card list the pictures, rarities and categories come from (credited under each card). */
export { CARD_LIST_URL };
const imageDir = () => join(fileURLToPath(new URL('..', import.meta.url)), 'public', IMAGES);
const imageFiles = () => (existsSync(imageDir()) ? new Set(readdirSync(imageDir()).filter((f) => f.endsWith('.jpg'))) : new Set());
/** seed() version suffix: the loader and how many pictures are present, so new pictures reload the catalogue. */
export const opLoaderVersion = () => OP_LOADER + '@' + imageFiles().size + '@' + loadOpTraits().size;
const ROWS = `printing_id LIKE 'op-%' AND source LIKE '${GUIDE_URL}%'`;
const UA = { 'User-Agent': 'Rarityfolio/1.0', Accept: 'application/json' };

export const isOp = (id) => gameOf(id) === GAME;
/** "OP01-001" → "op-op01-001"; the set is the part before the dash. */
export const cardId = (code) => PREFIX + String(code).toLowerCase();
export const setId = (prefix) => PREFIX + String(prefix).toLowerCase();
export const printingId = (card, product) => card + ':cm' + product + ':';
const setUrl = 'https://www.cardmarket.com/en/OnePiece/Products/Singles';
/** A code as printed: "OP01-001", "ST10-014", "EB01-061", "PRB01-001", "P-001". */
export const CODE = /\b(OP\d{2}|ST\d{2}|EB\d{2}|PRB\d{2}|P)-(\d{3})\b/;

/** One Piece switched on for this server (RARITYFOLIO_GAMES=…,op). */
export const opEnabled = () => /(^|,)\s*op\s*(,|$)/.test(env('GAMES') || '');

let ready = false;
export function ensureTables() {
  if (ready) return;
  db.exec(`CREATE TABLE IF NOT EXISTS set_games(set_id TEXT PRIMARY KEY REFERENCES sets(id), game TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS set_games_game ON set_games(game, set_id);
    CREATE TABLE IF NOT EXISTS op_prints(printing_id TEXT PRIMARY KEY REFERENCES printings(id), card_id TEXT NOT NULL,
      cardmarket_id INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS op_prints_cm ON op_prints(cardmarket_id);
    CREATE INDEX IF NOT EXISTS op_prints_card ON op_prints(card_id);
    CREATE TABLE IF NOT EXISTS op_guide(product_id INTEGER PRIMARY KEY, metric TEXT, amount REAL, observed TEXT NOT NULL);`);
  ready = true;
}

/** seed() handler for op-catalog.json.gz (and the daily refresh): upserts sets, cards and a printing per product. */
export function loadOpCatalogue(raw) {
  ensureTables();
  const counts = { sets: 0, cards: 0, printings: 0 };
  const images = imageFiles();
  // Rarity and category from the official card list (data/op-traits.json, scripts/op-rarity.mjs);
  // every "P-" code is a promo even before the list has it.
  const traits = loadOpTraits();
  transaction(() => {
    const known = new Set();
    for (const [prefix, name, released] of raw.sets || []) {
      if (!/^[A-Z]{1,5}\d{0,3}$/.test(prefix || '')) continue;
      known.add(prefix);
      run(
        `INSERT INTO sets VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET code=excluded.code,name=excluded.name,
         series=excluded.series,released=excluded.released,logo=excluded.logo,source=excluded.source`,
        setId(prefix),
        prefix,
        String(name || prefix),
        'One Piece',
        released || '',
        null,
        setUrl,
      );
      run("INSERT INTO set_games(set_id,game) VALUES(?,'op') ON CONFLICT(set_id) DO UPDATE SET game='op'", setId(prefix));
      counts.sets++;
    }
    // DON!! cards have no printed code; they are numbered in Cardmarket's order inside the set "DON".
    const don = new Map(
      (raw.cards || [])
        .map((c) => String(c[0] || ''))
        .filter((code) => code.startsWith('DON-'))
        .sort((a, b) => Number(a.slice(4)) - Number(b.slice(4)))
        .map((code, i) => [code, String(i + 1).padStart(3, '0')]),
    );
    for (const [code, name, prints] of raw.cards || []) {
      const [prefix, number] = String(code || '').split('-');
      if (!known.has(prefix) || !number || !prints?.length) continue;
      const id = cardId(code);
      const shown = don.get(code) || number;
      const image = !don.has(code) && images.has(code + '.jpg') ? IMAGES + code + '.jpg' : null;
      const trait = traits.get(code) || (prefix === 'P' ? { rarity: 'Promo', type: '' } : don.has(code) ? { rarity: '', type: 'DON!!' } : {});
      run(
        `INSERT INTO cards VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET set_id=excluded.set_id,number=excluded.number,
         name=excluded.name,image=excluded.image,source=excluded.source,
         rarity=CASE WHEN excluded.rarity<>'' THEN excluded.rarity ELSE cards.rarity END,
         type=CASE WHEN excluded.type<>'' THEN excluded.type ELSE cards.type END`,
        id,
        setId(prefix),
        shown,
        String(name || code),
        trait.rarity || '',
        trait.type || '',
        image,
        productUrl((prints.find((p) => p[2] !== 'ja') || prints[0])[0]),
      );
      counts.cards++;
      for (const [product, label, lang] of prints) {
        if (!Number.isInteger(product)) continue;
        const pid = printingId(id, product);
        const variant = String(label || 'Cardmarket ' + product);
        run('INSERT OR IGNORE INTO variants VALUES(?)', variant);
        run(
          "INSERT OR IGNORE INTO printings(id,card_id,variant,edition,lang,source,rule_id) VALUES(?,?,?,'',?,?,NULL)",
          pid,
          id,
          variant,
          lang === 'ja' ? 'ja' : 'en',
          productUrl(product),
        );
        // A product's expansion can get its proper name later; never at the cost of a clash.
        run('UPDATE OR IGNORE printings SET variant=? WHERE id=? AND variant<>?', variant, pid, variant);
        run('INSERT INTO op_prints VALUES(?,?,?) ON CONFLICT(printing_id) DO NOTHING', pid, id, product);
        counts.printings++;
      }
    }
  });
  return counts;
}

const LATEST = `SELECT amount,source FROM prices WHERE printing_id=? AND currency='EUR' AND source LIKE '${GUIDE_URL}%' ORDER BY observed DESC,id DESC LIMIT 1`;
function writePrices(created, rows) {
  let saved = 0;
  for (const p of rows) {
    const last = one(LATEST, p.printing_id);
    if (!(p.amount > 0) || (last?.amount === p.amount && last.source === GUIDE_URL + '#' + p.metric)) continue;
    run(
      `INSERT INTO prices(printing_id,amount,currency,observed,source,seller) VALUES(?,?,'EUR',?,?,?)
       ON CONFLICT DO UPDATE SET amount=excluded.amount,seller=excluded.seller`,
      p.printing_id,
      p.amount,
      created,
      GUIDE_URL + '#' + p.metric,
      productUrl(p.cardmarket_id),
    );
    saved++;
  }
  return saved;
}

/** Superseded guide rows go at once for printings nobody follows, after 45 days for followed ones. */
export function pruneOpPrices(now = Date.now()) {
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

/** seed() handler and daily refresh: the compact guide { created, prices: [[idProduct, metric, amount]] }. */
export function saveOpPrices(snapshot) {
  ensureTables();
  const created = snapshot?.created;
  if (!created || !Array.isArray(snapshot.prices)) throw Error('Unusable One Piece price guide');
  return transaction(() => {
    const save = db.prepare(
      `INSERT INTO op_guide VALUES(?,?,?,?) ON CONFLICT(product_id) DO UPDATE SET metric=excluded.metric,amount=excluded.amount,
       observed=excluded.observed WHERE excluded.observed>=op_guide.observed`,
    );
    for (const [id, metric, amount] of snapshot.prices) save.run(id, metric, amount, created);
    const rows = all(`SELECT o.printing_id,o.cardmarket_id,g.metric,g.amount FROM op_prints o
      JOIN op_guide g ON g.product_id=o.cardmarket_id`);
    const saved = writePrices(created, rows);
    const pruned = pruneOpPrices();
    run(`INSERT INTO meta VALUES('op-prices-live-${PRICE_METHOD}',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, created);
    return { observed: created, saved, pruned };
  });
}

const meta = (key) => one('SELECT value FROM meta WHERE key=?', key)?.value;
const setMeta = (key, value) => run('INSERT INTO meta VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, value);

/** GET with If-Modified-Since kept in meta under `key`; null when Cardmarket says nothing changed. */
async function download(url, key, fetchImpl) {
  const modified = key && meta(key);
  const res = await fetchImpl(url, { headers: { ...UA, ...(modified ? { 'If-Modified-Since': modified } : {}) }, signal: AbortSignal.timeout(120000) });
  if (res.status === 304) return null;
  if (!res.ok) throw Error('Cardmarket HTTP ' + res.status);
  const body = await res.json();
  const lastModified = res.headers.get('last-modified');
  return { body, done: () => key && lastModified && setMeta(key, lastModified) };
}

/**
 * Daily refresh in production: the product lists (new sets and prints, ~2.5 MB) and the price guide
 * (~3 MB). Each file is downloaded only when Cardmarket has a newer one.
 */
export async function refreshOpPrices({ fetchImpl = fetch } = {}) {
  ensureTables();
  if (!one('SELECT 1 FROM op_prints LIMIT 1')) return { skipped: 'no-catalogue' };
  const out = {};
  try {
    const singles = await download(SINGLES_URL, 'op-singles-modified', fetchImpl);
    if (singles) {
      // The sealed list names the expansions; it is small and always read with the singles, so labels
      // never fall back to "Promo" because of a skipped download.
      const sealed = await download(NONSINGLES_URL, null, fetchImpl);
      const { sets, cards } = buildOpCatalogue(singles.body.products || [], sealed.body.products || []);
      const before = one('SELECT count(*) n FROM op_prints').n;
      loadOpCatalogue({ sets, cards });
      out.newPrintings = one('SELECT count(*) n FROM op_prints').n - before;
      singles.done();
    }
  } catch (e) {
    out.catalogue = { failed: e.message };
  }
  const guide = await download(GUIDE_URL, `op-prices-modified-${PRICE_METHOD}`, fetchImpl);
  if (!guide) return { ...out, prices: 'not-modified' };
  const snapshot = compactOpGuide(guide.body);
  // If-Modified-Since only after the prices are saved (audit M06).
  if (meta(`op-prices-live-${PRICE_METHOD}`) === snapshot.created) return guide.done(), { ...out, prices: 'current' };
  const saved = saveOpPrices(snapshot);
  guide.done();
  return { ...out, ...saved };
}

/**
 * Cards whose printed code matches, for the scanner and search: "OP01-001", "op01 001", "P-001".
 * Returns [{ card_id, code, name, set_id, printings: [{ id, variant, lang, cardmarket }] }].
 */
export function findByCode(text) {
  ensureTables();
  const m = String(text || '').toUpperCase().replace(/[\s_]+/g, '-').match(CODE);
  if (!m) return [];
  const id = cardId(m[1] + '-' + m[2]);
  const card = one('SELECT id,set_id,number,name FROM cards WHERE id=?', id);
  if (!card) return [];
  return [{ card_id: card.id, code: m[1] + '-' + m[2], name: card.name, set_id: card.set_id, printings: printsOf(id) }];
}

function printsOf(card) {
  return all(
    'SELECT p.id,p.variant,p.lang,o.cardmarket_id FROM printings p JOIN op_prints o ON o.printing_id=p.id WHERE p.card_id=? ORDER BY p.rowid',
    card,
  ).map((p) => ({ id: p.id, variant: p.variant, lang: p.lang, cardmarket: productUrl(p.cardmarket_id) }));
}

/** What the card detail shows for a One Piece card: the printed code and every print with its Cardmarket product. */
export function opCard(card) {
  if (!isOp(card)) return null;
  ensureTables();
  const c = one('SELECT k.id,k.set_id,k.number,k.source,s.code FROM cards k JOIN sets s ON s.id=k.set_id WHERE k.id=?', card);
  if (!c) return null;
  const don = c.code === 'DON';
  return {
    game: GAME,
    code: don ? null : c.code + '-' + c.number,
    source: c.source,
    prints: printsOf(card).map((p) => ({ printing: p.id, label: p.variant, lang: p.lang, cardmarket: p.cardmarket })),
    size_mm: CARD_SIZE_MM,
    image: !!one('SELECT image FROM cards WHERE id=?', card)?.image,
    rarity: !!one("SELECT 1 FROM cards WHERE id=? AND rarity<>''", card),
    card_list: CARD_LIST_URL,
  };
}
