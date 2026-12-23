// Shared on-device card detection (QuadDet ONNX via onnxruntime-web SIMD WASM), exact 8-DOF
// homography warping, Laplacian sharpness check and cross-browser image decoding (used by both
// live-scan.js and lot-scan.js so both modes share one verified, battle-tested pipeline).

const DET_SIDE = 640;
let retryAfter = 0;
let ortState = 'idle'; // idle | loading | ready | failed
let ortSession = null;
let ortMod = null;
let detBuf = null;
const cvs = {};

// In a worker (scan-worker.js) there is no document: an OffscreenCanvas does the same job.
const newCanvas = (w, h) => (typeof document !== 'undefined' ? Object.assign(document.createElement('canvas'), { width: w, height: h }) : new OffscreenCanvas(w, h));
export function canvasOf(name, w, h) {
  let c = cvs[name];
  if (!c) c = cvs[name] = newCanvas(w, h);
  if (c.width !== w) c.width = w;
  if (c.height !== h) c.height = h;
  return c;
}

export const detectorState = () => ortState;

/** Which detector file to load: the one fine-tuned for small cards (FT_MODEL), unless this device
 * was switched back to the original one (open the scanner with ?detector=std; ?detector=ft
 * returns). A worker has no localStorage and is told by the page. */
export const FT_MODEL = 'detector-ft4.onnx';
export function detectorModel() {
  try {
    return localStorage.getItem('poke-detector') === 'std' ? 'detector.onnx' : FT_MODEL;
  } catch {
    return FT_MODEL;
  }
}
/** Where the card detector comes from: the model Spacesnaiper published (synced by the server, named by its
 * SHA-256; server/sdk-models.mjs) or the bundled file. The original detector (?detector=std) stays bundled. */
let detectorSourceInfo = { source: 'bundled', version: null };
export const detectorSource = () => detectorSourceInfo;
const SDK_MODEL_URL = /^\/sdk-models\/[0-9a-f]{64}\.onnx$/;
async function detectorUrl(model) {
  const bundled = '/assets/scan/' + (/^detector(-ft\d*)?\.onnx$/.test(model) ? model : 'detector.onnx');
  if (model !== FT_MODEL) return bundled;
  try {
    const res = await fetch('/api/scan/detector', { credentials: 'same-origin', signal: AbortSignal.timeout(3000) });
    const m = res.ok ? await res.json() : null;
    if (m?.source === 'spacesnaiper' && m.format === 'quaddet-v1' && SDK_MODEL_URL.test(m.url)) {
      detectorSourceInfo = { source: 'spacesnaiper', version: m.version || null };
      return m.url;
    }
  } catch {
    /* the bundled detector answers when the server cannot say */
  }
  return bundled;
}
export async function ensureLocalDetector(model = detectorModel()) {
  if (ortState === 'ready') return true;
  if (ortState === 'failed' && Date.now() < retryAfter) return false;
  if (ortState === 'loading') {
    // Wait briefly if another caller started loading.
    for (let i = 0; i < 40 && ortState === 'loading'; i++) await new Promise((r) => setTimeout(r, 150));
    return ortState === 'ready';
  }
  if (typeof WebAssembly === 'undefined') return (ortState = 'failed'), false;
  ortState = 'loading';
  try {
    const ort = await import('/assets/scan/ort.wasm.min.mjs');
    ort.env.wasm.wasmPaths = '/assets/scan/';
    // Single-threaded SIMD WASM works on every mobile browser without COOP/COEP headers.
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.simd = true;
    ortMod = ort;
    const url = await detectorUrl(model);
    const options = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
    try {
      ortSession = await ort.InferenceSession.create(url, options);
    } catch (err) {
      // A published model that does not load here must not leave the scanner without a detector.
      if (url.startsWith('/assets/scan/')) throw err;
      console.warn('Spacesnaiper detector failed to load, using the bundled one', err?.message || err);
      detectorSourceInfo = { source: 'bundled', version: null };
      ortSession = await ort.InferenceSession.create('/assets/scan/' + FT_MODEL, options);
    }
    ortState = 'ready';
    return true;
  } catch (err) {
    retryAfter = Date.now() + 30000;
    console.warn('local detector unavailable, falling back', err?.message || err);
    ortState = 'failed';
    return false;
  }
}

export const centre = (pts) => [
  pts.reduce((a, p) => a + p[0], 0) / pts.length,
  pts.reduce((a, p) => a + p[1], 0) / pts.length,
];

