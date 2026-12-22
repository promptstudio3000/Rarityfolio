import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { migrate, migrations, addUserColumn } from '../server/migrations.mjs';

const schema = readFileSync(new URL('../server/schema.sql', import.meta.url), 'utf8');
function fresh() {
  const db = new DatabaseSync(join(mkdtempSync(join(tmpdir(), 'poke-mig-')), 'm.sqlite'));
  db.exec(schema);
  return db;
}
const dump = (db) =>
  JSON.stringify(db.prepare("SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name").all());
const version = (db) => db.prepare('PRAGMA user_version').get().user_version;

test('upgrading a v37 installation preserves the old media layout and starts no trials on its own', () => {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec(schema);
    migrate(db, migrations.filter(m => m.v <= 37));
    db.exec("INSERT INTO users(handle,password) VALUES('Returning','x'),('Premium','x')");
    db.exec("INSERT INTO user_plans(user_id,plan,source) VALUES(2,'premium','admin')");
    const mediaSchema = () => db.prepare("SELECT sql FROM sqlite_master WHERE name IN ('lot_shares','grade_videos') ORDER BY name").all();
    const original = mediaSchema();
    const beta = migrations.filter(m => m.v <= 39);
    assert.equal(migrate(db,beta),39);
    assert.equal(migrate(db,beta),39);
    assert.deepEqual(mediaSchema(),original);
    assert.equal(db.prepare('SELECT count(*) n FROM users WHERE plus_trial_at IS NULL AND premium_interest IS NULL AND premium_interest_at IS NULL').get().n,2);
    assert.equal(db.prepare("SELECT count(*) n FROM user_plans WHERE user_id=2 AND source='admin' AND plan='premium'").get().n,1);
    db.exec("INSERT INTO lot_shares VALUES('compat',1,'Lot','sell','CZK',100,NULL,'','[]',NULL,0,CURRENT_TIMESTAMP)");
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  } finally { db.close(); }
});

test('migrations apply once and are idempotent on a V1 database', () => {
  const db = fresh();
  // Data written by V1 before the upgrade stays valid.
  db.exec("INSERT INTO users(handle,password) VALUES('ash','x')");
  const latest = migrations.at(-1).v;
  assert.equal(migrate(db), latest);
  const first = dump(db);
  assert.equal(migrate(db), latest);
  assert.equal(dump(db), first);
  assert.equal(version(db), latest);
  for (const m of migrations)
    assert.equal(JSON.parse(db.prepare('SELECT value FROM meta WHERE key=?').get('migration:' + m.v).value).name, m.name);
  // V1's positional insert into holdings keeps working on the migrated schema.
  db.exec("INSERT INTO albums(user_id,name) VALUES(1,'Binder 01')");
  db.exec("INSERT INTO sets VALUES('s','S','Set','Series',NULL,NULL,'x')");
  db.exec("INSERT INTO cards(id,set_id,number,name,source) VALUES('s-1','s','1','Card','x')");
  db.exec("INSERT INTO variants VALUES('Normal')");
  db.exec("INSERT INTO printings(id,card_id,variant,source) VALUES('s-1:Normal:','s-1','Normal','x')");
  db.exec("INSERT INTO holdings VALUES(1,'s-1:Normal:',1,2,CURRENT_TIMESTAMP)");
  assert.equal(db.prepare('SELECT qty FROM holdings').get().qty, 2);
});

test('migration 24 keeps template fields and allows the new field types', () => {
  const db = fresh();
  migrate(db, migrations.filter((m) => m.v < 24));
  db.exec("INSERT INTO users(handle,password) VALUES('ash','x')");
  db.exec("INSERT INTO spaces(user_id,kind,name,palette,mark) VALUES(1,'custom','S','indigo','box')");
  db.exec("INSERT INTO space_fields(space_id,key,label,type,unit,position,retired) VALUES(1,'size','Velikost','number','mm',3,'2026-01-01')");
  assert.throws(() => db.exec("INSERT INTO space_fields(space_id,key,label,type) VALUES(1,'d','D','dimensions')"), /CHECK/);
  migrate(db);
  assert.deepEqual({ ...db.prepare('SELECT * FROM space_fields').get() }, {
    space_id: 1, key: 'size', label: 'Velikost', type: 'number', unit: 'mm', options: null, position: 3, retired: '2026-01-01', private: 0,
  });
  for (const type of ['dimensions', 'longtext', 'url']) db.prepare("INSERT INTO space_fields(space_id,key,label,type) VALUES(1,?,?,?)").run('k' + type, type, type);
  assert.throws(() => db.exec("INSERT INTO space_fields(space_id,key,label,type) VALUES(1,'z','Z','color')"), /CHECK/);
  assert.throws(() => db.exec("INSERT INTO space_fields(space_id,key,label,type) VALUES(1,'size','Dup','text')"), /UNIQUE/);
});

