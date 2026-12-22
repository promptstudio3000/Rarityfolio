import {
  all,
  one,
  run,
  transaction,
  int,
  str,
  fail,
  quantity,
  albumFor,
  changeQuantity,
  gameVisible,
} from './db.mjs';
import { targetEstimates } from './pack-study.mjs';
import { hiddenFor, assertCanContact } from './v2/safety.mjs';
import { saveTerms, sweepTerms, withTerms } from './v2/offer-terms.mjs';
export function listings(user) {
  const people = all(
    'SELECT id,handle FROM users WHERE visible=1 AND password IS NOT NULL AND id!=? ORDER BY handle',
    user,
  );
  const rows = all(
    `SELECT l.*,u.handle,c.name,c.image,c.id card_id,c.number,s.code,p.variant FROM listings l JOIN users u ON u.id=l.user_id
 JOIN printings p ON p.id=l.printing_id JOIN illustrated_cards c ON c.id=p.card_id JOIN sets s ON s.id=c.set_id WHERE (u.visible=1 OR u.id=?) AND lang_hidden(l.printing_id)=0 ORDER BY u.handle,c.name`,
    user,
  );
  const trades = all(
    `SELECT t.*,a.handle sender_name,b.handle recipient_name,c.name give_name,d.name want_name,p.variant give_variant,q.variant want_variant
 FROM trades t JOIN users a ON a.id=t.sender JOIN users b ON b.id=t.recipient JOIN printings p ON p.id=t.give_id JOIN printings q ON q.id=t.want_id JOIN cards c ON c.id=p.card_id JOIN cards d ON d.id=q.card_id WHERE sender=? OR recipient=? ORDER BY t.id DESC`,
    user,
    user,
  );
  const latest = (id) =>
    one(
      'SELECT amount,currency,observed,source FROM prices WHERE printing_id=? ORDER BY observed DESC,id DESC LIMIT 1',
      id,
    ) || null;
  for (const row of rows) row.price = latest(row.printing_id);
  for (const trade of trades) {
    trade.give_price = latest(trade.give_id);
    trade.want_price = latest(trade.want_id);
  }
  // Blocked (either way) and suspended collectors are left out (server/v2/safety.mjs).
  const hidden = hiddenFor(user);
  return { people: people.filter((p) => !hidden.has(p.id)), rows: rows.filter((r) => !hidden.has(r.user_id)).map((r) => (r.kind === 'offer' ? withTerms([r])[0] : r)), trades };
}
// Cards promised in an accepted V2 trade (server/v2/trades.mjs) stay reserved until handover.
const reservedV2 = (u, p) =>
  one(
    `SELECT coalesce(sum(i.qty),0) n FROM trade2_items i JOIN trade2 t ON t.id=i.trade_id
     WHERE t.state='accepted' AND i.printing_id=? AND ((i.side='a' AND t.a_user=?) OR (i.side='b' AND t.b_user=?))`,
    p,
    u,
    u,
  ).n;
const available = (u, p) =>
  quantity(u, p) - one('SELECT count(*) n FROM grades WHERE user_id=? AND printing_id=?', u, p).n - reservedV2(u, p);
