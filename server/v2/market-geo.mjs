// Market by place (migration 15, public/v2-geo.js): where a collector trades, from the continent
// down to the city, and public offers filtered by how near their owner is. Only what the user
// typed is stored (no coordinates, no address); private profiles never appear.
import { one, all, fail } from '../db.mjs';
import { register } from './routes.mjs';
import { cleanPlace, nearness, inScope, SCOPES } from '../../public/v2-geo.js';
import { trustOf } from './trust.mjs';
import { hiddenFor } from './safety.mjs';
import { free } from './trades.mjs';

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

/** Packaging marks of an offer (columns of listings) the Market can filter by. */
export const PACKS = new Set(['sleeved', 'sealed']);

/** Public offers of other collectors (cards of the active game) grouped by owner, nearest first, with counts per scope. */
function offers(u, q) {
  const me = placeOf(u);
  // Without an own place nobody can be "in my country": a narrower circle would hide everyone.
  const scope = me && SCOPES.includes(q.scope) ? q.scope : 'world';
  const term = String(q.q || '').trim().slice(0, 60);
  const pack = PACKS.has(q.pack) ? q.pack : '';
  const rows = all(
    `SELECT l.user_id,l.printing_id printing,l.qty,l.sleeved,l.sealed,p.variant,p.edition,c.id card_id,c.name,c.number,c.image,s.code,s.name set_name
     FROM listings l JOIN users x ON x.id=l.user_id JOIN printings p ON p.id=l.printing_id
     JOIN illustrated_cards c ON c.id=p.card_id JOIN sets s ON s.id=c.set_id
     WHERE l.kind='offer' AND x.visible=1 AND x.password IS NOT NULL AND l.user_id<>? AND lang_hidden(l.printing_id)=0
       ${pack ? `AND l.${pack}=1` : ''}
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
    by.get(r.user_id).push(r);
  }
  const counts = Object.fromEntries(SCOPES.map((s) => [s, 0]));
  const people = [];
  for (const [id, list] of by) {
    const place = placeOf(id);
    const near = me ? nearness(me, place) : 'world';
    for (const s of SCOPES) if (inScope(s, near)) counts[s] += list.length;
    if (!inScope(scope, near)) continue;
    people.push({ trader: trustOf(id), place, near, total: list.length, offers: list.slice(0, 12) });
  }
  const rank = (n) => SCOPES.indexOf(n);
  people.sort((a, b) => rank(b.near) - rank(a.near) || (b.trader?.trades || 0) - (a.trader?.trades || 0) || b.total - a.total);
  return { me, scope, q: term, pack, counts, people: people.slice(0, 60) };
}

register({
  'GET market-offers': { auth: 'user', fn: ({ u, q }) => offers(u, q) },
});
