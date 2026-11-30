import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'rarityfolio-ebay-shops-'));
process.env.RARITYFOLIO_DB = join(dir, 'test.sqlite');
delete process.env.EBAY_CLIENT_ID;
delete process.env.EBAY_CLIENT_SECRET;

const { run, one } = await import('../server/db.mjs');
const {
  ebayEnabled,
  ebayStatus,
  saveEbayCreds,
  ebayTransport,
  ebayResetCache,
  filterGradedItems,
  trimmedStats,
  fetchGradedMarket,
  cachedGradedMarket,
  cachedGradedBatch,
  searchEbayListings,
} = await import('../server/ebay.mjs');
const {
  ensureShopsSeeded,
  shopDirectory,
  isSafeFeedUrl,
  parseFeedItems,
  configureShopFeed,
  syncShopFeed,
} = await import('../server/shops.mjs');

// Seed minimal catalog card for tests.
run("INSERT INTO variants(id) VALUES('Normal') ON CONFLICT DO NOTHING");
run("INSERT INTO variants(id) VALUES('Reverse') ON CONFLICT DO NOTHING");
run(
  "INSERT INTO sets(id,code,name,series,released,source) VALUES('sv03.5','MEW','151','Scarlet & Violet','2023-09-22','test')",
);
run(
  "INSERT INTO cards(id,set_id,number,name,rarity,type,source) VALUES('sv03.5-199','sv03.5','199','Charizard ex','Special Illustration Rare','Fire','test')",
);
run(
  "INSERT INTO printings(id,card_id,variant,edition,lang,source) VALUES('sv03.5-199:Normal','sv03.5-199','Normal','','en','test')",
);
run(
  "INSERT INTO printings(id,card_id,variant,edition,lang,source) VALUES('sv03.5-199:Reverse','sv03.5-199','Reverse','','en','test')",
);

const CARD = { id: 'sv03.5-199', name: 'Charizard ex', number: '199/165', code: 'MEW', set_name: '151', lang: 'en' };

test('eBay filterGradedItems rejects fakes, wrong grades, JP listings and wrong numbers', () => {
  const raw = [
    { itemId: '1', title: 'Charizard ex 199/165 Scarlet & Violet 151 PSA 10 Gem Mint', price: { value: '540.00', currency: 'USD' }, itemWebUrl: 'https://www.ebay.com/itm/1' },
    { itemId: '2', title: 'Pokemon 151 Charizard ex #199 PSA 10', price: { value: '560.00', currency: 'USD' }, itemWebUrl: 'https://www.ebay.com/itm/2' },
    { itemId: '3', title: 'Charizard ex 199/165 PSA 10 PROXY Custom Replica', price: { value: '19.99', currency: 'USD' }, itemWebUrl: 'https://www.ebay.com/itm/3' },
    { itemId: '4', title: 'Charizard ex 199/165 Japanese PSA 10', price: { value: '290.00', currency: 'USD' }, itemWebUrl: 'https://www.ebay.com/itm/4' },
    { itemId: '5', title: 'Charizard ex 199/165 PSA 9 Mint (Not PSA 10)', price: { value: '210.00', currency: 'USD' }, itemWebUrl: 'https://www.ebay.com/itm/5' },
    { itemId: '6', title: 'Charizard ex 006/165 PSA 10', price: { value: '85.00', currency: 'USD' }, itemWebUrl: 'https://www.ebay.com/itm/6' },
    { itemId: '7', title: 'Charizard ex 199/165 Acrylic Display Case Only PSA 10', price: { value: '25.00', currency: 'USD' }, itemWebUrl: 'https://www.ebay.com/itm/7' },
  ];
  const kept = filterGradedItems(raw, CARD, 'PSA', '10');
  assert.equal(kept.length, 2);
  assert.deepEqual(kept.map((x) => x.itemId), ['1', '2']);
});

