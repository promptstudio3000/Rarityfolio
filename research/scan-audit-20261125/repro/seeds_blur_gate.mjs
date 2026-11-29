// One-off: (1) the JS truth of the blur gate condition with blurSkips undefined, replayed with the gate
// lines copied verbatim from public/live-scan.js:439-443; (2) what the project's own sharpness() returns
// for a 256x358 crop under increasing motion blur (is the "< 14" threshold reachable at all?).
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const ROOT = '/Users/coinmandeer/WORK/AI-PROJECTS/_FINALS/POKEMON-COLLECTOR/public';
const HERE = new URL('.', import.meta.url).pathname;
const { sharpness } = await import(pathToFileURL(ROOT + '/scan-detect.js').href);

// --- (1) gate replay -------------------------------------------------------
const src = fs.readFileSync(ROOT + '/live-scan.js', 'utf8').split('\n');
console.log('live-scan.js:439 =', src[438].trim());
function gate(tr, sharp) {
  // verbatim logic of lines 439-443
  if (tr.blurSkips < 1 && sharp < 14) {
    tr.blurSkips = (tr.blurSkips || 0) + 1;
    return 'skipped';
  }
  tr.blurSkips = 0;
  return 'captured';
}
const fresh = { id: 1, uid: 1, hits: 2, still: 0, state: 'new', card: null, captures: 0 }; // as created in track(), no blurSkips
console.log('undefined < 1 ->', undefined < 1);
console.log('new track, blurred crop (sharpness 3):', gate(fresh, 3), '| blurSkips now', fresh.blurSkips);
console.log('same track, 2nd capture, blurred:', gate(fresh, 3), '| blurSkips now', fresh.blurSkips);
console.log('same track, 3rd capture, blurred:', gate(fresh, 3), '| blurSkips now', fresh.blurSkips);

// --- (2) threshold reachability ---------------------------------------------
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
function resize(card, w, h) {
  // box-filter area resample to w x h RGBA
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor((x * card.w) / w),
        x1 = Math.max(x0 + 1, Math.floor(((x + 1) * card.w) / w));
      const y0 = Math.floor((y * card.h) / h),
        y1 = Math.max(y0 + 1, Math.floor(((y + 1) * card.h) / h));
      let r = 0,
        g = 0,
        b = 0,
        n = 0;
      for (let yy = y0; yy < y1 && yy < card.h; yy++)
        for (let xx = x0; xx < x1 && xx < card.w; xx++) {
          const i = (yy * card.w + xx) * 3;
          r += card.rgb[i];
          g += card.rgb[i + 1];
          b += card.rgb[i + 2];
          n++;
        }
      const o = (y * w + x) * 4;
      out[o] = r / n;
      out[o + 1] = g / n;
      out[o + 2] = b / n;
      out[o + 3] = 255;
    }
  return out;
}
function motionBlur(data, w, h, len, vertical = false) {
  if (len <= 1) return data;
  const out = new Uint8ClampedArray(data.length);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let r = 0,
        g = 0,
        b = 0,
        n = 0;
      for (let k = -Math.floor(len / 2); k <= Math.floor(len / 2); k++) {
        const xx = vertical ? x : Math.min(w - 1, Math.max(0, x + k)),
          yy = vertical ? Math.min(h - 1, Math.max(0, y + k)) : y;
        const i = (yy * w + xx) * 4;
        r += data[i];
        g += data[i + 1];
        b += data[i + 2];
        n++;
      }
      const o = (y * w + x) * 4;
      out[o] = r / n;
      out[o + 1] = g / n;
      out[o + 2] = b / n;
      out[o + 3] = 255;
    }
  return out;
}
const fake = (data, w, h) => ({ width: w, height: h, getContext: () => ({ getImageData: () => ({ data }) }) });
for (const file of process.argv.slice(2).length ? process.argv.slice(2) : [HERE + 'card1.bmp']) {
  const card = readBmp(file);
  const W = 256,
    H = 358;
  const base = resize(card, W, H);
  const row = [];
  for (const len of [1, 3, 5, 7, 9, 13, 17, 25, 33]) row.push(len + 'px:' + sharpness(fake(motionBlur(base, W, H, len), W, H)).toFixed(1));
  console.log(file.split('/').pop(), 'sharpness by horizontal motion-blur length ->', row.join('  '));
  // a crop that came from a small card in the frame (e.g. 120 px wide, upscaled to 256): soft but not motion-blurred
  for (const srcW of [200, 130, 90]) {
    const small = resize(card, srcW, Math.round((srcW * H) / W));
    const up = resize({ w: srcW, h: Math.round((srcW * H) / W), rgb: (() => { const a = new Uint8Array(srcW * Math.round((srcW * H) / W) * 3); for (let i = 0, j = 0; i < small.length; i += 4, j += 3) { a[j] = small[i]; a[j + 1] = small[i + 1]; a[j + 2] = small[i + 2]; } return a; })() }, W, H);
    console.log('   card ' + srcW + ' px wide in the frame, upscaled to 256 (nearest):', sharpness(fake(up, W, H)).toFixed(1));
  }
}
