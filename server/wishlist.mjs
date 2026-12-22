import { all, one, run, transaction, db, int, str, fail, gameOf, gameVisible } from './db.mjs';
import { pricesForCards } from './market-data.mjs';
import { convertFx } from './cnb-fx.mjs';
import { currentFx, refreshCurrentFx } from './fx-store.mjs';
import { refreshRetail } from './retail.mjs';
import { fetchMarket } from './provider.mjs';
import { saveMarketObservations } from './seed.mjs';
export function wishlist(user, q = {}) {
  const filter = ['1'],
    args = [user]; // parameters for owned and approved
  const set = str(q.set || '', 120, false),
    series = str(q.series || '', 180, false),
    term = str(q.q || '', 120, false);
  if (set) {
    filter.push('s.id=?');
    args.push(set);
  }
  if (series) {
    filter.push('s.series=?');
    args.push(series);
  }
  if (term) {
    filter.push(
      '(instr(lower(c.name),lower(?))>0 OR c.number=? OR instr(lower(s.name),lower(?))>0)',
    );
    args.push(term, term, term);
  }
  // Only the active game's cards (Pokémon or Magic, server/db.mjs).
  filter.push(gameVisible('c.id'));
  const tab = q.tab === 'watch' ? 'watch' : 'suggest';
  if (tab === 'suggest')
    filter.push(
      'w.user_id IS NULL AND p.id NOT IN (SELECT printing_id FROM holdings WHERE user_id=?)',
      'c.id NOT IN (SELECT pnd.card_id FROM pending_album_cards pnd WHERE pnd.user_id=?)',
    );
  else filter.push('w.user_id IS NOT NULL');
  if (tab === 'suggest') {
    args.push(user, user);
    if (q.mode === 'cards') {
      filter.push('c.id NOT IN (SELECT held.card_id FROM card_holdings held WHERE held.user_id=?)');
      args.push(user);
    }
  }
  const from =
    ` FROM printings p JOIN illustrated_cards c ON p.card_id=c.id JOIN sets s ON s.id=c.set_id LEFT JOIN wish_items w ON w.printing_id=p.id AND w.user_id=? WHERE ` +
    filter.join(' AND ');
  const total = one('SELECT count(*) n' + from, ...args).n,
    pages = Math.max(1, Math.ceil(total / 15)),
    page = Math.min(pages, int(Number(q.page || 1), 1, 100000));
  // Suggestions start with the sets the collector has started: the printings they miss there are
  // the likely wishes, not the whole catalogue from the newest set down.
  const started = tab === 'suggest' ? 's.id IN (SELECT cc.set_id FROM card_holdings ch JOIN cards cc ON cc.id=ch.card_id WHERE ch.user_id=?) DESC,' : '';
  const rows = all(
    'SELECT c.id,c.number,c.name,c.image,s.code,s.name set_name,p.id printing,p.variant,p.edition,w.discount,EXISTS(SELECT 1 FROM holdings hh WHERE hh.user_id=? AND hh.printing_id=p.id) owned' +
      from +
      ' ORDER BY ' +
      started +
      's.released DESC,s.id,CAST(c.number AS INTEGER),c.number,c.id,p.variant,p.edition LIMIT 15 OFFSET ?',
    user,
    ...args,
    ...(started ? [user] : []),
    (page - 1) * 15,
  );
  if (rows.length) {
    const quotes = pricesForCards(db, [...new Set(rows.map((r) => r.id))]);
    for (const r of rows) {
      const prints = quotes.get(r.id) || [];
      const exact = prints.find((p) => p.id === r.printing) || prints[0];
      const q = exact?.references?.[0] || exact?.offers?.[0] || null;
      r.price =
        q && q.amount > 0 && q.currency
          ? { amount: q.amount, currency: q.currency, observed: q.observed || '' }
          : null;
    }
  }
  const counts = {watching:one('SELECT count(*) n FROM wish_items WHERE user_id=? AND lang_hidden(printing_id)=0',user).n, ...wishCount(user)};
  const alerts = all(
    `SELECT a.*,c.name,c.id card_id,p.variant,p.edition,s.code,c.number FROM wish_alerts a JOIN printings p ON a.printing_id=p.id JOIN cards c ON p.card_id=c.id JOIN sets s ON s.id=c.set_id WHERE lang_hidden(a.printing_id)=0 AND a.user_id=? AND a.active=1 AND NOT EXISTS(SELECT 1 FROM holdings hh WHERE hh.user_id=a.user_id AND hh.printing_id=a.printing_id) AND EXISTS(SELECT 1 FROM seller_offers o WHERE o.source=a.source AND o.available=1 AND julianday(o.observed)>=julianday('now','-48 hours')) ORDER BY a.seen,a.updated DESC LIMIT 100`,
    user,
  ).map((r) => ({ ...r, details: JSON.parse(r.details) }));
  return { total, pages, page, rows, ...counts, alerts };
}
export function wishCount(user) {
  return one(`SELECT count(*) unread FROM wish_alerts a WHERE a.user_id=? AND a.active=1 AND a.seen=0
    AND lang_hidden(a.printing_id)=0 AND NOT EXISTS(SELECT 1 FROM holdings h WHERE h.user_id=a.user_id AND h.printing_id=a.printing_id)
    AND EXISTS(SELECT 1 FROM seller_offers o WHERE o.source=a.source AND o.available=1 AND julianday(o.observed)>=julianday('now','-48 hours'))`, user);
}
export function decide(user, x) {
  return transaction(() => {
    if (x.action === 'seen') {
      run('UPDATE wish_alerts SET seen=1 WHERE user_id=? AND source=?', user, str(x.source, 2048));
      return { ok: true };
    }
    if (!Array.isArray(x.ids) || !x.ids.length || x.ids.length > 30) fail('invalid_wishlist');
    const ids = [...new Set(x.ids.map((id) => str(id, 500)))];
    if (!['approve', 'remove'].includes(x.action)) fail('invalid_wishlist');
    for (const id of ids) {
      if (!one('SELECT 1 FROM printings WHERE id=?', id)) fail('printing_not_found', 404);
      if (x.action === 'remove')
        run('DELETE FROM wish_items WHERE user_id=? AND printing_id=?', user, id);
      else
        run(
          'INSERT INTO wish_items(user_id,printing_id,discount) VALUES(?,?,?) ON CONFLICT(user_id,printing_id) DO UPDATE SET discount=excluded.discount',
          user,
          id,
          int(x.discount ?? 10, 1, 90),
        );
    }
    for (const id of ids) if (x.action === 'approve') evaluateWishes(id, user);
    return { ok: true };
  });
}
export function evaluateWishes(pid, user, now = new Date()) {
  const p = one('SELECT * FROM printings WHERE id=?', pid);
  if (!p) return;
  const wishes = all(
    'SELECT * FROM wish_items WHERE printing_id=? AND (?=0 OR user_id=?)',
    pid,
    user || 0,
    user || 0,
  );
  if (!wishes.length) return;
  const prices = pricesForCards(db, [p.card_id], now)
    .get(p.card_id)
    .find((v) => v.id === pid);
  for (const w of wishes) {
    const active = [];
    const owned = one('SELECT 1 FROM holdings WHERE user_id=? AND printing_id=?', w.user_id, pid);
    if (!owned)
      for (const offer of prices.offers) {
        if (!['Near Mint', 'Mint', 'NM', 'MT'].includes(offer.condition)) continue;
        const refs = prices.references
          .filter(
            (r) =>
              ['market', 'week', 'average', 'trend'].includes(r.kind) &&
              Date.parse(r.observed) <= +now &&
              +now - Date.parse(r.observed) <= 30 * 86400000,
          )
          .map((r) => ({ r, fx: convertFx(r.amount, r.currency, offer.currency, currentFx(), now) }))
          // A deal alert is only as good as its rate: a stale fixing (older than a week) is left out.
          .filter((r) => r.fx && !r.fx.stale)
          .sort((a, b) => a.fx.amount - b.fx.amount);
        const baseline = refs[0];
        if (!baseline) continue;
        if (offer.amount > baseline.fx.amount * (1 - w.discount / 100)) continue;
        const details = {
          offer,
          ref: baseline.r,
          conversion: baseline.fx,
          percent: Math.floor(100 * (1 - offer.amount / baseline.fx.amount)),
          discount: w.discount,
        };
        const old = one(
          'SELECT details,active FROM wish_alerts WHERE user_id=? AND printing_id=? AND source=?',
          w.user_id,
          pid,
          offer.source,
        );
        const notify = !old || !old.active || offer.amount < JSON.parse(old.details).offer.amount;
        run(
          'INSERT INTO wish_alerts(user_id,printing_id,source,details) VALUES(?,?,?,?) ON CONFLICT(user_id,printing_id,source) DO UPDATE SET details=excluded.details,active=1,seen=CASE WHEN ? THEN 0 ELSE seen END,updated=CASE WHEN ? THEN CURRENT_TIMESTAMP ELSE updated END',
          w.user_id,
          pid,
          offer.source,
          JSON.stringify(details),
          Number(notify),
          Number(notify),
        );
        active.push(offer.source);
      }
    for (const a of all(
      'SELECT source FROM wish_alerts WHERE user_id=? AND printing_id=? AND active=1',
      w.user_id,
      pid,
    ))
      if (!active.includes(a.source))
        run(
          'UPDATE wish_alerts SET active=0 WHERE user_id=? AND printing_id=? AND source=?',
          w.user_id,
          pid,
          a.source,
        );
  }
}
let busy = false,
  fxChecked = 0;
