// Cardmarket reference prices (EUR) from the public daily price guide for Pokémon (game 6).
// Which Cardmarket product a catalogue card is comes from data/cardmarket-ids.json.gz
// (scripts/match-cardmarket.mjs): TCGdex IDs, unique name matches inside the right expansion and
// AI-assisted matches whose answer had to be one of the listed products. The amount always comes
// from the price guide, never from a model.
//   data/cardmarket-ids.json.gz  { version, cards: { card_id: [idProduct, via] } }
//   data/cardmarket.json.gz      { version, created, source, prices: [[idProduct, metric, amount, metric, amount]] }
// The second pair of a price row is Cardmarket's "-holo" columns, i.e. the reverse holo.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { all, one, run, transaction, root } from './db.mjs';
import { readData } from './importer.mjs';

import { GUIDE_URL, productUrl, compactGuide } from './cardmarket-guide.mjs';
export * from './cardmarket-guide.mjs';
const dataDir = () => process.env.POKELANDIA_DATA || join(root, 'data');

let cachedMapping = null;
export function loadMapping() {
  const path = join(dataDir(), 'cardmarket-ids.json.gz');
  if (!existsSync(path)) return null;
  if (cachedMapping?.path !== path) cachedMapping = { path, data: readData(path) };
  return cachedMapping.data;
}
export const mappedProducts = (mapping) => [...new Set(Object.values(mapping?.cards || {}).map(([id]) => id))];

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

/** Price rows per card; a product linked to several catalogue cards prices none of them. */
export function cardmarketRows(snapshot, mapping) {
  const quotes = new Map((snapshot?.prices || []).map((r) => [r[0], r]));
  const owners = new Map();
  for (const [id] of Object.values(mapping?.cards || {})) owners.set(id, (owners.get(id) || 0) + 1);
  const rows = [];
  for (const [card_id, [id, via]] of Object.entries(mapping?.cards || {})) {
    const q = quotes.get(id);
    if (!q || owners.get(id) !== 1) continue;
    if (q[2] > 0) rows.push({ card_id, product: id, part: 'base', metric: q[1], amount: q[2], via });
    if (q[4] > 0) rows.push({ card_id, product: id, part: 'reverse', metric: q[3], amount: q[4], via });
  }
  return rows;
}

// The fragment names the column and whether the product link came from the AI matcher, so the
// detail can say so (server/market-data.mjs reads it back).
export const sourceFor = (metric, via) => GUIDE_URL + '#' + metric + (via === 'ai' ? '&match=ai' : '');
const LATEST =
  "SELECT amount FROM prices WHERE printing_id=? AND currency='EUR' AND source LIKE 'https://downloads.s3.cardmarket.com/%' ORDER BY observed DESC,id DESC LIMIT 1";

/** Writes the snapshot into prices. onlyChanged skips a printing whose latest Cardmarket amount is unchanged. */
export function saveCardmarket(snapshot, mapping, { onlyChanged = false } = {}) {
  let saved = 0;
  for (const r of cardmarketRows(snapshot, mapping)) {
    const printing = printingFor(r.card_id, r.part);
    if (!printing) continue;
    if (onlyChanged && one(LATEST, printing)?.amount === r.amount) continue;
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

/** Daily refresh in production: one download of the guide (about 16 MB) per new Cardmarket build. */
export async function refreshCardmarket({ fetchImpl = fetch } = {}) {
  const mapping = loadMapping();
  if (!mapping) return { skipped: 'no-mapping' };
  const modified = one("SELECT value FROM meta WHERE key='cardmarket-modified'")?.value;
  const res = await fetchImpl(GUIDE_URL, {
    headers: {
      'User-Agent': 'Pokelandia/1.0',
      Accept: 'application/json',
      ...(modified ? { 'If-Modified-Since': modified } : {}),
    },
    signal: AbortSignal.timeout(90000),
  });
  if (res.status === 304) return { skipped: 'not-modified' };
  if (!res.ok) throw Error('Cardmarket HTTP ' + res.status);
  const snapshot = compactGuide(await res.json(), mappedProducts(mapping));
  const lastModified = res.headers.get('last-modified');
  if (lastModified)
    run(
      "INSERT INTO meta VALUES('cardmarket-modified',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      lastModified,
    );
  if (one("SELECT value FROM meta WHERE key='cardmarket-live'")?.value === snapshot.created) return { skipped: 'current' };
  const saved = transaction(() => {
    const n = saveCardmarket(snapshot, mapping, { onlyChanged: true });
    // Superseded rows go after 45 days unless a Radar watch uses them as its baseline.
    run(
      `DELETE FROM prices WHERE printing_id IS NOT NULL AND source LIKE 'https://downloads.s3.cardmarket.com/%' AND observed<?
       AND id NOT IN (SELECT base_price FROM watches WHERE base_price IS NOT NULL)
       AND id NOT IN (SELECT max(id) FROM prices WHERE printing_id IS NOT NULL AND source LIKE 'https://downloads.s3.cardmarket.com/%' GROUP BY printing_id)`,
      new Date(Date.now() - 45 * 86400000).toISOString(),
    );
    run(
      "INSERT INTO meta VALUES('cardmarket-live',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
      snapshot.created,
    );
    return n;
  });
  return { observed: snapshot.created, saved };
}
