// Continental retail shop registry & official XML/JSON feed aggregator (EU / NA / ASIA).
// Organises shops by continent first, keeping ISO country codes as metadata for future sub-filtering.
// Zero npm dependencies: supports Heureka/Shoptet XML, Google Shopping XML, and Shopify JSON feeds.
import { env } from './env.mjs';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isIP } from 'node:net';
import { db, one, all, run, str, fail, root, transaction } from './db.mjs';
import { toCurrency, ebayEnabled } from './ebay.mjs';
import { printedCounts } from './set-printed-counts.mjs';

export const CONTINENTS = [
  { id: 'EU', labelCs: 'Evropa', labelEn: 'Europe' },
  { id: 'NA', labelCs: 'Amerika', labelEn: 'Americas' },
  { id: 'ASIA', labelCs: 'Asie', labelEn: 'Asia' },
];
const CONTINENT_SET = new Set(CONTINENTS.map((c) => c.id));
const FEED_KINDS = new Set(['links', 'cardmarket-guide', 'cardpeak-ld', 'tcgcsv', 'ebay-api', 'shoptet-xml', 'google-xml', 'shopify-json']);

let seedMeta = null;

function loadSeedFile() {
  if (seedMeta) return seedMeta;
  const p = join(env('DATA') || root + 'data', 'retail-shops.json');
  seedMeta = existsSync(p) ? JSON.parse(readFileSync(p, 'utf8')) : [];
  return seedMeta;
}

/** Idempotently ensures the curated continental shop directory exists in `retail_shops`. */
export function ensureShopsSeeded() {
  const list = loadSeedFile();
  if (!list.length) return 0;
  let n = 0;
  transaction(() => {
    for (const s of list) {
      if (!s.id || !CONTINENT_SET.has(s.continent)) continue;
      run(
        `INSERT INTO retail_shops(id, name, continent, country, currency, feed_url, feed_kind, site_url, search_url, enabled)
         VALUES(?,?,?,?,?,?,?,?,?,1)
         ON CONFLICT(id) DO UPDATE SET
           name=excluded.name,
           continent=excluded.continent,
           country=excluded.country,
           currency=excluded.currency,
           site_url=excluded.site_url,
           search_url=excluded.search_url,
           feed_kind=CASE WHEN retail_shops.feed_url IS NULL THEN excluded.feed_kind ELSE retail_shops.feed_kind END`,
        s.id,
        s.name,
        s.continent,
        s.country,
        s.currency,
        s.feed_url || null,
        s.feed_kind || 'links',
        s.site_url,
        s.search_url,
      );
      n++;
    }
  });
  return n;
}

/** Builds a clean deep-search URL for a card at a given regional shop. */
export function buildShopSearchUrl(template, card) {
  if (!template) return '';
  if (!card) return template.replace(/\{[a-z]+\}/g, '');
  const num = String(card.number || '').split('/')[0].trim();
  const fullQ = [card.name, num, card.code].filter(Boolean).join(' ').trim();
  return template
    .replaceAll('{q}', encodeURIComponent(fullQ))
    .replaceAll('{name}', encodeURIComponent(card.name || ''))
    .replaceAll('{number}', encodeURIComponent(num))
    .replaceAll('{code}', encodeURIComponent(card.code || ''));
}

function feedStatus(shop) {
  if (shop.feed_kind === 'cardmarket-guide') return 'synced_guide';
  if (shop.feed_kind === 'tcgcsv') return 'synced_market';
  if (shop.feed_kind === 'cardpeak-ld') return 'synced_offers';
  if (shop.feed_kind === 'ebay-api') return ebayEnabled() ? 'api_live' : 'search';
  if (shop.feed_url && shop.last_count > 0) return 'synced_feed';
  if (shop.feed_url) return 'feed_configured';
  return 'search';
}

/**
 * Returns continental directory + live offers (for a specific card or globally),
 * grouped primarily by continent (`EU` / `NA` / `ASIA`) with `country` metadata ready for sub-filtering.
 */
