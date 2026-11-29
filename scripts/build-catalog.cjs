// Build data/catalog.json.gz from a TCGdex cards-database revision.
//
//   node --expose-internals scripts/build-catalog.cjs DATA_DIR EN_SET_INDEX REVISION \
//     [--tcgcsv TCGCSV_DIR] [--cardcorpus CARDCORPUS_V1_DIR] [--series all|v1] [--report FILE] [--out FILE]
//
// DATA_DIR is `data` of the pinned cards-database revision, EN_SET_INDEX holds the English API
// response of each set as `<id>.json`. TCGdex printings are used as recorded. Cards whose
// TCGdex record lists no printing get printings only from explicit external records:
// TCGplayer product subtypes (TCGCSV snapshot) and CardCorpus variants. Disagreements and
// stamped or special variants become review rows; they are never offered as printings.
const { readFileSync, readdirSync, existsSync, writeFileSync } = require('node:fs'),
  { join } = require('node:path'),
  { gzipSync, gunzipSync } = require('node:zlib');
const { read, v1Series, seriesIn } = require('./tcgdex-literals.cjs');
const { loadTcgcsv, loadCardCorpus, cardCorpusUrl, numberKey, nameKey } = require('./catalog-sources.cjs');

const argv = process.argv.slice(2),
  positional = [],
  options = {};
for (let i = 0; i < argv.length; i++)
  if (argv[i].startsWith('--')) options[argv[i].slice(2)] = argv[++i];
  else positional.push(argv[i]);
const [dir, indexDir, revision] = positional;
if (!dir || !indexDir || !/^([0-9a-f]{40})$/.test(revision || ''))
  throw Error(
    'Usage: node --expose-internals scripts/build-catalog.cjs extracted-data en-set-index git-commit [--tcgcsv dir] [--cardcorpus dir] [--series all|v1] [--report file]',
  );
const groupsToRead = options.series === 'v1' ? v1Series : seriesIn(dir);
const tcgcsv = loadTcgcsv(options.tcgcsv);
const corpus = loadCardCorpus(options.cardcorpus);
const evidence = (...parts) =>
  'https://github.com/tcgdex/cards-database/blob/' +
  revision +
  '/data/' +
  parts.map(encodeURIComponent).join('/');
const readGz = (path) => JSON.parse(gunzipSync(readFileSync(path)));

// The supplemental TCG Collector catalogue owns its cards and printings (bindings point at them).
// Its records are repeated here verbatim so both imports agree on every shared row.
const collector = existsSync('data/collector.json.gz')
  ? readGz('data/collector.json.gz')
  : { sets: [], cards: [], printings: [] };
const collectorSets = new Map(collector.sets.map((s) => [s.id, s]));
// Local set logos with provenance (scripts/build-set-logos.py) for sets outside catalogue v1.
const setLogos = existsSync('data/set-logos.json')
  ? JSON.parse(readFileSync('data/set-logos.json', 'utf8')).sets
  : {};
// Verified release dates from the History timeline (scripts/build-history.mjs) win over TCGdex.
const releaseDates = existsSync('data/release-dates.json')
  ? JSON.parse(readFileSync('data/release-dates.json', 'utf8')).sets
  : {};
const collectorCards = new Map(collector.cards.map((c) => [c.id, c]));
const strip = (row, keys) => Object.fromEntries(keys.filter((k) => k in row).map((k) => [k, row[k]]));
const setKeys = ['id', 'name', 'code', 'series', 'released', 'logo', 'source'],
  cardKeys = ['id', 'set_id', 'name', 'number', 'rarity', 'type', 'image', 'source'];

const claims = new Map(),
  cardIndex = [];
const claim = (product, cardId) => {
  if (!product) return;
  if (!claims.has(product)) claims.set(product, new Set());
  claims.get(product).add(cardId);
};
const sets = [],
  cards = [],
  printings = [],
  reviews = [],
  duplicates = [],
  seen = new Set(),
  coverage = [];
const tcgpSubtype = { Normal: 'Normal', Holofoil: 'Holo', 'Reverse Holofoil': 'Reverse' };
const family = (variant) =>
  ({ Normal: 'Normal', Holo: 'Holo', Cosmos: 'Holo', Reverse: 'Reverse', 'Cosmos Reverse': 'Reverse' })[
    variant
  ];

// CardCorpus finish of a standard or parallel variant → [variant, edition].
function corpusPrinting(v) {
  if (v.material || v.errorState || v.edition || v.serialCode || v.eReaderStrip) return null;
  if (!['standard', 'parallel'].includes(v.role)) return null;
  const f = v.finish;
  let printing = null;
  if (f === 'non_holo') printing = ['Normal', ''];
  else if (f === 'holo') printing = ['Holo', ''];
  else if (f === 'reverse_holo') printing = ['Reverse', ''];
  else if (f === 'cosmos_holo') printing = ['Cosmos', ''];
  else if (f === 'reverse_cosmos_holo') printing = ['Cosmos Reverse', ''];
  else if (f && /^reverse_[a-z_]+_holo$/.test(f))
    printing = ['Reverse', f.slice(8, -5).replace(/_/g, '-')];
  else if (f && /^[a-z_]+_holo$/.test(f))
    printing = v.role === 'standard' ? ['Holo', ''] : ['Holo', f.slice(0, -5).replace(/_/g, '-')];
  if (!printing) return null;
  if (!v.stamp) return printing;
  // Only the two well-defined prerelease stamps are named; other stamps need review.
  const stamped = { prerelease: 'Prerelease', staff_prerelease: 'Prerelease Staff' }[v.stamp];
  return stamped ? [stamped, printing[0].toLowerCase()] : null;
}
function corpusCard(products) {
  if (!corpus) return null;
  const found = new Map();
  for (const p of products)
    for (const hit of corpus.byProduct.get(p) || []) found.set(hit.set + '|' + hit.card, hit);
  if (found.size !== 1) return null;
  const [hit] = found.values();
  return corpus.cards.get(hit.set + '|' + hit.card) || null;
}

