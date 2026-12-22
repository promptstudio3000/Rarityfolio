// P8 · many-for-many trades. A proposes cards (and an optional cash top-up recorded in CZK)
// for cards B offers publicly; B accepts, declines or counters. After acceptance the cards are
// reserved; they move between collections only when both sides confirm the handover.
// Matching pairs my wishlist and wanted cards with other collectors' public offers, and their
// public wants with my free cards. Reviews are possible only after completion.
import { one, all, run, str, int, fail, transaction, quantity, albumFor, changeQuantity } from '../db.mjs';
import { register } from './routes.mjs';
import { convert } from './value.mjs';
import { trustOf, reviewsOf, tradeWarnings, REGIONS } from './trust.mjs';
import { balance } from '../../public/v2-trade-math.js';
import { nearness, inScope, SCOPES } from '../../public/v2-geo.js';
import { placeOf, parsePlace } from './market-geo.mjs';
import { initProtection, getProtection, markProtectionReleased, activeModes } from './trade-escrow.mjs';
import { hiddenFor, assertCanContact, blockedBy } from './safety.mjs';
import { withTerms } from './offer-terms.mjs';
import { cleanText } from '../text-filter.mjs';

const MAX = Number.MAX_SAFE_INTEGER;
const CONDITIONS = ['MT', 'NM', 'EX', 'GD', 'LP', 'PL', 'PO'];
const MAX_ITEMS = 30;
const MAX_OPEN = 20;

/** Reference value of one piece in whole CZK (TCGplayer USD first, then Cardmarket EUR). */
export function refValue(printing) {
  const r = one(
    `SELECT amount,currency FROM prices WHERE printing_id=? AND currency IN ('USD','EUR')
     ORDER BY currency='USD' DESC,observed DESC,id DESC LIMIT 1`,
    printing,
  );
  const v = r ? convert(r.amount, r.currency, 'CZK') : null;
  return v == null ? null : Math.round(v);
}
/** Pieces promised in accepted trades (optionally not counting one trade). */
export function reserved(u, p, except = 0) {
  return one(
    `SELECT coalesce(sum(i.qty),0) n FROM trade2_items i JOIN trade2 t ON t.id=i.trade_id
     WHERE t.state='accepted' AND t.id<>? AND i.printing_id=? AND ((i.side='a' AND t.a_user=?) OR (i.side='b' AND t.b_user=?))`,
    except,
    p,
    u,
    u,
  ).n;
}
/** Pieces a user can still trade: owned, not graded, not reserved. */
export function free(u, p, except = 0) {
  return quantity(u, p) - one('SELECT count(*) n FROM grades WHERE user_id=? AND printing_id=?', u, p).n - reserved(u, p, except);
}
function info(ids) {
  if (!ids.length) return new Map();
  return new Map(
    all(
      `SELECT p.id printing,p.variant,p.edition,c.id card_id,c.name,c.number,c.image,s.code,s.name set_name FROM printings p
       JOIN illustrated_cards c ON c.id=p.card_id JOIN sets s ON s.id=c.set_id WHERE p.id IN (SELECT value FROM json_each(?))`,
      JSON.stringify([...new Set(ids)]),
    ).map((r) => [r.printing, r]),
  );
}
export const withInfo = (rows, key = 'printing') => {
  const map = info(rows.map((r) => r[key]));
  return rows.map((r) => ({ ...map.get(r[key]), ...r }));
};
function trader(id) {
  return one('SELECT id,handle,visible,password IS NOT NULL member,created FROM users WHERE id=?', id);
}
const publicTrader = (t) => t && t.visible && t.member;

function parseItems(list) {
  if (list == null) return [];
  if (!Array.isArray(list)) fail('invalid_trade');
  if (list.length > MAX_ITEMS) fail('too_many_items');
  const seen = new Map();
  for (const x of list) {
    const printing = str(x?.printing, 500);
    if (!one('SELECT 1 FROM printings WHERE id=?', printing)) fail('printing_not_found', 404);
    if (seen.has(printing)) fail('duplicate_item');
    const condition = x.condition ? (CONDITIONS.includes(x.condition) ? x.condition : fail('invalid_choice')) : null;
    seen.set(printing, { printing, qty: int(Number(x.qty), 1, 999), condition });
  }
  return [...seen.values()];
}

