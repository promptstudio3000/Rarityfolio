// AI grading G4 · the official card image as a template (design/GRADING-AI.md, kap. 6.3 B).
// The scanner already knows the exact card, so its catalogue image shows the same printed
// design. The design of the photo is shifted against the cut by exactly the centering error;
// aligning the template's design to the photo's (normalised correlation of gradient images
// over the inside of the card, borders excluded) gives that shift from the whole artwork, not
// from a single colour step at the frame. The template's own frame lines, moved by the found
// shift, are a second, independent measurement (method B) of the frame in the photo.
import { CARD_MM, MARGIN_MM, cardDimensions, findBorders } from './v2-grade-cv.js';

export const TEMPLATE = { coarse: 3, fine: 8, range: 3.2, scales: [0.985, 0.99, 0.995, 1, 1.005, 1.01, 1.015], minScore: 0.35, agree: 0.15, inset: 7 };
const EDGES = ['left', 'right', 'top', 'bottom'];

/** The template (its bounds = the card cut) as a straightened card with margin, like rectify(). */
export function templateRect(img, ppm, cardMm = CARD_MM) {
  const size = { w: cardMm.w + 2 * MARGIN_MM, h: cardMm.h + 2 * MARGIN_MM };
  const W = Math.round(size.w * ppm),
    H = Math.round(size.h * ppm);
  const out = new Uint8ClampedArray(W * H * 4);
  const sx = img.width / cardMm.w,
    sy = img.height / cardMm.h;
  const d = img.data;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4;
      out[o + 3] = 255;
      const u = (x + 0.5) / ppm - MARGIN_MM,
        v = (y + 0.5) / ppm - MARGIN_MM;
      if (u < 0 || v < 0 || u >= cardMm.w || v >= cardMm.h) continue;
      const fx = u * sx - 0.5,
        fy = v * sy - 0.5;
      const x0 = Math.max(0, Math.min(img.width - 2, Math.floor(fx))),
        y0 = Math.max(0, Math.min(img.height - 2, Math.floor(fy)));
      const ax = Math.max(0, Math.min(1, fx - x0)),
        ay = Math.max(0, Math.min(1, fy - y0));
      for (let c = 0; c < 3; c++) {
        const p = (yy, xx) => d[(yy * img.width + xx) * 4 + c];
        out[o + c] = (p(y0, x0) * (1 - ax) + p(y0, x0 + 1) * ax) * (1 - ay) + (p(y0 + 1, x0) * (1 - ax) + p(y0 + 1, x0 + 1) * ax) * ay;
      }
    }
  return { image: { width: W, height: H, data: out }, ppm, size, margin: MARGIN_MM };
}

/** Area-averaged luminance of a straightened card at `ppm` px/mm. */
function luma(rect, ppm) {
  const k = rect.ppm / ppm;
  const W = Math.round(rect.size.w * ppm),
    H = Math.round(rect.size.h * ppm);
  const out = new Float32Array(W * H);
  const { width: SW, height: SH, data: d } = rect.image;
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const x0 = Math.floor(x * k),
        y0 = Math.floor(y * k),
        x1 = Math.min(SW, Math.max(x0 + 1, Math.floor((x + 1) * k))),
        y1 = Math.min(SH, Math.max(y0 + 1, Math.floor((y + 1) * k)));
      let s = 0,
        n = 0;
      for (let yy = y0; yy < y1; yy++)
        for (let xx = x0; xx < x1; xx++) {
          const i = (yy * SW + xx) * 4;
          s += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
          n++;
        }
      out[y * W + x] = n ? s / n : 0;
    }
  return { W, H, v: out };
}
/** Gradient magnitude (Sobel) of a luminance image. */
function gradient({ W, H, v }) {
  const g = new Float32Array(W * H);
  for (let y = 1; y < H - 1; y++)
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      const gx = v[i - W + 1] + 2 * v[i + 1] + v[i + W + 1] - v[i - W - 1] - 2 * v[i - 1] - v[i + W - 1];
      const gy = v[i + W - 1] + 2 * v[i + W] + v[i + W + 1] - v[i - W - 1] - 2 * v[i - W] - v[i - W + 1];
      g[i] = Math.hypot(gx, gy);
    }
  return { W, H, v: g };
}

