// Limits around the own-collection scanners (server/lookup-quota.mjs, migration 37) and which
// AI service may see a photo (server/vision-ai.mjs).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'rf-scan-limits-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
delete process.env.RARITYFOLIO_VISION_PROVIDER;
delete process.env.RARITYFOLIO_UPCITEMDB;

const { db, run, one } = await import('../server/db.mjs');
const { lookupLimit, resetLookupLimit, spendDaily, spendUserDay } = await import('../server/lookup-quota.mjs');
const { activeVisionProvider, visionJson } = await import('../server/vision-ai.mjs');
const { lookupBarcode } = await import('../server/products-lookup.mjs');

let ann;
before(() => {
  ann = Number(run("INSERT INTO users(handle,password,visible) VALUES('ann','x',1)").lastInsertRowid);
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('migration 37 creates the quota tables', () => {
  const names = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name);
  assert.ok(names.includes('api_daily_quota'));
  assert.ok(names.includes('api_user_day'));
  assert.ok(!names.includes('nature_user_day'));
});

test('a member asks the catalogues at most 40 times in 10 minutes', () => {
  resetLookupLimit();
  const t0 = Date.parse('2026-12-01T10:00:00Z');
  for (let i = 0; i < 40; i++) lookupLimit(ann, t0 + i);
  assert.throws(() => lookupLimit(ann, t0 + 41), /try_later/);
  // Ten minutes later there is room again; another member was never limited.
  lookupLimit(ann, t0 + 6e5 + 100);
  lookupLimit(ann + 1, t0 + 50);
  resetLookupLimit();
});

test('daily allowances: per service for the server, per member for paid recognisers', () => {
  const day = new Date('2026-12-01T10:00:00Z');
  assert.equal(spendDaily('test-api', 2, day), true);
  assert.equal(spendDaily('test-api', 2, day), true);
  assert.equal(spendDaily('test-api', 2, day), false);
  assert.equal(spendDaily('test-api', 2, new Date('2026-12-02T00:00:01Z')), true);

  spendUserDay(ann, 'nature', 1, day);
  assert.throws(() => spendUserDay(ann, 'nature', 1, day), /try_later/);
  spendUserDay(ann, 'brickognize', 1, day);
  // The rows go with the account.
  run('DELETE FROM users WHERE id=?', ann);
  assert.equal(one('SELECT count(*) n FROM api_user_day WHERE user_id=?', ann).n, 0);
  ann = Number(run("INSERT INTO users(handle,password,visible) VALUES('ann2','x',1)").lastInsertRowid);
});

test('UPCitemdb (a trial endpoint) is asked only when switched on', async () => {
  const asked = [];
  const fetchImpl = async (url) => {
    asked.push(String(url));
    return new Response(JSON.stringify({ status: 0 }), { status: 200 });
  };
  const r = await lookupBarcode('4006381333931', { fetchImpl });
  assert.equal(r.product, null);
  assert.ok(asked.length >= 2 && !asked.some((u) => u.includes('upcitemdb')));
});

test('photos go to Ollama only, unless the server names another AI service', async () => {
  const saved = { ...process.env };
  try {
    delete process.env.OLLAMA_API_KEY;
    process.env.GEMINI_API_KEY = 'g-secret';
    process.env.OPENROUTER_API_KEY = 'o-secret';
    assert.equal(activeVisionProvider(), null, 'a Gemini or OpenRouter key alone never switches the service');
    process.env.OLLAMA_API_KEY = 'k';
    assert.equal(activeVisionProvider(), 'ollama');

    process.env.RARITYFOLIO_VISION_PROVIDER = 'openrouter';
    assert.equal(activeVisionProvider(), null, 'OpenRouter needs a model chosen on purpose');
    process.env.OPENROUTER_VISION_MODEL = 'some/vision-model';
    assert.equal(activeVisionProvider(), 'openrouter');

    process.env.RARITYFOLIO_VISION_PROVIDER = 'gemini';
    let seen = null;
    const out = await visionJson('sys', 'prompt', ['AAAA'], {
      fetchImpl: async (url, init) => {
        seen = { url: String(url), headers: init.headers };
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }] }), { status: 200 });
      },
    });
    assert.deepEqual(out, { ok: true });
    assert.ok(!seen.url.includes('g-secret'), 'the key never goes in the address');
    assert.equal(seen.headers['x-goog-api-key'], 'g-secret');
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
});
