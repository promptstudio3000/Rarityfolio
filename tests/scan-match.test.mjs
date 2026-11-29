// The visual scanner bridge: decisions of the Python service mapped to the scanner's shape.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'poke-scan-match-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
process.env.RARITYFOLIO_DATA = dir;
writeFileSync(join(dir, 'set-totals.json'), JSON.stringify({ totals: { 'sm-a': 102 } }));
const { run, one, changeQuantity, albumFor } = await import('../server/db.mjs');
const { importRows, upsertSet } = await import('../server/importer.mjs');
const { scanMatch, scanFrame } = await import('../server/scan-match.mjs');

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
    calls.push({ url, crop: init.headers['X-Crop'], quads: init.headers['X-Quads'], number: init.headers['X-Number'], bytes: init.body.length });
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

// Live view (23. 11. 2026): every card of a frame, then several identified from one frame.
const quad = [[0.1, 0.1], [0.3, 0.1], [0.3, 0.4], [0.1, 0.4]];
test('a live frame returns every card with corners as fractions of the frame', async () => {
  const s = service({ w: 1000, h: 500, cards: [{ score: 0.8, quad: [[100, 50], [300, 50], [300, 200], [100, 200]] }], ms: 120 });
  const r = await scanFrame(u, { image: photo }, { fetchImpl: s.fetchImpl });
  assert.ok(s.calls[0].url.endsWith('/detect'));
  assert.deepEqual(r.cards[0].corners, [[0.1, 0.1], [0.3, 0.1], [0.3, 0.4], [0.1, 0.4]]);
  assert.equal(r.cards[0].score, 0.8);
  await assert.rejects(scanFrame(u, { image: photo }, { fetchImpl: service({}, 500).fetchImpl }), /scan_model_unavailable/);
});

test('live batches: the quick pass is only likely, the number makes it certain, twins wait for the user', async () => {
  const pic = { decision: 'auto', card: 'sm-a-1', why: 'picture', candidates: [['sm-a-1', 0.95], ['sm-a-2', 0.7]], read: null, read_ok: null, px: 340 };
  const quick = service({ results: [pic, { decision: 'none', why: 'no known card', candidates: [] }] });
  const q = await scanMatch(u, { image: photo, quads: [quad, quad], number: false }, { fetchImpl: quick.fetchImpl });
  assert.ok(quick.calls[0].url.endsWith('/identify'));
  assert.equal(quick.calls[0].number, '0');
  assert.deepEqual(JSON.parse(quick.calls[0].quads), [quad, quad]);
  assert.deepEqual(q.results.map((x) => x.status), ['likely', 'none']);
  assert.equal(q.results[0].card, 'sm-a-1');
  assert.equal(q.results[0].candidates[0].owned, 2);
  const full = service({
    results: [
      { ...pic, why: 'picture + number', read: { text: '1/102' } },
      { ...pic, read_ok: null },
      { ...pic, read_ok: true },
      { decision: 'choose', choices: ['sm-a-2', 'sm-a-1'], why: 'twins, number unsure' },
    ],
  });
  const f = await scanMatch(u, { image: photo, quads: [quad, quad, quad, quad] }, { fetchImpl: full.fetchImpl });
  assert.equal(full.calls[0].number, '1');
  assert.deepEqual(f.results.map((x) => x.status), ['certain', 'likely', 'certain', 'choose']);
  assert.equal(f.results[0].read, '1/102');
  assert.equal(f.results[3].card, 'sm-a-2');
});

test('live batches refuse bad corners before calling the service', async () => {
  const s = service({ results: [] });
  for (const quads of [[], [[[0, 0]]], Array(13).fill(quad), [[[0, 0], [1, 0], [1, 1], [0, 'x']]], [[[0, 0], [1, 0], [1, 1], [0, 5]]]])
    await assert.rejects(scanMatch(u, { image: photo, quads }, { fetchImpl: s.fetchImpl }), /invalid_quads/);
  assert.equal(s.calls.length, 0);
});

