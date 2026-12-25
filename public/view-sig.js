// Telling one view of an item from another, for Auto in the capture screen
// (public/item-capture-wizard.js): Auto takes one photo per view, so it has to know a view it
// already has. Pure functions over the meter's small grey picture; no DOM.

/**
 * What a view looks like, coarsely: the brightness of 16×12 cells in the middle of the meter's picture, evened
 * out so that a change of exposure is not a change of view. Two of them are compared by
 * sameView: 1 is the same picture, around 0 another one.
 */
const SIG_W = 16;
const SIG_H = 12;
export function viewSig(luma, w, h) {
  const sig = new Float32Array(SIG_W * SIG_H);
  // The middle of the picture, where the item is held: the table around it stays the same from every side.
  const x0 = w * 0.2;
  const y0 = h * 0.15;
  const cw = (w * 0.6) / SIG_W;
  const ch = (h * 0.7) / SIG_H;
  for (let gy = 0; gy < SIG_H; gy++) {
    for (let gx = 0; gx < SIG_W; gx++) {
      let sum = 0;
      let n = 0;
      for (let y = Math.floor(y0 + gy * ch); y < Math.floor(y0 + (gy + 1) * ch); y += 2) {
        for (let x = Math.floor(x0 + gx * cw); x < Math.floor(x0 + (gx + 1) * cw); x += 2) {
          sum += luma[y * w + x];
          n++;
        }
      }
      sig[gy * SIG_W + gx] = n ? sum / n : 0;
    }
  }
  let mean = 0;
  for (const v of sig) mean += v;
  mean /= sig.length;
  let sd = 0;
  for (const v of sig) sd += (v - mean) ** 2;
  sd = Math.sqrt(sd / sig.length) || 1;
  for (let i = 0; i < sig.length; i++) sig[i] = (sig[i] - mean) / sd;
  return sig;
}
export function sameView(a, b) {
  let c = 0;
  for (let i = 0; i < a.length; i++) c += a[i] * b[i];
  return c / a.length;
}
