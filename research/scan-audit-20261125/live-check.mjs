// Live view end to end in Chromium with a fake camera (a .y4m of three cards drifting on a table).
// /api/scan-match is answered by the script, so no scan service is needed. Reports what the page
// drew and how long the main thread was blocked.
// Usage: PLAYWRIGHT_MODULE=<path to playwright-core> node live-check.mjs <work dir with card1..3.bmp>
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const ROOT = new URL('../..', import.meta.url).pathname;
const work = process.argv[2];
// SCALE=2 makes the camera 2560 x 1440 (the page then searches a small copy and takes full frames only for crops).
const K = Number(process.env.SCALE || 1);
const W = 1280 * K, H = 720 * K, FRAMES = K > 1 ? 14 : 40;

function bmp(path) {
  const b = fs.readFileSync(path), off = b.readUInt32LE(10), w = b.readInt32LE(18), hRaw = b.readInt32LE(22), bpp = b.readUInt16LE(28) / 8;
  const h = Math.abs(hRaw), row = Math.ceil((w * bpp) / 4) * 4, px = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) {
    const sy = hRaw > 0 ? h - 1 - y : y;
    for (let x = 0; x < w; x++) {
      const i = off + sy * row + x * bpp;
      px.set([b[i + 2], b[i + 1], b[i]], (y * w + x) * 3);
    }
  }
  return { w, h, px };
}
// SMALL=1: six cards at half size (a table seen from far away), for the wide 960 px look.
const SMALL = !!process.env.SMALL;
const shrink = (c) => { const w = c.w >> 1, h = c.h >> 1, px = new Uint8Array(w * h * 3); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.set(c.px.subarray(((y * 2) * c.w + x * 2) * 3, ((y * 2) * c.w + x * 2) * 3 + 3), (y * w + x) * 3); return { w, h, px }; };
const base = [1, 2, 3].map((i) => bmp(join(work, `card${i}.bmp`)));
const cards = SMALL ? [...base, ...base].map(shrink) : base;
const spots = SMALL ? [[420, 150], [560, 160], [700, 150], [430, 380], [570, 390], [710, 380]] : [[120, 150], [500, 190], [880, 130]];
const y4m = join(work, 'table.y4m');
const out = fs.openSync(y4m, 'w');
fs.writeSync(out, `YUV4MPEG2 W${W} H${H} F10:1 Ip A1:1 C420jpeg\n`);
for (let f = 0; f < FRAMES; f++) {
  const rgb = new Uint8Array(W * H * 3);
  for (let i = 0; i < W * H; i++) rgb.set([96, 84, 72], i * 3);
  const dx = Math.round(K * 18 * Math.sin((f / FRAMES) * 2 * Math.PI)), dy = Math.round(K * 8 * Math.cos((f / FRAMES) * 2 * Math.PI));
  cards.forEach((c, k) => {
    const [x0, y0] = spots[k];
    for (let y = 0; y < c.h * K; y++) for (let x = 0; x < c.w * K; x++) {
      const X = x0 * K + dx + x, Y = y0 * K + dy + y, i = (Math.floor(y / K) * c.w + Math.floor(x / K)) * 3;
      if (X >= 0 && Y >= 0 && X < W && Y < H) rgb.set(c.px.subarray(i, i + 3), (Y * W + X) * 3);
    }
  });
  const Yp = new Uint8Array(W * H), U = new Uint8Array((W * H) / 4), V = new Uint8Array((W * H) / 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 3, r = rgb[i], g = rgb[i + 1], b = rgb[i + 2];
    Yp[y * W + x] = 0.299 * r + 0.587 * g + 0.114 * b;
    if (!(x & 1) && !(y & 1)) {
      const j = (y >> 1) * (W >> 1) + (x >> 1);
      U[j] = 128 - 0.169 * r - 0.331 * g + 0.5 * b;
      V[j] = 128 + 0.5 * r - 0.419 * g - 0.081 * b;
    }
  }
  fs.writeSync(out, 'FRAME\n'); fs.writeSync(out, Yp); fs.writeSync(out, U); fs.writeSync(out, V);
}
fs.closeSync(out);

