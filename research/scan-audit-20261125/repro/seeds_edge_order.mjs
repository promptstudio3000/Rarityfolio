// One-off read-only experiment: corner-order stability of the JS edge fallback (detectCards/minRect in
// public/live-scan.js) across consecutive, slightly jittered frames, and the effect of the tracker's
// index-by-index EMA blend (live-scan.js track(), line ~370) on the quad.
import fs from 'node:fs';

const SRC = '/Users/coinmandeer/WORK/AI-PROJECTS/_FINALS/POKEMON-COLLECTOR/public/live-scan.js';
const HERE = new URL('.', import.meta.url).pathname;
const text = fs.readFileSync(SRC, 'utf8');
const from = text.indexOf('export function detectCards');
if (from < 0) throw new Error('detectCards not found');
const code = text.slice(from).replace('export function detectCards', 'function detectCards');
const detectCards = new Function(code + '\nreturn detectCards;')();

function readBmp(path) {
  const b = fs.readFileSync(path);
  const off = b.readUInt32LE(10);
  const w = b.readInt32LE(18);
  let h = b.readInt32LE(22);
  const bpp = b.readUInt16LE(28);
  const topDown = h < 0;
  h = Math.abs(h);
  const bytes = bpp / 8;
  const stride = Math.ceil((w * bytes) / 4) * 4;
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    const sy = topDown ? y : h - 1 - y;
    for (let x = 0; x < w; x++) {
      const i = off + sy * stride + x * bytes;
      rgb[(y * w + x) * 3] = b[i + 2];
      rgb[(y * w + x) * 3 + 1] = b[i + 1];
      rgb[(y * w + x) * 3 + 2] = b[i];
    }
  }
  return { w, h, rgb };
}

function scene(card, nw, nh, { cx, cy, cardW, deg, bg = [40, 44, 52], seed = 1 }) {
  const cardH = (cardW * card.h) / card.w;
  const th = (deg * Math.PI) / 180;
  const cos = Math.cos(th),
    sin = Math.sin(th);
  const data = new Uint8ClampedArray(nw * nh * 4);
  let s = seed >>> 0;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296 - 0.5) * 8;
  for (let y = 0; y < nh; y++)
    for (let x = 0; x < nw; x++) {
      const dx = x + 0.5 - cx,
        dy = y + 0.5 - cy;
      const u = (dx * cos + dy * sin) / cardW + 0.5,
        v = (-dx * sin + dy * cos) / cardH + 0.5;
      const o = (y * nw + x) * 4;
      if (u >= 0 && u < 1 && v >= 0 && v < 1) {
        const sx = Math.min(card.w - 1, Math.floor(u * card.w)),
          sy = Math.min(card.h - 1, Math.floor(v * card.h));
        const i = (sy * card.w + sx) * 3;
        data[o] = card.rgb[i];
        data[o + 1] = card.rgb[i + 1];
        data[o + 2] = card.rgb[i + 2];
      } else {
        const n = rnd();
        data[o] = bg[0] + n;
        data[o + 1] = bg[1] + n;
        data[o + 2] = bg[2] + n;
      }
      data[o + 3] = 255;
    }
  const corner = (a, b) => [(cx + a * cardW * cos - b * cardH * sin) / nw, (cy + a * cardW * sin + b * cardH * cos) / nh];
  return { img: { width: nw, height: nh, data }, canon: [corner(-0.5, -0.5), corner(0.5, -0.5), corner(0.5, 0.5), corner(-0.5, 0.5)] };
}

const NAMES = ['TL', 'TR', 'BR', 'BL'];
const label = (corners, canon, aspect) =>
  corners
    .map((p) => {
      let best = 0,
        bd = Infinity;
      canon.forEach((c, i) => {
        const d = Math.hypot((p[0] - c[0]) * aspect, p[1] - c[1]);
        if (d < bd) (bd = d), (best = i);
      });
      return NAMES[best];
    })
    .join(' ');
const area = (q, nw, nh) => {
  let a = 0;
  for (let i = 0; i < 4; i++) {
    const p = q[i],
      n = q[(i + 1) % 4];
    a += p[0] * nw * (n[1] * nh) - n[0] * nw * (p[1] * nh);
  }
  return Math.abs(a) / 2;
};

const card = readBmp(process.argv[2] || HERE + 'card1.bmp');
const nw = 360,
  nh = 640,
  aspect = nw / nh;
for (const base of [0, 8, 25, 90]) {
  const orders = {};
  let shifts = 0,
    prevLabel = null,
    found = 0;
  let tracked = null;
  const ratios = [];
  const N = 40;
  for (let i = 0; i < N; i++) {
    // hand-held jitter: +-2 px position, +-1 deg rotation, +-1.5 px size
    const sc = scene(card, nw, nh, { cx: 180 + Math.sin(i * 1.7) * 2, cy: 320 + Math.cos(i * 2.3) * 2, cardW: 150 + Math.sin(i) * 1.5, deg: base + Math.sin(i * 0.9) * 1, seed: i + 3 });
    const out = detectCards(sc.img);
    if (!out.length) {
      prevLabel = null;
      continue;
    }
    found++;
    const q = out.sort((a, b) => b.size - a.size)[0];
    const l = label(q.corners, sc.canon, aspect);
    orders[l] = (orders[l] || 0) + 1;
    if (prevLabel && prevLabel !== l) shifts++;
    prevLabel = l;
    // tracker blend exactly as live-scan.js:370
    tracked = tracked ? tracked.map((p, k) => [p[0] * 0.35 + q.corners[k][0] * 0.65, p[1] * 0.35 + q.corners[k][1] * 0.65]) : q.corners;
    ratios.push(area(tracked, nw, nh) / area(sc.canon, nw, nh));
  }
  const bad = ratios.filter((r) => r < 0.8).length;
  console.log(
    'base ' + base + '°: detected ' + found + '/' + N + ', orders ' + JSON.stringify(orders) + ', order changes between consecutive frames: ' + shifts + ', tracked-quad area/true area: min ' + Math.min(...ratios).toFixed(2) + ', frames with <0.8: ' + bad + '/' + ratios.length,
  );
}
