// Latency of the shipped QuadDet detector under the app's own onnxruntime-web WASM build, in Node.
// Usage: node bench-detector.mjs <threads> [model.onnx]
// Read-only use of the repo files; nothing is written.
import { pathToFileURL } from 'node:url';
import fs from 'node:fs';

const ROOT = '/Users/coinmandeer/WORK/AI-PROJECTS/_FINALS/POKEMON-COLLECTOR';
const SCAN = ROOT + '/public/assets/scan/';
const threads = Number(process.argv[2] || 1);
const modelPath = process.argv[3] || SCAN + 'detector.onnx';

const ort = await import(pathToFileURL(SCAN + 'ort.wasm.min.mjs').href);
ort.env.wasm.wasmPaths = pathToFileURL(SCAN).href;
ort.env.wasm.numThreads = threads; ort.env.wasm.wasmBinary = fs.readFileSync(SCAN + 'ort-wasm-simd-threaded.wasm');
ort.env.wasm.simd = true;

const t0 = performance.now();
const session = await ort.InferenceSession.create(new Uint8Array(fs.readFileSync(modelPath)), {
  executionProviders: ['wasm'],
  graphOptimizationLevel: 'all',
});
console.log('ort-web', ort.env.versions?.web, 'threads', threads, 'session create ms', Math.round(performance.now() - t0));

const sizes = [
  [1280, 960], [960, 736], [640, 480], [640, 384], [512, 384], [480, 352], [416, 320], [384, 288], [320, 256],
];
for (const [w, h] of sizes) {
  const n = 3 * w * h;
  const data = new Float32Array(n);
  for (let i = 0; i < n; i++) data[i] = Math.random();
  const input = new ort.Tensor('float32', data, [1, 3, h, w]);
  const times = [];
  const runs = w >= 960 ? 6 : 14;
  for (let i = 0; i < runs; i++) {
    const s = performance.now();
    const res = await session.run({ image: input });
    times.push(performance.now() - s);
    if (i === 0) var dims = res.out.dims;
  }
  const warm = times.slice(2).sort((a, b) => a - b);
  console.log(`${w}x${h}`.padEnd(10), 'out', dims.join('x').padEnd(14), 'first', times[0].toFixed(0).padStart(5), 'min', warm[0].toFixed(1).padStart(6),
    'median', warm[warm.length >> 1].toFixed(1).padStart(6), 'max', warm[warm.length - 1].toFixed(1).padStart(6), 'ms');
}
