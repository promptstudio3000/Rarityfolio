// Demo accounts for testing every collection layer: Pokémon, Magic, Yu-Gi-Oh!, One Piece, Coins and
// own collections, plus the central account demo-vse with all of their content together. Each account collects a few real sets (20–60 % of the cards), has duplicates on
// offer, wants and watched cards, and trades with the other demo accounts in every state, so the
// Market tabs (Nabídky, Výměny, Hlídám) and the profiles have something to show.
//
//   node scripts/seed-demo-accounts.mjs seed [--password <heslo>]   creates or rebuilds them
//   node scripts/seed-demo-accounts.mjs remove                     deletes them with everything
//   node scripts/seed-demo-accounts.mjs list                       shows the accounts
//
// The server's database comes from RARITYFOLIO_DB like for the server; run it as the server's
// user. Magic and Yu-Gi-Oh! parts need their catalogue (RARITYFOLIO_GAMES=pokemon,mtg,ygo on the
// server); a game without its catalogue is skipped. "seed" again rebuilds the content from
// scratch (same handles, same passwords unless --password is given). Real collectors never see
// demo accounts in the Market unless RARITYFOLIO_DEMO_MARKET=public (server/demo.mjs).
// Passwords are printed once and never stored in the repository.
import { randomBytes, scryptSync } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { db, one, all, run, transaction, changeQuantity } from '../server/db.mjs';
import { routes } from '../server/v2/routes.mjs';
import '../server/v2/index.mjs';
import { proposeTrade, actTrade, reviewTrade, free } from '../server/v2/trades.mjs';
import { saveSpace, saveItem, saveOrder, PRESETS } from '../server/collections.mjs';
import { markCoin, setView } from '../server/coins-sets.mjs';
import { purgeUser, TERMS_VERSION } from '../server/account.mjs';
import { demoIds, saveDemoIds } from '../server/demo.mjs';

/* ---------- Who the demo collectors are ---------- */
// sets: [set id, share of its cards owned]. The first game is the account's main layer.
export const ACCOUNTS = [
  {
    handle: 'demo-pokemon',
    bio: 'Demo: mostly Scarlet & Violet and 151. I trade duplicates and happily meet up in Prague.',
    since: 2016,
    place: { country: 'CZ', area: 'PHA', city: 'Praha' },
    games: ['pokemon', 'mtg', 'ygo'],
    sets: [
      ['sv03.5', 0.58],
      ['sv08.5', 0.42],
      ['sv08', 0.3],
      ['base1', 0.24],
      ['mtg-fdn', 0.08],
      ['ygo-rota', 0.12],
    ],
  },
  {
    handle: 'demo-magic',
    bio: 'Demo: Magic from Bloomburrow on, Commander, sometimes Pokémon for the kids. Brno and around.',
    since: 2009,
    place: { country: 'CZ', area: 'JHM', city: 'Brno' },
    games: ['mtg', 'pokemon', 'ygo'],
    sets: [
      ['mtg-blb', 0.52],
      ['mtg-dsk', 0.36],
      ['mtg-fdn', 0.26],
      ['mtg-mh3', 0.22],
      ['sv03.5', 0.22],
      ['ygo-lob', 0.06],
    ],
  },
  {
    handle: 'demo-yugioh',
    bio: 'Demo: Yu-Gi-Oh! from LOB to Quarter Century Bonanza. Trades in person in Ostrava or by post.',
    since: 2004,
    place: { country: 'CZ', area: 'MSK', city: 'Ostrava' },
    games: ['ygo', 'mtg', 'pokemon'],
    sets: [
      ['ygo-lob', 0.4],
      ['ygo-ra03', 0.3],
      ['ygo-rota', 0.46],
      ['ygo-blc1', 0.25],
      ['mtg-dsk', 0.2],
      ['sv08', 0.12],
    ],
  },
  {
    handle: 'demo-onepiece',
    bio: 'Demo: One Piece TCG since Romance Dawn. Leaders and alt arts, trades in Liberec or by post.',
    since: 2022,
    place: { country: 'CZ', area: 'LBK', city: 'Liberec' },
    games: ['op', 'pokemon'],
    sets: [
      ['op-op01', 0.45],
      ['op-op05', 0.36],
      ['op-op09', 0.26],
      ['op-op13', 0.22],
      ['sv08.5', 0.12],
    ],
  },
  {
    handle: 'demo-mix',
    bio: 'Demo: a bit of everything. Pokémon, Magic, Yu-Gi-Oh!, plus pins and a few coins.',
    since: 2012,
    place: { country: 'SK', area: 'BA', city: 'Bratislava' },
    games: ['pokemon', 'mtg', 'ygo', 'op'],
    sets: [
      ['sv08.5', 0.3],
      ['sv08', 0.25],
      ['mtg-blb', 0.24],
      ['mtg-mh3', 0.1],
      ['ygo-lob', 0.24],
      ['ygo-blc1', 0.32],
      ['op-op01', 0.22],
    ],
    own: 'pins',
    coins: [
      ['ecb-2e-2023', 0.3],
      ['ecb-2e-2024', 0.25],
    ],
  },
  {
    handle: 'demo-mince',
    main: 'mince',
    bio: 'Demo: coin collector. Czech commemoratives and €2 commemoratives, plus postcards and some Pokémon.',
    since: 1998,
    place: { country: 'CZ', area: 'PLK', city: 'Plzeň' },
    games: ['pokemon'],
    sets: [
      ['base1', 0.3],
      ['sv03.5', 0.2],
    ],
    own: 'postcards',
    coins: [
      ['cnb-cz-200', 0.28],
      ['cnb-cs-100', 0.36],
      ['cnb-cz-5000', 0.22],
      ['ecb-2e-2022', 0.4],
      ['ecb-2e-2023', 0.5],
      ['ecb-2e-2024', 0.45],
    ],
  },
];
// The central account holds everything of all the demo accounts above together (one login to see it all).
export const CENTRAL = {
  handle: 'demo-vse',
  main: 'vše',
  bio: 'Demo: the central account with everything of the other demo accounts. Every game, coins, pins and postcards.',
  since: 2000,
  place: { country: 'CZ', area: 'HKK', city: 'Hradec Králové' },
  sets: [],
};
const GAME_ORDER = { pokemon: 'pokemon', mtg: 'mtg', ygo: 'ygo', op: 'op' };

