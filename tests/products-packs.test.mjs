import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, readFileSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
const dir = mkdtempSync(join(tmpdir(), 'poke-prod-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
process.env.RARITYFOLIO_DATA = dir;
copyFileSync(new URL('../data/fixing.json', import.meta.url), join(dir, 'fixing.json'));
const { parseLine, parseContents } = await import('../scripts/product-contents.mjs');
const { db, one, run, changeQuantity } = await import('../server/db.mjs');
const { upsertSet, importRows } = await import('../server/importer.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');
const { wilson, THRESHOLD } = await import('../server/v2/packstats.mjs');
const { expansionSet, promoCard } = await import('../server/v2/products.mjs');

const src = 'https://example.test/fixture';
const call = (key, u, q = {}, b = {}) => routes.get(key).fn({ u, q, b });
let users = [];
before(() => {
  upsertSet({ id: 'sv2', code: 'PAL', name: 'Paldea Evolved', series: 'Scarlet & Violet', released: '2023-06-09', source: src });
  upsertSet({ id: 'svp', code: 'SVP', name: 'SVP Black Star Promos', series: 'Scarlet & Violet', released: '2023-01-01', source: src });
  upsertSet({ id: 'go', code: 'PGO', name: 'Pokémon GO', series: 'Sword & Shield', released: '2022-07-01', source: src });
  importRows('fixture', [
    { kind: 'card', id: 'sv2-1', set_id: 'sv2', number: '1', name: 'Pineco', rarity: 'Common', source: src },
    { kind: 'printing', id: 'sv2-1:N', card_id: 'sv2-1', variant: 'Normal', source: src },
    { kind: 'card', id: 'sv2-2', set_id: 'sv2', number: '2', name: 'Forretress ex', rarity: 'Double Rare', source: src },
    { kind: 'printing', id: 'sv2-2:H', card_id: 'sv2-2', variant: 'Holo', source: src },
    { kind: 'card', id: 'svp-45', set_id: 'svp', number: '45', name: 'Tinkaton-GX', source: src },
    { kind: 'printing', id: 'svp-45:H', card_id: 'svp-45', variant: 'Holo', source: src },
  ]);
  run("INSERT INTO prices(printing_id,amount,currency,observed,source) VALUES('sv2-2:H',4,'USD','2026-11-20',?)", src);
  run(
    "INSERT INTO products(id,name,kind,set_id,image,released,source,details) VALUES('tcg-1','Paldea Evolved Elite Trainer Box','Elite Trainer Box','sv2',NULL,'2023-06-09',?,?)",
    src,
    JSON.stringify({ contents: [], packs: [], guaranteed: [], contents_status: 'unknown' }),
  );
  writeFileSync(
    join(dir, 'product-extra.json.gz'),
    gzipSync(
      JSON.stringify({
        products: {
          'tcg-1': {
            released: '2023-06-09',
            source: 'https://www.tcgplayer.com/product/1',
            contents: parseContents(
              'The box includes:<br>• 9 Pokémon TCG: Scarlet & Violet—Paldea Evolved booster packs<br>• 1 full-art foil promo card featuring Tinkaton GX<br>• 65 card sleeves<br>• 45 Pokémon TCG Energy cards<br>• A code card for Pokémon TCG Live<br>',
            ),
          },
        },
      }),
    ),
  );
  for (let i = 0; i < 6; i++) users.push(Number(run('INSERT INTO users(handle,password) VALUES(?,?)', 'opener' + i, 'x').lastInsertRowid));
  for (const u of users) run("INSERT INTO albums(user_id,name) VALUES(?,'A')", u);
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('contents lines become facts', () => {
  assert.deepEqual(parseLine('• 11 Pokémon TCG: Mega Evolution—Phantasmal Flames booster packs'), { kind: 'packs', count: 11, expansion: 'Mega Evolution—Phantasmal Flames', text: '11 Pokémon TCG: Mega Evolution—Phantasmal Flames booster packs' });
  const promo = parseLine('1 full-art foil promo card featuring Charcadet with a Pokémon Center logo');
  assert.deepEqual([promo.kind, promo.names, promo.stamp], ['promo', ['Charcadet'], 'Pokémon Center logo']);
  assert.deepEqual(parseLine('3 foil promo cards featuring Sprigatito, Fuecoco, and Quaxly').names, ['Sprigatito', 'Fuecoco', 'Quaxly']);
  const choice = parseLine('1 foil promo card featuring Deoxys V or Zeraora V');
  assert.deepEqual([choice.names, choice.choice], [['Deoxys V', 'Zeraora V'], true]);
  assert.deepEqual(parseLine('1 foil promo card featuring Pikachu (SM86)').names, ['Pikachu']);
  assert.equal(parseLine('65 card sleeves').kind, 'sleeves');
  assert.equal(parseLine('A code card for Pokémon TCG Live').kind, 'code');
  assert.deepEqual(parseLine('1 60-card ready-to-play deck'), { kind: 'deck', count: 1, cards: 60, text: '1 60-card ready-to-play deck' });
  assert.deepEqual(parseLine('3 Diglett'), { kind: 'card', count: 3, name: 'Diglett', text: '3 Diglett' });
  assert.equal(parseContents('Intro text<br>• 2 coins<br>more text').length, 1, 'only the bullet list is kept');
});

test('expansions and promo names resolve to catalogue sets and printings', () => {
  assert.equal(expansionSet('Scarlet & Violet—Paldea Evolved')?.id, 'sv2');
  assert.equal(expansionSet('Sun & Moon - Paldea Evolved')?.id, 'sv2');
  assert.equal(expansionSet('GO')?.id, 'go');
  assert.equal(expansionSet('additional Pokémon TCG'), null);
  assert.deepEqual(promoCard('Tinkaton GX', { released: '2023-06-09' }), { card_id: 'svp-45', printing_id: 'svp-45:H', variant: 'Holo', match: 'promo' });
  assert.equal(promoCard('Shiny Tinkaton-GX')?.card_id, 'svp-45');
  assert.equal(promoCard('Tinkaton GX', { released: '2020-01-01' }), null, 'a promo from the future is not inside');
});

test('product page: packs with set progress and chase cards, promo linked, accessories listed', () => {
  const u = users[0];
  changeQuantity(u, 'sv2-1:N', one('SELECT id FROM albums WHERE user_id=?', u).id, 1);
  const p = call('GET product-info', u, { id: 'tcg-1' });
  assert.equal(p.packs.length, 1);
  assert.deepEqual([p.packs[0].set.id, p.packs[0].count, p.packs[0].owned, p.packs[0].total], ['sv2', 9, 1, 2]);
  assert.deepEqual(p.packs[0].chase.map((c) => c.id), ['sv2-2']);
  assert.deepEqual([p.promos[0].card_id, p.promos[0].owned, p.promos[0].card.name], ['svp-45', 0, 'Tinkaton-GX']);
  assert.deepEqual(p.items.map((x) => x.kind), ['sleeves', 'energy', 'code']);
  assert.equal(p.lines.length, 5);
  assert.throws(() => call('GET product-info', u, { id: 'nope' }), /product_not_found/);
});

test('Wilson interval matches the textbook values', () => {
  const w = wilson(5, 50);
  assert.equal(Math.round(w.low * 10000), 435);
  assert.equal(Math.round(w.high * 10000), 2136);
  assert.equal(wilson(0, 0), null);
  assert.equal(wilson(0, 10).low, 0);
});

test('community odds appear only from 30 complete shared packs by 5 collectors', () => {
  // Five openers log 6 complete packs each: every pack has a Pineco, every third a Forretress ex.
  let n = 0;
  const open = (u, hit, complete = true) => {
    const album = one('SELECT id FROM albums WHERE user_id=?', u).id;
    const id = Number(run('INSERT INTO opened_packs(user_id,album_id,closed) VALUES(?,?,CURRENT_TIMESTAMP)', u, album).lastInsertRowid);
    run('INSERT INTO pack_pulls VALUES(?,?,?,?,1)', u, id, 'k' + n++, 'sv2-1:N');
    if (hit) run('INSERT INTO pack_pulls VALUES(?,?,?,?,1)', u, id, 'k' + n++, 'sv2-2:H');
    call('POST pack-meta', u, {}, { pack: id, set: 'sv2', complete });
    return id;
  };
  for (const u of users.slice(0, 4)) for (let i = 0; i < 6; i++) open(u, i % 3 === 0);
  for (const u of users.slice(0, 5)) call('POST pack-consent', u, {}, { share: true });
  let s = call('GET pack-stats', users[0], { set: 'sv2' });
  assert.deepEqual([s.community.packs, s.community.users, s.community.enough], [24, 4, false]);
  assert.equal(s.community.classes.length, 0, 'nothing shown below the threshold');
  assert.equal(s.mine.packs, 6);
  assert.equal(s.mine.classes.find((c) => c.rarity === 'Double Rare').packs, 2);
  for (let i = 0; i < 6; i++) open(users[4], i % 3 === 0);
  open(users[5], true); // no consent: never counted
  open(users[0], true, false); // incomplete: never counted
  s = call('GET pack-stats', users[0], { set: 'sv2' });
  assert.deepEqual([s.community.packs, s.community.users, s.community.enough], [THRESHOLD.packs, THRESHOLD.users, true]);
  const dr = s.community.classes.find((c) => c.rarity === 'Double Rare');
  assert.deepEqual([dr.packs, dr.oneIn], [10, 3]);
  assert.ok(dr.low < 1 / 3 && dr.high > 1 / 3);
  // Someone else's pack cannot be relabelled.
  assert.throws(() => call('POST pack-meta', users[1], {}, { pack: 1, set: 'sv2', complete: true }), /pack_not_found/);
  const o = call('GET pack-stats', users[0]);
  assert.equal(o.consent, true);
  assert.ok(o.sets.some((x) => x.id === 'sv2' && x.community === 30));
});
