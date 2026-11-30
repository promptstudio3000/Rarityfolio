// The dashboard's "Dnes" block: the few things worth a look right now. Everything stays inside the
// active game (lang_hidden), so a Magic dashboard never reports a Pokémon card or goal.
import { all, one, activeGame, gameOf, jpShown } from './db.mjs';
import { lastHistoryDay, pragueDay } from './price-history.mjs';
import { progress } from './v2/goals.mjs';
import { matches } from './v2/trades.mjs';
import { calendarEvents, addDays } from './v2/calendar.mjs';

const RISE = { days: 30, floor: 1, step: 0.05, rows: 3 };

/**
 * Own printings whose market price rose over the last 30 days, the biggest gain in money first
 * (price × copies). The base is the price valid 30 days ago; a history that starts later counts
 * from its first point.
 */
export function risers(user, { days = RISE.days, limit = RISE.rows } = {}) {
  const last = lastHistoryDay();
  if (!last) return [];
  const since = addDays(last, -days);
  return all(
    `WITH held AS (SELECT printing_id,sum(qty) qty FROM holdings WHERE user_id=? AND lang_hidden(printing_id)=0 GROUP BY printing_id),
     moved AS (SELECT h.printing_id,h.qty,
       (SELECT amount FROM price_history WHERE printing_id=h.printing_id ORDER BY day DESC LIMIT 1) now_usd,
       coalesce((SELECT amount FROM price_history WHERE printing_id=h.printing_id AND day<=? ORDER BY day DESC LIMIT 1),
                (SELECT amount FROM price_history WHERE printing_id=h.printing_id ORDER BY day LIMIT 1)) base_usd
       FROM held h)
     SELECT c.id,c.name,c.image,s.code,p.variant,m.qty,m.base_usd,m.now_usd,(m.now_usd-m.base_usd)/m.base_usd pct
     FROM moved m JOIN printings p ON p.id=m.printing_id JOIN illustrated_cards c ON c.id=p.card_id JOIN sets s ON s.id=c.set_id
     WHERE m.base_usd>=? AND m.now_usd>=m.base_usd*(1+?)
     ORDER BY (m.now_usd-m.base_usd)*m.qty DESC,c.id LIMIT ?`,
    user,
    since,
    RISE.floor,
    RISE.step,
    limit,
  );
}

/** The collector's own goal closest to completion (not finished yet), from the newest dozen. */
export function nearestGoal(user) {
  const open = all('SELECT * FROM goals WHERE user_id=? AND lang_hidden(set_id)=0 ORDER BY id DESC LIMIT 12', user)
    .map((g) => progress(user, g))
    .filter((g) => g.total && g.owned < g.total);
  open.sort((a, b) => b.owned / b.total - a.owned / a.total || a.missingTotal - b.missingTotal);
  const g = open[0];
  return g ? { id: g.id, name: g.name, owned: g.owned, total: g.total, unit: g.unit, set: g.set?.id || null } : null;
}

/** A set of the active game that comes out within two weeks. */
function nextRelease() {
  const today = pragueDay(),
    to = addDays(today, 14);
  if (activeGame() === 'pokemon') {
    const ev = calendarEvents({ from: today, to, kinds: ['set', 'special-set'], regions: jpShown() ? ['en', 'jp'] : ['en'] }).find(
      (x) => x.precision === 'day' && x.date >= today,
    );
    return ev ? { name: ev.title, date: ev.date, set: ev.set || null } : null;
  }
  const s = one("SELECT id,name,released FROM sets WHERE released>=? AND released<=? AND lang_hidden(id)=0 ORDER BY released,name LIMIT 1", today, to);
  return s ? { name: s.name, date: s.released, set: s.id } : null;
}

export function today(user, { member = false } = {}) {
  const game = activeGame();
  let traders = 0;
  if (member)
    try {
      // Collectors who offer a card of this game that I am looking for.
      traders = matches(user, 'world').filter((m) => m.get.some((x) => gameOf(x.printing) === game)).length;
    } catch {
      traders = 0;
    }
  return {
    days: RISE.days,
    risers: risers(user),
    goal: nearestGoal(user),
    alerts: one('SELECT count(*) n FROM wish_alerts WHERE user_id=? AND active=1 AND seen=0 AND lang_hidden(printing_id)=0', user).n,
    traders,
    release: nextRelease(),
  };
}