/** Decodes QuadDet [1, 15, H/4, W/4] output into normalized [0..1] card quads with NMS. */
export function decodeQuadDet(data, h4, w4, nw, nh, aspect, conf = 0.28) {
  const STRIDE = 4;
  const plane = h4 * w4;
  const peaks = [];
  const off12 = 12 * plane,
    off13 = 13 * plane,
    off14 = 14 * plane;
  for (let y = 0; y < h4; y++) {
    const row = y * w4;
    for (let x = 0; x < w4; x++) {
      const idx = row + x;
      const sc = data[off12 + idx];
      if (sc > 0.1) peaks.push([(x + 0.5 + data[off13 + idx]) * STRIDE, (y + 0.5 + data[off14 + idx]) * STRIDE, sc]);
    }
  }
  const hits = [];
  for (let y = 0; y < h4; y++) {
    const row = y * w4;
    for (let x = 0; x < w4; x++) {
      const idx = row + x;
      const sc = data[idx];
      if (sc > conf) hits.push([sc, x, y, idx]);
    }
  }
  hits.sort((a, b) => b[0] - a[0]);
  const kept = [];
  // Several peaks may belong to one card; an open binder or a web page can show 40 cards and more.
  for (const [score, x, y, idx] of hits.slice(0, 240)) {
    const cx = (x + 0.5 + data[plane + idx]) * STRIDE;
    const cy = (y + 0.5 + data[2 * plane + idx]) * STRIDE;
    const r2 = Math.max(-4, Math.min(8, data[3 * plane + idx]));
    const size = Math.exp(r2) * STRIDE;
    const q = [];
    for (let k = 0; k < 4; k++) {
      let px = cx + data[(4 + 2 * k) * plane + idx] * size;
      let py = cy + data[(5 + 2 * k) * plane + idx] * size;
      let bestSc = -1,
        bx = px,
        by = py;
      const rad = 0.08 * size;
      for (let p = 0; p < peaks.length; p++) {
        const pk = peaks[p];
        if (Math.hypot(pk[0] - px, pk[1] - py) <= rad && pk[2] > bestSc) {
          bestSc = pk[2];
          bx = pk[0];
          by = pk[1];
        }
      }
      q.push([Math.max(0, Math.min(1, bx / nw)), Math.max(0, Math.min(1, by / nh))]);
    }
    const c = centre(q);
    const side = (a, b) => Math.hypot((a[0] - b[0]) * aspect, a[1] - b[1]) / aspect;
    const s0 = side(q[0], q[1]),
      s1 = side(q[1], q[2]),
      s2 = side(q[0], q[3]);
    const minSide = Math.min(s0, s1);
    if (minSide < 0.03) continue;
    if (kept.some((k) => Math.hypot((c[0] - k.c[0]) * aspect, c[1] - k.c[1]) / aspect < 0.35 * minSide)) continue;
    kept.push({ corners: q, c, size: Math.max(s0, s1, s2), score });
  }
  return kept;
}

/** Runs on-device QuadDet on a <video> or <canvas> source; returns null on failure so caller can fall back. */
/** side = longer side of the model input: 640 for cards held close, 960 for small cards far away
 * (the model was trained for 1280; at 640 it misses cards smaller than about a fifth of the frame). */
export async function detectOnDevice(source, srcW, srcH, conf = 0.28, side = DET_SIDE) {
  if (!ortSession || !ortMod) return null;
  const vw = srcW || source.videoWidth || source.width;
  const vh = srcH || source.videoHeight || source.height;
  if (!vw || !vh) return null;
  try {
    const gain = side / Math.max(vw, vh);
    const nw = Math.round(vw * gain),
      nh = Math.round(vh * gain);
    const cw = Math.ceil(nw / 32) * 32,
      ch = Math.ceil(nh / 32) * 32;
    const c = canvasOf('det', cw, ch);
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = 'rgb(114,114,114)';
    ctx.fillRect(0, 0, cw, ch);
    ctx.drawImage(source, 0, 0, nw, nh);
    const rgba = ctx.getImageData(0, 0, cw, ch).data;
    const plane = cw * ch;
    if (!detBuf || detBuf.length !== 3 * plane) detBuf = new Float32Array(3 * plane);
    const inv = 1 / 255;
    for (let i = 0, j = 0; i < plane; i++, j += 4) {
      detBuf[i] = rgba[j] * inv;
      detBuf[plane + i] = rgba[j + 1] * inv;
      detBuf[2 * plane + i] = rgba[j + 2] * inv;
    }
    const input = new ortMod.Tensor('float32', detBuf, [1, 3, ch, cw]);
    const res = await ortSession.run({ image: input });
    const out = res.out || Object.values(res)[0];
    if (!out?.data || out.dims?.length !== 4 || out.dims[1] < 15) return null;
    return decodeQuadDet(out.data, out.dims[2], out.dims[3], nw, nh, vw / vh, conf);
  } catch (err) {
    console.warn('detectOnDevice error', err?.message || err);
    return null;
  }
}