/* ---------- Deterministic randomness (same seed, same collection) ---------- */
function rng(seedText) {
  let h = 1779033703 ^ seedText.length;
  for (let i = 0; i < seedText.length; i++) h = Math.imul(h ^ seedText.charCodeAt(i), 3432918353), (h = (h << 13) | (h >>> 19));
  return () => {
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    h ^= h >>> 16;
    return (h >>> 0) / 4294967296;
  };
}
const shuffle = (list, r) => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};
const gameOfSet = (id) => (id.startsWith('mtg-') ? 'mtg' : id.startsWith('ygo-') ? 'ygo' : id.startsWith('op-') ? 'op' : 'pokemon');
const BASE_VARIANT = /^(normal|nonfoil|unlimited|1st edition)$/i;

/** Cards of a set with their base printing, extra printings and reference price (USD/EUR). */
function setCards(setId) {
  const rows = all(
    `SELECT c.id card_id,c.number,c.name,p.id printing,p.variant,
       (SELECT x.amount FROM prices x WHERE x.printing_id=p.id AND x.currency IN ('USD','EUR') ORDER BY x.observed DESC LIMIT 1) price
     FROM cards c JOIN printings p ON p.card_id=c.id
     WHERE c.set_id=? AND p.lang='en' ORDER BY c.number,p.variant`,
    setId,
  );
  const cards = new Map();
  for (const r of rows) {
    const c = cards.get(r.card_id) || { card: r.card_id, name: r.name, number: r.number, prints: [] };
    c.prints.push({ id: r.printing, variant: r.variant, price: r.price || 0 });
    cards.set(r.card_id, c);
  }
  for (const c of cards.values()) {
    c.base = c.prints.find((p) => BASE_VARIANT.test(p.variant)) || [...c.prints].sort((a, b) => (a.price || 1e9) - (b.price || 1e9))[0];
    c.price = Math.max(...c.prints.map((p) => p.price));
  }
  return [...cards.values()];
}

/* ---------- Accounts ---------- */
function hashPassword(pass) {
  const salt = randomBytes(16).toString('hex');
  return salt + ':' + scryptSync(pass, salt, 64).toString('hex');
}
const makePassword = () => 'demo-' + randomBytes(5).toString('hex');
const call = (key, u, b = {}, q = {}) => routes.get(key).fn({ u, b, q });

/** Removes every demo account and what it stored; trades between two demo accounts go entirely. */
export function removeDemo() {
  const ids = [...demoIds()].filter((id) => one('SELECT id FROM users WHERE id=?', id));
  const handles = ids.map((id) => one('SELECT handle FROM users WHERE id=?', id).handle);
  if (ids.length) {
    const list = JSON.stringify(ids);
    transaction(() => {
      db.exec('PRAGMA defer_foreign_keys=ON');
      const inner = `SELECT id FROM trade2 WHERE a_user IN (SELECT value FROM json_each('${list}')) AND b_user IN (SELECT value FROM json_each('${list}'))`;
      for (const t of ['trade2_items', 'trade_protection', 'trade_reviews']) run(`DELETE FROM ${t} WHERE trade_id IN (${inner})`);
      run(`UPDATE trade2 SET parent_id=NULL WHERE parent_id IN (${inner})`);
      run(`DELETE FROM trade2 WHERE id IN (${inner})`);
    });
    for (const id of ids) purgeUser(id);
  }
  saveDemoIds([]);
  return handles;
}

