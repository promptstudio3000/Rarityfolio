// Exports of other collection apps (real headers, invented rows in tests/fixtures/import).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'poke-import-sources-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
process.env.RARITYFOLIO_DATA = dir;
const gz = (name, data) => writeFileSync(join(dir, name), gzipSync(JSON.stringify(data)));
// One TCGplayer product for Normal and Reverse (as for 10k+ real products), one of its own for Poké Ball.
gz('market-ids.json.gz', { pl2: [['pl2-100', 'Normal', 87365], ['pl2-100', 'Reverse', 87365]], sv: [['sv03.5-001', 'Poké Ball', 500001]] });
gz('card-traits.json.gz', { cards: { 'sv04.5-1': { cm: [273699], names: { fr: 'Pomdepik', de: 'Tannza' } } } });
gz('jp-catalog.json.gz', {
  version: 'test',
  series: [],
  sets: [{ id: 'SV2a', name: 'ポケモンカード151', series: 'SV', released: '2023-06-16', total: 165 }],
  cards: [
    ['SV2a-151', 'SV2a', '151', 'ミュウex', null, 'SAR', [151], null, ['holo'], null],
    ['SV2a-001', 'SV2a', '001', 'フシギダネ', null, 'C', [1], null, ['normal', 'reverse'], null],
  ],
});

const { db, run, one, all } = await import('../server/db.mjs');
const { upsertSet, importRows } = await import('../server/importer.mjs');
const { addImportText, importView, mapColumns } = await import('../server/v2/imports.mjs');
const { parseVariant } = await import('../server/v2/import-vocab.mjs');
const { v2 } = await import('../server/v2/index.mjs');
const { installJournal, asChange, undoChange } = await import('../server/journal.mjs');
const { loadJpCatalogue } = await import('../server/jp-catalogue.mjs');
const { readData } = await import('../server/importer.mjs');

const src = 'https://example.test/fixture';
const fixture = (name) => readFileSync(new URL(`./fixtures/import/${name}/export.csv`, import.meta.url), 'utf8');
let u;
before(() => {
  // Japanese cards are printings of the main catalogue (server/jp-catalogue.mjs).
  loadJpCatalogue(readData(join(dir, 'jp-catalog.json.gz')));
  for (const [id, code, name] of [
    ['base1', 'BS', 'Base'],
    ['base2', 'JU', 'Jungle'],
    ['pl2', 'RR', 'Rising Rivals'],
    ['sv03.5', 'MEW', '151'],
    ['sv04.5', 'PAF', 'Paldean Fates'],
  ])
    upsertSet({ id, code, name, series: 'Test', source: src });
  const rows = [];
  const card = (id, set_id, number, name, printings) => {
    rows.push({ kind: 'card', id, set_id, number, name, source: src });
    for (const [variant, edition = ''] of printings)
      rows.push({ kind: 'printing', id: `${id}:${variant}:${edition}`, card_id: id, variant, edition, lang: 'en', source: src });
  };
  // Printings as in data/catalog.json.gz.
  card('base1-4', 'base1', '4', 'Charizard', [['Holo', 'unlimited'], ['1st Edition', 'holo · shadowless'], ['Holo', 'shadowless'], ['Holo', '1999-2000-copyright']]);
  card('base2-10', 'base2', '10', 'Scyther', [['Holo'], ['Holo', 'missing-expansion-symbol'], ['1st Edition', 'holo']]);
  card('pl2-100', 'pl2', '100', 'Pikachu', [['Normal'], ['Reverse']]);
  card('sv03.5-001', 'sv03.5', '001', 'Bulbasaur', [['Normal'], ['Reverse'], ['Poké Ball']]);
  card('sv03.5-002', 'sv03.5', '002', 'Ivysaur', [['Normal'], ['Reverse'], ['Stamped', 'normal · pokemon-center']]);
  card('sv04.5-1', 'sv04.5', '001', 'Pineco', [['Normal'], ['Reverse']]);
  importRows('fixture', rows);
  installJournal();
  u = Number(run("INSERT INTO users(handle,password) VALUES('misty','x')").lastInsertRowid);
  run('INSERT INTO ai_consent(user_id) VALUES(?)', u);
  run("INSERT INTO albums(user_id,name) VALUES(?,'Binder 01')", u);
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});
const call = (path, b = {}) => v2({ method: 'POST' }, {}, path, {}, b, { id: u, password: 'x' });
const rowsOf = (id) => all('SELECT n,status,reason,printing_id,qty,raw FROM user_import_rows WHERE import_id=? ORDER BY n', id).map((r) => ({ ...r, raw: JSON.parse(r.raw) }));
const holding = (p) => one('SELECT coalesce(sum(qty),0) n FROM holdings WHERE user_id=? AND printing_id=?', u, p).n;

