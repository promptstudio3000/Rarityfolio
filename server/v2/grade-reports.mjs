// AI grading G1 · saved centering measurements (design/GRADING-AI.md, kap. 6.3 a 6.8).
// The phone does the measuring (public/v2-grade-cv.js) and sends the editor lines in mm plus a
// rectified preview of each side. The server checks the lines, recomputes the shares and the
// grades with the same arithmetic as the browser (public/v2-grade-standards.js), so a stored
// report never carries numbers the lines do not support.
import { one, all, run, str, fail, transaction } from '../db.mjs';
import { requireRoom } from '../storage.mjs';
import { register } from './routes.mjs';
import { STANDARDS, measureLines, allGrades } from '../../public/v2-grade-standards.js';
import { estimate, potential, CORNER_IDS, EDGE_IDS } from '../../public/v2-grade-score.js';
import { gradingPrices } from './grading.mjs';
import { convert } from './value.mjs';
import { videoOf, removeVideoFile } from './grade-video.mjs';

export const LIMITS = { reports: 150, photo: 800000 };
const SIDES = ['front', 'back'];
// G2: the angled shots of the front (surface for the AI phase) are stored with the sides.
const KINDS = ['front', 'back', 'front_tilt_h', 'front_tilt_v'];
const LEVELS = ['warn', 'retake'];
const EDGES = ['left', 'right', 'top', 'bottom'];
const METHODS = ['auto', 'manual', 'corners'];

const num = (v, min, max) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) fail('invalid_measure');
  return Math.round(n * 10000) / 10000;
};
const line = (l) => {
  if (!l || typeof l !== 'object') fail('invalid_measure');
  return { a: num(l.a, -20, 120), b: num(l.b, -0.2, 0.2), sigma: num(l.sigma ?? 0, 0, 5), ...(l.found === false ? { found: false } : {}) };
};

/** Quality issues from the phone (public/v2-grade-quality.js): codes and places only. */
export function cleanIssues(list) {
  if (!Array.isArray(list)) return [];
  return list
    .slice(0, 20)
    .filter((i) => i && /^[a-z_]{2,24}$/.test(i.code) && LEVELS.includes(i.level))
    .map((i) => ({
      code: i.code,
      level: i.level,
      ...(EDGES.includes(i.edge) ? { edge: i.edge } : {}),
      ...(/^[a-z_]{2,16}$/.test(i.region || '') ? { region: i.region } : {}),
    }));
}
/** Numbers of a photo's quality check (ppm, keystone, light, glare…), at most 16. */
function cleanNumbers(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj || {}).slice(0, 16)) if (/^[a-z][a-zA-Z]{0,23}$/.test(k) && Number.isFinite(Number(v)) && typeof v !== 'boolean') out[k] = Number(v);
  return out;
}

/** One measured side from the phone → the stored shape (only known fields, checked ranges). */
export function cleanSide(s) {
  if (s == null) return null;
  if (typeof s !== 'object' || !s.lines) fail('invalid_measure');
  const lines = { outer: {}, inner: {} };
  for (const k of ['outer', 'inner']) for (const edge of EDGES) lines[k][edge] = line(s.lines[k]?.[edge]);
  const size = { w: num(s.size?.w, 40, 120), h: num(s.size?.h, 60, 140) };
  const cardMm = s.cardMm ? { w: num(s.cardMm.w, 40, 100), h: num(s.cardMm.h, 60, 120) } : null;
  if (cardMm && (Math.abs(size.w - cardMm.w - 8) > 0.15 || Math.abs(size.h - cardMm.h - 8) > 0.15)) fail('invalid_measure');
  const at = { y: [num(s.at?.y?.[0], 0, 140), num(s.at?.y?.[1], 0, 140)], x: [num(s.at?.x?.[0], 0, 120), num(s.at?.x?.[1], 0, 120)] };
  const out = {
    lines,
    size,
    ...(cardMm ? { cardMm } : {}),
    at,
    ppm: num(s.ppm ?? 0, 0, 200),
    sourcePpm: num(s.sourcePpm ?? 0, 0, 400),
    method: METHODS.includes(s.method) ? s.method : 'auto',
    manual: !!s.manual,
    quality: cleanNumbers(s.quality),
    issues: cleanIssues(s.issues),
  };
  const m = measureLines(lines, at);
  // Borders that cross or vanish are a broken measurement, not a perfect one.
  if (![m.left, m.right, m.top, m.bottom].every((x) => x > 0.02 && x < 30)) fail('invalid_measure');
  return out;
}