test('migration 25 keeps template fields and allows the barcode type', () => {
  const db = fresh();
  migrate(db, migrations.filter((m) => m.v < 25));
  db.exec("INSERT INTO users(handle,password) VALUES('ash','x')");
  db.exec("INSERT INTO spaces(user_id,kind,name,palette,mark) VALUES(1,'custom','S','indigo','box')");
  db.exec("INSERT INTO space_fields(space_id,key,label,type,unit,options,position) VALUES(1,'box','Krabice','dimensions','cm',NULL,2)");
  db.exec(`INSERT INTO space_fields(space_id,key,label,type,options,position) VALUES(1,'g','Stav','select','["a","b"]',3)`);
  assert.throws(() => db.exec("INSERT INTO space_fields(space_id,key,label,type) VALUES(1,'c','C','barcode')"), /CHECK/);
  migrate(db);
  assert.deepEqual(db.prepare('SELECT key,type,unit,options,position FROM space_fields ORDER BY position').all().map((r) => ({ ...r })), [
    { key: 'box', type: 'dimensions', unit: 'cm', options: null, position: 2 },
    { key: 'g', type: 'select', unit: null, options: '["a","b"]', position: 3 },
  ]);
  db.exec("INSERT INTO space_fields(space_id,key,label,type) VALUES(1,'c','C','barcode')");
  assert.throws(() => db.exec("INSERT INTO space_fields(space_id,key,label,type) VALUES(1,'z','Z','color')"), /CHECK/);
});

test('migration 29 adds the private flag, off for existing fields', () => {
  const db = fresh();
  migrate(db, migrations.filter((m) => m.v < 29));
  db.exec("INSERT INTO users(handle,password) VALUES('ash','x')");
  db.exec("INSERT INTO spaces(user_id,kind,name,palette,mark) VALUES(1,'custom','S','indigo','box')");
  db.exec("INSERT INTO space_fields(space_id,key,label,type,position) VALUES(1,'serial','Sériové číslo','text',0)");
  migrate(db);
  assert.equal(db.prepare('SELECT private FROM space_fields').get().private, 0);
  db.exec("INSERT INTO space_fields(space_id,key,label,type,private) VALUES(1,'s2','S2','text',1)");
  assert.equal(db.prepare("SELECT private FROM space_fields WHERE key='s2'").get().private, 1);
});

test('a database from a newer release is left alone (code rollback)', () => {
  const db = fresh();
  db.exec('PRAGMA user_version=999');
  assert.equal(migrate(db), 999);
});

test('a failing step rolls back and keeps the previous version', () => {
  const db = fresh();
  const list = [
    { v: 1, name: 'one', up: (d) => d.exec('CREATE TABLE IF NOT EXISTS t1(x)') },
    {
      v: 2,
      name: 'two',
      up: (d) => {
        d.exec('CREATE TABLE IF NOT EXISTS t2(x)');
        throw new Error('boom');
      },
    },
  ];
  assert.throws(() => migrate(db, list), /boom/);
  assert.equal(version(db), 1);
  assert.equal(db.prepare("SELECT count(*) n FROM sqlite_master WHERE name='t2'").get().n, 0);
});

test('user columns are added only when missing', () => {
  const db = fresh();
  addUserColumn(db, 'ui_note', "TEXT DEFAULT ''");
  addUserColumn(db, 'ui_note', "TEXT DEFAULT ''");
  assert.ok(db.prepare('PRAGMA table_info(users)').all().some((c) => c.name === 'ui_note'));
  assert.throws(() => addUserColumn(db, 'bad;name', 'TEXT'));
});

test('migration 40 adds the packaging marks, also to listings stored in the change history', () => {
  const db = fresh();
  migrate(db, migrations.filter((m) => m.v < 40));
  // The history table is created by the server (installJournal), not by a migration.
  db.exec('CREATE TABLE journal_rows(seq INTEGER PRIMARY KEY,action_id INTEGER,owner INTEGER,tbl TEXT,k_old TEXT,k_new TEXT,old TEXT,new TEXT)');
  const old = '{"user_id":1,"printing_id":"p","kind":"offer","qty":1}';
  db.prepare("INSERT INTO journal_rows(tbl,old,new) VALUES('listings',NULL,?),('wish_items',NULL,?)").run(old, old);
  migrate(db);
  const rows = db.prepare('SELECT old,new FROM journal_rows ORDER BY seq').all();
  // Same text as the history triggers write for an unmarked listing: undo compares it as a string.
  const cols = db.prepare('PRAGMA table_info(listings)').all().map((c) => c.name);
  assert.deepEqual(cols, ['user_id', 'printing_id', 'kind', 'qty', 'sleeved', 'sealed']);
  assert.equal(rows[0].new, '{"user_id":1,"printing_id":"p","kind":"offer","qty":1,"sleeved":0,"sealed":0}');
  assert.equal(rows[0].old, null);
  assert.equal(rows[1].new, old);
});
