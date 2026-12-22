// Prices in the Market: what a collector asks for an offered card (price for one piece, condition,
// own photo) and sealed products offered for a price. Collectors deal directly with each other
// (Lubos 2026-12-22): the app shows the price and never moves money. Tables: migration 40.
// The terms live beside `listings`, so the change history keeps comparing whole listing rows.
import { one, all, run, str, int, fail, transaction, activeGame } from '../db.mjs';
import { register } from './routes.mjs';
import { convert } from './value.mjs';
import { CONDITIONS, CURRENCIES } from './copies.mjs';
import { hiddenFor } from './safety.mjs';
import { free } from './trades.mjs';
import { placeOf } from './market-geo.mjs';
import { decode } from '../collections-media.mjs';
import { requireRoom } from '../storage.mjs';

const PHOTO_MAX = 600000;
const priceOf = (b) => {
  const n = b.price == null || String(b.price).trim() === '' ? null : Number(String(b.price).replace(/\s/g, '').replace(',', '.'));
  if (n == null) return { amount: null, currency: null };
  if (!(Number.isFinite(n) && n > 0 && n < 1e8)) fail('invalid_price');
  return { amount: Math.round(n * 100) / 100, currency: CURRENCIES.includes(b.currency) ? b.currency : fail('invalid_choice') };
};
const inCzk = (amount, currency) => {
  const v = amount == null ? null : convert(amount, currency, 'CZK');
  return v == null ? null : Math.round(v);
};

/**
 * Stores the terms that came with an offer. A field the client did not send stays as it was; a new
 * offer (`fresh`) never inherits the terms of an earlier one. Called inside the listing's transaction.
 */
export function saveTerms(u, printing, b, fresh) {
  if (fresh) run('DELETE FROM listing_terms WHERE user_id=? AND printing_id=?', u, printing);
  const had = one('SELECT price_amount,price_currency,condition,length(photo) size FROM listing_terms WHERE user_id=? AND printing_id=?', u, printing);
  const price = b.price === undefined ? { amount: had?.price_amount ?? null, currency: had?.price_currency ?? null } : priceOf(b);
  const condition = b.condition === undefined ? had?.condition ?? null : b.condition ? (CONDITIONS.includes(b.condition) ? b.condition : fail('invalid_choice')) : null;
  run(
    `INSERT INTO listing_terms(user_id,printing_id,price_amount,price_currency,condition) VALUES(?,?,?,?,?)
     ON CONFLICT(user_id,printing_id) DO UPDATE SET price_amount=excluded.price_amount,price_currency=excluded.price_currency,
       condition=excluded.condition,updated=CURRENT_TIMESTAMP`,
    u,
    printing,
    price.amount,
    price.currency,
    condition,
  );
  if (b.photo === undefined) return;
  // null removes the photo. A new one gets a new number, so browsers do not show the old picture.
  const pic = b.photo ? decode(b.photo, PHOTO_MAX) : null;
  if (pic) requireRoom(u, pic.buf.length - (had?.size || 0));
  run('UPDATE listing_terms SET photo=?,mime=?,photo_rev=photo_rev+1 WHERE user_id=? AND printing_id=?', pic?.buf ?? null, pic?.mime ?? null, u, printing);
}
/** Terms whose offer is gone (withdrawn, sold out, card removed): their photos would only take space. */
export const sweepTerms = (u) =>
  run(
    "DELETE FROM listing_terms WHERE user_id=?1 AND NOT EXISTS(SELECT 1 FROM listings l WHERE l.user_id=?1 AND l.printing_id=listing_terms.printing_id AND l.kind='offer')",
    u,
  );

