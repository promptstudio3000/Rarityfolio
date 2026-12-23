import { resumePreviews } from './collections-captures.mjs';
import { createServer } from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { resolve, extname, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  db,
  one,
  all,
  run,
  transaction,
  root,
  str,
  int,
  fail,
  albumFor,
  quantity,
  changeQuantity,
  activeGame,
} from './db.mjs';
import {
  handleFree,
  changePassword,
  forgetGiven,
  current,
  profile,
  guest,
  authenticate,
  logout,
  clientAddress,
  rotateRecoveryCode,
  resetPassword,
  verifySecret,
} from './auth.mjs';
import { dashboard, cardDetail, cardList, setList, options, exportInventory, warmOptions } from './catalog.mjs';
import { today } from './today.mjs';
import { listings, listing, propose, settle, products, productDetail, productPage, productChoices, watch, radar, advisor } from './market.mjs';
import { importRows, resolveReview } from './importer.mjs';
import { wishlist, wishCount, decide, checkWishes } from './wishlist.mjs';
import { packView, packAction } from './packs.mjs';
import { unidentified, assignSource, sourceItem } from './identification.mjs';
import { scanCard } from './scan.mjs';
import './mtg-scan.mjs';
import './ygo-scan.mjs';
import './op-scan.mjs';
import { scanReader, keepGame, emptyIdentify } from './scan-games.mjs';
import { aiScan, aiPrinting, aiEnabled } from './scan-ai.mjs';
import { scanMatch, scanFrame, matchHealthy } from './scan-match.mjs';
import { currentModel, modelPath, scheduleModelSync } from './sdk-models.mjs';
import { historyPokemon } from './history.mjs';
import { albumList, renameAlbum, deleteAlbum } from './albums.mjs';
import { refreshRetail } from './retail.mjs';
import { pricesForCards } from './market-data.mjs';
import { fetchMarket } from './provider.mjs';
import { seed, priceRow, saveMarketObservations } from './seed.mjs';
import { importHistoryFile, historyFromPrices, cardHistory, refreshLive } from './price-history.mjs';
import { refreshCardmarket, cardmarketInfo, pickCardmarket } from './cardmarket.mjs';
import { refreshMtgPrices, mtgEnabled } from './mtg-catalogue.mjs';
import { refreshYgoPrices, refreshYgoTcg, ygoEnabled } from './ygo-catalogue.mjs';
import { refreshOpPrices, opEnabled } from './op-catalogue.mjs';
import { portfolioSummary, portfolioHistory, snapshotAll, refreshPortfolioFx, warmSeries, fxRates, displayCurrency } from './portfolio.mjs';
import { v2 } from './v2/index.mjs';
import { tradesWaiting } from './v2/trades.mjs';
import { snapshotSpaces } from './collections.mjs';
import { collectorPage } from './v2/profile.mjs';
import { showcasePage } from './showcase.mjs';
import { cardLiquidity, liquidityForCards, marketMovers } from './liquidity.mjs';
import { createLot, getLot, userLots, deleteLot, sendLotPhoto, lotPage } from './lots.mjs';
import { ensureShopsSeeded, shopDirectory, configureShopFeed, syncShopFeed, syncAllConfiguredShops } from './shops.mjs';
import { installJournal, journaled, journalApi } from './journal.mjs';
import { withLanguages } from './jp-catalogue.mjs';
import { purgeUser, setAiConsent, hasAiConsent, requireAiConsent } from './account.mjs';
import { legalPage } from './legal.mjs';
import { landingPage, landingLang, wantsLanding, APP_COOKIE } from './landing.mjs';
import { screenreview } from './screenreview.mjs';
import { arrive, leave, moveTarget, redirectMoved, watchNewAddress } from './site.mjs';
import { knownLang } from './langs.mjs';
import { blockedAsset } from './takedown.mjs';
seed();
ensureShopsSeeded();
historyFromPrices();
// Change history of collections (Historie změn): records every API change, see journal.mjs.
installJournal();
const assets = resolve(root, 'public'),
  port = Number(process.env.PORT || 4173);
const mime = {
  '.ttf': 'font/ttf',
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.onnx': 'application/octet-stream',
  '.gz': 'application/octet-stream',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};
