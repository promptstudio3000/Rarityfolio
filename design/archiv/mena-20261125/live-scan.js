// Live view of the scanner: the camera looks at a table, every card it finds gets a glass label
// pinned to it (owned/missing, price in shown currency) and lands in the "Co vidím" panel, where
// collectors can 1-tap add cards, batch-add missing cards, or resolve uncertain twins inline without
// stopping the camera.
//
// Fast mobile-first pipeline:
//   1. find      On-device QuadDet ONNX (public/assets/scan/detector.onnx via onnxruntime-web WASM)
//                runs locally at 640 px (~70–140 ms, 0 network traffic, works on any table). While it
//                loads on first use (or on unsupported browsers), falls back to POST /api/scan-frame
//                and then to the browser outline detector (detectCards).
//   2. track     Each physical card keeps one track (smoothed corners + local sharpness check).
//   3. embed     Small straightened portrait crops (256 × 358 JPEG, ~15–22 KB) go in fast micro-batches
//                (2–3 cards) to POST /api/scan-match { crops } (single 1-pass DINOv3 fp16, ~60 ms/card).
//   4. confirm   Only cards that need number confirmation (twins / low gap) send one crisp crop
//                (640 × 890 JPEG, ~45 KB) to POST /api/scan-match { numberOnly: true, candidates, flipped }
//                which runs ONLY the CRNN number reader without re-running DINOv3.
import { state, t, e, f, api, href, icon, plural, approx, inShown, shownCurrency, money, toast, photo, setSymbol } from './ui.js';
import { summaryPrice } from './price-view.js';
import {
  canvasOf,
  detectorState,
  ensureLocalDetector,
  detectOnDevice,
  centre,
  portraitQuad,
  warpQuad,
  sharpness,
} from './scan-detect.js';

let run = null;
let serverFrames = null; // null = unknown, true/false after /api/scan-frame probe
let serverFramesRetry = 0;
let serverMatch = null;
let serverMatchRetry = 0;
const cards = new Map(); // card id → { id, name, number, set, set_id, code, image, owned, amount, currency, printings }
// Session kept across navigations while the app is open:
// card id → { id, uids: Map(track uid → status), count, status, thumb, px, at, choices: string[] }
const session = new Map();
const RANK = { certain: 3, likely: 2, choose: 1 };
const QUICK_BATCH = 3,
  MAX_CAPTURES = 3;
// Track uids are unique for the whole page: the session outlives one run of the live view, and a
// uid reused by the next run would overwrite or delete rows of the previous one.
let nextUid = 1;
const TIMEOUT = { crops: 9000, number: 14000, frame: 4000, ai: 20000 };
const MAX_AI_PER_MIN = 6;

/* ---------- Detector worker ---------- */
// The detector and the card crops run in public/scan-worker.js, so the page stays responsive while
// a frame is searched. Where a module worker, OffscreenCanvas or createImageBitmap is missing (or
// the worker fails), everything runs on this thread as before.
let det = null; // { state: 'loading' | 'ready' | 'failed', worker, pending: Map(id → resolve), seq }
function detWorker() {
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
    det.worker.postMessage({ type: 'init', id: 0 });
  } catch {
    fail();
  }
  return det;
}
/** One request to the worker; resolves with its answer ({ error } when the worker died or was slow). */
function askWorker(msg, transfer = [], timeout = 8000) {
  return new Promise((ok) => {
    const id = det.seq++;
    const timer = setTimeout(() => det.pending.delete(id) && ok({ error: 'timeout' }), timeout);
    det.pending.set(id, (m) => (clearTimeout(timer), ok(m)));
    det.worker.postMessage({ ...msg, id }, transfer);
  });
}
const blobUrl = (blob) =>
  new Promise((ok) => {
    const fr = new FileReader();
    fr.onload = () => ok(String(fr.result));
    fr.onerror = () => ok('');
    fr.readAsDataURL(blob);
  });

// Smoothed timings of the loop's steps on this thread (ms), for measuring: `__livePerf()` in the console.
const timed = (r, key, since) => {
  const ms = performance.now() - since;
  r.perf[key] = r.perf[key] == null ? ms : r.perf[key] * 0.8 + ms * 0.2;
};
if (typeof globalThis !== 'undefined') globalThis.__livePerf = () => (run ? { ...run.perf, detector: run.detector, worker: det?.state, tracks: run.tracks.length } : null);

/* ---------- Lifecycle ---------- */
export function stopLive() {
  if (!run) return;
  run.stopped = true;
  run.abort.abort(); // requests still in flight end now instead of holding the pipeline
  clearTimeout(run.timer);
  cancelAnimationFrame(run.raf);
  run.layer.remove();
  run.panel.remove();
  run.picker.remove();
  run = null;
}

export function startLive(main) {
  stopLive();
  const stage = main.querySelector('#scan-stage');
  const bar = main.querySelector('#live-bar');
  if (!stage || !bar) return;
  const layer = document.createElement('div');
  layer.className = 'live-layer';
  layer.innerHTML = '<svg aria-hidden="true"></svg>';
  stage.append(layer);
  const panel = document.createElement('div');
  panel.className = 'live-panel';
  panel.dataset.open = '0';
  panel.innerHTML = '<div class="live-panel-head"></div><ol class="live-list"></ol>';
  stage.append(panel);
  const picker = document.createElement('div');
  picker.className = 'live-picker';
  picker.hidden = true;
  stage.append(picker);

  const onClick = async (ev) => {
    const addBtn = ev.target.closest('[data-live=add]');
    if (addBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      await quickAddCard(run, addBtn.dataset.card, addBtn);
      return;
    }
    const pickLink = ev.target.closest('[data-live=pick]');
    if (pickLink) {
      ev.preventDefault();
      ev.stopPropagation();
      openInlinePicker(run, pickLink.dataset.card);
      return;
    }
    const chooseBtn = ev.target.closest('[data-live=choose]');
    if (chooseBtn) {
      ev.preventDefault();
      resolveInlinePick(run, chooseBtn.dataset.from, chooseBtn.dataset.to);
      return;
    }
    const printBtn = ev.target.closest('[data-live=add-print]');
    if (printBtn) {
      ev.preventDefault();
      picker.hidden = true;
      try {
        await addPrinting(run, printBtn.dataset.card, printBtn.dataset.print);
      } catch {
        toast(t('Kartu se nepodařilo přidat.', 'Could not add card.'), { tone: 'err' });
      }
      return;
    }
    if (ev.target.closest('[data-live=pick-close]')) {
      picker.hidden = true;
      return;
    }
    if (ev.target.closest('[data-live=add-missing]')) {
      await addAllMissing(run, ev.target.closest('[data-live=add-missing]'));
      return;
    }
    if (ev.target.closest('[data-live=retry-track]')) {
      const tid = Number(ev.target.closest('[data-live=retry-track]').dataset.track);
      const tr = run?.tracks.find((x) => x.id === tid);
      if (tr) (tr.state = 'new'), (tr.hits = 2), (tr.still = 1), (tr.captures = 0), (tr.tries = 0), (tr.blurSkips = 0);
      return;
    }
    if (ev.target.closest('[data-live=toggle]')) panel.dataset.open = panel.dataset.open === '1' ? '0' : '1';
    else if (ev.target.closest('[data-live=clear]')) {
      session.clear();
      for (const tr of run?.tracks || []) tr.noted = null;
      panel.dataset.open = '0';
    } else return;
    if (run) (run.panelSig = ''), renderPanel(run);
  };
  panel.addEventListener('click', onClick);
  layer.addEventListener('click', onClick);
  picker.addEventListener('click', onClick);

  run = {
    stage,
    bar,
    layer,
    panel,
    picker,
    svg: layer.firstChild,
    tracks: [],
    recent: [],
    next: 1,
    abort: new AbortController(),
    perf: {},
    aiCalls: [],
    matchFails: 0,
    busyUntil: 0,
    inflight: 0,
    quick: 0,
    full: 0,
    stopped: false,
    timer: 0,
    member: !!state.user?.member,
    frames: 0,
    found: 0,
    fails: 0,
    framePause: 0,
    panelSig: '',
    detector: 'starting',
  };
  bar.innerHTML = '<span>' + e(t('Namiř kameru na karty na stole.', 'Point the camera at the cards on the table.')) + '</span>';
  // The detector loads in its worker (cached once in Cache Storage); on this thread only as a fallback.
  if (detWorker().state === 'failed') void ensureLocalDetector();
  renderPanel(run);
  loop(run);
  // Labels and outlines follow the cards at display rate, between detections (place()).
  const r = run;
  const tick = () => {
    if (r.stopped) return;
    const t0 = performance.now();
    place(r);
    timed(r, 'place', t0);
    r.raf = requestAnimationFrame(tick);
  };
  r.raf = requestAnimationFrame(tick);
}

