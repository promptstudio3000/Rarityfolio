// Japanese cards are hidden until switched on in Profile → Settings (23. 11. 2026): the
// switch itself (public/ui.js jpOn/setJp) and what the Japanese screens render while it is off.
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
const calls = [];
globalThis.fetch = async (url) => {
  calls.push(String(url));
  const body = String(url).includes('search-all') ? { query: 'x', species: [], en: [], jp: [{ id: 'SV2a-006', name: 'リザードン', set: 'SV2a', number: '006', variants: ['normal'], owned: {}, setName: 'Pokémon Card 151' }] } : [{ id: 'SV2a-025', name: 'ピカチュウ', set: 'SV2a', number: '025', variants: ['normal'], owned: {}, setName: '151' }];
  return { ok: true, status: 200, json: async () => body };
};
const ui = await import('../public/ui.js');
const jp = await import('../public/v2-jp.js');
ui.state.lang = 'cs';

beforeEach(() => {
  store.clear();
  calls.length = 0;
});

test('Japanese cards are off by default and the switch is kept in this browser', () => {
  assert.equal(ui.jpOn(), false);
  ui.setJp(true);
  assert.equal(store.get('poke-jp'), '1');
  assert.equal(ui.jpOn(), true);
  ui.setJp(false);
  assert.equal(store.has('poke-jp'), false);
  assert.equal(ui.jpOn(), false);
});

test('a Japanese page opened while off asks to switch them on instead of rendering nothing', () => {
  const html = jp.jpOffView();
  assert.match(html, /Japonské karty máš vypnuté/);
  assert.match(html, /data-action="set-jp"[^>]*data-value="on"/);
});

test('search shows Japanese cards in their own group after English ones, off or on', async () => {
  const off = await jp.searchView({ q: 'glurak' });
  assert.doesNotMatch(calls.at(-1), /jp=0/);
  assert.match(off, /Anglický katalog[\s\S]*Japonské karty[\s\S]*data-jp="SV2a-006"/);
  assert.match(off, /data-action="set-jp"/, 'off: a note with the switch');
  assert.match(off, /href="#card\?id=ja-SV2a-006"/, 'the card opens in the main catalogue');
  ui.setJp(true);
  const on = await jp.searchView({ q: 'glurak' });
  assert.match(on, /data-jp="SV2a-006"/);
  assert.doesNotMatch(on, /data-action="set-jp"/);
});

test('every API request says whether Japanese cards are on', async () => {
  const seen = [];
  const plain = globalThis.fetch;
  globalThis.fetch = async (url, init) => (seen.push(init.headers?.['X-Pokelandia-Jp'] || null), { ok: true, status: 200, json: async () => ({}), headers: new Map() });
  try {
    await ui.api('sets');
    ui.setJp(true);
    await ui.api('sets');
    await ui.api('v2/jp-holding', { card: 'x' });
    assert.deepEqual(seen, [null, '1', '1']);
  } finally {
    globalThis.fetch = plain;
  }
});

test('the species page gets no Japanese section (and no request) while off', async () => {
  assert.equal(await jp.jpSpeciesSection(25), '');
  assert.equal(calls.length, 0);
  ui.setJp(true);
  assert.match(await jp.jpSpeciesSection(25), /data-jp="SV2a-025"/);
});
