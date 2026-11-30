#!/usr/bin/env node
/**
 * Writes the <link rel="modulepreload"> list of public/index.html: every module that app.js (and the
 * v2.js extension that boot() always loads) imports statically, directly or through other modules.
 *
 * Without the list the browser finds the modules one level at a time (app.js → ui.js → …), so a
 * phone waits for four or five round trips before the first screen. With it, all of them are
 * requested together with app.js. Lazy modules (import() on a route) stay out on purpose.
 *
 *   node scripts/modulepreload.mjs          # rewrites index.html
 *   node scripts/modulepreload.mjs --check  # exits 1 when index.html is out of date (tests use preloadList)
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'acorn';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pub = join(root, 'public');
export const ENTRIES = ['/app.js', '/v2.js'];
const START = '<!-- modulepreload:start -->';
const END = '<!-- modulepreload:end -->';

/** Static imports of one module, as site paths ('/ui.js'). */
function importsOf(path) {
  const ast = parse(readFileSync(join(pub, path), 'utf8'), { ecmaVersion: 'latest', sourceType: 'module' });
  const out = [];
  for (const n of ast.body)
    if ((n.type === 'ImportDeclaration' || n.type === 'ExportNamedDeclaration' || n.type === 'ExportAllDeclaration') && n.source) {
      const spec = n.source.value;
      if (spec.startsWith('.')) out.push(posix.normalize(posix.join(posix.dirname(path), spec)));
    }
  return out;
}

/** Every module reachable through static imports from the entries, in breadth-first order (entries excluded). */
export function preloadList() {
  const seen = new Set(ENTRIES);
  const list = [];
  const queue = [...ENTRIES];
  while (queue.length)
    for (const dep of importsOf(queue.shift()))
      if (!seen.has(dep)) {
        seen.add(dep);
        list.push(dep);
        queue.push(dep);
      }
  // v2.js itself is imported dynamically by boot(), so it is preloaded too.
  return ['/v2.js', ...list];
}

export function withPreloads(html, list = preloadList()) {
  const a = html.indexOf(START);
  const b = html.indexOf(END);
  if (a < 0 || b < a) throw new Error('index.html has no ' + START + ' … ' + END + ' block');
  const indent = html.slice(html.lastIndexOf('\n', a) + 1, a);
  const links = list.map((p) => indent + '<link rel="modulepreload" href="' + p + '" />').join('\n');
  return html.slice(0, a) + START + '\n' + links + '\n' + indent + html.slice(b);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = join(pub, 'index.html');
  const html = readFileSync(file, 'utf8');
  const next = withPreloads(html);
  if (process.argv.includes('--check')) {
    if (next !== html) {
      console.error('public/index.html: modulepreload list is out of date, run node scripts/modulepreload.mjs');
      process.exit(1);
    }
  } else if (next !== html) {
    writeFileSync(file, next);
    console.log('public/index.html: ' + preloadList().length + ' modules preloaded');
  }
}
