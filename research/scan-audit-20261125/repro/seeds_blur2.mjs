// One-off: project's sharpness() under 2-D (defocus-like) box blur and reduced contrast on a 256x358 crop.
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
const ROOT = '/Users/coinmandeer/WORK/AI-PROJECTS/_FINALS/POKEMON-COLLECTOR/public';
const { sharpness } = await import(pathToFileURL(ROOT + '/scan-detect.js').href);
function readBmp(path) {
  const b = fs.readFileSync(path); const off = b.readUInt32LE(10); const w = b.readInt32LE(18); let h = b.readInt32LE(22);
  const bpp = b.readUInt16LE(28); const topDown = h < 0; h = Math.abs(h); const bytes = bpp / 8; const stride = Math.ceil((w * bytes) / 4) * 4;
  const rgb = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) { const sy = topDown ? y : h - 1 - y; for (let x = 0; x < w; x++) { const i = off + sy * stride + x * bytes; rgb[(y*w+x)*3] = b[i+2]; rgb[(y*w+x)*3+1] = b[i+1]; rgb[(y*w+x)*3+2] = b[i]; } }
  return { w, h, rgb };
}
function resize(card, w, h) {
  const out = new Float32Array(w * h * 3);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const x0 = Math.floor((x * card.w) / w), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * card.w) / w));
    const y0 = Math.floor((y * card.h) / h), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * card.h) / h));
    let r = 0, g = 0, b = 0, n = 0;
    for (let yy = y0; yy < y1 && yy < card.h; yy++) for (let xx = x0; xx < x1 && xx < card.w; xx++) { const i = (yy * card.w + xx) * 3; r += card.rgb[i]; g += card.rgb[i+1]; b += card.rgb[i+2]; n++; }
    const o = (y * w + x) * 3; out[o] = r / n; out[o+1] = g / n; out[o+2] = b / n;
  }
  return out;
}
function box1d(src, w, h, len, vertical) {
  if (len <= 1) return src;
  const out = new Float32Array(src.length); const half = Math.floor(len / 2);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) for (let c = 0; c < 3; c++) {
    let s = 0, n = 0;
    for (let k = -half; k <= half; k++) { const xx = vertical ? x : Math.min(w-1, Math.max(0, x+k)); const yy = vertical ? Math.min(h-1, Math.max(0, y+k)) : y; s += src[(yy*w+xx)*3+c]; n++; }
    out[(y*w+x)*3+c] = s / n;
  }
  return out;
}
const toCanvas = (rgb, w, h, contrast = 1) => { const d = new Uint8ClampedArray(w*h*4); for (let i = 0, j = 0; i < rgb.length; i += 3, j += 4) { d[j] = 128 + (rgb[i]-128)*contrast; d[j+1] = 128 + (rgb[i+1]-128)*contrast; d[j+2] = 128 + (rgb[i+2]-128)*contrast; d[j+3] = 255; } return { width: w, height: h, getContext: () => ({ getImageData: () => ({ data: d }) }) }; };
const W = 256, H = 358;
for (const f of process.argv.slice(2)) {
  const base = resize(readBmp(f), W, H);
  const row = [];
  for (const len of [1, 3, 5, 9, 13, 17, 25, 41]) { const b = box1d(box1d(base, W, H, len, false), W, H, len, true); row.push(len + 'x' + len + ':' + sharpness(toCanvas(b, W, H)).toFixed(1)); }
  console.log(f, '2-D box blur ->', row.join('  '));
  const row2 = [];
  for (const len of [5, 9, 17, 25]) { const b = box1d(box1d(base, W, H, len, false), W, H, len, true); row2.push(len + 'x' + len + ':' + sharpness(toCanvas(b, W, H, 0.5)).toFixed(1)); }
  console.log('   same at half contrast (dim/hazy frame) ->', row2.join('  '));
}
