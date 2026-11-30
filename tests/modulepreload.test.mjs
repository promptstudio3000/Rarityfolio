import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { preloadList, withPreloads } from '../scripts/modulepreload.mjs';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');

test('index.html preloads every module app.js imports statically (node scripts/modulepreload.mjs)', () => {
  assert.equal(withPreloads(html), html, 'run node scripts/modulepreload.mjs');
});

test('preloaded modules exist, are in the offline shell and leave lazy route modules out', () => {
  const list = preloadList();
  const sw = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8');
  for (const p of list) {
    assert.ok(existsSync(new URL('../public' + p, import.meta.url)), p);
    assert.ok(sw.includes("'" + p + "'"), p + ' is missing in the sw.js shell');
  }
  for (const lazy of ['/live-scan.js', '/lot-scan.js', '/collections-views.js', '/v2-trades.js', '/v2-grade-wizard.js'])
    assert.ok(!list.includes(lazy), lazy + ' should stay lazy');
});

test('the interface font is served as woff2', () => {
  const tokens = readFileSync(new URL('../public/tokens.css', import.meta.url), 'utf8');
  assert.match(tokens, /dm-sans\.woff2'\) format\('woff2'\)/);
  // Not preloaded on purpose: it would share a slow connection with the modules (font-display: swap).
  assert.doesNotMatch(html, /dm-sans/);
  assert.ok(existsSync(new URL('../public/assets/fonts/dm-sans.woff2', import.meta.url)));
});
