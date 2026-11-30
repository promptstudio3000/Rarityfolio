// Card games stay apart outside the catalogue too (audit, step 5): goals, collectors' offers,
// trade matches and the daily value belong to the active game. The value history leaves out the
// short-lived price jumps of thinly traded printings (server/price-history.mjs steady).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'rf-game-scope-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { db, run, one, all, withLanguages, changeQuantity } = await import('../server/db.mjs');
const { upsertSet, importRows } = await import('../server/importer.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');
const { listings } = await import('../server/market.mjs');
const { steady, cardHistory, pragueDay } = await import('../server/price-history.mjs');
const { snapshot, portfolioHistory } = await import('../server/portfolio.mjs');
const src = 'https://example.test/fixture';
const inGame = (game, fn) => withLanguages(false, fn, game);
const call = (game, key, u, q = {}) => inGame(game, () => routes.get(key).fn({ u, q, b: {} }));
const day = (back) => new Date(Date.now() - back * 86400000).toISOString().slice(0, 10);
const P = 'me01-001:Normal:',
  M = 'mtg-tst-1:Normal:';
let me, other;
before(() => {
  upsertSet({ id: 'me01', code: 'MEG', name: 'Mega Evolution', series: 'Test', released: '2025-09-26', source: src });
  upsertSet({ id: 'mtg-tst', code: 'TST', name: 'Magic test set', series: 'Test', released: '2024-01-01', source: src });
  const card = (id, set_id, number) => ({ kind: 'card', id, set_id, number, name: id, source: src });
  const print = (id, card_id) => ({ kind: 'printing', id, card_id, variant: 'Normal', source: src });
  importRows('inventory', [card('me01-001', 'me01', '1'), card('mtg-tst-1', 'mtg-tst', '1'), print(P, 'me01-001'), print(M, 'mtg-tst-1')]);
  const user = (handle) => {
    const id = Number(run('INSERT INTO users(handle,password,visible) VALUES(?,?,1)', handle, 'x').lastInsertRowid);
    return { id, album: Number(run("INSERT INTO albums(user_id,name) VALUES(?,'Mix')", id).lastInsertRowid) };
  };
  me = user('scope-me');
  other = user('scope-other');
  for (const p of [P, M]) {
    changeQuantity(other.id, p, other.album, 2);
    run("INSERT INTO listings(user_id,printing_id,kind,qty) VALUES(?,?,'offer',1)", other.id, p);
    run("INSERT INTO listings(user_id,printing_id,kind,qty) VALUES(?,?,'want',1)", me.id, p);
  }
  changeQuantity(me.id, P, me.album, 1);
  changeQuantity(me.id, M, me.album, 3);
  run("INSERT INTO goals(user_id,name,set_id,mode,variants) VALUES(?,'Pokémon cíl','me01','cards','[]')", me.id);
  run("INSERT INTO goals(user_id,name,set_id,mode,variants) VALUES(?,'Magic cíl','mtg-tst','cards','[]')", me.id);
  run("INSERT INTO prices(printing_id,amount,currency,observed,source) VALUES(?,10,'USD',?,'test')", P, day(0));
  run("INSERT INTO prices(printing_id,amount,currency,observed,source) VALUES(?,4,'USD',?,'test')", M, day(0));
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('goals: every game lists its own', () => {
  assert.deepEqual(call('pokemon', 'GET goals', me.id).map((g) => g.name), ['Pokémon cíl']);
  assert.deepEqual(call('mtg', 'GET goals', me.id).map((g) => g.name), ['Magic cíl']);
  assert.deepEqual(call('ygo', 'GET goals', me.id), []);
});

test('offers, listings and matches hold cards of the active game only', () => {
  const offered = (game) => call(game, 'GET market-offers', me.id).people.flatMap((p) => p.offers.map((o) => o.printing));
  assert.deepEqual(offered('pokemon'), [P]);
  assert.deepEqual(offered('mtg'), [M]);
  assert.deepEqual(offered('op'), []);
  const hub = (game) => call(game, 'GET market-hub', me.id, { channel: 'p2p' });
  assert.ok(!JSON.stringify(hub('pokemon')).includes('mtg-tst'));
  assert.ok(!JSON.stringify(hub('mtg')).includes('me01-001'));
  // The marketplace links search the active game, not always Pokémon.
  const link = (game, id) => hub(game).platforms.find((p) => p.id === id).url;
  assert.match(link('pokemon', 'cardmarket'), /cardmarket\.com\/en\/Pokemon\//);
  assert.match(link('mtg', 'cardmarket'), /cardmarket\.com\/en\/Magic\//);
  assert.match(link('op', 'tcgplayer'), /productLineName=one-piece-card-game/);
  assert.ok(!link('ygo', 'ebay').includes('pokemon'));
  const listed = (game) => [...new Set(inGame(game, () => listings(me.id)).rows.map((r) => r.printing_id))];
  assert.deepEqual(listed('pokemon'), [P]);
  assert.deepEqual(listed('mtg'), [M]);
  const got = (game) => call(game, 'GET trade-matches', me.id).flatMap((m) => m.get.map((x) => x.printing));
  assert.deepEqual(got('pokemon'), [P]);
  assert.deepEqual(got('mtg'), [M]);
});

test('the daily value of one game does not overwrite another', () => {
  inGame('pokemon', () => snapshot(me.id));
  inGame('mtg', () => snapshot(me.id));
  const today = pragueDay();
  assert.equal(one('SELECT usd FROM portfolio_snapshots WHERE user_id=? AND day=?', me.id, today).usd, 10);
  assert.deepEqual(
    all('SELECT game,usd,copies FROM portfolio_game_snapshots WHERE user_id=? AND day=?', me.id, today).map((r) => ({ ...r })),
    [{ game: 'mtg', usd: 12, copies: 3 }],
  );
});

test('the value history is built per game', async () => {
  run("INSERT INTO meta VALUES('price-history-last',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", day(0));
  for (const [p, amount] of [[P, 10], [M, 4]]) run('INSERT INTO price_history(printing_id,day,amount) VALUES(?,?,?)', p, day(20), amount);
  // Both requests arrive together: neither may answer with the other game's series.
  const [pokemon, magic] = await Promise.all([
    inGame('pokemon', () => portfolioHistory(me.id, 'USD')),
    inGame('mtg', () => portfolioHistory(me.id, 'USD')),
  ]);
  assert.equal(pokemon.current.at(-1).usd, 10);
  assert.equal(magic.current.at(-1).usd, 12);
  assert.deepEqual(magic.actual.map((r) => r.usd), [12]);
  assert.deepEqual(pokemon.actual.map((r) => r.usd), [10]);
});

test('steady: a jump that comes back is dropped, a lasting market move stays', () => {
  const pts = (...rows) => rows.map(([back, amount]) => ({ day: day(back), amount }));
  const amounts = (rows) => steady(rows).map((r) => r.amount);
  // A thin market flipping between two prices.
  assert.deepEqual(amounts(pts([200, 300], [190, 10000], [180, 310], [170, 10000], [100, 400], [90, 9000], [60, 1000])), [300, 310, 400, 1000]);
  assert.deepEqual(amounts(pts([50, 100], [40, 20], [30, 110])), [100, 110], 'a dip comes back too');
  assert.deepEqual(amounts(pts([400, 10], [300, 50], [250, 52], [200, 48], [100, 12])), [10, 50, 52, 48, 12], 'months of trading at the new level: a real move');
  assert.deepEqual(amounts(pts([300, 10], [250, 60], [20, 11])), [10, 11], 'one stale price for months is not');
  assert.deepEqual(amounts(pts([30, 10], [5, 50])), [10, 50], 'still there at the end: the current price');
  assert.deepEqual(amounts(pts([30, 10], [20, 25], [10, 60])), [10, 25, 60], 'steps under three times stay');
  assert.deepEqual(amounts(pts([40, 250], [30, 9000], [10, 1000])), [250, 1000], 'an excursion that collapses is dropped even far from the old price');
  assert.deepEqual(steady([]), []);
});

test('card history shows the steady line', () => {
  for (const [back, amount] of [[15, 500], [10, 10]]) run('INSERT INTO price_history(printing_id,day,amount) VALUES(?,?,?)', P, day(back), amount);
  assert.deepEqual(cardHistory('me01-001').series[P].map((p) => p[1]), [10, 10, 10]);
});
