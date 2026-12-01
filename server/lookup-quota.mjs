// Limits for the catalogue lookups and photo recognisers of own collections (server/isbn.mjs,
// music.mjs, products-lookup.mjs, lego.mjs, games-lookup.mjs, nature.mjs, item-scan.mjs).
// Every outside service there is free or has a free tier with its own rules, so:
//  - lookupLimit(u): a member's catalogue questions, cached or not, at most 40 per 10 minutes and
//    300 a day (in memory, like the other per-member limits). Typing and pressing "Najít" a few
//    times never comes near; a script asking for thousands of codes stops here, not at the
//    provider, who would block the server's address for everyone.
//  - spendDaily(api, cap): one counter per outside service and UTC day for the whole server
//    (table api_daily_quota, migration 37), for services with a daily allowance (Pl@ntNet,
//    UPCitemdb). false means "not today", and the caller skips that service.
//  - spendUserDay(u, api, cap): the same per member (table api_user_day), for photo recognisers
//    whose every call costs (remote AI, Pl@ntNet, Brickognize). Over the cap it fails try_later.
import { one, run, fail } from './db.mjs';

const recent = new Map();
export function lookupLimit(u, now = Date.now()) {
  if (!u) return;
  const list = (recent.get(u) || []).filter((t) => t > now - 864e5);
  if (list.filter((t) => t > now - 6e5).length >= 40 || list.length >= 300) fail('try_later', 429);
  list.push(now);
  recent.set(u, list);
  if (recent.size > 5000) for (const [k, v] of recent) if (!v.some((t) => t > now - 864e5)) recent.delete(k);
}
/** Tests only. */
export const resetLookupLimit = () => recent.clear();

const dayOf = (now) => now.toISOString().slice(0, 10);
const weekAgo = (now, days) => dayOf(new Date(now - days * 864e5));

export function spendDaily(api, cap, now = new Date()) {
  const day = dayOf(now);
  const used = one('SELECT calls FROM api_daily_quota WHERE api=? AND day=?', api, day)?.calls ?? 0;
  if (used >= cap) return false;
  run('INSERT INTO api_daily_quota(api,day,calls) VALUES(?,?,1) ON CONFLICT(api,day) DO UPDATE SET calls=calls+1', api, day);
  run('DELETE FROM api_daily_quota WHERE day < ?', weekAgo(now, 14));
  return true;
}

export function spendUserDay(u, api, cap, now = new Date()) {
  const day = dayOf(now);
  const used = one('SELECT calls FROM api_user_day WHERE user_id=? AND api=? AND day=?', u, api, day)?.calls ?? 0;
  if (used >= cap) fail('try_later', 429);
  run('INSERT INTO api_user_day(user_id,api,day,calls) VALUES(?,?,?,1) ON CONFLICT(user_id,api,day) DO UPDATE SET calls=calls+1', u, api, day);
  run('DELETE FROM api_user_day WHERE day < ?', weekAgo(now, 7));
}