/* ---------- Frame loop ---------- */
async function loop(r) {
  if (r.stopped) return;
  const video = r.stage.querySelector('video');
  if (!video?.videoWidth || r.stage.dataset.state !== 'live') {
    if (r.stage.dataset.state === 'error') {
      r.barHtml = '';
      r.bar.innerHTML =
        '<span>' +
        e(t('Kamera neběží — nahraj fotku stolu v režimu ', 'Camera unavailable — upload a photo in ')) +
        '<a href="' +
        e(href('scanner', { mode: 'lot' })) +
        '" style="color:#c4b5fd;text-decoration:underline">' +
        e(t('Hromada', 'Lot')) +
        '</a></span>';
    }
    r.timer = setTimeout(() => loop(r), 260);
    return;
  }
  const started = performance.now();
  try {
    let done = false;
    r.frame = 0;
    const d = detWorker();
    if (d.state === 'ready') {
      // One bitmap of the camera per detection; the worker keeps it for the crops (r.frame).
      let t0 = performance.now();
      // The whole frame is only needed when a card is about to be cut out of it; otherwise a
      // small copy is enough to find the cards (a 1440p or 4K frame is 15-33 MB to move around).
      const full = r.tracks.some((tr) => !tr.busy && wantsCapture(tr));
      const small = !full && video.videoWidth > DETECT_COPY ? { resizeWidth: DETECT_COPY, resizeHeight: Math.round((video.videoHeight * DETECT_COPY) / video.videoWidth), resizeQuality: 'low' } : null;
      const bitmap = await (small ? createImageBitmap(video, small) : createImageBitmap(video)).catch(() => createImageBitmap(video).catch(() => null));
      r.frameFull = !small;
      timed(r, 'bitmap', t0);
      // Small cards (a whole table from far away) need a larger model input: every 8th frame takes a
      // wide look at 960 px, and while that shows small cards every frame does ("far" mode).
      const wide = r.far || r.frames % 8 === 0;
      const res = bitmap && !r.stopped ? await askWorker({ type: 'detect', bitmap, conf: 0.28, side: wide ? FAR_SIDE : 640 }, [bitmap]) : null;
      if (res?.quads && wide) r.far = res.quads.some((q) => validQuad(q) && q.size < FAR_BELOW);
      r.perf.side = wide ? FAR_SIDE : 640;
      if (res?.quads && !r.stopped) {
        r.detector = 'local-ai';
        r.frame = res.id;
        r.perf.detect = res.ms; // in the worker
        t0 = performance.now();
        track(r, res.quads, video, res.fp);
        timed(r, 'track', t0);
        done = true;
      }
    } else if (d.state === 'failed') {
      if (detectorState() === 'idle') void ensureLocalDetector();
      if (detectorState() === 'ready') {
        const found = await detectOnDevice(video);
        if (found && !r.stopped) {
          r.detector = 'local-ai';
          track(r, found, video);
          done = true;
        }
      }
    }
    if (!done && !r.stopped && navigator.onLine && performance.now() > r.framePause) {
      if (serverFrames !== false || performance.now() > serverFramesRetry) {
        done = await serverFrame(r, video);
        if (done) r.detector = 'server';
      }
    }
    if (!done && !r.stopped) {
      r.detector = 'edges';
      localFrame(r, video);
    }
    if (!r.stopped && navigator.onLine) schedule(r, video);
  } catch (err) {
    console.error('live', err);
  }
  if (r.stopped) return;
  const t1 = performance.now();
  render(r, video);
  timed(r, 'render', t1);
  timed(r, 'cycle', started);
  // In the worker the search costs this thread nothing, so it runs back to back while something is
  // happening and three times a second once every card in view is known and lying still.
  const quiet = r.tracks.length > 0 && r.tracks.every((tr) => tr.state === 'known' && tr.still >= 4 && !tr.needFull);
  const cadence = r.frame ? (quiet ? 330 : 60) : r.detector === 'local-ai' ? 110 : r.detector === 'server' ? 180 : 280;
  r.timer = setTimeout(() => loop(r), Math.max(r.frame ? 16 : 40, cadence - (performance.now() - started)));
}

/* ---------- Finding cards ---------- */
async function serverFrame(r, video) {
  const c = grab(video, 960, 'frame');
  const image = c.toDataURL('image/jpeg', 0.72).split(',')[1];
  let res;
  try {
    res = await api('scan-frame', { image }, { timeout: TIMEOUT.frame, signal: r.abort.signal });
  } catch (err) {
    if (err?.message === 'aborted') return false;
    if (err?.message === 'try_later') r.framePause = performance.now() + 20000;
    else if (err?.message === 'scan_busy' || err?.message === 'timeout') r.framePause = performance.now() + 2500;
    else if (serverFrames == null || ++r.fails >= 3) {
      serverFrames = false;
      serverFramesRetry = performance.now() + 20000;
    }
    return false;
  }
  serverFrames = true;
  r.fails = 0;
  if (r.stopped) return true;
  const aspect = c.width / c.height;
  track(
    r,
    (res.cards || []).map((x) => {
      const corners = x.corners;
      const side = (a, b) => Math.hypot((a[0] - b[0]) * aspect, a[1] - b[1]) / aspect;
      return { corners, size: Math.max(side(corners[0], corners[1]), side(corners[1], corners[2]), side(corners[0], corners[3])) };
    }),
    video,
  );
  return true;
}

function localFrame(r, video) {
  const small = grab(video, 360, 'local');
  track(r, detectCards(small.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, small.width, small.height)), video);
}

/** Tiny 6×8 lighting-normalized RGB visual fingerprint inside a normalized quad (< 0.1 ms).
 * Lets the tracker tell instantly when a different card was swapped into the same spot on the table. */
function cardFingerprint(imgData, corners) {
  if (!imgData || corners?.length !== 4) return null;
  const { width: W, height: H, data: d } = imgData;
  const [p0, p1, p2, p3] = corners;
  const cols = 6,
    rows = 8,
    n = cols * rows;
  const out = new Float32Array(n * 3);
  let meanR = 0,
    meanG = 0,
    meanB = 0;
  // Box radius from the card's width in this picture: a quarter of a cell, at least one pixel.
  const cardPx = Math.hypot((p1[0] - p0[0]) * W, (p1[1] - p0[1]) * H);
  const rad = Math.max(1, Math.min(5, Math.round(cardPx / cols / 4)));
  const box = (2 * rad + 1) ** 2;
  let k = 0;
  for (let r = 0; r < rows; r++) {
    const v = (r + 0.5) / rows;
    const lx = p0[0] + (p3[0] - p0[0]) * v,
      ly = p0[1] + (p3[1] - p0[1]) * v;
    const rx = p1[0] + (p2[0] - p1[0]) * v,
      ry = p1[1] + (p2[1] - p1[1]) * v;
    for (let c = 0; c < cols; c++) {
      const u = (c + 0.5) / cols;
      const x = Math.min(W - 1 - rad, Math.max(rad, Math.floor((lx + (rx - lx) * u) * W)));
      const y = Math.min(H - 1 - rad, Math.max(rad, Math.floor((ly + (ry - ly) * u) * H)));
      // The mean of a small box (about half a cell): one pixel of a card that is ~50 px wide here
      // changes with every half-pixel of jitter, which read as "another card was put on this spot".
      let R = 0,
        G = 0,
        B = 0;
      for (let yy = y - rad; yy <= y + rad; yy++)
        for (let xx = x - rad; xx <= x + rad; xx++) {
          const idx = (yy * W + xx) * 4;
          R += d[idx];
          G += d[idx + 1];
          B += d[idx + 2];
        }
      R /= box;
      G /= box;
      B /= box;
      out[k++] = R;
      out[k++] = G;
      out[k++] = B;
      meanR += R;
      meanG += G;
      meanB += B;
    }
  }
  meanR /= n;
  meanG /= n;
  meanB /= n;
  // Store mean-centered RGB + overall mean at end so mild exposure shifts don't fake a card swap,
  // while a different card's artwork/color palette produces a large distance.
  const fp = new Float32Array(n * 3 + 3);
  for (let i = 0; i < n * 3; i += 3) {
    fp[i] = out[i] - meanR;
    fp[i + 1] = out[i + 1] - meanG;
    fp[i + 2] = out[i + 2] - meanB;
  }
  fp[n * 3] = meanR;
  fp[n * 3 + 1] = meanG;
  fp[n * 3 + 2] = meanB;
  return fp;
}

