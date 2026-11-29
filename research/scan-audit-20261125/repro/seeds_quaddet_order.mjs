// One-off read-only experiment: which cyclic corner order does QuadDet (public/assets/scan/detector.onnx)
// give for the same card at different in-plane rotations? Uses the project's own decodeQuadDet.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const ROOT = '/Users/coinmandeer/WORK/AI-PROJECTS/_FINALS/POKEMON-COLLECTOR/public';
const HERE = new URL('.', import.meta.url).pathname;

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

/** Frame nw x nh (RGB) with the card (cw x chh px, centre cx,cy) rotated by deg; returns frame and canonical corners. */
function scene(card, nw, nh, { cx, cy, cardW, deg, bg = [96, 74, 52], seed = 1 }) {
  const cardH = (cardW * card.h) / card.w;
  const th = (deg * Math.PI) / 180;
  const cos = Math.cos(th),
    sin = Math.sin(th);
  const out = new Uint8Array(nw * nh * 3);
  let s = seed >>> 0;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296 - 0.5) * 14;
  for (let y = 0; y < nh; y++)
    for (let x = 0; x < nw; x++) {
      const dx = x + 0.5 - cx,
        dy = y + 0.5 - cy;
      // inverse rotation into card space
      const u = (dx * cos + dy * sin) / cardW + 0.5,
        v = (-dx * sin + dy * cos) / cardH + 0.5;
      const o = (y * nw + x) * 3;
      if (u >= 0 && u < 1 && v >= 0 && v < 1) {
        const sx = Math.min(card.w - 1, Math.floor(u * card.w)),
          sy = Math.min(card.h - 1, Math.floor(v * card.h));
        const i = (sy * card.w + sx) * 3;
        out[o] = card.rgb[i];
        out[o + 1] = card.rgb[i + 1];
        out[o + 2] = card.rgb[i + 2];
      } else {
        const n = rnd();
        out[o] = Math.max(0, Math.min(255, bg[0] + n));
        out[o + 1] = Math.max(0, Math.min(255, bg[1] + n));
        out[o + 2] = Math.max(0, Math.min(255, bg[2] + n));
      }
    }
  const corner = (a, b) => [(cx + a * cardW * cos - b * cardH * sin) / nw, (cy + a * cardW * sin + b * cardH * cos) / nh];
  // canonical card corners: TL, TR, BR, BL of the PRINTED card
  return { rgb: out, canon: [corner(-0.5, -0.5), corner(0.5, -0.5), corner(0.5, 0.5), corner(-0.5, 0.5)] };
}

const ort = await import(pathToFileURL(ROOT + '/assets/scan/ort.wasm.min.mjs').href);
ort.env.wasm.numThreads = 1;
ort.env.wasm.simd = true;
ort.env.wasm.wasmPaths = pathToFileURL(ROOT + '/assets/scan/').href;
try {
  ort.env.wasm.wasmBinary = fs.readFileSync(ROOT + '/assets/scan/ort-wasm-simd-threaded.wasm');
} catch {}
const session = await ort.InferenceSession.create(new Uint8Array(fs.readFileSync(ROOT + '/assets/scan/detector.onnx')), {
  executionProviders: ['wasm'],
  graphOptimizationLevel: 'all',
});
const { decodeQuadDet } = await import(pathToFileURL(ROOT + '/scan-detect.js').href);

async function detect(frame, nw, nh, aspect) {
  const cw = Math.ceil(nw / 32) * 32,
    ch = Math.ceil(nh / 32) * 32;
  const plane = cw * ch;
  const buf = new Float32Array(3 * plane).fill(114 / 255);
  for (let y = 0; y < nh; y++)
    for (let x = 0; x < nw; x++) {
      const i = y * cw + x,
        j = (y * nw + x) * 3;
      buf[i] = frame[j] / 255;
      buf[plane + i] = frame[j + 1] / 255;
      buf[2 * plane + i] = frame[j + 2] / 255;
    }
  const t0 = performance.now();
  const res = await session.run({ image: new ort.Tensor('float32', buf, [1, 3, ch, cw]) });
  const ms = performance.now() - t0;
  const out = res.out || Object.values(res)[0];
  return { quads: decodeQuadDet(out.data, out.dims[2], out.dims[3], nw, nh, aspect, 0.28), ms, dims: out.dims };
}

const NAMES = ['TL', 'TR', 'BR', 'BL'];
function label(corners, canon, aspect) {
  return corners
    .map((p) => {
      let best = 0,
        bd = Infinity;
      canon.forEach((c, i) => {
        const d = Math.hypot((p[0] - c[0]) * aspect, p[1] - c[1]);
        if (d < bd) (bd = d), (best = i);
      });
      return NAMES[best] + (bd > 0.05 ? '?' : '');
    })
    .join(' ');
}

const files = process.argv.slice(2).length ? process.argv.slice(2) : [HERE + 'card1.bmp'];
const nw = 360,
  nh = 640,
  aspect = nw / nh;
for (const file of files) {
  const card = readBmp(file);
  console.log('\n== ' + file.split('/').pop() + ' (' + card.w + 'x' + card.h + ') frame ' + nw + 'x' + nh);
  const degs = [0, 10, 20, 30, 40, 42, 44, 45, 46, 48, 50, 60, 70, 80, 90, 100, 120, 135, 150, 170, 180, 190, 225, 270, 315, 350];
  for (const deg of degs) {
    const sc = scene(card, nw, nh, { cx: 180, cy: 320, cardW: 150, deg });
    const { quads, ms, dims } = await detect(sc.rgb, nw, nh, aspect);
    const q = quads[0];
    console.log(
      String(deg).padStart(4) + '°  n=' + quads.length + '  ' + (q ? label(q.corners, sc.canon, aspect) + '  score=' + q.score.toFixed(2) : '(none)') + '  ' + ms.toFixed(0) + ' ms  dims=' + dims.join('x'),
    );
  }
  // Jitter at a fixed ambiguous angle: same card, tiny position/angle noise as from a hand-held phone.
  for (const base of [45, 135, 0, 90]) {
    const seen = {};
    for (let i = 0; i < 16; i++) {
      const sc = scene(card, nw, nh, { cx: 180 + Math.sin(i * 1.7) * 3, cy: 320 + Math.cos(i * 2.3) * 3, cardW: 150 + Math.sin(i) * 2, deg: base + Math.sin(i * 0.9) * 1.5, seed: i + 7 });
      const { quads } = await detect(sc.rgb, nw, nh, aspect);
      const k = quads[0] ? label(quads[0].corners, sc.canon, aspect) : '(none)';
      seen[k] = (seen[k] || 0) + 1;
    }
    console.log('jitter around ' + base + '°:', JSON.stringify(seen));
  }
}
