#!/usr/bin/env node
// AI grading G7 · benchmark of vision models on real card photos (design/GRADING-AI.md, kap. 7.3).
// Builds the same inputs as the app (contact sheets of corners and edges from the straightened
// card, the straightened front), asks the model through server/v2/grade-ai.mjs (evaluate) and
// prints findings and the score per photo. With a labels file it also scores the model:
// defects found per place (precision / recall) and, for cards with a known grade, the hit
// rate of the most likely PSA grade and the Brier score of P(PSA 10).
//
//   set -a; . ~/.config/pokelandia/ollama.env; set +a
//   node research/grade-eval/grade-eval.mjs --dir runtime/scan-testset/photos [--model kimi-k3] [--limit 5] [--labels labels.json] [--out results.json]
//
// labels.json: { "<photo file name>": { "corners": ["F1", ...], "edges": ["FT", ...], "surface": true|false, "psa": 8,
//                "corners_px": [[x,y] × 4] (optional manual corners when the outline is not found) } }
// macOS: JPEG ↔ BMP through `sips`. Photos stay local; only the crops go to the model.
import { readFileSync, writeFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, basename, resolve } from 'node:path';

const args = Object.fromEntries(
  process.argv
    .slice(2)
    .join(' ')
    .split(/\s*--/)
    .filter(Boolean)
    .map((x) => {
      const [k, ...v] = x.split(' ');
      return [k, v.join(' ') || true];
    }),
);
if (!args.dir) {
  console.error('usage: grade-eval.mjs --dir <photos> [--model m] [--limit n] [--labels file] [--out file]');
  process.exit(1);
}
if (args.model) process.env.OLLAMA_GRADE_MODEL = args.model;
const tmp = mkdtempSync(join(tmpdir(), 'grade-eval-'));
process.env.POKELANDIA_DB = join(tmp, 'eval.sqlite'); // the server modules want a database
const root = resolve(new URL('../..', import.meta.url).pathname);
const { analyse } = await import(root + '/public/v2-grade-cv.js');
const { whitening } = await import(root + '/public/v2-grade-wear.js');
const { estimate } = await import(root + '/public/v2-grade-score.js');
const { measureLines } = await import(root + '/public/v2-grade-standards.js');
const { evaluate, gradeModel, gradeAiEnabled } = await import(root + '/server/v2/grade-ai.mjs');
if (!gradeAiEnabled()) {
  console.error('OLLAMA_API_KEY is not set (source ~/.config/pokelandia/ollama.env)');
  process.exit(1);
}