/** Orders 4 normalized [0..1] corners into upright-most portrait [TL, TR, BR, BL] in pixel space. */
export function portraitQuad(corners, W, H) {
  const pts = corners.map(([x, y]) => [x * W, y * H]);
  const [cx, cy] = centre(pts);
  pts.sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
  const roll = (k) => [pts[k % 4], pts[(k + 1) % 4], pts[(k + 2) % 4], pts[(k + 3) % 4]];
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const e0 = (dist(pts[0], pts[1]) + dist(pts[2], pts[3])) * 0.5;
  const e1 = (dist(pts[0], pts[3]) + dist(pts[1], pts[2])) * 0.5;
  const pair = e0 <= e1 ? [roll(0), roll(2)] : [roll(1), roll(3)];
  pair.sort((a, b) => a[0][1] + a[1][1] - (b[0][1] + b[1][1]));
  return pair[0];
}

function solveHomography(w, h, q) {
  const dst = [
    [0, 0],
    [w, 0],
    [w, h],
    [0, h],
  ];
  const A = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = dst[i],
      [u, v] = q[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u]);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  for (let i = 0; i < 8; i++) {
    let piv = i;
    for (let r = i + 1; r < 8; r++) if (Math.abs(A[r][i]) > Math.abs(A[piv][i])) piv = r;
    if (Math.abs(A[piv][i]) < 1e-9) return null;
    [A[i], A[piv]] = [A[piv], A[i]];
    const div = A[i][i];
    for (let c = i; c < 9; c++) A[i][c] /= div;
    for (let r = 0; r < 8; r++) {
      if (r === i) continue;
      const f = A[r][i];
      for (let c = i; c < 9; c++) A[r][c] -= f * A[i][c];
    }
  }
  return A.map((row) => row[8]);
}

/** Exact bilinear perspective warp of quad q from source canvas into (w, h). */
export function warpQuad(srcCanvas, q, w, h, slot = null) {
  const H = solveHomography(w, h, q);
  if (!H) return null;
  const sw = srcCanvas.width,
    sh = srcCanvas.height;
  const xs = q.map((p) => p[0]),
    ys = q.map((p) => p[1]);
  const x0 = Math.max(0, Math.floor(Math.min(...xs)) - 2);
  const y0 = Math.max(0, Math.floor(Math.min(...ys)) - 2);
  const x1 = Math.min(sw, Math.ceil(Math.max(...xs)) + 2);
  const y1 = Math.min(sh, Math.ceil(Math.max(...ys)) + 2);
  const rw = x1 - x0,
    rh = y1 - y0;
  if (rw < 16 || rh < 16) return null;
  const src = srcCanvas.getContext('2d', { willReadFrequently: true }).getImageData(x0, y0, rw, rh).data;
  const out = slot ? canvasOf(slot, w, h) : newCanvas(w, h);
  const ctx = out.getContext('2d', { willReadFrequently: true });
  const img = ctx.createImageData(w, h);
  const dst = img.data;
  const [h0, h1, h2, h3, h4, h5, h6, h7] = H;
  for (let y = 0; y < h; y++) {
    const a0 = h1 * y + h2,
      a1 = h4 * y + h5,
      a2 = h7 * y + 1;
    let di = y * w * 4;
    for (let x = 0; x < w; x++, di += 4) {
      const den = h6 * x + a2;
      const sx = (h0 * x + a0) / den - x0;
      const sy = (h3 * x + a1) / den - y0;
      const ix = sx | 0,
        iy = sy | 0;
      if (ix >= 0 && iy >= 0 && ix < rw - 1 && iy < rh - 1) {
        const fx = sx - ix,
          fy = sy - iy,
          i00 = (iy * rw + ix) * 4,
          i10 = i00 + 4,
          i01 = i00 + rw * 4,
          i11 = i01 + 4;
        const w00 = (1 - fx) * (1 - fy),
          w10 = fx * (1 - fy),
          w01 = (1 - fx) * fy,
          w11 = fx * fy;
        dst[di] = src[i00] * w00 + src[i10] * w10 + src[i01] * w01 + src[i11] * w11;
        dst[di + 1] = src[i00 + 1] * w00 + src[i10 + 1] * w10 + src[i01 + 1] * w01 + src[i11 + 1] * w11;
        dst[di + 2] = src[i00 + 2] * w00 + src[i10 + 2] * w10 + src[i01 + 2] * w01 + src[i11 + 2] * w11;
        dst[di + 3] = 255;
      }
    }
  }
  ctx.putImageData(img, 0, 0);
  return out;
}

