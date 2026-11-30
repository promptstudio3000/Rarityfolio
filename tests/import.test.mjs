import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'poke-import-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
process.env.RARITYFOLIO_DATA = dir; // no marketplace ID files: matching by set and number
const { db, run, one, all, changeQuantity } = await import('../server/db.mjs');
const { upsertSet, importRows } = await import('../server/importer.mjs');
const { parseCsv } = await import('../server/v2/csv.mjs');
const { mapColumns, numberKey, setKey, condition, language, money, day, addImportText, importView } = await import(
  '../server/v2/imports.mjs'
);
const { progress } = await import('../server/v2/goals.mjs');
const { v2 } = await import('../server/v2/index.mjs');

const src = 'https://example.test/fixture';
let u;
before(() => {
  upsertSet({ id: 'sv03.5', code: 'MEW', name: '151', series: 'Scarlet & Violet', source: src });
  upsertSet({ id: 'swsh5', code: 'BST', name: 'Battle Styles', series: 'Sword & Shield', source: src });
  const rows = [];
  const card = (id, set_id, number, name, variants) => {
    rows.push({ kind: 'card', id, set_id, number, name, source: src });
    for (const v of variants) rows.push({ kind: 'printing', id: `${id}:${v}:`, card_id: id, variant: v, source: src });
  };
  card('sv03.5-001', 'sv03.5', '001', 'Bulbasaur', ['Normal', 'Reverse', 'Poké Ball']);
  card('sv03.5-002', 'sv03.5', '002', 'Ivysaur', ['Normal', 'Reverse']);
  card('sv03.5-199', 'sv03.5', '199', 'Charizard ex', ['Holo']);
  card('swsh5-135', 'swsh5', '135', 'Sordward & Shielbert', ['Normal', 'Reverse']);
  importRows('fixture', rows);
  u = Number(run("INSERT INTO users(handle,password) VALUES('ash','x')").lastInsertRowid);
  run("INSERT INTO albums(user_id,name) VALUES(?,'Binder 01')", u);
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('CSV parsing handles BOM, delimiters, quotes and line breaks in cells', () => {
  const p = parseCsv('﻿Name;Set;Note\r\n"Pikachu";"151";"a ""quoted""; note\nsecond line"\r\nEevee;151;\r\n\r\n');
  assert.equal(p.delimiter, ';');
  assert.deepEqual(p.header, ['Name', 'Set', 'Note']);
  assert.deepEqual(p.rows[0], ['Pikachu', '151', 'a "quoted"; note\nsecond line']);
  assert.equal(p.rows.length, 2);
  assert.equal(parseCsv('a\tb\n1\t2').delimiter, '\t');
});

test('values from different apps are normalised', () => {
  assert.equal(numberKey('001/165'), '1');
  assert.equal(numberKey('TG01'), 'TG1');
  assert.equal(numberKey('SWSH001'), 'SWSH1');
  assert.equal(setKey('SV: Scarlet & Violet 151').replace(/^scarletandviolet/, ''), setKey('151'));
  assert.equal(setKey('SWSH05: Battle Styles'), setKey('Battle Styles'));
  assert.equal(condition('Near Mint'), 'NM');
  assert.equal(condition('Lightly Played'), 'LP');
  assert.equal(condition('EX'), 'EX');
  assert.equal(language('German'), 'de');
  assert.equal(language('Japanese'), 'ja');
  assert.equal(money('$1,234.50'), 1234.5);
  assert.equal(money('12,5 €'), 12.5);
  assert.equal(day('11/01/2026'), '2026-11-01');
  assert.equal(day('1. 11. 2026'), '2026-11-01');
  assert.equal(day('2026-02-30'), null);
  const collectr = mapColumns(['Portfolio Name', 'Category', 'Set', 'Product Name', 'Card Number', 'Rarity', 'Variance', 'Grade', 'Card Condition', 'Average Cost Paid', 'Quantity', 'Market Price']);
  assert.equal(collectr.format, 'collectr');
  assert.equal(collectr.columns.price, 9);
  assert.equal(collectr.columns.variant, 6);
  const cm = mapColumns(['idArticle', 'idProduct', 'English Name', 'Exp.', 'Exp. Name', 'Price', 'Language', 'Condition', 'Foil?', 'Amount']);
  assert.equal(cm.format, 'cardmarket');
  assert.equal(cm.columns.foil, 8);
  assert.equal(cm.columns.qty, 9);
});

test('import preview, manual fix and a single commit', () => {
  const csv = [
    'Portfolio Name,Set,Product Name,Card Number,Variance,Card Condition,Average Cost Paid,Quantity,Date Added,Notes',
    'Main,SV: Scarlet & Violet 151,Bulbasaur,001/165,Reverse Holofoil,Near Mint,1.50,2,11/01/2026,',
    'Main,SWSH05: Battle Styles,Sordward & Shielbert,135/163,Normal,,,1,,',
    'Main,SV: Scarlet & Violet 151,Charizard ex,199/165,Holofoil,Lightly Played,"1,200.00",1,,=cmd',
    'Main,SV: Scarlet & Violet 151,Ivysaur,002/165,,,,3,,',
    'Main,SV: Scarlet & Violet 151,Bulbasaur,001/165,Something odd,,,1,,',
    'Main,Unknown Set,Mewtwo,999/165,,,,1,,',
    'Main,SV: Scarlet & Violet 151,Ivysaur,002/165,Normal,,,0,,',
  ].join('\n');
  const view = addImportText(u, { text: csv, filename: 'collectr.csv' });
  assert.equal(view.format, 'collectr');
  assert.equal(view.counts.matched.rows, 4);
  assert.equal(view.counts.ambiguous.rows, 1);
  assert.equal(view.counts.unmatched.rows, 1);
  assert.equal(view.counts.skipped.rows, 1);
  const odd = view.rows.find((r) => r.status === 'ambiguous');
  assert.ok(odd.candidates.some((c) => c.variant === 'Poké Ball'));
  // Fix the ambiguous row by hand; skip the unknown one.
  const call = (method, path, b = {}, q = {}) => v2({ method }, {}, path, q, b, { id: u, password: 'x' });
  return (async () => {
    await call('POST', 'import-resolve', { id: view.id, n: odd.n, printing: 'sv03.5-001:Poké Ball:' });
    const unknown = view.rows.find((r) => r.status === 'unmatched');
    await call('POST', 'import-resolve', { id: view.id, n: unknown.n, printing: null });
    const report = await call('POST', 'import-commit', { id: view.id, currency: 'USD' });
    assert.equal(report.copies, 2 + 1 + 1 + 3 + 1);
    const q = (p) => one('SELECT qty FROM holdings WHERE user_id=? AND printing_id=? AND album_id=?', u, p, report.album)?.qty;
    assert.equal(q('sv03.5-001:Reverse:'), 2);
    assert.equal(q('swsh5-135:Normal:'), 1);
    assert.equal(q('sv03.5-002:Normal:'), 3); // no variant given → the base printing
    assert.equal(q('sv03.5-001:Poké Ball:'), 1);
    const reverse = all("SELECT * FROM copies WHERE user_id=? AND printing_id='sv03.5-001:Reverse:' AND removed IS NULL", u);
    assert.equal(reverse.length, 2);
    assert.equal(reverse[0].condition, 'NM');
    assert.equal(reverse[0].price_amount, 1.5);
    assert.equal(reverse[0].price_currency, 'USD');
    assert.equal(reverse[0].acquired, '2026-11-01');
    const zard = one("SELECT * FROM copies WHERE printing_id='sv03.5-199:Holo:'");
    assert.equal(zard.price_amount, 1200);
    assert.equal(zard.condition, 'LP');
    assert.equal(one('SELECT name FROM albums WHERE id=?', report.album).name.startsWith('Import collectr'), true);
    await assert.rejects(call('POST', 'import-commit', { id: view.id }), /import_closed/);
    assert.equal(importView(u, view.id).state, 'committed');
  })();
});

test('Cardmarket stock: foil flag means reverse, European languages keep the copy language', () => {
  const csv = [
    'idArticle;idProduct;English Name;Exp.;Exp. Name;Price;Language;Condition;Foil?;Amount',
    '1;999;Ivysaur;MEW;151;0,25;German;EX;X;1',
    '2;999;Ivysaur;MEW;151;0,10;Japanese;NM;;1',
  ].join('\r\n');
  const view = addImportText(u, { text: csv });
  assert.equal(view.format, 'cardmarket');
  // Cardmarket has no collector number column: an unknown product ID falls back to a name that is
  // unique in the set (the foil copy is the reverse); the Japanese copy is outside the English catalogue.
  const statuses = view.rows.map((r) => r.status + ':' + r.reason).sort();
  assert.deepEqual(statuses, ['unmatched:language']);
  const [row] = importView(u, view.id, { status: 'matched' }).rows;
  assert.deepEqual([row.reason, row.printing_id, row.raw.lang], ['name_in_set', 'sv03.5-002:Reverse:', 'de']);
});

test('goal progress counts base set, master set and custom variants', () => {
  const goal = (mode, variants = []) => ({ id: 1, name: 'g', set_id: 'sv03.5', mode, variants: JSON.stringify(variants), album_id: null });
  // After the import: Bulbasaur (Reverse, Poké Ball), Ivysaur (Normal), Charizard ex (Holo).
  const cards = progress(u, goal('cards'), 10);
  assert.equal(cards.total, 3);
  assert.equal(cards.owned, 3);
  const base = progress(u, goal('base'));
  assert.equal(base.total, 2); // 151 has 165 printed cards; 199/165 is a secret rare
  const master = progress(u, goal('master'), 10);
  assert.equal(master.total, 6);
  assert.equal(master.owned, 4);
  assert.deepEqual(master.missing.map((m) => m.printing_id).sort(), ['sv03.5-001:Normal:', 'sv03.5-002:Reverse:']);
  const custom = progress(u, goal('custom', ['Reverse']));
  assert.equal(custom.total, 2);
  assert.equal(custom.owned, 1);
  changeQuantity(u, 'sv03.5-002:Reverse:', one('SELECT id FROM albums WHERE user_id=? ORDER BY id', u).id, 1);
  assert.equal(progress(u, goal('custom', ['Reverse'])).owned, 2);
});

test('two previews of the same file confirmed one after the other add the copies once (D03)', async () => {
  const u2 = Number(run("INSERT INTO users(handle,password) VALUES('d03','x')").lastInsertRowid);
  const call = (path, b) => v2({ method: 'POST' }, {}, path, {}, b, { id: u2, password: 'x' });
  const csv = ['Portfolio Name,Set,Product Name,Card Number,Variance,Quantity', 'Main,SV: Scarlet & Violet 151,Ivysaur,002/165,Normal,3'].join('\n');
  const total = () => one("SELECT coalesce(sum(qty),0) n FROM holdings WHERE user_id=? AND printing_id='sv03.5-002:Normal:'", u2).n;
  // Two devices open a preview before either confirms.
  const a = addImportText(u2, { text: csv, filename: 'a.csv' });
  const b = addImportText(u2, { text: csv, filename: 'b.csv' });
  const ra = await call('import-commit', { id: a.id });
  assert.equal(ra.copies, 3);
  const rb = await call('import-commit', { id: b.id });
  assert.equal(rb.copies, 0);
  assert.equal(rb.already, 3);
  assert.equal(total(), 3);
  // The source grows to 5: a preview made before the growth was confirmed adds only the difference.
  const grown = csv.replace(/,3$/, ',5');
  const c = addImportText(u2, { text: grown });
  const d = addImportText(u2, { text: grown });
  assert.equal((await call('import-commit', { id: c.id })).copies, 2);
  assert.equal((await call('import-commit', { id: d.id })).copies, 0);
  assert.equal(total(), 5);
  // "Include previous" still adds the whole source again on purpose.
  const e = addImportText(u2, { text: grown });
  const re = await call('import-commit', { id: e.id, include_previous: true });
  assert.equal(re.copies, 5);
  assert.equal(total(), 10);
});
