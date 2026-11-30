import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { splatName } from '../public/capture-3d.js';

test('3D viewer: splat format is read from the first bytes', () => {
  assert.equal(splatName(Uint8Array.from([0x1f, 0x8b, 8, 0])), 'object.spz');
  assert.equal(splatName(new TextEncoder().encode('ply\nformat binary')), 'object.ply');
  assert.equal(splatName(new Uint8Array(32)), 'object.splat');
});

test('3D viewer: vendored libraries import only each other (no bare specifiers, no CDN)', () => {
  const dir = new URL('../public/assets/3d/', import.meta.url);
  const files = readdirSync(dir).filter((f) => f.endsWith('.js'));
  for (const f of files) {
    const src = readFileSync(new URL(f, dir), 'utf8');
    for (const [, spec] of src.matchAll(/^\s*(?:import|export)\b[^;'"]*?from\s*['"]([^'"]+)['"]/gm)) {
      assert.match(spec, /^\.\/[\w.-]+\.js$/, f + ' imports ' + spec);
      assert.ok(files.includes(spec.slice(2)), f + ' needs ' + spec);
    }
  }
  assert.match(readFileSync(new URL('LICENSE.md', dir), 'utf8'), /Spark 2\.4\.0[\s\S]*MIT/);
});
