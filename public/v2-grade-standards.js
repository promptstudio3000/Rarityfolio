// G0 · grading standards of the grading companies as data, and the arithmetic that turns a
// measured centering into the best grade each company's table allows. Pure module without DOM:
// the centering tool (v2-grade-centering.js) and the node tests use the same code.
//
// Centering is a share: 55 means "55/45 or better", i.e. the larger border takes at most 55 %
// of the two opposite borders. Companies publish whole-number splits, so a measured share counts
// as meeting a limit when it rounds to it (55.4 → 55/45). Research and wording: design/GRADING-AI.md
// chapter 2. The tables change (PSA in January 2025, Beckett in October 2026): re-check `checked`
// and the sources before relying on a row, and bump `version` with every change.

export const STANDARDS = {
  version: '2026-11-22',
  checked: '2026-11-22',
  sources: {
    P1: 'https://www.psacard.com/gradingstandards',
    P3: 'https://web.archive.org/web/20250124105846/https://www.psacard.com/gradingstandards',
    P5: 'https://www.psacard.com/resources/lingo',
    B1: 'https://web.archive.org/web/20260503161916/https://www.beckett.com/grading/scale',
    B3: 'https://web.archive.org/web/20261029043743/https://beckett.com/grading',
    C1: 'https://www.cgccards.com/card-grading/grading-scale/',
    T1: 'https://taggrading.com/pages/scale',
    S1: 'https://web.archive.org/web/20260910154303/https://gosgc.com/card-grading/scale',
    A1: 'https://acegrading.com/grading-scale',
    PC1: 'https://pcagrade.com/en/ressources',
  },
  companies: [
    {
      id: 'psa',
      name: 'PSA',
      // PSA tightened the 10 from "55/45 to 60/40" to "approximately 55/45" in January 2025 (P3).
      rows: [
        { grade: 10, label: 'GEM MT 10', front: 55, back: 75, src: 'P1', conf: 'high' },
        { grade: 9, label: 'MINT 9', front: 60, back: 90, src: 'P1', conf: 'high' },
        { grade: 8, label: 'NM-MT 8', front: 65, back: 90, src: 'P1', conf: 'high' },
        { grade: 7, label: 'NM 7', front: 70, back: 90, src: 'P1', conf: 'high' },
        { grade: 6, label: 'EX-MT 6', front: 80, back: 90, src: 'P1', conf: 'high' },
        { grade: 5, label: 'EX 5', front: 85, back: 90, src: 'P1', conf: 'high' },
      ],
      below: '≤ 4',
      // "5% leeway … to the front centering minimum standards for cards which grade PSA 7 or
      // better" (P1). Whether it reaches a 10 is not written down, so it is applied up to 9 only.
      leeway: { front: 5, from: 7, to: 9 },
      notes: {
        cs: 'U známek 7–9 PSA toleruje na líci o 5 % horší centrování, když karta jinak dobře vypadá.',
        en: 'For grades 7–9 PSA allows 5 % worse front centering when the card otherwise looks good.',
      },
    },
    {
      id: 'bgs',
      name: 'BGS',
      // Rows from the scale of May 2026 (B1). The new site of October 2026 (B3) shows 55/45 on the
      // back for Pristine (60/40 before); the other rows of the new scale were not readable.
      rows: [
        { grade: 10, label: 'Pristine 10', front: 50, back: 55, src: 'B3', conf: 'medium' },
        { grade: 9.5, label: 'Gem Mint 9.5', front: 55, frontBest: 50, back: 60, src: 'B1', conf: 'medium' },
        { grade: 9, label: 'Mint 9', front: 55, back: 70, src: 'B1', conf: 'medium' },
        { grade: 8, label: 'NM-MT 8', front: 60, back: 80, src: 'B1', conf: 'medium' },
        { grade: 7, label: 'NM 7', front: 65, back: 90, src: 'B1', conf: 'medium' },
        { grade: 6, label: 'EX-MT 6', front: 70, back: 95, src: 'B1', conf: 'medium' },
        { grade: 5, label: 'EX 5', front: 75, back: 95, src: 'B1', conf: 'medium' },
      ],
      below: '≤ 4',
      notes: {
        cs: 'Dílčí známka za centrování. Gem Mint 9,5 chce 50/50 jedním směrem a 55/45 druhým.',
        en: 'Centering subgrade. Gem Mint 9.5 needs 50/50 one way and 55/45 the other.',
      },
    },
    {
      id: 'cgc',
      name: 'CGC',
      rows: [
        { grade: 10, label: 'Pristine 10', front: 50, back: null, src: 'C1', conf: 'high', pristine: true },
        { grade: 10, label: 'Gem Mint 10', front: 55, back: 75, src: 'C1', conf: 'high' },
        // CGC publishes these only "for sports and non-sports cards"; for TCG cards it describes
        // defects instead (C1). Shown as a guide.
        { grade: 9, label: 'Mint 9', front: 60, back: 90, src: 'C1', conf: 'low', scope: 'sports' },
        { grade: 8, label: 'NM/Mint 8', front: 65, back: null, src: 'C1', conf: 'low', scope: 'sports' },
        { grade: 7, label: 'Near Mint 7', front: 70, back: null, src: 'C1', conf: 'low', scope: 'sports' },
        { grade: 6, label: 'Ex/NM 6', front: 75, back: null, src: 'C1', conf: 'low', scope: 'sports' },
      ],
      below: '≤ 5',
      notes: {
        cs: 'Pod 10 uvádí CGC čísla jen pro sportovní karty, u TCG jsou orientační.',
        en: 'Below 10 CGC gives numbers only for sports cards; for TCG they are a guide.',
      },
    },
    {
      id: 'tag',
      name: 'TAG',
      rows: [
        { grade: 10, label: 'Pristine 10', front: 51, back: 52, src: 'T1', conf: 'high', pristine: true },
        { grade: 10, label: 'Gem Mint 10', front: 55, back: 65, src: 'T1', conf: 'high' },
        { grade: 9, label: 'Mint 9', front: 60, back: 75, src: 'T1', conf: 'high' },
        { grade: 8.5, label: 'NM-MT+ 8.5', front: 62.5, back: 85, src: 'T1', conf: 'high' },
        { grade: 8, label: 'NM-MT 8', front: 65, back: 95, src: 'T1', conf: 'high' },
        { grade: 7, label: 'NM 7', front: 70, back: null, src: 'T1', conf: 'high' },
        { grade: 6, label: 'EX-MT 6', front: 75, back: null, src: 'T1', conf: 'high' },
        { grade: 5, label: 'EX 5', front: 80, back: null, src: 'T1', conf: 'high' },
      ],
      below: '≤ 4',
      notes: {
        cs: 'Pristine 990–1000 bodů, Gem Mint 950–989. Od 7,5 níž TAG u zadní strany číslo neuvádí.',
        en: 'Pristine 990–1000 points, Gem Mint 950–989. From 7.5 down TAG gives no back figure.',
      },
    },
    {
      id: 'sgc',
      name: 'SGC',
      rows: [
        { grade: 10, label: 'Pristine 10', front: 50, back: null, src: 'S1', conf: 'medium', pristine: true },
        { grade: 10, label: 'Gem Mint 10', front: 55, back: null, src: 'S1', conf: 'medium' },
        { grade: 9, label: 'Mint 9', front: 60, back: null, src: 'S1', conf: 'medium' },
        { grade: 8.5, label: 'NM/Mint+ 8.5', front: 65, back: null, src: 'S1', conf: 'medium' },
        { grade: 8, label: 'NM/Mint 8', front: 65, back: null, src: 'S1', conf: 'medium' },
        { grade: 7, label: 'Near Mint 7', front: 70, back: null, src: 'S1', conf: 'medium' },
        { grade: 6, label: 'EX/NM 6', front: 75, back: null, src: 'S1', conf: 'medium' },
        { grade: 5, label: 'EX 5', front: 80, back: null, src: 'S1', conf: 'medium' },
      ],
      below: '≤ 4',
      notes: { cs: 'SGC toleranci zadní strany nezveřejňuje.', en: 'SGC publishes no back tolerance.' },
    },
    {
      id: 'ace',
      name: 'ACE',
      rows: [
        // "less than a 60/40 split" (A1); the back of a 10 is not stated.
        { grade: 10, label: 'Gem Mint 10', front: 60, strict: true, back: null, src: 'A1', conf: 'high' },
        { grade: 9, label: 'Mint 9', front: 65, back: 70, src: 'A1', conf: 'high' },
        { grade: 8, label: 'NM-MT 8', front: 70, back: 75, src: 'A1', conf: 'high' },
        { grade: 7, label: 'NM 7', front: 75, back: 80, src: 'A1', conf: 'high' },
        { grade: 6, label: 'EX-MT 6', front: 80, back: 80, src: 'A1', conf: 'high' },
        { grade: 5, label: 'EX 5', front: 80, back: 80, src: 'A1', conf: 'high' },
      ],
      below: '≤ 4',
      notes: { cs: 'ACE dává jen celé známky.', en: 'ACE gives whole grades only.' },
    },
    {
      id: 'pca',
      name: 'PCA',
      rows: [{ grade: 10, label: '10 / 10+ Collector', front: 60, back: 75, src: 'PC1', conf: 'medium' }],
      below: '< 10',
      notes: { cs: 'PCA zveřejňuje centrování jen pro 10 a 10+.', en: 'PCA publishes centering for 10 and 10+ only.' },
    },
  ],
  // Rarityfolio's own centering subgrade (1–10 by halves). Not a grading company: 9.5 means the
  // card meets the Gem Mint 10 centering of PSA, CGC and TAG at once; 10 is close to perfect.
  own: {
    id: 'pokelandia',
    name: 'Rarityfolio',
    rows: [
      { grade: 10, label: '10', front: 52, back: 60 },
      { grade: 9.5, label: '9,5', front: 55, back: 65 },
      { grade: 9, label: '9', front: 60, back: 75 },
      { grade: 8.5, label: '8,5', front: 62.5, back: 85 },
      { grade: 8, label: '8', front: 65, back: 90 },
      { grade: 7, label: '7', front: 70, back: 90 },
      { grade: 6, label: '6', front: 75, back: 90 },
      { grade: 5, label: '5', front: 80, back: 90 },
      { grade: 4, label: '4', front: 85, back: 90 },
      { grade: 3, label: '3', front: 90, back: 95 },
    ],
    below: '2',
  },
};

