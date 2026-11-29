import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
const catalogue = JSON.parse(
  gunzipSync(readFileSync(process.argv[2] || new URL('../data/catalog.json.gz', import.meta.url))),
);
const supplement = new URL('../data/collector.json.gz', import.meta.url);
if (!process.argv[2] && existsSync(supplement)) {
  const extra = JSON.parse(gunzipSync(readFileSync(supplement)));
  const corrected = new Map(extra.corrections.map((p) => [p.id, p]));
  for (const print of catalogue.printings) {
    const fix = corrected.get(print.id);
    if (fix) {
      print.variant = fix.variant;
      print.edition = fix.edition;
    }
  }
  // The catalogue repeats supplemental sets and cards it shares; keep one row per id.
  for (const k of ['sets', 'cards', 'printings']) {
    const ids = new Set(catalogue[k].map((row) => row.id));
    catalogue[k].push(...extra[k].filter((row) => !ids.has(row.id)));
  }
}
const sets = new Map(catalogue.sets.map((s) => [s.id, s.code]));
const printings = new Map();
for (const p of catalogue.printings) {
  const variants = printings.get(p.card_id) || new Set();
  variants.add(p.variant + (p.edition ? ' · ' + p.edition : ''));
  printings.set(p.card_id, variants);
}
const rows = catalogue.cards.map((c) => [
  c.name,
  sets.get(c.set_id),
  c.number,
  [...(printings.get(c.id) || [])].sort(),
]);
writeFileSync(
  new URL('../public/assets/offline-catalog.json.gz', import.meta.url),
  gzipSync(JSON.stringify(rows)),
);
console.log(rows.length + ' offline cards');