function photoOf(value) {
  if (value == null) return null;
  const buf = Buffer.from(str(value, Math.ceil((LIMITS.photo * 4) / 3) + 64).replace(/^data:image\/[a-z]+;base64,/, ''), 'base64');
  if (buf.length < 1000 || buf.length > LIMITS.photo) fail('invalid_image', buf.length > LIMITS.photo ? 413 : 400);
  const jpg = buf[0] === 255 && buf[1] === 216 && buf[2] === 255,
    webp = buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP';
  if (!jpg && !webp) fail('invalid_image');
  return { mime: jpg ? 'image/jpeg' : 'image/webp', buf };
}

const ownReport = (u, id) => one('SELECT * FROM grade_reports WHERE id=? AND user_id=?', Number(id) || 0, u) || fail('report_not_found', 404);

/** Stored centering → what the screens show: lines, measurement and grades by today's tables. */
function view(r) {
  const c = r.centering ? JSON.parse(r.centering) : {};
  const measure = {};
  for (const side of SIDES) if (c[side]) measure[side] = measureLines(c[side].lines, c[side].at);
  const shares = (m) => (m ? { lr: m.lr, tb: m.tb, err: m.err } : null);
  const card = r.card_id
    ? one('SELECT c.id,c.name,c.number,c.image,s.name set_name,s.code FROM illustrated_cards c JOIN sets s ON s.id=c.set_id WHERE c.id=?', r.card_id)
    : null;
  const printing = r.printing_id ? one('SELECT id,variant,edition FROM printings WHERE id=?', r.printing_id) : null;
  const stored = all('SELECT kind,quality FROM grade_photos WHERE report_id=?', r.id);
  const photos = Object.fromEntries(stored.map((p) => [p.kind, '/api/v2/grade-photo?report=' + r.id + '&kind=' + p.kind]));
  const photoQuality = Object.fromEntries(stored.filter((p) => p.quality).map((p) => [p.kind, JSON.parse(p.quality)]));
  return {
    id: r.id,
    status: r.status,
    card,
    printing,
    copy: r.copy_id,
    front: c.front || null,
    back: c.back || null,
    measure,
    grades: measure.front || measure.back ? allGrades(shares(measure.front), shares(measure.back)) : null,
    standards: { saved: r.standards, current: STANDARDS.version },
    photos,
    photoQuality,
    // G3: the model's run and the score (subgrades, odds per company, findings).
    ai: r.ai ? JSON.parse(r.ai) : null,
    score: r.score ? JSON.parse(r.score) : null,
    video: videoOf(r.id),
    created: r.created,
    updated: r.updated,
  };
}

function save(u, b) {
  const front = cleanSide(b.front),
    back = cleanSide(b.back);
  const old = b.id ? ownReport(u, b.id) : null;
  const prev = old?.centering ? JSON.parse(old.centering) : {};
  const centering = { front: b.front === undefined ? prev.front || null : front, back: b.back === undefined ? prev.back || null : back };
  if (!centering.front && !centering.back) fail('invalid_measure');
  // Which card: a copy decides; otherwise the printing; otherwise only the card.
  let copy = old?.copy_id ?? null,
    printing = old?.printing_id ?? null,
    card = old?.card_id ?? null;
  if (b.copy != null && b.copy !== '') {
    const c = one('SELECT id,printing_id FROM copies WHERE id=? AND user_id=? AND removed IS NULL', Number(b.copy) || 0, u) || fail('copy_not_found', 404);
    copy = c.id;
    printing = c.printing_id;
  } else if (b.printing) {
    const p = one('SELECT id FROM printings WHERE id=?', str(b.printing, 200)) || fail('printing_not_found', 404);
    // A copy of another printing no longer describes this report.
    if (copy != null && one('SELECT printing_id FROM copies WHERE id=?', copy)?.printing_id !== p.id) copy = null;
    printing = p.id;
  } else if (b.card) {
    const next = (one('SELECT id FROM cards WHERE id=?', str(b.card, 200)) || fail('card_not_found', 404)).id;
    // Another card: the old printing and copy belong to the old one, so the report waits for a new choice.
    if (next !== card) {
      printing = null;
      copy = null;
    }
    card = next;
  }
  if (printing) card = one('SELECT card_id FROM printings WHERE id=?', printing).card_id;
  const photos = {};
  for (const kind of KINDS) if (b.photos && kind in b.photos) photos[kind] = photoOf(b.photos[kind]);
  const quality = {};
  for (const kind of KINDS) if (b.photoQuality?.[kind]) quality[kind] = JSON.stringify({ ...cleanNumbers(b.photoQuality[kind]), issues: cleanIssues(b.photoQuality[kind].issues) });
  const json = JSON.stringify(centering);
  if (json.length > 40000) fail('invalid_measure');
  return transaction(() => {
    let id = old?.id;
    let delta = 0;
    for (const [kind, pic] of Object.entries(photos)) {
      const current = id ? one('SELECT sum(length(bytes)) n FROM grade_photos WHERE report_id=? AND kind=?',id,kind).n : 0;
      delta += (pic?.buf.length || 0) - (current || 0);
    }
    requireRoom(u, delta);
    if (old)
    {
      // Lines moved after an AI run: the findings stay, the score follows the new centering.
      let score = old.score;
      if (score) {
        const prevScore = JSON.parse(score);
        const cen = {};
        for (const side of SIDES)
          if (centering[side]) {
            const m = measureLines(centering[side].lines, centering[side].at);
            cen[side] = { lr: m.lr, tb: m.tb, err: m.err };
          }
        score = JSON.stringify({ ...estimate(prevScore.findings || {}, cen), findings: prevScore.findings || {} });
      }
      run(
        "UPDATE grade_reports SET printing_id=?,card_id=?,copy_id=?,centering=?,standards=?,score=?,status=CASE WHEN status IN ('queued','ai_running') THEN status WHEN ? IS NOT NULL THEN 'done' ELSE 'measured' END,updated=CURRENT_TIMESTAMP WHERE id=?",
        printing,
        card,
        copy,
        json,
        STANDARDS.version,
        score,
        score,
        id,
      );
    }
    else {
      if (one('SELECT count(*) n FROM grade_reports WHERE user_id=?', u).n >= LIMITS.reports) fail('report_limit', 409);
      id = Number(run('INSERT INTO grade_reports(user_id,printing_id,card_id,copy_id,centering,standards) VALUES(?,?,?,?,?,?)', u, printing, card, copy, json, STANDARDS.version).lastInsertRowid);
    }
    for (const [kind, pic] of Object.entries(photos)) {
      run('DELETE FROM grade_photos WHERE report_id=? AND kind=?', id, kind);
      if (pic) run('INSERT INTO grade_photos(report_id,kind,mime,bytes,quality) VALUES(?,?,?,?,?)', id, kind, pic.mime, pic.buf, quality[kind] || null);
    }
    return view(one('SELECT * FROM grade_reports WHERE id=?', id));
  });
}

