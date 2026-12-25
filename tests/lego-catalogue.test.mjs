// LEGO sets without an API key: the offline catalogue (server/lego-catalogue.mjs, built by
// scripts/lego-catalog.mjs from Rebrickable's downloads), the box reader's match, the box's
// barcode, and an item saved from its photos alone (server/collections.mjs UNTITLED).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'rf-lego-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
delete process.env.REBRICKABLE_API_KEY;
const { db, run, one } = await import('../server/db.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');
const { parseCsv, buildCatalogue, IMAGES } = await import('../scripts/lego-catalog.mjs');
const { catalogue, searchLegoSets, matchLegoText, setByNumber, setView, themeName } = await import('../server/lego-catalogue.mjs');
const { lookupLegoSet, lookupLegoBarcode, learnLegoBarcode } = await import('../server/lego.mjs');
const { UNTITLED } = await import('../server/collections.mjs');
const { pieceCount } = await import('../public/label-parse.js');

const call = (key, u, b = {}, q = {}) => routes.get(key).fn({ u, b, q });
let ann, ben, lego;
before(() => {
  const user = (h) => Number(run("INSERT INTO users(handle,password,visible) VALUES(?,'x',1)", h).lastInsertRowid);
  ann = user('ann');
  ben = user('ben');
  lego = call('POST collections', ann, { name: 'LEGO', preset: 'lego', lang: 'cs' }).id;
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

// A small catalogue of its own, so the tests do not depend on what Rebrickable lists this week.
const tables = {
  sets: parseCsv(
    [
      'set_num,name,year,theme_id,num_parts,img_url',
      `10258-1,London Bus,2017,673,1686,${IMAGES}10258-1/17200.jpg`,
      `40220-1,London Bus,2016,22,118,${IMAGES}40220-1/1.jpg`,
      `75192-1,Millennium Falcon,2017,171,7541,${IMAGES}75192-1/30881.jpg`,
      '2017-1,"Bricks, ""Special"" Offer",1987,22,40,',
      '1686-1,Old Pirate Raft,1994,22,60,',
      `0011-2,Town Mini-Figures,1979,22,12,${IMAGES}0011-2/3318.jpg`,
      `21341-1,Hocus Pocus,2023,576,2316,${IMAGES}21341-1/5.jpg`,
    ].join('\n') + '\n',
  ),
  themes: parseCsv('id,name,parent_id\n22,Creator,\n673,Creator Expert,22\n158,Star Wars,\n171,Ultimate Collector Series,158\n576,Ideas,\n'),
  inventories: parseCsv('id,version,set_num\n1,1,75192-1\n2,2,75192-1\n3,1,10258-1\n'),
  minifigs: parseCsv('inventory_id,fig_num,quantity\n1,fig-1,2\n2,fig-1,4\n2,fig-2,6\n'),
};
const file = pathToFileURL(join(dir, 'lego.json.gz'));
writeFileSync(file, gzipSync(JSON.stringify(buildCatalogue(tables, '2026-12-25T00:00:00Z'))));
const small = catalogue(file);

test('the build reads quoted CSV, counts minifigures of the newest inventory and shortens image addresses', () => {
  const raw = buildCatalogue(tables, 'now');
  const row = (num) => raw.sets.find((s) => s[0] === num);
  assert.deepEqual(row('75192-1'), ['75192-1', 'Millennium Falcon', 2017, 171, 7541, 10, '75192-1/30881.jpg']);
  assert.equal(row('2017-1')[1], 'Bricks, "Special" Offer');
  assert.equal(row('10258-1')[5], 0, 'an inventory without figures is zero');
  assert.equal(row('40220-1')[5], null, 'no inventory: unknown');
  assert.equal(row('2017-1')[6], null);
  assert.deepEqual(raw.themes[673], ['Creator Expert', 22]);
});

test('a set by its number: the first version by default, another version by its suffix', () => {
  assert.equal(setByNumber('10258', small).num, '10258-1');
  assert.equal(setByNumber('10258-1', small).name, 'London Bus');
  assert.equal(setByNumber('0011', small).num, '0011-2', 'the only version there is');
  assert.equal(setByNumber('99999', small), null);
  assert.equal(setByNumber('10258; DROP', small), null);
  const v = setView(setByNumber('75192', small), small);
  assert.deepEqual(
    { n: v.set_number, t: v.title, y: v.year, p: v.pieces, m: v.minifigs, th: v.theme, img: v.image, url: v.url },
    { n: '75192', t: 'Millennium Falcon', y: 2017, p: 7541, m: 10, th: 'Star Wars › Ultimate Collector Series', img: IMAGES + '75192-1/30881.jpg', url: 'https://rebrickable.com/sets/75192-1/' },
  );
  assert.equal(setView(setByNumber('0011', small), small).set_number, '0011-2', 'another version keeps its suffix');
  assert.equal(themeName(small, 673), 'Creator Expert', 'a sub-theme that names its parent stands alone');
});

test('search: by number, by name, by both; the bigger set first among equals', () => {
  assert.deepEqual(searchLegoSets({ q: '10258' }, small).sets.map((s) => s.set_number), ['10258']);
  assert.deepEqual(searchLegoSets({ q: 'london bus' }, small).sets.map((s) => s.set_number), ['10258', '40220']);
  assert.deepEqual(searchLegoSets({ q: 'bus 2016' }, small).sets.map((s) => s.set_number), ['40220']);
  assert.equal(searchLegoSets({ q: 'Falcón' }, small).sets[0].title, 'Millennium Falcon', 'accents and case do not matter');
  assert.equal(searchLegoSets({ q: 'star wars' }, small).sets[0].set_number, '75192', 'the theme is searched too');
  assert.equal(searchLegoSets({ q: '102' }, small).total, 1, 'the start of a number');
  assert.deepEqual(searchLegoSets({ q: 'x' }, small), { total: 0, sets: [] });
  assert.equal(searchLegoSets({ q: 'zámek' }, small).total, 0);
});

test('the box reader: a number counts with what else the box shows; weak guesses are not offered', () => {
  const m = (x) => matchLegoText(x, small).sets.map((s) => [s.set_number, s.sure]);
  // The set number, its name, its piece count and the year: sure, and the year or the piece count
  // that are also old set numbers (2017, 1686) do not win.
  assert.deepEqual(m({ numbers: ['10258', '1686', '2017', '16'], words: ['LONDON', 'BUS', 'Creator'], pieces: 1686 }), [['10258', true]]);
  // The number alone: offered, not filled in unasked.
  assert.deepEqual(m({ numbers: ['10258'], words: [] }), [['10258', false]]);
  // A bare year or piece count that is an old set's number, and nothing else: nothing.
  assert.deepEqual(m({ numbers: ['2017', '1686'], words: ['ana', 'ge'], pieces: 1686 }), []);
  // No number fits, but the piece count and a word of the name do: offered.
  assert.deepEqual(m({ numbers: ['2316'], words: ['Hocus'], pieces: 2316 }), [['21341', false]]);
  assert.deepEqual(m({ numbers: ['7541'], words: ['Star', 'Wars'], pieces: 7541 }), [['75192', false]]);
  assert.deepEqual(m({ numbers: [], words: ['London', 'Bus'] }), []);
});

test('"pes" is how the reader often sees "pcs"', () => {
  assert.equal(pieceCount('18+ 2516 pes'), 2516);
  assert.equal(pieceCount('1686 pcs/pzs'), 1686);
});

test('the shipped catalogue knows today\'s sets and answers without an API key', async () => {
  assert.ok(catalogue().sets.length > 20000, 'data/lego-catalog.json.gz is there');
  const r = await lookupLegoSet('10258', { fetchImpl: () => assert.fail('no request for a set the catalogue has') });
  assert.equal(r.set.title, 'London Bus');
  assert.equal(r.set.pieces, 1686);
  assert.match(r.set.image, /^https:\/\/cdn\.rebrickable\.com\/media\/sets\/10258-1\//);
  // A number nobody has: no set, and the form can tell it apart from "cannot look anything up".
  const none = await lookupLegoSet('999002', { fetchImpl: () => assert.fail('no key, no request') });
  assert.equal(none.set, null);
  assert.equal(none.configured, true);
  assert.equal(call('GET lego/catalog', ann, {}, { q: 'london bus', limit: '2' }).sets.length, 2);
  assert.equal(call('POST lookup/lego/box', ann, { numbers: ['10258', '1686'], words: ['London', 'Bus'], pieces: 1686 }).sets[0].sure, true);
});

test('the box\'s barcode: unknown at first, learned once its set is picked, the most named set wins', async () => {
  const none = async () => new Response('{}', { status: 404 });
  const code = '5702016617399';
  assert.equal((await lookupLegoBarcode(code, { fetchImpl: none })).set, null);
  assert.throws(() => learnLegoBarcode(ann, '123', '10258-1'), /invalid_barcode/);
  assert.throws(() => learnLegoBarcode(ann, code, '999002'), /invalid_set_number/);
  learnLegoBarcode(ann, code, '40220-1');
  assert.equal((await lookupLegoBarcode(code, { fetchImpl: none })).set.set_number, '40220');
  // Ann corrects herself (one vote each), Ben agrees with the correction.
  learnLegoBarcode(ann, '5 702016 617399', '10258-1');
  learnLegoBarcode(ben, code, '10258');
  const r = await lookupLegoBarcode(code, { fetchImpl: () => assert.fail('a learned code asks nobody') });
  assert.equal(r.set.set_number, '10258');
  assert.equal(r.source, 'collectors');
  assert.deepEqual(JSON.parse(one("SELECT data FROM catalog_refs WHERE source='lego-ean' AND external_id=?", code).data).votes, { '10258-1': [ann, ben] });
  // A product database that names the set in its title is believed only when the name agrees.
  const product = (name) => async () => new Response(JSON.stringify({ status: 1, product: { product_name: name, brands: 'LEGO' } }), { status: 200 });
  const hit = await lookupLegoBarcode('5702016912487', { fetchImpl: product('LEGO Creator Expert 10258 London Bus') });
  assert.equal(hit.set?.set_number, '10258');
  const miss = await lookupLegoBarcode('5702015869935', { fetchImpl: product('Building toy 10258') });
  assert.equal(miss.set, null, 'a number without the name is not enough');
  // The route: guests cannot teach (auth member), a member can.
  assert.equal(routes.get('POST lookup/lego/barcode').auth, 'member');
});

test('the LEGO template keeps the box\'s barcode in a field', () => {
  const f = call('GET collection', ann, {}, { sp: lego }).fields.find((x) => x.type === 'barcode');
  assert.equal(f.key, 'code');
  assert.equal(f.label, 'Čárový kód');
});

test('an item saved from its photos alone waits for its name', () => {
  // Without saying so, an empty title is still refused.
  assert.throws(() => call('POST items', ann, { space: lego, title: '' }), /invalid_text/);
  const it = call('POST items', ann, { space: lego, title: '', untitled: '1' });
  assert.equal(it.title, UNTITLED);
  assert.equal(it.todo, true);
  assert.deepEqual(it.ai_fields, [{ key: 'title', source: 'placeholder' }]);
  const named = call('POST items', ann, { space: lego, title: 'Named', untitled: '1' });
  assert.equal(named.todo, false, 'a title wins over the flag');
  // The list marks it, the filter finds it, the collection counts it.
  const list = call('GET items', ann, {}, { sp: lego });
  assert.deepEqual(list.items.map((x) => [x.title, x.todo]).sort(), [['Named', 0], [UNTITLED, 1]]);
  assert.deepEqual(call('GET items', ann, {}, { sp: lego, todo: '1' }).items.map((x) => x.id), [it.id]);
  assert.equal(call('GET collection', ann, {}, { sp: lego }).todo, 1);
  // Other fields can be filled while it waits, also when the form sends the empty title again.
  assert.equal(call('POST items', ann, { id: it.id, f_set_number: '10258' }).todo, true);
  const again = call('POST items', ann, { id: it.id, title: '', note: 'z burzy' });
  assert.equal(again.todo, true);
  assert.equal(again.title, UNTITLED);
  // A name ends the wait; after that an empty title is refused as for any item.
  const done = call('POST items', ann, { id: it.id, title: 'London Bus' });
  assert.equal(done.todo, false);
  assert.deepEqual(done.ai_fields, []);
  assert.equal(done.fields.set_number, '10258');
  assert.throws(() => call('POST items', ann, { id: it.id, title: '' }), /invalid_text/);
  assert.equal(call('GET collection', ann, {}, { sp: lego }).todo, 0);
});
