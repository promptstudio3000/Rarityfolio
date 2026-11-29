// AI grading G2 · quality of a grading photo and the retake requests (design/GRADING-AI.md,
// kap. 5.3 a 5.5). Pure functions over the straightened card from v2-grade-cv.js (analyse), so
// the browser and the node tests share them. Every issue says how bad it is ('retake' = take
// the photo again, 'warn' = usable, but worse), and where on the card it is (mm in the
// straightened image, margin included) so the screen can mark the place.
import { CARD_MM, MARGIN_MM } from './v2-grade-cv.js';

export const LIMITS = {
  ppm: { retake: 12, good: 20 }, // px per mm of the card in the photo
  blur: { warn: 0.15, retake: 0.3 }, // mm, 20–80 % rise of the card edge
  glare: { cell: 0.08, total: 0.03 }, // share of clipped pixels: in one cell near the edge, on the card
  light: { dark: 45, bright: 235 }, // mean luminance of the card
  keystone: 0.05, // flat shots: opposite sides differ by more → warn
  keystoneRetake: 0.13, // flat shots: severely angled → perspective centering unreliable
  residual: 1.5, // px: edge points off their line → lens distortion or a bent card
  residualRetake: 4.5, // px: broken/misaligned card outline → retake
  tilt: 0.06, // angled shots: the tilted axis must change opposite sides at least this much
};
const EDGES = ['left', 'right', 'top', 'bottom'];
const median = (arr) => {
  if (!arr.length) return NaN;
  const s = Float64Array.from(arr).sort();
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/**
 * Sharpness of the photo: how wide the card edge is, from 20 % to 80 % of the step between the
 * table and the card, in mm. Content-independent, and exactly what limits the line positions.
 */
export function edgeBlur(rect, lines) {
  const { image: img, ppm, size } = rect;
  const W = img.width,
    H = img.height,
    d = img.data;
  const at = (x, y) => {
    const i = (Math.min(H - 1, Math.max(0, y)) * W + Math.min(W - 1, Math.max(0, x))) * 4;
    return [d[i], d[i + 1], d[i + 2]];
  };
  const per = {};
  for (const edge of EDGES) {
    const l = lines.outer[edge];
    const vertical = edge === 'left' || edge === 'right';
    const span = vertical ? size.h : size.w;
    const inward = edge === 'left' || edge === 'top' ? 1 : -1;
    const reach = Math.max(4, Math.round(0.6 * ppm));
    const widths = [];
    for (let k = 0; k < 24; k++) {
      const t = span * (0.15 + (0.7 * k) / 23);
      const pos = (l.a + l.b * t) * ppm;
      const tp = Math.floor(t * ppm);
      const prof = [];
      for (let s = -reach; s <= reach; s++) {
        const p = Math.floor(pos + inward * s);
        prof.push(vertical ? at(p, tp) : at(tp, p));
      }
      const q = Math.max(2, Math.round(reach / 3));
      const out = [0, 1, 2].map((c) => median(prof.slice(0, q).map((p) => p[c])));
      const inn = [0, 1, 2].map((c) => median(prof.slice(-q).map((p) => p[c])));
      const step = Math.hypot(inn[0] - out[0], inn[1] - out[1], inn[2] - out[2]);
      if (step < 25) continue;
      // Progress from the table colour to the card colour, projected on the step direction.
      const dir = [0, 1, 2].map((c) => (inn[c] - out[c]) / step);
      const f = prof.map((p) => ((p[0] - out[0]) * dir[0] + (p[1] - out[1]) * dir[1] + (p[2] - out[2]) * dir[2]) / step);
      const cross = (level) => {
        for (let i = 1; i < f.length; i++) if (f[i - 1] < level && f[i] >= level) return i - 1 + (level - f[i - 1]) / (f[i] - f[i - 1] || 1);
        return null;
      };
      const a = cross(0.2),
        b = cross(0.8);
      if (a != null && b != null && b >= a) widths.push((b - a) / ppm);
    }
    per[edge] = widths.length >= 6 ? median(widths) : null;
  }
  const all = Object.values(per).filter((v) => v != null);
  return { mm: all.length ? median(all) : null, per };
}

/** Where the light is clipped (white highlights), per cell of a 6 × 8 grid over the card. */
export function glareMap(rect, cols = 6, rows = 8) {
  const { image: img, ppm } = rect;
  const W = img.width,
    d = img.data;
  const x0 = MARGIN_MM * ppm,
    y0 = MARGIN_MM * ppm;
  const cw = (CARD_MM.w * ppm) / cols,
    ch = (CARD_MM.h * ppm) / rows;
  const cells = [];
  let clipped = 0,
    count = 0;
  const step = Math.max(1, Math.round(ppm / 8));
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      let n = 0,
        hit = 0;
      for (let y = Math.floor(y0 + r * ch); y < Math.floor(y0 + (r + 1) * ch); y += step)
        for (let x = Math.floor(x0 + c * cw); x < Math.floor(x0 + (c + 1) * cw); x += step) {
          const i = (y * W + x) * 4;
          n++;
          if (Math.min(d[i], d[i + 1], d[i + 2]) >= 235 && Math.max(d[i], d[i + 1], d[i + 2]) >= 250) hit++;
        }
      const frac = n ? hit / n : 0;
      const border = r === 0 || c === 0 || r === rows - 1 || c === cols - 1;
      const corner = (r === 0 || r === rows - 1) && (c === 0 || c === cols - 1);
      const region = corner
        ? 'corner_' + (r === 0 ? 't' : 'b') + (c === 0 ? 'l' : 'r')
        : border
          ? 'edge_' + (r === 0 ? 'top' : r === rows - 1 ? 'bottom' : c === 0 ? 'left' : 'right')
          : 'surface';
      cells.push({ r, c, frac, region, box: { x: MARGIN_MM + (c * CARD_MM.w) / cols, y: MARGIN_MM + (r * CARD_MM.h) / rows, w: CARD_MM.w / cols, h: CARD_MM.h / rows } });
      clipped += hit;
      count += n;
    }
  const worst = cells.reduce((a, b) => (b.frac > a.frac ? b : a));
  const worstBorder = cells.filter((x) => x.region !== 'surface').reduce((a, b) => (b.frac > a.frac ? b : a));
  return { total: count ? clipped / count : 0, cells, worst, worstBorder };
}

