// The scanner stays inside the active collection (server/scan-games.mjs): one reader per game,
// no reader → no result, and no answer ever carries another game's card.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
const dir = mkdtempSync(join(tmpdir(), 'rf-scan-games-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
process.env.RARITYFOLIO_DATA = dir;
process.env.RARITYFOLIO_GAMES = 'mtg';
const SID = (n) => '0000000' + n + '-0000-4000-8000-000000000000';
writeFileSync(
  join(dir, 'mtg-catalog.json.gz'),
  gzipSync(
    JSON.stringify({
      version: 'scan-games-1',
      langs: ['en', 'de'],
      sets: [['2x2', 'Double Masters 2022', 'masters', '2022-07-08', null]],
      cards: [
        [SID(1), '2x2', '117', 'Lightning Bolt', 'uncommon', 102, 'Christopher Moeller', 3, 3, 0, 3],
        [SID(2), '2x2', '25', 'Pikachu', 'rare', 103, 'Someone', 1, 1, 0, 1],
      ],
    }),
  ),
);
writeFileSync(join(dir, 'mtg-prices.json.gz'), gzipSync(JSON.stringify({ version: 'p1', created: '2026-11-29T01:00:00.000Z', prices: [] })));

const { db, withLanguages } = await import('../server/db.mjs');
const { upsertSet, importRows } = await import('../server/importer.mjs');
const { seed } = await import('../server/seed.mjs');
await import('../server/scan.mjs');
await import('../server/mtg-scan.mjs');
await import('../server/ygo-scan.mjs');
const { scanReader, keepGame } = await import('../server/scan-games.mjs');
const src = 'https://example.test/scan-games';
upsertSet({ id: 'pk', code: 'PK', name: 'Pokémon Test', series: 'Test', released: '2022-01-01', source: src });
importRows('scan-games', [
  // A Pokémon card with the same name and number as a Magic card: the worst case for mixing up.
  { kind: 'card', id: 'pk-117', set_id: 'pk', number: '117', name: 'Lightning Bolt', source: src + '/1' },
  { kind: 'printing', id: 'pk-117:Normal:', card_id: 'pk-117', variant: 'Normal', source: src + '/1p' },
  { kind: 'card', id: 'pk-25', set_id: 'pk', number: '25', name: 'Pikachu', source: src + '/2' },
  { kind: 'printing', id: 'pk-25:Normal:', card_id: 'pk-25', variant: 'Normal', source: src + '/2p' },
]);
seed();
after(() => rmSync(dir, { recursive: true, force: true }));

const games = (r) => [...new Set([r.certain, ...r.candidates].filter(Boolean).map((c) => c.id.split('-')[0]))];

test('each game reads with its own reader and finds only its own cards', () => {
  for (const text of ['Lightning Bolt 117', 'Pikachu 25', 'Lightning Bolt\n0117 U 2X2 • EN Christopher Moeller', 'Pikachu']) {
    const pk = withLanguages(false, () => scanReader().identify(text), 'pokemon');
    const mtg = withLanguages(false, () => scanReader().identify(text), 'mtg');
    assert.deepEqual(games(pk).filter((g) => g !== 'pk'), [], 'Pokémon scan of ' + text);
    assert.deepEqual(games(mtg).filter((g) => g !== 'mtg'), [], 'Magic scan of ' + text);
    for (const c of withLanguages(false, () => scanReader().candidates(text), 'pokemon')) assert.ok(!c.id.startsWith('mtg-'));
    for (const c of withLanguages(false, () => scanReader().candidates(text), 'mtg')) assert.ok(c.id.startsWith('mtg-'));
  }
  // A Magic print line read in Pokémon is no Magic card.
  assert.ok(!(withLanguages(false, () => scanReader().identify('Lightning Bolt\n0117 U 2X2 • EN').certain?.id, 'pokemon') || '').startsWith('mtg-'));
});

test('a game without a reader, or a header asking for another game, gets no reader', () => {
  assert.equal(scanReader('ygo')?.image, true, 'Yu-Gi-Oh! has a picture gallery of its own (server/ygo-scan.mjs, gallery.py)');
  assert.equal(scanReader('ygo')?.live, false);
  assert.equal(scanReader('pokemon', 'coins'), null, 'an unknown game falls back to no reader, not to Pokémon');
  assert.equal(scanReader('pokemon', 'pokemon').image, true);
  assert.equal(scanReader('mtg').image, true, 'Magic has its own picture layer (server/scan-match.mjs, scanMtg)');
  assert.equal(scanReader('mtg').live, false, 'the live view detects Pokémon cards only');
  assert.equal(scanReader('mtg').ai, false);
});

test('keepGame drops every card of another game from any scan answer', () => {
  const mixed = { id: 'mtg-2x2-117', printings: [{ id: 'mtg-2x2-117:Foil:' }] };
  const pk = { id: 'pk-117', printings: [{ id: 'pk-117:Normal:' }] };
  assert.deepEqual(keepGame({ certain: mixed, candidates: [mixed, pk] }, 'pokemon'), { certain: null, candidates: [pk] });
  assert.deepEqual(keepGame({ status: 'certain', card: 'mtg-2x2-117', printing: 'mtg-2x2-117:Foil:', candidates: [pk], hint: 'mtg-2x2-117' }, 'pokemon'), {
    status: 'choose',
    card: null,
    printing: null,
    candidates: [pk],
    hint: null,
  });
  assert.deepEqual(keepGame({ status: 'certain', card: 'pk-117', candidates: [] }, 'mtg'), { status: 'none', card: null, printing: null, candidates: [] });
  assert.deepEqual(keepGame({ results: [{ status: 'certain', card: 'pk-117', candidates: [pk] }] }, 'mtg').results[0].candidates, []);
  assert.deepEqual(keepGame([mixed, pk], 'mtg').map((c) => c.id), ['mtg-2x2-117']);
});

test('the scan routes follow the X-Collector-Game header', async () => {
  db.close();
  const child = spawn(process.execPath, ['server/main.mjs'], { env: { ...process.env, PORT: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let err = '';
  child.stderr.on('data', (b) => (err += b));
  try {
    const addr = await Promise.race([
      once(child.stdout, 'data').then(([b]) => b.toString().match(/http:\/\/\S+/)[0]),
      once(child, 'exit').then(() => {
        throw Error(err || 'Server exited');
      }),
    ]);
    let cookie = '';
    const call = async (path, data, game) => {
      const headers = { Cookie: cookie, 'Content-Type': 'application/json', ...(game ? { 'X-Collector-Game': game } : {}) };
      const res = await fetch(addr + '/api/' + path, { method: data === undefined ? 'GET' : 'POST', headers, body: data === undefined ? undefined : JSON.stringify(data) });
      if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
      return { status: res.status, body: await res.json() };
    };
    await call('start', {});
    const text = { text: 'Lightning Bolt\n0117 U 2X2 • EN Christopher Moeller' };
    const mtg = (await call('identify', text, 'mtg')).body;
    assert.equal(mtg.certain?.id, 'mtg-2x2-117');
    assert.ok(mtg.candidates.every((c) => c.id.startsWith('mtg-')));
    const pk = (await call('identify', text)).body;
    assert.ok(pk.candidates.length && pk.candidates.every((c) => !c.id.startsWith('mtg-')), 'Pokémon by default, Pokémon only');
    // Yu-Gi-Oh! has its own reader and no cards here; coins have no card reader at all.
    for (const game of ['ygo', 'coins']) {
      const r = await call('identify', text, game);
      assert.equal(r.status, 200);
      assert.deepEqual([r.body.certain, r.body.candidates], [null, []], game + ': no reader, no cards');
      assert.deepEqual((await call('scan', text, game)).body, []);
    }
    assert.deepEqual((await call('scan-match', undefined, 'mtg')).body, { enabled: false });
    assert.equal((await call('scan-match', undefined, 'ygo')).body.enabled, false, 'no service: no picture layer');
    assert.equal((await call('scan-match', { image: 'x' }, 'coins')).status, 503, 'no picture layer for coins');
    assert.equal((await call('scan-frame', { image: 'x' }, 'mtg')).status, 503, 'no live view for Magic');
    assert.equal((await call('scan-ai', undefined, 'mtg')).body.enabled, false);
    assert.equal((await call('scan-ai', undefined, 'ygo')).body.enabled, false);
  } finally {
    child.kill();
  }
});
