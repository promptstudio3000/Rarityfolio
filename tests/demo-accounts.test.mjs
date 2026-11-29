import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'rf-demo-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
delete process.env.RARITYFOLIO_DEMO_MARKET;

const { db, one, run, changeQuantity } = await import('../server/db.mjs');
const { upsertSet, importRows } = await import('../server/importer.mjs');
const { seedDemo, removeDemo, listDemo } = await import('../scripts/seed-demo-accounts.mjs');
const { hiddenFor } = await import('../server/v2/safety.mjs');
const { demoIds } = await import('../server/demo.mjs');
const { routes } = await import('../server/v2/routes.mjs');

const src = 'https://example.test/fixture';
const call = (key, u, q = {}) => routes.get(key).fn({ u, q, b: {} });
let real;

// Two sets the demo accounts collect: Pokémon 151 and Magic Bloomburrow (the others are missing,
// as on a server without their catalogue, and are skipped).
function fixtureSet(id, variant, n) {
  upsertSet({ id, code: id.toUpperCase(), name: id + ' fixture', series: 'X', released: '2025-01-01', source: src });
  const rows = [];
  for (let i = 1; i <= n; i++) {
    const card = `${id}-${String(i).padStart(3, '0')}`;
    rows.push({ kind: 'card', id: card, set_id: id, number: String(i), name: 'Card ' + i, image: `https://img.example.test/${card}.webp`, source: src });
  }
  importRows('fixture-' + id, rows);
  run('INSERT OR IGNORE INTO variants(id) VALUES(?)', variant);
  for (let i = 1; i <= n; i++) {
    const card = `${id}-${String(i).padStart(3, '0')}`;
    run("INSERT INTO printings(id,card_id,variant,lang,source) VALUES(?,?,?,'en',?)", `${card}:${variant}:`, card, variant, src);
  }
  for (let i = 1; i <= n; i++)
    run("INSERT INTO prices(printing_id,amount,currency,observed,source) VALUES(?,?,'USD','2026-11-24',?)", `${id}-${String(i).padStart(3, '0')}:${variant}:`, 1 + (i % 9) * 4, src);
}