function createUser(a, hash) {
  if (one('SELECT id FROM users WHERE handle=?', a.handle)) throw new Error(`${a.handle} already exists and is not a demo account`);
  const id = Number(
    run("INSERT INTO users(handle,password,visible,lang,terms_accepted) VALUES(?,?,1,'cs',?)", a.handle, hash, TERMS_VERSION).lastInsertRowid,
  );
  run(
    'INSERT INTO user_profiles(user_id,bio,since_year,show_stats,show_top,show_value) VALUES(?,?,?,1,1,1) ON CONFLICT(user_id) DO UPDATE SET bio=excluded.bio,since_year=excluded.since_year',
    id,
    a.bio,
    a.since,
  );
  call('POST trade-settings', id, { place: a.place, meetup: true, post: true });
  return id;
}

/** Holdings of one account in its sets; returns what it owns per set for wants and offers later. */
function collect(u, a, catalogue) {
  const r = rng(a.handle);
  const owned = [];
  const albums = new Map();
  for (const [setId, share] of a.sets) {
    const cards = catalogue.get(setId);
    if (!cards?.length) continue;
    const set = one('SELECT name FROM sets WHERE id=?', setId);
    const albumName = set.name.slice(0, 60);
    const album = Number(run('INSERT INTO albums(user_id,name) VALUES(?,?)', u, albumName).lastInsertRowid);
    albums.set(setId, album);
    // Cheap cards are more likely to be owned than chase cards, like in a real binder.
    const cheapFirst = shuffle(cards, r).sort((x, y) => (x.price > 25) - (y.price > 25) || (r() < 0.5 ? -1 : 1));
    const n = Math.max(1, Math.round(cards.length * share));
    for (const c of cheapFirst.slice(0, n)) {
      const qty = r() < 0.22 ? 2 + Math.floor(r() * 3) : 1;
      changeQuantity(u, c.base.id, album, qty);
      owned.push({ set: setId, card: c, printing: c.base.id, qty });
      const extra = c.prints.find((p) => p.id !== c.base.id);
      if (extra && r() < 0.12) {
        changeQuantity(u, extra.id, album, 1);
        owned.push({ set: setId, card: c, printing: extra.id, qty: 1 });
      }
    }
    if (share >= 0.2) call('POST goal', u, { set: setId, mode: 'cards' });
  }
  // The richest album is on show in the profile.
  const top = [...albums.values()][0];
  if (top) run('INSERT OR IGNORE INTO album_showcase(album_id,user_id) VALUES(?,?)', top, u);
  return owned;
}

/** Duplicates (and a few valuable singles) go on offer. */
function offer(u, a, owned) {
  const r = rng(a.handle + ':offer');
  let n = 0;
  for (const o of shuffle(owned, r)) {
    const qty = o.qty > 1 ? o.qty - 1 : o.card.price >= 4 && r() < 0.08 ? 1 : 0;
    if (!qty || n >= 70) continue;
    run("INSERT INTO listings(user_id,printing_id,kind,qty) VALUES(?,?,'offer',?)", u, o.printing, qty);
    n++;
  }
  return n;
}

/** Wants: missing cards of the account's sets, first those another demo account offers; watched chase cards. */
function wish(u, a, catalogue) {
  const r = rng(a.handle + ':want');
  const have = new Set(all('SELECT DISTINCT printing_id p FROM holdings WHERE user_id=?', u).map((x) => x.p));
  const offered = new Set(all("SELECT printing_id p FROM listings WHERE kind='offer' AND user_id<>?", u).map((x) => x.p));
  let wants = 0,
    watched = 0;
  for (const [setId] of a.sets) {
    const missing = (catalogue.get(setId) || []).filter((c) => !c.prints.some((p) => have.has(p.id)));
    const fromOthers = shuffle(
      missing.filter((c) => offered.has(c.base.id)),
      r,
    ).slice(0, 10);
    for (const c of fromOthers) {
      run("INSERT OR IGNORE INTO listings(user_id,printing_id,kind,qty) VALUES(?,?,'want',1)", u, c.base.id);
      wants++;
    }
    const chase = missing
      .filter((c) => c.price > 0)
      .sort((x, y) => y.price - x.price)
      .slice(0, 4);
    for (const c of chase) {
      const p = c.prints.reduce((best, x) => (x.price > best.price ? x : best), c.prints[0]);
      run('INSERT OR IGNORE INTO wish_items(user_id,printing_id,discount) VALUES(?,?,?)', u, p.id, [10, 15, 20][Math.floor(r() * 3)]);
      watched++;
    }
  }
  return { wants, watched };
}

