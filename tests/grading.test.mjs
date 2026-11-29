import { test, before, after } from 'node:test';
import './fx-clock.mjs';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'poke-grade-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
process.env.RARITYFOLIO_DATA = dir;
delete process.env.PSA_TOKEN;
copyFileSync(new URL('../data/grading-prices.json', import.meta.url), join(dir, 'grading-prices.json'));
const { db, one, run, changeQuantity } = await import('../server/db.mjs');
const { upsertSet, importRows } = await import('../server/importer.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');
const { psaTransport, normalisePsa, LIMITS, gradingPrices } = await import('../server/v2/grading.mjs');
const { gradingCalc, serviceWarnings } = await import('../public/v2-grading-math.js');

const src = 'https://example.test/fixture';
const call = (key, u, q = {}, b = {}) => routes.get(key).fn({ u, q, b, user: one('SELECT * FROM users WHERE id=?', u), req: { headers: {} } });
let u, other, admin;
// A fake PSA: answers by certificate number, counts calls.
let calls = 0;
const answers = {
  '12345678': {
    IsValidRequest: true,
    ServerMessage: 'Request successful',
    PSACert: { CertNumber: '12345678', SpecID: 1, Year: '2022', Brand: 'POKEMON SWORD & SHIELD BRILLIANT STARS', Category: 'TCG CARDS', CardNumber: '018', Subject: 'CHARIZARD VSTAR', Variety: '', CardGrade: 'GEM MT 10', GradeDescription: 'GEM MINT 10', LabelType: 'LighthouseLabel', TotalPopulation: 1234, PopulationHigher: 0 },
  },
  '99999999': { IsValidRequest: true, ServerMessage: 'No data found' },
};
psaTransport.fetch = async (url, init) => {
  calls++;
  assert.match(init.headers.Authorization, /^bearer tok_/);
  const cert = url.split('/').pop();
  const body = answers[cert] || (cert === '00001' ? { IsValidRequest: false, ServerMessage: 'Invalid CertNo' } : { IsValidRequest: true, ServerMessage: 'No data found' });
  return new Response(JSON.stringify(body), { status: 200 });
};

