// Live Market Hub: unified filterable & sortable offers feed (e-shops + P2P collectors),
// marketplace coverage counts & affiliate-ready links (Cardmarket, TCGplayer, eBay, bazaars),
// public lots, continental shops, and an external VPS scraper/API ingest endpoint.
import { offerWriter } from '../market-data.mjs';
import { timingSafeEqual } from 'node:crypto';
import { db, one, all, run, str, fail, transaction, gameVisible, activeGame } from '../db.mjs';
import { profile } from '../auth.mjs';
import { register } from './routes.mjs';
import { shopDirectory, buildShopSearchUrl } from '../shops.mjs';
import { ebayEnabled } from '../ebay.mjs';
import { convert } from './value.mjs';
import { decorateOutboundUrl, outboundLink, getIngestToken } from '../affiliate.mjs';
import { hiddenFor } from './safety.mjs';
import { placeOf } from './market-geo.mjs';
import { free } from './trades.mjs';
import { withTerms, sealedOffers } from './offer-terms.mjs';
import { COUNTRIES } from '../../public/v2-geo.js';
import { bazaarLinks, ebaySite, cardmarketLang, countryFromLang, BAZAARS } from '../bazaars.mjs';
import { searchEbayListings } from '../ebay.mjs';

const VALID_CONDS = new Set(['MT', 'NM', 'EX', 'GD', 'LP', 'PL', 'PO']);
const VALID_CONTS = new Set(['EU', 'NA', 'ASIA', 'OC']);