const NONE = { ask_amount: null, ask_currency: null, ask_czk: null, condition: null, photo: null };
function termsOf(user, printing) {
  const r = one('SELECT price_amount,price_currency,condition,mime,photo_rev FROM listing_terms WHERE user_id=? AND printing_id=?', user, printing);
  if (!r) return NONE;
  return {
    ask_amount: r.price_amount,
    ask_currency: r.price_currency,
    ask_czk: inCzk(r.price_amount, r.price_currency),
    condition: r.condition,
    photo: r.mime ? '/api/v2/offer-photo?user=' + user + '&printing=' + encodeURIComponent(printing) + '&v=' + r.photo_rev : null,
  };
}
/** Adds ask_amount, ask_currency, ask_czk, condition and photo to offers. `user` is their owner, or the rows carry user_id. */
export const withTerms = (rows, user = 0) => rows.map((r) => ({ ...r, ...termsOf(user || r.user_id, r.printing || r.printing_id) }));

/** Other collectors' offers of one card, for the card page: nearest place first is not needed here, the cheapest is. */
function cardOffers(u, card) {
  const hidden = hiddenFor(u);
  const rows = all(
    `SELECT l.user_id,l.printing_id printing,l.qty,x.handle,p.variant,p.edition FROM printings p
     JOIN listings l ON l.printing_id=p.id JOIN users x ON x.id=l.user_id
     WHERE p.card_id=? AND l.kind='offer' AND x.visible=1 AND x.password IS NOT NULL AND l.user_id<>? AND lang_hidden(l.printing_id)=0 LIMIT 200`,
    str(card, 200),
    u,
  )
    .filter((r) => !hidden.has(r.user_id))
    .map((r) => ({ ...r, qty: Math.min(r.qty, free(r.user_id, r.printing)) }))
    .filter((r) => r.qty > 0);
  return withTerms(rows)
    .map((r) => ({ ...r, place: placeOf(r.user_id) }))
    .sort((a, b) => (a.ask_czk ?? 1e12) - (b.ask_czk ?? 1e12) || a.handle.localeCompare(b.handle));
}

/* ---------- Sealed products ---------- */
const ownedSealed = (u, product) => one('SELECT coalesce(sum(qty),0) n FROM sealed_items WHERE user_id=? AND product_id=?', u, product).n;
/**
 * POST sealed-offer {product, qty, price, currency, add} → offers sealed products; qty 0 withdraws, no price
 * means open to agreement. Only owned pieces are offered: with `add` the missing ones join the collection.
 */
function saveSealedOffer(u, b) {
  const product = str(b.product, 200);
  if (!one('SELECT 1 FROM products WHERE id=?', product)) fail('product_not_found', 404);
  const qty = int(Number(b.qty), 0, 9999);
  if (!qty) {
    run('DELETE FROM sealed_offers WHERE user_id=? AND product_id=?', u, product);
    return { ok: true };
  }
  const price = priceOf(b);
  const missing = qty - ownedSealed(u, product);
  if (missing > 0 && !b.add) fail('invalid_quantity');
  return transaction(() => {
    if (missing > 0) run('INSERT INTO sealed_items(user_id,product_id,qty) VALUES(?,?,?)', u, product, missing);
    run(
      `INSERT INTO sealed_offers(user_id,product_id,qty,price_amount,price_currency) VALUES(?,?,?,?,?)
       ON CONFLICT(user_id,product_id) DO UPDATE SET qty=excluded.qty,price_amount=excluded.price_amount,price_currency=excluded.price_currency,updated=CURRENT_TIMESTAMP`,
      u,
      product,
      qty,
      price.amount,
      price.currency,
    );
    return { ok: true, added: Math.max(0, missing) };
  });
}
/** Sealed products public collectors offer (never more than they own), cheapest first; one product, one owner, a search, or all. */
export function sealedOffers(u, { product = '', owner = 0, term = '', limit = 60 } = {}) {
  if (activeGame() !== 'pokemon') return []; // the catalogue of sealed products is Pokémon only
  const hidden = hiddenFor(u);
  return all(
    `SELECT o.user_id,o.product_id,o.qty,o.price_amount ask_amount,o.price_currency ask_currency,x.handle,p.name,p.kind type,p.image,s.code FROM sealed_offers o
     JOIN users x ON x.id=o.user_id JOIN products p ON p.id=o.product_id LEFT JOIN sets s ON s.id=p.set_id
     WHERE (CASE WHEN ?5>0 THEN o.user_id=?5 AND (x.visible=1 OR x.id=?1) ELSE x.visible=1 AND o.user_id<>?1 END) AND x.password IS NOT NULL AND (?2='' OR o.product_id=?2)
       AND (?3='' OR instr(lower(p.name),lower(?3))>0 OR lower(s.code)=lower(?3) OR lower(p.kind)=lower(?3) OR instr(lower(x.handle),lower(?4))>0) LIMIT 1000`,
    u,
    product,
    term,
    term.replace(/^@/, ''),
    owner,
  )
    .filter((o) => !hidden.has(o.user_id))
    .map((o) => ({ kind: 'sealed', ...o, photo: null, qty: Math.min(o.qty, ownedSealed(o.user_id, o.product_id)), ask_czk: inCzk(o.ask_amount, o.ask_currency), place: placeOf(o.user_id) }))
    .filter((o) => o.qty > 0)
    .sort((a, b) => (a.ask_czk ?? 1e12) - (b.ask_czk ?? 1e12))
    .slice(0, limit);
}

