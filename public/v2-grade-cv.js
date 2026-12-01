// AI grading G1 · computer vision of the centering tool (design/GRADING-AI.md, kap. 6.2–6.3).
// Pure functions over ImageData-like objects { width, height, data: RGBA bytes }, no DOM, so the
// browser and the node tests run the same code.
//
// 1. coarseQuad: find the card in a small copy of the photo (colour far from the table,
//    largest shape near the centre, its four extreme corners).
// 2. refineQuad: on the full photo, fit a straight line to each edge with sub-pixel edge points
//    from the middle of the edge (rounded corners do not count); corners = line intersections.
// 3. rectify: homography onto a 63 × 88 mm card with a small margin, at up to 32 px/mm.
// 4. findBorders: on the rectified card, the cut (outer line) and the printed frame (inner line)
//    of each edge from scanlines across the border, each fitted robustly as a line.
// Coordinates are continuous: pixel (i, j) covers [i, i+1) × [j, j+1), its centre is (i+.5, j+.5).

export const CARD_MM = { w: 63, h: 88 };
export const MARGIN_MM = 4.0;
export const PPM = { max: 32, min: 10, good: 20 };
// Automatic outlines above these limits go to the user as corners to check: edge points off
// their fitted line (px), side proportions off 63 : 88 (fraction).
export const UNSURE = { residual: 2.5, ratio: 0.12 };
// Angled shots are stored straightened at most at this resolution (px/mm).
export const TILT_PPM = 20;
// Border band checks (borderBands): busy band along an edge, colour far from the other edges.
export const BAND = { spread: 45, diff: 45 };

/* ---------- Small helpers ---------- */

const median = (arr) => {
  if (!arr.length) return NaN;
  const s = Float64Array.from(arr).sort();
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const mad = (arr, m = median(arr)) => median(arr.map((v) => Math.abs(v - m)));
const dist3 = (r, g, b, c) => Math.hypot(r - c[0], g - c[1], b - c[2]);

/** Bilinear colour at continuous (x, y); null outside the image. */
function sample(img, x, y, out) {
  const fx = x - 0.5,
    fy = y - 0.5;
  const x0 = Math.floor(fx),
    y0 = Math.floor(fy);
  if (x0 < 0 || y0 < 0 || x0 + 1 >= img.width || y0 + 1 >= img.height) return null;
  const ax = fx - x0,
    ay = fy - y0;
  const w = img.width,
    d = img.data;
  const i00 = (y0 * w + x0) * 4,
    i10 = i00 + 4,
    i01 = i00 + w * 4,
    i11 = i01 + 4;
  for (let k = 0; k < 3; k++) {
    const top = d[i00 + k] + (d[i10 + k] - d[i00 + k]) * ax;
    const bot = d[i01 + k] + (d[i11 + k] - d[i01 + k]) * ax;
    out[k] = top + (bot - top) * ay;
  }
  return out;
}

/** Area-averaged copy whose longer side is at most maxSide; sx, sy map back to the original. */
export function downscale(img, maxSide = 640) {
  const k = Math.max(img.width, img.height) / maxSide;
  if (k <= 1) return { image: img, sx: 1, sy: 1 };
  const w = Math.max(1, Math.round(img.width / k)),
    h = Math.max(1, Math.round(img.height / k));
  const sx = img.width / w,
    sy = img.height / h;
  const out = new Uint8ClampedArray(w * h * 4);
  const step = Math.max(1, Math.floor(Math.min(sx, sy) / 3));
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y * sy),
      y1 = Math.min(img.height, Math.floor((y + 1) * sy));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x * sx),
        x1 = Math.min(img.width, Math.floor((x + 1) * sx));
      let r = 0,
        g = 0,
        b = 0,
        n = 0;
      for (let yy = y0; yy < y1; yy += step)
        for (let xx = x0; xx < x1; xx += step) {
          const i = (yy * img.width + xx) * 4;
          r += img.data[i];
          g += img.data[i + 1];
          b += img.data[i + 2];
          n++;
        }
      const o = (y * w + x) * 4;
      out[o] = r / n;
      out[o + 1] = g / n;
      out[o + 2] = b / n;
      out[o + 3] = 255;
    }
  }
  return { image: { width: w, height: h, data: out }, sx, sy };
}

/** Otsu threshold of values in [0, max]. */
function otsu(values, max) {
  const bins = 256,
    hist = new Float64Array(bins);
  for (const v of values) hist[Math.min(bins - 1, Math.floor((v / max) * bins))]++;
  const total = values.length;
  let sum = 0;
  for (let i = 0; i < bins; i++) sum += i * hist[i];
  let wB = 0,
    sumB = 0,
    best = 0,
    thr = 0;
  for (let i = 0; i < bins; i++) {
    wB += hist[i];
    if (!wB) continue;
    const wF = total - wB;
    if (!wF) break;
    sumB += i * hist[i];
    const mB = sumB / wB,
      mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) (best = between), (thr = i);
  }
  return ((thr + 0.5) / bins) * max;
}

function morph(src, w, h, grow) {
  const out = new Uint8Array(src.length);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let v = grow ? 0 : 1;
      for (let dy = -1; dy <= 1 && v === (grow ? 0 : 1); dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx,
            yy = y + dy;
          const s = xx < 0 || yy < 0 || xx >= w || yy >= h ? 0 : src[yy * w + xx];
          if (grow && s) {
            v = 1;
            break;
          }
          if (!grow && !s) {
            v = 0;
            break;
          }
        }
      out[y * w + x] = v;
    }
  return out;
}

/** Convex hull, monotone chain. */
function hull(points) {
  const p = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [],
    upper = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), q) <= 0) lower.pop();
    lower.push(q);
  }
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), q) <= 0) upper.pop();
    upper.push(q);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/** Four points → TL, TR, BR, BL (clockwise on screen), the short side on top (portrait card). */
export function orderCorners(pts) {
  const cx = pts.reduce((a, p) => a + p[0], 0) / 4,
    cy = pts.reduce((a, p) => a + p[1], 0) / 4;
  let c = pts.slice().sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
  // Start at the corner nearest the top-left of the screen.
  const start = c.reduce((bi, p, i) => (p[0] + p[1] < c[bi][0] + c[bi][1] ? i : bi), 0);
  c = [...c.slice(start), ...c.slice(0, start)];
  const len = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (len(c[0], c[1]) + len(c[2], c[3]) > len(c[1], c[2]) + len(c[3], c[0])) c = [c[1], c[2], c[3], c[0]];
  return c;
}

/* ---------- 1. Coarse card outline ---------- */

/**
 * The card in a small image (longer side ~640 px). The table colour is the median of the image
 * border; card pixels are far from it (Otsu threshold). Returns corners in this image's
 * coordinates, or null when no card-sized shape is found.
 */
