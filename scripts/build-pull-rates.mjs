// Builds data/pull-rates.json: published pull rates per rarity tier for English sets, read from
// the rarity tables on poke-life.com set pages (hits and packs of each tier, cards in the tier).
// Only rows with an explicit sample ("1,171 in 8,533 packs") are kept. The site reconstructs some
// rates from pooled openings, so the note travels with the data. Used by V2 pull statistics.
//   node scripts/build-pull-rates.mjs [--cache=DIR]
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, fallback) => (process.argv.find((a) => a.startsWith('--' + name + '=')) || '').split('=')[1] || fallback;
const cache = resolve(arg('cache', join(tmpdir(), 'rarityfolio-pull-rates')));
mkdirSync(cache, { recursive: true });

// Catalogue set id → poke-life slug.
const SETS = {
  me01: 'mega-evolution',
  me02: 'phantasmal-flames',
  'me02.5': 'ascended-heroes',
  me03: 'perfect-order',
  me05: 'pitch-black',
  me06: 'delta-reign',
  sv10: 'destined-rivals',
  'sv10.5b': 'black-bolt',
  'sv10.5w': 'white-flare',
  sv09: 'journey-together',
  'sv08.5': 'prismatic-evolutions',
  sv08: 'surging-sparks',
  sv07: 'stellar-crown',
  'sv06.5': 'shrouded-fable',
  sv06: 'twilight-masquerade',
  sv05: 'temporal-forces',
  'sv04.5': 'paldean-fates',
  sv04: 'paradox-rift',
  'sv03.5': '151',
  sv03: 'obsidian-flames',
  sv02: 'paldea-evolved',
  sv01: 'scarlet-violet',
};
const num = (s) => Number(String(s).replace(/,/g, ''));
export function parsePage(html) {
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#39;|&rsquo;/g, "'")
    .replace(/\s+/g, ' ');
  const rows = new Map();
  // "<Rarity> Specific card: 1 in 473 (15 cards) 1 in 32 3.17% 2.82%–3.56% ±12% of the rate 273 in 8,613 packs"
  const re = /([A-Z][A-Za-zé' ]{2,40}?) Specific card: 1 in ([\d,]+) \((\d+) cards?\)[^]*?([\d,]+) in ([\d,]+) packs/g;
  for (const m of text.matchAll(re)) {
    const rarity = m[1].replace(/^.*How sure we are\s*/i, '').trim(); // the table header precedes row one
    if (rows.has(rarity)) continue;
    rows.set(rarity, { rarity, cards: Number(m[3]), hits: num(m[4]), packs: num(m[5]), specificOneIn: num(m[2]) });
  }
  const checked = /Numbers checked ([A-Z][a-z]{2,8} \d{1,2}, \d{4})/.exec(text)?.[1] || null;
  return { rows: [...rows.values()].filter((r) => r.hits > 0 && r.packs >= r.hits), checked, reconstructed: /reconstructed/i.test(text) };
}

const out = [];
for (const [set, slug] of Object.entries(SETS)) {
  const url = 'https://www.poke-life.com/sets/' + slug + '/';
  const file = join(cache, slug + '.html');
  if (!existsSync(file)) {
    const res = await fetch(url, { headers: { 'User-Agent': 'rarityfolio-catalog-build' }, signal: AbortSignal.timeout(30000) });
    if (!res.ok) {
      console.error('skip', slug, res.status);
      continue;
    }
    writeFileSync(file, await res.text());
    await new Promise((r) => setTimeout(r, 300));
  }
  const page = parsePage(readFileSync(file, 'utf8'));
  for (const r of page.rows) out.push({ set_id: set, ...r, source: url, checked: page.checked ? new Date(page.checked + ' UTC').toISOString().slice(0, 10) : null, reconstructed: page.reconstructed });
  console.log(set, slug, page.rows.length, 'tiers');
}
writeFileSync(
  join(root, 'data', 'pull-rates.json'),
  JSON.stringify(
    {
      about: 'Publikované šance po raritách z tabulek poke-life.com (hits/packs, počet karet v raritě). Zdroj část čísel rekonstruuje ze sdružených otvírání. Sestaví scripts/build-pull-rates.mjs.',
      built: new Date().toISOString().slice(0, 10),
      rates: out,
    },
    null,
    1,
  ) + '\n',
);
console.log(out.length, 'rows → data/pull-rates.json');
