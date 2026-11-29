// Builds data/product-extra.json.gz: what is inside each sealed product, read from the
// contents list TCGplayer publishes for it (TCGCSV mirror). Only the bullet list of contents is
// kept, as short facts (counts, booster expansions, promo cards, accessories); the marketing text
// around it is dropped. The V2 server links these facts to catalogue sets and promo cards.
//   node scripts/build-product-extra.mjs [--cache=DIR] [--out=FILE]
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { parseContents } from './product-contents.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, fallback) => (process.argv.find((a) => a.startsWith('--' + name + '=')) || '').split('=')[1] || fallback;
const cache = resolve(arg('cache', join(tmpdir(), 'rarityfolio-tcgcsv')));
const out = resolve(arg('out', join(root, 'data', 'product-extra.json.gz')));
mkdirSync(cache, { recursive: true });

const gz = (f) => JSON.parse(gunzipSync(readFileSync(join(root, 'data', f))));
const products = [
  ...gz('catalog-products.json.gz').products,
  ...gz('products.json.gz').products,
  ...JSON.parse(readFileSync(join(root, 'data', 'origin-products.json'))).products,
];
const byMarket = new Map(products.filter((p) => p.details?.market_id).map((p) => [p.details.market_id, p]));
const groups = [...new Set(products.map((p) => p.details?.market_group).filter(Boolean))];

async function group(id) {
  const file = join(cache, 'g' + id + '.json');
  if (!existsSync(file)) {
    const res = await fetch('https://tcgcsv.com/tcgplayer/3/' + id + '/products', { headers: { 'User-Agent': 'rarityfolio-catalog-build' }, signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error('TCGCSV group ' + id + ': ' + res.status);
    writeFileSync(file, await res.text());
    await new Promise((r) => setTimeout(r, 150));
  }
  return JSON.parse(readFileSync(file, 'utf8')).results || [];
}

const result = {};
let parsed = 0;
for (const g of groups) {
  for (const p of await group(g)) {
    const own = byMarket.get(p.productId);
    if (!own) continue;
    const text = (p.extendedData || []).find((x) => x.name === 'CardText' || x.name === 'Description')?.value;
    const contents = parseContents(text);
    const released = /^\d{4}-\d{2}-\d{2}/.test(p.presaleInfo?.releasedOn || '') ? p.presaleInfo.releasedOn.slice(0, 10) : null;
    if (!contents.length && !released) continue;
    if (contents.length) parsed++;
    result[own.id] = { contents, released, source: p.url || own.source, modified: String(p.modifiedOn || '').slice(0, 10) || null };
  }
}
const payload = {
  version: new Date().toISOString().slice(0, 10) + '-' + parsed,
  source: 'TCGplayer product data via TCGCSV (https://tcgcsv.com/tcgplayer/3/{group}/products); contents list facts only',
  built: new Date().toISOString(),
  stats: {
    products: products.length,
    withContents: parsed,
    packs: Object.values(result).filter((r) => r.contents.some((c) => c.kind === 'packs')).length,
    promos: Object.values(result).filter((r) => r.contents.some((c) => c.kind === 'promo')).length,
  },
  products: result,
};
writeFileSync(out, gzipSync(JSON.stringify(payload)));
console.log(JSON.stringify(payload.stats), '→', out);
