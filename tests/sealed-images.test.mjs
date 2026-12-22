// Own pictures of sealed products (server/sealed-images.mjs, data/sealed-images.json).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'rf-sealed-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { db, root, run } = await import('../server/db.mjs');
const { withSealedImages } = await import('../server/sealed-images.mjs');
const { addTakedown, removeTakedown, blockedAsset } = await import('../server/takedown.mjs');
const manifest = JSON.parse(readFileSync(join(root, 'data/sealed-images.json'), 'utf8'));
const read = (f) => JSON.parse(f.endsWith('.gz') ? gunzipSync(readFileSync(join(root, 'data', f))) : readFileSync(join(root, 'data', f)));
const products = new Map(
  [...read('catalog-products.json.gz').products, ...read('origin-products.json').products, ...read('products.json.gz').products].map((p) => [p.id, p]),
);
// The pictures are not in git, so the tests say which files are there.
const all = () => true;
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('every picture has a source and belongs to its product\'s set', () => {
  for (const [id, entry] of Object.entries(manifest.products)) {
    const p = products.get(id);
    assert(p, id);
    for (const asset of entry.pictures) {
      assert.match(manifest.files[asset].source, /^https:\/\/github\.com\/1niceroli\/ptcg-assets\/blob\/[0-9a-f]{40}\//);
      assert.equal(asset.split('/')[4], p.set_id || 'base1', id);
    }
  }
});

test('every booster of a set has a picture', () => {
  const none = [...products.values()].filter((p) => p.kind === 'Booster Pack' && p.set_id && manifest.missing[p.id] === 'no_picture');
  assert.deepEqual(none.map((p) => p.name), []);
});

test('a product uses its own pictures only when the files are there', () => {
  const p = { id: 'tcg-100490', image: 'https://tcgplayer-cdn.tcgplayer.com/x.jpg', details: { packs: [] } };
  const pictures = manifest.products[p.id].pictures;
  const own = withSealedImages(p, all);
  assert.equal(own.image, pictures[0]);
  assert.deepEqual(own.details, { packs: [], gallery: pictures, gallery_source: manifest.source });
  assert.equal(withSealedImages(p, () => false), p, 'no file, no change');
  const other = { id: 'tcg-none', image: 'x', details: {} };
  assert.equal(withSealedImages(other, all), other);
});

test('a 1st Edition product keeps its exact picture in front', () => {
  const id = [...products.values()].find((p) => p.name === 'Jungle Booster Pack [1st Edition]').id;
  const own = withSealedImages({ id, image: 'https://tcgplayer-cdn.tcgplayer.com/exact.jpg', details: {} }, all);
  assert.equal(own.image, 'https://tcgplayer-cdn.tcgplayer.com/exact.jpg');
  assert.equal(own.details.gallery_note, 'edition');
});

test('a takedown of a set or a game covers its sealed products', () => {
  run("INSERT INTO sets VALUES('xy7','xy7','xy7','x','2020-01-01',null,'t')");
  const xy = '/assets/card-fronts/sealed/xy7/pack-abc.webp';
  const ygo = '/assets/card-fronts/sealed/ygo/lob.jpg';
  assert.equal(blockedAsset(xy), false);
  const set = addTakedown('set', 'xy7');
  assert.equal(blockedAsset(xy), true);
  assert.equal(blockedAsset(xy.replace('.webp', '.thumb.webp')), true);
  assert.equal(blockedAsset('/assets/card-fronts/sealed/xy8/pack-abc.webp'), false);
  removeTakedown(set.id);
  assert.equal(blockedAsset(xy), false);
  addTakedown('game', 'ygo');
  assert.equal(blockedAsset(ygo), true);
  assert.equal(blockedAsset(xy), false);
});