/** Visual distance between two card fingerprints (checks 0° and 180° rotation). */
function fpDiff(a, b) {
  if (!a || !b || a.length !== b.length) return 0;
  const body = a.length - 3;
  const cells = body / 3;
  let d0 = 0,
    d180 = 0;
  for (let i = 0; i < cells; i++) {
    const j = cells - 1 - i;
    const o1 = i * 3,
      o2 = j * 3;
    d0 += (Math.abs(a[o1] - b[o1]) + Math.abs(a[o1 + 1] - b[o1 + 1]) + Math.abs(a[o1 + 2] - b[o1 + 2])) / 3;
    d180 += (Math.abs(a[o1] - b[o2]) + Math.abs(a[o1 + 1] - b[o2 + 1]) + Math.abs(a[o1 + 2] - b[o2 + 2])) / 3;
  }
  const pattern = Math.min(d0, d180) / cells;
  // Add modest weight for overall card colour shift (e.g. Fire red vs Water blue vs Psychic purple).
  const hue =
    (Math.abs(a[body] - a[body + 1] - (b[body] - b[body + 1])) +
      Math.abs(a[body + 1] - a[body + 2] - (b[body + 1] - b[body + 2]))) /
    2;
  return pattern + hue * 0.45;
}

/** The same four corners as next, turned so that each one is the nearest to its counterpart in prev.
 * Detectors start the list at whichever corner they like (the edge fallback changes it from frame to
 * frame, QuadDet around 45 degrees); blending index by index needs one order per track. */
export function alignCorners(prev, next) {
  let best = 0,
    bestD = Infinity;
  for (let k = 0; k < 4; k++) {
    let d = 0;
    for (let i = 0; i < 4; i++) d += Math.hypot(prev[i][0] - next[(i + k) % 4][0], prev[i][1] - next[(i + k) % 4][1]);
    if (d < bestD) (bestD = d), (best = k);
  }
  return best ? next.map((_, i) => next[(i + best) % 4]) : next;
}

/** A detection is usable when its four corners are four different places (two corners snapped to the
 * same point is what the detector returns when it is unsure of a diagonal card). */
export function validQuad(q) {
  const c = q?.corners;
  if (c?.length !== 4) return false;
  let min = Infinity,
    max = 0;
  for (let i = 0; i < 4; i++)
    for (let j = i + 1; j < 4; j++) {
      const d = Math.hypot(c[i][0] - c[j][0], c[i][1] - c[j][1]);
      if (d < min) min = d;
      if (d > max) max = d;
    }
  return max > 0 && min > max * 0.22;
}

function track(r, found, video = null, fpData = null) {
  found = found.filter(validQuad);
  const now = performance.now();
  r.frames++;
  r.found = found.length;
  r.fpData = fpData; // from the worker: the very frame the corners were found on
  if (!fpData && video?.videoWidth && found.length) {
    const fc = grab(video, 200, 'fp');
    fpData = fc.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, fc.width, fc.height);
  }
  const free = new Set(r.tracks);
  for (const q of found.sort((a, b) => b.size - a.size)) {
    const c = centre(q.corners);
    let best = null,
      bestD = Infinity;
    for (const tr of free) {
      const d = Math.hypot(c[0] - tr.c[0], c[1] - tr.c[1]);
      if (d < bestD && d < Math.max(q.size, tr.size) * 0.55) (best = tr), (bestD = d);
    }
    if (best) q.corners = alignCorners(best.raw || best.corners, q.corners);
    const fp = fpData ? cardFingerprint(fpData, q.corners) : null;
    if (best) {
      free.delete(best);
      // Detect when a different physical card was placed on the same table spot!
      const visDiff = best.fp && fp ? fpDiff(best.fp, fp) : 0;
      // A card only a few pixels wide in the fingerprint picture has no stable fingerprint: a swap
      // is judged only when the 6 x 8 samples are at least ~6 px apart.
      const fpWide = fpData ? q.size * Math.max(fpData.width, fpData.height) * 0.7 : 0;
      if (best.card && visDiff > 32 && fpWide >= 36) {
        best.fpMismatch = (best.fpMismatch || 0) + 1;
        if (best.fpMismatch >= 2) {
          // Clearly a new card in the same spot -> reset track identity cleanly & re-identify immediately.
          r.perf.swaps = (r.perf.swaps || 0) + 1;
          r.perf.swapDiff = Math.round(visDiff);
          Object.assign(best, {
            uid: nextUid++,
            raw: q.corners,
            blurSkips: 0,
            tries: 0,
            state: 'new',
            card: null,
            status: null,
            why: null,
            sims: null,
            choices: null,
            numCrop: null,
            needFull: false,
            noted: null,
            captures: 0,
            hits: 2,
            still: 1,
            fp,
            fpMismatch: 0,
            corners: q.corners,
            rect: q.rect,
            c,
            size: q.size,
            seen: now,
          });
          continue;
        }
      } else {
        best.fpMismatch = 0;
        if (fp && (!best.fp || !best.card)) best.fp = fp;
        // The picture of the same card drifts (exposure and white balance settle, light changes):
        // the stored fingerprint follows it slowly, so only a sudden change counts as a swap.
        else if (fp && best.fp.length === fp.length) for (let i = 0; i < fp.length; i++) best.fp[i] += (fp[i] - best.fp[i]) * 0.15;
      }
      best.still = bestD < q.size * 0.12 ? best.still + 1 : 0;
      best.corners = best.corners.map((p, i) => [p[0] * 0.35 + q.corners[i][0] * 0.65, p[1] * 0.35 + q.corners[i][1] * 0.65]);
      // Corner speed (per ms) between the last two detections: place() draws a little ahead with it.
      const dt = now - best.seen;
      if (best.raw && dt > 0 && dt < 600) {
        const v = q.corners.map((p, i) => [(p[0] - best.raw[i][0]) / dt, (p[1] - best.raw[i][1]) / dt]);
        best.vel = best.vel ? best.vel.map((o, i) => [o[0] * 0.5 + v[i][0] * 0.5, o[1] * 0.5 + v[i][1] * 0.5]) : v;
      } else best.vel = null;
      best.raw = q.corners; // the detection itself: crops are cut from this, the smoothed quad is for drawing
      best.rect = q.rect;
      best.c = c;
      best.size = q.size;
      best.seen = now;
      best.hits++;
    } else {
      // Only re-attach from recent memory if BOTH position AND visual fingerprint match the same card!
      const back = r.recent.find(
        (x) =>
          Math.hypot(c[0] - x.c[0], c[1] - x.c[1]) < q.size * 0.45 &&
          x.fp &&
          fp &&
          fpDiff(x.fp, fp) <= 24,
      );
      if (back) r.recent.splice(r.recent.indexOf(back), 1);
      r.perf[back ? 'returned' : 'born'] = (r.perf[back ? 'returned' : 'born'] || 0) + 1;
      // The remembered track comes back as the SAME object: a request still in flight for it then
      // finishes on the track that is on screen (a copy kept busy: true for ever).
      r.tracks.push(
        back
          ? Object.assign(back, { id: r.next++, corners: q.corners, raw: q.corners, rect: q.rect, c, size: q.size, seen: now, hits: 3, still: 1, fpMismatch: 0 })
          : { id: r.next++, uid: nextUid++, corners: q.corners, raw: q.corners, rect: q.rect, c, size: q.size, seen: now, hits: 1, still: 0, state: 'new', card: null, captures: 0, fp, fpMismatch: 0 },
      );
    }
  }
  for (const tr of r.tracks) if (now - tr.seen >= 1400 && tr.card) (tr.lost = now), r.recent.push(tr);
  r.tracks = r.tracks.filter((tr) => now - tr.seen < 1400);
  r.recent = r.recent.filter((x) => now - x.lost < 8000).slice(-24);
}

