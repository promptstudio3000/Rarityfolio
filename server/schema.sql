PRAGMA foreign_keys = ON;
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,handle TEXT UNIQUE COLLATE NOCASE,password TEXT,created TEXT DEFAULT CURRENT_TIMESTAMP,visible INTEGER DEFAULT 0,lang TEXT DEFAULT 'cs');
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users,expires INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS session_expiry ON sessions(expires);
CREATE TABLE IF NOT EXISTS sets(id TEXT PRIMARY KEY,code TEXT NOT NULL,name TEXT NOT NULL,series TEXT NOT NULL,released TEXT,logo TEXT,source TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS cards(id TEXT PRIMARY KEY,set_id TEXT NOT NULL REFERENCES sets,number TEXT NOT NULL,name TEXT NOT NULL,rarity TEXT NOT NULL DEFAULT '',type TEXT NOT NULL DEFAULT '',image TEXT,source TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS card_fronts (
  card_id TEXT PRIMARY KEY REFERENCES cards(id), asset TEXT NOT NULL
);
CREATE VIEW IF NOT EXISTS illustrated_cards AS
  SELECT c.id,c.set_id,c.number,c.name,c.rarity,c.type,COALESCE(f.asset,c.image) image,c.source
  FROM cards c LEFT JOIN card_fronts f ON f.card_id=c.id;

CREATE INDEX IF NOT EXISTS card_set ON cards(set_id,number,id);
CREATE INDEX IF NOT EXISTS card_name ON cards(name COLLATE NOCASE);
CREATE TABLE IF NOT EXISTS variants(id TEXT PRIMARY KEY);
CREATE TABLE IF NOT EXISTS variant_rules(id TEXT PRIMARY KEY,version TEXT NOT NULL,set_id TEXT NOT NULL REFERENCES sets,card_id TEXT NOT NULL REFERENCES cards,variant TEXT NOT NULL REFERENCES variants,source TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS printings(id TEXT PRIMARY KEY,card_id TEXT NOT NULL REFERENCES cards,variant TEXT NOT NULL REFERENCES variants,edition TEXT NOT NULL DEFAULT '',lang TEXT NOT NULL DEFAULT 'en',source TEXT NOT NULL,rule_id TEXT REFERENCES variant_rules, UNIQUE(card_id,variant,edition,lang));
CREATE INDEX IF NOT EXISTS printing_card ON printings(card_id,variant);
CREATE TABLE IF NOT EXISTS albums(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users,name TEXT NOT NULL, UNIQUE(user_id,name),UNIQUE(user_id,id));
CREATE TABLE IF NOT EXISTS holdings(user_id INTEGER NOT NULL REFERENCES users,printing_id TEXT NOT NULL REFERENCES printings,album_id INTEGER NOT NULL,qty INTEGER NOT NULL CHECK(qty BETWEEN 1 AND 999999),updated TEXT NOT NULL,PRIMARY KEY(user_id,printing_id,album_id),FOREIGN KEY(user_id,album_id) REFERENCES albums(user_id,id));
CREATE TABLE IF NOT EXISTS notes(user_id INTEGER NOT NULL REFERENCES users,card_id TEXT NOT NULL REFERENCES cards,note TEXT NOT NULL,PRIMARY KEY(user_id,card_id));
CREATE TABLE IF NOT EXISTS imports(id INTEGER PRIMARY KEY,source TEXT NOT NULL,created TEXT DEFAULT CURRENT_TIMESTAMP,report TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS import_rows(job INTEGER NOT NULL REFERENCES imports,position INTEGER NOT NULL,source_key TEXT NOT NULL,status TEXT NOT NULL,raw TEXT NOT NULL,reason TEXT,PRIMARY KEY(job,position));
CREATE TABLE IF NOT EXISTS reviews(id TEXT PRIMARY KEY,source TEXT NOT NULL,source_key TEXT NOT NULL,reason TEXT NOT NULL,raw TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'open',resolution TEXT,resolved_fingerprint TEXT);
CREATE TABLE IF NOT EXISTS products(id TEXT PRIMARY KEY,name TEXT NOT NULL,kind TEXT NOT NULL,set_id TEXT,image TEXT,released TEXT,source TEXT NOT NULL,details TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS prices(id INTEGER PRIMARY KEY,printing_id TEXT REFERENCES printings,product_id TEXT REFERENCES products,amount REAL NOT NULL CHECK(amount>=0),currency TEXT NOT NULL,observed TEXT NOT NULL,source TEXT NOT NULL,seller TEXT,CHECK((printing_id IS NOT NULL)!=(product_id IS NOT NULL)));
CREATE UNIQUE INDEX IF NOT EXISTS price_card ON prices(printing_id,currency,source,observed) WHERE printing_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS price_product ON prices(product_id,currency,source,observed) WHERE product_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS watches(user_id INTEGER NOT NULL REFERENCES users,kind TEXT NOT NULL,target TEXT NOT NULL,base_price INTEGER REFERENCES prices,PRIMARY KEY(user_id,kind,target));
CREATE TABLE IF NOT EXISTS listings(user_id INTEGER NOT NULL REFERENCES users,printing_id TEXT NOT NULL REFERENCES printings,kind TEXT NOT NULL CHECK(kind IN ('offer','want')),qty INTEGER NOT NULL CHECK(qty>0),PRIMARY KEY(user_id,printing_id,kind));
CREATE TABLE IF NOT EXISTS trades(id INTEGER PRIMARY KEY,sender INTEGER NOT NULL REFERENCES users,recipient INTEGER NOT NULL REFERENCES users,give_id TEXT NOT NULL REFERENCES printings,want_id TEXT NOT NULL REFERENCES printings,give_qty INTEGER NOT NULL CHECK(give_qty>0),want_qty INTEGER NOT NULL CHECK(want_qty>0),state TEXT DEFAULT 'pending',created TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS grades(id INTEGER PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES users,printing_id TEXT NOT NULL REFERENCES printings,company TEXT NOT NULL,grade TEXT NOT NULL,certificate TEXT NOT NULL,photo BLOB,mime TEXT,UNIQUE(user_id,company,certificate));
CREATE TABLE IF NOT EXISTS ops(user_id INTEGER NOT NULL REFERENCES users,key TEXT NOT NULL,request TEXT NOT NULL,PRIMARY KEY(user_id,key));
CREATE TABLE IF NOT EXISTS admins(user_id INTEGER PRIMARY KEY REFERENCES users);

CREATE TABLE IF NOT EXISTS quote_checks(card_id TEXT PRIMARY KEY REFERENCES cards,checked TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);

CREATE TABLE IF NOT EXISTS card_aliases(source TEXT NOT NULL,external_id TEXT NOT NULL,card_id TEXT NOT NULL REFERENCES cards,PRIMARY KEY(source,external_id));

CREATE TABLE IF NOT EXISTS external_profiles(user_id INTEGER PRIMARY KEY REFERENCES users,provider TEXT NOT NULL,url TEXT NOT NULL,provider_id TEXT NOT NULL,UNIQUE(provider,provider_id));
CREATE TABLE IF NOT EXISTS external_items(user_id INTEGER NOT NULL REFERENCES users,source_card TEXT NOT NULL,source_variant INTEGER NOT NULL,source_lang INTEGER NOT NULL,name TEXT NOT NULL,set_name TEXT NOT NULL,number TEXT NOT NULL,label TEXT NOT NULL,qty INTEGER NOT NULL CHECK(qty>0),url TEXT NOT NULL,printing_id TEXT REFERENCES printings,reason TEXT NOT NULL,PRIMARY KEY(user_id,source_card,source_variant,source_lang));
CREATE INDEX IF NOT EXISTS external_items_status ON external_items(user_id,reason,name);

CREATE TABLE IF NOT EXISTS collector_bindings (
  source_card TEXT NOT NULL, source_variant INTEGER NOT NULL, source_lang INTEGER NOT NULL,
  label TEXT NOT NULL, printing_id TEXT NOT NULL REFERENCES printings, source TEXT NOT NULL,
  PRIMARY KEY(source_card,source_variant,source_lang)
);
CREATE TABLE IF NOT EXISTS external_allocations (
  user_id INTEGER NOT NULL, source_card TEXT NOT NULL, source_variant INTEGER NOT NULL, source_lang INTEGER NOT NULL,
  request_key TEXT NOT NULL, printing_id TEXT NOT NULL REFERENCES printings, album_id INTEGER NOT NULL,
  qty INTEGER NOT NULL CHECK(qty>0), method TEXT NOT NULL CHECK(method IN ('manual','verified')),
  created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY(user_id,request_key),
  FOREIGN KEY(user_id,source_card,source_variant,source_lang) REFERENCES external_items(user_id,source_card,source_variant,source_lang),
  FOREIGN KEY(user_id,album_id) REFERENCES albums(user_id,id)
);
CREATE INDEX IF NOT EXISTS external_allocation_item ON external_allocations(user_id,source_card,source_variant,source_lang);
CREATE VIEW IF NOT EXISTS external_item_progress AS
SELECT e.*, CASE WHEN e.reason='matched' OR e.printing_id IS NOT NULL THEN 0
  ELSE e.qty - coalesce((SELECT sum(a.qty) FROM external_allocations a WHERE a.user_id=e.user_id AND a.source_card=e.source_card AND a.source_variant=e.source_variant AND a.source_lang=e.source_lang),0)
  END AS remaining
FROM external_items e;
CREATE TABLE IF NOT EXISTS collector_set_coverage(set_id TEXT PRIMARY KEY REFERENCES sets,complete INTEGER NOT NULL CHECK(complete IN (0,1)),source TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS collector_review_notes (
  source_card TEXT NOT NULL, source_variant INTEGER NOT NULL, source_lang INTEGER NOT NULL,
  cs TEXT NOT NULL, en TEXT NOT NULL, PRIMARY KEY(source_card,source_variant,source_lang)
);
CREATE TABLE IF NOT EXISTS opened_packs(
 id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users,album_id INTEGER NOT NULL,
 opened TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,closed TEXT,UNIQUE(user_id,id),
 FOREIGN KEY(user_id,album_id) REFERENCES albums(user_id,id)
);
CREATE UNIQUE INDEX IF NOT EXISTS one_active_pack ON opened_packs(user_id) WHERE closed IS NULL;
CREATE TABLE IF NOT EXISTS pack_pulls(
 user_id INTEGER NOT NULL,pack_id INTEGER NOT NULL,request_key TEXT NOT NULL,printing_id TEXT NOT NULL REFERENCES printings,
 qty INTEGER NOT NULL CHECK(qty>0),PRIMARY KEY(user_id,request_key),
 FOREIGN KEY(user_id,pack_id) REFERENCES opened_packs(user_id,id)
);

CREATE TABLE IF NOT EXISTS seller_offers(
    source TEXT PRIMARY KEY, seller TEXT NOT NULL, sku TEXT NOT NULL, printing_id TEXT NOT NULL REFERENCES printings(id),
    amount REAL NOT NULL CHECK(amount>0),currency TEXT NOT NULL,condition TEXT NOT NULL,observed TEXT NOT NULL,
    available INTEGER NOT NULL CHECK(available IN (0,1))
  );
  CREATE INDEX IF NOT EXISTS seller_offers_print ON seller_offers(printing_id,available,observed);

CREATE TABLE IF NOT EXISTS collector_review_cards(source_card TEXT PRIMARY KEY,card_id TEXT NOT NULL REFERENCES cards);
CREATE TABLE IF NOT EXISTS source_album_cards(
 user_id INTEGER NOT NULL,source_card TEXT NOT NULL,source_variant INTEGER NOT NULL,source_lang INTEGER NOT NULL,
 card_id TEXT NOT NULL REFERENCES cards,album_id INTEGER NOT NULL,confirmed TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
 PRIMARY KEY(user_id,source_card,source_variant,source_lang),
 FOREIGN KEY(user_id,source_card,source_variant,source_lang) REFERENCES external_items(user_id,source_card,source_variant,source_lang),
 FOREIGN KEY(user_id,album_id) REFERENCES albums(user_id,id)
);
CREATE VIEW IF NOT EXISTS pending_album_cards AS
 SELECT a.*,e.remaining qty,e.label FROM source_album_cards a JOIN external_item_progress e USING(user_id,source_card,source_variant,source_lang) WHERE e.remaining>0;
CREATE VIEW IF NOT EXISTS card_holdings AS
 SELECT h.user_id,h.album_id,p.card_id,h.printing_id,h.qty,h.updated FROM holdings h JOIN printings p ON p.id=h.printing_id
 UNION ALL SELECT user_id,album_id,card_id,NULL,qty,confirmed FROM pending_album_cards;
CREATE TABLE IF NOT EXISTS wish_items(user_id INTEGER NOT NULL REFERENCES users,printing_id TEXT NOT NULL REFERENCES printings,discount INTEGER NOT NULL DEFAULT 10,created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(user_id,printing_id));
CREATE INDEX IF NOT EXISTS wish_print ON wish_items(printing_id);
CREATE TABLE IF NOT EXISTS wish_alerts(user_id INTEGER NOT NULL,printing_id TEXT NOT NULL,source TEXT NOT NULL,details TEXT NOT NULL,seen INTEGER NOT NULL DEFAULT 0,active INTEGER NOT NULL DEFAULT 1,updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(user_id,printing_id,source),FOREIGN KEY(user_id,printing_id) REFERENCES wish_items ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS wish_checks(card_id TEXT PRIMARY KEY REFERENCES cards,checked TEXT NOT NULL);

CREATE INDEX IF NOT EXISTS source_album_by_card ON source_album_cards(user_id,card_id);

-- Daily TCGplayer market price per printing (USD). Backfilled from the TCGCSV archive and extended daily.
CREATE TABLE IF NOT EXISTS price_history(printing_id TEXT NOT NULL REFERENCES printings(id),day TEXT NOT NULL,amount REAL NOT NULL CHECK(amount>0),PRIMARY KEY(printing_id,day)) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS price_history_day ON price_history(day);
-- Recorded value of a user's actual holdings, one row per day (USD market reference).
CREATE TABLE IF NOT EXISTS portfolio_snapshots(user_id INTEGER NOT NULL REFERENCES users,day TEXT NOT NULL,usd REAL NOT NULL,priced INTEGER NOT NULL,copies INTEGER NOT NULL,PRIMARY KEY(user_id,day)) WITHOUT ROWID;
-- Source rows already brought in by a collection import (server/v2/imports.mjs), so a later import
-- of the same export adds only what is new. Created here (no schema version) so that it exists
-- before the change history installs its triggers; recorded in Historie změn like the collection.
CREATE TABLE IF NOT EXISTS import_source_items(user_id INTEGER NOT NULL REFERENCES users,source TEXT NOT NULL,source_key TEXT NOT NULL,qty INTEGER NOT NULL CHECK(qty>0),import_id INTEGER,updated TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(user_id,source,source_key));

-- Image takedowns (server/takedown.mjs): a rights holder's request removes card pictures at once,
-- for a whole game, a set or one card. The triggers keep every later catalogue load from bringing a
-- removed picture back; the original is kept aside, so lifting a takedown puts it back.
CREATE TABLE IF NOT EXISTS image_takedowns(id INTEGER PRIMARY KEY, scope TEXT NOT NULL CHECK(scope IN ('game','set','card')), target TEXT NOT NULL, note TEXT NOT NULL DEFAULT '', created TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(scope,target));
CREATE TABLE IF NOT EXISTS image_takedown_saved(kind TEXT NOT NULL CHECK(kind IN ('card','front')), card_id TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(kind,card_id));
CREATE VIEW IF NOT EXISTS image_takedown_hits AS
  SELECT c.id card_id FROM cards c JOIN image_takedowns t ON (t.scope='card' AND t.target=c.id) OR (t.scope='set' AND t.target=c.set_id)
    OR (t.scope='game' AND t.target=CASE WHEN c.id GLOB 'mtg-*' THEN 'mtg' WHEN c.id GLOB 'ygo-*' THEN 'ygo' WHEN c.id GLOB 'op-*' THEN 'op' ELSE 'pokemon' END);
-- The checks look at the few takedown rows only (never the whole catalogue), so a catalogue load stays fast.
CREATE TRIGGER IF NOT EXISTS cards_takedown_insert AFTER INSERT ON cards
  WHEN NEW.image IS NOT NULL AND EXISTS (SELECT 1 FROM image_takedowns t WHERE (t.scope='card' AND t.target=NEW.id) OR (t.scope='set' AND t.target=NEW.set_id) OR (t.scope='game' AND t.target=CASE WHEN NEW.id GLOB 'mtg-*' THEN 'mtg' WHEN NEW.id GLOB 'ygo-*' THEN 'ygo' WHEN NEW.id GLOB 'op-*' THEN 'op' ELSE 'pokemon' END))
  BEGIN INSERT OR REPLACE INTO image_takedown_saved VALUES('card',NEW.id,NEW.image); UPDATE cards SET image=NULL WHERE id=NEW.id; END;
CREATE TRIGGER IF NOT EXISTS cards_takedown_update AFTER UPDATE OF image ON cards
  WHEN NEW.image IS NOT NULL AND EXISTS (SELECT 1 FROM image_takedowns t WHERE (t.scope='card' AND t.target=NEW.id) OR (t.scope='set' AND t.target=NEW.set_id) OR (t.scope='game' AND t.target=CASE WHEN NEW.id GLOB 'mtg-*' THEN 'mtg' WHEN NEW.id GLOB 'ygo-*' THEN 'ygo' WHEN NEW.id GLOB 'op-*' THEN 'op' ELSE 'pokemon' END))
  BEGIN INSERT OR REPLACE INTO image_takedown_saved VALUES('card',NEW.id,NEW.image); UPDATE cards SET image=NULL WHERE id=NEW.id; END;
CREATE TRIGGER IF NOT EXISTS fronts_takedown_insert AFTER INSERT ON card_fronts
  WHEN EXISTS (SELECT 1 FROM image_takedowns t WHERE (t.scope='card' AND t.target=NEW.card_id) OR (t.scope='set' AND t.target=(SELECT set_id FROM cards WHERE id=NEW.card_id)) OR (t.scope='game' AND t.target=CASE WHEN NEW.card_id GLOB 'mtg-*' THEN 'mtg' WHEN NEW.card_id GLOB 'ygo-*' THEN 'ygo' WHEN NEW.card_id GLOB 'op-*' THEN 'op' ELSE 'pokemon' END))
  BEGIN INSERT OR REPLACE INTO image_takedown_saved VALUES('front',NEW.card_id,NEW.asset); DELETE FROM card_fronts WHERE card_id=NEW.card_id; END;
CREATE TRIGGER IF NOT EXISTS fronts_takedown_update AFTER UPDATE ON card_fronts
  WHEN EXISTS (SELECT 1 FROM image_takedowns t WHERE (t.scope='card' AND t.target=NEW.card_id) OR (t.scope='set' AND t.target=(SELECT set_id FROM cards WHERE id=NEW.card_id)) OR (t.scope='game' AND t.target=CASE WHEN NEW.card_id GLOB 'mtg-*' THEN 'mtg' WHEN NEW.card_id GLOB 'ygo-*' THEN 'ygo' WHEN NEW.card_id GLOB 'op-*' THEN 'op' ELSE 'pokemon' END))
  BEGIN INSERT OR REPLACE INTO image_takedown_saved VALUES('front',NEW.card_id,NEW.asset); DELETE FROM card_fronts WHERE card_id=NEW.card_id; END;
