import { env } from './env.mjs';
import { applyOffers } from './market-data.mjs';
import { db } from './db.mjs';
import { join } from 'node:path';
import { existsSync } from 'node:fs';
import { root, one, all, run, transaction, url, str, fail } from './db.mjs';
import { readData, importRows, upsertSet, resolveReview } from './importer.mjs';
import { applyCollectorCatalogue } from './collector-catalog.mjs';
import { loadMapping, saveCardmarket, storeGuide } from './cardmarket.mjs';
import { loadJpCatalogue, mergeJpHoldings, JP_LOADER } from './jp-catalogue.mjs';
import { loadMtgCatalogue, saveMtgPrices, mtgEnabled, MTG_LOADER } from './mtg-catalogue.mjs';
import { sealedVersion, withSealedImages } from './sealed-images.mjs';
import { loadYgoCatalogue, saveYgoPrices, ygoEnabled, ygoLoaderVersion } from './ygo-catalogue.mjs';
import { loadOpCatalogue, saveOpPrices, opEnabled, opLoaderVersion } from './op-catalogue.mjs';
export function priceRow(p) {
  const target = p.printing_id || p.product_id;
  if (
    !target ||
    !!p.printing_id === !!p.product_id ||
    !Number.isFinite(p.amount) ||
    p.amount < 0 ||
    !/^[A-Z]{3}$/.test(p.currency) ||
    !/^\d{4}-\d{2}-\d{2}/.test(p.observed) ||
    !Number.isFinite(Date.parse(p.observed))
  )
    fail('invalid_price');
  const field = p.printing_id ? 'printing_id' : 'product_id';
  const args = [target, p.amount, p.currency, p.observed, url(str(p.source, 2048)), url(p.seller)];
  run(
    'INSERT INTO prices(' +
      field +
      ',amount,currency,observed,source,seller) VALUES(?,?,?,?,?,?) ON CONFLICT DO UPDATE SET amount=excluded.amount,seller=excluded.seller',
    ...args,
  );
}
export function saveMarketObservations(observations) {
  let matched = 0;
  // Cardmarket comes from its own daily price guide (server/cardmarket.mjs), with checked products.
  const guide = !!loadMapping();
  for (const p of observations) {
    if (guide && p.market === 'Cardmarket trend') continue;
    // TCGplayer: the week's average from the daily TCGCSV refresh stays the current price; one day's
    // quote must not replace it.
    const daily = (id) => p.market === 'TCGplayer market' && one("SELECT 1 FROM prices WHERE printing_id=? AND source LIKE 'https://tcgcsv.com/%#avg7%' LIMIT 1", id);
    if (p.printing_id) {
      // Exact mapping (data/market-ids-exact.json.gz): the printing must still belong to the card.
      if (!one('SELECT id FROM printings WHERE id=? AND card_id=?', p.printing_id, p.card_id)) continue;
      if (!daily(p.printing_id)) priceRow({ ...p, product_id: undefined });
      matched++;
      continue;
    }
    const candidates = all(
      'SELECT id,edition FROM printings WHERE card_id=? AND variant=?',
      p.card_id,
      p.variant,
    );
    const plain = candidates.filter(
      (row) => !row.edition || /^(standard|regular)$/i.test(row.edition),
    );
    if (plain.length !== 1) continue;
    if (!daily(plain[0].id)) priceRow({ ...p, printing_id: plain[0].id });
    matched++;
  }
  return matched;
}
export function seed() {
  const dataDirectory = env('DATA') || root + 'data';
  const productPath = join(dataDirectory, 'origin-products.json');
  const originProducts = existsSync(productPath) ? readData(productPath) : null;
  // Sealed products from the TCGCSV snapshot; curated records above win for the same product.
  const sealedPath = join(dataDirectory, 'catalog-products.json.gz');
  const sealedProducts = existsSync(sealedPath) ? readData(sealedPath) : null;
  const extraPath = join(dataDirectory, 'collector.json.gz');
  const supplement = existsSync(extraPath) ? readData(extraPath) : null;
  const fixes = new Map((supplement?.corrections || []).map((fix) => [fix.id, fix]));
  function basePrinting(p) {
    const fix = fixes.get(p.id);
    if (fix && p.variant === fix.previous_variant && p.edition === fix.previous_edition) {
      const saved = one('SELECT variant,edition FROM printings WHERE id=?', p.id);
      if (saved?.variant === fix.variant && saved.edition === fix.edition)
        return {
          ...p,
          kind: 'printing',
          variant: fix.variant,
          edition: fix.edition,
          source: fix.source,
        };
    }
    return { ...p, kind: 'printing' };
  }
  for (const [name, handler] of [
    [
      'catalog',
      (d) => {
        transaction(() => d.sets.forEach(upsertSet));
        importRows(d.source || 'Rarityfolio catalogue', [
          ...d.cards.map((c) => ({ ...c, kind: 'card' })),
          ...d.printings.map(basePrinting),
          ...(d.reviews || []).map((r) => ({ ...r, kind: 'review' })),
        ]);
        transaction(() => {
          for (const printing of d.printings) {
            // reviewedStamp: the review this printing replaces; resolves: further reviews it settles.
            for (const stamp of [printing.reviewedStamp, ...(printing.resolves || [])]) {
              if (!stamp) continue;
              const old = one(
                "SELECT id,raw FROM reviews WHERE source=? AND source_key=? AND state='open'",
                d.source,
                stamp.key,
              );
              if (!old) continue;
              const raw = JSON.parse(old.raw);
              if (
                raw.card_id === printing.card_id &&
                // A review raised against another record (an "unknown" card) names that record's source.
                raw.source === (stamp.source || printing.source) &&
                JSON.stringify(raw.original) === JSON.stringify(stamp.original)
              ) {
                resolveReview(old.id, printing.id);
              }
            }
          }
          for (const p of d.prices || []) priceRow(p);
        });
      },
    ],
    ['collector', applyCollectorCatalogue],
    [
      'card-images',
      (data) => {
        run('DELETE FROM card_fronts');
        for (const card of data.cards) {
          const result = run(
            'INSERT INTO card_fronts SELECT id,? FROM cards WHERE id=? AND set_id=? AND number=? AND name=?',
            url(card.asset, true),
            card.id,
            card.set_id,
            card.number,
            card.name,
          );
          if (result.changes !== 1) throw Error('Card image identity mismatch: ' + card.id);
        }
      },
    ],
    ['retail', (d) => applyOffers(db, d.observations)],
    [
      'market',
      (d) =>
        transaction(() => {
          saveMarketObservations(d.observations);
        }),
    ],
    [
      'products',
      (d) =>
        transaction(() => {
          const curated = new Set(
            [...d.products, ...(originProducts?.products || [])].map((p) => p.id),
          );
          for (const p of [
            ...d.products,
            ...(originProducts?.products || []),
            ...(sealedProducts?.products || []).filter((p) => !curated.has(p.id)),
          ].map((p) => withSealedImages(p)))
            run(
              'INSERT INTO products VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,kind=excluded.kind,set_id=excluded.set_id,image=excluded.image,released=excluded.released,source=excluded.source,details=excluded.details',
              p.id,
              p.name,
              p.kind,
              p.set_id || '',
              url(p.image, true),
              p.released || '',
              url(str(p.source, 2048)),
              JSON.stringify(p.details || {}),
            );
          for (const p of d.prices || []) priceRow(p);
        }),
    ],
    [
      'tcgcsv',
      (d) => {
        saveMarketObservations(d.observations);
        const lookup = new Map(
          all('SELECT id,details FROM products').map((p) => [
            JSON.parse(p.details).market_id,
            p.id,
          ]),
        );
        for (const p of d.products || []) {
          const id = lookup.get(p.market_id);
          if (id) priceRow({ ...p, product_id: id });
        }
      },
    ],
    // Cardmarket price guide snapshot (server/cardmarket.mjs); the server refreshes it daily.
    [
      'cardmarket',
      (d) => {
        storeGuide(d);
        const mapping = loadMapping();
        if (mapping) saveCardmarket(d, mapping, { onlyChanged: true });
      },
    ],
    // Japanese cards in the main catalogue (server/jp-catalogue.mjs), behind the per-device switch.
    ['jp-catalog', loadJpCatalogue],
    // Magic: The Gathering (server/mtg-catalogue.mjs), only on a server with RARITYFOLIO_GAMES=mtg.
    ...(mtgEnabled()
      ? [
          ['mtg-catalog', loadMtgCatalogue],
          ['mtg-prices', saveMtgPrices],
        ]
      : []),
    // Yu-Gi-Oh! (server/ygo-catalogue.mjs), only on a server with RARITYFOLIO_GAMES=…,ygo.
    ...(ygoEnabled()
      ? [
          ['ygo-catalog', loadYgoCatalogue],
          ['ygo-prices', saveYgoPrices],
        ]
      : []),
    // One Piece (server/op-catalogue.mjs), only on a server with RARITYFOLIO_GAMES=…,op.
    ...(opEnabled()
      ? [
          ['op-catalog', loadOpCatalogue],
          ['op-prices', saveOpPrices],
        ]
      : []),
  ]) {
    const path = join(dataDirectory, name + '.json.gz');
    if (!existsSync(path)) continue;
    const data = name === 'collector' ? supplement : readData(path);
    let version = data.version;
    const versionOf = (key) => one('SELECT value FROM meta WHERE key=?', key)?.value || '';
    if (name === 'tcgcsv') {
      version = JSON.stringify([
        data.version,
        data.completed?.length,
        versionOf('catalog'),
        versionOf('products'),
      ]);
    } else if (name === 'market' || name === 'collector') {
      version += '@' + versionOf('catalog');
    } else if (name === 'cardmarket') {
      version = [version, loadMapping()?.version, versionOf('catalog'), versionOf('collector')].join('@');
    } else if (name === 'products' && (originProducts || sealedProducts)) {
      const pictures = sealedVersion();
      if (pictures) version += '@' + pictures;
      if (originProducts) version += '@' + originProducts.version;
      if (sealedProducts) version += '@' + sealedProducts.version;
    } else if (name === 'jp-catalog') {
      version += '@' + JP_LOADER;
    } else if (name === 'mtg-catalog') {
      version += '@' + MTG_LOADER;
    } else if (name === 'mtg-prices') {
      version += '@' + versionOf('mtg-catalog');
    } else if (name === 'ygo-catalog') {
      version += '@' + ygoLoaderVersion();
    } else if (name === 'ygo-prices') {
      version += '@' + versionOf('ygo-catalog');
    } else if (name === 'op-catalog') {
      version += '@' + opLoaderVersion();
    } else if (name === 'op-prices') {
      version += '@' + versionOf('op-catalog');
    } else if (name === 'card-images') {
      version = [version, versionOf('catalog'), versionOf('collector')].join('@');
    }
    transaction(() => {
      if (one('SELECT value FROM meta WHERE key=?', name)?.value === version) return;
      handler(data);
      run(
        'INSERT INTO meta VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
        name,
        version,
      );
    });
  }
  // The former Japanese tab's collection (jp_holdings) → holdings; only differences, so cheap.
  mergeJpHoldings();
  // Verified release dates from the History timeline win over TCGdex and TCG Collector, so
  // Expansions and History show the same day (scripts/build-history.mjs writes the file).
  const releasePath = join(dataDirectory, 'release-dates.json');
  if (existsSync(releasePath))
    transaction(() => {
      for (const [id, r] of Object.entries(readData(releasePath).sets || {}))
        run('UPDATE sets SET released=? WHERE id=? AND released<>?', r.date, id, r.date);
    });
}
