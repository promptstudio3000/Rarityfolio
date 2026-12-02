// LabMasking · Off-main-thread salient object segmentation worker (U²-Netp ONNX via vendored ORT).
// Architecture notes live in the LabMasking engineering blueprint (designed to port cleanly to Spacesnaiper).
//
// Protocol:
//   → { type: 'init', id }
//   ← { type: 'init', id, ok, backend, error? }
//   → { type: 'segment', id, bitmap, focus?: { x, y } | null, threshold?: number, closeHoles?: boolean }
//   ← { type: 'segment', id, width, height, alpha: ArrayBuffer, bbox, ms, backend }
//
// Key quality decisions:
//  1. Aspect-preserving 320×320 letterbox with ImageNet-mean grey padding (avoids geometry distortion).
//  2. Runs ONLY the primary fused saliency head (outputNames[0]), skipping the 6 auxiliary heads.
//  3. Optional tap-to-focus connected-component isolation: locks onto the tapped subject and suppresses clutter.
//  4. Optional 3×3 morphological closing fills pinholes inside glossy LEGO / metallic surfaces.

const MODEL_SIDE = 320;
const MODEL_URL = '/assets/scan/u2netp.onnx';
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];
// Neutral padding corresponding to 0.0 after ImageNet normalization
const PAD_STYLE = 'rgb(124,116,104)';

let ort = null;
let session = null;
let backend = 'none';
let webgpuReason = '';
let inputName = 'input.1';
let outputName = '1959';

const inputData = new Float32Array(3 * MODEL_SIDE * MODEL_SIDE);
let prepCanvas = null;
let prepCtx = null;

function ensurePrepCanvas() {
  if (!prepCanvas) {
    prepCanvas = new OffscreenCanvas(MODEL_SIDE, MODEL_SIDE);
    prepCtx = prepCanvas.getContext('2d', { willReadFrequently: true });
  }
  return prepCtx;
}

async function initModel() {
  if (session) return { ok: true, backend, webgpuReason };
  if (typeof WebAssembly === 'undefined') return { ok: false, backend: 'none', error: 'no_wasm' };
  try {
    const hasGpuApi = typeof navigator !== 'undefined' && typeof navigator.gpu?.requestAdapter === 'function';
    const gpuAdapter = hasGpuApi ? await navigator.gpu.requestAdapter().catch(() => null) : null;
    if (!hasGpuApi) webgpuReason = 'no_navigator_gpu_in_worker';
    else if (!gpuAdapter) webgpuReason = 'no_gpu_adapter';

    if (gpuAdapter) {
      try {
        const ortGpu = await import('/assets/scan/ort.webgpu.min.mjs');
        ortGpu.env.wasm.wasmPaths = '/assets/scan/';
        ortGpu.env.wasm.simd = true;
        ortGpu.env.wasm.numThreads = 1;
        session = await ortGpu.InferenceSession.create(MODEL_URL, {
          executionProviders: ['webgpu'],
          graphOptimizationLevel: 'all',
        });
        ort = ortGpu;
        backend = 'webgpu';
        webgpuReason = '';
      } catch (err) {
        webgpuReason = String(err?.message || err || 'webgpu_create_failed').slice(0, 120);
        session = null;
      }
    }
    if (!session) {
      ort = await import('/assets/scan/ort.wasm.min.mjs');
      ort.env.wasm.wasmPaths = '/assets/scan/';
      ort.env.wasm.simd = true;
      ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 2) : 1;
      session = await ort.InferenceSession.create(MODEL_URL, {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'all',
      });
      backend = 'wasm';
    }
    inputName = session.inputNames[0] || inputName;
    outputName = session.outputNames[0] || outputName;
    return { ok: true, backend, webgpuReason };
  } catch (err) {
    return { ok: false, backend: 'none', error: String(err?.message || err) };
  }
}

