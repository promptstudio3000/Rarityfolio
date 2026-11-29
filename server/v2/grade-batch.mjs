// AI grading G6 + G7 (design/GRADING-AI.md, kap. 5.6 a 7.2).
// G6 · grading several cards: a batch picks owned printings, each becomes a draft report that the
// centering screen fills in card by card; the AI jobs of a batch wait in the queue when the
// hourly limit is used up (server/v2/grade-ai.mjs) instead of failing.
// G7 · calibration: reports of copies that later got a real certificate are pairs of estimate and
// actual grade. Published accuracy only from CALIBRATION.publish pairs on.
import { one, all, run, str, fail, transaction } from '../db.mjs';
import { register } from './routes.mjs';
import { STANDARDS } from '../../public/v2-grade-standards.js';
import { gradedValues, slabOutlook, eraInfo } from '../../public/v2-grade-value.js';
import { gradingCalc } from '../../public/v2-grading-math.js';
import { convert } from './value.mjs';
import { gradingPrices } from './grading.mjs';
import { LIMITS } from './grade-reports.mjs';
import { cachedGradedBatch } from '../ebay.mjs';

export const BATCH = { items: 60, batches: 30 };
export const CALIBRATION = { publish: 50 };

function rawPrice(printing, currency) {
  const p = one("SELECT amount,currency FROM prices WHERE printing_id=? AND currency IN ('USD','EUR') ORDER BY currency='USD' DESC,observed DESC,id DESC LIMIT 1", printing);
  return p ? Math.round(convert(p.amount, p.currency, currency) * 100) / 100 : null;
}

/** Owned printings to pick from: one row per printing, most valuable first; optional set filter. */
function candidates(u, q) {
  const currency = q.currency === 'EUR' ? 'EUR' : 'CZK';
  const where = ['h.user_id=?'],
    args = [u];
  if (q.set) where.push('c.set_id=?'), args.push(str(q.set, 100));
  const rows = all(
    `SELECT p.id printing,p.variant,p.edition,c.id card,c.name,c.number,s.id set_id,s.name set_name,s.code,sum(h.qty) qty
     FROM holdings h JOIN printings p ON p.id=h.printing_id JOIN cards c ON c.id=p.card_id JOIN sets s ON s.id=c.set_id
     WHERE ${where.join(' AND ')} GROUP BY p.id`,
    ...args,
  ).map((r) => ({ ...r, raw: rawPrice(r.printing, currency) }));
  const min = Number(q.min) || 0;
  const list = rows.filter((r) => (r.raw ?? 0) >= min).sort((a, b) => (b.raw ?? -1) - (a.raw ?? -1) || a.name.localeCompare(b.name));
  const sets = all(
    `SELECT s.id,s.name,s.code,count(DISTINCT p.id) n FROM holdings h JOIN printings p ON p.id=h.printing_id JOIN cards c ON c.id=p.card_id JOIN sets s ON s.id=c.set_id
     WHERE h.user_id=? GROUP BY s.id ORDER BY s.released DESC`,
    u,
  );
  return { currency, total: list.length, items: list.slice(0, 300), sets };
}

function create(u, b) {
  const items = Array.isArray(b.items) ? b.items.slice(0, BATCH.items + 1) : [];
  if (!items.length) fail('batch_empty');
  if (items.length > BATCH.items) fail('batch_too_big');
  if (one('SELECT count(*) n FROM grade_batches WHERE user_id=?', u).n >= BATCH.batches) fail('batch_limit', 409);
  const have = one('SELECT count(*) n FROM grade_reports WHERE user_id=?', u).n;
  if (have + items.length > LIMITS.reports) fail('report_limit', 409);
  const title = b.title ? str(b.title, 120) : null;
  return transaction(() => {
    const id = Number(run('INSERT INTO grade_batches(user_id,title,source) VALUES(?,?,?)', u, title, b.source ? str(b.source, 200) : null).lastInsertRowid);
    for (const it of items) {
      const p = one('SELECT p.id,p.card_id FROM printings p WHERE p.id=?', str(it.printing, 200)) || fail('printing_not_found', 404);
      // Only printings the user owns.
      if (!one('SELECT 1 FROM holdings WHERE user_id=? AND printing_id=?', u, p.id)) fail('not_owned', 403);
      run("INSERT INTO grade_reports(user_id,printing_id,card_id,batch_id,status,standards) VALUES(?,?,?,?,'draft',?)", u, p.id, p.card_id, id, STANDARDS.version);
    }
    return batchView(u, id);
  });
}

