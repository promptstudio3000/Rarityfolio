// Official eBay Browse API integration for real graded slab prices (PSA 10 / 9 / 8) and raw comps.
// Uses OAuth2 Client Credentials (EBAY_CLIENT_ID + EBAY_CLIENT_SECRET from env or admin meta),
// daily api_quota guard, strict card/grade title filtering, outlier-trimmed median, and 24h SQLite cache.
import { one, all, run, fail, transaction } from './db.mjs';
import { fxRates } from './portfolio.mjs';

export const EBAY_LIMITS = { total: 4000, user: 30 }; // Browse API free tier: 5,000 calls/day
export const EBAY_CATEGORY_POKEMON_SINGLES = '183454'; // CCG Individual Cards
export const CACHE_HOURS = 24;
export const ebayTransport = { fetch: (url, init) => fetch(url, init) };

let tokenCache = null; // { token, expiresAt, env, keyHash }

export function ebayResetCache() {
  tokenCache = null;
}

function creds() {
  const envId = (process.env.EBAY_CLIENT_ID || '').trim();
  const envSecret = (process.env.EBAY_CLIENT_SECRET || '').trim();
  if (envId && envSecret) {
    return {
      clientId: envId,
      clientSecret: envSecret,
      source: 'env',
      env: process.env.EBAY_ENV === 'sandbox' ? 'sandbox' : 'production',
      marketplace: (process.env.EBAY_MARKETPLACE || 'EBAY_US').trim() || 'EBAY_US',
    };
  }
  const appId = (one("SELECT value FROM meta WHERE key='ebay-client-id'")?.value || '').trim();
  const appSecret = (one("SELECT value FROM meta WHERE key='ebay-client-secret'")?.value || '').trim();
  if (appId && appSecret) {
    return {
      clientId: appId,
      clientSecret: appSecret,
      source: 'app',
      env: (one("SELECT value FROM meta WHERE key='ebay-env'")?.value || 'production') === 'sandbox' ? 'sandbox' : 'production',
      marketplace: (one("SELECT value FROM meta WHERE key='ebay-marketplace'")?.value || 'EBAY_US').trim() || 'EBAY_US',
    };
  }
  return null;
}

export function ebayEnabled() {
  return !!creds();
}