/* ---------- Images ---------- */
function readBmp(path) {
  const b = readFileSync(path);
  const off = b.readUInt32LE(10),
    w = b.readInt32LE(18),
    h0 = b.readInt32LE(22),
    bpp = b.readUInt16LE(28);
  const h = Math.abs(h0),
    up = h0 > 0,
    Bpp = bpp / 8,
    stride = Math.ceil((w * Bpp) / 4) * 4;
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const row = off + (up ? h - 1 - y : y) * stride;
    for (let x = 0; x < w; x++) {
      const i = row + x * Bpp,
        o = (y * w + x) * 4;
      data[o] = b[i + 2];
      data[o + 1] = b[i + 1];
      data[o + 2] = b[i];
      data[o + 3] = 255;
    }
  }
  return { width: w, height: h, data };
}
function jpegOf(img) {
  const { width: W, height: H, data: d } = img;
  const stride = Math.ceil((W * 3) / 4) * 4,
    buf = Buffer.alloc(54 + stride * H);
  buf.write('BM');
  buf.writeUInt32LE(buf.length, 2);
  buf.writeUInt32LE(54, 10);
  buf.writeUInt32LE(40, 14);
  buf.writeInt32LE(W, 18);
  buf.writeInt32LE(-H, 22);
  buf.writeUInt16LE(1, 26);
  buf.writeUInt16LE(24, 28);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const o = (y * W + x) * 4,
        i = 54 + y * stride + x * 3;
      buf[i] = d[o + 2];
      buf[i + 1] = d[o + 1];
      buf[i + 2] = d[o];
    }
  const bmp = join(tmp, 'x.bmp'),
    jpg = join(tmp, 'x.jpg');
  writeFileSync(bmp, buf);
  execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '88', bmp, '--out', jpg], { stdio: 'ignore' });
  return readFileSync(jpg).toString('base64');
}
const blank = (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4).map((_, i) => (i % 4 === 3 ? 255 : 0)) });
/** Bilinear copy of a rotated rectangle of src (same mapping as drawStrip in the app). */
function strip(out, ox, oy, w, h, src, cx, cy, along, inward, k) {
  const { width: SW, height: SH, data: s } = src;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const u = (x + 0.5 - w / 2) / k,
        v = (y + 0.5 - h / 2) / k;
      const sx = cx + u * along[0] + v * inward[0] - 0.5,
        sy = cy + u * along[1] + v * inward[1] - 0.5;
      const x0 = Math.floor(sx),
        y0 = Math.floor(sy);
      if (x0 < 0 || y0 < 0 || x0 + 1 >= SW || y0 + 1 >= SH) continue;
      const ax = sx - x0,
        ay = sy - y0;
      const o = ((oy + y) * out.width + ox + x) * 4;
      for (let c = 0; c < 3; c++) {
        const p = (yy, xx) => s[(yy * SW + xx) * 4 + c];
        out.data[o + c] = (p(y0, x0) * (1 - ax) + p(y0, x0 + 1) * ax) * (1 - ay) + (p(y0 + 1, x0) * (1 - ax) + p(y0 + 1, x0 + 1) * ax) * ay;
      }
    }
}
// A 5 × 7 bitmap font for the tile labels.
const FONT = { F: '11111100001111010000100001000010000', B: '11110100011111010001100011000111110', T: '11111001000010000100001000010000100', R: '11110100011111010100100101000110001', L: '10000100001000010000100001000011111', 1: '00100011000010000100001000010001110', 2: '01110100010000100110010001000011111', 3: '11110000010011000001000011000101110', 4: '00010001100101010010111110001000010', '-': '00000000000111000000000000000000000' };
function label(img, x0, y0, text) {
  const s = 4;
  for (let y = 0; y < 9 * s; y++) for (let x = 0; x < text.length * 6 * s + 2 * s; x++) img.data.set([0, 0, 0], ((y0 + y) * img.width + x0 + x) * 4);
  [...text].forEach((ch, n) => {
    const g = FONT[ch];
    if (!g) return;
    for (let r = 0; r < 7; r++)
      for (let c = 0; c < 5; c++)
        if (g[r * 5 + c] === '1')
          for (let dy = 0; dy < s; dy++) for (let dx = 0; dx < s; dx++) img.data.set([255, 255, 255], ((y0 + s + r * s + dy) * img.width + x0 + s + n * 6 * s + c * s + dx) * 4);
  });
}
function cornerAt(lines, v, h) {
  const L = lines.outer[v],
    T = lines.outer[h];
  let x = L.a,
    y = T.a;
  for (let i = 0; i < 3; i++) {
    x = L.a + L.b * y;
    y = T.a + T.b * x;
  }
  return [x, y];
}
function sheets(r) {
  const { image: src, ppm, size } = r.rect;
  const L = r.lines;
  const tile = 300,
    gap = 8;
  const corners = blank(4 * tile + 3 * gap, 2 * tile + gap);
  [
    ['left', 'top', 1, 1],
    ['right', 'top', -1, 1],
    ['right', 'bottom', -1, -1],
    ['left', 'bottom', 1, -1],
  ].forEach(([v, h, sx, sy], i) => {
    const [x, y] = cornerAt(L, v, h);
    strip(corners, i * (tile + gap), 0, tile, tile, src, (x + sx * 3.5) * ppm, (y + sy * 3.5) * ppm, [1, 0], [0, 1], tile / (9 * ppm));
    label(corners, i * (tile + gap), 0, 'F' + (i + 1));
    label(corners, i * (tile + gap), tile + gap, 'B' + (i + 1) + '-');
  });
  const edges = blank(1200, 8 * 128 + 7 * gap);
  const dirs = { top: [[1, 0], [0, 1]], right: [[0, 1], [-1, 0]], bottom: [[-1, 0], [0, -1]], left: [[0, -1], [1, 0]] };
  ['top', 'right', 'bottom', 'left'].forEach((edge, i) => {
    const vertical = edge === 'left' || edge === 'right';
    const span = vertical ? size.h : size.w;
    const pos = L.outer[edge].a + L.outer[edge].b * (span / 2);
    const [along, inward] = dirs[edge];
    const cx = vertical ? pos + inward[0] : span / 2,
      cy = vertical ? span / 2 : pos + inward[1];
    const k = 1200 / ((vertical ? 88 : 63) * 0.7 * ppm);
    strip(edges, 0, i * (128 + gap), 1200, Math.min(128, Math.round(4 * ppm * k)), src, cx * ppm, cy * ppm, along, inward, k);
    label(edges, 0, i * (128 + gap), 'F' + { top: 'T', right: 'R', bottom: 'B', left: 'L' }[edge]);
    label(edges, 0, (i + 4) * (128 + gap), 'B' + { top: 'T', right: 'R', bottom: 'B', left: 'L' }[edge] + '-');
  });
  const k = 1024 / src.height;
  const front = blank(Math.round(src.width * k), 1024);
  strip(front, 0, 0, front.width, front.height, src, src.width / 2, src.height / 2, [1, 0], [0, 1], k);
  return { corners: jpegOf(corners), edges: jpegOf(edges), front: jpegOf(front) };
}

