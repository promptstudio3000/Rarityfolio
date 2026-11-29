// AI grading · the live camera of the grading wizard (design/GRADING-AI.md, kap. 5.2 a 5.3).
// Every ~150 ms a small frame is checked: card found, whole, close enough, held parallel (or
// tilted over the asked axis), no clipped highlights, steady. The checks are summed up as ONE
// tip for the user ("Přibliž telefon", "Drž v klidu…"), not as raw numbers. When everything holds
// for a moment the wizard takes the photo in full resolution (ImageCapture where the browser has
// it, else the full video frame). After a few seconds without a shot the limits relax: the photo
// is measured properly afterwards anyway, and the review screen says when it should be retaken.
// The scanner's camera (public/camera.js) is separate; this one stops when the wizard closes.
import { t } from './ui.js';
import { coarseQuad, lineQuad, adaptiveQuad, edgeMap, CARD_MM } from './v2-grade-cv.js';
import { sharpness } from './scan-detect.js';
import { pickBestCloseUpLens, listBackCameras, shortLensName, waitCameraStable } from './camera.js';

export const SMALL = 420; // px, longer side of the frame the live checks use
/** Live limits. `relaxed` replaces `flat` after LIVE.relaxAfter ms without a photo. */
export const LIVE = {
  flat: { ppm: 15, keystone: 0.08, glare: 0.06, steady: 0.042 }, // forgiving hand-held limits; 2D warp handles perspective
  relaxed: { ppm: 11, keystone: 0.125, glare: 0.1, steady: 0.055 },
  tilt: { ppm: 10, tilt: 0.05, glare: 0.18, steady: 0.055 },
  dark: 40,
  hold: 240, // ms everything must hold before auto-shot (paired with 3-frame sharpest burst)
  relaxAfter: 3500,
};

export const cameraSupported = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && globalThis.isSecureContext !== false;

const len = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);

/**
 * Checks one small frame. step = { kind: 'flat'|'tilt', axis: 'h'|'v' }; ctx keeps the state of
 * the running camera between frames: { capW (longer side of the photo that will be taken, px),
 * history: [], lines: 0, relaxed }. Returns { quad, ok, checks: { key: bool }, tip, ppm }.
 * tip is the one thing the user should do now (see tipText), in the order a person fixes them.
 */
