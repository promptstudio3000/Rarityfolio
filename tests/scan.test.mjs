// Scanner: number and set-size reading, exact catalogue matching, World Championships twins,
// printing from the AI reading and the Ollama flow with a mocked API.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'poke-scan-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
process.env.RARITYFOLIO_DATA = dir;
writeFileSync(join(dir, 'set-totals.json'), JSON.stringify({ totals: { 'sc-a': 102, 'sc-b': 130, 'sc-pal': 193, 'sc-mew': 165, 'sc-tg': 30 } }));
const { importRows, upsertSet } = await import('../server/importer.mjs');
const { readNumbers, readCodes, identify, nameScore } = await import('../server/scan.mjs');
const { extractJson, printingFromRead, aiScan } = await import('../server/scan-ai.mjs');

const src = 'https://example.test/scan';
const set = (id, code, name, released) => upsertSet({ id, code, name, series: 'Test', released, source: src + '/' + id });
set('sc-a', 'SA', 'Alpha Base', '1999-01-09');
set('sc-b', 'SB', 'Alpha Base 2', '2000-02-24');
set('sc-pal', 'PAL', 'Paldea Test', '2023-06-09');
set('sc-mew', 'MEW', 'Test 151', '2023-09-22');
set('sc-tg', 'LOR:TG', 'Lost Test Gallery', '2022-09-09');
set('sc-wcd', 'WCD23', '2023 World Championships Deck: Test', '2023-11-01');
const card = (id, set_id, number, name) => ({ kind: 'card', id, set_id, number, name, source: src + '/' + id });
const print = (card_id, variant, edition = '') => ({ kind: 'printing', id: card_id + ':' + variant + ':' + edition, card_id, variant, edition, source: src + '/p/' + card_id + variant + edition });
importRows('scan-test', [
  card('sc-a-4', 'sc-a', '4', 'Charizard'),
  card('sc-a-58', 'sc-a', '58', 'Pikachu'),
  card('sc-b-4', 'sc-b', '4', 'Charizard'),
  card('sc-pal-148', 'sc-pal', '148', 'Corviknight'),
  card('sc-wcd-148', 'sc-wcd', '148', 'Corviknight'),
  card('sc-mew-025', 'sc-mew', '025', 'Pikachu'),
  card('sc-tg-TG01', 'sc-tg', 'TG01', 'Parasect'),
  print('sc-a-4', 'Holo', 'unlimited'),
  print('sc-a-4', '1st Edition', 'holo · shadowless'),
  print('sc-a-58', 'Normal', 'unlimited'),
  print('sc-b-4', 'Holo'),
  print('sc-pal-148', 'Normal'),
  print('sc-pal-148', 'Reverse'),
  print('sc-pal-148', 'Stamped', 'prerelease'),
  print('sc-wcd-148', 'Normal'),
  print('sc-mew-025', 'Normal'),
  print('sc-mew-025', 'Reverse'),
  print('sc-mew-025', 'Poké Ball'),
  print('sc-tg-TG01', 'Holo'),
]);

test('numbers keep the printed set size and survive OCR noise', () => {
  assert.deepEqual(readNumbers('Charizard 4/102').map((n) => [n.key, n.total.n]), [['4', 102]]);
  assert.deepEqual(readNumbers('Charzard 4/1O2')[0].total, { prefix: '', n: 102 });
  assert.equal(readNumbers('l25/l97')[0].key, '125');
  assert.deepEqual(readNumbers('Parasect TG01/TG30')[0], { key: 'TG1', total: { prefix: 'TG', n: 30 }, raw: 'TG01/TG30' });
  assert.equal(readNumbers('Pikachu SWSH020')[0].key, 'SWSH20');
  assert.equal(readNumbers('SVP EN 045')[0].promo, 'SVP');
  assert.deepEqual(readCodes('G PAL EN 148/193 OBF'), ['PAL']);
  assert.ok(nameScore('Charizard', 'Ch4rizard HP 120') > 0.8);
});

test('the set size decides between reprints of the same name and number', () => {
  assert.equal(identify('Charizard HP 120 4/102').certain.id, 'sc-a-4');
  assert.equal(identify('Charizard 4/130').certain.id, 'sc-b-4');
  assert.equal(identify('Charzard 4/1O2').certain.id, 'sc-a-4');
  assert.equal(identify('Pikachu 025/165 MEW EN').certain.id, 'sc-mew-025');
  assert.equal(identify('Parasect TG01/TG30').certain.id, 'sc-tg-TG01');
  // Number without a size and no name: never certain.
  assert.equal(identify('4').certain, null);
});

test('a World Championships twin is never decided by reading alone', () => {
  const r = identify('Corviknight PAL EN 148/193');
  assert.equal(r.certain, null);
  assert.equal(r.twins, 1);
  assert.deepEqual(r.candidates.slice(0, 2).map((c) => c.id), ['sc-pal-148', 'sc-wcd-148']);
});