test('fast live crops batch embeds straightened crops and numberOnly skips DINOv3 re-run', async () => {
  const s = service({
    results: [
      { decision: 'auto', card: 'sm-a-1', why: 'picture', need_number: false, flipped: false, candidates: [['sm-a-1', 0.96], ['sm-a-2', 0.65]], px: 358 },
      { decision: 'auto', card: 'sm-a-2', why: 'picture', need_number: true, flipped: true, candidates: [['sm-a-2', 0.89], ['sm-a-1', 0.87]], px: 358 },
    ],
  });
  const r = await scanMatch(u, { crops: [photo, photo] }, { fetchImpl: s.fetchImpl });
  assert.ok(s.calls[0].url.endsWith('/embed-crops'));
  assert.deepEqual(r.results.map((x) => x.status), ['certain', 'likely']);
  assert.equal(r.results[0].need_number, false);
  assert.equal(r.results[1].need_number, true);
  assert.equal(r.results[1].flipped, true);
  assert.equal(r.results[0].candidates[0].owned, 2);

  const numCalls = [];
  const numFetch = async (url, init) => {
    numCalls.push({ url, cands: init.headers['X-Candidates'], flipped: init.headers['X-Flipped'] });
    return new Response(JSON.stringify({ decision: 'auto', card: 'sm-a-1', why: 'twins, free read', read: { text: '1/102' }, read_ok: true, candidates: [['sm-a-1', 0.9], ['sm-a-2', 0.89]] }), { status: 200 });
  };
  const nr = await scanMatch(u, { image: photo, numberOnly: true, candidates: [['sm-a-1', 0.9], ['sm-a-2', 0.89]], flipped: true }, { fetchImpl: numFetch });
  assert.ok(numCalls[0].url.endsWith('/read-number'));
  assert.equal(numCalls[0].flipped, '1');
  assert.equal(nr.status, 'certain');
  assert.equal(nr.card, 'sm-a-1');
  assert.equal(nr.read, '1/102');
});

test('audit: bad pictures, a busy service and small cards', async () => {
  const { imageSize, photoOf } = await import('../server/scan-ai.mjs');
  // A PNG header that declares 10 000 x 10 000 px in a few bytes is refused before it reaches the service.
  const png = (w, h) => {
    const b = Buffer.alloc(2000);
    Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(b);
    b.writeUInt32BE(w, 16);
    b.writeUInt32BE(h, 20);
    return b;
  };
  assert.deepEqual(imageSize(png(640, 890), { png: true }), { w: 640, h: 890 });
  assert.ok(photoOf(png(640, 890).toString('base64')));
  assert.throws(() => photoOf(png(10000, 10000).toString('base64')), /invalid_image/);
  const jpg = Buffer.alloc(2000);
  Buffer.from('ffd8ffe000104a46494600010100000100010000ffc000110804f0050003012200021101031101', 'hex').copy(jpg);
  assert.deepEqual(imageSize(jpg, { jpg: true }), { w: 1280, h: 1264 });
  // 400 from the service is the caller's bad picture, 429 a full queue: neither is an outage.
  await assert.rejects(scanMatch(u, { crops: [photo] }, { fetchImpl: service({}, 400).fetchImpl }), /invalid_image/);
  await assert.rejects(scanMatch(u, { crops: [photo] }, { fetchImpl: service({}, 429).fetchImpl }), /scan_busy/);
  // The picture alone does not decide on a small card; with the number read it does.
  const small = { decision: 'auto', card: 'sm-a-1', why: 'picture', px: 250, candidates: [['sm-a-1', 0.95], ['sm-a-2', 0.7]] };
  const r1 = await scanMatch(u, { image: photo }, { fetchImpl: service(small).fetchImpl });
  assert.equal(r1.status, 'choose');
  assert.equal(r1.card, null);
  const r2 = await scanMatch(u, { image: photo }, { fetchImpl: service({ ...small, read_ok: true }).fetchImpl });
  assert.equal(r2.status, 'certain');
  const r3 = await scanMatch(u, { image: photo }, { fetchImpl: service({ ...small, px: 900 }).fetchImpl });
  assert.equal(r3.status, 'certain');
});

test('the service may answer with Japanese prints only for collectors who switched them on', async () => {
  const { withLanguages } = await import('../server/db.mjs');
  const langs = [];
  const fetchImpl = async (url, init) => (
    langs.push(init.headers['X-Langs']),
    { ok: true, status: 200, json: async () => ({ decision: 'none', why: 'no known card', candidates: [], px: 900 }) }
  );
  await scanMatch(u, { image: photo }, { fetchImpl });
  await withLanguages(true, () => scanMatch(u, { image: photo }, { fetchImpl }));
  await withLanguages(false, () => scanMatch(u, { crops: [photo] }, { fetchImpl }).catch(() => null));
  assert.deepEqual(langs, ['en', 'en,ja', 'en']);
});