test('eBay trimmedStats trims extreme outliers and calculates median/p25/p75', () => {
  const items = [50, 480, 500, 520, 540, 560, 580, 3500].map((usd, i) => ({
    title: 'Item ' + i,
    amount: usd,
    currency: 'USD',
    usd,
    url: 'https://www.ebay.com/itm/' + i,
  }));
  const st = trimmedStats(items);
  assert.ok(st);
  assert.equal(st.samples, 6);
  assert.equal(st.medianUsd, 530);
  assert.ok(st.lowUsd >= 490 && st.highUsd <= 570);
  assert.equal(st.items.length, 4);
});

test('eBay fetchGradedMarket handles disabled credentials gracefully, then fetches, caches and batch-reads with mocked OAuth + Browse API', async () => {
  assert.equal(ebayEnabled(), false);
  const disabled = await fetchGradedMarket(CARD, { currency: 'USD' });
  assert.equal(disabled.enabled, false);
  assert.deepEqual(disabled.grades, {});

  // Admin saves credentials into meta (validation rejects short/whitespace keys).
  assert.throws(() => saveEbayCreds({ clientId: 'short', clientSecret: 'bad' }), /invalid_ebay_creds/);
  saveEbayCreds({ clientId: 'RarityfolioTestClientId1234', clientSecret: 'RarityfolioTestSecret9876', env: 'production' });
  assert.equal(ebayEnabled(), true);
  const stAdmin = ebayStatus(1, true);
  assert.equal(stAdmin.enabled, true);
  assert.equal(stAdmin.creds.set, true);
  assert.equal(stAdmin.creds.hint, '…1234');
  assert.equal(ebayStatus(1, false).creds, undefined);

  let oauthCalls = 0;
  let browseCalls = 0;
  const origFetch = ebayTransport.fetch;
  ebayTransport.fetch = async (url) => {
    if (String(url).includes('/identity/v1/oauth2/token')) {
      oauthCalls++;
      return {
        ok: true,
        status: 200,
        json: async () => ({ access_token: 'mock-ebay-token-xyz', expires_in: 7200 }),
      };
    }
    browseCalls++;
    const q = new URL(url).searchParams.get('q') || '';
    const is10 = q.includes('PSA 10');
    const is9 = q.includes('PSA 9');
    const price = is10 ? 550 : is9 ? 220 : 160;
    const gradeTag = is10 ? 'PSA 10' : is9 ? 'PSA 9' : 'PSA 8';
    return {
      ok: true,
      status: 200,
      json: async () => ({
        itemSummaries: [
          { itemId: 'a', title: `Charizard ex 199/165 MEW ${gradeTag}`, price: { value: String(price - 20), currency: 'USD' }, itemWebUrl: 'https://www.ebay.com/itm/a' },
          { itemId: 'b', title: `Charizard ex 199/165 MEW ${gradeTag}`, price: { value: String(price), currency: 'USD' }, itemWebUrl: 'https://www.ebay.com/itm/b' },
          { itemId: 'c', title: `Charizard ex 199/165 MEW ${gradeTag}`, price: { value: String(price + 20), currency: 'USD' }, itemWebUrl: 'https://www.ebay.com/itm/c' },
        ],
      }),
    };
  };

  try {
    ebayResetCache();
    const live = await fetchGradedMarket(CARD, { u: 1, currency: 'USD', grades: ['10', '9', '8'] });
    assert.equal(live.enabled, true);
    assert.equal(live.cached, false);
    assert.equal(oauthCalls, 1, 'OAuth token should be fetched once and cached');
    assert.equal(browseCalls, 3, 'Should query PSA 10, 9, and 8');
    assert.equal(live.grades['10'].median, 550);
    assert.equal(live.grades['9'].median, 220);
    assert.equal(live.grades['8'].median, 160);

    // Second call hits 24h SQLite cache -> 0 network calls.
    const cached = await fetchGradedMarket(CARD, { u: 1, currency: 'USD' });
    assert.equal(cached.cached, true);
    assert.equal(browseCalls, 3);
    assert.equal(cachedGradedMarket(CARD.id, 'USD').grades['10'].median, 550);

    // Batch lookup converts cleanly to CZK.
    const batch = cachedGradedBatch([CARD.id], 'CZK', 'PSA');
    assert.ok(batch.get(CARD.id).grades['10'] > 5000);
  } finally {
    ebayTransport.fetch = origFetch;
    saveEbayCreds({ clientId: '', clientSecret: '' });
  }
});