function batchView(u, id) {
  const bt = one('SELECT * FROM grade_batches WHERE id=? AND user_id=?', Number(id) || 0, u) || fail('batch_not_found', 404);
  const rows = all(
    `SELECT r.id,r.status,r.printing_id,r.card_id,r.score,r.updated,c.name,c.number,c.image,s.name set_name,s.code,p.variant,p.edition,
            (SELECT status FROM grade_ai_jobs j WHERE j.report_id=r.id ORDER BY j.id DESC LIMIT 1) job,
            (SELECT error FROM grade_ai_jobs j WHERE j.report_id=r.id ORDER BY j.id DESC LIMIT 1) job_error
     FROM grade_reports r LEFT JOIN illustrated_cards c ON c.id=r.card_id LEFT JOIN sets s ON s.id=c.set_id LEFT JOIN printings p ON p.id=r.printing_id
     WHERE r.batch_id=? AND r.user_id=? ORDER BY r.id`,
    bt.id,
    u,
  ).map((r) => {
    const sc = r.score ? JSON.parse(r.score) : null;
    return {
      report: r.id,
      status: r.status,
      job: r.job,
      waiting: r.job === 'queued' && r.job_error === 'waiting_quota',
      card: { id: r.card_id, name: r.name, number: r.number, image: r.image, set_name: r.set_name, code: r.code },
      printing: { id: r.printing_id, variant: r.variant, edition: r.edition },
      score: sc ? { score: sc.score, psa: sc.companies?.psa?.likely?.label ?? null, p10: sc.companies?.psa?.p10 ?? null, p9: sc.companies?.psa?.p9 ?? null } : null,
      updated: r.updated,
    };
  });
  const count = (pred) => rows.filter(pred).length;
  return {
    id: bt.id,
    title: bt.title,
    created: bt.created,
    items: rows,
    counts: { total: rows.length, draft: count((r) => r.status === 'draft'), measured: count((r) => r.status === 'measured'), queued: count((r) => ['queued', 'ai_running'].includes(r.status)), done: count((r) => r.status === 'done'), failed: count((r) => r.status === 'failed') },
  };
}

function batches(u) {
  return all(
    `SELECT b.id,b.title,b.created,count(r.id) total,sum(r.status='done') done,sum(r.status='draft') draft
     FROM grade_batches b LEFT JOIN grade_reports r ON r.batch_id=b.id AND r.user_id=b.user_id WHERE b.user_id=? GROUP BY b.id ORDER BY b.id DESC`,
    u,
  );
}

function remove(u, b) {
  const bt = one('SELECT id FROM grade_batches WHERE id=? AND user_id=?', Number(b.id) || 0, u) || fail('batch_not_found', 404);
  transaction(() => {
    // Drafts go with the batch; measured cards stay as ordinary reports.
    const drafts = all("SELECT id FROM grade_reports WHERE batch_id=? AND user_id=? AND status='draft'", bt.id, u).map((r) => r.id);
    for (const id of drafts) run('DELETE FROM grade_reports WHERE id=?', id);
    run('UPDATE grade_reports SET batch_id=NULL WHERE batch_id=? AND user_id=?', bt.id, u);
    run('DELETE FROM grade_batches WHERE id=?', bt.id);
  });
  return { ok: true };
}

