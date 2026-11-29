// Builds data/jp-catalog.json.gz: the Japanese catalogue for the V2 collector edition, from the
// TCGdex REST API (data MIT). Every series and set with its card list (number, Japanese name,
// image when TCGdex has one); card details (rarity, Pokédex numbers, illustrator, variants,
// Cardmarket reference) for the series given in --details. Responses are cached on disk so a
// rerun only fetches what is missing.
// TCGdex's card JSON often says image: null although the scan exists on its asset host
// (assets.tcgdex.net/ja/<series>/<set>/<localId>/low.webp); those are found by a HEAD probe
// (cached in <cache>/asset-probe.json, a few requests at a time). --no-probe skips it;
// --reprobe only probes the cards of the existing --out file without asking the API again.
//   node scripts/build-jp-catalog.mjs [--details=SV,M] [--cache=DIR] [--out=FILE] [--refresh-prices] [--no-probe|--reprobe]
// The Japanese catalogue lives in its own file and tables; V1 never reads it.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, fallback) => (process.argv.find((a) => a.startsWith('--' + name + '=')) || '').split('=')[1] || fallback;
const details = new Set(arg('details', 'SV,M').split(',').filter(Boolean));
const cacheDir = resolve(arg('cache', join(tmpdir(), 'rarityfolio-jp-cache')));
const out = resolve(arg('out', join(root, 'data', 'jp-catalog.json.gz')));
const refreshPrices = process.argv.includes('--refresh-prices');
const probe = !process.argv.includes('--no-probe');
const reprobe = process.argv.includes('--reprobe');
const ASSETS = 'https://assets.tcgdex.net/ja/';
const API = 'https://api.tcgdex.net/v2/ja/';
mkdirSync(cacheDir, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let requests = 0;
async function get(path, { fresh = false } = {}) {
  const file = join(cacheDir, path.replace(/[^A-Za-z0-9._-]+/g, '_') + '.json');
  if (!fresh && existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
  for (let attempt = 0; attempt < 5; attempt++) {
    requests++;
    const res = await fetch(API + path, { headers: { Accept: 'application/json', 'User-Agent': 'rarityfolio-catalog-build' }, signal: AbortSignal.timeout(20000) }).catch(() => null);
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
// Only TCGdex's own asset host; anything else is dropped (pokemon-card.com pictures are added below).
const image = (u) => (typeof u === 'string' && /^https:\/\/assets\.tcgdex\.net\/[A-Za-z0-9/._-]+$/.test(u) ? u : null);
const text = (s, max = 200) => (typeof s === 'string' ? s.trim().slice(0, max) : null);

async function probeImages(cards, setSeries) {
  const file = join(cacheDir, 'asset-probe.json');
  const known = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  const todo = cards.filter((c) => !c.image && setSeries.get(c.set) && c.number);
  let found = 0,
    asked = 0;
  await pool(todo, 6, async (c) => {
    const url = image(ASSETS + setSeries.get(c.set) + '/' + c.set + '/' + c.number);
    if (!url) return;
    if (!(url in known)) {
      for (let attempt = 0; attempt < 4 && !(url in known); attempt++) {
        asked++;
        const res = await fetch(url + '/low.webp', { method: 'HEAD', headers: { 'User-Agent': 'rarityfolio-catalog-build' }, signal: AbortSignal.timeout(15000) }).catch(() => null);
        if (res && (res.status === 200 || res.status === 404)) known[url] = res.status === 200;
        else await sleep(1000 * 2 ** attempt);
      }
      if (asked % 250 === 0) writeFileSync(file, JSON.stringify(known));
    }
    if (known[url]) {
      c.image = url;
      c.probed = true;
      found++;
    }
  });
  writeFileSync(file, JSON.stringify(known));
  console.log(`probe: ${todo.length} cards without an image, ${asked} HEAD requests, ${found} found on the asset host`);
  return found;
}
// Sets TCGdex lists without a single card often still have the pictures on its asset host
// (S1H, S4a, SM0…). Probes 001..official of each such set; found numbers are kept apart in
// payload.imageOnly (no names, so they do not become catalogue cards on their own).
async function probeEmptySets(sets, cards) {
  const file = join(cacheDir, 'asset-probe.json');
  const known = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  const listed = new Set(cards.map((c) => c.set));
  const todo = [];
  for (const s of sets) if (!listed.has(s.id) && s.series && s.official > 0) for (let n = 1; n <= s.official; n++) todo.push({ set: s, number: String(n).padStart(3, '0') });
  const found = {};
  let asked = 0;
  await pool(todo, 6, async ({ set, number }) => {
    const url = image(ASSETS + set.series + '/' + set.id + '/' + number);
    if (!url) return;
    for (let attempt = 0; attempt < 4 && !(url in known); attempt++) {
      asked++;
      const res = await fetch(url + '/low.webp', { method: 'HEAD', headers: { 'User-Agent': 'rarityfolio-catalog-build' }, signal: AbortSignal.timeout(15000) }).catch(() => null);
      if (res && (res.status === 200 || res.status === 404)) known[url] = res.status === 200;
      else await sleep(1000 * 2 ** attempt);
    }
    if (asked && asked % 250 === 0) writeFileSync(file, JSON.stringify(known));
    if (known[url]) (found[set.id] ||= []).push(number);
  });
  // Secret rares are numbered past the official count: go on per set until 8 numbers in a row are missing.
  for (const set of sets.filter((x) => found[x.id])) {
    for (let n = set.official + 1, misses = 0; misses < 8 && n < 1000; n++) {
      const number = String(n).padStart(3, '0');
      const url = image(ASSETS + set.series + '/' + set.id + '/' + number);
      for (let attempt = 0; attempt < 4 && !(url in known); attempt++) {
        asked++;
        const res = await fetch(url + '/low.webp', { method: 'HEAD', headers: { 'User-Agent': 'rarityfolio-catalog-build' }, signal: AbortSignal.timeout(15000) }).catch(() => null);
        if (res && (res.status === 200 || res.status === 404)) known[url] = res.status === 200;
        else await sleep(1000 * 2 ** attempt);
        await sleep(60);
      }
      if (known[url]) (found[set.id].push(number), (misses = 0));
      else misses++;
    }
  }
  writeFileSync(file, JSON.stringify(known));
  for (const k of Object.keys(found)) found[k].sort();
  console.log(`empty sets: ${todo.length} numbers probed (${asked} requests), pictures for ${Object.values(found).flat().length} in ${Object.keys(found).length} sets`);
  return found;
}
const coverage = (cards, setSeries) => {
  const by = {};
  for (const c of cards) {
    const s = (by[setSeries.get(c.set) || '?'] ??= { cards: 0, images: 0 });
    s.cards++;
    if (c.image) s.images++;
  }
  return by;
};

let series, sets, cards, details0, setSeries, previous = null;
if (reprobe) {
  previous = JSON.parse(gunzipSync(readFileSync(out)));
  series = previous.series;
  sets = previous.sets;
  details0 = previous.details;
  setSeries = new Map(sets.map((s) => [s.id, s.series]));
  cards = previous.cards
    .filter((row) => row[11] == null) // cards added from pictures are added again below
    .map(([id, set, number, name, image, rarity, dex, illustrator, variants, price, probed]) => ({ id, set, number, name, image, rarity, dex, illustrator, variants, price, probed: probed || undefined }));
  // Start from what the API itself gave, so the probe result is reproducible (probed 2 = pokemon-card.com).
  for (const c of cards) if (c.probed) (c.image = null), (c.probed = undefined);
} else {
  const seriesList = await get('series');
  series = [];
  setSeries = new Map();
  for (const s of seriesList) {
    const detail = await get('series/' + encodeURIComponent(s.id));
    series.push({ id: s.id, name: text(s.name), sets: (detail?.sets || []).map((x) => x.id) });
    for (const x of detail?.sets || []) setSeries.set(x.id, s.id);
  }
  const setBriefs = await get('sets');
  sets = [];
  cards = [];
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
}
const before = coverage(cards, setSeries);
if (probe || reprobe) await probeImages(cards, setSeries);
const after = coverage(cards, setSeries);
const imageOnly = probe || reprobe ? await probeEmptySets(sets, cards) : previous?.imageOnly || {};
// Cards of imageOnly become catalogue cards: named where research/scan-ml/jp_identify.py found the same
// painting with a clear match (data/jp-identified.json), else only "<set> <number>" (no guessing).
const identifiedFile = resolve(arg('identified', join(root, 'data', 'jp-identified.json')));
const identified = existsSync(identifiedFile) ? JSON.parse(readFileSync(identifiedFile, 'utf8')).cards || {} : {};
const seriesOfSet = new Map(sets.map((s) => [s.id, s.series]));
let fromPictures = 0;
for (const [set, numbers] of Object.entries(imageOnly))
  for (const number of numbers) {
    const id = set + '-' + number;
    const f = identified[id] || {};
    cards.push({
      id,
      set,
      number,
      name: text(f.name) || set + ' ' + number,
      image: image(ASSETS + seriesOfSet.get(set) + '/' + set + '/' + number),
      rarity: null,
      dex: Array.isArray(f.dex) ? f.dex.filter((n) => Number.isInteger(n) && n > 0 && n < 2000) : null,
      illustrator: text(f.illustrator, 120),
      probed: true,
      extra: { from: 'picture', name: f.name ? f.source : null, match: f.match || null },
    });
    fromPictures++;
  }
// pokemon-card.com (official Japanese database; scripts/fetch-pcc-cards.mjs, allowed by the user on
// 2026-11-25): pictures for cards TCGdex has none for, official names for cards known only from a
// picture, and the cards of sets TCGdex lists empty. Folder -> set: same name, or data/pcc-set-map.json.
const pccFile = resolve(arg('pcc', join(root, 'runtime', 'pcc-cache', 'pcc-cards.json')));
const PCC_IMAGE = 'https://www.pokemon-card.com/assets/images/card_images/large/';
const pccStats = { images: 0, names: 0, added: 0 };
if (existsSync(pccFile)) {
  const pcc = Object.values(JSON.parse(readFileSync(pccFile, 'utf8')).cards || {});
  const folders = JSON.parse(readFileSync(join(root, 'data', 'pcc-set-map.json'), 'utf8')).folders || {};
  const byLower = new Map(sets.map((s) => [s.id.toLowerCase(), s.id]));
  const setOf = (folder) => folders[folder] || byLower.get(folder.toLowerCase());
  const key = (n) => String(n || '').toUpperCase().replace(/^0+(?=\d)/, '');
  const bySet = new Map();
  for (const p of pcc) {
    const s = setOf(p.folder);
    if (s && /^[A-Za-z0-9._-]+$/.test(p.folder) && /^[A-Za-z0-9._-]+\.jpg$/.test(p.file)) (bySet.get(s) || bySet.set(s, []).get(s)).push(p);
  }
  const ours = new Map();
  for (const c of cards) (ours.get(c.set) || ours.set(c.set, []).get(c.set)).push(c);
  for (const [set, list] of bySet) {
    const mine = ours.get(set) || [];
    const used = new Set();
    for (const c of mine) {
      // The printed number decides; a name alone only when it is unique on both sides.
      let p = list.find((x) => x.number && key(x.number) === key(c.number));
      if (!p && !c.extra && mine.filter((o) => o.name === c.name).length === 1) {
        const named = list.filter((x) => x.name === c.name);
        if (named.length === 1 && (!named[0].number || key(named[0].number) === key(c.number))) p = named[0];
      }
      if (!p) continue;
      used.add(p);
      if (!c.image) ((c.image = PCC_IMAGE + p.folder + '/' + p.file), (c.probed = 2), pccStats.images++);
      if (c.extra && c.extra.name !== 'pcc' && p.name) {
        c.extra = { ...c.extra, name: 'pcc', guessed: c.extra.name ? c.name : null };
        c.name = text(p.name);
        pccStats.names++;
      }
      c.illustrator ||= text(p.illustrator, 120);
    }
    // Cards pokemon-card.com numbers but we have none for (sets TCGdex lists empty, extra prints).
    const have = new Set(mine.map((c) => key(c.number)));
    for (const p of list)
      if (p.number && !used.has(p) && !have.has(key(p.number)) && /^[A-Za-z0-9]+$/.test(p.number)) {
        have.add(key(p.number));
        cards.push({
          id: set + '-' + p.number,
          set,
          number: p.number,
          name: text(p.name) || set + ' ' + p.number,
          image: PCC_IMAGE + p.folder + '/' + p.file,
          rarity: null,
          dex: null,
          illustrator: text(p.illustrator, 120),
          probed: 2,
          extra: { from: 'pcc', name: 'pcc', card: p.id },
        });
        pccStats.added++;
      }
  }
  console.log('pokemon-card.com:', JSON.stringify(pccStats));
}
if (fromPictures || pccStats.added) {
  const order = new Map(sets.map((s, i) => [s.id, i]));
  cards.sort((a, b) => order.get(a.set) - order.get(b.set) || String(a.number).localeCompare(String(b.number), 'en', { numeric: true }));
  console.log(`cards from pictures: ${fromPictures}, named ${cards.filter((c) => c.extra?.name).length}`);
}
console.log('images per series (before → after):');
for (const [k, v] of Object.entries(after)) console.log(`  ${k.padEnd(5)} ${String(v.cards).padStart(5)} cards  ${String(before[k].images).padStart(5)} → ${String(v.images).padStart(5)}  (${Math.round((100 * v.images) / v.cards)} %)`);
const payload = {
  version: reprobe ? previous.version.replace(/\+img.*$/, '') + '+img' + cards.filter((c) => c.image).length + '+only' + Object.values(imageOnly).flat().length : new Date().toISOString().slice(0, 10) + '-' + cards.length,
  source: 'TCGdex REST API ' + API + ' (cards-database, MIT); Cardmarket references via TCGdex pricing',
  license: 'MIT (TCGdex data). Card images and names © Pokémon / Nintendo / Creatures / GAME FREAK.',
  built: reprobe ? previous.built : new Date().toISOString(),
  imagesProbed: probe || reprobe ? new Date().toISOString() : null,
  details: reprobe ? details0 : [...details],
  series,
  sets,
  // Pictures on TCGdex's asset host for sets whose card list TCGdex leaves empty: { set: ['001', …] }.
  imageOnly,
  // Compact rows: [id, set, number, name, image, rarity, dex, illustrator, variants, price, probed, extra]
  // (probed = 1 when the image was found on the asset host, not in the API's card JSON; extra only on
  // cards TCGdex has a picture but no card for: {from: 'picture', name: 'ja'|'species'|'en'|null, match})
  // probed: 1 = TCGdex asset host, 2 = pokemon-card.com; extra.from 'pcc' = card added from pokemon-card.com
  cards: cards.map((c) => [c.id, c.set, c.number, c.name, c.image, c.rarity ?? null, c.dex ?? null, c.illustrator ?? null, c.variants ?? null, c.price ?? null, c.probed === 2 ? 2 : c.probed ? 1 : 0, c.extra ?? null]),
  stats: {
    sets: sets.length,
    cards: cards.length,
    detailed: reprobe ? previous.stats.detailed : cards.filter((c) => c.rarity !== undefined).length,
    images: cards.filter((c) => c.image).length,
    imagesProbed: cards.filter((c) => c.probed).length,
    fromPictures,
    pcc: pccStats,
    fromPicturesNamed: cards.filter((c) => c.extra?.name).length,
    imagesBySeries: coverage(cards, setSeries),
    priced: cards.filter((c) => c.price).length,
    requests: reprobe ? previous.stats.requests : requests,
  },
};
writeFileSync(out, gzipSync(JSON.stringify(payload)));
console.log(JSON.stringify(payload.stats), '→', out);
