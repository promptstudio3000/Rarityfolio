// Card fronts for catalogue cards that have no local image yet.
//
//   node scripts/fetch-card-originals.mjs fetch STAGING_DIR   → STAGING_DIR/card-originals/, image-input.json
//   python3 scripts/build-card-images.py STAGING_DIR/image-input.json STAGING_DIR/fronts-out
//   node scripts/fetch-card-originals.mjs merge STAGING_DIR/fronts-out
//   node scripts/fetch-card-originals.mjs logos STAGING_DIR   → STAGING_DIR/logo-input.json for build-set-logos.py
//
// `fetch` takes the TCGdex picture of the card (high.webp). Where TCGdex has none it uses the
// CardCorpus picture of the same card (960 px AVIF), matched by TCGplayer product or by set,
// collector number and name. `merge` copies new files into public/assets/card-fronts without
// replacing any existing file and adds the rows to data/card-images.json.gz; every catalogue card
// still without a picture is listed under `missing` with its reason.
import { readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, readdirSync, copyFileSync, constants } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const require = createRequire(import.meta.url);
const { loadCardCorpus, nameKey, numberKey } = require('./catalog-sources.cjs');
const root = fileURLToPath(new URL('../', import.meta.url));
const gz = (name) => JSON.parse(gunzipSync(readFileSync(join(root, 'data', name))));
const [command, target] = process.argv.slice(2);
const safeId = (id) => /^[\w.-]+$/.test(id);
const catalogue = gz('catalog.json.gz');
const collector = gz('collector.json.gz');
const cards = new Map([...catalogue.cards, ...collector.cards].map((c) => [c.id, c]));
const manifest = gz('card-images.json.gz');
const covered = new Set(manifest.cards.map((c) => c.id));
const headers = { 'User-Agent': 'Rarityfolio-catalogue-build/1.0' };

async function download(url, file, check) {
  if (existsSync(file)) return true;
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { headers, signal: AbortSignal.timeout(30000) });
      if (r.status === 404) return false;
      if (!r.ok) throw Error('HTTP ' + r.status);
      const body = Buffer.from(await r.arrayBuffer());
      if (!check(body)) return false;
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file + '.part', body);
      renameSync(file + '.part', file);
      return true;
    } catch {
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  return false;
}
const isWebp = (b) => b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP';
const isAvif = (b) => b.toString('ascii', 4, 8) === 'ftyp';