export function shopDirectory({ cardId = '', continent = '', country = '', currency = 'CZK' } = {}) {
  ensureShopsSeeded();
  const cur = ['CZK', 'EUR', 'USD'].includes(String(currency).toUpperCase()) ? String(currency).toUpperCase() : 'CZK';
  const cont = String(continent || '').toUpperCase();
  const cntry = String(country || '').toUpperCase();
  const notes = new Map(loadSeedFile().map((s) => [s.id, { cs: s.note_cs || '', en: s.note_en || '' }]));

  let card = null;
  if (cardId) {
    card = one(
      'SELECT c.id, c.name, c.number, s.code, s.name set_name FROM cards c JOIN sets s ON s.id=c.set_id WHERE c.id=?',
      str(cardId, 200),
    );
    if (!card) fail('card_not_found', 404);
  }

  const allShops = all(
    'SELECT id, name, continent, country, currency, feed_url, feed_kind, site_url, search_url, enabled, last_sync, last_count, last_error FROM retail_shops WHERE enabled=1 ORDER BY continent, id',
  );

  // Live matched offers from seller_offers (Cardpeak + any synced continental feeds) within 72h.
  let offers = [];
  if (card) {
    const rawOffers = all(
      `SELECT o.source, o.seller, o.sku, o.printing_id, o.amount, o.currency, o.condition, o.observed,
              COALESCE(m.shop_id, rs.id, '') shop_id,
              COALESCE(m.continent, rs.continent, 'EU') continent,
              COALESCE(m.country, rs.country, 'CZ') country,
              p.variant, p.edition
       FROM seller_offers o
       JOIN printings p ON p.id=o.printing_id
       LEFT JOIN seller_offer_meta m ON m.source=o.source
       LEFT JOIN retail_shops rs ON rs.name=o.seller
       WHERE p.card_id=? AND o.available=1 AND julianday(o.observed)>=julianday('now','-72 hours')
       ORDER BY o.amount ASC`,
      card.id,
    );
    offers = rawOffers
      .filter((o) => (!cont || o.continent === cont) && (!cntry || o.country === cntry))
      .map((o) => {
        const converted = toCurrency(o.amount, o.currency, cur);
        return {
          source: o.source,
          seller: o.seller,
          shop_id: o.shop_id || null,
          continent: o.continent,
          country: o.country,
          printing_id: o.printing_id,
          variant: [o.variant, o.edition].filter(Boolean).join(' · '),
          condition: o.condition,
          amount: o.amount,
          currency: o.currency,
          converted: converted != null ? Math.round(converted * 100) / 100 : null,
          converted_currency: cur,
          observed: o.observed,
        };
      })
      .sort((a, b) => (a.converted ?? 1e12) - (b.converted ?? 1e12));
  }

  // Global active offer counts per continent (for Radar / directory overview).
  const offerCountByCont = new Map(
    all(
      `SELECT COALESCE(m.continent, rs.continent, 'EU') continent, count(*) n
       FROM seller_offers o
       LEFT JOIN seller_offer_meta m ON m.source=o.source
       LEFT JOIN retail_shops rs ON rs.name=o.seller
       WHERE o.available=1 AND julianday(o.observed)>=julianday('now','-72 hours')
       GROUP BY COALESCE(m.continent, rs.continent, 'EU')`,
    ).map((r) => [r.continent, r.n]),
  );

  const continents = CONTINENTS.map((c) => {
    const list = allShops.filter((s) => s.continent === c.id);
    const countries = [...new Set(list.map((s) => s.country))].sort();
    const cardOffers = card ? offers.filter((o) => o.continent === c.id).length : offerCountByCont.get(c.id) || 0;
    return {
      id: c.id,
      labelCs: c.labelCs,
      labelEn: c.labelEn,
      shopCount: list.length,
      offerCount: cardOffers,
      countries,
    };
  });

  const shops = allShops
    .filter((s) => (!cont || s.continent === cont) && (!cntry || s.country === cntry))
    .map((s) => {
      const note = notes.get(s.id) || { cs: '', en: '' };
      return {
        id: s.id,
        name: s.name,
        continent: s.continent,
        country: s.country,
        currency: s.currency,
        site_url: s.site_url,
        url: card ? buildShopSearchUrl(s.search_url, card) : s.site_url,
        status: feedStatus(s),
        feed_kind: s.feed_kind,
        has_feed: !!s.feed_url,
        last_sync: s.last_sync,
        last_count: s.last_count,
        note_cs: note.cs,
        note_en: note.en,
      };
    });

  return {
    currency: cur,
    card: card ? { id: card.id, name: card.name, number: card.number, code: card.code } : null,
    continents,
    offers,
    shops,
  };
}

