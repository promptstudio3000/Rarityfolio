import { cardOrigins } from './card-origins.mjs';
import { pricesForCards } from './market-data.mjs';
import { fxRates } from './portfolio.mjs';
import { db, all, one, fail, jpShown, activeGame, catalogVisible, withLanguages, GAMES } from './db.mjs';
import { readFileSync } from 'node:fs';
import { mtgCard } from './mtg-catalogue.mjs';
import { ygoCard } from './ygo-catalogue.mjs';
import { opCard } from './op-catalogue.mjs';
import { withTerms } from './v2/offer-terms.mjs';
import { energyTypes, gameClauses } from './card-kinds.mjs';
// Expansion symbols (scripts/fetch-set-symbols.mjs); sets without one get a placeholder icon.
const symbols = (() => {
  try {
    return JSON.parse(readFileSync(new URL('../data/set-symbols.json', import.meta.url), 'utf8')).sets || {};
  } catch {
    return {};
  }
})();
const withSymbol = (s) => ({ ...s, symbol: symbols[s.id]?.asset || '' });
// Pokémon energy type per card (server/card-kinds.mjs); colours the scanner celebration.
function energyType(id) {
  const type = energyTypes()[id];
  return (Array.isArray(type) ? type[0] : type) || '';
}
const metric = `
WITH owned AS (
 SELECT h.card_id, sum(h.qty) copies, count(DISTINCT h.printing_id) owned_prints, max(h.updated) latest
 FROM card_holdings h WHERE h.user_id=? GROUP BY h.card_id
)`;
/**
 * Sets with the collector's progress. Japanese sets (lang 'ja') are left out while switched off
 * (server/jp-catalogue.mjs), unless withHidden: Expansions then lists them with hidden=1 in a
 * collapsed section of their own.
 */
