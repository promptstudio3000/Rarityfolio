// https://tcgcsv.com/docs — one fetch per category/group and daily source build.
import { env } from '../server/env.mjs';
import { readFileSync, writeFileSync, existsSync, renameSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
const dir = fileURLToPath(new URL('../data/', import.meta.url)),
  out = join(dir, 'tcgcsv.json.gz');
const read = (p) => JSON.parse(gunzipSync(readFileSync(p)));
const mapping = read(join(dir, 'market-ids.json.gz'));
// Printings with an edition (1st Edition, Unlimited, stamps) name their TCGplayer subtype exactly.
const exactPath = join(dir, 'market-ids-exact.json.gz');
const exact = existsSync(exactPath) ? read(exactPath) : {};
// A changed mapping needs every group again, even within the same daily snapshot.
const mappingVersion = createHash('sha256').update(JSON.stringify([mapping, exact])).digest('hex').slice(0, 16);
const previous = existsSync(out) ? read(out) : { observations: [], products: [], completed: [] };
const headers = { 'User-Agent': 'Rarityfolio/1.0', Accept: 'application/json,text/plain' };
async function get(url, attempts = 2) {
  for (let i = 0; i < attempts; i++) {
    try {
      const r = await fetch(url, { headers, signal: AbortSignal.timeout(12000) });
      if (!r.ok) throw Error('HTTP ' + r.status);
      return await r.text();
    } catch (error) {
      if (i === attempts - 1) throw error;
      await delay(700);
    }
  }
}
const observed = new Date((await get('https://tcgcsv.com/last-updated.txt')).trim()).toISOString();
const catalogue = read(join(dir, 'products.json.gz'));
const productFiles = [catalogue];
if (existsSync(join(dir, 'origin-products.json')))
  productFiles.push(JSON.parse(readFileSync(join(dir, 'origin-products.json'), 'utf8')));
if (existsSync(join(dir, 'catalog-products.json.gz')))
  productFiles.push(read(join(dir, 'catalog-products.json.gz')));
const productVersion = productFiles.map((f) => f.version).join('@');
const sealedByGroup = new Map();
for (const { details } of productFiles.flatMap((f) => f.products)) {
  if (!details.market_id || !details.market_group) continue;
  const group = String(details.market_group);
  if (!sealedByGroup.has(group)) sealedByGroup.set(group, new Set());
  sealedByGroup.get(group).add(details.market_id);
}
const completed = new Set(previous.version === observed ? previous.completed : []);
if (previous.mapping_version !== mappingVersion) completed.clear();
if (previous.product_version !== productVersion) {
  for (const group of sealedByGroup.keys()) completed.delete(group);
}
const cache = env('PRICE_CACHE');
const local = cache ? join(cache, observed.slice(0, 10)) : null;
if (local) mkdirSync(local, { recursive: true });
const observationKey = (p) => [p.printing_id || p.card_id, p.variant, p.observed, p.source].join('|');
const observations = new Map(previous.observations.map((p) => [observationKey(p), p]));
const products = new Map(
  previous.products.map((p) => [[p.market_id, p.observed, p.source].join('|'), p]),
);
const failures = [];
for (const [group, rows] of Object.entries({
  ...Object.fromEntries([...sealedByGroup.keys(), ...Object.keys(exact)].map((group) => [group, []])),
  ...mapping,
})) {
  if (completed.has(group)) continue;
  const source = 'https://tcgcsv.com/tcgplayer/3/' + group + '/prices',
    file = local && join(local, group + '.json');
  try {
    const data = JSON.parse(
      file && existsSync(file) ? readFileSync(file, 'utf8') : await get(source),
    );
    if (!data.success || !Array.isArray(data.results)) throw Error('Unusable upstream data');
    if (file && !existsSync(file)) writeFileSync(file, JSON.stringify(data));
    const quotes = new Map(
      data.results.map((p) => [[p.productId, p.subTypeName].join(':'), p.marketPrice]),
    );
    for (const [card_id, variant, item] of rows) {
      const kind = { Normal: 'Normal', Holo: 'Holofoil', Reverse: 'Reverse Holofoil' }[variant];
      const amount = quotes.get(item + ':' + kind);
      if (!(amount > 0 && Number.isFinite(amount))) continue;
      const p = {
        card_id,
        variant,
        amount,
        currency: 'USD',
        observed,
        source,
        seller: 'https://www.tcgplayer.com/product/' + item,
      };
      observations.set(observationKey(p), p);
    }
    for (const [printing_id, item, subtype] of exact[group] || []) {
      const amount = quotes.get(item + ':' + subtype);
      if (!(amount > 0 && Number.isFinite(amount))) continue;
      const card_id = printing_id.split(':')[0];
      const p = {
        card_id,
        printing_id,
        variant: printing_id.split(':')[1],
        amount,
        currency: 'USD',
        observed,
        source,
        seller: 'https://www.tcgplayer.com/product/' + item,
      };
      observations.set(observationKey(p), p);
    }
    for (const id of sealedByGroup.get(group) || []) {
      const amount = quotes.get(id + ':Normal');
      if (!(amount > 0 && Number.isFinite(amount))) continue;
      products.set([id, observed, source].join('|'), {
        market_id: id,
        amount,
        currency: 'USD',
        observed,
        source,
        seller: 'https://www.tcgplayer.com/product/' + id,
      });
    }
    completed.add(group);
  } catch (err) {
    failures.push(group);
    console.error('Group', group, err.message);
  }
  await delay(150);
}
if (completed.size) {
  const result = {
    version: observed,
    product_version: productVersion,
    mapping_version: mappingVersion,
    completed: [...completed],
    observations: [...observations.values()],
    products: [...products.values()],
  };
  const temporary = out + '.' + process.pid + '.partial';
  writeFileSync(temporary, gzipSync(JSON.stringify(result)));
  renameSync(temporary, out);
  console.log(
    completed.size +
      ' groups, ' +
      result.observations.length +
      ' printing observations, ' +
      result.products.length +
      ' sealed observations; failed ' +
      failures.join(','),
  );
}
if (failures.length) process.exitCode = 1;
