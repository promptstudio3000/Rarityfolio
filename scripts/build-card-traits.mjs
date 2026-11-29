// Builds data/card-traits.json.gz: national Pokédex numbers, illustrator, Cardmarket
// product IDs and localized card names for catalogue cards, read from a TCGdex cards-database
// checkout. Usage:
//   node scripts/build-card-traits.mjs CESTA/cards-database/data [VYSTUP] [POPIS_ZDROJE]
// Only cards whose English name in the checkout matches the catalogue are kept;
// the rest are listed in `unmatched` with a reason.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const [dataDir, outArg, sourceLabel = 'tcgdex/cards-database master'] = process.argv.slice(2);
if (!dataDir || !existsSync(dataDir)) {
  console.error('Zadejte adresář data/ z checkoutu tcgdex/cards-database.');
  process.exit(2);
}
const out = resolve(outArg || join(root, 'data', 'card-traits.json.gz'));
const readGz = (file) => JSON.parse(gunzipSync(readFileSync(join(root, 'data', file))).toString('utf8'));

const cards = [];
for (const file of ['catalog.json.gz', 'collector.json.gz']) {
  if (existsSync(join(root, 'data', file))) cards.push(...(readGz(file).cards || []));
}

const norm = (s) =>
  String(s || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’`]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();

function relPath(source) {
  const m = /\/blob\/[0-9a-f]+\/data\/(.+\.ts)$/.exec(source || '');
  return m ? decodeURIComponent(m[1]) : null;
}

function parseCard(text) {
  const dex = /dexId:\s*\[([^\]]*)\]/.exec(text);
  const ill = /illustrator:\s*(["'])((?:\\.|(?!\1).)*)\1/.exec(text);
  const nameBlock = /\bname:\s*\{([\s\S]*?)\}/.exec(text);
  const names = {};
  if (nameBlock) {
    for (const m of nameBlock[1].matchAll(/\b([a-z]{2}(?:-[a-z]{2})?):\s*(["'])((?:\\.|(?!\2).)*)\2/g)) {
      names[m[1]] = m[3].replace(/\\(["'\\])/g, '$1');
    }
  }
  const cardmarket = [...new Set([...text.matchAll(/cardmarket:\s*(\d+)/g)].map((m) => Number(m[1])))];
  return {
    cardmarket,
    dex: dex
      ? dex[1]
          .split(',')
          .map((x) => Number(x.trim()))
          .filter((n) => Number.isInteger(n) && n > 0)
      : [],
    illustrator: ill ? ill[2].replace(/\\(["'\\])/g, '$1').trim() : '',
    names,
  };
}

const traits = {};
const unmatched = [];
let withDex = 0;
let withIllustrator = 0;
for (const card of cards) {
  const rel = relPath(card.source);
  if (!rel) {
    unmatched.push({ id: card.id, reason: 'source-not-tcgdex' });
    continue;
  }
  const file = join(dataDir, rel);
  if (!existsSync(file)) {
    unmatched.push({ id: card.id, reason: 'missing-in-checkout', path: rel });
    continue;
  }
  const parsed = parseCard(readFileSync(file, 'utf8'));
  if (norm(parsed.names.en) !== norm(card.name)) {
    unmatched.push({ id: card.id, reason: 'name-mismatch', catalogue: card.name, source: parsed.names.en || '' });
    continue;
  }
  const { en, ...localized } = parsed.names;
  const entry = {};
  if (parsed.dex.length) {
    entry.dex = parsed.dex;
    withDex++;
  }
  if (parsed.illustrator) {
    entry.illustrator = parsed.illustrator;
    withIllustrator++;
  }
  if (Object.keys(localized).length) entry.names = localized;
  // Cardmarket product IDs (one product per card; reverse/holo are a foil flag there).
  if (parsed.cardmarket.length) entry.cm = parsed.cardmarket;
  entry.path = rel;
  traits[card.id] = entry;
}

const result = {
  version: `traits-${new Date().toISOString().slice(0, 10)}-${Object.keys(traits).length}`,
  source: sourceLabel,
  license: 'TCGdex cards-database MIT (data/TCGdex-LICENSE.txt); card names and artwork credits belong to their rights holders',
  built: new Date().toISOString(),
  stats: {
    catalogue: cards.length,
    matched: Object.keys(traits).length,
    withDex,
    withIllustrator,
    unmatched: unmatched.length,
  },
  cards: traits,
  // Counts per reason and a sample; the full list is not needed at runtime.
  unmatched: {
    reasons: unmatched.reduce((acc, u) => ((acc[u.reason] = (acc[u.reason] || 0) + 1), acc), {}),
    sample: unmatched.slice(0, 50),
  },
};
writeFileSync(out, gzipSync(JSON.stringify(result)));
console.log(JSON.stringify(result.stats));
console.log(out);