export function saveEbayCreds({ clientId, clientSecret, env = 'production' }) {
  const id = String(clientId || '').trim();
  const secret = String(clientSecret || '').trim();
  if (!id && !secret) {
    run("DELETE FROM meta WHERE key IN ('ebay-client-id','ebay-client-secret','ebay-env')");
    ebayResetCache();
    return { ok: true, cleared: true };
  }
  if (id.length < 10 || id.length > 200 || secret.length < 10 || secret.length > 200 || /\s/.test(id + secret))
    fail('invalid_ebay_creds');
  const cleanEnv = env === 'sandbox' ? 'sandbox' : 'production';
  const upsert = (k, v) =>
    run('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, v);
  transaction(() => {
    upsert('ebay-client-id', id);
    upsert('ebay-client-secret', secret);
    upsert('ebay-env', cleanEnv);
  });
  ebayResetCache();
  return { ok: true, cleared: false };
}

const today = () => new Date().toISOString().slice(0, 10);

export function ebayQuota(u) {
  const day = today();
  const used = (scope) => one('SELECT used FROM api_quota WHERE day=? AND scope=?', day, scope)?.used || 0;
  const total = used('ebay');
  const mine = u ? used('ebay:' + u) : 0;
  return {
    day,
    total,
    mine,
    left: Math.max(0, Math.min(EBAY_LIMITS.total - total, u ? EBAY_LIMITS.user - mine : EBAY_LIMITS.total - total)),
  };
}

function spendQuota(u, calls = 1) {
  return transaction(() => {
    const q = ebayQuota(u);
    if (u && q.mine + calls > EBAY_LIMITS.user) fail('ebay_quota_user', 429);
    if (q.total + calls > EBAY_LIMITS.total) fail('ebay_quota_total', 429);
    const scopes = u ? ['ebay', 'ebay:' + u] : ['ebay'];
    for (const scope of scopes) {
      run(
        'INSERT INTO api_quota(day,scope,used) VALUES(?,?,?) ON CONFLICT(day,scope) DO UPDATE SET used=used+excluded.used',
        q.day,
        scope,
        calls,
      );
    }
  });
}

export function ebayStatus(u, isAdmin = false) {
  const c = creds();
  return {
    enabled: !!c,
    env: c?.env || 'production',
    marketplace: c?.marketplace || 'EBAY_US',
    limits: EBAY_LIMITS,
    quota: ebayQuota(u),
    creds: isAdmin
      ? {
          set: !!c,
          source: c?.source || null,
          hint: c ? '…' + c.clientId.slice(-4) : null,
          env: c?.env || 'production',
        }
      : undefined,
  };
}

function apiBase(env) {
  return env === 'sandbox' ? 'https://api.sandbox.ebay.com' : 'https://api.ebay.com';
}

async function getAccessToken(c) {
  const keyHash = c.clientId.slice(-8) + ':' + c.env;
  if (tokenCache && tokenCache.keyHash === keyHash && tokenCache.expiresAt > Date.now() + 60_000) {
    return tokenCache.token;
  }
  const basic = Buffer.from(`${c.clientId}:${c.clientSecret}`).toString('base64');
  const res = await ebayTransport.fetch(apiBase(c.env) + '/identity/v1/oauth2/token', {
    method: 'POST',
    headers: {
      Authorization: 'Basic ' + basic,
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: 'grant_type=client_credentials&scope=' + encodeURIComponent('https://api.ebay.com/oauth/api_scope'),
    redirect: 'error',
    signal: AbortSignal.timeout(10_000),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.access_token) {
    throw Object.assign(new Error('ebay_auth_failed'), { status: 503, detail: body?.error_description || res.status });
  }
  const ttlMs = Math.max(120, Number(body.expires_in) || 7200) * 1000;
  tokenCache = { token: body.access_token, expiresAt: Date.now() + ttlMs, env: c.env, keyHash };
  return tokenCache.token;
}

/* ---------- Currency conversion ---------- */
const FALLBACK_TO_USD = {
  USD: 1,
  EUR: 1.08,
  GBP: 1.27,
  CZK: 0.043,
  CAD: 0.72,
  AUD: 0.65,
  JPY: 0.0066,
  CHF: 1.13,
  SGD: 0.74,
};

export function toCurrency(amount, fromCur, toCur) {
  const n = Number(amount);
  if (!Number.isFinite(n) || n <= 0) return null;
  const from = String(fromCur || 'USD').toUpperCase();
  const to = String(toCur || 'CZK').toUpperCase();
  if (from === to) return n;
  const fx = fxRates()?.rates || {};
  // fx.rates stores CZK per 1 unit of currency (e.g. USD: 23.2, EUR: 25.1).
  const toCzk = (val, cur) => {
    if (cur === 'CZK') return val;
    if (fx[cur] > 0) return val * fx[cur];
    const usdPerCur = FALLBACK_TO_USD[cur];
    const czkPerUsd = fx.USD > 0 ? fx.USD : 23.5;
    return usdPerCur ? val * usdPerCur * czkPerUsd : null;
  };
  const czk = toCzk(n, from);
  if (czk == null) return null;
  if (to === 'CZK') return czk;
  if (fx[to] > 0) return czk / fx[to];
  const usdPerTo = FALLBACK_TO_USD[to];
  const czkPerUsd = fx.USD > 0 ? fx.USD : 23.5;
  return usdPerTo ? czk / (usdPerTo * czkPerUsd) : null;
}

/* ---------- Title matching & outlier filtering ---------- */
const NOISE_RE =
  /\b(proxy|fake|replica|reprint|custom|orica|fan\s*art|empty|box\s*only|case\s*only|acrylic|display|stand|sleeve|sleeves|binder|mystery|repack|hot\s*pack|lot\s+of|\d+\s*cards?\s*lot|bundle|digital|code\s*card|sticker|jumbo|oversized|poster|plush|coin|pin|tin|etb|booster\s*box|graded\s*guard|bumper)\b/i;
const JP_RE = /\b(japanese|jpn|jp|korean|kor|chinese|chs|cht|s-chinese|german|french|italian|spanish|portuguese)\b/i;

const norm = (s) =>
  String(s || '')
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Z0-9/]+/g, ' ')
    .trim();

const plainNum = (n) =>
  String(n || '')
    .split('/')[0]
    .trim()
    .replace(/^0+(?=\d)/, '')
    .toUpperCase();

/** Filters raw eBay Browse itemSummaries down to genuine matching listings for (card, grader, grade). */
export function filterGradedItems(summaries, card, grader = 'PSA', grade = '10') {
  const g = String(grader || 'PSA').toUpperCase();
  const gr = String(grade || '10').trim();
  const gradeRe = new RegExp(`\\b${g}\\s*${gr.replace('.', '\\.')}\\b`, 'i');
  const negGradeRe = new RegExp(`\\b(?:not|no|non)\\s+${g}\\s*${gr}\\b|\\b${g}\\s*${gr}\\s*\\?`, 'i');
  const otherGraderRe = new RegExp(`\\b${g}\\s*(?:10|9\\.5|9|8\\.5|8|7|6|5|4|3|2|1)\\b`, 'gi');

  const cardNum = plainNum(card.number);
  const fullNum = String(card.number || '').trim().toUpperCase();
  const nameTokens = norm(card.name)
    .split(' ')
    .filter((w) => w.length >= 2 && !['EX', 'GX', 'V', 'VMAX', 'VSTAR', 'THE', 'AND', 'OF'].includes(w));
  const coreName = nameTokens[0] || norm(card.name);

  const kept = [];
  for (const it of summaries || []) {
    const title = String(it?.title || '').trim();
    if (!title || NOISE_RE.test(title)) continue;
    // English catalogue card: filter out other-language listings that distort prices heavily.
    if ((card.lang || 'en') === 'en' && JP_RE.test(title)) continue;
    if (!gradeRe.test(title) || negGradeRe.test(title)) continue;
    // Reject titles mentioning multiple grades of the same company (e.g. "PSA 9 not PSA 10" or "PSA 8 9 10").
    const matches = [...title.matchAll(otherGraderRe)].map((m) => m[0].replace(/\s+/g, '').toUpperCase());
    const distinct = new Set(matches);
    if (distinct.size > 1) continue;

    const nt = norm(title);
    if (coreName && !nt.includes(coreName)) continue;

    // Require card collector number match (supports "198/198", "#198", "004/102", "4/102", "SVP 085").
    if (cardNum) {
      const padded = /^\d+$/.test(cardNum) ? cardNum.padStart(3, '0') : cardNum;
      const numRe = new RegExp(`(?:^|[^A-Z0-9])(?:0*${cardNum.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}|${padded})(?:\\s*/\\s*\\d+|[^A-Z0-9]|$)`, 'i');
      if (!numRe.test(title) && (!fullNum || !nt.includes(fullNum))) continue;
    }

    const priceVal = Number(it?.price?.value);
    const priceCur = String(it?.price?.currency || '').toUpperCase();
    if (!(priceVal > 0) || !priceCur) continue;
    const usd = toCurrency(priceVal, priceCur, 'USD');
    if (!(usd > 0)) continue;

    kept.push({
      itemId: it.itemId || '',
      title,
      amount: priceVal,
      currency: priceCur,
      usd,
      url: it.itemWebUrl || '',
      image: it.thumbnailImages?.[0]?.imageUrl || it.image?.imageUrl || '',
      buyingOptions: it.buyingOptions || [],
    });
  }
  return kept;
}

/** Computes outlier-trimmed median, low (p25), high (p75) from USD-normalized listings. */
export function trimmedStats(items) {
  if (!items.length) return null;
  const sorted = [...items].sort((a, b) => a.usd - b.usd);
  let pool = sorted;
  if (sorted.length >= 6) {
    const cut = Math.max(1, Math.floor(sorted.length * 0.12));
    pool = sorted.slice(cut, sorted.length - cut);
  } else if (sorted.length >= 4) {
    // Drop extreme >3x median outliers on small samples.
    const mid = sorted[Math.floor(sorted.length / 2)].usd;
    const bounded = sorted.filter((x) => x.usd >= mid * 0.35 && x.usd <= mid * 2.8);
    if (bounded.length >= 2) pool = bounded;
  }
  const at = (p) => {
    const idx = (pool.length - 1) * p;
    const lo = Math.floor(idx),
      hi = Math.ceil(idx);
    return lo === hi ? pool[lo].usd : pool[lo].usd + (pool[hi].usd - pool[lo].usd) * (idx - lo);
  };
  const median = at(0.5);
  const low = at(0.25);
  const high = at(0.75);
  // Pick up to 4 representative listings nearest the median for user verification.
  const reps = [...pool]
    .sort((a, b) => Math.abs(a.usd - median) - Math.abs(b.usd - median))
    .slice(0, 4)
    .map(({ title, amount, currency, url, image }) => ({ title, amount, currency, url, image }));
  return {
    medianUsd: Math.round(median * 100) / 100,
    lowUsd: Math.round(low * 100) / 100,
    highUsd: Math.round(high * 100) / 100,
    samples: pool.length,
    rawSamples: items.length,
    items: reps,
  };
}

function buildSearchQuery(card, grader, grade) {
  const num = String(card.number || '').split('/')[0].trim();
  return [card.name, num, card.code || card.set_name, grader, grade, 'pokemon']
    .filter(Boolean)
    .join(' ')
    .replace(/\s+/g, ' ')
    .slice(0, 120);
}

/** Reads fresh (<24h) cached eBay graded prices for one card, converted to `currency`. */
export function cachedGradedMarket(cardId, currency = 'CZK', grader = 'PSA') {
  const g = String(grader || 'PSA').toUpperCase();
  const rows = all(
    `SELECT grade, currency, median, low, high, samples, source, observed, items
     FROM graded_prices
     WHERE card_id=? AND grader=? AND julianday(observed) >= julianday('now', ?)`,
    cardId,
    g,
    `-${CACHE_HOURS} hours`,
  );
  if (!rows.length) return null;
  const grades = {};
  let latest = '';
  for (const r of rows) {
    const med = toCurrency(r.median, r.currency, currency);
    const lo = r.low != null ? toCurrency(r.low, r.currency, currency) : null;
    const hi = r.high != null ? toCurrency(r.high, r.currency, currency) : null;
    if (!(med > 0)) continue;
    grades[r.grade] = {
      median: Math.round(med * 100) / 100,
      low: lo != null ? Math.round(lo * 100) / 100 : null,
      high: hi != null ? Math.round(hi * 100) / 100 : null,
      samples: r.samples,
      source: r.source,
      observed: r.observed,
      items: r.items ? JSON.parse(r.items) : [],
    };
    if (r.observed > latest) latest = r.observed;
  }
  if (!Object.keys(grades).length) return null;
  return {
    source: 'ebay_browse',
    grader: g,
    currency,
    observed: latest,
    cached: true,
    grades,
  };
}

/** Batch-loads fresh cached eBay graded prices for many card IDs (for evTop without N+1 queries). */
export function cachedGradedBatch(cardIds, currency = 'CZK', grader = 'PSA') {
  const ids = [...new Set((cardIds || []).filter(Boolean))];
  const out = new Map();
  if (!ids.length) return out;
  const g = String(grader || 'PSA').toUpperCase();
  for (let i = 0; i < ids.length; i += 250) {
    const chunk = ids.slice(i, i + 250);
    const ph = chunk.map(() => '?').join(',');
    const rows = all(
      `SELECT card_id, grade, currency, median, samples, observed
       FROM graded_prices
       WHERE card_id IN (${ph}) AND grader=? AND julianday(observed) >= julianday('now', ?)`,
      ...chunk,
      g,
      `-${CACHE_HOURS} hours`,
    );
    for (const r of rows) {
      const med = toCurrency(r.median, r.currency, currency);
      if (!(med > 0)) continue;
      let entry = out.get(r.card_id);
      if (!entry) {
        entry = { grades: {}, samples: 0, observed: r.observed };
        out.set(r.card_id, entry);
      }
      entry.grades[r.grade] = Math.round(med * 100) / 100;
      entry.samples += r.samples;
    }
  }
  return out;
}

/** Fetches live graded slab comps from the official eBay Browse API and caches them in SQLite. */
export async function fetchGradedMarket(
  card,
  { u = 0, grader = 'PSA', grades = ['10', '9', '8'], currency = 'CZK', force = false } = {},
) {
  const g = String(grader || 'PSA').toUpperCase();
  if (!['PSA', 'CGC', 'BGS', 'ACE'].includes(g)) fail('invalid_grader');
  if (!force) {
    const cached = cachedGradedMarket(card.id, currency, g);
    if (cached && cached.grades['10']) {
      return { enabled: ebayEnabled(), ...cached, quota: ebayQuota(u) };
    }
  }
  const c = creds();
  if (!c) {
    const cached = cachedGradedMarket(card.id, currency, g);
    return {
      enabled: false,
      source: cached ? cached.source : null,
      grader: g,
      currency,
      observed: cached?.observed || null,
      cached: !!cached,
      grades: cached?.grades || {},
      quota: ebayQuota(u),
    };
  }

  const wanted = [...new Set(grades.map((x) => String(x)))].filter((x) => ['10', '9', '8'].includes(x));
  if (!wanted.length) fail('invalid_grade');
  spendQuota(u, wanted.length);

  const token = await getAccessToken(c);
  const now = new Date().toISOString();
  const results = {};

  for (const grade of wanted) {
    const q = buildSearchQuery(card, g, grade);
    const url =
      apiBase(c.env) +
      '/buy/browse/v1/item_summary/search?' +
      new URLSearchParams({
        q,
        category_ids: EBAY_CATEGORY_POKEMON_SINGLES,
        limit: '40',
        filter: 'buyingOptions:{FIXED_PRICE|AUCTION}',
      });
    let res, body;
    try {
      res = await ebayTransport.fetch(url, {
        headers: {
          Authorization: 'Bearer ' + token,
          Accept: 'application/json',
          'X-EBAY-C-MARKETPLACE-ID': c.marketplace,
        },
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
      body = await res.json().catch(() => null);
    } catch {
      continue;
    }
    if (!res.ok || !body) continue;
    const filtered = filterGradedItems(body.itemSummaries || [], card, g, grade);
    const stats = trimmedStats(filtered);
    if (!stats) continue;

    run(
      `INSERT INTO graded_prices(card_id, grader, grade, currency, median, low, high, samples, source, observed, items)
       VALUES(?,?,?,'USD',?,?,?,?,'ebay_browse',?,?)
       ON CONFLICT(card_id, grader, grade) DO UPDATE SET
         currency=excluded.currency, median=excluded.median, low=excluded.low, high=excluded.high,
         samples=excluded.samples, source=excluded.source, observed=excluded.observed, items=excluded.items`,
      card.id,
      g,
      grade,
      stats.medianUsd,
      stats.lowUsd,
      stats.highUsd,
      stats.samples,
      now,
      JSON.stringify(stats.items),
    );

    const med = toCurrency(stats.medianUsd, 'USD', currency);
    const lo = toCurrency(stats.lowUsd, 'USD', currency);
    const hi = toCurrency(stats.highUsd, 'USD', currency);
    results[grade] = {
      median: Math.round(med * 100) / 100,
      low: lo != null ? Math.round(lo * 100) / 100 : null,
      high: hi != null ? Math.round(hi * 100) / 100 : null,
      samples: stats.samples,
      source: 'ebay_browse',
      observed: now,
      items: stats.items,
    };
  }

  return {
    enabled: true,
    source: Object.keys(results).length ? 'ebay_browse' : null,
    grader: g,
    currency,
    observed: now,
    cached: false,
    grades: results,
    quota: ebayQuota(u),
  };
}

/* ---------- Live listings for Market → Shops ---------- */
const listingCache = new Map(); // marketplace|q → { at, items }
const LISTING_TTL = 6 * 3600_000;

/**
 * Up to 24 current listings of an eBay site for a search (official Browse API). Results are kept
 * for 6 hours so repeated searches cost nothing; without credentials it returns enabled:false.
 */
export async function searchEbayListings({ u = 0, marketplace = 'EBAY_US', category = false, q = '' }) {
  const c = creds();
  if (!c) return { enabled: false, cached: false, items: [] };
  const key = marketplace + '|' + q.toLowerCase();
  const hit = listingCache.get(key);
  if (hit && Date.now() - hit.at < LISTING_TTL) return { enabled: true, cached: true, observed: new Date(hit.at).toISOString(), items: hit.items };
  spendQuota(u, 1);
  const token = await getAccessToken(c);
  const params = { q, limit: '24', filter: 'buyingOptions:{FIXED_PRICE|AUCTION}' };
  if (category) params.category_ids = EBAY_CATEGORY_POKEMON_SINGLES;
  let body = null;
  try {
    const res = await ebayTransport.fetch(apiBase(c.env) + '/buy/browse/v1/item_summary/search?' + new URLSearchParams(params), {
      headers: { Authorization: 'Bearer ' + token, Accept: 'application/json', 'X-EBAY-C-MARKETPLACE-ID': marketplace },
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
    });
    body = res.ok ? await res.json().catch(() => null) : null;
  } catch {}
  if (!body) fail('ebay_unavailable', 503);
  const items = (body.itemSummaries || [])
    .filter((x) => x.itemWebUrl && /^https:\/\/([a-z0-9-]+\.)*ebay\.[a-z.]+\//i.test(x.itemWebUrl) && !NOISE_RE.test(x.title || ''))
    .map((x) => {
      const p = x.price || x.currentBidPrice || {};
      return {
        title: String(x.title || '').slice(0, 160),
        amount: Number(p.value) || null,
        currency: String(p.currency || '').toUpperCase() || null,
        auction: (x.buyingOptions || []).includes('AUCTION') && !(x.buyingOptions || []).includes('FIXED_PRICE'),
        condition: x.condition || null,
        country: x.itemLocation?.country || null,
        image: /^https:\/\//.test(x.image?.imageUrl || '') ? x.image.imageUrl : null,
        url: x.itemWebUrl,
      };
    });
  const at = Date.now();
  listingCache.set(key, { at, items });
  if (listingCache.size > 500) listingCache.delete(listingCache.keys().next().value);
  return { enabled: true, cached: false, observed: new Date(at).toISOString(), items };
}
