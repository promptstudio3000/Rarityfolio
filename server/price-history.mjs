// Price history per printing (TCGplayer Market, USD) and the daily live refresh from TCGCSV.
// price_history stores a row only when a printing's price changes (the value holds until the next
// row); meta 'price-history-last' is the newest day covered. The prices table keeps current
// observations only; old superseded TCGCSV rows are pruned so it does not grow daily.
import { env } from './env.mjs';
import { createReadStream, existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { root, all, one, run, transaction } from './db.mjs';
import { readData } from './importer.mjs';
import { priceRow } from './seed.mjs';
import { GUIDE_URL, PRICE_METHOD } from './cardmarket-guide.mjs';
import { checkPrice } from './price-check.mjs';
import { convertFx } from './cnb-fx.mjs';
import { currentFx } from './fx-store.mjs';

const dataDir = () => env('DATA') || root + 'data';
const VARIANTS = { Normal: 'Normal', Holo: 'Holofoil', Reverse: 'Reverse Holofoil' };
export const pragueDay = (date = new Date()) =>
  new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Prague',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);

/** card_id + variant → the plain printing that a TCGplayer market price describes (same rule as the importer). */
export function printingFor(cardId, variant) {
  const plain = all('SELECT id,edition FROM printings WHERE card_id=? AND variant=?', cardId, variant).filter(
    (row) => !row.edition || /^(standard|regular)$/i.test(row.edition),
  );
  return plain.length === 1 ? plain[0].id : null;
}

const markLast = (day) =>
  run(
    "INSERT INTO meta VALUES('price-history-last',?) ON CONFLICT(key) DO UPDATE SET value=max(value,excluded.value)",
    day,
  );
export const lastHistoryDay = () => one("SELECT value FROM meta WHERE key='price-history-last'")?.value || null;

/** Inserts change points only: a row is written when the price differs from the previous known one. */
export function recordHistory(rows) {
  let saved = 0,
    last = '';
  transaction(() => {
    for (const r of rows) {
      if (!r.printing_id || !/^\d{4}-\d{2}-\d{2}$/.test(r.day) || !(r.amount > 0)) continue;
      saved += run(
        // A new point is stored when the price moves by at least 1 % from the previous one.
        `INSERT INTO price_history(printing_id,day,amount) SELECT ?,?,? WHERE coalesce(
           (SELECT abs(amount-?)>=amount*0.01 FROM price_history WHERE printing_id=? AND day<=? ORDER BY day DESC LIMIT 1),1)
         ON CONFLICT(printing_id,day) DO UPDATE SET amount=excluded.amount`,
        r.printing_id,
        r.day,
        r.amount,
        r.amount,
        r.printing_id,
        r.day,
      ).changes;
      if (r.day > last) last = r.day;
    }
    if (last) markLast(last);
  });
  return saved;
}

/**
 * Loads data/price-history.json.gz (built by scripts/backfill-price-history.mjs) once per version.
 * Runs in batches and yields between them, so a large archive never blocks requests for long.
 */
export async function importHistoryFile() {
  const path = join(dataDir(), 'price-history.json.gz');
  if (!existsSync(path)) return 0;
  const current = one("SELECT value FROM meta WHERE key='price-history'")?.value;
  if (current && existsSync(path + '.manifest.json')) {
    try {
      const manifest = JSON.parse(await readFile(path + '.manifest.json', 'utf8'));
      if (manifest.version === current) {
        const hash = createHash('sha256');
        for await (const chunk of createReadStream(path)) hash.update(chunk);
        if (hash.digest('hex') === manifest.sha256) return 0;
      }
    } catch { /* Missing or stale manifest: inspect the archive itself. */ }
  }
  const data = readData(path);
  if (one("SELECT value FROM meta WHERE key='price-history'")?.value === data.version) return 0;
  let saved = 0,
    batch = [];
  const flush = async () => {
    saved += recordHistory(batch);
    batch = [];
    await new Promise((resolve) => setImmediate(resolve));
  };
  for (const [cardId, variant, points] of data.series) {
    // "=" rows name the exact printing (1st Edition, Unlimited, stamps); others resolve the plain printing.
    const printing_id =
      cardId === '='
        ? one('SELECT id FROM printings WHERE id=?', variant)?.id
        : printingFor(cardId, variant);
    if (!printing_id) continue;
    for (const [d, cents] of points) batch.push({ printing_id, day: data.days[d], amount: cents / 100 });
    // Small batches: each one is a synchronous transaction, requests are served between them.
    if (batch.length >= 2000) await flush();
  }
  await flush();
  markLast(data.days.at(-1));
  run(
    "INSERT INTO meta VALUES('price-history',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
    data.version,
  );
  return saved;
}

/**
 * Marks a TCGCSV price row that holds the 7-day average, not the day's own market price. "&market=150"
 * after it: the average was 150 and the amount is the corrected price (price-check.mjs); "&unsure=1": no
 * second source confirms it.
 */
export const WEEK = '#avg7';
/**
 * Time-weighted average of a printing's TCGplayer market price over the 7 days ending on `day`: each
 * day counts with the price that held on it. Days before the first known price are left out.
 */
export function weekAverage(printing, day) {
  const from = new Date(Date.parse(day + 'T00:00:00Z') - 6 * 86400000).toISOString().slice(0, 10);
  const points = all(
    `SELECT day,amount FROM price_history WHERE printing_id=? AND day<=? AND day>=coalesce(
       (SELECT max(day) FROM price_history WHERE printing_id=? AND day<=?),'') ORDER BY day`,
    printing, day, printing, from,
  );
  let sum = 0,
    days = 0;
  points.forEach((p, i) => {
    const start = p.day > from ? p.day : from;
    const held = i + 1 < points.length ? daysApart(start, points[i + 1].day) : daysApart(start, day) + 1;
    sum += p.amount * held;
    days += held;
  });
  return days ? Math.round((sum / days) * 100) / 100 : null;
}

/** Today's TCGCSV snapshot observations (already in the prices table) also become history points. */
export function historyFromPrices() {
  const rows = all(
    "SELECT printing_id,substr(observed,1,10) day,amount FROM prices WHERE printing_id IS NOT NULL AND currency='USD' AND source LIKE 'https://tcgcsv.com/%' AND source NOT LIKE '%#avg7%'",
  );
  return recordHistory(rows);
}

const JUMP = 3,
  HOLD_DAYS = 90,
  HOLD_POINTS = 3;
const daysApart = (a, b) => (Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000;
/**
 * One printing's change points ({ day, amount }, oldest first) without short-lived jumps.
 * A thinly traded printing flips between two prices in the source (a 1st Edition Charizard: 300 USD
 * one week, 10 000 USD the next, 300 again), and summed over a collection such flips draw blocks
 * many times the real value. A point more than three times above or below the last accepted price
 * is held back; when the price comes back within that band, the excursion is dropped and the
 * accepted price carries on. A jump is a real move and stays when it lasted over 90 days and the
 * price kept moving at the new level (three change points or more; one stale price sitting there
 * for months is not a market), or when it is still there at the end of the history, so the last
 * point always equals the current price.
 */
export function steady(points) {
  const out = [];
  let held = [];
  const apart = (a, b) => a > b * JUMP || a < b / JUMP;
  const far = (amount) => apart(amount, out.at(-1).amount);
  for (const p of points) {
    if (!out.length) out.push(p);
    else if (!held.length) (far(p.amount) ? held : out).push(p);
    else if (held.length >= HOLD_POINTS && daysApart(held[0].day, p.day) > HOLD_DAYS) {
      // The jump lasted: it was real. This point is judged against the new level.
      out.push(...held);
      held = [];
      (far(p.amount) ? held : out).push(p);
    } else if (far(p.amount)) {
      // Far from the accepted price and from the excursion as well: the excursion is over,
      // a new one starts here.
      if (apart(p.amount, held.at(-1).amount)) held = [p];
      else held.push(p);
    } else {
      held = [];
      out.push(p);
    }
  }
  return out.concat(held);
}

/** Change points per printing, extended to the newest covered day so the line reaches "today". */
export function cardHistory(cardId) {
  const rows = all(
    'SELECT h.printing_id,h.day,h.amount FROM price_history h JOIN printings p ON p.id=h.printing_id WHERE p.card_id=? ORDER BY h.printing_id,h.day',
    cardId,
  );
  const last = lastHistoryDay();
  const out = {};
  for (const r of rows) (out[r.printing_id] ||= []).push(r);
  for (const id of Object.keys(out)) {
    const points = steady(out[id]).map((r) => [r.day, r.amount]);
    if (last && points.at(-1)[0] < last) points.push([last, points.at(-1)[1]]);
    out[id] = points;
  }
  return { currency: 'USD', source: 'https://tcgcsv.com/', last, series: out };
}

const headers = { 'User-Agent': 'Rarityfolio/1.0', Accept: 'application/json,text/plain' };
async function get(url, fetchImpl) {
  for (let i = 0; i < 2; i++) {
    try {
      const r = await fetchImpl(url, { headers, signal: AbortSignal.timeout(12000) });
      if (!r.ok) throw Error('HTTP ' + r.status);
      return await r.text();
    } catch (error) {
      if (i) throw error;
      await delay(700);
    }
  }
}

/**
 * Daily live refresh: fetches the newest TCGCSV build for every mapped Pokémon group,
 * records history, adds changed current prices and prunes superseded TCGCSV observations.
 */
export async function refreshLive({ fetchImpl = fetch, pause = 150 } = {}) {
  const mappingPath = join(dataDir(), 'market-ids.json.gz');
  if (!existsSync(mappingPath)) return { skipped: 'no-mapping' };
  const observed = new Date((await get('https://tcgcsv.com/last-updated.txt', fetchImpl)).trim()).toISOString();
  if (one(`SELECT value FROM meta WHERE key='tcgcsv-live-${PRICE_METHOD}'`)?.value === observed) return { skipped: 'current' };
  // Groups of this build already saved by an earlier run that had failures (audit M06): the build
  // counts as done only when every group came through, and a retry fetches just the rest.
  let partial = { observed, done: [] };
  try {
    const p = JSON.parse(one(`SELECT value FROM meta WHERE key='tcgcsv-live-partial-${PRICE_METHOD}'`)?.value || 'null');
    if (p?.observed === observed && Array.isArray(p.done)) partial = p;
  } catch {
    /* a new build */
  }
  const doneBefore = new Set(partial.done.map(String));
  const mapping = readData(mappingPath);
  const exactPath = join(dataDir(), 'market-ids-exact.json.gz');
  const exact = existsSync(exactPath) ? readData(exactPath) : {};
  const products = new Map(
    all('SELECT id,details FROM products').map((p) => [String(JSON.parse(p.details).market_id), p]),
  );
  const groups = new Set([
    ...Object.keys(mapping),
    ...Object.keys(exact),
    ...[...products.values()].map((p) => String(JSON.parse(p.details).market_group)).filter((g) => g !== 'undefined'),
  ]);
  const day = observed.slice(0, 10),
    history = [],
    current = [],
    sealed = [];
  let failed = 0,
    corrected = 0;
  const doneNow = [];
  for (const group of groups) {
    if (doneBefore.has(String(group))) continue;
    const source = 'https://tcgcsv.com/tcgplayer/3/' + group + '/prices';
    try {
      const data = JSON.parse(await get(source, fetchImpl));
      if (!data.success || !Array.isArray(data.results)) throw Error('Unusable upstream data');
      const quotes = new Map(data.results.map((p) => [p.productId + ':' + p.subTypeName, p]));
      for (const [card_id, variant, item] of mapping[group] || []) {
        const quote = quotes.get(item + ':' + VARIANTS[variant]),
          amount = quote?.marketPrice;
        const printing_id = amount > 0 && Number.isFinite(amount) ? printingFor(card_id, variant) : null;
        if (!printing_id) continue;
        history.push({ printing_id, day, amount });
        current.push({ printing_id, amount, mid: quote.midPrice, low: quote.lowPrice, currency: 'USD', observed, source, seller: 'https://www.tcgplayer.com/product/' + item });
      }
      for (const [printing_id, item, subtype] of exact[group] || []) {
        const quote = quotes.get(item + ':' + subtype),
          amount = quote?.marketPrice;
        if (!(amount > 0 && Number.isFinite(amount)) || !one('SELECT 1 FROM printings WHERE id=?', printing_id)) continue;
        history.push({ printing_id, day, amount });
        current.push({ printing_id, amount, mid: quote.midPrice, low: quote.lowPrice, currency: 'USD', observed, source, seller: 'https://www.tcgplayer.com/product/' + item });
      }
      for (const [id, p] of products) {
        if (String(JSON.parse(p.details).market_group) !== group) continue;
        const amount = quotes.get(id + ':Normal')?.marketPrice;
        if (amount > 0 && Number.isFinite(amount))
          sealed.push({ product_id: p.id, amount, currency: 'USD', observed, source, seller: 'https://www.tcgplayer.com/product/' + id });
      }
      doneNow.push(String(group));
    } catch {
      failed++;
    }
    if (pause) await delay(pause);
  }
  if (!history.length && !doneNow.length) return { failed, saved: 0 };
  transaction(() => {
    recordHistory(history);
    // The current price is the week's average, so one odd day does not move a card's value; the raw
    // daily price stays in price_history (the chart).
    const eurUsd = convertFx(1, 'EUR', 'USD', currentFx())?.amount || null;
    for (const { mid, low, ...raw } of current) {
      const market = weekAverage(raw.printing_id, day) || raw.amount;
      const eur = eurUsd && one(
        "SELECT amount FROM prices WHERE printing_id=? AND currency='EUR' AND source LIKE ? ORDER BY observed DESC,id DESC LIMIT 1",
        raw.printing_id,
        GUIDE_URL + '#%',
      )?.amount;
      const checked = checkPrice({ market, mid, low, cardmarket: eur ? eur * eurUsd : null });
      if (checked.corrected) corrected++;
      const p = { ...raw, amount: checked.amount, source: raw.source + WEEK + (checked.corrected ? '&market=' + market : checked.unsure ? '&unsure=1' : '') };
      const last = one(
        "SELECT amount,source FROM prices WHERE printing_id=? AND currency='USD' AND source LIKE 'https://tcgcsv.com/%' ORDER BY observed DESC,id DESC LIMIT 1",
        p.printing_id,
      );
      if (last?.amount !== p.amount || last.source !== p.source) priceRow(p);
    }
    for (const p of sealed) {
      const last = one(
        "SELECT amount,observed FROM prices WHERE product_id=? AND currency='USD' AND source LIKE 'https://tcgcsv.com/%' ORDER BY observed DESC,id DESC LIMIT 1",
        p.product_id,
      );
      if (last?.observed !== p.observed) priceRow(p);
    }
    // History is kept in price_history; drop superseded TCGCSV rows unless a watch uses them as its baseline.
    run(
      `DELETE FROM prices WHERE printing_id IS NOT NULL AND source LIKE 'https://tcgcsv.com/%' AND observed<?
       AND id NOT IN (SELECT base_price FROM watches WHERE base_price IS NOT NULL)
       AND id NOT IN (SELECT max(id) FROM prices WHERE printing_id IS NOT NULL AND source LIKE 'https://tcgcsv.com/%' GROUP BY printing_id,currency)`,
      new Date(Date.now() - 45 * 86400000).toISOString(),
    );
    if (failed) {
      run(
        `INSERT INTO meta VALUES('tcgcsv-live-partial-${PRICE_METHOD}',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`,
        JSON.stringify({ observed, done: [...doneBefore, ...doneNow] }),
      );
    } else {
      run(`DELETE FROM meta WHERE key='tcgcsv-live-partial-${PRICE_METHOD}'`);
      run(`INSERT INTO meta VALUES('tcgcsv-live-${PRICE_METHOD}',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`, observed);
    }
  });
  return { observed, failed, saved: history.length, sealed: sealed.length, corrected };
}