/**
 * Normalised correlation of the photo's gradient with the template's moved by d (mm) and scaled
 * by s around the card centre, over the inside of the card (TEMPLATE.inset mm from the cut).
 */
function correlate(P, T, ppm, dx, dy, s, bilinear, cardMm) {
  const cx = MARGIN_MM + cardMm.w / 2,
    cy = MARGIN_MM + cardMm.h / 2;
  const x0 = Math.ceil((MARGIN_MM + TEMPLATE.inset) * ppm),
    x1 = Math.floor((MARGIN_MM + cardMm.w - TEMPLATE.inset) * ppm),
    y0 = Math.ceil((MARGIN_MM + TEMPLATE.inset) * ppm),
    y1 = Math.floor((MARGIN_MM + cardMm.h - TEMPLATE.inset) * ppm);
  let sa = 0,
    sb = 0,
    saa = 0,
    sbb = 0,
    sab = 0,
    n = 0;
  const step = ppm >= 6 ? 2 : 1;
  for (let y = y0; y < y1; y += step)
    for (let x = x0; x < x1; x += step) {
      const a = P.v[y * P.W + x];
      // Template position of this photo pixel (mm → template px).
      const tx = ((cx + ((x + 0.5) / ppm - cx - dx) / s) * ppm) - 0.5,
        ty = ((cy + ((y + 0.5) / ppm - cy - dy) / s) * ppm) - 0.5;
      let b;
      if (bilinear) {
        const xi = Math.floor(tx),
          yi = Math.floor(ty);
        if (xi < 0 || yi < 0 || xi + 1 >= T.W || yi + 1 >= T.H) continue;
        const ax = tx - xi,
          ay = ty - yi;
        const i = yi * T.W + xi;
        b = (T.v[i] * (1 - ax) + T.v[i + 1] * ax) * (1 - ay) + (T.v[i + T.W] * (1 - ax) + T.v[i + T.W + 1] * ax) * ay;
      } else {
        const xi = Math.round(tx),
          yi = Math.round(ty);
        if (xi < 0 || yi < 0 || xi >= T.W || yi >= T.H) continue;
        b = T.v[yi * T.W + xi];
      }
      sa += a;
      sb += b;
      saa += a * a;
      sbb += b * b;
      sab += a * b;
      n++;
    }
  if (n < 50) return -1;
  const cov = sab - (sa * sb) / n,
    va = saa - (sa * sa) / n,
    vb = sbb - (sb * sb) / n;
  return va > 0 && vb > 0 ? cov / Math.sqrt(va * vb) : -1;
}
const parabola = (a, b, c) => {
  const den = a - 2 * b + c;
  return den ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / den)) : 0;
};

/**
 * Aligns the template to the straightened photo. Returns the shift d (mm, photo design minus
 * template design), the scale and the correlation; null when the design does not match.
 */
export function register(photoRect, tmplRect) {
  const cardMm = cardDimensions(photoRect.size);
  const Pc = gradient(luma(photoRect, TEMPLATE.coarse)),
    Tc = gradient(luma(tmplRect, TEMPLATE.coarse));
  let best = { score: -2 };
  const step = 1 / TEMPLATE.coarse;
  for (const s of TEMPLATE.scales)
    for (let dy = -TEMPLATE.range; dy <= TEMPLATE.range + 1e-9; dy += step)
      for (let dx = -TEMPLATE.range; dx <= TEMPLATE.range + 1e-9; dx += step) {
        const v = correlate(Pc, Tc, TEMPLATE.coarse, dx, dy, s, false, cardMm);
        if (v > best.score) best = { score: v, dx, dy, s };
      }
  if (best.score < TEMPLATE.minScore * 0.8) return null;
  // Fine: around the coarse peak, bilinear template, then a parabola per axis.
  const P = gradient(luma(photoRect, TEMPLATE.fine)),
    T = gradient(luma(tmplRect, TEMPLATE.fine));
  const fs = 1 / TEMPLATE.fine;
  let fine = { score: -2 };
  for (const s of [best.s - 0.0025, best.s, best.s + 0.0025])
    for (let dy = best.dy - 0.375; dy <= best.dy + 0.375 + 1e-9; dy += fs / 1)
      for (let dx = best.dx - 0.375; dx <= best.dx + 0.375 + 1e-9; dx += fs / 1) {
        const v = correlate(P, T, TEMPLATE.fine, dx, dy, s, true, cardMm);
        if (v > fine.score) fine = { score: v, dx, dy, s };
      }
  const at = (dx, dy) => correlate(P, T, TEMPLATE.fine, dx, dy, fine.s, true, cardMm);
  const subx = parabola(at(fine.dx - fs, fine.dy), fine.score, at(fine.dx + fs, fine.dy));
  const suby = parabola(at(fine.dx, fine.dy - fs), fine.score, at(fine.dx, fine.dy + fs));
  return { dx: fine.dx + subx * fs, dy: fine.dy + suby * fs, s: fine.s, score: fine.score };
}

