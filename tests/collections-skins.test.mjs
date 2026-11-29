import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { SKINS, skinOf } from '../public/collections-skins.js';

test('every collection gets a skin: built-in games by key, the rest by kind', () => {
  assert.equal(skinOf({ key: 'pokemon', kind: 'pokemon' }), 'spark');
  assert.equal(skinOf({ key: 'mtg', kind: 'tcg' }), 'arcane');
  assert.equal(skinOf({ key: 'ygo', kind: 'tcg' }), 'duel');
  assert.equal(skinOf({ key: 'op', kind: 'tcg' }), 'arcane');
  assert.equal(skinOf({ key: '12', kind: 'coins' }), 'mint');
  assert.equal(skinOf({ key: '13', kind: 'stamps' }), 'post');
  assert.equal(skinOf({ key: '14', kind: 'custom' }), 'plain');
  assert.equal(skinOf({ key: '15', kind: 'custom', skin: 'mint' }), 'mint');
  assert.equal(skinOf({ key: '16', kind: 'custom', skin: 'nope' }), 'plain');
});

test('each skin has rules in skins.css and its pattern file exists', () => {
  const css = readFileSync(new URL('../public/skins.css', import.meta.url), 'utf8');
  for (const s of SKINS) assert.ok(css.includes(`[data-skin='${s}']`), s);
  for (const [, file] of css.matchAll(/url\('(\/assets\/skins\/[\w-]+\.svg)'\)/g))
    assert.ok(existsSync(new URL('../public' + file, import.meta.url)), file);
});
