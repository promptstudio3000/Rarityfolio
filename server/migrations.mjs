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
  {
    // Public collector profile at /u/<handle> (server/v2/profile.mjs): a short bio, the year the
    // member started collecting and which sections others see. No row = the defaults in
    // profile.mjs. Profile settings, like user_regions, are not collection data (no journal).
    v: 10,
    name: 'v2-collector-profile',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS user_profiles(
          user_id INTEGER PRIMARY KEY REFERENCES users,
          bio TEXT CHECK(bio IS NULL OR length(bio)<=200),
          since_year INTEGER CHECK(since_year IS NULL OR since_year BETWEEN 1996 AND 2100),
          show_stats INTEGER NOT NULL DEFAULT 1 CHECK(show_stats IN (0,1)),
          show_top INTEGER NOT NULL DEFAULT 1 CHECK(show_top IN (0,1)),
          show_value INTEGER NOT NULL DEFAULT 0 CHECK(show_value IN (0,1)),
          updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
      `);
    },
  },
  {
    // AI grading G1 (design/GRADING-AI.md, server/v2/grade-reports.mjs): saved centering
    // measurements with the rectified front and back. The columns for the later phases (AI
    // findings, score, retake requests, batches, the real certificate) stay empty until then.
    // Measurements are not collection data (no journal).
    v: 11,
    name: 'grade-reports',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS grade_reports(
          id INTEGER PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users,
          printing_id TEXT REFERENCES printings,
          card_id TEXT REFERENCES cards,
          copy_id INTEGER,
          batch_id INTEGER,
          status TEXT NOT NULL DEFAULT 'measured'
            CHECK(status IN ('draft','measured','queued','ai_running','needs_photos','done','failed')),
          centering TEXT CHECK(centering IS NULL OR length(centering)<=40000),
          metrics TEXT,
          ai TEXT,
          score TEXT,
          requests TEXT,
          standards TEXT NOT NULL,
          grade_id INTEGER,
          created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS grade_reports_user ON grade_reports(user_id,updated);
        CREATE TABLE IF NOT EXISTS grade_photos(
          id INTEGER PRIMARY KEY,
          report_id INTEGER NOT NULL REFERENCES grade_reports(id),
          kind TEXT NOT NULL CHECK(kind IN ('front','back','front_tilt_h','front_tilt_v','back_tilt','detail')),
          mime TEXT NOT NULL,
          bytes BLOB NOT NULL,
          quality TEXT,
          keep INTEGER NOT NULL DEFAULT 1 CHECK(keep IN (0,1)),
          created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS grade_photos_report ON grade_photos(report_id,kind);
      `);
    },
  },  {
    // Public profile showcase (server/v2/profile.mjs): the up to five cards the owner chose to
    // show. No row = the five most valuable copies; '[]' = the owner chose to show none.
    // Profile settings, not collection data (no journal).
    v: 12,
    name: 'v2-profile-highlights',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS profile_highlights(
          user_id INTEGER PRIMARY KEY REFERENCES users,
          cards TEXT NOT NULL CHECK(json_valid(cards) AND json_type(cards)='array'),
          updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
      `);
    },
  },
  {
    // AI grading G3 + G6 (server/v2/grade-ai.mjs): the queue of AI evaluations, their input
    // images (deleted once the job is done) and batches of cards graded together. The
    // findings and the score land in grade_reports.ai / .score (v11). Not collection data.
    v: 13,
    name: 'grade-ai-jobs',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS grade_ai_jobs(
          id INTEGER PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users,
          report_id INTEGER NOT NULL REFERENCES grade_reports(id),
          batch_id INTEGER,
          status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','running','done','failed')),
          error TEXT,
          attempts INTEGER NOT NULL DEFAULT 0,
          charged INTEGER NOT NULL DEFAULT 1 CHECK(charged IN (0,1)),
          metrics TEXT,
          created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          started TEXT,
          finished TEXT
        );
        CREATE INDEX IF NOT EXISTS grade_ai_jobs_status ON grade_ai_jobs(status,id);
        CREATE INDEX IF NOT EXISTS grade_ai_jobs_report ON grade_ai_jobs(report_id,id);
        CREATE TABLE IF NOT EXISTS grade_ai_inputs(
          job_id INTEGER NOT NULL REFERENCES grade_ai_jobs(id),
          kind TEXT NOT NULL,
          mime TEXT NOT NULL,
          bytes BLOB NOT NULL,
          PRIMARY KEY(job_id,kind)
        );
        CREATE TABLE IF NOT EXISTS grade_batches(
          id INTEGER PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users,
          title TEXT CHECK(title IS NULL OR length(title)<=120),
          source TEXT CHECK(source IS NULL OR length(source)<=200),
          created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS grade_batches_user ON grade_batches(user_id,id);
      `);
    },
  },
  {
    // AI grading · proof video (server/v2/grade-video.mjs): one short clip per report of the
    // card lying on a table while the camera circles it, so an estimate is easier to trust.
    // Deleted with its report. Not collection data (no journal).
    v: 14,
    name: 'grade-videos',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS grade_videos(
          report_id INTEGER PRIMARY KEY REFERENCES grade_reports(id),
          user_id INTEGER NOT NULL REFERENCES users,
          mime TEXT NOT NULL CHECK(mime IN ('video/webm','video/mp4')),
          bytes BLOB NOT NULL,
          duration REAL,
          created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
      `);
    },
  },
  {
    // Market by place (server/v2/market-geo.mjs): continent → country → region → city on top of
    // the trading region of v7, so offers and collectors can be filtered from the whole world
    // down to one's own city. Profile settings, not collection data (no journal).
    v: 15,
    name: 'market-places',
    up(db) {
      const cols = db.prepare('PRAGMA table_info(user_regions)').all().map((c) => c.name);
      for (const [c, def] of [
        ['continent', 'TEXT'],
        ['country', 'TEXT'],
        ['area', 'TEXT'],
        ['city', 'TEXT'],
        ['city_key', 'TEXT'],
      ])
        if (!cols.includes(c)) db.exec(`ALTER TABLE user_regions ADD COLUMN ${c} ${def}`);
      // The old Czech regions become places: kraj → CZ + area, SK → Slovakia, EU → Europe.
      db.exec(`
        UPDATE user_regions SET continent='EU', country='CZ', area=region WHERE country IS NULL AND region NOT IN ('SK','EU','WORLD');
        UPDATE user_regions SET continent='EU', country='SK' WHERE country IS NULL AND region='SK';
        UPDATE user_regions SET continent='EU' WHERE continent IS NULL AND region='EU';
        CREATE INDEX IF NOT EXISTS user_regions_place ON user_regions(country,area,city_key);
      `);
    },
  },
  {
    // Account recovery code (server/auth.mjs): hashed one-time recovery key so collectors never
    // lose access if they forget their password.
    v: 16,
    name: 'account-recovery',
    up(db) {
      addUserColumn(db, 'recovery_hash', 'TEXT');
    },
  },
  {
    // Multi-card lot & sale shares (server/lots.mjs): public shareable URL /lot/<slug> with
    // verified card list, conditions, market value and seller's asking price.
    v: 17,
    name: 'lot-shares',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS lot_shares(
          slug TEXT PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users,
          title TEXT NOT NULL,
          mode TEXT NOT NULL DEFAULT 'sell' CHECK(mode IN ('sell','buyback','trade')),
          currency TEXT NOT NULL DEFAULT 'CZK',
          pct INTEGER NOT NULL DEFAULT 100 CHECK(pct BETWEEN 10 AND 200),
          asking REAL,
          note TEXT NOT NULL DEFAULT '',
          items TEXT NOT NULL,
          photo_path TEXT,
          views INTEGER NOT NULL DEFAULT 0,
          created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS lot_shares_user ON lot_shares(user_id, created DESC);
      `);
    },
  },
  {
    // Real graded slab prices from the official eBay Browse API (server/ebay.mjs) + continental
    // retail shop registry (server/shops.mjs) grouped by continent (EU / NA / ASIA) and country.
    v: 18,
    name: 'ebay-and-continental-shops',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS graded_prices(
          card_id TEXT NOT NULL,
          grader TEXT NOT NULL,
          grade TEXT NOT NULL,
          currency TEXT NOT NULL,
          median REAL NOT NULL CHECK(median > 0),
          low REAL,
          high REAL,
          samples INTEGER NOT NULL CHECK(samples > 0),
          source TEXT NOT NULL,
          observed TEXT NOT NULL,
          items TEXT,
          PRIMARY KEY(card_id, grader, grade)
        );
        CREATE INDEX IF NOT EXISTS graded_prices_card ON graded_prices(card_id, grader);
        CREATE TABLE IF NOT EXISTS retail_shops(
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          continent TEXT NOT NULL CHECK(continent IN ('EU','NA','ASIA','OC')),
          country TEXT NOT NULL,
          currency TEXT NOT NULL,
          feed_url TEXT,
          feed_kind TEXT NOT NULL DEFAULT 'links',
          site_url TEXT NOT NULL,
          search_url TEXT NOT NULL,
          enabled INTEGER NOT NULL DEFAULT 1,
          last_sync TEXT,
          last_count INTEGER NOT NULL DEFAULT 0,
          last_error TEXT
        );
        CREATE INDEX IF NOT EXISTS retail_shops_region ON retail_shops(continent, country, enabled);
        CREATE TABLE IF NOT EXISTS seller_offer_meta(
          source TEXT PRIMARY KEY,
          shop_id TEXT REFERENCES retail_shops(id),
          continent TEXT NOT NULL CHECK(continent IN ('EU','NA','ASIA','OC')),
          country TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS seller_offer_meta_region ON seller_offer_meta(continent, country);
      `);
    },
  },
  {
    // Non-custodial trade protection & escrow state machine (E1 tracking/proofs/disputes +
    // NEAR USDC / licensed card-escrow rail metadata; Rarityfolio never holds user funds).
    v: 19,
    name: 'trade-protection-escrow',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS trade_protection(
          trade_id INTEGER PRIMARY KEY REFERENCES trade2(id) ON DELETE CASCADE,
          mode TEXT NOT NULL DEFAULT 'direct' CHECK(mode IN ('direct','tracked','escrow_near','escrow_card')),
          status TEXT NOT NULL DEFAULT 'none' CHECK(status IN ('none','awaiting_deposit','funded','shipped','delivered','released','disputed','refunded')),
          trade_code TEXT NOT NULL,
          amount_czk INTEGER NOT NULL DEFAULT 0,
          amount_eur REAL,
          asset TEXT NOT NULL DEFAULT 'USDC',
          escrow_ref TEXT,
          carrier TEXT,
          tracking_no TEXT,
          tracking_url TEXT,
          packing_note TEXT,
          shipped_at TEXT,
          ship_deadline TEXT,
          inspect_deadline TEXT,
          dispute_reason TEXT,
          dispute_by INTEGER,
          dispute_note TEXT,
          updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS trade_protection_status ON trade_protection(status, updated);
      `);
    },
  },
  {
    // Japanese cards join the main catalogue (server/jp-catalogue.mjs loads them from
    // data/jp-catalog.json.gz into sets/cards/printings with ids "ja-…" and printings.lang='ja').
    // Side tables only: set_langs flags a set's language, jp_printings maps a printing back to
    // the TCGdex card + variant that jp_holdings used, jp_merged remembers what was carried from
    // jp_holdings into holdings. jp_holdings itself stays untouched, so an older release still
    // reads the collection as it was; scripts/jp-unmerge.mjs writes newer changes back.
    v: 20,
    name: 'japanese-in-main-catalogue',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS set_langs(
          set_id TEXT PRIMARY KEY REFERENCES sets(id),
          lang TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS set_langs_lang ON set_langs(lang, set_id);
        CREATE TABLE IF NOT EXISTS jp_printings(
          printing_id TEXT PRIMARY KEY REFERENCES printings(id),
          jp_card TEXT NOT NULL,
          jp_variant TEXT NOT NULL,
          UNIQUE(jp_card, jp_variant)
        );
        CREATE TABLE IF NOT EXISTS jp_merged(
          user_id INTEGER NOT NULL,
          card_id TEXT NOT NULL,
          variant TEXT NOT NULL,
          qty INTEGER NOT NULL,
          merged TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY(user_id, card_id, variant)
        );
      `);
    },
  },
  {
    // Collections beyond Pokémon (design/SBIRKY-VRSTVY.md §7, server/collections.mjs): the
    // collector's own collections with template fields, albums, items, tags, photos and daily
    // value snapshots. New tables only; holdings, copies and the catalogue stay untouched, so an
    // older release reads the Pokémon collection exactly as before. Pokémon and the card games
    // have no row in `spaces`: their order and hiding live in users.space_order (JSON).
    v: 21,
    name: 'collections-and-items',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS spaces(
          id INTEGER PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id),
          kind TEXT NOT NULL CHECK(kind IN ('coins','stamps','custom')),
          name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 40),
          palette TEXT NOT NULL,
          mark TEXT NOT NULL,
          noun TEXT CHECK(noun IS NULL OR json_valid(noun)),
          preset TEXT,
          position INTEGER NOT NULL DEFAULT 0,
          created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          archived TEXT,
          UNIQUE(user_id, id)
        );
        CREATE INDEX IF NOT EXISTS spaces_user ON spaces(user_id, position);
        CREATE TABLE IF NOT EXISTS space_fields(
          space_id INTEGER NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
          key TEXT NOT NULL CHECK(key GLOB '[a-z]*'),
          label TEXT NOT NULL,
          type TEXT NOT NULL CHECK(type IN ('text','number','date','select','bool')),
          unit TEXT,
          options TEXT CHECK(options IS NULL OR json_valid(options)),
          position INTEGER NOT NULL DEFAULT 0,
          retired TEXT,
          PRIMARY KEY(space_id, key)
        );
        CREATE TABLE IF NOT EXISTS space_albums(
          id INTEGER PRIMARY KEY,
          space_id INTEGER NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
          name TEXT NOT NULL,
          position INTEGER NOT NULL DEFAULT 0,
          UNIQUE(space_id, name)
        );
        CREATE TABLE IF NOT EXISTS items(
          id INTEGER PRIMARY KEY,
          user_id INTEGER NOT NULL REFERENCES users(id),
          space_id INTEGER NOT NULL REFERENCES spaces(id),
          album_id INTEGER REFERENCES space_albums(id) ON DELETE SET NULL,
          state TEXT NOT NULL DEFAULT 'owned' CHECK(state IN ('owned','wanted')),
          title TEXT NOT NULL CHECK(length(title) BETWEEN 1 AND 200),
          qty INTEGER NOT NULL DEFAULT 1 CHECK(qty BETWEEN 1 AND 999999),
          year_from INTEGER,
          year_to INTEGER,
          country TEXT,
          condition TEXT,
          face_value REAL,
          face_unit TEXT,
          est_amount REAL CHECK(est_amount IS NULL OR est_amount>=0),
          est_currency TEXT,
          est_source TEXT,
          est_date TEXT,
          paid_amount REAL CHECK(paid_amount IS NULL OR paid_amount>=0),
          paid_currency TEXT,
          acquired TEXT,
          origin TEXT,
          location TEXT,
          note TEXT,
          fields TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(fields)),
          ai_fields TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(ai_fields)),
          ident TEXT NOT NULL DEFAULT 'unknown' CHECK(ident IN ('unknown','identified','verified')),
          catalog_ref TEXT,
          created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          removed TEXT,
          CHECK((est_amount IS NULL)=(est_currency IS NULL)),
          CHECK((paid_amount IS NULL)=(paid_currency IS NULL))
        );
        CREATE INDEX IF NOT EXISTS items_space ON items(space_id, state, removed);
        CREATE INDEX IF NOT EXISTS items_user ON items(user_id, space_id);
        CREATE TABLE IF NOT EXISTS item_photos(
          id INTEGER PRIMARY KEY,
          item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
          role TEXT NOT NULL CHECK(role IN ('front','back','detail','document')),
          position INTEGER NOT NULL DEFAULT 0,
          hash TEXT NOT NULL,
          mime TEXT NOT NULL,
          width INTEGER,
          height INTEGER,
          bytes INTEGER,
          created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS item_photos_item ON item_photos(item_id, position);
        CREATE INDEX IF NOT EXISTS item_photos_hash ON item_photos(hash);
        CREATE TABLE IF NOT EXISTS item_tags(
          item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
          tag TEXT NOT NULL,
          PRIMARY KEY(item_id, tag)
        );
        CREATE TABLE IF NOT EXISTS catalog_refs(
          source TEXT NOT NULL,
          external_id TEXT NOT NULL,
          data TEXT NOT NULL CHECK(json_valid(data)),
          fetched TEXT NOT NULL,
          PRIMARY KEY(source, external_id)
        );
        CREATE TABLE IF NOT EXISTS space_snapshots(
          space_id INTEGER NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
          day TEXT NOT NULL,
          amount REAL NOT NULL,
          currency TEXT NOT NULL,
          priced INTEGER NOT NULL,
          items INTEGER NOT NULL,
          PRIMARY KEY(space_id, day)
        );
      `);
      addUserColumn(db, 'space_order', "TEXT CHECK(space_order IS NULL OR json_valid(space_order))");
    },
  },
  {
    // Market safety (App Store guideline 1.2, server/v2/safety.mjs): members block each other,
    // report users and their public content, and an admin works the queue (remove the content,
    // suspend the user or dismiss). Side tables only; a suspension hides the user from the Market
    // without touching users.visible, so lifting it restores everything as it was.
    v: 22,
    name: 'market-reports-blocks',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS user_blocks(
          blocker INTEGER NOT NULL REFERENCES users,
          blocked INTEGER NOT NULL REFERENCES users,
          created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY(blocker,blocked)
        );
        CREATE INDEX IF NOT EXISTS user_blocks_blocked ON user_blocks(blocked);
        CREATE TABLE IF NOT EXISTS ugc_reports(
          id INTEGER PRIMARY KEY,
          reporter INTEGER NOT NULL REFERENCES users,
          subject INTEGER NOT NULL REFERENCES users,
          kind TEXT NOT NULL CHECK(kind IN ('user','offer','lot','review','trade')),
          ref TEXT NOT NULL DEFAULT '',
          reason TEXT NOT NULL CHECK(reason IN ('spam','scam','fake','offensive','sexual','other')),
          note TEXT CHECK(note IS NULL OR length(note)<=500),
          snapshot TEXT,
          state TEXT NOT NULL DEFAULT 'open' CHECK(state IN ('open','removed','suspended','dismissed')),
          resolved_by INTEGER,
          resolved TEXT,
          created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS ugc_reports_state ON ugc_reports(state, created);
        CREATE INDEX IF NOT EXISTS ugc_reports_subject ON ugc_reports(subject, state);
        CREATE TABLE IF NOT EXISTS user_suspensions(
          user_id INTEGER PRIMARY KEY REFERENCES users,
          reason TEXT,
          by_user INTEGER,
          created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
      `);
    },
  },
  {
    // App Store readiness (docs/appstore/plan-kodu.md, thread C). ai_consent: the member agreed
    // that card photos and import screenshots go to the AI provider (server/ollama.mjs); without a
    // row AI scan, AI printing, AI grading and screenshot import are refused. users.terms_accepted:
    // the version of the Terms accepted at registration. The '[deleted]' user that replaces a deleted
    // account in other members' trades is created on the first deletion (server/account.mjs), so
    // ids of new accounts stay as they were. Every statement is idempotent.
    v: 23,
    name: 'appstore-account-privacy',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS ai_consent(
          user_id INTEGER PRIMARY KEY REFERENCES users,
          granted TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
      `);
      addUserColumn(db, 'terms_accepted', 'TEXT');
    },
  },
  {
    // Own collections for anything (LEGO sets, objects): template fields of type dimensions
    // (L × W × H in the field's unit, stored as {"l","w","h"} in items.fields), longtext and url.
    // SQLite cannot change a CHECK, so space_fields is rebuilt with the same columns and rows.
    // Nothing references space_fields; its journal triggers are TEMP and come back with
    // installJournal() on start.
    v: 24,
    name: 'collection-field-types',
    up(db) {
      db.exec(`
        CREATE TABLE space_fields_v24(
          space_id INTEGER NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
          key TEXT NOT NULL CHECK(key GLOB '[a-z]*'),
          label TEXT NOT NULL,
          type TEXT NOT NULL CHECK(type IN ('text','number','date','select','bool','dimensions','longtext','url')),
          unit TEXT,
          options TEXT CHECK(options IS NULL OR json_valid(options)),
          position INTEGER NOT NULL DEFAULT 0,
          retired TEXT,
          PRIMARY KEY(space_id, key)
        );
        INSERT INTO space_fields_v24(space_id,key,label,type,unit,options,position,retired)
          SELECT space_id,key,label,type,unit,options,position,retired FROM space_fields;
        DROP TABLE space_fields;
        ALTER TABLE space_fields_v24 RENAME TO space_fields;
      `);
    },
  },
  {
    // Template fields of type barcode (EAN / UPC / ISBN, public/barcode.js normalizes and checks
    // them). Same rebuild of space_fields as migration 24, only the CHECK of type grows.
    v: 25,
    name: 'collection-barcode-field',
    up(db) {
      db.exec(`
        CREATE TABLE space_fields_v25(
          space_id INTEGER NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
          key TEXT NOT NULL CHECK(key GLOB '[a-z]*'),
          label TEXT NOT NULL,
          type TEXT NOT NULL CHECK(type IN ('text','number','date','select','bool','dimensions','longtext','url','barcode')),
          unit TEXT,
          options TEXT CHECK(options IS NULL OR json_valid(options)),
          position INTEGER NOT NULL DEFAULT 0,
          retired TEXT,
          PRIMARY KEY(space_id, key)
        );
        INSERT INTO space_fields_v25(space_id,key,label,type,unit,options,position,retired)
          SELECT space_id,key,label,type,unit,options,position,retired FROM space_fields;
        DROP TABLE space_fields;
        ALTER TABLE space_fields_v25 RENAME TO space_fields;
      `);
    },
  },
  {
    // Records of an item made in Spacesnaiper (object walk-around, video, spin), asked for through
    // spacesnaiper-capture:// and answered through rarityfolio://capture (server/collections-captures.mjs).
    // The originals stay in Spacesnaiper; a row keeps the request (state, PKCE verifier) and the
    // answer (space and revision ids). Light previews come later in their own columns.
    v: 26,
    name: 'item-captures',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS item_captures(
          id INTEGER PRIMARY KEY,
          item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          mode TEXT NOT NULL CHECK(mode IN ('object','video','spin')),
          status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','captured','exported','cancelled','failed')),
          state TEXT NOT NULL UNIQUE,
          verifier TEXT NOT NULL,
          remote_space TEXT,
          remote_revision TEXT,
          error TEXT,
          created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX IF NOT EXISTS item_captures_item ON item_captures(item_id, created);
      `);
    },
  },
  {
    // Light previews of a Spacesnaiper record (server/collections-captures.mjs importPreviews):
    // a poster, a short video, spin frames and a small splat or GLB, fetched once through
    // Spacesnaiper's PKCE exchange. Files sit on disk like item photos (<media>/<2 hex>/<sha256>.<ext>).
    v: 27,
    name: 'item-capture-previews',
    up(db) {
      db.exec(`
        ALTER TABLE item_captures ADD COLUMN remote_request TEXT;
        ALTER TABLE item_captures ADD COLUMN remote_code TEXT;
        ALTER TABLE item_captures ADD COLUMN preview TEXT CHECK(preview IN ('queued','ready','failed','none'));
        ALTER TABLE item_captures ADD COLUMN preview_error TEXT;
        CREATE TABLE IF NOT EXISTS item_capture_files(
          id INTEGER PRIMARY KEY,
          capture_id INTEGER NOT NULL REFERENCES item_captures(id) ON DELETE CASCADE,
          role TEXT NOT NULL CHECK(role IN ('poster','video','frame','splat','mesh')),
          position INTEGER NOT NULL DEFAULT 0,
          hash TEXT NOT NULL,
          mime TEXT NOT NULL,
          bytes INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS item_capture_files_capture ON item_capture_files(capture_id, role, position);
      `);
    },
  },
  {
    // Daily value of the other card games' collections (server/portfolio.mjs snapshot).
    // portfolio_snapshots has one row per user and day and stays Pokémon's; with a second game
    // the last collection the collector looked at overwrote the day's value.
    v: 28,
    name: 'portfolio-game-snapshots',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS portfolio_game_snapshots(
          user_id INTEGER NOT NULL REFERENCES users,
          game TEXT NOT NULL,
          day TEXT NOT NULL,
          usd REAL NOT NULL,
          priced INTEGER NOT NULL,
          copies INTEGER NOT NULL,
          PRIMARY KEY(user_id, game, day)
        ) WITHOUT ROWID;
      `);
    },
  },
  {
    // Private template fields (a watch serial number): masked in the detail, left out of the
    // "without private fields" export. A plain added column, the type CHECK stays as in 25.
    v: 29,
    name: 'private-fields',
    up(db) {
      db.exec('ALTER TABLE space_fields ADD COLUMN private INTEGER NOT NULL DEFAULT 0');
    },
  },
  {
    // Saving an item twice after a failed photo upload must not create a second item: the client
    // sends one operation key per new item. user_plans holds Premium ahead of any payment channel.
    v: 30,
    name: 'item-op-keys-and-plans',
    up(db) {
      db.exec(`ALTER TABLE items ADD COLUMN client_op TEXT;
        CREATE UNIQUE INDEX items_client_op ON items(user_id,client_op) WHERE client_op IS NOT NULL;
        CREATE TABLE user_plans(
          user_id INTEGER PRIMARY KEY REFERENCES users,
          plan TEXT NOT NULL,
          until TEXT,
          source TEXT,
          updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );`);
    },
  },
  {
    // "Co sbíráš?" (server/interests.mjs): the picked interests in order and when they were chosen.
    v: 31,
    name: 'interests',
    up(db) {
      addUserColumn(db, 'interests', 'TEXT CHECK(interests IS NULL OR json_valid(interests))');
    },
  },
  {
    // Fórum (server/forum.mjs): threads and replies per topic, a full-text index over both, and
    // forum posts as reportable content (ugc_reports is rebuilt for its wider kind check).
    v: 32,
    name: 'forum',
    up(db) {
      db.exec(`
        CREATE TABLE forum_threads(
          id INTEGER PRIMARY KEY,
          topic TEXT NOT NULL,
          region TEXT,
          user_id INTEGER REFERENCES users,
          seed TEXT,
          title TEXT NOT NULL CHECK(length(title)<=140),
          body TEXT NOT NULL CHECK(length(body)<=8000),
          replies INTEGER NOT NULL DEFAULT 0,
          last_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          edited TEXT,
          hidden TEXT,
          locked TEXT
        );
        CREATE INDEX forum_threads_topic ON forum_threads(topic, last_at);
        CREATE INDEX forum_threads_user ON forum_threads(user_id, created);
        CREATE UNIQUE INDEX forum_threads_seed ON forum_threads(topic, seed) WHERE seed IS NOT NULL;
        CREATE TABLE forum_posts(
          id INTEGER PRIMARY KEY,
          thread_id INTEGER NOT NULL REFERENCES forum_threads,
          user_id INTEGER REFERENCES users,
          body TEXT NOT NULL CHECK(length(body)<=8000),
          created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          edited TEXT,
          hidden TEXT
        );
        CREATE INDEX forum_posts_thread ON forum_posts(thread_id, id);
        CREATE INDEX forum_posts_user ON forum_posts(user_id, created);
        CREATE VIRTUAL TABLE forum_fts USING fts5(title, body, topic UNINDEXED, thread_id UNINDEXED, post_id UNINDEXED, tokenize='unicode61 remove_diacritics 2');
        CREATE TABLE ugc_reports_new(
          id INTEGER PRIMARY KEY,
          reporter INTEGER NOT NULL REFERENCES users,
          subject INTEGER NOT NULL REFERENCES users,
          kind TEXT NOT NULL CHECK(kind IN ('user','offer','lot','review','trade','forum_thread','forum_post')),
          ref TEXT NOT NULL DEFAULT '',
          reason TEXT NOT NULL CHECK(reason IN ('spam','scam','fake','offensive','sexual','other')),
          note TEXT CHECK(note IS NULL OR length(note)<=500),
          snapshot TEXT,
          state TEXT NOT NULL DEFAULT 'open' CHECK(state IN ('open','removed','suspended','dismissed')),
          resolved_by INTEGER,
          resolved TEXT,
          created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        INSERT INTO ugc_reports_new SELECT * FROM ugc_reports;
        DROP TABLE ugc_reports;
        ALTER TABLE ugc_reports_new RENAME TO ugc_reports;
        CREATE INDEX ugc_reports_state ON ugc_reports(state, created);
        CREATE INDEX ugc_reports_subject ON ugc_reports(subject, state);
      `);
    },
  },
  {
    // Výloha (showcase, expansion plan phase 3): an own collection shared through a secret link,
    // showing only the fields the owner picked. Revoking deletes the row; a new link gets a new
    // token. Reports can target a showcase (server/showcase.mjs).
    v: 33,
    name: 'showcase',
    up(db) {
      db.exec(`
        CREATE TABLE space_showcases(
          space_id INTEGER PRIMARY KEY REFERENCES spaces(id) ON DELETE CASCADE,
          user_id INTEGER NOT NULL REFERENCES users(id),
          token TEXT NOT NULL UNIQUE,
          intro TEXT CHECK(intro IS NULL OR length(intro)<=500),
          fields TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(fields)),
          show_value INTEGER NOT NULL DEFAULT 0,
          show_photos INTEGER NOT NULL DEFAULT 1,
          views INTEGER NOT NULL DEFAULT 0,
          created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        CREATE INDEX space_showcases_user ON space_showcases(user_id);
        CREATE TABLE ugc_reports_new(
          id INTEGER PRIMARY KEY,
          reporter INTEGER NOT NULL REFERENCES users,
          subject INTEGER NOT NULL REFERENCES users,
          kind TEXT NOT NULL CHECK(kind IN ('user','offer','lot','review','trade','forum_thread','forum_post','showcase')),
          ref TEXT NOT NULL DEFAULT '',
          reason TEXT NOT NULL CHECK(reason IN ('spam','scam','fake','offensive','sexual','other')),
          note TEXT CHECK(note IS NULL OR length(note)<=500),
          snapshot TEXT,
          state TEXT NOT NULL DEFAULT 'open' CHECK(state IN ('open','removed','suspended','dismissed')),
          resolved_by INTEGER,
          resolved TEXT,
          created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        INSERT INTO ugc_reports_new SELECT * FROM ugc_reports;
        DROP TABLE ugc_reports;
        ALTER TABLE ugc_reports_new RENAME TO ugc_reports;
        CREATE INDEX ugc_reports_state ON ugc_reports(state, created);
        CREATE INDEX ugc_reports_subject ON ugc_reports(subject, state);
      `);
    },
  },  {
    // Zprávy (Lubos 2026-11-30): a plain messenger between users, started from a showcase. The
    // owner of the showcase sees a member as @handle and a visitor without an account as
    // "external-<date number>"; the visitor never learns the owner's handle. Either side can close
    // a conversation; messages can be reported (server/messages.mjs).
    v: 34,
    name: 'messages',
    up(db) {
      db.exec(`
        CREATE TABLE dm_threads(
          id INTEGER PRIMARY KEY,
          owner INTEGER NOT NULL REFERENCES users(id),
          visitor INTEGER NOT NULL REFERENCES users(id),
          space_id INTEGER REFERENCES spaces(id) ON DELETE SET NULL,
          title TEXT NOT NULL,
          label TEXT NOT NULL,
          created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          last_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          owner_read INTEGER NOT NULL DEFAULT 0,
          visitor_read INTEGER NOT NULL DEFAULT 0,
          closed_by INTEGER,
          closed TEXT,
          CHECK(owner<>visitor)
        );
        CREATE UNIQUE INDEX dm_threads_pair ON dm_threads(owner, visitor, coalesce(space_id, 0));
        CREATE INDEX dm_threads_owner ON dm_threads(owner, last_at);
        CREATE INDEX dm_threads_visitor ON dm_threads(visitor, last_at);
        CREATE TABLE dm_messages(
          id INTEGER PRIMARY KEY,
          thread_id INTEGER NOT NULL REFERENCES dm_threads(id) ON DELETE CASCADE,
          sender INTEGER NOT NULL REFERENCES users(id),
          body TEXT NOT NULL CHECK(length(body) BETWEEN 1 AND 2000),
          created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          hidden TEXT
        );
        CREATE INDEX dm_messages_thread ON dm_messages(thread_id, id);
        CREATE INDEX dm_messages_sender ON dm_messages(sender, created);
        CREATE TABLE ugc_reports_new(
          id INTEGER PRIMARY KEY,
          reporter INTEGER NOT NULL REFERENCES users,
          subject INTEGER NOT NULL REFERENCES users,
          kind TEXT NOT NULL CHECK(kind IN ('user','offer','lot','review','trade','forum_thread','forum_post','showcase','message')),
          ref TEXT NOT NULL DEFAULT '',
          reason TEXT NOT NULL CHECK(reason IN ('spam','scam','fake','offensive','sexual','other')),
          note TEXT CHECK(note IS NULL OR length(note)<=500),
          snapshot TEXT,
          state TEXT NOT NULL DEFAULT 'open' CHECK(state IN ('open','removed','suspended','dismissed')),
          resolved_by INTEGER,
          resolved TEXT,
          created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        INSERT INTO ugc_reports_new SELECT * FROM ugc_reports;
        DROP TABLE ugc_reports;
        ALTER TABLE ugc_reports_new RENAME TO ugc_reports;
        CREATE INDEX ugc_reports_state ON ugc_reports(state, created);
        CREATE INDEX ugc_reports_subject ON ugc_reports(subject, state);
      `);
    },
  },
  {
    v: 35,
    name: 'collector-profile-since-year',
    up(db) {
      db.exec(`CREATE TABLE user_profiles_new(
          user_id INTEGER PRIMARY KEY REFERENCES users,
          bio TEXT CHECK(bio IS NULL OR length(bio)<=200),
          since_year INTEGER CHECK(since_year IS NULL OR since_year BETWEEN 1900 AND 2100),
          show_stats INTEGER NOT NULL DEFAULT 1 CHECK(show_stats IN (0,1)),
          show_top INTEGER NOT NULL DEFAULT 1 CHECK(show_top IN (0,1)),
          show_value INTEGER NOT NULL DEFAULT 0 CHECK(show_value IN (0,1)),
          updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        );
        INSERT INTO user_profiles_new(user_id,bio,since_year,show_stats,show_top,show_value,updated)
          SELECT user_id,bio,since_year,show_stats,show_top,show_value,updated FROM user_profiles;
        DROP TABLE user_profiles;
        ALTER TABLE user_profiles_new RENAME TO user_profiles;`);
    },
  },
  {
    // Výloha shows the items the owner picked (K06, Lubos 2026-12-01), or the whole collection
    // when they choose so. New links start with picked items; links that already exist keep
    // showing everything, as their visitors saw it until now. Picks belong to the collection,
    // so revoking and re-creating the link keeps them (server/showcase.mjs).
    v: 36,
    name: 'showcase-picked-items',
    up(db) {
      db.exec(`
        ALTER TABLE space_showcases ADD COLUMN scope TEXT NOT NULL DEFAULT 'picked' CHECK(scope IN ('picked','all'));
        UPDATE space_showcases SET scope='all';
        CREATE TABLE space_showcase_items(
          space_id INTEGER NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
          item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
          added TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY(space_id, item_id)
        ) WITHOUT ROWID;
        CREATE INDEX space_showcase_items_item ON space_showcase_items(item_id);`);
    },
  },
  {
    // Daily allowances of the outside services behind the own-collection scanners
    // (server/lookup-quota.mjs): one counter per service for the whole server (Pl@ntNet,
    // UPCitemdb) and one per member for photo recognisers. The first release of these scanners
    // created both tables on first use; a database that has them keeps their rows.
    v: 37,
    name: 'scanner-quotas',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS api_daily_quota(
          api TEXT NOT NULL,
          day TEXT NOT NULL,
          calls INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY(api, day)
        ) WITHOUT ROWID;
        CREATE TABLE api_user_day(
          user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
          api TEXT NOT NULL,
          day TEXT NOT NULL,
          calls INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY(user_id, api, day)
        ) WITHOUT ROWID;
        DROP TABLE IF EXISTS nature_user_day;`);
    },
  },
  {
    v: 38,
    name: 'plus-trial',
    up(db) {
      addUserColumn(db, 'plus_trial_at', 'TEXT');
    },
  },
  {
    v: 39,
    name: 'beta-premium-interest',
    up(db) {
      // The preference belongs to the account and disappears with it. Never a purchase.
      addUserColumn(db, 'premium_interest', "TEXT CHECK(premium_interest IN ('monthly','yearly'))");
      addUserColumn(db, 'premium_interest_at', 'TEXT');
    },
  },
  {
    // What a collector asks for an offered card and for sealed products (server/v2/offer-terms.mjs).
    // Beside `listings`, not in it: the change history stores whole listing rows.
    v: 40,
    name: 'offer-prices',
    up(db) {
      db.exec(`
        CREATE TABLE listing_terms(
          user_id INTEGER NOT NULL REFERENCES users,
          printing_id TEXT NOT NULL REFERENCES printings,
          price_amount REAL CHECK(price_amount IS NULL OR price_amount>0),
          price_currency TEXT CHECK(price_currency IN ('CZK','EUR','USD')),
          condition TEXT CHECK(condition IS NULL OR condition IN ('MT','NM','EX','GD','LP','PL','PO')),
          photo BLOB,
          mime TEXT,
          photo_rev INTEGER NOT NULL DEFAULT 0,
          updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY(user_id,printing_id),
          CHECK((price_amount IS NULL)=(price_currency IS NULL)),
          CHECK((photo IS NULL)=(mime IS NULL))
        );
        CREATE TABLE sealed_offers(
          user_id INTEGER NOT NULL REFERENCES users,
          product_id TEXT NOT NULL REFERENCES products,
          qty INTEGER NOT NULL CHECK(qty BETWEEN 1 AND 9999),
          price_amount REAL CHECK(price_amount IS NULL OR price_amount>0),
          price_currency TEXT CHECK(price_currency IN ('CZK','EUR','USD')),
          created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY(user_id,product_id),
          CHECK((price_amount IS NULL)=(price_currency IS NULL))
        );
        CREATE INDEX sealed_offers_product ON sealed_offers(product_id);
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
