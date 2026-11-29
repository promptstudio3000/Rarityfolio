import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'poke-wish-'));
process.env.RARITYFOLIO_DB = join(dir, 'db');
const { db, run, one } = await import('../server/db.mjs');
const { wishlist, decide, evaluateWishes } = await import('../server/wishlist.mjs');
const { applyOffers } = await import('../server/market-data.mjs');
const { packAction, packView } = await import('../server/packs.mjs');
const { dashboard, cardDetail } = await import('../server/catalog.mjs');
const { assignSource } = await import('../server/identification.mjs');
test('suggestions require approval, deals respect exact print, deduplicate, expire, and exclude acquired copies', () => {
  run("INSERT INTO sets VALUES('s','S','Example','Series','','','https://example.test')");
  run("INSERT INTO cards VALUES('c','s','1','Card','','','','https://example.test')");
  for (const v of ['Normal', 'Holo'])
    run(
      "INSERT INTO printings(id,card_id,variant,source) VALUES(?,'c',?,'https://example.test')",
      v,
      v,
    );
  for (const n of [1, 2]) {
    run('INSERT INTO users(id) VALUES(?)', n);
    run("INSERT INTO albums(user_id,name) VALUES(?,'Binder')", n);
  }
  const date = new Date().toISOString(),
    source = 'https://cardpeak.cz/kusove-karty/test/card/copy';
  const offer = {
    source,
    sku: '1',
    seller: 'Cardpeak',
    printing_id: 'Holo',
    amount: 50,
    currency: 'CZK',
    condition: 'Near Mint',
    observed: date,
    available: true,
  };
  applyOffers(db, [offer]);
  run(
    "INSERT INTO prices(printing_id,amount,currency,observed,source,seller) VALUES('Holo',100,'CZK',?,'https://tcgcsv.com/source','https://www.tcgplayer.com/product/1')",
    date,
  );
  assert.equal(wishlist(1).watching, 0);
  assert.equal(wishlist(1).total, 2);
  assert.equal(wishlist(1).unread, 0);
  decide(1, { action: 'approve', ids: ['Holo'], discount: 15 });
  decide(1, { action: 'approve', ids: ['Holo'], discount: 15 });
  assert.equal(wishlist(1).watching, 1);
  assert.equal(wishlist(1).unread, 1);
  assert.equal(wishlist(2).watching, 0);
  decide(1, { action: 'seen', source });
  evaluateWishes('Holo', 1);
  assert.equal(wishlist(1).unread, 0);
  const pack = packAction(1, { action: 'open', album: 1 });
  const pull = { action: 'add', id: pack.id, printing: 'Holo', qty: 1, key: 'test-pull' };
  packAction(1, pull);
  packAction(1, pull);
  assert.equal(packView(1).rows[0].qty, 1);
  assert.throws(() => packAction(2, pull));
  evaluateWishes('Holo', 1);
  assert.equal(wishlist(1).alerts.length, 0);
  packAction(1, { action: 'close', id: pack.id });
  assert.throws(() => packAction(1, { ...pull, key: 'other' }));
  assert.equal(packView(1), null);
  run(
    "INSERT INTO external_items VALUES(1,'42',1,1,'Card','Example','1','Holo',1,'https://example.test',NULL,'variant')",
  );
  run(
    "INSERT INTO source_album_cards(user_id,source_card,source_variant,source_lang,card_id,album_id) VALUES(1,'42',1,1,'c',1)",
  );
  assert.equal(dashboard(1).totals.copies, 2);
  assert.equal(cardDetail(1, 'c').pending.length, 1);
  assignSource(1, {
    source_card: '42',
    source_variant: 1,
    source_lang: 1,
    qty: 1,
    album: 1,
    printing: 'Normal',
    request_key: 'confirmed',
  });
  assert.equal(dashboard(1).totals.copies, 2);
  assert.equal(cardDetail(1, 'c').pending.length, 0);
  assert.equal(wishlist(1).total, 0);
  decide(1, { action: 'remove', ids: ['Holo'] });
  assert.equal(wishlist(1).watching, 0);
  db.close();
  rmSync(dir, { recursive: true, force: true });
});
