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

function theWorker() {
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
  return worker;
}

/**
 * Loads the model ahead of the first photo. The first time a device fetches about 19 MB for it,
 * which takes seconds: asked for when the collector picks something that will need the model
 * ("Bez pozadí", "Víc kusů"), so the wait falls into the time they frame the shot.
 */
export function warmUp() {
  try {
    theWorker().postMessage({ type: 'init', id: 0 });
  } catch {
    // The first photo will try again.
  }
}

function segment(bitmap) {
  return new Promise((done) => {
    const id = ++seq;
    waiting.set(id, done);
    theWorker().postMessage({ type: 'segment', id, bitmap, threshold: 0.48, closeHoles: true }, [bitmap]);
  });
}

/** The islands of a mask: a label for every pixel, and each island's size and box (index 0 is the background). */
function islands(alpha, w, h, level = 45) {
  const label = new Int32Array(w * h);
  const queue = new Int32Array(w * h);
  const list = [null];
  for (let start = 0; start < alpha.length; start++) {
    if (alpha[start] < level || label[start]) continue;
    const id = list.length;
    const box = { size: 0, x0: w, y0: h, x1: 0, y1: 0 };
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    label[start] = id;
    while (head < tail) {
      const i = queue[head++];
      const x = i % w;
      const y = (i - x) / w;
      if (x < box.x0) box.x0 = x;
      if (x > box.x1) box.x1 = x;
      if (y < box.y0) box.y0 = y;
      if (y > box.y1) box.y1 = y;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (j < 0 || j >= alpha.length || label[j] || alpha[j] < level) continue;
        label[j] = id;
        queue[tail++] = j;
      }
    }
    box.size = tail;
    list.push(box);
  }
  return { label, list };
}

/**
 * Clears what the model kept besides the item: islands far smaller than the largest one (a
 * reflection, the corner of something behind). Parts of an item in several pieces stay.
 */
export function dropSpecks(alpha, w, h) {
  const { label, list } = islands(alpha, w, h);
  const least = Math.max(0, ...list.slice(1).map((x) => x.size)) * 0.05;
  for (let i = 0; i < alpha.length; i++) if (label[i] && list[label[i]].size < least) alpha[i] = 0;
  return alpha;
}

/**
 * The pieces in a mask of several items (a shelf, a table): a box for every island that is not a
 * speck, as parts of the picture from 0 to 1 with a little room around, in reading order.
 */
export function piecesIn(alpha, w, h, { most = 24 } = {}) {
  // Items close together run into one island where the model is only half sure: when one island
  // takes most of what was found, the mask is read again at a stricter level.
  let all = [];
  for (const level of [45, 128, 200, 235]) {
    all = islands(alpha, w, h, level).list.slice(1);
    const sum = all.reduce((n, x) => n + x.size, 0);
    if (!all.length || Math.max(...all.map((x) => x.size)) < sum * 0.7) break;
  }
  const largest = Math.max(0, ...all.map((x) => x.size));
  const pad = 0.015;
  // A part lying inside the box of a larger one belongs to it (a label on a box, a hole's far side).
  const kept = [];
  for (const b of all.filter((b) => b.size >= largest * 0.04 && b.size >= w * h * 0.002).sort((a, b) => b.size - a.size)) {
    const midX = (b.x0 + b.x1) / 2;
    const midY = (b.y0 + b.y1) / 2;
    if (!kept.some((k) => midX >= k.x0 && midX <= k.x1 && midY >= k.y0 && midY <= k.y1)) kept.push(b);
  }
  const boxes = kept
    .slice(0, most)
    .map((b) => {
      const x = Math.max(0, b.x0 / w - pad);
      const y = Math.max(0, b.y0 / h - pad);
      return { x, y, w: Math.min(1, (b.x1 + 1) / w + pad) - x, h: Math.min(1, (b.y1 + 1) / h + pad) - y };
    });
  return inReadingOrder(boxes);
}

/** Boxes in reading order: rows from the top, each from the left (a box belongs to the row its middle falls in). */
export function inReadingOrder(boxes) {
  const rows = [];
  for (const b of [...boxes].sort((a, b) => a.y - b.y)) {
    const row = rows.find((r) => b.y + b.h / 2 < r.bottom && b.y + b.h / 2 > r.top);
    if (row) row.items.push(b);
    else rows.push({ top: b.y, bottom: b.y + b.h, items: [b] });
  }
  return rows.flatMap((r) => r.items.sort((a, b) => a.x - b.x));
}

/**
 * The pieces lying on a plain ground (a wall, a table top, a sheet), read from the colours alone:
 * what differs from the colour of the picture's edge is an item. `px` is RGBA. An empty list when
 * the edge is not one plain colour or fewer than two pieces come out. The model reads a group of
 * items as one thing; this reading is the one that tells them apart.
 */
export function piecesOnGround(px, w, h, opts) {
  const band = Math.max(2, Math.round(Math.min(w, h) * 0.02));
  const edge = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (x >= band && x < w - band && y >= band && y < h - band) {
        x = w - band - 1;
        continue;
      }
      edge.push((y * w + x) * 4);
    }
  }
  const middle = (c) => edge.map((i) => px[i + c]).sort((a, b) => a - b)[edge.length >> 1];
  const ground = [middle(0), middle(1), middle(2)];
  const far = (i) => Math.max(Math.abs(px[i] - ground[0]), Math.abs(px[i + 1] - ground[1]), Math.abs(px[i + 2] - ground[2]));
  // How much the ground itself varies (light falling off, grain): seven tenths of the edge lie within this.
  const spread = edge.map(far).sort((a, b) => a - b)[Math.floor(edge.length * 0.7)];
  if (spread > 30) return [];
  const limit = Math.max(26, spread * 2.2);
  const alpha = new Uint8Array(w * h);
  for (let i = 0; i < alpha.length; i++) alpha[i] = far(i * 4) > limit ? 255 : 0;
  const boxes = piecesIn(alpha, w, h, opts);
  return boxes.length > 1 && boxes.reduce((n, b) => n + b.w * b.h, 0) < 0.9 ? boxes : [];
}

/** A small copy of the picture's pixels, for reading its colours. */
function smallPixels(bitmap, side = 320) {
  const k = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * k));
  canvas.height = Math.max(1, Math.round(bitmap.height * k));
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return ctx.getImageData(0, 0, canvas.width, canvas.height);
}

/**
 * The pieces told apart in a photo of several items; an empty list when none are. Two readings:
 * the model's mask stands when it tells at least two pieces apart (it keeps an item whole even
 * where its print has the colour of the table); where it sees the group as one thing, the colours
 * against a plain ground are read instead.
 */
export async function findPieces(file) {
  let byModel = [];
  let byGround = [];
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    try {
      const small = smallPixels(bitmap);
      byGround = piecesOnGround(small.data, small.width, small.height);
    } catch {
      // The colours could not be read; the model's reading stands alone.
    }
    // The bitmap goes to the worker for good, so the colours were read first.
    const m = await segment(bitmap);
    if (!m.error && m.alpha) byModel = piecesIn(new Uint8Array(m.alpha), m.width, m.height);
  } catch {
    // What was read so far stands.
  }
  return byModel.length > 1 || !byGround.length ? byModel : byGround;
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