/**
 * Isolates only the connected foreground component containing (or nearest to) the user's tap point.
 * Coordinates fx, fy are normalized [0, 1] inside the active cropped region (w × h).
 */
function isolateTappedComponent(mask, w, h, fx, fy) {
  const tx = Math.max(0, Math.min(w - 1, Math.round(fx * (w - 1))));
  const ty = Math.max(0, Math.min(h - 1, Math.round(fy * (h - 1))));
  const binaryThr = 90; // ~0.35 probability

  // Find seed: start at tap, or spiral out up to 24px to find the closest foreground pixel
  let seedIdx = -1;
  if (mask[ty * w + tx] >= binaryThr) {
    seedIdx = ty * w + tx;
  } else {
    outer: for (let r = 1; r <= 24; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
          const nx = tx + dx,
            ny = ty + dy;
          if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
          const idx = ny * w + nx;
          if (mask[idx] >= binaryThr) {
            seedIdx = idx;
            break outer;
          }
        }
      }
    }
  }
  if (seedIdx < 0) return mask;

  // BFS flood-fill over 4-connected foreground region (with low hysteresis threshold 45 for soft fringes)
  const keep = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0,
    tail = 0;
  keep[seedIdx] = 1;
  queue[tail++] = seedIdx;
  while (head < tail) {
    const idx = queue[head++];
    const x = idx % w;
    const y = (idx - x) / w;
    if (x > 0) {
      const n = idx - 1;
      if (!keep[n] && mask[n] >= 42) {
        keep[n] = 1;
        queue[tail++] = n;
      }
    }
    if (x + 1 < w) {
      const n = idx + 1;
      if (!keep[n] && mask[n] >= 42) {
        keep[n] = 1;
        queue[tail++] = n;
      }
    }
    if (y > 0) {
      const n = idx - w;
      if (!keep[n] && mask[n] >= 42) {
        keep[n] = 1;
        queue[tail++] = n;
      }
    }
    if (y + 1 < h) {
      const n = idx + w;
      if (!keep[n] && mask[n] >= 42) {
        keep[n] = 1;
        queue[tail++] = n;
      }
    }
  }

  // Dilate kept region by 2px so soft anti-aliased fringes survive untouched
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (keep[i]) {
        out[i] = mask[i];
      } else if (mask[i] > 8) {
        let near = false;
        for (let dy = -2; dy <= 2 && !near; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= h) continue;
          for (let dx = -2; dx <= 2; dx++) {
            const nx = x + dx;
            if (nx >= 0 && nx < w && keep[ny * w + nx]) {
              near = true;
              break;
            }
          }
        }
        if (near) out[i] = mask[i];
      }
    }
  }
  return out;
}

/** Lightweight 3×3 morphological close (dilate → erode) to fill tiny pinholes on specular surfaces. */
function morphClose(src, w, h) {
  const dil = new Uint8Array(w * h);
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - 1),
      y1 = Math.min(h - 1, y + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - 1),
        x1 = Math.min(w - 1, x + 1);
      let m = 0;
      for (let yy = y0; yy <= y1; yy++) {
        const row = yy * w;
        for (let xx = x0; xx <= x1; xx++) {
          const v = src[row + xx];
          if (v > m) m = v;
        }
      }
      dil[y * w + x] = m;
    }
  }
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - 1),
      y1 = Math.min(h - 1, y + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - 1),
        x1 = Math.min(w - 1, x + 1);
      let m = 255;
      for (let yy = y0; yy <= y1; yy++) {
        const row = yy * w;
        for (let xx = x0; xx <= x1; xx++) {
          const v = dil[row + xx];
          if (v < m) m = v;
        }
      }
      out[y * w + x] = m;
    }
  }
  return out;
}

