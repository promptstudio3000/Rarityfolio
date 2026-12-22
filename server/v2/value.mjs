// P3 · value and profit: current reference prices against purchase prices of described copies,
// broken down by binder and set, plus sealed products the collector owns.
// The day-by-day value history stays in portfolio.mjs (shared with V1).
import { one, all, run, str, int, fail, root } from '../db.mjs';
import { convertFx, freshFx } from '../cnb-fx.mjs';
import { currentFx, refreshCurrentFx } from '../fx-store.mjs';
import { register } from './routes.mjs';
import { CURRENCIES } from './copies.mjs';

let fxChecked = 0;
/** Keeps the ČNB fixing fresh in production without blocking a request. */
function touchFx() {
  if (process.env.NODE_ENV !== 'production' || Date.now() - fxChecked < 6 * 3600000) return;
  fxChecked = Date.now();
  refreshCurrentFx().catch(() => {});
}
const round = (n) => Math.round(n * 100) / 100;
/** Converts or returns null when no fresh rate exists. */
const to = (amount, from, currency) => (amount == null ? null : (convertFx(amount, from, currency, currentFx())?.amount ?? null));
export const convert = (amount, from, currency) => {
  touchFx();
  return to(amount, from, currency);
};

/** Latest reference price per printing: TCGplayer USD first, then Cardmarket EUR. */
function printingPrices(u) {
  return new Map(
    all(
      `WITH held AS (SELECT DISTINCT printing_id FROM holdings WHERE user_id=? AND lang_hidden(printing_id)=0),
       ranked AS (SELECT p.printing_id,p.amount,p.currency,p.observed,
         row_number() OVER (PARTITION BY p.printing_id ORDER BY p.currency='USD' DESC,p.observed DESC,p.id DESC) r
         FROM prices p JOIN held h ON h.printing_id=p.printing_id WHERE p.currency IN ('USD','EUR'))
       SELECT printing_id,amount,currency,observed FROM ranked WHERE r=1`,
      u,
    ).map((r) => [r.printing_id, r]),
  );
}
function productPrices() {
  return new Map(
    all(
      `SELECT product_id,amount,currency,observed FROM (SELECT v.*,row_number() OVER(PARTITION BY product_id
         ORDER BY v.currency='USD' DESC,v.currency='EUR' DESC,observed DESC,id DESC) r FROM prices v WHERE product_id IS NOT NULL) WHERE r=1`,
    ).map((r) => [r.product_id, r]),
  );
}