/* ---------- Identifying (Fast crop embed + number-only confirm) ---------- */
function schedule(r, video) {
  if (r.paused) return;
  for (const tr of r.tracks)
    if (tr.state === 'known' && tr.status !== 'certain' && tr.captures < MAX_CAPTURES && tr.size > tr.capSize * 1.35 && !tr.busy) {
      tr.state = 'new';
      tr.hits = 2;
    }
  const now = performance.now();
  // "Nepoznáno" gets another look by itself once the card has been still for a while (the first
  // crop is often the worst one); after MAX_CAPTURES tries it waits for a tap.
  for (const tr of r.tracks)
    if (tr.state === 'unknown' && !tr.busy && (tr.tries || 0) < MAX_CAPTURES && now - (tr.triedAt || 0) > 1500 && tr.still >= 2) {
      tr.state = 'new';
      tr.hits = 2;
    }
  if (now < r.busyUntil) return;
  if (serverMatch === false && now < serverMatchRetry) {
    if (!r.member) return;
    // The AI is the paid fallback: a few cards a minute while the model is away, not every card.
    r.aiCalls = r.aiCalls.filter((t0) => now - t0 < 60000);
    for (const tr of r.tracks)
      if (tr.state === 'new' && tr.hits >= 2 && tr.still >= 1 && r.inflight < 2 && r.aiCalls.length < MAX_AI_PER_MIN) {
        r.aiCalls.push(now);
        identifyAI(r, tr, video);
      }
    return;
  }
  if (!r.quick) {
    // Trigger identification quickly (as soon as a card is seen twice or steady once) so the user
    // can already keep moving the phone while the crop identifies in the background.
    const fresh = r.tracks
      .filter((tr) => tr.state === 'new' && !tr.busy && tr.still >= 1 && tr.hits >= 2)
      .sort((a, b) => b.size - a.size);
    if (fresh.length) return quickPass(r, video, fresh.slice(0, QUICK_BATCH));
  }
  if (!r.quick && !r.full) {
    // Only cards that truly need printed-number confirmation (twins / low margin) run CRNN-only pass.
    const next = [...r.tracks, ...r.recent].find((tr) => tr.needFull && tr.numCrop && tr.sims?.length && !tr.busy);
    if (next) numberPass(r, next);
  }
}

const FAR_SIDE = 960, // px, model input for the wide look
  FAR_BELOW = 0.22; // a card smaller than this share of the frame is "far"
const DETECT_COPY = 1280; // px, width of the copy the worker searches when no crop is due
/** A card that may be cut out of the next frame (new, due for a retry, or seen much larger than before). */
const wantsCapture = (tr) =>
  tr.state === 'new' ||
  (tr.state === 'unknown' && (tr.tries || 0) < MAX_CAPTURES) ||
  (tr.state === 'known' && tr.status !== 'certain' && tr.captures < MAX_CAPTURES && tr.size > tr.capSize * 1.35);

/** The sharper of two or three looks: the first one only measures, the next is taken when it is
 * about as sharp as the best seen, the third in any case. (An absolute limit does not work: a sharp
 * crop scores thousands, a badly smeared one still hundreds.) True = take this crop. */
function takeLook(tr, sharp) {
  tr.blurSkips = tr.blurSkips || 0;
  tr.sharpBest = Math.max(tr.sharpBest || 0, sharp);
  if (tr.blurSkips < 2 && (tr.blurSkips === 0 || sharp < tr.sharpBest * 0.75)) {
    tr.blurSkips++;
    return false;
  }
  tr.blurSkips = 0;
  tr.sharpBest = 0;
  tr.triedAt = performance.now();
  tr.tries = (tr.tries || 0) + 1;
  return true;
}
function captured(tr) {
  tr.busy = true;
  tr.state = tr.card ? 'known' : 'pending';
  tr.capSize = tr.size;
  tr.captures++;
}

async function quickPass(r, video, batch) {
  r.quick++;
  // The worker holds this frame only as a small copy: the next one comes in full (see loop()).
  if (r.frame && det?.state === 'ready' && !r.frameFull) return void r.quick--;
  if (r.frame && det?.state === 'ready') return quickPassWorker(r, batch);
  const shot = grab(video, Infinity, 'shot');
  const fpSmall = grab(video, 200, 'fp');
  const fpImg = fpSmall.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, fpSmall.width, fpSmall.height);
  const crops = [];
  const valid = [];
  for (const tr of batch) {
    const pq = portraitQuad(tr.raw || tr.corners, shot.width, shot.height);
    // Small portrait crop (256 × 358 ≈ 15–22 KB) for instant DINOv3 embedding.
    const fastCvs = warpQuad(shot, pq, 256, 358, 'crop');
    if (!fastCvs || !takeLook(tr, sharpness(fastCvs))) continue;
    const lockFp = cardFingerprint(fpImg, tr.raw || tr.corners);
    if (lockFp) tr.fp = lockFp;
    const fastB64 = fastCvs.toDataURL('image/jpeg', 0.8).split(',')[1];
    // Keep a crisp 640 × 890 crop in memory in case this card turns out to have visual twins.
    const numCvs = warpQuad(shot, pq, 640, 890, 'num');
    tr.numCrop = numCvs ? numCvs.toDataURL('image/jpeg', 0.86).split(',')[1] : null;
    captured(tr);
    const thumb = cutThumbFromCrop(fastCvs);
    if (thumb) tr.thumb = thumb;
    crops.push(fastB64);
    valid.push(tr);
  }
  return sendQuick(r, valid, crops);
}

/** The same with the worker: the crops are cut there, from the frame the corners were found on. */
async function quickPassWorker(r, batch) {
  const crops = [];
  const valid = [];
  try {
    const fpImg = r.fpData;
    const corners = batch.map((tr) => tr.raw || tr.corners);
    const res = await askWorker({ type: 'crop', frame: r.frame, items: corners.map((c) => ({ corners: c })) });
    if (r.stopped || !res.items) return void r.quick--;
    for (let i = 0; i < batch.length; i++) {
      const tr = batch[i],
        it = res.items[i];
      if (!it || !takeLook(tr, it.sharp)) continue;
      const lockFp = fpImg ? cardFingerprint(fpImg, corners[i]) : null;
      if (lockFp) tr.fp = lockFp;
      captured(tr);
      valid.push(tr);
      const [fast, num, thumb] = await Promise.all([blobUrl(it.fast), it.num ? blobUrl(it.num) : '', blobUrl(it.thumb)]);
      tr.numCrop = num.split(',')[1] || null;
      if (thumb) tr.thumb = thumb;
      crops.push(fast.split(',')[1] || '');
    }
  } catch (err) {
    console.error('live crops', err);
    for (const tr of valid) (tr.busy = false), tr.card || ((tr.state = 'new'), (tr.hits = 0));
    return void r.quick--;
  }
  return sendQuick(r, valid, crops);
}

async function sendQuick(r, valid, crops) {
  if (!valid.length || r.stopped) {
    for (const tr of valid) tr.busy = false;
    return void r.quick--;
  }
  try {
    const res = await api('scan-match', { crops }, { timeout: TIMEOUT.crops, signal: r.abort.signal });
    serverMatch = true;
    r.matchFails = 0;
    valid.forEach((tr, i) => apply(r, tr, res.results?.[i], false));
  } catch (err) {
    // One failed call is a hiccup (the service restarts with every release); two in a row is an outage.
    if (err?.message === 'scan_model_unavailable' && ++r.matchFails >= 2) {
      serverMatch = false;
      serverMatchRetry = performance.now() + 20000;
    }
    retryLater(r, valid, err);
  } finally {
    for (const tr of valid) tr.busy = false;
    r.quick--;
  }
}

/** CRNN-only confirmation for one card (never re-runs DINOv3, ~45 KB upload instead of 1.5 MB). */
async function numberPass(r, tr) {
  r.full++;
  tr.busy = true;
  try {
    const res = await api('scan-match', { image: tr.numCrop, numberOnly: true, candidates: tr.sims, flipped: !!tr.flipped }, { timeout: TIMEOUT.number, signal: r.abort.signal });
    apply(r, tr, res, true);
  } catch (err) {
    retryLater(r, [tr], err, true);
  } finally {
    tr.busy = false;
    tr.numCrop = null;
    r.full--;
  }
}

function retryLater(r, batch, err, full = false) {
  for (const tr of batch) {
    if (full) tr.needFull = false;
    else if (!tr.card) (tr.state = 'new'), (tr.hits = 0);
  }
  if (err?.message === 'scan_busy' || err?.message === 'timeout') r.busyUntil = performance.now() + 2500;
  if (err?.message === 'try_later' && !r.paused) {
    r.paused = true;
    setTimeout(() => (r.paused = false), 60000);
  }
}

function apply(r, tr, x, full) {
  if (!x) {
    // No answer for this crop: try it again rather than leave the label on "Poznávám…".
    if (!tr.card && !full) (tr.state = 'new'), (tr.hits = 0);
    return;
  }
  for (const c of x.candidates || []) remember(c);
  if (x.status === 'none' || !x.card) {
    if (!tr.card) tr.state = 'unknown';
    tr.needFull = false;
    tr.numCrop = null;
    return;
  }
  if (tr.status === 'certain' && x.status !== 'certain') {
    tr.needFull = false;
    tr.numCrop = null;
    return;
  }
  tr.card = x.status === 'certain' ? x.card : sessionPick(x);
  tr.status = x.status;
  tr.choices = (x.candidates || []).map((c) => c.id);
  if (x.sims) tr.sims = x.sims;
  if (x.flipped !== undefined) tr.flipped = !!x.flipped;
  tr.state = 'known';
  tr.needFull = !full && x.status !== 'certain' && x.need_number !== false;
  if (!tr.needFull) tr.numCrop = null;
  note(tr);
}