/** Template frame lines (template mm) moved into the photo by the registration. */
export function mapLines(inner, reg, cardMm = CARD_MM) {
  const cx = MARGIN_MM + cardMm.w / 2,
    cy = MARGIN_MM + cardMm.h / 2;
  const out = {};
  for (const edge of EDGES) {
    const l = inner[edge];
    const vertical = edge === 'left' || edge === 'right';
    // x = a + b·y (vertical) or y = a + b·x: move the point at the card centre, keep the slope.
    const mid = vertical ? cy : cx;
    const pos = l.a + l.b * mid;
    const moved = (vertical ? cx : cy) + reg.s * (pos - (vertical ? cx : cy)) + (vertical ? reg.dx : reg.dy);
    const midMoved = mid + (vertical ? reg.dy : reg.dx);
    out[edge] = { a: moved - l.b * midMoved, b: l.b, sigma: Math.max(l.sigma || 0, 0.03), source: 'template' };
  }
  return out;
}

/**
 * Method B for one side: register, find the template's frame, compare with method A (`lines`).
 * Returns { ok, reg, frame (photo mm), compare: { edge: { a, b, diff } } } or { ok: false, reason }.
 */
export function templateCheck(photoRect, lines, templateImg) {
  const cardMm = cardDimensions(photoRect.size);
  const ppm = Math.max(6, Math.min(16, templateImg.height / cardMm.h));
  const tmpl = templateRect(templateImg, ppm, cardMm);
  const reg = register(photoRect, tmpl);
  if (!reg || reg.score < TEMPLATE.minScore) return { ok: false, reason: 'no_match', score: reg?.score ?? null };
  const tLines = findBorders(tmpl);
  const frame = mapLines(tLines.inner, reg, cardMm);
  const compare = {};
  for (const edge of EDGES) {
    const vertical = edge === 'left' || edge === 'right';
    const mid = MARGIN_MM + (vertical ? cardMm.h : cardMm.w) / 2;
    const A = lines.inner[edge],
      B = frame[edge];
    const a = A.a + A.b * mid,
      b = B.a + B.b * mid;
    compare[edge] = { a, b, diff: b - a, found: tLines.inner[edge].found !== false };
  }
  return { ok: true, cardMm, reg, frame, compare };
}

/**
 * Merges method B into the editor lines: where A was not found, B takes its place; where both
 * exist and differ by more than TEMPLATE.agree mm, the A line is marked uncertain and B is kept
 * as the alternative to offer; where they agree, A is confirmed. Returns { lines, alt, agree }.
 */
export function mergeTemplate(lines, check) {
  const cardMm = check?.cardMm || CARD_MM;
  if (!check?.ok) return { lines, alt: null, agree: null };
  const inner = { ...lines.inner };
  const alt = {};
  const agree = {};
  for (const edge of EDGES) {
    const c = check.compare[edge];
    if (!c.found) continue;
    // Compare with the lines as they are now (the user may have moved them since the check).
    const vertical = edge === 'left' || edge === 'right';
    const mid = MARGIN_MM + (vertical ? cardMm.h : cardMm.w) / 2;
    const diff = check.frame[edge].a + check.frame[edge].b * mid - (inner[edge].a + inner[edge].b * mid);
    if (inner[edge].found === false) {
      inner[edge] = { ...check.frame[edge] };
      agree[edge] = 'template';
    } else if (Math.abs(diff) > TEMPLATE.agree) {
      inner[edge] = { ...inner[edge], found: false };
      alt[edge] = check.frame[edge];
      agree[edge] = 'differs';
    } else agree[edge] = 'agrees';
  }
  return { lines: { ...lines, inner }, alt: Object.keys(alt).length ? alt : null, agree };
}