/** GET sealed-find?q= or ?product= → products for the offer form, with own pieces and the offer; without a search the owned ones. */
function sealedFind(u, { q = '', product = '' }) {
  if (activeGame() !== 'pokemon') return [];
  const words = str(String(q).toLowerCase().trim(), 120, false).split(/\s+/).filter(Boolean).slice(0, 8);
  const own = !words.length && !product;
  return all(
    `SELECT p.id product_id,p.name,p.kind type,p.image,s.code,coalesce((SELECT sum(qty) FROM sealed_items i WHERE i.user_id=? AND i.product_id=p.id),0) owned
     FROM products p LEFT JOIN sets s ON s.id=p.set_id
     WHERE ${product ? 'p.id=?' : own ? 'p.id IN (SELECT product_id FROM sealed_items WHERE user_id=? AND qty>0)' : words.map(() => "instr(lower(p.name||' '||coalesce(s.code,'')||' '||p.kind),?)>0").join(' AND ')}
     ORDER BY length(p.name),p.released DESC LIMIT 40`,
    u,
    ...(product ? [str(product, 200)] : own ? [u] : words),
  ).map((p) => ({ ...p, offer: one('SELECT qty,price_amount ask_amount,price_currency ask_currency FROM sealed_offers WHERE user_id=? AND product_id=?', u, p.product_id) || null }));
}

register({
  'GET card-offers': { auth: 'user', fn: ({ u, q }) => cardOffers(u, q.card) },
  'GET sealed-offers': { auth: 'user', fn: ({ u, q }) => sealedOffers(u, { product: q.product ? str(q.product, 200) : '', owner: q.mine ? u : 0 }) },
  'GET sealed-find': { auth: 'member', fn: ({ u, q }) => sealedFind(u, q) },
  'POST sealed-offer': { auth: 'member', fn: ({ u, b }) => saveSealedOffer(u, b) },
  // The seller's photo: public with the offer, for the owner also on a private profile.
  'GET offer-photo': {
    auth: 'none',
    fn: ({ u, q, res }) => {
      const owner = int(Number(q.user), 1, Number.MAX_SAFE_INTEGER);
      const r = one(
        `SELECT t.photo,t.mime FROM listing_terms t JOIN users x ON x.id=t.user_id
         JOIN listings l ON l.user_id=t.user_id AND l.printing_id=t.printing_id AND l.kind='offer'
         WHERE t.user_id=? AND t.printing_id=? AND t.photo IS NOT NULL AND (x.visible=1 OR x.id=?)`,
        owner,
        str(q.printing, 500),
        u || 0,
      );
      if (!r || (owner !== u && hiddenFor(u || 0).has(owner))) fail('not_found', 404);
      res.writeHead(200, { 'Content-Type': r.mime, 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' });
      res.end(Buffer.from(r.photo));
    },
  },
});
