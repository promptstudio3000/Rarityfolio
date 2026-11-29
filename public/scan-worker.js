// The live view's detector off the main thread (design/SKENER-AUDIT.md, N1). The page sends one
// ImageBitmap of the camera per detection; this worker finds the cards on it and keeps that same
// frame, so the card crops asked for a moment later are cut from exactly the picture the corners
// belong to. Nothing here touches the DOM; the geometry is shared with the page (scan-detect.js).
//
//   → { type: 'init', id, model }                     ← { type: 'init', ok }
//   → { type: 'detect', id, bitmap, conf, side }       ← { type: 'detect', id, quads, ms, fp: { width, height, data } }
//   → { type: 'crop', id, frame, items: [{ corners }] }
//                                                ← { type: 'crop', id, items: [{ sharp, fast, num, thumb } | null] | null }
//   fp is a small RGBA copy of the frame for the tracker's card fingerprints; fast / num / thumb are
//   JPEG blobs (256 × 358 for the picture match, 640 × 890 for the number, a 112 px high thumbnail).
import { ensureLocalDetector, detectOnDevice, portraitQuad, warpQuad, sharpness, canvasOf } from './scan-detect.js';

let frame = null; // { id, bitmap }: the last frame that was searched
const jpeg = (canvas, quality) => canvas.convertToBlob({ type: 'image/jpeg', quality });

async function detect(m) {
  frame?.bitmap.close?.();
  frame = { id: m.id, bitmap: m.bitmap };
  const started = performance.now();
  const { width: w, height: h } = m.bitmap;
  const quads = await detectOnDevice(m.bitmap, w, h, m.conf || 0.28, m.side || 640);
  const k = Math.min(1, 320 / w);
  const fw = Math.max(1, Math.round(w * k)),
    fh = Math.max(1, Math.round(h * k));
  const small = canvasOf('fp', fw, fh);
  const ctx = small.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(m.bitmap, 0, 0, fw, fh);
  const img = ctx.getImageData(0, 0, fw, fh);
  self.postMessage({ type: 'detect', id: m.id, quads, ms: performance.now() - started, fp: { width: fw, height: fh, data: img.data } }, [img.data.buffer]);
}

async function crop(m) {
  if (!frame || frame.id !== m.frame) return self.postMessage({ type: 'crop', id: m.id, items: null });
  const { width: w, height: h } = frame.bitmap;
  const shot = canvasOf('shot', w, h);
  shot.getContext('2d', { willReadFrequently: true }).drawImage(frame.bitmap, 0, 0);
  const items = [];
  for (const it of m.items || []) {
    const pq = portraitQuad(it.corners, w, h);
    const fast = warpQuad(shot, pq, 256, 358, 'crop');
    if (!fast) {
      items.push(null);
      continue;
    }
    const sharp = sharpness(fast);
    const fastBlob = await jpeg(fast, 0.8);
    const th = canvasOf('thumb', Math.round((112 * fast.width) / fast.height), 112);
    th.getContext('2d').drawImage(fast, 0, 0, th.width, th.height);
    const thumb = await jpeg(th, 0.72);
    const num = warpQuad(shot, pq, 640, 890, 'num');
    items.push({ sharp, fast: fastBlob, thumb, num: num ? await jpeg(num, 0.86) : null });
  }
  self.postMessage({ type: 'crop', id: m.id, items });
}

// One message at a time, in the order they came: a crop always refers to the frame before it.
let chain = Promise.resolve();
self.onmessage = (ev) => {
  const m = ev.data;
  chain = chain
    .then(async () => {
      if (m.type === 'init') return self.postMessage({ type: 'init', id: m.id, ok: await ensureLocalDetector(m.model) });
      if (m.type === 'detect') return detect(m);
      if (m.type === 'crop') return crop(m);
    })
    .catch((err) => self.postMessage({ type: m.type, id: m.id, error: String(err?.message || err) }));
};
