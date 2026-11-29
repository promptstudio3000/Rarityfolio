// P8 · trust signals for trades: trader history, reviews, region, and warnings about a
// proposal (unbalanced value, unpriced cards, new or poorly rated partner, high value).
import { one, all } from '../db.mjs';
import { balance } from '../../public/v2-trade-math.js';

export const REGIONS = ['PHA', 'STC', 'JHC', 'PLK', 'KVK', 'ULK', 'LBK', 'HKK', 'PAK', 'VYS', 'JHM', 'OLK', 'ZLK', 'MSK', 'SK', 'EU', 'WORLD'];
export const HIGH_VALUE = 5000; // CZK: suggest a personal handover or insured shipping

/** Public trading record of a user. */
export function trustOf(user) {
  const u = one('SELECT id,handle,created FROM users WHERE id=?', user);
  if (!u) return null;
  const done = one("SELECT count(*) n FROM trade2 WHERE state='completed' AND (a_user=? OR b_user=?)", user, user).n;
  const v1 = one("SELECT count(*) n FROM trades WHERE state='accept' AND (sender=? OR recipient=?)", user, user).n;
  const r = one('SELECT count(*) n,avg(rating) avg FROM trade_reviews WHERE subject=?', user);
  const region = one('SELECT region,meetup,post,continent,country,area,city FROM user_regions WHERE user_id=?', user) || null;
  return {
    id: u.id,
    handle: u.handle,
    since: u.created ? String(u.created).slice(0, 10) : null,
    trades: done + v1,
    reviews: r.n,
    rating: r.n ? Math.round(r.avg * 10) / 10 : null,
    region: region?.region || null,
    // Market by place (migration 15): what the user chose to show, no finer than the city.
    place: region && (region.continent || region.country) ? { continent: region.continent, country: region.country, area: region.area, city: region.city } : null,
    meetup: region ? !!region.meetup : null,
    post: region ? !!region.post : null,
  };
}

export function reviewsOf(user, limit = 10) {
  return all(
    `SELECT r.rating,r.comment,r.created,a.handle author,r.author author_id,r.trade_id FROM trade_reviews r JOIN users a ON a.id=r.author
     WHERE r.subject=? ORDER BY r.created DESC LIMIT ?`,
    user,
    limit,
  );
}

/**
 * Warnings for the person looking at a trade. give/get: [{qty, value}] in CZK, cash from
 * side a's point of view, mine: 'a' | 'b', partner: trustOf(partner).
 */
export function tradeWarnings({ give, get, cash = 0, mine = 'a', partner, now = new Date() }) {
  const b = balance({ give, get, cash, mine });
  const out = [];
  if (b.unbalanced) out.push({ code: 'unbalanced', ratio: b.ratio });
  if (b.unpriced) out.push({ code: 'unpriced', count: b.unpriced });
  if (partner) {
    const days = partner.since ? (+now - Date.parse(partner.since + 'T00:00:00Z')) / 86400000 : 0;
    if (!partner.trades) out.push({ code: 'new_trader' });
    if (days < 14) out.push({ code: 'new_account', days: Math.max(0, Math.floor(days)) });
    if (partner.reviews >= 2 && partner.rating < 3) out.push({ code: 'low_rating', rating: partner.rating });
    if (!partner.region) out.push({ code: 'no_region' });
  }
  if (Math.max(b.out, b.in) >= HIGH_VALUE) out.push({ code: 'high_value', value: Math.max(b.out, b.in) });
  return { balance: b, warnings: out };
}