export function coarseQuad(img) {
  const { width: w, height: h, data } = img;
  const n = w * h;
  const ring = [];
  for (let x = 0; x < w; x++) ring.push(x, (h - 1) * w + x, w + x, (h - 2) * w + x);
  for (let y = 0; y < h; y++) ring.push(y * w, y * w + w - 1, y * w + 1, y * w + w - 2);
  const bg = [0, 1, 2].map((k) => median(ring.map((i) => data[i * 4 + k])));
  const d = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) d[i] = dist3(data[j], data[j + 1], data[j + 2], bg);
  // Card = clearly away from the table: above the table's own noise, at most the Otsu split (a
  // dark card border on a dark mat must not fall to the table side of a bright/dark split).
  const ringD = ring.map((i) => d[i]);
  const noise = median(ringD) + 5 * 1.4826 * mad(ringD);
  const thr = Math.max(24, Math.min(otsu(d, 442), Math.max(noise, 24)));
  let mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) mask[i] = d[i] > thr ? 1 : 0;
  // Close small gaps along the outline, then remove specks.
  mask = morph(morph(mask, w, h, true), w, h, false);
  mask = morph(morph(mask, w, h, false), w, h, true);
  // Connected shapes; the best one is large and near the centre.
  const label = new Int32Array(n).fill(-1);
  const stack = new Int32Array(n);
  let best = null;
  for (let s = 0, id = 0; s < n; s++) {
    if (!mask[s] || label[s] >= 0) continue;
    let sp = 0,
      area = 0,
      sx = 0,
      sy = 0,
      touches = false;
    stack[sp++] = s;
    label[s] = id;
    while (sp) {
      const i = stack[--sp];
      const x = i % w,
        y = (i / w) | 0;
      area++;
      sx += x;
      sy += y;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) touches = true;
      if (x > 0 && mask[i - 1] && label[i - 1] < 0) (label[i - 1] = id), (stack[sp++] = i - 1);
      if (x < w - 1 && mask[i + 1] && label[i + 1] < 0) (label[i + 1] = id), (stack[sp++] = i + 1);
      if (y > 0 && mask[i - w] && label[i - w] < 0) (label[i - w] = id), (stack[sp++] = i - w);
      if (y < h - 1 && mask[i + w] && label[i + w] < 0) (label[i + w] = id), (stack[sp++] = i + w);
    }
    const off = Math.hypot(sx / area / w - 0.5, sy / area / h - 0.5);
    const score = area * (1 - off);
    if (area > n * 0.04 && (!best || score > best.score)) best = { id, area, score, touches };
    id++;
  }
  if (!best) return null;
  const border = [];
  for (let i = 0; i < n; i++) {
    if (label[i] !== best.id) continue;
    const x = i % w,
      y = (i / w) | 0;
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1 || label[i - 1] !== best.id || label[i + 1] !== best.id || label[i - w] !== best.id || label[i + w] !== best.id)
      border.push([x + 0.5, y + 0.5]);
  }
  const hp = hull(border);
  if (hp.length < 4) return null;
  // Orientation of the smallest enclosing rectangle (one side on a hull edge).
  let bestRect = null;
  for (let i = 0; i < hp.length; i++) {
    const a = hp[i],
      b = hp[(i + 1) % hp.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!len) continue;
    const ux = (b[0] - a[0]) / len,
      uy = (b[1] - a[1]) / len;
    let u0 = Infinity,
      u1 = -Infinity,
      v0 = Infinity,
      v1 = -Infinity;
    for (const p of hp) {
      const u = p[0] * ux + p[1] * uy,
        v = -p[0] * uy + p[1] * ux;
      u0 = Math.min(u0, u);
      u1 = Math.max(u1, u);
      v0 = Math.min(v0, v);
      v1 = Math.max(v1, v);
    }
    const area = (u1 - u0) * (v1 - v0);
    if (!bestRect || area < bestRect.area) bestRect = { area, ux, uy, w: u1 - u0, h: v1 - v0 };
  }
  const { ux, uy } = bestRect;
  // The four hull points furthest in the diagonal directions of that rectangle are the corners,
  // also under perspective (a trapezoid keeps its corners there).
  const pick = (su, sv) => hp.reduce((bp, p) => (su * (p[0] * ux + p[1] * uy) + sv * (-p[0] * uy + p[1] * ux) > su * (bp[0] * ux + bp[1] * uy) + sv * (-bp[0] * uy + bp[1] * ux) ? p : bp));
  const corners = orderCorners([pick(-1, -1), pick(1, -1), pick(1, 1), pick(-1, 1)]);
  const ratio = Math.min(bestRect.w, bestRect.h) / Math.max(bestRect.w, bestRect.h);
  return { corners, touches: best.touches, fill: best.area / n, ratio };
}

/* ---------- 1b. Outline from straight lines (G2) ---------- */
// For photos where the table is not one colour (a hand, a desk, a sleeve): thin colour edges,
// straight lines from a Hough transform voted only along each pixel's own gradient direction,
// and every quadrilateral made of two near-parallel pairs scored by how much of its outline
// really is an edge, how close its sides are to 63 : 88 and how large it is.

/** Colour gradient of the strongest channel, its direction, and thin edges (non-maximum suppression). */
export function edgeMap(img) {
  const { width: w, height: h, data } = img;
  const n = w * h;
  const mag = new Float32Array(n),
    ang = new Float32Array(n);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      let best = 0,
        bx = 0,
        by = 0;
      for (let k = 0; k < 3; k++) {
        const p = (j) => data[j * 4 + k];
        const gx = p(i - w + 1) + 2 * p(i + 1) + p(i + w + 1) - p(i - w - 1) - 2 * p(i - 1) - p(i + w - 1);
        const gy = p(i + w - 1) + 2 * p(i + w) + p(i + w + 1) - p(i - w - 1) - 2 * p(i - w) - p(i - w + 1);
        const m2 = gx * gx + gy * gy;
        if (m2 > best) (best = m2), (bx = gx), (by = gy);
      }
      mag[i] = Math.sqrt(best) / 4;
      ang[i] = Math.atan2(by, bx);
    }
  const edge = new Uint8Array(n);
  const kept = [];
  for (let y = 2; y < h - 2; y++)
    for (let x = 2; x < w - 2; x++) {
      const i = y * w + x;
      const m = mag[i];
      if (m < 8) continue;
      // Neighbours along the gradient (4 directions).
      const a = ((ang[i] * 180) / Math.PI + 180) % 180;
      const off = a < 22.5 || a >= 157.5 ? 1 : a < 67.5 ? w + 1 : a < 112.5 ? w : w - 1;
      if (m >= mag[i - off] && m >= mag[i + off]) {
        edge[i] = 1;
        kept.push(m);
      }
    }
  // Keep the stronger part of the thin edges.
  const thr = Math.max(10, kept.length ? Float32Array.from(kept).sort()[Math.floor(kept.length * 0.55)] : 10);
  for (let i = 0; i < n; i++) if (edge[i] && mag[i] < thr) edge[i] = 0;
  return { w, h, mag, ang, edge };
}

/** Straight lines x·cos t + y·sin t = rho, strongest first. */
function houghLines(E, max = 30) {
  const { w, h, edge, ang } = E;
  const diag = Math.ceil(Math.hypot(w, h));
  const nR = 2 * diag + 1;
  const acc = new Uint16Array(180 * nR);
  const cs = Float64Array.from({ length: 180 }, (_, t) => Math.cos((t * Math.PI) / 180));
  const sn = Float64Array.from({ length: 180 }, (_, t) => Math.sin((t * Math.PI) / 180));
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!edge[i]) continue;
      const t0 = Math.round(((ang[i] * 180) / Math.PI + 360) % 180);
      for (let d = -3; d <= 3; d++) {
        const t = (t0 + d + 180) % 180;
        const r = Math.round((x + 0.5) * cs[t] + (y + 0.5) * sn[t]) + diag;
        acc[t * nR + r]++;
      }
    }
  const minVotes = Math.max(20, Math.round(0.12 * Math.min(w, h)));
  const peaks = [];
  for (let t = 0; t < 180; t++)
    for (let r = 0; r < nR; r++) {
      const v = acc[t * nR + r];
      if (v < minVotes) continue;
      let top = true;
      for (let dt = -3; dt <= 3 && top; dt++)
        for (let dr = -5; dr <= 5; dr++) {
          if (!dt && !dr) continue;
          let tt = t + dt,
            rr = r + dr;
          // Wrapping t also mirrors rho.
          if (tt < 0) (tt += 180), (rr = 2 * diag - rr);
          if (tt >= 180) (tt -= 180), (rr = 2 * diag - rr);
          if (rr < 0 || rr >= nR) continue;
          const u = acc[tt * nR + rr];
          if (u > v || (u === v && (dt < 0 || (dt === 0 && dr < 0)))) {
            top = false;
            break;
          }
        }
      if (top) peaks.push({ t: (t * Math.PI) / 180, rho: r - diag, votes: v });
    }
  return peaks.sort((a, b) => b.votes - a.votes).slice(0, max);
}
const meet = (a, b) => {
  const det = Math.cos(a.t) * Math.sin(b.t) - Math.sin(a.t) * Math.cos(b.t);
  if (Math.abs(det) < 1e-6) return null;
  return [(a.rho * Math.sin(b.t) - b.rho * Math.sin(a.t)) / det, (b.rho * Math.cos(a.t) - a.rho * Math.cos(b.t)) / det];
};

/** How well a quadrilateral fits the edges (0–1) and the parts of that score. */
export function quadScore(E, c, { aspect = true, cardMm = CARD_MM } = {}) {
  const { w, h, edge, ang } = E;
  const len = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  const L = [0, 1, 2, 3].map((k) => len(c[k], c[(k + 1) % 4]));
  if (L.some((l) => l < 12)) return { score: 0 };
  // Perspective of a hand-held photo keeps opposite sides within ~35 % of each other.
  if (Math.min(L[0], L[2]) / Math.max(L[0], L[2]) < 0.65 || Math.min(L[1], L[3]) / Math.max(L[1], L[3]) < 0.65) return { score: 0 };
  const support = [];
  for (let k = 0; k < 4; k++) {
    const a = c[k],
      b = c[(k + 1) % 4];
    const ux = (b[0] - a[0]) / L[k],
      uy = (b[1] - a[1]) / L[k];
    const nx = uy,
      ny = -ux;
    const nAng = Math.atan2(ny, nx);
    let hits = 0;
    const N = 40;
    for (let s = 0; s < N; s++) {
      const t = 0.08 + (0.84 * s) / (N - 1);
      const px = a[0] + ux * t * L[k],
        py = a[1] + uy * t * L[k];
      for (let d = -2; d <= 2; d++) {
        const x = Math.floor(px + nx * d),
          y = Math.floor(py + ny * d);
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const i = y * w + x;
        if (edge[i] && Math.abs(Math.cos(ang[i] - nAng)) > 0.85) {
          hits++;
          break;
        }
      }
    }
    support.push(hits / N);
  }
  const short = (L[0] + L[2]) / 2,
    long = (L[1] + L[3]) / 2;
  const ratio = Math.min(short, long) / Math.max(short, long);
  const dev = Math.abs(ratio / (cardMm.w / cardMm.h) - 1);
  const area = Math.abs(c.reduce((s, p, k) => s + p[0] * c[(k + 1) % 4][1] - c[(k + 1) % 4][0] * p[1], 0)) / 2 / (w * h);
  if (area < 0.04) return { score: 0 };
  const minS = Math.min(...support),
    meanS = support.reduce((s, v) => s + v, 0) / 4;
  const score = meanS * Math.sqrt(minS) * (aspect ? Math.exp(-((dev / 0.09) ** 2)) : 1) * area ** 0.35;
  return { score, support, minS, meanS, ratio, area };
}