export function listing(user, b) {
  const id = str(b.printing, 500),
    kind = b.kind,
    qty = int(b.qty, 0, 9999);
  if (!['offer', 'want'].includes(kind) || !one('SELECT id FROM printings WHERE id=?', id))
    fail('invalid_listing');
  if (kind === 'offer' && qty > available(user, id)) fail('invalid_quantity');
  const fresh = !one('SELECT 1 FROM listings WHERE user_id=? AND printing_id=? AND kind=?', user, id, kind);
  return transaction(() => {
    if (!qty)
      run('DELETE FROM listings WHERE user_id=? AND printing_id=? AND kind=?', user, id, kind);
    else {
      run(
        `INSERT INTO listings(user_id,printing_id,kind,qty) VALUES(?,?,?,?)
         ON CONFLICT(user_id,printing_id,kind) DO UPDATE SET qty=excluded.qty`,
        user,
        id,
        kind,
        qty,
      );
      if (kind === 'offer') saveTerms(user, id, b, fresh);
    }
    sweepTerms(user);
    return { ok: true };
  });
}
export function propose(user, b) {
  const who = int(b.recipient, 1, Number.MAX_SAFE_INTEGER),
    give = str(b.give, 500),
    want = str(b.want, 500),
    g = int(b.give_qty, 1, 9999),
    w = int(b.want_qty, 1, 9999);
  if (who === user || give === want || !one('SELECT id FROM users WHERE id=? AND visible=1', who))
    fail('invalid_trade');
  assertCanContact(user, who);
  if (
    available(user, give) < g ||
    !one(
      "SELECT 1 FROM listings WHERE user_id=? AND printing_id=? AND kind='offer' AND qty>=?",
      who,
      want,
      w,
    )
  )
    fail('invalid_quantity', 409);
  return {
    id: Number(
      run(
        'INSERT INTO trades(sender,recipient,give_id,want_id,give_qty,want_qty) VALUES(?,?,?,?,?,?)',
        user,
        who,
        give,
        want,
        g,
        w,
      ).lastInsertRowid,
    ),
  };
}
function take(user, print, n) {
  if (available(user, print) < n) fail('invalid_quantity', 409);
  for (const h of all(
    'SELECT album_id,qty FROM holdings WHERE user_id=? AND printing_id=? ORDER BY album_id',
    user,
    print,
  )) {
    const use = Math.min(n, h.qty);
    changeQuantity(user, print, h.album_id, -use);
    n -= use;
    if (!n) break;
  }
}
export function settle(user, b) {
  return transaction(() => {
    const t = one(
      "SELECT * FROM trades WHERE id=? AND state='pending' AND (sender=? OR recipient=?)",
      int(b.id, 1, Number.MAX_SAFE_INTEGER),
      user,
      user,
    );
    if (!t) fail('trade_not_found', 404);
    if (b.action === 'accept' && user === t.recipient) {
      take(t.sender, t.give_id, t.give_qty);
      take(t.recipient, t.want_id, t.want_qty);
      changeQuantity(t.sender, t.want_id, albumFor(t.sender), t.want_qty);
      changeQuantity(t.recipient, t.give_id, albumFor(t.recipient), t.give_qty);
    } else if (
      !(b.action === 'decline' && user === t.recipient) &&
      !(b.action === 'cancel' && user === t.sender)
    )
      fail('invalid_trade');
    run('UPDATE trades SET state=? WHERE id=?', b.action, t.id);
    return { ok: true };
  });
}
function productSummary(row) {
  const {quote_amount,quote_currency,quote_observed, ...p} = row;
  const details = JSON.parse(p.details);
  return {...p, details:{contents_status:details.contents_status,comparable:!!details.packs?.length},
    prices:quote_amount == null ? [] : [{amount:quote_amount,currency:quote_currency,observed:quote_observed}]};
}
const productRows = `SELECT p.id,p.name,p.kind,p.set_id,p.image,p.released,p.details,
  (SELECT count(*) FROM prices WHERE product_id=p.id) price_count,
  v.amount quote_amount,v.currency quote_currency,v.observed quote_observed
  FROM products p LEFT JOIN prices v ON v.id=(SELECT id FROM prices WHERE product_id=p.id ORDER BY observed DESC,id DESC LIMIT 1)`;
const productOrder = ' ORDER BY p.released DESC,p.name,p.id';
export function productDetail(id) {
  const p = one('SELECT * FROM products WHERE id=?',id);
  if (!p) fail('product_not_found',404);
  return {...p,details:JSON.parse(p.details),price_count:one('SELECT count(*) n FROM prices WHERE product_id=?',id).n,
    prices:all('SELECT * FROM prices WHERE product_id=? ORDER BY observed DESC,id DESC LIMIT 60',id)};
}
// Array response for earlier installed clients. The current web uses the paged list and the detail.
export function products(id = '') {
  return id ? [productDetail(id)] : all(productRows + productOrder).map(productSummary);
}
export function productPage(q) {
  const where = q.kind ? ' WHERE p.kind=?' : '';
  const args = q.kind ? [q.kind] : [];
  const total = one('SELECT count(*) n FROM products p'+where,...args).n;
  const pages = Math.max(1,Math.ceil(total/48));
  const page = Math.min(pages,Math.max(1,Math.trunc(Number(q.page))||1));
  const counts = one("SELECT count(*) catalogueTotal,count(*) FILTER (WHERE coalesce(json_extract(details,'$.contents_status'),'')<>'unknown') documented FROM products");
  return {...counts,total,pages,page,kinds:all('SELECT DISTINCT kind FROM products ORDER BY kind').map(x=>x.kind),
    items:all(productRows+where+productOrder+' LIMIT 48 OFFSET ?',...args,(page-1)*48).map(productSummary)};
}
export function productChoices(compare = false, first = '', second = '') {
  const where = compare ? " WHERE json_array_length(details,'$.packs')>0 OR id IN (?,?)" : '';
  return all('SELECT id,name FROM products'+where+' ORDER BY name,id',...(compare ? [first,second] : []));
}