const server = spawn(process.execPath, ['server/main.mjs'], { cwd: ROOT, env: { ...process.env, POKELANDIA_DB: join(work, 'live.sqlite'), POKELANDIA_SCAN_MODEL: 'off', PORT: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '';
server.stderr.on('data', (d) => (log += d));
let addr = '';
for await (const chunk of server.stdout) { log += chunk; const m = /https?:\/\/[\w.:]+/.exec(log); if (m) { addr = m[0].replace('0.0.0.0', 'localhost'); break; } }
const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-video-capture=${y4m}`] });
const result = { addr };
try {
  const ctx = await browser.newContext({ viewport: { width: 420, height: 800 }, permissions: ['camera'], serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push('pageerror ' + e.message));
  let crops = 0, numbers = 0, cropBytes = 0, numBytes = 0;
  const card = (n) => ({ id: 'fake-' + n, name: 'Karta ' + n, number: String(n), set_name: 'Test', code: 'TST', owned: 0, printings: [{ id: 'p' + n, variant: 'Normal', edition: '', qty: 0 }], price: { amount: 2.5, currency: 'USD' } });
  await page.route('**/api/scan-match', async (route) => {
    const req = route.request();
    if (req.method() !== 'POST') return route.fulfill({ json: { enabled: true } });
    const b = req.postDataJSON();
    if (b.crops) { crops += b.crops.length; cropBytes = Math.round((b.crops[0].length * 3) / 4); numBytes ||= 0; return route.fulfill({ json: { results: b.crops.map((_, i) => ({ status: 'likely', card: 'fake-' + (crops - b.crops.length + i + 1), candidates: [card(crops - b.crops.length + i + 1)], sims: [['fake-' + (crops - b.crops.length + i + 1), 0.9]], flipped: false, need_number: true })) } }); }
    if (b.numberOnly) { numbers++; numBytes = Math.round((b.image.length * 3) / 4); const id = b.candidates[0][0]; return route.fulfill({ json: { status: 'certain', card: id, candidates: [card(Number(id.split('-')[1]))], confirmed: true } }); }
    return route.fulfill({ status: 503, json: { error: 'scan_model_unavailable' } });
  });
  // NOWORKER=1 hides OffscreenCanvas: the page then runs the detector on its own thread (the old way).
  if (process.env.NOWORKER) await page.addInitScript(() => (window.OffscreenCanvas = undefined));
  // FT=1 switches the page to the fine-tuned trial detector.
  if (process.env.FT) await page.addInitScript(() => localStorage.setItem('poke-detector', 'ft'));
  await page.addInitScript(() => {
    window.__long = [];
    new PerformanceObserver((l) => l.getEntries().forEach((e) => (window.__long.push(Math.round(e.duration)), (window.__longAt ||= []).push(Math.round(e.startTime))))).observe({ entryTypes: ['longtask'] });
  });
  // THROTTLE=4 slows the CPU four times (roughly a mid-range phone).
  if (process.env.THROTTLE) await (await ctx.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.THROTTLE) });
  await page.goto(addr + '/#scanner?mode=live');
  await page.waitForSelector('#scan-stage[data-state=live]', { timeout: 20000 });
  await page.evaluate(() => (window.__long.length = 0));
  await page.waitForTimeout(9000);
  Object.assign(result, await page.evaluate(() => ({
    polygons: document.querySelectorAll('.live-layer polygon').length,
    tags: [...document.querySelectorAll('.live-tag')].map((t) => t.textContent.trim() + ' @' + t.style.transform),
    bar: document.querySelector('#live-bar')?.textContent,
    panel: document.querySelector('.live-panel-toggle')?.textContent,
    longTasks: window.__long.length, longMax: Math.max(0, ...window.__long), longSum: window.__long.reduce((a, b) => a + b, 0),
    longAt: (window.__longAt || []).slice(-window.__long.length).map((t, i) => Math.round(t / 100) / 10 + 's:' + window.__long[i]).join(' '),
    perf: Object.fromEntries(Object.entries(window.__livePerf?.() || {}).map(([k, v]) => [k, typeof v === 'number' ? Math.round(v * 10) / 10 : v])),
    video: document.querySelector('video').videoWidth + 'x' + document.querySelector('video').videoHeight,
  })));
  // does the outline move between detections?
  const pts = [];
  for (let i = 0; i < 6; i++) { pts.push(await page.evaluate(() => document.querySelector('.live-layer polygon')?.getAttribute('points')?.split(' ')[0])); await page.waitForTimeout(40); }
  Object.assign(result, { firstCornerOver240ms: pts, crops, numbers, cropBytes, numBytes, errors: errors.slice(0, 8) });
  await page.screenshot({ path: join(work, 'live.png') });
} finally {
  await browser.close();
  server.kill();
}
console.log(JSON.stringify(result, null, 1));
