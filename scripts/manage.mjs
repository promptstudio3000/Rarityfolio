import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { databaseFile, root, mediaDirs } from '../server/db-file.mjs';
import { snapshot, backupFull, restoreFull } from './backup.mjs';
const [cmd, ...args] = process.argv.slice(2);
function usage() {
  throw new Error(
    'Usage: node scripts/manage.mjs seed | backup [file] | backup-full [folder] | restore-copy backup new-file | restore-full folder new-file [media-folder] | grant-admin handle | grant-premium handle [until] | revoke-premium handle | import source file | import-url source https-url | add-set file | price file | review [id target] | rule file | takedown list | takedown add game|set|card target [note] | takedown remove id',
  );
}
const stamp = () => new Date().toISOString().slice(0, 19).replace('T', ' ').replaceAll(':', '-');
// Backups and restores only read the database (audit D01): they run before, and without, the
// application's own database module, which opens, creates and migrates the database on import.
const COPY = new Set(['backup', 'backup-full', 'restore-copy', 'restore-full']);
if (COPY.has(cmd)) {
  switch (cmd) {
    case 'backup': {
      const file = resolve(args[0] || root + 'runtime/backups/rarityfolio-' + stamp() + '.sqlite');
      console.log((await snapshot(databaseFile, file)).file);
      break;
    }
    case 'backup-full': {
      const dir = resolve(args[0] || root + 'runtime/backups/rarityfolio-' + stamp());
      const m = await backupFull(dir, { dbFile: databaseFile, media: mediaDirs() });
      console.log(dir);
      console.log(m.files.length + ' files, schema ' + m.database.user_version);
      if (!m.complete) {
        console.error('Incomplete: ' + m.missing.length + ' referenced files are missing on disk');
        for (const p of m.missing.slice(0, 50)) console.error('  ' + p);
        process.exitCode = 2;
      }
      break;
    }
    case 'restore-copy': {
      if (!args[0] || !args[1]) usage();
      const file = resolve(args[1]);
      if (existsSync(file) || file === databaseFile) throw new Error('Choose a new destination');
      console.log((await snapshot(resolve(args[0]), file)).file);
      break;
    }
    case 'restore-full': {
      if (!args[0] || !args[1]) usage();
      const file = resolve(args[1]);
      if (file === databaseFile) throw new Error('Choose a new destination');
      const r = await restoreFull(resolve(args[0]), file, args[2] ? resolve(args[2]) : '');
      console.log(r.file);
      console.log(r.files + ' files restored to ' + r.media.media + (args[2] ? ' (set RARITYFOLIO_MEDIA=' + r.media.media + ')' : ''));
      if (!r.complete) {
        console.error('The backup was incomplete: ' + r.missing.length + ' referenced files were missing when it was made');
        process.exitCode = 2;
      }
      break;
    }
  }
  process.exit();
}
const { db, one, all, run, transaction, url, str } = await import('../server/db.mjs');
const { importRows, readData, upsertSet, resolveReview } = await import('../server/importer.mjs');
const { seed, priceRow } = await import('../server/seed.mjs');
const { fetchImport } = await import('../server/remote-import.mjs');
const { addTakedown, removeTakedown, listTakedowns } = await import('../server/takedown.mjs');
try {
  switch (cmd) {
    case 'seed':
      seed();
      console.log(all('SELECT * FROM meta'));
      break;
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
