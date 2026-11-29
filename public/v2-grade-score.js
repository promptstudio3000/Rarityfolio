// AI grading G3 · from findings to grades (design/GRADING-AI.md, kap. 6.6). The model and the
// pixel metrics only report defects; this module turns them into subgrades, the Rarityfolio
// score and, by simulation, the odds of each grade at each company. Pure module: the server
// stores its result and the browser shows the same numbers.
//
// Findings: { corners: { F1..F4, B1..B4: Defect[] }, edges: { FT, FR, FB, FL, BT, BR, BB, BL: Defect[] },
//             surface: { front: Defect[], back: Defect[] }, unassessable: [tile ids] }
// Defect:   { type, severity 0–3, confidence 0–1, source: 'ai' | 'cv', x?, y? }
// Severity: 0 = only under magnification, 1 = visible at a close look, 2 = visible at arm's
//           length, 3 = structural (bend, missing paper, crease through the card).
import { STANDARDS, companyGrade } from './v2-grade-standards.js';

export const VERSION = 'score-1';
// Points taken off a 10 per defect type and severity. Heuristics until G7 calibrates them on
// returned grades; print lines cost little because PSA 10 allows "a slight printing imperfection".
export const PENALTY = {
  whitening: [0.5, 1, 2.5, 4.5],
  ding: [1, 1.5, 3, 5],
  soft_corner: [0.5, 1, 2, 3.5],
  bend: [2, 3, 5, 7],
  chip: [0.5, 1, 2, 4],
  rough_cut: [0.5, 1, 1.5, 2.5],
  silvering: [0.5, 1, 2, 3],
  scratch: [0.5, 1, 2, 3.5],
  holo_scratch: [0.5, 1, 2, 3.5],
  print_line: [0.25, 0.5, 1.5, 2.5],
  dent: [1, 2, 3.5, 5],
  crease: [4, 5, 6, 7],
  wave: [0.5, 1, 2, 3],
  stain: [1, 2, 3, 4.5],
  ink_defect: [0.5, 1, 1.5, 2.5],
  fingerprint: [0, 0, 0, 0],
  other: [0.5, 1, 2, 3.5],
};
// Hard limits of the overall grade a defect sets, per company (kap. 2.3): a crease, a dent, a stain.
const CAPS = {
  crease: { psa: [4, 4, 3, 2], bgs: [4, 4, 3, 2], cgc: [4.5, 4.5, 4, 2], tag: [4.5, 4.5, 4, 2], sgc: [4, 4, 3, 2], ace: [4, 4, 3, 2], pca: [4, 4, 3, 2], own: [4, 4, 3, 2] },
  bend: { all: [6, 5, 4, 3] },
  dent: { all: [8, 7, 6, 5] },
  stain: { all: [9, 7, 6, 5] },
};
// Grades each company gives (high → low); 10.5 marks Pristine / Black Label.
const STEPS = {
  psa: [10, 9, 8.5, 8, 7.5, 7, 6.5, 6, 5.5, 5, 4.5, 4, 3.5, 3, 2.5, 2, 1.5, 1],
  bgs: [10.5, 10, 9.5, 9, 8.5, 8, 7.5, 7, 6.5, 6, 5.5, 5, 4.5, 4, 3.5, 3, 2.5, 2, 1.5, 1],
  cgc: [10.5, 10, 9.5, 9, 8.5, 8, 7.5, 7, 6.5, 6, 5.5, 5, 4.5, 4, 3.5, 3, 2.5, 2, 1.5, 1],
  tag: [10.5, 10, 9, 8.5, 8, 7.5, 7, 6.5, 6, 5.5, 5, 4.5, 4, 3.5, 3, 2.5, 2, 1.5, 1],
  sgc: [10.5, 10, 9.5, 9, 8.5, 8, 7.5, 7, 6.5, 6, 5.5, 5, 4.5, 4, 3.5, 3, 2.5, 2, 1.5, 1],
  ace: [10, 9, 8, 7, 6, 5, 4, 3, 2, 1],
  pca: [10, 9.5, 9, 8.5, 8, 7.5, 7, 6.5, 6, 5.5, 5, 4.5, 4, 3.5, 3, 2.5, 2, 1.5, 1],
};
export const CORNER_IDS = ['F1', 'F2', 'F3', 'F4', 'B1', 'B2', 'B3', 'B4'];
export const EDGE_IDS = ['FT', 'FR', 'FB', 'FL', 'BT', 'BR', 'BB', 'BL'];

