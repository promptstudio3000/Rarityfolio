// The scanner's Magic reader (server/mtg-scan.mjs): set code + number + name, language, old cards by name.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
const dir = mkdtempSync(join(tmpdir(), 'rf-mtg-scan-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
process.env.RARITYFOLIO_DATA = dir;
process.env.RARITYFOLIO_GAMES = 'mtg';
const SID = (n) => '0000000' + n + '-0000-4000-8000-000000000000';
writeFileSync(
  join(dir, 'mtg-catalog.json.gz'),
  gzipSync(
    JSON.stringify({
      version: 'mtg-scan-test-1',
      langs: ['en', 'ja', 'fr', 'de'],
      sets: [
        ['lea', 'Limited Edition Alpha', 'core', '1993-08-05', null],
        ['2x2', 'Double Masters 2022', 'masters', '2022-07-08', null],
        ['blb', 'Bloomburrow', 'expansion', '2024-08-02', null],
        ['m20', 'Core Set 2020', 'core', '2019-07-12', null],
      ],
      cards: [
        [SID(1), 'lea', '161', 'Lightning Bolt', 'common', 101, 'Christopher Rush', 1, 1, 0, 1],
        [SID(2), '2x2', '117', 'Lightning Bolt', 'uncommon', 102, 'Christopher Moeller', 3, 1 | 8, 0, 3, 0, 0, "", 0, { en: 3, de: 3 }, 'en'],
        [SID(3), 'blb', '224', 'Mabel, Heir to Cragflame', 'rare', 103, 'Ryan Pancoast', 3, 1 | 8, 0, 3, 0, 0, "", 0, { en: 3, de: 3 }, 'en'],
        [SID(4), 'lea', '232', 'Black Lotus', 'rare', 104, 'Christopher Rush', 1, 1, 0, 1],
        [SID(5), 'blb', '225', 'Season of Gathering', 'mythic', 105, 'Someone', 1, 1, 0, 1],
        [SID(6), 'm20', '117', 'Scorch Spitter', 'common', 106, 'Other', 1, 1, 0, 1],
        [SID(7), 'blb', '14', 'Delver of Secrets // Insectile Aberration', 'common', 107, 'X', 1, 1, 1, 1],
      ],
    }),
  ),
);
writeFileSync(join(dir, 'mtg-prices.json.gz'), gzipSync(JSON.stringify({ version: 'p1', created: '2026-11-29T01:00:00.000Z', prices: [] })));

const { db, withLanguages, one } = await import('../server/db.mjs');
const { seed } = await import('../server/seed.mjs');
const { identifyMtg, readMtgCodes, readMtgNumbers, scanMtgCandidates } = await import('../server/mtg-scan.mjs');
seed();
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('reads the set code with its language and the collector number, despite OCR noise', () => {
  const known = new Set(['BLB', '2X2', 'M20']);
  assert.deepEqual(readMtgCodes('0224 R BLB • DE Ryan', known), [{ code: 'BLB', lang: 'de' }]);
  assert.deepEqual(readMtgCodes('117/332 U 2X2EN', known), [{ code: '2X2', lang: 'en' }]);
  assert.deepEqual(readMtgCodes('M2O EN', known), [{ code: 'M20', lang: 'en' }], 'a zero read as O');
  assert.deepEqual(readMtgCodes('bolt 2x2 117', known), [{ code: '2X2', lang: null }], 'typed by hand');
  assert.deepEqual(readMtgCodes('the sides of', known), []);
  assert.deepEqual(readMtgNumbers('0224 R'), [{ key: '224', total: null }]);
  assert.deepEqual(readMtgNumbers('l17/332 U'), [{ key: '117', total: 332 }]);
  assert.deepEqual(readMtgNumbers('TM & © 2024 Wizards'), [], 'the copyright year is no number');
  // As OCR reads a real card's bottom line: code, language and artist in one word, the rarity on the number.
  assert.deepEqual(readMtgCodes('232/269C 2014WizardsoftheCoast BLBENSAMBURLEY q', known), [{ code: 'BLB', lang: 'en' }]);
  assert.deepEqual(readMtgCodes('1KOENYEONGHAOHAN', new Set(['IKO'])), [{ code: 'IKO', lang: 'en' }], 'a one read as I');
  assert.deepEqual(readMtgNumbers('R0315 BLBEN'), [{ key: '315', total: null }]);
  assert.deepEqual(readMtgNumbers('Ss 3/3 0224 R'), [{ key: '224', total: null }], 'power/toughness is no number');
  assert.deepEqual(readMtgNumbers('007/008R'), [{ key: '7', total: 8 }], 'a small set keeps its leading zeros');
});

test('set code, number and name make the card certain; the code keeps reprints apart', () => {
  const r = identifyMtg('Lightning Bolt\n0117 U 2X2 • EN Christopher Moeller TM & © 2022 Wizards of the Coast');
  assert.equal(r.certain?.id, 'mtg-2x2-117');
  assert.deepEqual(r.certain.printings.map((p) => p.id).sort(), ['mtg-2x2-117:Foil:', 'mtg-2x2-117:Nonfoil:']);
  assert.ok(!r.candidates.some((c) => c.id === 'mtg-m20-117' && c.evidence.number), 'same number in another set is no match');
  // A stylised name OCR cannot read: the artist confirms set code + number.
  assert.equal(identifyMtg('%%~~ ##\n117/332 U 2X2EN Christopher Moeller').certain?.id, 'mtg-2x2-117');
  // Number and code without any name or artist: likely, not certain.
  const bare = identifyMtg('117 2X2 EN');
  assert.equal(bare.certain, null);
  assert.equal(bare.candidates[0].id, 'mtg-2x2-117');
  assert.equal(bare.candidates[0].evidence.number, true);
});

test('2003–2014 cards print no set code: the name and the number settle the printing', () => {
  // "117/332" with no code: only the 2X2 Lightning Bolt has number 117.
  assert.equal(identifyMtg('Lightning Bolt\nIllus. Christopher Moeller 117/332 U').certain?.id, 'mtg-2x2-117');
  assert.equal(identifyMtg('Lightning Bolt\n999/999').certain, null, 'a number no printing has decides nothing');
});

test('OCR noise never makes a short name, a token or a front card certain', () => {
  assert.equal(identifyMtg('ee Ape ss').certain, null);
});

test('a card in another language gets that language printing', () => {
  const r = identifyMtg('Mabel, Heir to Cragflame\n0224 R BLB • DE Ryan Pancoast');
  assert.equal(r.certain?.id, 'mtg-blb-224');
  assert.equal(r.read.lang, 'de');
  assert.deepEqual(r.certain.printings.map((p) => p.lang), ['de', 'de']);
  assert.equal(one("SELECT lang FROM printings WHERE id='mtg-blb-224:Foil::de'").lang, 'de');
});

test('old cards without a number: a name printed once is certain, reprints are for the user to pick', () => {
  assert.equal(identifyMtg('Black Lotus\nIllus. Christopher Rush').certain?.id, 'mtg-lea-232');
  const bolt = identifyMtg('Lightning Bolt');
  assert.equal(bolt.certain, null);
  assert.equal(bolt.twins, 1);
  assert.deepEqual(bolt.candidates.map((c) => c.id), ['mtg-2x2-117', 'mtg-lea-161'], 'newest first');
  assert.equal(identifyMtg('Insectile Aberration').certain?.id, 'mtg-blb-14', 'either face of a double-faced card');
  assert.deepEqual(scanMtgCandidates('Lightning Bolt', { set: 'mtg-lea' }).map((c) => c.id), ['mtg-lea-161']);
});

test('the scan routes follow the request game: Pokémon stays on its own reader', async () => {
  const { identify } = await import('../server/scan.mjs');
  assert.equal(identify('Lightning Bolt').candidates.length, 0, 'the Pokémon reader never offers Magic cards');
  const r = withLanguages(false, () => identifyMtg('Black Lotus'), 'mtg');
  assert.equal(r.certain?.id, 'mtg-lea-232');
});

test('the picture layer: a clear print is certain, a clear name hands its prints to the number', async () => {
  const { mtgPrintsOf } = await import('../server/mtg-scan.mjs');
  const { decideMtg, scanMatch, matchHealthy } = await import('../server/scan-match.mjs');
  const found = mtgPrintsOf([[SID(2), 0.9], ['ffffffff-0000-4000-8000-000000000000', 0.85], [SID(1), 0.7], [SID(6), 0.5]]);
  assert.deepEqual(found.map((x) => x.card.id), ['mtg-2x2-117', 'mtg-lea-161', 'mtg-m20-117'], 'prints we do not know are dropped');
  assert.equal(decideMtg(found).status, 'certain');
  const close = decideMtg(mtgPrintsOf([[SID(2), 0.86], [SID(1), 0.83], [SID(6), 0.6]]));
  assert.equal(close.status, 'choose', 'two Lightning Bolts: the picture is sure of the name only');
  assert.ok(close.pool);
  assert.deepEqual(close.cards.map((c) => c.id), ['mtg-2x2-117', 'mtg-lea-161']);
  assert.equal(decideMtg(mtgPrintsOf([[SID(2), 0.7], [SID(6), 0.68]])).status, 'none', 'nothing sure');

  // The number the device read picks the print among the prints the picture found.
  const pool = ['mtg-2x2-117', 'mtg-lea-161'];
  assert.equal(identifyMtg('noise 161 R', { pool }).certain?.id, 'mtg-lea-161');
  assert.equal(identifyMtg('noise', { pool }).certain, null, 'no number: the user picks');
  assert.equal(identifyMtg('noise 7', { pool }).certain, null);

  // Through scan-match with a stand-in service: health needs the Magic layer, the live paths stay off.
  const fetchImpl = async (url, opt) => {
    if (url.endsWith('/health')) return new Response(JSON.stringify({ ok: true, cards: 1, mtg: 7 }));
    assert.ok(url.endsWith('/mtg/match'));
    assert.equal(opt.headers['X-Crop'], '0');
    return new Response(JSON.stringify({ top: [[SID(4), 0.93], [SID(3), 0.6]] }));
  };
  assert.equal(await matchHealthy(fetchImpl, 'mtg'), true);
  const image = Buffer.concat([Buffer.from([255, 216]), Buffer.alloc(2000)]).toString('base64');
  const r = await scanMatch('u1', { image }, { fetchImpl, game: 'mtg' });
  assert.equal(r.status, 'certain');
  assert.equal(r.card, 'mtg-lea-232');
  await assert.rejects(scanMatch('u1', { image, numberOnly: true, candidates: [['x', 1]] }, { fetchImpl, game: 'mtg' }), /scan_model_unavailable/);

  // A binder page: one answer per straightened card, in the shape the binder scanner reads.
  const pages = [];
  const page = async (url, opt) => {
    pages.push([url, JSON.parse(opt.body).crops.length]);
    return new Response(JSON.stringify({ results: [{ top: [[SID(4), 0.93], [SID(3), 0.6]] }, { top: [[SID(2), 0.86], [SID(1), 0.83]] }, { top: [[SID(2), 0.3]] }] }));
  };
  const many = await scanMatch('u1', { crops: [image, image, image] }, { fetchImpl: page, game: 'mtg' });
  assert.ok(pages[0][0].endsWith('/mtg/embed-crops'));
  assert.deepEqual(many.results.map((x) => [x.status, x.card, x.candidates.length]), [['certain', 'mtg-lea-232', 1], ['likely', 'mtg-2x2-117', 2], ['none', null, 0]]);
  assert.ok(many.results.every((x) => x.need_number === false), 'no number reading for Magic');
});