/**
 * The card outline from straight lines in a small image, or null. When the best quadrilateral
 * sits inside a slightly larger one that also fits (the printed frame inside the card cut), the
 * larger one is the card.
 */
export function lineQuad(img, E = edgeMap(img), { aspect = true, cardMm = CARD_MM } = {}) {
  const lines = houghLines(E);
  const { w, h } = E;
  const cx = w / 2,
    cy = h / 2;
  const angDiff = (a, b) => {
    const d = Math.abs(a - b) % Math.PI;
    return Math.min(d, Math.PI - d);
  };
  const pairs = [];
  for (let i = 0; i < lines.length; i++)
    for (let j = i + 1; j < lines.length; j++) {
      const a = lines[i],
        b = lines[j];
      if (angDiff(a.t, b.t) > (14 * Math.PI) / 180) continue;
      // Distance between them, measured through the image centre.
      const da = cx * Math.cos(a.t) + cy * Math.sin(a.t) - a.rho,
        db = cx * Math.cos(b.t) + cy * Math.sin(b.t) - b.rho;
      const sameSide = Math.abs(a.t - b.t) < Math.PI / 2;
      const gap = Math.abs(sameSide ? da - db : da + db);
      if (gap < 0.12 * Math.min(w, h)) continue;
      pairs.push([a, b]);
    }
  const candidates = [];
  for (let p = 0; p < pairs.length; p++)
    for (let q = p + 1; q < pairs.length; q++) {
      const [a1, a2] = pairs[p],
        [b1, b2] = pairs[q];
      const cross = angDiff(a1.t, b1.t);
      if (cross < Math.PI / 3) continue;
      const pts = [meet(a1, b1), meet(a1, b2), meet(a2, b2), meet(a2, b1)];
      if (pts.some((pt) => !pt || pt[0] < -0.03 * w || pt[1] < -0.03 * h || pt[0] > 1.03 * w || pt[1] > 1.03 * h)) continue;
      const c = orderCorners(pts);
      // Convex, clockwise.
      let convex = true;
      for (let k = 0; k < 4 && convex; k++) {
        const o = c[k],
          a = c[(k + 1) % 4],
          b = c[(k + 2) % 4];
        if ((a[0] - o[0]) * (b[1] - a[1]) - (a[1] - o[1]) * (b[0] - a[0]) <= 0) convex = false;
      }
      if (!convex) continue;
      const s = quadScore(E, c, { aspect, cardMm });
      if (s.score > 0) candidates.push({ corners: c, ...s });
    }
  if (!candidates.length) return null;
  candidates.sort((x, y) => y.score - x.score);
  let best = candidates[0];
  const inside = (pt, c) => {
    for (let k = 0; k < 4; k++) {
      const o = c[k],
        a = c[(k + 1) % 4];
      if ((a[0] - o[0]) * (pt[1] - o[1]) - (a[1] - o[1]) * (pt[0] - o[0]) < 0) return false;
    }
    return true;
  };
  const outer = candidates.find(
    (x) => x !== best && x.area > best.area && best.area / x.area > 0.76 && best.area / x.area < 0.94 && x.minS >= 0.4 && x.score > 0.35 * best.score && best.corners.every((pt) => inside(pt, x.corners)),
  );
  if (outer) best = outer;
  return { corners: best.corners, score: best.score, support: best.support, ratio: best.ratio, fill: best.area, touches: false };
}

/* ---------- 1c. Adaptive gradient-silhouette & multi-angle projection detectors ---------- */
// Complement coarseQuad (single flat mat) and lineQuad (high-contrast Hough):
// - adaptiveQuad: builds a solid foreground mask from un-pruned Sobel gradients so cards on
//   uneven lighting / wood grain / pale-on-pale desks still form one clean silhouette.
// - projectionQuad: rotates-and-projects un-pruned Sobel X/Y edge strength across -12°..+12°
//   to find the strongest card-proportioned outer rectangle (even when card art outshines the border).

function fitHullQuad(pts, w, h) {
  const hp = hull(pts);
  if (hp.length < 4) return null;
  let bestRect = null;
  for (let i = 0; i < hp.length; i++) {
    const a = hp[i],
      b = hp[(i + 1) % hp.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!len) continue;
    const ux = (b[0] - a[0]) / len,
      uy = (b[1] - a[1]) / len;
    let u0 = Infinity,
      u1 = -Infinity,
      v0 = Infinity,
      v1 = -Infinity;
    for (const p of hp) {
      const u = p[0] * ux + p[1] * uy,
        v = -p[0] * uy + p[1] * ux;
      u0 = Math.min(u0, u);
      u1 = Math.max(u1, u);
      v0 = Math.min(v0, v);
      v1 = Math.max(v1, v);
    }
    const area = (u1 - u0) * (v1 - v0);
    if (!bestRect || area < bestRect.area) bestRect = { area, ux, uy, w: u1 - u0, h: v1 - v0 };
  }
  if (!bestRect || bestRect.area < w * h * 0.05) return null;
  const { ux, uy } = bestRect;
  const pick = (su, sv) =>
    hp.reduce((bp, p) =>
      su * (p[0] * ux + p[1] * uy) + sv * (-p[0] * uy + p[1] * ux) > su * (bp[0] * ux + bp[1] * uy) + sv * (-bp[0] * uy + bp[1] * ux) ? p : bp,
    );
  const corners = orderCorners([pick(-1, -1), pick(1, -1), pick(1, 1), pick(-1, 1)]);
  const ratio = Math.min(bestRect.w, bestRect.h) / Math.max(bestRect.w, bestRect.h);
  return { corners, ratio, area: bestRect.area };
}

