// Built-in test account copied from Pokelandia (scripts/copy-pokelandia-account.mjs).
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const tmp = mkdtempSync(join(tmpdir(), 'rf-copy-acct-'));
process.env.RARITYFOLIO_DB = join(tmp, 'rf.sqlite');
const { run, one, all, db } = await import('../server/db.mjs');
const { exportAccount, importAccount } = await import('../scripts/copy-pokelandia-account.mjs');
const { verifySecret } = await import('../server/auth.mjs');
const { planOf } = await import('../server/plans.mjs');
after(() => {
  db.close();
  rmSync(tmp, { recursive: true, force: true });
});

const variant = one('SELECT id FROM variants LIMIT 1').id;
run("INSERT INTO sets(id,name,series,code,source) VALUES('sv01','Scarlet','SV','SV1','x')");
run("INSERT INTO cards(id,set_id,name,number,source) VALUES('sv01-1','sv01','Sprigatito','1','x')");
run("INSERT INTO printings(id,card_id,variant,source) VALUES('sv01-1-n','sv01-1',?,'x')", variant);

// A tiny Pokelandia database with the same shape as the old app (other user first, so ids differ).
const srcFile = join(tmp, 'pokelandia.sqlite');
const src = new DatabaseSync(srcFile);
src.exec(`
  CREATE TABLE users(id INTEGER PRIMARY KEY,handle TEXT,password TEXT,created TEXT,visible INTEGER,lang TEXT,recovery_hash TEXT);
  CREATE TABLE albums(id INTEGER PRIMARY KEY,user_id INTEGER,name TEXT);
  CREATE TABLE holdings(user_id INTEGER,printing_id TEXT,album_id INTEGER,qty INTEGER,updated TEXT);
  CREATE TABLE sessions(user_id INTEGER,token TEXT);
  INSERT INTO users VALUES(1,'someone',NULL,'2026-11-20',0,'cs',NULL);
`);
const { scrypt } = await import('node:crypto');
const hash = await new Promise((ok) => scrypt('heslo-test', 'abcd', 64, (e, k) => ok('abcd:' + k.toString('hex'))));
src.prepare("INSERT INTO users VALUES(7,'aktimel',?,'2026-11-21 20:03:30',0,'cs',NULL)").run(hash);
src.exec(`
  INSERT INTO albums VALUES(40,7,'Binder 01'),(41,7,'TCG Collector'),(42,1,'Other');
  INSERT INTO holdings VALUES(7,'sv01-1-n',41,3,'2026-11-22'),(7,'missing-print',40,1,'2026-11-22'),(1,'sv01-1-n',42,9,'x');
  INSERT INTO sessions VALUES(7,'secret');
`);
src.close();

test('export reads only the account and the copied tables', () => {
  const data = exportAccount(srcFile, 'aktimel');
  assert.equal(data.user.handle, 'aktimel');
  assert.deepEqual(Object.keys(data.tables).sort(), ['albums', 'holdings']);
  assert.equal(data.tables.holdings.length, 2);
  assert.equal(exportAccount(srcFile, 'nobody'), null);
});

test('import copies login, albums and known cards, premium, and runs only once', async () => {
  const out = await importAccount(exportAccount(srcFile, 'aktimel'));
  assert.deepEqual(out.counts.holdings, { copied: 1, skipped: 1 });
  const u = one("SELECT * FROM users WHERE handle='aktimel'");
  assert.equal(u.created, '2026-11-21 20:03:30');
  assert.ok(await verifySecret('heslo-test', u.password));
  const albums = all('SELECT id,name FROM albums WHERE user_id=? ORDER BY name', u.id);
  assert.deepEqual(albums.map((a) => a.name), ['Binder 01', 'TCG Collector']);
  const h = one('SELECT * FROM holdings WHERE user_id=?', u.id);
  assert.equal(h.qty, 3);
  assert.equal(h.album_id, albums.find((a) => a.name === 'TCG Collector').id);
  assert.equal(planOf(u.id), 'premium');
  assert.deepEqual(await importAccount(exportAccount(srcFile, 'aktimel')), { skipped: 'exists' });
});
