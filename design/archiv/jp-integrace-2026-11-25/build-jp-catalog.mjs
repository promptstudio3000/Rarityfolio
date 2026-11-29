// Builds data/jp-catalog.json.gz: the Japanese catalogue for the V2 collector edition, from the
// TCGdex REST API (data MIT). Every series and set with its card list (number, Japanese name,
// image when TCGdex has one); card details (rarity, Pokédex numbers, illustrator, variants,
// Cardmarket reference) for the series given in --details. Responses are cached on disk so a
// rerun only fetches what is missing.
//   node scripts/build-jp-catalog.mjs [--details=SV,M] [--cache=DIR] [--out=FILE] [--refresh-prices]
// The Japanese catalogue lives in its own file and tables; V1 never reads it.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, fallback) => (process.argv.find((a) => a.startsWith('--' + name + '=')) || '').split('=')[1] || fallback;
const details = new Set(arg('details', 'SV,M').split(',').filter(Boolean));
const cacheDir = resolve(arg('cache', join(tmpdir(), 'pokelandia-jp-cache')));
const out = resolve(arg('out', join(root, 'data', 'jp-catalog.json.gz')));
const refreshPrices = process.argv.includes('--refresh-prices');
const API = 'https://api.tcgdex.net/v2/ja/';
mkdirSync(cacheDir, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let requests = 0;
async function get(path, { fresh = false } = {}) {
  const file = join(cacheDir, path.replace(/[^A-Za-z0-9._-]+/g, '_') + '.json');
  if (!fresh && existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
  for (let attempt = 0; attempt < 5; attempt++) {
    requests++;
    const res = await fetch(API + path, { headers: { Accept: 'application/json', 'User-Agent': 'pokelandia-catalog-build' }, signal: AbortSignal.timeout(20000) }).catch(() => null);
    if (res?.status === 404) return null;
    if (res?.ok) {
      const json = await res.json();
      writeFileSync(file, JSON.stringify(json));
      return json;
    }
    await sleep(1000 * 2 ** attempt);
  }
  throw new Error('TCGdex request failed: ' + path);
}
async function pool(items, size, fn) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: size }, async () => {
      while (next < items.length) {
        const i = next++;
        results[i] = await fn(items[i], i);
        await sleep(60);
      }
    }),
  );
  return results;
}
// Only TCGdex's own asset host; anything else is dropped.
const image = (u) => (typeof u === 'string' && /^https:\/\/assets\.tcgdex\.net\/[A-Za-z0-9/._-]+$/.test(u) ? u : null);
const text = (s, max = 200) => (typeof s === 'string' ? s.trim().slice(0, max) : null);

const seriesList = await get('series');
const series = [];
const setSeries = new Map();
for (const s of seriesList) {
  const detail = await get('series/' + encodeURIComponent(s.id));
  series.push({ id: s.id, name: text(s.name), sets: (detail?.sets || []).map((x) => x.id) });
  for (const x of detail?.sets || []) setSeries.set(x.id, s.id);
}
const setBriefs = await get('sets');
const sets = [];
const cards = [];
const pending = [];
await pool(setBriefs, 4, async (b) => {
  const s = await get('sets/' + encodeURIComponent(b.id));
  if (!s) return;
  const serie = setSeries.get(s.id) || s.serie?.id || null;
  sets.push({
    id: s.id,
    name: text(s.name),
    series: serie,
    released: /^\d{4}-\d{2}-\d{2}$/.test(s.releaseDate || '') ? s.releaseDate : null,
    total: s.cardCount?.total || (s.cards || []).length,
    official: s.cardCount?.official || null,
    logo: image(s.logo ? s.logo + '.webp' : null),
  });
  for (const c of s.cards || []) {
    cards.push({ id: c.id, set: s.id, number: text(c.localId, 20), name: text(c.name), image: image(c.image) });
    if (details.has(serie)) pending.push(c.id);
  }
});
console.log(`${sets.length} sets, ${cards.length} cards; details for ${pending.length} cards (${[...details].join(', ')})`);
const byId = new Map(cards.map((c) => [c.id, c]));
let done = 0;
await pool(pending, 4, async (id) => {
  const d = await get('cards/' + encodeURIComponent(id), { fresh: refreshPrices });
  if (++done % 500 === 0) console.log(`  ${done}/${pending.length}`);
  const c = byId.get(id);
  if (!d || !c) return;
  c.rarity = text(d.rarity, 60);
  c.category = text(d.category, 20);
  c.dex = Array.isArray(d.dexId) ? d.dexId.filter((n) => Number.isInteger(n) && n > 0 && n < 2000) : [];
  c.illustrator = text(d.illustrator, 120);
  c.variants = Object.entries(d.variants || {})
    .filter(([k, v]) => v && ['normal', 'reverse', 'holo', 'firstEdition'].includes(k))
    .map(([k]) => k);
  c.image ||= image(d.image);
  const cm = d.pricing?.cardmarket;
  const eur = cm && [cm.trend, cm.avg, cm.low].find((v) => Number.isFinite(v) && v > 0);
  if (eur) c.price = { eur: Math.round(eur * 100) / 100, at: String(cm.updated || '').slice(0, 10), cm: Number.isInteger(cm.idProduct) ? cm.idProduct : null };
});
sets.sort((a, b) => String(a.released || '9999').localeCompare(String(b.released || '9999')) || a.id.localeCompare(b.id));
const order = new Map(sets.map((s, i) => [s.id, i]));
cards.sort((a, b) => order.get(a.set) - order.get(b.set) || String(a.number).localeCompare(String(b.number), 'en', { numeric: true }));
const payload = {
  version: new Date().toISOString().slice(0, 10) + '-' + cards.length,
  source: 'TCGdex REST API ' + API + ' (cards-database, MIT); Cardmarket references via TCGdex pricing',
  license: 'MIT (TCGdex data). Card images and names © Pokémon / Nintendo / Creatures / GAME FREAK.',
  built: new Date().toISOString(),
  details: [...details],
  series,
  sets,
  // Compact rows: [id, set, number, name, image, rarity, dex, illustrator, variants, price]
  cards: cards.map((c) => [c.id, c.set, c.number, c.name, c.image, c.rarity ?? null, c.dex ?? null, c.illustrator ?? null, c.variants ?? null, c.price ?? null]),
  stats: {
    sets: sets.length,
    cards: cards.length,
    detailed: cards.filter((c) => c.rarity !== undefined).length,
    images: cards.filter((c) => c.image).length,
    priced: cards.filter((c) => c.price).length,
    requests,
  },
};
writeFileSync(out, gzipSync(JSON.stringify(payload)));
console.log(JSON.stringify(payload.stats), '→', out);
