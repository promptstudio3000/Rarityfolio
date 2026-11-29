// iOS app (Capacitor): the web build that goes into the app bundle, and the icon helper.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';
import { buildWeb, injectBridge, normaliseBase, DEFAULT_API_BASE } from '../ios/scripts/build-web.mjs';
import { dropAlpha } from '../ios/scripts/make-icons.mjs';

test('API base: https origin only, http only for a local test server', () => {
  assert.equal(normaliseBase(), DEFAULT_API_BASE);
  assert.equal(normaliseBase('https://x.example.com/'), 'https://x.example.com');
  assert.equal(normaliseBase('http://192.168.1.20:8080'), 'http://192.168.1.20:8080');
  assert.equal(normaliseBase('http://macbook.local:8080'), 'http://macbook.local:8080');
  assert.throws(() => normaliseBase('http://x.example.com'), /https/);
  assert.throws(() => normaliseBase('https://x.example.com/api'), /origin only/);
  assert.throws(() => normaliseBase('nonsense'), /not a URL/);
});

test('bridge goes before the first script, once', () => {
  const html = '<head><meta charset="utf-8"><script src="/theme.js"></script><script type="module" src="/app.js"></script>';
  const out = injectBridge(html, 'https://x.example.com');
  assert.ok(out.indexOf('rarityfolio-native.js') < out.indexOf('/theme.js'));
  assert.ok(out.includes('window.RARITYFOLIO_API_BASE = "https://x.example.com"'));
  assert.throws(() => injectBridge(out, 'https://x.example.com'), /already/);
});

test('web build leaves out card images and browser-only files', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rf-ios-'));
  try {
    const src = join(dir, 'public');
    mkdirSync(join(src, 'assets', 'card-fronts', 'base1'), { recursive: true });
    mkdirSync(join(src, 'assets', 'sets'), { recursive: true });
    writeFileSync(join(src, 'index.html'), '<head><script src="/theme.js"></script></head>');
    writeFileSync(join(src, 'app.js'), '');
    writeFileSync(join(src, 'sw.js'), '');
    writeFileSync(join(src, 'assets', 'card-fronts', 'base1', '1.webp'), 'x');
    writeFileSync(join(src, 'assets', 'sets', 'base1.png'), 'x');
    const out = buildWeb({ src, dst: join(dir, 'www'), apiBase: 'https://x.example.com' });
    assert.ok(existsSync(join(out.dst, 'app.js')));
    assert.ok(existsSync(join(out.dst, 'assets', 'sets', 'base1.png')));
    assert.ok(existsSync(join(out.dst, 'rarityfolio-native.js')));
    assert.ok(existsSync(join(out.dst, 'rarityfolio-offline.js')));
    assert.ok(!existsSync(join(out.dst, 'assets', 'card-fronts')));
    assert.ok(!existsSync(join(out.dst, 'sw.js')));
    assert.match(readFileSync(join(out.dst, 'index.html'), 'utf8'), /RARITYFOLIO_API_BASE/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('app icon PNG loses its alpha channel and keeps its pixels', () => {
  // 2x1 RGBA image, rows with filter 1 (Sub) to exercise unfiltering.
  const crc = (b) => {
    let c = ~0;
    for (const x of b) {
      c ^= x;
      for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
    return ~c >>> 0;
  };
  const chunk = (type, data) => {
    const h = Buffer.alloc(8);
    h.writeUInt32BE(data.length);
    h.write(type, 4, 'latin1');
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(Buffer.concat([h.subarray(4), data])));
    return Buffer.concat([h, data, c]);
  };
  const ihdr = Buffer.from([0, 0, 0, 2, 0, 0, 0, 1, 8, 6, 0, 0, 0]);
  // pixels (10,20,30,255) and (15,25,35,255); Sub filter stores the second as a difference
  const raw = Buffer.from([1, 10, 20, 30, 255, 5, 5, 5, 0]);
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  const out = dropAlpha(png);
  assert.equal(out[8 + 8 + 9], 2); // colour type RGB
  const idatAt = out.indexOf('IDAT', 0, 'latin1');
  const len = out.readUInt32BE(idatAt - 4);
  assert.deepEqual([...inflateSync(out.subarray(idatAt + 4, idatAt + 4 + len))], [0, 10, 20, 30, 15, 25, 35]);
});