/** Among near-ties of an unsure answer (reprints of one picture), the card from a set this session
 * has already seen for certain goes first: cards on one table mostly come from a few sets. It only
 * orders the guess; the status stays "asi" / "vyber" until the number or the user decides. */
function sessionPick(x) {
  const sims = x.sims || [];
  if (sims.length < 2) return x.card;
  const seen = {};
  for (const row of session.values()) {
    const set = row.status === 'certain' && cards.get(row.id)?.set_id;
    if (set) seen[set] = (seen[set] || 0) + 1;
  }
  const top = sims[0][1];
  let best = x.card,
    bestN = seen[cards.get(x.card)?.set_id] || 0;
  for (const [id, sim] of sims) {
    if (top - sim > 0.05) break;
    const n = seen[cards.get(id)?.set_id] || 0;
    if (n > bestN && (x.candidates || []).some((c) => c.id === id)) (best = id), (bestN = n);
  }
  return best;
}

function remember(c) {
  if (!c?.id) return;
  const prev = cards.get(c.id);
  cards.set(c.id, {
    id: c.id,
    name: c.name || prev?.name || c.id,
    number: c.number || prev?.number || '',
    set: c.set_name || prev?.set || '',
    set_id: c.set_id || prev?.set_id || '',
    code: c.code || prev?.code || '',
    image: c.image || prev?.image || '',
    owned: c.owned ?? prev?.owned ?? 0,
    amount: c.price?.amount ?? prev?.amount,
    currency: c.price?.currency ?? prev?.currency,
    printings: c.printings || prev?.printings || [],
  });
}

/** Fallback when scan-service is offline: AI reading of one straightened crop (members only). */
async function identifyAI(r, tr, video) {
  tr.state = 'pending';
  r.inflight++;
  try {
    const shot = grab(video, Infinity, 'shot');
    const pq = portraitQuad(tr.raw || tr.corners, shot.width, shot.height);
    const crop = warpQuad(shot, pq, 600, 825, 'num');
    if (!crop) return void (tr.state = 'unknown');
    const image = crop.toDataURL('image/jpeg', 0.88).split(',')[1];
    const ai = await api('scan-ai', { image, text: '' }, { timeout: TIMEOUT.ai, signal: r.abort.signal });
    const id = ai?.status === 'certain' ? ai.card : ai?.hint || ai?.candidates?.[0]?.id || ai?.candidates?.[0]?.card || null;
    if (!id) {
      tr.state = ai?.reason === 'not_a_card' || ai?.reason === 'card_back' ? 'gone' : 'unknown';
      return;
    }
    if (!cards.has(id)) {
      const card = await api('card?id=' + encodeURIComponent(id));
      const owned = card.printings.reduce((n, p) => n + p.qty, 0);
      const price = summaryPrice(card.quotes || [], { printingId: ai.printing || undefined, lang: state.lang, currency: state.lang === 'cs' ? 'CZK' : 'USD' });
      cards.set(id, {
        id,
        name: card.name,
        number: card.number,
        set: card.set?.name || card.set_name || '',
        set_id: card.set_id || '',
        code: card.code || '',
        image: card.image || '',
        owned,
        amount: price.amount,
        currency: price.currency,
        printings: card.printings || [],
      });
    }
    tr.card = id;
    tr.status = ai.status === 'certain' ? 'certain' : 'likely';
    tr.choices = (ai.candidates || []).map((c) => c.id).filter(Boolean);
    tr.thumb = cutThumbFromCrop(crop);
    tr.state = 'known';
    note(tr);
  } catch (err) {
    tr.state = 'new';
    tr.hits = 0;
    if (err?.message === 'try_later' && !r.paused) {
      r.paused = true;
      setTimeout(() => (r.paused = false), 60000);
    }
  } finally {
    r.inflight--;
  }
}

/* ---------- Quick-add & Inline Twin Picker (no leaving the camera!) ---------- */
const printLabel = (p) => [p.variant, p.edition].filter(Boolean).join(' · ') || p.id;
async function printingsOf(cardId) {
  const info = cards.get(cardId);
  if (!info) return [];
  if (!info.printings?.length) info.printings = (await api('card?id=' + encodeURIComponent(cardId), undefined, { timeout: 10000 })).printings || [];
  return info.printings;
}

/** One copy of one printing into the current binder, with Undo in the toast. */
async function addPrinting(r, cardId, printingId, { quiet = false } = {}) {
  const info = cards.get(cardId);
  const p = (await printingsOf(cardId)).find((x) => x.id === printingId);
  if (!info || !p) return false;
  const album = state.albumId?.();
  await api('holding', { key: crypto.randomUUID(), printing: p.id, album, delta: 1 }, { timeout: 12000 });
  info.owned = (info.owned || 0) + 1;
  if (!quiet)
    toast(t('Přidáno: ', 'Added: ') + info.name + ' (' + printLabel(p) + ')', {
      tone: 'ok',
      action: {
        label: t('Vrátit', 'Undo'),
        run: async () => {
          await api('holding', { key: crypto.randomUUID(), printing: p.id, album, delta: -1 }, { timeout: 12000 });
          info.owned = Math.max(0, (info.owned || 1) - 1);
          if (run) (run.panelSig = ''), renderPanel(run);
        },
      },
    });
  if (r) (r.panelSig = ''), renderPanel(r);
  return true;
}

/** "+" on a row: a card with one printing is added at once; with several the user says which one
 * lies on the table (the scanner cannot tell holo from reverse, and the first printing in the
 * catalogue is often a stamped or prerelease one). */
async function quickAddCard(r, cardId, btn) {
  const info = cards.get(cardId);
  if (!info || btn?.disabled) return;
  if (btn) btn.disabled = true;
  try {
    const printings = await printingsOf(cardId);
    if (!printings.length) return void toast(t('Tisk čeká na ověření.', 'Printing awaiting review.'), { tone: 'warn' });
    if (printings.length === 1) return void (await addPrinting(r, cardId, printings[0].id));
    if (r) openPrintPicker(r, cardId, printings);
  } catch {
    toast(t('Kartu se nepodařilo přidat.', 'Could not add card.'), { tone: 'err' });
  } finally {
    if (btn) btn.disabled = false;
  }
}

function openPrintPicker(r, cardId, printings) {
  const info = cards.get(cardId);
  r.picker.innerHTML =
    '<div class="live-picker-sheet"><div class="live-picker-head"><b>' +
    e(t('Který tisk přidat?', 'Which printing to add?')) +
    '</b><button type="button" class="icon-btn sm" data-live="pick-close" aria-label="' +
    e(t('Zavřít', 'Close')) +
    '">' +
    icon('x', 18) +
    '</button></div><div class="live-picker-body"><div class="live-picker-list">' +
    '<p class="fineprint" style="margin:0 0 6px">' +
    e(info?.name || '') +
    '</p>' +
    printings
      .slice(0, 12)
      .map(
        (p) =>
          '<button type="button" class="live-pick-opt" data-live="add-print" data-card="' +
          e(cardId) +
          '" data-print="' +
          e(p.id) +
          '"><span class="live-row-text"><b>' +
          e(printLabel(p)) +
          '</b>' +
          (p.qty ? '<small>' + e(t('máš', 'owned') + ' ' + f(p.qty) + '×') + '</small>' : '') +
          '</span>' +
          icon('plus', 16) +
          '</button>',
      )
      .join('') +
    '</div></div></div>';
  r.picker.hidden = false;
}

/** Adds every certain missing card that has exactly one printing; the others need a choice of
 * printing and stay in the list (said in the toast). Failures are counted, not swallowed. */
async function addAllMissing(r, btn) {
  const missing = [...session.values()].filter((row) => row.status === 'certain' && !(cards.get(row.id)?.owned > 0));
  if (!missing.length || btn?.disabled) return;
  if (btn) btn.disabled = true;
  let added = 0,
    choose = 0,
    failed = 0;
  for (const row of missing) {
    try {
      const printings = await printingsOf(row.id);
      if (printings.length !== 1) {
        if (printings.length > 1) choose++;
        continue;
      }
      if (await addPrinting(r, row.id, printings[0].id, { quiet: true })) added++;
    } catch {
      failed++;
    }
  }
  const cardsWord = (n) => f(n) + ' ' + plural(n, ['karta', 'karty', 'karet'], ['card', 'cards']);
  const parts = [];
  if (added) parts.push(t('Přidáno do sbírky: ', 'Added to collection: ') + cardsWord(added));
  if (choose) parts.push(t('Tisk vyber u: ', 'Pick the printing for: ') + cardsWord(choose) + t(' (tlačítko +)', ' (the + button)'));
  if (failed) parts.push(t('Nepodařilo se: ', 'Failed: ') + cardsWord(failed));
  if (parts.length) toast(parts.join(' · '), { tone: failed ? 'warn' : 'ok' });
  if (btn) btn.disabled = false;
  if (r) (r.panelSig = ''), renderPanel(r);
}