/** Saved reports, newest first, with the numbers a list row needs. */
function list(u, q) {
  // Drafts of a batch (G6) are listed on the batch, not among the measurements.
  const where = ["r.user_id=?", "r.status<>'draft'"],
    args = [u];
  if (q.card) where.push('r.card_id=?'), args.push(str(q.card, 200));
  if (q.copy) where.push('r.copy_id=?'), args.push(Number(q.copy) || 0);
  const rows = all(`SELECT r.* FROM grade_reports r WHERE ${where.join(' AND ')} ORDER BY r.updated DESC,r.id DESC LIMIT 200`, ...args);
  return {
    limit: LIMITS.reports,
    count: one("SELECT count(*) n FROM grade_reports WHERE user_id=? AND status<>'draft'", u).n,
    reports: rows.map((r) => {
      const v = view(r);
      const psa = v.grades?.companies.find((g) => g.company === 'psa');
      return {
        id: v.id,
        card: v.card,
        printing: v.printing,
        copy: v.copy,
        front: v.measure.front ? { lr: v.measure.front.lr, tb: v.measure.front.tb, err: v.measure.front.err } : null,
        back: v.measure.back ? { lr: v.measure.back.lr, tb: v.measure.back.tb, err: v.measure.back.err } : null,
        own: v.grades?.own.label || null,
        score: v.score ? { score: v.score.score, psa10: v.score.companies?.psa?.p10 ?? null, psa: v.score.companies?.psa?.likely?.label ?? null } : null,
        status: v.status,
        psa: psa ? { label: psa.label, borderline: psa.borderline, frontOnly: psa.frontOnly } : null,
        thumb: v.photos.front || v.photos.back || null,
        // Card detail (public/v2-grade-card.js): odds for the slab value and the proof video.
        odds: v.score?.companies?.psa ? { p10: v.score.companies.psa.p10, p9: v.score.companies.psa.p9, p8: v.score.companies.psa.p8, pLow: v.score.companies.psa.pLow, grade: v.score.companies.psa.likely?.grade ?? null } : null,
        raw: q.currency ? rawPrice(v.printing?.id || cheapestPrinting(v.card?.id), q.currency === 'EUR' ? 'EUR' : 'CZK') : undefined,
        rawCheapest: q.currency && !v.printing ? true : undefined,
        video: v.video,
        updated: v.updated,
      };
    }),
  };
}

/* ---------- G5: submission plan ---------- */
const COMPANY = { PSA: 'psa', CGC: 'cgc', BGS: 'bgs', TAG: 'tag', SGC: 'sgc', ACE: 'ace', PCA: 'pca' };
function money(amount, currency, to) {
  if (amount == null) return null;
  const list = gradingPrices();
  if (currency === 'GBP') return convert(amount * list.fx.GBP.rate, 'CZK', to);
  return convert(amount, currency, to);
}
const round2 = (n) => (n == null ? null : Math.round(n * 100) / 100);
/**
 * A card measured without its printing is valued like its cheapest printing: each printing's latest
 * price (the same one rawPrice shows), compared after conversion to one currency.
 */
