#!/usr/bin/env node
// Yu-Gi-Oh! card thumbnails, downloaded once and served by us (YGOPRODeck forbids hotlinking;
// Lubos chose small thumbnails on 29. 11. 2026). One image per passcode (the card's artwork, not
// per print): https://images.ygoprodeck.com/images/cards_small/<passcode>.jpg, 268×391, ~27 kB,
// ~14k files ≈ 400 MB. They go to public/assets/card-fronts/ygo/ (gitignored, shipped with
// `build-release.mjs --with-fronts` like Pokémon art); server/ygo-catalogue.mjs links a card to its
// file only when the file is there. Existing files are skipped, so a rerun fetches just new cards.
// YGOPRODeck allows 20 requests/s; this stays at ~10.
//
// --packs fetches the packaging of the sets instead (booster, deck or tin; images.ygoprodeck.com/images/sets,
// 566 of 653 sets, ~11 MB) into public/assets/card-fronts/sealed/ygo/<set code>.jpg.
//
// Usage: node scripts/ygo-images.mjs [--packs] [--catalog data/ygo-catalog.json.gz] [--out public/assets/card-fronts/ygo] [--limit N]
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';

const arg = (name, dflt) => {
  const i = process.argv.indexOf('--' + name);
  return i > 0 ? process.argv[i + 1] : dflt;
};
const packs = process.argv.includes('--packs');
const catalog = JSON.parse(gunzipSync(readFileSync(arg('catalog', 'data/ygo-catalog.json.gz'))));
const out = arg('out', 'public/assets/card-fronts/' + (packs ? 'sealed/ygo' : 'ygo'));
mkdirSync(out, { recursive: true });
// Set code → picture, from YGOPRODeck's list of sets; only sets the catalogue has.
const art = new Map();
if (packs) {
  const r = await fetch('https://db.ygoprodeck.com/api/v7/cardsets.php', { headers: { 'User-Agent': 'Rarityfolio/1.0 (one-time image mirror)' } });
  if (!r.ok) throw Error('cardsets: HTTP ' + r.status);
  for (const s of await r.json())
    if (/^https:\/\/images\.ygoprodeck\.com\//.test(s.set_image || '')) art.set(String(s.set_code).toLowerCase(), s.set_image);
}
const URL_OF = (p) => (packs ? art.get(p) : 'https://images.ygoprodeck.com/images/cards_small/' + p + '.jpg');
const passcodes = packs
  ? catalog.sets.map((s) => String(s[0]).toLowerCase()).filter((c) => art.has(c))
  : [...new Set(catalog.cards.map((c) => c[2]).filter(Number.isInteger))];
const todo = passcodes.filter((p) => !existsSync(join(out, p + '.jpg'))).slice(0, Number(arg('limit', 1e9)));
console.error(passcodes.length, packs ? 'sets,' : 'passcodes,', todo.length, 'to fetch');

const stats = { saved: 0, missing: 0, failed: 0, bytes: 0 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function one(p) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await fetch(URL_OF(p), { headers: { 'User-Agent': 'Rarityfolio/1.0 (one-time image mirror)' } });
      if (r.status === 404) return stats.missing++;
      if (!r.ok) throw Error('HTTP ' + r.status);
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf[0] !== 0xff || buf[1] !== 0xd8) throw Error('not a JPEG');
      writeFileSync(join(out, p + '.jpg'), buf);
      stats.saved++;
      stats.bytes += buf.length;
      return;
    } catch (e) {
      if (attempt === 2) {
        stats.failed++;
        console.error(p, e.message);
      } else await sleep(2000 * (attempt + 1));
    }
  }
}
// 4 workers × ~400 ms per image ≈ 10 requests/s.
let next = 0;
await Promise.all(
  Array.from({ length: 4 }, async () => {
    while (next < todo.length) {
      await one(todo[next++]);
      if (next % 1000 === 0) console.error(next, '/', todo.length);
    }
  }),
);
console.log(JSON.stringify({ ...stats, passcodes: passcodes.length, present: passcodes.filter((p) => existsSync(join(out, p + '.jpg'))).length }));