/* ---------- Ratios ---------- */

/** Share of the larger of two opposite borders in % (50–100), or null without both. */
export function share(a, b) {
  const x = Number(a),
    y = Number(b);
  if (!(x >= 0) || !(y >= 0) || x + y <= 0) return null;
  return (100 * Math.max(x, y)) / (x + y);
}
/** "48/52" in the order of the two borders (left/right, top/bottom). */
export function splitText(a, b, digits = 0) {
  const s = share(a, b);
  if (s == null) return '—';
  const first = (100 * a) / (a + b);
  const r = (v) => (digits ? v.toFixed(digits).replace('.', ',') : String(Math.round(v)));
  return r(first) + '/' + r(100 - first);
}
/**
 * Uncertainty of a share in percentage points, from the uncertainty of each border (same unit
 * as the borders). r = a/(a+b): dr/da = b/(a+b)², dr/db = −a/(a+b)².
 */
export function shareError(a, b, ea, eb) {
  const s = a + b;
  if (!(s > 0)) return null;
  return (100 * Math.hypot(b * (ea || 0), a * (eb || 0))) / (s * s);
}

/** Does a measured share meet a published limit? Whole-number splits: 55.4 meets 55. */
export function meets(value, limit, strict = false) {
  if (limit == null) return true;
  if (value == null) return false;
  const step = Number.isInteger(limit) ? 1 : 0.5; // TAG 62.5/37.5 is published in halves
  const v = Math.round(value / step) * step;
  return strict ? v < limit : v <= limit;
}