/* ---------- G7: calibration ---------- */
const num = (g) => {
  const m = String(g || '').match(/(\d{1,2}(?:\.5)?)/);
  return m ? Number(m[1]) : null;
};
/**
 * Pairs of estimate and real grade over all users (only numbers leave: counts and rates).
 * exact = most likely grade equals the real one; within1 = at most one grade apart;
 * brier = mean (P(10) − [real is 10])².
 */
export function calibration() {
  const rows = all(
    `SELECT r.score,g.company,g.grade FROM grade_reports r JOIN copies k ON k.id=r.copy_id AND k.user_id=r.user_id JOIN grades g ON g.id=k.grade_id
     WHERE r.score IS NOT NULL`,
  );
  const by = {};
  for (const r of rows) {
    const company = String(r.company || '').toLowerCase();
    const sc = JSON.parse(r.score);
    const c = sc.companies?.[company];
    const real = num(r.grade);
    if (!c || real == null) continue;
    const likely = c.likely?.grade === 10.5 ? 10 : Number(c.likely?.grade);
    const x = (by[company] ||= { n: 0, exact: 0, within1: 0, brier: 0 });
    x.n++;
    if (likely === real) x.exact++;
    if (Math.abs(likely - real) <= 1) x.within1++;
    x.brier += ((c.p10 || 0) - (real >= 10 ? 1 : 0)) ** 2;
  }
  const companies = {};
  let pairs = 0;
  for (const [k, x] of Object.entries(by)) {
    pairs += x.n;
    companies[k] = { n: x.n, exact: x.n ? x.exact / x.n : null, within1: x.n ? x.within1 / x.n : null, brier: x.n ? x.brier / x.n : null };
  }
  return { pairs, publish: CALIBRATION.publish, published: pairs >= CALIBRATION.publish, companies: pairs >= CALIBRATION.publish ? companies : {} };
}

