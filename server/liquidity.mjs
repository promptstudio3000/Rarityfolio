// Liquidity & 7d/30d price momentum derived strictly from verified database observations
// (price_history change-points, active TCGplayer/Cardmarket quotes and CZ seller_offers).
import { all, one, activeGame, jpShown } from './db.mjs';

const DAY_MS = 86400000;

function isoShift(dayStr, deltaDays) {
  const base = Date.parse(dayStr + 'T00:00:00Z');
  if (!Number.isFinite(base)) return new Date(Date.now() + deltaDays * DAY_MS).toISOString().slice(0, 10);
  return new Date(base + deltaDays * DAY_MS).toISOString().slice(0, 10);
}

let latestDayCache = { day: null, at: 0 };
function anchorDay() {
  const now = Date.now();
  if (latestDayCache.day && now - latestDayCache.at < 300000) return latestDayCache.day;
  const row = one('SELECT max(day) d FROM price_history');
  latestDayCache = { day: row?.d || new Date().toISOString().slice(0, 10), at: now };
  return latestDayCache.day;
}

function pctChange(latest, base) {
  if (!(latest > 0) || !(base > 0)) return null;
  const pct = (latest - base) / base;
  // Guard against extreme data glitches (> 50x jump in 30d).
  if (!Number.isFinite(pct) || pct > 50 || pct < -0.98) return null;
  return Math.round(pct * 1000) / 1000;
}

/**
 * Computes liquidity & momentum for a batch of card IDs (up to 80 at once).
 * Returns Map<cardId, { level, score, moves30, moves90, change7, change30, sources, freshDays, latestUsd }>.
 */
