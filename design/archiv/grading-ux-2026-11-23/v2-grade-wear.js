// AI grading G3 · wear measured from pixels (design/GRADING-AI.md, kap. 6.4): whitening along
// the edges and on the corners, where the coloured border of the card shows white paper or
// lighter, washed-out ink. Pure functions over the straightened card from v2-grade-cv.js. The
// blue card back shows it best; a coloured front border (yellow, blue, red) works too; a grey
// or silver border (Scarlet & Violet) hides it, so such a side says "not assessable".
import { CARD_MM, MARGIN_MM } from './v2-grade-cv.js';

const EDGES = ['left', 'right', 'top', 'bottom'];
const CORNERS = ['tl', 'tr', 'br', 'bl'];
// Share of whitened pixels in the band along the cut → severity 0–3 (0 = only under a loupe).
export const WEAR = { band: 0.7, corner: 4, levels: [0.015, 0.05, 0.14, 0.32], minSat: 0.18 };

const median = (arr) => {
  if (!arr.length) return NaN;
  const s = Float64Array.from(arr).sort();
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
function hsl(r, g, b) {
  const mx = Math.max(r, g, b) / 255,
    mn = Math.min(r, g, b) / 255;
  const l = (mx + mn) / 2;
  const s = mx === mn ? 0 : l > 0.5 ? (mx - mn) / (2 - mx - mn) : (mx - mn) / (mx + mn);
  return [s, l];
}
export const severityOf = (share) => {
  let s = -1;
  WEAR.levels.forEach((lim, i) => {
    if (share >= lim) s = i;
  });
  return s; // -1 = clean
};

/**
 * Whitening along the cut of one straightened side. lines = the editor lines (mm). Returns per
 * edge (middle part, corners excluded) and per corner the whitened share and severity, or
 * { assessable: false } when the border has too little colour to show white paper.
 */
export function whitening(rect, lines) {
  const { image: img, ppm, size } = rect;
  const W = img.width,
    H = img.height,
    d = img.data;
  const at = (xmm, ymm) => {
    const x = Math.floor(xmm * ppm),
      y = Math.floor(ymm * ppm);
    if (x < 0 || y < 0 || x >= W || y >= H) return null;
    const i = (y * W + x) * 4;
    return [d[i], d[i + 1], d[i + 2]];
  };
  const cut = (edge, t) => lines.outer[edge].a + lines.outer[edge].b * t;
  // Border colour: the band 0.9–1.6 mm inside the cut, away from any wear.
  const ref = [];
  for (const edge of EDGES) {
    const vertical = edge === 'left' || edge === 'right';
    const span = vertical ? size.h : size.w;
    const inward = edge === 'left' || edge === 'top' ? 1 : -1;
    for (let k = 0; k < 40; k++) {
      const t = span * (0.15 + (0.7 * k) / 39);
      for (const dep of [0.9, 1.2, 1.5]) {
        const p = cut(edge, t) + inward * dep;
        const c = vertical ? at(p, t) : at(t, p);
        if (c) ref.push(c);
      }
    }
  }
  const border = [0, 1, 2].map((k) => median(ref.map((c) => c[k])));
  const [bs, bl] = hsl(...border);
  if (bs < WEAR.minSat) return { assessable: false, reason: 'grey_border', border };
  // A pixel is whitened when it is clearly lighter and much less saturated than the border.
  const white = (c) => {
    const [s, l] = hsl(...c);
    return l > bl + 0.12 && s < bs * 0.55;
  };
  const step = 1 / ppm;
  const edges = {};
  for (const edge of EDGES) {
    const vertical = edge === 'left' || edge === 'right';
    const span = vertical ? size.h : size.w;
    const inward = edge === 'left' || edge === 'top' ? 1 : -1;
    const start = MARGIN_MM + WEAR.corner,
      end = MARGIN_MM + (vertical ? CARD_MM.h : CARD_MM.w) - WEAR.corner;
    let n = 0,
      hit = 0,
      runs = 0,
      inRun = false;
    for (let t = start; t <= end; t += step) {
      let col = false;
      for (let dep = 0.08; dep <= WEAR.band; dep += step) {
        const p = cut(edge, t) + inward * dep;
        const c = vertical ? at(p, t) : at(t, p);
        if (!c) continue;
        n++;
        if (white(c)) {
          hit++;
          col = true;
        }
      }
      if (col && !inRun) runs++;
      inRun = col;
    }
    const share = n ? hit / n : 0;
    edges[edge] = { share: Math.round(share * 1000) / 1000, severity: severityOf(share), spots: runs };
  }
  // Corners: pixels within WEAR.band of either cut line inside a 4 × 4 mm square at the corner.
  const corners = {};
  const box = {
    tl: ['left', 'top'],
    tr: ['right', 'top'],
    br: ['right', 'bottom'],
    bl: ['left', 'bottom'],
  };
  for (const k of CORNERS) {
    const [ve, he] = box[k];
    const x0 = ve === 'left' ? cut('left', MARGIN_MM + 2) : cut('right', MARGIN_MM + 2) - WEAR.corner;
    const y0 = he === 'top' ? cut('top', MARGIN_MM + 2) : cut('bottom', MARGIN_MM + 2) - WEAR.corner;
    let n = 0,
      hit = 0;
    for (let y = y0; y < y0 + WEAR.corner; y += step)
      for (let x = x0; x < x0 + WEAR.corner; x += step) {
        const dx = ve === 'left' ? x - cut('left', y) : cut('right', y) - x;
        const dy = he === 'top' ? y - cut('top', x) : cut('bottom', x) - y;
        if (dx < 0 || dy < 0) continue; // outside the cut
        // Inside the rounded corner (radius 3 mm) and within the band of the outline.
        const r = 3;
        const cx = Math.max(0, r - dx),
          cy = Math.max(0, r - dy);
        const outside = Math.hypot(cx, cy) > r;
        if (outside) continue;
        const distOutline = cx > 0 && cy > 0 ? r - Math.hypot(cx, cy) : Math.min(dx, dy);
        if (distOutline > WEAR.band) continue;
        const c = at(x, y);
        if (!c) continue;
        n++;
        if (white(c)) hit++;
      }
    const share = n ? hit / n : 0;
    corners[k] = { share: Math.round(share * 1000) / 1000, severity: severityOf(share) };
  }
  return { assessable: true, border, edges, corners };
}
