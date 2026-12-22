// Outbound affiliate link decorator & configuration (eBay EPN, TCGplayer Impact/Partnerize,
// CZ/EU e-shop networks like Dognet / eHub / CJ / VivNetworks, plus direct referral params).
// Zero npm dependencies; safe no-op when unconfigured.
import { env } from './env.mjs';
import { randomBytes } from 'node:crypto';
import { one, run } from './db.mjs';
import { register } from './v2/routes.mjs';

const META_KEY = 'affiliate:config';
const INGEST_KEY = 'ingest:token';

export function getAffiliateConfig() {
  let saved = {};
  try {
    const row = one('SELECT value FROM meta WHERE key=?', META_KEY);
    if (row?.value) saved = JSON.parse(row.value);
  } catch {}
  return {
    ebayCampId: String(saved.ebayCampId || process.env.EBAY_EPN_CAMPID || '').trim(),
    ebayCustomId: String(saved.ebayCustomId || process.env.EBAY_EPN_CUSTOMID || 'rarityfolio').trim(),
    tcgplayerPrefix: String(saved.tcgplayerPrefix || process.env.TCGPLAYER_AFFILIATE_PREFIX || '').trim(),
    amazonTag: String(saved.amazonTag || process.env.AMAZON_AFFILIATE_TAG || '').trim(),
    utmSource: String(saved.utmSource || 'rarityfolio').trim(),
    shopParams: saved.shopParams && typeof saved.shopParams === 'object' ? saved.shopParams : {},
  };
}

export function saveAffiliateConfig(patch = {}) {
  const cur = getAffiliateConfig();
  const next = {
    ebayCampId: patch.ebayCampId !== undefined ? String(patch.ebayCampId || '').trim().slice(0, 40) : cur.ebayCampId,
    ebayCustomId: patch.ebayCustomId !== undefined ? String(patch.ebayCustomId || 'rarityfolio').trim().slice(0, 40) : cur.ebayCustomId,
    tcgplayerPrefix: patch.tcgplayerPrefix !== undefined ? String(patch.tcgplayerPrefix || '').trim().slice(0, 300) : cur.tcgplayerPrefix,
    amazonTag: patch.amazonTag !== undefined ? String(patch.amazonTag || '').trim().slice(0, 40) : cur.amazonTag,
    utmSource: patch.utmSource !== undefined ? String(patch.utmSource || 'rarityfolio').trim().slice(0, 40) : cur.utmSource,
    shopParams: patch.shopParams && typeof patch.shopParams === 'object' ? patch.shopParams : cur.shopParams,
  };
  run(
    'INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
    META_KEY,
    JSON.stringify(next),
  );
  return next;
}

export function getIngestToken() {
  const envTok = String(env('INGEST_TOKEN') || '').trim();
  if (envTok) return envTok;
  return one('SELECT value FROM meta WHERE key=?', INGEST_KEY)?.value || '';
}

export function rotateIngestToken() {
  const tok = 'pk_ing_' + randomBytes(20).toString('hex');
  run(
    'INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value',
    INGEST_KEY,
    tok,
  );
  return tok;
}

/** Safely decorates an external marketplace / e-shop URL with configured affiliate parameters. */
export function decorateOutboundUrl(rawUrl, options) {
  return outboundLink(rawUrl, options).url;
}

/** Only configured partner campaigns qualify. A plain source tag is not a paid placement. */
export function outboundLink(rawUrl, { platform = '', shopId = '' } = {}) {
  const ordinary = (url) => ({ url, partner: false });
  const campaign = (url) => ({ url, partner: true });
  const s = String(rawUrl || '').trim();
  if (!s || !/^https?:\/\//i.test(s)) return ordinary(s);
  let u;
  try {
    u = new URL(s);
  } catch {
    return ordinary(s);
  }
  const cfg = getAffiliateConfig();
  const host = u.hostname.toLowerCase();

  // 1. eBay Partner Network (EPN) — official query parameters work on both search & item URLs.
  if (platform === 'ebay' || host.endsWith('ebay.com') || host.endsWith('ebay.de') || host.endsWith('ebay.co.uk')) {
    if (cfg.ebayCampId) {
      u.searchParams.set('mkcid', '1');
      u.searchParams.set('mkrid', host.endsWith('ebay.de') ? '707-53477-19255-0' : '711-53200-19255-0');
      u.searchParams.set('siteid', '0');
      u.searchParams.set('campid', cfg.ebayCampId);
      u.searchParams.set('customid', cfg.ebayCustomId || 'rarityfolio');
      u.searchParams.set('toolid', '10001');
      u.searchParams.set('mkevt', '1');
      return campaign(u.toString());
    }
    return ordinary(s);
  }

  // 2. TCGplayer (Impact / Partnerize redirect wrapper or UTM attribution).
  if (platform === 'tcgplayer' || host.endsWith('tcgplayer.com')) {
    if (cfg.tcgplayerPrefix && /^https:\/\//i.test(cfg.tcgplayerPrefix)) {
      const sep = cfg.tcgplayerPrefix.includes('?') ? '&' : '?';
      return campaign(cfg.tcgplayerPrefix + sep + 'u=' + encodeURIComponent(u.toString()));
    }
    if (cfg.utmSource && !u.searchParams.has('utm_source')) {
      u.searchParams.set('utm_source', cfg.utmSource);
      u.searchParams.set('utm_medium', 'referral');
    }
    return ordinary(u.toString());
  }

  // 3. Amazon Associates (JP / DE / US).
  if (cfg.amazonTag && /(^|\.)amazon\./i.test(host)) {
    u.searchParams.set('tag', cfg.amazonTag);
    return campaign(u.toString());
  }

  // 4. Per-shop affiliate params (Dognet, eHub, CJ, Shoptet ref/a_aid) + clean UTM fallback.
  const custom = (shopId && cfg.shopParams[shopId]) || cfg.shopParams[host.replace(/^www\./, '')] || '';
  if (custom) {
    if (/^https:\/\//i.test(custom)) {
      return campaign(custom.replace('{url}', encodeURIComponent(u.toString())));
    }
    for (const [k, v] of new URLSearchParams(custom)) {
      if (k) u.searchParams.set(k, v);
    }
    return campaign(u.toString());
  }
  if (cfg.utmSource && !u.searchParams.has('utm_source')) {
    u.searchParams.set('utm_source', cfg.utmSource);
    u.searchParams.set('utm_medium', 'market');
  }
  return ordinary(u.toString());
}

register({
  'GET admin/affiliate': {
    auth: 'admin',
    fn: () => ({
      config: getAffiliateConfig(),
      hasIngestToken: !!getIngestToken(),
      ingestEndpoint: '/api/v2/ingest-offers',
    }),
  },
  'POST admin/affiliate': {
    auth: 'admin',
    fn: ({ b }) => {
      if (b.rotateIngestToken) {
        return { config: getAffiliateConfig(), ingestToken: rotateIngestToken(), hasIngestToken: true };
      }
      return { config: saveAffiliateConfig(b), hasIngestToken: !!getIngestToken() };
    },
  },
});