/* ---------- Run ---------- */
const labels = args.labels ? JSON.parse(readFileSync(args.labels, 'utf8')) : {};
const files = readdirSync(args.dir)
  .filter((f) => /\.jpe?g$/i.test(f))
  .sort()
  .slice(0, Number(args.limit) || Infinity);
const results = [];
const score = { tiles: { tp: 0, fp: 0, fn: 0 }, psaHit: 0, psaN: 0, brier: [] };
console.log('model', gradeModel(), '·', files.length, 'photos');
for (const f of files) {
  const bmp = join(tmp, basename(f) + '.bmp');
  execFileSync('sips', ['-s', 'format', 'bmp', join(args.dir, f), '--out', bmp], { stdio: 'ignore' });
  const img = readBmp(bmp);
  const lab = labels[f] || {};
  let r = analyse(img, lab.corners_px ? { corners: lab.corners_px } : {});
  if (r.error) {
    console.log(f.padEnd(36), 'outline:', r.error, '(add corners_px to labels.json to include it)');
    results.push({ file: f, error: r.error });
    continue;
  }
  const t0 = Date.now();
  const inputs = sheets(r);
  const wear = { front: whitening(r.rect, r.lines) };
  let ev;
  try {
    ev = await evaluate(inputs, { wear });
  } catch (err) {
    console.log(f.padEnd(36), 'model failed:', err.message);
    results.push({ file: f, error: err.message });
    continue;
  }
  const m = measureLines(r.lines, r.at);
  const est = estimate(ev.findings, { front: { lr: m.lr, tb: m.tb, err: m.err } }, { samples: 300 });
  const found = (group) => Object.entries(ev.findings[group]).filter(([id, list]) => id.startsWith('F') && list.some((d) => d.source === 'ai' && d.confidence >= 0.5)).map(([id]) => id);
  const res = {
    file: f,
    ms: Date.now() - t0,
    corners: found('corners'),
    edges: found('edges'),
    surface: ev.findings.surface.front.filter((d) => d.confidence >= 0.5).map((d) => d.type + '/' + d.severity),
    unassessable: ev.findings.unassessable.filter((u) => u.id.startsWith('F') || u.id === 'SF').map((u) => u.id + ':' + u.reason),
    score: est.score,
    subs: est.subs,
    psa: est.companies.psa.likely.label,
    p10: est.companies.psa.p10,
    partial: ev.partial,
  };
  results.push(res);
  console.log(f.padEnd(36), (res.ms / 1000).toFixed(1) + ' s', '| score', res.score, 'PSA', res.psa, 'P10', res.p10, '| corners', res.corners.join(',') || '–', '| edges', res.edges.join(',') || '–', '| surface', res.surface.join(',') || '–', res.unassessable.length ? '| unclear ' + res.unassessable.join(',') : '');
  if (lab.corners || lab.edges) {
    for (const [group, truth] of [
      ['corners', lab.corners || []],
      ['edges', lab.edges || []],
    ]) {
      const got = res[group];
      score.tiles.tp += got.filter((x) => truth.includes(x)).length;
      score.tiles.fp += got.filter((x) => !truth.includes(x)).length;
      score.tiles.fn += truth.filter((x) => !got.includes(x)).length;
    }
  }
  if (lab.psa != null) {
    score.psaN++;
    if (String(lab.psa) === res.psa) score.psaHit++;
    score.brier.push((res.p10 - (lab.psa >= 10 ? 1 : 0)) ** 2);
  }
}
const { tp, fp, fn } = score.tiles;
if (tp + fp + fn) console.log('defect places: precision', (tp / Math.max(1, tp + fp)).toFixed(2), 'recall', (tp / Math.max(1, tp + fn)).toFixed(2), `(tp ${tp}, fp ${fp}, fn ${fn})`);
if (score.psaN) console.log('PSA most likely = actual:', score.psaHit + '/' + score.psaN, '· Brier P(10):', (score.brier.reduce((a, b) => a + b, 0) / score.psaN).toFixed(3));
if (args.out) writeFileSync(args.out, JSON.stringify({ model: gradeModel(), at: new Date().toISOString(), results }, null, 1));
rmSync(tmp, { recursive: true, force: true });