/** Detector 3: gradient-closed silhouette + multi-threshold edge contour quad. */
export function adaptiveQuad(img, E, { aspect = true, cardMm = CARD_MM } = {}) {
  const { w, h, mag } = E;
  const n = w * h;
  const targetRatio = cardMm.w / cardMm.h;
  const borderMags = [];
  for (let x = 2; x < w - 2; x += 2) borderMags.push(mag[2 * w + x], mag[(h - 3) * w + x]);
  for (let y = 2; y < h - 2; y += 2) borderMags.push(mag[y * w + 2], mag[y * w + w - 3]);
  const bgNoise = borderMags.length ? median(borderMags) + 3 * 1.4826 * mad(borderMags) : 6;

  let bestCand = null;
  for (const thr of [Math.max(9, bgNoise * 1.3), Math.max(15, bgNoise * 2.0)]) {
    let mask = new Uint8Array(n);
    for (let y = 2; y < h - 2; y++)
      for (let x = 2; x < w - 2; x++) {
        if (mag[y * w + x] >= thr) mask[y * w + x] = 1;
      }
    mask = morph(morph(morph(mask, w, h, true), w, h, true), w, h, true);
    mask = morph(morph(mask, w, h, false), w, h, false);

    // Flood-fill background from image perimeter so interior holes inside the card fill solid.
    const outside = new Uint8Array(n);
    const stack = new Int32Array(n);
    let sp = 0;
    const seed = (idx) => {
      if (!mask[idx] && !outside[idx]) {
        outside[idx] = 1;
        stack[sp++] = idx;
      }
    };
    for (let x = 0; x < w; x++) seed(x), seed((h - 1) * w + x);
    for (let y = 0; y < h; y++) seed(y * w), seed(y * w + w - 1);
    while (sp) {
      const i = stack[--sp];
      const x = i % w,
        y = (i / w) | 0;
      if (x > 0) seed(i - 1);
      if (x < w - 1) seed(i + 1);
      if (y > 0) seed(i - w);
      if (y < h - 1) seed(i + w);
    }
    const solid = new Uint8Array(n);
    for (let i = 0; i < n; i++) solid[i] = outside[i] ? 0 : 1;

    const label = new Int32Array(n).fill(-1);
    let bestBlob = null;
    for (let s = 0, id = 0; s < n; s++) {
      if (!solid[s] || label[s] >= 0) continue;
      let bsp = 0,
        area = 0,
        sx = 0,
        sy = 0,
        touches = false;
      stack[bsp++] = s;
      label[s] = id;
      while (bsp) {
        const i = stack[--bsp];
        const x = i % w,
          y = (i / w) | 0;
        area++;
        sx += x;
        sy += y;
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1) touches = true;
        if (x > 0 && solid[i - 1] && label[i - 1] < 0) (label[i - 1] = id), (stack[bsp++] = i - 1);
        if (x < w - 1 && solid[i + 1] && label[i + 1] < 0) (label[i + 1] = id), (stack[bsp++] = i + 1);
        if (y > 0 && solid[i - w] && label[i - w] < 0) (label[i - w] = id), (stack[bsp++] = i - w);
        if (y < h - 1 && solid[i + w] && label[i + w] < 0) (label[i + w] = id), (stack[bsp++] = i + w);
      }
      if (area < n * 0.06 || area > n * 0.96) {
        id++;
        continue;
      }
      const off = Math.hypot(sx / area / w - 0.5, sy / area / h - 0.5);
      const sc = area * (1 - off) * (touches ? 0.5 : 1);
      if (!bestBlob || sc > bestBlob.sc) bestBlob = { id, area, sc, touches };
      id++;
    }
    if (!bestBlob) continue;
    const border = [];
    for (let i = 0; i < n; i++) {
      if (label[i] !== bestBlob.id) continue;
      const x = i % w,
        y = (i / w) | 0;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1 || label[i - 1] !== bestBlob.id || label[i + 1] !== bestBlob.id || label[i - w] !== bestBlob.id || label[i + w] !== bestBlob.id)
        border.push([x + 0.5, y + 0.5]);
    }
    const fit = fitHullQuad(border, w, h);
    if (!fit) continue;
    if (aspect && Math.abs(fit.ratio / targetRatio - 1) > 0.22) continue;
    const qs = quadScore(E, fit.corners, { aspect, cardMm });
    if (qs.min < 0.22) continue;
    const cand = { corners: fit.corners, score: qs.score * (bestBlob.touches ? 0.7 : 1), fill: bestBlob.area / n, ratio: fit.ratio, touches: bestBlob.touches };
    if (!bestCand || cand.score > bestCand.score) bestCand = cand;
  }
  return bestCand;
}

/** Detector 4: multi-angle Sobel edge-projection detector (handles pale-on-pale & rich card art). */
export function projectionQuad(img, E, { aspect = true, cardMm = CARD_MM } = {}) {
  const { w, h, mag, ang } = E;
  const targetRatio = cardMm.w / cardMm.h;
  const cx = w / 2,
    cy = h / 2;
  const diag = Math.ceil(Math.hypot(w, h));
  const half = Math.ceil(diag / 2);
  let best = null;

  for (const deg of [0, -4, 4, -8, 8, -12, 12]) {
    const rad = (deg * Math.PI) / 180;
    const ca = Math.cos(rad),
      sa = Math.sin(rad);
    const profU = new Float32Array(diag + 2);
    const profV = new Float32Array(diag + 2);
    for (let y = 3; y < h - 3; y += 2) {
      for (let x = 3; x < w - 3; x += 2) {
        const i = y * w + x;
        const m = mag[i];
        if (m < 7) continue;
        const rx = x - cx,
          ry = y - cy;
        const u = Math.round(rx * ca + ry * sa + half);
        const v = Math.round(-rx * sa + ry * ca + half);
        const a = ang[i] - rad;
        const cAbs = Math.abs(Math.cos(a)),
          sAbs = Math.abs(Math.sin(a));
        if (cAbs > 0.78 && u >= 0 && u <= diag) profU[u] += Math.min(m, 45) * cAbs;
        if (sAbs > 0.78 && v >= 0 && v <= diag) profV[v] += Math.min(m, 45) * sAbs;
      }
    }
    const peaksOf = (prof, maxK = 6) => {
      const out = [];
      for (let p = 3; p < diag - 3; p++) {
        const val = prof[p] + 0.5 * (prof[p - 1] + prof[p + 1]);
        if (val < 120) continue;
        if (val >= prof[p - 1] + 0.5 * (prof[p - 2] + prof[p]) && val >= prof[p + 1] + 0.5 * (prof[p] + prof[p + 2])) {
          out.push({ p, val });
        }
      }
      out.sort((a, b) => b.val - a.val);
      const kept = [];
      for (const x of out) {
        if (kept.every((k) => Math.abs(k.p - x.p) >= 12)) kept.push(x);
        if (kept.length >= maxK) break;
      }
      return kept;
    };
    const uPeaks = peaksOf(profU, 7);
    const vPeaks = peaksOf(profV, 7);
    if (uPeaks.length < 2 || vPeaks.length < 2) continue;

    for (let i = 0; i < uPeaks.length; i++)
      for (let j = i + 1; j < uPeaks.length; j++) {
        const u0 = Math.min(uPeaks[i].p, uPeaks[j].p) - half;
        const u1 = Math.max(uPeaks[i].p, uPeaks[j].p) - half;
        const bw = u1 - u0;
        if (bw < w * 0.2 || bw > w * 0.985) continue;
        for (let k = 0; k < vPeaks.length; k++)
          for (let l = k + 1; l < vPeaks.length; l++) {
            const v0 = Math.min(vPeaks[k].p, vPeaks[l].p) - half;
            const v1 = Math.max(vPeaks[k].p, vPeaks[l].p) - half;
            const bh = v1 - v0;
            if (bh < h * 0.2 || bh > h * 0.985) continue;
            const ratio = Math.min(bw, bh) / Math.max(bw, bh);
            if (aspect && Math.abs(ratio / targetRatio - 1) > 0.16) continue;
            const toXY = (u, v) => [cx + u * ca - v * sa, cy + u * sa + v * ca];
            const pts = [toXY(u0, v0), toXY(u1, v0), toXY(u1, v1), toXY(u0, v1)];
            if (pts.some(([px, py]) => px < 0 || py < 0 || px > w || py > h)) continue;
            const corners = orderCorners(pts);
            const qs = quadScore(E, corners, { aspect, cardMm });
            if (qs.min < 0.25) continue;
            const area = bw * bh;
            const sc = qs.score * Math.sqrt(area / (w * h)) * (1 - 0.5 * Math.abs(ratio / targetRatio - 1));
            if (!best || sc > best.score) best = { corners, score: sc, fill: area / (w * h), ratio, touches: false };
          }
      }
  }
  return best;
}

/* ---------- 2. Sub-pixel edges ---------- */

/** Total least squares line through points with one round of outlier rejection. */
function fitLine(points, minResidual) {
  const fit = (pts) => {
    const n = pts.length;
    const mx = pts.reduce((a, p) => a + p[0], 0) / n,
      my = pts.reduce((a, p) => a + p[1], 0) / n;
    let sxx = 0,
      syy = 0,
      sxy = 0;
    for (const [x, y] of pts) (sxx += (x - mx) ** 2), (syy += (y - my) ** 2), (sxy += (x - mx) * (y - my));
    const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    const d = [Math.cos(angle), Math.sin(angle)];
    const res = pts.map(([x, y]) => -(x - mx) * d[1] + (y - my) * d[0]);
    return { p: [mx, my], d, res };
  };
  let f = fit(points);
  const cut = Math.max(minResidual, 3 * 1.4826 * mad(f.res, 0));
  const kept = points.filter((_, i) => Math.abs(f.res[i]) <= cut);
  if (kept.length >= 6 && kept.length < points.length) f = fit(kept);
  const rms = Math.sqrt(f.res.reduce((a, r) => a + r * r, 0) / f.res.length);
  return { p: f.p, d: f.d, rms, n: kept.length };
}
function intersect(l1, l2) {
  const [x1, y1] = l1.p,
    [dx1, dy1] = l1.d,
    [x2, y2] = l2.p,
    [dx2, dy2] = l2.d;
  const den = dx1 * dy2 - dy1 * dx2;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((x2 - x1) * dy2 - (y2 - y1) * dx2) / den;
  return [x1 + t * dx1, y1 + t * dy1];
}

/**
 * One card edge from p0 to p1 (clockwise, so the outward normal is (u.y, −u.x)): edge points where
 * the colour drops to the table colour fastest, searched ±window px along the normal.
 */
