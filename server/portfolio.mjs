// Collection value: one reference price per owned printing (TCGplayer Market in USD, otherwise a
// converted Cardmarket EUR reference), daily snapshots of the real value and a history of the
// current holdings priced day by day from price_history.
import { all, one, run, activeGame, withLanguages, jpShown, GAMES } from './db.mjs';
import { convertFx } from './cnb-fx.mjs';
import { currentFx, refreshCurrentFx } from './fx-store.mjs';
import { pragueDay, lastHistoryDay, steady } from './price-history.mjs';

export const refreshPortfolioFx = () => refreshCurrentFx();
/** The last known ČNB fixing as CZK per one USD and EUR, for converted prices in lists; null when none. */
export function fxRates() {
  const fx = currentFx();
  const usd = convertFx(1, 'USD', 'CZK', fx),
    eur = convertFx(1, 'EUR', 'CZK', fx);
  if (!usd || !eur) return null;
  // CZK per one unit of every currency of the fixing (the display currency is the visitor's choice).
  const rates = { USD: usd.rate, EUR: eur.rate };
  for (const code of Object.keys(fx.rates || {})) {
    const c = rates[code] ? null : convertFx(1, code, 'CZK', fx);
    if (c) rates[code] = c.rate;
  }
  return { date: usd.date, stale: usd.stale, rates };
}
/** A display currency the current fixing can convert to; anything else falls back to CZK. */
export function displayCurrency(code) {
  const c = String(code || '').toUpperCase();
  return c === 'CZK' || c === 'USD' || fxRates()?.rates?.[c] ? c : 'CZK';
}

/** Converts a USD amount for display; falls back to USD when no fresh ČNB fixing is available. */
function display(usd, currency) {
  if (currency === 'USD') return { amount: usd, currency: 'USD', rate: 1, fx: null };
  const c = convertFx(usd, 'USD', currency, currentFx());
  return c
    ? { amount: c.amount, currency, rate: c.rate, fx: { date: c.date, source: c.source, stale: c.stale } }
    : { amount: usd, currency: 'USD', rate: 1, fx: null };
}

export function valueNow(user) {
  const rows = all(
    `WITH held AS (SELECT printing_id,sum(qty) qty FROM holdings WHERE user_id=? AND lang_hidden(printing_id)=0 GROUP BY printing_id),
     ranked AS (SELECT p.printing_id,p.amount,p.currency,p.observed,
       row_number() OVER (PARTITION BY p.printing_id ORDER BY p.currency='USD' DESC,p.observed DESC,p.id DESC) r
       FROM prices p JOIN held h ON h.printing_id=p.printing_id WHERE p.currency IN ('USD','EUR'))
     SELECT h.printing_id,h.qty,r.amount,r.currency,r.observed FROM held h LEFT JOIN ranked r ON r.printing_id=h.printing_id AND r.r=1`,
    user,
  );
  let usd = 0,
    priced = 0,
    copies = 0,
    latest = '';
  for (const r of rows) {
    copies += r.qty;
    if (r.amount == null) continue;
    const amount = r.currency === 'USD' ? r.amount : convertFx(r.amount, r.currency, 'USD', currentFx())?.amount;
    if (amount == null) continue;
    usd += r.qty * amount;
    priced += r.qty;
    if (r.observed > latest) latest = r.observed;
  }
  return { usd: Math.round(usd * 100) / 100, priced, copies, observed: latest || null };
}

/**
 * Today's value of the active game's cards. Pokémon keeps portfolio_snapshots (one row per user
 * and day); every other game has its rows in portfolio_game_snapshots (migration 28), so looking
 * at a Magic collection no longer overwrites the day's Pokémon value.
 */
export function snapshot(user, value = valueNow(user)) {
  const game = activeGame();
  // The stored day point is the same whatever the device shows (audit M02): Japanese cards always
  // count, so a device with them switched off and the nightly job no longer overwrite each other.
  const stored = jpShown() ? value : withLanguages(true, () => valueNow(user), game);
  // Selling the last card writes a zero point when there was a value before, so the chart ends at 0.
  if (!stored.copies && !hadPoint(user, game)) return value;
  saveSnapshot(user, game, stored);
  return value;
}
/** True when the newest point still shows cards (or is today's, which may need correcting). */
function hadPoint(user, game) {
  const last =
    game === 'pokemon'
      ? one('SELECT day,copies FROM portfolio_snapshots WHERE user_id=? ORDER BY day DESC LIMIT 1', user)
      : one('SELECT day,copies FROM portfolio_game_snapshots WHERE user_id=? AND game=? ORDER BY day DESC LIMIT 1', user, game);
  return !!last && (last.copies > 0 || last.day === pragueDay());
}
function saveSnapshot(user, game, value) {
  if (game === 'pokemon')
    run(
      'INSERT INTO portfolio_snapshots VALUES(?,?,?,?,?) ON CONFLICT(user_id,day) DO UPDATE SET usd=excluded.usd,priced=excluded.priced,copies=excluded.copies',
      user,
      pragueDay(),
      value.usd,
      value.priced,
      value.copies,
    );
  else
    run(
      `INSERT INTO portfolio_game_snapshots(user_id,game,day,usd,priced,copies) VALUES(?,?,?,?,?,?)
       ON CONFLICT(user_id,game,day) DO UPDATE SET usd=excluded.usd,priced=excluded.priced,copies=excluded.copies`,
      user,
      game,
      pragueDay(),
      value.usd,
      value.priced,
      value.copies,
    );
}