before(() => {
  fixtureSet('sv03.5', 'Normal', 60);
  fixtureSet('mtg-blb', 'Nonfoil', 60);
  real = Number(run("INSERT INTO users(handle,password,visible) VALUES('real','x:y',1)").lastInsertRowid);
  const album = Number(run("INSERT INTO albums(user_id,name) VALUES(?,'Binder')", real).lastInsertRowid);
  changeQuantity(real, 'sv03.5-001:Normal:', album, 3);
  run("INSERT INTO listings(user_id,printing_id,kind,qty) VALUES(?,'sv03.5-001:Normal:','offer',2)", real);
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('seed creates the demo collectors with sets over 20 %, offers, wants and trades', () => {
  const out = seedDemo({ password: 'demo-test-123' });
  assert.equal(out.logins.length, 7);
  assert.ok(out.logins.every((l) => l.password === 'demo-test-123'));
  const ids = [...demoIds()];
  assert.equal(ids.length, 7);
  const pokemon = one("SELECT id FROM users WHERE handle='demo-pokemon'").id;
  const owned = one("SELECT count(DISTINCT p.card_id) n FROM holdings h JOIN printings p ON p.id=h.printing_id JOIN cards c ON c.id=p.card_id WHERE h.user_id=? AND c.set_id='sv03.5'", pokemon).n;
  assert.ok(owned >= 0.2 * 60, `owns ${owned} of 60`);
  // demo-yugioh and demo-onepiece have no set in this catalogue (only 151 and Bloomburrow), the others do.
  for (const l of listDemo()) if (!['demo-yugioh', 'demo-onepiece'].includes(l.handle)) assert.ok(l.cards > 0, l.handle);
  assert.ok(one("SELECT count(*) n FROM listings WHERE kind='offer' AND user_id IN (SELECT value FROM json_each(?))", JSON.stringify(ids)).n > 10);
  assert.ok(one("SELECT count(*) n FROM listings WHERE kind='want' AND user_id IN (SELECT value FROM json_each(?))", JSON.stringify(ids)).n > 0);
  assert.ok(out.trades >= 4);
  assert.ok(one("SELECT count(*) n FROM trade2 WHERE state='completed'").n >= 1);
  // Coins and own collections of demo-mince and demo-mix.
  const mince = one("SELECT id FROM users WHERE handle='demo-mince'").id;
  assert.ok(one("SELECT count(*) n FROM items i JOIN spaces s ON s.id=i.space_id WHERE i.user_id=? AND s.kind='coins' AND i.state='owned'", mince).n > 20);
  assert.ok(one("SELECT count(*) n FROM spaces WHERE user_id=? AND preset='postcards'", mince).n === 1);
  // The central account holds every card and own-collection item of the others.
  const central = one("SELECT id FROM users WHERE handle='demo-vse'").id;
  const others = JSON.stringify(ids.filter((id) => id !== central));
  const distinct = (u) => one('SELECT count(DISTINCT printing_id) n FROM holdings WHERE user_id IN (SELECT value FROM json_each(?))', JSON.stringify(u)).n;
  // (apart from cards that changed hands in its own completed trades afterwards)
  const missing = one(
    `SELECT count(DISTINCT printing_id) n FROM holdings WHERE user_id IN (SELECT value FROM json_each(?))
     AND printing_id NOT IN (SELECT printing_id FROM holdings WHERE user_id=?)
     AND printing_id NOT IN (SELECT i.printing_id FROM trade2_items i JOIN trade2 t ON t.id=i.trade_id WHERE (t.a_user=? OR t.b_user=?) AND t.state='completed')`,
    others,
    central,
    central,
    central,
  ).n;
  assert.equal(missing, 0);
  assert.ok(distinct([central]) >= distinct(JSON.parse(others)) - 10);
  assert.equal(
    one('SELECT count(*) n FROM items WHERE user_id=? AND removed IS NULL', central).n,
    one('SELECT count(*) n FROM items WHERE user_id IN (SELECT value FROM json_each(?)) AND removed IS NULL', others).n,
  );
  assert.ok(one('SELECT count(*) n FROM trade2 WHERE a_user=? OR b_user=?', central, central).n > 0);
  // Demo accounts trade with each other.
  assert.ok(call('GET trade-matches', pokemon, { scope: 'world' }).length > 0);
});

test('demo accounts stay out of real collectors\' Market, but not of admins or each other', () => {
  const ids = [...demoIds()];
  const hidden = hiddenFor(real);
  assert.ok(ids.every((id) => hidden.has(id)));
  assert.ok(!hiddenFor(ids[0]).has(ids[1]));
  run('INSERT INTO admins(user_id) VALUES(?)', real);
  assert.ok(!hiddenFor(real).has(ids[0]));
  run('DELETE FROM admins WHERE user_id=?', real);
  process.env.RARITYFOLIO_DEMO_MARKET = 'public';
  assert.ok(!hiddenFor(real).has(ids[0]));
  delete process.env.RARITYFOLIO_DEMO_MARKET;
});

test('seed again keeps passwords; remove leaves nothing of the demo accounts', () => {
  const before = one("SELECT password FROM users WHERE handle='demo-magic'").password;
  const again = seedDemo();
  assert.ok(again.logins.every((l) => l.password === '(beze změny)'));
  assert.equal(one("SELECT password FROM users WHERE handle='demo-magic'").password, before);
  const removed = removeDemo();
  assert.equal(removed.length, 7);
  assert.equal(demoIds().size, 0);
  assert.equal(one("SELECT count(*) n FROM users WHERE handle LIKE 'demo-%'").n, 0);
  assert.equal(one('SELECT count(*) n FROM trade2').n, 0);
  assert.equal(one('SELECT count(*) n FROM items').n, 0);
  assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
  // The real collector is untouched.
  assert.equal(one("SELECT count(*) n FROM listings WHERE user_id=?", real).n, 1);
});