test('live eBay listings for Market: official API only, site of the country, 6h cache, safe links', async () => {
  assert.deepEqual(await searchEbayListings({ q: 'Charizard pokemon' }), { enabled: false, cached: false, items: [] });
  saveEbayCreds({ clientId: 'RarityfolioTestClientId1234', clientSecret: 'RarityfolioTestSecret9876', env: 'production' });
  const origFetch = ebayTransport.fetch;
  const seen = [];
  ebayTransport.fetch = async (url, init) => {
    if (String(url).includes('/identity/')) return { ok: true, status: 200, json: async () => ({ access_token: 't', expires_in: 7200 }) };
    seen.push({ url: String(url), market: init.headers['X-EBAY-C-MARKETPLACE-ID'] });
    return {
      ok: true,
      status: 200,
      json: async () => ({
        itemSummaries: [
          { title: 'Glurak ex 199/165 Deutsch', price: { value: '89.90', currency: 'EUR' }, buyingOptions: ['FIXED_PRICE'], itemLocation: { country: 'DE' }, itemWebUrl: 'https://www.ebay.de/itm/1', image: { imageUrl: 'https://i.ebayimg.com/1.jpg' } },
          { title: 'Charizard proxy card', price: { value: '2', currency: 'EUR' }, itemWebUrl: 'https://www.ebay.de/itm/2' },
          { title: 'Charizard', price: { value: '5', currency: 'EUR' }, itemWebUrl: 'javascript:alert(1)' },
        ],
      }),
    };
  };
  try {
    ebayResetCache();
    const r = await searchEbayListings({ u: 1, marketplace: 'EBAY_DE', category: true, q: 'Charizard pokemon' });
    assert.equal(r.enabled, true);
    assert.equal(seen[0].market, 'EBAY_DE');
    assert.match(seen[0].url, /category_ids=183454/);
    assert.deepEqual(r.items.map((x) => [x.title, x.amount, x.currency, x.country]), [['Glurak ex 199/165 Deutsch', 89.9, 'EUR', 'DE']]);
    const again = await searchEbayListings({ u: 1, marketplace: 'EBAY_DE', category: true, q: 'charizard POKEMON' });
    assert.equal(again.cached, true);
    assert.equal(seen.length, 1, 'the same search is not asked again');
  } finally {
    ebayTransport.fetch = origFetch;
    saveEbayCreds({ clientId: '', clientSecret: '' });
  }
});

test('Continental shops registry groups EU / NA / ASIA with country metadata and builds card deep-links', () => {
  const seeded = ensureShopsSeeded();
  assert.ok(seeded >= 15);

  const dir = shopDirectory({ cardId: CARD.id, currency: 'CZK' });
  assert.deepEqual(
    dir.continents.map((c) => c.id),
    ['EU', 'NA', 'ASIA'],
  );
  assert.ok(dir.continents.every((c) => c.shopCount >= 4 && c.countries.length >= 2));

  const euOnly = shopDirectory({ cardId: CARD.id, continent: 'EU' });
  assert.ok(euOnly.shops.length >= 6);
  assert.ok(euOnly.shops.every((s) => s.continent === 'EU'));
  assert.ok(euOnly.shops.some((s) => s.id === 'cardmarket-eu' && s.url.includes('Charizard')));

  const asiaOnly = shopDirectory({ cardId: CARD.id, continent: 'ASIA' });
  assert.ok(asiaOnly.shops.length >= 4);
  assert.ok(asiaOnly.shops.every((s) => s.continent === 'ASIA'));
  assert.ok(asiaOnly.shops.some((s) => s.country === 'JP'));
});

