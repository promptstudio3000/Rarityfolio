import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'poke-mkt-escrow-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
// This suite covers the escrow sandbox, which is off by default (docs/appstore/plan-kodu.md).
process.env.RARITYFOLIO_ESCROW = '1';

const { db, run, one, changeQuantity, quantity } = await import('../server/db.mjs');
const { upsertSet, importRows } = await import('../server/importer.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');
const { seedDemoTrader } = await import('../scripts/seed-demo-trader.mjs');

const src = 'https://example.test/fixture';
const call = (key, u, b = {}, q = {}) => routes.get(key).fn({ u, b, q });
let ash, misty, demoId, albumAsh;

const CARDS = [
  ['c1', '1', 'Charizard ex', 95, 88],
  ['c2', '2', 'Umbreon V', 60, 55],
  ['c3', '3', 'Pikachu', 12, 10],
  ['c4', '4', 'Gengar', 30, 28],
  ['c5', '5', 'Mewtwo', 40, 36],
  ['c6', '6', 'Bulbasaur', 8, 7],
  ['c7', '7', 'Charmander', 9, 8],
];

before(() => {
  upsertSet({ id: 'set1', code: 'MEW', name: '151 Test', series: 'SV', released: '2026-01-01', source: src });
  const rows = [];
  for (const [id, num, name] of CARDS) {
    rows.push({
      kind: 'card',
      id,
      set_id: 'set1',
      number: num,
      name,
      image: `https://images.example.test/${id}.webp`,
      source: src,
    });
    rows.push({ kind: 'printing', id: `${id}:N`, card_id: id, variant: 'Normal', lang: 'en', source: src });
  }
  importRows('fixture', rows);

  for (const [id, , , usd, eur] of CARDS) {
    run("INSERT INTO prices(printing_id,amount,currency,observed,source) VALUES(?,?,'USD','2026-11-24',?)", `${id}:N`, usd, src);
    run(
      "INSERT INTO prices(printing_id,amount,currency,observed,source,seller) VALUES(?,?,'EUR','2026-11-24',?,?)",
      `${id}:N`,
      eur,
      src,
      `https://www.cardmarket.com/en/Pokemon/Products/Singles/${id}`,
    );
  }
  // Live e-shop stock offer (9 positional columns, matching core contract).
  run(
    "INSERT INTO seller_offers(source,seller,sku,printing_id,amount,currency,condition,available,observed) VALUES('https://cardpeak.cz/p/charizard','Cardpeak','CP-1','c1:N',2190,'CZK','NM',1,CURRENT_TIMESTAMP)",
  );

  ash = Number(run("INSERT INTO users(handle,password,visible) VALUES('ash','hash',1)").lastInsertRowid);
  misty = Number(run("INSERT INTO users(handle,password,visible) VALUES('misty','hash',1)").lastInsertRowid);
  albumAsh = Number(run("INSERT INTO albums(user_id,name) VALUES(?,'Ash Binder')", ash).lastInsertRowid);
  const albumMisty = Number(run("INSERT INTO albums(user_id,name) VALUES(?,'Misty Binder')", misty).lastInsertRowid);
  changeQuantity(ash, 'c6:N', albumAsh, 2);
  changeQuantity(ash, 'c7:N', albumAsh, 2);
  changeQuantity(misty, 'c3:N', albumMisty, 2);
  run("INSERT INTO listings(user_id,printing_id,kind,qty) VALUES(?,'c3:N','offer',1)", misty);
});

after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('seedDemoTrader creates @demo-trader idempotently with offers, wants, showcase and public lot', () => {
  const first = seedDemoTrader();
  assert.equal(first.handle, 'demo-trader');
  assert.ok(first.offers >= 4);
  assert.ok(first.wants >= 1);
  assert.equal(first.lotSlug, 'demo-top-hromada');
  demoId = first.userId;

  // Running twice stays idempotent and keeps the same user.
  const second = seedDemoTrader();
  assert.equal(second.userId, first.userId);
  assert.equal(second.lotSlug, 'demo-top-hromada');

  const pub = call('GET trader', ash, {}, { handle: 'demo-trader' });
  assert.equal(pub.trader.handle, 'demo-trader');
  assert.ok(pub.offers.length >= 4);
  assert.ok(pub.showcase.length >= 1);
});