/** Snapshot every account that owns something (members), game by game — used by the daily job. */
export function snapshotAll() {
  let n = 0;
  // Members who own something, and those whose last point still shows a value (sold everything).
  for (const { user_id } of all(
    `SELECT DISTINCT h.user_id FROM holdings h JOIN users u ON u.id=h.user_id WHERE u.password IS NOT NULL
     UNION SELECT user_id FROM portfolio_snapshots WHERE copies>0 UNION SELECT user_id FROM portfolio_game_snapshots WHERE copies>0`,
  )) {
    for (const game of GAMES) withLanguages(false, () => snapshot(user_id), game);
    n++;
  }
  return n;
}

function change(series, days) {
  if (series.length < 2) return null;
  const last = series.at(-1);
  const cutoff = new Date(Date.parse(last.day + 'T00:00:00Z') - days * 86400000).toISOString().slice(0, 10);
  const base = [...series].reverse().find((p) => p.day <= cutoff) || (days >= 3650 ? series[0] : null);
  if (!base || !base.usd) return null;
  return { from: base.day, usd: last.usd - base.usd, pct: (last.usd - base.usd) / base.usd };
}

/**
 * Summary for the dashboard: value now (stored as today's snapshot) and its 30-day change.
 * Never waits for the history series: until it is ready the change is omitted and the
 * series is built in the background.
 */
export function portfolioSummary(user, currency) {
  const now = snapshot(user);
  const ready = readySeries(user);
  if (!ready) ensureSeries(user).catch(console.error);
  const d30 = ready && change(ready, 30);
  const shown = display(now.usd, currency);
  return {
    ...now,
    value: shown,
    change30: d30 && { ...d30, amount: d30.usd * shown.rate, currency: shown.currency },
    // The last 30 days for the dashboard's small chart (the shape only, so no conversion).
    spark: ready ? ready.slice(-30).map((p) => Math.round(p.usd * 100) / 100) : null,
  };
}

/*
 * Current holdings priced day by day. price_history holds change points, so a printing's price
 * on a day is its latest point on or before it. The series is built once per user and history
 * day, in batches that yield to other requests, and is then patched incrementally when the
 * collection changes (only the changed printings are re-read).
 */
// One series per collector and game: the held printings differ, and a build started while looking
// at one game must never answer a request made in another.
const states = new Map(),
  building = new Map();
const seriesKey = (user) => user + ':' + activeGame();
const heldQty = (user) =>
  new Map(all('SELECT printing_id,sum(qty) qty FROM holdings WHERE user_id=? AND lang_hidden(printing_id)=0 GROUP BY printing_id', user).map((h) => [h.printing_id, h.qty]));
const pointsFor = (ids) =>
  ids.length
    ? all(
        'SELECT printing_id,day,amount FROM price_history WHERE printing_id IN (SELECT value FROM json_each(?)) ORDER BY printing_id,day',
        JSON.stringify(ids),
      )
    : [];
const tick = () => new Promise((resolve) => setImmediate(resolve));

/**
 * Adds qty × price(day) of one printing to every day of the state (price carried forward).
 * Short-lived jumps of the source are left out first (steady, price-history.mjs).
 */
