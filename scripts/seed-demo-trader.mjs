// Idempotent seed script for `@demo-trader` — an interactive public showcase & sandbox trading partner
// with real priced cards, wants (for instant two-way matches), a showcase binder, and a public lot share.
// Run locally or on VPS (as the `rarityfolio` user!):
//   RARITYFOLIO_DB=/var/lib/rarityfolio/rarityfolio.sqlite node scripts/seed-demo-trader.mjs
import { randomBytes, scryptSync } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { one, all, run, transaction } from '../server/db.mjs';
import { refValue } from '../server/v2/trades.mjs';

const OFFER_TARGETS = [
  'Charizard',
  'Umbreon',
  'Pikachu',
  'Gengar',
  'Mewtwo',
  'Rayquaza',
  'Lugia',
  'Mew',
  'Eevee',
  'Dragonite',
  'Blastoise',
  'Venusaur',
  'Gardevoir',
  'Espeon',
];

const WANT_TARGETS = [
  'Bulbasaur',
  'Charmander',
  'Squirtle',
  'Snorlax',
  'Lucario',
  'Gyarados',
  'Alakazam',
  'Jigglypuff',
];

function pickPrintings(names, limit, exclude = new Set()) {
  const picked = [];
  for (const name of names) {
    if (picked.length >= limit) break;
    const row = one(
      `SELECT pr.id printing_id, c.id card_id, c.name, c.number, c.image, s.code, s.name set_name, pr.variant, pr.edition,
              (SELECT p.amount FROM prices p WHERE p.printing_id=pr.id AND p.currency='USD' AND p.amount BETWEEN 3 AND 450 ORDER BY p.observed DESC, p.id DESC LIMIT 1) usd
       FROM printings pr
       JOIN illustrated_cards c ON c.id=pr.card_id
       JOIN sets s ON s.id=c.set_id
       WHERE pr.lang='en' AND lower(c.name) LIKE lower(?) AND c.image IS NOT NULL AND c.image <> ''
       ORDER BY (usd IS NOT NULL) DESC, usd DESC, s.released DESC
       LIMIT 1`,
      name + '%',
    );
    if (row && !exclude.has(row.printing_id)) {
      exclude.add(row.printing_id);
      picked.push(row);
    }
  }
  // Fallback for compact / synthetic test databases: grab any illustrated English printings.
  if (picked.length < Math.min(4, limit)) {
    const fallback = all(
      `SELECT pr.id printing_id, c.id card_id, c.name, c.number, c.image, s.code, s.name set_name, pr.variant, pr.edition
       FROM printings pr
       JOIN illustrated_cards c ON c.id=pr.card_id
       JOIN sets s ON s.id=c.set_id
       WHERE pr.lang='en'
       ORDER BY s.released DESC, c.number ASC
       LIMIT ?`,
      limit * 3,
    );
    for (const row of fallback) {
      if (picked.length >= limit) break;
      if (!exclude.has(row.printing_id)) {
        exclude.add(row.printing_id);
        picked.push(row);
      }
    }
  }
  return picked;
}