export function liveCheck(full, step, ctx) {
  const tilt = step.kind === 'tilt';
  const lim = tilt ? LIVE.tilt : ctx.relaxed ? LIVE.relaxed : LIVE.flat;
  ctx.history ||= [];
  ctx.lines ||= 0;
  // ctx.roi (frame px): the guide frame with some room around it. The card is put there, so only
  // that part is searched: a busy table outside the frame cannot be taken for the card.
  const roi = ctx.roi ? clampRoi(ctx.roi, full) : null;
  const img = roi ? crop(full, roi) : full;
  const longSide = Math.max(full.width, full.height);
  const res = liveIn(img, step, ctx, tilt, lim, longSide, !!roi);
  if (roi && res.quad) res.quad = res.quad.map(([x, y]) => [x + roi.x, y + roi.y]);
  return res;
}
function clampRoi(r, img) {
  const x = Math.max(0, Math.floor(r.x)),
    y = Math.max(0, Math.floor(r.y));
  const w = Math.min(img.width - x, Math.ceil(r.w)),
    h = Math.min(img.height - y, Math.ceil(r.h));
  return w > 40 && h > 40 ? { x, y, w, h } : null;
}
function crop(img, { x, y, w, h }) {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let row = 0; row < h; row++) out.set(img.data.subarray(((y + row) * img.width + x) * 4, ((y + row) * img.width + x + w) * 4), row * w * 4);
  return { width: w, height: h, data: out };
}
function liveIn(img, step, ctx, tilt, lim, longSide, cropped) {
  let q = coarseQuad(img);
  const ratioDev = (c) => {
    const r = (len(c[0], c[1]) + len(c[3], c[2])) / (len(c[1], c[2]) + len(c[0], c[3]));
    return Math.abs(Math.min(r, 1 / r) / (CARD_MM.w / CARD_MM.h) - 1);
  };
  // Straight lines when the colour outline fails (busy background), every few frames: slower.
  // The cropped frame is small enough to try them on every frame.
  if ((!q || q.touches || (!tilt && ratioDev(q.corners) > 0.12)) && (cropped || ctx.lines++ % 3 === 0)) {
    const E = edgeMap(img);
    q = lineQuad(img, E, { aspect: !tilt }) || adaptiveQuad(img, E, { aspect: !tilt }) || q;
  }
  const res = { quad: q?.corners || null, checks: {}, ok: false, ppm: 0, tip: 'find' };
  if (!q) {
    ctx.history = [];
    ctx.smoothQuad = null;
    // Too dark to find anything: say so (the wizard switches the torch on). Only real darkness:
    // the dark mat we ask for is dim too, and a card on it is found by its bright face.
    let lum = 0,
      n = 0;
    for (let i = 0; i < img.data.length; i += 4 * 7) {
      lum += 0.299 * img.data[i] + 0.587 * img.data[i + 1] + 0.114 * img.data[i + 2];
      n++;
    }
    if (n && lum / n < 15) res.tip = 'dark';
    return res;
  }
  // Smooth the live quad with EMA so the visual overlay & steadiness don't jump from single-frame noise.
  const diagImg = Math.hypot(img.width, img.height);
  if (ctx.smoothQuad) {
    const jump = Math.max(...q.corners.map((p, j) => len(p, ctx.smoothQuad[j]))) / diagImg;
    if (jump < 0.12) {
      ctx.smoothQuad = q.corners.map((p, j) => [
        ctx.smoothQuad[j][0] * 0.55 + p[0] * 0.45,
        ctx.smoothQuad[j][1] * 0.55 + p[1] * 0.45,
      ]);
      res.quad = ctx.smoothQuad;
    } else {
      ctx.smoothQuad = q.corners;
    }
  } else {
    ctx.smoothQuad = q.corners;
  }
  const c = res.quad || q.corners;
  const ck = res.checks;
  ck.card = true;
  const margin = 0.015 * Math.max(img.width, img.height);
  ck.whole = c.every(([x, y]) => x > margin && y > margin && x < img.width - margin && y < img.height - margin);
  const scale = (ctx.capW || longSide) / longSide;
  const sides = [len(c[0], c[1]), len(c[3], c[2]), len(c[1], c[2]), len(c[0], c[3])];
  const ppm = Math.min(Math.min(...sides) * scale / CARD_MM.w, Math.max(...sides) * scale / CARD_MM.h);
  res.ppm = ppm;
  ck.near = ppm >= lim.ppm;
  const kTB = Math.abs(len(c[0], c[1]) / len(c[3], c[2]) - 1),
    kLR = Math.abs(len(c[1], c[2]) / len(c[0], c[3]) - 1);
  if (tilt) ck.tilt = (step.axis === 'v' ? kLR : kTB) >= lim.tilt;
  else ck.flat = Math.max(kTB, kLR) <= lim.keystone;
  // Clipped highlights and brightness inside the card (bounding box of the outline).
  const xs = c.map((p) => p[0]),
    ys = c.map((p) => p[1]);
  const x0 = Math.max(0, Math.floor(Math.min(...xs))),
    x1 = Math.min(img.width - 1, Math.ceil(Math.max(...xs)));
  const y0 = Math.max(0, Math.floor(Math.min(...ys))),
    y1 = Math.min(img.height - 1, Math.ceil(Math.max(...ys)));
  let clip = 0,
    n = 0,
    lum = 0;
  const d = img.data;
  for (let y = y0; y <= y1; y += 2)
    for (let x = x0; x <= x1; x += 2) {
      const i = (y * img.width + x) * 4;
      n++;
      lum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      if (Math.min(d[i], d[i + 1], d[i + 2]) >= 235 && Math.max(d[i], d[i + 1], d[i + 2]) >= 250) clip++;
    }
  ck.glare = (n ? clip / n : 0) <= lim.glare;
  ck.light = (n ? lum / n : 255) >= LIVE.dark;
  // Steady: the outline barely moves over the last frames.
  ctx.history.push(c);
  if (ctx.history.length > 5) ctx.history.shift();
  const diag = Math.hypot(img.width, img.height);
  const moved = ctx.history.length < 3 ? 1 : Math.max(...ctx.history.map((h) => Math.max(...h.map((p, j) => len(p, c[j]))))) / diag;
  ck.steady = moved <= lim.steady;
  res.tip = !ck.whole ? 'back' : !ck.near ? 'closer' : tilt && !ck.tilt ? 'tilt' : !tilt && !ck.flat ? 'flat' : !ck.glare ? 'glare' : !ck.light ? 'dark' : !ck.steady ? 'steady' : 'ok';
  res.ok = res.tip === 'ok';
  return res;
}

