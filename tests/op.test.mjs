// One Piece Card Game in the main catalogue (server/op-build.mjs, server/op-catalogue.mjs, design kap. 12).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
const dir = mkdtempSync(join(tmpdir(), 'rf-op-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
process.env.RARITYFOLIO_DATA = dir;
process.env.RARITYFOLIO_GAMES = 'mtg,ygo,op';
const gz = (name, value) => writeFileSync(join(dir, name), gzipSync(JSON.stringify(value)));
writeFileSync(join(dir, 'fixing.json'), readFileSync(new URL('../data/fixing.json', import.meta.url)));

// The build, on a small copy of Cardmarket's lists (names and ids as Cardmarket has them).
const build = await import('../server/op-build.mjs');
const single = (idProduct, name, idExpansion, dateAdded = '2022-12-28 22:11:43') => ({ idProduct, name, idExpansion, dateAdded });
const singles = [
  single(690368, 'Roronoa Zoro (OP01-001)', 5229),
  single(690369, 'Roronoa Zoro (OP01-001)', 5229),
  single(690370, 'Usopp (OP01-004)', 5229),
  single(690814, 'Nami (OP01-016)', 5229),
  single(768256, 'Nami (OP01-016)', 5484, '2024-05-03 10:00:00'),
  single(799191, 'Nami (OP01-016)', 5805, '2024-11-07 10:00:00'),
  single(799192, 'Sanji (OP06-119)', 5805, '2024-11-07 10:00:00'),
  single(799193, 'Uta ( ST11-001)', 5427, '2024-02-02 10:00:00'),
  single(690375, 'Monkey.D.Luffy (P-001)', 5230),
  single(691231, 'Monkey.D.Luffy (P-001)', 5244, '2023-01-13 10:00:00'),
  single(691712, 'DON!! (OP01)', 5262, '2023-02-09 10:00:00'),
  single(691713, 'Monkey.D.Luffy', 5230),
  ...Array.from({ length: 6 }, (_, i) => single(800000 + i, 'Card (OP06-00' + (i + 1) + ')', 5524, '2024-03-07 10:00:00')),
];
const sealed = [
  { idProduct: 1, name: 'Romance Dawn Booster', idExpansion: 5229 },
  { idProduct: 2, name: 'Romance Dawn Booster Box', idExpansion: 5229 },
  { idProduct: 3, name: 'Romance Dawn Booster (Non-English)', idExpansion: 5484 },
  { idProduct: 4, name: 'Romance Dawn Booster Box (Non-English)', idExpansion: 5484 },
  { idProduct: 5, name: 'The Best Booster', idExpansion: 5805 },
  { idProduct: 6, name: 'The Best Booster Box', idExpansion: 5805 },
  { idProduct: 7, name: 'Starter Deck: Uta', idExpansion: 5427 },
  { idProduct: 8, name: 'Tournament Pack Vol.1', idExpansion: 5244 },
  { idProduct: 9, name: 'Promotion Pack 2022', idExpansion: 5244 },
  { idProduct: 10, name: 'Film RED Movie Tutorial Deck', idExpansion: 5244 },
  { idProduct: 11, name: 'Double Pack Set Vol.3', idExpansion: 5524 },
  { idProduct: 12, name: 'Wings of the Captain Booster', idExpansion: 5524 },
  { idProduct: 13, name: 'Wings of the Captain Booster Box', idExpansion: 5524 },
];
const built = build.buildOpCatalogue(singles, sealed);
gz('op-catalog.json.gz', { version: 'op-test-1', sets: built.sets, cards: built.cards });
gz('op-prices.json.gz', { version: 'cm18-test', created: '2026-11-29T01:00:00.000Z', prices: [[690368, 'trend', 2.24], [690369, 'trend', 572.9], [768256, 'trend', 1.1]] });

const { db, run, one, all, withLanguages, changeQuantity, gameOf } = await import('../server/db.mjs');
const { seed } = await import('../server/seed.mjs');
const { upsertSet, importRows } = await import('../server/importer.mjs');
const { setList } = await import('../server/catalog.mjs');
const op = await import('../server/op-catalogue.mjs');
const price = (id) => one('SELECT amount FROM prices WHERE printing_id=? ORDER BY observed DESC,id DESC LIMIT 1', id)?.amount ?? null;
let u;
before(() => {
  upsertSet({ id: 'e', code: 'ENG', name: 'English Set', series: 'Test', released: '2026-01-01', source: 'https://example.test' });
  importRows('fixture', [
    { kind: 'card', id: 'e-1', set_id: 'e', number: '1', name: 'Pikachu', source: 'https://example.test' },
    { kind: 'printing', id: 'e-1:N', card_id: 'e-1', variant: 'Normal', source: 'https://example.test' },
  ]);
  seed();
  u = Number(run("INSERT INTO users(handle,password) VALUES('luffy','x')").lastInsertRowid);
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('the code in a Cardmarket name', () => {
  assert.deepEqual(build.codeOf('Uta ( ST11-001)'), { prefix: 'ST11', number: '001', code: 'ST11-001', name: 'Uta' });
  assert.equal(build.codeOf('Mr.1(Daz.Bonez) (OP01-083)').name, 'Mr.1(Daz.Bonez)');
  assert.equal(build.codeOf('Eustass""Captain""Kid (ST36-005)').name, 'Eustass"Captain"Kid');
  assert.equal(build.codeOf('DON!! (OP01)'), null);
});

test('expansion names from the sealed products', () => {
  assert.equal(build.expansionName(['Romance Dawn Booster', 'Romance Dawn Booster Box']), 'Romance Dawn');
  assert.equal(build.expansionName(['Romance Dawn Booster Box (Pre-Errata)', 'Romance Dawn Sleeved Booster (Pre-Errata)']), 'Romance Dawn (Pre-Errata)');
  assert.equal(build.expansionName(['Pillars of Strength Booster (Non-English)', 'Pillars of Strength Booster Box (Non-English)']), 'Pillars of Strength');
  assert.equal(build.expansionName(['Judge Pack Vol.1', 'Judge Pack Vol.2']), 'Judge Pack');
  assert.equal(build.expansionName(['Starter Deck: Uta', 'Starter Deck: Uta Deck Pack']), 'Starter Deck: Uta');
  assert.equal(build.expansionName(['Double Pack Set Vol.3', 'Wings of the Captain Booster', 'Wings of the Captain Booster Box']), 'Wings of the Captain');
  assert.equal(build.expansionName(['Tournament Pack Vol.1', 'Promotion Pack 2022', 'Film RED Movie Tutorial Deck']), null, 'a promo bucket');
  assert.equal(build.expansionName([]), null);
});

test('the build: a card per code, a printing per product, labelled by expansion and version', () => {
  const card = (code) => built.cards.find((c) => c[0] === code);
  assert.deepEqual(card('OP01-001'), ['OP01-001', 'Roronoa Zoro', [[690368, 'Romance Dawn', 'en'], [690369, 'Romance Dawn V.2', 'en']]]);
  assert.deepEqual(card('OP01-016')[2].map((p) => p.slice(1)), [['Romance Dawn', 'en'], ['The Best', 'en'], ['Romance Dawn (Asia)', 'ja']], 'its own booster first, Asian last');
  assert.deepEqual(card('P-001')[2].map((p) => p[1]), ['Promo', 'Promo V.2'], 'promo buckets count together');
  assert.equal(card('DON-691712')[1], 'DON!! (OP01)');
  assert.equal(built.stats.skipped, 1, 'a product without a code that is no DON!! is left out');
  const set = (p) => built.sets.find((s) => s[0] === p);
  assert.deepEqual(set('OP01'), ['OP01', 'Romance Dawn', '2022-12-28']);
  assert.equal(set('OP06')[1], 'Wings of the Captain', 'its own booster, not The Best that reprints one card');
  assert.equal(set('ST11')[1], 'Starter Deck: Uta');
  assert.equal(set('P')[1], 'Promo');
  assert.deepEqual(built.sets.slice(-2).map((s) => s[0]), ['P', 'DON']);
});

test('seed loads One Piece into its own game', () => {
  assert.equal(one("SELECT game FROM set_games WHERE set_id='op-op01'").game, 'op');
  assert.equal(gameOf('op-op01-001:cm690368:'), 'op');
  const c = one("SELECT * FROM cards WHERE id='op-op01-001'");
  assert.equal(c.set_id, 'op-op01');
  assert.equal(c.number, '001');
  const pic = new URL('../public/assets/card-fronts/op/OP01-001.jpg', import.meta.url);
  assert.equal(c.image, existsSync(pic) ? '/assets/card-fronts/op/OP01-001.jpg' : null, 'image only when the file exists');
  assert.deepEqual(
    all("SELECT id,variant,lang FROM printings WHERE card_id='op-op01-016' ORDER BY id").map((r) => r.id + '=' + r.variant + '/' + r.lang),
    ['op-op01-016:cm690814:=Romance Dawn/en', 'op-op01-016:cm768256:=Romance Dawn (Asia)/ja', 'op-op01-016:cm799191:=The Best/en'],
  );
  assert.equal(one("SELECT number FROM cards WHERE id='op-don-691712'").number, '001');
});

test('a card links its official picture once the file is there; the credit names the source', () => {
  const folder = new URL('../public/assets/card-fronts/op/', import.meta.url);
  const file = new URL('OP01-004.jpg', folder);
  const had = existsSync(file);
  // Other tests read "card art present" from the card-fronts folder, so a folder made here goes away again.
  const fronts = new URL('../public/assets/card-fronts/', import.meta.url);
  const madeFronts = !existsSync(fronts);
  mkdirSync(folder, { recursive: true });
  if (!had) writeFileSync(file, Buffer.from([0xff, 0xd8, 0xff]));
  try {
    op.loadOpCatalogue({ sets: built.sets, cards: built.cards });
    assert.equal(one("SELECT image FROM cards WHERE id='op-op01-004'").image, '/assets/card-fronts/op/OP01-004.jpg');
    assert.equal(one("SELECT image FROM cards WHERE id='op-don-691712'").image, null, 'DON!! cards have no code on the card list');
    const shown = op.opCard('op-op01-004');
    assert.equal(shown.image, true);
    assert.match(shown.card_list, /onepiece-cardgame\.com/);
    assert.match(op.opLoaderVersion(), /^op-loader-3@\d+@\d+$/);
  } finally {
    if (!had) rmSync(file);
    if (madeFronts) rmSync(fronts, { recursive: true, force: true });
  }
  op.loadOpCatalogue({ sets: built.sets, cards: built.cards });
  assert.equal(one("SELECT image FROM cards WHERE id='op-op01-004'").image, had ? '/assets/card-fronts/op/OP01-004.jpg' : null, 'a removed picture is unlinked');
});

test('rarity and category from the official card list fill the filter; promos and DON!! without the list', async () => {
  const { parseCardList } = await import('../server/op-traits.mjs');
  const page = `<dl class="modalCol" id="OP01-001"><dt><div class="infoCol">
      <span>OP01-001</span> | <span>L</span> | <span>LEADER</span></div></dt></dl>
    <dl class="modalCol" id="OP01-001_p1"><dt><div class="infoCol"><span>OP01-001</span> | <span>SP CARD</span> | <span>LEADER</span></div></dt></dl>
    <dl class="modalCol" id="OP01-016"><dt><div class="infoCol"><span>OP01-016</span> | <span>R</span> | <span>CHARACTER</span></div></dt></dl>`;
  assert.deepEqual(parseCardList(page), [
    ['OP01-001', 'L', 'LEADER'],
    ['OP01-016', 'R', 'CHARACTER'],
  ]);
  writeFileSync(join(dir, 'op-traits.json'), JSON.stringify({ cards: { 'OP01-001': ['L', 'LEADER'], 'OP01-016': ['SEC', 'CHARACTER'] } }));
  op.loadOpCatalogue({ sets: built.sets, cards: built.cards });
  const card = (id) => one('SELECT rarity,type FROM cards WHERE id=?', id);
  assert.deepEqual({ ...card('op-op01-001') }, { rarity: 'Leader', type: 'Leader' });
  assert.deepEqual({ ...card('op-op01-016') }, { rarity: 'Secret Rare', type: 'Character' });
  assert.equal(card('op-p-001').rarity, 'Promo', 'every P- code is a promo');
  assert.equal(card('op-don-691712').type, 'DON!!');
  assert.equal(op.opCard('op-op01-016').rarity, true, 'the detail credits the card list for the rarity');
  // A later load without the file keeps what the cards already have.
  rmSync(join(dir, 'op-traits.json'));
  op.loadOpCatalogue({ sets: built.sets, cards: built.cards });
  assert.equal(card('op-op01-016').rarity, 'Secret Rare');
});

test('each game sees only its own catalogue', () => {
  const ids = (game) => withLanguages(false, () => setList(null).map((s) => s.id).sort(), game);
  assert.deepEqual(ids('pokemon'), ['e']);
  assert.ok(ids('op').includes('op-op01'));
  assert.ok(ids('op').every((id) => id.startsWith('op-')));
  assert.deepEqual(ids('ygo'), []);
});

test('Cardmarket prices per product', () => {
  assert.equal(price('op-op01-001:cm690368:'), 2.24);
  assert.equal(price('op-op01-001:cm690369:'), 572.9, 'the parallel print has its own price');
  assert.equal(price('op-op01-016:cm768256:'), 1.1);
  assert.equal(one("SELECT seller FROM prices WHERE printing_id='op-op01-001:cm690369:'").seller, op.productUrl(690369));
});

test('the printed code finds the card', () => {
  const [hit] = op.findByCode('Roronoa Zoro OP01-001 SR');
  assert.equal(hit.card_id, 'op-op01-001');
  assert.deepEqual(hit.printings.map((p) => p.variant), ['Romance Dawn', 'Romance Dawn V.2']);
  assert.equal(op.findByCode('p 001')[0].card_id, 'op-p-001');
  assert.deepEqual(op.findByCode('OP99-999'), []);
  assert.deepEqual(op.findByCode('nothing'), []);
});

test('the card detail block', () => {
  const d = op.opCard('op-op01-016');
  assert.equal(d.code, 'OP01-016');
  assert.deepEqual(d.prints.map((p) => p.label), ['Romance Dawn', 'The Best', 'Romance Dawn (Asia)']);
  assert.equal(op.opCard('op-don-691712').code, null);
  assert.equal(op.opCard('e-1'), null);
});

test('the daily refresh: new prints from the product list, prices from the guide, unchanged files skipped', async () => {
  const album = Number(run("INSERT INTO albums(user_id,name) VALUES(?,'A')", u).lastInsertRowid);
  changeQuantity(u, 'op-op01-001:cm690369:', album, 1);
  const files = {
    [build.SINGLES_URL]: { createdAt: 'x', products: [...singles, single(930000, 'Roronoa Zoro (OP01-001)', 5229, '2026-11-29 10:00:00'), single(930001, 'Nika (OP18-001)', 6772, '2026-11-13 10:00:00')] },
    [build.NONSINGLES_URL]: { products: [...sealed, { idProduct: 99, name: 'The Dominance of God Booster Box', idExpansion: 6772 }] },
    [build.GUIDE_URL]: { createdAt: '2026-11-30T02:00:00+0100', priceGuides: [{ idProduct: 690369, trend: 600 }, { idProduct: 930001, trend: 3 }, { idProduct: 1, trend: 99 }] },
  };
  const seen = [];
  const fetchImpl = async (url, opts) => {
    seen.push([url, opts.headers['If-Modified-Since'] || null]);
    if (opts.headers['If-Modified-Since']) return { ok: false, status: 304, headers: new Map() };
    return { ok: true, status: 200, headers: new Map([['last-modified', 'Mon, 30 Nov 2026 01:00:00 GMT']]), json: async () => files[url] };
  };
  const r = await op.refreshOpPrices({ fetchImpl });
  assert.equal(r.newPrintings, 2);
  assert.equal(r.observed, '2026-11-30T01:00:00.000Z');
  assert.equal(one("SELECT variant FROM printings WHERE id='op-op01-001:cm930000:'").variant, 'Romance Dawn V.3');
  assert.equal(one("SELECT name FROM sets WHERE id='op-op18'").name, 'The Dominance of God');
  assert.equal(price('op-op18-001:cm930001:'), 3);
  assert.deepEqual(all("SELECT amount FROM prices WHERE printing_id='op-op01-001:cm690369:' ORDER BY observed").map((x) => x.amount), [572.9, 600], 'held: history kept');
  assert.equal(one("SELECT count(*) n FROM prices WHERE printing_id='op-op01-001:cm690368:'").n, 1);
  seen.length = 0;
  assert.deepEqual(await op.refreshOpPrices({ fetchImpl }), { prices: 'not-modified' });
  assert.deepEqual(seen.map((s) => !!s[1]), [true, true], 'both big files asked with If-Modified-Since');
});

test('the Pokémon scanner never answers a One Piece card', async () => {
  const { identify } = await import('../server/scan.mjs');
  assert.equal(JSON.stringify(identify('Roronoa Zoro OP01-001', {}, {})).includes('op-'), false);
});

test('the One Piece reader: printed code with OCR noise, name confirms, print left to pick', async () => {
  const { identifyOp, readOpCodes, scanOpCandidates } = await import('../server/op-scan.mjs');
  assert.deepEqual(readOpCodes('Roronoa Zoro  SR  OP01-001'), ['OP01-001']);
  assert.deepEqual(readOpCodes('0P01 – 0O1'), ['OP01-001'], 'zero for O in the prefix, O for zero in the number, a long dash');
  assert.deepEqual(readOpCodes('OPO1001'), ['OP01-001'], 'no dash');
  assert.deepEqual(readOpCodes('Monkey.D.Luffy P-001'), ['P-001']);
  assert.deepEqual(readOpCodes('Power 5000 Counter +1000 OP99-001'), []);
  assert.deepEqual(readOpCodes('Sanji Kingdom/StrawHatCrew opo611909'), ['OP06-119'], 'as OCR reads it: no dash, marks glued after');
  assert.deepEqual(readOpCodes('Power P001 Counter'), [], 'P and digits without a dash is noise');
  assert.equal(identifyOp('Monkey.D.Luffy Supernovas/StrawHatCrew Leader opo6119 Counter Trigger').certain, null, 'a code read in a photo needs the name to agree');
  const r = identifyOp('Roronoa Zoro\nLeader\nOP01-001');
  assert.equal(r.certain.id, 'op-op01-001');
  assert.deepEqual(r.certain.printings.map((p) => p.variant), ['Romance Dawn', 'Romance Dawn V.2', 'Romance Dawn V.3'], 'regular and parallels (V.3 came with the refresh): the collector picks');
  const nami = identifyOp('ナミ OP01-016');
  assert.equal(nami.certain.id, 'op-op01-016');
  assert.equal(nami.read.lang, 'ja');
  assert.equal(nami.certain.printings[0].variant, 'Romance Dawn (Asia)', 'Japanese text: the Asian print first');
  assert.equal(scanOpCandidates('ナミ OP01-016')[0].suggestion.id, 'op-op01-016:cm768256:', 'one Asian print: suggested');
  assert.equal(scanOpCandidates('Nami OP01-016')[0].suggestion, null, 'two English prints: no guess');
  assert.equal(identifyOp('Usopp').certain, null, 'a name alone is not certain');
  assert.equal(identifyOp('Usopp').candidates[0].id, 'op-op01-004');
});

test('each game scans only inside itself: no Pokémon or Yu-Gi-Oh! in One Piece, no One Piece elsewhere', async () => {
  const { identifyOp } = await import('../server/op-scan.mjs');
  const { scanReader, keepGame } = await import('../server/scan-games.mjs');
  assert.equal(identifyOp('Pikachu ENG 1').candidates.length, 0);
  assert.equal(scanReader('op')?.image, true, 'a picture gallery of our own pictures (gallery.py)');
  assert.equal(scanReader('op')?.live, false, 'no live view');
  assert.equal(scanReader('op')?.ai, false, 'no AI');
  assert.equal(scanReader('op', 'pokemon'), null, 'a request for another game gets no reader');
  assert.deepEqual(keepGame({ candidates: [{ id: 'op-op01-001' }, { id: 'e-1' }] }, 'pokemon').candidates, [{ id: 'e-1' }]);
  const pk = withLanguages(false, () => scanReader().identify('Roronoa Zoro OP01-001', {}, {}), 'pokemon');
  assert.equal(JSON.stringify(pk).includes('op-'), false);
});

test('the picture layer: a sure picture of a code is certain, a sure name lets the code pick', async () => {
  const { identifyOp, opPicture, opNamed } = await import('../server/op-scan.mjs');
  const { decideGallery, GALLERY, scanMatch, matchHealthy } = await import('../server/scan-match.mjs');
  const { scanReader } = await import('../server/scan-games.mjs');
  const found = opPicture([['OP01-001', 0.9], ['OP01-016', 0.6]]);
  assert.equal(decideGallery(found, GALLERY.op, opNamed).cards[0].id, 'op-op01-001');
  assert.equal(decideGallery(found, GALLERY.op, opNamed).status, 'certain');
  assert.equal(decideGallery(opPicture([['OP01-001', 0.76], ['OP01-016', 0.6]]), GALLERY.op, opNamed).status, 'choose', 'sure of the name only');
  assert.equal(identifyOp('smudge OP01-016', { pool: ['op-op01-016', 'op-op01-001'] }).certain?.id, 'op-op01-016');
  // Through scan-match with a stand-in service: the gallery must be built for the game.
  const fetchImpl = async (url, opt) => {
    if (url.endsWith('/health')) return new Response(JSON.stringify({ ok: true, galleries: { op: 3000 } }));
    assert.equal(opt.headers['X-Game'], 'op');
    return new Response(JSON.stringify({ top: [['OP01-001', 0.93], ['OP01-016', 0.6]] }));
  };
  assert.equal(await matchHealthy(fetchImpl, 'op'), true);
  assert.equal(await matchHealthy(fetchImpl, 'ygo'), false, 'no Yu-Gi-Oh! gallery');
  const image = Buffer.concat([Buffer.from([255, 216]), Buffer.alloc(2000)]).toString('base64');
  const r = await scanMatch(u, { image }, { fetchImpl, game: 'op', picture: scanReader('op', 'op').picture });
  assert.equal(r.status, 'certain');
  assert.equal(r.card, 'op-op01-001');
});
