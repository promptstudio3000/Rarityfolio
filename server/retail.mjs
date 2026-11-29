import { env } from './env.mjs';
import { db, all, one, root } from './db.mjs';
import { applyOffers } from './market-data.mjs';
import { createOfferFinder } from './discover-offers.mjs';
const discover = createOfferFinder();
import { fetchOffer, matchOffer } from './cardpeak.mjs';
import { readData } from './importer.mjs';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
let catalogue;
const checks = new Map();
const inFlight = new Map();
function retailCatalogue() {
  if (!catalogue) {
    const dir = env('DATA') || root + 'data';
    catalogue = readData(join(dir, 'catalog.json.gz'));
    if (existsSync(join(dir, 'collector.json.gz'))) {
      const extra = readData(join(dir, 'collector.json.gz'));
      const fixes = new Map(extra.corrections.map((p) => [p.id, p]));
      for (const p of catalogue.printings) {
        const fix = fixes.get(p.id);
        if (fix) Object.assign(p, { variant: fix.variant, edition: fix.edition });
      }
      // The catalogue repeats supplemental sets and cards it shares; keep one row per id.
      for (const k of ['sets', 'cards', 'printings']) {
        const ids = new Set(catalogue[k].map((row) => row.id));
        catalogue[k].push(...extra[k].filter((row) => !ids.has(row.id)));
      }
    }
  }
  return catalogue;
}
export function refreshRetail(card, manual = false) {
  if (inFlight.has(card)) return inFlight.get(card);
  const sources = all(
    'SELECT o.source,o.sku,o.printing_id,o.observed FROM seller_offers o JOIN printings p ON o.printing_id=p.id WHERE p.card_id=?',
    card,
  );
  if (
    (!manual &&
      (!sources.length ||
        sources.every((r) => Date.now() - Date.parse(r.observed) < 3600000 * 6))) ||
    inFlight.size >= 3 ||
    Date.now() - (checks.get(card) || 0) < 900000
  )
    return Promise.resolve(0);
  checks.set(card, Date.now());
  const job = (async () => {
    let checked = 0;
    for (const row of sources) {
      try {
        const q = await fetchOffer(row.source);
        if (q?.gone) {
          checked += applyOffers(db, [q]);
          continue;
        }
        if (q && q.sku === row.sku && matchOffer(q, retailCatalogue()) === row.printing_id)
          checked += applyOffers(db, [{ ...q, printing_id: row.printing_id }]);
      } catch {
        /* Keep the previous timestamp if the seller cannot confirm the offer. */
      }
    }
    if (manual) {
      const item = one('SELECT * FROM cards WHERE id=?', card);
      if (item) {
        const set = one('SELECT * FROM sets WHERE id=?', item.set_id),
          prints = all('SELECT * FROM printings WHERE card_id=?', card);
        try {
          const found = await discover(item, set, prints, { maxCopies: 6 });
          checked += applyOffers(db, found.observations);
        } catch {
          /* Previously verified offers stay dated. */
        }
      }
    }
    return checked;
  })().finally(() => inFlight.delete(card));
  inFlight.set(card, job);
  return job;
}
