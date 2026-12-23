// Market by place (migration 15, public/v2-geo.js): where a collector trades, from the continent
// down to the city, and public offers filtered by continent or country, nearest first. Only what the user
// typed is stored (no coordinates, no address); private profiles never appear.
import { one, all, fail } from '../db.mjs';
import { register } from './routes.mjs';
import { cleanPlace, cleanWhere, inWhere, nearness, placesOf, SCOPES } from '../../public/v2-geo.js';
import { trustOf } from './trust.mjs';
import { hiddenFor } from './safety.mjs';
import { free } from './trades.mjs';
import { withTerms, sealedOffers } from './offer-terms.mjs';

/** A user's place, or null when they have not set one. */
export function placeOf(u) {
  const r = one('SELECT region,continent,country,area,city,meetup,post FROM user_regions WHERE user_id=?', u);
  if (!r || (!r.continent && !r.country)) return null;
  return { continent: r.continent, country: r.country, area: r.area, city: r.city, meetup: !!r.meetup, post: !!r.post };
}
/** Clean place from a form body, or fail('invalid_choice'). */
export function parsePlace(b) {
  try {
    return cleanPlace(b);
  } catch {
    fail('invalid_choice');
  }
}

/** Same eight public bundles in the collector feed and in the full shop hub. */
export function publicLots(hidden) {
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
  return parsedLots.map((l) => ({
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
}

/** Public offers of other collectors (cards of the active game) grouped by owner, nearest first, with the places that have any. */
function offers(u, q) {
  const me = placeOf(u);
  const where = cleanWhere(q.where);
  const term = String(q.q || '').trim().slice(0, 60);
  const rows = all(
    `SELECT l.user_id,l.printing_id printing,l.qty,p.variant,p.edition,c.id card_id,c.name,c.number,c.image,s.code,s.name set_name
     FROM listings l JOIN users x ON x.id=l.user_id JOIN printings p ON p.id=l.printing_id
     JOIN illustrated_cards c ON c.id=p.card_id JOIN sets s ON s.id=c.set_id
     WHERE l.kind='offer' AND x.visible=1 AND x.password IS NOT NULL AND l.user_id<>? AND lang_hidden(l.printing_id)=0
       AND (?='' OR instr(lower(c.name),lower(?))>0 OR lower(s.code)=lower(?) OR instr(lower(x.handle),lower(?))>0)
     ORDER BY l.user_id LIMIT 2000`,
    u,
    term,
    term,
    term,
    term.replace(/^@/, ''),
  );
  const by = new Map();
  const hidden = hiddenFor(u);
  for (const r of rows) {
    if (hidden.has(r.user_id)) continue;
    // Only what can still be traded: graded or promised copies are not on offer (as on the profile).
    r.qty = Math.min(r.qty, free(r.user_id, r.printing));
    if (r.qty < 1) continue;
    if (!by.has(r.user_id)) by.set(r.user_id, []);
    by.get(r.user_id).push({ kind: 'card', ...r });
  }
  // Sealed products stand in the same list; they come first, because a page shows only a few offers.
  for (const o of sealedOffers(u, { term, limit: 1000 })) {
    if (!by.has(o.user_id)) by.set(o.user_id, []);
    by.get(o.user_id).unshift(o);
  }
  const only = ['card', 'sealed'].includes(q.kind) ? q.kind : '';
  const kinds = { card: 0, sealed: 0 };
  const found = [];
  const people = [];
  for (const [id, every] of by) {
    const list = only ? every.filter((o) => o.kind === only) : every;
    const place = placeOf(id);
    const near = me ? nearness(me, place) : 'world';
    if (list.length) found.push({ place, n: list.length });
    if (!inWhere(where, place)) continue;
    for (const o of every) kinds[o.kind]++;
    if (!list.length) continue;
    people.push({ trader: trustOf(id), place, near, total: list.length, offers: list.slice(0, 12).map((o) => (o.kind === 'card' ? withTerms([o])[0] : o)) });
  }
  const rank = (n) => SCOPES.indexOf(n);
  people.sort((a, b) => rank(b.near) - rank(a.near) || (b.trader?.trades || 0) - (a.trader?.trades || 0) || b.total - a.total);
  return { me, where, q: term, places: placesOf(found), kind: only, kinds, people: people.slice(0, 60), ...(q.lots === '1' ? { lots: publicLots(hidden) } : {}) };
}

register({
  'GET market-offers': { auth: 'user', fn: ({ u, q }) => offers(u, q) },
});