// TCGplayer groups whose name starts with the set name ("Hidden Fates: Shiny Vault").
const namedGroupCache = new Map();
function namedGroups(name) {
  if (!tcgcsv) return [];
  if (!namedGroupCache.has(name)) {
    const want = nameKey(name);
    namedGroupCache.set(
      name,
      want.length < 4
        ? []
        : [...tcgcsv.groups.values()]
            .filter((g) => nameKey(g.name.replace(/^(SM|XY|BW|SWSH\d*|SV\d*|ME\d*)\s*[-:]\s*/, '')).startsWith(want))
            .map((g) => g.groupId),
    );
  }
  return namedGroupCache.get(name);
}
// Stamped, special and jumbo CardCorpus variants with a known finish → [variant, edition].
// The finish comes from CardCorpus or, where it records none, from the TCGplayer subtype of the
// same variant. A special variant without a stamp is left to review: what sets it apart is unknown.
const subtypeFinish = { normal: 'non_holo', holofoil: 'holo', 'reverse-holofoil': 'reverse_holo' };
const stampSlug = (value) => String(value).replace(/_stamp$/, '').replace(/_/g, '-');
function corpusExtraPrinting(v, link) {
  if (v.material || v.errorState || v.edition || v.serialCode || v.eReaderStrip) return null;
  if (!['standard', 'parallel', 'special', 'oversized'].includes(v.role)) return null;
  const f = v.finish || subtypeFinish[link?.subtype];
  let base = null; // [variant, finish word, foil detail]
  if (f === 'non_holo') base = ['Normal', 'normal', ''];
  else if (f === 'holo') base = ['Holo', 'holo', ''];
  else if (f === 'reverse_holo') base = ['Reverse', 'reverse', ''];
  else if (f === 'cosmos_holo') base = ['Cosmos', 'holo', 'cosmos'];
  else if (f === 'reverse_cosmos_holo') base = ['Cosmos Reverse', 'reverse', 'cosmos'];
  else if (f && /^reverse_[a-z_]+_holo$/.test(f)) base = ['Reverse', 'reverse', stampSlug(f.slice(8, -5))];
  else if (f && /^[a-z_]+_holo$/.test(f)) base = ['Holo', 'holo', stampSlug(f.slice(0, -5))];
  if (!base) return null;
  const jumbo = v.role === 'oversized' ? 'jumbo' : '';
  if (v.stamp) {
    const named = { prerelease: 'Prerelease', staff_prerelease: 'Prerelease Staff' }[v.stamp];
    if (named) return [named, [base[0].toLowerCase(), jumbo].filter(Boolean).join(' · ')];
    return ['Stamped', [base[1], stampSlug(v.stamp), base[2], jumbo].filter(Boolean).join(' · ')];
  }
  // Without a stamp the printing is named by its finish; Cosmos is a variant of its own.
  const detail = base[0].startsWith('Cosmos') ? '' : base[2];
  if (jumbo) return [base[0], [detail, jumbo].filter(Boolean).join(' · ')];
  // A special variant that differs from the standard one only by its finish (a blister's cosmos holo).
  const differs = Object.keys(v.differsFromStandard || {});
  if (v.role === 'special' && differs.length === 1 && differs[0] === 'finish') return [base[0], detail];
  return null;
}
// A TCGdex set's card in the CardCorpus set of the same name, by number and name.
const corpusSetByName = new Map();
function corpusCardBySet(setName, number, name) {
  if (!corpus) return null;
  if (!corpusSetByName.size) for (const s of corpus.sets.values()) corpusSetByName.set(nameKey(s.name), s);
  const s = corpusSetByName.get(nameKey(setName));
  const hits = (s?.cards || []).filter(
    (c) => numberKey(c.number?.short || c.id) === numberKey(number) && nameKey(c.name).startsWith(nameKey(name)),
  );
  return hits.length === 1 ? { ...hits[0], set: s.id } : null;
}
// TCGplayer lists stamped versions of a promo as separate products: "Volcarona - BW40 (Prerelease)"
// next to "... [Staff]". The one product without a qualifier is the card's plain printing.
function plainProduct(ids) {
  const plain = ids.filter((pid) => !/[([]/.test(tcgcsv.products.get(pid)?.name.replace(/\s+-\s+[\w/]+$/, '') || '('));
  return plain.length === 1 ? plain[0] : null;
}
// Printings for a card whose TCGdex record has none, from explicit external records only.
function externalPrintings(id, setRow, setGroup, card, number, source) {
  if (!tcgcsv && !corpus) return { printings: [], reviews: [], products: [], corpus: null };
  const ids = new Set();
  const declared = card.thirdParty?.tcgplayer;
  if (declared && tcgcsv?.products.has(declared)) ids.add(declared);
  else if (tcgcsv) {
    // The declared TCGplayer group first; groups named after the set only when it has no match.
    for (const gids of [setGroup ? [setGroup] : [], namedGroups(setRow.name)]) {
      for (const pid of tcgcsv.matchCard(gids, number, card.name.en)) ids.add(pid);
      if (ids.size) break;
    }
  }
  const products = [...ids];
  const first = derivePrintings(id, number, products, corpusCard(products));
  // A card earlier listed as "unknown" (no printing from TCGplayer or a plain CardCorpus finish)
  // has its review settled by the first printing documented now.
  const settle = (result) => {
    if (result.printings.length && !result.base)
      (result.printings[0].resolves ||= []).push({ key: id + ':unknown', source });
    return result;
  };
  if (first.printings.length || !tcgcsv) return settle(first);
  // Nothing documented yet: retry with the one unqualified product and the CardCorpus card of the same set.
  const plain = products.length > 1 ? plainProduct(products) : null;
  const cc = corpusCard(plain ? [plain] : products) || corpusCardBySet(setRow.name, number, card.name.en);
  if (!plain && !cc) return first;
  const retry = derivePrintings(id, number, plain ? [plain] : products, cc);
  if (!retry.printings.length) return first;
  return settle({ ...retry, products, base: false });
}
function derivePrintings(id, number, products, cc) {
  const out = { printings: [], reviews: [], products, corpus: null };
  const A = new Map(); // family → product
  if (products.length === 1)
    for (const sub of (tcgcsv.subtypes.get(products[0]) || new Map()).keys())
      if (tcgpSubtype[sub]) A.set(tcgpSubtype[sub], products[0]);
  out.corpus = cc ? cc.set + '|' + cc.id : null;
  if (cc && numberKey(cc.number?.short || cc.id) !== numberKey(number)) {
    out.reviews.push({
      id: id + ':cardcorpus:number',
      card_id: id,
      source: cardCorpusUrl(cc.set, cc.id),
      original: { cardcorpus: cc.set + '/' + cc.id, products },
      reason: 'number_mismatch',
    });
    return out;
  }
  const B = [],
    E = [];
  for (const v of cc?.variants || []) {
    const p = corpusPrinting(v);
    if (p) {
      B.push({ variant: p[0], edition: p[1], cc: v.id });
      continue;
    }
    if (!(v.role !== 'standard' || v.finish || v.stamp)) continue;
    const review = {
      id: id + ':cardcorpus:' + v.id,
      card_id: id,
      source: cardCorpusUrl(cc.set, cc.id),
      original: { cardcorpus: cc.set + '/' + cc.id, variant: v.id, role: v.role, finish: v.finish, stamp: v.stamp },
      reason: 'needs_review',
    };
    const link = corpus.variantLinks.get(cc.set + '|' + cc.id + '|' + v.id);
    const x = corpusExtraPrinting(v, link);
    // A documented stamp, prerelease or jumbo variant becomes a printing and closes its earlier review.
    if (x) E.push({ variant: x[0], edition: x[1], link, review });
    else out.reviews.push(review);
  }
  const covered = new Set();
  for (const b of B) {
    const fam = family(b.variant) || (b.variant.startsWith('Prerelease') ? null : 'Other');
    if (A.size && fam && fam !== 'Other' && !A.has(fam)) {
      out.reviews.push({
        id: id + ':conflict:' + b.cc,
        card_id: id,
        source: cardCorpusUrl(cc.set, cc.id),
        original: { cardcorpus: b, tcgplayer: [...A.keys()], product: products[0] },
        reason: 'source_conflict',
      });
      continue;
    }
    if (fam) covered.add(fam);
    const product = fam && A.get(fam);
    out.printings.push({
      variant: b.variant,
      edition: b.edition,
      source: product ? 'https://www.tcgplayer.com/product/' + product : cardCorpusUrl(cc.set, cc.id),
      ...(product ? { corroborated: cardCorpusUrl(cc.set, cc.id) } : {}),
    });
  }
  for (const [fam, product] of A) {
    if (covered.has(fam)) continue;
    if (B.length)
      out.reviews.push({
        id: id + ':conflict:tcgplayer-' + fam.toLowerCase(),
        card_id: id,
        source: 'https://www.tcgplayer.com/product/' + product,
        original: { tcgplayer: fam, product, cardcorpus: B.map((b) => b.variant) },
        reason: 'source_conflict',
      });
    else
      out.printings.push({
        variant: fam,
        edition: '',
        source: 'https://www.tcgplayer.com/product/' + product,
      });
  }
  out.base = out.printings.length > 0;
  for (const x of E)
    out.printings.push({
      variant: x.variant,
      edition: x.edition,
      source: x.review.source,
      ...(x.link ? { tcgplayer: { product: x.link.product, subtype: x.link.subtype } } : {}),
      reviewedStamp: { key: x.review.id, original: x.review.original },
    });
  return out;
}

for (const group of groupsToRead)
  for (const entry of readdirSync(join(dir, group)).filter((n) => n.endsWith('.ts'))) {
    const base = join(dir, group, entry.slice(0, -3));
    if (!existsSync(base)) continue;
    const set = read(base + '.ts');
    if (!set.name?.en) continue;
    const indexFile = join(indexDir, set.id + '.json');
    const live = existsSync(indexFile) ? JSON.parse(readFileSync(indexFile, 'utf8')) : { cards: [] },
      index = new Map(live.cards.map((c) => [c.id, c]));
    const code =
      set.abbreviations?.official || set.tcgOnline || (set.id === 'swshp' ? 'SWSH Promo' : set.id);
    const setRow = collectorSets.has(set.id)
      ? strip(collectorSets.get(set.id), setKeys)
      : {
          id: set.id,
          name: set.name.en,
          code,
          series: group,
          released: set.releaseDate || '',
          logo:
            (!v1Series.includes(group) && setLogos[set.id]?.asset) ||
            (live.logo ? live.logo + '.webp' : ''),
          source: evidence(group, entry),
          // Printed set size for "number/total" matching; v1 sets use server/set-printed-counts.mjs.
          ...(!v1Series.includes(group) && set.cardCount?.official
            ? { official_count: String(set.cardCount.official) }
            : {}),
        };
    if (releaseDates[setRow.id]) setRow.released = releaseDates[setRow.id].date;
    sets.push(setRow);
    const setGroup = set.thirdParty?.tcgplayer || null;
    const stat = {
      id: set.id,
      name: set.name.en,
      series: group,
      released: set.releaseDate || '',
      tcgplayer_group: setGroup,
      in_api: existsSync(indexFile),
      tcgdex_cards: 0,
      cards: 0,
      printings: 0,
      from_tcgdex: 0,
      from_external: 0,
      from_collector: 0,
      reviews: 0,
      no_printing: 0,
      images: 0,
    };
    coverage.push(stat);
    for (const file of readdirSync(base).filter((n) => n.endsWith('.ts'))) {
      const card = read(join(base, file));
      stat.tcgdex_cards++;
      if (!card.name?.en) continue;
      const number = file.slice(0, -3),
        id = set.id + '-' + number,
        source = evidence(group, entry.slice(0, -3), file);
      stat.cards++;
      // TCGplayer products TCGdex already attaches to this card or one of its printings.
      claim(card.thirdParty?.tcgplayer, id);
      if (Array.isArray(card.variants)) for (const v of card.variants) claim(v.thirdParty?.tcgplayer, id);
      cardIndex.push({ id, set_id: set.id, name: card.name.en, number, total: set.cardCount?.official });
      const image = index.get(id)?.image ? index.get(id).image + '/high.webp' : '';
      if (image) stat.images++;
      if (collectorCards.has(id)) {
        // Printings of this card come from the supplemental catalogue.
        cards.push(strip(collectorCards.get(id), cardKeys));
        stat.from_collector++;
        continue;
      }
      cards.push({
        id,
        set_id: set.id,
        name: card.name.en,
        number,
        rarity: card.rarity || '',
        type: card.category || '',
        image,
        source,
      });
      const before = printings.length,
        reviewsBefore = reviews.length;
      let externalAdded = 0;
      const raws = Array.isArray(card.variants)
        ? card.variants
        : Object.keys(card.variants || {})
            .filter((k) => ['normal', 'holo', 'reverse'].includes(k) && card.variants[k] === true)
            .map((type) => ({ type }));
      const locals = raws.filter((p) => !p.languages || p.languages.includes('en'));
      if (!locals.length) {
        const ext = card.variants ? null : externalPrintings(id, setRow, setGroup, card, number, source);
        for (const product of ext?.products || []) claim(product, id);
        if (ext?.printings.length) {
          for (const p of ext.printings) {
            const key = [id, p.variant, p.edition].join(':');
            if (seen.has(key)) continue;
            seen.add(key);
            printings.push({
              id: key,
              card_id: id,
              variant: p.variant,
              edition: p.edition,
              lang: 'en',
              source: p.source,
              ...(p.corroborated ? { corroborated: p.corroborated } : {}),
              ...(p.tcgplayer ? { tcgplayer: p.tcgplayer } : {}),
              ...(p.reviewedStamp ? { reviewedStamp: p.reviewedStamp } : {}),
              ...(p.resolves ? { resolves: p.resolves } : {}),
            });
          }
          externalAdded = printings.length - before;
          stat.from_external += externalAdded;
        } else
          reviews.push({
            id: id + ':unknown',
            card_id: id,
            variant: 'unknown',
            source,
            reason: 'unknown',
            ...(ext?.products.length ? { products: ext.products } : {}),
          });
        if (ext) reviews.push(...ext.reviews);
      }
      for (const [n, print] of locals.entries()) {
        let variant = { normal: 'Normal', holo: 'Holo', reverse: 'Reverse' }[print.type];
        let reviewedStamp = null;
        const stamps = print.stamp || [],
          details = [];
        if (stamps.length) {
          const promo = ['mep', 'svp', 'swshp'].includes(set.id);
          const paired =
            promo &&
            stamps.includes('set-logo') &&
            locals.some((v) => v.stamp?.includes('set-logo') && v.stamp?.includes('staff'));
          const match = stamps.find((v) =>
            [
              'gamestop',
              'eb-games',
              '7-eleven',
              'trick-or-trade',
              'snowflake',
              'player-rewards-program',
              'pre-release',
            ].includes(v),
          );
          let v =
            {
              gamestop: 'GameStop stamped',
              'eb-games': 'EB Games stamped',
              '7-eleven': '7-Eleven stamped',
              'trick-or-trade': 'Trick or Trade',
              snowflake: 'Holiday Calendar',
              'player-rewards-program': 'Prize Pack',
              'pre-release': stamps.includes('staff') ? 'Prerelease Staff' : 'Prerelease',
            }[match] ||
            (paired ? (stamps.includes('staff') ? 'Prerelease Staff' : 'Prerelease') : null);
          // 1st Edition is a print run of WotC-era sets, named on the card itself.
          const first = !v && variant && stamps.includes('1st-edition') ? '1st-edition' : null;
          if (first) v = '1st Edition';
          if (!v) reviewedStamp = { key: id + ':review:' + n, original: print };
          variant = v || 'Stamped';
          details.push(print.type, ...stamps.filter((x) => x !== match && x !== first));
          if (print.foil) details.push(print.foil);
        } else if (print.foil) {
          if (print.foil === 'cosmos')
            variant = print.type === 'reverse' ? 'Cosmos Reverse' : 'Cosmos';
          else if (print.type === 'reverse' && print.foil === 'energy' && !v1Series.includes(group))
            // Pre-SV reverse holos with an energy-symbol pattern are the set's regular reverse print.
            details.push(print.foil);
          else if (
            print.type === 'reverse' &&
            ['masterball', 'pokeball', 'energy'].includes(print.foil)
          )
            variant = { masterball: 'Master Ball', pokeball: 'Poké Ball', energy: 'Energy Ball' }[
              print.foil
            ];
          else details.push(print.foil);
        }
        if (print.size && print.size !== 'standard') details.push(print.size);
        if (print.subtype) details.push(print.subtype);
        if (!variant || (variant === 'Energy Ball' && code !== 'ASC')) {
          reviews.push({
            id: id + ':review:' + n,
            card_id: id,
            source,
            original: print,
            reason: 'unmapped_printing',
          });
          continue;
        }
        const edition = details.join(' · '),
          key = [id, variant, edition].join(':');
        if (seen.has(key)) {
          duplicates.push(key);
          reviews.push({
            id: id + ':duplicate:' + n,
            card_id: id,
            source,
            original: print,
            reason: 'possible_duplicate',
          });
          continue;
        }
        seen.add(key);
        printings.push({
          id: key,
          card_id: id,
          variant,
          edition,
          lang: 'en',
          source,
          ...(reviewedStamp ? { reviewedStamp } : {}),
        });
      }
      stat.from_tcgdex += printings.length - before - externalAdded;
      stat.printings += printings.length - before;
      stat.reviews += reviews.length - reviewsBefore;
      if (printings.length === before) stat.no_printing++;
    }
  }
if (corpus && options.series !== 'v1') addCorpusSets();
if (corpus && options.series !== 'v1') addDistributionPrintings();
const cardIds = new Set(cards.map((c) => c.id));
for (const extra of JSON.parse(readFileSync('data/verified-prints.json', 'utf8'))) {
  if (!cardIds.has(extra.card_id)) throw Error('Missing card ' + extra.card_id);
  if (
    !printings.some(
      (p) =>
        p.card_id === extra.card_id && p.variant === extra.variant && p.edition === extra.edition,
    )
  )
    printings.push(extra);
}
reviews.push(...readGz('data/distribution-review.json.gz'));
// The version follows the content, so a rebuild with any changed row triggers a new import.
const digest = require('node:crypto')
  .createHash('sha256')
  .update(JSON.stringify([sets, cards, printings, reviews]))
  .digest('hex')
  .slice(0, 10);
const result = {
  version: revision + (options.series === 'v1' ? '-en-4' : '-en-all-' + digest),
  source: 'TCGdex EN',
  sets,
  cards,
  printings,
  reviews,
};
if (tcgcsv || corpus)
  result.inputs = {
    tcgcsv: tcgcsv ? { updated: tcgcsv.updated, groups: tcgcsv.groups.size } : null,
    cardcorpus: corpus ? { sets: corpus.sets.size, release: options['cardcorpus-release'] || '' } : null,
  };
writeFileSync(options.out || 'data/catalog.json.gz', gzipSync(JSON.stringify(result)));
if (options.report) writeFileSync(options.report, JSON.stringify({ version: result.version, sets: coverage }, null, 1));
console.log(sets.length, cards.length, printings.length, reviews.length, duplicates.length);

// English CardCorpus sets that the TCGdex revision does not have: World Championships decks,
// yearly basic Energy, trainer decks, tie-in promos. A set already represented in the catalogue
// another way is left out; a card that looks like an existing printing goes to review instead.
function addCorpusSets() {
  // Represented by printings of the original cards (TCGdex model) or a pending decision.
  const represented = {
    'english/holiday-calendar-2023': 'Holiday Calendar printings of the original cards',
    'english/holiday-calendar-2024': 'Holiday Calendar printings of the original cards',
    'english/holiday-calendar-2025': 'Holiday Calendar printings of the original cards',
    'english/countdown-calendar-2008': 'TCGdex countdown-calendar stamps on the original cards',
    'english/2007-world-championships-deck-flyvees': 'TCGdex records DP-era World Championships decks as player stamps',
    'english/2008-world-championships-deck-bliss-control': 'TCGdex records DP-era World Championships decks as player stamps',
    'english/2008-world-championships-deck-empotech': 'TCGdex records DP-era World Championships decks as player stamps',
    'english/2008-world-championships-deck-intimidation': 'TCGdex records DP-era World Championships decks as player stamps',
    'english/battle-academy-2020': 'Battle Academy is catalogued as printings of the original cards',
  };
  const seriesOfEra = {
    'Original Series': 'Base',
    'Neo Series': 'Neo',
    'Legendary Collection': 'Legendary Collection',
    'e-Card Series': 'E-Card',
    'EX Ruby & Sapphire': 'EX',
  };
  const typeName = { pokemon: 'Pokemon', trainer: 'Trainer', energy: 'Energy' };
  const slug = (v) => String(v).replace(/_stamp$/, '').replace(/_/g, '-');
  // Products claimed by catalogue printings from any source.
  for (const p of [...printings, ...collector.printings]) {
    const m = /tcgplayer\.com\/product\/(\d+)/.exec(p.source || '');
    if (m) claim(Number(m[1]), p.card_id);
    claim(p.thirdParty?.tcgplayer, p.card_id);
  }
  for (const extra of JSON.parse(readFileSync('data/verified-prints.json', 'utf8'))) {
    const m = /tcgplayer\.com\/product\/(\d+)/.exec(extra.source || '');
    if (m) claim(Number(m[1]), extra.card_id);
  }
  const market = new Map(); // set|card → [{variant, product, subtype}]
  for (const [product, hits] of corpus.byProduct)
    for (const h of hits) {
      const k = h.set + '|' + h.card;
      if (!market.has(k)) market.set(k, []);
      market.get(k).push({ variant: h.variant, product, subtype: h.subtype });
    }
  const allSets = new Map([...collector.sets, ...sets].map((s) => [s.id, s]));
  const byName = new Map();
  for (const s of allSets.values()) byName.set(nameKey(s.name), s.id);
  const known = [...cardIndex, ...collector.cards.map((c) => ({ ...c, total: null }))];
  const bySetName = new Map(),
    bySetNumber = new Map();
  for (const c of known) {
    if (!bySetName.has(c.set_id)) bySetName.set(c.set_id, new Set());
    if (!bySetNumber.has(c.set_id)) bySetNumber.set(c.set_id, new Set());
    bySetName.get(c.set_id).add(nameKey(c.name));
    bySetNumber.get(c.set_id).add(numberKey(c.number));
  }
  const reprint = new Map(); // name|number|total → card ids
  for (const c of cardIndex)
    if (c.total) {
      const k = [nameKey(c.name), numberKey(c.number), c.total].join('|');
      reprint.set(k, [...(reprint.get(k) || []), c.id]);
    }
  const labels = new Map();
  for (const p of [...printings, ...collector.printings])
    labels.set(p.card_id, (labels.get(p.card_id) || '') + '|' + p.variant + ' · ' + p.edition);
  const stampLabel = { snowflake: 'Holiday Calendar', 'play-pokemon': 'Prize Pack' };

  function printingOf(v, link) {
    if (!['standard', 'parallel'].includes(v.role) || v.material || v.errorState || v.edition || v.serialCode) return null;
    // Without a recorded finish the TCGplayer subtype of the same variant names it.
    const f = v.finish || { normal: 'non_holo', holofoil: 'holo', 'reverse-holofoil': 'reverse_holo' }[link?.subtype];
    let base = null;
    if (f === 'non_holo') base = ['Normal', 'normal', ''];
    else if (f === 'holo') base = ['Holo', 'holo', ''];
    else if (f === 'reverse_holo') base = ['Reverse', 'reverse', ''];
    else if (f === 'cosmos_holo') base = ['Cosmos', 'holo', 'cosmos'];
    else if (f === 'reverse_cosmos_holo') base = ['Cosmos Reverse', 'reverse', 'cosmos'];
    else if (f && /^reverse_[a-z_]+_holo$/.test(f)) base = ['Reverse', 'reverse', slug(f.slice(8, -5))];
    else if (f && /^[a-z_]+_holo$/.test(f))
      base = ['Holo', 'holo', v.role === 'standard' && !v.stamp ? '' : slug(f.slice(0, -5))];
    if (!base) return null;
    if (!v.stamp) return [base[0], base[2]];
    const named = { prerelease: 'Prerelease', staff_prerelease: 'Prerelease Staff' }[v.stamp];
    if (named) return [named, [base[1], base[2]].filter(Boolean).join(' · ')];
    return ['Stamped', [base[1], slug(v.stamp), base[2]].filter(Boolean).join(' · ')];
  }
  const code = (s) => {
    if (s.code || s.printedCode) return s.code || s.printedCode;
    const year = /(?:^|\s)(\d{4})(?:\s|$)/.exec(s.name)?.[1] || '';
    const yy = year.slice(2);
    if (/world championships deck/i.test(s.name)) return 'WCD' + yy;
    if (/energies$/i.test(s.name)) return 'EN' + yy;
    const words = s.name.replace(/\d{4}/, '').replace(/[^A-Za-z ]/g, ' ').split(/\s+/).filter((w) => /^[A-Z]/.test(w));
    return words.map((w) => w[0]).join('').slice(0, 5) + yy;
  };
  const exact = new Set(known.map((c) => nameKey(c.name) + '|' + numberKey(c.number)));
  for (const s of corpus.sets.values()) {
    const stat = { id: s.id, name: s.name, source: 'cardcorpus', cards: 0, printings: 0, reviews: 0, status: '' };
    const wcdYear = Number(/world-championships-deck/.test(s.id) && /^english\/(\d{4})-/.exec(s.id)?.[1]);
    const reason =
      represented[s.id] ||
      (wcdYear && wcdYear <= 2012
        ? 'TCGdex records World Championships decks up to 2012 as player stamps on the original cards'
        : /play-pokemon-prize-pack-series/.test(s.id)
          ? 'Prize Pack is catalogued as printings of the original cards'
          : '');
    if (reason) {
      coverage.push({ ...stat, status: 'represented', reason });
      continue;
    }
    // TCGdex carries every English expansion; only decks, promos, prizes, boxes, tie-ins and Energy are added.
    if (['expansion', 'special_expansion'].includes(s.type)) continue;
    const withProducts = s.cards.filter((c) => market.get(s.id + '|' + c.id)?.length);
    const claimed = withProducts.filter((c) => market.get(s.id + '|' + c.id).some((m) => claims.has(m.product)));
    if (withProducts.length && claimed.length * 2 >= withProducts.length) continue; // catalogued from TCGdex
    const target = byName.get(nameKey(s.name)) || null;
    const setId = target || 'cc-' + s.id.replace(/^english\//, '');
    const candidates = [],
      skipped = [];
    for (const c of s.cards) {
      const products = market.get(s.id + '|' + c.id) || [];
      const number = c.number?.short || c.number?.printed || c.id;
      let duplicate = products.filter((m) => claims.has(m.product)).flatMap((m) => [...claims.get(m.product)]);
      // Merged into a catalogue set of the same name: the same number or name is the same card ("Torterra" = "Torterra LV.X" DP09).
      if (!duplicate.length && target && (bySetNumber.get(target)?.has(numberKey(number)) || bySetName.get(target)?.has(nameKey(c.name))))
        duplicate = [target];
      const printed = /^([A-Za-z]*\d+)\/(\d+)$/.exec(c.number?.printed || '');
      const stamp = c.variants.find((v) => v.role === 'standard')?.stamp;
      if (!duplicate.length && printed && stamp) {
        // A stamped reprint ("037/182", snowflake stamp) may already be a printing of the original card.
        const ids = reprint.get([nameKey(c.name), numberKey(printed[1]), Number(printed[2])].join('|')) || [];
        const word = slug(stamp);
        duplicate = ids.filter((id) => {
          const text = labels.get(id) || '';
          return text.includes(word) || text.includes(word.split('-')[0]) || (stampLabel[word] && text.includes(stampLabel[word]));
        });
      } else if (!duplicate.length && s.type === 'promo' && /[A-Za-z]/.test(number) && exact.has(nameKey(c.name) + '|' + numberKey(number)))
        // A lettered promo number ("DP09") with the same name is already catalogued under another set name.
        duplicate = ['name-and-number'];
      (duplicate.length ? skipped : candidates).push({ c, products, number, duplicate });
    }
    const added = [];
    if (candidates.length)
      for (const { c, duplicate } of skipped) {
        reviews.push({ id: setId + '-cc-' + c.id + ':represented', source: cardCorpusUrl(s.id, c.id), original: { cardcorpus: s.id + '/' + c.id, candidates: [...new Set(duplicate)].slice(0, 5) }, reason: 'represented_in_catalogue' });
        stat.reviews++;
      }
    for (const { c, products, number } of candidates) {
      const ref = cardCorpusUrl(s.id, c.id);
      const id = target ? target + '-cc-' + c.id : setId + '-' + c.id;
      const picture = c.picture?.front?.image;
      const card = { id, set_id: setId, name: c.name, number, rarity: c.rarity || '', type: typeName[c.cardType] || '', image: picture ? 'https://img.cardcorpus.com/s1/960/' + picture + '.avif' : '', source: ref };
      const own = [];
      for (const v of c.variants) {
        const link = products.find((m) => m.variant === v.id);
        const p = printingOf(v, link);
        const review = { id: id + ':cardcorpus:' + v.id, card_id: id, source: ref, original: { cardcorpus: s.id + '/' + c.id, variant: v.id, role: v.role, finish: v.finish, stamp: v.stamp }, reason: 'needs_review' };
        // Stamped, special and jumbo variants with a known finish are printings too.
        const x = p ? null : corpusExtraPrinting(v, link);
        if (!p && !x) {
          reviews.push(review);
          stat.reviews++;
          continue;
        }
        const [variant, edition] = p || x;
        const key = [id, variant, edition].join(':');
        if (own.some((o) => o.id === key)) continue;
        own.push({ id: key, card_id: id, variant, edition, lang: 'en', source: ref, ...(link ? { tcgplayer: { product: link.product, subtype: link.subtype } } : {}), ...(x ? { reviewedStamp: { key: review.id, original: review.original } } : {}) });
      }
      if (!own.length) continue; // its variants are in review; a card nobody can add is not listed
      added.push(card);
      cards.push(card);
      printings.push(...own);
      stat.cards++;
      stat.printings += own.length;
    }
    if (!target && added.length) {
      const series = /world-championships-deck/.test(s.id)
        ? 'World Championships Decks'
        : /mcdonald/.test(s.id)
          ? "McDonald's Collection"
          : /trainer-(kit|deck)/.test(s.id)
            ? 'Trainer kits'
            : seriesOfEra[s.era?.name] || s.era?.name || 'Miscellaneous';
      const row = { id: setId, name: s.name, code: code(s), series, released: s.released?.date || '', logo: setLogos[setId]?.asset || '', source: cardCorpusUrl(s.id) };
      if (releaseDates[setId]) row.released = releaseDates[setId].date;
      // Seed imports every set row before any card row.
      sets.push(row);
    }
    coverage.push({
      ...stat,
      set_id: setId,
      status: added.length ? (target ? 'merged' : 'added') : candidates.length ? 'review' : 'represented',
      reason: added.length ? '' : candidates.length ? 'no variant with a known finish; all in review' : 'every card already catalogued',
    });
  }
}

// Distributions the catalogue keeps as printings of the original card (Battle Academy, Prize Pack,
// Holiday Calendar, stamped promotions, World Championships decks up to 2012). CardCorpus lists
// each as a set; its cards are matched to the original by name, number and printed set size,
// and a printing is added only where the original card does not have it yet.
function addDistributionPrintings() {
  const finishBase = (v, link) => {
    const f = v.finish || subtypeFinish[link?.subtype];
    if (f === 'non_holo') return ['Normal', 'normal', ''];
    if (f === 'holo') return ['Holo', 'holo', ''];
    if (f === 'reverse_holo') return ['Reverse', 'reverse', ''];
    if (f === 'cosmos_holo') return ['Cosmos', 'holo', 'cosmos'];
    if (f === 'reverse_cosmos_holo') return ['Cosmos Reverse', 'reverse', 'cosmos'];
    if (f && /^reverse_[a-z_]+_holo$/.test(f)) return ['Reverse', 'reverse', stampSlug(f.slice(8, -5))];
    if (f && /^[a-z_]+_holo$/.test(f)) return ['Holo', 'holo', stampSlug(f.slice(0, -5))];
    return null;
  };
  // Finish class of a printing label, so "Cosmos Holo · Holo" and "holo · cosmos" compare equal.
  const finishClass = (text) => {
    const t = String(text).toLowerCase();
    if (t.includes('cosmos')) return t.includes('reverse') ? 'reverse-cosmos' : 'cosmos';
    if (t.includes('reverse')) return 'reverse';
    if (/non-?holo|normal/.test(t)) return 'normal';
    return t.includes('holo') ? 'holo' : 'normal';
  };
  const baseClass = (b) => ({ Normal: 'normal', Holo: 'holo', Reverse: 'reverse', Cosmos: 'cosmos', 'Cosmos Reverse': 'reverse-cosmos' })[b[0]];
  const byKey = new Map(),
    byNameNumber = new Map();
  for (const c of [...cardIndex, ...collector.cards.map((x) => ({ ...x, total: null }))]) {
    const k = nameKey(c.name) + '|' + numberKey(c.number);
    byNameNumber.set(k, [...(byNameNumber.get(k) || []), c.id]);
    if (c.total) byKey.set(k + '|' + c.total, [...(byKey.get(k + '|' + c.total) || []), c.id]);
  }
  const existing = new Map(); // card → [{variant, edition}]
  const ids = new Set();
  // Verified distribution prints join the catalogue later; they count as existing printings here.
  const verified = JSON.parse(readFileSync('data/verified-prints.json', 'utf8'));
  for (const p of [...printings, ...collector.printings, ...verified]) {
    if (!existing.has(p.card_id)) existing.set(p.card_id, []);
    existing.get(p.card_id).push(p);
    ids.add(p.id);
  }
  // The original card of a reprint: same name and number, and the printed set size when it is given.
  function original(c) {
    const m = /^([A-Za-z]*\d+[a-z]?)(?:\/([A-Za-z]*)(\d+))?$/.exec(c.number?.printed || c.number?.short || '');
    if (!m) return null;
    const k = nameKey(c.name) + '|' + numberKey(m[1]);
    const hits = m[3] ? byKey.get(k + '|' + Number(m[3])) || [] : byNameNumber.get(k) || [];
    return hits.length === 1 ? hits[0] : null;
  }
  const generic = new Set(['normal', 'holo', 'reverse', 'cosmos', 'jumbo', 'set-logo', 'staff', 'pre-release', 'unlimited', 'shadowless']);
  function add(cardId, variant, edition, ref, link, stat) {
    const id = [cardId, variant, edition].join(':');
    if (ids.has(id)) return;
    ids.add(id);
    const row = { id, card_id: cardId, variant, edition, lang: 'en', source: ref, ...(link ? { tcgplayer: { product: link.product, subtype: link.subtype } } : {}) };
    printings.push(row);
    existing.get(cardId)?.push(row) || existing.set(cardId, [row]);
    stat.printings++;
  }
  function review(s, c, why, stat, extra = {}) {
    reviews.push({ id: s.id + '/' + c.id + ':distribution', source: cardCorpusUrl(s.id, c.id), original: { cardcorpus: s.id + '/' + c.id, name: c.name, number: c.number?.printed || c.number?.short || '', ...extra }, reason: 'needs_review', note: why });
    stat.reviews++;
  }
  for (const s of corpus.sets.values()) {
    const year = Number(/^english\/(\d{4})-world-championships-deck/.exec(s.id)?.[1] || 0);
    const kind = /^english\/battle-academy-2020$/.test(s.id)
      ? 'battle-academy'
      : /^english\/play-pokemon-prize-pack-series-/.test(s.id)
        ? 'prize-pack'
        : /^english\/holiday-calendar-\d{4}$/.test(s.id)
          ? 'calendar'
          : /^english\/(countdown-calendar-2008|burger-king-collection-2009)$/.test(s.id)
            ? 'stamp'
            : year && year <= 2012
              ? 'wcd'
              : '';
    if (!kind) continue;
    const stat = { id: s.id, name: s.name, source: 'cardcorpus', status: 'distribution', kind, cards: 0, printings: 0, represented: 0, reviews: 0 };
    let player = '';
    if (kind === 'wcd') {
      // The deck's player is the person stamp most of its original cards already carry in TCGdex.
      const votes = new Map();
      let resolved = 0;
      for (const c of s.cards) {
        const o = original(c);
        if (!o) continue;
        resolved++;
        const slugs = new Set();
        for (const p of existing.get(o) || [])
          if (p.variant === 'Stamped')
            for (const t of p.edition.split(' · ')) if (!generic.has(t) && !/\d|championship|league|program|calendar|reward|release|winner|staff|place|finalist|anniversary|celebration|ice|logo|edition|print|stamp|promo|day|cup/.test(t) && /^[a-z]+(-[a-z]+)+$/.test(t)) slugs.add(t);
        for (const t of slugs) votes.set(t, (votes.get(t) || 0) + 1);
      }
      const ranked = [...votes].sort((a, b) => b[1] - a[1]);
      if (ranked.length && ranked[0][1] >= Math.max(3, resolved * 0.4) && (!ranked[1] || ranked[1][1] < ranked[0][1] / 2)) player = ranked[0][0];
      stat.player = player;
      if (!player) {
        // One review for the whole deck: naming its player needs the deck list, not each card.
        reviews.push({ id: s.id + ':distribution', source: cardCorpusUrl(s.id), original: { cardcorpus: s.id, name: s.name, cards: s.cards.length }, reason: 'needs_review', note: 'deck player not identifiable from catalogue stamps' });
        stat.reviews = 1;
        stat.cards = s.cards.length;
        coverage.push(stat);
        continue;
      }
    }
    for (const c of s.cards) {
      stat.cards++;
      const o = original(c);
      if (!o) {
        review(s, c, 'original card not found by name, number and set size', stat);
        continue;
      }
      const ref = cardCorpusUrl(s.id, c.id);
      const have = existing.get(o) || [];
      for (const v of c.variants) {
        if (v.material || v.errorState || v.serialCode || !['standard', 'special', 'parallel'].includes(v.role)) continue;
        const link = corpus.variantLinks.get(s.id + '|' + c.id + '|' + v.id);
        const base = finishBase(v, link);
        if (!base) {
          review(s, c, 'finish not recorded', stat, { original_card: o, variant: v.id });
          continue;
        }
        const finish = [base[1], base[2]].filter(Boolean).join(' · ');
        if (kind === 'battle-academy') {
          const m = /^([a-z]+)_(\d+)_silhouette_stamp$/.exec(v.stamp || '');
          if (!m) {
            review(s, c, 'deck stamp not recorded', stat, { original_card: o, variant: v.id });
            continue;
          }
          const deck = m[1][0].toUpperCase() + m[1].slice(1);
          if (have.some((p) => p.variant === 'Battle Academy' && /2020/.test(p.edition) && (p.edition.includes('#' + m[2] + ' ' + deck) || p.edition.includes(deck + ' ' + m[2])))) {
            stat.represented++;
            continue;
          }
          add(o, 'Battle Academy', '2020 · #' + m[2] + ' ' + deck + ' Stamped · ' + (base[0] === 'Holo' ? 'Holo' : 'Normal'), ref, link, stat);
        } else if (kind === 'prize-pack' || kind === 'calendar') {
          const label = kind === 'prize-pack' ? 'Prize Pack' : 'Holiday Calendar';
          if (kind === 'prize-pack' && v.stamp && !/play_pokemon/.test(v.stamp)) {
            review(s, c, 'stamp other than Play! Pokémon', stat, { original_card: o, variant: v.id, stamp: v.stamp });
            continue;
          }
          const same = have.filter((p) => p.variant === label);
          if (same.some((p) => finishClass(p.edition) === baseClass(base))) {
            stat.represented++;
            continue;
          }
          // The catalogue already has this distribution with another finish: the sources disagree.
          if (same.length) {
            review(s, c, 'finish differs from the catalogued ' + label + ' printing', stat, { original_card: o, variant: v.id, finish: finish, catalogued: same.map((p) => p.edition) });
            continue;
          }
          add(o, label, finish, ref, link, stat);
        } else if (kind === 'stamp') {
          // TCGdex names the 2008 Countdown Calendar stamp after the calendar, CardCorpus after its snowflake.
          const word = { 'english/countdown-calendar-2008': 'countdown-calendar' }[s.id] || (v.stamp ? stampSlug(v.stamp) : '');
          if (!word) continue;
          if (have.some((p) => p.edition.includes(word))) {
            stat.represented++;
            continue;
          }
          add(o, 'Stamped', [base[1], word, base[2]].filter(Boolean).join(' · '), ref, link, stat);
        } else {
          if (have.some((p) => p.edition.includes(player))) {
            stat.represented++;
            continue;
          }
          add(o, 'Stamped', [base[1], player, base[2]].filter(Boolean).join(' · '), ref, link, stat);
        }
      }
    }
    coverage.push(stat);
  }
}