/* ---------- Own collections: coins and a custom one ---------- */
// The international grades of the English Coins template (PRESETS.coins in server/collections.mjs).
const COIN_GRADES = ['Uncirculated (UNC / MS)', 'About uncirculated (AU)', 'Extremely fine (XF)', 'Very fine (VF)'];
function coinPrice(v, r) {
  const face = Number(v.value) || 0;
  if (v.unit === '€') return Math.round(face * 25 * (1.2 + r() * 1.5));
  if (face >= 1000) return Math.round(face * (2.2 + r() * 2));
  if (face >= 100) return Math.round(face * (2.5 + r() * 4));
  return Math.round(150 + r() * 600);
}
function collectCoins(u, a) {
  if (!a.coins) return 0;
  const r = rng(a.handle + ':coins');
  const space = saveSpace(u, { preset: 'coins', name: 'Coins', palette: 'gold', mark: 'coin', lang: 'en' });
  let n = 0;
  for (const [key, share] of a.coins) {
    let coins;
    try {
      coins = setView(u, space.id, key, 'en').coins;
    } catch {
      continue;
    }
    const list = shuffle(coins, r);
    const own = Math.max(1, Math.round(list.length * share));
    for (const c of list.slice(0, own)) {
      const item = markCoin(u, { space: space.id, ref: c.ref, state: 'owned' });
      saveItem(u, {
        id: item.id,
        est_amount: coinPrice(c, r),
        est_currency: 'CZK',
        est_source: 'Demo estimate',
        f_grade: COIN_GRADES[Math.floor(r() * COIN_GRADES.length)],
        f_quality: c.unit === '€' ? 'Circulation' : r() < 0.4 ? 'Proof' : 'Brilliant uncirculated (BU)',
        origin: ['shop', 'auction', 'trade', 'gift'][Math.floor(r() * 4)],
      });
      n++;
    }
    // A few of the missing ones are wanted ("Hledám").
    for (const c of list.slice(own, own + 3)) markCoin(u, { space: space.id, ref: c.ref, state: 'wanted' });
  }
  return n;
}

