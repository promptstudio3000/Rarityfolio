// Versioned, additive schema steps applied after schema.sql (PRAGMA user_version).
//
// Rules, because a release rollback switches code but keeps the database:
// - only CREATE TABLE/INDEX/VIEW/TRIGGER ... IF NOT EXISTS;
// - never DROP, RENAME or add columns to tables written with positional INSERTs
//   (holdings, cards, printings, sets, listings, pack_pulls, products, ops, notes,
//   portfolio_snapshots…); store new facts in side tables;
// - ADD COLUMN only on `users`, guarded by a table_info check;
// - triggers never RAISE, so older code keeps writing successfully.
// Large reference data (species, calendar, other languages) is loaded by seed-style
// loaders with a version fingerprint in `meta`, not by migrations.
export const migrations = [
  {
    v: 1,
    name: 'v2-baseline',
    up() {},
  },
  {
    // P1: optional details for individual physical copies. holdings.qty stays the source of
    // truth for counts; active copies never exceed it (triggers cover every V1 write path).
    v: 2,
    name: 'v2-copies',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS copies(
          id INTEGER PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users,
          printing_id TEXT NOT NULL REFERENCES printings,
          album_id INTEGER NOT NULL,
          condition TEXT CHECK(condition IN ('MT','NM','EX','GD','LP','PL','PO')),
          lang TEXT CHECK(lang IS NULL OR length(lang) BETWEEN 2 AND 8),
          price_amount REAL CHECK(price_amount IS NULL OR price_amount>=0),
          price_currency TEXT CHECK(price_currency IN ('CZK','EUR','USD')),
          acquired TEXT CHECK(acquired IS NULL OR acquired GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
          origin TEXT CHECK(origin IN ('shop','pack','trade','gift','other')),
          origin_note TEXT,
          note TEXT,
          grade_id INTEGER UNIQUE REFERENCES grades(id) ON DELETE SET NULL,
          created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          removed TEXT,
          removed_reason TEXT,
          CHECK((price_amount IS NULL)=(price_currency IS NULL))
        );
        CREATE INDEX IF NOT EXISTS copies_holding ON copies(user_id,printing_id,album_id) WHERE removed IS NULL;
        CREATE INDEX IF NOT EXISTS copies_user ON copies(user_id,removed);
        CREATE TABLE IF NOT EXISTS copy_photos(
          copy_id INTEGER PRIMARY KEY REFERENCES copies(id) ON DELETE CASCADE,
          mime TEXT NOT NULL,
          bytes BLOB NOT NULL
        );
        -- A lower quantity retires the least described copies first; graded copies last.
        CREATE TRIGGER IF NOT EXISTS copies_trim AFTER UPDATE OF qty ON holdings
        WHEN NEW.qty < OLD.qty BEGIN
          UPDATE copies SET removed=CURRENT_TIMESTAMP, removed_reason='quantity'
          WHERE id IN (
            SELECT id FROM copies
            WHERE user_id=NEW.user_id AND printing_id=NEW.printing_id AND album_id=NEW.album_id AND removed IS NULL
            ORDER BY grade_id IS NOT NULL,
              (price_amount IS NOT NULL)+(condition IS NOT NULL)+(acquired IS NOT NULL)+(origin IS NOT NULL)+(note IS NOT NULL),
              id DESC
            LIMIT max(0, (SELECT count(*) FROM copies
              WHERE user_id=NEW.user_id AND printing_id=NEW.printing_id AND album_id=NEW.album_id AND removed IS NULL) - NEW.qty)
          );
        END;
        CREATE TRIGGER IF NOT EXISTS copies_drop AFTER DELETE ON holdings BEGIN
          UPDATE copies SET removed=CURRENT_TIMESTAMP, removed_reason='quantity'
          WHERE user_id=OLD.user_id AND printing_id=OLD.printing_id AND album_id=OLD.album_id AND removed IS NULL;
        END;
        -- Collectors can report a printing the catalogue is missing; an admin verifies it.
        CREATE TABLE IF NOT EXISTS printing_requests(
          id INTEGER PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users,
          card_id TEXT NOT NULL REFERENCES cards,
          variant TEXT NOT NULL,
          edition TEXT NOT NULL DEFAULT '',
          lang TEXT NOT NULL DEFAULT 'en',
          evidence TEXT NOT NULL DEFAULT '',
          note TEXT NOT NULL DEFAULT '',
          state TEXT NOT NULL DEFAULT 'open' CHECK(state IN ('open','accepted','rejected')),
          created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          resolved TEXT
        );
        CREATE INDEX IF NOT EXISTS printing_requests_state ON printing_requests(state,id);
      `);
    },
  },
  {
    // P2: collection goals and CSV imports with a reviewable preview.
    v: 3,
    name: 'v2-goals-imports',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS goals(
          id INTEGER PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users,
          name TEXT NOT NULL,
          set_id TEXT NOT NULL REFERENCES sets,
          mode TEXT NOT NULL CHECK(mode IN ('base','cards','master','custom')),
          variants TEXT NOT NULL DEFAULT '[]',
          album_id INTEGER,
          created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS goals_user ON goals(user_id);
        CREATE TABLE IF NOT EXISTS user_imports(
          id INTEGER PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users,
          format TEXT NOT NULL,
          filename TEXT NOT NULL DEFAULT '',
          columns TEXT NOT NULL DEFAULT '{}',
          header TEXT NOT NULL DEFAULT '[]',
          state TEXT NOT NULL DEFAULT 'preview' CHECK(state IN ('preview','committed','cancelled')),
          album_id INTEGER,
          created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          committed TEXT,
          report TEXT
        );
        CREATE INDEX IF NOT EXISTS user_imports_user ON user_imports(user_id,state);
        CREATE TABLE IF NOT EXISTS user_import_rows(
          import_id INTEGER NOT NULL REFERENCES user_imports(id) ON DELETE CASCADE,
          n INTEGER NOT NULL,
          raw TEXT NOT NULL,
          status TEXT NOT NULL CHECK(status IN ('matched','ambiguous','unmatched','skipped')),
          reason TEXT NOT NULL DEFAULT '',
          printing_id TEXT REFERENCES printings,
          candidates TEXT NOT NULL DEFAULT '[]',
          qty INTEGER NOT NULL DEFAULT 1,
          PRIMARY KEY(import_id,n)
        );
      `);
    },
  },
  {
    // P3: sealed products owned by a collector, with purchase price; opening only counts down.
    v: 4,
    name: 'v2-sealed',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS sealed_items(
          id INTEGER PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users,
          product_id TEXT NOT NULL REFERENCES products,
          qty INTEGER NOT NULL CHECK(qty BETWEEN 0 AND 9999),
          opened INTEGER NOT NULL DEFAULT 0 CHECK(opened>=0),
          price_amount REAL CHECK(price_amount IS NULL OR price_amount>=0),
          price_currency TEXT CHECK(price_currency IN ('CZK','EUR','USD')),
          acquired TEXT,
          note TEXT,
          created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          CHECK((price_amount IS NULL)=(price_currency IS NULL))
        );
        CREATE INDEX IF NOT EXISTS sealed_items_user ON sealed_items(user_id);
      `);
    },
  },
  {
    // P5: Web Push subscriptions (one row per browser/device) and a log that makes every
    // notification go out once, whichever process or release sends it.
    v: 5,
    name: 'v2-push',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS push_subscriptions(
          id INTEGER PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users,
          endpoint TEXT NOT NULL UNIQUE,
          p256dh TEXT NOT NULL,
          auth TEXT NOT NULL,
          topics TEXT NOT NULL DEFAULT '[]',
          lang TEXT NOT NULL DEFAULT 'cs' CHECK(lang IN ('cs','en')),
          subject TEXT NOT NULL,
          agent TEXT,
          created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          last_ok TEXT,
          failures INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS push_subscriptions_user ON push_subscriptions(user_id);
        CREATE TABLE IF NOT EXISTS push_log(
          user_id INTEGER NOT NULL,
          kind TEXT NOT NULL,
          ref TEXT NOT NULL,
          stamp TEXT NOT NULL,
          sent TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          delivered INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY(user_id,kind,ref,stamp)
        );
        CREATE INDEX IF NOT EXISTS push_log_sent ON push_log(sent);
      `);
    },
  },
  {
    // P6: PSA certificate lookups (cached, so a certificate costs one API call) and daily
    // quotas for external APIs with a hard limit.
    v: 6,
    name: 'v2-grading',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS psa_certs(
          cert TEXT PRIMARY KEY,
          status TEXT NOT NULL CHECK(status IN ('ok','not_found')),
          data TEXT,
          fetched TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE TABLE IF NOT EXISTS api_quota(
          day TEXT NOT NULL,
          scope TEXT NOT NULL,
          used INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY(day,scope)
        );
      `);
    },
  },
  {
    // P8: many-for-many trades settled in CZK, reviews after completion, trading region and
    // public binder showcase. Cards move only when both sides confirm the handover; until
    // then the giving side's cards are reserved (market.mjs available() subtracts them).
    v: 7,
    name: 'v2-trades',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS trade2(
          id INTEGER PRIMARY KEY,
          a_user INTEGER NOT NULL REFERENCES users,
          b_user INTEGER NOT NULL REFERENCES users,
          state TEXT NOT NULL DEFAULT 'proposed'
            CHECK(state IN ('proposed','accepted','completed','declined','cancelled','countered')),
          parent_id INTEGER REFERENCES trade2(id),
          cash_czk INTEGER NOT NULL DEFAULT 0, -- agreed top-up, recorded only: >0 a pays b, <0 b pays a
          note TEXT,
          created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          accepted TEXT,
          a_done TEXT,
          b_done TEXT,
          completed TEXT,
          closed_by INTEGER,
          CHECK(a_user<>b_user)
        );
        CREATE INDEX IF NOT EXISTS trade2_a ON trade2(a_user,state);
        CREATE INDEX IF NOT EXISTS trade2_b ON trade2(b_user,state);
        CREATE TABLE IF NOT EXISTS trade2_items(
          trade_id INTEGER NOT NULL REFERENCES trade2(id),
          side TEXT NOT NULL CHECK(side IN ('a','b')),
          printing_id TEXT NOT NULL REFERENCES printings,
          qty INTEGER NOT NULL CHECK(qty BETWEEN 1 AND 999),
          condition TEXT CHECK(condition IS NULL OR condition IN ('MT','NM','EX','GD','LP','PL','PO')),
          value_czk REAL,
          PRIMARY KEY(trade_id,side,printing_id)
        );
        CREATE INDEX IF NOT EXISTS trade2_items_print ON trade2_items(printing_id);
        CREATE TABLE IF NOT EXISTS trade_reviews(
          trade_id INTEGER NOT NULL REFERENCES trade2(id),
          author INTEGER NOT NULL REFERENCES users,
          subject INTEGER NOT NULL REFERENCES users,
          rating INTEGER NOT NULL CHECK(rating BETWEEN 1 AND 5),
          comment TEXT,
          created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY(trade_id,author)
        );
        CREATE INDEX IF NOT EXISTS trade_reviews_subject ON trade_reviews(subject);
        CREATE TABLE IF NOT EXISTS user_regions(
          user_id INTEGER PRIMARY KEY REFERENCES users,
          region TEXT NOT NULL,
          meetup INTEGER NOT NULL DEFAULT 1,
          post INTEGER NOT NULL DEFAULT 1,
          updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        -- Deleting an album (server/albums.mjs) removes it from the showcase automatically.
        CREATE TABLE IF NOT EXISTS album_showcase(
          album_id INTEGER PRIMARY KEY REFERENCES albums(id) ON DELETE CASCADE,
          user_id INTEGER NOT NULL REFERENCES users,
          created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
      `);
    },
  },
  {
    // P10: Japanese cards collected in V2. The Japanese catalogue is a separate read-only file
    // (data/jp-catalog.json.gz); nothing Japanese enters sets/cards/printings, so V1 never
    // shows it.
    v: 8,
    name: 'v2-japanese',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS jp_holdings(
          user_id INTEGER NOT NULL REFERENCES users,
          card_id TEXT NOT NULL,
          variant TEXT NOT NULL CHECK(variant IN ('normal','holo','reverse','firstEdition')),
          qty INTEGER NOT NULL CHECK(qty BETWEEN 1 AND 999),
          updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY(user_id,card_id,variant)
        );
      `);
    },
  },
  {
    // P7: pull statistics. Packs opened in V1 (opened_packs/pack_pulls) get V2 metadata: which
    // set or product they came from and whether the whole pack was logged. Only complete packs
    // of collectors who agreed to share count in community statistics.
    v: 9,
    name: 'v2-pack-stats',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS pack_meta(
          pack_id INTEGER PRIMARY KEY REFERENCES opened_packs(id),
          user_id INTEGER NOT NULL REFERENCES users,
          set_id TEXT REFERENCES sets(id),
          product_id TEXT REFERENCES products(id),
          complete INTEGER NOT NULL DEFAULT 0 CHECK(complete IN (0,1)),
          updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS pack_meta_set ON pack_meta(set_id,complete);
        CREATE TABLE IF NOT EXISTS stats_consent(
          user_id INTEGER PRIMARY KEY REFERENCES users,
          packs INTEGER NOT NULL DEFAULT 0 CHECK(packs IN (0,1)),
          updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
      `);
    },
  },
];

