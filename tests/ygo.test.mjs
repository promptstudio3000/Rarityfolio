// Yu-Gi-Oh! in the main catalogue (server/ygo-catalogue.mjs, scripts/ygo-catalog.mjs, design kap. 12).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
const dir = mkdtempSync(join(tmpdir(), 'rf-ygo-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
process.env.RARITYFOLIO_DATA = dir;
process.env.RARITYFOLIO_GAMES = 'mtg,ygo';
const gz = (name, value) => writeFileSync(join(dir, name), gzipSync(JSON.stringify(value)));
writeFileSync(join(dir, 'fixing.json'), readFileSync(new URL('../data/fixing.json', import.meta.url)));

// The build script, on a tiny fixture of the raw sources.
const build = await import('../scripts/ygo-catalog.mjs');
const info = [
  { id: 89631139, name: 'Blue-Eyes White Dragon', type: 'Normal Monster', card_sets: [
    { set_name: 'Legend of Blue Eyes White Dragon', set_code: 'LOB-001', set_rarity: 'Ultra Rare', set_rarity_code: '(UR)' },
    { set_name: 'Legend of Blue Eyes White Dragon', set_code: 'LOB-EN001', set_rarity: 'Ultra Rare', set_rarity_code: '(UR)' },
  ] },
  { id: 46986414, name: 'Dark Magician', type: 'Normal Monster', card_sets: [
    { set_name: 'Legend of Blue Eyes White Dragon', set_code: 'LOB-005', set_rarity: 'Ultra Rare', set_rarity_code: '(UR)' },
    { set_name: 'Legend of Blue Eyes White Dragon', set_code: 'LOB-EN005', set_rarity: 'Ultra Rare', set_rarity_code: '(UR)' },
    { set_name: 'Legend of Blue Eyes White Dragon', set_code: 'LOB-EN005', set_rarity: 'Secret Rare', set_rarity_code: '(ScR)' },
  ] },
  { id: 6983839, name: 'Tornado Dragon', type: 'XYZ Monster', card_sets: [
    { set_name: 'Battles of Legend: Relentless Revenge', set_code: 'BLRR-EN084', set_rarity: 'Secret Rare', set_rarity_code: '(ScR)' },
  ] },
  { id: 1, name: 'Typo Card', card_sets: [{ set_name: 'Battles of Legend: Relentless Revenge', set_code: 'BLRR-EN084', set_rarity: 'Common' }] },
];
const setsRaw = [
  { set_name: 'Legend of Blue Eyes White Dragon', set_code: 'LOB', tcg_date: '2002-03-08' },
  { set_name: 'Battles of Legend: Relentless Revenge', set_code: 'BLRR', tcg_date: '2021-07-01' },
];
const products = [
  { idProduct: 11, name: 'Blue-Eyes White Dragon', idExpansion: 1064 },
  { idProduct: 12, name: 'Dark Magician', idExpansion: 1064 },
  { idProduct: 13, name: 'Dark Magician', idExpansion: 1064 },
  { idProduct: 21, name: 'Tornado Dragon', idExpansion: 3000 },
  { idProduct: 22, name: 'Some Other Card', idExpansion: 3000 },
  { idProduct: 31, name: 'Tornado Dragon', idExpansion: 4000 },
];
// TCGplayer prints code and rarity on every product: exact links, also where Cardmarket is unsure.
const tcgProducts = [
  { productId: 501, groupId: 9, name: 'Dark Magician', extendedData: [{ name: 'Number', value: 'LOB-EN005' }, { name: 'Rarity', value: 'Ultra Rare' }] },
  { productId: 502, groupId: 9, name: 'Dark Magician', extendedData: [{ name: 'Number', value: 'LOB-EN005' }, { name: 'Rarity', value: 'Secret Rare' }] },
  { productId: 505, groupId: 9, name: 'Blue-Eyes White Dragon', extendedData: [{ name: 'Number', value: 'LOB-EN001' }, { name: 'Rarity', value: 'Ultra Rare' }] },
  { productId: 503, groupId: 7, name: 'Tornado Dragon', extendedData: [{ name: 'Number', value: 'BLRR-EN084' }, { name: 'Rarity', value: 'Secret Rare' }] },
  { productId: 504, groupId: 7, name: 'Tornado Dragon (alt)', extendedData: [{ name: 'Number', value: 'BLRR-EN084' }, { name: 'Rarity', value: 'Secret Rare' }] },
];
const tcgPrices = [
  { productId: 501, subTypeName: '1st Edition', marketPrice: 80 },
  { productId: 501, subTypeName: 'Unlimited', marketPrice: 30.456 },
  { productId: 502, subTypeName: '1st Edition', marketPrice: 55 },
  { productId: 503, subTypeName: 'Unlimited', marketPrice: 9 },
  { productId: 505, subTypeName: '1st Edition', marketPrice: 150 },
];
const built = build.buildCatalogue(info, setsRaw, products, build.tcgIndex(tcgProducts));
const tcgQuotes = build.compactTcg(tcgPrices, new Set([501, 502, 503, 504, 505]));
gz('ygo-catalog.json.gz', { version: 'ygo-test-1', sets: built.sets, cards: built.cards });
gz('ygo-prices.json.gz', {
  version: 'cm3-test',
  created: '2026-11-29T01:00:00.000Z',
  prices: [[11, 'trend', 120], [12, 'trend', 40], [21, 'trend', 3.5]],
  tcgCreated: '2026-11-29T20:06:01.000Z',
  tcg: tcgQuotes,
});

const { db, run, one, all, withLanguages, changeQuantity, gameOf } = await import('../server/db.mjs');
const { seed } = await import('../server/seed.mjs');
const { upsertSet, importRows } = await import('../server/importer.mjs');
const { setList } = await import('../server/catalog.mjs');
const ygo = await import('../server/ygo-catalogue.mjs');
const price = (id, currency = 'EUR') =>
  one('SELECT amount FROM prices WHERE printing_id=? AND currency=? ORDER BY observed DESC,id DESC LIMIT 1', id, currency)?.amount ?? null;
let u;
before(() => {
  upsertSet({ id: 'e', code: 'ENG', name: 'English Set', series: 'Test', released: '2026-01-01', source: 'https://example.test' });
  importRows('fixture', [
    { kind: 'card', id: 'e-1', set_id: 'e', number: '1', name: 'Pikachu', source: 'https://example.test' },
    { kind: 'printing', id: 'e-1:N', card_id: 'e-1', variant: 'Normal', source: 'https://example.test' },
  ]);
  seed();
  u = Number(run("INSERT INTO users(handle,password) VALUES('kaiba','x')").lastInsertRowid);
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('the build pairs a Cardmarket product only when the name is unique on both sides', () => {
  const card = (code) => built.cards.find((c) => c[0] === code);
  assert.deepEqual(built.sets.map((s) => s[0]), ['BLRR', 'LOB']);
  assert.deepEqual(card('LOB-EN001')[4], [['Ultra Rare', 'UR', 11, null, 505, 9]], 'regional codes of one print share the product');
  assert.deepEqual(card('LOB-001')[4], [['Ultra Rare', 'UR', 11, null, null, null]]);
  assert.deepEqual(
    card('LOB-EN005')[4],
    [['Ultra Rare', 'UR', null, [12, 13], 501, 9], ['Secret Rare', 'ScR', null, [12, 13], 502, 9]],
    'two rarities, two Cardmarket products: unsure there, exact on TCGplayer',
  );
  assert.deepEqual(card('BLRR-EN084')[4][0].slice(4), [null, null], 'two TCGplayer products with one code and rarity: none');
  assert.deepEqual(tcgQuotes, [[501, 'Unlimited', 30.46], [502, '1st Edition', 55], [503, 'Unlimited', 9], [505, '1st Edition', 150]], 'Unlimited first, else 1st Edition');
  assert.equal(card('BLRR-EN084')[1], 'Tornado Dragon', 'a second name on one code is a data slip, the first wins');
  assert.equal(built.stats.nameClash, 1);
  assert.equal(build.rarityCode('Starfoil Rare', ''), 'SR');
  assert.equal(build.norm('""A"" Cell Breeding Device'), build.norm('"A" Cell Breeding Device'));
});

test('seed loads sets, one card per print code and one printing per rarity', () => {
  assert.equal(one("SELECT game FROM set_games WHERE set_id='ygo-lob'").game, 'ygo');
  assert.equal(gameOf('ygo-lob-en001:UR:'), 'ygo');
  const c = one("SELECT * FROM cards WHERE id='ygo-lob-en005'");
  assert.equal(c.set_id, 'ygo-lob');
  assert.equal(c.number, 'EN005');
  // The real images may be downloaded into public/assets/card-fronts/ygo (scripts/ygo-images.mjs):
  // the card links its file when it is there and stays on the placeholder (null) otherwise.
  const file = new URL('../public/assets/card-fronts/ygo/46986414.jpg', import.meta.url);
  assert.equal(c.image, existsSync(file) ? '/assets/card-fronts/ygo/46986414.jpg' : null, 'image only when the file exists');
  assert.deepEqual(
    all("SELECT id,variant FROM printings WHERE card_id='ygo-lob-en005' ORDER BY id").map((r) => r.id + '=' + r.variant),
    ['ygo-lob-en005:ScR:=Secret Rare', 'ygo-lob-en005:UR:=Ultra Rare'],
  );
  assert.equal(one("SELECT name FROM sets WHERE id='ygo-lob'").name, 'Legend of Blue Eyes White Dragon');
});

test('each game sees only its own catalogue', () => {
  const ids = (game) => withLanguages(false, () => setList(null).map((s) => s.id).sort(), game);
  assert.deepEqual(ids('pokemon'), ['e']);
  assert.deepEqual(ids('ygo'), ['ygo-blrr', 'ygo-lob']);
  assert.deepEqual(ids('mtg'), []);
});

test('Cardmarket prices for linked rarities only', () => {
  assert.equal(price('ygo-lob-en001:UR:'), 120);
  assert.equal(price('ygo-lob-001:UR:'), 120);
  assert.equal(price('ygo-lob-en005:UR:', 'EUR'), null, 'unsure Cardmarket product, no EUR price');
  assert.equal(price('ygo-lob-en005:UR:', 'USD'), 30.46, 'TCGplayer fills in, exactly by code and rarity');
  assert.equal(price('ygo-lob-en005:ScR:', 'USD'), 55);
  const t = one("SELECT source,seller FROM prices WHERE printing_id='ygo-lob-en005:UR:' AND currency='USD'");
  assert.equal(t.source, 'https://tcgcsv.com/tcgplayer/2/9/prices#Unlimited');
  assert.equal(t.seller, 'https://www.tcgplayer.com/product/501');
  assert.equal(price('ygo-blrr-en084:ScR:'), null, 'Tornado Dragon is in two expansions: unsure');
  assert.equal(one("SELECT seller FROM prices WHERE printing_id='ygo-lob-en001:UR:'").seller, ygo.productUrl(11));
});

test('the print code finds the card, as the scanner reads it', () => {
  const [hit] = ygo.findByCode('LOB-EN001 ultra');
  assert.equal(hit.card_id, 'ygo-lob-en001');
  assert.equal(hit.printings[0].variant, 'Ultra Rare');
  assert.equal(ygo.findByCode('lob en005')[0].printings.length, 2);
  assert.deepEqual(ygo.findByCode('XXXX-EN999'), []);
  assert.deepEqual(ygo.findByCode('nothing here'), []);
});

test('the card detail block and the daily refresh', async () => {
  const d = ygo.ygoCard('ygo-lob-en005');
  assert.equal(d.code, 'LOB-EN005');
  assert.deepEqual(d.rarities.map((r) => [r.rarity, r.unsure, r.tcgplayer]), [
    ['Ultra Rare', true, 'https://www.tcgplayer.com/product/501'],
    ['Secret Rare', true, 'https://www.tcgplayer.com/product/502'],
  ]);
  assert.equal(ygo.ygoCard('e-1'), null);
  const album = Number(run("INSERT INTO albums(user_id,name) VALUES(?,'A')", u).lastInsertRowid);
  changeQuantity(u, 'ygo-lob-en001:UR:', album, 1);
  const body = { createdAt: '2026-11-30T02:00:00+0100', priceGuides: [{ idProduct: 11, trend: 130 }, { idProduct: 99, trend: 1 }] };
  const fetchImpl = async () => ({ ok: true, status: 200, headers: new Map(), json: async () => body });
  const r = await ygo.refreshYgoPrices({ fetchImpl });
  assert.equal(r.observed, '2026-11-30T01:00:00.000Z');
  assert.equal(price('ygo-lob-en001:UR:'), 130);
  assert.deepEqual(all("SELECT amount FROM prices WHERE printing_id='ygo-lob-en001:UR:' AND currency='EUR' ORDER BY observed").map((x) => x.amount), [120, 130], 'held: history kept');
  assert.deepEqual(await ygo.refreshYgoPrices({ fetchImpl }), { skipped: 'current' });
});

test('the Pokémon scanner never answers a Yu-Gi-Oh! card', async () => {
  const { identify } = await import('../server/scan.mjs');
  assert.equal(JSON.stringify(identify('Blue-Eyes White Dragon LOB-EN001', {}, {})).includes('ygo-'), false);
});

test('the Yu-Gi-Oh! reader: print code with OCR noise, name confirms, rarity left to pick', async () => {
  const { identifyYgo, readYgoCodes, scanYgoCandidates } = await import('../server/ygo-scan.mjs');
  assert.deepEqual(readYgoCodes('Blue-Eyes White Dragon  LOB-ENOO1  1st Edition'), ['LOB-EN001']);
  assert.deepEqual(readYgoCodes('L0B – E N001'.replace(' N', 'N')), ['LOB-EN001'], 'zero for O in the prefix, a long dash');
  assert.deepEqual(readYgoCodes('ATK/3000 DEF/2500'), []);
  const r = identifyYgo('Blue-Eyes White Dragon\nThis legendary dragon...\nLOB-EN001');
  assert.equal(r.certain.id, 'ygo-lob-en001');
  assert.deepEqual(r.certain.printings.map((p) => p.variant), ['Ultra Rare'], 'one rarity: that is the printing');
  const dm = identifyYgo('Dark Magician LOB-EN005');
  assert.equal(dm.certain.id, 'ygo-lob-en005');
  assert.equal(dm.certain.printings.length, 2, 'two rarities: the collector picks');
  const byName = identifyYgo('Blue-Eyes White Dragon');
  assert.equal(byName.certain, null, 'a name alone has several prints');
  assert.ok(byName.twins >= 1);
  assert.ok(scanYgoCandidates('lob-en001')[0].suggestion.id === 'ygo-lob-en001:UR:');
});

test('each game scans only inside itself: no Pokémon in Yu-Gi-Oh!, no Yu-Gi-Oh! in Pokémon', async () => {
  const { identifyYgo } = await import('../server/ygo-scan.mjs');
  const { identify } = await import('../server/scan.mjs');
  assert.equal(JSON.stringify(identifyYgo('Pikachu ENG 1')).includes('"e-1"'), false);
  assert.equal(identifyYgo('Pikachu 1').candidates.length, 0);
  assert.equal(JSON.stringify(identify('Dark Magician LOB-EN005', {}, {})).includes('ygo-'), false);
});

test('the daily TCGplayer refresh reads only linked groups and keeps the edition rule', async () => {
  const seen = [];
  const body = (url) => {
    seen.push(url);
    if (url.endsWith('last-updated.txt')) return '2026-11-30T20:06:01+0000';
    if (url.endsWith('/9/prices'))
      return JSON.stringify({ success: true, results: [{ productId: 501, subTypeName: 'Unlimited', marketPrice: 33 }, { productId: 999, subTypeName: 'Unlimited', marketPrice: 1 }] });
    throw Error('unexpected ' + url);
  };
  const fetchImpl = async (url) => ({ ok: true, status: 200, text: async () => body(url) });
  const r = await ygo.refreshYgoTcg({ fetchImpl, pause: 0 });
  assert.equal(r.observed, '2026-11-30T20:06:01.000Z');
  assert.equal(r.groups, 1, 'only group 9 has a linked product with a quote source');
  assert.equal(price('ygo-lob-en005:UR:', 'USD'), 33);
  assert.equal(one('SELECT count(*) n FROM ygo_tcg WHERE product_id=999').n, 0);
  assert.deepEqual(await ygo.refreshYgoTcg({ fetchImpl, pause: 0 }), { skipped: 'current' });
  assert.ok(seen.every((u) => u.startsWith('https://tcgcsv.com/')));
});

test('pruning keeps the latest price of each currency', () => {
  // LOB-EN001 has a Cardmarket (EUR) and a TCGplayer (USD) price; the newer USD row must not prune the EUR one.
  assert.equal(price('ygo-lob-en001:UR:', 'USD'), 150);
  ygo.saveYgoPrices({ created: '2026-12-03T01:00:00.000Z', prices: [], tcgCreated: '2026-12-03T02:00:00.000Z', tcg: [[505, '1st Edition', 151]] });
  assert.equal(price('ygo-lob-en001:UR:', 'USD'), 151);
  assert.equal(price('ygo-lob-en001:UR:', 'EUR'), 130, 'EUR kept');
  assert.equal(price('ygo-lob-001:UR:', 'EUR'), 130, 'an unfollowed printing keeps its latest EUR price too');
});