export function valueReport(u, currency = 'CZK') {
  touchFx();
  if (!CURRENCIES.includes(currency)) currency = 'CZK';
  const prices = printingPrices(u);
  const holdings = all(
    `SELECT h.printing_id,h.album_id,h.qty,a.name album,c.id card_id,c.name,c.number,s.id set_id,s.code set_code,s.name set_name,p.variant
     FROM holdings h JOIN albums a ON a.id=h.album_id AND a.user_id=h.user_id JOIN printings p ON p.id=h.printing_id
     JOIN cards c ON c.id=p.card_id JOIN sets s ON s.id=c.set_id WHERE h.user_id=? AND lang_hidden(h.printing_id)=0`,
    u,
  );
  const copies = all(
    `SELECT id,printing_id,album_id,price_amount,price_currency,condition,acquired FROM copies
     WHERE user_id=? AND removed IS NULL AND price_amount IS NOT NULL`,
    u,
  );
  const unit = new Map(); // printing → value of one copy in the display currency
  for (const [id, p] of prices) unit.set(id, to(p.amount, p.currency, currency));
  // cost: every recorded purchase price; plCopies/plCost: only copies that also have a market price,
  // so a copy without one does not count as a 100 % loss (audit M01).
  const group = () => ({ copies: 0, priced: 0, value: 0, costCopies: 0, cost: 0, costValue: 0, plCopies: 0, plCost: 0 });
  const totals = group(),
    albums = new Map(),
    sets = new Map();
  const bump = (map, key, label) => {
    if (!map.has(key)) map.set(key, { key, ...label, ...group() });
    return map.get(key);
  };
  const byHolding = new Map();
  for (const h of holdings) {
    byHolding.set(h.printing_id + '\u0000' + h.album_id, h);
    const v = unit.get(h.printing_id);
    for (const g of [totals, bump(albums, h.album_id, { name: h.album }), bump(sets, h.set_id, { name: h.set_name, code: h.set_code })]) {
      g.copies += h.qty;
      if (v != null) {
        g.priced += h.qty;
        g.value += h.qty * v;
      }
    }
  }
  const movers = [];
  let unconverted = 0;
  for (const c of copies) {
    const h = byHolding.get(c.printing_id + '\u0000' + c.album_id);
    if (!h) continue;
    const cost = to(c.price_amount, c.price_currency, currency);
    if (cost == null) {
      unconverted++;
      continue;
    }
    const v = unit.get(c.printing_id);
    for (const g of [totals, albums.get(h.album_id), sets.get(h.set_id)]) {
      g.costCopies += 1;
      g.cost += cost;
      if (v != null) {
        g.costValue += v;
        g.plCopies += 1;
        g.plCost += cost;
      }
    }
    if (v != null)
      movers.push({
        copy: c.id,
        card_id: h.card_id,
        name: h.name,
        number: h.number,
        set_code: h.set_code,
        variant: h.variant,
        condition: c.condition,
        acquired: c.acquired,
        cost: round(cost),
        value: round(v),
        pl: round(v - cost),
      });
  }
  const finish = (g) => ({
    ...g,
    value: round(g.value),
    cost: round(g.cost),
    costValue: round(g.costValue),
    plCost: round(g.plCost),
    pl: g.plCopies ? round(g.costValue - g.plCost) : null,
    plPct: g.plCopies && g.plCost ? (g.costValue - g.plCost) / g.plCost : null,
  });
  // Sealed products count in their own section and in the grand total.
  const pp = productPrices();
  const sealedRows = all('SELECT * FROM sealed_items WHERE user_id=? AND qty>0', u);
  const sealed = { items: 0, priced: 0, value: 0, cost: 0, costValue: 0, costCopies: 0, plCopies: 0, plCost: 0 };
  for (const s of sealedRows) {
    const p = pp.get(s.product_id);
    const v = p ? to(p.amount, p.currency, currency) : null;
    const cost = to(s.price_amount, s.price_currency, currency);
    sealed.items += s.qty;
    if (v != null) {
      sealed.priced += s.qty;
      sealed.value += s.qty * v;
    }
    if (cost != null) {
      sealed.cost += s.qty * cost;
      sealed.costCopies += s.qty;
      if (v != null) {
        sealed.costValue += s.qty * v;
        sealed.plCopies += s.qty;
        sealed.plCost += s.qty * cost;
      }
    }
  }
  movers.sort((a, b) => b.pl - a.pl);
  const observed = [...prices.values()].reduce((m, p) => (p.observed > m ? p.observed : m), '');
  return {
    currency,
    fx: currentFx() ? { date: currentFx().date, source: currentFx().source, stale: !freshFx(currentFx()) } : null,
    fxMissing: currency !== 'USD' && to(1, 'USD', currency) == null,
    observed: observed || null,
    totals: finish(totals),
    albums: [...albums.values()].map(finish).sort((a, b) => b.value - a.value),
    sets: [...sets.values()].map(finish).sort((a, b) => b.value - a.value).slice(0, 25),
    gainers: movers.filter((m) => m.pl > 0).slice(0, 10),
    losers: movers.filter((m) => m.pl < 0).reverse().slice(0, 10),
    unconverted,
    sealed: finish(sealed),
  };
}