/** Fast Laplacian variance sharpness check on a warped card crop (rejects motion blur). */
export function sharpness(cropCanvas) {
  const w = cropCanvas.width,
    h = cropCanvas.height;
  const d = cropCanvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
  const luma = (x, y) => {
    const i = (y * w + x) * 4;
    return d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
  };
  let sum = 0,
    sum2 = 0,
    n = 0;
  for (let y = 8; y < h - 8; y += 6) {
    for (let x = 8; x < w - 8; x += 6) {
      const v = 4 * luma(x, y) - luma(x - 2, y) - luma(x + 2, y) - luma(x, y - 2) - luma(x, y + 2);
      sum += v;
      sum2 += v * v;
      n++;
    }
  }
  const mean = sum / (n || 1);
  return sum2 / (n || 1) - mean * mean;
}

/** Cross-browser image file loader with EXIF orientation support and <img> fallback for older Safari. */
export async function decodeImageFile(file, maxSide = 1600) {
  let source = null,
    w = 0,
    h = 0,
    cleanup = () => {};
  try {
    if (typeof createImageBitmap === 'function') {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => createImageBitmap(file));
      source = bmp;
      w = bmp.width;
      h = bmp.height;
      cleanup = () => bmp.close?.();
    }
  } catch {
    source = null;
  }
  if (!source) {
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('invalid_image'));
        el.src = url;
      });
      source = img;
      w = img.naturalWidth || img.width;
      h = img.naturalHeight || img.height;
      cleanup = () => URL.revokeObjectURL(url);
    } catch (err) {
      URL.revokeObjectURL(url);
      throw err;
    }
  }
  try {
    if (!w || !h) throw new Error('invalid_image');
    const k = Math.min(1, maxSide / Math.max(w, h));
    const out = document.createElement('canvas');
    out.width = Math.max(1, Math.round(w * k));
    out.height = Math.max(1, Math.round(h * k));
    out.getContext('2d').drawImage(source, 0, 0, out.width, out.height);
    return out;
  } finally {
    cleanup();
  }
}

/* ---------- Detector worker (public/scan-worker.js) ---------- */
let det = null; // { state: 'loading' | 'ready' | 'failed', worker, pending: Map(id → resolve), seq }
/** The detector worker (scan-worker.js), shared by the live view and the grading camera: one
 * model in memory. state 'ready' once the model has loaded there; 'failed' = run on the page. */
export function detWorker() {
  if (det) return det;
  det = { state: 'failed', worker: null, pending: new Map(), seq: 1 };
  if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap !== 'function') return det;
  const fail = () => {
    det.state = 'failed';
    for (const done of det.pending.values()) done({ error: 'worker' });
    det.pending.clear();
    det.worker?.terminate();
  };
  try {
    det.worker = new Worker('/scan-worker.js', { type: 'module' });
    det.state = 'loading';
    det.worker.onmessage = (ev) => {
      const m = ev.data;
      if (m.type === 'init') return m.ok ? void (det.state = 'ready') : fail();
      const done = det.pending.get(m.id);
      if (done) det.pending.delete(m.id), done(m);
    };
    det.worker.onerror = fail;
    det.worker.onmessageerror = fail;
    det.worker.postMessage({ type: 'init', id: 0, model: detectorModel() });
  } catch {
    fail();
  }
  return det;
}
/** One request to the worker; resolves with its answer ({ error } when the worker died or was slow). */
export function askWorker(msg, transfer = [], timeout = 8000) {
  return new Promise((ok) => {
    const id = det.seq++;
    const timer = setTimeout(() => det.pending.delete(id) && ok({ error: 'timeout' }), timeout);
    det.pending.set(id, (m) => (clearTimeout(timer), ok(m)));
    det.worker.postMessage({ ...msg, id }, transfer);
  });
}