function send(res, code, data) {
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(data));
}
async function body(req) {
  if (!(req.headers['content-type'] || '').startsWith('application/json'))
    fail('json_required', 415);
  let size = 0,
    chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 5 * 1024 * 1024) fail('too_large', 413);
    chunks.push(chunk);
  }
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString());
    if (!v || typeof v !== 'object' || Array.isArray(v)) fail('invalid_json');
    return v;
  } catch {
    fail('invalid_json');
  }
}
function photo(bytes, mimeType) {
  if (!bytes) return null;
  const buf = Buffer.from(str(bytes, 3600000), 'base64');
  if (buf.length > 2500000) fail('too_large', 413);
  const jpg = buf[0] === 255 && buf[1] === 216 && buf[2] === 255,
    png = buf.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
  if (!((jpg && mimeType === 'image/jpeg') || (png && mimeType === 'image/png')))
    fail('invalid_image');
  return buf;
}
const refreshing = new Map();
async function refreshCardPrices(id) {
  if (!one('SELECT id FROM cards WHERE id=?', id)) fail('card_not_found', 404);
  if (one("SELECT 1 FROM quote_checks WHERE card_id=? AND checked>datetime('now','-6 hours')", id))
    return { cached: true };
  if (refreshing.has(id)) return refreshing.get(id);
  if (refreshing.size >= 4) fail('try_later', 429);
  const request = fetchMarket(id)
    .then((observations) =>
      transaction(() => {
        const matched = saveMarketObservations(observations);
        run(
          'INSERT INTO quote_checks(card_id) VALUES(?) ON CONFLICT(card_id) DO UPDATE SET checked=CURRENT_TIMESTAMP',
          id,
        );
        return { matched };
      }),
    )
    .catch(() => fail('price_provider_unavailable', 502))
    .finally(() => refreshing.delete(id));
  refreshing.set(id, request);
  return request;
}
// An opaque or malformed Origin (for example "null") is a foreign origin, not a server error.
function originHost(origin) {
  try {
    return new URL(origin).host;
  } catch {
    return null;
  }
}
async function api(req, res, path, q) {
  const post = req.method === 'POST';
  if (!post && req.method !== 'GET') fail('method', 405);
  if (post && req.headers.origin && originHost(req.headers.origin) !== req.headers.host)
    fail('origin', 403);
  const b = post ? await body(req) : {},
    user = current(req),
    u = user?.id || 0;
  // A queued iOS write belongs to the account that created it, even after cookie expiry.
  if (post && req.headers['x-rarityfolio-owner'] && (!u || String(u) !== req.headers['x-rarityfolio-owner']))
    fail('offline_owner_changed', 409);
  if (path.startsWith('v2/')) return v2(req, res, path.slice(3), q, b, user);
  // Which card detector the scanner loads: the one Spacesnaiper published (server/sdk-models.mjs) or the bundled one.
  if (!post && path === 'scan/detector') return currentModel('card-quad-detector');
  if (post && path === 'start') {
    const moveTo = moveTarget(req);
    return moveTo ? { ...guest(req, res, b), moveTo } : guest(req, res, b);
  }
  // The app's move to a new address (server/site.mjs, public/move.js).
  if (post && path === 'move') return leave(req, user, b);
  if (post && path === 'arrive') return arrive(req, res, b);
  if (post && ['register', 'login'].includes(path))
    return authenticate(req, res, user, b, path === 'register');
  if (post && path === 'handle') return handleFree(req, b);
  if (post && path === 'reset-password') return resetPassword(req, res, b);
  if (post && path === 'password') return changePassword(req, res, user, b);
  if (post && path === 'recovery-code') return rotateRecoveryCode(req, user);
  if (post && path === 'logout') {
    // This device's push subscription stops with the session (audit N03); other devices keep theirs.
    if (u && typeof b.endpoint === 'string' && b.endpoint)
      run('DELETE FROM push_subscriptions WHERE user_id=? AND endpoint=?', u, str(b.endpoint, 1000));
    logout(req, res);
    return { ok: true };
  }
  // Delete the account and everything in it (App Store 5.1.1(v)). A member confirms with the
  // password, a guest (no password) with confirm: true.
  if (post && path === 'account/delete') {
    if (!user) fail('login_required', 401);
    if (user.password) {
      if (typeof b.password !== 'string' || !(await verifySecret(b.password, user.password))) fail('bad_credentials', 401);
    } else if (b.confirm !== true) fail('confirm_required');
    const removed = purgeUser(u);
    forgetGiven(u);
    logout(req, res);
    return { ok: true, removed };
  }
  if (path === 'account/ai-consent') {
    if (!user) fail('login_required', 401);
    return post ? setAiConsent(user, !!b.granted) : { aiConsent: hasAiConsent(u) };
  }
  if (!post && path === 'health') return { app: 'Rarityfolio', ok: one('SELECT 1 n').n === 1 };
  if (!post && path === 'sets')
    return setList(u, q.album ? albumFor(u, int(Number(q.album), 1, Number.MAX_SAFE_INTEGER)) : 0, { withHidden: q.ja === '1' });
  if (!post && path === 'cards') return cardList(u, q);
  if (!post && path === 'history/pokemon') return historyPokemon(q.q);
  if (!post && path === 'card') {
    const c = cardDetail(u, q.id || '');
    refreshRetail(c.id).catch(() => {});
    c.cardmarket = cardmarketInfo(c.id, user); // product, candidates and price range (server/cardmarket.mjs)
    c.liquidity = cardLiquidity(c.id);
    c.shops = shopDirectory({ cardId: c.id, currency: q.currency || 'CZK' });
    return c;
  }
  if (!post && path === 'shops')
    return shopDirectory({
      cardId: q.card || '',
      continent: q.continent || '',
      country: q.country || '',
      currency: q.currency || 'CZK',
    });
  if (!post && path === 'card-quotes')
    return Object.fromEntries(
      pricesForCards(db, [...new Set((q.ids || '').split(',').filter(Boolean))].slice(0, 24)),
    );
  if (!post && path === 'dashboard')
    return { ...dashboard(u), portfolio: portfolioSummary(u, displayCurrency(q.currency)), today: today(u, { member: !!user?.password }) };
  if (!post && path === 'portfolio')
    return portfolioHistory(u, displayCurrency(q.currency), Number(q.days) || 3650);
  if (!post && path === 'card-history') {
    if (!one('SELECT id FROM cards WHERE id=?', str(q.id || '-', 200))) fail('card_not_found', 404);
    return cardHistory(q.id);
  }
  if (!post && path === 'options') return { ...options(u), fx: fxRates() };
  if (!post && path === 'albums') return albumList(u);
  if (!post && path === 'product') return productDetail(str(q.id,200));
  if (!post && path === 'product-page') return productPage(q);
  if (!post && path === 'product-choices') return productChoices(q.compare==='1',q.first||'',q.second||'');
  if (!post && path === 'products') return products(str(q.id || '', 200, false));
  if (!post && path === 'advisor') return advisor(u, q.id || '');
  if (!post && path === 'liquidity') {
    if (q.ids) {
      const ids = String(q.ids).split(',').filter(Boolean).slice(0, 60);
      return Object.fromEntries(liquidityForCards(ids));
    }
    return cardLiquidity(str(q.card || '', 200));
  }
  if (!post && path === 'market-movers') return marketMovers(u, { days: Math.min(90, Math.max(7, Number(q.days) || 30)) });
  if (!post && path === 'lot') return getLot(q.slug || '', u);
  if (!post && path === 'lot-photo') {
    sendLotPhoto(res, q.slug || '');
    return null;
  }
  if (!user) fail('login_required', 401);
  if (post && path === 'lot') return createLot(req, user, b);
  if (!post && path === 'lots') return userLots(u);
  if (post && path === 'lot-delete') return deleteLot(u, b.slug);
  if (post && path === 'cardmarket-pick') return pickCardmarket(user, b);
  if (path === 'journal' || path.startsWith('journal/')) return journalApi(u, post, path.slice(7), q, b);
  if (post && path === 'refresh-prices') {
    const id = str(b.card);
    const [market, retail] = await Promise.allSettled([
      refreshCardPrices(id),
      refreshRetail(id, true),
    ]);
    if (market.status === 'rejected' && !retail.value) throw market.reason;
    return {
      ...(market.value || {}),
      matched: (market.value?.matched || 0) + (retail.value || 0),
      cached: !!market.value?.cached && !retail.value,
    };
  }
  // One reader per game (server/scan-games.mjs): the request's game picks it, a game without one
  // gets no result, and keepGame() drops any card of another game from every answer, so scanning
  // in one collection never detects a card of another.
  const game = activeGame();
  const reader = scanReader(game, String(req.headers['x-collector-game'] || 'pokemon'));
  if (post && path === 'scan') return reader ? keepGame(reader.candidates(b.text, { set: b.set, series: b.series }), game) : [];
  // Device OCR result → { certain, candidates, read }; the AI routes are for members only.
  if (post && path === 'identify')
    // pool: the prints the picture layer found (scan-match "pool"), for the read number to pick from.
    return reader
      ? keepGame(reader.identify(b.text, { pool: Array.isArray(b.pool) ? b.pool.slice(0, 40).map((id) => str(id, 120)) : [] }, { set: b.set || '', series: b.series || '' }), game)
      : emptyIdentify();
  // The image model and the AI reading know only the games whose reader says so (Pokémon).
  // The live view's frame detection is the Pokémon model's (live: true); Magic has the single-card picture layer.
  if ((!reader?.image && path === 'scan-match') || (!reader?.live && path === 'scan-frame')) return post ? fail('scan_model_unavailable', 503) : { enabled: false };
  if (!reader?.ai && (path === 'scan-ai' || path === 'scan-printing')) return post ? fail('scan_ai_unavailable', 503) : { enabled: false, consent: hasAiConsent(u) };
  // AI recognition needs the member's consent (account/ai-consent); without it the scanner uses OCR only.
  if (!post && path === 'scan-ai') return { enabled: aiEnabled() && !!user.password && hasAiConsent(u), consent: hasAiConsent(u) };
  // The visual model (deploy/scan-service): every signed-in session; guests are rate-limited by IP.
  const scanActor = user.password ? u : 'ip:' + clientAddress(req);
  if (!post && path === 'scan-match') return { enabled: await matchHealthy(fetch, game) };
  if (post && path === 'scan-match') return keepGame(await scanMatch(u, b, { rateKey: scanActor, game, picture: reader.picture || null }), game);
  // Live view: every card in a camera frame (corners only; scan-match with crops/quads identifies them).
  if (post && path === 'scan-frame') return scanFrame(u, b, { rateKey: scanActor });
  if (post && path === 'scan-ai') {
    if (!user.password) fail('member_required', 403);
    requireAiConsent(u);
    return keepGame(await aiScan(u, b), game);
  }
  if (post && path === 'scan-printing') {
    if (!user.password) fail('member_required', 403);
    requireAiConsent(u);
    const card = scanCard(str(b.card || '', 200));
    if (!card) fail('card_not_found', 404);
    return keepGame(await aiPrinting(u, b, card), game);
  }
  if (!post && path === 'profile') return profile(user);
  if (!post && path === 'wishlist') return wishlist(u, q);
  if (post && path === 'wishlist') {
    const d = decide(u, b);
    return d;
  }
  if (!post && path === 'wish-count') return { ...wishCount(u), trades: tradesWaiting(u) };
  if (!post && path === 'pack') return packView(u, q.id);
  if (post && path === 'pack') return packAction(u, b);
  if (!post && path === 'unidentified') return unidentified(u, q);
  if (!post && path === 'unidentified-item') return sourceItem(u, q);
  if (post && path === 'assign-source') return assignSource(u, b);
  if (!post && path === 'source-inventory') {
    const reasons = ['matched', 'set', 'language', 'card', 'variant'];
    const page = int(Number(q.page || 1), 1, 100000);
    const status = reasons.includes(q.status) ? q.status : '';
    const predicate =
      'user_id=?' +
      (status === 'matched' ? ' AND qty>remaining' : status ? ' AND remaining>0 AND reason=?' : '');
    const args = status && status !== 'matched' ? [u, status] : [u];
    return {
      summary: all(
        `SELECT reason,count(*) entries,sum(copies) copies FROM (
          SELECT reason,remaining copies FROM external_item_progress WHERE user_id=? AND remaining>0
          UNION ALL SELECT 'matched',qty-remaining FROM external_item_progress WHERE user_id=? AND qty>remaining
        ) GROUP BY reason`,
        u,
        u,
      ),
      cards: one('SELECT count(DISTINCT source_card) n FROM external_items WHERE user_id=?', u).n,
      total: one('SELECT count(*) n FROM external_item_progress WHERE ' + predicate, ...args).n,
      rows: all(
        `SELECT name,set_name,number,label,${status === 'matched' ? 'qty-remaining' : status ? 'remaining' : 'qty'} qty,url,${status === 'matched' ? "'matched'" : 'reason'} AS reason,printing_id,(SELECT card_id FROM printings WHERE id=printing_id) card_id FROM external_item_progress WHERE ` +
          predicate +
          ' ORDER BY name,source_card,source_variant,source_lang LIMIT 50 OFFSET ?',
        ...args,
        (page - 1) * 50,
      ),
      page,
    };
  }
  if (!post && path === 'inventory') return exportInventory(u);
  if (!post && path === 'radar') return radar(u);
  if (!post && path === 'trade') return listings(u);
  if (!post && path === 'grades')
    return all(
      `SELECT g.id,g.company,g.grade,g.certificate,g.photo IS NOT NULL has_photo,g.printing_id,c.id card_id,c.name,p.variant FROM grades g JOIN printings p ON p.id=g.printing_id JOIN cards c ON c.id=p.card_id WHERE g.user_id=? ORDER BY g.id DESC`,
      u,
    );
  if (!post && path === 'grade-photo') {
    const pic = one('SELECT mime,photo FROM grades WHERE user_id=? AND id=?', u, q.id || '');
    if (!pic?.photo) fail('not_found', 404);
    res.writeHead(200, { 'Content-Type': pic.mime, 'Cache-Control': 'no-store' });
    res.end(Buffer.from(pic.photo));
    return;
  }
  if (post && path === 'profile') {
    if (!knownLang(b.lang)) fail('invalid_language');
    run(
      'UPDATE users SET lang=?,visible=? WHERE id=?',
      b.lang,
      Number(!!user.password && !!b.visible),
      u,
    );
    return profile(current(req));
  }
  if (post && path === 'album') {
    const name = str(b.name, 70);
    if (one('SELECT id FROM albums WHERE user_id=? AND name=?', u, name)) fail('album_exists', 409);
    return {
      id: Number(run('INSERT INTO albums(user_id,name) VALUES(?,?)', u, name).lastInsertRowid),
    };
  }
  if (post && path === 'album-rename') return renameAlbum(u, b);
  if (post && path === 'album-delete') return deleteAlbum(u, b);
  if (post && path === 'remove-printing')
    return transaction(() => {
      const album = albumFor(u, int(b.album, 1, Number.MAX_SAFE_INTEGER)),
        pid = str(b.printing, 500),
        expected = int(b.expected, 1, 999999);
      const n =
        one(
          'SELECT qty FROM holdings WHERE user_id=? AND album_id=? AND printing_id=?',
          u,
          album,
          pid,
        )?.qty || 0;
      if (n !== expected) fail('assignment_changed', 409);
      changeQuantity(u, pid, album, -n);
      return { ok: true };
    });
  if (post && path === 'holding') {
    const key = str(b.key, 100),
      payload = JSON.stringify([b.printing, b.album || null, b.delta]);
    return transaction(() => {
      const prev = one('SELECT request FROM ops WHERE user_id=? AND key=?', u, key);
      if (prev) {
        if (prev.request !== payload) fail('conflict', 409);
        return { ok: true };
      }
      changeQuantity(u, str(b.printing, 500), albumFor(u, b.album), int(b.delta, -999999, 999999));
      run('INSERT INTO ops VALUES(?,?,?)', u, key, payload);
      return { ok: true };
    });
  }
  if (post && path === 'note') {
    const id = str(b.card);
    if (!one('SELECT id FROM cards WHERE id=?', id)) fail('card_not_found', 404);
    run(
      'INSERT INTO notes VALUES(?,?,?) ON CONFLICT(user_id,card_id) DO UPDATE SET note=excluded.note',
      u,
      id,
      str(b.note, 4000, false),
    );
    return { ok: true };
  }
  if (post && path === 'watch') return watch(u, b);
  if (post && path === 'grade') {
    const p = str(b.printing, 500),
      company = str(b.company, 60),
      cert = str(b.certificate, 150);
    if (
      quantity(u, p) <=
      one('SELECT count(*) n FROM grades WHERE user_id=? AND printing_id=?', u, p).n
    )
      fail('graded_copy', 409);
    if (
      one('SELECT id FROM grades WHERE user_id=? AND company=? AND certificate=?', u, company, cert)
    )
      fail('certificate_exists', 409);
    const bytes = photo(b.photo, b.mime);
    return {
      id: Number(
        run(
          'INSERT INTO grades(user_id,printing_id,company,grade,certificate,photo,mime) VALUES(?,?,?,?,?,?,?)',
          u,
          p,
          company,
          str(b.grade, 30),
          cert,
          bytes,
          bytes ? b.mime : null,
        ).lastInsertRowid,
      ),
    };
  }
  if (post && path === 'ungrade') {
    run('DELETE FROM grades WHERE user_id=? AND id=?', u, b.id);
    return { ok: true };
  }
  if (post && ['listing', 'propose', 'settle'].includes(path)) {
    if (!user.password) fail('member_required', 403);
    if (path === 'listing') return listing(u, b);
    if (path === 'propose') return propose(u, b);
    return settle(u, b);
  }
  if (path.startsWith('admin/')) {
    if (!profile(user).admin) fail('forbidden', 403);
    if (!post && path === 'admin/imports')
      return all('SELECT * FROM imports ORDER BY id DESC LIMIT 50').map((j) => ({
        ...j,
        report: JSON.parse(j.report),
      }));
    if (!post && path === 'admin/reviews')
      return all(
        "SELECT * FROM reviews WHERE state='open' ORDER BY id LIMIT 50 OFFSET ?",
        Math.min(1000000, Math.max(0, Math.floor(Number(q.offset)) || 0)),
      );
    if (post && path === 'admin/import') return importRows(b.source, b.rows);
    if (post && path === 'admin/resolve') return resolveReview(b.id, str(b.target, 500));
    if (post && path === 'admin/price') {
      priceRow(b);
      return { ok: true };
    }
    if (post && path === 'admin/shop-feed') return configureShopFeed(b);
    if (post && path === 'admin/sync-shops')
      return b.id ? syncShopFeed(b.id) : syncAllConfiguredShops();
  }
  fail('not_found', 404);
}
function fileIn(base, rel) {
  const name = resolve(base, '.' + rel);
  return name.startsWith(base + sep) && existsSync(name) && statSync(name).isFile() ? name : null;
}
/** Resolves a static path. The former /v2/ edition is part of the app at /: /v2/sw.js is a
 * worker that retires the old one, everything else under /v2 redirects to the same path at /
 * (the browser keeps the #screen). Returns null after sending a redirect. */
