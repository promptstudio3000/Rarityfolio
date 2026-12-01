#!/usr/bin/env node
// Magic: The Gathering catalogue for the main tables (design/SBIRKY-VRSTVY.md, kap. 12, H1); loaded by server/mtg-catalogue.mjs.
// Sources (free, daily):
//   Scryfall bulk data   https://api.scryfall.com/bulk-data  (default_cards + all_cards, JSONL.gz)
//   Scryfall sets        https://api.scryfall.com/sets
//   Cardmarket guide     https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_1.json
// Output:
//   data/mtg-catalog.json.gz  { version, created, source, langs, sets, cards }
//     sets:  [code, name, set_type, released, parent_code|null, card_count]
//     cards: [scryfall_id, set, number, name, rarity, cardmarket_id|null, artist, finishes, langs, flags, anyFinishes,
//             colors, manaValue, type, legal, pairsByLanguage, defaultLanguage]
//       finishes = bitmask 1 nonfoil, 2 foil, 4 etched
//       langs    = bitmask over `langs` (index 0 = en); which languages Scryfall knows the print in
//       flags    = bitmask 1 two-faced image (back at /back/), 2 token/emblem, 4 oversized
//       anyFinishes = finishes of the print in any language (foreign foils of old core sets etc.)
//       colors   = bitmask 1 W, 2 U, 4 B, 8 R, 16 G (0 = colourless); both faces of a two-faced card together
//       manaValue = whole mana value (Scryfall cmc)
//       type     = the type line before the dash, front face ("Legendary Creature", "Basic Land", "Token Creature")
//       legal    = bitmask over FORMATS: where the card is legal or restricted
//   data/mtg-prices.json.gz   { version, created, source, prices: [[idProduct, metric, amount, foilMetric, foilAmount]] }
// Images are NOT stored: https://cards.scryfall.io/<size>/front/<id[0]>/<id[1]>/<id>.jpg (Scryfall CDN).
// Scryfall terms: data stays free, the artist is shown with the image, the image is not cropped.
//
// Usage: node scripts/mtg-catalog.mjs [--dir downloads/] [--out data/]
//   Without --dir the files are downloaded into a temp folder first (~490 MB, all_cards is the big one).
import { createReadStream, createWriteStream, mkdtempSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createGunzip, gzipSync } from 'node:zlib';
import { createInterface } from 'node:readline';
import { pipeline } from 'node:stream/promises';
import { Readable } from 'node:stream';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const arg = (name, dflt) => {
  const i = process.argv.indexOf('--' + name);
  return i > 0 ? process.argv[i + 1] : dflt;
};
const UA = { 'User-Agent': 'Rarityfolio/1.0 (catalogue build)', Accept: 'application/json' };
const GUIDE_URL = 'https://downloads.s3.cardmarket.com/productCatalog/priceGuide/price_guide_1.json';
// Order matters: index = bit in the card's langs mask. Unknown languages go to the last bit.
export const LANGS = ['en', 'ja', 'fr', 'de', 'es', 'it', 'zhs', 'pt', 'zht', 'ru', 'ko', 'ph', 'other'];
const FIN = { nonfoil: 1, foil: 2, etched: 4 };
export const COLORS = ['W', 'U', 'B', 'R', 'G'];
// Order matters: index = bit in the card's legal mask.
export const FORMATS = ['standard', 'pioneer', 'modern', 'legacy', 'vintage', 'commander', 'pauper'];
/** What the lists filter Magic by, from one Scryfall card object: [colors, manaValue, type, legal, pairsByLanguage, defaultLanguage]. */
export function traits(x) {
  const faces = x.card_faces || [];
  const colors = (x.colors || faces.flatMap((f) => f.colors || [])).reduce((a, c) => a | (1 << COLORS.indexOf(c)), 0);
  const line = String(x.type_line || faces[0]?.type_line || '').split('//')[0];
  const type = line.split('—')[0].trim().replace(/\s+/g, ' ');
  const legal = FORMATS.reduce((a, f, i) => a | (['legal', 'restricted'].includes(x.legalities?.[f]) ? 1 << i : 0), 0);
  return [colors, Math.max(0, Math.floor(Number(x.cmc) || 0)), type, legal];
}
const TOKEN = new Set(['token', 'double_faced_token', 'emblem']);

async function download(url, path) {
  const r = await fetch(url, { headers: UA });
  if (!r.ok) throw Error(url + ' → ' + r.status);
  await pipeline(Readable.fromWeb(r.body), createWriteStream(path));
  return path;
}
async function json(url) {
  const r = await fetch(url, { headers: UA });
  if (!r.ok) throw Error(url + ' → ' + r.status);
  return r.json();
}
async function* lines(path) {
  const rl = createInterface({ input: createReadStream(path).pipe(createGunzip()), crlfDelay: Infinity });
  for await (const l of rl) if (l.trim()) yield JSON.parse(l);
}

async function fetchAll(dir) {
  const bulk = (await json('https://api.scryfall.com/bulk-data')).data;
  const uri = (t) => {
    const b = bulk.find((x) => x.type === t);
    return { url: b.jsonl_download_uri || b.download_uri, updated: b.updated_at };
  };
  const def = uri('default_cards'),
    all = uri('all_cards');
  await download(def.url, join(dir, 'default-cards.jsonl.gz'));
  await download(all.url, join(dir, 'all-cards.jsonl.gz'));
  writeFileSync(join(dir, 'sets.json'), JSON.stringify(await json('https://api.scryfall.com/sets')));
  await download(GUIDE_URL, join(dir, 'price_guide_1.json'));
  writeFileSync(join(dir, 'bulk.json'), JSON.stringify({ default_cards: def, all_cards: all }));
}