export function liquidityForCards(cardIds) {
  const ids = [...new Set((cardIds || []).filter(Boolean))].slice(0, 80);
  const out = new Map();
  if (!ids.length) return out;

  const today = anchorDay();
  const d7 = isoShift(today, -7);
  const d30 = isoShift(today, -30);
  const d90 = isoShift(today, -90);
  const nowMs = Date.now();

  const prints = all(
    `SELECT id, card_id FROM printings WHERE card_id IN (SELECT value FROM json_each(?))`,
    JSON.stringify(ids),
  );
  if (!prints.length) return out;

  const printToCard = new Map(prints.map((p) => [p.id, p.card_id]));
  const printJson = JSON.stringify(prints.map((p) => p.id));

  // Latest quotes across USD/EUR per printing.
  const priceRows = all(
    `SELECT p.printing_id, p.currency, p.amount, p.observed
     FROM prices p
     WHERE p.printing_id IN (SELECT value FROM json_each(?)) AND p.currency IN ('USD','EUR') AND p.amount > 0
     ORDER BY p.observed DESC, p.id DESC`,
    printJson,
  );
  // Active local retail offers in the last 14 days.
  const offerRows = all(
    `SELECT DISTINCT printing_id FROM seller_offers
     WHERE printing_id IN (SELECT value FROM json_each(?)) AND available=1 AND julianday(observed) >= julianday('now','-14 days')`,
    printJson,
  );
  // Recent price_history change-points (last 90 days) + 1 anchor point before d30/d7 if needed.
  const histRows = all(
    `SELECT printing_id, day, amount FROM price_history
     WHERE printing_id IN (SELECT value FROM json_each(?)) AND day >= ?
     ORDER BY printing_id, day ASC`,
    printJson,
    d90,
  );

  // Aggregate per card (best/most liquid printing represents the card).
  const byCard = new Map();
  for (const id of ids) {
    byCard.set(id, {
      currencies: new Set(),
      hasRetail: false,
      newestMs: 0,
      latestUsd: null,
      histByPrint: new Map(),
    });
  }

  for (const r of priceRows) {
    const cid = printToCard.get(r.printing_id);
    const agg = byCard.get(cid);
    if (!agg) continue;
    agg.currencies.add(r.currency);
    const ms = Date.parse(r.observed || '');
    if (Number.isFinite(ms) && ms > agg.newestMs) agg.newestMs = ms;
    if (r.currency === 'USD' && agg.latestUsd == null) agg.latestUsd = r.amount;
  }
  for (const r of offerRows) {
    const cid = printToCard.get(r.printing_id);
    const agg = byCard.get(cid);
    if (agg) agg.hasRetail = true;
  }
  for (const r of histRows) {
    const cid = printToCard.get(r.printing_id);
    const agg = byCard.get(cid);
    if (!agg) continue;
    let arr = agg.histByPrint.get(r.printing_id);
    if (!arr) agg.histByPrint.set(r.printing_id, (arr = []));
    arr.push(r);
  }

  for (const [cid, agg] of byCard) {
    let bestMoves30 = 0;
    let bestMoves90 = 0;
    let bestChg7 = null;
    let bestChg30 = null;
    let changeDays = null;
    let latestHistUsd = null;

    for (const pts of agg.histByPrint.values()) {
      if (!pts.length) continue;
      const m90 = pts.length;
      let m30 = 0;
      for (const p of pts) if (p.day >= d30) m30++;
      if (m30 > bestMoves30 || (m30 === bestMoves30 && m90 > bestMoves90)) {
        bestMoves30 = m30;
        bestMoves90 = m90;
        const last = pts[pts.length - 1];
        latestHistUsd = last.amount;
        // Find latest point <= d7 and <= d30 (or earliest point inside window).
        let base7 = null;
        let base30 = null;
        for (let i = pts.length - 1; i >= 0; i--) {
          if (!base7 && pts[i].day <= d7) base7 = pts[i];
          if (!base30 && pts[i].day <= d30) base30 = pts[i];
        }
        if (!base30 && pts.length >= 2 && pts[0].day < last.day) base30 = pts[0];
        bestChg7 = base7 ? pctChange(last.amount, base7.amount) : null;
        bestChg30 = base30 ? pctChange(last.amount, base30.amount) : null;
        // A newly released card may have only a few days of history. Never label that as 30 days.
        changeDays = base30 ? Math.round((Date.parse(last.day) - Date.parse(base30.day)) / DAY_MS) : null;
      }
    }

    const sources = agg.currencies.size + (agg.hasRetail ? 1 : 0);
    const freshDays = agg.newestMs ? Math.max(0, Math.round((nowMs - agg.newestMs) / DAY_MS)) : null;

    // Composite 0–100 liquidity score:
    // - Up to 50 pts from 30d price movement frequency (active daily trades move market price).
    // - Up to 20 pts from 90d depth.
    // - Up to 20 pts from multi-venue availability (TCGplayer + Cardmarket + CZ retail).
    // - Up to 10 pts from price freshness (<= 7 days).
    let score = 0;
    score += Math.min(50, Math.round((bestMoves30 / 12) * 50));
    score += Math.min(20, Math.round((bestMoves90 / 28) * 20));
    score += Math.min(20, sources * 8);
    if (freshDays != null) {
      if (freshDays <= 7) score += 10;
      else if (freshDays <= 30) score += 6;
      else if (freshDays <= 60) score += 2;
    }
    // Without history (e.g. small test DB), don't penalize cards that have fresh multi-venue quotes.
    if (bestMoves90 === 0 && sources >= 2 && freshDays != null && freshDays <= 14) score = Math.max(score, 42);
    score = Math.min(100, score);

    const level = score >= 62 ? 'high' : score >= 32 ? 'medium' : 'low';
    out.set(cid, {
      level,
      score,
      moves30: bestMoves30,
      moves90: bestMoves90,
      change7: bestChg7,
      change30: bestChg30,
      changeDays,
      sources,
      freshDays,
      latestUsd: agg.latestUsd ?? latestHistUsd,
    });
  }
  return out;
}

export function cardLiquidity(cardId) {
  return liquidityForCards([cardId]).get(cardId) || null;
}

/* ---------- Market & Collection Movers (30d breakouts + most liquid) ---------- */
const globalCache = new Map();