test('GET market-hub aggregates marketplace counts, direct links, e-shop stock and public lots', () => {
  const allHub = call('GET market-hub', ash, {}, {});
  assert.equal(allHub.summary.cmCount, CARDS.length);
  assert.equal(allHub.summary.tcgCount, CARDS.length);
  assert.equal(allHub.summary.shopTotal, 1);
  assert.ok(allHub.summary.p2pListings >= 4);
  assert.equal(allHub.shopOffers.length, 1);
  assert.equal(allHub.shopOffers[0].seller, 'Cardpeak');
  assert.equal(allHub.lots.length, 1);
  assert.deepEqual(call('GET market-offers', ash, {}, { lots: '1' }).lots, allHub.lots);
  assert.equal(call('GET market-offers', ash, {}, {}).lots, undefined);
  assert.equal(allHub.lots[0].slug, 'demo-top-hromada');
  assert.ok(allHub.lots[0].preview[0].image);

  const cm = allHub.platforms.find((p) => p.id === 'cardmarket');
  const bazaars = allHub.platforms.find((p) => p.id === 'bazaars');
  assert.equal(cm.count, CARDS.length);
  assert.ok(cm.url.includes('cardmarket.com'));
  // No country (no place, no language): every marketplace, no local bazaars.
  assert.equal(bazaars, undefined);
  assert.ok(allHub.platforms.find((p) => p.id === 'tcgplayer'));

  // Czech interface: only the Czech bazaars that carry cards, eBay.de, Cardmarket, no TCGplayer.
  const cz = call('GET market-hub', ash, {}, { lang: 'cs' });
  assert.equal(cz.market.country, 'CZ');
  assert.deepEqual(cz.platforms.find((p) => p.id === 'bazaars').links.map((l) => l.name), ['Vinted', 'Bazoš', 'Aukro']);
  assert.ok(cz.platforms.find((p) => p.id === 'ebay').url.startsWith('https://www.ebay.de/'));
  assert.ok(!cz.platforms.find((p) => p.id === 'tcgplayer'));
  // Picked Germany: German classifieds searched in German, Cardmarket in German.
  const de = call('GET market-hub', ash, {}, { lang: 'cs', country: 'DE' });
  const deLinks = de.platforms.find((p) => p.id === 'bazaars').links;
  assert.deepEqual(deLinks.map((l) => l.name), ['Kleinanzeigen', 'Vinted']);
  assert.match(deLinks[0].url, /kleinanzeigen\.de\/s-pokemon-karte\//);
  assert.match(de.platforms.find((p) => p.id === 'cardmarket').url, /cardmarket\.com\/en\//);
  assert.ok(!JSON.stringify(de.platforms).includes('bazos.cz'));
  // United States: TCGplayer, eBay.com and Mercari; no Cardmarket and no European bazaars.
  const us = call('GET market-hub', ash, {}, { country: 'US', q: 'Charizard' });
  assert.deepEqual(us.platforms.map((p) => p.id), ['tcgplayer', 'ebay', 'bazaars']);
  assert.match(us.platforms[2].links[0].url, /mercari\.com\/search\/\?keyword=Charizard%20pokemon/);
  // Whole world: no bazaars even with a Czech interface.
  const all = call('GET market-hub', ash, {}, { lang: 'cs', country: 'ALL' });
  assert.ok(!all.platforms.find((p) => p.id === 'bazaars'));
  assert.ok(all.platforms.find((p) => p.id === 'cardmarket') && all.platforms.find((p) => p.id === 'tcgplayer'));

  const filtered = call('GET market-hub', ash, {}, { q: 'Charizard' });
  assert.equal(filtered.matchedCards.length, 1);
  assert.equal(filtered.matchedCards[0].id, 'c1');
  assert.ok(filtered.matchedCards[0].cm_url.includes('cardmarket.com'));
  assert.equal(filtered.shopOffers.length, 1);
  assert.ok(filtered.platforms[0].url.includes('Charizard'));
});

test('non-custodial escrow protection lifecycle + @demo-trader interactive sandbox + dispute lock', () => {
  // Propose trade against @demo-trader with NEAR USDC non-custodial escrow.
  const { id } = call('POST trade', ash, {
    partner: demoId,
    give: [{ printing: 'c6:N', qty: 1, condition: 'NM' }],
    want: [{ printing: 'c1:N', qty: 1 }],
    cash: 1500,
    note: 'Testujeme NEAR USDC escrow sandbox',
    protection: 'escrow_near',
  });

  let d = call('GET trade', ash, {}, { id });
  assert.equal(d.isDemoPartner, true);
  assert.equal(d.protection.mode, 'escrow_near');
  assert.equal(d.protection.status, 'awaiting_deposit');
  assert.equal(d.protection.asset, 'USDC');
  assert.equal(d.protection.nonCustodial, true);
  assert.match(d.protection.tradeCode, /^PK-[2-9A-HJ-NP-Z]{4}$/);

  // Step 1: @demo-trader accepts proposal via sandbox simulator.
  d = call('POST trade-demo-step', ash, { id, step: 'accept' });
  assert.equal(d.state, 'accepted');

  // Step 2: Buyer (ash) locks escrow in sandbox.
  d = call('POST trade-protection', ash, { id, action: 'fund' });
  assert.equal(d.protection.status, 'funded');
  assert.ok(d.protection.escrowRef.startsWith('near-testnet:'));
  assert.ok(d.protection.shipDeadline);

  // Step 3: @demo-trader ships via Zásilkovna (Packeta tracking URL generated).
  d = call('POST trade-demo-step', ash, { id, step: 'ship' });
  assert.equal(d.protection.status, 'shipped');
  assert.equal(d.protection.carrier, 'zasilkovna');
  assert.ok(d.protection.trackingUrl.includes('tracking.packeta.com'));
  assert.ok(d.protection.inspectDeadline);

  // Opening a dispute locks trade completion until withdrawn.
  d = call('POST trade-protection', ash, {
    id,
    action: 'dispute',
    reason: 'worse_condition',
    note: 'Roh karty ma bily okraj',
  });
  assert.equal(d.protection.status, 'disputed');
  assert.throws(() => call('POST trade-action', ash, { id, action: 'done' }), { message: 'trade_disputed' });

  // Withdraw dispute, then both parties confirm handover -> atomic card swap + escrow release.
  d = call('POST trade-protection', ash, { id, action: 'close_dispute' });
  assert.equal(d.protection.status, 'shipped');

  call('POST trade-action', ash, { id, action: 'done' });
  d = call('POST trade-demo-step', ash, { id, step: 'done' });
  assert.equal(d.state, 'completed');
  assert.equal(d.protection.status, 'released');
  assert.equal(quantity(ash, 'c1:N'), 1);
  assert.equal(quantity(ash, 'c6:N'), 1);
});

test('demo simulator refuses trades with real collectors', () => {
  const { id } = call('POST trade', ash, {
    partner: misty,
    give: [{ printing: 'c7:N', qty: 1 }],
    want: [{ printing: 'c3:N', qty: 1 }],
    protection: 'tracked',
  });
  const d = call('GET trade', ash, {}, { id });
  assert.equal(d.isDemoPartner, false);
  assert.equal(d.protection.mode, 'tracked');
  assert.throws(() => call('POST trade-demo-step', ash, { id, step: 'accept' }), { message: 'demo_only' });
});

test('affiliate link decoration: eBay EPN, TCGplayer partner prefix, and shop ref params', async () => {
  const { saveAffiliateConfig, decorateOutboundUrl } = await import('../server/affiliate.mjs');
  saveAffiliateConfig({
    ebayCampId: '5339099999',
    ebayCustomId: 'pk-test',
    tcgplayerPrefix: 'https://partner.tcgplayer.com/c/12345/1830156/21018',
    shopParams: { cardpeak: 'a_aid=pokelandia' },
  });
  const eb = decorateOutboundUrl('https://www.ebay.com/sch/i.html?_nkw=charizard', { platform: 'ebay' });
  assert.ok(eb.includes('campid=5339099999'));
  assert.ok(eb.includes('customid=pk-test'));

  const tcg = decorateOutboundUrl('https://www.tcgplayer.com/search/pokemon/product?q=charizard', { platform: 'tcgplayer' });
  assert.ok(tcg.startsWith('https://partner.tcgplayer.com/c/12345/1830156/21018?u='));

  const shop = decorateOutboundUrl('https://cardpeak.cz/p/charizard', { shopId: 'cardpeak' });
  assert.ok(shop.includes('a_aid=pokelandia'));
});

test('external VPS ingest API (POST ingest-offers) + sortable/filterable Market Hub', async () => {
  const { rotateIngestToken } = await import('../server/affiliate.mjs');
  const { ingestOffers } = await import('../server/v2/market-hub.mjs');
  const token = rotateIngestToken();

  // Reject missing/bad token
  assert.throws(() => ingestOffers({ headers: {} }, null, { offers: [] }), { message: 'forbidden' });

  // Push two offers resolved by set_code + number and card_id
  const res = ingestOffers(
    { headers: { authorization: 'Bearer ' + token } },
    null,
    {
      observed: new Date().toISOString(),
      seller: 'VPS Scraper EU',
      continent: 'EU',
      country: 'DE',
      offers: [
        { url: 'https://shop.example.de/p/2', set_code: 'MEW', number: '2', amount: 30, currency: 'EUR', condition: 'NM' },
        { url: 'https://shop.example.de/p/4', card_id: 'c4', amount: 1200, currency: 'CZK', condition: 'EX' },
      ],
    },
  );
  assert.equal(res.accepted, 2);
  assert.equal(res.skipped, 0);

  // Sort ascending & filter by channel=shops & condition=EX
  const asc = call('GET market-hub', ash, {}, { channel: 'shops', sort: 'price_asc' });
  assert.ok(asc.offers.length >= 3);
  assert.ok(asc.offers[0].czk <= asc.offers[1].czk);

  const exOnly = call('GET market-hub', ash, {}, { channel: 'shops', condition: 'EX' });
  assert.equal(exOnly.offers.length, 1);
  assert.equal(exOnly.offers[0].card_id, 'c4');
  assert.ok(exOnly.offers[0].buyUrl.startsWith('https://shop.example.de/p/4'));
});

test('NEAR Testnet RPC helpers: account lookup, yocto formatting, and on-chain tx verification', async () => {
  const { yoctoToNear, lookupNearAccount, verifyNearTx } = await import('../server/near-testnet.mjs');
  assert.equal(yoctoToNear('12345600000000000000000000'), '12.3456');

  const mockFetch = async (_url, init) => {
    const req = JSON.parse(init.body);
    if (req.method === 'query') {
      return { ok: true, json: async () => ({ result: { amount: '5500000000000000000000000', block_height: 190000000 } }) };
    }
    if (req.method === 'tx') {
      return {
        ok: true,
        json: async () => ({
          result: {
            status: { SuccessValue: '' },
            transaction: { signer_id: 'alice.testnet', receiver_id: 'escrow.pokelandia.testnet' },
          },
        }),
      };
    }
    throw new Error('unexpected');
  };

  const acc = await lookupNearAccount('alice.testnet', mockFetch);
  assert.equal(acc.exists, true);
  assert.equal(acc.nearBalance, '5.5000');
  assert.ok(acc.explorerUrl.includes('testnet.nearblocks.io'));

  const tx = await verifyNearTx('8sQ9v3K2mN7pR4tW6xY1zB5cD8fG2hJ4kL6mN8pQ2rS4', 'alice.testnet', mockFetch);
  assert.equal(tx.verified, true);
  assert.equal(tx.receiverId, 'escrow.pokelandia.testnet');
  assert.ok(tx.explorerUrl.includes('testnet.nearblocks.io/txns/'));

  await assert.rejects(() => lookupNearAccount('bad account!!', mockFetch), { message: 'invalid_near_account' });
});

test('a collector offer without price, condition or place stays unknown in the market (M05)', () => {
  const hub = call('GET market-hub', ash, {}, {});
  const p2p = hub.offers.filter((o) => o.channel === 'p2p');
  assert.ok(p2p.length);
  for (const o of p2p) {
    assert.equal(o.condition, null);
    assert.equal(o.czk, null);
    assert.equal(o.amount, null);
    assert.equal(o.dealPct, null);
  }
  // An explicit NM filter does not count unknown condition as NM.
  const nm = call('GET market-hub', ash, {}, { condition: 'NM' });
  assert.equal(nm.offers.filter((o) => o.channel === 'p2p').length, 0);
});

test('M07 and M10 page after filtering and reject delayed, undated and unknown-currency feed rows', async () => {
  const { rotateIngestToken } = await import('../server/affiliate.mjs');
  const { ingestOffers } = await import('../server/v2/market-hub.mjs');
  const req = { headers: { authorization: 'Bearer ' + rotateIngestToken() } };
  const time = new Date(Date.now() - 60000).toISOString();
  const offer = (i) => ({ url: 'https://batch.example/' + i, card_id: 'c4', amount: 20,
    currency: 'EUR', seller: 'Batch', condition: i === 200 ? 'PL' : 'NM', observed: time });
  assert.equal(ingestOffers(req, null, { offers: Array.from({length:201}, (_, i) => offer(i)) }).accepted, 201);
  const filtered = call('GET market-hub', ash, {}, { channel: 'shops', condition: 'PL' });
  assert.ok(filtered.offers.some((o) => o.source === offer(200).url));
  const page = (p) => call('GET market-hub', ash, {}, { channel: 'shops', page:p, sort:'price_asc' }).offers.map((o) => o.source);
  const first = page(1), next = page(2);
  assert.equal(first.length, 60);
  assert.equal(new Set([...first,...next]).size, first.length + next.length);
  assert.deepEqual(next, page(2));
  for (const extra of [{ observed:'2000-01-01T00:00:00Z' }, { currency:'???' }])
    assert.equal(ingestOffers(req,null,{offers:[{...offer(200),amount:1,...extra}]}).skipped,1);
  assert.equal(one('SELECT amount FROM seller_offers WHERE source=?',offer(200).url).amount,20);
  // A producer without times still works: the row counts as observed on receipt.
  const { observed: _drop, ...undated } = offer(201);
  assert.equal(ingestOffers(req,null,{offers:[undated]}).accepted,1);
  // The shop's page moved to another condition: the newer row replaces it instead of retiring it for good.
  assert.equal(ingestOffers(req,null,{offers:[{...offer(201),condition:'LP',observed:new Date().toISOString()}]}).accepted,1);
  assert.deepEqual({ ...one('SELECT condition,available FROM seller_offers WHERE source=?',offer(201).url) }, { condition:'LP', available:1 });
  assert.equal(ingestOffers(req,null,{offers:[{...offer(200),observed:new Date().toISOString(),available:false}]}).accepted,1);
  assert.equal(one('SELECT available FROM seller_offers WHERE source=?',offer(200).url).available,0);
});