function apply(state, raw, qty) {
  const points = steady(raw);
  let at = -1;
  for (let i = 0; i < state.days.length; i++) {
    while (at + 1 < points.length && points[at + 1].day <= state.days[i]) at++;
    if (at < 0) continue;
    state.usd[i] += qty * points[at].amount;
    state.priced[i] += qty;
  }
}
/** Every calendar day from the oldest history point to the newest covered day. */
function calendar(last) {
  const first = one('SELECT min(day) day FROM price_history')?.day;
  if (!first || !last) return [];
  const days = [];
  for (let t = Date.parse(first + 'T00:00:00Z'); t <= Date.parse(last + 'T00:00:00Z'); t += 86400000)
    days.push(new Date(t).toISOString().slice(0, 10));
  return days;
}
/** Builds in batches of printings; each batch is applied and dropped, so memory stays flat. */
async function build(user) {
  const last = lastHistoryDay();
  const qty = heldQty(user);
  const ids = [...qty.keys()];
  const days = calendar(last);
  const state = { last, qty, days, usd: new Float64Array(days.length), priced: new Int32Array(days.length) };
  for (let i = 0; i < ids.length; i += 300) {
    const rows = pointsFor(ids.slice(i, i + 300));
    for (let start = 0, j = 1; j <= rows.length; j++)
      if (j === rows.length || rows[j].printing_id !== rows[start].printing_id) {
        apply(state, rows.slice(start, j), qty.get(rows[start].printing_id));
        start = j;
      }
    await tick();
  }
  states.set(seriesKey(user), state);
  if (states.size > 400) states.delete(states.keys().next().value);
  return state;
}
/** Brings a ready state up to date with the collection; null when a (re)build is needed. */
function patch(user) {
  const state = states.get(seriesKey(user));
  if (!state || state.last !== lastHistoryDay()) return null;
  const now = heldQty(user);
  const changed = [];
  for (const [id, q] of now) if (state.qty.get(id) !== q) changed.push([id, q - (state.qty.get(id) || 0)]);
  for (const [id, q] of state.qty) if (!now.has(id)) changed.push([id, -q]);
  if (changed.length > 400) return null;
  for (const [id, delta] of changed) apply(state, pointsFor([id]), delta);
  state.qty = now;
  return state;
}
/** Days before any owned printing had a price are left out. */
const toSeries = (state) => {
  const from = state.priced.findIndex((n) => n > 0);
  if (from < 0) return [];
  return Array.from(state.days.slice(from), (day, k) => ({
    day,
    usd: Math.round(state.usd[from + k] * 100) / 100,
    priced: state.priced[from + k],
  }));
};
function readySeries(user) {
  const state = patch(user);
  return state && toSeries(state);
}
/** Ready series, building it (once, shared by concurrent callers) when needed. */
async function ensureSeries(user) {
  const ready = readySeries(user);
  if (ready) return ready;
  const key = seriesKey(user);
  if (!building.has(key))
    building.set(
      key,
      build(user).finally(() => building.delete(key)),
    );
  await building.get(key);
  return readySeries(user) || toSeries(states.get(key));
}
/** Rebuilds the series of every member after start-up, a history import or the daily refresh. */
export async function warmSeries() {
  states.clear();
  for (const { user_id } of all(
    'SELECT DISTINCT h.user_id FROM holdings h JOIN users u ON u.id=h.user_id WHERE u.password IS NOT NULL',
  ))
    await ensureSeries(user_id);
}
async function historySeries(user, days) {
  const since = pragueDay(new Date(Date.now() - days * 86400000));
  const current = (await ensureSeries(user)).filter((p) => p.day >= since);
  const game = activeGame();
  const actual =
    game === 'pokemon'
      ? all('SELECT day,usd,priced,copies FROM portfolio_snapshots WHERE user_id=? AND day>=? ORDER BY day', user, since)
      : all('SELECT day,usd,priced,copies FROM portfolio_game_snapshots WHERE user_id=? AND game=? AND day>=? ORDER BY day', user, game, since);
  return { current, actual };
}

export async function portfolioHistory(user, currency, days = 3650) {
  const now = snapshot(user);
  const { current, actual } = await historySeries(user, Math.min(3650, Math.max(7, days)));
  const shown = display(now.usd, currency);
  const created = one('SELECT created FROM users WHERE id=?', user)?.created?.slice(0, 10) || null;
  const eurToUsd = convertFx(1, 'EUR', 'USD', currentFx())?.rate ?? null;
  const top = all(
    `WITH held AS (SELECT printing_id,sum(qty) qty FROM holdings WHERE user_id=? AND lang_hidden(printing_id)=0 GROUP BY printing_id),
     ranked AS (SELECT p.printing_id,p.amount,p.currency,p.observed,
       row_number() OVER (PARTITION BY p.printing_id ORDER BY p.currency='USD' DESC,p.observed DESC,p.id DESC) r
       FROM prices p JOIN held h ON h.printing_id=p.printing_id WHERE p.currency IN ('USD','EUR'))
     SELECT c.id,c.name,c.image,s.code,pr.variant,h.qty,r.amount,r.currency,r.observed
     FROM held h JOIN ranked r ON r.printing_id=h.printing_id AND r.r=1 JOIN printings pr ON pr.id=h.printing_id
     JOIN illustrated_cards c ON c.id=pr.card_id JOIN sets s ON s.id=c.set_id
     WHERE r.currency='USD' OR ? IS NOT NULL
     ORDER BY r.amount*h.qty*(CASE WHEN r.currency='USD' THEN 1 ELSE ? END) DESC,h.printing_id LIMIT 12`,
    user, eurToUsd, eurToUsd,
  );
  return {
    ...now,
    currency: shown.currency,
    rate: shown.rate,
    fx: shown.fx,
    value: shown.amount,
    created,
    current,
    actual,
    changes: {
      d7: change(current, 7),
      d30: change(current, 30),
      d365: change(current, 365),
    },
    top,
    source: 'https://tcgcsv.com/',
  };
}
