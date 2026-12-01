// Builds data/price-history.json.gz from the immutable TCGCSV daily price archive
// (https://tcgcsv.com/archive/tcgplayer/prices-YYYY-MM-DD.ppmd.7z, available from 2024-02-08).
// Each archive is downloaded once into the cache folder and extracted with bsdtar (libarchive).
//
//   node scripts/backfill-price-history.mjs [--cache DIR] [--daily 90] [--every 7] [--from 2024-02-08] [--to YYYY-MM-DD]
//
// Sampling: every day for the last --daily days, every --every days before that.
import { env } from '../server/env.mjs';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { cpus } from 'node:os';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
const run = promisify(execFile);

const arg = (name, fallback) => {
  const i = process.argv.indexOf('--' + name);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const dataDir = fileURLToPath(new URL('../data/', import.meta.url));
const cache = arg('cache', env('PRICE_ARCHIVE') || join(dataDir, '..', 'runtime', 'tcgcsv-archive'));
const first = arg('from', '2024-02-08');
const last = arg('to', new Date(Date.now() - 86400000).toISOString().slice(0, 10));
const dailyDays = Number(arg('daily', 90)),
  every = Number(arg('every', 7));
mkdirSync(cache, { recursive: true });

const mapping = JSON.parse(gunzipSync(readFileSync(join(dataDir, 'market-ids.json.gz'))));
// Printings with an edition (1st Edition, Unlimited, stamps) name their TCGplayer subtype exactly.
const exactPath = join(dataDir, 'market-ids-exact.json.gz');
const exact = existsSync(exactPath) ? JSON.parse(gunzipSync(readFileSync(exactPath))) : {};
const VARIANTS = { Normal: 'Normal', Holo: 'Holofoil', Reverse: 'Reverse Holofoil' };
const dayMs = 86400000,
  toDay = (t) => new Date(t).toISOString().slice(0, 10);

const days = [];
const end = Date.parse(last + 'T00:00:00Z'),
  dailyFrom = end - (dailyDays - 1) * dayMs;
for (let t = Date.parse(first + 'T00:00:00Z'); t <= end; t += dayMs) {
  const index = Math.round((t - Date.parse(first + 'T00:00:00Z')) / dayMs);
  if (t >= dailyFrom || index % every === 0) days.push(toDay(t));
}
console.log(days.length + ' sampled days from ' + days[0] + ' to ' + days.at(-1) + ', cache ' + cache);

// One download at a time with a pause (the source rate-limits); extraction uses most CPU cores.
const limit = (n) => {
  let active = 0;
  const queue = [];
  return async (fn) => {
    while (active >= n) await new Promise((resolve) => queue.push(resolve));
    active++;
    try {
      return await fn();
    } finally {
      active--;
      queue.shift()?.();
    }
  };
};
const downloads = limit(1),
  extracts = limit(Math.max(1, cpus().length - 2));

async function download(day) {
  const file = join(cache, 'prices-' + day + '.ppmd.7z');
  if (existsSync(file)) return file;
  const url = 'https://tcgcsv.com/archive/tcgplayer/prices-' + day + '.ppmd.7z';
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'Rarityfolio/1.0' }, signal: AbortSignal.timeout(60000) });
      if (res.status === 404) return null;
      if (res.status === 429) {
        const wait = Number(res.headers.get('retry-after')) || 60;
        console.log('rate limited, waiting ' + wait + ' s');
        await delay(wait * 1000);
        continue;
      }
      if (!res.ok) throw Error('HTTP ' + res.status);
      const body = Buffer.from(await res.arrayBuffer());
      writeFileSync(file + '.part', body);
      renameSync(file + '.part', file);
      await delay(1200);
      return file;
    } catch (error) {
      if (attempt === 7) throw error;
      await delay(3000 * (attempt + 1));
    }
  }
  throw Error('Archive unavailable after retries: ' + day);
}

// Every mapped (card, variant) gets an index; each day stores its prices in cents (0 = no price).
const keys = [],
  slots = new Map();
