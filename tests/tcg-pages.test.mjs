// Saved TCG Collector pages (public/tcg-pages.js) with invented cards in the structure of 2026-12-22.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readTcgPage, addTcgPage, tcgSummary, tcgCsv, tcgProfile, tcgPageUrl } from '../public/tcg-pages.js';

const VARIANTS = { 1: 'Normal', 2: 'Reverse Holo', 3: 'Friend Ball Reverse Holo', 4: 'Dusk Ball Reverse Holo', 5: 'Love Ball Reverse Holo', 6: 'Quick Ball Reverse Holo' };
/** cards: [id, set, number, name, [[variant, language, count]…]] */
function page(cards, { n = 1, total = cards.length, owner = 7, dict = 'idToCardVariantTypeDtoMapOfCards', extra = {} } = {}) {
  const state = {
    totalCardCount: total,
    tcgRegionId: 1,
    cardSource: 'inCardCollection',
    note: 'brackets } { and \\" quotes " in a string',
    publicCardCollectionUserDto: owner && { id: owner },
    [dict]: Object.fromEntries(Object.entries(VARIANTS).map(([k, name]) => [k, { name }])),
    cardIdToCardCollectionCardDtoMap: Object.fromEntries(cards.map(([id, , , , rows]) => [id, { cardId: id, entries: rows.map(([v, l, c]) => ({ cardVariantTypeId: v, cardLanguageId: l, cardCount: c })) }])),
    ...extra,
  };
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/'/g, '&#039;');
  return `<!DOCTYPE html><html><head><script>window.tcgcollector = { appState: ${JSON.stringify(state)} }; globalThis.tcgScriptRan = true;</script></head><body>
  <script>const x = '<div class="card-image-grid-item" data-card-id="999">';</script>
  ${cards.map(([id, set, number, name]) => `<div class="card-image-grid-item" data-card-id="${id}">
    <a href="/cards/${id}" title="${esc(`${name} (${set} ${number})`)}" class="card-image-grid-item-link">
      <img src="x.webp" alt="${esc(set)}" class="set-symbol card-image-grid-item-info-overlay-expansion-symbol">
      <div class="card-image-grid-item-info-overlay-number">
        ${number}
      </div></a></div>`).join('\n')}
  <span class="pagination-text-range">
      ${((n - 1) * 120 + 1).toLocaleString('en')} –
      ${(n * 120).toLocaleString('en')}
  </span></body></html>`;
}
const many = (from, count) => Array.from({ length: count }, (_, i) => [from + i, 'Test Set', String(from + i), 'Card ' + (from + i), [[1, 1, 2]]]);
const code = (fn, want) => assert.throws(fn, (e) => e.message === want, want);

test('a saved page gives its cards, copies and position; its scripts never run', () => {
  const p = readTcgPage(page([[11, 'Sword & Shield', '001/202', 'Farfetch\'d "X" (Delta)', [[2, 1, 1], [2, 1, 2], [1, 1, 1]]]]));
  assert.deepEqual(p, { owner: '7', total: 1, page: 1, cards: [[11, 'Sword & Shield', '001/202', 'Farfetch\'d "X" (Delta)', [['Reverse Holo', 'English', 3], ['Normal', 'English', 1]]]].map((c) => ['11', ...c.slice(1)]) });
  assert.equal(globalThis.tcgScriptRan, undefined);
  assert.equal(tcgCsv([p]).split('\n')[1], 'Intl,Sword & Shield,001/202,"Farfetch\'d ""X"" (Delta)",Reverse Holo,English,3');
  assert.equal(readTcgPage(page(many(1, 1), { dict: 'idToCardVariantTypeDtoMap' })).cards.length, 1);
  assert.equal(readTcgPage(page(many(1, 5), { n: 26, total: 3005 })).page, 26);
});
test('an unknown language is never passed off as English', () => {
  assert.match(tcgCsv([readTcgPage(page([[1, 'A', '1', 'B', [[1, 7, 1]]]]))]), /Unknown \(ID 7\)/);
});
test('files that are not the collection are refused with a reason', () => {
  code(() => readTcgPage('<html>nothing</html>'), 'tcg_format');
  code(() => readTcgPage('appState: {"a": {'), 'tcg_format');
  code(() => readTcgPage(page(many(1, 1), { extra: { tcgRegionId: 2 } })), 'tcg_region');
  code(() => readTcgPage(page(many(1, 1), { extra: { activeCardFilterCount: 1 } })), 'tcg_filtered');
  code(() => readTcgPage(page(many(1, 1), { extra: { cardSource: 'all' } })), 'tcg_filtered');
  code(() => readTcgPage(page(many(1, 1), { owner: null })), 'tcg_owner');
  code(() => readTcgPage(page([[1, 'A', '1', 'B', [[1, 1, 0]]]])), 'tcg_format');
  code(() => readTcgPage(page(many(1, 1)).replace('data-card-id="1"', 'data-card-id="2"')), 'tcg_format');
});
test('pages add up in any order, twice counts once, gaps and foreign pages show', () => {
  const [a, b, c] = [1, 2, 3].map((n) => readTcgPage(page(many((n - 1) * 120 + 1, n === 3 ? 10 : 120), { n, total: 250 })));
  let pages = [c, a, a].reduce(addTcgPage, []);
  let s = tcgSummary(pages);
  assert.deepEqual([s.cards, s.count, s.missing, s.complete], [130, 3, [2], false]);
  pages = addTcgPage(pages, b);
  s = tcgSummary(pages);
  assert.deepEqual([s.cards, s.copies, s.missing, s.complete], [250, 500, [], true]);
  assert.equal(tcgCsv(pages), tcgCsv([a, b, c].reduce(addTcgPage, [])));
  code(() => addTcgPage(pages, { ...b, owner: '8' }), 'tcg_other_profile');
  code(() => addTcgPage(pages, { ...b, total: 251 }), 'tcg_changed');
  code(() => addTcgPage(pages, { ...b, cards: [['121', 'Test Set', '121', 'Card 121', [['Normal', 'English', 9]]], ...b.cards.slice(1)] }), 'tcg_changed');
});
test('the profile number comes from the link', () => {
  assert.equal(tcgProfile('https://www.tcgcollector.com/dashboard/intl?viewUser=42'), '42');
  assert.equal(tcgProfile('tcgcollector.com/cards/intl?viewUser=42&page=3'), '42');
  assert.equal(tcgProfile('42'), '42');
  for (const x of ['', 'https://www.tcgcollector.com/', 'https://eviltcgcollector.com/?viewUser=42', 'https://www.tcgcollector.com/?viewUser=x']) assert.equal(tcgProfile(x), null, x);
  assert.match(tcgPageUrl('42', 7), /viewUser=42&displayAs=images&page=7$/);
});