async function segmentFrame(m) {
  const { id, epoch = 0, bitmap, focus = null, threshold = 0.5, closeHoles = true } = m;
  try {
    if (!session) {
      const init = await initModel();
      if (!init.ok) {
        bitmap?.close?.();
        self.postMessage({ type: 'segment', id, epoch, error: init.error || 'init_failed' });
        return;
      }
    }
    const t0 = performance.now();
    const sw = bitmap.width;
    const sh = bitmap.height;

    // Aspect-preserving letterbox into 320×320
    const scale = Math.min(MODEL_SIDE / sw, MODEL_SIDE / sh);
    const rw = Math.max(1, Math.round(sw * scale));
    const rh = Math.max(1, Math.round(sh * scale));
    const ox = Math.floor((MODEL_SIDE - rw) / 2);
    const oy = Math.floor((MODEL_SIDE - rh) / 2);

    const ctx = ensurePrepCanvas();
    ctx.fillStyle = PAD_STYLE;
    ctx.fillRect(0, 0, MODEL_SIDE, MODEL_SIDE);
    ctx.drawImage(bitmap, 0, 0, sw, sh, ox, oy, rw, rh);
    bitmap.close?.();

    const rgba = ctx.getImageData(0, 0, MODEL_SIDE, MODEL_SIDE).data;
    const plane = MODEL_SIDE * MODEL_SIDE;
    const inv255 = 1 / 255;
    for (let i = 0, p = 0; i < plane; i++, p += 4) {
      inputData[i] = (rgba[p] * inv255 - MEAN[0]) / STD[0];
      inputData[plane + i] = (rgba[p + 1] * inv255 - MEAN[1]) / STD[1];
      inputData[2 * plane + i] = (rgba[p + 2] * inv255 - MEAN[2]) / STD[2];
    }

    const tensor = new ort.Tensor('float32', inputData, [1, 3, MODEL_SIDE, MODEL_SIDE]);
    const results = await session.run({ [inputName]: tensor }, [outputName]);
    const raw = results[outputName].data;

    // Crop active letterboxed region and normalize dynamically
    let maxVal = 0.001;
    for (let y = 0; y < rh; y++) {
      const row = (oy + y) * MODEL_SIDE + ox;
      for (let x = 0; x < rw; x++) {
        const v = raw[row + x];
        if (v > maxVal) maxVal = v;
      }
    }
    // Avoid amplifying pure background noise when no salient object is present
    const normMax = Math.max(maxVal, 0.35);
    // Soft S-curve around `threshold` preserves anti-aliased semi-transparent fringes
    const lo = Math.max(0.02, threshold - 0.24);
    const hi = Math.min(0.98, threshold + 0.22);
    const span = Math.max(0.05, hi - lo);

    let alpha = new Uint8Array(rw * rh);
    for (let y = 0; y < rh; y++) {
      const srcRow = (oy + y) * MODEL_SIDE + ox;
      const dstRow = y * rw;
      for (let x = 0; x < rw; x++) {
        const p = raw[srcRow + x] / normMax;
        const t = Math.max(0, Math.min(1, (p - lo) / span));
        // Smoothstep for cleaner alpha ramp
        const smooth = t * t * (3 - 2 * t);
        alpha[dstRow + x] = Math.round(smooth * 255);
      }
    }

    if (closeHoles) alpha = morphClose(alpha, rw, rh);
    if (focus && typeof focus.x === 'number' && typeof focus.y === 'number') {
      alpha = isolateTappedComponent(alpha, rw, rh, focus.x, focus.y);
    }

    // Compute foreground bounding box, centroid, mask crispness & Sobel edge-lock alignment
    let minX = rw,
      minY = rh,
      maxX = -1,
      maxY = -1,
      fgCount = 0,
      decisiveFg = 0,
      fuzzyBand = 0,
      sumX = 0,
      sumY = 0;

    const luma = new Float32Array(rw * rh);
    for (let y = 0; y < rh; y++) {
      const srcRow = (oy + y) * MODEL_SIDE + ox;
      const dstRow = y * rw;
      for (let x = 0; x < rw; x++) {
        const p = (srcRow + x) * 4;
        luma[dstRow + x] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
        const a = alpha[dstRow + x];
        if (a >= 128) {
          fgCount++;
          sumX += x;
          sumY += y;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
        if (a >= 215) decisiveFg++;
        else if (a >= 45) fuzzyBand++;
      }
    }

    // Measure how many mask boundary pixels align with real Sobel edges in the image
    let borderTotal = 0;
    let borderLocked = 0;
    const sobelAt = (x, y) => {
      const xm = x - 1, xp = x + 1, ym = (y - 1) * rw, y0 = y * rw, yp = (y + 1) * rw;
      const gx =
        -luma[ym + xm] + luma[ym + xp]
        - 2 * luma[y0 + xm] + 2 * luma[y0 + xp]
        - luma[yp + xm] + luma[yp + xp];
      const gy =
        -luma[ym + xm] - 2 * luma[ym + x] - luma[ym + xp]
        + luma[yp + xm] + 2 * luma[yp + x] + luma[yp + xp];
      return Math.hypot(gx, gy) * 0.25;
    };

    for (let y = 2; y < rh - 2; y++) {
      const row = y * rw;
      for (let x = 2; x < rw - 2; x++) {
        const a = alpha[row + x];
        if (a < 128) continue;
        // Boundary pixel: foreground touching background
        if (alpha[row + x - 1] < 128 || alpha[row + x + 1] < 128 || alpha[row - rw + x] < 128 || alpha[row + rw + x] < 128) {
          borderTotal++;
          // Check peak visual edge within a 2px neighborhood
          let bestEdge = 0;
          for (let dy = -2; dy <= 2; dy += 2) {
            for (let dx = -2; dx <= 2; dx += 2) {
              const g = sobelAt(x + dx, y + dy);
              if (g > bestEdge) bestEdge = g;
            }
          }
          if (bestEdge >= 26) borderLocked++;
        }
      }
    }

    const coverage = fgCount / (rw * rh);
    const edgeLock = borderTotal >= 12 ? borderLocked / borderTotal : 0;
    const crispness = decisiveFg + fuzzyBand > 20 ? decisiveFg / (decisiveFg + fuzzyBand * 1.4) : 0;
    const covScore = coverage >= 0.03 && coverage <= 0.82 ? 1 : coverage > 0.01 ? 0.5 : 0;
    const quality = fgCount > 25 ? Math.max(0, Math.min(1, 0.58 * edgeLock + 0.30 * crispness + 0.12 * covScore)) : 0;

    const bbox =
      fgCount > 25
        ? {
            x: minX / rw,
            y: minY / rh,
            w: (maxX - minX + 1) / rw,
            h: (maxY - minY + 1) / rh,
            cx: sumX / fgCount / rw,
            cy: sumY / fgCount / rh,
            coverage,
            edgeLock,
            crispness,
            quality,
            edges: borderLocked,
            borderTotal,
          }
        : { x: 0, y: 0, w: 0, h: 0, cx: 0.5, cy: 0.5, coverage: 0, edgeLock: 0, crispness: 0, quality: 0, edges: 0, borderTotal: 0 };

    const ms = Math.round(performance.now() - t0);
    self.postMessage({ type: 'segment', id, epoch, width: rw, height: rh, alpha: alpha.buffer, bbox, ms, backend }, [alpha.buffer]);
  } catch (err) {
    bitmap?.close?.();
    self.postMessage({ type: 'segment', id, epoch, error: String(err?.message || err) });
  }
}

let chain = Promise.resolve();
self.onmessage = (ev) => {
  const m = ev.data || {};
  if (m.type === 'init') {
    chain = chain.then(async () => {
      const res = await initModel();
      self.postMessage({ type: 'init', id: m.id, ...res });
    });
  } else if (m.type === 'segment') {
    chain = chain.then(() => segmentFrame(m));
  }
};