/* ---------- Sealed products ---------- */
export function sealedList(u, currency = 'CZK') {
  touchFx();
  const pp = productPrices();
  return all(
    `SELECT s.*,p.name,p.kind,p.image,p.set_id,p.released FROM sealed_items s JOIN products p ON p.id=s.product_id
     WHERE s.user_id=? ORDER BY s.qty=0,p.released DESC,p.name`,
    u,
  ).map((s) => {
    const p = pp.get(s.product_id);
    const value = p ? to(p.amount, p.currency, currency) : null;
    const cost = to(s.price_amount, s.price_currency, currency);
    return {
      ...s,
      market: p || null,
      unit: value == null ? null : round(value),
      cost: cost == null ? null : round(cost),
      pl: value == null || cost == null ? null : round((value - cost) * s.qty),
      offer: one('SELECT qty,price_amount ask_amount,price_currency ask_currency FROM sealed_offers WHERE user_id=? AND product_id=?', u, s.product_id) || null,
      currency,
    };
  });
}
function saveSealed(u, b) {
  const price = b.price == null || b.price === '' ? null : Number(String(b.price).replace(',', '.'));
  if (price != null && !(Number.isFinite(price) && price >= 0 && price < 1e9)) fail('invalid_price');
  const currency = price == null ? null : CURRENCIES.includes(b.currency) ? b.currency : fail('invalid_choice');
  const acquired = b.acquired ? str(b.acquired, 10) : null;
  if (acquired && (!/^\d{4}-\d{2}-\d{2}$/.test(acquired) || Number.isNaN(Date.parse(acquired)))) fail('invalid_date');
  const qty = int(Number(b.qty ?? 1), 0, 9999);
  const note = b.note ? str(b.note, 500, false) || null : null;
  if (b.id) {
    const s = one('SELECT id FROM sealed_items WHERE id=? AND user_id=?', int(Number(b.id), 1, Number.MAX_SAFE_INTEGER), u);
    if (!s) fail('sealed_not_found', 404);
    run(
      'UPDATE sealed_items SET qty=?,price_amount=?,price_currency=?,acquired=?,note=?,updated=CURRENT_TIMESTAMP WHERE id=?',
      qty,
      price == null ? null : Math.round(price * 100) / 100,
      currency,
      acquired,
      note,
      s.id,
    );
    return { id: s.id };
  }
  const product = str(b.product, 200);
  if (!one('SELECT id FROM products WHERE id=?', product)) fail('product_not_found', 404);
  if (!qty) fail('invalid_quantity');
  const id = run(
    'INSERT INTO sealed_items(user_id,product_id,qty,price_amount,price_currency,acquired,note) VALUES(?,?,?,?,?,?,?)',
    u,
    product,
    qty,
    price == null ? null : Math.round(price * 100) / 100,
    currency,
    acquired,
    note,
  ).lastInsertRowid;
  return { id: Number(id) };
}

register({
  'GET value': { auth: 'user', fn: ({ u, q }) => valueReport(u, q.currency) },
  'GET sealed': { auth: 'user', fn: ({ u, q }) => sealedList(u, CURRENCIES.includes(q.currency) ? q.currency : 'CZK') },
  'POST sealed': { auth: 'user', fn: ({ u, b }) => saveSealed(u, b) },
  'POST sealed-open': {
    auth: 'user',
    fn: ({ u, b }) => {
      const s = one('SELECT * FROM sealed_items WHERE id=? AND user_id=?', int(Number(b.id), 1, Number.MAX_SAFE_INTEGER), u);
      if (!s) fail('sealed_not_found', 404);
      if (s.qty < 1) fail('invalid_quantity', 409);
      run('UPDATE sealed_items SET qty=qty-1,opened=opened+1,updated=CURRENT_TIMESTAMP WHERE id=?', s.id);
      return { ok: true };
    },
  },
  'POST sealed-remove': {
    auth: 'user',
    fn: ({ u, b }) => {
      run('DELETE FROM sealed_items WHERE id=? AND user_id=?', int(Number(b.id), 1, Number.MAX_SAFE_INTEGER), u);
      return { ok: true };
    },
  },
});
