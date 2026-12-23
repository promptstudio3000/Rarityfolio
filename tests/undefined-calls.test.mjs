// A function removed from a module while a caller stayed behind breaks only the screen that calls it
// (the item form called wizardBar() for days). Every name called in public/*.js must be declared or
// imported somewhere in its module, or be a browser global.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { parse } from 'acorn';
import { full } from 'acorn-walk';

const dir = new URL('../public/', import.meta.url);
const BROWSER = new Set(
  ('addEventListener removeEventListener dispatchEvent requestAnimationFrame cancelAnimationFrame matchMedia getComputedStyle scrollTo scrollBy ' +
    'alert confirm prompt importScripts skipWaiting requestIdleCallback cancelIdleCallback createImageBitmap reportError ' +
    'Image Audio Option FileReader Worker OffscreenCanvas ImageData Path2D ResizeObserver IntersectionObserver MutationObserver ' +
    'MediaRecorder MediaStream ImageCapture VideoFrame VideoDecoder VideoEncoder EncodedVideoChunk BarcodeDetector FaceDetector ' +
    'XMLHttpRequest DOMParser XMLSerializer CSSStyleSheet Notification KeyboardEvent MouseEvent PointerEvent HashChangeEvent ' +
    'ClipboardItem IDBKeyRange SpeechRecognition DOMMatrix DOMPoint DOMRect HTMLElement Element Node DataTransfer caches').split(' '),
);

const names = (node, add) => {
  if (!node) return;
  if (node.type === 'Identifier') add(node.name);
  else if (node.type === 'ObjectPattern') node.properties.forEach((p) => names(p.value || p.argument, add));
  else if (node.type === 'ArrayPattern') node.elements.forEach((x) => names(x, add));
  else if (node.type === 'AssignmentPattern') names(node.left, add);
  else if (node.type === 'RestElement') names(node.argument, add);
};

test('every function called in the app exists', () => {
  const missing = [];
  for (const file of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) {
    const ast = parse(fs.readFileSync(new URL(file, dir), 'utf8'), { ecmaVersion: 'latest', sourceType: 'module', locations: true });
    const declared = new Set(['arguments']);
    const add = (n) => declared.add(n);
    const calls = [];
    full(ast, (n) => {
      if (n.type === 'VariableDeclarator') names(n.id, add);
      if (n.type === 'ClassDeclaration' || n.type === 'ClassExpression') names(n.id, add);
      if (/Function/.test(n.type)) (names(n.id, add), n.params.forEach((p) => names(p, add)));
      if (n.type === 'CatchClause') names(n.param, add);
      if (n.type === 'ImportDeclaration') n.specifiers.forEach((s) => add(s.local.name));
      if ((n.type === 'CallExpression' || n.type === 'NewExpression') && n.callee.type === 'Identifier') calls.push(n.callee);
    });
    for (const c of calls) if (!declared.has(c.name) && !(c.name in globalThis) && !BROWSER.has(c.name)) missing.push(file + ':' + c.loc.start.line + ' ' + c.name + '()');
  }
  assert.deepEqual(missing, []);
});