/** Top owned cards ranked by expected net grading profit (EV & ROI), combining AI reports if present. */
function evTop(u, q) {
  const currency = q.currency === 'EUR' ? 'EUR' : 'CZK';
  const eur = currency === 'EUR' ? 1 : convert(1, 'EUR', 'CZK') || 25;
  const plist = gradingPrices();
  const psaServices = (plist.services || []).filter((s) => s.company === 'PSA');
  const svc = psaServices[0] || plist.services?.[0];
  const toCur = (amount, from) =>
    amount == null ? 0 : from === 'GBP' ? convert(amount * (plist.fx?.GBP?.rate || 30), 'CZK', currency) || 0 : convert(amount, from, currency) || 0;
  const fee = svc ? toCur(svc.price, svc.currency) : 25 * eur;
  const ship = svc?.shipping ? toCur(svc.shipping.amount, svc.shipping.currency) : 0;

  const rows = all(
    `WITH held AS (SELECT printing_id, sum(qty) qty FROM holdings WHERE user_id=? GROUP BY printing_id),
          ranked AS (
            SELECT p.printing_id, p.amount, p.currency,
                   row_number() OVER (PARTITION BY p.printing_id ORDER BY p.currency='USD' DESC, p.observed DESC, p.id DESC) rn
            FROM prices p JOIN held h ON h.printing_id=p.printing_id WHERE p.currency IN ('USD','EUR') AND p.amount > 0
          )
     SELECT h.printing_id printing, h.qty, r.amount, r.currency,
            c.id card, c.name, c.number, c.rarity, c.image,
            s.code, s.name set_name, s.released, pr.variant, pr.edition
     FROM held h
     JOIN ranked r ON r.printing_id=h.printing_id AND r.rn=1
     JOIN printings pr ON pr.id=h.printing_id
     JOIN illustrated_cards c ON c.id=pr.card_id
     JOIN sets s ON s.id=c.set_id`,
    u,
  );

  // Pull any existing AI grading odds for this user's cards so real measured odds override priors.
  const aiMap = new Map();
  for (const gr of all(
    `SELECT card_id, printing_id, score FROM grade_reports WHERE user_id=? AND score IS NOT NULL ORDER BY updated DESC, id DESC`,
    u,
  )) {
    const sc = JSON.parse(gr.score);
    const psa = sc?.companies?.psa;
    if (!psa) continue;
    const odds = { p10: psa.p10 || 0, p9: psa.p9 || 0, p8: psa.p8 || 0, pLow: psa.pLow || 0, grade: psa.likely?.grade ?? null, measured: true };
    if (gr.printing_id && !aiMap.has('p:' + gr.printing_id)) aiMap.set('p:' + gr.printing_id, odds);
    if (gr.card_id && !aiMap.has('c:' + gr.card_id)) aiMap.set('c:' + gr.card_id, odds);
  }

  // Batch-load any fresh real eBay graded medians so they replace rough multiples where available.
  const ebayMap = cachedGradedBatch(rows.map((r) => r.card), currency, 'PSA');

  // Conservative prior for ungraded NM pack-fresh cards when no AI scan exists yet.
  const PRIOR = { p10: 0.35, p9: 0.45, p8: 0.15, pLow: 0.05, measured: false };
  const items = [];
  for (const r of rows) {
    const raw = convert(r.amount, r.currency, currency);
    if (!(raw > 0) || raw < 8 * eur) continue; // Cards under ~8 EUR rarely justify grading fees.
    const est = gradedValues(raw, { eur, released: r.released, rarity: r.rarity });
    if (!est) continue;
    const real = ebayMap.get(r.card);
    const values = real?.grades?.['10']
      ? {
          ...est,
          10: real.grades['10'],
          ...(real.grades['9'] ? { 9: real.grades['9'] } : {}),
          ...(real.grades['8'] ? { 8: real.grades['8'] } : {}),
        }
      : est;
    const odds = aiMap.get('p:' + r.printing) || aiMap.get('c:' + r.card) || PRIOR;
    const outlook = slabOutlook(values, odds);
    const calc = gradingCalc({ raw, fee, shipping: ship, cards: 10, p10: odds.p10, v10: values[10], v9: outlook.ifNot10 });
    if (calc.profit == null) continue;
    const roi = calc.base > 0 ? Math.round((calc.profit / calc.base) * 1000) / 10 : 0;
    const era = eraInfo(r.released, r.rarity);
    items.push({
      card: r.card,
      printing: r.printing,
      name: r.name,
      number: r.number,
      code: r.code,
      set_name: r.set_name,
      variant: [r.variant, r.edition].filter(Boolean).join(' · '),
      image: r.image,
      qty: r.qty,
      raw: Math.round(raw),
      v10: Math.round(values[10]),
      expected: Math.round(outlook.expected),
      cost: Math.round(calc.cost),
      profit: Math.round(calc.profit),
      roi,
      verdict: calc.verdict,
      p10: odds.p10,
      measured: odds.measured,
      era: era.era,
      priceSource: real?.grades?.['10'] ? 'ebay' : 'estimate',
    });
  }
  items.sort((a, b) => b.profit - a.profit || b.roi - a.roi);
  return {
    currency,
    service: svc ? { company: svc.company, tier: svc.tier, cost: Math.round(fee + ship / 10) } : null,
    items: items.filter((x) => x.profit > 0).slice(0, 12),
    totalPositive: items.filter((x) => x.profit > 0).length,
  };
}

register({
  'GET grade-batch-candidates': { auth: 'user', fn: ({ u, q }) => candidates(u, q) },
  'GET grade-ev-top': { auth: 'user', fn: ({ u, q }) => evTop(u, q) },
  'POST grade-batch': { auth: 'user', fn: ({ u, b }) => create(u, b) },
  'GET grade-batch': { auth: 'user', fn: ({ u, q }) => batchView(u, q.id) },
  'GET grade-batches': { auth: 'user', fn: ({ u }) => ({ batches: batches(u), limit: BATCH }) },
  'POST grade-batch-delete': { auth: 'user', fn: ({ u, b }) => remove(u, b) },
  'GET grade-calibration': { auth: 'user', fn: () => calibration() },
});
