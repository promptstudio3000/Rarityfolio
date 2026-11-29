// Set names of TCGplayer (which Collectr shows as well) → catalogue sets, for the collection import.
//
//   node scripts/build-import-aliases.mjs --tcgcsv TCGCSV_DIR [--out data/import-set-aliases.json]
//
// TCGCSV_DIR is a TCGCSV dump of category 3 (groups.json, as read by scripts/catalog-sources.cjs).
// A group maps to every catalogue set whose printings data/market-ids*.json.gz assign to its
// products; groups such as "League & Championship Cards" or "World Championship Decks" therefore
// map to many sets and the importer narrows them down by number, name and tags.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';

const args = process.argv.slice(2);
const opt = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const dir = opt('--tcgcsv');
const out = opt('--out', 'data/import-set-aliases.json');
if (!dir || !existsSync(join(dir, 'groups.json'))) throw Error('Pass --tcgcsv with a TCGCSV dump (groups.json)');
const gz = (f) => JSON.parse(gunzipSync(readFileSync(f)));
const catalogue = gz('data/catalog.json.gz');
const setOfCard = new Map(catalogue.cards.map((c) => [c.id, c.set_id]));
const cardOfPrinting = new Map(catalogue.printings.map((p) => [p.id, p.card_id]));
const counts = new Map(); // group → Map(set → printings)
const add = (group, card) => {
  const set = setOfCard.get(card);
  if (!set) return;
  if (!counts.has(group)) counts.set(group, new Map());
  counts.get(group).set(set, (counts.get(group).get(set) || 0) + 1);
};
for (const [group, rows] of Object.entries(gz('data/market-ids.json.gz'))) if (Array.isArray(rows)) for (const [card] of rows) add(Number(group), card);
for (const [group, rows] of Object.entries(gz('data/market-ids-exact.json.gz')))
  if (Array.isArray(rows)) for (const [printing] of rows) add(Number(group), cardOfPrinting.get(printing));
const groups = JSON.parse(readFileSync(join(dir, 'groups.json'), 'utf8')).results;
const result = [];
for (const g of groups) {
  const sets = counts.get(g.groupId);
  if (!sets?.size) continue;
  const ranked = [...sets].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const total = ranked.reduce((n, [, c]) => n + c, 0);
  // A set's own group (one set holds most printings): leave out stray sets of reprints such as
  // World Championship deck cards mapped to the original product. Collection groups keep all.
  const main = ranked[0][1] / total >= 0.6;
  result.push({
    id: g.groupId,
    name: g.name,
    abbreviation: g.abbreviation || '',
    sets: ranked.filter(([, c], i) => !main || i === 0 || c / total >= 0.1).map(([s]) => s),
  });
}
result.sort((a, b) => a.name.localeCompare(b.name));
const version = existsSync(join(dir, 'last-updated.txt')) ? readFileSync(join(dir, 'last-updated.txt'), 'utf8').trim() : new Date().toISOString();
writeFileSync(
  out,
  JSON.stringify({ version, source: 'https://tcgcsv.com/tcgplayer/3/groups + data/market-ids*.json.gz', groups: result }, null, 1) + '\n',
);
console.log(`${result.length} TCGplayer groups → ${new Set(result.flatMap((g) => g.sets)).size} catalogue sets → ${out}`);