/**
 * Back limits a company leaves unpublished (null) inherit the strictest published back limit of
 * a lower grade: a higher grade is never more lenient than a lower one. `derived` marks them.
 */
export function effectiveRows(company) {
  const rows = company.rows.map((r) => ({ ...r }));
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].back != null) continue;
    const lower = rows.slice(i + 1).map((r) => r.back).filter((v) => v != null);
    if (lower.length) {
      rows[i].back = Math.min(...lower);
      rows[i].derived = true;
    }
  }
  return rows;
}

/**
 * The best grade a company's centering table allows.
 * front, back: { lr, tb } shares (50–100) or null when that side was not measured; each may
 * carry `err` (percentage points). Returns the row, which side limits it, whether the result
 * sits on a limit within the uncertainty, and the PSA-style lenient grade where it applies.
 */
export function companyGrade(company, front, back) {
  const rows = effectiveRows(company);
  const worst = (side) => (side && (side.lr != null || side.tb != null) ? Math.max(side.lr ?? 0, side.tb ?? 0) : null);
  const best = (side) => (side && (side.lr != null || side.tb != null) ? Math.min(side.lr ?? 100, side.tb ?? 100) : null);
  // m = { f: worst front, fb: better front direction, b: worst back }; leeway widens the front.
  const m = { f: worst(front), fb: best(front), b: worst(back) };
  const frontOk = (row, x, leeway = 0) => x.f == null || (meets(x.f, row.front + leeway, row.strict) && (row.frontBest == null || meets(x.fb, row.frontBest)));
  const backOk = (row, x) => x.b == null || meets(x.b, row.back);
  const ok = (row, x = m, leeway = 0) => frontOk(row, x, leeway) && backOk(row, x);
  const index = rows.findIndex((row) => ok(row));
  const row = index < 0 ? null : rows[index];
  const better = index < 0 ? rows.at(-1) : index > 0 ? rows[index - 1] : null;
  // Borderline: within the measurement uncertainty the next better row is reachable, or this
  // row is lost.
  const shift = (d) => ({
    f: m.f == null ? null : m.f + d * (front?.err || 0),
    fb: m.fb == null ? null : m.fb + d * (front?.err || 0),
    b: m.b == null ? null : m.b + d * (back?.err || 0),
  });
  const borderline = (!!better && ok(better, shift(-1))) || (!!row && !ok(row, shift(1)));
  // Which side keeps the card from the next better row.
  let limiting = null;
  if (better) {
    const fFail = !frontOk(better, m),
      bFail = !backOk(better, m);
    limiting = fFail && bFail ? 'both' : fFail ? 'front' : bFail ? 'back' : null;
  }
  let lenient = null;
  if (company.leeway && m.f != null) {
    const { front: extra, from, to } = company.leeway;
    const j = rows.findIndex((r) => r.grade >= from && r.grade <= to && ok(r, m, extra));
    if (j >= 0 && (index < 0 || j < index)) lenient = rows[j];
  }
  return {
    company: company.id,
    name: company.name,
    grade: row?.grade ?? null,
    label: row ? row.label : company.below,
    row,
    next: better || null,
    limiting,
    borderline,
    lenient: lenient ? { grade: lenient.grade, label: lenient.label } : null,
    frontOnly: back == null,
    backOnly: front == null,
    derivedBack: !!row?.derived,
    scope: row?.scope || null,
  };
}

