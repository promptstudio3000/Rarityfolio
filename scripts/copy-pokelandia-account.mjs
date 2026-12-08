// Copies a built-in test account from the old Pokelandia app into Rarityfolio (Lubos, 2026-12-08).
// The account keeps its handle, its password hash (so the same password works) and its Pokémon
// collection: albums, holdings, copies, imported external items, goals, profile and value history.
// Grading jobs, videos, journal, sessions and pending ops stay behind.
//
//   node scripts/copy-pokelandia-account.mjs export <pokelandia.sqlite> [handle]   JSON to stdout (read-only)
//   node scripts/copy-pokelandia-account.mjs import < export.json                  into RARITYFOLIO_DB
//
// deploy/activate.sh runs both on the server: export as root (Pokelandia's database belongs to
// another user), import as the rarityfolio user. Import does nothing when the handle already
// exists, so every deploy can run it. The exported JSON carries a password hash: it is only ever
// piped, never written to disk or the repository. The copied account gets the premium plan
// (no quotas), the agreed exception for this test account.
import { DatabaseSync } from 'node:sqlite';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const TEST_ACCOUNTS = ['aktimel'];

// Order matters: albums first (their ids are remapped), external_items before external_allocations.
const TABLES = [
  'albums',
  'holdings',
  'external_items',
  'external_allocations',
  'copies',
  'goals',
  'user_profiles',
  'profile_highlights',
  'stats_consent',
  'external_profiles',
  'portfolio_snapshots',
];

export function exportAccount(file, handle) {
  const src = new DatabaseSync(file, { readOnly: true });
  try {
    const user = src.prepare('SELECT * FROM users WHERE handle=?').get(handle);
    if (!user) return null;
    const present = new Set(src.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((t) => t.name));
    const tables = {};
    for (const t of TABLES) {
      if (!present.has(t)) continue;
      const cols = src.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
      if (!cols.includes('user_id')) continue;
      tables[t] = src.prepare(`SELECT * FROM ${t} WHERE user_id=?`).all(user.id).map((r) => ({ ...r }));
    }
    return { handle, user: { ...user }, tables };
  } finally {
    src.close();
  }
}

export async function importAccount(data, { premium = true } = {}) {
  const { db, one, run, transaction } = await import('../server/db.mjs');
  if (one('SELECT id FROM users WHERE handle=?', data.handle)) return { skipped: 'exists' };
  const target = (t) => new Set(db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name));
  const hasPrinting = db.prepare('SELECT 1 FROM printings WHERE id=?');
  const hasSet = db.prepare('SELECT 1 FROM sets WHERE id=?');
  const counts = {};
  const id = transaction(() => {
    const u = data.user;
    const uid = Number(
      run(
        'INSERT INTO users(handle,password,created,visible,lang,recovery_hash) VALUES(?,?,?,?,?,?)',
        data.handle,
        u.password,
        u.created,
        u.visible ?? 0,
        u.lang || 'en',
        u.recovery_hash ?? null,
      ).lastInsertRowid,
    );
    const albums = new Map();
    for (const t of TABLES) {
      const rows = data.tables[t];
      if (!rows?.length) continue;
      const cols = target(t);
      if (!cols.size) continue;
      const c = (counts[t] = { copied: 0, skipped: 0 });
      for (const r of rows) {
        const row = { ...r, user_id: uid };
        if (t === 'albums') delete row.id;
        if (t === 'copies' || t === 'goals') delete row.id;
        if (t === 'copies') row.grade_id = null;
        if ('album_id' in row && row.album_id != null) row.album_id = albums.get(r.album_id) ?? null;
        if (t === 'external_items' && row.printing_id && !hasPrinting.get(row.printing_id)) row.printing_id = null;
        const needsPrinting = ['holdings', 'external_allocations', 'copies'].includes(t);
        const needsAlbum = ['holdings', 'external_allocations', 'copies'].includes(t);
        if (
          (needsPrinting && !hasPrinting.get(row.printing_id)) ||
          (needsAlbum && row.album_id == null) ||
          (t === 'goals' && !hasSet.get(row.set_id))
        ) {
          c.skipped++;
          continue;
        }
        const keys = Object.keys(row).filter((k) => cols.has(k));
        try {
          const res = db
            .prepare(`INSERT OR IGNORE INTO ${t}(${keys.join(',')}) VALUES(${keys.map(() => '?').join(',')})`)
            .run(...keys.map((k) => row[k]));
          if (t === 'albums') albums.set(r.id, Number(one('SELECT id FROM albums WHERE user_id=? AND name=?', uid, row.name).id));
          res.changes ? c.copied++ : c.skipped++;
        } catch {
          c.skipped++;
        }
      }
    }
    if (!albums.size) run("INSERT INTO albums(user_id,name) VALUES(?,'Binder 01')", uid);
    return uid;
  });
  if (premium) {
    const { setPlan } = await import('../server/plans.mjs');
    setPlan(id, 'premium', { source: 'test-account' });
  }
  return { id, counts };
}

async function main([cmd, file, handle = TEST_ACCOUNTS[0]]) {
  if (cmd === 'export' && file) {
    const data = exportAccount(file, handle);
    if (!data) {
      console.error(`No account ${handle} in ${file}`);
      process.exitCode = 2;
      return;
    }
    process.stdout.write(JSON.stringify(data));
    return;
  }
  if (cmd === 'import') {
    let s = '';
    for await (const x of process.stdin) s += x;
    const data = JSON.parse(s);
    if (!TEST_ACCOUNTS.includes(data.handle)) throw new Error('Only the built-in test accounts can be copied');
    const out = await importAccount(data);
    if (out.skipped) console.log(`Test account ${data.handle} already exists, left as it is`);
    else
      console.log(
        `Test account ${data.handle} copied from Pokelandia (id ${out.id}): ` +
          Object.entries(out.counts)
            .map(([t, n]) => `${t} ${n.copied}${n.skipped ? ` (+${n.skipped} skipped)` : ''}`)
            .join(', '),
      );
    return;
  }
  console.error('Usage: node scripts/copy-pokelandia-account.mjs export <pokelandia.sqlite> [handle] | import < export.json');
  process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) await main(process.argv.slice(2));
