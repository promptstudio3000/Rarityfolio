#!/usr/bin/env node
/**
 * Draws the iOS app icon (1024 px, opaque as Apple requires) and the launch image (2732 px)
 * from an SVG mark. Needs Playwright with Chromium (`npm i -g playwright && npx playwright install chromium`).
 *
 *   node ios/scripts/make-icons.mjs [path/to/mark.svg]      # default public/assets/mark.svg
 *
 * When the store icon is final (App Store thread), replace the mark or point this at the new SVG
 * and run it again. Output goes straight into ios/App/App/Assets.xcassets.
 */
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync, deflateSync, crc32 } from 'node:zlib';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const assets = join(root, 'ios', 'App', 'App', 'Assets.xcassets');
const ICON_BG = '#211a37'; // the dark plate of public/assets/icon-512.png
const SPLASH_BG = '#0c0a16'; // theme-color (dark) in public/index.html

/** RGBA PNG -> RGB PNG (App Store rejects icons with an alpha channel). */
export function dropAlpha(png) {
  const chunks = [];
  let at = 8;
  while (at < png.length) {
    const len = png.readUInt32BE(at);
    chunks.push({ type: png.toString('latin1', at + 4, at + 8), data: png.subarray(at + 8, at + 8 + len) });
    at += 12 + len;
  }
  const ihdr = chunks.find((c) => c.type === 'IHDR').data;
  const w = ihdr.readUInt32BE(0);
  const h = ihdr.readUInt32BE(4);
  if (ihdr[8] !== 8 || ihdr[12] !== 0) throw new Error('only 8-bit non-interlaced PNG');
  const channels = { 2: 3, 6: 4 }[ihdr[9]];
  if (!channels) throw new Error('unsupported PNG colour type ' + ihdr[9]);
  if (channels === 3) return png;
  const raw = inflateSync(Buffer.concat(chunks.filter((c) => c.type === 'IDAT').map((c) => c.data)));
  const stride = w * 4;
  const prev = Buffer.alloc(stride);
  const cur = Buffer.alloc(stride);
  const out = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)];
    raw.copy(cur, 0, y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let x = 0; x < stride; x++) {
      const a = x >= 4 ? cur[x - 4] : 0;
      const b = prev[x];
      const c = x >= 4 ? prev[x - 4] : 0;
      let v = cur[x];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      cur[x] = v & 255;
    }
    const o = y * (1 + w * 3);
    out[o] = 0;
    for (let x = 0; x < w; x++) cur.copy(out, o + 1 + x * 3, x * 4, x * 4 + 3);
    cur.copy(prev);
  }
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 'latin1');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
    return Buffer.concat([head, data, crc]);
  };
  const hdr = Buffer.from(ihdr);
  hdr[9] = 2;
  return Buffer.concat([png.subarray(0, 8), chunk('IHDR', hdr), chunk('IDAT', deflateSync(out, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

async function render(page, svg, size, bg, scale) {
  await page.setViewportSize({ width: size, height: size });
  const mark = 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64');
  await page.setContent(
    '<html><body style="margin:0;width:' + size + 'px;height:' + size + 'px;background:' + bg +
      ';display:grid;place-items:center"><img src="' + mark + '" style="width:' + Math.round(size * scale) +
      'px;height:' + Math.round(size * scale) + 'px"></body></html>',
  );
  await page.waitForFunction(() => document.images[0].complete);
  return dropAlpha(await page.screenshot({ type: 'png' }));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const require = createRequire(import.meta.url);
  const { chromium } = require('playwright');
  const svg = readFileSync(resolve(process.argv[2] || join(root, 'public', 'assets', 'mark.svg')), 'utf8');
  const browser = await chromium.launch();
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  writeFileSync(join(assets, 'AppIcon.appiconset', 'AppIcon-512@2x.png'), await render(page, svg, 1024, ICON_BG, 0.8));
  const splash = await render(page, svg, 2732, SPLASH_BG, 0.2);
  for (const name of ['splash-2732x2732.png', 'splash-2732x2732-1.png', 'splash-2732x2732-2.png'])
    writeFileSync(join(assets, 'Splash.imageset', name), splash);
  await browser.close();
  console.log('Icon and launch image written to ' + assets);
}
