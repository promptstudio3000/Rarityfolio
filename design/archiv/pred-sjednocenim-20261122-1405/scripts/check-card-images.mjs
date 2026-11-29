// Verify both public sizes against the packaged catalogue before activating a release.
import { readFileSync, openSync, readSync, closeSync } from 'node:fs';
import { resolve } from 'node:path';
import { gunzipSync } from 'node:zlib';
import assert from 'node:assert/strict';

const root = resolve(process.argv[2] || '.');
const read = (name) =>
  JSON.parse(gunzipSync(readFileSync(resolve(root, 'data', name + '.json.gz'))));
const cards = new Map(
  [...read('catalog').cards, ...read('collector').cards].map((card) => [card.id, card]),
);
const manifest = read('card-images');
const seen = new Set();
for (const row of manifest.cards) {
  const card = cards.get(row.id);
  assert(card && !seen.has(row.id), row.id);
  assert.deepEqual([row.set_id, row.number, row.name], [card.set_id, card.number, card.name]);
  assert.match(row.asset, /^\/assets\/card-fronts\/[\w.-]+\/[\w.-]+\.webp$/);
  assert.equal(
    row.asset,
    '/assets/card-fronts/' +
      row.set_id +
      '/' +
      row.id +
      '-' +
      row.source_sha256.slice(0, 12) +
      '.webp',
  );
  for (const path of [row.asset, row.asset.replace(/\.webp$/, '.thumb.webp')]) {
    const file = openSync(resolve(root, 'public', path.slice(1)), 'r');
    try {
      const header = Buffer.alloc(12);
      assert.equal(readSync(file, header, 0, 12, 0), 12, path);
      assert.equal(header.toString('ascii', 0, 4), 'RIFF', path);
      assert.equal(header.toString('ascii', 8, 12), 'WEBP', path);
    } finally {
      closeSync(file);
    }
  }
  seen.add(row.id);
}
// A card without a local front must be listed with the reason it has none.
const documented = new Set();
for (const gap of manifest.missing || []) {
  assert(cards.has(gap.id) && !seen.has(gap.id) && !documented.has(gap.id), gap.id);
  assert.match(gap.reason, /^[a-z_]+$/, gap.id);
  documented.add(gap.id);
}
assert.equal(
  seen.size + documented.size,
  cards.size,
  'Image manifest must cover every catalogue card or document why it cannot',
);
console.log(
  seen.size +
    ' verified card image pairs across ' +
    cards.size +
    ' catalogue cards' +
    (documented.size ? '; ' + documented.size + ' documented without a local image' : ''),
);