function staticFile(res, pathname) {
  let rel;
  if (pathname === '/move') return fileIn(assets, '/index.html');
  try {
    rel = decodeURIComponent(pathname);
  } catch {
    fail('bad_request', 400);
  }
  if (rel.includes('\0')) fail('bad_request', 400);
  if (rel !== '/v2' && !rel.startsWith('/v2/')) {
    const name = fileIn(assets, rel === '/' ? '/index.html' : rel);
    if (!name) fail('not_found', 404);
    return name;
  }
  if (rel === '/v2/sw.js') return fileIn(assets, '/v2-retired-sw.js');
  const inner = rel.slice(3) || '/';
  res.writeHead(301, { Location: /^\/[\w./-]*$/.test(inner) && !inner.startsWith('//') && !inner.includes('..') ? inner : '/' });
  res.end();
  return null;
}
const server = createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data: blob:; connect-src 'self' https://musicbrainz.org; media-src 'self' blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
  );
  try {
    const uri = new URL(req.url, 'http://localhost');
    // Admin-only screenshot review (server/screenreview.mjs, docs/screenreview.md).
    if (await screenreview(req, res, uri)) return;
    if (uri.pathname.startsWith('/api/')) {
      const path = uri.pathname.slice(5);
      // A collector's POST is one change of the history (Historie změn).
      // Japanese cards switched on in this browser (public/ui.js jpOn) → X-Pokelandia-Jp: 1.
      // The active card game (X-Collector-Game: mtg, Pokémon without it) keeps the catalogue inside it.
      const data = await withLanguages(
        req.headers['x-pokelandia-jp'] === '1',
        () => journaled(req, res, path, () => api(req, res, path, Object.fromEntries(uri.searchParams))),
        String(req.headers['x-collector-game'] || 'pokemon'),
      );
      if (!res.writableEnded) send(res, 200, data);
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') fail('method', 405);
    if (redirectMoved(req, res, uri)) return;
    // Landing page for browsers that have not opened the app yet, and the way from it into the app.
    if (uri.pathname === '/app') {
      res.writeHead(302, { Location: '/', 'Set-Cookie': APP_COOKIE, 'Cache-Control': 'no-store' });
      res.end();
      return;
    }
    if (uri.pathname === '/welcome' || (uri.pathname === '/' && wantsLanding(req))) {
      const html = landingPage(landingLang(req, uri.searchParams), { member: !!current(req)?.password });
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-cache', Vary: 'Cookie, Accept-Language' });
      res.end(req.method === 'HEAD' ? undefined : html);
      return;
    }
    // Privacy Policy and Terms of Use (data/legal, server/legal.mjs).
    if (/^\/(privacy|terms|support)\/?$/.test(uri.pathname)) {
      const html = legalPage(uri.pathname.replace(/\//g, ''));
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(req.method === 'HEAD' ? undefined : html);
      return;
    }
    // Shareable collector profile & public lot pages: app shell with OpenGraph preview tags.
    if (/^\/u\/[^/]+\/?$/.test(uri.pathname)) {
      const page = collectorPage(uri.pathname, req, current(req)?.id || 0);
      res.writeHead(page.status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'private, no-store', Vary: 'Cookie' });
      res.end(req.method === 'HEAD' ? undefined : page.html);
      return;
    }
    // Výloha: an own collection shared by a secret link (server/showcase.mjs), never indexed.
    if (/^\/s\/[A-Za-z0-9_-]{16,32}\/?$/.test(uri.pathname)) {
      const page = showcasePage(uri.pathname);
      res.writeHead(page.status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer' });
      res.end(req.method === 'HEAD' ? undefined : page.html);
      return;
    }
    if (/^\/lot\/[a-zA-Z0-9_-]{4,24}\/?$/.test(uri.pathname)) {
      const page = lotPage(uri.pathname, req);
      res.writeHead(page.status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(req.method === 'HEAD' ? undefined : page.html);
      return;
    }
    // A model synced from Spacesnaiper, named by its SHA-256, so it never changes under its address.
    const sdkModel = /^\/sdk-models\/([0-9a-f]{64})\.onnx$/.exec(uri.pathname);
    if (sdkModel) {
      const file = modelPath(sdkModel[1]);
      if (!existsSync(file)) fail('not_found', 404);
      const size = statSync(file).size;
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': size, 'Cache-Control': 'public,max-age=31536000,immutable' });
      if (req.method === 'HEAD') res.end();
      else createReadStream(file).on('error', () => res.destroy()).pipe(res);
      return;
    }
    // A card picture taken down for a rights holder (server/takedown.mjs) is gone for old addresses too.
    if (blockedAsset(uri.pathname)) fail('not_found', 404);
    const name = staticFile(res, uri.pathname);
    if (!name) return;
    const st = statSync(name);
    const etag = `W/"${st.size.toString(16)}-${Math.trunc(st.mtimeMs).toString(16)}"`;
    const isScanAsset = name.includes('/assets/scan/') || name.includes('/assets/ocr/');
    const cacheHeader = isScanAsset
      ? 'public,max-age=604800'
      : name.includes('/assets/')
        ? 'public,max-age=86400'
        : 'no-cache';
    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, { ETag: etag, 'Cache-Control': cacheHeader });
      res.end();
      return;
    }
    res.writeHead(200, {
      'Content-Type': mime[extname(name)] || 'application/octet-stream',
      'Content-Length': st.size,
      ETag: etag,
      'Cache-Control': cacheHeader,
    });
    if (req.method === 'HEAD') res.end();
    else
      createReadStream(name)
        .on('error', () => res.destroy())
        .pipe(res);
  } catch (e) {
    if (!e.status) {
      const id = randomUUID();
      console.error(id, e);
      if (!res.headersSent) send(res, 500, { error: 'internal', id });
    } else {
      // What a collector tried and the server refused: the action and the reason code, never who or what.
      if (process.env.NODE_ENV === 'production' && req.method === 'POST' && /^\/api\/[a-z0-9/-]+$/i.test(req.url) && /^[a-z0-9_]+$/.test(e.message))
        console.log('refused', req.url.slice(5), e.status, e.message);
      if (!res.headersSent) send(res, e.status, { error: e.message });
    }
  }
});
if (process.env.NODE_ENV === 'production') {
  scheduleModelSync();
  setTimeout(() => checkWishes().catch(console.error), 30000).unref();
  setInterval(() => checkWishes().catch(console.error), 300000).unref();
  // Daily market prices and collection value snapshots (TCGCSV publishes one build per day).
  const daily = async () => {
    // One source failing must not stop the others nor the day's value snapshots (audit M06):
    // they then use the last known price.
    await refreshPortfolioFx().catch((e) => console.error('fx', e));
    const result = await refreshLive().catch((e) => ({ failed: e.message }));
    // Cardmarket EUR references; a failed download must not stop the TCGplayer refresh.
    const cardmarket = await refreshCardmarket().catch((e) => ({ failed: e.message }));
    const mtg = mtgEnabled() ? await refreshMtgPrices().catch((e) => ({ failed: e.message })) : { skipped: 'off' };
    const ygo = ygoEnabled()
      ? {
          cardmarket: await refreshYgoPrices().catch((e) => ({ failed: e.message })),
          tcgplayer: await refreshYgoTcg().catch((e) => ({ failed: e.message })),
        }
      : { skipped: 'off' };
    const op = opEnabled() ? await refreshOpPrices().catch((e) => ({ failed: e.message })) : { skipped: 'off' };
    const shops = await syncAllConfiguredShops().catch((e) => ({ failed: e.message }));
    let users = null;
    try {
      users = snapshotAll();
    } catch (e) {
      console.error('snapshots', e);
    }
    // Own collections and coins: one value point per day for the Hodnota chart (space_snapshots).
    try {
      snapshotSpaces();
    } catch (e) {
      console.error('space snapshots', e);
    }
    console.log('market refresh', JSON.stringify(result), 'cardmarket', JSON.stringify(cardmarket), 'mtg', JSON.stringify(mtg), 'ygo', JSON.stringify(ygo), 'op', JSON.stringify(op), 'shops', JSON.stringify(shops), 'snapshots', users);
    await warmSeries();
  };
  setTimeout(() => daily().catch(console.error), 60000).unref();
  setInterval(() => daily().catch(console.error), 6 * 3600000).unref();
}
server.listen(port, process.env.HOST || '127.0.0.1', () => {
  watchNewAddress();
  resumePreviews();
  // The first /api/options of a game scans its whole catalogue (~4 s for Magic): do it before a visitor does.
  const warm = () => warmOptions(['pokemon', ...String(process.env.RARITYFOLIO_GAMES || '').split(',').map((g) => g.trim())]);
  setTimeout(warm, 15000).unref();
  setInterval(warm, 5.5 * 3600000).unref();
  console.log('Rarityfolio http://' + server.address().address + ':' + server.address().port);
  // A large price archive is imported after start-up in batches.
  // Then the members' value series are prepared in the background (also batched).
  importHistoryFile()
    .then((n) => n && console.log('price history', n, 'change points'))
    .then(() => warmSeries())
    .catch(console.error);
});