function openInlinePicker(r, cardId) {
  const row = session.get(cardId);
  const tr = [...r.tracks, ...r.recent].find((x) => x.card === cardId);
  const poolIds = [...new Set([cardId, ...(row?.choices || []), ...(tr?.choices || [])])].slice(0, 6);
  const list = poolIds.map((id) => cards.get(id)).filter(Boolean);
  if (list.length <= 1) {
    location.hash = href('scanner', { pick: cardId });
    return;
  }
  const thumb = row?.thumb || tr?.thumb;
  r.picker.innerHTML =
    '<div class="live-picker-sheet">' +
    '<div class="live-picker-head"><b>' +
    e(t('Která varianta / dotisk to je?', 'Which reprint is it?')) +
    '</b><button type="button" class="icon-btn sm" data-live="pick-close" aria-label="' +
    e(t('Zavřít', 'Close')) +
    '">' +
    icon('x', 18) +
    '</button></div>' +
    '<div class="live-picker-body">' +
    (thumb ? '<img class="live-picker-shot" src="' + thumb + '" alt="">' : '') +
    '<div class="live-picker-list">' +
    list
      .map(
        (c) =>
          '<button type="button" class="live-pick-opt" data-live="choose" data-from="' +
          e(cardId) +
          '" data-to="' +
          e(c.id) +
          '">' +
          '<span class="row-thumb">' +
          photo(c) +
          '</span><span class="live-row-text"><b>' +
          e(c.name) +
          '</b><small>' +
          (c.set_id ? setSymbol(c.set_id, 13) : '') +
          e([c.set, c.code, c.number && '#' + c.number].filter(Boolean).join(' · ')) +
          '</small></span>' +
          (c.amount && c.currency ? '<b class="num">' + e(approx(c.amount, c.currency)) + '</b>' : '') +
          '</button>',
      )
      .join('') +
    '</div></div>' +
    '<div class="live-picker-foot"><a class="btn btn-glass btn-sm" href="' +
    e(href('scanner', { pick: cardId })) +
    '">' +
    e(t('Otevřít ve skeneru', 'Open in scanner')) +
    '</a></div></div>';
  r.picker.hidden = false;
}

function resolveInlinePick(r, fromId, toId) {
  r.picker.hidden = true;
  if (!toId) return;
  for (const tr of [...r.tracks, ...r.recent]) {
    if (tr.card === fromId) {
      tr.card = toId;
      tr.status = 'certain';
      tr.needFull = false;
      note(tr);
    }
  }
  const row = session.get(fromId);
  if (row && fromId !== toId) {
    session.delete(fromId);
    const existing = session.get(toId);
    if (existing) {
      existing.status = 'certain';
      existing.count = Math.max(existing.count, row.count);
    } else {
      session.set(toId, { ...row, id: toId, status: 'certain', at: Date.now() });
    }
  } else if (row) {
    row.status = 'certain';
  }
  r.panelSig = '';
  renderPanel(r);
}

/* ---------- The session ("Co vidím") ---------- */
function note(tr) {
  if (tr.noted && tr.noted !== tr.card) {
    const old = session.get(tr.noted);
    old?.uids.delete(tr.uid);
    if (old && !old.uids.size) session.delete(tr.noted);
    else if (old) (old.count = Math.min(old.count, old.uids.size)), (old.status = best(old));
  }
  tr.noted = tr.card;
  let row = session.get(tr.card);
  if (!row)
    session.set(tr.card, (row = { id: tr.card, uids: new Map(), count: 1, status: tr.status, thumb: tr.thumb, px: 0, at: Date.now(), choices: tr.choices || [] }));
  row.uids.set(tr.uid, tr.status);
  row.status = best(row);
  if (tr.choices?.length) row.choices = tr.choices;
  if (tr.thumb && (tr.capSize || 0) >= row.px) (row.thumb = tr.thumb), (row.px = tr.capSize || 0);
}

const best = (row) => [...row.uids.values()].reduce((a, b) => ((RANK[b] || 0) > (RANK[a] || 0) ? b : a), 'choose');

function countCopies(visible) {
  const now = {};
  for (const tr of visible) if (tr.card && tr.noted === tr.card) now[tr.card] = (now[tr.card] || 0) + 1;
  for (const [id, n] of Object.entries(now)) {
    const row = session.get(id);
    if (row && n > row.count) row.count = n;
  }
}

function renderPanel(r) {
  const rows = [...session.values()].sort((a, b) => b.at - a.at);
  const pending = r.tracks.filter((tr) => tr.needFull || tr.state === 'pending').length;
  const ownedSig = rows.map((x) => cards.get(x.id)?.owned || 0).join(',');
  const sig = rows.map((x) => x.id + x.status + x.count + (x.thumb ? 1 : 0)).join('|') + '/' + ownedSig + '/' + pending + '/' + r.panel.dataset.open;
  if (sig === r.panelSig) return;
  r.panelSig = sig;
  const head = r.panel.firstChild,
    list = r.panel.lastChild;
  if (!rows.length) {
    r.panel.hidden = true;
    return;
  }
  r.panel.hidden = false;
  let copies = 0,
    owned = 0,
    missingCertain = 0,
    total = 0,
    priced = 0;
  for (const x of rows) {
    const info = cards.get(x.id) || {};
    copies += x.count;
    if (info.owned) owned++;
    else if (x.status === 'certain') missingCertain++;
    const v = info.amount && info.currency ? inShown(info.amount, info.currency) : null;
    if (v != null) (total += v * x.count), priced++;
  }
  const open = r.panel.dataset.open === '1';
  head.innerHTML =
    '<button type="button" class="live-panel-toggle" data-live="toggle" aria-expanded="' +
    open +
    '"><b>' +
    e(t('Co vidím', 'What I see')) +
    '</b><span>' +
    f(rows.length) +
    ' ' +
    e(plural(rows.length, ['karta', 'karty', 'karet'], ['card', 'cards'])) +
    (copies > rows.length ? ' · ' + f(copies) + ' ' + e(t('ks', 'pcs')) : '') +
    '</span><span class="chip">' +
    icon('check', 12) +
    f(owned) +
    '</span><span class="chip is-missing">' +
    icon('plus', 12) +
    f(rows.length - owned) +
    '</span>' +
    (priced ? '<span class="live-total">' + e((shownCurrency() === 'CZK' ? '≈ ' : '') + money(total, shownCurrency(), shownCurrency() === 'CZK' ? 10 : Infinity)) + '</span>' : '') +
    (pending ? '<span class="live-busy" title="' + e(t('Upřesňuji', 'Refining')) + '">' + f(pending) + '</span>' : '') +
    icon('down', 16) +
    '</button>';
  list.innerHTML =
    rows.map((x) => rowHtml(x)).join('') +
    (open
      ? '<li class="live-list-end">' +
        (missingCertain
          ? '<button type="button" class="btn btn-primary btn-sm" data-live="add-missing">' +
            icon('plus', 15) +
            '<span>' +
            e(t('Přidat chybějící', 'Add missing')) +
            ' (' +
            f(missingCertain) +
            ')</span></button>'
          : '') +
        '<button type="button" class="live-clear" data-live="clear">' +
        e(t('Vymazat seznam', 'Clear the list')) +
        '</button></li>'
      : '');
}

function rowHtml(x) {
  const info = cards.get(x.id) || { name: x.id };
  const sure = x.status === 'certain';
  const hasAlts = !sure && (x.choices?.length || 0) > 1;
  const link = sure ? href('card', { id: x.id }) : href('scanner', { pick: x.id });
  const badge = sure ? '' : x.status === 'choose' ? t('vyber', 'pick') : t('asi', 'likely');
  return (
    '<li class="live-row ' +
    (info.owned ? 'is-owned' : 'is-missing') +
    '"><a href="' +
    e(link) +
    '"' +
    (hasAlts ? ' data-live="pick" data-card="' + e(x.id) + '"' : '') +
    '>' +
    (x.thumb ? '<img src="' + x.thumb + '" alt="">' : '<span class="live-thumb"></span>') +
    '<span class="live-row-text"><b>' +
    e(info.name) +
    (x.count > 1 ? ' <small>×' + f(x.count) + '</small>' : '') +
    '</b><small>' +
    e([info.number && '#' + info.number, info.set].filter(Boolean).join(' · ')) +
    '</small></span><span class="live-row-end">' +
    (info.amount && info.currency ? '<b>' + e(approx(info.amount, info.currency)) + '</b>' : '') +
    '<small>' +
    (info.owned ? icon('check', 12) + e(t('máš', 'owned') + ' ' + f(info.owned) + '×') : icon('plus', 12) + e(t('chybí', 'missing'))) +
    '</small>' +
    (badge ? '<i class="live-badge">' + e(badge) + '</i>' : '') +
    '</span></a>' +
    '<button type="button" class="live-quick-add" data-live="add" data-card="' +
    e(x.id) +
    '" aria-label="' +
    e(t('Přidat do sbírky: ', 'Add to collection: ') + info.name) +
    '" title="' +
    e(t('Přidat do sbírky', 'Add to collection')) +
    '">' +
    icon('plus', 16) +
    '</button></li>'
  );
}