/* ---------- Proposing ---------- */
const itemKey = (give, want) =>
  [...give.map((i) => ['a', i.printing, i.qty, i.condition || null]), ...want.map((i) => ['b', i.printing, i.qty, i.condition || null])]
    .map((x) => JSON.stringify(x))
    .sort()
    .join();
/** My open proposal to this collector with exactly these cards and money, if there is one. */
function sameOpen(u, partner, cash, give, want) {
  const key = itemKey(give, want);
  for (const t of all("SELECT id FROM trade2 WHERE a_user=? AND b_user=? AND cash_czk=? AND state='proposed' ORDER BY id DESC", u, partner, cash)) {
    const rows = itemsOf(t.id).map((i) => ({ ...i, printing: i.printing_id }));
    if (itemKey(rows.filter((i) => i.side === 'a'), rows.filter((i) => i.side === 'b')) === key) return t.id;
  }
  return null;
}
export function proposeTrade(u, b) {
  return transaction(() => {
    const partner = trader(int(Number(b.partner), 1, MAX));
    // A private collector takes no new proposals, but whoever wrote first can get a counter-offer.
    if (!partner || partner.id === u || (!publicTrader(partner) && !(b.parent && partner.member))) fail('invalid_trade');
    assertCanContact(u, partner.id);
    if (one("SELECT count(*) n FROM trade2 WHERE a_user=? AND state='proposed'", u).n >= MAX_OPEN) fail('too_many_open', 409);
    const give = parseItems(b.give),
      want = parseItems(b.want);
    const cash = int(Math.round(Number(b.cash || 0)), -1000000, 1000000);
    if (!give.length && !want.length) fail('empty_trade');
    // A side without cards must at least bring money (a plain sale or purchase).
    if ((!give.length && cash <= 0) || (!want.length && cash >= 0)) fail('empty_trade');
    if (give.some((g) => want.some((w) => w.printing === g.printing))) fail('invalid_trade');
    let parent = null;
    if (b.parent) {
      parent = one("SELECT * FROM trade2 WHERE id=? AND state='proposed' AND b_user=? AND a_user=?", int(Number(b.parent), 1, MAX), u, partner.id);
      if (!parent) fail('trade_not_found', 404);
    }
    for (const g of give) if (free(u, g.printing) < g.qty) fail('not_enough', 409);
    // Ask only for the partner's public offers, or (in a counter-offer) what they proposed.
    const proposed = parent
      ? new Map(all("SELECT printing_id,qty FROM trade2_items WHERE trade_id=? AND side='a'", parent.id).map((r) => [r.printing_id, r.qty]))
      : new Map();
    for (const w of want) {
      const listed = (publicTrader(partner) && one("SELECT qty FROM listings WHERE user_id=? AND printing_id=? AND kind='offer'", partner.id, w.printing)?.qty) || 0;
      if (w.qty > Math.max(listed, proposed.get(w.printing) || 0)) fail('not_offered', 409);
      if (free(partner.id, w.printing) < w.qty) fail('not_enough', 409);
    }
    const note = b.note ? cleanText(str(b.note, 1000, false)) || null : null;
    // Sending the same proposal again keeps one: the open one is returned, with the newest note.
    const same = parent ? null : sameOpen(u, partner.id, cash, give, want);
    if (same) {
      if (note) run('UPDATE trade2 SET note=?,updated=CURRENT_TIMESTAMP WHERE id=?', note, same);
      return { id: same };
    }
    const id = Number(
      run('INSERT INTO trade2(a_user,b_user,cash_czk,note,parent_id) VALUES(?,?,?,?,?)', u, partner.id, cash, note, parent?.id ?? null).lastInsertRowid,
    );
    let totalValueCzk = 0;
    for (const [side, list] of [
      ['a', give],
      ['b', want],
    ])
      for (const i of list) {
        const val = refValue(i.printing);
        totalValueCzk += (val || 0) * i.qty;
        run('INSERT INTO trade2_items(trade_id,side,printing_id,qty,condition,value_czk) VALUES(?,?,?,?,?,?)', id, side, i.printing, i.qty, i.condition, val);
      }
    initProtection(id, { mode: b.protection || 'direct', cashCzk: cash, totalValueCzk: Math.round(totalValueCzk / 2) || totalValueCzk });
    if (parent) run("UPDATE trade2 SET state='countered',closed_by=?,updated=CURRENT_TIMESTAMP WHERE id=?", u, parent.id);
    return { id };
  });
}

