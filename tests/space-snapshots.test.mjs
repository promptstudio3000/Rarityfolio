// The value history of own collections (server/collections.mjs): one point per collection and
// Prague day in space_snapshots, written by the daily job (snapshotSpaces, server/main.mjs) and when
// the Hodnota screen opens, only for registered accounts; shown in the chosen currency.
import { fixingNow } from './fx-clock.mjs';
import { test, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'rf-space-snap-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { db, run, all } = await import('../server/db.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');
const { snapshotSpaces } = await import('../server/collections.mjs');
const { pragueDay } = await import('../server/price-history.mjs');
const call = (key, u, b = {}, q = {}) => routes.get(key).fn({ u, b, q });
const value = (u, sp, currency = 'CZK') => call('GET collection/value', u, {}, { sp, currency });
const points = (sp) => all('SELECT day,amount,items FROM space_snapshots WHERE space_id=? ORDER BY day', sp).map((h) => [h.day, h.amount, h.items]);
let member, guest;
before(() => {
  member = Number(run("INSERT INTO users(handle,password) VALUES('snap','x')").lastInsertRowid);
  guest = Number(run("INSERT INTO users(handle) VALUES('guest')").lastInsertRowid);
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('the daily job writes one point per collection and day; a second run the same day updates it', () => {
  const sp = call('POST collections', member, { name: 'Odznaky', preset: 'pins' }).id;
  snapshotSpaces('2026-11-27');
  assert.deepEqual(points(sp), [], 'an empty collection starts no history');
  call('POST items', member, { space: sp, title: 'A', qty: 2, est_amount: 100, est_currency: 'CZK' });
  snapshotSpaces('2026-11-28');
  call('POST items', member, { space: sp, title: 'B', est_amount: 50, est_currency: 'CZK' });
  snapshotSpaces('2026-11-29');
  snapshotSpaces('2026-11-29');
  assert.deepEqual(points(sp), [
    ['2026-11-28', 200, 1],
    ['2026-11-29', 250, 2],
  ]);
});

test('opening Hodnota stores today (Prague day) and shows the history in the chosen currency', () => {
  const sp = call('POST collections', member, { name: 'Mince', preset: 'coins' }).id;
  call('POST items', member, { space: sp, title: 'Pamětní 200 Kč', est_amount: 250, est_currency: 'CZK' });
  const today = pragueDay(fixingNow);
  const czk = value(member, sp);
  assert.deepEqual(czk.history.map((h) => [h.day, h.amount, h.currency]), [[today, 250, 'CZK']]);
  const eur = value(member, sp, 'EUR');
  assert.equal(eur.history.length, 1, 'the same day is updated, not added');
  assert.equal(eur.history[0].currency, 'EUR');
  assert.equal(eur.history[0].amount, eur.amount, "today's point equals the value shown");
  assert.ok(eur.amount > 5 && eur.amount < 15, '250 Kč is about 10 €');
  assert.deepEqual(points(sp), [[today, 250, 1]], 'stored in CZK whatever currency is shown');
});

test('a guest account keeps no history; it starts once the account is registered', () => {
  const sp = call('POST collections', guest, { name: 'Pohlednice', preset: 'postcards' }).id;
  call('POST items', guest, { space: sp, title: 'Praha', est_amount: 20, est_currency: 'CZK' });
  value(guest, sp);
  snapshotSpaces('2026-11-29');
  assert.deepEqual(points(sp), []);
  run("UPDATE users SET password='x' WHERE id=?", guest);
  assert.equal(value(guest, sp).history.length, 1);
});

test('without a fresh ČNB rate the day keeps its last full point, not a sum without the € items', () => {
  const sp = call('POST collections', member, { name: 'Euro', preset: 'coins' }).id;
  call('POST items', member, { space: sp, title: '2 € SK', est_amount: 4, est_currency: 'EUR' });
  call('POST items', member, { space: sp, title: '50 Kč', est_amount: 60, est_currency: 'CZK' });
  value(member, sp);
  const [[day, full]] = points(sp);
  assert.ok(full > 150, 'both items counted: ' + full);
  mock.timers.setTime(fixingNow.getTime() + 30 * 864e5); // the fixing is now a month old
  const later = pragueDay();
  const v = value(member, sp);
  assert.equal(v.unconverted, 1);
  assert.deepEqual(points(sp), [[day, full, 2]], 'no partial point for ' + later);
  mock.timers.setTime(fixingNow.getTime());
});