export function seedDemoTrader() {
  return transaction(() => {
    let user = one("SELECT id, handle FROM users WHERE handle='demo-trader' COLLATE NOCASE");
    if (!user) {
      const salt = randomBytes(16).toString('hex');
      const pass = randomBytes(24).toString('hex');
      const hash = 'scrypt$' + salt + '$' + scryptSync(pass, salt, 64).toString('hex');
      const id = Number(
        run(
          "INSERT INTO users(handle, password, visible, lang) VALUES('demo-trader', ?, 1, 'cs')",
          hash,
        ).lastInsertRowid,
      );
      user = { id, handle: 'demo-trader' };
    } else {
      run('UPDATE users SET visible=1 WHERE id=?', user.id);
    }

    // Trading place: Praha, CZ, EU (supports both personal meetup and tracked shipping).
    run(
      `INSERT INTO user_regions(user_id, region, meetup, post, continent, country, area, city, city_key)
       VALUES(?, 'PHA', 1, 1, 'EU', 'CZ', 'PHA', 'Praha', 'praha')
       ON CONFLICT(user_id) DO UPDATE SET
         region='PHA', meetup=1, post=1, continent='EU', country='CZ', area='PHA', city='Praha', city_key='praha',
         updated=CURRENT_TIMESTAMP`,
      user.id,
    );

    // Showcase album ("Demo Vitrína · Top karty").
    const albumName = 'Demo Vitrína · Top karty';
    let album = one('SELECT id FROM albums WHERE user_id=? AND name=?', user.id, albumName);
    if (!album) {
      const id = Number(run('INSERT INTO albums(user_id, name) VALUES(?, ?)', user.id, albumName).lastInsertRowid);
      album = { id };
    }
    run('INSERT OR IGNORE INTO album_showcase(album_id, user_id) VALUES(?, ?)', album.id, user.id);

    // Pick offered cards & wanted cards.
    const used = new Set();
    const offers = pickPrintings(OFFER_TARGETS, 14, used);
    const wants = pickPrintings(WANT_TARGETS, 8, used);

    for (const c of offers) {
      // Keep qty >= 3 so multiple collectors can test trades against @demo-trader concurrently.
      run(
        `INSERT INTO holdings(user_id, printing_id, album_id, qty, updated)
         VALUES(?, ?, ?, 3, CURRENT_TIMESTAMP)
         ON CONFLICT(user_id, printing_id, album_id) DO UPDATE SET qty=max(holdings.qty, 3), updated=CURRENT_TIMESTAMP`,
        user.id,
        c.printing_id,
        album.id,
      );
      run(
        `INSERT INTO listings(user_id, printing_id, kind, qty)
         VALUES(?, ?, 'offer', 2)
         ON CONFLICT(user_id, printing_id, kind) DO UPDATE SET qty=max(listings.qty, 2)`,
        user.id,
        c.printing_id,
      );
    }

    for (const w of wants) {
      run(
        `INSERT INTO listings(user_id, printing_id, kind, qty)
         VALUES(?, ?, 'want', 1)
         ON CONFLICT(user_id, printing_id, kind) DO UPDATE SET qty=max(listings.qty, 1)`,
        user.id,
        w.printing_id,
      );
    }

    // Public shareable collector lot (`/lot/demo-top-hromada`) shown in Market Hub.
    const lotCards = offers.slice(0, 6);
    const lotItems = lotCards.map((c) => {
      const val = refValue(c.printing_id) || 250;
      return {
        card_id: c.card_id,
        name: c.name,
        number: c.number,
        code: c.code,
        set_name: c.set_name,
        variant: c.variant || '',
        condition: 'NM',
        qty: 1,
        market_czk: val,
        unit_czk: Math.round(val * 0.9),
      };
    });
    const asking = Math.round(lotItems.reduce((s, x) => s + (x.unit_czk || 0), 0));
    const lotSlug = 'demo-top-hromada';
    if (lotItems.length) {
      run(
        `INSERT INTO lot_shares(slug, user_id, title, mode, currency, pct, asking, note, items)
         VALUES(?, ?, ?, 'sell', 'CZK', 90, ?, ?, ?)
         ON CONFLICT(slug) DO UPDATE SET
           title=excluded.title, mode=excluded.mode, currency=excluded.currency,
           pct=excluded.pct, asking=excluded.asking, note=excluded.note, items=excluded.items`,
        lotSlug,
        user.id,
        'Demo balík · Top 6 karet k výměně nebo odkupu',
        asking,
        'Interaktivní ukázkový účet @demo-trader — vyzkoušej si návrh výměny, kód PK-XXXX a nekustodiální escrow sandbox.',
        JSON.stringify(lotItems),
      );
    }

    return {
      userId: user.id,
      handle: user.handle,
      albumId: album.id,
      offers: offers.length,
      wants: wants.length,
      lotSlug: lotItems.length ? lotSlug : null,
      lotAskingCzk: asking,
    };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  console.log(JSON.stringify(seedDemoTrader(), null, 2));
}