before(() => {
  upsertSet({ id: 'swsh9', code: 'BRS', name: 'Brilliant Stars', series: 'Sword & Shield', released: '2022-02-25', source: src });
  upsertSet({ id: 'swsh12', code: 'SIT', name: 'Silver Tempest', series: 'Sword & Shield', released: '2022-11-11', source: src });
  importRows('fixture', [
    { kind: 'card', id: 'swsh9-18', set_id: 'swsh9', number: '18', name: 'Charizard VSTAR', source: src },
    { kind: 'printing', id: 'swsh9-18:H', card_id: 'swsh9-18', variant: 'Holo', source: src },
    { kind: 'card', id: 'swsh12-18', set_id: 'swsh12', number: '18', name: 'Charizard V', source: src },
    { kind: 'printing', id: 'swsh12-18:H', card_id: 'swsh12-18', variant: 'Holo', source: src },
    { kind: 'card', id: 'swsh12-19', set_id: 'swsh12', number: '19', name: 'Pikachu', source: src },
    { kind: 'card', id: 'swsh10-18', set_id: 'swsh12', number: '18', name: 'Hisuian Lilligant VSTAR', source: src },
    { kind: 'printing', id: 'swsh10-18:H', card_id: 'swsh10-18', variant: 'Holo', source: src },
    { kind: 'printing', id: 'swsh12-19:N', card_id: 'swsh12-19', variant: 'Normal', source: src },
  ]);
  run("INSERT INTO prices(printing_id,amount,currency,observed,source) VALUES('swsh9-18:H',20,'USD','2026-11-20',?)", src);
  u = Number(run("INSERT INTO users(handle,password) VALUES('blaine','x')").lastInsertRowid);
  other = Number(run("INSERT INTO users(handle,password) VALUES('sabrina','x')").lastInsertRowid);
  admin = Number(run("INSERT INTO users(handle,password) VALUES('oak','x')").lastInsertRowid);
  run('INSERT INTO admins(user_id) VALUES(?)', admin);
  const album = Number(run("INSERT INTO albums(user_id,name) VALUES(?,'A')", u).lastInsertRowid);
  changeQuantity(u, 'swsh9-18:H', album, 1);
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('the price list in data/ is valid, sourced and converts to CZK', () => {
  const list = gradingPrices();
  assert.ok(list.services.length >= 10);
  assert.ok(list.services.every((s) => s.sources.length && s.turnaround?.cs && ['official', 'third-party'].includes(s.status)));
  const r = call('GET grading', u, { card: 'swsh9-18' });
  const psa = r.services.find((s) => s.id === 'psa-eu-standard');
  // fixing.json: 1 EUR = 24.47 CZK; GBP through the stored ČNB rate.
  assert.equal(psa.value, Math.round(49.99 * 24.47 * 100) / 100);
  assert.equal(psa.max, Math.round(900 * 24.47 * 100) / 100);
  const ace = r.services.find((s) => s.id === 'ace-basic');
  assert.equal(ace.value, Math.round(18 * list.fx.GBP.rate * 100) / 100);
  assert.equal(ace.min_cards, 20);
  const p = r.card.printings[0];
  assert.equal(p.owned, 1);
  assert.equal(p.value, Math.round(20 * 22.262 * 100) / 100);
  assert.throws(() => call('GET grading', u, { card: 'nope' }), /card_not_found/);
});

test('without a token the lookup is "unavailable" and costs nothing', async () => {
  const s = call('GET psa-status', u);
  assert.equal(s.available, false);
  assert.equal(s.token, undefined, 'only admins see token state');
  const r = await call('GET psa-cert', u, { cert: '12345678' });
  assert.equal(r.available, false);
  assert.equal(r.verify, 'https://www.psacard.com/cert/12345678');
  assert.equal(calls, 0);
  await assert.rejects(() => call('GET psa-cert', u, { cert: '12ab' }), /invalid_cert/);
});

test('only an admin sets the token and never reads it back', () => {
  assert.equal(routes.get('POST psa-token').auth, 'admin');
  assert.throws(() => call('POST psa-token', admin, {}, { token: 'short' }), /invalid_token/);
  const s = call('POST psa-token', admin, {}, { token: 'tok_' + 'x'.repeat(40) + 'abcd' });
  assert.deepEqual(s.token, { set: true, source: 'app', hint: '…abcd' });
  assert.ok(!JSON.stringify(s).includes('xxxxxxxx'));
  assert.equal(call('GET psa-status', u).available, true);
});

test('a certificate fills grade, population and the matching catalogue printing; repeats are cached', async () => {
  const r = await call('GET psa-cert', u, { cert: '1234 5678' });
  assert.equal(r.found, true);
  assert.equal(r.info.grade, '10');
  assert.equal(r.info.subject, 'CHARIZARD VSTAR');
  assert.equal(r.info.population, 1234);
  assert.equal(r.candidates[0].id, 'swsh9-18', 'Brilliant Stars #18 beats Silver Tempest #18');
  assert.equal(r.candidates[0].suggested, 'swsh9-18:H');
  assert.equal(r.candidates[0].printings[0].owned, 1);
  assert.ok(!r.candidates.some((c) => c.id === 'swsh12-19'));
  assert.ok(!r.candidates.some((c) => c.id === 'swsh10-18'), 'a shared VSTAR suffix is not a match');
  assert.equal(calls, 1);
  assert.equal(r.quota.left, LIMITS.user - 1);
  const again = await call('GET psa-cert', other, { cert: '12345678' });
  assert.equal(again.cached, true);
  assert.equal(calls, 1, 'cached answers cost no call');
  assert.equal(again.quota.mine, 0);
  // Unknown certificates are remembered for a day; invalid ones are rejected.
  assert.equal((await call('GET psa-cert', u, { cert: '99999999' })).found, false);
  assert.equal((await call('GET psa-cert', u, { cert: '99999999' })).found, false);
  assert.equal(calls, 2);
  await assert.rejects(() => call('GET psa-cert', u, { cert: '00001' }), /invalid_cert/);
  assert.equal(calls, 3);
  // Once saved through the V1 endpoint the lookup says so.
  run("INSERT INTO grades(user_id,printing_id,company,grade,certificate) VALUES(?,?,?,?,?)", u, 'swsh9-18:H', 'PSA', '10', '12345678');
  assert.ok((await call('GET psa-cert', u, { cert: '12345678' })).saved);
});

test('daily quotas: 10 calls per user, 90 for the whole app', async () => {
  for (let i = 0; i < LIMITS.user - 3; i++) await call('GET psa-cert', u, { cert: String(20000000 + i) });
  await assert.rejects(() => call('GET psa-cert', u, { cert: '30000000' }), /quota_user/);
  const day = new Date().toISOString().slice(0, 10);
  run("UPDATE api_quota SET used=? WHERE day=? AND scope='psa'", LIMITS.total, day);
  await assert.rejects(() => call('GET psa-cert', other, { cert: '30000001' }), /quota_total/);
  // Cached certificates still work when the budget is gone.
  assert.equal((await call('GET psa-cert', other, { cert: '12345678' })).found, true);
});

test('PSA labels parse into a grade', () => {
  const g = (CardGrade) => normalisePsa('1', { PSACert: { CardGrade } }).grade;
  assert.equal(g('GEM MT 10'), '10');
  assert.equal(g('NM-MT+ 8.5'), '8.5');
  assert.equal(g('MINT 9 (OC)'), '9');
  assert.equal(g('AUTHENTIC'), 'A');
  assert.equal(normalisePsa('1', {}).grade, null);
});

test('calculator: break-even price, needed odds, verdict and warnings', () => {
  // Raw 1000, fee 1200, shipping 400 split over 4 cards → cost 1300, base 2300.
  const r = gradingCalc({ raw: 1000, fee: 1200, shipping: 400, cards: 4, p10: 0.5 });
  assert.equal(r.cost, 1300);
  assert.equal(r.needV10, 3600); // 0.5·v10 + 0.5·1000 = 2300
  assert.equal(r.verdict, null);
  const yes = gradingCalc({ raw: 1000, fee: 1200, shipping: 400, cards: 4, p10: 0.5, v10: 5000 });
  assert.equal(yes.expected, 3000);
  assert.equal(yes.profit, 700);
  assert.equal(yes.verdict, 'yes');
  assert.equal(yes.needP10, 0.325); // (2300-1000)/(5000-1000)
  assert.equal(gradingCalc({ raw: 1000, fee: 1200, p10: 0.5, v10: 3400 }).verdict, 'close');
  assert.equal(gradingCalc({ raw: 1000, fee: 1200, p10: 0.1, v10: 3000 }).verdict, 'no');
  // A 9 that sells above raw + cost pays even without a 10.
  assert.equal(gradingCalc({ raw: 100, fee: 50, v9: 400, v10: 900, p10: 0.2 }).needP10, 0);
  assert.equal(gradingCalc({ raw: 100, fee: 50, p10: 0 }).needV10, null);
  const svc = { max: 1000, min_cards: 20, shipping: null };
  assert.deepEqual(serviceWarnings(svc, { v10: 1500, raw: 100, cards: 1 }), ['over_max', 'min_cards', 'shipping_unknown']);
  assert.deepEqual(serviceWarnings({ max: null, shipping: { amount: 1 } }, { v10: 99999, raw: 1, cards: 1 }), []);
});
