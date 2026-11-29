// TCGplayer product ids for catalogue printings.
//
//   node --expose-internals scripts/build-market-ids.cjs DATA_DIR [--tcgcsv TCGCSV_DIR] [--series all|v1]
//     [--catalog data/catalog.json.gz] [--out-dir data]
//
// data/market-ids.json.gz keeps its original shape, {group: [[card_id, variant, product]]}, for
// printings without an edition (variant Normal, Holo or Reverse; TCGplayer subtype Normal,
// Holofoil or Reverse Holofoil). Printings with an edition (1st Edition, Unlimited, Shadowless,
// stamps, foils) are written to data/market-ids-exact.json.gz as
// {group: [[printing_id, product, subtype]]}, only where the TCGCSV snapshot lists exactly one
// fitting subtype for the product and no other printing claims the same product and subtype.
const { readFileSync, readdirSync, existsSync, writeFileSync } = require('node:fs'),
  { join } = require('node:path'),
  { gzipSync, gunzipSync } = require('node:zlib');
const { read, v1Series, seriesIn } = require('./tcgdex-literals.cjs');
const { loadTcgcsv } = require('./catalog-sources.cjs');
const argv = process.argv.slice(2),
  positional = [],
  options = {};
for (let i = 0; i < argv.length; i++)
  if (argv[i].startsWith('--')) options[argv[i].slice(2)] = argv[++i];
  else positional.push(argv[i]);
const dir = positional[0];
if (!dir) throw Error('Pass the extracted TCGdex data directory');
const tcgcsv = loadTcgcsv(options.tcgcsv);
const out = options['out-dir'] || 'data';
const catalogue = JSON.parse(gunzipSync(readFileSync(options.catalog || 'data/catalog.json.gz')));
const printingIds = new Set(catalogue.printings.map((p) => p.id));
const plainName = { normal: 'Normal', holo: 'Holo', reverse: 'Reverse' };
const mapping = {},
  exact = {},
  claims = new Map();
const groupOf = (product, declared) => tcgcsv?.products.get(product)?.group || declared;
const groups = options.series === 'v1' ? v1Series : seriesIn(dir);
for (const group of groups)
  for (const entry of readdirSync(join(dir, group)).filter((n) => n.endsWith('.ts'))) {
    const base = join(dir, group, entry.slice(0, -3));
    if (!existsSync(base)) continue;
    const set = read(base + '.ts'),
      gid = set.thirdParty?.tcgplayer;
    if (!set.name?.en) continue;
    if (gid) mapping[gid] ||= [];
    for (const file of readdirSync(base).filter((n) => n.endsWith('.ts'))) {
      const card = read(join(base, file));
      if (!card.name?.en || !Array.isArray(card.variants)) continue;
      const cardId = set.id + '-' + file.slice(0, -3);
      for (const print of card.variants) {
        const product = print.thirdParty?.tcgplayer;
        if (!product || (print.languages && !print.languages.includes('en'))) continue;
        const variant = plainName[print.type];
        const plain =
          !print.foil && !print.stamp?.length && !print.subtype && print.size !== 'jumbo';
        if (plain) {
          // Original rule of catalogue v1: keyed by the set's declared TCGplayer group.
          if (variant && gid) mapping[gid].push([cardId, variant, product]);
          continue;
        }
        if (!tcgcsv || !variant) continue;
        // Rebuild the catalogue printing id of this TCGdex variant.
        const id = findPrinting(cardId, print);
        if (!id) continue;
        const subtypes = tcgcsv.subtypes.get(product);
        if (!subtypes) continue;
        const first = print.stamp?.includes('1st-edition');
        const wanted = first
          ? { holo: ['1st Edition Holofoil'], normal: ['1st Edition'] }[print.type] || []
          : { normal: ['Normal', 'Unlimited'], holo: ['Holofoil', 'Unlimited Holofoil'], reverse: ['Reverse Holofoil'] }[print.type];
        const fit = wanted.filter((s) => subtypes.has(s));
        if (fit.length !== 1) continue;
        const key = product + ':' + fit[0];
        claims.set(key, [...(claims.get(key) || []), [groupOf(product, gid), id, product, fit[0]]]);
      }
    }
  }
// Catalogue printings created from TCGplayer product subtypes carry the product in their source.
if (options.series !== 'v1')
  for (const p of catalogue.printings) {
    const m = /^https:\/\/www\.tcgplayer\.com\/product\/(\d+)$/.exec(p.source);
    if (!m || p.edition || !['Normal', 'Holo', 'Reverse'].includes(p.variant)) continue;
    const product = Number(m[1]),
      gid = groupOf(product, null);
    if (!gid) continue;
    (mapping[gid] ||= []).push([p.card_id, p.variant, product]);
  }
// CardCorpus printings name their TCGplayer product and subtype ("reverse-holofoil").
const subtypeSlug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
if (options.series !== 'v1' && tcgcsv)
  for (const p of catalogue.printings) {
    if (!p.tcgplayer?.product) continue;
    const { product, subtype } = p.tcgplayer;
    const name = [...(tcgcsv.subtypes.get(product)?.keys() || [])].find((n) => subtypeSlug(n) === subtype);
    const gid = groupOf(product, null);
    if (!name || !gid) continue;
    const standard = { Normal: 'Normal', Holo: 'Holofoil', Reverse: 'Reverse Holofoil' }[p.variant];
    if (!p.edition && standard === name) (mapping[gid] ||= []).push([p.card_id, p.variant, product]);
    else {
      const key = product + ':' + name;
      claims.set(key, [...(claims.get(key) || []), [gid, p.id, product, name]]);
    }
  }
// Printing ids follow build-catalog.cjs: card:variant:edition. Only an existing id is used.
function findPrinting(cardId, print) {
  const stamps = print.stamp || [];
  const details = [print.type, ...stamps.filter((s) => s !== '1st-edition')];
  if (print.foil) details.push(print.foil);
  if (print.size && print.size !== 'standard') details.push(print.size);
  if (print.subtype) details.push(print.subtype);
  const candidates = stamps.includes('1st-edition')
    ? [['1st Edition', details.join(' · ')]]
    : stamps.length
      ? [['Stamped', details.join(' · ')]]
      : [[plainName[print.type], details.slice(1).join(' · ')]];
  for (const [variant, edition] of candidates) {
    const id = [cardId, variant, edition].join(':');
    if (printingIds.has(id)) return id;
  }
  return null;
}
const plainClaims = new Set();
for (const rows of Object.values(mapping))
  for (const [, variant, product] of rows)
    plainClaims.add(product + ':' + { Normal: 'Normal', Holo: 'Holofoil', Reverse: 'Reverse Holofoil' }[variant]);
let dropped = 0;
for (const [key, rows] of claims) {
  if (rows.length !== 1 || plainClaims.has(key)) {
    dropped += rows.length;
    continue;
  }
  const [gid, id, product, subtype] = rows[0];
  (exact[gid] ||= []).push([id, product, subtype]);
}
writeFileSync(join(out, 'market-ids.json.gz'), gzipSync(JSON.stringify(mapping)));
if (options.series !== 'v1') writeFileSync(join(out, 'market-ids-exact.json.gz'), gzipSync(JSON.stringify(exact)));
console.log(
  Object.keys(mapping).length,
  Object.values(mapping).flat().length,
  'exact',
  Object.values(exact).flat().length,
  'ambiguous',
  dropped,
);