function edgeLine(img, p0, p1, window, mode = 'table') {
  const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
  const u = [(p1[0] - p0[0]) / len, (p1[1] - p0[1]) / len],
    nrm = [u[1], -u[0]];
  // Clamp the search window to the available photo margin outside the edge so close-up shots
  // where the card fills 90-98% of the photo don't fail just because S extends past the border!
  let availOut = Infinity;
  for (const t of [0.15, 0.5, 0.85]) {
    const px = p0[0] + u[0] * t * len,
      py = p0[1] + u[1] * t * len;
    if (nrm[0] > 1e-4) availOut = Math.min(availOut, (img.width - 2 - px) / nrm[0]);
    else if (nrm[0] < -1e-4) availOut = Math.min(availOut, (px - 1) / -nrm[0]);
    if (nrm[1] > 1e-4) availOut = Math.min(availOut, (img.height - 2 - py) / nrm[1]);
    else if (nrm[1] < -1e-4) availOut = Math.min(availOut, (py - 1) / -nrm[1]);
  }
  const marginCap = mode === 'nearest' ? Math.max(4, availOut - 1) : Math.max(4, availOut - 4);
  const S = Math.max(4, Math.min(Math.max(5, window), marginCap));
  const c = [0, 0, 0];
  // Table colour just outside the edge (only needed in table mode).
  let bg = null;
  if (mode !== 'nearest') {
    const outside = [];
    const outOff = Math.min(S + 3, Math.max(2, availOut - 1));
    for (let k = 0; k < 40; k++) {
      const t = 0.1 + (0.8 * k) / 39;
      const x = p0[0] + u[0] * t * len + nrm[0] * outOff,
        y = p0[1] + u[1] * t * len + nrm[1] * outOff;
      if (sample(img, x, y, c)) outside.push([...c]);
    }
    if (outside.length < 8) return null;
    bg = [0, 1, 2].map((k) => median(outside.map((o) => o[k])));
  }
  const steps = Math.round(4 * S) + 1;
  const prof = new Float64Array(steps);
  const col = new Float64Array(steps * 3);
  const pts = [];
  const K = 72;
  for (let k = 0; k < K; k++) {
    const t = 0.1 + (0.8 * k) / (K - 1);
    const bx = p0[0] + u[0] * t * len,
      by = p0[1] + u[1] * t * len;
    let ok = true;
    for (let s = 0; s < steps; s++) {
      const off = -S + s * 0.5;
      if (!sample(img, bx + nrm[0] * off, by + nrm[1] * off, c)) {
        ok = false;
        break;
      }
      if (bg) prof[s] = dist3(c[0], c[1], c[2], bg);
      col[s * 3] = c[0];
      col[s * 3 + 1] = c[1];
      col[s * 3 + 2] = c[2];
    }
    if (!ok) continue;
    if (mode === 'nearest') {
      // Background of many colours (a hand, a desk): the strong colour step nearest the rough
      // edge, weighted by closeness.
      const st = (s) => Math.hypot(col[(s + 2) * 3] - col[(s - 2) * 3], col[(s + 2) * 3 + 1] - col[(s - 2) * 3 + 1], col[(s + 2) * 3 + 2] - col[(s - 2) * 3 + 2]);
      let maxS = 0;
      for (let s = 2; s < steps - 2; s++) maxS = Math.max(maxS, st(s));
      let bk = -1,
        bw = 0;
      for (let s = 3; s < steps - 3; s++) {
        const v = st(s);
        if (v < Math.max(20, 0.4 * maxS) || v < st(s - 1) || v < st(s + 1)) continue;
        const off = -S + s * 0.5;
        const wgt = v * Math.exp(-((off / (0.6 * S)) ** 2));
        if (wgt > bw) (bw = wgt), (bk = s);
      }
      if (bk < 0) continue;
      const a = st(bk - 1),
        b = st(bk),
        cc = st(bk + 1);
      const den = a - 2 * b + cc;
      const sub = den ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - cc)) / den)) : 0;
      const off = -S + (bk + sub) * 0.5;
      pts.push([bx + nrm[0] * off, by + nrm[1] * off]);
      continue;
    }
    // Drops of the colour distance going outward, on a lightly smoothed profile. The card edge is
    // the OUTERMOST strong drop that lands on the table colour: a printed frame or a dark border
    // inside the window can drop more, but the table never starts inside the card.
    const dAt = (s) => prof[s - 2] + 2 * prof[s - 1] - 2 * prof[s + 1] - prof[s + 2];
    let maxD = 0;
    for (let s = 2; s < steps - 2; s++) maxD = Math.max(maxD, dAt(s));
    if (maxD <= 0) continue;
    let bestK = -1,
      bestD = 0;
    for (let s = steps - 4; s >= 3; s--) {
      const dd = dAt(s);
      if (dd < 0.3 * maxD || dd < dAt(s - 1) || dd < dAt(s + 1)) continue;
      const inside = prof[Math.max(0, s - 6)],
        out = prof[Math.min(steps - 1, s + 6)];
      if (inside - out >= 18 && out <= Math.max(30, 0.4 * inside)) {
        bestK = s;
        bestD = dd;
        break;
      }
    }
    if (bestK < 3) continue;
    const a = dAt(bestK - 1),
      b = bestD,
      cc = dAt(bestK + 1);
    const den = a - 2 * b + cc;
    const sub = den ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - cc)) / den)) : 0;
    const off = -S + (bestK + sub) * 0.5;
    pts.push([bx + nrm[0] * off, by + nrm[1] * off]);
  }
  if (pts.length < K * 0.3) return null;
  const line = fitLine(pts, 1.2);
  return { ...line, found: pts.length / K };
}

/** Converts two points into a line { p, d, rms, found } matching fitLine()/intersect(). */
function segmentLine(a, b) {
  const dx = b[0] - a[0],
    dy = b[1] - a[1],
    L = Math.hypot(dx, dy) || 1;
  return { p: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], d: [dx / L, dy / L], rms: 0.8, found: 0.25 };
}

/**
 * Refines rough corners on the full image: each edge becomes a fitted line, corners are their
 * intersections. Two passes, the second with a narrower search window.
 * When `minEdges < 4`, any low-contrast edge keeps its input line instead of discarding the
 * entire card as long as at least `minEdges` edges refine cleanly!
 */
export function refineQuad(img, corners, mode = 'auto', { partial = false, minEdges = null, cardMm = CARD_MM } = {}) {
  const need = minEdges ?? (partial ? 2 : 4);
  let c = corners.map((p) => [...p]);
  let lines = null;
  const passes = mode === 'nearest' ? [0.022, 0.009] : [0.04, 0.014];
  for (const frac of passes) {
    const next = [];
    let foundEdges = 0;
    for (let i = 0; i < 4; i++) {
      const a = c[i],
        b = c[(i + 1) % 4];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      // Plain table first; a busy background falls back to the nearest strong colour step.
      const l =
        mode === 'nearest'
          ? edgeLine(img, a, b, frac * len, 'nearest') || edgeLine(img, a, b, frac * len)
          : edgeLine(img, a, b, frac * len) || edgeLine(img, a, b, frac * len, 'nearest');
      if (l) {
        foundEdges++;
        next.push(l);
      } else if (need < 4) {
        next.push(segmentLine(a, b));
      } else {
        return null;
      }
    }
    if (foundEdges < need) return null;
    const cc = [0, 1, 2, 3].map((i) => intersect(next[(i + 3) % 4], next[i]));
    if (cc.some((p) => !p)) return null;
    c = cc;
    lines = next;
  }
  const len = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  const sourcePpm = ((len(c[0], c[1]) + len(c[3], c[2])) / 2 / cardMm.w + (len(c[1], c[2]) + len(c[0], c[3])) / 2 / cardMm.h) / 2;
  // Perspective: opposite edges of a straight-on photo have the same length.
  const keystone = Math.max(Math.abs(len(c[0], c[1]) / len(c[3], c[2]) - 1), Math.abs(len(c[1], c[2]) / len(c[0], c[3]) - 1));
  return {
    corners: c,
    sourcePpm,
    residual: Math.max(...lines.map((l) => l.rms)),
    found: Math.min(...lines.map((l) => l.found)),
    keystone,
    // Tilt over the horizontal axis changes the top and bottom widths; over the vertical axis
    // the left and right heights (the angled shots of G2 need one of them).
    keystoneTB: Math.abs(len(c[0], c[1]) / len(c[3], c[2]) - 1),
    keystoneLR: Math.abs(len(c[1], c[2]) / len(c[0], c[3]) - 1),
  };
}

/* ---------- 3. Rectification ---------- */

