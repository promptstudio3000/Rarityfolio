// Coin scanner (server/coins-scan.mjs): only in a coin collection, the model's reading tidied
// (unsure fields dropped), matched against the offline coin catalogue; nothing saved.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'rf-coin-scan-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
process.env.OLLAMA_API_KEY = 'test';
const { db, run, one } = await import('../server/db.mjs');
const { routes } = await import('../server/v2/index.mjs').then(() => import('../server/v2/routes.mjs'));
const { scanCoin, tidyCoin, matchCoins, formFrom } = await import('../server/coins-scan.mjs');

const call = (key, u, b = {}, q = {}) => routes.get(key).fn({ u, b, q });
// A tiny valid JPEG header padded past the 1 000-byte minimum.
const jpeg = 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2000)]).toString('base64');
const reply = (obj) => async (url, init) => {
  reply.last = JSON.parse(init.body);
  return new Response(JSON.stringify({ message: { content: JSON.stringify(obj) } }), { status: 200 });
};
let ann, coins, pins;
before(() => {
  ann = Number(run("INSERT INTO users(handle,password,visible) VALUES('ann','x',1)").lastInsertRowid);
  run('INSERT INTO ai_consent(user_id) VALUES(?)', ann);
  coins = call('POST collections', ann, { name: 'Mince', preset: 'coins' }).id;
  pins = call('POST collections', ann, { name: 'Odznaky', preset: 'pins' }).id;
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('unsure fields are dropped and haléře become crowns', () => {
  const r = tidyCoin({ country: 'Czech Republic', country_code: 'cz', denomination: 50, unit: 'haléřů', year: 1993, material: 'Bronze', confidence: { country: 0.9, denomination: 0.9, year: 0.3 } });
  assert.equal(r.code, 'CZ');
  assert.equal(r.value, 0.5);
  assert.equal(r.currency, 'CZK');
  assert.equal(r.year, null, 'a year read with 0.3 stays empty');
  assert.equal(r.material, 'bronze', 'the scanner keeps the English name');
  assert.equal(tidyCoin({ material: 'Cupronickel' }).material, 'copper-nickel');
  assert.equal(tidyCoin({ denomination: 2, unit: 'EURO', country_code: 'LT', confidence: { country: 1, denomination: 1 } }).currency, 'EUR');
});

test('a read coin is matched in the catalogue and turned into form fields', () => {
  const read = tidyCoin({ country_code: 'CZ', denomination: 200, unit: 'Kč', year: 1993, commemorative: true, motif: 'Constitution of the Czech Republic', legend: 'ÚSTAVA ČESKÉ REPUBLIKY', confidence: { country: 1, denomination: 1, year: 1 } });
  const m = matchCoins(read);
  assert.equal(m[0].ref, 'cnb:200-1993');
  const form = formFrom(read, 'cs');
  assert.equal(form.country, 'Česko');
  assert.equal(form.face_unit, 'Kč');
  assert.equal(form.year_from, 1993);
  assert.match(form.note, /Opis: ÚSTAVA/);
  const en = formFrom(read);
  assert.equal(en.country, 'Czechia', 'English is the default');
  assert.match(en.note, /Legend: ÚSTAVA/);
  assert.equal(formFrom(read, 'de').country, 'Tschechien', 'other languages through Intl');
});

test('the material lands in the language of the collection\'s Material field', () => {
  const read = tidyCoin({ country_code: 'US', denomination: 1, unit: 'dollar', material: 'silver', confidence: { country: 1, denomination: 1 } });
  assert.equal(formFrom(read, 'en', ['silver', 'gold']).f_material, 'silver');
  assert.equal(formFrom(read, 'cs', ['stříbro', 'zlato']).f_material, 'stříbro');
  assert.equal(formFrom(read, 'en', null).f_material, 'silver');
});

test('scan: only in a coin collection, both photos to the model, a card is "not a coin"', async () => {
  await assert.rejects(scanCoin(ann, { space: pins, front: jpeg }, { fetchImpl: reply({}) }), /not_a_coin_collection/);
  const r = await scanCoin(ann, { space: coins, front: jpeg, back: jpeg }, {
    fetchImpl: reply({ is_coin: true, country_code: 'LT', denomination: 2, unit: 'EURO', year: 2024, commemorative: true, motif: 'straw garden', confidence: { country: 0.9, denomination: 0.95, year: 0.9 } }),
  });
  assert.equal(reply.last.messages[1].images.length, 2);
  assert.equal(r.status, 'choose');
  assert.ok(r.candidates[0].ref.startsWith('ecb:2024-LT-'));
  assert.equal(r.form.country, 'Lithuania');
  const card = await scanCoin(ann, { space: coins, front: jpeg }, { fetchImpl: reply({ is_coin: false, what_else: 'card' }) });
  assert.equal(card.status, 'not_coin');
  assert.equal(card.candidates.length, 0);
  assert.equal(one('SELECT count(*) n FROM items WHERE user_id=?', ann).n, 0, 'the scanner saves nothing');
});

test('the AI coin reader requires member auth and AI consent, and is limited to 20/h', async () => {
  assert.equal(routes.get('POST coins/scan').auth, 'member');
  const ben = Number(run("INSERT INTO users(handle,password,visible) VALUES('ben','x',1)").lastInsertRowid);
  const sp = call('POST collections', ben, { name: 'Mince', preset: 'coins' }).id;
  const ok = reply({ is_coin: false, what_else: 'other' });
  await assert.rejects(scanCoin(ben, { space: sp, front: jpeg }, { fetchImpl: ok }), /ai_consent_required/);
  run('INSERT INTO ai_consent(user_id) VALUES(?)', ben);
  for (let i = 0; i < 20; i++) await scanCoin(ben, { space: sp, front: jpeg }, { fetchImpl: ok });
  await assert.rejects(scanCoin(ben, { space: sp, front: jpeg }, { fetchImpl: ok }), /try_later/);
});