function cheapestPrinting(card) {
  if (!card) return null;
  let best = null,
    low = Infinity;
  for (const { id } of all('SELECT id FROM printings WHERE card_id=?', card)) {
    const v = rawPrice(id, 'EUR');
    if (v != null && v < low) (low = v), (best = id);
  }
  return best;
}
/** Latest market price of a printing (TCGplayer USD first, then Cardmarket EUR). */
function rawPrice(printing, currency) {
  if (!printing) return null;
  const p = one("SELECT amount,currency FROM prices WHERE printing_id=? AND currency IN ('USD','EUR') ORDER BY currency='USD' DESC,observed DESC,id DESC LIMIT 1", printing);
  return p ? round2(convert(p.amount, p.currency, currency)) : null;
}
/**
 * Data for the submission planner: the chosen measurements with their raw price and, per grading
 * company, the odds of a 10 and the potential; the services of the price list in the currency.
 */
function plan(u, q) {
  const currency = q.currency === 'EUR' ? 'EUR' : 'CZK';
  const ids = [...new Set(String(q.reports || '').split(',').map(Number).filter((n) => n > 0))].slice(0, 100);
  const list = gradingPrices();
  const services = list.services.map((s) => ({
    id: s.id,
    company: s.company,
    office: s.office,
    tier: s.tier,
    value: round2(money(s.price, s.currency, currency)),
    max: s.max_value ? round2(money(s.max_value, s.currency, currency)) : null,
    min_cards: s.min_cards || null,
    shippingValue: s.shipping ? round2(money(s.shipping.amount, s.shipping.currency, currency)) : null,
    grader: COMPANY[s.company] || null,
  }));
  const rows = [];
  for (const id of ids) {
    const r = one('SELECT * FROM grade_reports WHERE id=? AND user_id=?', id, u);
    if (!r) continue;
    const v = view(r);
    // Without an AI run: centering only, every unseen place counted as possibly worn.
    const score =
      v.score ||
      estimate(
        { corners: {}, edges: {}, surface: { front: [], back: [] }, unassessable: [...CORNER_IDS, ...EDGE_IDS, 'SF', 'SB'].map((id) => ({ id, reason: 'not_graded' })) },
        Object.fromEntries(Object.entries(v.measure).map(([k, m]) => [k, { lr: m.lr, tb: m.tb, err: m.err }])),
        { samples: 300 },
      );
    const odds = {};
    for (const [k, c] of Object.entries(score.companies || {})) odds[k] = { p10: c.p10, p9: c.p9, likely: c.likely?.label, potential: potential({ p10: c.p10, p9: c.p9, likely: c.likely?.grade }) };
    rows.push({ id: v.id, card: v.card, printing: v.printing, copy: v.copy, score: v.score?.score ?? null, centeringOnly: !v.score, own: v.grades?.own?.label || null, raw: rawPrice(v.printing?.id || cheapestPrinting(v.card?.id), currency), rawCheapest: !v.printing, odds });
  }
  return { currency, checked: list.checked, services, rows };
}

register({
  'GET grade-plan': { auth: 'user', fn: ({ u, q }) => plan(u, q) },
  'POST grade-report': { auth: 'user', fn: ({ u, b }) => save(u, b) },
  'GET grade-report': { auth: 'user', fn: ({ u, q }) => view(ownReport(u, q.id)) },
  'GET grade-reports': { auth: 'user', fn: ({ u, q }) => list(u, q) },
  'POST grade-report-delete': {
    auth: 'user',
    fn: ({ u, b }) => {
      const r = ownReport(u, b.id);
      removeVideoFile(r.id);
      transaction(() => {
        run('DELETE FROM grade_photos WHERE report_id=?', r.id);
        run('DELETE FROM grade_videos WHERE report_id=?', r.id);
        run('DELETE FROM grade_ai_inputs WHERE job_id IN (SELECT id FROM grade_ai_jobs WHERE report_id=?)', r.id);
        run('DELETE FROM grade_ai_jobs WHERE report_id=?', r.id);
        run('DELETE FROM grade_reports WHERE id=?', r.id);
      });
      return { ok: true };
    },
  },
  'GET grade-photo': {
    auth: 'user',
    fn: ({ u, q, res }) => {
      const r = ownReport(u, q.report);
      if (!KINDS.includes(q.kind)) fail('not_found', 404);
      const pic = one('SELECT mime,bytes FROM grade_photos WHERE report_id=? AND kind=?', r.id, q.kind);
      if (!pic) fail('not_found', 404);
      res.writeHead(200, { 'Content-Type': pic.mime, 'Cache-Control': 'private, no-store' });
      res.end(Buffer.from(pic.bytes));
    },
  },
});
