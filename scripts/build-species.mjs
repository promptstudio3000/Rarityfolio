// Builds data/species.json.gz (national Pokédex 1–1025: names, generation, legendary flags)
// from PokeAPI CSV files. Usage:
//   node scripts/build-species.mjs DIR_WITH_pokemon_species*.csv [VYSTUP]
// Source: https://github.com/PokeAPI/pokeapi/tree/master/data/v2/csv (BSD-3-Clause; the
// licence text is kept in data/PokeAPI-LICENSE.txt). Pokémon names are trademarks of Nintendo.
import { readFileSync, writeFileSync, copyFileSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { parseCsv } from '../server/v2/csv.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const [dir, outArg] = process.argv.slice(2);
if (!dir || !existsSync(join(dir, 'pokemon_species.csv'))) {
  console.error('Zadejte adresář s pokemon_species.csv a pokemon_species_names.csv z PokeAPI.');
  process.exit(2);
}
const table = (file) => {
  const { header, rows } = parseCsv(readFileSync(join(dir, file), 'utf8'), { maxRows: 100000 });
  return rows.map((r) => Object.fromEntries(header.map((h, i) => [h, r[i]])));
};
const LANG = { 9: 'en', 6: 'de', 5: 'fr', 8: 'it', 7: 'es', 11: 'ja' };
const names = new Map();
for (const r of table('pokemon_species_names.csv')) {
  const lang = LANG[r.local_language_id];
  if (!lang || !r.name) continue;
  if (!names.has(r.pokemon_species_id)) names.set(r.pokemon_species_id, {});
  names.get(r.pokemon_species_id)[lang] = r.name;
}
const species = table('pokemon_species.csv')
  .map((r) => {
    const n = names.get(r.id) || {};
    const entry = { dex: Number(r.id), name: n.en || r.identifier, gen: Number(r.generation_id) };
    if (r.is_legendary === '1') entry.legendary = 1;
    if (r.is_mythical === '1') entry.mythical = 1;
    const { en, ...other } = n;
    if (Object.keys(other).length) entry.names = other;
    return entry;
  })
  .filter((s) => Number.isInteger(s.dex) && s.dex > 0)
  .sort((a, b) => a.dex - b.dex);
const out = resolve(outArg || join(root, 'data', 'species.json.gz'));
writeFileSync(
  out,
  gzipSync(
    JSON.stringify({
      version: 'species-' + species.length + '-' + new Date().toISOString().slice(0, 10),
      source: 'https://github.com/PokeAPI/pokeapi/tree/master/data/v2/csv',
      license: 'BSD-3-Clause, data/PokeAPI-LICENSE.txt; Pokémon names are trademarks of Nintendo',
      species,
    }),
  ),
);
if (existsSync(join(dir, 'LICENSE.md'))) copyFileSync(join(dir, 'LICENSE.md'), join(root, 'data', 'PokeAPI-LICENSE.txt'));
console.log(JSON.stringify({ species: species.length, first: species[0], last: species.at(-1) }));