/* ---------- Official XML / JSON Feed Parsing & Safe Sync ---------- */
export function isSafeFeedUrl(raw) {
  try {
    const u = new URL(String(raw || '').trim());
    if (u.protocol !== 'https:' || u.username || u.password) return false;
    const h = u.hostname.toLowerCase();
    if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal')) return false;
    const ipType = isIP(h.replace(/^\[|\]$/g, ''));
    if (ipType === 4) {
      const parts = h.split('.').map(Number);
      if (
        parts[0] === 10 ||
        parts[0] === 127 ||
        parts[0] === 0 ||
        (parts[0] === 169 && parts[1] === 254) ||
        (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
        (parts[0] === 192 && parts[1] === 168)
      )
        return false;
    }
    if (ipType === 6) return false;
    return true;
  } catch {
    return false;
  }
}

const decodeXml = (s) =>
  String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .trim();

const tagVal = (block, tag) => {
  const m = block.match(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'));
  return m ? decodeXml(m[1]) : '';
};

const parsePrice = (raw, fallbackCur = 'EUR') => {
  const txt = String(raw || '').trim();
  const numM = txt.replace(/\s+/g, '').replace(',', '.').match(/(\d+(?:\.\d{1,2})?)/);
  const amount = numM ? Number(numM[1]) : NaN;
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const curM = txt.match(/\b(CZK|EUR|USD|GBP|CAD|JPY|SGD|PLN)\b/i);
  return { amount, currency: (curM ? curM[1] : fallbackCur).toUpperCase() };
};

/** Parses Heureka/Shoptet XML, Google Shopping XML, or Shopify JSON feeds into normalized items. */
export function parseFeedItems(rawText, feedKind, shop) {
  const items = [];
  const defaultCur = shop?.currency || 'EUR';

  if (feedKind === 'shopify-json') {
    const doc = JSON.parse(rawText);
    const list = Array.isArray(doc?.products) ? doc.products : Array.isArray(doc) ? doc : [];
    const origin = shop?.site_url ? new URL(shop.site_url).origin : '';
    for (const p of list) {
      const baseTitle = String(p.title || '').trim();
      if (!baseTitle) continue;
      for (const v of p.variants || []) {
        const price = parsePrice(v.price, defaultCur);
        if (!price) continue;
        const url = v.url || (origin && p.handle ? `${origin}/products/${p.handle}?variant=${v.id || ''}` : '');
        if (!url) continue;
        items.push({
          sku: String(v.sku || v.id || p.id || ''),
          title: [baseTitle, v.title && v.title !== 'Default Title' ? v.title : ''].filter(Boolean).join(' '),
          url,
          amount: price.amount,
          currency: price.currency,
          available: v.available !== false,
          condition: /\b(NM|Near Mint)\b/i.test(v.title || '') ? 'NM' : /\b(LP|Lightly Played)\b/i.test(v.title || '') ? 'LP' : 'NM',
        });
      }
    }
    return items;
  }

  if (feedKind === 'shoptet-xml') {
    for (const m of rawText.matchAll(/<SHOPITEM\b[^>]*>([\s\S]*?)<\/SHOPITEM>/gi)) {
      const b = m[1];
      const title = tagVal(b, 'PRODUCTNAME') || tagVal(b, 'PRODUCT');
      const url = tagVal(b, 'URL');
      const price = parsePrice(tagVal(b, 'PRICE_VAT') || tagVal(b, 'PRICE'), defaultCur);
      if (!title || !url || !price) continue;
      const deliv = tagVal(b, 'DELIVERY_DATE');
      const available = deliv === '' || deliv === '0' || /^in\s*stock$/i.test(deliv);
      items.push({
        sku: tagVal(b, 'ITEM_ID') || tagVal(b, 'PRODUCTNO') || url.slice(-32),
        title,
        url,
        amount: price.amount,
        currency: price.currency,
        available,
        condition: 'NM',
      });
    }
    return items;
  }

  if (feedKind === 'google-xml') {
    for (const m of rawText.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
      const b = m[1];
      const title = tagVal(b, 'title') || tagVal(b, 'g:title');
      const url = tagVal(b, 'link') || tagVal(b, 'g:link');
      const price = parsePrice(tagVal(b, 'g:price') || tagVal(b, 'price'), defaultCur);
      if (!title || !url || !price) continue;
      const avail = tagVal(b, 'g:availability');
      items.push({
        sku: tagVal(b, 'g:id') || tagVal(b, 'guid') || url.slice(-32),
        title,
        url,
        amount: price.amount,
        currency: price.currency,
        available: !avail || /in[\s_]?stock/i.test(avail),
        condition: 'NM',
      });
    }
    return items;
  }

  return items;
}

const fold = (s) =>
  String(s || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');

const stripZero = (n) => String(n || '').toLowerCase().replace(/^(\D*)0+(?=\d)/, '$1');

/**
 * Strictly matches a retail feed item to a unique catalog printing_id.
 * Requires collector number with denominator (e.g. "198/198") + card name + set code/name match.
 */
export function matchFeedItem(item, index) {
  const title = String(item?.title || '');
  if (!title) return null;
  if (/\b(booster|box|etb|tin|sleeve|binder|deck|bundle|pack|case|blister|psa|cgc|bgs|graded|japanese|jpn|korean|german|french)\b/i.test(title)) {
    return null;
  }
  const numM = title.match(/\b([A-Za-z]{0,4}\d{1,3})\s*\/\s*([A-Za-z]{0,4}\d{2,3})\b/);
  if (!numM) return null;
  const key = stripZero(numM[1]) + '/' + stripZero(numM[2]);
  const cands = index.byNumDen.get(key);
  if (!cands?.length) return null;

  const foldedTitle = fold(title);
  const hits = cands.filter((c) => {
    const nameMatch = foldedTitle.includes(c.nameFold);
    if (!nameMatch) return false;
    const setMatch =
      (c.codeFold && new RegExp(`\\b${c.code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(title)) ||
      (c.setNameFold && foldedTitle.includes(c.setNameFold));
    return setMatch;
  });
  if (hits.length !== 1) return null;

  const card = hits[0];
  const wantRev = /\breverse\b/i.test(title);
  const wantHolo = !wantRev && /\bholo\b/i.test(title);
  const prints = card.printings;
  if (!prints.length) return null;
  if (wantRev) {
    const p = prints.find((x) => x.variant === 'Reverse');
    return p ? p.id : null;
  }
  if (wantHolo) {
    const p = prints.find((x) => x.variant === 'Holo');
    return p ? p.id : prints[0].id;
  }
  return prints.find((x) => x.variant === 'Normal')?.id || prints[0].id;
}

function buildMatchIndex() {
  const sets = new Map(all('SELECT id, code, name FROM sets').map((s) => [s.id, s]));
  const printByCard = new Map();
  for (const p of all("SELECT id, card_id, variant, edition FROM printings WHERE lang='en' ORDER BY variant, edition")) {
    let arr = printByCard.get(p.card_id);
    if (!arr) {
      arr = [];
      printByCard.set(p.card_id, arr);
    }
    arr.push(p);
  }
  const byNumDen = new Map();
  for (const c of all('SELECT id, set_id, name, number FROM cards')) {
    const s = sets.get(c.set_id);
    if (!s) continue;
    const [n, d] = String(c.number || '').split('/');
    const den = d || (printedCounts[s.id] ? String(printedCounts[s.id]) : '');
    if (!n || !den) continue;
    const key = stripZero(n) + '/' + stripZero(den);
    let arr = byNumDen.get(key);
    if (!arr) {
      arr = [];
      byNumDen.set(key, arr);
    }
    arr.push({
      id: c.id,
      nameFold: fold(c.name),
      code: s.code || '',
      codeFold: fold(s.code),
      setNameFold: fold(s.name),
      printings: printByCard.get(c.id) || [],
    });
  }
  return { byNumDen };
}

/** Saves matched regional shop offers into `seller_offers` + `seller_offer_meta`. */
export function applyRegionalOffers(shop, matchedRows, observed = new Date().toISOString()) {
  const upsert = db.prepare(
    `INSERT INTO seller_offers(source, seller, sku, printing_id, amount, currency, condition, observed, available)
     VALUES(?,?,?,?,?,?,?,?,?)
     ON CONFLICT(source) DO UPDATE SET
       amount=excluded.amount, currency=excluded.currency, condition=excluded.condition,
       observed=excluded.observed, available=excluded.available
     WHERE excluded.observed >= seller_offers.observed`,
  );
  const upsertMeta = db.prepare(
    `INSERT INTO seller_offer_meta(source, shop_id, continent, country)
     VALUES(?,?,?,?)
     ON CONFLICT(source) DO UPDATE SET
       shop_id=excluded.shop_id, continent=excluded.continent, country=excluded.country`,
  );
  let saved = 0;
  transaction(() => {
    for (const r of matchedRows) {
      if (!isSafeFeedUrl(r.url) || !r.printing_id || !(r.amount > 0)) continue;
      const changes = upsert.run(
        r.url,
        shop.name,
        r.sku || r.url.slice(-24),
        r.printing_id,
        r.amount,
        r.currency || shop.currency,
        r.condition || 'NM',
        observed,
        r.available ? 1 : 0,
      ).changes;
      if (changes) {
        upsertMeta.run(r.url, shop.id, shop.continent, shop.country);
        saved += changes;
      }
    }
  });
  return saved;
}

/** Updates a shop's feed URL/kind/enabled flag (admin action). */
export function configureShopFeed({ id, feed_url, feed_kind, enabled }) {
  ensureShopsSeeded();
  const shop = one('SELECT * FROM retail_shops WHERE id=?', str(id || '', 80));
  if (!shop) fail('shop_not_found', 404);
  const url = feed_url == null || String(feed_url).trim() === '' ? null : String(feed_url).trim();
  if (url && !isSafeFeedUrl(url)) fail('invalid_feed_url');
  const kind = feed_kind && FEED_KINDS.has(feed_kind) ? feed_kind : shop.feed_kind;
  const en = enabled == null ? shop.enabled : enabled ? 1 : 0;
  run('UPDATE retail_shops SET feed_url=?, feed_kind=?, enabled=? WHERE id=?', url, kind, en, shop.id);
  return one('SELECT * FROM retail_shops WHERE id=?', shop.id);
}

/** Fetches and syncs one shop's configured XML/JSON product feed into `seller_offers`. */
export async function syncShopFeed(shopId, { fetchImpl = fetch } = {}) {
  ensureShopsSeeded();
  const shop = one('SELECT * FROM retail_shops WHERE id=?', str(shopId || '', 80));
  if (!shop) fail('shop_not_found', 404);
  if (!shop.feed_url || !isSafeFeedUrl(shop.feed_url)) fail('feed_not_configured');
  const now = new Date().toISOString();
  try {
    const res = await fetchImpl(shop.feed_url, {
      redirect: 'error',
      headers: { Accept: 'application/xml, application/json, text/xml, */*', 'User-Agent': 'Rarityfolio/1.0 (Pokémon TCG shop sync)' },
      signal: AbortSignal.timeout(20_000),
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const text = await res.text();
    const parsed = parseFeedItems(text, shop.feed_kind, shop);
    const index = buildMatchIndex();
    const matched = [];
    for (const item of parsed) {
      const printing_id = matchFeedItem(item, index);
      if (printing_id) matched.push({ ...item, printing_id });
    }
    const saved = applyRegionalOffers(shop, matched, now);
    run('UPDATE retail_shops SET last_sync=?, last_count=?, last_error=NULL WHERE id=?', now, matched.length, shop.id);
    return { id: shop.id, parsed: parsed.length, matched: matched.length, saved, observed: now };
  } catch (err) {
    run('UPDATE retail_shops SET last_sync=?, last_error=? WHERE id=?', now, String(err?.message || err).slice(0, 200), shop.id);
    throw err;
  }
}

export async function syncAllConfiguredShops({ fetchImpl = fetch } = {}) {
  ensureShopsSeeded();
  const shops = all("SELECT id FROM retail_shops WHERE enabled=1 AND feed_url IS NOT NULL AND feed_url <> ''");
  const results = [];
  for (const s of shops) {
    try {
      results.push(await syncShopFeed(s.id, { fetchImpl }));
    } catch (err) {
      results.push({ id: s.id, error: err?.message || 'sync_failed' });
    }
  }
  return { count: results.length, results };
}