/** Mean luminance of the card (0–255). */
export function exposure(rect) {
  const { image: img, ppm } = rect;
  const W = img.width,
    d = img.data;
  let sum = 0,
    n = 0;
  const step = Math.max(1, Math.round(ppm / 4));
  for (let y = Math.floor(MARGIN_MM * ppm); y < Math.floor((MARGIN_MM + CARD_MM.h) * ppm); y += step)
    for (let x = Math.floor(MARGIN_MM * ppm); x < Math.floor((MARGIN_MM + CARD_MM.w) * ppm); x += step) {
      const i = (y * W + x) * 4;
      sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      n++;
    }
  return n ? sum / n : 0;
}

const edgeBox = (edge) =>
  ({
    left: { x: MARGIN_MM - 0.8, y: MARGIN_MM, w: 4, h: CARD_MM.h },
    right: { x: MARGIN_MM + CARD_MM.w - 3.2, y: MARGIN_MM, w: 4, h: CARD_MM.h },
    top: { x: MARGIN_MM, y: MARGIN_MM - 0.8, w: CARD_MM.w, h: 4 },
    bottom: { x: MARGIN_MM, y: MARGIN_MM + CARD_MM.h - 3.2, w: CARD_MM.w, h: 4 },
  })[edge];

/**
 * Issues of one photo. `result` is analyse() output; step = { kind: 'flat' | 'tilt', axis: 'h' | 'v' }.
 * Returns { issues, retake } — retake is true when at least one issue asks for a new photo.
 */
export function assess(result, step = { kind: 'flat' }) {
  const issues = [];
  const q = result.quality || {};
  const add = (code, level, extra = {}) => issues.push({ code, level, ...extra });
  if (q.sourcePpm && q.sourcePpm < LIMITS.ppm.retake) add('low_ppm', 'retake', { value: q.sourcePpm });
  else if (q.sourcePpm && q.sourcePpm < LIMITS.ppm.good && step.kind === 'flat') add('low_ppm', 'warn', { value: q.sourcePpm });
  if (q.touches) add('touches', 'warn');
  const light = exposure(result.rect);
  if (light < LIMITS.light.dark) add('dark', 'warn', { value: Math.round(light) });
  if (light > LIMITS.light.bright) add('bright', 'warn', { value: Math.round(light) });
  const glare = glareMap(result.rect);
  if (step.kind === 'flat') {
    if (glare.worstBorder.frac > LIMITS.glare.cell) add('glare', 'retake', { value: Math.round(glare.worstBorder.frac * 100), region: glare.worstBorder.region, box: glare.worstBorder.box });
    else if (glare.total > LIMITS.glare.total) add('glare', 'warn', { value: Math.round(glare.total * 100), region: glare.worst.region, box: glare.worst.box });
    if (q.keystone > LIMITS.keystoneRetake) add('askew', 'retake', { value: q.keystone });
    else if (q.keystone > LIMITS.keystone) add('askew', 'warn', { value: q.keystone });
    if (q.residual > LIMITS.residualRetake) add('bent', 'retake', { value: q.residual });
    else if (q.residual > LIMITS.residual) add('bent', 'warn', { value: q.residual });
    if (result.lines) {
      const blur = edgeBlur(result.rect, result.lines);
      if (blur.mm != null && blur.mm > LIMITS.blur.retake) add('blur', 'retake', { value: blur.mm });
      else if (blur.mm != null && blur.mm > LIMITS.blur.warn) add('blur', 'warn', { value: blur.mm });
      for (const edge of EDGES) {
        if (result.lines.outer[edge].found === false) add('cut_uncertain', 'warn', { edge, box: edgeBox(edge) });
        if (result.lines.inner[edge].found === false) add('frame_uncertain', 'warn', { edge, box: edgeBox(edge) });
      }
    }
  } else {
    // Angled shot: the card must really be tilted, over the asked axis.
    const want = step.axis === 'v' ? q.keystoneLR : q.keystoneTB;
    const other = step.axis === 'v' ? q.keystoneTB : q.keystoneLR;
    if (!(want >= LIMITS.tilt)) add('tilt_more', 'retake', { value: want ?? 0 });
    else if (other > want) add('tilt_axis', 'warn', { value: other });
    // A mirror reflection over a large part of the card hides the surface instead of lighting it.
    if (glare.total > 0.15) add('glare', 'retake', { value: Math.round(glare.total * 100), region: glare.worst.region, box: glare.worst.box });
  }
  return { issues, retake: issues.some((i) => i.level === 'retake'), light: Math.round(light), glare: Math.round(glare.total * 1000) / 1000 };
}