test('the printing comes only from visible evidence', () => {
  const pal = identify('Corviknight 148/193').candidates.find((c) => c.id === 'sc-pal-148');
  const read = (x) => ({ confidence: { finish: 0.9 }, stamps: [], edition_mark: 'none', ...x });
  assert.equal(printingFromRead(pal, read({ finish: 'reverse_holo', reverse_pattern: 'standard' })), 'sc-pal-148:Reverse:');
  assert.equal(printingFromRead(pal, read({ finish: 'non_holo' })), 'sc-pal-148:Normal:');
  assert.equal(printingFromRead(pal, read({ finish: 'non_holo', stamps: ['Prerelease'] })), 'sc-pal-148:Stamped:prerelease');
  // A misread label is not a stamp; a weak finish reading picks nothing.
  assert.equal(printingFromRead(pal, read({ finish: 'non_holo', stamps: ['SINGLE STRIKE'] })), 'sc-pal-148:Normal:');
  assert.equal(printingFromRead(pal, read({ finish: 'non_holo', confidence: { finish: 0.4 } })), null);
  const mew = identify('Pikachu 025/165').certain;
  assert.equal(printingFromRead(mew, read({ finish: 'reverse_holo', reverse_pattern: 'poke_ball' })), 'sc-mew-025:Poké Ball:');
  const base = identify('Charizard 4/102').certain;
  assert.equal(printingFromRead(base, read({ finish: 'holo', edition_mark: '1st_edition' })), 'sc-a-4:1st Edition:holo · shadowless');
});

test('model replies are parsed from fenced or chatty text', () => {
  assert.deepEqual(extractJson('Sure!\n```json\n{"a": "x}"}\n```'), { a: 'x}' });
  assert.deepEqual(extractJson('{"b":1} trailing'), { b: 1 });
  assert.equal(extractJson('no json'), null);
});

const photo = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2000)]).toString('base64');
const replies = (...contents) => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push(JSON.parse(init.body));
    const content = contents[Math.min(calls.length - 1, contents.length - 1)];
    return new Response(JSON.stringify({ message: { content } }), { status: 200 });
  };
  return { calls, fetchImpl };
};

test('the AI reading decides when the catalogue confirms it', async () => {
  process.env.OLLAMA_API_KEY = 'test-key';
  const { calls, fetchImpl } = replies(
    'noise first',
    '```json\n' + JSON.stringify({ is_pokemon_card: true, card_side: 'front', name: 'Charizard', collector_number: '4', printed_total: '130', finish: 'holo', stamps: [], confidence: { name: 0.95, collector_number: 0.95, printed_total: 0.95, finish: 0.9 } }) + '\n```',
  );
  const r = await aiScan(1, { image: photo, text: '' }, { fetchImpl });
  assert.equal(r.status, 'certain');
  assert.equal(r.card, 'sc-b-4');
  assert.equal(r.printing, 'sc-b-4:Holo:');
  assert.equal(calls.length, 2, 'one retry after a reply without JSON');
  assert.equal(calls[1].messages[1].images[0], photo);
  assert.equal(calls[1].model, 'kimi-k3');
});

test('twins, unnumbered cards and the card back go to the user', async () => {
  const twin = replies(JSON.stringify({ is_pokemon_card: true, card_side: 'front', name: 'Corviknight', collector_number: '148', printed_total: '193', set_code: 'PAL', finish: 'non_holo', confidence: { collector_number: 0.95, printed_total: 0.95, set_code: 0.9, finish: 0.9 } }));
  const a = await aiScan(2, { image: photo }, { fetchImpl: twin.fetchImpl });
  assert.equal(a.status, 'choose');
  assert.equal(a.reason, 'worlds_twin');
  assert.equal(a.hint, 'sc-pal-148');
  assert.equal(twin.calls.length, 1, 'no image comparison for twins');
  const energy = replies(JSON.stringify({ is_pokemon_card: true, card_side: 'front', name: 'Pikachu', collector_number: null, finish: 'non_holo', confidence: {} }));
  assert.notEqual((await aiScan(3, { image: photo }, { fetchImpl: energy.fetchImpl })).status, 'certain');
  const back = replies(JSON.stringify({ is_pokemon_card: true, card_side: 'back' }));
  assert.equal((await aiScan(4, { image: photo }, { fetchImpl: back.fetchImpl })).reason, 'card_back');
  await assert.rejects(aiScan(5, { image: 'bm90IGFuIGltYWdl' }, { fetchImpl: back.fetchImpl }), /invalid_image/);
});

test('model fields are tidied and a one-digit misread still offers the card', async () => {
  const { tidyRead } = await import('../server/scan-ai.mjs');
  assert.deepEqual(
    (({ collector_number, printed_total, set_code }) => ({ collector_number, printed_total, set_code }))(tidyRead({ collector_number: '5/82', printed_total: null, set_code: 'G' })),
    { collector_number: '5', printed_total: '82', set_code: null },
  );
  assert.equal(tidyRead({ collector_number: 'TG06/TG30', set_code: 'PAL' }).printed_total, 'TG30');
  const r = identify('Corviknight 149/193', { name: 'Corviknight', number: '149', total: '193' });
  assert.equal(r.certain, null);
  assert.ok(r.candidates.some((c) => c.id === 'sc-pal-148'));
});

test('OCR noise with a number fragment never makes a card certain', () => {
  // A loose name (≈ 0.5) plus a fitting number used to be accepted when no other name was close.
  const noise = 'f fiosCORONOw VMAXrole WhenyourPekemon VMAX is Ganeurx4 Outyour opponenttakes3Prizecands 62021Pokemon/Nintendo';
  assert.equal(identify(noise + ' 58/102').certain, null);
  assert.equal(identify('Pikachu 58/102').certain.id, 'sc-a-58');
});