/* ---------- Accept, decline, cancel, handover ---------- */
const itemsOf = (id) => all('SELECT * FROM trade2_items WHERE trade_id=? ORDER BY side,printing_id', id);
function checkFree(t, except = 0) {
  for (const i of itemsOf(t.id)) {
    const owner = i.side === 'a' ? t.a_user : t.b_user;
    if (free(owner, i.printing_id, except) < i.qty) fail('not_enough', 409);
  }
}
function take(user, printing, n) {
  for (const h of all('SELECT album_id,qty FROM holdings WHERE user_id=? AND printing_id=? ORDER BY album_id', user, printing)) {
    const use = Math.min(n, h.qty);
    changeQuantity(user, printing, h.album_id, -use);
    n -= use;
    if (!n) return;
  }
  if (n) fail('not_enough', 409);
}
function lowerListing(user, printing, kind, n) {
  const l = one('SELECT qty FROM listings WHERE user_id=? AND printing_id=? AND kind=?', user, printing, kind);
  if (!l) return;
  if (l.qty <= n) run('DELETE FROM listings WHERE user_id=? AND printing_id=? AND kind=?', user, printing, kind);
  else run('UPDATE listings SET qty=? WHERE user_id=? AND printing_id=? AND kind=?', l.qty - n, user, printing, kind);
}
function complete(t) {
  checkFree(t, t.id); // its own reservation does not count against it
  for (const i of itemsOf(t.id)) {
    const from = i.side === 'a' ? t.a_user : t.b_user,
      to = i.side === 'a' ? t.b_user : t.a_user;
    // Read the offer before take(): changeQuantity() drops an offer larger than what is left, and
    // the rest of a listing must survive a partial handover (audit M04: 1 of 3 → 2 still offered).
    const offered = one("SELECT qty FROM listings WHERE user_id=? AND printing_id=? AND kind='offer'", from, i.printing_id)?.qty || 0;
    take(from, i.printing_id, i.qty);
    changeQuantity(to, i.printing_id, albumFor(to), i.qty);
    const left = Math.min(offered - i.qty, quantity(from, i.printing_id));
    if (left > 0)
      run(
        "INSERT INTO listings(user_id,printing_id,kind,qty) VALUES(?,?,'offer',?) ON CONFLICT(user_id,printing_id,kind) DO UPDATE SET qty=excluded.qty",
        from,
        i.printing_id,
        left,
      );
    else run("DELETE FROM listings WHERE user_id=? AND printing_id=? AND kind='offer'", from, i.printing_id);
    lowerListing(to, i.printing_id, 'want', i.qty);
  }
  run("UPDATE trade2 SET state='completed',completed=CURRENT_TIMESTAMP,updated=CURRENT_TIMESTAMP WHERE id=?", t.id);
  markProtectionReleased(t.id);
  // Other proposals that counted on the cards just handed over can never be accepted: close them.
  for (const i of itemsOf(t.id)) {
    const from = i.side === 'a' ? t.a_user : t.b_user;
    const left = free(from, i.printing_id);
    run(
      `UPDATE trade2 SET state='cancelled',closed_by=NULL,updated=CURRENT_TIMESTAMP WHERE state='proposed' AND id IN (
         SELECT o.id FROM trade2 o JOIN trade2_items x ON x.trade_id=o.id
         WHERE x.printing_id=? AND x.qty>? AND ((x.side='a' AND o.a_user=?) OR (x.side='b' AND o.b_user=?)))`,
      i.printing_id,
      left,
      from,
      from,
    );
  }
}
export function actTrade(u, b) {
  return transaction(() => {
    const t = one('SELECT * FROM trade2 WHERE id=? AND (a_user=? OR b_user=?)', int(Number(b.id), 1, MAX), u, u);
    if (!t) fail('trade_not_found', 404);
    const me = t.a_user === u ? 'a' : 'b';
    const set = (sql, ...args) => run('UPDATE trade2 SET ' + sql + ',updated=CURRENT_TIMESTAMP WHERE id=?', ...args, t.id);
    switch (b.action) {
      case 'accept':
        if (t.state !== 'proposed' || me !== 'b') fail('invalid_trade', 409);
        assertCanContact(u, t.a_user);
        checkFree(t);
        set("state='accepted',accepted=CURRENT_TIMESTAMP");
        break;
      case 'decline':
        if (t.state !== 'proposed' || me !== 'b') fail('invalid_trade', 409);
        set("state='declined',closed_by=?", u);
        break;
      case 'cancel':
        if (!((t.state === 'proposed' && me === 'a') || t.state === 'accepted')) fail('invalid_trade', 409);
        set("state='cancelled',closed_by=?", u);
        break;
      case 'done': {
        if (t.state !== 'accepted') fail('invalid_trade', 409);
        if (getProtection(t.id)?.status === 'disputed') fail('trade_disputed', 409);
        set(me + '_done=CURRENT_TIMESTAMP');
        const now = one('SELECT * FROM trade2 WHERE id=?', t.id);
        if (now.a_done && now.b_done) complete(now);
        break;
      }
      case 'undo':
        if (t.state !== 'accepted' || !t[me + '_done']) fail('invalid_trade', 409);
        set(me + '_done=NULL');
        break;
      default:
        fail('invalid_choice');
    }
    return tradeDetail(u, t.id);
  });
}

