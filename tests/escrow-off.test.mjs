// With RARITYFOLIO_ESCROW unset (the App Store default) only in-person and shipping protection
// exist: escrow modes are refused and the NEAR Testnet routes are not mounted.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'rf-escrow-off-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
delete process.env.RARITYFOLIO_ESCROW;
delete process.env.POKELANDIA_ESCROW;

const { db, run, changeQuantity } = await import('../server/db.mjs');
const { upsertSet, importRows } = await import('../server/importer.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');
const { escrowEnabled, activeModes } = await import('../server/v2/trade-escrow.mjs');

const src = 'https://example.test/fixture';
const call = (key, u, b = {}, q = {}) => routes.get(key).fn({ u, b, q });
let ash, misty;

before(() => {
  upsertSet({ id: 'set1', code: 'TST', name: 'Test', series: 'T', released: '2026-01-01', source: src });
  const rows = [];
  for (const id of ['c1', 'c2']) {
    rows.push({ kind: 'card', id, set_id: 'set1', number: id.slice(1), name: id, image: `https://images.example.test/${id}.webp`, source: src });
    rows.push({ kind: 'printing', id: `${id}:N`, card_id: id, variant: 'Normal', lang: 'en', source: src });
  }
  importRows('fixture', rows);
  ash = Number(run("INSERT INTO users(handle,password,visible) VALUES('ash','hash',1)").lastInsertRowid);
  misty = Number(run("INSERT INTO users(handle,password,visible) VALUES('misty','hash',1)").lastInsertRowid);
  const a = Number(run("INSERT INTO albums(user_id,name) VALUES(?,'A')", ash).lastInsertRowid);
  const m = Number(run("INSERT INTO albums(user_id,name) VALUES(?,'M')", misty).lastInsertRowid);
  changeQuantity(ash, 'c1:N', a, 3);
  changeQuantity(misty, 'c2:N', m, 3);
  run("INSERT INTO listings(user_id,printing_id,kind,qty) VALUES(?,'c2:N','offer',2)", misty);
});

after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

const propose = (protection) =>
  call('POST trade', ash, { partner: misty, give: [{ printing: 'c1:N', qty: 1 }], want: [{ printing: 'c2:N', qty: 1 }], protection });

test('escrow is off by default and only direct and tracked modes are offered', () => {
  assert.equal(escrowEnabled(), false);
  assert.deepEqual(activeModes(), ['direct', 'tracked']);
  const c = call('GET trade-compose', ash, {}, { partner: String(misty) });
  assert.deepEqual(c.protectionModes, ['direct', 'tracked']);
});

test('proposing or switching to an escrow mode is refused', () => {
  assert.throws(() => propose('escrow_near'), { message: 'protection_unavailable' });
  assert.throws(() => propose('escrow_card'), { message: 'protection_unavailable' });

  const { id } = propose('tracked');
  const d = call('GET trade', ash, {}, { id });
  assert.equal(d.protection.mode, 'tracked');
  assert.deepEqual(d.protection.modes, ['direct', 'tracked']);
  assert.throws(() => call('POST trade-protection', ash, { id, action: 'set_mode', mode: 'escrow_near' }), {
    message: 'protection_unavailable',
  });
  const back = call('POST trade-protection', ash, { id, action: 'set_mode', mode: 'direct' });
  assert.equal(back.protection.mode, 'direct');
});

test('NEAR Testnet routes are not mounted', () => {
  assert.equal(routes.has('GET near/status'), false);
  assert.equal(routes.has('POST near/verify-tx'), false);
});