export function setList(user, album = 0, { withHidden = false } = {}) {
  return all(
    (album ? metric.replace('WHERE h.user_id=?', 'WHERE h.user_id=? AND h.album_id=?') : metric) +
      ` SELECT s.*,(SELECT complete FROM collector_set_coverage k WHERE k.set_id=s.id) coverage_complete,count(c.id) total,count(o.card_id) owned,coalesce(sum(o.copies),0) copies,coalesce(sum(o.owned_prints),0) owned_printings,
 (SELECT count(*) FROM cards sc JOIN printings sp ON sp.card_id=sc.id WHERE sc.set_id=s.id) printing_total,
 coalesce((SELECT lang FROM set_langs sl WHERE sl.set_id=s.id),'en') lang,lang_hidden(s.id) hidden
 FROM sets s LEFT JOIN cards c ON c.set_id=s.id LEFT JOIN owned o ON o.card_id=c.id WHERE (?=1 AND game_of(s.id)=active_game()) OR lang_hidden(s.id)=0 GROUP BY s.id ORDER BY s.released DESC,s.name`,
    user,
    ...(album ? [album] : []),
    withHidden ? 1 : 0,
  ).map(withSymbol);
}
export function dashboard(user) {
  const totals = one(
    `SELECT (SELECT count(*) FROM cards WHERE ${catalogVisible('id')}) total,(SELECT count(*) FROM printings WHERE ${catalogVisible('id')}) printings,
 (SELECT count(*) FROM sets WHERE lang_hidden(id)=0) sets,coalesce(sum(h.qty),0) copies,count(DISTINCT h.card_id) owned,count(DISTINCT h.printing_id) owned_prints,
 (SELECT coalesce(sum(qty),0) FROM pending_album_cards WHERE user_id=?) pending_copies
 FROM card_holdings h WHERE h.user_id=? AND lang_hidden(h.card_id)=0`,
    user,
    user,
  );
  const recent = all(
    metric +
      `SELECT c.*,s.code,o.* FROM owned o JOIN illustrated_cards c ON c.id=o.card_id JOIN sets s ON s.id=c.set_id WHERE lang_hidden(c.id)=0 ORDER BY latest DESC,c.id LIMIT 8`,
    user,
  );
  const top = all(
    `WITH latest AS (SELECT p.*,row_number() OVER(PARTITION BY p.printing_id,p.currency ORDER BY observed DESC,id DESC) rank
 FROM prices p WHERE p.printing_id IN(SELECT printing_id FROM holdings WHERE user_id=? AND lang_hidden(printing_id)=0)),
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
    'SELECT coalesce(sum(qty),0) n FROM holdings WHERE user_id=? AND lang_hidden(printing_id)=0 AND EXISTS(SELECT 1 FROM prices WHERE prices.printing_id=holdings.printing_id)',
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
  ['price-high', 'price_usd IS NULL,price_usd DESC'],
  ['price-low', 'price_usd IS NULL,price_usd ASC'],
]);
// Price sorts use the price the collection value uses (server/portfolio.mjs valueNow): per
// printing the newest TCGplayer USD reference, otherwise the newest Cardmarket EUR one converted
// to USD. A card counts with its dearest (price-high) or cheapest (price-low) printing among the
// printings the list is about (owned ones in the collection, missing ones in Missing printings).
const PRINT_VALUE = `coalesce(
 (SELECT pv.amount FROM prices pv WHERE pv.printing_id=sp.id AND pv.currency='USD' AND pv.amount>0 ORDER BY pv.observed DESC,pv.id DESC LIMIT 1),
 (SELECT pv.amount*? FROM prices pv WHERE pv.printing_id=sp.id AND pv.currency='EUR' AND pv.amount>0 ORDER BY pv.observed DESC,pv.id DESC LIMIT 1))`;
/** USD for one EUR from the current ČNB fixing; a stale fixing falls back to a typical rate (order only). */
function eurInUsd() {
  const r = fxRates();
  return r?.rates?.EUR && r?.rates?.USD ? r.rates.EUR / r.rates.USD : 1.1;
}
/**
 * The price a price-sorted tile shows: the printing (among `prints`, the list's quotes) whose
 * value decided the order, as its own observation (amount and currency are not converted).
 */
function sortPrice(prints, high, eurUsd) {
  let best = null;
  for (const p of prints) {
    const newest = (cur) =>
      p.references
        .filter((r) => r.currency === cur && r.amount > 0)
        .sort((a, b) => Date.parse(b.observed) - Date.parse(a.observed))[0];
    const ref = newest('USD') || newest('EUR');
    if (!ref) continue;
    const usd = ref.currency === 'USD' ? ref.amount : ref.amount * eurUsd;
    if (!best || (high ? usd > best.usd : usd < best.usd))
      best = {
        usd,
        amount: ref.amount,
        currency: ref.currency,
        printing: p.id,
        label: [p.variant, p.edition].filter(Boolean).join(' · '),
        provider: ref.provider || '',
      };
  }
  return best;
}
/**
 * Catalogue, collection and Missing lists. Japanese cards switched off are left out unless a
 * Japanese set is opened on purpose; a text search then returns them separately in `ja` (first
 * page only) so the app can show them in their own group after the English results.
 * `only` = 'ja' lists just the Japanese cards (that group).
 */
export function cardList(user, q, only = null) {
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
  if (only === 'ja') clauses.push("c.id LIKE 'ja-%'");
  else if (!q.set) clauses.push(catalogVisible('c.id'));
  exact(q.series, 's.series=?');
  exact(q.rarity?.trim(), 'trim(c.rarity)=? COLLATE NOCASE');
  for (const own of gameClauses(q)) {
    clauses.push(own.sql);
    args.push(...own.args);
  }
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
    // The card's printings of that variant first (index printing_card), then the holding by its
    // key. A join let SQLite walk all of the user's holdings for every card (a minute on 12k copies).
    clauses.push(
      'EXISTS(SELECT 1 FROM printings pv WHERE pv.card_id=c.id AND pv.variant=?' +
        (held
          ? ' AND EXISTS(SELECT 1 FROM holdings hv WHERE hv.user_id=? AND hv.printing_id=pv.id' + (q.album ? ' AND hv.album_id=?' : '') + ')'
          : '') +
        ')',
    );
    args.push(q.variant);
    if (held) args.push(user);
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
  // Missing opens on the sets the collector has started: a first card in a set is a decision to
  // collect it, thousands of cards of untouched sets are not "missing". Nothing started = all sets.
  const startedSets = 'SELECT ic.set_id FROM card_holdings hs JOIN illustrated_cards ic ON ic.id=hs.card_id WHERE hs.user_id=?';
  const started =
    q.started === '1' &&
    (q.mode === 'missing' || q.mode === 'missingPrints') &&
    !q.set &&
    !!one('SELECT 1 x FROM (' + startedSets + ') z WHERE lang_hidden(z.set_id)=0 LIMIT 1', user);
  if (started) {
    clauses.push('c.set_id IN (' + startedSets + ')');
    args.push(user);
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
  const priceOrder = q.sort === 'price-high' || q.sort === 'price-low';
  const eurUsd = priceOrder ? eurInUsd() : 1;
  const priceArgs = [];
  let priceCol = '';
  if (priceOrder) {
    const scope = [];
    if (q.variant) {
      scope.push('sp.variant=?');
      priceArgs.push(eurUsd, q.variant);
    } else priceArgs.push(eurUsd);
    if (q.mode === 'owned') {
      scope.push('EXISTS(SELECT 1 FROM holdings ph WHERE ph.user_id=? AND ph.printing_id=sp.id' + (q.album ? ' AND ph.album_id=?' : '') + ')');
      priceArgs.push(user);
      if (q.album) priceArgs.push(q.album);
    } else if (q.mode === 'missingPrints') {
      scope.push('NOT EXISTS(SELECT 1 FROM holdings ph WHERE ph.user_id=? AND ph.printing_id=sp.id)');
      priceArgs.push(user);
    }
    priceCol =
      ',(SELECT ' +
      (q.sort === 'price-high' ? 'max' : 'min') +
      '(' +
      PRINT_VALUE +
      ') FROM printings sp WHERE sp.card_id=c.id' +
      scope.map((s) => ' AND ' + s).join('') +
      ') price_usd';
  }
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
      priceCol +
      from +
      ' ORDER BY ' +
      order +
      ',s.released DESC,c.set_id,' +
      numberOrder +
      ',c.id LIMIT ? OFFSET ?',
    ...args.slice(0, ownershipArgs),
    ...offerArgs,
    ...priceArgs,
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
    if (priceOrder) {
      // The printings the order was computed from (missing ones in Missing printings).
      const held = q.mode === 'missingPrints' ? new Set((r.missing || []).map((p) => p.id)) : null;
      const scoped = prices.filter((p) => (!q.variant || p.variant === q.variant) && (!held || held.has(p.id)));
      r.sort_price = r.price_usd == null ? null : sortPrice(scoped, q.sort === 'price-high', eurUsd);
    }
    r.quotes = prices.filter(
      (p) => (!q.variant || p.variant === q.variant) && (p.references.length || p.offers.length),
    );
  }
  const ja =
    !only && q.q && !q.set && !jpShown() && page === 1 && (!q.mode || q.mode === 'owned')
      ? cardList(user, { ...q, page: 1, limit: Math.min(limit, 24) }, 'ja')
      : null;
  return { rows, total, page, limit, ...(started ? { started: true } : {}), ...(ja && ja.total ? { ja: { rows: ja.rows, total: ja.total } } : {}) };
}
export function cardDetail(user, id) {
  const c = one(
    'SELECT c.*,s.name set_name,s.code,s.series FROM illustrated_cards c JOIN sets s ON s.id=c.set_id WHERE c.id=?',
    id,
  );
  if (!c) fail('card_not_found', 404);
  const printings = all(
    'SELECT p.*,coalesce(sum(h.qty),0) qty FROM printings p LEFT JOIN holdings h ON h.printing_id=p.id AND h.user_id=? WHERE p.card_id=? GROUP BY p.id ORDER BY CASE WHEN p.id GLOB \'op-*\' THEN p.rowid END,p.variant,p.edition',
    user,
    id,
  );
  return {
    ...c,
    energy_type: energyType(c.id),
    // Magic: artist credit, Scryfall link, languages and finishes (null for Pokémon).
    mtg: mtgCard(c.id),
    // Yu-Gi-Oh!: print code, rarities and their Cardmarket products (null otherwise).
    ygo: ygoCard(c.id),
    // One Piece: printed code and every print with its Cardmarket product (null otherwise).
    op: opCard(c.id),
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
    // The user's own offers and requests, to edit them in the listing dialog.
    listings: all(
      'SELECT l.printing_id,l.kind,l.qty FROM listings l JOIN printings p ON p.id=l.printing_id WHERE l.user_id=? AND p.card_id=?',
      user,
      id,
    ).map((l) => (l.kind === 'offer' ? withTerms([l], user)[0] : l)),
    prices: all(
      'SELECT v.* FROM prices v JOIN printings p ON p.id=v.printing_id WHERE p.card_id=? ORDER BY observed DESC LIMIT 100',
      id,
    ),
  };
}
// The catalogue part of options (sets, rarities, finishes) is the same for everyone in one game and
// language choice and changes only with a catalogue refresh, but costs full scans of cards and
// printings (Magic alone has 111k cards, ~4 s cold on the VPS). Every start and every game switch
// asks for it, so it is kept per game until the catalogue stamp below changes, and at most six hours
// for edits that keep the counts (a renamed set); the binders below stay per collector and fresh.
const OPTIONS_TTL = 6 * 60 * 60 * 1000;
const catalogueOptions = new Map();
export const clearOptionsCache = () => catalogueOptions.clear();
function catalogueOptionsFor(rebuild = false) {
  const key = activeGame() + (jpShown() ? ':ja' : '');
  // A new set, card or printing (catalogue refresh, import) changes this stamp at once; max(rowid) is O(1).
  const f = one('SELECT (SELECT count(*) FROM sets) s,(SELECT max(rowid) FROM cards) c,(SELECT max(rowid) FROM printings) p');
  const stamp = f.s + ':' + f.c + ':' + f.p;
  const hit = catalogueOptions.get(key);
  if (!rebuild && hit && hit.stamp === stamp && Date.now() - hit.at < OPTIONS_TTL) return hit.value;
  const value = {
    distributions: all(
      "SELECT variant,count(*) printings,count(DISTINCT card_id) cards FROM printings WHERE variant IN ('Trick or Trade','Holiday Calendar','Prize Pack','Battle Academy') GROUP BY variant ORDER BY variant",
    ),
    sets: all('SELECT id,name,code,series,released FROM sets WHERE lang_hidden(id)=0 ORDER BY released DESC,name').map(withSymbol),
    rarities: all(`SELECT min(trim(rarity)) rarity FROM cards WHERE trim(rarity)<>'' AND ${catalogVisible('id')} GROUP BY trim(rarity) COLLATE NOCASE ORDER BY rarity COLLATE NOCASE`).map(
      (x) => x.rarity,
    ),
    // Only what the active game prints: the vocabulary table holds the finishes and rarities of every game.
    variants: all(`SELECT DISTINCT variant FROM printings WHERE variant<>'' AND ${catalogVisible('card_id')} ORDER BY variant`).map(
      (x) => x.variant,
    ),
  };
  catalogueOptions.set(key, { at: Date.now(), stamp, value });
  return value;
}
/** Builds the catalogue options of each game ahead of the first visitor (start-up, then every few hours). */
export function warmOptions(games) {
  [...new Set(games)].filter((g) => GAMES.includes(g)).forEach((game, i) =>
    setTimeout(() => {
      try {
        withLanguages(false, () => catalogueOptionsFor(true), game);
      } catch (e) {
        console.error('options warm-up', game, e.message);
      }
    }, i * 3000).unref(),
  );
}
export function options(user) {
  return {
    ...catalogueOptionsFor(),
    albums: all('SELECT id,name FROM albums WHERE user_id=? ORDER BY id', user),
    // Binders that hold a card of the active game: the binder filter offers these, adding offers all.
    albums_used: all(
      `SELECT DISTINCT h.album_id id FROM holdings h JOIN printings p ON p.id=h.printing_id WHERE h.user_id=? AND ${catalogVisible('p.card_id')}`,
      user,
    ).map((x) => x.id),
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
