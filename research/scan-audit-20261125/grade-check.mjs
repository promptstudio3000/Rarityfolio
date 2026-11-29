// The grading camera and the scanner modes in Chromium with a fake camera (one card on a dark mat,
// optionally tilted). Reports: getUserMedia calls while switching modes (each is a camera prompt in
// Safari), the lot camera's height, the grading tilt meter, the live outline and the auto shot.
// Usage: PLAYWRIGHT_MODULE=<playwright-core> node grade-check.mjs <work dir with card1.bmp> [tilt 0..0.4]
import { createRequire } from 'node:module';
import fs from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const ROOT = new URL('../..', import.meta.url).pathname;
const work = process.argv[2], skew = Number(process.argv[3] || 0);
// The size the grading camera asks for, so the fake device does not stretch the picture.
const W = 2560, H = 1440, FRAMES = 6;
function bmp(path) {
  const b = fs.readFileSync(path), off = b.readUInt32LE(10), w = b.readInt32LE(18), hRaw = b.readInt32LE(22), bpp = b.readUInt16LE(28) / 8;
  const h = Math.abs(hRaw), row = Math.ceil((w * bpp) / 4) * 4, px = new Uint8Array(w * h * 3);
  for (let y = 0; y < h; y++) { const sy = hRaw > 0 ? h - 1 - y : y; for (let x = 0; x < w; x++) { const i = off + sy * row + x * bpp; px.set([b[i + 2], b[i + 1], b[i]], (y * w + x) * 3); } }
  return { w, h, px };
}
const card = bmp(join(work, 'card1.bmp'));
const y4m = join(work, 'grade.y4m');
const out = fs.openSync(y4m, 'w');
fs.writeSync(out, `YUV4MPEG2 W${W} H${H} F10:1 Ip A1:1 C420jpeg\n`);
const ch = 1150, cw = Math.round((ch * 63) / 88), x0 = (W - cw) / 2, y0 = (H - ch) / 2;
for (let f = 0; f < FRAMES; f++) {
  const rgb = new Uint8Array(W * H * 3).fill(28);
  for (let y = 0; y < ch; y++) {
    const shrink = skew * (1 - y / ch); // top edge narrower: the top of the card is further away
    const rw = cw * (1 - shrink), left = x0 + (cw - rw) / 2;
    for (let x = 0; x < rw; x++) {
      const sx = Math.floor((x / rw) * card.w), sy = Math.floor((y / ch) * card.h);
      const X = Math.round(left + x), Y = Math.round(y0 + y);
      rgb.set(card.px.subarray((sy * card.w + sx) * 3, (sy * card.w + sx) * 3 + 3), (Y * W + X) * 3);
    }
  }
  const Yp = new Uint8Array(W * H), U = new Uint8Array((W * H) / 4), V = new Uint8Array((W * H) / 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 3, r = rgb[i], g = rgb[i + 1], b = rgb[i + 2];
    Yp[y * W + x] = 0.299 * r + 0.587 * g + 0.114 * b;
    if (!(x & 1) && !(y & 1)) { const j = (y >> 1) * (W >> 1) + (x >> 1); U[j] = 128 - 0.169 * r - 0.331 * g + 0.5 * b; V[j] = 128 + 0.5 * r - 0.419 * g - 0.081 * b; }
  }
  fs.writeSync(out, 'FRAME\n'); fs.writeSync(out, Yp); fs.writeSync(out, U); fs.writeSync(out, V);
}
fs.closeSync(out);
const server = spawn(process.execPath, ['server/main.mjs'], { cwd: ROOT, env: { ...process.env, POKELANDIA_DB: join(work, 'grade.sqlite'), POKELANDIA_SCAN_MODEL: 'off', PORT: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
let log = '', addr = '';
for await (const chunk of server.stdout) { log += chunk; const m = /https?:\/\/[\w.:]+/.exec(log); if (m) { addr = m[0]; break; } }
const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', `--use-file-for-fake-video-capture=${y4m}`] });
const result = {};
try {
  const ctx = await browser.newContext({ viewport: { width: Number(process.env.VW || 900), height: Number(process.env.VH || 560) }, permissions: ['camera'], serviceWorkers: 'block' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror ' + e.message));
  page.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errors.push(m.text()));
  await page.addInitScript(() => {
    window.__gum = 0;
    const orig = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = (c) => (window.__gum++, orig(c));
  });
  await page.goto(addr + '/#scanner');
  await page.waitForSelector('#scan-stage[data-state=live]', { timeout: 20000 });
  for (const mode of ['live', 'lot', '', 'live', 'grade']) {
    await page.evaluate((m) => (location.hash = m ? '#scanner?mode=' + m : '#scanner'), mode);
    await page.waitForTimeout(1500);
  }
  await page.evaluate(() => (location.hash = '#scanner?mode=lot'));
  await page.waitForTimeout(1500);
  result.lot = await page.evaluate(() => { const w = document.querySelector('.lot-cam-wrap'); const r = w?.getBoundingClientRect(); return r && { top: Math.round(r.top), bottom: Math.round(r.bottom), viewport: innerHeight }; });
  await page.evaluate(() => (location.hash = '#centering?start=1'));
  await page.waitForTimeout(2500);
  result.gumAfterSwitching = await page.evaluate(() => window.__gum);
  const begin = await page.$('[data-gw-act=begin], [data-gw-act=start]');
  if (begin) await begin.click();
  const seen = [];
  for (let i = 0; i < 24; i++) {
    await page.waitForTimeout(500);
    seen.push(await page.evaluate(() => {
      const lv = document.querySelector('[data-gw-level]');
      return [document.querySelector('.gw-review') ? 'review' : 'shoot', lv && !lv.hidden ? lv.textContent : '-', document.querySelector('.gw-guide')?.getAttribute('class'), document.querySelector('[data-gw-tip] b')?.textContent].join(' | ');
    }));
    if (seen.at(-1).startsWith('review')) break;
  }
  // SHUTTER=1: press the shutter (the fake picture rarely fits the guide well enough for the auto shot).
  if (process.env.SHUTTER && !seen.at(-1).startsWith('review')) {
    await page.click('[data-gw-act=shutter]');
    await page.waitForSelector('.gw-review', { timeout: 30000 }).catch(() => {});
    await page.waitForTimeout(800);
    result.photo = await page.evaluate(() => {
      const c = document.querySelector('.gw-review canvas');
      return c && { w: c.width, h: c.height, ratio: Math.round((c.width / c.height) * 1000) / 1000, checks: [...document.querySelectorAll('.gw-checklist li')].map((li) => li.className + ' ' + li.textContent).join(', '), lead: document.querySelector('.gw-review .gw-lead')?.textContent };
    });
  }
  result.grading = seen.filter((x, i) => i === 0 || x !== seen[i - 1]);
  result.review = await page.evaluate(() => document.querySelector('.gw-review h2')?.textContent || null);
  result.gum = await page.evaluate(() => window.__gum);
  result.errors = errors.slice(0, 6);
  await page.screenshot({ path: join(work, 'grade.png') });
} finally {
  await browser.close();
  server.kill();
}
console.log(JSON.stringify(result, null, 1));