export function migrate(db, list = migrations) {
  const version = () => Number(db.prepare('PRAGMA user_version').get().user_version);
  const latest = list.length ? list[list.length - 1].v : 0;
  if (version() > latest) {
    console.warn(`Database schema ${version()} is newer than this release (${latest}); continuing.`);
    return version();
  }
  for (const step of list) {
    if (!Number.isSafeInteger(step.v) || step.v < 1) throw new Error('invalid migration ' + step.v);
    if (step.v <= version()) continue;
    db.exec('BEGIN IMMEDIATE');
    try {
      // Another process may have applied it while we waited for the write lock.
      if (step.v > version()) {
        step.up(db);
        db.exec('PRAGMA user_version=' + step.v);
        db.prepare(
          'INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
        ).run('migration:' + step.v, JSON.stringify({ name: step.name, at: new Date().toISOString() }));
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  return version();
}

/** Adds a column to `users` only when it is missing (the one table where this is safe). */
export function addUserColumn(db, column, definition) {
  if (!/^[a-z_]+$/.test(column)) throw new Error('invalid column');
  const has = db
    .prepare('PRAGMA table_info(users)')
    .all()
    .some((c) => c.name === column);
  if (!has) db.exec(`ALTER TABLE users ADD COLUMN ${column} ${definition}`);
}