test('printing words of other apps', () => {
  const v = (s) => {
    const w = parseVariant(s);
    return [w.variant, w.finish, w.shadowless, w.unknown];
  };
  assert.deepEqual(v('1st Edition Holofoil'), ['1st Edition', 'holo', false, false]);
  assert.deepEqual(v('Unlimited Holofoil'), ['Holo', 'holo', false, false]);
  assert.deepEqual(v('Shadowless Holofoil'), ['Holo', 'holo', true, false]);
  assert.deepEqual(v('Reverse Holofoil'), ['Reverse', 'holo', false, false]);
  assert.deepEqual(v('Poke Ball Reverse Holo'), ['Poké Ball', 'holo', false, false]);
  assert.deepEqual(v('Energy Reverse Holo'), ['Energy Ball', 'holo', false, false]);
  assert.deepEqual(v('Non-holo'), ['Normal', 'normal', false, false]);
  assert.deepEqual(v('Normal Holo'), ['Holo', 'holo', false, false]);
  assert.deepEqual(v('Prerelease (Staff)'), ['Prerelease Staff', null, false, false]);
  assert.equal(parseVariant('Love Ball Reverse Holo').unknown, true);
  assert.equal(parseVariant('Something odd').unknown, true);
});

test('formats are recognised from their real headers', () => {
  const format = (name) => mapColumns(fixture(name).replace(/^sep=.\r?\n/, '').split(/\r?\n/)[0].replace(/"/g, '').split(/[,;]/)).format;
  assert.equal(format('collectr'), 'collectr');
  assert.equal(format('tcgplayer'), 'tcgplayer');
  assert.equal(format('tcgcollector'), 'tcgcollector');
  assert.equal(format('pricecharting'), 'pricecharting');
  assert.equal(format('cardmarket'), 'cardmarket');
  assert.equal(format('dragonshield'), 'dragonshield');
  // Market and asking prices never become the purchase price.
  for (const name of ['tcgplayer', 'cardmarket']) assert.equal(mapColumns(fixture(name).split(/\r?\n/)[0].replace(/"/g, '').split(/[,;]/)).columns.price, undefined);
});

test('Collectr: 1st Edition, watchlist, Japanese cards, other games and sealed products', async () => {
  const view = addImportText(u, { text: fixture('collectr'), filename: 'collectr.csv' });
  assert.equal(view.format, 'collectr');
  const r = rowsOf(view.id);
  const at = (n) => r[n - 1];
  assert.deepEqual([at(1).status, at(1).printing_id], ['matched', 'base1-4:1st Edition:holo · shadowless']);
  assert.equal(at(1).raw.note, 'Grade: PSA 9');
  assert.equal(at(1).raw.price, 1055.48);
  assert.deepEqual([at(2).printing_id, at(2).reason], ['base1-4:Holo:unlimited', 'assumed_variant']);
  assert.equal(at(3).printing_id, 'base2-10:1st Edition:holo');
  assert.equal(at(4).printing_id, 'base2-10:Holo:');
  assert.equal(at(5).printing_id, 'sv03.5-001:Poké Ball:');
  assert.deepEqual([at(6).status, at(6).reason], ['skipped', 'watchlist']);
  assert.deepEqual([at(7).status, at(7).reason, at(7).raw.jp], ['matched', 'jp', { card: 'SV2a-151', variant: 'holo' }]);
  assert.deepEqual([at(8).status, at(8).reason], ['skipped', 'other_game']);
  assert.deepEqual([at(9).status, at(9).reason], ['skipped', 'sealed']);
  assert.equal(view.albums, 2);

  // One commit with binders per Collectr portfolio, recorded as one step of the change history.
  let report;
  asChange(u, 'v2/import-commit', () => {
    report = call('import-commit', { id: view.id, currency: 'USD', albums: 'source' });
  });
  report = await report;
  assert.deepEqual([report.copies, report.jp, report.albums], [6, 1, 2]);
  const albums = all('SELECT name FROM albums WHERE user_id=? ORDER BY id', u).map((a) => a.name);
  assert.deepEqual(albums, ['Binder 01', 'Main', 'Binder']);
  assert.equal(holding('base1-4:1st Edition:holo · shadowless'), 1);
  assert.equal(holding('base2-10:Holo:'), 2);
  assert.equal(holding('sv03.5-001:Normal:'), 0); // watchlist only
  assert.equal(holding('ja-SV2a-151:Holo:'), 1);
  const zard = one("SELECT * FROM copies WHERE user_id=? AND printing_id='base1-4:1st Edition:holo · shadowless'", u);
  assert.deepEqual([zard.price_amount, zard.price_currency, zard.condition], [1055.48, 'USD', 'NM']);

  // The same export again: nothing new, unless the collector asks for the earlier rows too.
  const again = addImportText(u, { text: fixture('collectr'), filename: 'collectr.csv' });
  assert.equal(again.counts.matched, undefined);
  assert.deepEqual([again.previous.rows, again.previous.copies], [6, 7]);
  const action = one('SELECT max(id) id FROM journal_actions WHERE user_id=?', u).id;
  await call('import-cancel', { id: again.id });

  // Reverting the import in Historie změn removes every copy, binder and Japanese card it added
  // and forgets the source rows, so the next import offers them again.
  undoChange(u, { id: action });
  assert.equal(holding('base1-4:1st Edition:holo · shadowless'), 0);
  assert.equal(holding('ja-SV2a-151:Holo:'), 0);
  assert.equal(one('SELECT count(*) n FROM import_source_items WHERE user_id=?', u).n, 0);
  assert.deepEqual(all('SELECT name FROM albums WHERE user_id=?', u).map((a) => a.name), ['Binder 01']);
  const third = addImportText(u, { text: fixture('collectr'), filename: 'collectr.csv' });
  assert.equal(third.counts.matched.rows, 6);
  assert.equal(third.previous.rows, 0);
  await call('import-cancel', { id: third.id });
});

test('TCGplayer: the Printing column decides within a shared Product ID; market prices are dropped', async () => {
  const view = addImportText(u, { text: fixture('tcgplayer'), filename: 'tcgplayer.csv' });
  assert.equal(view.format, 'tcgplayer');
  const r = rowsOf(view.id);
  assert.deepEqual(r.map((x) => x.printing_id), [
    'pl2-100:Normal:',
    'pl2-100:Reverse:',
    'base1-4:1st Edition:holo · shadowless',
    'base1-4:Holo:shadowless',
    'sv03.5-001:Poké Ball:',
  ]);
  assert.equal(r[1].raw.condition, 'NM');
  assert.ok(r.every((x) => x.raw.price == null));
  const report = await call('import-commit', { id: view.id });
  assert.equal(report.copies, 6);
  assert.equal(one("SELECT count(*) n FROM copies WHERE user_id=? AND origin_note='Import tcgplayer' AND price_amount IS NOT NULL", u).n, 0);
});

test('TCG Collector: variant and language columns, repeated rows add up, Japanese region', async () => {
  const view = addImportText(u, { text: fixture('tcgcollector') });
  assert.equal(view.format, 'tcgcollector');
  const r = rowsOf(view.id);
  assert.deepEqual(r.slice(0, 3).map((x) => [x.printing_id, x.raw.lang, x.raw.condition]), [
    ['sv04.5-1:Reverse:', 'en', 'NM'],
    ['sv04.5-1:Reverse:', 'en', 'NM'],
    ['sv04.5-1:Normal:', 'de', 'EX'],
  ]);
  // No Master Ball printing of this card in the catalogue: a choice, never a guess.
  assert.deepEqual([r[3].status, r[3].reason], ['ambiguous', 'variant']);
  assert.deepEqual(r[4].raw.jp, { card: 'SV2a-001', variant: 'reverse' });
  await call('import-commit', { id: view.id });
  assert.equal(holding('sv04.5-1:Reverse:'), 2);
  assert.equal(one("SELECT lang FROM copies WHERE user_id=? AND printing_id='sv04.5-1:Normal:'", u).lang, 'de');
});

test('PriceCharting: name, variant and number from product-name; cost in cents; certificate', async () => {
  const view = addImportText(u, { text: fixture('pricecharting') });
  assert.equal(view.format, 'pricecharting');
  const r = rowsOf(view.id);
  assert.deepEqual([r[0].printing_id, r[0].raw.price, r[0].raw.date, r[0].raw.album], ['sv04.5-1:Reverse:', 0.1, '2026-01-15', 'Binder A']);
  assert.deepEqual([r[1].printing_id, r[1].raw.price, r[1].raw.company, r[1].raw.cert, r[1].raw.grade], ['base1-4:1st Edition:holo · shadowless', 5000, 'PSA', '87654321', '9']);
  assert.deepEqual([r[2].status, r[2].reason], ['skipped', 'other_game']);
  assert.deepEqual([r[3].status, r[3].reason, r[3].raw.lang], ['unmatched', 'jp_set', 'ja']);
  const report = await call('import-commit', { id: view.id, albums: 'source' });
  assert.equal(report.graded, 1);
  const grade = one("SELECT * FROM grades WHERE user_id=? AND certificate='87654321'", u);
  assert.deepEqual([grade.company, grade.grade, grade.printing_id], ['PSA', '9', 'base1-4:1st Edition:holo · shadowless']);
  assert.equal(one('SELECT count(*) n FROM copies WHERE grade_id=?', grade.id).n, 1);
  assert.ok(one("SELECT id FROM albums WHERE user_id=? AND name='Slabs'", u));
});

test('Cardmarket stock: numeric languages, product IDs, asking price is not a purchase price', () => {
  const view = addImportText(u, { text: fixture('cardmarket') });
  assert.equal(view.format, 'cardmarket');
  const r = rowsOf(view.id);
  assert.deepEqual(r.map((x) => [x.status, x.printing_id, x.raw.lang, x.raw.price]), [
    ['matched', 'sv04.5-1:Normal:', 'en', null],
    ['matched', 'sv04.5-1:Reverse:', 'de', null],
  ]);
});

test('Dragon Shield: the sep= line and CamelCase conditions', () => {
  const view = addImportText(u, { text: fixture('dragonshield') });
  assert.equal(view.format, 'dragonshield');
  const r = rowsOf(view.id);
  assert.deepEqual(r.map((x) => [x.printing_id, x.qty, x.raw.condition, x.raw.lang]), [
    ['sv04.5-1:Reverse:', 1, 'NM', 'en'],
    ['sv04.5-1:Normal:', 2, 'LP', 'de'],
  ]);
});

test('names decorated by TCGplayer: stamps from tags, plain names, the number from the name', () => {
  const csv = [
    'Quantity,Name,Simple Name,Set,Card Number,Set Code,Printing,Condition,Language,Rarity,Product ID,SKU,Price,Price Each',
    '1,Ivysaur - 002 (Pokemon Center Exclusive),Ivysaur,SV: Scarlet & Violet 151,002/165,MEW,Normal,Near Mint,English,Common,,,1,1',
    '1,Pineco - 001/091,Pineco,Paldean Fates,,PAF,Reverse Holofoil,Near Mint,English,Common,,,1,1',
  ].join('\n');
  const view = addImportText(u, { text: csv });
  const r = rowsOf(view.id);
  assert.deepEqual([r[0].status, r[0].reason, r[0].printing_id, r[0].raw.name], ['matched', 'tags', 'sv03.5-002:Stamped:normal · pokemon-center', 'Ivysaur']);
  assert.deepEqual([r[1].printing_id, r[1].raw.number], ['sv04.5-1:Reverse:', '001/091']);
  return call('import-cancel', { id: view.id });
});

test('one hand-made choice settles similar rows; the rest can be guessed', async () => {
  const csv = [
    'Portfolio Name,Set,Product Name,Card Number,Variance,Quantity',
    'Main,My Odd Set Name,Pineco,099/091,Normal,1',
    'Main,My Odd Set Name,Pineco,099/091,Reverse Holofoil,1',
    'Main,SV: Scarlet & Violet 151,Bulbasaur,001/165,Signed,1',
    'Main,SV: Scarlet & Violet 151,Ivysaur,002/165,Signed,1',
    'Main,SV: Scarlet & Violet 151,Ivysaur,002/165,Misprint,1',
  ].join('\n');
  const view = addImportText(u, { text: csv });
  let r = rowsOf(view.id);
  // An unknown set: the same name elsewhere in the catalogue is offered.
  assert.deepEqual([r[0].status, r[0].reason], ['unmatched', 'set']);
  assert.ok(JSON.parse(one('SELECT candidates FROM user_import_rows WHERE import_id=? AND n=1', view.id).candidates).includes('sv04.5-1:Normal:'));
  const first = await call('import-resolve', { id: view.id, n: 1, printing: 'sv04.5-1:Normal:' });
  assert.equal(first.similar, 1); // row 2: the same set text, now matched within that set
  const second = await call('import-resolve', { id: view.id, n: 3, printing: 'sv03.5-001:Normal:' });
  assert.equal(second.similar, 1); // row 4: the same unknown variant word → the same kind of printing
  r = rowsOf(view.id);
  assert.deepEqual(r.slice(0, 4).map((x) => [x.status, x.printing_id]), [
    ['matched', 'sv04.5-1:Normal:'],
    ['matched', 'sv04.5-1:Reverse:'],
    ['matched', 'sv03.5-001:Normal:'],
    ['matched', 'sv03.5-002:Normal:'],
  ]);
  assert.equal(importView(u, view.id).guessable, 1);
  const auto = await call('import-auto', { id: view.id });
  assert.deepEqual(auto, { resolved: 1, left: 0 });
  r = rowsOf(view.id);
  assert.deepEqual([r[4].status, r[4].reason, r[4].printing_id], ['matched', 'auto_guess', 'sv03.5-002:Normal:']);
  await call('import-cancel', { id: view.id });
});

test('a bigger quantity in a later export adds only the difference', async () => {
  const csv = (n) => `Portfolio Name,Set,Product Name,Card Number,Variance,Quantity\nMain,Paldean Fates,Pineco,001/091,Normal,${n}`;
  const first = addImportText(u, { text: csv(2) });
  await call('import-commit', { id: first.id });
  const before = holding('sv04.5-1:Normal:');
  const later = addImportText(u, { text: csv(5) });
  const [row] = rowsOf(later.id);
  assert.deepEqual([row.status, row.qty, row.raw.prev, row.raw.total], ['matched', 3, 2, 5]);
  await call('import-commit', { id: later.id });
  assert.equal(holding('sv04.5-1:Normal:'), before + 3);
  assert.equal(importView(u, later.id).state, 'committed');
});

test('a shared Google spreadsheet: only Google hosts with public addresses, CSV only', async () => {
  const { sheetCsvUrl, privateAddress, importFromUrl } = await import('../server/v2/imports.mjs');
  const id = '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789';
  assert.equal(sheetCsvUrl(`https://docs.google.com/spreadsheets/d/${id}/edit#gid=42`), `https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=42`);
  assert.equal(sheetCsvUrl(`https://docs.google.com/spreadsheets/d/e/2PACX-${id}/pubhtml`), `https://docs.google.com/spreadsheets/d/e/2PACX-${id}/pub?output=csv`);
  for (const bad of ['http://docs.google.com/spreadsheets/d/' + id, 'https://evil.example/spreadsheets/d/' + id, 'https://docs.google.com.evil.example/x', 'https://user:pw@docs.google.com/spreadsheets/d/' + id, 'not a url'])
    assert.throws(() => sheetCsvUrl(bad), /sheet_url/);
  for (const ip of ['127.0.0.1', '10.1.2.3', '169.254.169.254', '172.20.0.1', '192.168.1.1', '100.64.0.1', '0.0.0.0', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1'])
    assert.equal(privateAddress(ip), true, ip);
  assert.equal(privateAddress('142.250.74.46'), false);
  const url = `https://docs.google.com/spreadsheets/d/${id}/edit`;
  const reply = (status, body, headers = {}) => new Response(body, { status, headers });
  const publicDns = async () => ['142.250.74.46'];
  // Google answers with a redirect to googleusercontent.com, then the CSV.
  const hops = [];
  const fetchImpl = async (href) => {
    hops.push(new URL(href).hostname);
    return hops.length === 1
      ? reply(307, null, { location: 'https://doc-0s-ab.googleusercontent.com/export/abc' })
      : reply(200, 'Name,Set,Number,Quantity\nPineco,Paldean Fates,001/091,2', { 'content-type': 'text/csv' });
  };
  const view = await importFromUrl(u, { url }, { fetchImpl, resolve: publicDns });
  assert.deepEqual(hops, ['docs.google.com', 'doc-0s-ab.googleusercontent.com']);
  assert.equal(view.counts.matched.rows, 1);
  await call('import-cancel', { id: view.id });
  // A redirect away from Google, a host resolving to a private address, a sign-in page.
  await assert.rejects(importFromUrl(u, { url }, { fetchImpl: async () => reply(302, null, { location: 'https://169.254.169.254/latest' }), resolve: publicDns }), /host_not_allowed/);
  await assert.rejects(importFromUrl(u, { url }, { fetchImpl, resolve: async () => ['10.0.0.5'] }), /host_not_allowed/);
  await assert.rejects(importFromUrl(u, { url }, { fetchImpl: async () => reply(200, '<html>Sign in</html>', { 'content-type': 'text/html' }), resolve: publicDns }), /sheet_not_public/);
});

test('screenshots: the model lists owned cards, every row waits for a confirmation', async () => {
  const { rowsFromReply, importScreenshot } = await import('../server/v2/import-ai.mjs');
  const reply = '```json\n{"set_title":"Paldean Fates","cards":[{"name":"Pineco","number":"001/091","set":"","variant":"Reverse Holo","qty":2,"owned":true,"confidence":0.9},{"name":"Pineco","number":"001/091","variant":"","qty":null,"owned":true},{"name":"Missing One","number":"002/091","owned":false}]}\n```';
  const rows = rowsFromReply(reply);
  assert.deepEqual(rows.map((r) => [r.name, r.set, r.variant, r.qty]), [
    ['Pineco', 'Paldean Fates', 'Reverse Holo', 2],
    ['Pineco', 'Paldean Fates', '', null],
  ]);
  const png = 'data:image/png;base64,' + Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(2000)]).toString('base64');
  process.env.OLLAMA_API_KEY = 'test-key';
  let sent = null;
  const fetchImpl = async (url, init) => {
    sent = JSON.parse(init.body);
    return new Response(JSON.stringify({ message: { content: reply } }), { status: 200 });
  };
  const first = await importScreenshot(u, { image: png }, { fetchImpl });
  assert.equal(sent.messages[0].images.length, 1);
  assert.equal(first.added, 2);
  // The same screen again (overlapping scroll): a card without a quantity counts once.
  const again = await importScreenshot(u, { id: first.id, image: png }, { fetchImpl });
  assert.equal(again.added, 1);
  const r = rowsOf(first.id);
  assert.ok(r.every((x) => x.status === 'ambiguous' && x.reason === 'vision'));
  assert.deepEqual(JSON.parse(one('SELECT candidates FROM user_import_rows WHERE import_id=? AND n=1', first.id).candidates), ['sv04.5-1:Reverse:']);
  // "Fill in guesses" confirms what was read.
  await call('import-auto', { id: first.id });
  assert.deepEqual(rowsOf(first.id).map((x) => [x.status, x.printing_id]).slice(0, 2), [
    ['matched', 'sv04.5-1:Reverse:'],
    ['matched', 'sv04.5-1:Normal:'],
  ]);
  delete process.env.OLLAMA_API_KEY;
  await call('import-cancel', { id: first.id });
});

test('names in other languages (Pokécardex in French, Cardmarket in German) find the card', () => {
  const csv = 'Name,Set,Number,Quantity\nPomdepik,Paldean Fates,001/091,1\nTannza,Paldean Fates,001/091,2';
  const view = addImportText(u, { text: csv });
  assert.deepEqual(rowsOf(view.id).map((x) => [x.status, x.printing_id]), [
    ['matched', 'sv04.5-1:Normal:'],
    ['matched', 'sv04.5-1:Normal:'],
  ]);
  return call('import-cancel', { id: view.id });
});