function safeTokenMatch(given, expected) {
  if (!given || !expected) return false;
  const a = Buffer.from(given),
    b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function refCzkMap(printingIds) {
  if (!printingIds.length) return new Map();
  const rows = all(
    `SELECT printing_id, amount, currency FROM prices
     WHERE printing_id IN (SELECT value FROM json_each(?)) AND currency IN ('USD','EUR') AND amount > 0
     ORDER BY currency='EUR' DESC, observed DESC, id DESC`,
    JSON.stringify([...new Set(printingIds)]),
  );
  const map = new Map();
  for (const r of rows) {
    if (map.has(r.printing_id)) continue;
    const czk = convert(r.amount, r.currency, 'CZK');
    if (czk != null && czk > 0) map.set(r.printing_id, Math.round(czk));
  }
  return map;
}

/** Search words and catalogue paths of the marketplaces per game (Cardmarket and TCGplayer product lines). */
const MARKET_GAMES = {
  pokemon: { word: 'pokemon', cardmarket: 'Pokemon', tcgplayer: 'pokemon' },
  mtg: { word: 'mtg', cardmarket: 'Magic', tcgplayer: 'magic' },
  ygo: { word: 'yugioh', cardmarket: 'YuGiOh', tcgplayer: 'yugioh' },
  op: { word: 'one piece', cardmarket: 'OnePiece', tcgplayer: 'one-piece-card-game' },
};
function marketHub(q, viewer = 0) {
  // Blocked (either way) and suspended collectors never appear (server/v2/safety.mjs).
  const hidden = hiddenFor(viewer);
  const term = String(q.q || '').trim().slice(0, 80);
  const cont = String(q.continent || '').toUpperCase();
  const channel = ['all', 'shops', 'p2p'].includes(String(q.channel || 'all')) ? String(q.channel || 'all') : 'all';
  const condFilter = VALID_CONDS.has(String(q.condition || '').toUpperCase()) ? String(q.condition).toUpperCase() : '';
  const sort = ['deal', 'price_asc', 'price_desc', 'newest'].includes(String(q.sort || '')) ? String(q.sort) : 'deal';
  const minCzk = Number(q.minCzk) > 0 ? Math.round(Number(q.minCzk)) : 0;
  const maxCzk = Number(q.maxCzk) > 0 ? Math.round(Number(q.maxCzk)) : 0;
  const hasTerm = term.length >= 2;
  const like = hasTerm ? '%' + term.toLowerCase().replace(/[\\%_]/g, '\\$&') + '%' : '';

  // 1. Live shop stock offers (Cardpeak CZ + any synced EU/NA/ASIA feeds or VPS scraper pushes within 72h).
  const rawShopOffers =
    channel === 'p2p'
      ? []
      : all(
          `SELECT o.source, o.seller, o.sku, o.amount, o.currency, o.condition, o.observed,
                  COALESCE(m.shop_id, rs.id, '') shop_id,
                  COALESCE(m.continent, rs.continent, 'EU') continent,
                  COALESCE(m.country, rs.country, 'CZ') country,
                  p.id printing_id, p.variant, p.edition,
                  c.id card_id, c.name, c.number, c.image,
                  s.code, s.name set_name
           FROM seller_offers o
           JOIN printings p ON p.id=o.printing_id
           JOIN illustrated_cards c ON c.id=p.card_id
           JOIN sets s ON s.id=c.set_id
           LEFT JOIN seller_offer_meta m ON m.source=o.source
           LEFT JOIN retail_shops rs ON rs.name=o.seller
           WHERE o.available=1 AND julianday(o.observed)>=julianday('now','-72 hours') AND lang_hidden(o.printing_id)=0
             ${hasTerm ? "AND (lower(c.name) LIKE ? ESCAPE '\\' OR lower(s.code)=lower(?) OR ltrim(c.number,'0')=ltrim(?,'0') OR lower(o.seller) LIKE ? ESCAPE '\\')" : ''}
           ORDER BY o.observed DESC,o.source`,
          ...(hasTerm ? [like, term, term, like] : []),
        );

  // 2. Public P2P collector offers (listings kind='offer').
  const rawP2p = (
    channel === 'shops'
      ? []
      : all(
          `SELECT l.user_id, l.printing_id, l.qty, u.handle,
                  r.continent continent,
                  r.country country,
                  p.variant, p.edition,
                  c.id card_id, c.name, c.number, c.image,
                  s.code, s.name set_name
           FROM listings l
           JOIN users u ON u.id=l.user_id
           LEFT JOIN user_regions r ON r.user_id=u.id
           JOIN printings p ON p.id=l.printing_id
           JOIN illustrated_cards c ON c.id=p.card_id
           JOIN sets s ON s.id=c.set_id
           WHERE l.kind='offer' AND u.visible=1 AND u.password IS NOT NULL AND lang_hidden(l.printing_id)=0
             ${hasTerm ? "AND (lower(c.name) LIKE ? ESCAPE '\\' OR lower(s.code)=lower(?) OR ltrim(c.number,'0')=ltrim(?,'0') OR lower(u.handle) LIKE ? ESCAPE '\\')" : ''}
           ORDER BY l.user_id,l.printing_id`,
          ...(hasTerm ? [like, term, term, like] : []),
        )
  )
    .filter((o) => !hidden.has(o.user_id))
    // Graded or promised copies are not on offer (as on the profile).
    .map((o) => ({ ...o, qty: Math.min(o.qty, free(o.user_id, o.printing_id)) }))
    .filter((o) => o.qty > 0);

  // Market reference prices in CZK for deal calculation & P2P valuation.
  const refMap = refCzkMap([
    ...rawShopOffers.map((o) => o.printing_id),
    ...rawP2p.map((o) => o.printing_id),
  ]);

  const normalizedShops = rawShopOffers.map((o) => {
    const czkRaw = convert(o.amount, o.currency, 'CZK');
    const czk = czkRaw != null ? Math.round(czkRaw) : null;
    const marketCzk = refMap.get(o.printing_id) ?? null;
    const dealPct = czk && marketCzk ? Math.round((czk / marketCzk - 1) * 100) : null;
    const buy = /^https?:\/\//i.test(o.source)
      ? outboundLink(o.source, { shopId: o.shop_id })
      : null;
    return {
      channel: 'shop',
      source: o.source,
      buyUrl: buy?.url || null,
      partner: !!buy?.partner,
      seller: o.seller,
      shop_id: o.shop_id || null,
      continent: o.continent,
      country: o.country,
      card_id: o.card_id,
      printing_id: o.printing_id,
      name: o.name,
      number: o.number,
      code: o.code,
      set_name: o.set_name,
      image: o.image,
      variant: [o.variant, o.edition].filter(Boolean).join(' · '),
      // Unknown stays unknown (audit M05): no condition means none, not NM.
      condition: o.condition || null,
      qty: 1,
      amount: o.amount,
      currency: o.currency,
      czk,
      marketCzk,
      dealPct,
      observed: o.observed,
    };
  });

  const normalizedP2p = withTerms(rawP2p).map((o) => {
    const marketCzk = refMap.get(o.printing_id) ?? null;
    return {
      kind: 'card',
      channel: 'p2p',
      userId: o.user_id,
      handle: o.handle,
      isDemo: o.handle === 'demo-trader',
      seller: '@' + o.handle,
      continent: o.continent,
      country: o.country,
      card_id: o.card_id,
      printing_id: o.printing_id,
      name: o.name,
      number: o.number,
      code: o.code,
      set_name: o.set_name,
      image: o.image,
      variant: [o.variant, o.edition].filter(Boolean).join(' · '),
      // What the collector left out (price, condition, without a profile place the region) stays
      // empty instead of looking like the seller's data (audit M05). marketCzk is only the market
      // estimate of the printing, shown as such.
      condition: o.condition,
      photo: o.photo,
      ask_amount: o.ask_amount,
      ask_currency: o.ask_currency,
      ask_czk: o.ask_czk,
      qty: o.qty,
      amount: o.ask_amount,
      currency: o.ask_currency,
      czk: o.ask_czk,
      marketCzk,
      dealPct: o.ask_czk && marketCzk ? Math.round((o.ask_czk / marketCzk - 1) * 100) : null,
      observed: null,
    };
  });

  // Sealed products of collectors, in the same list as their cards.
  const sealed = (channel === 'shops' ? [] : sealedOffers(viewer, { term: hasTerm ? term : '', limit: 1000 })).map((o) => ({
    kind: 'sealed',
    channel: 'p2p',
    userId: o.user_id,
    handle: o.handle,
    seller: '@' + o.handle,
    continent: o.place?.continent || null,
    country: o.place?.country || null,
    product_id: o.product_id,
    type: o.type,
    name: o.name,
    code: o.code,
    image: o.image,
    condition: null,
    photo: null,
    ask_amount: o.ask_amount,
    ask_currency: o.ask_currency,
    ask_czk: o.ask_czk,
    qty: o.qty,
    amount: o.ask_amount,
    currency: o.ask_currency,
    czk: o.ask_czk,
    marketCzk: null,
    dealPct: null,
    observed: null,
  }));

  const filterFn = (o) => {
    if (cont && cont !== 'ALL' && o.continent !== cont) return false;
    if (condFilter && String(o.condition || '').toUpperCase() !== condFilter) return false;
    if (minCzk && (o.czk == null || o.czk < minCzk)) return false;
    if (maxCzk && (o.czk == null || o.czk > maxCzk)) return false;
    return true;
  };

  const sortFn = (a, b) => {
    if (sort === 'price_asc') return (a.czk ?? 1e12) - (b.czk ?? 1e12);
    if (sort === 'price_desc') return (b.czk ?? -1) - (a.czk ?? -1);
    if (sort === 'newest') return String(b.observed || '').localeCompare(String(a.observed || '')) || (a.czk ?? 1e12) - (b.czk ?? 1e12);
    // 'deal': biggest discount below market first, then priced offers, then cheapest.
    const da = a.dealPct != null ? a.dealPct : 999;
    const db = b.dealPct != null ? b.dealPct : 999;
    return da - db || (a.czk ?? 1e12) - (b.czk ?? 1e12);
  };

  const offerId = o => o.channel === 'shop' ? 'shop:'+o.source : 'p2p:'+o.userId+':'+(o.printing_id || o.product_id);
  const matching = [...normalizedShops,...normalizedP2p,...sealed].filter(filterFn)
    .sort((a,b) => sortFn(a,b) || offerId(a).localeCompare(offerId(b),'en'));
  const pageSize = 60;
  const pages = Math.max(1,Math.ceil(matching.length/pageSize));
  const page = Math.min(pages,Math.max(1,Math.trunc(Number(q.page)) || 1));
  const offers = matching.slice((page-1)*pageSize,page*pageSize);
  const shopOffers = offers.filter(o => o.channel === 'shop');

  // 3. Real marketplace coverage counts (Cardmarket EUR, TCGplayer USD, active shop stock).
  const cmCount = hasTerm
    ? one(
        `SELECT count(DISTINCT pr.card_id) n
         FROM prices p JOIN printings pr ON pr.id=p.printing_id JOIN cards c ON c.id=pr.card_id JOIN sets s ON s.id=c.set_id
         WHERE p.currency='EUR' AND p.amount>0 AND ${gameVisible('c.id')} AND (lower(c.name) LIKE ? ESCAPE '\\' OR lower(s.code)=lower(?))`,
        like,
        term,
      ).n
    : one("SELECT count(DISTINCT printing_id) n FROM prices WHERE currency='EUR' AND amount>0 AND lang_hidden(printing_id)=0").n;

  const tcgCount = hasTerm
    ? one(
        `SELECT count(DISTINCT pr.card_id) n
         FROM prices p JOIN printings pr ON pr.id=p.printing_id JOIN cards c ON c.id=pr.card_id JOIN sets s ON s.id=c.set_id
         WHERE p.currency='USD' AND p.amount>0 AND ${gameVisible('c.id')} AND (lower(c.name) LIKE ? ESCAPE '\\' OR lower(s.code)=lower(?))`,
        like,
        term,
      ).n
    : one("SELECT count(DISTINCT printing_id) n FROM prices WHERE currency='USD' AND amount>0 AND lang_hidden(printing_id)=0").n;

  const shopTotal = matching.filter(o => o.channel === 'shop').length;
  const p2pListings = matching.length - shopTotal;

  const matchedCards = hasTerm
    ? all(
        `SELECT c.id, c.name, c.number, c.image, s.code, s.name set_name,
                (SELECT p.amount FROM prices p JOIN printings pr ON pr.id=p.printing_id WHERE pr.card_id=c.id AND p.currency='EUR' AND p.amount>0 ORDER BY p.observed DESC, p.id DESC LIMIT 1) eur,
                (SELECT p.seller FROM prices p JOIN printings pr ON pr.id=p.printing_id WHERE pr.card_id=c.id AND p.currency='EUR' AND p.seller LIKE 'https://www.cardmarket.com/%' ORDER BY p.observed DESC, p.id DESC LIMIT 1) cm_url,
                (SELECT p.amount FROM prices p JOIN printings pr ON pr.id=p.printing_id WHERE pr.card_id=c.id AND p.currency='USD' AND p.amount>0 ORDER BY p.observed DESC, p.id DESC LIMIT 1) usd
         FROM illustrated_cards c JOIN sets s ON s.id=c.set_id
         WHERE ${gameVisible('c.id')} AND (lower(c.name) LIKE ? ESCAPE '\\' OR lower(s.code)=lower(?))
         ORDER BY coalesce(eur, usd, 0) DESC, s.released DESC
         LIMIT 8`,
        like,
        term,
      )
    : [];

  // The marketplaces search the game of the collection on screen (Magic, Yu-Gi-Oh! and One Piece went to Pokémon).
  const game = MARKET_GAMES[activeGame()] ? activeGame() : 'pokemon';
  const g = MARKET_GAMES[game];
  const qEnc = encodeURIComponent(hasTerm ? term : g.word);
  // Where the user buys: the country picked on the page, the profile's place, or a guess from the
  // language. Without one (English, no place) every marketplace is shown and no local bazaars.
  const lang = String(q.lang || '').toLowerCase();
  const picked = String(q.country || '').toUpperCase();
  const country = COUNTRIES[picked] ? picked : picked === 'ALL' ? '' : placeOf(viewer)?.country || countryFromLang(lang);
  const region = country ? COUNTRIES[country]?.continent || '' : '';
  const eb = ebaySite(country, region);
  const ebayQ = encodeURIComponent(hasTerm ? term + ' ' + g.word : g.word);
  const ebayUrl = (sold) =>
    `https://${eb.host}/sch/i.html?_nkw=${ebayQ}${eb.category ? '&_sacat=183454' : ''}` +
    (sold ? '&LH_Sold=1&LH_Complete=1&_sop=13' : '&_sop=15');
  const cardmarket = {
    id: 'cardmarket',
    name: 'Cardmarket',
    region: 'EU',
    kind: 'marketplace',
    count: cmCount,
    countLabelCs: hasTerm ? 'karet v katalogu s EUR cenou' : 'tisků s denní EUR cenou',
    countLabelEn: hasTerm ? 'matching cards with EUR price' : 'printings with daily EUR price',
    ...outboundLink(
      hasTerm
        ? `https://www.cardmarket.com/${cardmarketLang(lang)}/${g.cardmarket}/Products/Search?searchString=${qEnc}`
        : `https://www.cardmarket.com/${cardmarketLang(lang)}/${g.cardmarket}/Products/Singles`,
      { platform: 'cardmarket' },
    ),
    badgeCs: 'Denní ceny EU',
    badgeEn: 'Daily EU guide',
  };
  const tcgplayer = {
    id: 'tcgplayer',
    name: 'TCGplayer',
    region: 'NA',
    kind: 'marketplace',
    count: tcgCount,
    countLabelCs: hasTerm ? 'karet s USD tržní cenou' : 'tisků s denní USD cenou',
    countLabelEn: hasTerm ? 'matching cards with USD market' : 'printings with daily USD market',
    ...outboundLink(
      `https://www.tcgplayer.com/search/${g.tcgplayer}/product?productLineName=${g.tcgplayer}&q=${qEnc}&view=grid`,
      { platform: 'tcgplayer' },
    ),
    badgeCs: 'Denní trh US',
    badgeEn: 'Daily US market',
  };
  const ebay = {
    id: 'ebay',
    name: eb.name,
    region: country || 'GLOBAL',
    kind: 'auction',
    count: null,
    countLabelCs: ebayEnabled() ? 'Aukce i Kup teď, nabídky načteme přes oficiální API' : 'Aukce i Kup teď',
    countLabelEn: ebayEnabled() ? 'Auctions and Buy It Now, listings via the official API' : 'Auctions and Buy It Now',
    ...outboundLink(ebayUrl(false), { platform: 'ebay' }),
    soldUrl: decorateOutboundUrl(ebayUrl(true), { platform: 'ebay' }),
    live: ebayEnabled() && hasTerm ? { marketplace: eb.marketplace, site: eb.host.replace(/^www\./, '') } : null,
    badgeCs: 'Aukce',
    badgeEn: 'Auctions',
  };
  const links = bazaarLinks(country, game, hasTerm ? term : '');
  const bazaars = links.length
    ? {
        id: 'bazaars',
        name: links.map((l) => l.name).join(' · '),
        region: country,
        kind: 'bazaar',
        count: null,
        countLabelCs: 'Inzeráty sběratelů ve tvé zemi, hledání v jazyce webu',
        countLabelEn: "Collectors' classifieds in your country, searched in the site's language",
        links,
        badgeCs: 'Bazary',
        badgeEn: 'Classifieds',
      }
    : null;
  // Cardmarket sells within Europe and TCGplayer within North America: elsewhere they would only
  // send the user to a shop that does not ship to them.
  const platforms = [
    ...(!region || region === 'EU' ? [cardmarket] : []),
    ...(!region || region === 'NA' ? [tcgplayer] : []),
    ebay,
    ...(bazaars ? [bazaars] : []),
  ];
  const market = {
    country,
    region,
    bazaarCountries: Object.keys(BAZAARS),
  };

  // 4. Public collector sale/trade lots from lot_shares (enriched with card thumbnails).
  const rawLots = all(
    `SELECT l.slug, l.user_id, l.title, l.mode, l.currency, l.pct, l.asking, l.items, l.views, l.created, u.handle
     FROM lot_shares l JOIN users u ON u.id=l.user_id
     WHERE l.user_id NOT IN (SELECT value FROM json_each(?)) ORDER BY l.created DESC,l.slug LIMIT 8`, JSON.stringify([...hidden]),
  );
  const parsedLots = rawLots.map((l) => {
    let items = [];
    try {
      items = JSON.parse(l.items || '[]');
    } catch {}
    return { ...l, parsedItems: items };
  });
  const lotCardIds = [...new Set(parsedLots.flatMap((l) => l.parsedItems.slice(0, 4).map((x) => x.card_id).filter(Boolean)))];
  const lotImgMap = lotCardIds.length
    ? new Map(
        all(
          'SELECT id, image FROM illustrated_cards WHERE id IN (SELECT value FROM json_each(?))',
          JSON.stringify(lotCardIds),
        ).map((r) => [r.id, r.image]),
      )
    : new Map();
  const lots = parsedLots.map((l) => ({
    slug: l.slug,
    title: l.title,
    mode: l.mode,
    currency: l.currency,
    pct: l.pct,
    asking: l.asking,
    count: l.parsedItems.reduce((s, x) => s + (Number(x.qty) || 1), 0),
    preview: l.parsedItems.slice(0, 4).map((x) => ({
      name: x.name,
      image: x.image || lotImgMap.get(x.card_id) || null,
    })),
    handle: l.handle,
    views: l.views,
    created: l.created,
  }));

  // 5. Continental shops directory with affiliate-ready search links filled for `q`.
  const dir = shopDirectory({ continent: cont === 'ALL' ? '' : cont });
  const searchTemplates = new Map(
    all('SELECT id, search_url FROM retail_shops WHERE enabled=1').map((r) => [r.id, r.search_url]),
  );
  const shops = dir.shops.map((s) => {
    const rawHref = hasTerm
      ? buildShopSearchUrl(searchTemplates.get(s.id) || '', { name: term, number: '', code: '' }) || s.site_url
      : s.site_url;
    const link = outboundLink(rawHref, { shopId: s.id });
    return {
      ...s,
      searchHref: link.url,
      partner: link.partner,
    };
  });

  return {
    q: term,
    filters: { continent: cont || 'ALL', channel, condition: condFilter || 'ALL', sort, minCzk, maxCzk },
    page, pages, total:matching.length,
    summary: { p2pListings, shopTotal, cmCount, tcgCount, lots: lots.length, shown: offers.length },
    platforms,
    market,
    matchedCards,
    offers,
    shopOffers,
    lots,
    continents: dir.continents,
    shops,
  };
}

/**
 * Live eBay listings of the user's eBay site for a search, through the official Browse API only
 * (no scraping of any bazaar). Each listing links back to eBay; the price stays in its own
 * currency and the page converts it. Costs one call of the daily quota per uncached search.
 */
async function marketEbay(q, u) {
  const term = String(q.q || '').trim().slice(0, 80);
  if (term.length < 2) fail('invalid_choice');
  const game = MARKET_GAMES[activeGame()] ? activeGame() : 'pokemon';
  const picked = String(q.country || '').toUpperCase();
  const country = COUNTRIES[picked] ? picked : placeOf(u)?.country || countryFromLang(q.lang);
  const eb = ebaySite(country, COUNTRIES[country]?.continent || '');
  const r = await searchEbayListings({ u, marketplace: eb.marketplace, category: eb.category, q: term + ' ' + MARKET_GAMES[game].word });
  return {
    ...r,
    site: eb.host.replace(/^www\./, ''),
    items: r.items.map((x) => ({ ...x, ...outboundLink(x.url, { platform: 'ebay' }) })),
  };
}

/**
 * External VPS scraper / feed ingest API: POST /api/v2/ingest-offers
 * Auth: Admin session OR `Authorization: Bearer <RARITYFOLIO_INGEST_TOKEN>`.
 */
export function ingestOffers(req, user, b) {
  const authHeader = String(req?.headers?.authorization || '');
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const isAdmin = user && profile(user).admin;
  const tokenOk = safeTokenMatch(bearer, getIngestToken());
  if (!isAdmin && !tokenOk) fail('forbidden', 403);

  const list = Array.isArray(b?.offers) ? b.offers : fail('invalid_payload');
  if (list.length > 500) fail('too_many_items');

  const defSeller = str(b.seller || '', 80, false);
  const defCont = VALID_CONTS.has(String(b.continent || 'EU').toUpperCase()) ? String(b.continent || 'EU').toUpperCase() : 'EU';
  const defCountry = str(b.country || 'CZ', 4, false).toUpperCase() || 'CZ';
  const defShopId = b.shopId ? str(b.shopId, 60, false) : null;

  const write = offerWriter(db, { reassign: true });
  // A producer that sends no observation time (older scrapers) gets the time of receipt, as before;
  // a row or batch that names its time is checked against the newer quote already saved.
  const receivedAt = new Date().toISOString();

  let accepted = 0,
    skipped = 0;
  transaction(() => {
    for (const item of list) {
      const url = str(item?.url || item?.source || '', 500, false);
      const seller = str(item?.seller || defSeller, 80, false);
      const amount = Number(item?.amount);
      const currency = ['CZK', 'EUR', 'USD', 'GBP', 'JPY'].includes(String(item?.currency || '').toUpperCase())
        ? String(item.currency).toUpperCase()
        : null;
      if (!currency || !url || !seller || !(amount > 0)) {
        skipped++;
        continue;
      }
      // Resolve printing_id from printing_id, card_id, or (set_code + number).
      let printingId = item.printing_id ? one('SELECT id FROM printings WHERE id=?', String(item.printing_id))?.id : null;
      if (!printingId && item.card_id) {
        printingId = one(
          "SELECT id FROM printings WHERE card_id=? ORDER BY (variant='Normal') DESC, id ASC LIMIT 1",
          String(item.card_id),
        )?.id;
      }
      if (!printingId && item.set_code && item.number) {
        printingId = one(
          `SELECT p.id FROM printings p JOIN cards c ON c.id=p.card_id JOIN sets s ON s.id=c.set_id
           WHERE lower(s.code)=lower(?) AND ltrim(c.number,'0')=ltrim(?,'0')
           ORDER BY (p.variant='Normal') DESC, p.id ASC LIMIT 1`,
          String(item.set_code),
          String(item.number).split('/')[0],
        )?.id;
      }
      if (!printingId) {
        skipped++;
        continue;
      }
      const cond = VALID_CONDS.has(String(item.condition || 'NM').toUpperCase()) ? String(item.condition || 'NM').toUpperCase() : 'NM';
      const sku = str(item.sku || printingId, 80, false);
      const avail = item.available === false || item.available === 0 ? 0 : 1;
      const cont = VALID_CONTS.has(String(item.continent || defCont).toUpperCase()) ? String(item.continent || defCont).toUpperCase() : defCont;
      const country = str(item.country || defCountry, 4, false).toUpperCase() || defCountry;
      const shopId = item.shopId ? str(item.shopId, 60, false) : defShopId;

      const changed = write({ source: url, seller, sku, printing_id: printingId, amount: Math.round(amount * 100) / 100,
        currency, condition: cond, available: avail, observed: item.observed ?? b.observed ?? receivedAt });
      if (!changed) { skipped++; continue; }
      run(
        `INSERT INTO seller_offer_meta(source, shop_id, continent, country)
         VALUES(?,?,?,?)
         ON CONFLICT(source) DO UPDATE SET shop_id=excluded.shop_id, continent=excluded.continent, country=excluded.country`,
        url,
        shopId,
        cont,
        country,
      );
      accepted++;
    }
  });
  return { ok: true, accepted, skipped };
}

register({
  'GET market-hub': { auth: 'user', fn: ({ q, u }) => marketHub(q, u) },
  'GET market-ebay': { auth: 'user', fn: ({ q, u }) => marketEbay(q, u) },
  'POST ingest-offers': { auth: 'none', fn: ({ req, user, b }) => ingestOffers(req, user, b) },
});