/** Homography H (row-major, h33 = 1) mapping each `from` point onto the matching `to` point. */
export function homography(from, to) {
  const A = [],
    bv = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = from[i],
      [X, Y] = to[i];
    A.push([x, y, 1, 0, 0, 0, -x * X, -y * X]);
    bv.push(X);
    A.push([0, 0, 0, x, y, 1, -x * Y, -y * Y]);
    bv.push(Y);
  }
  // Gaussian elimination with partial pivoting.
  for (let col = 0; col < 8; col++) {
    let piv = col;
    for (let r = col + 1; r < 8; r++) if (Math.abs(A[r][col]) > Math.abs(A[piv][col])) piv = r;
    [A[col], A[piv]] = [A[piv], A[col]];
    [bv[col], bv[piv]] = [bv[piv], bv[col]];
    if (Math.abs(A[col][col]) < 1e-12) return null;
    for (let r = 0; r < 8; r++) {
      if (r === col) continue;
      const f = A[r][col] / A[col][col];
      if (!f) continue;
      for (let k = col; k < 8; k++) A[r][k] -= f * A[col][k];
      bv[r] -= f * bv[col];
    }
  }
  return [...bv.map((v, i) => v / A[i][i]), 1];
}
export const project = (H, x, y) => {
  const z = H[6] * x + H[7] * y + H[8];
  return [(H[0] * x + H[1] * y + H[2]) / z, (H[3] * x + H[4] * y + H[5]) / z];
};

/** Output pixels sampled from the source through H (output → source); black outside. */
export function warp(img, H, width, height) {
  const out = new Uint8ClampedArray(width * height * 4);
  const c = [0, 0, 0];
  for (let y = 0; y < height; y++) {
    const yy = y + 0.5;
    for (let x = 0; x < width; x++) {
      const xx = x + 0.5;
      const z = H[6] * xx + H[7] * yy + H[8];
      const sx = (H[0] * xx + H[1] * yy + H[2]) / z,
        sy = (H[3] * xx + H[4] * yy + H[5]) / z;
      const o = (y * width + x) * 4;
      if (sample(img, sx, sy, c)) {
        out[o] = c[0];
        out[o + 1] = c[1];
        out[o + 2] = c[2];
      }
      out[o + 3] = 255;
    }
  }
  return { width, height, data: out };
}

/** The card from the photo as a straight 63 × 88 mm image with MARGIN_MM around it. */
export function rectify(img, corners, sourcePpm, cardMm = CARD_MM) {
  const ppm = Math.max(PPM.min, Math.min(PPM.max, Math.round(sourcePpm || PPM.good)));
  const size = { w: cardMm.w + 2 * MARGIN_MM, h: cardMm.h + 2 * MARGIN_MM };
  const W = Math.round(size.w * ppm),
    Hh = Math.round(size.h * ppm);
  const m = MARGIN_MM * ppm;
  const dst = [
    [m, m],
    [m + cardMm.w * ppm, m],
    [m + cardMm.w * ppm, m + cardMm.h * ppm],
    [m, m + cardMm.h * ppm],
  ];
  const H = homography(dst, corners);
  if (!H) return null;
  return { image: warp(img, H, W, Hh), ppm, size: { w: W / ppm, h: Hh / ppm }, margin: MARGIN_MM };
}

/* ---------- 4. Borders on the rectified card ---------- */

const EDGES = ['left', 'right', 'top', 'bottom'];
/** Line positions where the two editor handles sit and where borders are measured (mm). */
export function cardDimensions(size) {
  return size ? { w: size.w - 2 * MARGIN_MM, h: size.h - 2 * MARGIN_MM } : CARD_MM;
}

export function stations(size) {
  const cardMm = cardDimensions(size);
  const m = MARGIN_MM;
  return {
    handles: { y: [m + 0.15 * cardMm.h, m + 0.85 * cardMm.h], x: [m + 0.15 * cardMm.w, m + 0.85 * cardMm.w] },
    // 4 mm from the ends of each edge, past the rounded corners.
    at: { y: [m + 4, m + cardMm.h - 4], x: [m + 4, m + cardMm.w - 4] },
    size,
  };
}

/** Robust straight fit s = a + b·t. */
function fitST(ts, ss, minResidual) {
  const fit = (idx) => {
    const n = idx.length;
    const mt = idx.reduce((a, i) => a + ts[i], 0) / n,
      ms = idx.reduce((a, i) => a + ss[i], 0) / n;
    let stt = 0,
      sts = 0;
    for (const i of idx) (stt += (ts[i] - mt) ** 2), (sts += (ts[i] - mt) * (ss[i] - ms));
    const b = stt ? sts / stt : 0;
    return { a: ms - b * mt, b };
  };
  let idx = ts.map((_, i) => i);
  let f = fit(idx);
  for (let round = 0; round < 2; round++) {
    const res = idx.map((i) => ss[i] - (f.a + f.b * ts[i]));
    const cut = Math.max(minResidual, 3 * 1.4826 * mad(res, 0));
    const kept = idx.filter((_, k) => Math.abs(res[k]) <= cut);
    if (kept.length < 6 || kept.length === idx.length) break;
    idx = kept;
    f = fit(idx);
  }
  const res = idx.map((i) => ss[i] - (f.a + f.b * ts[i]));
  const rsd = Math.sqrt(res.reduce((a, r) => a + r * r, 0) / Math.max(1, res.length - 2));
  return { ...f, rsd, n: idx.length };
}

/**
 * Cut and printed frame of all four edges. Each edge is read along scanlines that run from the
 * table margin into the card ("depth" s, mm from the image border): the cut is the steepest rise
 * of the colour distance from the table, the frame is the first lasting change of colour away from
 * the border colour, located where the distance reaches half of its new level.
 */
