// Cardmarket reference prices (EUR) from the public daily price guide for Pokémon (game 6).
// Which Cardmarket product a catalogue card is comes from data/cardmarket-ids.json.gz
// (scripts/match-cardmarket.mjs): TCGdex IDs, unique name matches inside the right expansion and
// AI-assisted matches whose answer had to be one of the listed products. The amount always comes
// from the price guide, never from a model.
//   data/cardmarket-ids.json.gz       { version, cards: { card_id: [idProduct, via] },
//                                       candidates: { card_id: { c: [idProduct…], best, why } } }
//   data/cardmarket-products.json.gz  { products: [[idProduct, name, idExpansion]] } (all singles)
//   data/cardmarket.json.gz           { version, created, source, prices: [[idProduct, metric, amount, metric, amount]] }
// The second pair of a price row is Cardmarket's "-holo" columns, i.e. the reverse holo.
// A card without a sure product shows its candidates, the likeliest one and their price range in
// the detail; a member can confirm the right product (cardmarket_picks, for everyone), and only
// then does its price count like the others.
import { env } from './env.mjs';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { db, all, one, run, transaction, root, str, fail } from './db.mjs';
import { readData } from './importer.mjs';

import { GUIDE_URL, PRICE_METHOD, productUrl, compactGuide } from './cardmarket-guide.mjs';
export * from './cardmarket-guide.mjs';
const dataDir = () => env('DATA') || join(root, 'data');
const GUIDE_ROWS = "source LIKE 'https://downloads.s3.cardmarket.com/%'";

let tables = false;
function ensure() {
  if (tables) return;
  db.exec(`CREATE TABLE IF NOT EXISTS cardmarket_guide(product_id INTEGER PRIMARY KEY, metric TEXT, amount REAL,
      rmetric TEXT, ramount REAL, observed TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS cardmarket_picks(card_id TEXT PRIMARY KEY REFERENCES cards(id), product_id INTEGER NOT NULL,
      user_id INTEGER REFERENCES users(id), picked TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);`);
  tables = true;
}

const cache = new Map();
function cached(name) {
  const path = join(dataDir(), name);
  if (!existsSync(path)) return null;
  if (cache.get(name)?.path !== path) cache.set(name, { path, data: readData(path) });
  return cache.get(name).data;
}
export const loadMapping = () => cached('cardmarket-ids.json.gz');
let names = null;
/** idProduct → [name, idExpansion], and "expansion|name without brackets" → [idProduct…]. */
function productIndex() {
  const data = cached('cardmarket-products.json.gz');
  if (!data) return null;
  if (names?.data !== data) {
    const byId = new Map(),
      stems = new Map();
    for (const [id, name, expansion] of data.products) {
      byId.set(id, [name, expansion]);
      const key = expansion + '|' + name.replace(/\s*\[[^\]]*\]/g, '').trim();
      stems.set(key, [...(stems.get(key) || []), id]);
    }
    names = { data, byId, stems };
  }
  return names;
}
export const mappedProducts = (mapping) => [...new Set(Object.values(mapping?.cards || {}).map(([id]) => id))];

/** The matcher's products with members' confirmed choices on top: { card_id: [idProduct, via] }. */
export function effectiveCards(mapping) {
  ensure();
  const cards = { ...(mapping?.cards || {}) };
  for (const p of all('SELECT card_id,product_id FROM cardmarket_picks')) cards[p.card_id] = [p.product_id, 'user'];
  return cards;
}

// A plain printing has no edition (or the catalogue's "standard"/"regular").
const plain = (row) => !row.edition || /^(standard|regular)$/i.test(row.edition);
/** The catalogue printing a Cardmarket column describes, or null when it is not unambiguous. */
export function printingFor(cardId, part) {
  const every = all('SELECT id,variant,edition FROM printings WHERE card_id=?', cardId);
  const hits = every
    .filter(plain)
    .filter((r) => (part === 'reverse' ? r.variant === 'Reverse' : r.variant === 'Normal' || r.variant === 'Holo'));
  if (hits.length === 1) return hits[0].id;
  // A card the catalogue knows in one printing only (a Cosmos promo, a 30th Celebration stamp):
  // the regular column of its product can only describe that printing.
  if (part === 'base' && every.length === 1 && !/reverse/i.test(every[0].variant)) return every[0].id;
  return null;
}

/**
 * Price rows per card. A product the matcher linked to several catalogue cards prices none of
 * them; a member's confirmed choice always counts. `only` limits the rows to one card.
 */