// Pins and postcards in English like the rest of the demo (Rarityfolio is English first): the
// collection is made in English, so its preset fields show in each viewer's language anyway.
const PINS = [
  ['Nagano 1998 Olympic Games', 1998, 'JP', 'Enamel', 'Sport'],
  ['Ice Hockey World Championship Prague 2015', 2015, 'CZ', 'Enamel', 'Sport'],
  ['Pokémon World Championships 2019', 2019, 'US', 'Metal', 'Pokémon'],
  ['Pokémon World Championships 2023 Yokohama', 2023, 'JP', 'Enamel', 'Pokémon'],
  ['Pikachu Illustrator pin', 2021, 'JP', 'Enamel', 'Pokémon'],
  ['Magic: The Gathering 30th Anniversary', 2023, 'US', 'Metal', 'Magic'],
  ['MagicCon Barcelona', 2024, 'ES', 'Enamel', 'Magic'],
  ['Yu-Gi-Oh! WCQ Europe', 2023, 'DE', 'Metal', 'Yu-Gi-Oh!'],
  ['Prague Castle', 2005, 'CZ', 'Metal', 'Cities'],
  ['Bratislava Castle', 2010, 'SK', 'Enamel', 'Cities'],
  ['ČSA Czechoslovak Airlines', 1985, 'CS', 'Enamel', 'Aviation'],
  ['Škoda 100 years', 1995, 'CZ', 'Metal', 'Cars'],
  ['Tatra T87', 1990, 'CZ', 'Enamel', 'Cars'],
  ['Route 66', 1975, 'US', 'Metal', 'Travel'],
  ['Spartakiad 1985', 1985, 'CS', 'Enamel', 'Sport'],
  ['Expo 58 Brussels', 1958, 'BE', 'Enamel', 'History'],
  ['Mickey Mouse 50', 1978, 'US', 'Enamel', 'Cartoons'],
  ['The Little Mole', 1990, 'CS', 'Enamel', 'Cartoons'],
  ['Moomins', 1995, 'FI', 'Enamel', 'Cartoons'],
  ['Slovan Bratislava', 1969, 'CS', 'Metal', 'Sport'],
  ['Sparta Prague', 1993, 'CZ', 'Metal', 'Sport'],
  ['Pokémon Center Tokyo DX', 2019, 'JP', 'Enamel', 'Pokémon'],
];
const POSTCARDS = [
  ['Charles Bridge in winter', 1925, 'CZ', 'Prague', 'Orbis', true],
  ['Prague astronomical clock', 1930, 'CZ', 'Prague', 'Orbis', true],
  ['Pilsen, Republic Square', 1912, 'CZ', 'Pilsen', 'Jos. Sterzl', true],
  ['Pilsner Urquell brewery', 1935, 'CZ', 'Pilsen', 'Pilsner Urquell', false],
  ['Karlovy Vary, Hot Spring Colonnade', 1908, 'CZ', 'Karlovy Vary', 'Brück & Sohn', true],
  ['Mariánské Lázně', 1929, 'CZ', 'Mariánské Lázně', 'Brück & Sohn', true],
  ['Sněžka', 1938, 'CZ', 'Giant Mountains', 'Fotoateliér Riesengebirge', true],
  ['Karlštejn Castle', 1956, 'CS', 'Karlštejn', 'Orbis', false],
  ['Bratislava, Michael’s Gate', 1960, 'CS', 'Bratislava', 'Tatran', true],
  ['High Tatras, Štrbské Pleso', 1964, 'CS', 'Tatras', 'Tatran', true],
  ['Brno, Petrov', 1911, 'CZ', 'Brno', 'Ottmar Zieher', true],
  ['Olomouc, Holy Trinity Column', 1927, 'CZ', 'Olomouc', 'Orbis', false],
  ['Český Krumlov', 1948, 'CS', 'Český Krumlov', 'Orbis', true],
  ['Telč, main square', 1970, 'CS', 'Telč', 'Pressfoto', true],
  ['Vienna, St Stephen’s Cathedral', 1905, 'AT', 'Vienna', 'Brüder Kohn', true],
  ['Paris, Eiffel Tower', 1937, 'FR', 'Paris', 'Yvon', true],
  ['Liberec, Ještěd', 1975, 'CS', 'Liberec', 'Pressfoto', false],
  ['Kutná Hora, St Barbara’s Church', 1932, 'CZ', 'Kutná Hora', 'Orbis', true],
];
function collectOwn(u, a) {
  if (!a.own) return 0;
  const r = rng(a.handle + ':own');
  const pins = a.own === 'pins';
  const space = saveSpace(u, { preset: a.own, name: pins ? 'Pins' : 'Postcards', lang: 'en' });
  const albums = pins ? ['Sport', 'Card games', 'Other'] : ['Bohemia', 'Moravia and Slovakia', 'Abroad'];
  const albumIds = albums.map(
    (name, i) => Number(run('INSERT INTO space_albums(space_id,name,position) VALUES(?,?,?)', space.id, name, i).lastInsertRowid),
  );
  let n = 0;
  for (const row of pins ? PINS : POSTCARDS) {
    const wanted = r() < 0.15;
    const common = {
      space: space.id,
      state: wanted ? 'wanted' : 'owned',
      title: row[0],
      year_from: row[1],
      year_to: row[1],
      country: row[2],
      condition: ['excellent', 'very good', 'good'][Math.floor(r() * 3)],
      est_amount: wanted ? null : Math.round(80 + r() * (pins ? 900 : 1400)),
      est_currency: 'CZK',
      origin: wanted ? null : ['shop', 'trade', 'gift', 'inheritance', 'other'][Math.floor(r() * 5)],
      tags: [pins ? row[4] : row[3]],
    };
    const album = pins
      ? albumIds[row[4] === 'Sport' ? 0 : /Pokémon|Magic|Yu-Gi-Oh/.test(row[4]) ? 1 : 2]
      : albumIds[row[2] === 'CZ' || (row[2] === 'CS' && !/Bratislava|Tatras/.test(row[3])) ? 0 : ['CS', 'SK'].includes(row[2]) ? 1 : 2];
    const extra = pins
      ? { f_material: row[3], f_fastening: 'Pin', f_theme: row[4] }
      : { f_place: row[3], f_publisher: row[4], f_sent: row[5] };
    saveItem(u, { ...common, ...extra, album });
    n++;
  }
  return n;
}