export function reviewTrade(u, b) {
  const t = one("SELECT * FROM trade2 WHERE id=? AND state='completed' AND (a_user=? OR b_user=?)", int(Number(b.id), 1, MAX), u, u);
  if (!t) fail('review_not_allowed', 409);
  if (one('SELECT 1 FROM trade_reviews WHERE trade_id=? AND author=?', t.id, u)) fail('review_exists', 409);
  run(
    'INSERT INTO trade_reviews(trade_id,author,subject,rating,comment) VALUES(?,?,?,?,?)',
    t.id,
    u,
    t.a_user === u ? t.b_user : t.a_user,
    int(Number(b.rating), 1, 5),
    b.comment ? cleanText(str(b.comment, 300, false)) || null : null,
  );
  return tradeDetail(u, t.id);
}

/* ---------- Reading ---------- */
export function tradeDetail(u, id) {
  const t = one('SELECT * FROM trade2 WHERE id=? AND (a_user=? OR b_user=?)', int(Number(id), 1, MAX), u, u);
  if (!t) fail('trade_not_found', 404);
  const me = t.a_user === u ? 'a' : 'b';
  const other = me === 'a' ? t.b_user : t.a_user;
  const items = withInfo(itemsOf(t.id).map((i) => ({ ...i, printing: i.printing_id, value: i.value_czk })));
  const give = items.filter((i) => i.side === me),
    get = items.filter((i) => i.side !== me);
  const partner = trustOf(other);
  const { balance: bal, warnings } = tradeWarnings({ give, get, cash: t.cash_czk, mine: me, partner });
  const reviews = all('SELECT author,rating,comment,created FROM trade_reviews WHERE trade_id=?', t.id);
  const actions = [];
  if (t.state === 'proposed' && me === 'b') actions.push('accept', 'decline', 'counter');
  if ((t.state === 'proposed' && me === 'a') || t.state === 'accepted') actions.push('cancel');
  if (t.state === 'accepted') actions.push(t[me + '_done'] ? 'undo' : 'done');
  if (t.state === 'completed' && !reviews.some((r) => r.author === u)) actions.push('review');
  return {
    id: t.id,
    state: t.state,
    me,
    mine: me === 'a' ? 'proposer' : 'recipient',
    created: t.created,
    updated: t.updated,
    accepted: t.accepted,
    completed: t.completed,
    note: t.note,
    cash: t.cash_czk,
    parent: t.parent_id,
    child: one('SELECT id FROM trade2 WHERE parent_id=? ORDER BY id DESC LIMIT 1', t.id)?.id || null,
    doneMe: !!t[me + '_done'],
    doneThem: !!t[(me === 'a' ? 'b' : 'a') + '_done'],
    closedByMe: t.closed_by === u,
    give,
    get,
    balance: bal,
    warnings,
    partner,
    reviews: reviews.map((r) => ({ ...r, mine: r.author === u })),
    actions,
    protection: getProtection(t.id),
    isDemoPartner: partner?.handle === 'demo-trader',
  };
}