/* ---------- Through the real import ---------- */
const dir = mkdtempSync(join(tmpdir(), 'rf-tcg-pages-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
process.env.RARITYFOLIO_DATA = dir;
const { db, run, one, all } = await import('../server/db.mjs');
const { upsertSet, importRows } = await import('../server/importer.mjs');
const { addImportText } = await import('../server/v2/imports.mjs');
const { v2 } = await import('../server/v2/index.mjs');
const { installJournal, asChange, undoChange } = await import('../server/journal.mjs');
let u;
before(() => {
  const source = 'https://example.test/fixture';
  for (const [id, name] of [['base1', 'Base Set'], ['me01', 'Mega Evolution'], ['sm1', 'Sun & Moon'], ['me02.5', 'Ascended Heroes']]) upsertSet({ id, code: id.toUpperCase(), name, series: 'Test', source });
  const rows = [];
  const card = (id, set_id, number, name, printings) => {
    rows.push({ kind: 'card', id, set_id, number, name, source });
    for (const [variant, edition = ''] of printings) rows.push({ kind: 'printing', id: `${id}:${variant}:${edition}`, card_id: id, variant, edition, lang: 'en', source });
  };
  const balls = ['friendball', 'duskball', 'loveball', 'quickball'].map((b) => ['Reverse', b]);
  card('me01-109', 'me01', '109', 'Yungoos', [['Normal'], ['Reverse']]);
  card('sm1-109', 'sm1', '109', 'Yungoos', [['Normal'], ['Reverse']]);
  card('base1-58', 'base1', '58', 'Pikachu', [['Normal']]);
  card('me02.5-008', 'me02.5', '008', 'Chikorita', [['Normal'], ['Reverse'], ...balls]);
  card('me02.5-009', 'me02.5', '009', 'Bayleef', [['Normal'], ['Reverse']]);
  card('me02.5-010', 'me02.5', '010', 'Meganium', [['Reverse']]);
  importRows('fixture', rows);
  installJournal();
  u = Number(run("INSERT INTO users(handle,password) VALUES('page','x')").lastInsertRowid);
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});
const call = (path, b) => v2({ method: 'POST' }, {}, path, {}, b, { id: u, password: 'x' });
const owned = () => one('SELECT coalesce(sum(qty),0) n FROM holdings WHERE user_id=?', u).n;
const saved = () =>
  tcgCsv([
    readTcgPage(
      page([
        [1, 'Mega Evolution', '109/132', 'Yungoos', [[1, 1, 2]]],
        [2, 'Sun & Moon', '109/149', 'Yungoos', [[2, 1, 1]]],
        [3, 'Base Set', '058/102', 'Pikachu', [[1, 1, 1]]],
        [4, 'Ascended Heroes', '008/217', 'Chikorita', [[2, 1, 1], [3, 1, 1], [4, 1, 1], [5, 1, 1], [6, 1, 1]]],
        [5, 'Ascended Heroes', '009/217', 'Bayleef', [[3, 1, 1]]],
        [6, 'Ascended Heroes', '010/217', 'Meganium', [[3, 1, 1]]],
        [7, 'Ascended Heroes', '009/217', 'Bayleef', [[1, 7, 1]]],
      ]),
    ),
  ]);

test('saved pages match their exact printings, repeat without duplicates and undo in one step', async () => {
  const view = addImportText(u, { text: saved() });
  assert.equal(view.format, 'tcgcollector');
  const rows = all('SELECT status,printing_id p FROM user_import_rows WHERE import_id=? ORDER BY n', view.id);
  assert.deepEqual(
    rows.map((r) => (r.status === 'matched' ? r.p : r.status)),
    ['me01-109:Normal:', 'sm1-109:Reverse:', 'base1-58:Normal:', 'me02.5-008:Reverse:', 'me02.5-008:Reverse:friendball', 'me02.5-008:Reverse:duskball', 'me02.5-008:Reverse:loveball', 'me02.5-008:Reverse:quickball', 'ambiguous', 'ambiguous', 'unmatched'],
  );
  await asChange(u, 'v2/import-commit', () => call('import-commit', { id: view.id }));
  assert.equal(owned(), 9);
  const again = addImportText(u, { text: saved() });
  assert.equal(one("SELECT count(*) n FROM user_import_rows WHERE import_id=? AND status='matched'", again.id).n, 0);
  undoChange(u, { id: one('SELECT max(id) id FROM journal_actions WHERE user_id=?', u).id });
  assert.equal(owned(), 0);
});
