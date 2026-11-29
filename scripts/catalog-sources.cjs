// Read staged copies of TCGCSV (TCGplayer category 3) and CardCorpus as plain data.
// Both inputs are downloaded snapshots; nothing in them is executed.
const { readFileSync, readdirSync, existsSync } = require('node:fs');
const { join } = require('node:path');

const json = (path) => JSON.parse(readFileSync(path, 'utf8'));

// Collector numbers compare without the printed total and leading zeros: "001/146" = "1", "H01" = "H1".
function numberKey(value) {
  return String(value || '')
    .toUpperCase()
    .split('/')[0]
    .replace(/\s+/g, '')
    .replace(/^([A-Z]*)0+(?=\d)/, '$1');
}
// Names compare on letters and digits only ("Venusaur-EX" = "Venusaur EX").
function nameKey(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/♀/g, 'f')
    .replace(/♂/g, 'm')
    .replace(/[δΔ]/g, 'delta')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}
// TCGplayer names often carry a qualifier: "Charizard (Shadowless)", "Pikachu - 58/102 (Red Cheeks)".
const baseName = (value) =>
  String(value || '')
    .replace(/\s*[([].*$/, '')
    .replace(/\s+-\s+[\w/]+$/, '');

function loadTcgcsv(dir) {
  if (!dir || !existsSync(join(dir, 'groups.json'))) return null;
  const groups = new Map(json(join(dir, 'groups.json')).results.map((g) => [g.groupId, g]));
  const products = new Map(),
    subtypes = new Map(),
    byNumber = new Map(),
    sealed = [];
  for (const gid of groups.keys()) {
    const pf = join(dir, 'products', gid + '.json'),
      qf = join(dir, 'prices', gid + '.json');
    if (!existsSync(pf)) continue;
    for (const p of json(pf).results || []) {
      const ext = Object.fromEntries((p.extendedData || []).map((e) => [e.name, e.value]));
      const row = {
        id: p.productId,
        group: gid,
        name: p.name,
        cleanName: p.cleanName,
        number: ext.Number || '',
        rarity: ext.Rarity || '',
        url: p.url,
        image: p.imageUrl,
        presale: !!p.presaleInfo?.isPresale,
        released: p.presaleInfo?.releasedOn || '',
        description: ext.Description || '',
        // TCGplayer's product text; for sealed products it usually lists the contents.
        text: ext.CardText || '',
      };
      products.set(row.id, row);
      if (row.number) {
        const key = gid + '|' + numberKey(row.number);
        if (!byNumber.has(key)) byNumber.set(key, []);
        byNumber.get(key).push(row.id);
      } else sealed.push(row);
    }
    if (existsSync(qf))
      for (const q of json(qf).results || []) {
        if (!subtypes.has(q.productId)) subtypes.set(q.productId, new Map());
        subtypes.get(q.productId).set(q.subTypeName, q.marketPrice);
      }
  }
  const updated = existsSync(join(dir, 'last-updated.txt'))
    ? new Date(readFileSync(join(dir, 'last-updated.txt'), 'utf8').trim()).toISOString()
    : '';
  // Products whose number and base name match a card in a group. More than one match stays ambiguous.
  function matchCard(gids, number, name) {
    const want = nameKey(name),
      found = new Set();
    for (const gid of gids)
      for (const id of byNumber.get(gid + '|' + numberKey(number)) || []) {
        const got = nameKey(baseName(products.get(id).name));
        if (got && (got === want || got.startsWith(want) || want.startsWith(got))) found.add(id);
      }
    return [...found];
  }
  return { groups, products, subtypes, byNumber, sealed, updated, matchCard };
}

function loadCardCorpus(dir) {
  if (!dir || !existsSync(join(dir, 'sets', 'english.json'))) return null;
  const index = json(join(dir, 'sets', 'english.json'));
  const sets = new Map(),
    cards = new Map(),
    byProduct = new Map(),
    variantLinks = new Map(); // set|card|variant → {product, subtype}
  for (const s of index.sets) {
    const file = join(dir, 'sets', s.id + '.json');
    if (!existsSync(file)) continue;
    const full = json(file);
    sets.set(s.id, { ...s, cards: full.cards || [] });
    for (const c of full.cards || []) cards.set(s.id + '|' + c.id, { ...c, set: s.id });
    const market = join(dir, 'marketplaces', s.id + '.json');
    if (!existsSync(market)) continue;
    for (const [card, m] of Object.entries(json(market).cards || {}))
      for (const [variant, v] of Object.entries(m.variants || {})) {
        const product = v.tcgplayer?.product;
        if (!product) continue;
        variantLinks.set(s.id + '|' + card + '|' + variant, { product, subtype: v.tcgplayer.subtype || '' });
        if (!byProduct.has(product)) byProduct.set(product, []);
        byProduct
          .get(product)
          .push({ set: s.id, card, variant, subtype: v.tcgplayer.subtype || '' });
      }
  }
  const meta = existsSync(join(dir, 'index.json')) ? json(join(dir, 'index.json')) : {};
  return { index, sets, cards, byProduct, variantLinks, meta };
}

// Public address of a CardCorpus set file; the fragment names the card inside it.
const cardCorpusUrl = (set, card) =>
  'https://pokemon.cardcorpus.com/v1/sets/' +
  set.split('/').map(encodeURIComponent).join('/') +
  '.json' +
  (card ? '#' + encodeURIComponent(card) : '');

function readdirJson(dir) {
  return existsSync(dir) ? readdirSync(dir).filter((n) => n.endsWith('.json')) : [];
}

module.exports = {
  numberKey,
  nameKey,
  baseName,
  loadTcgcsv,
  loadCardCorpus,
  cardCorpusUrl,
  readdirJson,
};