/** The tip as a short instruction and a calmer second line. */
export function tipText(tip, step) {
  const tilt = step.kind === 'tilt';
  switch (tip) {
    case 'find':
      return tilt
        ? [t('Hledám kartu', 'Looking for the card'), t('Celá karta musí být v záběru.', 'The whole card has to be in view.')]
        : [t('Polož kartu do rámečku', 'Put the card in the frame'), t('Na tmavé podložce ji najdu nejlíp.', 'A dark mat makes it easiest to find.')];
    case 'back':
      return [t('Trochu oddal telefon', 'Move the phone back a bit'), t('Kolem karty nech kousek podložky.', 'Leave a little mat around the card.')];
    case 'closer':
      return tilt
        ? [t('Přibliž telefon', 'Move the phone closer'), t('Karta má zabrat většinu obrazu.', 'The card should fill most of the picture.')]
        : [t('Přibliž telefon blíž', 'Move the phone closer'), t('Karta má vyplnit rámeček.', 'The card should fill the frame.')];
    case 'flat':
      return [t('Drž telefon rovně nad kartou', 'Hold the phone flat over the card'), t('Jako když fotíš dokument, ne šikmo.', 'Like scanning a document, not at an angle.')];
    case 'tilt':
      return step.axis === 'v'
        ? [t('Nakloň telefon do strany', 'Tilt the phone sideways'), t('Asi o 30–45°, levý okraj karty dál od tebe.', 'About 30–45°, the left edge of the card further away.')]
        : [t('Nakloň telefon k sobě', 'Tilt the phone towards you'), t('Asi o 30–45°, horní okraj karty dál od tebe.', 'About 30–45°, the top edge of the card further away.')];
    case 'glare':
      return [t('Odlesk na kartě', 'Glare on the card'), t('Posuň trochu telefon nebo lampu.', 'Move the phone or the lamp a little.')];
    case 'glare_torch':
      return [t('Svítilna se odráží', 'The torch reflects'), t('Nakloň telefon trochu do strany, nebo svítilnu vypni.', 'Tilt the phone a little, or switch the torch off.')];
    case 'dark_torch':
      return [t('Pořád málo světla', 'Still too dark'), t('Rozsviť ještě lampu, nebo jdi blíž k oknu.', 'Turn on a lamp too, or move nearer a window.')];
    case 'dark':
      return [t('Přidej světlo', 'Add some light'), t('Rozsviť lampu, nebo zapni svítilnu nahoře.', 'Turn on a lamp, or the torch at the top.')];
    case 'steady':
      return [t('Drž v klidu…', 'Hold still…'), t('Hned to vyfotím.', 'Taking it in a moment.')];
    case 'ok':
      return [t('Super, nehýbej se', 'Great, don’t move'), t('Fotím…', 'Taking the photo…')];
    default:
      return ['', ''];
  }
}

/**
 * Opens the back camera on a <video>, in the highest video resolution the phone offers.
 * grab() returns { blob, scale }: the photo and how many of its pixels make one video pixel, so a
 * card outline found in the live frame can be carried over to the photo.
 *
 * The photo is the video frame itself. ImageCapture.takePhoto() switched the sensor to its photo
 * mode on Android: the preview jumped and the photo had another field of view (4:3 instead of
 * the 16:9 preview), so the card came out smaller than in the frame and was often not found.
 * takePhoto() is only used when the video is small (under 2 500 px) and the photo has the same
 * proportions as the preview.
 * torch: the phone's LED as a steady light (Android Chrome; iOS Safari does not offer it).
 */