/* ---------- Central account: everything of the others together ---------- */
function mergeInto(c, sources) {
  const ids = JSON.stringify(sources.map((s) => s.id));
  const albums = new Map();
  const albumOf = (name) => {
    if (!albums.has(name)) albums.set(name, Number(run('INSERT INTO albums(user_id,name) VALUES(?,?)', c, name).lastInsertRowid));
    return albums.get(name);
  };
  for (const h of all(
    `SELECT h.printing_id p,sum(h.qty) q,min(a.name) name FROM holdings h JOIN albums a ON a.id=h.album_id
     WHERE h.user_id IN (SELECT value FROM json_each(?)) GROUP BY h.printing_id ORDER BY min(a.id)`,
    ids,
  ))
    changeQuantity(c, h.p, albumOf(h.name), Math.min(h.q, 999));
  const first = [...albums.values()][0];
  if (first) run('INSERT OR IGNORE INTO album_showcase(album_id,user_id) VALUES(?,?)', first, c);
  run(
    `INSERT INTO listings(user_id,printing_id,kind,qty)
     SELECT ?,l.printing_id,'offer',min(sum(l.qty),(SELECT sum(qty) FROM holdings WHERE user_id=? AND printing_id=l.printing_id))
     FROM listings l WHERE l.kind='offer' AND l.user_id IN (SELECT value FROM json_each(?)) GROUP BY l.printing_id`,
    c,
    c,
    ids,
  );
  const notOwned = `printing_id NOT IN (SELECT printing_id FROM holdings WHERE user_id=${Number(c)})`;
  run(
    `INSERT OR IGNORE INTO listings(user_id,printing_id,kind,qty) SELECT DISTINCT ?,printing_id,'want',1 FROM listings
     WHERE kind='want' AND user_id IN (SELECT value FROM json_each(?)) AND ${notOwned}`,
    c,
    ids,
  );
  run(
    `INSERT OR IGNORE INTO wish_items(user_id,printing_id,discount) SELECT ?,printing_id,max(discount) FROM wish_items
     WHERE user_id IN (SELECT value FROM json_each(?)) AND ${notOwned} GROUP BY printing_id`,
    c,
    ids,
  );
  for (const g of all(`SELECT DISTINCT set_id,mode FROM goals WHERE user_id IN (SELECT value FROM json_each(?))`, ids))
    call('POST goal', c, { set: g.set_id, mode: g.mode });
  // Own collections: one per preset (coins of two accounts land in one Mince collection).
  const cols = all('PRAGMA table_info(items)')
    .map((x) => x.name)
    .filter((n) => !['id', 'user_id', 'space_id', 'album_id'].includes(n));
  const spaces = new Map();
  let items = 0;
  for (const s of all(`SELECT * FROM spaces WHERE user_id IN (SELECT value FROM json_each(?)) AND archived IS NULL ORDER BY id`, ids)) {
    // The copy is made in the language of the source, so its stored field values fit the options.
    const first = PRESETS[s.preset]?.fields[0]?.[1];
    const lang = first?.cs && one('SELECT label FROM space_fields WHERE space_id=? ORDER BY position LIMIT 1', s.id)?.label === first.cs ? 'cs' : 'en';
    if (!spaces.has(s.preset)) spaces.set(s.preset, saveSpace(c, { preset: s.preset, name: s.name, palette: s.palette, mark: s.mark, lang }).id);
    const target = spaces.get(s.preset);
    for (const a of all('SELECT name,position FROM space_albums WHERE space_id=? ORDER BY position', s.id))
      if (!one('SELECT 1 FROM space_albums WHERE space_id=? AND name=?', target, a.name))
        run('INSERT INTO space_albums(space_id,name,position) VALUES(?,?,?)', target, a.name, a.position);
    for (const it of all('SELECT * FROM items WHERE space_id=? AND removed IS NULL ORDER BY id', s.id)) {
      const albumName = it.album_id ? one('SELECT name FROM space_albums WHERE id=?', it.album_id)?.name : null;
      const album = albumName ? one('SELECT id FROM space_albums WHERE space_id=? AND name=?', target, albumName)?.id ?? null : null;
      const id = Number(
        run(
          `INSERT INTO items(user_id,space_id,album_id,${cols.join(',')}) VALUES(?,?,?,${cols.map(() => '?').join(',')})`,
          c,
          target,
          album,
          ...cols.map((k) => it[k]),
        ).lastInsertRowid,
      );
      run('INSERT INTO item_tags(item_id,tag) SELECT ?,tag FROM item_tags WHERE item_id=?', id, it.id);
      items++;
    }
  }
  return {
    cards: one('SELECT coalesce(sum(qty),0) n FROM holdings WHERE user_id=?', c).n,
    offers: one("SELECT count(*) n FROM listings WHERE user_id=? AND kind='offer'", c).n,
    wants: one("SELECT count(*) n FROM listings WHERE user_id=? AND kind='want'", c).n,
    watched: one('SELECT count(*) n FROM wish_items WHERE user_id=?', c).n,
    items,
  };
}