/** Trades waiting for this collector: proposals to answer and handovers to confirm. */
export const tradesWaiting = (u) =>
  one(
    `SELECT count(*) n FROM trade2 WHERE (state='proposed' AND b_user=?)
       OR (state='accepted' AND ((a_user=? AND a_done IS NULL) OR (b_user=? AND b_done IS NULL)))`,
    u,
    u,
    u,
  ).n;

export function tradeList(u) {
  const rows = all('SELECT * FROM trade2 WHERE a_user=? OR b_user=? ORDER BY updated DESC,id DESC LIMIT 200', u, u);
  const handles = new Map(all('SELECT id,handle FROM users WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(rows.flatMap((t) => [t.a_user, t.b_user]))).map((r) => [r.id, r.handle]));
  const counts = new Map(
    all(
      `SELECT trade_id,side,sum(qty) n,sum(qty*coalesce(value_czk,0)) v FROM trade2_items WHERE trade_id IN (SELECT value FROM json_each(?)) GROUP BY trade_id,side`,
      JSON.stringify(rows.map((t) => t.id)),
    ).map((r) => [r.trade_id + r.side, r]),
  );
  return rows.map((t) => {
    const me = t.a_user === u ? 'a' : 'b',
      them = me === 'a' ? 'b' : 'a';
    return {
      id: t.id,
      state: t.state,
      me,
      partner: handles.get(me === 'a' ? t.b_user : t.a_user),
      give: counts.get(t.id + me)?.n || 0,
      get: counts.get(t.id + them)?.n || 0,
      giveValue: Math.round(counts.get(t.id + me)?.v || 0),
      getValue: Math.round(counts.get(t.id + them)?.v || 0),
      cash: t.cash_czk,
      waiting:
        (t.state === 'proposed' && me === 'b') || (t.state === 'accepted' && !t[me + '_done']) || (t.state === 'completed' && !one('SELECT 1 FROM trade_reviews WHERE trade_id=? AND author=?', t.id, u)),
      updated: t.updated,
    };
  });
}

/** Two-way matches inside the active game: their public offers ∩ my wants, their public wants ∩ my free cards. */
export function matches(u, scope = 'world') {
  const me = placeOf(u);
  if (!me) scope = 'world'; // no own place, nothing to measure from
  const wants = [
    ...new Set(
      [
        ...all('SELECT printing_id FROM wish_items WHERE user_id=? AND lang_hidden(printing_id)=0', u),
        ...all("SELECT printing_id FROM listings WHERE user_id=? AND kind='want' AND lang_hidden(printing_id)=0", u),
      ].map((r) => r.printing_id),
    ),
  ];
  const offers = all(
    `SELECT l.user_id,l.printing_id printing,l.qty FROM listings l JOIN users x ON x.id=l.user_id
     WHERE l.kind='offer' AND x.visible=1 AND x.password IS NOT NULL AND l.user_id<>? AND l.printing_id IN (SELECT value FROM json_each(?))`,
    u,
    JSON.stringify(wants),
  ).filter((o) => free(o.user_id, o.printing) > 0);
  const theirWants = all(
    `SELECT l.user_id,l.printing_id printing,l.qty FROM listings l JOIN users x ON x.id=l.user_id
     WHERE l.kind='want' AND x.visible=1 AND x.password IS NOT NULL AND l.user_id<>? AND lang_hidden(l.printing_id)=0
       AND l.printing_id IN (SELECT DISTINCT printing_id FROM holdings WHERE user_id=?)`,
    u,
    u,
  ).filter((w) => free(u, w.printing) > 0);
  const people = new Map();
  const hidden = hiddenFor(u);
  const bucket = (id) => {
    if (!people.has(id)) people.set(id, { get: [], give: [] });
    return people.get(id);
  };
  for (const o of offers) if (!hidden.has(o.user_id)) bucket(o.user_id).get.push(o);
  for (const w of theirWants) if (!hidden.has(w.user_id)) bucket(w.user_id).give.push(w);
  return [...people.entries()]
    .map(([id, m]) => {
      const get = withInfo(m.get).map((x) => ({ ...x, value: refValue(x.printing) }));
      const give = withInfo(m.give).map((x) => ({ ...x, value: refValue(x.printing), free: free(u, x.printing) }));
      const partner = trustOf(id);
      return {
        partner,
        near: me ? nearness(me, partner?.place) : 'world',
        get,
        give,
        balance: balance({ give: give.map((x) => ({ qty: 1, value: x.value })), get: get.map((x) => ({ qty: 1, value: x.value })) }),
        both: !!(get.length && give.length),
      };
    })
    .filter((m) => inScope(SCOPES.includes(scope) ? scope : 'world', m.near))
    .sort((a, b) => b.both - a.both || SCOPES.indexOf(b.near) - SCOPES.indexOf(a.near) || b.get.length + b.give.length - (a.get.length + a.give.length));
}

/** Everything the composer needs for one partner, optionally prefilled from a counter-offer. */
function compose(u, q) {
  const partner = trader(int(Number(q.partner), 1, MAX));
  const open = publicTrader(partner);
  if (!partner || partner.id === u || (!open && !(q.parent && partner.member))) fail('invalid_trade');
  assertCanContact(u, partner.id);
  // The lists of a private partner stay private: a counter-offer works with the proposed cards only.
  const listed = (kind) => (open ? all('SELECT printing_id printing,qty FROM listings WHERE user_id=? AND kind=?', partner.id, kind) : []);
  const myWants = new Set(
    [...all('SELECT printing_id FROM wish_items WHERE user_id=?', u), ...all("SELECT printing_id FROM listings WHERE user_id=? AND kind='want'", u)].map((r) => r.printing_id),
  );
  const offers = withInfo(withTerms(listed('offer'), partner.id))
    .map((o) => ({ ...o, qty: Math.min(o.qty, free(partner.id, o.printing)), value: refValue(o.printing), wanted: myWants.has(o.printing) }))
    .filter((o) => o.qty > 0)
    .sort((a, b) => b.wanted - a.wanted || (b.value || 0) - (a.value || 0));
  const theirWants = withInfo(listed('want'))
    .map((w) => ({ ...w, free: free(u, w.printing), value: refValue(w.printing) }))
    .filter((w) => w.free > 0);
  let prefill = { give: theirWants.map((w) => ({ printing: w.printing, qty: Math.min(w.qty, w.free) })), want: offers.filter((o) => o.wanted).map((o) => ({ printing: o.printing, qty: 1 })), cash: 0 };
  let parent = null;
  if (q.parent) {
    const p = one("SELECT * FROM trade2 WHERE id=? AND state='proposed' AND b_user=? AND a_user=?", int(Number(q.parent), 1, MAX), u, partner.id);
    if (!p) fail('trade_not_found', 404);
    parent = p.id;
    const items = itemsOf(p.id);
    // Counter-offer: sides swap, the original proposer's cards become what I ask for.
    const extra = withInfo(items.filter((i) => i.side === 'a' && !offers.some((o) => o.printing === i.printing_id)).map((i) => ({ printing: i.printing_id, qty: i.qty })));
    for (const x of extra) offers.push({ ...x, qty: Math.min(x.qty, free(partner.id, x.printing)), value: refValue(x.printing), wanted: myWants.has(x.printing), proposed: true });
    prefill = {
      give: items.filter((i) => i.side === 'b').map((i) => ({ printing: i.printing_id, qty: i.qty, condition: i.condition })),
      want: items.filter((i) => i.side === 'a').map((i) => ({ printing: i.printing_id, qty: i.qty })),
      cash: -p.cash_czk,
    };
  }
  const mine = withInfo(prefill.give.map((g) => ({ ...g }))).map((g) => ({ ...g, free: free(u, g.printing), value: refValue(g.printing) }));
  return { partner: trustOf(partner.id), offers, theirWants, mine, prefill, parent, protectionModes: activeModes() };
}

/** My cards that can still be traded, by name, number or set code. */
function searchMine(u, q, printing = '') {
  const term = String(q || '').trim();
  if (term.length < 2 && !printing) return [];
  return withInfo(
    all(
      `SELECT h.printing_id printing,sum(h.qty) qty FROM holdings h JOIN printings p ON p.id=h.printing_id JOIN cards c ON c.id=p.card_id JOIN sets s ON s.id=c.set_id
       WHERE h.user_id=? AND (?<>'' AND h.printing_id=? OR ?='' AND (instr(lower(c.name),lower(?))>0 OR ltrim(c.number,'0')=ltrim(?,'0') OR lower(s.code)=lower(?)))
       GROUP BY h.printing_id ORDER BY c.name LIMIT 40`,
      u,
      printing,
      printing,
      printing,
      term,
      term,
      term,
    ),
  )
    .map((r) => ({ ...r, free: free(u, r.printing), value: refValue(r.printing) }))
    .filter((r) => r.free > 0)
    .map((r) => {
      const l = one("SELECT printing_id printing,qty FROM listings WHERE user_id=? AND printing_id=? AND kind='offer'", u, r.printing);
      return { ...r, offer: l ? withTerms([l], u)[0] : null };
    });
}

/* ---------- Settings, profile, showcase ---------- */
function settings(u) {
  const me = one('SELECT visible,password IS NOT NULL member FROM users WHERE id=?', u);
  return {
    regions: REGIONS,
    region: (({ region, meetup, post } = {}) => (region ? { region, meetup, post } : null))(one('SELECT region,meetup,post FROM user_regions WHERE user_id=?', u)),
    place: placeOf(u),
    albums: all('SELECT a.id,a.name,(SELECT count(*) FROM holdings h WHERE h.album_id=a.id) items,EXISTS(SELECT 1 FROM album_showcase s WHERE s.album_id=a.id) shown FROM albums a WHERE a.user_id=? ORDER BY a.id', u),
    visible: !!me?.visible,
    member: !!me?.member,
  };
}
function saveSettings(u, b) {
  return transaction(() => {
    if (b.place) {
      // Market by place: continent → country → region → city (public/v2-geo.js).
      const p = parsePlace(b.place);
      run(
        `INSERT INTO user_regions(user_id,region,meetup,post,continent,country,area,city,city_key) VALUES(?,?,?,?,?,?,?,?,?)
         ON CONFLICT(user_id) DO UPDATE SET region=excluded.region,meetup=excluded.meetup,post=excluded.post,continent=excluded.continent,
         country=excluded.country,area=excluded.area,city=excluded.city,city_key=excluded.city_key,updated=CURRENT_TIMESTAMP`,
        u,
        p.region,
        Number(!!b.meetup),
        Number(!!b.post),
        p.continent,
        p.country,
        p.area,
        p.city,
        p.cityKey,
      );
    } else if (b.place === null) run('DELETE FROM user_regions WHERE user_id=?', u);
    else if (b.region) {
      if (!REGIONS.includes(b.region)) fail('invalid_choice');
      run(
        'INSERT INTO user_regions(user_id,region,meetup,post) VALUES(?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET region=excluded.region,meetup=excluded.meetup,post=excluded.post,updated=CURRENT_TIMESTAMP',
        u,
        b.region,
        Number(!!b.meetup),
        Number(!!b.post),
      );
    } else if (b.region === '') run('DELETE FROM user_regions WHERE user_id=?', u);
    if (Array.isArray(b.showcase)) {
      const ids = [...new Set(b.showcase.map((x) => albumFor(u, int(Number(x), 1, MAX))))];
      if (ids.length > 6) fail('too_many_items');
      run('DELETE FROM album_showcase WHERE user_id=?', u);
      for (const id of ids) run('INSERT INTO album_showcase(album_id,user_id) VALUES(?,?)', id, u);
    }
    return settings(u);
  });
}
function profilePublic(u, handle) {
  const t = one('SELECT id,handle,visible,password IS NOT NULL member FROM users WHERE handle=? COLLATE NOCASE', str(handle, 60));
  if (!t || (t.id !== u && !publicTrader(t))) fail('trader_not_found', 404);
  if (t.id !== u && hiddenFor(u).has(t.id)) {
    // The blocker still reaches the page to unblock; for the blocked side and suspended users it does not exist.
    if (!blockedBy(u, t.id)) fail('trader_not_found', 404);
    return { trader: { id: t.id, handle: t.handle }, self: false, blocked: true, offers: [], wants: [], showcase: [], reviews: [] };
  }
  const showcase = all('SELECT a.id,a.name FROM album_showcase s JOIN albums a ON a.id=s.album_id WHERE s.user_id=? ORDER BY a.id', t.id).map((a) => {
    const rows = all(
      `SELECT c.id,c.name,c.number,c.image,s.code,sum(h.qty) qty FROM holdings h JOIN printings p ON p.id=h.printing_id JOIN illustrated_cards c ON c.id=p.card_id
       JOIN sets s ON s.id=c.set_id WHERE h.album_id=? GROUP BY c.id ORDER BY s.released DESC,c.number LIMIT 60`,
      a.id,
    );
    return { ...a, cards: rows, total: one('SELECT count(DISTINCT p.card_id) n FROM holdings h JOIN printings p ON p.id=h.printing_id WHERE h.album_id=?', a.id).n };
  });
  const listed = (kind) =>
    withInfo(all('SELECT printing_id printing,qty FROM listings WHERE user_id=? AND kind=? ORDER BY printing_id LIMIT 200', t.id, kind)).map((x) => ({ ...x, value: refValue(x.printing) }));
  return { trader: trustOf(t.id), self: t.id === u, offers: withTerms(listed('offer'), t.id), wants: listed('want'), showcase, reviews: reviewsOf(t.id) };
}

register({
  'GET trades': { auth: 'member', fn: ({ u }) => tradeList(u) },
  'GET trade': { auth: 'member', fn: ({ u, q }) => tradeDetail(u, q.id) },
  'POST trade': { auth: 'member', fn: ({ u, b }) => proposeTrade(u, b) },
  'POST trade-action': { auth: 'member', fn: ({ u, b }) => actTrade(u, b) },
  'POST trade-review': { auth: 'member', fn: ({ u, b }) => reviewTrade(u, b) },
  'GET trade-matches': { auth: 'member', fn: ({ u, q }) => matches(u, q.scope) },
  'GET trade-compose': { auth: 'member', fn: ({ u, q }) => compose(u, q) },
  'GET trade-mine': { auth: 'member', fn: ({ u, q }) => searchMine(u, q.q, q.printing ? str(q.printing, 500) : '') },
  'GET trade-settings': { auth: 'user', fn: ({ u }) => settings(u) },
  'POST trade-settings': { auth: 'member', fn: ({ u, b }) => saveSettings(u, b) },
  'GET trader': { auth: 'user', fn: ({ u, q }) => profilePublic(u, q.handle) },
});
