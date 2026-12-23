// Pictures of sealed products kept on our server (data/sealed-images.json, built by
// scripts/build-sealed-images.py from a credited community collection). The files are gitignored and
// shipped with card art under public/assets/card-fronts/sealed/, so a picture is used only when its
// file is there; otherwise the product keeps the address from the catalogue.
//   details.gallery       own pictures, for boosters one per artwork
//   details.gallery_note  'edition': the stamp of the edition is not on them, 'sleeve': shown without the sleeve
//   details.gallery_source  where the pictures come from
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { root } from './db.mjs';

export const SEALED = '/assets/card-fronts/sealed/';
const folder = join(root, 'public', SEALED);
let manifest;
const load = () => {
  if (manifest === undefined) {
    const file = join(root, 'data', 'sealed-images.json');
    manifest = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  }
  return manifest;
};

/** Part of the seed version of products: new data or newly shipped files relink the pictures. */
export function sealedVersion() {
  const m = load();
  if (!m || !existsSync(folder)) return '';
  return m.version + '-' + readdirSync(folder, { recursive: true }).filter((f) => f.endsWith('.webp') && !f.endsWith('.thumb.webp')).length;
}

/** The product with its own pictures, or unchanged when it has none here. */
export function withSealedImages(p, present = (asset) => existsSync(join(root, 'public', asset))) {
  const m = load();
  const entry = m?.products[p.id];
  const gallery = (entry?.pictures || []).filter(present);
  if (!gallery.length) return p;
  return {
    ...p,
    // The 1st Edition stamp decides the price: these products keep their exact picture in front.
    image: entry.note === 'edition' && p.image ? p.image : gallery[0],
    details: { ...p.details, gallery, gallery_source: m.source, ...(entry.note ? { gallery_note: entry.note } : {}) },
  };
}