export function findBorders(rect) {
  const cardMm = cardDimensions(rect.size);
  const { image: img, ppm, size } = rect;
  const W = img.width,
    Hh = img.height,
    d = img.data;
  const m = MARGIN_MM;
  const px = (i, j, k) => d[(j * W + i) * 4 + k];
  // Colour at depth index s (pixels from the image border) on scanline `line` of an edge,
  // averaged over 3 neighbouring scanlines.
  const reader = (edge) => (line, s, out) => {
    for (let k = 0; k < 3; k++) {
      let v = 0;
      for (let q = -1; q <= 1; q++) {
        const l = Math.min(Math.max(line + q, 0), (edge === 'left' || edge === 'right' ? Hh : W) - 1);
        const [i, j] = edge === 'left' ? [s, l] : edge === 'right' ? [W - 1 - s, l] : edge === 'top' ? [l, s] : [l, Hh - 1 - s];
        v += px(i, j, k);
      }
      out[k] = v / 3;
    }
    return out;
  };
  const result = { outer: {}, inner: {}, stats: {} };
  const raw = {};
  for (const edge of EDGES) {
    const vertical = edge === 'left' || edge === 'right';
    const along = vertical ? cardMm.h : cardMm.w;
    const read = reader(edge);
    const lines = [];
    for (let k = 0; k < 56; k++) {
      const tmm = m + along * (0.12 + (0.76 * k) / 55);
      lines.push(Math.round(tmm * ppm - 0.5));
    }
    const c = [0, 0, 0];
    // Real Pokémon card borders are 2.2–4.8 mm (even a 75/25 miscut is <= 6 mm). Capping at 6.4 mm
    // prevents the scanline from ever crossing into the card name, HP, or body text.
    const maxDepth = Math.min(Math.floor((m + 6.4) * ppm), Math.floor((vertical ? W : Hh) / 2) - 2);
    // Cut: table colour in the wider margin, steepest rise near s = margin.
    const tbl = [[], [], []];
    const tblFrom = Math.round(0.35 * ppm);
    const tblTo = Math.max(tblFrom + 2, Math.round((m - 1.1) * ppm));
    for (const line of lines)
      for (let s = tblFrom; s < tblTo; s++) {
        read(line, s, c);
        for (let k = 0; k < 3; k++) tbl[k].push(c[k]);
      }
    const table = tbl.map(median);
    const cutT = [],
      cutS = [];
    const prof = new Float64Array(maxDepth + 1);
    const lo = Math.max(2, Math.round((m - 1.8) * ppm)),
      hi = Math.round((m + 1.8) * ppm);
    const rowCol = new Float32Array((hi + 3) * 3);
    for (const line of lines) {
      for (let s = 0; s <= hi + 2; s++) {
        read(line, s, c);
        prof[s] = dist3(c[0], c[1], c[2], table);
        rowCol[s * 3] = c[0];
        rowCol[s * 3 + 1] = c[1];
        rowCol[s * 3 + 2] = c[2];
      }
      // On a plain mat: the steepest rise of the distance from the table colour. When the
      // background is not one colour (a hand, a desk), the strongest colour step instead.
      let g = (s) => prof[s + 1] - prof[s - 1];
      let best = -1,
        bd = 0;
      for (let s = lo; s <= hi; s++) if (g(s) > bd) (bd = g(s)), (best = s);
      if (best < 0 || prof[Math.min(hi + 2, best + 3)] - prof[Math.max(0, best - 3)] < 20) {
        g = (s) => Math.hypot(rowCol[(s + 1) * 3] - rowCol[(s - 1) * 3], rowCol[(s + 1) * 3 + 1] - rowCol[(s - 1) * 3 + 1], rowCol[(s + 1) * 3 + 2] - rowCol[(s - 1) * 3 + 2]);
        best = -1;
        bd = 0;
        for (let s = lo; s <= hi; s++) if (g(s) > bd) (bd = g(s)), (best = s);
        if (best < 0 || bd < 25) continue;
      }
      const a = g(best - 1),
        b = bd,
        cc = g(best + 1);
      const den = a - 2 * b + cc;
      const sub = den ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - cc)) / den)) : 0;
      // Edge between pixel centres best-.5 … best+.5 → continuous coordinate best + .5 + sub.
      cutT.push((line + 0.5) / ppm);
      cutS.push((best + 0.5 + sub) / ppm);
    }
    const cutFit = cutT.length >= 12 ? fitST(cutT, cutS, 0.6 / ppm) : null;
    const cutAt = (tmm) => (cutFit ? cutFit.a + cutFit.b * tmm : m);
    // Printed frame: the first sharp colour step inside the border. The step strength at depth s
    // is the colour distance between s+h and s−h (h ≈ 0.12 mm), so slow changes of light across
    // the border (real photos) stay small while the print edge stands out. The threshold comes
    // from the steps measured in the border itself, just inside the cut.
    const h = Math.max(1, Math.round(0.12 * ppm));
    const cols = new Float32Array((maxDepth + h + 2) * 3);
    const stepAt = (s) => {
      const i = (s + h) * 3,
        j = (s - h) * 3;
      return Math.hypot(cols[i] - cols[j], cols[i + 1] - cols[j + 1], cols[i + 2] - cols[j + 2]);
    };
    const readRow = (line, from) => {
      for (let s = Math.max(0, from - h - 1); s <= maxDepth + h; s++) {
        read(line, s, c);
        cols[s * 3] = c[0];
        cols[s * 3 + 1] = c[1];
        cols[s * 3 + 2] = c[2];
      }
    };
    const calm = [];
    const borderRgb = [[], [], []];
    for (const line of lines) {
      const s0 = cutAt((line + 0.5) / ppm);
      const from = Math.round((s0 + 0.35) * ppm) + h;
      readRow(line, from);
      for (let s = from; s <= Math.round((s0 + 0.95) * ppm); s++) {
        calm.push(stepAt(s));
        borderRgb[0].push(cols[s * 3]);
        borderRgb[1].push(cols[s * 3 + 1]);
        borderRgb[2].push(cols[s * 3 + 2]);
      }
    }
    const borderCol = borderRgb.map(median);
    const calmMed = median(calm);
    const noise = 1.4826 * mad(calm, calmMed);
    const thr = Math.min(60, Math.max(20, calmMed + 6 * noise));
    const sustainPx = Math.max(2, Math.round(0.45 * ppm));
    const frameT = [],
      frameS = [];
    for (const line of lines) {
      const s0 = cutAt((line + 0.5) / ppm);
      // Inner printed frame always lies at least 1.05 mm inside the cut (avoids edge wear/table bleed).
      const start = Math.max(Math.round((s0 + 1.05) * ppm), h + 1);
      readRow(line, start);
      const end = maxDepth - h - 1;
      let found = -1;
      for (let s = start; s <= end; s++) {
        const v = stepAt(s);
        if (v < thr || v < stepAt(s - 1) || v < stepAt(s + 1)) continue;
        // Confirm pixels inside the candidate frame actually depart from the border colour
        // (ignores single dust specks or foil sparkles inside the border band).
        const probe = Math.min(end, s + sustainPx);
        const insideDist = dist3(cols[probe * 3], cols[probe * 3 + 1], cols[probe * 3 + 2], borderCol);
        if (insideDist < Math.max(14, thr * 0.45)) continue;
        found = s;
        break;
      }
      if (found < 0) continue;
      // The wide step finds the edge; the narrow one (±1 px) puts it where the colour changes
      // fastest, then a parabola gives the sub-pixel position.
      const fine = (s) => {
        const i = (s + 1) * 3,
          j = (s - 1) * 3;
        return Math.hypot(cols[i] - cols[j], cols[i + 1] - cols[j + 1], cols[i + 2] - cols[j + 2]);
      };
      let peak = found;
      for (let s = Math.max(start, found - h); s <= Math.min(end, found + h); s++) if (fine(s) > fine(peak)) peak = s;
      found = peak;
      const a = fine(found - 1),
        b = fine(found),
        cc = fine(found + 1);
      const den = a - 2 * b + cc;
      const sub = den ? Math.max(-0.5, Math.min(0.5, (0.5 * (a - cc)) / den)) : 0;
      frameT.push((line + 0.5) / ppm);
      frameS.push((found + 0.5 + sub) / ppm);
    }
    let frameFit = frameT.length >= lines.length * 0.3 ? fitST(frameT, frameS, 0.6 / ppm) : null;
    // Reject diagonal fits that slice across text/artwork (> ~2.6° off the card's outer cut).
    if (frameFit && Math.abs(frameFit.b - (cutFit ? cutFit.b : 0)) > 0.045) frameFit = null;
    raw[edge] = { cutFit, frameFit, cutFound: cutT.length / lines.length, frameFound: frameT.length / lines.length, noise: thr };
  }
  // Uncertainty of a line position: spread of its points over their count, plus a floor for
  // pixel quantisation and focus.
  const sigma = (f) => (f ? Math.sqrt((f.rsd / Math.sqrt(f.n)) ** 2 * 4 + (0.35 / ppm) ** 2) : 0.5);
  const widths = {};
  for (const edge of EDGES) {
    const r = raw[edge];
    if (r.cutFit && r.frameFit) widths[edge] = r.frameFit.a - r.cutFit.a + (r.frameFit.b - r.cutFit.b) * 44;
  }
  const opposite = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' };
  for (const edge of EDGES) {
    const r = raw[edge];
    const cut = r.cutFit || { a: m, b: 0, rsd: 0.5, n: 1 };
    // A frame that was not found starts as a guess: the opposite border, else 3 mm.
    const frame = r.frameFit || { a: cut.a + (widths[opposite[edge]] ?? 3), b: cut.b, rsd: 0.5, n: 1 };
    // (t, s) → editor line: vertical lines x = a + b·y, horizontal lines y = a + b·x.
    const toLine = (f, found) => {
      const sg = found ? sigma(f) : 0.5;
      const base = { sigma: Math.round(sg * 10000) / 10000, ...(found ? {} : { found: false }) };
      if (edge === 'left' || edge === 'top') return { a: f.a, b: f.b, ...base };
      const span = edge === 'right' ? size.w : size.h;
      return { a: span - f.a, b: -f.b, ...base };
    };
    // A line from scattered points (worn or dirty border, glare, low resolution) is kept as a
    // starting position but marked as not found, so the screen asks the user to check it.
    const sure = (f, share, maxRsd) => !!f && share >= 0.5 && f.rsd <= maxRsd;
    result.outer[edge] = toLine(cut, sure(r.cutFit, r.cutFound, 0.15));
    result.inner[edge] = toLine(frame, sure(r.frameFit, r.frameFound, 0.2));
    result.stats[edge] = { cut: Math.round(r.cutFound * 100) / 100, frame: Math.round(r.frameFound * 100) / 100, noise: Math.round(r.noise * 10) / 10 };
  }
  return result;
}

/**
 * The border band just inside the cut (0.35–0.8 mm) on each edge: its median colour and how much
 * it varies along the edge. A real card has one border colour all round and a calm band; an
 * outline that cuts through the artwork does not. maxDiff = largest colour distance between two
 * edges, odd = edges whose band is busy or far from the others.
 */
export function borderBands(rect, lines) {
  const { image: img, ppm, size } = rect;
  const W = img.width,
    H = img.height,
    d = img.data;
  const edges = {};
  for (const edge of EDGES) {
    const l = lines.outer[edge];
    const vertical = edge === 'left' || edge === 'right';
    const span = vertical ? size.h : size.w;
    const inward = edge === 'left' || edge === 'top' ? 1 : -1;
    const px = [];
    for (let k = 0; k < 60; k++) {
      const t = span * (0.15 + (0.7 * k) / 59);
      const pos = l.a + l.b * t;
      for (const depth of [0.35, 0.5, 0.65, 0.8]) {
        const p = pos + inward * depth;
        const x = Math.floor((vertical ? p : t) * ppm),
          y = Math.floor((vertical ? t : p) * ppm);
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const i = (y * W + x) * 4;
        px.push([d[i], d[i + 1], d[i + 2]]);
      }
    }
    const rgb = [0, 1, 2].map((k) => median(px.map((p) => p[k])));
    const spread = median(px.map((p) => dist3(p[0], p[1], p[2], rgb)));
    edges[edge] = { rgb, spread };
  }
  let maxDiff = 0;
  for (const a of EDGES) for (const b of EDGES) maxDiff = Math.max(maxDiff, dist3(...edges[a].rgb, edges[b].rgb));
  const all = [0, 1, 2].map((k) => median(EDGES.map((e) => edges[e].rgb[k])));
  const odd = EDGES.filter((e) => edges[e].spread > BAND.spread || dist3(...edges[e].rgb, all) > BAND.diff);
  return { edges, maxDiff, odd };
}