/* ---------- Trades between the demo accounts ---------- */
const STATES = ['proposed', 'accepted', 'completed', 'proposed', 'declined'];
function tradeBetween(a, b, game, state, i) {
  const prefix = {
    mtg: "p.id LIKE 'mtg-%'",
    ygo: "p.id LIKE 'ygo-%'",
    op: "p.id LIKE 'op-%'",
    pokemon: "p.id NOT LIKE 'mtg-%' AND p.id NOT LIKE 'ygo-%' AND p.id NOT LIKE 'op-%'",
  }[game];
  // What a asks for: b's offers, preferably cards a wants.
  const bOffers = all(
    `SELECT l.printing_id p,(l.printing_id IN (SELECT printing_id FROM listings WHERE user_id=? AND kind='want')) wanted
     FROM listings l JOIN printings p ON p.id=l.printing_id WHERE l.user_id=? AND l.kind='offer' AND ${prefix} ORDER BY wanted DESC, l.printing_id`,
    a,
    b,
  ).filter((x) => free(b, x.p) > 0);
  // What a gives: cards b wants, else a's own duplicates.
  const aGives = all(
    `SELECT h.printing_id p,(h.printing_id IN (SELECT printing_id FROM listings WHERE user_id=? AND kind='want')) wanted,sum(h.qty) q
     FROM holdings h JOIN printings p ON p.id=h.printing_id WHERE h.user_id=? AND ${prefix} GROUP BY h.printing_id HAVING q>1 OR wanted
     ORDER BY wanted DESC, h.printing_id`,
    b,
    a,
  ).filter((x) => free(a, x.p) > 0);
  if (!bOffers.length || !aGives.length) return null;
  const pick = (list, k) => list.slice(i % Math.max(1, list.length - k), (i % Math.max(1, list.length - k)) + k);
  const want = pick(bOffers, 1 + (i % 2)).map((x) => ({ printing: x.p, qty: 1, condition: 'NM' }));
  const give = pick(aGives, 1 + ((i + 1) % 2))
    .filter((g) => !want.some((w) => w.printing === g.p))
    .map((x) => ({ printing: x.p, qty: 1, condition: ['NM', 'EX', 'NM'][i % 3] }));
  if (!give.length) return null;
  const notes = ['Ahoj, prosím o výměnu, můžeme se potkat.', 'Pošlu doporučeně, karty v toploaderu.', 'Doplatím rozdíl, pokud je potřeba.', null];
  const { id } = proposeTrade(a, { partner: b, give, want, cash: i % 3 === 2 ? 50 : 0, note: notes[i % notes.length], protection: 'direct' });
  if (state === 'accepted' || state === 'completed') actTrade(b, { id, action: 'accept' });
  if (state === 'completed') {
    actTrade(a, { id, action: 'done' });
    actTrade(b, { id, action: 'done' });
    reviewTrade(a, { id, rating: 5, comment: 'Rychlá a férová výměna, doporučuji.' });
    reviewTrade(b, { id, rating: i % 2 ? 4 : 5, comment: 'Vše v pořádku, karty přesně podle popisu.' });
  }
  if (state === 'declined') actTrade(b, { id, action: 'decline' });
  // Spread the dates over the last weeks so lists look lived in.
  const days = 1 + ((i * 3) % 24);
  run(`UPDATE trade2 SET created=datetime('now',?),updated=datetime('now',?) WHERE id=?`, `-${days} days`, `-${Math.max(0, days - 1)} days`, id);
  return id;
}
function makeTrades(users, pairs = users.flatMap((a) => users.map((b) => [a, b]))) {
  const made = [];
  let i = 0;
  for (const [a, b] of pairs) {
    {
      if (a.id === b.id) continue;
      const shared = a.games.filter((g) => b.games.includes(g));
      if (!shared.length) continue;
      const game = shared[i % shared.length];
      const state = STATES[i % STATES.length];
      try {
        const id = tradeBetween(a.id, b.id, game, state, i);
        if (id) made.push({ id, from: a.handle, to: b.handle, game, state });
      } catch (e) {
        // A trade the rules refuse (e.g. a card already reserved) is simply left out.
        if (!['not_enough', 'not_offered', 'invalid_trade'].includes(e.message)) throw e;
      }
      i++;
    }
  }
  return made;
}

