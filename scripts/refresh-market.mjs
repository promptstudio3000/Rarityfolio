import { fetchMarket } from '../server/provider.mjs';
// Refresh the packaged sample of per-print market observations. Node 24, no dependencies.
import { existsSync, readFileSync, writeFileSync, renameSync } from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
const path = fileURLToPath(new URL('../data/market.json.gz', import.meta.url));
const previous = existsSync(path)
  ? JSON.parse(gunzipSync(readFileSync(path)))
  : { observations: [] };
const byKey = new Map(
  previous.observations.map((p) => [
    JSON.stringify([p.card_id, p.variant, p.currency, p.source, p.observed]),
    p,
  ]),
);
const defaults = [
  'sv03.5-199',
  'sv03.5-198',
  'sv03.5-200',
  'sv03.5-201',
  'sv03.5-202',
  'sv03.5-203',
  'sv03.5-166',
  'sv03.5-168',
  'sv03.5-170',
  'sv02-269',
  'sv02-203',
  'swsh5-135',
  'swsh7-215',
  'swsh12.5-160',
  'me01-001',
  'me02-130',
  'me02.5-001',
];
const ids = process.argv.length > 2 ? process.argv.slice(2) : defaults;
let scanned = 0,
  received = 0,
  failed = 0;
for (const id of new Set(ids)) {
  try {
    for (const p of await fetchMarket(id)) {
      byKey.set(JSON.stringify([id, p.variant, p.currency, p.source, p.observed]), p);
      received++;
    }
    scanned++;
  } catch (err) {
    failed++;
    console.error(id, err.message);
  }
}
if (received) {
  const bundle = { version: new Date().toISOString(), observations: [...byKey.values()] };
  const temporary = path + '.' + process.pid + '.partial';
  writeFileSync(temporary, gzipSync(JSON.stringify(bundle)));
  renameSync(temporary, path);
}
console.log(JSON.stringify({ scanned, received, failed, total: byKey.size }));
if (!scanned) process.exitCode = 1;
