#!/usr/bin/env node
// One Piece card pictures from the official card list (Lubos, 30. 11. 2026: shown like other collector
// apps do, credited and linked to the source, never sold, the app marked unofficial, removed at once if
// the owner asks). One small picture per printed code (the regular print; parallels share it):
//   https://en.onepiece-cardgame.com/images/cardlist/card/<CODE>.png  →  public/assets/card-fronts/op/<CODE>.jpg
// The folder is gitignored and shipped like Pokémon art (build-release.mjs --with-fronts);
// server/op-catalogue.mjs links a card to its picture only when the file is there, and the next seed
// picks new files up (the loader version counts them). Deleting the folder takes every picture down.
//
// The pictures are scaled to 300 px wide JPEG (~30 kB, all cards ≈ 100 MB) with whatever the machine
// has: sips (macOS), ImageMagick, or Python with Pillow. Existing files are skipped, so a rerun fetches
// only new cards. Gentle on the source: 2 requests at a time with a pause.
//
// Usage: node scripts/op-images.mjs [--catalog data/op-catalog.json.gz] [--out public/assets/card-fronts/op]
//                                   [--limit N] [--width 300]
import { existsSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';

const arg = (name, dflt) => {
  const i = process.argv.indexOf('--' + name);
  return i > 0 ? process.argv[i + 1] : dflt;
};
const URL_OF = (code) => 'https://en.onepiece-cardgame.com/images/cardlist/card/' + code + '.png';
const width = Number(arg('width', 300));
const catalog = JSON.parse(gunzipSync(readFileSync(arg('catalog', 'data/op-catalog.json.gz'))));
const out = arg('out', 'public/assets/card-fronts/op');
mkdirSync(out, { recursive: true });

// DON!! cards have no printed code on the card list.
const codes = [...new Set(catalog.cards.map((c) => String(c[0] || '')).filter((c) => /^[A-Z]+\d*-\d{3}$/.test(c)))];
const todo = codes.filter((c) => !existsSync(join(out, c + '.jpg'))).slice(0, Number(arg('limit', 1e9)));
console.error(codes.length, 'codes,', todo.length, 'to fetch');

const has = (cmd, args) => {
  try {
    execFileSync(cmd, args, { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
};
const scaler = has('sips', ['--help'])
  ? (src, dst) => execFileSync('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '80', '--resampleWidth', String(width), src, '--out', dst], { stdio: 'ignore' })
  : has('magick', ['-version'])
    ? (src, dst) => execFileSync('magick', [src, '-resize', width + 'x', '-quality', '80', dst])
    : has('convert', ['-version'])
      ? (src, dst) => execFileSync('convert', [src, '-resize', width + 'x', '-quality', '80', dst])
      : has('python3', ['-c', 'import PIL'])
        ? (src, dst) =>
            execFileSync('python3', ['-c', `import sys\nfrom PIL import Image\nim=Image.open(sys.argv[1]).convert('RGB')\nim.thumbnail((${width},10000))\nim.save(sys.argv[2],'JPEG',quality=80)`, src, dst])
        : null;
if (!scaler) {
  console.error('No image tool found: install ImageMagick or Pillow (python3 -m pip install pillow).');
  process.exit(1);
}

const stats = { saved: 0, missing: 0, failed: 0, bytes: 0 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const tmp = join(tmpdir(), 'rf-op-' + process.pid);
mkdirSync(tmp, { recursive: true });
async function one(code) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch(URL_OF(code), { headers: { 'User-Agent': 'Rarityfolio/1.0 (card pictures, credited to the official card list)' } });
      if (r.status === 404) return stats.missing++;
      if (!r.ok) throw Error('HTTP ' + r.status);
      const buf = Buffer.from(await r.arrayBuffer());
      const png = buf[0] === 0x89 && buf[1] === 0x50;
      const jpg = buf[0] === 0xff && buf[1] === 0xd8;
      if (!png && !jpg) throw Error('not a picture');
      const src = join(tmp, code + (png ? '.png' : '.jpg'));
      writeFileSync(src, buf);
      const dst = join(out, code + '.jpg');
      scaler(src, dst);
      rmSync(src, { force: true });
      stats.saved++;
      stats.bytes += readFileSync(dst).length;
      return;
    } catch (e) {
      if (attempt === 2) {
        stats.failed++;
        console.error(code, e.message);
      } else await sleep(3000 * (attempt + 1));
    }
  }
}
// 2 workers with a 250 ms pause ≈ 4 requests/s at most.
let next = 0;
await Promise.all(
  Array.from({ length: 2 }, async () => {
    while (next < todo.length) {
      await one(todo[next++]);
      await sleep(250);
      if (next % 200 === 0) console.error(next, '/', todo.length);
    }
  }),
);
rmSync(tmp, { recursive: true, force: true });
console.log(JSON.stringify({ ...stats, codes: codes.length, present: codes.filter((c) => existsSync(join(out, c + '.jpg'))).length }));