/* ---------- Seed ---------- */
export function seedDemo({ password } = {}) {
  // Keep the passwords of an earlier seed unless a new one is given.
  const kept = new Map();
  for (const id of demoIds()) {
    const u = one('SELECT handle,password FROM users WHERE id=?', id);
    if (u) kept.set(u.handle, u.password);
  }
  return transaction(() => seedFresh(password, kept));
}
function seedFresh(password, kept) {
  removeDemo();
  const catalogue = new Map();
  for (const a of ACCOUNTS)
    for (const [setId] of a.sets)
      if (!catalogue.has(setId) && one('SELECT id FROM sets WHERE id=?', setId)) catalogue.set(setId, setCards(setId));
  const logins = [];
  const users = [];
  transaction(() => {
    for (const a of ACCOUNTS) {
      const pass = password || (kept.has(a.handle) ? null : makePassword());
      const id = createUser(a, pass ? hashPassword(pass) : kept.get(a.handle));
      const games = a.games.filter((g) => a.sets.some(([s]) => gameOfSet(s) === g && catalogue.has(s)));
      users.push({ ...a, id, games });
      logins.push({ handle: a.handle, password: pass || '(beze změny)', main: a.main || games[0] });
    }
    saveDemoIds(users.map((u) => u.id));
  });
  const report = [];
  for (const u of users) {
    const stats = transaction(() => {
      const owned = collect(u.id, u, catalogue);
      run("DELETE FROM albums WHERE user_id=? AND name='Binder 01' AND id NOT IN (SELECT album_id FROM holdings WHERE user_id=?)", u.id, u.id);
      if (!one('SELECT 1 FROM albums WHERE user_id=?', u.id)) run("INSERT INTO albums(user_id,name) VALUES(?,'Binder 01')", u.id);
      const offers = offer(u.id, u, owned);
      const coins = collectCoins(u.id, u);
      const own = collectOwn(u.id, u);
      // Main layer first in the switcher.
      const spaces = all('SELECT id FROM spaces WHERE user_id=? ORDER BY position', u.id).map((s) => String(s.id));
      saveOrder(u.id, { order: [...u.games.map((g) => GAME_ORDER[g]), ...spaces], hidden: [] });
      return { cards: owned.reduce((s, o) => s + o.qty, 0), offers, coins, own };
    });
    report.push({ handle: u.handle, ...stats });
  }
  // Wants after every account has its offers, so they can match each other.
  for (const u of users) Object.assign(report.find((r) => r.handle === u.handle), transaction(() => wish(u.id, u, catalogue)));
  const trades = makeTrades(users);
  // The central account gets everything of the others, then trades with each of them both ways.
  const central = { ...CENTRAL, games: [...new Set(users.flatMap((u) => u.games))] };
  const cpass = password || (kept.has(central.handle) ? null : makePassword());
  central.id = createUser(central, cpass ? hashPassword(cpass) : kept.get(central.handle));
  saveDemoIds([...users.map((u) => u.id), central.id]);
  logins.push({ handle: central.handle, password: cpass || '(beze změny)', main: central.main });
  report.push({ handle: central.handle, ...mergeInto(central.id, users) });
  const spaces = all('SELECT id FROM spaces WHERE user_id=? ORDER BY position', central.id).map((s) => String(s.id));
  saveOrder(central.id, { order: [...central.games.map((g) => GAME_ORDER[g]), ...spaces], hidden: [] });
  trades.push(...makeTrades([central, ...users], users.flatMap((u) => [[central, u], [u, central]])));
  return { logins, report, trades: trades.length, tradeStates: trades.reduce((m, t) => ((m[t.state] = (m[t.state] || 0) + 1), m), {}) };
}

export function listDemo() {
  return [...demoIds()]
    .map((id) => one('SELECT id,handle,created FROM users WHERE id=?', id))
    .filter(Boolean)
    .map((u) => ({
      ...u,
      cards: one('SELECT coalesce(sum(qty),0) n FROM holdings WHERE user_id=?', u.id).n,
      offers: one("SELECT count(*) n FROM listings WHERE user_id=? AND kind='offer'", u.id).n,
      trades: one('SELECT count(*) n FROM trade2 WHERE a_user=? OR b_user=?', u.id, u.id).n,
    }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const [cmd, ...rest] = process.argv.slice(2);
  const opt = (name) => {
    const i = rest.indexOf('--' + name);
    return i >= 0 ? rest[i + 1] : undefined;
  };
  if (cmd === 'seed') {
    const password = opt('password');
    if (password !== undefined && password.length < 8) throw new Error('--password needs at least 8 characters');
    const out = seedDemo({ password });
    console.log(JSON.stringify({ report: out.report, trades: out.trades, tradeStates: out.tradeStates }, null, 2));
    console.log('\nPřihlášení (heslo se nikam neukládá, zapiš si ho):');
    for (const l of out.logins) console.log(`  ${l.handle.padEnd(14)} ${l.password.padEnd(18)} ${l.main}`);
  } else if (cmd === 'remove') console.log('Odstraněno:', removeDemo().join(', ') || 'nic');
  else if (cmd === 'list') console.log(JSON.stringify(listDemo(), null, 2));
  else {
    console.log('Použití: node scripts/seed-demo-accounts.mjs seed [--password <heslo>] | remove | list');
    process.exitCode = 1;
  }
}