function computeGlobalMovers(days = 30, limit = 10) {
  const today = anchorDay();
  const now = Date.now();
  const key = [activeGame(),jpShown(),days,limit].join(':');
  const hit = globalCache.get(key);
  if (hit && hit.day === today && now - hit.at < 15 * 60 * 1000) return hit.data;
  const since = isoShift(today, -days);
  const rows = all(
    `WITH recent AS (
       SELECT printing_id,
              count(*) moves,
              min(day) first_day,
              max(day) last_day
       FROM price_history
       WHERE day >= ? AND lang_hidden(printing_id)=0
       GROUP BY printing_id
       HAVING count(*) >= 4
     )
     SELECT r.printing_id, r.moves,
            p0.amount start_usd,
            p1.amount end_usd,
            c.id card_id, c.name, c.number, c.image, c.rarity,
            s.code, s.name set_name, pr.variant, pr.edition
     FROM recent r
     JOIN price_history p0 ON p0.printing_id = r.printing_id AND p0.day = r.first_day
     JOIN price_history p1 ON p1.printing_id = r.printing_id AND p1.day = r.last_day
     JOIN printings pr ON pr.id = r.printing_id
     JOIN illustrated_cards c ON c.id = pr.card_id
     JOIN sets s ON s.id = c.set_id
     WHERE p0.amount >= 2.0 AND p1.amount >= 2.0`,
    since,
  );

  const enriched = [];
  for (const r of rows) {
    const pct = pctChange(r.end_usd, r.start_usd);
    if (pct == null) continue;
    enriched.push({
      card_id: r.card_id,
      printing_id: r.printing_id,
      name: r.name,
      number: r.number,
      code: r.code,
      set_name: r.set_name,
      variant: [r.variant, r.edition].filter(Boolean).join(' · '),
      image: r.image,
      moves: r.moves,
      start_usd: r.start_usd,
      end_usd: r.end_usd,
      pct,
    });
  }

  // Deduplicate by card_id (keep highest-impact printing per card).
  const dedup = (list) => {
    const seen = new Set();
    const res = [];
    for (const x of list) {
      if (seen.has(x.card_id)) continue;
      seen.add(x.card_id);
      res.push(x);
      if (res.length >= limit) break;
    }
    return res;
  };

  const gainers = dedup(
    enriched
      .filter((x) => x.pct >= 0.08 && x.end_usd >= 3)
      .sort((a, b) => b.pct - a.pct || b.moves - a.moves),
  );
  const liquid = dedup(
    enriched
      .filter((x) => x.end_usd >= 5)
      .sort((a, b) => b.moves - a.moves || b.end_usd - a.end_usd),
  );

  const data = { day: today, days, gainers, liquid };
  if (globalCache.size >= 128) globalCache.delete(globalCache.keys().next().value);
  globalCache.set(key,{at:now,day:today,data});
  return data;
}

export function marketMovers(user, { days = 30, limit = 10 } = {}) {
  const global = computeGlobalMovers(days, limit);
  if (!user) return { ...global, mine: [] };
  const since = isoShift(global.day, -days);
  const mineRows = all(
    `WITH held AS (SELECT DISTINCT printing_id FROM holdings WHERE user_id=? AND lang_hidden(printing_id)=0),
          recent AS (
            SELECT ph.printing_id, count(*) moves, min(ph.day) first_day, max(ph.day) last_day
            FROM price_history ph JOIN held h ON h.printing_id = ph.printing_id
            WHERE ph.day >= ?
            GROUP BY ph.printing_id
            HAVING count(*) >= 2
          )
     SELECT r.printing_id, r.moves,
            p0.amount start_usd, p1.amount end_usd,
            c.id card_id, c.name, c.number, c.image,
            s.code, s.name set_name, pr.variant, pr.edition
     FROM recent r
     JOIN price_history p0 ON p0.printing_id = r.printing_id AND p0.day = r.first_day
     JOIN price_history p1 ON p1.printing_id = r.printing_id AND p1.day = r.last_day
     JOIN printings pr ON pr.id = r.printing_id
     JOIN illustrated_cards c ON c.id = pr.card_id
     JOIN sets s ON s.id = c.set_id
     WHERE p0.amount >= 1.0`,
    user,
    since,
  );
  const mine = [];
  for (const r of mineRows) {
    const pct = pctChange(r.end_usd, r.start_usd);
    if (pct == null || Math.abs(pct) < 0.03) continue;
    mine.push({
      card_id: r.card_id,
      printing_id: r.printing_id,
      name: r.name,
      number: r.number,
      code: r.code,
      set_name: r.set_name,
      variant: [r.variant, r.edition].filter(Boolean).join(' · '),
      image: r.image,
      moves: r.moves,
      start_usd: r.start_usd,
      end_usd: r.end_usd,
      pct,
    });
  }
  mine.sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct));
  return { ...global, mine: mine.slice(0, limit) };
}
