// Japanese card database of pokemon-card.com (the official Japanese site), for names and pictures of the
// Japanese cards TCGdex lacks (allowed by the user on 2026-11-25: "chci použít pokemon-card.com").
//   node scripts/fetch-pcc-cards.mjs list   [--cache=DIR]              every card: id, picture path, name
//   node scripts/fetch-pcc-cards.mjs details --sets=S1H,S4a | --ids=FILE [--cache=DIR]  set mark, number, illustrator
//   node scripts/fetch-pcc-cards.mjs marks [--cache=DIR]                one card per picture folder: its set mark
// One request a second, cached on disk (rerun only fetches what is missing). Output: <cache>/pcc-cards.json.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const arg = (name, fallback) => (process.argv.find((a) => a.startsWith('--' + name + '=')) || '').split('=')[1] || fallback;
const cache = resolve(arg('cache', join(tmpdir(), 'rarityfolio-pcc-cache')));
mkdirSync(join(cache, 'pages'), { recursive: true });
mkdirSync(join(cache, 'details'), { recursive: true });
const BASE = 'https://www.pokemon-card.com';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(url, file, json) {
  if (existsSync(file)) return readFileSync(file, 'utf8');
  for (let attempt = 0; attempt < 5; attempt++) {
    await sleep(1000);
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (rarityfolio catalogue)' }, signal: AbortSignal.timeout(30000) }).catch(() => null);
    if (res?.ok) {
      const text = await res.text();
      if (json) JSON.parse(text); // a broken page is retried, never cached
      writeFileSync(file, text);
      return text;
    }
    await sleep(2000 * 2 ** attempt);
  }
  throw new Error('pokemon-card.com request failed: ' + url);
}
const outFile = join(cache, 'pcc-cards.json');
const store = existsSync(outFile) ? JSON.parse(readFileSync(outFile, 'utf8')) : { cards: {} };
const save = () => writeFileSync(outFile, JSON.stringify(store));

if (process.argv[2] === 'list') {
  const page = (n) => get(`${BASE}/card-search/resultAPI.php?keyword=&regulation_sidebar_form=all&sm_and_keyword=true&page=${n}`, join(cache, 'pages', n + '.json'), true);
  const first = JSON.parse(await page(1));
  for (let n = 1; n <= first.maxPage; n++) {
    const d = JSON.parse(await page(n));
    for (const c of d.cardList || []) {
      const m = /^\/assets\/images\/card_images\/large\/([^/]+)\/([^/]+\.jpg)$/.exec(c.cardThumbFile || '');
      if (!m || !/^\d+$/.test(c.cardID)) continue;
      store.cards[c.cardID] = { ...store.cards[c.cardID], id: c.cardID, folder: m[1], file: m[2], name: c.cardNameAltText || c.cardNameViewText };
    }
    if (n % 50 === 0) (console.log(n, first.maxPage, Object.keys(store.cards).length), save());
  }
  store.listed = new Date().toISOString();
  save();
  console.log('listed', Object.keys(store.cards).length, 'cards');
} else if (process.argv[2] === 'details' || process.argv[2] === 'marks') {
  // marks: one card per picture folder, to learn which set mark (TCGdex set id) a folder holds.
  const sets = new Set(arg('sets', '').split(',').filter(Boolean).map((s) => s.toLowerCase()));
  const ids = arg('ids', '') ? new Set(readFileSync(arg('ids'), 'utf8').split(/\s+/).filter(Boolean)) : null;
  const firstOf = new Map();
  for (const c of Object.values(store.cards)) if (!firstOf.has(c.folder)) firstOf.set(c.folder, c);
  const todo =
    process.argv[2] === 'marks'
      ? [...firstOf.values()].filter((c) => c.number === undefined)
      : Object.values(store.cards).filter((c) => (sets.has(c.folder.toLowerCase()) || ids?.has(c.id)) && c.number === undefined);
  console.log('details to fetch', todo.length);
  let done = 0,
    next = 0;
  // Two requests at a time (each waits a second before asking).
  const worker = async () => {
   while (next < todo.length) {
    const c = todo[next++];
    const html = await get(`${BASE}/card-search/details.php/card/${c.id}/regu/all`, join(cache, 'details', c.id + '.html'), false);
    const mark = /class="img-regulation" alt="([^"]*)"/.exec(html)?.[1] || null;
    const num = /img-regulation[^>]*>\s*(?:&nbsp;)*\s*([^<]*?)\s*(?:&nbsp;)*\s*</.exec(html)?.[1]?.replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim() || null;
    const illus = /regulation_illust=all&illust=[^"]*">([^<]+)</.exec(html)?.[1]?.trim() || null;
    const n = num && /^([A-Za-z]*\d+[A-Za-z]?)\s*(?:\/\s*([A-Za-z]*\d+))?$/.exec(num);
    Object.assign(c, { mark, number: n ? n[1] : null, total: n?.[2] || null, printed: num, illustrator: illus });
    if (++done % 100 === 0) (console.log(done, todo.length), save());
   }
  };
  await Promise.all([worker(), worker()]);
  save();
  console.log('details done', done);
}
