// A ČNB fixing older than a week keeps converting (marked stale) instead of dropping every
// converted amount, and an outage of the ČNB service keeps the last known fixing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'rf-fx-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { convertFx, refreshFx, usableFx, freshFx } = await import('../server/cnb-fx.mjs');
const { currentFx, refreshCurrentFx, savedFxFile } = await import('../server/fx-store.mjs');

const snap = (date, eur = 25, usd = 22) => ({
  base: 'CZK',
  date,
  order: 1,
  source: 'https://api.cnb.cz/cnbapi/exrates/daily?date=' + date + '&lang=EN',
  rates: { EUR: { amount: 1, rate: eur }, USD: { amount: 1, rate: usd } },
});
const at = (day) => new Date(day + 'T12:00:00Z');
const down = async () => {
  throw Error('offline');
};
const cnb = (date, eur, usd) => async () => ({
  ok: true,
  json: async () => ({
    rates: [
      { validFor: date, order: 2, currencyCode: 'EUR', amount: 1, rate: eur },
      { validFor: date, order: 2, currencyCode: 'USD', amount: 1, rate: usd },
    ],
  }),
});

test('an old fixing still converts and says it is stale', () => {
  const old = snap('2026-10-01');
  const fresh = convertFx(10, 'USD', 'CZK', old, at('2026-10-03'));
  assert.equal(fresh.amount, 220);
  assert.equal(fresh.stale, false);
  const stale = convertFx(10, 'USD', 'CZK', old, at('2026-11-30'));
  assert.equal(stale.amount, 220);
  assert.equal(stale.stale, true);
  assert.equal(stale.date, '2026-10-01');
  assert.ok(usableFx(old, at('2026-11-30')) && !freshFx(old, at('2026-11-30')));
  // A fixing from the future or a broken one is still refused.
  assert.equal(convertFx(10, 'USD', 'CZK', old, at('2026-09-30')), null);
  assert.equal(convertFx(10, 'USD', 'CZK', { ...old, base: 'EUR' }, at('2026-10-02')), null);
});

test('an outage keeps the last known fixing however old', async () => {
  const old = snap('2026-10-01');
  assert.equal(await refreshFx(old, { now: at('2026-11-30'), fetchImpl: down }), old);
  const next = await refreshFx(old, { now: at('2026-11-30'), fetchImpl: cnb('2026-11-30', 24.3, 21.1) });
  assert.equal(next.date, '2026-11-30');
  // An older answer never replaces a newer fixing.
  const newer = snap('2026-11-29');
  assert.equal(await refreshFx(newer, { now: at('2026-11-30'), fetchImpl: cnb('2026-11-20', 24, 21) }), newer);
});

test('the store saves each new fixing next to the database', async () => {
  const shipped = JSON.parse(readFileSync(new URL('../data/fixing.json', import.meta.url), 'utf8'));
  assert.equal(currentFx().date, shipped.date);
  assert.equal(existsSync(savedFxFile), false);
  const now = new Date();
  const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Prague' }).format(now);
  await refreshCurrentFx({ now, fetchImpl: cnb(day, 24.3, 21.1) });
  assert.equal(currentFx().date, day);
  assert.equal(JSON.parse(readFileSync(savedFxFile, 'utf8')).date, day);
  await refreshCurrentFx({ now, fetchImpl: down });
  assert.equal(currentFx().date, day);
});