export async function openCamera(video, preferredDeviceId = '') {
  video.classList.add('is-warming');
  let stream = null;
  let savedId = preferredDeviceId;
  if (!savedId) {
    try {
      savedId = localStorage.getItem('poke-camera-device') || '';
    } catch {}
  }
  try {
    // 2560x1440 ideal keeps mobile sensors in a single stable video FOV (avoids 4K->photo crop jumps).
    const baseVideo = { width: { ideal: 2560 }, height: { ideal: 1440 }, frameRate: { ideal: 30 } };
    const req = savedId ? { deviceId: { exact: savedId }, ...baseVideo } : { facingMode: { ideal: 'environment' }, ...baseVideo };
    stream = await navigator.mediaDevices
      .getUserMedia({ audio: false, video: req })
      .catch((err) =>
        savedId && err.name === 'OverconstrainedError'
          ? navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, ...baseVideo } })
          : Promise.reject(err),
      );
    // Pick the closest-focusing rear lens (e.g. AF Macro on iPhone Pro or shortest focusDistance on Android).
    stream = await pickBestCloseUpLens(stream, baseVideo, savedId);
    video.srcObject = stream;
    await video.play().catch(() => {});
    // Keep video hidden only while sensor FOV & dimensions settle (~650 ms), then ALWAYS reveal.
    await waitCameraStable(video, { minMs: 650, maxMs: 950, alive: () => video.isConnected });
  } finally {
    video.classList.remove('is-warming');
  }
  const track = stream.getVideoTracks()[0];
  const caps = track.getCapabilities?.() || {};
  const cameras = await listBackCameras();
  const deviceId = track.getSettings?.().deviceId || savedId || '';
  const idx = Math.max(0, cameras.findIndex((c) => c.deviceId === deviceId));
  const lensName = shortLensName(track.label || cameras[idx]?.label || '', idx);
  const cam = {
    stream,
    track,
    video, // the wizard may re-render: it points the stream at its new <video> and updates this
    cameras,
    deviceId,
    lensName,
    photoLong: 0, // longer side of a takePhoto() picture, once one was taken
    get capW() {
      return Math.max(cam.video.videoWidth, cam.video.videoHeight, cam.photoLong);
    },
    zoom: caps.zoom && caps.zoom.max >= 2 ? 1 : 0, // 0 = no zoom control
    async refocus() {
      try {
        if (caps.focusMode?.includes?.('single-shot')) {
          await track.applyConstraints({ advanced: [{ focusMode: 'single-shot' }] });
          if (caps.focusMode?.includes?.('continuous')) {
            setTimeout(() => track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {}), 900);
          }
        } else if (caps.focusMode?.includes?.('continuous')) {
          await track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] });
        }
      } catch {}
    },
    async setZoom(z) {
      try {
        await track.applyConstraints({ advanced: [{ zoom: z }] });
        cam.zoom = z;
      } catch {
        /* zoom not applied: keep going */
      }
    },
    torchSupported: !!caps.torch,
    torch: false,
    async setTorch(on) {
      if (!cam.torchSupported) return false;
      try {
        await track.applyConstraints({ advanced: [{ torch: !!on }] });
        cam.torch = !!on;
      } catch {
        cam.torchSupported = false;
      }
      return cam.torch;
    },
    async grab() {
      const v = cam.video;
      const vw = v.videoWidth,
        vh = v.videoHeight;
      // Only fall back to ImageCapture.takePhoto() when the video stream is low-res (<1600px),
      // so 1080p/1440p phones capture instantaneously from the stabilized preview with zero FOV jump.
      if (Math.max(vw, vh) < 1600 && 'ImageCapture' in globalThis) {
        try {
          const blob = await new ImageCapture(track).takePhoto();
          const bmp = await createImageBitmap(blob);
          const same = Math.abs(bmp.width / bmp.height - vw / vh) < 0.03;
          const scale = bmp.width / vw;
          bmp.close?.();
          if (same && scale > 1.2) {
            cam.photoLong = Math.max(vw, vh) * scale;
            return { blob, scale };
          }
        } catch {
          /* the video frame below */
        }
      }
      // Micro-burst: capture 3 rapid video frames (~120 ms total) and automatically pick the sharpest one
      // by Laplacian variance over the central card region, canceling hand-held micro-shake!
      const scoreCanvas = document.createElement('canvas');
      const sw = 280,
        sh = Math.max(160, Math.round((vh / vw) * sw));
      scoreCanvas.width = sw;
      scoreCanvas.height = sh;
      const sctx = scoreCanvas.getContext('2d', { willReadFrequently: true });
      let bestCanvas = null;
      let bestScore = -1;
      for (let i = 0; i < 3; i++) {
        if (i > 0) await new Promise((r) => setTimeout(r, 55));
        const frame = document.createElement('canvas');
        frame.width = vw;
        frame.height = vh;
        frame.getContext('2d').drawImage(v, 0, 0);
        // Score central 70% where the card sits so background movement doesn't bias sharpness.
        const sx = Math.round(vw * 0.15),
          sy = Math.round(vh * 0.15),
          cw = Math.round(vw * 0.7),
          ch = Math.round(vh * 0.7);
        sctx.drawImage(frame, sx, sy, cw, ch, 0, 0, sw, sh);
        const sc = sharpness(scoreCanvas);
        if (sc > bestScore || !bestCanvas) {
          bestScore = sc;
          bestCanvas = frame;
        }
      }
      return { blob: await new Promise((r) => bestCanvas.toBlob(r, 'image/jpeg', 0.96)), scale: 1 };
    },
    stop() {
      stream.getTracks().forEach((tr) => tr.stop());
      if (cam.video.srcObject === stream) cam.video.srcObject = null;
    },
  };
  return cam;
}
