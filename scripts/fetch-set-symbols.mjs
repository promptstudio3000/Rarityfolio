// Downloads the expansion symbols (the small mark printed on every card).
//   node scripts/fetch-set-symbols.mjs [--refresh]
// 1. TCGdex: every set of data/catalog.json.gz that comes from TCGdex is looked up at
//    https://api.tcgdex.net/v2/en/sets/<id>; its `symbol` field (an asset URL without extension)
//    is fetched as PNG.
// 2. Fallback for sets TCGdex publishes no symbol for: the set list of the Pokémon TCG API
//    (https://api.pokemontcg.io/v2/sets), matched strictly: same name within 120 days, same set
//    id within 92 days, or exactly one set with the printed code and the same release date.
// Files land in public/assets/set-symbols/<id>.png; provenance and SHA-256 of every file go to
// data/set-symbols.json, sets without a published symbol are listed under `missing`.
// Symbols are never derived from logos. Existing files are kept unless --refresh is given or
// the source URL changed.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const outDir = root + 'public/assets/set-symbols/';
const manifestPath = root + 'data/set-symbols.json';
const refresh = process.argv.includes('--refresh');
const api = 'https://api.tcgdex.net/v2/en/sets/';
const headers = { 'User-Agent': 'rarityfolio-catalog-builder', Accept: 'application/json' };
const PNG = Buffer.from('89504e470d0a1a0a', 'hex');

const catalog = JSON.parse(gunzipSync(readFileSync(root + 'data/catalog.json.gz')));
const previous = existsSync(manifestPath) ? JSON.parse(readFileSync(manifestPath, 'utf8')) : { sets: {} };
mkdirSync(outDir, { recursive: true });

async function get(url, binary = false) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { headers, signal: AbortSignal.timeout(30000) });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(res.status + ' ' + url);
      return binary ? Buffer.from(await res.arrayBuffer()) : await res.json();
    } catch (err) {
      if (attempt >= 5) throw err;
      await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
}

const sets = {},
  missing = [];
async function save(set, source, extra) {
  const file = outDir + set.id + '.png';
  const known = previous.sets?.[set.id];
  let bytes;
  if (!refresh && known?.source === source && existsSync(file)) bytes = readFileSync(file);
  else {
    bytes = await get(source, true);
    // Only small PNG files are taken over; anything else stays a documented gap.
    if (!bytes || !bytes.subarray(0, 8).equals(PNG) || bytes.length > 512 * 1024) return false;
    writeFileSync(file, bytes);
  }
  sets[set.id] = {
    asset: '/assets/set-symbols/' + set.id + '.png',
    source,
    ...extra,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    bytes: bytes.length,
  };
  return true;
}
async function one(set) {
  if (!/^[\w.-]+$/.test(set.id)) throw new Error('Unexpected set id ' + set.id);
  if (!set.source.startsWith('https://github.com/tcgdex/')) {
    missing.push({ id: set.id, reason: 'not_in_tcgdex' });
    return;
  }
  const reference = api + encodeURIComponent(set.id);
  const info = await get(reference);
  if (!info) {
    missing.push({ id: set.id, reason: 'not_in_tcgdex_api' });
    return;
  }
  if (!info.symbol || !/^https:\/\/assets\.tcgdex\.net\//.test(info.symbol)) {
    missing.push({ id: set.id, reason: 'no_published_symbol' });
    return;
  }
  if (!(await save(set, info.symbol + '.png', { provider: 'tcgdex', reference })))
    missing.push({ id: set.id, reason: 'symbol_file_unavailable' });
}

const queue = [...catalog.sets];
await Promise.all(
  Array.from({ length: 6 }, async () => {
    while (queue.length) await one(queue.shift());
  }),
);

// Fallback: Pokémon TCG API symbols for the sets TCGdex has none for.
const norm = (name) => name.toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '');
const days = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400000;
const list = await get('https://api.pokemontcg.io/v2/sets?pageSize=250').catch((err) => {
  console.warn('Pokémon TCG API unavailable, TCGdex symbols only: ' + err.message);
  return null;
});
const ptcg = (list?.data || []).map((x) => ({
  ...x,
  released: (x.releaseDate || '').replace(/\//g, '-'),
}));
const byId = new Map(catalog.sets.map((s) => [s.id, s]));
for (const gap of [...missing]) {
  const set = byId.get(gap.id);
  if (!set.released) continue;
  // Same name within four months (McDonald's collections carry their year in the name), or the
  // same set id within three months, or a unique set with the printed code and the same date.
  const near = ptcg.filter((x) => x.released && x.images?.symbol && days(x.released, set.released) <= 120);
  let match = near.find((x) => norm(x.name) === norm(set.name)),
    how = 'name+date';
  if (!match) [match, how] = [near.find((x) => x.id === set.id && days(x.released, set.released) <= 92), 'id+date'];
  if (!match) {
    const coded = near.filter((x) => x.ptcgoCode && x.ptcgoCode === set.code && x.released === set.released);
    if (coded.length === 1) [match, how] = [coded[0], 'code+date'];
  }
  if (!match || !/^https:\/\//.test(match.images.symbol)) continue;
  const extra = { provider: 'pokemontcg.io', reference: 'https://api.pokemontcg.io/v2/sets/' + match.id, match: how };
  if (await save(set, match.images.symbol, extra)) missing.splice(missing.indexOf(gap), 1);
}
missing.sort((a, b) => a.id.localeCompare(b.id));
const body = {
  source: 'TCGdex API v2 (field symbol); fallback Pokémon TCG API v2 (images.symbol), matched by name and release date',
  catalog: catalog.version,
  sets: Object.fromEntries(Object.entries(sets).sort(([a], [b]) => a.localeCompare(b))),
  missing,
};
const version = createHash('sha256').update(JSON.stringify(body)).digest('hex').slice(0, 16);
writeFileSync(manifestPath, JSON.stringify({ version, ...body }, null, 1) + '\n');
const total = Object.values(sets).reduce((n, s) => n + s.bytes, 0);
const fromPtcg = Object.values(sets).filter((s) => s.provider === 'pokemontcg.io').length;
console.log(
  `${Object.keys(sets).length} set symbols (${fromPtcg} from the Pokémon TCG API, ${Math.round(total / 1024)} kB), ${missing.length} sets without a symbol`,
);
