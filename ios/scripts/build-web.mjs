#!/usr/bin/env node
/**
 * Builds the web part of the iOS app: copies public/ into ios/www (Capacitor's webDir) and
 * injects the bridge that sends /api/ and card images to the hosted server and keeps the collection offline.
 *
 *   npm run ios:web                                   # default server
 *   RARITYFOLIO_API_BASE=https://test.example.com npm run ios:web
 *
 * Left out of the app bundle: card images (gigabytes, loaded from the server instead) and files
 * that only make sense in a browser. Nothing in public/ is changed.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_API_BASE = 'https://rarityfolio.promptstudio3000.com';

/** Paths under public/ (with forward slashes) that never go into the app. */
export const EXCLUDED = ['assets/card-fronts', 'sw.js', 'v2-retired-sw.js', 'manifest.webmanifest', 'assets/landing'];

/** App-only scripts from ios/web, loaded in this order before the website's own scripts. */
export const BRIDGE = ['rarityfolio-native.js', 'rarityfolio-offline.js'];

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

export function normaliseBase(value) {
  const base = String(value || DEFAULT_API_BASE).trim().replace(/\/+$/, '');
  let url;
  try {
    url = new URL(base);
  } catch {
    throw new Error('RARITYFOLIO_API_BASE is not a URL: ' + base);
  }
  // App Transport Security blocks plain http, except for a Mac on the local network while testing.
  const local = /^(localhost|127\.0\.0\.1|\d+\.\d+\.\d+\.\d+|[\w-]+\.local)$/.test(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local))
    throw new Error('RARITYFOLIO_API_BASE must use https: ' + base);
  if (url.pathname !== '/' || url.search || url.hash) throw new Error('RARITYFOLIO_API_BASE must be an origin only: ' + base);
  return url.origin;
}

/** The two script tags that go before the first script of index.html. */
export function bridgeTags(apiBase) {
  return (
    '<script>window.RARITYFOLIO_API_BASE = ' +
    JSON.stringify(apiBase) +
    ';</script>\n    <script src="/rarityfolio-native.js"></script>\n    <script src="/rarityfolio-offline.js"></script>\n    '
  );
}

export function injectBridge(html, apiBase) {
  if (html.includes('rarityfolio-native.js')) throw new Error('index.html already contains the bridge');
  const at = html.indexOf('<script');
  if (at < 0) throw new Error('index.html has no <script> tag to inject before');
  return html.slice(0, at) + bridgeTags(apiBase) + html.slice(at);
}

function sizeOf(dir) {
  let total = 0;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const s = statSync(p);
    total += s.isDirectory() ? sizeOf(p) : s.size;
  }
  return total;
}

export function buildWeb({ src = join(root, 'public'), dst = join(root, 'ios', 'www'), apiBase } = {}) {
  const base = normaliseBase(apiBase);
  if (!existsSync(join(src, 'index.html'))) throw new Error('No index.html in ' + src);
  rmSync(dst, { recursive: true, force: true });
  mkdirSync(dst, { recursive: true });
  cpSync(src, dst, {
    recursive: true,
    filter: (from) => {
      const rel = relative(src, from).split(sep).join('/');
      return !EXCLUDED.some((x) => rel === x || rel.startsWith(x + '/')) && !rel.endsWith('.DS_Store');
    },
  });
  for (const file of BRIDGE) cpSync(join(root, 'ios', 'web', file), join(dst, file));
  writeFileSync(join(dst, 'native-server.json'), JSON.stringify({ origin: base }));
  const index = join(dst, 'index.html');
  writeFileSync(index, injectBridge(readFileSync(index, 'utf8'), base));
  return { dst, apiBase: base, bytes: sizeOf(dst) };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = buildWeb({ apiBase: process.env.RARITYFOLIO_API_BASE });
  console.log(
    'iOS web build: ' + relative(root, out.dst) + ' (' + (out.bytes / 1048576).toFixed(1) + ' MB), API ' + out.apiBase,
  );
}
