// SQLite helpers. Pass a node:sqlite DatabaseSync; application state is untouched until explicitly applied.
import { listingUrl } from './cardpeak.mjs';

/**
 * All feed writers share identity and observation-time rules. An older observation never replaces a
 * newer one. For a listing URL (applyOffers) a changed identity retires the quote; a shop's own
 * product page or the ingest API (`reassign`) may move to another printing, currency or condition.
 */
export function offerWriter(db, { reassign = false } = {}) {
  const save =
    db.prepare(`INSERT INTO seller_offers(source,seller,sku,printing_id,amount,currency,condition,observed,available)
    VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(source) DO UPDATE SET amount=excluded.amount,currency=excluded.currency,
    condition=excluded.condition,observed=excluded.observed,available=excluded.available
    WHERE julianday(excluded.observed)>=julianday(seller_offers.observed) AND excluded.printing_id=seller_offers.printing_id AND excluded.sku=seller_offers.sku
    AND excluded.condition=seller_offers.condition AND excluded.currency=seller_offers.currency AND excluded.seller=seller_offers.seller`);
  const retired = db.prepare(
    'UPDATE seller_offers SET available=0,observed=? WHERE source=? AND julianday(observed)<=julianday(?)',
  );
  const moved = db.prepare(
    `UPDATE seller_offers SET seller=?,sku=?,printing_id=?,amount=?,currency=?,condition=?,observed=?,available=?
     WHERE source=? AND julianday(?)>=julianday(observed)`,
  );
  return (r) => {
    const time = Date.parse(r.observed);
    if (!Number.isFinite(time) || !safeLink(r.source)) return 0;
    const observed = new Date(time).toISOString();
    if (r.gone) return retired.run(observed, r.source, observed).changes;
    if (!r.printing_id || !r.seller || !r.sku || !r.condition || !/^[A-Z]{3}$/.test(r.currency) ||
        !Number.isFinite(r.amount) || r.amount <= 0) return 0;
    let changed = save.run(r.source, r.seller, r.sku, r.printing_id, r.amount, r.currency,
      r.condition, observed, Number(!!r.available)).changes;
    if (!changed && reassign)
      changed = moved.run(r.seller, r.sku, r.printing_id, r.amount, r.currency, r.condition, observed,
        Number(!!r.available), r.source, observed).changes;
    if (!changed) retired.run(observed, r.source, observed);
    return changed;
  };
}

export function applyOffers(db, rows) {
  const write = offerWriter(db);
  let saves = 0;
  db.exec('SAVEPOINT seller_batch');
  try {
    for (const r of rows) {
      if (!listingUrl(r.source) || !Number.isFinite(Date.parse(r.observed)))
        throw Error('Invalid listing provenance');
      if (r.gone) {
        saves += write(r);
        continue;
      }
      if (
        !r.printing_id ||
        r.seller !== 'Cardpeak' ||
        typeof r.available !== 'boolean' ||
        !r.condition ||
        !r.sku ||
        r.currency !== 'CZK' ||
        !Number.isFinite(r.amount) ||
        r.amount <= 0
      )
        throw Error('Invalid individual quote');
      saves += write(r);
    }
    db.exec('RELEASE seller_batch');
    return saves;
  } catch (error) {
    db.exec('ROLLBACK TO seller_batch; RELEASE seller_batch');
    throw error;
  }
}

const safeLink = (raw) => {
  try {
    const u = new URL(raw);
    return ['https:', 'http:'].includes(u.protocol) && !u.username && !u.password ? u.href : null;
  } catch {
    return null;
  }
};
function reference(row) {
  const product = safeLink(row.seller),
    feed = safeLink(row.source);
  const marketHost = product && new URL(product).hostname;
  const feedHost = feed && new URL(feed).hostname;
  const tcg = ['www.tcgplayer.com', 'tcgplayer.com'].includes(marketHost);
  const cm = ['www.cardmarket.com', 'cardmarket.com'].includes(marketHost);
  let label = 'reference',
    provider = '',
    check = {};
  if (tcg && ['tcgcsv.com', 'api.tcgdex.net'].includes(feedHost)) {
    // "#avg7": the average of the last 7 days (server/price-history.mjs weekAverage).
    // "&market=" and "&unsure=": what the check against other sources found (server/price-check.mjs).
    const hash = new URLSearchParams(new URL(feed).hash.slice(1));
    label = feedHost === 'tcgcsv.com' && hash.has('avg7') ? 'week' : 'market';
    if (Number(hash.get('market')) > 0) check = { market: Number(hash.get('market')) };
    else if (hash.has('unsure')) check = { unsure: true };
    provider = 'TCGplayer';
  }
  if (cm && feedHost === 'api.tcgdex.net') {
    label = 'trend';
    provider = 'Cardmarket';
  }
  // Cardmarket price guide (server/cardmarket.mjs): "#week" is the average weighted to the
  // last week, "#trend" or a single average the fallback; "&match=ai" marks a
  // product link found by the AI matcher.
  let matched = '';
  if (cm && feedHost === 'downloads.s3.cardmarket.com') {
    const hash = new URLSearchParams(new URL(feed).hash.slice(1));
    label = hash.has('week') ? 'average' : hash.has('trend') ? 'trend' : 'reference';
    provider = 'Cardmarket';
    if (['ai', 'user'].includes(hash.get('match'))) matched = hash.get('match');
  }
  return {
    kind: label,
    provider,
    ...(matched ? { matched } : {}),
    ...check,
    amount: row.amount,
    currency: row.currency,
    observed: row.observed,
    source: feed,
    product_url: product,
  };
}

