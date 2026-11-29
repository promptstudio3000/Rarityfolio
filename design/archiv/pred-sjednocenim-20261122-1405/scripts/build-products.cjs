// Sealed English products from a TCGCSV snapshot (TCGplayer category 3).
//
//   node --expose-internals scripts/build-products.cjs TCGDEX_DATA_DIR TCGCSV_DIR [--out data/catalog-products.json.gz]
//
// Products already described in data/products.json.gz or data/origin-products.json are left to
// those files. Code cards, cases, displays and TCGplayer-assembled sets are not retail products of
// their own and are skipped. Contents are recorded only where a source states them: the product
// name ("<Set> Booster Pack" is one booster of that set), TCGplayer's product text for booster
// boxes, Elite Trainer Boxes, booster bundles and Build & Battle boxes, and the promo cards a
// CardCorpus distribution lists for the same product (--cardcorpus DIR). Other contents stay `unknown`.
const { readFileSync, readdirSync, existsSync, writeFileSync } = require('node:fs'),
  { join } = require('node:path'),
  { gzipSync, gunzipSync } = require('node:zlib');
const { read, seriesIn } = require('./tcgdex-literals.cjs');
const { loadTcgcsv, loadCardCorpus, nameKey, numberKey } = require('./catalog-sources.cjs');
const argv = process.argv.slice(2),
  positional = [],
  options = {};
for (let i = 0; i < argv.length; i++)
  if (argv[i].startsWith('--')) options[argv[i].slice(2)] = argv[++i];
  else positional.push(argv[i]);
const [dir, tcgcsvDir] = positional;
const tcgcsv = loadTcgcsv(tcgcsvDir);
const corpus = loadCardCorpus(options.cardcorpus);
if (!dir || !tcgcsv) throw Error('Usage: node --expose-internals scripts/build-products.cjs TCGDEX_DATA_DIR TCGCSV_DIR [--out file]');
const catalogue = JSON.parse(gunzipSync(readFileSync('data/catalog.json.gz')));
const catalogueSets = new Map(catalogue.sets.map((s) => [s.id, s]));
const cardsPerSet = new Map();
for (const c of catalogue.cards) cardsPerSet.set(c.set_id, (cardsPerSet.get(c.set_id) || 0) + 1);

// TCGplayer group → catalogue set, from the set records of the same TCGdex revision.
const groupSets = new Map();
for (const group of seriesIn(dir))
  for (const entry of readdirSync(join(dir, group)).filter((n) => n.endsWith('.ts'))) {
    if (!existsSync(join(dir, group, entry.slice(0, -3)))) continue;
    const set = read(join(dir, group, entry));
    const gid = set.thirdParty?.tcgplayer;
    if (!gid || !catalogueSets.has(set.id)) continue;
    groupSets.set(gid, [...(groupSets.get(gid) || []), set.id]);
  }
// A group shared by a main set and its subset belongs to the larger set.
const setOfGroup = (gid) =>
  (groupSets.get(gid) || []).sort((a, b) => (cardsPerSet.get(b) || 0) - (cardsPerSet.get(a) || 0))[0] || '';

const known = new Set();
for (const p of JSON.parse(gunzipSync(readFileSync('data/products.json.gz'))).products)
  known.add(p.details?.market_id);
if (existsSync('data/origin-products.json'))
  for (const p of JSON.parse(readFileSync('data/origin-products.json', 'utf8')).products)
    known.add(p.details?.market_id);

