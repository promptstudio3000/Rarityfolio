import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import assert from 'node:assert/strict';
const dir = mkdtempSync(join(tmpdir(), 'rarityfolio-bench-'));
process.env.RARITYFOLIO_DB = join(dir, 'bench.sqlite');
const { db, run, transaction } = await import('../server/db.mjs');
const { setList, cardList, dashboard } = await import('../server/catalog.mjs');
const { radar } = await import('../server/market.mjs');
const src = 'https://example.test/test-only';
try {
  run(
    'INSERT INTO sets VALUES(?,?,?,?,?,?,?)',
    't',
    'T',
    'Benchmark',
    'Synthetic',
    '2026-01-01',
    '',
    src,
  );
  run("INSERT OR IGNORE INTO variants VALUES('Normal')"); // the importer's vocabulary may already have it
  run('INSERT INTO users DEFAULT VALUES');
  run("INSERT INTO albums(user_id,name) VALUES(1,'Bench')");
  let size = 0;
  for (const limit of [20000, 50000]) {
    transaction(() => {
      for (let k = size; k < limit; k++) {
        const id = String(k);
        run(
          'INSERT INTO cards VALUES(?,?,?,?,?,?,?,?)',
          id,
          't',
          id,
          'Sample ' + id,
          'common',
          'Pokemon',
          '',
          src,
        );
        run('INSERT INTO printings VALUES(?,?,?,?,?,?,NULL)', id, id, 'Normal', '', 'en', src);
        if (k % 5 === 0) run('INSERT INTO holdings VALUES(1,?,1,2,?)', id, '2026-01-01');
        run(
          "INSERT INTO prices(printing_id,amount,currency,observed,source) VALUES(?,?,'EUR','2026-01-01',?)",
          id,
          (k % 1000) / 10,
          src,
        );
      }
    });
    size = limit;
    for (const [name, fn, verify] of [
      ['sets', () => setList(1), (r) => r[0].total === size],
      ['overview', () => dashboard(1), (r) => r.totals.total === size],
      ['search', () => cardList(1, { q: '1234' }), (r) => r.total > 0],
      ['page 100', () => cardList(1, { page: 100 }), (r) => r.rows.length === 24],
      [
        'missing printings',
        () => cardList(1, { mode: 'missingPrints', page: 30 }),
        (r) => r.total === size * 0.8,
      ],
      [
        'missing cards',
        () => cardList(1, { mode: 'missing', page: 50, limit: 96 }),
        (r) => r.total === size * 0.8,
      ],
      ['chase radar', () => radar(1), (r) => r.chase.length === 24],
    ]) {
      const start = performance.now(),
        result = fn(),
        ms = performance.now() - start;
      assert.ok(verify(result), name);
      console.log(size + '  ' + name.padEnd(18) + ' ' + ms.toFixed(1) + ' ms');
    }
  }
} finally {
  db.close();
  rmSync(dir, { recursive: true, force: true });
}