export function pricesForCards(db, cardIds, now = new Date()) {
  const limit = new Date(+now - 48 * 60 * 60 * 1000).toISOString();
  const ids = [...new Set(cardIds)],
    result = new Map(ids.map((id) => [id, []]));
  for (let start = 0; start < ids.length; start += 300) {
    const part = ids.slice(start, start + 300),
      params = part.map(() => '?').join(',');
    const printRows = db
      .prepare(
        `SELECT id,card_id,variant,edition,lang FROM printings WHERE card_id IN (${params}) ORDER BY card_id,CASE WHEN id GLOB 'op-*' THEN rowid END,variant,edition,id`,
      )
      .all(...part);
    const grouped = new Map();
    for (const row of printRows) {
      const p = {
        id: row.id,
        variant: row.variant,
        edition: row.edition,
        lang: row.lang,
        references: [],
        offers: [],
      };
      grouped.set(row.id, p);
      result.get(row.card_id).push(p);
    }
    const sources = db
      .prepare(
        `SELECT q.* FROM (SELECT v.*,ROW_NUMBER() OVER(PARTITION BY v.printing_id,v.currency,v.source,v.seller ORDER BY julianday(v.observed) DESC,v.id DESC) AS rn
      FROM printings p JOIN prices v ON v.printing_id=p.id WHERE p.card_id IN (${params}) AND v.amount>0) q
      WHERE rn=1 ORDER BY julianday(observed) DESC,id DESC`,
      )
      .all(...part);
    const seen = new Set();
    for (const row of sources) {
      const r = reference(row);
      if (!r.source) continue;
      const key = JSON.stringify([
        row.printing_id,
        // One price per site and feed: the newest, whatever formula an older row used.
        r.provider ? r.provider + '@' + new URL(r.source).hostname : r.kind + r.source,
        r.currency,
        ...(r.provider ? [] : [r.product_url]),
      ]);
      if (!seen.has(key)) grouped.get(row.printing_id).references.push(r);
      seen.add(key);
    }
    // TCGplayer Market leads (as in the collection value); other references follow, newest first.
    // Cardmarket from its own price guide replaces the copy TCGdex carries (that one may be another product).
    for (const p of grouped.values()) {
      const tcgcsv = p.references.some((r) => r.provider === 'TCGplayer' && r.source?.startsWith('https://tcgcsv.com/'));
      if (tcgcsv) p.references = p.references.filter((r) => !(r.provider === 'TCGplayer' && r.source?.startsWith('https://api.tcgdex.net/')));
      const guide = p.references.some((r) => r.source?.startsWith('https://downloads.s3.cardmarket.com/'));
      if (guide) p.references = p.references.filter((r) => !(r.provider === 'Cardmarket' && r.source?.startsWith('https://api.tcgdex.net/')));
      p.references.sort((a, b) => (b.provider === 'TCGplayer') - (a.provider === 'TCGplayer'));
    }
    const offers = db
      .prepare(
        `SELECT o.* FROM seller_offers o JOIN printings p ON p.id=o.printing_id
      WHERE p.card_id IN (${params}) AND o.available=1 AND o.observed BETWEEN ? AND ? ORDER BY o.currency,o.amount,o.source`,
      )
      .all(...part, limit, now.toISOString());
    for (const offer of offers)
      grouped
        .get(offer.printing_id)
        .offers.push({
          kind: 'ask',
          seller: offer.seller,
          sku: offer.sku,
          condition: offer.condition,
          amount: offer.amount,
          currency: offer.currency,
          observed: offer.observed,
          product_url: offer.source,
          source: offer.source,
          ...(offer.continent ? { continent: offer.continent } : {}),
          ...(offer.country ? { country: offer.country } : {}),
        });
  }
  return result;
}
