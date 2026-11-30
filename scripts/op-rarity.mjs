#!/usr/bin/env node
// Rarity and card category of every One Piece card, from the official card list (Bandai), credited and
// linked like the card pictures (scripts/op-images.mjs, Lubos 30. 11. 2026). Cardmarket's product lists
// have no rarity, so data/op-catalog.json.gz carries none; server/op-catalogue.mjs adds these facts.
//   https://en.onepiece-cardgame.com/cardlist/?series=<id>   one page per product (booster, deck, promos)
// Each card on a page reads "OP01-001 | L | LEADER". Parallel prints ("OP01-001_p1") share the rarity of
// the regular print, so only the regular one is kept; a code seen in several products keeps the first.
// Gentle on the source: one page at a time with a pause (~70 pages in about two minutes).
//
// Output: data/op-traits.json  { source, fetched, cards: { "OP01-001": ["L", "LEADER"], … } }
// Usage: node scripts/op-rarity.mjs [--out data/op-traits.json] [--dir saved-pages/]
//   --dir reads saved pages (<series>.html) instead of downloading them.
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseCardList, CARD_LIST_URL } from '../server/op-traits.mjs';

const arg = (name, dflt) => {
  const i = process.argv.indexOf('--' + name);
  return i > 0 ? process.argv[i + 1] : dflt;
};
const out = arg('out', 'data/op-traits.json');
const dir = arg('dir');
const UA = { 'User-Agent': 'Rarityfolio/1.0 (card list facts)', Accept: 'text/html' };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

async function page(series) {
  if (dir) {
    const f = join(dir, series + '.html');
    return existsSync(f) ? readFileSync(f, 'utf8') : '';
  }
  const r = await fetch(CARD_LIST_URL + '?series=' + series, { headers: UA, redirect: 'follow', signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw Error(series + ' → ' + r.status);
  return r.text();
}

const first = dir ? readFileSync(join(dir, readdirSync(dir).find((f) => f.endsWith('.html'))), 'utf8') : await page('569101');
const series = [...new Set([...first.matchAll(/<option value="(\d{6})"/g)].map((m) => m[1]))];
if (!series.length) throw Error('No series found on the card list');
const cards = {};
for (const s of series) {
  const html = s === '569101' && !dir ? first : await page(s);
  const found = parseCardList(html);
  let added = 0;
  for (const [code, rarity, category] of found)
    if (!cards[code]) {
      cards[code] = [rarity, category];
      added++;
    }
  console.error(s, found.length, 'cards,', added, 'new');
  if (!dir) await pause(1500);
}
const sorted = Object.fromEntries(Object.entries(cards).sort(([a], [b]) => (a < b ? -1 : 1)));
writeFileSync(out, JSON.stringify({ source: CARD_LIST_URL, fetched: new Date().toISOString().slice(0, 10), cards: sorted }) + '\n');
console.error(Object.keys(sorted).length, 'codes →', out);
