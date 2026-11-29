// Acceptance scenarios from the product brief: catalogue, copies, Missing, set progress, paging and repeated import.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'poke-acceptance-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { db, run, one, all, albumFor, changeQuantity } = await import('../server/db.mjs');
const { upsertSet, importRows, resolveReview } = await import('../server/importer.mjs');
const { cardList, cardDetail, dashboard, setList } = await import('../server/catalog.mjs');
const src = 'https://example.test/acceptance';
const set = (id, code, name, released) => ({ id, code, name, series: 'Test', released, source: src });
const card = (id, set_id, number, name) => ({
  kind: 'card',
  id,
  set_id,
  number,
  name,
  source: src + '/' + id,
});
const print = (id, card_id, variant, extra = {}) => ({
  kind: 'printing',
  id,
  card_id,
  variant,
  source: src + '/' + id,
  ...extra,
});
const documented = [
  card('alpha-25', 'alpha', '25', 'Pikachu'),
  card('alpha-26', 'alpha', '26', 'Raichu'),
  card('beta-25', 'beta', '25', 'Pikachu'),
  card('beta-26', 'beta', '26', 'Pikachu'),
  print('alpha-25:N', 'alpha-25', 'Normal'),
  print('alpha-25:R', 'alpha-25', 'Reverse'),
  print('alpha-26:N', 'alpha-26', 'Normal'),
  print('beta-25:H', 'beta-25', 'Holo'),
  print('beta-26:N', 'beta-26', 'Normal'),
];
const disputed = [
  print('alpha-26:MB', 'alpha-26', 'Master Ball', { source: '' }),
  print('alpha-26:X', 'alpha-26', 'Galaxy Foil'),
  print('gamma-1:N', 'gamma-1', 'Normal'),
  { kind: 'review', id: 'alpha-27', name: 'Unverified checklist entry' },
  card('broken', 'alpha', '', 'Broken'),
];
const catalogue = [...documented, ...disputed];
let first;
before(() => {
  upsertSet(set('alpha', 'ALP', 'Alpha', '2025-01-10'));
  upsertSet(set('beta', 'BET', 'Beta', '2025-06-10'));
  for (const handle of ['Collector', 'Other']) {
    const id = Number(
      run("INSERT INTO users(handle,password) VALUES(?,'x')", handle).lastInsertRowid,
    );
    run("INSERT INTO albums(user_id,name) VALUES(?,'Binder 01')", id);
  }
  first = importRows('catalogue', catalogue);
  run(
    'INSERT INTO variant_rules VALUES(?,?,?,?,?,?)',
    'rule-alpha-26-pb',
    '1',
    'alpha',
    'alpha-26',
    'Poké Ball',
    src + '/rule',
  );
  importRows('rules', [
    print('alpha-26:PB', 'alpha-26', 'Poké Ball', { source: '', rule_id: 'rule-alpha-26-pb' }),
  ]);
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('catalogue: a set lists its cards and identical names stay distinct by set and number', () => {
  assert.deepEqual(
    [first.new_cards, first.new_printings, first.unmatched, first.errors, first.open_reviews],
    [4, 5, 4, 1, 5],
  );
  const alpha = setList(1).find((s) => s.id === 'alpha');
  assert.deepEqual(
    [alpha.code, alpha.name, alpha.released, alpha.total, alpha.owned],
    ['ALP', 'Alpha', '2025-01-10', 2, 0],
  );
  assert.deepEqual(
    cardList(1, { set: 'alpha', sort: 'number' }).rows.map((c) => c.id),
    ['alpha-25', 'alpha-26'],
  );
  const hits = cardList(1, { q: 'pikachu' }).rows;
  assert.deepEqual(hits.map((c) => c.code + ' ' + c.number).sort(), ['ALP 25', 'BET 25', 'BET 26']);
  assert.ok(hits.every((c) => c.name === 'Pikachu' && c.set_name));
  assert.deepEqual(
    cardList(1, { q: 'Pikachu', set: 'beta' }).rows.map((c) => c.id).sort(),
    ['beta-25', 'beta-26'],
  );
  assert.deepEqual(
    cardList(1, { q: '25' }).rows.map((c) => c.id).sort(),
    ['alpha-25', 'beta-25'],
  );
  const detail = cardDetail(1, 'beta-25');
  assert.deepEqual(
    [detail.name, detail.set_name, detail.code, detail.number],
    ['Pikachu', 'Beta', 'BET', '25'],
  );
});

test('ownership: another copy of a concrete printing raises copies, not distinct counts', () => {
  const album = albumFor(1);
  changeQuantity(1, 'beta-25:H', album, 1);
  changeQuantity(1, 'beta-25:H', album, 1);
  assert.deepEqual(
    cardDetail(1, 'beta-25').printings.map((p) => [p.id, p.qty]),
    [['beta-25:H', 2]],
  );
  const { copies, owned, owned_prints } = dashboard(1).totals;
  assert.deepEqual([copies, owned, owned_prints], [2, 1, 1]);
  assert.equal(dashboard(2).totals.copies, 0);
  assert.equal(cardDetail(2, 'beta-25').printings[0].qty, 0);
  assert.throws(() => changeQuantity(1, 'beta-25:Normal', album, 1), /printing_not_found/);
});

test('missing: the first printing leaves Missing Cards, the other documented one stays in Missing Variants', () => {
  const ids = (q) => cardList(1, { set: 'alpha', ...q }).rows.map((c) => c.id);
  const missingOf = (id, q = {}) =>
    cardList(1, { set: 'alpha', mode: 'missingPrints', ...q }).rows.find((c) => c.id === id)
      ?.missing;
  assert.deepEqual(ids({ mode: 'missing' }), ['alpha-25', 'alpha-26']);
  changeQuantity(1, 'alpha-25:R', albumFor(1), 1);
  assert.deepEqual(ids({ mode: 'missing' }), ['alpha-26']);
  assert.deepEqual(ids({ mode: 'partial' }), ['alpha-25']);
  assert.deepEqual(
    missingOf('alpha-25').map((p) => [p.id, p.variant, p.source]),
    [['alpha-25:N', 'Normal', src + '/alpha-25:N']],
  );
  // Only documented printings are offered: by source evidence or by an approved rule.
  assert.deepEqual(
    cardDetail(1, 'alpha-26')
      .printings.map((p) => p.variant)
      .sort(),
    ['Normal', 'Poké Ball'],
  );
  const expected = missingOf('alpha-26');
  assert.deepEqual(expected.map((p) => p.variant).sort(), ['Normal', 'Poké Ball']);
  assert.deepEqual(
    expected.map((p) => [p.variant, p.rule_id, p.source]).sort(),
    [
      ['Normal', null, src + '/alpha-26:N'],
      ['Poké Ball', 'rule-alpha-26-pb', src + '/rule'],
    ],
  );
  assert.equal(cardList(1, { mode: 'missingPrints', variant: 'Master Ball' }).total, 0);
  assert.equal(cardList(1, { mode: 'missingPrints', variant: 'Galaxy Foil' }).total, 0);
  assert.throws(() => changeQuantity(1, 'alpha-26:MB', albumFor(1), 1), /printing_not_found/);
  assert.equal(one("SELECT count(*) n FROM printings WHERE source NOT LIKE 'https://%'").n, 0);
  changeQuantity(1, 'alpha-25:N', albumFor(1), 1);
  assert.deepEqual(ids({ mode: 'complete' }), ['alpha-25']);
  assert.deepEqual(ids({ mode: 'missingPrints' }), ['alpha-26']);
});

test('set progress: missing cards and printings remaining agree with the Missing lists', () => {
  const progress = (id, album = 0) => {
    const s = setList(1, album).find((x) => x.id === id);
    return [s.total, s.owned, s.printing_total, s.owned_printings];
  };
  assert.deepEqual(progress('alpha'), [2, 1, 4, 2]);
  assert.deepEqual(progress('beta'), [2, 1, 2, 1]);
  for (const id of ['alpha', 'beta']) {
    const [total, owned, printings, ownedPrintings] = progress(id);
    const rows = cardList(1, { set: id, mode: 'missingPrints', limit: 96 }).rows;
    assert.equal(cardList(1, { set: id, mode: 'missing' }).total, total - owned);
    assert.equal(
      rows.reduce((n, c) => n + c.missing.length, 0),
      printings - ownedPrintings,
    );
  }
  const binder = Number(
    run("INSERT INTO albums(user_id,name) VALUES(1,'Trade binder')").lastInsertRowid,
  );
  changeQuantity(1, 'beta-26:N', binder, 1);
  assert.deepEqual(progress('beta', binder), [2, 1, 2, 1]);
  assert.deepEqual(progress('beta'), [2, 2, 2, 2]);
  assert.deepEqual(
    cardList(1, { mode: 'owned', album: binder }).rows.map((c) => c.id),
    ['beta-26'],
  );
  assert.deepEqual(
    cardList(1, { mode: 'owned', set: 'beta', variant: 'Holo' }).rows.map((c) => c.id),
    ['beta-25'],
  );
});

test('paging is bounded and walks the whole Missing list without gaps or repeats', () => {
  upsertSet(set('bulk', 'BLKX', 'Bulk', '2024-01-01'));
  const rows = [];
  for (let n = 1; n <= 30; n++)
    rows.push(
      card('bulk-' + n, 'bulk', String(n), 'Bulk ' + n),
      print('bulk-' + n + ':N', 'bulk-' + n, 'Normal'),
    );
  assert.equal(importRows('bulk', rows).new_cards, 30);
  assert.equal(cardList(1, { limit: '100000' }).limit, 96);
  assert.equal(cardList(1, { limit: '-5' }).limit, 1);
  assert.equal(cardList(1, { limit: 'many' }).limit, 24);
  assert.equal(cardList(1, { page: '0' }).page, 1);
  const far = cardList(1, { mode: 'missingPrints', page: '1e12' });
  assert.deepEqual([far.page, far.rows.length], [1000000, 0]);
  for (const mode of ['missing', 'missingPrints']) {
    const seen = [];
    for (let page = 1; page < 10; page++) {
      const r = cardList(1, { set: 'bulk', mode, limit: 7, page });
      assert.equal(r.total, 30);
      seen.push(...r.rows.map((c) => c.id));
      if (r.rows.length < 7) break;
    }
    assert.equal(new Set(seen).size, 30);
    assert.equal(seen.length, 30);
  }
});

test('search treats LIKE wildcards, quotes and backslashes as plain text', () => {
  importRows('wildcards', [
    card('wild-1', 'beta', '90', "_____'s Pikachu"),
    print('wild-1:N', 'wild-1', 'Normal'),
  ]);
  assert.equal(cardList(1, { q: '%' }).total, 0);
  assert.deepEqual(
    cardList(1, { q: '_' }).rows.map((c) => c.id),
    ['wild-1'],
  );
  assert.equal(cardList(1, { q: "'s Pika" }).total, 1);
  assert.equal(cardList(1, { q: "' OR 1=1 --" }).total, 0);
  assert.equal(cardList(1, { q: '\\' }).total, 0);
});

test('re-processing an identical batch keeps identities, copies and open review cases', () => {
  const snapshot = () => ({
    cards: all('SELECT * FROM cards ORDER BY id'),
    printings: all('SELECT * FROM printings ORDER BY id'),
    holdings: all(
      'SELECT user_id,printing_id,album_id,qty FROM holdings ORDER BY user_id,printing_id,album_id',
    ),
    reviews: all('SELECT id,source,source_key,reason,state FROM reviews ORDER BY id'),
    totals: dashboard(1).totals,
  });
  const outcome = (job) =>
    all('SELECT source_key,status,reason FROM import_rows WHERE job=? ORDER BY position', job);
  const before = snapshot();
  const second = importRows('catalogue', catalogue);
  assert.deepEqual(snapshot(), before);
  assert.deepEqual(
    [second.new_cards, second.new_printings, second.updated, second.unchanged],
    [0, 0, 0, documented.length],
  );
  assert.deepEqual(
    [second.unmatched, second.errors, second.open_reviews],
    [first.unmatched, first.errors, first.open_reviews],
  );
  // The administration report lists both runs with their own results.
  const jobs = all("SELECT id,report FROM imports WHERE source='catalogue' ORDER BY id").map(
    (j) => ({ job: j.id, ...JSON.parse(j.report) }),
  );
  assert.deepEqual(jobs, [first, second]);
  const failed = (job) => outcome(job).filter((r) => r.reason);
  assert.equal(failed(second.job).length, disputed.length);
  assert.deepEqual(failed(second.job), failed(first.job));
  assert.ok(
    outcome(second.job)
      .filter((r) => !r.reason)
      .every((r) => r.status === 'unchanged'),
  );
  // A manual decision on a disputed printing survives the next identical run.
  const review = one("SELECT id FROM reviews WHERE source='catalogue' AND source_key='alpha-26:X'");
  resolveReview(review.id, 'alpha-26:N');
  const third = importRows('catalogue', catalogue);
  assert.deepEqual([third.unchanged, third.open_reviews], [documented.length + 1, 4]);
  assert.deepEqual(snapshot().holdings, before.holdings);
  assert.deepEqual(snapshot().printings, before.printings);
});
