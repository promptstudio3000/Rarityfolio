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

/**
 * Follows a walk around an item for Auto: counts the views that are new (less alike than `step`
 * to the last one counted and to every kept one) and says which of them to keep, so that at most
 * `max` frames stay, evenly spread over a walk of any length: when one more would pass `max`,
 * every other kept frame goes and from then on only every second new view is kept, and so on.
 * Standing still, or looking again at a kept view, counts nothing.
 */
export function walkTracker({ step = 0.85, max = 16 } = {}) {
  let kept = [];
  let last = null;
  let seen = 0;
  let stride = 1;
  return {
    /** A view from the camera: null when it is not new, otherwise whether to keep its frame. */
    see(sig) {
      if (last && sameView(last, sig) > step) return null;
      if (kept.some((x) => sameView(x, sig) > step)) return null;
      last = sig;
      return seen++ % stride === 0;
    },
    /** The frame of a kept view is stored: true when every other stored frame has to go now. */
    stored(sig) {
      kept.push(sig);
      if (kept.length <= max) return false;
      kept = kept.filter((_, i) => i % 2 === 0);
      stride *= 2;
      return true;
    },
    /** New views counted so far. */
    get seen() {
      return seen;
    },
  };
}