/** companyGrade for every company plus Rarityfolio's own centering subgrade. */
export function allGrades(front, back, standards = STANDARDS) {
  return {
    own: companyGrade(standards.own, front, back),
    companies: standards.companies.map((c) => companyGrade(c, front, back)),
  };
}

/* ---------- Lines → measurement ---------- */

/**
 * Lines of the centering editor → borders and shares. Coordinates in mm of the rectified image.
 * Vertical lines (left, right) are x = a + b·y, horizontal ones (top, bottom) y = a + b·x.
 * Borders are measured at both ends of each edge (`at`), and the worse end counts, as graders
 * measure at the most off-centre point of the card.
 */
export function measureLines(lines, at = { y: [0, 0], x: [0, 0] }) {
  const v = (l, y) => l.a + l.b * y;
  const ends = (o1, i1, i2, o2, pts) =>
    pts.map((p) => {
      const first = v(i1, p) - v(o1, p),
        second = v(o2, p) - v(i2, p);
      return { first, second, share: share(first, second) };
    });
  const pick = (list) => list.reduce((w, x) => ((x.share ?? 0) > (w.share ?? 0) ? x : w), list[0]);
  const { outer: o, inner: i } = lines;
  const lr = pick(ends(o.left, i.left, i.right, o.right, at.y));
  const tb = pick(ends(o.top, i.top, i.bottom, o.bottom, at.x));
  const err = (l) => l.sigma || 0;
  const eL = Math.hypot(err(o.left), err(i.left)),
    eR = Math.hypot(err(o.right), err(i.right)),
    eT = Math.hypot(err(o.top), err(i.top)),
    eB = Math.hypot(err(o.bottom), err(i.bottom));
  const lrErr = shareError(lr.first, lr.second, eL, eR),
    tbErr = shareError(tb.first, tb.second, eT, eB);
  // Diamond cut / tilted print: how far the printed frame turns against the cut over the edge.
  const skew = Math.max(
    Math.abs(i.left.b - o.left.b),
    Math.abs(i.right.b - o.right.b),
    Math.abs(i.top.b - o.top.b),
    Math.abs(i.bottom.b - o.bottom.b),
  );
  return {
    left: lr.first,
    right: lr.second,
    top: tb.first,
    bottom: tb.second,
    lr: lr.share,
    tb: tb.share,
    err: Math.max(lrErr || 0, tbErr || 0),
    lrErr,
    tbErr,
    skewDeg: (Math.atan(skew) * 180) / Math.PI,
  };
}
