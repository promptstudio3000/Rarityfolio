// Shareable multi-card lots (/lot/<slug>): created from the Lot scanner mode (public/lot-scan.js),
// stored with verified catalogue items in SQLite and optional compressed table photo on disk.
import { requestOrigin } from './site.mjs';
import { env } from './env.mjs';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { all, one, run, str, int, fail, root } from './db.mjs';
import { requireRoom } from './storage.mjs';
import { mediaDirs } from './db-file.mjs';
import { clientAddress } from './auth.mjs';
import { fxRates } from './portfolio.mjs';
import { liquidityForCards } from './liquidity.mjs';
import { cleanText } from './text-filter.mjs';

const SLUG_ABC = '23456789abcdefghjkmnpqrstuvwxyz';
const MAX_PHOTO = 1_600_000;
const MAX_ITEMS = 60;
const MAX_LOTS_PER_USER = 40;
const CONDITIONS = new Set(['NM', 'EX', 'LP', 'PL']);
const MODES = new Set(['sell', 'buyback', 'trade']);
const rateBuckets = new Map();

function lotDir() {
  const dir = mediaDirs().lots;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function makeSlug() {
  const bytes = randomBytes(10);
  let out = '';
  for (const b of bytes) out += SLUG_ABC[b % SLUG_ABC.length];
  return out;
}

function rateLimit(key, limit = 20) {
  const now = Date.now();
  let b = rateBuckets.get(key);
  if (!b || b.until < now) rateBuckets.set(key, (b = { n: 0, until: now + 600_000 }));
  if (++b.n > limit) fail('try_later', 429);
  if (rateBuckets.size > 5000) for (const [k, v] of rateBuckets) if (v.until < now) rateBuckets.delete(k);
}

function decodePhoto(raw) {
  if (!raw) return null;
  const b64 = str(raw, Math.ceil((MAX_PHOTO * 4) / 3) + 64).replace(/^data:image\/[a-z0-9+.-]+;base64,/i, '');
  const buf = Buffer.from(b64, 'base64');
  if (buf.length < 500 || buf.length > MAX_PHOTO) fail('invalid_image', buf.length > MAX_PHOTO ? 413 : 400);
  const jpg = buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  const png = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  const webp = buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP';
  if (!jpg && !png && !webp) fail('invalid_image');
  return { buf, ext: jpg ? 'jpg' : png ? 'png' : 'webp' };
}

function toCzk(amount, currency, rates) {
  if (!(amount > 0) || !currency) return null;
  if (currency === 'CZK') return Math.round(amount * 100) / 100;
  const r = rates?.[currency] || (currency === 'USD' ? 23.5 : currency === 'EUR' ? 25.2 : null);
  return r ? Math.round(amount * r * 100) / 100 : null;
}

function identifiedPrinting(card, item) {
  if (item.printing_id) {
    return one('SELECT id,variant FROM printings WHERE card_id=? AND id=?', card, item.printing_id);
  }
  const variant = str(item.variant || '', 80, false);
  const matches = all("SELECT id,variant FROM printings WHERE card_id=? AND (?='' OR variant=?) ORDER BY id LIMIT 2", card, variant, variant);
  return matches.length === 1 ? matches[0] : null;
}

function referencePrice(printing) {
  if (!printing) return null;
  return one("SELECT amount,currency,source,observed FROM prices WHERE printing_id=? AND amount>0 AND currency IN ('CZK','EUR','USD') ORDER BY julianday(observed) DESC,id DESC LIMIT 1", printing) || null;
}

function askingAmount(row, total, rates) {
  if (row.asking != null) return row.asking;
  if (total == null) return null;
  const rate = toCzk(1, row.currency, rates);
  return rate ? Math.round(total * row.pct / rate) / 100 : null;
}

export function createLot(req, user, b) {
  if (!user?.id) fail('login_required', 401);
  rateLimit('lot:' + clientAddress(req), 25);
  const have = one('SELECT count(*) n FROM lot_shares WHERE user_id=?', user.id).n;
  if (have >= MAX_LOTS_PER_USER) fail('lot_limit', 409);

  const rawItems = Array.isArray(b.items) ? b.items.slice(0, MAX_ITEMS) : [];
  if (!rawItems.length) fail('lot_empty');

  const cardIds = [...new Set(rawItems.map((x) => str(x?.card_id || '', 120, false)).filter(Boolean))];
  if (!cardIds.length) fail('lot_empty');

  const catMap = new Map(
    all(
      `SELECT c.id, c.name, c.number, c.rarity, c.image, s.code, s.name set_name
       FROM illustrated_cards c JOIN sets s ON s.id=c.set_id
       WHERE c.id IN (SELECT value FROM json_each(?))`,
      JSON.stringify(cardIds),
    ).map((c) => [c.id, c]),
  );

  const rates = fxRates()?.rates;
  const items = [];
  for (const x of rawItems) {
    const cid = str(x?.card_id || '', 120, false);
    const cat = catMap.get(cid);
    if (!cat) continue;
    const cond = CONDITIONS.has(x.condition) ? x.condition : 'NM';
    const qty = Math.max(1, Math.min(99, Math.floor(Number(x.qty) || 1)));
    const printing = identifiedPrinting(cid, x);
    if (x.printing_id && !printing) fail('invalid_printing');
    const price = referencePrice(printing?.id);
    const marketCzk = price ? toCzk(price.amount, price.currency, rates)
      : x.market_czk != null && Number.isFinite(x.market_czk) && x.market_czk >= 0 ? Math.round(x.market_czk * 100) / 100 : null;
    const unitCzk = x.unit_czk != null && Number.isFinite(x.unit_czk) && x.unit_czk >= 0 ? Math.round(x.unit_czk * 100) / 100 : marketCzk;
    const xPos = Number.isFinite(Number(x.x)) ? Math.max(0, Math.min(1, Math.round(Number(x.x) * 1000) / 1000)) : null;
    const yPos = Number.isFinite(Number(x.y)) ? Math.max(0, Math.min(1, Math.round(Number(x.y) * 1000) / 1000)) : null;
    items.push({
      card_id: cat.id,
      name: cat.name,
      number: cat.number,
      code: cat.code,
      set_name: cat.set_name,
      printing_id: printing?.id || null,
      price,
      variant: printing?.variant || str(x.variant || '', 80, false),
      condition: cond,
      qty,
      market_czk: marketCzk,
      unit_czk: unitCzk,
      ...(xPos != null && yPos != null ? { x: xPos, y: yPos } : {}),
    });
  }
  if (!items.length) fail('lot_empty');

  const mode = MODES.has(b.mode) ? b.mode : 'sell';
  const currency = ['CZK', 'EUR', 'USD'].includes(b.currency) ? b.currency : 'CZK';
  const pct = int(Math.round(Number(b.pct ?? 100)), 10, 200);
  const asking = b.asking != null && b.asking !== '' && Number.isFinite(Number(b.asking)) && Number(b.asking) >= 0
    ? Math.round(Number(b.asking) * 100) / 100
    : null;
  const title = str(b.title || '', 120, false) || `${items.length}× Pokémon karet`;
  const note = cleanText(str(b.note || '', 600, false));

  const photo = decodePhoto(b.photo);
  let slug = makeSlug();
  while (one('SELECT 1 FROM lot_shares WHERE slug=?', slug)) slug = makeSlug();

  let photoPath = null;
  if (photo) {
    requireRoom(user.id, photo.buf.length);
    const file = `${slug}.${photo.ext}`;
    writeFileSync(join(lotDir(), file), photo.buf, { mode: 0o600 });
    photoPath = file;
  }

  run(
    'INSERT INTO lot_shares(slug,user_id,title,mode,currency,pct,asking,note,items,photo_path) VALUES(?,?,?,?,?,?,?,?,?,?)',
    slug,
    user.id,
    title,
    mode,
    currency,
    pct,
    asking,
    note,
    JSON.stringify(items),
    photoPath,
  );
  return { slug, url: '/lot/' + slug, title, count: items.length };
}

export function getLot(slugRaw, viewerId = 0) {
  const slug = str(slugRaw || '', 24, false);
  if (!/^[a-zA-Z0-9_-]{4,24}$/.test(slug)) fail('lot_not_found', 404);
  const row = one(
    `SELECT l.*, u.handle seller_handle, u.visible seller_visible
     FROM lot_shares l JOIN users u ON u.id=l.user_id
     WHERE l.slug=?`,
    slug,
  );
  if (!row) fail('lot_not_found', 404);
  // A suspended seller's lots are offline (server/v2/safety.mjs, migration 22).
  if (viewerId !== row.user_id && one('SELECT 1 FROM user_suspensions WHERE user_id=?', row.user_id)) fail('lot_not_found', 404);
  if (viewerId !== row.user_id) run('UPDATE lot_shares SET views=views+1 WHERE slug=?', slug);

  const rawItems = JSON.parse(row.items || '[]');
  const cardIds = [...new Set(rawItems.map((x) => x.card_id))];
  const imgMap = new Map(
    all(
      `SELECT id, image, rarity FROM illustrated_cards WHERE id IN (SELECT value FROM json_each(?))`,
      JSON.stringify(cardIds),
    ).map((r) => [r.id, r]),
  );
  const rates = fxRates()?.rates || { USD: 23.5, EUR: 25.2 };
  const liq = liquidityForCards(cardIds);

  let marketTotal = 0;
  let adjustedTotal = 0;
  let known = false; // a lot without any price has no total, rather than a total of zero
  let priced = false;
  const items = rawItems.map((it) => {
    const meta = imgMap.get(it.card_id);
    const printing = it.printing_id ? identifiedPrinting(it.card_id, it) : null;
    const current = referencePrice(printing?.id);
    const liveCzk = current ? toCzk(current.amount, current.currency, rates) : null;
    const unitCzk = it.unit_czk ?? liveCzk;
    const reference = liveCzk ?? it.market_czk;
    if (reference != null) known = true, marketTotal += reference * (it.qty || 1);
    if (unitCzk != null) priced = true, adjustedTotal += unitCzk * (it.qty || 1);
    return {
      ...it,
      image: meta?.image || '',
      rarity: meta?.rarity || '',
      printing_id: printing?.id || null,
      live_price: current,
      live_czk: liveCzk,
      liquidity: liq.get(it.card_id) || null,
    };
  });

  const computedAsking = askingAmount(row, priced ? adjustedTotal : null, rates);
  return {
    slug: row.slug,
    mine: viewerId === row.user_id,
    seller: row.seller_visible && row.seller_handle ? row.seller_handle : null,
    title: row.title,
    mode: row.mode,
    currency: row.currency,
    pct: row.pct,
    asking: computedAsking,
    askingCzk: computedAsking === 0 ? 0 : toCzk(computedAsking, row.currency, rates),
    customAsking: row.asking,
    marketTotal: known ? Math.round(marketTotal) : null,
    adjustedTotal: priced ? Math.round(adjustedTotal) : null,
    note: row.note,
    photoUrl: row.photo_path ? '/api/lot-photo?slug=' + encodeURIComponent(row.slug) : null,
    views: row.views + (viewerId !== row.user_id ? 1 : 0),
    created: row.created,
    items,
  };
}

export function userLots(userId) {
  if (!userId) return [];
  return all(
    `SELECT slug, title, mode, currency, pct, asking, views, created, photo_path, items
     FROM lot_shares WHERE user_id=? ORDER BY created DESC LIMIT 40`,
    userId,
  ).map((r) => {
    const items = JSON.parse(r.items || '[]');
    const total = items.some((x) => (x.unit_czk ?? x.market_czk) != null)
      ? items.reduce((s, x) => s + (x.unit_czk ?? x.market_czk ?? 0) * (x.qty || 1), 0)
      : null;
    return {
      slug: r.slug,
      url: '/lot/' + r.slug,
      title: r.title,
      mode: r.mode,
      currency: r.currency,
      pct: r.pct,
      asking: askingAmount(r, total, fxRates()?.rates),
      count: items.reduce((s, x) => s + (x.qty || 1), 0),
      views: r.views,
      hasPhoto: !!r.photo_path,
      created: r.created,
    };
  });
}

export function deleteLot(userId, slugRaw) {
  if (!userId) fail('login_required', 401);
  const slug = str(slugRaw || '', 24, false);
  const row = one('SELECT slug, photo_path FROM lot_shares WHERE slug=? AND user_id=?', slug, userId);
  if (!row) fail('lot_not_found', 404);
  if (row.photo_path && /^[a-zA-Z0-9._-]+$/.test(row.photo_path)) {
    try {
      unlinkSync(join(lotDir(), row.photo_path));
    } catch {}
  }
  run('DELETE FROM lot_shares WHERE slug=? AND user_id=?', slug, userId);
  return { ok: true };
}

export function sendLotPhoto(res, slugRaw) {
  const slug = str(slugRaw || '', 24, false);
  if (!/^[a-zA-Z0-9_-]{4,24}$/.test(slug)) fail('not_found', 404);
  const row = one('SELECT photo_path FROM lot_shares WHERE slug=?', slug);
  if (!row?.photo_path || !/^[a-zA-Z0-9._-]+$/.test(row.photo_path)) fail('not_found', 404);
  const full = join(lotDir(), row.photo_path);
  if (!existsSync(full)) fail('not_found', 404);
  const ext = row.photo_path.split('.').pop();
  const mime = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
  const buf = readFileSync(full);
  res.writeHead(200, {
    'Content-Type': mime,
    'Content-Length': statSync(full).size,
    'Cache-Control': 'public, max-age=86400',
  });
  res.end(buf);
}

/* ---------- Public /lot/<slug> SSR shell with OpenGraph preview tags ---------- */
const attr = (s) =>
  String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');


export function lotPage(pathname, req) {
  let html = readFileSync(root + 'public/index.html', 'utf8');
  const slug = pathname.replace(/^\/lot\//, '').replace(/\/$/, '');
  if (!/^[a-zA-Z0-9_-]{4,24}$/.test(slug)) return { status: 404, html };
  const row = one(
    'SELECT slug, title, mode, asking, currency, pct, items, photo_path FROM lot_shares l WHERE slug=? AND NOT EXISTS(SELECT 1 FROM user_suspensions z WHERE z.user_id=l.user_id)',
    slug,
  );
  if (!row) return { status: 404, html };

  const items = JSON.parse(row.items || '[]');
  const count = items.reduce((s, x) => s + (x.qty || 1), 0);
  const total = Math.round(items.reduce((s, x) => s + (x.unit_czk || x.market_czk || 0) * (x.qty || 1), 0));
  const ask = askingAmount(row, total, fxRates()?.rates);
  const nf = new Intl.NumberFormat('cs');
  const title = `${row.title} · ${ask > 0 ? new Intl.NumberFormat('cs', { style: 'currency', currency: row.currency }).format(ask) + ' · ' : ''}Rarityfolio`;
  const names = items.slice(0, 4).map((x) => x.name).join(', ');
  const desc = `${count} ověřených Pokémon karet${total > 0 ? ` (tržní hodnota ≈ ${nf.format(total)} Kč)` : ''}${names ? ' · ' + names : ''}.`;
  const base = requestOrigin(req);
  const url = base ? `${base}/lot/${slug}` : '';
  const image = row.photo_path && base ? `${base}/api/lot-photo?slug=${slug}` : base ? `${base}/assets/icon-512.png` : '';

  const tags = [
    ['og:type', 'website'],
    ['og:site_name', 'Rarityfolio'],
    ['og:title', title],
    ['og:description', desc],
    ['og:url', url],
    ['og:image', image],
  ]
    .filter(([, v]) => v)
    .map(([k, v]) => `<meta property="${k}" content="${attr(v)}" />`);
  tags.push(`<meta name="twitter:card" content="${row.photo_path ? 'summary_large_image' : 'summary'}" />`);
  if (url) tags.push(`<link rel="canonical" href="${attr(url)}" />`);
  html = html
    .replace(/<title>[^<]*<\/title>/, `<title>${attr(title)}</title>`)
    .replace(/<meta\s+name="description"\s+content="[^"]*"\s*\/>/, `<meta name="description" content="${attr(desc)}" />`)
    .replace('</head>', '  ' + tags.join('\n    ') + '\n  </head>');
  return { status: 200, html };
}
