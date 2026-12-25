#!/usr/bin/env node
// LEGO set catalogue for the "LEGO sety" collection; read by server/lego-catalogue.mjs.
// Source: Rebrickable's database downloads (https://rebrickable.com/downloads/), CSV files that are
// rebuilt daily. Rebrickable's terms allow them "for any purpose, including commercial"; set images
// may be linked. No key is needed for the downloads (the API key is only for the live API).
//   sets.csv.gz                set_num, name, year, theme_id, num_parts, img_url
//   themes.csv.gz              id, name, parent_id
//   inventories.csv.gz         id, version, set_num            (to count minifigures)
//   inventory_minifigs.csv.gz  inventory_id, fig_num, quantity
// Output:
//   data/lego-catalog.json.gz  { version, created, source, images, themes, sets }
//     images: the common start of every image address (left out of the rows)
//     themes: { id: [name, parent id | null] }
//     sets:   [set_num, name, year, theme id, pieces, minifigures | null, image path | null]
//             set_num as Rebrickable writes it ("10258-1"); image path is what follows `images`.
//
// Usage: NODE_USE_ENV_PROXY=1 node scripts/lego-catalog.mjs [--out data/] [--from <folder with the CSV files>]
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';
import { join } from 'node:path';

const arg = (name, dflt) => {
  const i = process.argv.indexOf('--' + name);
  return i > 0 ? process.argv[i + 1] : dflt;
};
const UA = { 'User-Agent': 'Rarityfolio/1.0 (LEGO catalogue build; contact via promptstudio3000 on GitHub)' };
const BASE = 'https://cdn.rebrickable.com/media/downloads/';
export const IMAGES = 'https://cdn.rebrickable.com/media/sets/';
const FILES = ['sets', 'themes', 'inventories', 'inventory_minifigs'];

async function download(name, from) {
  if (from) {
    const gz = join(from, name + '.csv.gz');
    const plain = join(from, name + '.csv');
    if (existsSync(gz)) return gunzipSync(readFileSync(gz)).toString('utf8');
    if (existsSync(plain)) return readFileSync(plain, 'utf8');
    throw new Error('missing ' + gz);
  }
  for (let i = 0; ; i++) {
    const r = await fetch(BASE + name + '.csv.gz', { headers: UA });
    if (r.ok) return gunzipSync(Buffer.from(await r.arrayBuffer())).toString('utf8');
    if (i >= 3) throw new Error(name + '.csv.gz → ' + r.status);
    await new Promise((ok) => setTimeout(ok, 2000 * (i + 1)));
  }
}

/** CSV with quoted fields ("a ""quoted"" name", commas and line breaks inside quotes) → rows of objects by header. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else cell += ch;
  }
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  const head = rows.shift() || [];
  return rows.map((r) => Object.fromEntries(head.map((h, i) => [h.trim(), r[i] ?? ''])));
}

const whole = (v) => (/^\d+$/.test(String(v).trim()) ? Number(v) : null);

/** The catalogue object from the four parsed tables (pure, tested with small tables). */
export function buildCatalogue({ sets, themes, inventories = [], minifigs = [] }, created = new Date().toISOString()) {
  const themeMap = {};
  for (const t of themes) {
    const id = whole(t.id);
    if (id != null && t.name) themeMap[id] = [t.name.trim(), whole(t.parent_id)];
  }
  // Minifigures of a set: the figures of its newest inventory version.
  const newest = new Map();
  for (const inv of inventories) {
    const id = whole(inv.id);
    const version = whole(inv.version) ?? 1;
    const now = newest.get(inv.set_num);
    if (id != null && (!now || version > now.version)) newest.set(inv.set_num, { id, version });
  }
  const figs = new Map();
  for (const m of minifigs) {
    const id = whole(m.inventory_id);
    if (id != null) figs.set(id, (figs.get(id) || 0) + (whole(m.quantity) ?? 1));
  }
  const out = [];
  for (const s of sets) {
    const num = String(s.set_num || '').trim();
    const name = String(s.name || '').trim();
    if (!num || !name) continue;
    const inv = newest.get(num);
    const img = String(s.img_url || '').trim();
    out.push([
      num,
      name.slice(0, 200),
      whole(s.year),
      whole(s.theme_id),
      whole(s.num_parts),
      inv ? figs.get(inv.id) ?? 0 : null,
      img.startsWith(IMAGES) ? img.slice(IMAGES.length) : null,
    ]);
  }
  out.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return { version: 1, created, source: 'https://rebrickable.com/downloads/', images: IMAGES, themes: themeMap, sets: out };
}

async function main() {
  const out = arg('out', 'data/');
  const from = arg('from', '');
  const tables = {};
  for (const name of FILES) {
    process.stdout.write(name + '… ');
    tables[name] = parseCsv(await download(name, from));
    console.log(tables[name].length);
  }
  const cat = buildCatalogue({ sets: tables.sets, themes: tables.themes, inventories: tables.inventories, minifigs: tables.inventory_minifigs });
  if (cat.sets.length < 15000) throw new Error('only ' + cat.sets.length + ' sets: the download looks incomplete');
  const file = join(out, 'lego-catalog.json.gz');
  writeFileSync(file, gzipSync(JSON.stringify(cat), { level: 9 }));
  console.log(file + ': ' + cat.sets.length + ' sets, ' + Object.keys(cat.themes).length + ' themes');
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) await main();
