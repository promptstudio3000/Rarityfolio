// The dashboard's "Dnes" block (server/today.mjs): what rose in my collection and the goal closest
// to completion, always inside the active game.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'rarityfolio-today-'));
process.env.RARITYFOLIO_DB = join(dir, 'test.sqlite');
process.env.RARITYFOLIO_GAMES = 'mtg';

const { run, one, withLanguages } = await import('../server/db.mjs');
const { risers, nearestGoal, today } = await import('../server/today.mjs');
const { portfolioSummary } = await import('../server/portfolio.mjs');

const day = (back) => new Date(Date.now() - back * 86400000).toISOString().slice(0, 10);
const u = Number(run("INSERT INTO users(handle,password) VALUES('today-tester','x')").lastInsertRowid);
const album = Number(run("INSERT INTO albums(user_id,name) VALUES(?,'Hlavní')", u).lastInsertRowid);
run("INSERT INTO variants(id) VALUES('Normal') ON CONFLICT DO NOTHING");
function card(set, n, name) {
  const id = set + '-' + n;
  run("INSERT INTO cards(id,set_id,number,name,rarity,type,source) VALUES(?,?,?,?,'Rare','Pokemon','test')", id, set, String(n), name);
  run("INSERT INTO printings(id,card_id,variant,edition,lang,source) VALUES(?,?,'Normal','','en','test')", id + ':Normal:', id);
  return id + ':Normal:';
}
const hold = (printing, qty) => run('INSERT INTO holdings(user_id,printing_id,album_id,qty,updated) VALUES(?,?,?,?,?)', u, printing, album, qty, day(0));
const history = (printing, ...points) => {
  for (const [back, amount] of points) run('INSERT INTO price_history(printing_id,day,amount) VALUES(?,?,?)', printing, day(back), amount);
};
run("INSERT INTO sets(id,code,name,series,released,source) VALUES('tt','TT','Today Set','Test','2025-01-01','test')");
run("INSERT INTO sets(id,code,name,series,released,source) VALUES('mtg-tt','MTT','Magic Today','Magic','2025-01-01','test')");
const [rose, flat, cheap, late] = [card('tt', 1, 'Rose'), card('tt', 2, 'Flat'), card('tt', 3, 'Cheap'), card('tt', 4, 'Late')];
card('tt', 5, 'Missing');
const magic = card('mtg-tt', 1, 'Magic Riser');
card('mtg-tt', 2, 'Magic Missing');
hold(rose, 2);
hold(flat, 1);
hold(cheap, 1);
hold(late, 1);
hold(magic, 1);
history(rose, [40, 10], [10, 20]); // valid 30 days ago: 10, now 20
history(flat, [40, 100], [5, 103]); // under the 5 % step
history(cheap, [40, 0.5], [5, 2]); // under one dollar 30 days ago
history(late, [12, 50], [3, 60]); // its history starts inside the window
history(magic, [40, 5], [2, 50]);
run("INSERT INTO meta VALUES('price-history-last',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", day(0));
const goal = (name, set) => run("INSERT INTO goals(user_id,name,set_id,mode,variants) VALUES(?,?,?,'cards','[]')", u, name, set);
goal('Pokémon cíl', 'tt');
goal('Magic cíl', 'mtg-tt');
const inMagic = (fn) => withLanguages(false, fn, 'mtg');

test('risers: own printings that rose in 30 days, the biggest gain in money first', () => {
  const rows = risers(u);
  assert.deepEqual(rows.map((r) => r.name), ['Rose', 'Late']);
  assert.equal(rows[0].base_usd, 10);
  assert.equal(rows[0].now_usd, 20);
  assert.equal(rows[0].pct, 1);
  assert.equal(rows[0].qty, 2);
  assert.equal(rows[1].base_usd, 50); // counted from the first known point
});

test('risers and goals stay inside the active game', () => {
  assert.deepEqual(inMagic(() => risers(u)).map((r) => r.name), ['Magic Riser']);
  assert.equal(nearestGoal(u).name, 'Pokémon cíl');
  assert.deepEqual([nearestGoal(u).owned, nearestGoal(u).total], [4, 5]);
  assert.equal(inMagic(() => nearestGoal(u)).name, 'Magic cíl');
});

test('a finished goal is left out; the block reports no offers for a newcomer', () => {
  hold(card('mtg-tt', 3, 'Third'), 1);
  run("INSERT INTO sets(id,code,name,series,released,source) VALUES('done','DN','Done','Test','2025-01-01','test')");
  hold(card('done', 1, 'Only'), 1);
  goal('Hotovo', 'done');
  assert.equal(nearestGoal(u).name, 'Pokémon cíl');
  const block = today(u, { member: true });
  assert.equal(block.alerts, 0);
  assert.equal(block.traders, 0);
  assert.equal(block.days, 30);
  assert.equal(block.risers.length, 2);
});

test('the dashboard summary carries the small chart once the series is ready', async () => {
  assert.equal(portfolioSummary(u, 'USD').spark, null); // the series is built in the background
  let spark = null;
  for (let i = 0; i < 60 && !spark; i++) {
    await new Promise((done) => setTimeout(done, 50));
    spark = portfolioSummary(u, 'USD').spark;
  }
  assert.ok(Array.isArray(spark) && spark.length > 1 && spark.length <= 30);
  assert.ok(spark.at(-1) > spark[0]);
});