/* ---------- Drawing ---------- */
/** After every detection: which outlines and labels exist and what they say. Where they are is
 * place()'s job, at display rate. */
function render(r, video) {
  const box = r.stage.getBoundingClientRect();
  const W = box.width,
    H = box.height;
  const scale = Math.max(W / video.videoWidth, H / video.videoHeight);
  const ox = (W - video.videoWidth * scale) / 2,
    oy = (H - video.videoHeight * scale) / 2;
  const toScreen = ([x, y]) => [x * video.videoWidth * scale + ox, y * video.videoHeight * scale + oy];
  const view = '0 0 ' + Math.round(W) + ' ' + Math.round(H);
  if (view !== r.view) r.svg.setAttribute('viewBox', (r.view = view));
  const shown = r.tracks.filter((tr) => tr.state !== 'gone');
  // One <polygon> per track, kept between frames (place() only moves its points).
  r.polys ||= new Map();
  const live = new Set(shown.map((tr) => tr.id));
  for (const [id, el] of r.polys) if (!live.has(id)) el.remove(), r.polys.delete(id);
  for (const tr of shown) {
    let el = r.polys.get(tr.id);
    if (!el) r.svg.append((el = document.createElementNS('http://www.w3.org/2000/svg', 'polygon'))), r.polys.set(tr.id, el);
    const info = tr.card && cards.get(tr.card);
    const cls = info ? (info.owned ? 'is-owned' : 'is-missing') : '';
    if (el.getAttribute('class') !== cls) el.setAttribute('class', cls);
  }
  const visible = shown.filter((tr) => {
    const [x, y] = toScreen(centre(tr.corners));
    return x > 0 && x < W && y > 0 && y < H;
  });
  const canIdentify = r.member || serverMatch !== false;
  const over = (el) => (el && el.offsetParent ? el.getBoundingClientRect() : null);
  const ceil = Math.max(60, ...[r.stage.parentElement?.querySelector('.scan-top > nav'), r.bar].map((el) => (over(el)?.bottom ?? 0) - box.top + 4));
  const floor = Math.min(H, (over(r.panel)?.top ?? Infinity) - box.top) - 8;
  r.tags ||= new Map();
  const keep = new Set();
  const fresh = [];
  for (const tr of visible) {
    const [, cy] = toScreen(centre(tr.corners));
    if (cy > floor + 8) continue;
    let tag = r.tags.get(tr.id);
    const info = tr.card && cards.get(tr.card);
    const html = labelHtml(tr, info, canIdentify);
    if (!tag) {
      tag = document.createElement(info ? 'a' : 'span');
      tag.dataset.track = tr.id;
      tag.style.visibility = 'hidden'; // until place() has put it on its card
      r.layer.append(tag);
      r.tags.set(tr.id, tag);
    }
    if (info && tag.tagName !== 'A') {
      const a = document.createElement('a');
      a.dataset.track = tr.id;
      a.style.left = tag.style.left;
      a.style.top = tag.style.top;
      tag.replaceWith(a);
      tag = a;
      r.tags.set(tr.id, tag);
    }
    if (info) {
      const hasAlts = tr.status !== 'certain' && (tr.choices?.length || 0) > 1;
      const link = tr.status === 'certain' ? href('card', { id: tr.card }) : href('scanner', { pick: tr.card });
      if (tag.getAttribute('href') !== link) tag.href = link;
      if (hasAlts) {
        tag.dataset.live = 'pick';
        tag.dataset.card = tr.card;
      } else {
        delete tag.dataset.live;
        delete tag.dataset.card;
      }
    }
    const cls = 'live-tag ' + (info ? (info.owned ? 'is-owned' : 'is-missing') : tr.state === 'pending' ? 'is-pending' : '');
    if (tag.className !== cls) tag.className = cls;
    if (tag.dataset.html !== html) (tag.innerHTML = html), (tag.dataset.html = html), fresh.push(tag);
    else if (!tag._w) fresh.push(tag);
    keep.add(tr.id);
  }
  for (const [id, tag] of r.tags) if (!keep.has(id)) tag.remove(), r.tags.delete(id);
  // Sizes are read once per change of text, all together, so placing never forces a layout.
  for (const tag of fresh) (tag._w = tag.offsetWidth), (tag._h = tag.offsetHeight);
  r.layout = { W, H, vw: video.videoWidth * scale, vh: video.videoHeight * scale, ox, oy, ceil, floor };
  place(r);
  countCopies(visible);
  summary(r, visible);
  renderPanel(r);
}

/** Where every outline and label is right now. Runs with each display frame: the drawn corners
 * glide towards the last detection, carried a little ahead by the card's measured speed, so the
 * overlay follows the picture between detections instead of jumping a few times a second. */
function place(r) {
  const L = r.layout;
  if (!L || !r.polys) return;
  const now = performance.now();
  const ease = 1 - Math.pow(0.001, Math.min(100, now - (r.placed || now)) / 220);
  r.placed = now;
  for (const tr of r.tracks) {
    const el = r.polys.get(tr.id);
    if (!el) continue;
    const src = tr.raw || tr.corners;
    const ahead = tr.vel ? Math.min(180, now - tr.seen) : 0;
    const target = src.map((p, i) => [p[0] + (tr.vel ? tr.vel[i][0] * ahead : 0), p[1] + (tr.vel ? tr.vel[i][1] * ahead : 0)]);
    tr.disp = tr.disp ? tr.disp.map((p, i) => [p[0] + (target[i][0] - p[0]) * ease, p[1] + (target[i][1] - p[1]) * ease]) : target;
    let pts = '',
      cx = 0,
      top = Infinity;
    for (const p of tr.disp) {
      const x = p[0] * L.vw + L.ox,
        y = p[1] * L.vh + L.oy;
      pts += x.toFixed(1) + ',' + y.toFixed(1) + ' ';
      cx += x / 4;
      if (y < top) top = y;
    }
    if (el._pts !== pts) el.setAttribute('points', (el._pts = pts));
    const tag = r.tags?.get(tr.id);
    if (!tag || !tag._w) continue;
    const half = tag._w / 2 + 8;
    const x = Math.min(Math.max(cx, half), Math.max(half, L.W - half));
    const y = Math.min(Math.max(top - 6, L.ceil + tag._h), Math.max(L.floor, L.ceil + tag._h));
    const tf = 'translate3d(' + (x - tag._w / 2).toFixed(1) + 'px,' + (y - tag._h).toFixed(1) + 'px,0)';
    if (tag._tf !== tf) {
      tag.style.transform = tag._tf = tf;
      tag.style.left = '0';
      tag.style.top = '0';
      tag.style.visibility = '';
    }
  }
}

function labelHtml(tr, info, canIdentify) {
  if (info)
    return (
      '<span class="dot">' +
      icon(info.owned ? 'check' : 'plus', 12) +
      '</span><b>' +
      e(info.name) +
      (tr.status === 'certain' ? '' : ' ?') +
      '</b>' +
      (info.amount && info.currency ? '<small>' + e(approx(info.amount, info.currency)) + '</small>' : '') +
      (info.owned ? '<small>' + f(info.owned) + '×</small>' : '')
    );
  if (tr.state === 'pending') return '<span class="dot"></span><b>' + e(t('Poznávám…', 'Identifying…')) + '</b>';
  if (tr.state === 'unknown') return '<span class="dot" data-live="retry-track" data-track="' + tr.id + '" title="' + e(t('Klepni pro nový pokus', 'Tap to retry')) + '">↻</span><b>' + e(t('Nepoznáno', 'Unknown')) + '</b>';
  return '<span class="dot"></span><b>' + e(canIdentify ? t('Drž v klidu…', 'Hold still…') : t('Karta', 'Card')) + '</b>';
}

