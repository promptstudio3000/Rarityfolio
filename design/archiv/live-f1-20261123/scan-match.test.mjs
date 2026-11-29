// The visual scanner bridge: decisions of the Python service mapped to the scanner's shape.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'poke-scan-match-'));
process.env.POKELANDIA_DB = join(dir, 'db.sqlite');
process.env.POKELANDIA_DATA = dir;
writeFileSync(join(dir, 'set-totals.json'), JSON.stringify({ totals: { 'sm-a': 102 } }));
const { run, one, changeQuantity, albumFor } = await import('../server/db.mjs');
const { importRows, upsertSet } = await import('../server/importer.mjs');
const { scanMatch } = await import('../server/scan-match.mjs');

const src = 'https://example.test/scan-match';
upsertSet({ id: 'sm-a', code: 'SMA', name: 'Match Set', series: 'Test', released: '2000-01-01', source: src });
importRows('scan-match-test', [
  { kind: 'card', id: 'sm-a-1', set_id: 'sm-a', number: '1', name: 'Alpha', source: src + '/1' },
  { kind: 'card', id: 'sm-a-2', set_id: 'sm-a', number: '2', name: 'Beta', source: src + '/2' },
  { kind: 'printing', id: 'sm-a-1:Holo:', card_id: 'sm-a-1', variant: 'Holo', edition: '', source: src + '/1h' },
  { kind: 'printing', id: 'sm-a-2:Normal:', card_id: 'sm-a-2', variant: 'Normal', edition: '', source: src + '/2n' },
]);
run("INSERT INTO users(handle,password) VALUES('Matcher','x:y')");
const u = one("SELECT id FROM users WHERE handle='Matcher'").id;
run("INSERT INTO albums(user_id,name) VALUES(?,'A')", u);
changeQuantity(u, 'sm-a-1:Holo:', albumFor(u), 2);
run("INSERT INTO prices(printing_id,amount,currency,observed,source) VALUES('sm-a-1:Holo:',12.5,'USD','2026-11-21T00:00:00Z',?)", src);

const photo = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2000)]).toString('base64');
const service = (body, status = 200) => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, crop: init.headers['X-Crop'], bytes: init.body.length });
    return new Response(JSON.stringify(body), { status });
  };
  return { calls, fetchImpl };
};

test('a sure picture match becomes a certain card with owned copies and a price', async () => {
  const s = service({ decision: 'auto', card: 'sm-a-1', why: 'picture', candidates: [['sm-a-1', 0.95], ['sm-a-2', 0.7]], read: { text: '1/102' } });
  const r = await scanMatch(u, { image: photo, crop: true }, { fetchImpl: s.fetchImpl });
  assert.equal(r.status, 'certain');
  assert.equal(r.card, 'sm-a-1');
  assert.equal(r.via, 'model');
  assert.equal(r.candidates[0].owned, 2);
  assert.deepEqual({ ...r.candidates[0].price }, { amount: 12.5, currency: 'USD' });
  assert.equal(s.calls[0].crop, '1');
  assert.ok(s.calls[0].url.endsWith('/match'));
});

test('choose and none keep the user in charge; a down service is a clear error', async () => {
  const choose = await scanMatch(u, { image: photo }, { fetchImpl: service({ decision: 'choose', choices: ['sm-a-2', 'sm-a-1', 'unknown-id'], why: 'twins' }).fetchImpl });
  assert.equal(choose.status, 'choose');
  assert.equal(choose.card, null);
  assert.deepEqual(choose.candidates.map((c) => c.id), ['sm-a-2', 'sm-a-1']);
  const none = await scanMatch(u, { image: photo }, { fetchImpl: service({ decision: 'none', why: 'no known card' }).fetchImpl });
  assert.equal(none.status, 'none');
  await assert.rejects(scanMatch(u, { image: photo }, { fetchImpl: service({}, 500).fetchImpl }), /scan_model_unavailable/);
  await assert.rejects(scanMatch(u, { image: 'bm90' }, { fetchImpl: service({}).fetchImpl }), /invalid_image/);
});
