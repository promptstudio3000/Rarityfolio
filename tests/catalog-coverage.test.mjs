// Shipped catalogue of all English series: identity rules, evidence and the import of new rows.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
const dir = mkdtempSync(join(tmpdir(), 'poke-catalog-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { run, one, all } = await import('../server/db.mjs');
const { upsertSet, importRows, vocabulary } = await import('../server/importer.mjs');
const { saveMarketObservations } = await import('../server/seed.mjs');
const { products } = await import('../server/market.mjs');
const gz = (name) => JSON.parse(gunzipSync(readFileSync(new URL('../data/' + name, import.meta.url))));
const catalogue = gz('catalog.json.gz');

test('every shipped printing is evidenced, uniquely keyed and uses a known variant', () => {
  const cards = new Map(catalogue.cards.map((c) => [c.id, c]));
  const sets = new Set(catalogue.sets.map((s) => s.id));
  assert.equal(cards.size, catalogue.cards.length, 'card ids are unique');
  for (const c of catalogue.cards) assert(sets.has(c.set_id), c.id);
  const keys = new Set();
  const known = new Set([...vocabulary, ...gz('collector.json.gz').variants]);
  for (const p of catalogue.printings) {
    assert(cards.has(p.card_id), p.id);
    assert(known.has(p.variant), p.id + ' uses ' + p.variant);
    assert.match(p.source, /^https:\/\//, p.id);
    const key = [p.card_id, p.variant, p.edition, p.lang].join('|');
    assert(!keys.has(key), 'one printing per card, variant and edition: ' + p.id);
    keys.add(key);
  }
  // Review rows are never offered as printings.
  const ids = new Set(catalogue.printings.map((p) => p.id));
  for (const r of catalogue.reviews) assert(!ids.has(r.id), r.id);
  // Coverage of the release: every physical English series, not only the three of v1.
  const series = new Set(catalogue.sets.map((s) => s.series));
  for (const name of ['Base', 'Neo', 'EX', 'Diamond & Pearl', 'Black & White', 'XY', 'Sun & Moon', 'Sword & Shield', 'Scarlet & Violet', 'Mega Evolution'])
    assert(series.has(name), name);
  assert(!series.has('Pokémon TCG Pocket'), 'digital-only cards are not part of the catalogue');
});

test('printings derived from TCGplayer and CardCorpus records point at those records', () => {
  const external = catalogue.printings.filter((p) => !p.source.startsWith('https://github.com/tcgdex/'));
  assert(external.length > 3000);
  for (const p of external.filter((p) => !p.source.includes('pokemon.com') && !p.source.includes('tcgpromos'))) {
    if (p.source.startsWith('https://www.tcgplayer.com/product/'))
      assert.match(p.source, /^https:\/\/www\.tcgplayer\.com\/product\/\d+$/, p.id);
  }
  // XY Weedle: TCGplayer lists Normal and Reverse Holofoil and CardCorpus agrees.
  const weedle = catalogue.printings.filter((p) => p.card_id === 'xy1-3').map((p) => p.variant).sort();
  assert.deepEqual(weedle, ['Normal', 'Reverse']);
  // Base Set Charizard keeps its print runs apart.
  const charizard = catalogue.printings.filter((p) => p.card_id === 'base1-4').map((p) => [p.variant, p.edition].join(' · '));
  assert(charizard.includes('1st Edition · holo · shadowless'));
  assert(charizard.includes('Holo · unlimited'));
});

test('1st Edition printings import, and exact TCGplayer observations reach only their printing', () => {
  upsertSet({ id: 'base1', code: 'BS', name: 'Base Set', series: 'Base', source: 'https://example.test/s' });
  const rows = [
    { kind: 'card', id: 'base1-4', set_id: 'base1', number: '4', name: 'Charizard', source: 'https://example.test/c' },
    { kind: 'printing', id: 'base1-4:1st Edition:holo · shadowless', card_id: 'base1-4', variant: '1st Edition', edition: 'holo · shadowless', source: 'https://example.test/p' },
    { kind: 'printing', id: 'base1-4:Holo:unlimited', card_id: 'base1-4', variant: 'Holo', edition: 'unlimited', source: 'https://example.test/p' },
  ];
  const first = importRows('coverage-test', rows);
  assert.equal(first.new_printings, 2);
  assert.equal(importRows('coverage-test', rows).unchanged, 3, 'a repeated import changes nothing');
  const matched = saveMarketObservations([
    { card_id: 'base1-4', printing_id: 'base1-4:1st Edition:holo · shadowless', variant: '1st Edition', amount: 9000, currency: 'USD', observed: '2026-11-21T20:06:04.000Z', source: 'https://tcgcsv.com/tcgplayer/3/1663/prices' },
    { card_id: 'other-card', printing_id: 'base1-4:Holo:unlimited', variant: 'Holo', amount: 1, currency: 'USD', observed: '2026-11-21T20:06:04.000Z', source: 'https://tcgcsv.com/tcgplayer/3/604/prices' },
  ]);
  assert.equal(matched, 1, 'an exact row must belong to its card');
  assert.equal(one('SELECT amount FROM prices WHERE printing_id=?', 'base1-4:1st Edition:holo · shadowless').amount, 9000);
  assert.equal(one('SELECT count(*) n FROM prices WHERE printing_id=?', 'base1-4:Holo:unlimited').n, 0);
});

test('the product list ships latest prices only; the requested product carries its history', () => {
  run("INSERT INTO products VALUES('tcg-1','Box A','Booster Box','base1','','2026-01-01','https://example.test/a','{\"packs\":[{\"set_id\":\"base1\",\"count\":36}],\"contents\":[\"36 packs\"]}')");
  run("INSERT INTO products VALUES('tcg-2','Tin B','Tin','base1','','2026-01-02','https://example.test/b','{\"contents\":[],\"contents_status\":\"unknown\"}')");
  for (const [day, amount] of [['2026-01-01', 10], ['2026-01-02', 12]])
    run("INSERT INTO prices(product_id,amount,currency,observed,source) VALUES('tcg-1',?,'USD',?,'https://example.test/q')", amount, day);
  const list = products();
  const a = list.find((p) => p.id === 'tcg-1'),
    b = list.find((p) => p.id === 'tcg-2');
  assert.equal(a.prices.length, 1);
  assert.equal(a.prices[0].amount, 12);
  assert.deepEqual(a.details, { contents_status: undefined, comparable: true });
  assert.deepEqual(b.details, { contents_status: 'unknown', comparable: false });
  const detail = products('tcg-1').find((p) => p.id === 'tcg-1');
  assert.equal(detail.prices.length, 2);
  assert.deepEqual(detail.details.contents, ['36 packs']);
});

test('every catalogue card has a local front or a documented reason', () => {
  const manifest = gz('card-images.json.gz');
  const covered = new Set(manifest.cards.map((c) => c.id));
  for (const gap of manifest.missing || []) {
    assert(!covered.has(gap.id), gap.id);
    covered.add(gap.id);
  }
  const cards = new Set([...catalogue.cards, ...gz('collector.json.gz').cards].map((c) => c.id));
  for (const id of cards) assert(covered.has(id), id);
  if (existsSync(new URL('../data/market-ids-exact.json.gz', import.meta.url))) {
    const exact = gz('market-ids-exact.json.gz');
    const ids = new Set(catalogue.printings.map((p) => p.id));
    for (const rows of Object.values(exact)) for (const [id] of rows) assert(ids.has(id), id);
  }
  assert.equal(all('SELECT 1').length, 1);
});

test('sets added from CardCorpus are attributed and never repeat a catalogued TCGplayer product', () => {
  const added = catalogue.cards.filter((c) => c.id.startsWith('cc-') || c.id.includes('-cc-'));
  assert(added.length > 1000);
  for (const c of added) assert.match(c.source, /^https:\/\/pokemon\.cardcorpus\.com\/v1\/sets\/english\//, c.id);
  const own = new Map();
  const corpusCard = (id) => id.startsWith('cc-') || id.includes('-cc-');
  for (const p of catalogue.printings) if (p.tcgplayer && corpusCard(p.card_id)) own.set(p.tcgplayer.product, p.card_id);
  const elsewhere = new Set();
  for (const rows of Object.values(gz('market-ids.json.gz')))
    for (const [card, , product] of rows) if (!card.startsWith('cc-') && !card.includes('-cc-')) elsewhere.add(product);
  for (const p of catalogue.printings) {
    const m = /tcgplayer\.com\/product\/(\d+)$/.exec(p.source);
    if (m && !corpusCard(p.card_id)) elsewhere.add(Number(m[1]));
  }
  for (const [product, card] of own) assert(!elsewhere.has(product), card + ' repeats TCGplayer product ' + product);
  // World Championships decks up to 2012 stay as TCGdex player stamps; later decks are their own sets.
  const decks = catalogue.sets.filter((s) => s.series === 'World Championships Decks').map((s) => Number(s.name.slice(0, 4)));
  assert(decks.length >= 40 && Math.min(...decks) >= 2013);
});

test('distribution printings from CardCorpus extend original cards without repeating them', () => {
  const byCard = new Map();
  for (const p of catalogue.printings) (byCard.get(p.card_id) || byCard.set(p.card_id, []).get(p.card_id)).push(p);
  // Battle Academy 2020: one printing per deck slot, named like the verified 2022 and 2024 decks.
  const academy = catalogue.printings.filter((p) => p.variant === 'Battle Academy' && p.edition.startsWith('2020 · '));
  assert(academy.length >= 70);
  for (const p of academy) {
    assert.match(p.edition, /^2020 · #\d+ [A-Z][a-z]+ Stamped · (Normal|Holo)$/, p.id);
    assert.match(p.source, /battle-academy-2020\.json#/, p.id);
  }
  // CardCorpus calls the 2008 Countdown Calendar stamp a snowflake; TCGdex names the calendar.
  assert(!catalogue.printings.some((p) => /^dp/.test(p.card_id) && p.edition.includes('snowflake')));
  // Prize Pack and Holiday Calendar are added only to cards without that distribution yet.
  for (const [card, list] of byCard) {
    const added = list.filter((p) => ['Prize Pack', 'Holiday Calendar'].includes(p.variant) && p.source.includes('cardcorpus.com'));
    for (const p of added)
      assert(!list.some((q) => q !== p && q.variant === p.variant && !q.source.includes('cardcorpus.com')), card + ' ' + p.id);
  }
  // A printing that resolves an earlier review names that review, which is no longer emitted.
  const reviewIds = new Set(catalogue.reviews.map((r) => r.id));
  for (const p of catalogue.printings) if (p.reviewedStamp && p.source.includes('cardcorpus.com')) assert(!reviewIds.has(p.reviewedStamp.key), p.id);
  assert(catalogue.reviews.filter((r) => r.reason === 'unknown').length <= 20, 'cards without any documented printing');
});

test('sealed contents come from the product text or a CardCorpus distribution', () => {
  const products = gz('catalog-products.json.gz').products;
  const cards = new Set([...catalogue.cards, ...gz('collector.json.gz').cards].map((c) => c.id));
  const prints = new Set(catalogue.printings.map((p) => p.id));
  const described = products.filter((p) => p.details.contents_status === 'tcgplayer');
  assert(described.length >= 80);
  for (const p of described) {
    assert(p.details.contents.length && p.details.contents.every((x) => typeof x === 'string' && x.length <= 140), p.id);
    for (const pack of p.details.packs) assert(pack.count > 0 && pack.set_id === p.set_id, p.id);
  }
  for (const p of products)
    for (const g of p.details.guaranteed) {
      assert(p.kind !== 'Build & Battle Box', p.id + ' holds one of several promos');
      assert(cards.has(g.card_id), p.id + ' ' + g.card_id);
      if (g.printing_id) assert(prints.has(g.printing_id), p.id + ' ' + g.printing_id);
      assert.match(g.source, /^https:\/\/pokemon\.cardcorpus\.com\/v1\/distributions\//);
    }
});