/* ---------- Whole pipeline ---------- */

/**
 * Photo → rectified card with editor lines. `small` is an optional downscaled copy (the
 * browser makes it with a canvas); `corners` skips the automatic outline (manual corners).
 * Returns { error } when no card is found.
 */
export function analyse(img, { small = null, corners = null, aiCorners = null, tilt = false, cardMm = CARD_MM } = {}) {
  const len = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  const ratioOf = (c) => (len(c[0], c[1]) + len(c[3], c[2])) / (len(c[1], c[2]) + len(c[0], c[3]));
  // An automatic outline whose edges are not straight or whose sides do not have the card's
  // proportions is probably not the card (a hand, a sleeve, the table): the user checks the
  // corners instead of seeing a confident wrong number (design/GRADING-AI.md, kap. 0).
  // An angled shot foreshortens the card, so only the straightness counts there.
  const unsure = (q) => q.residual > UNSURE.residual || (!tilt && Math.abs(ratioOf(q.corners) / (cardMm.w / cardMm.h) - 1) > UNSURE.ratio);
  /** Quad → straightened card, lines and the border-band check. */
  const measure = (quad, via) => {
    const c = quad.corners;
    const sourcePpm = quad.sourcePpm || ((len(c[0], c[1]) + len(c[3], c[2])) / 2 / cardMm.w + (len(c[1], c[2]) + len(c[0], c[3])) / 2 / cardMm.h) / 2;
    const rect = rectify(img, c, tilt ? Math.min(sourcePpm, TILT_PPM) : sourcePpm, cardMm);
    if (!rect) return null;
    const keystone = {
      keystoneTB: quad.keystoneTB == null ? null : Math.round(quad.keystoneTB * 1000) / 1000,
      keystoneLR: quad.keystoneLR == null ? null : Math.round(quad.keystoneLR * 1000) / 1000,
    };
    // Angled shots are for the surface (G3): straightened, no border lines.
    if (tilt)
      return {
        corners: c,
        rect,
        quality: { sourcePpm: Math.round(sourcePpm * 10) / 10, ppm: rect.ppm, residual: quad.residual == null ? null : Math.round(quad.residual * 100) / 100, ...keystone, outline: via === 'lines' ? 2 : via === 'colour' ? 1 : 0 },
      };
    const lines = findBorders(rect);
    const bands = borderBands(rect, lines);
    // One edge whose band does not look like the border (a finger, glare, a miscut): its cut
    // line is marked for the user to check.
    if (bands.odd.length === 1) lines.outer[bands.odd[0]].found = false;
    const st = stations(rect.size);
    return {
      corners: c,
      rect,
      lines: { outer: lines.outer, inner: lines.inner },
      at: st.at,
      handles: st.handles,
      stats: lines.stats,
      bands,
      quality: {
        sourcePpm: Math.round(sourcePpm * 10) / 10,
        ppm: rect.ppm,
        residual: quad.residual == null ? null : Math.round(quad.residual * 100) / 100,
        keystone: quad.keystone == null ? null : Math.round(quad.keystone * 1000) / 1000,
        ...keystone,
        ratio: Math.round((ratioOf(c) / (cardMm.w / cardMm.h)) * 1000) / 1000,
        touches: quad.touches ? 1 : 0,
        outline: via === 'lines' ? 2 : via === 'colour' ? 1 : 0,
        bandOdd: bands.odd.length,
      },
    };
  };
  if (corners) {
    const quad = refineQuad(img, corners, 'auto', { cardMm }) || { corners, sourcePpm: null, residual: null, found: null, keystone: null, manual: true };
    return measure(quad, 'manual') || { error: 'no_card' };
  }
  const sm = small || downscale(img, 640);
  // Four complementary detectors on the image:
  // 1. neural QuadDet (trained ONNX / VPS detector),
  // 2. coarseQuad (colour distance from plain mat),
  // 3. lineQuad (Hough straight lines on busy backgrounds),
  // 4. adaptiveQuad (gradient-closed silhouette for uneven lighting / wood / silver borders),
  // 5. projectionQuad (multi-angle un-pruned Sobel edge projection for pale-on-pale / rich art).
  const E = edgeMap(sm.image);
  const candidates = [];
  if (aiCorners?.length === 4) {
    candidates.push({ corners: orderCorners(aiCorners), fullScale: true, score: 1e9, via: 'neural', touches: false });
  }
  const byColour = coarseQuad(sm.image);
  if (byColour) candidates.push({ ...byColour, score: quadScore(E, byColour.corners, { cardMm }).score, via: 'colour' });
  const byLines = lineQuad(sm.image, E, { aspect: !tilt, cardMm });
  if (byLines) candidates.push({ ...byLines, via: 'lines' });
  const byAdaptive = adaptiveQuad(sm.image, E, { aspect: !tilt, cardMm });
  if (byAdaptive) candidates.push({ ...byAdaptive, via: 'adaptive' });
  const byProj = projectionQuad(sm.image, E, { aspect: !tilt, cardMm });
  if (byProj) candidates.push({ ...byProj, via: 'projection' });
  if (!candidates.length) return { error: 'no_card' };
  // Neural QuadDet corners go first when available; otherwise plain-mat colour or strongest edge score.
  const plain = byColour && !byColour.touches && (tilt || Math.abs(byColour.ratio / (cardMm.w / cardMm.h) - 1) <= 0.1);
  candidates.sort(
    (a, b) =>
      (b.via === 'neural') - (a.via === 'neural') ||
      (plain ? (b.via === 'colour') - (a.via === 'colour') : 0) ||
      b.score - a.score,
  );
  let failed = null;
  let softFallback = null;
  for (const cand of candidates) {
    const rough = cand.fullScale ? cand.corners : cand.corners.map(([x, y]) => [x * sm.sx, y * sm.sy]);
    const isNeural = cand.via === 'neural';
    const mode = cand.via === 'lines' || isNeural || cand.via === 'projection' ? 'nearest' : 'auto';
    let q = refineQuad(img, rough, mode, { minEdges: isNeural ? 2 : 3, cardMm });
    if (!q && isNeural) {
      // Neural QuadDet already located the card: even if all 4 edges have very soft contrast,
      // measure directly from the neural corners instead of falsely saying "no card"!
      const sourcePpm =
        ((len(rough[0], rough[1]) + len(rough[3], rough[2])) / 2 / cardMm.w +
          (len(rough[1], rough[2]) + len(rough[0], rough[3])) / 2 / cardMm.h) /
        2;
      q = {
        corners: rough,
        sourcePpm,
        residual: 1.0,
        found: 0.5,
        keystone: Math.max(Math.abs(len(rough[0], rough[1]) / len(rough[3], rough[2]) - 1), Math.abs(len(rough[1], rough[2]) / len(rough[0], rough[3]) - 1)),
        keystoneTB: Math.abs(len(rough[0], rough[1]) / len(rough[3], rough[2]) - 1),
        keystoneLR: Math.abs(len(rough[1], rough[2]) / len(rough[0], rough[3]) - 1),
      };
    }
    if (!q) {
      failed ||= { error: 'no_edges', corners: rough };
      continue;
    }
    if (unsure(q)) {
      if (!failed || failed.error === 'no_edges') failed = { error: 'unsure', corners: q.corners };
      continue;
    }
    const r = measure({ ...q, touches: cand.touches }, cand.via);
    if (!r) continue;
    if (tilt) return r;
    // Full-Art / Illustration Rare / holo cards naturally vary across border bands under lamps.
    // Neural QuadDet is trusted directly; for classical detectors, keep as soft fallback if a clean
    // uniform-border candidate doesn't beat it (instead of falsely claiming "no card"!).
    if (r.bands.odd.length >= 2 && !isNeural) {
      if (!softFallback && (cand.via === 'colour' || cand.via === 'adaptive' || cand.via === 'projection') && !cand.touches && (q.residual ?? 0) <= 1.8) {
        softFallback = r;
      }
      if (!failed || failed.error !== 'unsure') failed = { error: 'unsure', corners: q.corners };
      continue;
    }
    return r;
  }
  if (softFallback) return softFallback;
  return failed || { error: 'no_card' };
}