if (command === 'fetch') {
  const staging = target;
  const corpusDir = readdirSync(join(staging, 'cardcorpus')).find((n) => n.startsWith('cardcorpus-dataset-'));
  const corpus = corpusDir ? loadCardCorpus(join(staging, 'cardcorpus', corpusDir, 'v1')) : null;
  const sets = new Map(catalogue.sets.map((s) => [s.id, s]));
  // TCGplayer products named by the catalogue (printing sources and market ids) lead to CardCorpus cards.
  const products = new Map();
  const addProduct = (card, product) => (products.get(card) || products.set(card, new Set()).get(card)).add(product);
  for (const p of catalogue.printings) {
    const m = /tcgplayer\.com\/product\/(\d+)$/.exec(p.source);
    if (m) addProduct(p.card_id, Number(m[1]));
  }
  for (const rows of Object.values(gz('market-ids.json.gz'))) for (const [card, , product] of rows) addProduct(card, product);
  const setKey = (name) => nameKey(String(name).replace(/trainer kit\s*[:(]?\s*/i, 'trainerkit').replace(/[()]/g, ''));
  const corpusSets = new Map();
  for (const s of corpus?.sets.values() || []) (corpusSets.get(setKey(s.name)) || corpusSets.set(setKey(s.name), []).get(setKey(s.name))).push(s);
  const corpusAliases = (set) => {
    const year = /McDonald's Collection (\d{4})/.exec(set.name)?.[1];
    if (year) return [...corpus.sets.values()].filter((s) => /mcdonald/.test(s.id) && s.id.endsWith(year));
    return set.id === 'exu' ? [corpus.sets.get('english/ex-unseen-forces')].filter(Boolean) : [];
  };
  function corpusPicture(card) {
    if (!corpus) return null;
    for (const product of products.get(card.id) || [])
      for (const hit of corpus.byProduct.get(product) || []) {
        const c = corpus.cards.get(hit.set + '|' + hit.card);
        if (c && numberKey(c.number?.short || c.id) === numberKey(card.number) && c.picture?.front?.image) return { ...c, set: hit.set };
      }
    const set = sets.get(card.set_id) || { id: card.set_id, name: card.set_id };
    for (const s of [...(corpusSets.get(setKey(set.name)) || []), ...corpusAliases(set)])
      for (const c of s.cards)
        if (numberKey(c.number?.short || c.id) === numberKey(card.number) && nameKey(c.name) === nameKey(card.name) && c.picture?.front?.image)
          return { ...c, set: s.id };
    return null;
  }
  const jobs = [...cards.values()].filter((c) => !covered.has(c.id) && safeId(c.id));
  const input = [];
  let next = 0;
  async function worker() {
    while (next < jobs.length) {
      const card = jobs[next++];
      if (card.image?.startsWith('https://img.cardcorpus.com/')) {
        // Cards added from CardCorpus carry their own picture address.
        const file = join(staging, 'card-originals', card.set_id, card.id + '.avif');
        if (await download(card.image, file, isAvif))
          input.push({ id: card.id, set_id: card.set_id, name: card.name, number: card.number, file, source: card.image, reference: card.source });
        continue;
      }
      if (card.image?.startsWith('https://assets.tcgdex.net/')) {
        const file = join(staging, 'card-originals', card.set_id, card.id + '.webp');
        if (await download(card.image, file, isWebp)) {
          input.push({ id: card.id, set_id: card.set_id, name: card.name, number: card.number, file, source: card.image, reference: card.source });
          continue;
        }
      }
      const picture = corpusPicture(card);
      if (!picture) continue;
      const url = 'https://img.cardcorpus.com/s1/960/' + picture.picture.front.image + '.avif';
      const file = join(staging, 'card-originals', card.set_id, card.id + '.avif');
      if (await download(url, file, isAvif))
        input.push({ id: card.id, set_id: card.set_id, name: card.name, number: card.number, file, source: url, reference: 'https://pokemon.cardcorpus.com/v1/sets/' + picture.set + '.json#' + encodeURIComponent(picture.id) });
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  input.sort((a, b) => (a.id < b.id ? -1 : 1));
  writeFileSync(join(staging, 'image-input.json'), JSON.stringify(input));
  console.log(jobs.length + ' cards without a front, ' + input.length + ' originals ready');
} else if (command === 'merge') {
  const added = JSON.parse(gunzipSync(readFileSync(join(target, 'card-images.json.gz')))).cards.filter((c) => !covered.has(c.id));
  const assets = join(target, 'assets', 'card-fronts');
  let copied = 0;
  for (const row of added)
    for (const path of [row.asset, row.asset.replace(/\.webp$/, '.thumb.webp')]) {
      const from = join(target, path.slice(1)),
        to = join(root, 'public', path.slice(1));
      if (!relative(assets, from).startsWith('..') && !existsSync(to)) {
        mkdirSync(dirname(to), { recursive: true });
        copyFileSync(from, to, constants.COPYFILE_FICLONE);
        copied++;
      }
    }
  const rows = [...manifest.cards, ...added].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const have = new Set(rows.map((r) => r.id));
  const known = new Map((manifest.missing || []).map((m) => [m.id, m]));
  const missing = [...cards.keys()]
    .filter((id) => !have.has(id))
    .sort()
    .map((id) => known.get(id) || { id, reason: safeId(id) ? 'no_source_image' : 'unsafe_asset_id' });
  const version = createHash('sha256').update(JSON.stringify(rows)).digest('hex').slice(0, 20);
  writeFileSync(join(root, 'data', 'card-images.json.gz'), gzipSync(JSON.stringify({ version, cards: rows, missing })));
  console.log(added.length + ' rows added, ' + copied + ' files copied, ' + missing.length + ' cards documented without a front');
} else if (command === 'logos') {
  // One logo per set without a local one: TCGdex logo, TCGdex symbol, CardCorpus logo, CardCorpus symbol.
  const staging = target;
  const corpusDir = readdirSync(join(staging, 'cardcorpus')).find((n) => n.startsWith('cardcorpus-dataset-'));
  const corpus = corpusDir ? loadCardCorpus(join(staging, 'cardcorpus', corpusDir, 'v1')) : null;
  const featured = JSON.parse(readFileSync(join(root, 'public/assets/featured.json'), 'utf8')).logos;
  const byName = new Map([...(corpus?.sets.values() || [])].map((s) => [nameKey(s.name), s]));
  const alias = { exu: 'english/ex-unseen-forces', '2011bw': 'english/mcdonald-s-black-white-2011', '2014xy': 'english/mcdonald-s-xy-2014', '2017sm': 'english/mcdonald-s-sun-moon-2017', sma: 'english/hidden-fates' };
  const out = [],
    without = [];
  for (const s of catalogue.sets) {
    if (featured[s.id]) continue;
    const api = join(staging, 'tcgdex-api', s.id + '.json');
    const live = existsSync(api) ? JSON.parse(readFileSync(api, 'utf8')) : {};
    const c = s.id.startsWith('cc-')
      ? corpus?.sets.get('english/' + s.id.slice(3))
      : alias[s.id] ? corpus?.sets.get(alias[s.id]) : byName.get(nameKey(s.name));
    const candidates = [
      live.logo && { url: live.logo + '.webp', kind: 'logo', reference: 'https://api.tcgdex.net/v2/en/sets/' + s.id },
      live.symbol && { url: live.symbol + '.webp', kind: 'symbol', reference: 'https://api.tcgdex.net/v2/en/sets/' + s.id },
      c?.logo && { url: 'https://img.cardcorpus.com/s1/480/' + c.logo + '.avif', kind: 'logo', reference: 'https://pokemon.cardcorpus.com/v1/sets/' + c.id + '.json' },
      c?.symbol && { url: 'https://img.cardcorpus.com/s1/240/' + c.symbol + '.avif', kind: 'symbol', reference: 'https://pokemon.cardcorpus.com/v1/sets/' + c.id + '.json' },
    ].filter(Boolean);
    let got = null;
    for (const candidate of candidates) {
      // One file per source address, so a kept file always matches the source recorded for it.
      const base = join(staging, 'logos', s.id + '-' + createHash('sha256').update(candidate.url).digest('hex').slice(0, 10));
      if (await download(candidate.url, base + '.webp', isWebp)) got = { file: base + '.webp', ...candidate };
      else if (await download(candidate.url, base + '.avif', isAvif)) got = { file: base + '.avif', ...candidate };
      if (got) break;
    }
    if (got) out.push({ id: s.id, file: got.file, source: got.url, reference: got.reference, kind: got.kind });
    else without.push(s.id);
  }
  writeFileSync(join(staging, 'logo-input.json'), JSON.stringify(out));
  console.log(out.length + ' logos ready; without any published logo: ' + without.join(' '));
} else throw Error('Usage: node scripts/fetch-card-originals.mjs fetch STAGING_DIR | merge OUTPUT_DIR | logos STAGING_DIR');