function summary(r, shown) {
  const html = summaryHtml(r, shown);
  if (html === r.barHtml) return; // the bar is aria-live: write it only when it says something new
  r.barHtml = html;
  r.bar.innerHTML = html;
}
function summaryHtml(r, shown) {
  const modePill = r.detector === 'local-ai' ? '<span class="live-mode-dot" title="' + e(t('Detekce přímo v telefonu', 'On-device card detection')) + '">⚡</span>' : '';
  if (!navigator.onLine) {
    return modePill + '<span>' + e(t('Jsi offline — karty označuji lokálně, rozpoznání proběhne po připojení.', 'Offline — tracking locally, matching resumes online.')) + '</span>';
  }
  if (!shown.length) {
    return (
      modePill +
      '<span>' +
      e(
        r.detector === 'edges'
          ? t('Namiř kameru na karty na tmavším podkladu.', 'Point the camera at cards on a plain surface.')
          : t('Namiř kameru na karty na stole – klidně víc najednou.', 'Point the camera at cards on the table, several at once is fine.'),
      ) +
      '</span>'
    );
  }
  const unsure = shown.filter((tr) => tr.card && tr.status !== 'certain').length;
  return (
    modePill +
    '<span>' +
    e(t('V záběru', 'In view')) +
    ' <b>' +
    f(shown.length) +
    '</b> ' +
    e(plural(shown.length, ['karta', 'karty', 'karet'], ['card', 'cards'])) +
    '</span>' +
    (unsure ? '<span>' + e(t('Klepni na „?“ pro výběr varianty.', 'Tap “?” to pick the exact card.')) + '</span>' : '') +
    (!r.member && serverMatch === false ? '<span>' + e(t('Karty pozná AI pro přihlášené sběratele.', 'Signed-in collectors get cards identified by AI.')) + '</span>' : '') +
    (r.paused ? '<span>' + e(t('Limit rozpoznávání, chvíli počkej.', 'Recognition limit reached, wait a moment.')) + '</span>' : '')
  );
}

/* ---------- Geometry helper & thumbnail ---------- */
function grab(video, maxW, slot) {
  const s = Math.min(1, maxW / video.videoWidth);
  const w = Math.round(video.videoWidth * s),
    h = Math.round(video.videoHeight * s);
  const c = canvasOf(slot, w, h);
  c.getContext('2d', { willReadFrequently: true }).drawImage(video, 0, 0, w, h);
  return c;
}

function cutThumbFromCrop(cropCanvas) {
  const h = 112,
    w = Math.round((h * cropCanvas.width) / cropCanvas.height);
  const out = canvasOf('thumb', w, h);
  out.getContext('2d').drawImage(cropCanvas, 0, 0, w, h);
  return out.toDataURL('image/jpeg', 0.72);
}

/**
 * Fallback outline detector in a small frame (when neither on-device QuadDet nor server is ready):
 * gradient edges + flood fill + convex hull min-area rectangle.
 */
export function detectCards(img) {
  const { width: w, height: h, data } = img;
  const n = w * h;
  let g = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) g[i] = 0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2];
  g = blur(blur(g, w, h), w, h);
  const mag = new Float32Array(n);
  const hist = new Uint32Array(256);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx = g[i - w + 1] + 2 * g[i + 1] + g[i + w + 1] - g[i - w - 1] - 2 * g[i - 1] - g[i + w - 1];
      const gy = g[i + w - 1] + 2 * g[i + w] + g[i + w + 1] - g[i - w - 1] - 2 * g[i - w] - g[i - w + 1];
      const m = Math.min(255, (Math.abs(gx) + Math.abs(gy)) / 4);
      mag[i] = m;
      hist[m | 0]++;
    }
  let acc = 0,
    thr = 255;
  while (thr > 0 && acc < n * 0.14) acc += hist[thr--];
  thr = Math.max(thr, 10);
  const ring = [];
  for (let x = 0; x < w; x += 2) ring.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y += 2) ring.push(y * w, y * w + w - 1);
  const med = (k) => {
    const v = ring.map((i) => data[i * 4 + k]).sort((a, b) => a - b);
    return v[v.length >> 1];
  };
  const [br, bg, bb] = [med(0), med(1), med(2)];
  let edge = new Uint8Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const dr = data[j] - br,
      dg = data[j + 1] - bg,
      db = data[j + 2] - bb;
    edge[i] = mag[i] > thr || dr * dr + dg * dg + db * db > 2200 ? 1 : 0;
  }
  edge = dilate(edge, w, h);
  const outside = new Uint8Array(n);
  const stack = new Int32Array(n);
  let sp = 0;
  const push = (i) => {
    if (!outside[i] && !edge[i]) (outside[i] = 1), (stack[sp++] = i);
  };
  for (let x = 0; x < w; x++) push(x), push((h - 1) * w + x);
  for (let y = 0; y < h; y++) push(y * w), push(y * w + w - 1);
  while (sp) {
    const i = stack[--sp];
    const x = i % w;
    if (x > 0) push(i - 1);
    if (x < w - 1) push(i + 1);
    if (i >= w) push(i - w);
    if (i < n - w) push(i + w);
  }
  const shrink = 3;
  let inside = new Uint8Array(n);
  for (let i = 0; i < n; i++) inside[i] = outside[i] ? 0 : 1;
  for (let k = 0; k < shrink; k++) inside = erode(inside, w, h);
  const seen = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (!inside[i]) seen[i] = 1;
  const out = [];
  const minArea = n * 0.012;
  for (let s = 0; s < n; s++) {
    if (seen[s]) continue;
    let count = 0;
    const border = [];
    sp = 0;
    stack[sp++] = s;
    seen[s] = 1;
    while (sp) {
      const i = stack[--sp];
      count++;
      const x = i % w,
        y = (i / w) | 0;
      let edgeOfShape = x === 0 || y === 0 || x === w - 1 || y === h - 1;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i >= w ? i - w : -1, i < n - w ? i + w : -1]) {
        if (j < 0) continue;
        if (!inside[j]) edgeOfShape = true;
        else if (!seen[j]) (seen[j] = 1), (stack[sp++] = j);
      }
      if (edgeOfShape) border.push([x, y]);
    }
    if (count < minArea || count > n * 0.85 || border.length < 8) continue;
    const r = minRect(hull(border), shrink);
    if (!r) continue;
    const ratio = Math.min(r.w, r.h) / Math.max(r.w, r.h);
    const fill = count / r.core;
    if (ratio < 0.6 || ratio > 0.84 || fill < 0.78) continue;
    out.push({
      corners: r.corners.map(([x, y]) => [x / w, y / h]),
      rect: { cx: r.cx / w, cy: r.cy / h, w: r.w / w, h: r.h / h, angle: r.angle },
      size: Math.max(r.w / w, r.h / h),
    });
  }
  return out;
}
function blur(src, w, h) {
  const out = new Float32Array(src.length);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let s = 0,
        c = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx,
            yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          s += src[yy * w + xx];
          c++;
        }
      out[y * w + x] = s / c;
    }
  return out;
}
function dilate(src, w, h) {
  const out = new Uint8Array(src.length);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!src[y * w + x]) continue;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx,
            yy = y + dy;
          if (xx >= 0 && yy >= 0 && xx < w && yy < h) out[yy * w + xx] = 1;
        }
    }
  return out;
}
function hull(points) {
  const p = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [],
    upper = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), q) <= 0) lower.pop();
    lower.push(q);
  }
  for (const q of p.reverse()) {
    while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), q) <= 0) upper.pop();
    upper.push(q);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}
function erode(src, w, h) {
  const out = new Uint8Array(src.length);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      out[i] = src[i] && src[i - 1] && src[i + 1] && src[i - w] && src[i + w] ? 1 : 0;
    }
  return out;
}
function minRect(hp, pad = 0) {
  if (hp.length < 3) return null;
  let best = null;
  for (let i = 0; i < hp.length; i++) {
    const a = hp[i],
      b = hp[(i + 1) % hp.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!len) continue;
    const ux = (b[0] - a[0]) / len,
      uy = (b[1] - a[1]) / len;
    let minU = Infinity,
      maxU = -Infinity,
      minV = Infinity,
      maxV = -Infinity;
    for (const p of hp) {
      const u = p[0] * ux + p[1] * uy,
        v = -p[0] * uy + p[1] * ux;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    const w = maxU - minU,
      h = maxV - minV,
      area = w * h;
    if (best && area >= best.core) continue;
    const u0 = minU - pad,
      u1 = maxU + pad,
      v0 = minV - pad,
      v1 = maxV + pad;
    const pt = (u, v) => [u * ux - v * uy, u * uy + v * ux];
    best = {
      core: area,
      w: u1 - u0,
      h: v1 - v0,
      angle: Math.atan2(uy, ux),
      cx: ((u0 + u1) / 2) * ux - ((v0 + v1) / 2) * uy,
      cy: ((u0 + u1) / 2) * uy + ((v0 + v1) / 2) * ux,
      corners: [pt(u0, v0), pt(u1, v0), pt(u1, v1), pt(u0, v1)],
    };
  }
  return best;
}