const skip = [
  /^code card/i,
  /\bcases?\b/i,
  /\[set of \d+\]|\(set of \d+\)|\bset of \d+\b/i,
  /art bundle/i,
  /\bdisplay\b/i,
  /\bbundle of \d+\b/i,
  /^digital\b/i,
];
const skipGroups = new Set(['League & Championship Cards']);
const kinds = [
  [/pok[eé]mon center elite trainer box/i, 'Pokémon Center Elite Trainer Box'],
  [/elite trainer box/i, 'Elite Trainer Box'],
  [/half booster box/i, 'Half Booster Box'],
  [/booster box/i, 'Booster Box'],
  [/booster bundle/i, 'Booster Bundle'],
  [/build (&|and) battle stadium/i, 'Build & Battle Stadium'],
  [/build (&|and) battle box/i, 'Build & Battle Box'],
  [/sleeved booster/i, 'Sleeved Booster'],
  [/booster pack/i, 'Booster Pack'],
  [/premium checklane blister/i, 'Premium Checklane Blister'],
  [/(3|three)[- ]pack blister/i, 'Three Pack Blister'],
  [/blister/i, 'Blister'],
  [/mini tins?\b/i, 'Mini Tin'],
  [/\btins?\b/i, 'Tin'],
  [/world championships? deck/i, 'World Championships Deck'],
  [/league battle deck/i, 'League Battle Deck'],
  [/battle deck/i, 'Battle Deck'],
  [/theme deck/i, 'Theme Deck'],
  [/trainer kit/i, 'Trainer Kit'],
  [/starter (deck|set)/i, 'Starter Deck'],
  [/\bdecks?\b/i, 'Deck'],
  [/ultra[- ]premium collection/i, 'Ultra-Premium Collection'],
  [/premium figure collection/i, 'Premium Figure Collection'],
  [/premium collection/i, 'Premium Collection'],
  [/special collection/i, 'Special Collection'],
  [/poster collection/i, 'Poster Collection'],
  [/binder collection/i, 'Binder Collection'],
  [/tech sticker collection/i, 'Tech Sticker Collection'],
  [/figure collection/i, 'Figure Collection'],
  [/collection/i, 'Collection Box'],
  [/trainer box/i, 'Trainer Box'],
  [/fun pack/i, 'Fun Pack'],
  [/collector'?s? chest/i, 'Collector Chest'],
  [/prerelease (kit|pack|box)/i, 'Prerelease Kit'],
  [/prize pack series/i, 'Prize Pack'],
  [/(poster|sampling|preview|mini|promo|match & battle|creator) pack|pop series \d+ pack|\b2-pack\b/i, 'Promo Pack'],
  [/launch kit/i, 'Prerelease Kit'],
  [/battle stadium/i, 'Deck'],
  [/commemoration set|showcase/i, 'Collection Box'],
  [/\bbundle\b/i, 'Bundle'],
  [/calendar/i, 'Holiday Calendar'],
  [/\bbox\b/i, 'Collection Box'],
];
const day = (value) => (/^\d{4}-\d{2}-\d{2}/.test(value || '') ? value.slice(0, 10) : '');
const main = new Set(['Booster Box', 'Half Booster Box', 'Elite Trainer Box', 'Pokémon Center Elite Trainer Box', 'Booster Bundle', 'Build & Battle Box']);
const plainText = (html) =>
  String(html)
    .replace(/<br\s*\/?>|<\/(li|p|div)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#39;|&rsquo;|&#8217;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&mdash;|&#8212;/g, '—')
    .replace(/&eacute;/g, 'é')
    .replace(/[ \t]+/g, ' ');
// Items TCGplayer lists after "contains:", "comes with:" or "you'll find:", and the booster count.
function describedContents(text) {
  const t = plainText(text);
  const lead = /(contains|comes with|you['’]ll find|includes?)\s*:/i.exec(t);
  const items = lead
    ? t
        .slice(lead.index + lead[0].length)
        .split(/\s*(?:•|\n+\s*[-–]?|\s-\s(?=\d|An?\s))\s*/)
        .map((x) => x.trim().replace(/\s+/g, ' ').replace(/[.;]$/, ''))
        .filter((x) => /^(\d+|an?|one|two|three|four)\b/i.test(x) && x.length <= 140)
        .slice(0, 12)
    : [];
  const packs = [...t.matchAll(/(\d{1,2})\s+(?:x\s+)?((?:[\p{Lu}&-][\p{L}\p{N}'’:&.—-]*\s+){0,8}?)booster packs?\b/giu)].map((m) => ({ count: Number(m[1]), named: m[2].trim() }));
  const counts = [...new Set(packs.map((x) => x.count))];
  return { items, packs: counts.length === 1 ? packs[0] : null, sentence: counts.length === 1 ? packs[0].count + ' booster packs' : '' };
}
// Promo cards of CardCorpus product distributions, matched to a product by its words: every word of
// the distribution name is in the product name, the product adds at most three, and only one fits.
const stop = new Set(['the', 'and', 'of', 'pokemon', 'tcg', 'a', 'with', 'exclusive', 'box']);
const words = (value) =>
  new Set(
    String(value)
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/[^a-z0-9]+/g, ' ')
      .split(' ')
      .filter((w) => w && !stop.has(w)),
  );
const distributions = new Map(); // product id → distribution
function loadDistributions(candidates) {
  if (!corpus) return;
  const base = join(options.cardcorpus, 'distributions');
  const list = JSON.parse(readFileSync(join(options.cardcorpus, 'distributions.json'), 'utf8')).distributions;
  const pw = candidates.map((p) => [p, words(p.name)]);
  for (const d of list) {
    if (d.category !== 'product_promotion' || !d.catalogs?.includes('english')) continue;
    const w = words(d.name);
    if (w.size < 2) continue;
    const fit = pw.filter(([, x]) => [...w].every((t) => x.has(t)) && [...x].filter((t) => !w.has(t)).length <= 3);
    const exact = fit.filter(([, x]) => [...x].every((t) => w.has(t)));
    const pick = exact.length === 1 ? exact : fit;
    if (pick.length !== 1 || distributions.has(pick[0][0].id)) continue;
    const file = join(base, d.id + '.json');
    if (existsSync(file)) distributions.set(pick[0][0].id, JSON.parse(readFileSync(file, 'utf8')));
  }
}
// Catalogue card and printing of a CardCorpus variant: by TCGplayer product, else by set name and number.
const gz = (name) => JSON.parse(gunzipSync(readFileSync(join('data', name))));
const printingIds = new Set(catalogue.printings.map((x) => x.id));
const byProduct = new Map();
const note = (product, card) => (byProduct.get(product) || byProduct.set(product, new Set()).get(product)).add(card);
for (const rows of Object.values(gz('market-ids.json.gz'))) for (const [card, , product] of rows) note(product, card);
const exactRows = new Map();
for (const rows of Object.values(gz('market-ids-exact.json.gz')))
  for (const [id, product, subtype] of rows) {
    exactRows.set(product + ':' + subtype, id);
    note(product, id.split(':')[0]);
  }
const setByName = new Map(catalogue.sets.map((x) => [nameKey(x.name), x.id]));
const cardBySetNumber = new Map(catalogue.cards.map((c) => [c.set_id + '|' + numberKey(c.number), c]));
const cardNames = new Map(catalogue.cards.map((c) => [c.id, c.name]));
function catalogued(v) {
  if (!v.set?.startsWith('english/')) return null;
  const link = corpus.variantLinks.get(v.set + '|' + v.id + '|' + v.variant?.id);
  if (link) {
    const name = [...(tcgcsv.subtypes.get(link.product)?.keys() || [])].find((n) => n.toLowerCase().replace(/[^a-z0-9]+/g, '-') === link.subtype);
    const printing = name && exactRows.get(link.product + ':' + name);
    if (printing) return { card_id: printing.split(':')[0], printing_id: printing };
    const cardsOf = [...(byProduct.get(link.product) || [])];
    if (cardsOf.length === 1) {
      const variant = { Normal: 'Normal', Holofoil: 'Holo', 'Reverse Holofoil': 'Reverse' }[name];
      const plain = variant && cardsOf[0] + ':' + variant + ':';
      return { card_id: cardsOf[0], ...(plain && printingIds.has(plain) ? { printing_id: plain } : {}) };
    }
  }
  const setId = setByName.get(nameKey(corpus.sets.get(v.set)?.name || ''));
  const card = setId && cardBySetNumber.get(setId + '|' + numberKey(v.number?.short || v.id));
  return card && nameKey(card.name).startsWith(nameKey(v.name).slice(0, 6)) ? { card_id: card.id } : null;
}
const products = [],
  skipped = { known: 0, excluded: 0, unclassified: 0 },
  unclassified = [];
for (const p of tcgcsv.sealed) {
  const group = tcgcsv.groups.get(p.group);
  if (known.has(p.id)) {
    skipped.known++;
    continue;
  }
  if (skipGroups.has(group?.name) || skip.some((r) => r.test(p.name))) {
    skipped.excluded++;
    continue;
  }
  const kind =
    group?.name === 'World Championship Decks'
      ? 'World Championships Deck'
      : kinds.find(([r]) => r.test(p.name))?.[1];
  if (!kind) {
    skipped.unclassified++;
    unclassified.push(p.name);
    continue;
  }
  const set_id = setOfGroup(p.group);
  const set = catalogueSets.get(set_id);
  const details = {
    market_id: p.id,
    market_group: p.group,
    image_source: p.image,
    contents: [],
    packs: [],
    pool_sets: [],
    guaranteed: [],
    contents_status: 'unknown',
  };
  // "<Set> Booster Pack" and "<Set> Sleeved Booster Pack" state their own contents.
  if (set && ['Booster Pack', 'Sleeved Booster'].includes(kind)) {
    const plain = nameKey(
      p.name.replace(/^((Pokemon|XY|SM|Sun & Moon|Sword & Shield|SWSH|Scarlet & Violet|SV|Black & White|BW|HGSS|Diamond & Pearl|DP|Platinum|EX|Mega Evolution|ME)\s*[-:]?\s+)+/i, ''),
    );
    if ([nameKey(set.name + ' Booster Pack'), nameKey(set.name + ' Sleeved Booster Pack')].includes(plain)) {
      details.contents = ['1 × ' + set.name + ' booster pack'];
      details.packs = [{ set_id, count: 1 }];
      details.pool_sets = [set_id];
      details.contents_status = 'name';
    }
  }
  if (main.has(kind) && p.text) {
    const found = describedContents(p.text);
    const named = found.packs?.named ? nameKey(found.packs.named) : '';
    if (found.items.length || found.sentence) {
      details.contents = found.items.length ? found.items : [found.sentence];
      details.contents_status = 'tcgplayer';
      // The boosters count toward the set only when the text names that set or no other.
      if (set && found.packs && (!named || named.includes(nameKey(set.name)))) {
        details.packs = [{ set_id, count: found.packs.count }];
        details.pool_sets = [set_id];
      }
    }
  }
  products.push({
    id: 'tcg-' + p.id,
    name: p.name,
    kind,
    set_id,
    released: day(p.released) || day(group?.publishedOn),
    image: p.image,
    source: p.url,
    details,
  });
}
// A Build & Battle box holds one of several listed promos, so its promos are not guaranteed contents.
loadDistributions(products.filter((p) => main.has(p.kind) && p.kind !== 'Build & Battle Box'));
let promos = 0;
for (const p of products) {
  const d = distributions.get(p.id);
  if (!d) continue;
  const url = 'https://pokemon.cardcorpus.com/v1/distributions/' + encodeURIComponent(d.id) + '.json';
  const seenPromo = new Set();
  for (const v of d.variants || []) {
    // Error and test prints a distribution mentions are not what the box guarantees.
    if (/error|test/i.test(v.variant?.name || '')) continue;
    const hit = catalogued(v);
    if (!hit || seenPromo.has(hit.printing_id || hit.card_id)) continue;
    seenPromo.add(hit.printing_id || hit.card_id);
    const label = v.variant?.name && v.variant.name !== 'Standard' ? ' · ' + v.variant.name : '';
    p.details.guaranteed.push({ name: (cardNames.get(hit.card_id) || v.name) + label, ...hit, source: url });
    promos++;
  }
  if (p.details.guaranteed.length && p.details.contents_status === 'unknown') {
    p.details.contents = p.details.guaranteed.map((g) => 'Promo card: ' + g.name);
    p.details.contents_status = 'promo';
    p.details.contents_source = url;
  }
}
products.sort((a, b) => (a.id < b.id ? -1 : 1));
// The version follows the content, so the seed refreshes products whenever a record changes.
const version =
  'tcgcsv-' +
  tcgcsv.updated.slice(0, 10) +
  '-' +
  products.length +
  '-' +
  require('node:crypto').createHash('sha256').update(JSON.stringify(products)).digest('hex').slice(0, 8);
const out = options.out || 'data/catalog-products.json.gz';
writeFileSync(
  out,
  gzipSync(
    JSON.stringify({
      version,
      source: 'TCGCSV snapshot of TCGplayer category 3, ' + tcgcsv.updated,
      products,
    }),
  ),
);
const byKind = {};
for (const p of products) byKind[p.kind] = (byKind[p.kind] || 0) + 1;
const status = {};
for (const p of products) status[p.details.contents_status] = (status[p.details.contents_status] || 0) + 1;
console.log(version, products.length, JSON.stringify(skipped), JSON.stringify(byKind), 'contents', JSON.stringify(status), 'promo cards', promos);
if (options.unclassified) writeFileSync(options.unclassified, unclassified.join('\n'));
