// Numista search (server/numista.mjs) for coins the offline catalogue lacks: only on a click, one call
// per new query, cached for everyone, a daily cap for the whole app within the monthly budget.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'rf-numista-q-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
process.env.RARITYFOLIO_NUMISTA_KEY = 'test-key';
process.env.RARITYFOLIO_NUMISTA_SEARCH_DAY = '2';
const { db, run } = await import('../server/db.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');
const { numistaSearch, searchKey } = await import('../server/numista.mjs');

const calls = [];
const fake = async (url) => {
  calls.push(url);
  return new Response(JSON.stringify({
    count: 2,
    types: [
      { id: 1492, title: '¼ Dollar "Washington Quarter"', issuer: { code: 'etats-unis', name: 'United States' }, min_year: 1932, max_year: 1964 },
      { id: 5400, title: '¼ Dollar "Delaware"', issuer: { code: 'etats-unis', name: 'United States' }, min_year: 1999, max_year: 1999 },
    ],
  }), { status: 200 });
};
const call = (key, u, q) => routes.get(key).fn({ u, b: {}, q });
let ann;
before(() => {
  ann = Number(run("INSERT INTO users(handle,password,visible) VALUES('ann','x',1)").lastInsertRowid);
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('no call without a click; one call per query, then the cache for everyone', async () => {
  assert.equal(searchKey('  Quarter   DOLLAR Délaware! '), 'quarter dollar delaware');
  assert.deepEqual(await numistaSearch(ann, 'quarter dollar', { fetchImpl: fake }), { coins: [], total: 0, cached: false });
  assert.equal(calls.length, 0);
  const r = await numistaSearch(ann, 'Quarter Dollar', { fetch: true, fetchImpl: fake });
  assert.equal(calls.length, 1);
  assert.match(calls[0], /types\?q=quarter\+dollar&category=coin/);
  assert.equal(r.coins[0].issuer, 'United States');
  const again = await numistaSearch(ann, 'quarter  dollar', { fetch: true, fetchImpl: fake });
  assert.equal(again.cached, true);
  assert.equal(calls.length, 1, 'a cached query costs no call');
  const view = await call('GET coins/numista/search', ann, { q: 'quarter dollar' });
  assert.equal(view.coins[1].ref, 'numista:5400');
  assert.equal(view.coins[1].year, 1999, 'one year → the year of the item');
  assert.equal(view.coins[0].year, null);
  assert.equal(call('GET coins/coin', ann, { ref: 'numista:5400' }).coin.numista, 5400, 'an item linked by N# keeps its Numista box');
});

test('the app asks Numista at most N new queries a day', async () => {
  await numistaSearch(ann, 'penny', { fetch: true, fetchImpl: fake });
  await assert.rejects(numistaSearch(ann, 'franken', { fetch: true, fetchImpl: fake }), /try_later/);
  assert.equal(calls.length, 2);
  await assert.rejects(numistaSearch(ann, 'ab', { fetch: true, fetchImpl: fake }), /query_too_short/);
});