const round = (n) => Math.round(n * 100) / 100;
function pick(row, suffix = '') {
  for (const m of ['trend', 'avg30', 'avg7', 'avg']) {
    const v = row[m + suffix];
    if (Number.isFinite(v) && v > 0) return [m, round(v)];
  }
  return [null, null];
}

async function main() {
  let dir = arg('dir');
  if (!dir) {
    dir = mkdtempSync(join(tmpdir(), 'mtg-'));
    console.error('downloading into', dir);
    await fetchAll(dir);
  }
  const out = arg('out', 'data');
  const bulk = existsSync(join(dir, 'bulk.json')) ? JSON.parse(readFileSync(join(dir, 'bulk.json'), 'utf8')) : {};

  // 1. Languages per print (set + collector number) from all_cards.
  const langs = new Map(),
    anyFin = new Map(),
    pairs = new Map();
  for await (const x of lines(join(dir, 'all-cards.jsonl.gz'))) {
    if (x.digital) continue;
    const k = x.set + '|' + x.collector_number;
    const i = LANGS.indexOf(x.lang);
    langs.set(k, (langs.get(k) || 0) | (1 << (i < 0 ? LANGS.length - 1 : i)));
    const finishes = (x.finishes || []).reduce((a, f) => a | (FIN[f] || 0), 0);
    if (!pairs.has(k)) pairs.set(k, {});
    pairs.get(k)[x.lang] = (pairs.get(k)[x.lang] || 0) | finishes;
    anyFin.set(k, (x.finishes || []).reduce((a, f) => a | (FIN[f] || 0), anyFin.get(k) || 0));
  }

  // 2. One card row per print from default_cards (English, or the only printed language).
  const cards = [],
    usedSets = new Set(),
    cm = new Map(),
    stats = { cards: 0, digital: 0, withCm: 0, noImage: 0 };
  for await (const x of lines(join(dir, 'default-cards.jsonl.gz'))) {
    if (x.digital) {
      stats.digital++;
      continue;
    }
    const finishes = (x.finishes || []).reduce((a, f) => a | (FIN[f] || 0), 0) || 1;
    const twoFaced = !x.image_uris && x.card_faces?.[1]?.image_uris ? 1 : 0;
    if (!x.image_uris && !x.card_faces?.[0]?.image_uris) stats.noImage++;
    const artist = x.artist || x.card_faces?.map((f) => f.artist).filter(Boolean).join(' & ') || '';
    const flags = twoFaced | (TOKEN.has(x.layout) ? 2 : 0) | (x.oversized ? 4 : 0);
    const cmId = Number.isInteger(x.cardmarket_id) ? x.cardmarket_id : null;
    if (cmId) {
      stats.withCm++;
      cm.set(cmId, (cm.get(cmId) || 0) + 1);
    }
    const l = langs.get(x.set + '|' + x.collector_number) || 1 << Math.max(0, LANGS.indexOf(x.lang));
    const any = finishes | (anyFin.get(x.set + '|' + x.collector_number) || 0);
    cards.push([x.id, x.set, x.collector_number, x.name, x.rarity || '', cmId, artist, finishes, l, flags, any, ...traits(x), { ...pairs.get(x.set + '|' + x.collector_number), [x.lang]: (pairs.get(x.set + '|' + x.collector_number)?.[x.lang] || 0) | finishes }, x.lang]);
    usedSets.add(x.set);
    stats.cards++;
  }
  // Several prints sharing one Cardmarket product (serialized, misc. promos): price is not sure, drop the link.
  stats.sharedCm = 0;
  for (const c of cards)
    if (c[5] && cm.get(c[5]) > 1) {
      c[5] = null;
      stats.sharedCm++;
    }

  const setsRaw = JSON.parse(readFileSync(join(dir, 'sets.json'), 'utf8')).data;
  const sets = setsRaw
    .filter((s) => usedSets.has(s.code))
    .map((s) => [s.code, s.name, s.set_type, s.released_at || '', s.parent_set_code || null, s.card_count || 0]);

  // 3. Prices for linked products only.
  const guide = JSON.parse(readFileSync(join(dir, 'price_guide_1.json'), 'utf8'));
  const wanted = new Set(cards.map((c) => c[5]).filter(Boolean));
  const prices = [];
  for (const g of guide.priceGuides || []) {
    if (!wanted.has(g.idProduct)) continue;
    const base = pick(g),
      foil = pick(g, '-foil');
    if (base[1] || foil[1]) prices.push([g.idProduct, ...base, ...foil]);
  }
  stats.priced = prices.length;

  const created = new Date().toISOString();
  const updated = bulk.default_cards?.updated || created;
  const catalog = {
    version: 'mtg-' + updated,
    created,
    source: 'https://scryfall.com (bulk data, ' + updated + ')',
    langs: LANGS,
    sets,
    cards,
  };
  const guideAt = String(guide.createdAt || '').replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
  const priceFile = { version: 'cm1-' + guideAt, created: new Date(Date.parse(guideAt)).toISOString(), source: GUIDE_URL, prices };
  const a = gzipSync(JSON.stringify(catalog), { level: 9 }),
    b = gzipSync(JSON.stringify(priceFile), { level: 9 });
  writeFileSync(join(out, 'mtg-catalog.json.gz'), a);
  writeFileSync(join(out, 'mtg-prices.json.gz'), b);
  console.log(JSON.stringify({ ...stats, sets: sets.length, catalogBytes: a.length, pricesBytes: b.length }));
}
if (import.meta.url === 'file://' + process.argv[1]) main().catch((e) => {
  console.error(e);
  process.exit(1);
});