const half = (v) => Math.floor(v * 2 + 1e-9) / 2;
const clamp = (v) => Math.max(1, Math.min(10, v));
/** Seeded random numbers (same simulation in the browser and on the server). */
function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}
function gauss(rand) {
  const u = Math.max(1e-9, rand()),
    v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

/** 10 minus the worst penalty and a third of the rest; floored to halves. */
function subgrade(defects) {
  const p = defects.map((d) => (PENALTY[d.type] || PENALTY.other)[Math.max(0, Math.min(3, d.severity | 0))]).filter((v) => v > 0);
  if (!p.length) return 10;
  const worst = Math.max(...p);
  const rest = p.reduce((a, b) => a + b, 0) - worst;
  return half(clamp(10 - worst - rest / 3));
}
const cap = (company, d) => {
  const c = CAPS[d.type];
  if (!c) return 10.5;
  const row = c[company] || c.all;
  return row[Math.max(0, Math.min(3, d.severity | 0))];
};
/** Pick the grade of `steps` at or below v. */
const floorTo = (steps, v) => steps.find((s) => s <= v + 1e-9) ?? steps.at(-1);

/** The four subgrades and the score for one set of present defects and centering shares. */
export function grade(findings, centering, present = () => true) {
  const pick = (list) => (list || []).filter(present);
  const corners = subgrade(CORNER_IDS.flatMap((k) => pick(findings.corners?.[k])));
  const edges = subgrade(EDGE_IDS.flatMap((k) => pick(findings.edges?.[k])));
  const surfaceDefects = [...pick(findings.surface?.front), ...pick(findings.surface?.back)];
  const surface = subgrade(surfaceDefects);
  const own = centering.front || centering.back ? companyGrade(STANDARDS.own, centering.front, centering.back).grade ?? 2 : null;
  const subs = { centering: own, corners, edges, surface };
  const vals = Object.values(subs).filter((v) => v != null);
  const score = half(Math.min(vals.reduce((a, b) => a + b, 0) / vals.length, Math.min(...vals) + 1));
  const all = [...CORNER_IDS.flatMap((k) => pick(findings.corners?.[k])), ...EDGE_IDS.flatMap((k) => pick(findings.edges?.[k])), ...surfaceDefects];
  return { subs, score, defects: all };
}

/** One company's overall grade from subgrades, its centering table and defect caps. */
function companyOverall(id, g, centering) {
  const company = STANDARDS.companies.find((c) => c.id === id);
  const c = centering.front || centering.back ? companyGrade(company, centering.front, centering.back) : null;
  const centerGrade = c ? (c.grade == null ? 1 : c.row?.pristine ? 10.5 : c.grade) : 10.5;
  const { corners, edges, surface } = g.subs;
  const worst = Math.min(corners, edges, surface);
  let condition;
  if (id === 'bgs') {
    const bc = c ? (c.row?.pristine || (c.grade === 10 && c.row?.label?.startsWith('Pristine')) ? 10 : c.grade ?? 1) : 10;
    const subs = [bc, corners, edges, surface];
    const lo = Math.min(...subs);
    if (subs.every((v) => v >= 10)) condition = 10.5;
    else if (subs.filter((v) => v >= 9.5).length >= 3 && lo >= 9) condition = 9.5;
    else condition = Math.min(9, half(Math.min(subs.reduce((a, b) => a + b, 0) / 4, lo + 1)));
  } else if (id === 'ace') condition = Math.floor(Math.min((corners + edges + surface) / 3, worst + 1));
  else condition = worst >= 10 ? 10.5 : worst >= 9.5 ? 10 : worst;
  const capped = Math.min(centerGrade, condition, ...g.defects.map((d) => cap(id, d)));
  return floorTo(STEPS[id], capped);
}

/**
 * Subgrades, score and the odds of each grade per company. The centering shares vary with
 * their uncertainty and each defect is present with its confidence; `samples` runs (seeded).
 */
export function estimate(findings, centering, { samples = 600, seed = 7 } = {}) {
  findings = withUnknowns(findings);
  const sure = grade(findings, centering, (d) => (d.confidence ?? 1) >= 0.5);
  const rand = rng(seed);
  const companies = STANDARDS.companies.map((c) => c.id);
  const counts = Object.fromEntries(companies.map((id) => [id, new Map()]));
  const scoreCounts = new Map();
  const jitter = (side) => (side ? { lr: Math.max(50, side.lr + gauss(rand) * (side.err || 0)), tb: Math.max(50, side.tb + gauss(rand) * (side.err || 0)) } : null);
  for (let i = 0; i < samples; i++) {
    const cen = { front: jitter(centering.front), back: jitter(centering.back) };
    const keep = new Set();
    const roll = (list) => (list || []).forEach((d) => rand() < (d.confidence ?? 1) && keep.add(d));
    CORNER_IDS.forEach((k) => roll(findings.corners?.[k]));
    EDGE_IDS.forEach((k) => roll(findings.edges?.[k]));
    roll(findings.surface?.front);
    roll(findings.surface?.back);
    const g = grade(findings, cen, (d) => keep.has(d));
    scoreCounts.set(g.score, (scoreCounts.get(g.score) || 0) + 1);
    for (const id of companies) {
      const v = companyOverall(id, g, cen);
      counts[id].set(v, (counts[id].get(v) || 0) + 1);
    }
  }
  const label = (v) => (v === 10.5 ? 'Pristine' : String(v));
  const dist = (m) =>
    [...m.entries()]
      .sort((a, b) => b[0] - a[0])
      .map(([v, n]) => ({ grade: v, label: label(v), p: Math.round((n / samples) * 1000) / 1000 }));
  const out = {};
  for (const id of companies) {
    const d = dist(counts[id]);
    const p = (pred) => Math.round(d.filter((x) => pred(x.grade)).reduce((a, x) => a + x.p, 0) * 1000) / 1000;
    out[id] = {
      dist: d,
      likely: d.reduce((a, b) => (b.p > a.p ? b : a)),
      p10: p((g) => g >= 10),
      p9: p((g) => g >= 9 && g < 10),
      p8: p((g) => g >= 8 && g < 9),
      pLow: p((g) => g < 8),
    };
  }
  return {
    version: VERSION,
    subs: sure.subs,
    score: sure.score,
    scoreDist: dist(scoreCounts),
    companies: out,
    reasons: reasons(findings, sure),
  };
}

// A place the model could not see (glare, blur, no photo) is not clean: in the simulation it
// carries a light defect with this probability, so the odds widen instead of looking perfect.
export const UNKNOWN = 0.25;
function withUnknowns(findings) {
  const list = findings?.unassessable || [];
  if (!list.length) return findings;
  const f = { ...findings, corners: { ...findings.corners }, edges: { ...findings.edges }, surface: { front: [...(findings.surface?.front || [])], back: [...(findings.surface?.back || [])] } };
  for (const { id } of list) {
    const d = { severity: 1, confidence: UNKNOWN, source: 'unknown' };
    if (CORNER_IDS.includes(id)) f.corners[id] = [...(f.corners[id] || []), { ...d, type: 'whitening' }];
    else if (EDGE_IDS.includes(id)) f.edges[id] = [...(f.edges[id] || []), { ...d, type: 'whitening' }];
    else if (id === 'SF' || id === 'SB') f.surface[id === 'SF' ? 'front' : 'back'].push({ ...d, type: 'scratch', x: 0.5, y: 0.5 });
  }
  return f;
}

/** The biggest reasons the card is not a 10, most costly first. */
export function reasons(findings, g) {
  const out = [];
  const add = (where, d) => out.push({ where, type: d.type, severity: d.severity, confidence: d.confidence ?? 1, source: d.source || 'ai', cost: (PENALTY[d.type] || PENALTY.other)[Math.max(0, Math.min(3, d.severity | 0))] });
  for (const k of CORNER_IDS) for (const d of findings.corners?.[k] || []) if ((d.confidence ?? 1) >= 0.5) add(k, d);
  for (const k of EDGE_IDS) for (const d of findings.edges?.[k] || []) if ((d.confidence ?? 1) >= 0.5) add(k, d);
  for (const side of ['front', 'back']) for (const d of findings.surface?.[side] || []) if ((d.confidence ?? 1) >= 0.5) add(side === 'front' ? 'SF' : 'SB', d);
  if (g.subs.centering != null && g.subs.centering < 10) out.push({ where: 'centering', type: 'centering', severity: null, confidence: 1, source: 'cv', cost: 10 - g.subs.centering });
  return out.sort((a, b) => b.cost - a.cost).slice(0, 8);
}

/** CV whitening (v2-grade-wear.js) of one side → findings entries (front 'F', back 'B'). */
export function wearFindings(wear, side) {
  const out = { corners: {}, edges: {} };
  if (!wear?.assessable) return out;
  const p = side === 'front' ? 'F' : 'B';
  const corner = { tl: 1, tr: 2, br: 3, bl: 4 };
  const edge = { top: 'T', right: 'R', bottom: 'B', left: 'L' };
  for (const [k, v] of Object.entries(wear.corners)) if (v.severity >= 0) out.corners[p + corner[k]] = [{ type: 'whitening', severity: v.severity, confidence: 0.8, source: 'cv', share: v.share }];
  for (const [k, v] of Object.entries(wear.edges)) if (v.severity >= 0) out.edges[p + edge[k]] = [{ type: 'whitening', severity: v.severity, confidence: 0.8, source: 'cv', share: v.share }];
  return out;
}

/**
 * Pixel whitening and model findings of the same place: the model wins for types the pixels
 * cannot see (dings, bends); for whitening the stronger of the two counts once.
 */
export function mergeFindings(...parts) {
  const out = { corners: {}, edges: {}, surface: { front: [], back: [] }, unassessable: [] };
  for (const part of parts) {
    for (const group of ['corners', 'edges'])
      for (const [k, list] of Object.entries(part?.[group] || {})) {
        const have = (out[group][k] ||= []);
        for (const d of list) {
          const same = have.find((x) => x.type === d.type);
          if (!same) have.push(d);
          else if (d.severity > same.severity || (d.severity === same.severity && (d.confidence ?? 1) > (same.confidence ?? 1))) Object.assign(same, d);
        }
      }
    for (const side of ['front', 'back']) out.surface[side].push(...(part?.surface?.[side] || []));
    out.unassessable.push(...(part?.unassessable || []));
  }
  return out;
}

/**
 * G5 · grading potential from the odds of a 10 and, when the prices are known, the expected
 * profit of the calculator (public/v2-grading-math.js). 'top' = send it, 'consider', 'no',
 * 'skip' = the condition already rules out a 9 or 10.
 */
export function potential({ p10 = 0, p9 = 0, likely = null, profit = null }) {
  if (likely != null && likely <= 8 && p10 < 0.1 && p9 < 0.2) return 'skip';
  if (profit != null && profit < 0 && p10 < 0.6) return 'no';
  if (p10 >= 0.5) return 'top';
  if (p10 >= 0.25 || p10 + p9 >= 0.7) return 'consider';
  return 'no';
}