test('isSafeFeedUrl blocks local/private SSRF targets and non-HTTPS URLs', () => {
  assert.equal(isSafeFeedUrl('https://www.vesely-drak.cz/heureka.xml'), true);
  assert.equal(isSafeFeedUrl('http://www.vesely-drak.cz/heureka.xml'), false);
  assert.equal(isSafeFeedUrl('https://127.0.0.1/feed.xml'), false);
  assert.equal(isSafeFeedUrl('https://10.0.0.5/feed.xml'), false);
  assert.equal(isSafeFeedUrl('https://192.168.1.1/feed.xml'), false);
  assert.equal(isSafeFeedUrl('https://169.254.169.254/latest/meta-data'), false);
  assert.equal(isSafeFeedUrl('https://localhost/feed.xml'), false);
});

test('parseFeedItems & syncShopFeed ingest Shoptet XML, Google XML and Shopify JSON feeds into continental seller_offers', async () => {
  const shoptetXml = `<?xml version="1.0" encoding="utf-8"?>
    <SHOP>
      <SHOPITEM>
        <ITEM_ID>VD-199</ITEM_ID>
        <PRODUCTNAME>Pokémon Charizard ex 199/165 MEW 151</PRODUCTNAME>
        <URL>https://www.vesely-drak.cz/produkty/charizard-ex-199-165/</URL>
        <PRICE_VAT>4890</PRICE_VAT>
        <DELIVERY_DATE>0</DELIVERY_DATE>
      </SHOPITEM>
      <SHOPITEM>
        <ITEM_ID>VD-BOX</ITEM_ID>
        <PRODUCTNAME>Pokémon 151 Booster Box</PRODUCTNAME>
        <URL>https://www.vesely-drak.cz/produkty/151-booster-box/</URL>
        <PRICE_VAT>2990</PRICE_VAT>
        <DELIVERY_DATE>0</DELIVERY_DATE>
      </SHOPITEM>
    </SHOP>`;
  const googleXml = `<rss><channel><item><g:id>GI-1</g:id><title>Charizard ex 199/165 MEW</title><link>https://games-island.eu/p/1</link><g:price>195.00 EUR</g:price><g:availability>in_stock</g:availability></item></channel></rss>`;
  const shopifyJson = JSON.stringify({
    products: [
      {
        id: 77,
        title: 'Charizard ex 199/165 MEW',
        handle: 'charizard-ex-199-165-mew',
        variants: [{ id: 101, sku: '401-199', title: 'Near Mint', price: '269.95', available: true }],
      },
    ],
  });

  assert.equal(parseFeedItems(shoptetXml, 'shoptet-xml', { currency: 'CZK' }).length, 2);
  assert.equal(parseFeedItems(googleXml, 'google-xml', { currency: 'EUR' })[0].amount, 195);
  assert.equal(
    parseFeedItems(shopifyJson, 'shopify-json', { currency: 'CAD', site_url: 'https://store.401games.ca' })[0].amount,
    269.95,
  );

  // Configure and sync Veselý drak feed using mocked fetch.
  configureShopFeed({
    id: 'vesely-drak-cz',
    feed_url: 'https://www.vesely-drak.cz/export/heureka.xml',
    feed_kind: 'shoptet-xml',
    enabled: true,
  });
  const res = await syncShopFeed('vesely-drak-cz', {
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => shoptetXml }),
  });
  assert.equal(res.parsed, 2);
  assert.equal(res.matched, 1, 'Booster box must be ignored; exact card 199/165 matched');
  assert.equal(res.saved, 1);

  const row = one(
    'SELECT o.seller, o.amount, o.currency, m.continent, m.country, m.shop_id FROM seller_offers o JOIN seller_offer_meta m ON m.source=o.source WHERE m.shop_id=?',
    'vesely-drak-cz',
  );
  assert.equal(row.seller, 'Veselý drak');
  assert.equal(row.amount, 4890);
  assert.equal(row.continent, 'EU');
  assert.equal(row.country, 'CZ');

  const cardDir = shopDirectory({ cardId: CARD.id, continent: 'EU', currency: 'CZK' });
  assert.equal(cardDir.offers.length, 1);
  assert.equal(cardDir.offers[0].seller, 'Veselý drak');
});

test.after(() => {
  rmSync(dir, { recursive: true, force: true });
});