export function watch(user, b) {
  const kind = str(b.kind),
    target = str(b.target, 500);
  const table = kind === 'product' ? 'products' : kind === 'printing' ? 'printings' : null;
  if (!table || !one('SELECT id FROM ' + table + ' WHERE id=?', target)) fail('invalid_target');
  const field = kind === 'product' ? 'product_id' : 'printing_id';
  if (b.on)
    run(
      'INSERT OR IGNORE INTO watches VALUES(?,?,?,?)',
      user,
      kind,
      target,
      one(
        'SELECT id FROM prices WHERE ' + field + '=? ORDER BY observed DESC,id DESC LIMIT 1',
        target,
      )?.id || null,
    );
  else run('DELETE FROM watches WHERE user_id=? AND kind=? AND target=?', user, kind, target);
  return { ok: true };
}
export function radar(user) {
  const watched = all(
    `SELECT w.*,coalesce(c.name,x.name) name,p.variant,c.id card_id,coalesce(c.image,x.image) image,b.amount old_price,b.currency old_currency,b.observed old_date
 FROM watches w LEFT JOIN printings p ON w.kind='printing' AND p.id=w.target LEFT JOIN illustrated_cards c ON c.id=p.card_id LEFT JOIN products x ON w.kind='product' AND x.id=w.target LEFT JOIN prices b ON b.id=w.base_price WHERE w.user_id=?`,
    user,
  );
  for (const w of watched) {
    const field = w.kind === 'product' ? 'product_id' : 'printing_id';
    w.latest =
      one(
        'SELECT * FROM prices WHERE ' +
          field +
          '=? ' +
          (w.old_currency ? 'AND currency=? ' : '') +
          'ORDER BY observed DESC,id DESC LIMIT 1',
        w.target,
        ...(w.old_currency ? [w.old_currency] : []),
      ) || null;
  }
  const chase =
    all(`WITH ranked AS (SELECT v.*,row_number() OVER(PARTITION BY printing_id,currency ORDER BY observed DESC,id DESC) r FROM prices v WHERE printing_id IS NOT NULL)
 , leaders AS (SELECT v.*,row_number() OVER(PARTITION BY currency ORDER BY amount DESC,printing_id) position FROM ranked v WHERE r=1 AND lang_hidden(printing_id)=0) SELECT c.id,c.name,c.image,s.code,p.variant,v.amount,v.currency,v.observed,v.source FROM leaders v JOIN printings p ON p.id=v.printing_id JOIN illustrated_cards c ON c.id=p.card_id JOIN sets s ON s.id=c.set_id WHERE position<=24 AND ${gameVisible('c.id')} ORDER BY v.currency,v.amount DESC`);
  return {
    watched,
    chase,
    releases: all('SELECT id,name,released,source FROM products ORDER BY released DESC LIMIT 12'),
    news: all(
      `SELECT id,name,released,series FROM sets WHERE released<>'' AND ${gameVisible('id')} ORDER BY released DESC LIMIT 8`,
    ),
  };
}
export function advisor(user, id) {
  const product = one('SELECT * FROM products WHERE id=?', id);
  if (!product) fail('invalid_target');
  const d = JSON.parse(product.details);
  const guaranteed = (d.guaranteed || []).map((item) => {
    let id = item.printing_id;
    if (!id && item.card_id && item.variant) {
      const match = one(
        'SELECT id FROM printings WHERE card_id=? AND variant=? AND edition=?',
        item.card_id,
        item.variant,
        item.edition || '',
      );
      id = match?.id;
    }
    return { ...item, printing_id: id || null, owned: id ? quantity(user, id) : null };
  });
  const coverage = (d.pool_sets || [product.set_id])
    .filter(Boolean)
    .map((set) =>
      one(
        `SELECT s.id,s.name,count(c.id) total,count(DISTINCT CASE WHEN EXISTS(SELECT 1 FROM printings p JOIN holdings h ON h.printing_id=p.id WHERE p.card_id=c.id AND h.user_id=?) THEN c.id END) owned FROM sets s JOIN cards c ON c.set_id=s.id WHERE s.id=? GROUP BY s.id`,
        user,
        set,
      ),
    )
    .filter(Boolean);
  // Only compute odds from an explicit per-pack outcome distribution covering the entire pool.
  const model = d.odds;
  let estimates = null;
  if (
    model?.source &&
    Number.isInteger(model.packs) &&
    model.packs > 0 &&
    Array.isArray(model.outcomes) &&
    model.outcomes.length &&
    model.outcomes.every(
      (o) => o.p >= 0 && o.p <= 1 && one('SELECT id FROM printings WHERE id=?', o.printing_id),
    ) &&
    Math.abs(model.outcomes.reduce((n, o) => n + o.p, 0) - 1) < 0.000001
  ) {
    const missing = model.outcomes.reduce(
      (n, o) => n + (quantity(user, o.printing_id) ? 0 : o.p),
      0,
    );
    const expected = model.outcomes.every((o) => Number.isFinite(o.value) && o.value >= 0)
      ? model.packs * model.outcomes.reduce((n, o) => n + o.value * o.p, 0)
      : null;
    estimates = {
      at_least_one_missing: 1 - (1 - missing) ** model.packs,
      owned_on_one_draw: 1 - missing,
      expected,
      currency: model.currency,
      source: model.source,
      packs: model.packs,
    };
  }
  return { guaranteed, coverage, estimates, targets: targetEstimates(user, d) };
}
