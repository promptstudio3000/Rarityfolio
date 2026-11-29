import { cardOrigins } from './card-origins.mjs';
import { pricesForCards } from './market-data.mjs';
import { db, all, one, fail } from './db.mjs';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
// Expansion symbols (scripts/fetch-set-symbols.mjs); sets without one get a placeholder icon.
const symbols = (() => {
  try {
    return JSON.parse(readFileSync(new URL('../data/set-symbols.json', import.meta.url), 'utf8')).sets || {};
  } catch {
    return {};
  }
})();
const withSymbol = (s) => ({ ...s, symbol: symbols[s.id]?.asset || '' });
// Pokémon energy type per card (data/card-types.json.gz); colours the scanner celebration.
let energyTypes = null;
function energyType(id) {
  if (!energyTypes)
    try {
      energyTypes = JSON.parse(gunzipSync(readFileSync(new URL('../data/card-types.json.gz', import.meta.url)))).types || {};
    } catch {
      energyTypes = {};
    }
  const type = energyTypes[id];
  return (Array.isArray(type) ? type[0] : type) || '';
}
const metric = `
WITH owned AS (
 SELECT h.card_id, sum(h.qty) copies, count(DISTINCT h.printing_id) owned_prints, max(h.updated) latest
 FROM card_holdings h WHERE h.user_id=? GROUP BY h.card_id
)`;
export function setList(user, album = 0) {
  return all(
    (album ? metric.replace('WHERE h.user_id=?', 'WHERE h.user_id=? AND h.album_id=?') : metric) +
      ` SELECT s.*,(SELECT complete FROM collector_set_coverage k WHERE k.set_id=s.id) coverage_complete,count(c.id) total,count(o.card_id) owned,coalesce(sum(o.copies),0) copies,coalesce(sum(o.owned_prints),0) owned_printings,
 (SELECT count(*) FROM cards sc JOIN printings sp ON sp.card_id=sc.id WHERE sc.set_id=s.id) printing_total
 FROM sets s LEFT JOIN cards c ON c.set_id=s.id LEFT JOIN owned o ON o.card_id=c.id GROUP BY s.id ORDER BY s.released DESC,s.name`,
    user,
    ...(album ? [album] : []),
  ).map(withSymbol);
}
export function dashboard(user) {
  const totals = one(
    `SELECT (SELECT count(*) FROM cards) total,(SELECT count(*) FROM printings) printings,
 (SELECT count(*) FROM sets) sets,coalesce(sum(h.qty),0) copies,count(DISTINCT h.card_id) owned,count(DISTINCT h.printing_id) owned_prints,
 (SELECT coalesce(sum(qty),0) FROM pending_album_cards WHERE user_id=?) pending_copies
 FROM card_holdings h WHERE h.user_id=?`,
    user,
    user,
  );
  const recent = all(
    metric +
      `SELECT c.*,s.code,o.* FROM owned o JOIN illustrated_cards c ON c.id=o.card_id JOIN sets s ON s.id=c.set_id ORDER BY latest DESC,c.id LIMIT 8`,
    user,
  );
  const top = all(
    `WITH latest AS (SELECT p.*,row_number() OVER(PARTITION BY p.printing_id,p.currency ORDER BY observed DESC,id DESC) rank
 FROM prices p WHERE p.printing_id IN(SELECT printing_id FROM holdings WHERE user_id=?)),
 inventory AS (SELECT printing_id,sum(qty) qty FROM holdings WHERE user_id=? GROUP BY printing_id)
 SELECT c.id,c.name,c.image,s.code,pr.variant,i.qty,l.amount,l.currency,l.observed,l.source FROM latest l JOIN inventory i ON i.printing_id=l.printing_id
 JOIN printings pr ON pr.id=i.printing_id JOIN illustrated_cards c ON c.id=pr.card_id JOIN sets s ON s.id=c.set_id WHERE l.rank=1 ORDER BY l.currency,l.amount DESC`,
    user,
    user,
  );
  const valuation = {};
  for (const row of top)
    valuation[row.currency] = (valuation[row.currency] || 0) + row.qty * row.amount;
  const priced = one(
    'SELECT coalesce(sum(qty),0) n FROM holdings WHERE user_id=? AND EXISTS(SELECT 1 FROM prices WHERE prices.printing_id=holdings.printing_id)',
    user,
  ).n;
  const leaders = Object.values(Object.groupBy(top, (p) => p.currency)).flatMap((rows) =>
    rows.slice(0, 5),
  );
  return { totals, recent, top: leaders, valuation, priced };
}
export function pageArgs(q) {
  return {
    limit: Math.max(1, Math.min(96, Math.floor(Number(q.limit) || 24))),
    page: Math.min(1000000, Math.max(1, Math.floor(Number(q.page) || 1))),
  };
}
function escapeLike(s) {
  return s.replace(/[\\%_]/g, '\\$&');
}
// Preserve the prefix and sort numeric runs as numbers (TG2 < TG10, SM2a < SM10).
db.function('collector_number_key', { deterministic: true }, (number) =>
  String(number)
    .toLowerCase()
    .replace(/\d+/g, (n) => n.replace(/^0+(?=\d)/, '').padStart(12, '0')),
);
const numberOrder = 'collector_number_key(c.number)';
const orders = new Map([
  ['az', 'c.name COLLATE NOCASE ASC'],
  ['za', 'c.name COLLATE NOCASE DESC'],
  ['number', numberOrder + ' ASC'],
  ['number-desc', numberOrder + ' DESC'],
  ['oldest', "nullif(s.released,'') IS NULL,s.released ASC"],
  ['newest', 's.released DESC'],
  ['recent', 'o.latest DESC'],
  ['copies', 'copies DESC'],
  ['prints', 'printings DESC'],
  ['ask-low', 'ask_czk IS NULL,ask_czk ASC'],
  ['ask-high', 'ask_czk IS NULL,ask_czk DESC'],
]);
export function cardList(user, q) {
  const { limit, page } = pageArgs(q);
  const clauses = [],
    args = [user];
  const scoped = q.album && q.mode === 'owned';
  const summary = scoped
    ? metric.replace('WHERE h.user_id=?', 'WHERE h.user_id=? AND h.album_id=?')
    : metric;
  if (scoped) args.push(q.album);
  const exact = (value, sql) => {
    if (value) {
      clauses.push(sql);
      args.push(value);
    }
  };
  exact(q.set, 'c.set_id=?');
  exact(q.series, 's.series=?');
  exact(q.rarity, 'c.rarity=?');
  if (q.q) {
    const text = q.q.trim().slice(0, 120);
    const term = '%' + escapeLike(text) + '%';
    // "Pikachu 160" and "199/165" also match by collector number, so identical names stay distinguishable.
    const slash = /^([a-z]{0,4}\d{1,4}[a-z]?)\s*\/\s*[a-z]{0,4}\d{1,4}$/i.exec(text);
    const named = /^(.*\p{L}.*?)\s+#?([a-z]{0,4}\d{1,4}[a-z]?)$/iu.exec(text);
    const plain = "c.name LIKE ? ESCAPE '\\' OR c.number LIKE ? ESCAPE '\\' OR c.id=?";
    if (slash) {
      clauses.push('(' + plain + ' OR collector_number_key(c.number)=collector_number_key(?))');
      args.push(term, term, text, slash[1]);
    } else if (named) {
      clauses.push(
        '(' +
          plain +
          " OR (c.name LIKE ? ESCAPE '\\' AND collector_number_key(c.number)=collector_number_key(?)))",
      );
      args.push(term, term, text, '%' + escapeLike(named[1].trim()) + '%', named[2]);
    } else {
      clauses.push('(' + plain + ')');
      args.push(term, term, text);
    }
  }
  if (q.album) {
    clauses.push(
      'EXISTS(SELECT 1 FROM card_holdings ha WHERE ha.user_id=? AND ha.album_id=? AND ha.card_id=c.id)',
    );
    args.push(user, q.album);
  }
  if (q.variant && q.mode === 'missingPrints') {
    clauses.push(
      'EXISTS(SELECT 1 FROM printings pv WHERE pv.card_id=c.id AND pv.variant=? AND NOT EXISTS(SELECT 1 FROM holdings hv WHERE hv.printing_id=pv.id AND hv.user_id=?))',
    );
    args.push(q.variant, user);
  } else if (q.variant) {
    const held = q.mode === 'owned';
    clauses.push(
      'EXISTS(SELECT 1 FROM printings pv ' +
        (held ? 'JOIN holdings hv ON hv.printing_id=pv.id AND hv.user_id=? ' : '') +
        'WHERE pv.card_id=c.id AND pv.variant=?' +
        (held && q.album ? ' AND hv.album_id=?' : '') +
        ')',
    );
    if (held) args.push(user);
    args.push(q.variant);
    if (held && q.album) args.push(q.album);
  }
  const nprints = '(SELECT count(*) FROM printings pp WHERE pp.card_id=c.id)';
  switch (q.mode) {
    case 'owned':
      clauses.push('o.copies>0');
      break;
    case 'missing':
      clauses.push('o.card_id IS NULL');
      break;
    case 'partial':
      clauses.push('o.owned_prints>0 AND o.owned_prints<' + nprints);
      break;
    case 'complete':
      clauses.push('o.owned_prints>0 AND o.owned_prints=' + nprints);
      break;
    case 'missingPrints':
      clauses.push('coalesce(o.owned_prints,0)<' + nprints);
      break;
  }
  const from =
    ' FROM illustrated_cards c JOIN sets s ON s.id=c.set_id LEFT JOIN owned o ON o.card_id=c.id ' +
    (clauses.length ? 'WHERE ' + clauses.join(' AND ') : '');
  const total = one(summary + 'SELECT count(*) n' + from, ...args).n;
  const quoteOrder = q.sort === 'ask-low' || q.sort === 'ask-high';
  const askConditions = [
    'ap.card_id=c.id',
    'a.available=1',
    "a.currency='CZK'",
    "julianday(a.observed) BETWEEN julianday('now','-48 hours') AND julianday('now')",
  ];
  const offerArgs = [];
  if (quoteOrder && q.variant) {
    askConditions.push('ap.variant=?');
    offerArgs.push(q.variant);
  }
  if (quoteOrder && q.mode === 'owned') {
    askConditions.push(
      'EXISTS(SELECT 1 FROM holdings ah WHERE ah.user_id=? AND ah.printing_id=ap.id' +
        (q.album ? ' AND ah.album_id=?' : '') +
        ')',
    );
    offerArgs.push(user);
    if (q.album) offerArgs.push(q.album);
  }
  if (quoteOrder && q.mode === 'missingPrints') {
    askConditions.push(
      'NOT EXISTS(SELECT 1 FROM holdings ah WHERE ah.user_id=? AND ah.printing_id=ap.id)',
    );
    offerArgs.push(user);
  }
  const ask = quoteOrder
    ? ',(SELECT min(a.amount) FROM printings ap JOIN seller_offers a ON a.printing_id=ap.id WHERE ' +
      askConditions.join(' AND ') +
      ') ask_czk'
    : '';
  // Default: newest release first. Owned cards group by series (newest series first), then set.
  const order =
    orders.get(q.sort) ||
    (q.mode === 'owned'
      ? '(SELECT max(sr.released) FROM sets sr WHERE sr.series=s.series) DESC,s.series,s.released DESC'
      : 's.released DESC');
  const ownershipArgs = scoped ? 2 : 1;
  const rows = all(
    summary +
      `SELECT c.*,s.name set_name,s.code,coalesce(o.copies,0) copies,coalesce(o.owned_prints,0) owned_prints,${nprints} printings` +
      ask +
      from +
      ' ORDER BY ' +
      order +
      ',s.released DESC,c.set_id,' +
      numberOrder +
      ',c.id LIMIT ? OFFSET ?',
    ...args.slice(0, ownershipArgs),
    ...offerArgs,
    ...args.slice(ownershipArgs),
    limit,
    (page - 1) * limit,
  );
  if (q.mode === 'missingPrints' && rows.length) {
    const missing = all(
      `SELECT p.card_id,p.id,p.variant,p.edition,p.source,p.rule_id FROM printings p
       WHERE p.card_id IN (SELECT value FROM json_each(?))
       AND NOT EXISTS (SELECT 1 FROM holdings h WHERE h.user_id=? AND h.printing_id=p.id)
       ${q.variant ? 'AND p.variant=?' : ''} ORDER BY p.variant`,
      JSON.stringify(rows.map((x) => x.id)),
      user,
      ...(q.variant ? [q.variant] : []),
    );
    const byCard = new Map();
    for (const p of missing) {
      let arr = byCard.get(p.card_id);
      if (!arr) byCard.set(p.card_id, (arr = []));
      arr.push(p);
    }
    for (const row of rows) row.missing = byCard.get(row.id) || [];
  }
  const quotes = pricesForCards(
    db,
    rows.map((r) => r.id),
  );
  // Batched ownership lookup replaces up to 96 per-card SQL queries on owned collection pages.
  let ownedByCard = null;
  if (q.mode === 'owned' && rows.length) {
    ownedByCard = new Map();
    const albumId = Number(q.album) || 0;
    for (const o of all(
      `SELECT DISTINCT p.card_id, h.printing_id FROM holdings h JOIN printings p ON h.printing_id=p.id
       WHERE h.user_id=? AND p.card_id IN (SELECT value FROM json_each(?)) AND (?=0 OR h.album_id=?)`,
      user,
      JSON.stringify(rows.map((r) => r.id)),
      albumId,
      albumId,
    )) {
      let set = ownedByCard.get(o.card_id);
      if (!set) ownedByCard.set(o.card_id, (set = new Set()));
      set.add(o.printing_id);
    }
  }
  for (const r of rows) {
    let prices = quotes.get(r.id);
    if (ownedByCard) {
      const ids = ownedByCard.get(r.id) || new Set();
      prices = prices.filter((p) => ids.has(p.id));
    }
    r.quotes = prices.filter(
      (p) => (!q.variant || p.variant === q.variant) && (p.references.length || p.offers.length),
    );
  }
  return { rows, total, page, limit };
}
export function cardDetail(user, id) {
  const c = one(
    'SELECT c.*,s.name set_name,s.code,s.series FROM illustrated_cards c JOIN sets s ON s.id=c.set_id WHERE c.id=?',
    id,
  );
  if (!c) fail('card_not_found', 404);
  const printings = all(
    'SELECT p.*,coalesce(sum(h.qty),0) qty FROM printings p LEFT JOIN holdings h ON h.printing_id=p.id AND h.user_id=? WHERE p.card_id=? GROUP BY p.id ORDER BY p.variant,p.edition',
    user,
    id,
  );
  return {
    ...c,
    energy_type: energyType(c.id),
    origins: cardOrigins(c.id),
    quotes: pricesForCards(db, [id]).get(id),
    printings,
    pending: all(
      'SELECT p.*,a.name album FROM pending_album_cards p JOIN albums a ON a.id=p.album_id WHERE p.user_id=? AND p.card_id=?',
      user,
      id,
    ),
    holdings: all(
      'SELECT h.* FROM holdings h JOIN printings p ON p.id=h.printing_id WHERE h.user_id=? AND p.card_id=?',
      user,
      id,
    ),
    note: one('SELECT note FROM notes WHERE user_id=? AND card_id=?', user, id)?.note || '',
    prices: all(
      'SELECT v.* FROM prices v JOIN printings p ON p.id=v.printing_id WHERE p.card_id=? ORDER BY observed DESC LIMIT 100',
      id,
    ),
  };
}
export function options(user) {
  return {
    distributions: all(
      "SELECT variant,count(*) printings,count(DISTINCT card_id) cards FROM printings WHERE variant IN ('Trick or Trade','Holiday Calendar','Prize Pack','Battle Academy') GROUP BY variant ORDER BY variant",
    ),
    sets: all('SELECT id,name,code,series,released FROM sets ORDER BY released DESC,name').map(withSymbol),
    rarities: all("SELECT DISTINCT rarity FROM cards WHERE rarity<>'' ORDER BY rarity").map(
      (x) => x.rarity,
    ),
    variants: all('SELECT id FROM variants ORDER BY id').map((x) => x.id),
    albums: all('SELECT id,name FROM albums WHERE user_id=? ORDER BY id', user),
  };
}
export function exportInventory(user) {
  const { priced, valuation } = dashboard(user);
  return {
    generated: new Date().toISOString(),
    items: all(
      `SELECT c.id card_id,c.name,c.number,c.rarity,s.code,p.id printing_id,p.variant,p.edition,a.name album,h.qty,coalesce(n.note,'') note
 FROM holdings h JOIN printings p ON p.id=h.printing_id JOIN cards c ON c.id=p.card_id JOIN sets s ON s.id=c.set_id JOIN albums a ON a.id=h.album_id LEFT JOIN notes n ON n.user_id=h.user_id AND n.card_id=c.id WHERE h.user_id=? ORDER BY s.code,c.number,p.variant`,
      user,
    ),
    pending_printings: all(
      'SELECT p.card_id,c.name,s.name set_name,p.label source_label,p.qty,a.name album FROM pending_album_cards p JOIN cards c ON c.id=p.card_id JOIN sets s ON s.id=c.set_id JOIN albums a ON a.id=p.album_id WHERE p.user_id=?',
      user,
    ),
    grades: all(
      'SELECT id,printing_id,company,grade,certificate,photo,mime FROM grades WHERE user_id=?',
      user,
    ).map((g) => ({
      ...g,
      photo: g.photo
        ? 'data:' + g.mime + ';base64,' + Buffer.from(g.photo).toString('base64')
        : null,
    })),
    price_observations: all(
      `SELECT * FROM (SELECT pr.*,row_number() OVER(PARTITION BY printing_id,currency ORDER BY observed DESC,id DESC) rank FROM prices pr WHERE printing_id IN(SELECT printing_id FROM holdings WHERE user_id=?)) WHERE rank=1`,
      user,
    ),
    priced_copies: priced,
    values: valuation,
  };
}
