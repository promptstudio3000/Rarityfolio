// Numista details by N# (server/numista.mjs): cache in catalog_refs, a monthly budget, a daily cap
// per collector, no call without a click, photos only when allowed. The key never leaves the server.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'rf-numista-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
process.env.RARITYFOLIO_NUMISTA_KEY = 'test-key';
process.env.RARITYFOLIO_NUMISTA_MONTHLY = '3';
const { db, run, one } = await import('../server/db.mjs');
await import('../server/v2/index.mjs');
const { numistaType, publicView, usage } = await import('../server/numista.mjs');

const SAMPLE = {
  id: 30681, title: '200 Korun (Emil Holub)', issuer: { code: 'republique_tcheque', name: 'Czech Republic' }, min_year: 2002, max_year: 2002,
  value: { text: '200 Korun', numeric_value: 200, currency: { full_name: 'Koruna (1993-date)' } }, composition: { text: 'Silver (.900)' }, weight: 13, size: 31,
  obverse: { lettering: 'ČESKÁ REPUBLIKA 200 KČ', picture: 'https://en.numista.com/p/214-original.jpg', thumbnail: 'https://en.numista.com/p/214-180.jpg', picture_copyright: 'Belremi' },
  reverse: { lettering: 'EMIL HOLUB 1902-2002' }, references: [{ catalogue: { code: 'KM' }, number: '56' }],
};
const calls = [];
const fake = async (url, init) => {
  calls.push({ url, key: init.headers['Numista-API-Key'] });
  return new Response(JSON.stringify({ ...SAMPLE, id: Number(url.match(/types\/(\d+)/)[1]) }), { status: 200 });
};
let ann;
before(() => {
  ann = Number(run("INSERT INTO users(handle,password,visible) VALUES('ann','x',1)").lastInsertRowid);
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('nothing is asked without a click; one call fills the cache for everyone', async () => {
  assert.deepEqual(await numistaType(ann, 30681, { fetchImpl: fake }), { type: null, cached: false });
  assert.equal(calls.length, 0);
  const r = await numistaType(ann, 30681, { fetch: true, fetchImpl: fake });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].key, 'test-key');
  assert.equal(r.type.composition, 'Silver (.900)');
  assert.deepEqual(r.type.references, ['KM 56']);
  assert.equal(r.type.obverse.copyright, 'Belremi');
  const again = await numistaType(ann, 30681, { fetch: true, fetchImpl: fake });
  assert.equal(again.cached, true);
  assert.equal(calls.length, 1, 'a cached type costs no call');
  assert.ok(one("SELECT 1 FROM catalog_refs WHERE source='numista' AND external_id='30681'"));
});

test('photos stay out until allowed; the monthly budget stops calls', async () => {
  const t = (await numistaType(ann, 30681)).type;
  assert.equal(publicView(t).obverse.thumbnail, null);
  process.env.RARITYFOLIO_NUMISTA_IMAGES = 'on';
  assert.match(publicView(t).obverse.thumbnail, /214-180/);
  delete process.env.RARITYFOLIO_NUMISTA_IMAGES;
  await numistaType(ann, 2, { fetch: true, fetchImpl: fake });
  await numistaType(ann, 3, { fetch: true, fetchImpl: fake });
  assert.equal(usage().left, 0);
  await assert.rejects(numistaType(ann, 4, { fetch: true, fetchImpl: fake }), /numista_budget/);
  assert.equal(calls.length, 3);
});
