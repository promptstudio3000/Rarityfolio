// One-off timing of the bundled on-device detector under single-thread SIMD WASM (same settings as scan-detect.js).
import { pathToFileURL } from 'node:url';
import fs from 'node:fs';
const dir = '/Users/coinmandeer/WORK/AI-PROJECTS/_FINALS/POKEMON-COLLECTOR/public/assets/scan/';
const ort = await import(pathToFileURL(dir + 'ort.wasm.min.mjs').href);
ort.env.wasm.wasmPaths = pathToFileURL(dir).href;
ort.env.wasm.numThreads = 1;
ort.env.wasm.simd = true;
const model = fs.readFileSync(dir + 'detector.onnx');
const t0 = performance.now();
const session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
console.log('session create ms', Math.round(performance.now() - t0), 'inputs', session.inputNames, 'outputs', session.outputNames);
for (const [h, w, label] of [[384, 640, 'landscape 1920x1080 -> 640x384'], [640, 384, 'portrait 1080x1920 -> 384x640']]) {
  const buf = new Float32Array(3 * h * w);
  for (let i = 0; i < buf.length; i++) buf[i] = Math.random();
  const times = [];
  for (let i = 0; i < 12; i++) {
    const input = new ort.Tensor('float32', buf, [1, 3, h, w]);
    const a = performance.now();
    // Measure how long the event loop is blocked: a 0 ms timer scheduled before run() should fire only after the sync part.
    let timerAt = 0;
    setTimeout(() => (timerAt = performance.now()), 0);
    const res = await session.run({ [session.inputNames[0]]: input });
    const b = performance.now();
    times.push({ run: b - a, timerFiredAfter: timerAt ? timerAt - a : null, dims: Object.values(res)[0].dims });
  }
  const runs = times.slice(2).map((x) => x.run).sort((a, b) => a - b);
  console.log(label, 'median ms', runs[runs.length >> 1].toFixed(1), 'min', runs[0].toFixed(1), 'max', runs.at(-1).toFixed(1), 'out dims', times[0].dims, 'timer fired during run?', times.slice(2).map((x) => (x.timerFiredAfter == null ? 'no(blocked)' : x.timerFiredAfter.toFixed(0))).join(','));
}
