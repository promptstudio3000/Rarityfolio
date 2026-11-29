import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
const dir = mkdtempSync(join(tmpdir(), 'poke-jp-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
process.env.RARITYFOLIO_DATA = dir;
const gz = (name, value) => writeFileSync(join(dir, name), gzipSync(JSON.stringify(value)));
writeFileSync(join(dir, 'fixing.json'), readFileSync(new URL('../data/fixing.json', import.meta.url)));
gz('species.json.gz', {
  species: [
    { dex: 6, name: 'Charizard', gen: 1, names: { de: 'Glurak', fr: 'Dracaufeu', ja: 'リザードン' } },
    { dex: 25, name: 'Pikachu', gen: 1, names: { de: 'Pikachu', ja: 'ピカチュウ' } },
  ],
});
gz('card-traits.json.gz', {
  cards: {
    'e-1': { dex: [6], names: { de: 'Glurak-ex', fr: 'Dracaufeu-ex' } },
    'e-2': { dex: [25], names: { de: 'Pikachu', fr: 'Pikachu' } },
  },
});
gz('jp-catalog.json.gz', {
  version: 'test',
  details: ['SV'],
  series: [
    { id: 'PMCG', name: 'ポケットモンスターカードゲーム', sets: ['PMCG1'] },
    { id: 'SV', name: 'スカーレット&バイオレット', sets: ['SV2a'] },
  ],
  sets: [
    { id: 'PMCG1', name: '第1弾', series: 'PMCG', released: '1996-10-20', total: 2 },
    { id: 'SV2a', name: 'ポケモンカード151', series: 'SV', released: '2023-06-16', total: 2 },
  ],
  cards: [
    ['PMCG1-1', 'PMCG1', '1', 'リザードン', null, null, null, null, null, null],
    ['PMCG1-2', 'PMCG1', '2', 'エネルギー', 'https://www.pokemon-card.com/assets/images/card_images/large/PMCG1/000002_E_ENE.jpg', null, null, null, null, null, 2, { from: 'pcc', name: 'pcc', card: '2' }],
    ['PMCG1-3', 'PMCG1', '3', 'にせもの', 'https://example.test/x.jpg', null, null, null, null, null],
    ['SV2a-006', 'SV2a', '006', 'リザードンex', 'https://assets.tcgdex.net/ja/SV/SV2a/006', 'Double rare', [6], 'PLANETA', ['holo'], { eur: 10, at: '2026-11-21' }],
    ['SV2a-025', 'SV2a', '025', 'ピカチュウ', null, 'Common', [25], 'Kurumitsu', ['normal', 'reverse'], { eur: 0.5, at: '2026-11-21' }],
  ],
});
const { db, run, one, all, changeQuantity } = await import('../server/db.mjs');
const { upsertSet, importRows, readData } = await import('../server/importer.mjs');
const { setList, cardList, cardDetail, dashboard, options } = await import('../server/catalog.mjs');
const { loadJpCatalogue, mergeJpHoldings, unmergeJp, withLanguages } = await import('../server/jp-catalogue.mjs');
const { valueReport } = await import('../server/v2/value.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');
const { cardCopies } = await import('../server/v2/copies.mjs');

const src = 'https://example.test/fixture';
const call = (key, u, q = {}, b = {}) => routes.get(key).fn({ u, q, b });
let u;
before(() => {
  loadJpCatalogue(readData(join(dir, 'jp-catalog.json.gz')));
  upsertSet({ id: 'e', code: 'ENG', name: 'English Set', series: 'Test', released: '2026-01-01', source: src });
  importRows('fixture', [
    { kind: 'card', id: 'e-1', set_id: 'e', number: '1', name: 'Charizard ex', source: src },
    { kind: 'printing', id: 'e-1:N', card_id: 'e-1', variant: 'Normal', source: src },
    { kind: 'card', id: 'e-2', set_id: 'e', number: '2', name: 'Pikachu', source: src },
    { kind: 'printing', id: 'e-2:N', card_id: 'e-2', variant: 'Normal', source: src },
  ]);
  u = Number(run("INSERT INTO users(handle,password) VALUES('erika','x')").lastInsertRowid);
  const album = Number(run("INSERT INTO albums(user_id,name) VALUES(?,'A')", u).lastInsertRowid);
  changeQuantity(u, 'e-1:N', album, 1);
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('Japanese sets list every era with progress; details only for the pilot series', () => {
  call('POST jp-holding', u, {}, { card: 'SV2a-006', variant: 'holo', delta: 2 });
  call('POST jp-holding', u, {}, { card: 'PMCG1-1', variant: 'normal', delta: 1 });
  const s = call('GET jp-sets', u, { currency: 'EUR' });
  assert.deepEqual(
    s.series.map((x) => [x.id, x.detailed]),
    [
      ['SV', true],
      ['PMCG', false],
    ],
  );
  assert.equal(s.series[0].sets[0].owned, 1);
  assert.deepEqual(s.owned, { cards: 3, distinct: 2, value: 20, priced: 2 });
  const set = call('GET jp-set', u, { id: 'SV2a', currency: 'EUR' });
  const zard = set.cards.find((c) => c.id === 'SV2a-006');
  assert.deepEqual([zard.qty, zard.owned.holo, zard.en[0], zard.value, zard.variants.join()], [2, 2, 'Charizard', 10, 'holo']);
  assert.equal(set.value, 20);
  // Variants follow TCGdex; cards without details accept the normal variant.
  assert.throws(() => call('POST jp-holding', u, {}, { card: 'SV2a-006', variant: 'reverse', delta: 1 }), /invalid_choice/);
  assert.throws(() => call('POST jp-holding', u, {}, { card: 'XX-1', variant: 'normal', delta: 1 }), /card_not_found/);
  assert.deepEqual(call('POST jp-holding', u, {}, { card: 'SV2a-006', variant: 'holo', delta: -5 }), { card: 'SV2a-006', variant: 'holo', qty: 0 });
  assert.equal(call('POST jp-holding', u, {}, { card: 'SV2a-006', variant: 'holo', qty: 1 }).qty, 1);
});

test('search finds English cards by German or French names and Pokémon in any language', () => {
  const glurak = call('GET search-all', u, { q: 'glurak' });
  assert.deepEqual(glurak.en.map((c) => c.id), ['e-1']);
  assert.equal(glurak.en[0].matched.lang, 'de');
  assert.equal(glurak.en[0].copies, 1);
  assert.deepEqual(glurak.jp.map((c) => c.id).sort(), ['SV2a-006'], 'Japanese cards via the Pokédex number');
  // Japanese name in katakana or hiragana, and set + number.
  const ja = call('GET search-all', u, { q: 'りざーどん' });
  assert.deepEqual(ja.species.map((s) => s.dex), [6]);
  assert.deepEqual(ja.jp.map((c) => c.id).sort(), ['PMCG1-1', 'SV2a-006']);
  assert.deepEqual(call('GET search-all', u, { q: 'SV2a 25' }).jp.map((c) => c.id), ['SV2a-025']);
  assert.throws(() => call('GET search-all', u, { q: 'x' }), /query_too_short/);
  // jp=0 (Japanese cards switched off in the app) skips the Japanese catalogue, English stays.
  const off = call('GET search-all', u, { q: 'りざーどん', jp: '0' });
  assert.deepEqual(off.jp, []);
  assert.deepEqual(off.species.map((s) => s.dex), [6]);
  assert.deepEqual(off.en.map((c) => c.id), ja.en.map((c) => c.id));
  assert.deepEqual(call('GET jp-species', u, { dex: 25 }).map((c) => c.id), ['SV2a-025']);
  // Card page chips carry the localized names.
  assert.deepEqual(cardCopies(u, 'e-1').traits.names, { de: 'Glurak-ex', fr: 'Dracaufeu-ex' });
});

test('switched off, Japanese sets and cards stay out of lists, totals and value', () => {
  const sets = setList(u);
  assert.ok(!/ja-SV2a|ja-PMCG1/.test(JSON.stringify(sets)));
  // Expansions asks for them on purpose: flagged, at the end of the page in their own section.
  const withJa = setList(u, 0, { withHidden: true }).filter((s) => s.lang === 'ja');
  assert.deepEqual(withJa.map((s) => [s.id, s.hidden, s.series]).sort(), [
    ['ja-PMCG1', 1, 'Pocket Monsters Card Game · JP'],
    ['ja-SV2a', 1, 'Scarlet & Violet · JP'],
  ]);
  for (const q of [{}, { mode: 'missing' }, { mode: 'owned' }]) assert.ok(!/ja-/.test(JSON.stringify(cardList(u, q).rows)), JSON.stringify(q));
  // A search keeps English results and returns Japanese ones in a group of their own.
  const found = cardList(u, { q: 'リザードン' });
  assert.deepEqual([found.total, found.ja.rows.map((c) => c.id).sort()], [0, ['ja-PMCG1-1', 'ja-SV2a-006']]);
  assert.equal(cardList(u, { q: 'リザードン', mode: 'missing' }).ja, undefined);
  // A Japanese set opened on purpose lists its cards.
  assert.deepEqual(cardList(u, { set: 'ja-SV2a' }).rows.map((c) => c.id).sort(), ['ja-SV2a-006', 'ja-SV2a-025']);
  const d = dashboard(u);
  assert.deepEqual([d.totals.total, d.totals.sets, d.totals.copies], [2, 1, 1]);
  assert.ok(!/ja-/.test(JSON.stringify(options(u))));
  assert.ok(!/ja-/.test(JSON.stringify(valueReport(u, 'EUR'))));
});

test('switched on, Japanese cards are part of the catalogue, collection and value', () => {
  withLanguages(true, () => {
    call('POST jp-holding', u, {}, { card: 'SV2a-006', variant: 'holo', qty: 2 });
    const sets = setList(u);
    const sv = sets.find((s) => s.id === 'ja-SV2a');
    assert.deepEqual([sv.lang, sv.hidden, sv.total, sv.owned], ['ja', 0, 2, 1]);
    assert.deepEqual(cardList(u, { q: 'リザードン' }).rows.map((c) => c.id).sort(), ['ja-PMCG1-1', 'ja-SV2a-006']);
    assert.equal(cardList(u, { q: 'リザードン' }).ja, undefined);
    assert.ok(cardList(u, { mode: 'missing' }).rows.some((c) => c.id === 'ja-SV2a-025'));
    const d = dashboard(u);
    assert.deepEqual([d.totals.total, d.totals.sets], [7, 3]);
    const v = valueReport(u, 'EUR');
    assert.equal(v.sets.find((x) => x.key === 'ja-SV2a').value, 20);
    const detail = cardDetail(u, 'ja-SV2a-006');
    assert.deepEqual([detail.name, detail.image, detail.printings.map((p) => [p.variant, p.lang, p.qty])], [
      'リザードンex',
      'https://assets.tcgdex.net/ja/SV/SV2a/006/low.webp',
      [['Holo', 'ja', 2]],
    ]);
  });
  // Pictures from the official Japanese database are full .jpg URLs; any other host is dropped.
  withLanguages(true, () => {
    assert.equal(cardDetail(u, 'ja-PMCG1-2').image, 'https://www.pokemon-card.com/assets/images/card_images/large/PMCG1/000002_E_ENE.jpg');
    assert.equal(cardDetail(u, 'ja-PMCG1-3').image, null);
  });
  // Off again: the collection is kept, just not counted.
  assert.equal(one("SELECT sum(qty) n FROM holdings WHERE user_id=? AND printing_id='ja-SV2a-006:Holo:'", u).n, 2);
  assert.equal(dashboard(u).totals.copies, 1);
});

test('the former Japanese collection (jp_holdings) moves into holdings once, then only differences', () => {
  const erika2 = Number(run("INSERT INTO users(handle,password) VALUES('misty','x')").lastInsertRowid);
  run("INSERT INTO jp_holdings(user_id,card_id,variant,qty) VALUES(?,'SV2a-025','reverse',3),(?,'PMCG1-2','normal',1),(?,'XX-9','normal',1)", erika2, erika2, erika2);
  const held = (p) => one('SELECT coalesce(sum(qty),0) n FROM holdings WHERE user_id=? AND printing_id=?', erika2, p).n;
  assert.equal(mergeJpHoldings(), 2, 'unknown cards stay in jp_holdings');
  assert.deepEqual([held('ja-SV2a-025:Reverse:'), held('ja-PMCG1-2:Normal:')], [3, 1]);
  assert.equal(one("SELECT name FROM albums WHERE user_id=?", erika2).name, 'Binder 01');
  assert.equal(mergeJpHoldings(), 0, 'nothing twice');
  // An older release (after a rollback) changed jp_holdings: only the difference is carried.
  run("UPDATE jp_holdings SET qty=1 WHERE user_id=? AND card_id='SV2a-025'", erika2);
  run("DELETE FROM jp_holdings WHERE user_id=? AND card_id='PMCG1-2'", erika2);
  assert.equal(mergeJpHoldings(), 2);
  assert.deepEqual([held('ja-SV2a-025:Reverse:'), held('ja-PMCG1-2:Normal:')], [1, 0]);
  // The rollback tool writes the current state back and removes the Japanese catalogue.
  changeQuantity(erika2, 'ja-SV2a-006:Holo:', one('SELECT id FROM albums WHERE user_id=?', erika2).id, 4);
  const report = unmergeJp();
  assert.equal(report.orphans, 0);
  assert.deepEqual(
    all('SELECT card_id,variant,qty FROM jp_holdings WHERE user_id=? ORDER BY card_id', erika2).map((r) => [r.card_id, r.variant, r.qty]),
    [
      ['SV2a-006', 'holo', 4],
      ['SV2a-025', 'reverse', 1],
      ['XX-9', 'normal', 1],
    ],
  );
  assert.equal(one("SELECT count(*) n FROM cards WHERE id LIKE 'ja-%'").n, 0);
  assert.equal(one("SELECT count(*) n FROM holdings WHERE printing_id LIKE 'ja-%'").n, 0);
  // Loading the catalogue again brings everything back.
  loadJpCatalogue(readData(join(dir, 'jp-catalog.json.gz')));
  mergeJpHoldings();
  assert.equal(held('ja-SV2a-006:Holo:'), 4);
});
