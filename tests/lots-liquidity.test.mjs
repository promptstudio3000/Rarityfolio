import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'rarityfolio-lots-liq-'));
process.env.RARITYFOLIO_DB = join(dir, 'test.sqlite');

const { run, one } = await import('../server/db.mjs');
const { guest } = await import('../server/auth.mjs');
const { cardLiquidity, marketMovers } = await import('../server/liquidity.mjs');
const { createLot, getLot, userLots, deleteLot, lotPage } = await import('../server/lots.mjs');
const { gradedValues, eraInfo, soldSearchLinks } = await import('../public/v2-grade-value.js');

const fakeReq = (cookie = '') => ({
  headers: { cookie, host: 'rarityfolio.promptstudio3000.com' },
  socket: { remoteAddress: '127.0.0.1' },
});
const fakeRes = () => {
  const headers = {};
  return { headers, setHeader(k, v) { headers[k.toLowerCase()] = v; } };
};

// Seed minimal set, card, printing, prices, and 30d price_history.
run("INSERT INTO variants(id) VALUES('Normal') ON CONFLICT DO NOTHING");
run("INSERT INTO sets(id,code,name,series,released,source) VALUES('sv-test','SVT','Test Set','Scarlet & Violet','2025-01-01','test')");
run("INSERT INTO cards(id,set_id,number,name,rarity,type,source) VALUES('sv-test-1','sv-test','1','Charizard ex','Special Illustration Rare','Fire','test')");
run("INSERT INTO printings(id,card_id,variant,edition,lang,source) VALUES('sv-test-1:Normal','sv-test-1','Normal','','en','test')");
const today = new Date().toISOString().slice(0, 10);
run("INSERT INTO prices(printing_id,amount,currency,observed,source) VALUES('sv-test-1:Normal',120,'USD',?,'tcgplayer')", today);
run("INSERT INTO prices(printing_id,amount,currency,observed,source) VALUES('sv-test-1:Normal',110,'EUR',?,'cardmarket')", today);
for (let i = 20; i >= 0; i -= 2) {
  const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
  const amt = 80 + (20 - i) * 2; // 80 -> 120 (+50%)
  run("INSERT INTO price_history(printing_id,day,amount) VALUES('sv-test-1:Normal',?,?)", d, amt);
}

test('liquidity engine computes high liquidity and 30d momentum from price_history', () => {
  const liq = cardLiquidity('sv-test-1');
  assert.ok(liq);
  assert.equal(liq.level, 'high');
  assert.ok(liq.score >= 65);
  assert.ok(liq.moves30 >= 8);
  assert.equal(liq.changeDays, 20, 'show the actual available price interval');
  assert.ok(liq.change30 > 0.45 && liq.change30 < 0.55);

  const mv = marketMovers(0, { days: 30, limit: 5 });
  assert.ok(mv.gainers.some((g) => g.card_id === 'sv-test-1'));
  assert.ok(mv.liquid.some((g) => g.card_id === 'sv-test-1'));
});

test('era-calibrated graded values boost vintage and chase premiums and build eBay sold links', () => {
  const modern = gradedValues(100, { eur: 1 });
  const vintage = gradedValues(100, { eur: 1, released: '1999-01-09', rarity: 'Rare Holo' });
  const chase = gradedValues(100, { eur: 1, released: '2025-01-01', rarity: 'Special Illustration Rare' });
  assert.ok(vintage[10] > modern[10] * 1.5);
  assert.ok(chase[10] > modern[10]);
  assert.equal(eraInfo('1999-01-09', 'Rare Holo').era, 'vintage');
  const links = soldSearchLinks({ name: 'Charizard', number: '4', code: 'BS' }, 10);
  assert.ok(links.ebay.includes('LH_Sold=1'));
  assert.ok(links.ebay.includes('PSA'));
});

test('M09 snapshots and updates the chosen printing, keeps original EUR asking and leaves ambiguous legacy lots unpriced', () => {
  const u = guest(fakeReq(), fakeRes());
  const foil = 'sv-test-1:Foil';
  run("INSERT OR IGNORE INTO variants VALUES('Foil')");
  run("INSERT INTO printings(id,card_id,variant,edition,lang,source) VALUES(?,'sv-test-1','Foil','','en','test')", foil);
  run("INSERT INTO prices(printing_id,amount,currency,observed,source) VALUES(?,9,'EUR','2026-01-03','foil-guide')", foil);
  const created = createLot(fakeReq(), u, { currency:'EUR',asking:8,items:[{card_id:'sv-test-1',printing_id:foil}] });
  const a = getLot(created.slug);
  assert.equal(a.currency,'EUR');
  assert.equal(a.asking,8);
  assert.equal(a.items[0].price.amount,9);
  assert.equal(a.items[0].price.source,'foil-guide');
  run("INSERT INTO prices(printing_id,amount,currency,observed,source) VALUES(?,12,'EUR','2026-01-05','foil-guide')",foil);
  const item = getLot(created.slug).items[0];
  assert.equal(item.live_price.amount,12);
  assert.equal(item.price.amount,9);
  run("UPDATE lot_shares SET items=? WHERE slug=?",JSON.stringify([{card_id:'sv-test-1',market_czk:99,qty:1}]),created.slug);
  assert.equal(getLot(created.slug).items[0].live_czk,null);
  assert.equal(getLot(created.slug).marketTotal,99);
  deleteLot(u.id,created.slug);
});

test('lots can be created, viewed publicly with OG tags, listed, and deleted', () => {
  const g = guest(fakeReq(), fakeRes());
  const user = one('SELECT * FROM users WHERE id=?', g.id);

  // Tiny valid 1x1 PNG encoded as base64 won't pass >=500 bytes, so test without photo first,
  // then with a >500-byte valid JPEG buffer.
  const fakeJpg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(600, 0x11), Buffer.from([0xff, 0xd9])]);
  const created = createLot(fakeReq(), user, {
    title: 'Prodej Charizard lot',
    mode: 'sell',
    pct: 85,
    asking: 2400,
    note: 'Osobní předání Praha',
    photo: 'data:image/jpeg;base64,' + fakeJpg.toString('base64'),
    items: [{ card_id: 'sv-test-1', condition: 'NM', qty: 1, market_czk: 2800, unit_czk: 2800, x: 0.5, y: 0.5 }],
  });
  assert.ok(created.slug);
  assert.equal(created.url, '/lot/' + created.slug);

  const pub = getLot(created.slug, 0);
  assert.equal(pub.title, 'Prodej Charizard lot');
  assert.equal(pub.asking, 2400);
  assert.equal(pub.views, 1);
  assert.equal(pub.items.length, 1);
  assert.equal(pub.items[0].liquidity?.level, 'high');
  assert.ok(pub.photoUrl?.includes(created.slug));

  const page = lotPage('/lot/' + created.slug, fakeReq());
  assert.equal(page.status, 200);
  assert.ok(page.html.includes('og:title'));
  assert.ok(page.html.includes('Prodej Charizard lot'));
  assert.ok(page.html.includes('/api/lot-photo?slug=' + created.slug));

  const mine = userLots(user.id);
  assert.equal(mine.length, 1);
  assert.equal(mine[0].slug, created.slug);

  deleteLot(user.id, created.slug);
  assert.throws(() => getLot(created.slug, 0), /lot_not_found/);

  rmSync(dir, { recursive: true, force: true });
});