const slot = (key) => {
  if (!slots.has(key)) {
    slots.set(key, keys.length);
    keys.push(key);
  }
};
for (const rows of Object.values(mapping)) for (const [card, variant] of rows) slot(card + '|' + variant);
for (const rows of Object.values(exact)) for (const [printing] of rows) slot('=|' + printing);
const groupsNeeded = [...new Set([...Object.keys(mapping), ...Object.keys(exact)])];
const perDay = new Array(days.length).fill(null);
let missing = 0,
  done = 0;

async function processDay(d) {
  const day = days[d];
  const archive = await downloads(() => download(day));
  if (!archive) {
    missing++;
    return;
  }
  const tmp = join(cache, 'extract-' + day);
  await extracts(async () => {
    rmSync(tmp, { recursive: true, force: true });
    mkdirSync(tmp);
    try {
      await run('bsdtar', ['-xf', archive, '-C', tmp, day + '/3/*']);
    } catch {
      /* an archive without Pokémon groups simply contributes nothing */
    }
  });
  const base = join(tmp, day, '3');
  const prices = new Int32Array(keys.length);
  const groups = existsSync(base) ? new Set(readdirSync(base)) : new Set();
  for (const group of groupsNeeded) {
    if (!groups.has(group)) continue;
    const rows = mapping[group] || [];
    let data;
    try {
      data = JSON.parse(readFileSync(join(base, group, 'prices'), 'utf8'));
    } catch {
      continue;
    }
    const quotes = new Map((data.results || []).map((p) => [p.productId + ':' + p.subTypeName, p.marketPrice]));
    for (const [card, variant, item] of rows) {
      const amount = quotes.get(item + ':' + VARIANTS[variant]);
      if (amount > 0 && Number.isFinite(amount)) prices[slots.get(card + '|' + variant)] = Math.round(amount * 100);
    }
    for (const [printing, item, subtype] of exact[group] || []) {
      const amount = quotes.get(item + ':' + subtype);
      if (amount > 0 && Number.isFinite(amount)) prices[slots.get('=|' + printing)] = Math.round(amount * 100);
    }
  }
  rmSync(tmp, { recursive: true, force: true });
  perDay[d] = prices;
  if (++done % 50 === 0 || done === days.length) console.log(done + '/' + days.length + ' days processed');
}
await Promise.all(days.map((_, d) => processDay(d)));

const series = new Map(); // key -> [[dayIndex, cents], ...] only when the price changes
for (let d = 0; d < days.length; d++) {
  const prices = perDay[d];
  if (!prices) continue;
  for (let i = 0; i < keys.length; i++) {
    const cents = prices[i];
    if (!cents) continue;
    const points = series.get(keys[i]) || [];
    // Keep a point when the price moves by at least 1 % (cent-level noise is not worth storing).
    if (!points.length || Math.abs(cents - points.at(-1)[1]) >= points.at(-1)[1] * 0.01) points.push([d, cents]);
    series.set(keys[i], points);
  }
}

const rows = [...series].map(([key, points]) => [...key.split('|'), points]);
const out = {
  // The content hash makes a changed mapping (new printings) a new version that the server imports.
  version: 'tcgcsv-archive-' + days[0] + '-' + days.at(-1) + '-' + days.length + '-' + createHash('sha256').update(JSON.stringify(rows)).digest('hex').slice(0, 8),
  source: 'https://tcgcsv.com/archive/tcgplayer/',
  currency: 'USD',
  days,
  series: rows,
};
const target = join(dataDir, 'price-history.json.gz');
const packed = gzipSync(JSON.stringify(out));
writeFileSync(target + '.part', packed);
const manifest = { version: out.version, sha256: createHash('sha256').update(packed).digest('hex') };
writeFileSync(target + '.manifest.part', JSON.stringify(manifest) + '\n');
renameSync(target + '.part', target);
renameSync(target + '.manifest.part', target + '.manifest.json');
console.log(
  'Saved ' + target + ': ' + out.series.length + ' printings, ' +
    out.series.reduce((n, s) => n + s[2].length, 0) + ' price changes, ' + missing + ' days unavailable',
);
