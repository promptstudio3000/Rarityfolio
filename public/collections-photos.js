// Same size and quality on every plan. Thumbnails use the same encoder too.
// Drawing through a canvas drops EXIF, GPS included; the server strips anything left anyway.
import { api } from './ui.js';

const webpOk = (() => {
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    return c.toDataURL('image/webp').startsWith('data:image/webp');
  } catch {
    return false;
  }
})();

async function bitmap(file) {
  try {
    // Phones store the turn of the camera in EXIF; from-image applies it before EXIF is gone.
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}
const PHOTO = { max: 2048, detail: 2560, quality: 0.82 };

function encode(src, max, quality = 0.82) {
  const w0 = src.width,
    h0 = src.height;
  const k = Math.min(1, max / Math.max(w0, h0));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w0 * k));
  c.height = Math.max(1, Math.round(h0 * k));
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, 0, 0, c.width, c.height);
  return new Promise((resolve, reject) =>
    c.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('invalid_image'))),
      webpOk ? 'image/webp' : 'image/jpeg',
      webpOk ? quality : Math.min(0.9, quality + 0.03),
    ),
  );
}
const base64 = (blob) =>
  new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1]);
    r.onerror = () => reject(new Error('invalid_image'));
    r.readAsDataURL(blob);
  });

/** One photo as base64, at most `max` px and `bytes` large (an offer's photo, offers.js). */
export async function photoBase64(file, max, bytes) {
  const src = await bitmap(file);
  for (const [size, quality] of [[max, 0.82], [max, 0.65], [max * 0.7, 0.65], [max * 0.5, 0.6]]) {
    const blob = await encode(src, size, quality);
    if (blob.size <= bytes) return base64(blob);
  }
  throw new Error('too_large');
}
/** Shrinks, re-encodes and uploads one photo to an item. */
export async function uploadPhoto(item, file, role = 'front') {
  if (!file.type.startsWith('image/')) throw new Error('invalid_image');
  const p = PHOTO;
  const src = await bitmap(file);
  const [big, small] = await Promise.all([encode(src, role === 'detail' ? p.detail : p.max, p.quality), encode(src, 480, p.quality)]);
  src.close?.();
  return api('v2/items/photo', { item, role, photo: await base64(big), thumb: await base64(small) }, { timeout: 120000 });
}

/**
 * Uploads files one after another (phones run out of memory with several 12 MP photos at once).
 * `sent` (a WeakSet) remembers files already uploaded, so saving again after a failure sends
 * only the rest; the server also keeps a photo it already has for the item.
 */
export async function uploadAll(item, files, onProgress = () => {}, role = 'front', sent = null) {
  const list = [...files].filter((f) => f.type.startsWith('image/') && !sent?.has(f));
  let last = null;
  for (let i = 0; i < list.length; i++) {
    onProgress(i, list.length);
    last = await uploadPhoto(item, list[i], role);
    sent?.add(list[i]);
  }
  return last;
}
