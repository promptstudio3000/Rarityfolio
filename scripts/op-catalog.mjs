#!/usr/bin/env node
// One Piece Card Game catalogue for the main tables (design/SBIRKY-VRSTVY.md, kap. 12); loaded by
// server/op-catalogue.mjs, which also refreshes it daily from the same files. The logic is in
// server/op-build.mjs. Sources (free, public, no key):
//   https://downloads.s3.cardmarket.com/productCatalog/productList/products_singles_18.json
//   https://downloads.s3.cardmarket.com/productCatalog/productList/products_nonsingles_18.json
//   https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_18.json
// Output:
//   data/op-catalog.json.gz  { version, created, source, sets, cards }
//     sets:  [prefix, name, released]                    prefix = the code before "-" ("OP01")
//     cards: [code, name, [[idProduct, label, lang]…]]   one card per printed code, one printing per product
//   data/op-prices.json.gz   { version, created, source, prices: [[idProduct, metric, amount]] }
//
// Usage: node scripts/op-catalog.mjs [--dir downloads/] [--out data/]
//   --dir holds the three files above (~5 MB); without it they are downloaded into a temp folder first.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { buildOpCatalogue, compactOpGuide, SINGLES_URL, NONSINGLES_URL, GUIDE_URL } from '../server/op-build.mjs';

const arg = (name, dflt) => {
  const i = process.argv.indexOf('--' + name);
  return i > 0 ? process.argv[i + 1] : dflt;
};
const UA = { 'User-Agent': 'Rarityfolio/1.0 (catalogue build)', Accept: 'application/json' };

async function main() {
  let dir = arg('dir');
  if (!dir) {
    dir = mkdtempSync(join(tmpdir(), 'op-'));
    console.error('downloading into', dir);
    for (const url of [SINGLES_URL, NONSINGLES_URL, GUIDE_URL]) {
      const r = await fetch(url, { headers: UA });
      if (!r.ok) throw Error(url + ' → ' + r.status);
      writeFileSync(join(dir, basename(url)), Buffer.from(await r.arrayBuffer()));
    }
  }
  const read = (url) => JSON.parse(readFileSync(join(dir, basename(url)), 'utf8'));
  const singles = read(SINGLES_URL);
  const { sets, cards, stats } = buildOpCatalogue(singles.products || [], read(NONSINGLES_URL).products || []);
  const wanted = new Set(cards.flatMap((c) => c[2].map((p) => p[0])));
  const prices = compactOpGuide(read(GUIDE_URL), wanted);
  stats.priced = prices.prices.length;
  const created = new Date().toISOString();
  const catalog = {
    version: 'op-' + created.slice(0, 10) + '-' + stats.products,
    created,
    source: 'Cardmarket product lists ' + (singles.createdAt || ''),
    sets,
    cards,
  };
  const out = arg('out', 'data');
  const a = gzipSync(JSON.stringify(catalog), { level: 9 }),
    b = gzipSync(JSON.stringify(prices), { level: 9 });
  writeFileSync(join(out, 'op-catalog.json.gz'), a);
  writeFileSync(join(out, 'op-prices.json.gz'), b);
  console.log(JSON.stringify({ ...stats, sets: sets.length, cards: cards.length, catalogBytes: a.length, pricesBytes: b.length }));
}
if (import.meta.url === 'file://' + process.argv[1]) main().catch((e) => {
  console.error(e);
  process.exit(1);
});