export function cardmarketRows(snapshot, cards, only = null) {
  const quotes = new Map((snapshot?.prices || []).map((r) => [r[0], r]));
  const owners = new Map();
  for (const [id, via] of Object.values(cards || {})) if (via !== 'user') owners.set(id, (owners.get(id) || 0) + 1);
  const rows = [];
  for (const [card_id, [id, via]] of Object.entries(cards || {})) {
    if (only && card_id !== only) continue;
    const q = quotes.get(id);
    if (!q || (via !== 'user' && owners.get(id) !== 1)) continue;
    if (q[2] > 0) rows.push({ card_id, product: id, part: 'base', metric: q[1], amount: q[2], via });
    if (q[4] > 0) rows.push({ card_id, product: id, part: 'reverse', metric: q[3], amount: q[4], via });
  }
  return rows;
}

// The fragment names the formula ("week", pick() in cardmarket-guide.mjs) or the single column used,
// and who linked the product (the AI matcher or a member), so the
// detail can say so (server/market-data.mjs reads it back).
export const sourceFor = (metric, via) =>
  GUIDE_URL + '#' + metric + (via === 'ai' ? '&match=ai' : via === 'user' ? '&match=user' : '');
const LATEST = `SELECT amount,source FROM prices WHERE printing_id=? AND currency='EUR' AND ${GUIDE_ROWS} ORDER BY observed DESC,id DESC LIMIT 1`;

/**
 * Writes the snapshot into prices for the matched (and member-confirmed) cards. onlyChanged skips
 * a printing whose latest Cardmarket amount is unchanged.
 */
export function saveCardmarket(snapshot, mapping, { onlyChanged = false, only = null } = {}) {
  let saved = 0;
  for (const r of cardmarketRows(snapshot, effectiveCards(mapping), only)) {
    const printing = printingFor(r.card_id, r.part);
    if (!printing) continue;
    const last = onlyChanged && one(LATEST, printing);
    if (last?.amount === r.amount && last.source === sourceFor(r.metric, r.via)) continue;
    run(
      'INSERT INTO prices(printing_id,amount,currency,observed,source,seller) VALUES(?,?,?,?,?,?) ON CONFLICT DO UPDATE SET amount=excluded.amount,seller=excluded.seller',
      printing,
      r.amount,
      'EUR',
      snapshot.created,
      sourceFor(r.metric, r.via),
      productUrl(r.product),
    );
    saved++;
  }
  return saved;
}

/** Keeps the latest guide row of every product, for candidates and members' choices. */
export function storeGuide(snapshot) {
  ensure();
  const save = db.prepare(
    `INSERT INTO cardmarket_guide VALUES(?,?,?,?,?,?) ON CONFLICT(product_id) DO UPDATE SET metric=excluded.metric,
     amount=excluded.amount,rmetric=excluded.rmetric,ramount=excluded.ramount,observed=excluded.observed
     WHERE excluded.observed>=cardmarket_guide.observed`,
  );
  for (const [id, metric, amount, rmetric, ramount] of snapshot.prices || [])
    save.run(id, metric, amount, rmetric, ramount, snapshot.created);
}

