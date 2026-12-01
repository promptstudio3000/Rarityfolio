// Synthetic photos of a card with exactly known borders for the AI grading tests (not a test
// file itself): a 63 × 88 mm card with rounded corners, placed by four corner points (perspective),
// antialiased, blurred and noisy.
import { homography, project, CARD_MM } from '../public/v2-grade-cv.js';

/** Seeded noise so the test is repeatable. */
export function rng(seed) {
  let s = seed >>> 0;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}

/**
 * Renders a photo: `corners` = where the card corners land in the image (TL, TR, BR, BL),
 * `frame` = printed frame distance from the cut in mm, `paint(u, v)` = colour inside the frame.
 */
export function photo({ width, height, corners, frame, border, paint, table = [24, 26, 30], seed = 1, cardMm = CARD_MM }) {
  const toCard = homography(corners, [
    [0, 0],
    [cardMm.w, 0],
    [cardMm.w, cardMm.h],
    [0, cardMm.h],
  ]);
  const R = 3; // corner radius, mm
  const inCard = (u, v) => {
    if (u < 0 || v < 0 || u > cardMm.w || v > cardMm.h) return false;
    const cu = Math.min(Math.max(u, R), cardMm.w - R),
      cv = Math.min(Math.max(v, R), cardMm.h - R);
    return Math.hypot(u - cu, v - cv) <= R;
  };
  const colour = (x, y) => {
    const [u, v] = project(toCard, x, y);
    // `table` is a colour or a function of the image position (a busy background).
    if (!inCard(u, v)) return typeof table === 'function' ? table(x, y) : table;
    // `border` is a colour or a function of the card position in mm (wear, whitening).
    if (u < frame.left || u > cardMm.w - frame.right || v < frame.top || v > cardMm.h - frame.bottom) return typeof border === 'function' ? border(u, v) : border;
    return paint(u, v);
  };
  const raw = new Float32Array(width * height * 3);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      let r = 0,
        g = 0,
        b = 0;
      // 2 × 2 supersampling: antialiased edges like a real sensor.
      for (const [dx, dy] of [
        [0.25, 0.25],
        [0.75, 0.25],
        [0.25, 0.75],
        [0.75, 0.75],
      ]) {
        const c = colour(x + dx, y + dy);
        r += c[0];
        g += c[1];
        b += c[2];
      }
      const o = (y * width + x) * 3;
      raw[o] = r / 4;
      raw[o + 1] = g / 4;
      raw[o + 2] = b / 4;
    }
  // Slight optical blur (3 × 3 box) and sensor noise.
  const rand = rng(seed);
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      for (let k = 0; k < 3; k++) {
        let s = 0,
          n = 0;
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx,
              yy = y + dy;
            if (xx < 0 || yy < 0 || xx >= width || yy >= height) continue;
            s += raw[(yy * width + xx) * 3 + k];
            n++;
          }
        data[(y * width + x) * 4 + k] = s / n + (rand() - 0.5) * 14;
        data[(y * width + x) * 4 + 3] = 255;
      }
  return { width, height, data };
}

