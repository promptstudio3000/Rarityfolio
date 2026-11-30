import { linkSync, existsSync, mkdirSync, chmodSync, unlinkSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { DatabaseSync, backup } from 'node:sqlite';
import {
  db,
  one,
  all,
  run,
  transaction,
  databaseFile,
  root,
  url,
  str,
  now,
} from '../server/db.mjs';
import { importRows, readData, upsertSet, resolveReview } from '../server/importer.mjs';
import { seed, priceRow } from '../server/seed.mjs';
import { fetchImport } from '../server/remote-import.mjs';
import { addTakedown, removeTakedown, listTakedowns } from '../server/takedown.mjs';
const [cmd, ...args] = process.argv.slice(2);
function usage() {
  throw new Error(
    'Usage: node scripts/manage.mjs seed | backup [file] | restore-copy backup new-file | grant-admin handle | grant-premium handle [until] | revoke-premium handle | import source file | import-url source https-url | add-set file | price file | review [id target] | rule file | takedown list | takedown add game|set|card target [note] | takedown remove id',
  );
}
async function verifiedCopy(source, file) {
  if (existsSync(file)) throw new Error('Choose a new destination');
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + '.' + process.pid + '.partial';
  try {
    await backup(source, tmp);
    chmodSync(tmp, 0o600);
    const check = new DatabaseSync(tmp, { readOnly: true });
    try {
      if (
        check.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' ||
        !check.prepare("SELECT name FROM sqlite_master WHERE name='holdings'").get()
      )
        throw new Error('Invalid backup');
    } finally {
      check.close();
    }
    linkSync(tmp, file);
  } finally {
    if (existsSync(tmp)) unlinkSync(tmp);
  }
  console.log(file);
}
try {
  switch (cmd) {
    case 'seed':
      seed();
      console.log(all('SELECT * FROM meta'));
      break;
    case 'backup': {
      const file = resolve(
        args[0] || root + 'runtime/backups/rarityfolio-' + now().replaceAll(':', '-') + '.sqlite',
      );
      await verifiedCopy(db, file);
      break;
    }
    case 'restore-copy': {
      if (!args[0] || !args[1]) usage();
      const file = resolve(args[1]);
      if (existsSync(file) || file === databaseFile) throw new Error('Choose a new destination');
      const src = new DatabaseSync(resolve(args[0]), { readOnly: true });
      try {
        await verifiedCopy(src, file);
      } finally {
        src.close();
      }
      break;
    }
    // Card pictures taken down for a rights holder (server/takedown.mjs): instant, survives every reload.
    case 'takedown': {
      if (args[0] === 'add' && args[1] && args[2]) console.log(addTakedown(args[1], args[2], args.slice(3).join(' ')));
      else if (args[0] === 'remove' && args[1]) console.log(removeTakedown(args[1]));
      else if (args[0] === 'list' || !args[0]) console.table(listTakedowns());
      else usage();
      break;
    }
    case 'grant-admin': {
      const u = one('SELECT id FROM users WHERE handle=? AND password IS NOT NULL', str(args[0]));
      if (!u) throw new Error('Unknown account');
      run('INSERT OR IGNORE INTO admins VALUES(?)', u.id);
      console.log('Admin granted');
      break;
    }
    case 'grant-premium':
    case 'revoke-premium': {
      const u = one('SELECT id FROM users WHERE handle=? AND password IS NOT NULL', str(args[0]));
      if (!u) throw new Error('Unknown account');
      const { setPlan } = await import('../server/plans.mjs');
      if (cmd === 'grant-premium') setPlan(u.id, 'premium', { until: args[1] || null });
      else setPlan(u.id, 'free');
      console.log(cmd === 'grant-premium' ? 'Premium granted' + (args[1] ? ' until ' + args[1] : '') : 'Back on the free plan');
      break;
    }
    case 'add-set':
      transaction(() => readData(args[0]).forEach(upsertSet));
      break;
    case 'import':
    case 'import-url': {
      let rows;
      try {
        rows = cmd === 'import-url' ? await fetchImport(args[1]) : readData(args[1]);
      } catch (error) {
        run(
          'INSERT INTO imports(source,report) VALUES(?,?)',
          args[0],
          JSON.stringify({ errors: 1, message: error.message }),
        );
        throw error;
      }
      console.log(importRows(args[0], rows));
      break;
    }
    case 'price':
      transaction(() => readData(args[0]).forEach(priceRow));
      break;
    case 'review':
      console.log(
        args.length
          ? resolveReview(...args)
          : all("SELECT id,source_key,reason FROM reviews WHERE state='open' LIMIT 100"),
      );
      break;
    case 'rule': {
      const r = readData(args[0]);
      const c = one('SELECT set_id FROM cards WHERE id=?', r.card_id);
      if (!c || c.set_id !== r.set_id) throw new Error('Rule must name a card in its set');
      run(
        'INSERT INTO variant_rules VALUES(?,?,?,?,?,?)',
        str(r.id),
        str(r.version),
        r.set_id,
        r.card_id,
        str(r.variant),
        url(str(r.source, 2048)),
      );
      break;
    }
    default:
      usage();
  }
} finally {
  db.close();
}