/** Daily refresh in production: one download of the guide (about 16 MB) per new Cardmarket build. */
export async function refreshCardmarket({ fetchImpl = fetch } = {}) {
  const mapping = loadMapping();
  if (!mapping) return { skipped: 'no-mapping' };
  const modified = one(`SELECT value FROM meta WHERE key='cardmarket-modified-${PRICE_METHOD}'`)?.value;
  const res = await fetchImpl(GUIDE_URL, {
    headers: {
      'User-Agent': 'Rarityfolio/1.0',
      Accept: 'application/json',
      ...(modified ? { 'If-Modified-Since': modified } : {}),
    },
    signal: AbortSignal.timeout(90000),
  });
  if (res.status === 304) return { skipped: 'not-modified' };
  if (!res.ok) throw Error('Cardmarket HTTP ' + res.status);
  const snapshot = compactGuide(await res.json());
  const lastModified = res.headers.get('last-modified');
  // If-Modified-Since only after the prices are saved (audit M06): a failed save is fetched again.
  const mark = () =>
    lastModified && run(`INSERT INTO meta VALUES('cardmarket-modified-${PRICE_METHOD}',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, lastModified);
  if (one(`SELECT value FROM meta WHERE key='cardmarket-live-${PRICE_METHOD}'`)?.value === snapshot.created) return mark(), { skipped: 'current' };
  const saved = transaction(() => {
    storeGuide(snapshot);
    const n = saveCardmarket(snapshot, mapping, { onlyChanged: true });
    // Superseded rows go after 45 days unless a Radar watch uses them as its baseline.
    run(
      `DELETE FROM prices WHERE printing_id IS NOT NULL AND ${GUIDE_ROWS} AND observed<?
       AND id NOT IN (SELECT base_price FROM watches WHERE base_price IS NOT NULL)
       AND id NOT IN (SELECT max(id) FROM prices WHERE printing_id IS NOT NULL AND ${GUIDE_ROWS} GROUP BY printing_id)`,
      new Date(Date.now() - 45 * 86400000).toISOString(),
    );
    run(
      `INSERT INTO meta VALUES('cardmarket-live-${PRICE_METHOD}',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`,
      snapshot.created,
    );
    return n;
  });
  mark();
  return { observed: snapshot.created, saved };
}

/**
 * The card's Cardmarket product for its detail: the current one (member's choice or matcher), the
 * candidates with the likeliest first, same-name products of that expansion to switch to, their
 * guide prices and range, and a search link for finding the right product on Cardmarket.
 */
export function cardmarketInfo(cardId, user = null) {
  const mapping = loadMapping(),
    index = productIndex();
  if (!mapping || !index) return null;
  ensure();
  const card = one('SELECT id,name FROM cards WHERE id=?', cardId);
  if (!card) return null;
  const pick = one('SELECT product_id,user_id,picked FROM cardmarket_picks WHERE card_id=?', cardId);
  const auto = mapping.cards?.[cardId] || null;
  const cand = mapping.candidates?.[cardId] || null;
  const current = pick ? [pick.product_id, 'user'] : auto;
  const ids = [];
  const add = (id) => id && !ids.includes(id) && index.byId.has(id) && ids.push(id);
  add(current?.[0]);
  add(cand?.best);
  for (const id of cand?.c || []) add(id);
  if (pick) add(auto?.[0]);
  for (const id of [...ids]) {
    const [name, expansion] = index.byId.get(id);
    for (const other of index.stems.get(expansion + '|' + name.replace(/\s*\[[^\]]*\]/g, '').trim()) || []) add(other);
  }
  if (!ids.length) return null;
  const quote = db.prepare('SELECT metric,amount,rmetric,ramount,observed FROM cardmarket_guide WHERE product_id=?');
  const options = ids.slice(0, 10).map((id) => {
    const q = quote.get(id);
    return {
      product: id,
      name: index.byId.get(id)[0],
      url: productUrl(id),
      metric: q?.metric || null,
      amount: q?.amount ?? null,
      reverse: q?.ramount ?? null,
      observed: q?.observed || null,
      current: id === current?.[0],
      likely: !current && id === cand?.best,
    };
  });
  const amounts = options.map((o) => o.amount).filter((a) => a > 0);
  return {
    status: pick ? 'picked' : auto ? 'matched' : 'guess',
    via: current?.[1] || null,
    why: cand?.why || null,
    currency: 'EUR',
    range: amounts.length ? [Math.min(...amounts), Math.max(...amounts)] : null,
    options,
    search: 'https://www.cardmarket.com/en/Pokemon/Products/Search?searchString=' + encodeURIComponent(card.name),
    can_pick: !!user?.password,
    picked_by_you: !!(pick && user && pick.user_id === user.id),
  };
}

/** A member confirms the card's Cardmarket product (one of the listed options) or clears the choice. */
export function pickCardmarket(user, body) {
  if (!user?.password) fail('member_required', 403);
  const cardId = str(body.card, 200);
  const info = cardmarketInfo(cardId, user);
  if (!info) fail('card_not_found', 404);
  const product = body.product == null || body.product === '' ? null : Number(body.product);
  if (product !== null && !info.options.some((o) => o.product === product)) fail('invalid_product');
  transaction(() => {
    if (product === null) run('DELETE FROM cardmarket_picks WHERE card_id=?', cardId);
    else
      run(
        `INSERT INTO cardmarket_picks(card_id,product_id,user_id) VALUES(?,?,?)
         ON CONFLICT(card_id) DO UPDATE SET product_id=excluded.product_id,user_id=excluded.user_id,picked=CURRENT_TIMESTAMP`,
        cardId,
        product,
        user.id,
      );
    // The card's guide prices follow the new product (Radar baselines stay).
    run(
      `DELETE FROM prices WHERE printing_id IN (SELECT id FROM printings WHERE card_id=?) AND ${GUIDE_ROWS}
       AND id NOT IN (SELECT base_price FROM watches WHERE base_price IS NOT NULL)`,
      cardId,
    );
    const entry = effectiveCards(loadMapping())[cardId];
    const g = entry && one('SELECT * FROM cardmarket_guide WHERE product_id=?', entry[0]);
    if (g)
      saveCardmarket(
        { created: g.observed, prices: [[g.product_id, g.metric, g.amount, g.rmetric, g.ramount]] },
        loadMapping(),
        { only: cardId },
      );
  });
  return cardmarketInfo(cardId, user);
}
