// A photo without its background, for "Bez pozadí" in the capture screen: the model and the
// compositor of the LabMasking studio (lab-mask-worker.js, lab-mask-gl.js), run once per photo
// in the device. The model loads on the first photo.
import { createMaskCompositor } from './lab-mask-gl.js';

const MAX_SIDE = 1600;
let worker = null;
let seq = 0;
const waiting = new Map();
let canvas = null;
let compositor = null;

function segment(bitmap) {
  if (!worker) {
    worker = new Worker('/lab-mask-worker.js', { type: 'module' });
    worker.onmessage = (ev) => {
      const m = ev.data || {};
      if (m.type !== 'segment') return;
      waiting.get(m.id)?.(m);
      waiting.delete(m.id);
    };
    worker.onerror = () => {
      for (const done of waiting.values()) done({ error: 'worker_failed' });
      waiting.clear();
      worker = null;
    };
  }
  return new Promise((done) => {
    const id = ++seq;
    waiting.set(id, done);
    worker.postMessage({ type: 'segment', id, bitmap, threshold: 0.48, closeHoles: true }, [bitmap]);
  });
}

/**
 * Clears what the model kept besides the item: islands far smaller than the largest one (a
 * reflection, the corner of something behind). Parts of an item in several pieces stay.
 */
export function dropSpecks(alpha, w, h) {
  const label = new Int32Array(w * h);
  const queue = new Int32Array(w * h);
  const sizes = [0];
  for (let start = 0; start < alpha.length; start++) {
    if (alpha[start] < 45 || label[start]) continue;
    const id = sizes.length;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    label[start] = id;
    while (head < tail) {
      const i = queue[head++];
      const x = i % w;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (j < 0 || j >= alpha.length || label[j] || alpha[j] < 45) continue;
        label[j] = id;
        queue[tail++] = j;
      }
    }
    sizes.push(tail);
  }
  const least = Math.max(...sizes) * 0.05;
  for (let i = 0; i < alpha.length; i++) if (label[i] && sizes[label[i]] < least) alpha[i] = 0;
  return alpha;
}

/**
 * The photo with its background turned into a plain white studio, as a JPEG file, or null when
 * no item could be told from the background (nothing found, or nearly the whole picture): the
 * photo then stays as it was taken.
 */
export async function cutOut(file) {
  let img = null;
  try {
    img = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const m = await segment(await createImageBitmap(img));
    const seen = m.bbox?.coverage || 0;
    if (m.error || !m.alpha || seen < 0.02 || seen > 0.92) return null;
    canvas ||= document.createElement('canvas');
    compositor ||= createMaskCompositor(canvas);
    compositor.updateMask(dropSpecks(new Uint8Array(m.alpha), m.width, m.height), m.width, m.height);
    const k = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
    compositor.render(img, {
      width: Math.max(2, Math.round(img.width * k)),
      height: Math.max(2, Math.round(img.height * k)),
      bgMode: 'white',
      strength: 1,
      edgeGlow: false,
      exportMode: true,
    });
    const blob = await new Promise((done) => canvas.toBlob(done, 'image/jpeg', 0.9));
    if (!blob) return null;
    return new File([blob], file.name.replace(/\.[a-z0-9]+$/i, '') + '-cut.jpg', { type: 'image/jpeg' });
  } catch {
    return null;
  } finally {
    img?.close?.();
  }
}