export async function checkWishes() {
  if (busy || !one('SELECT 1 FROM wish_items LIMIT 1')) return;
  busy = true;
  try {
    if (Date.now() - fxChecked > 86400000) {
      fxChecked = Date.now();
      await refreshCurrentFx().catch(() => { fxChecked = Date.now() - 23 * 3600000; });
    }
    const cards = all(
      "SELECT DISTINCT p.card_id,coalesce(k.checked,'') last FROM wish_items w JOIN printings p ON p.id=w.printing_id LEFT JOIN wish_checks k ON k.card_id=p.card_id WHERE k.card_id IS NULL OR k.checked<datetime('now','-6 hours') ORDER BY last,p.card_id LIMIT 48",
    );
    async function checkCard(c) {
      let retry = false;
      try {
        if (gameOf(c.card_id) === 'pokemon' && !c.card_id.startsWith('ja-')) {
          await refreshRetail(c.card_id, true);
          if (!one("SELECT 1 FROM quote_checks WHERE card_id=? AND checked>=datetime('now','-12 hours')", c.card_id)) {
            const observations = await fetchMarket(c.card_id);
            transaction(() => {
              saveMarketObservations(observations);
              run('INSERT INTO quote_checks(card_id) VALUES(?) ON CONFLICT(card_id) DO UPDATE SET checked=CURRENT_TIMESTAMP', c.card_id);
            });
          }
        }
      } catch {
        retry = true;
      }
      transaction(() => {
        for (const p of all(
          'SELECT DISTINCT w.printing_id FROM wish_items w JOIN printings p ON w.printing_id=p.id WHERE p.card_id=?',
          c.card_id,
        ))
          evaluateWishes(p.printing_id, 0);
        run(
          "INSERT INTO wish_checks VALUES(?,datetime('now',?)) ON CONFLICT(card_id) DO UPDATE SET checked=excluded.checked",
          c.card_id, retry ? '-345 minutes' : '0 minutes',
        );
      });
    }
    let next = 0;
    async function worker() {
      while (next < cards.length) await checkCard(cards[next++]);
    }
    await Promise.all([worker(), worker()]);
  } finally {
    busy = false;
  }
}
