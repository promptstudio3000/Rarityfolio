// App Store readiness (docs/appstore/plan-kodu.md, C): account deletion removes every row of the
// member, keeps other members' trades with the '[deleted]' user, AI routes need consent,
// registration needs the Terms, public text passes the blocklist, /privacy and /terms are served.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'rf-account-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');

const { db, one, all, run, changeQuantity } = await import('../server/db.mjs');
const { upsertSet, importRows } = await import('../server/importer.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');
const { purgeUser, deletedUserId, setAiConsent, hasAiConsent, requireAiConsent } = await import('../server/account.mjs');
const { isObjectionable } = await import('../server/text-filter.mjs');
const { legalPage, markdownToHtml } = await import('../server/legal.mjs');
const { authenticate } = await import('../server/auth.mjs');

const src = 'https://example.test/fixture';
const call = (key, u, b = {}, q = {}) => routes.get(key).fn({ u, b, q, user: one('SELECT * FROM users WHERE id=?', u) });
let ash, misty;

before(() => {
  upsertSet({ id: 'set1', code: 'TST', name: 'Test', series: 'T', released: '2026-01-01', source: src });
  const rows = [];
  for (const id of ['c1', 'c2']) {
    rows.push({ kind: 'card', id, set_id: 'set1', number: id.slice(1), name: id, image: `https://images.example.test/${id}.webp`, source: src });
    rows.push({ kind: 'printing', id: `${id}:N`, card_id: id, variant: 'Normal', lang: 'en', source: src });
  }
  importRows('fixture', rows);
  ash = Number(run("INSERT INTO users(handle,password,visible) VALUES('ash','hash',1)").lastInsertRowid);
  misty = Number(run("INSERT INTO users(handle,password,visible) VALUES('misty','hash',1)").lastInsertRowid);
  const a = Number(run("INSERT INTO albums(user_id,name) VALUES(?,'A')", ash).lastInsertRowid);
  const m = Number(run("INSERT INTO albums(user_id,name) VALUES(?,'M')", misty).lastInsertRowid);
  changeQuantity(ash, 'c1:N', a, 3);
  changeQuantity(misty, 'c2:N', m, 3);
  run("INSERT INTO listings(user_id,printing_id,kind,qty) VALUES(?,'c2:N','offer',2)", misty);
  run("INSERT INTO listings(user_id,printing_id,kind,qty) VALUES(?,'c1:N','offer',1)", ash);
  run("INSERT INTO notes(user_id,card_id,note) VALUES(?,'c1','moje')", ash);
  run("INSERT INTO sessions VALUES('tok',?,9999999999)", ash);
});

after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('deleting an account removes its rows and keeps the other member’s trades', () => {
  const finished = call('POST trade', misty, { partner: ash, give: [{ printing: 'c2:N', qty: 1 }], want: [{ printing: 'c1:N', qty: 1 }], protection: 'tracked' }).id;
  run("UPDATE trade2 SET state='completed' WHERE id=?", finished);
  run("INSERT INTO trade_reviews(trade_id,author,subject,rating,comment) VALUES(?,?,?,5,'super')", finished, ash, misty);
  const open = call('POST trade', misty, { partner: ash, give: [{ printing: 'c2:N', qty: 1 }], want: [{ printing: 'c1:N', qty: 1 }], protection: 'direct' }).id;
  setAiConsent(one('SELECT * FROM users WHERE id=?', ash), true);

  purgeUser(ash);

  const gone = deletedUserId();
  assert.ok(gone > 0);
  assert.equal(one('SELECT 1 x FROM users WHERE id=?', ash), undefined);
  // No table keeps a column that points at the deleted id.
  for (const { name } of all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")) {
    const cols = all(`PRAGMA table_info("${name}")`).map((c) => c.name);
    const fkCols = all(`PRAGMA foreign_key_list("${name}")`).filter((f) => f.table === 'users').map((f) => f.from);
    for (const c of new Set([...fkCols, ...cols.filter((c) => ['user_id', 'owner', 'author', 'subject', 'sender', 'recipient', 'a_user', 'b_user', 'closed_by', 'dispute_by'].includes(c))])) {
      assert.equal(one(`SELECT count(*) n FROM "${name}" WHERE "${c}"=?`, ash).n, 0, `${name}.${c}`);
    }
  }
  const t = one('SELECT * FROM trade2 WHERE id=?', finished);
  assert.equal(t.state, 'completed');
  assert.ok([t.a_user, t.b_user].includes(gone) && [t.a_user, t.b_user].includes(misty));
  const r = one('SELECT * FROM trade_reviews WHERE trade_id=?', finished);
  assert.equal(r.author, gone);
  assert.equal(r.comment, null);
  assert.equal(one('SELECT state FROM trade2 WHERE id=?', open).state, 'cancelled');
  assert.equal(all('PRAGMA foreign_key_check').length, 0);
  // Misty's own data is untouched.
  assert.equal(one("SELECT qty FROM listings WHERE user_id=? AND printing_id='c2:N'", misty).qty, 2);
  assert.throws(() => purgeUser(gone), { message: 'not_found' });
});

test('AI routes need the member’s consent', () => {
  const user = one('SELECT * FROM users WHERE id=?', misty);
  assert.equal(hasAiConsent(misty), false);
  assert.throws(() => requireAiConsent(misty), { message: 'ai_consent_required' });
  assert.equal(routes.get('GET import-ai').fn({ user }).enabled, false);
  assert.equal(setAiConsent(user, true).aiConsent, true);
  requireAiConsent(misty);
  assert.equal(setAiConsent(user, false).aiConsent, false);
});

test('registration needs the Terms and a clean handle', async () => {
  const res = { setHeader() {} };
  const req = { headers: {}, socket: { remoteAddress: '127.0.0.9' } };
  const guestId = Number(run('INSERT INTO users(lang) VALUES(?)', 'cs').lastInsertRowid);
  const guest = one('SELECT * FROM users WHERE id=?', guestId);
  await assert.rejects(authenticate(req, res, guest, { handle: 'NovyHrac', password: 'dlouhe-heslo' }, true), { message: 'terms_required' });
  await assert.rejects(authenticate(req, res, guest, { handle: 'kurva99', password: 'dlouhe-heslo', terms: true }, true), { message: 'text_not_allowed' });
  const p = await authenticate(req, res, guest, { handle: 'NovyHrac', password: 'dlouhe-heslo', terms: true }, true);
  assert.equal(p.handle, 'NovyHrac');
  assert.equal(one('SELECT terms_accepted FROM users WHERE id=?', guestId).terms_accepted, '2026-11-29');
});

test('the blocklist catches obvious words and leaves card names alone', () => {
  for (const bad of ['Kurva', 'K.U.R.V.A', 'shitty trade', 'motherfucker', 'ty kokote']) assert.equal(isObjectionable(bad), true, bad);
  for (const ok of ['Pikachu', 'Scunthorpe', 'Picasso', 'Zidane', 'Fukuoka', 'Shiny Charizard', 'Mewtwo', 'debilní kód']) assert.equal(isObjectionable(ok), false, ok);
  assert.throws(() => call('POST collector-settings', misty, { bio: 'jsi kokot' }), { message: 'text_not_allowed' });
});

test('privacy and terms pages render from data/legal', () => {
  const html = legalPage('privacy');
  assert.match(html, /<h1>Zásady ochrany osobních údajů/);
  assert.match(html, /<table>/);
  assert.match(legalPage('terms'), /Nahlásit/);
  assert.equal(legalPage('../package.json'), null);
  assert.equal(markdownToHtml('a <b> **c**'), '<p>a &lt;b&gt; <strong>c</strong></p>');
});

test('the second member of a finished trade can delete the account too (D10)', () => {
  const a = Number(run("INSERT INTO users(handle,password,visible) VALUES('d10a','hash',1)").lastInsertRowid);
  const b = Number(run("INSERT INTO users(handle,password,visible) VALUES('d10b','hash',1)").lastInsertRowid);
  const id = Number(run("INSERT INTO trade2(a_user,b_user,state) VALUES(?,?,'completed')", a, b).lastInsertRowid);
  run("INSERT INTO trade2_items(trade_id,side,printing_id,qty) VALUES(?,'a','c1:N',1)", id);
  run('INSERT INTO trade_reviews(trade_id,author,subject,rating) VALUES(?,?,?,5)', id, a, b);
  run('INSERT INTO trade_reviews(trade_id,author,subject,rating) VALUES(?,?,?,4)', id, b, a);
  purgeUser(a);
  assert.ok(one('SELECT 1 x FROM trade2 WHERE id=?', id));
  purgeUser(b);
  assert.equal(one('SELECT 1 x FROM users WHERE id=?', b), undefined);
  assert.equal(one('SELECT count(*) n FROM trade2 WHERE id=?', id).n, 0);
  assert.equal(one('SELECT count(*) n FROM trade2_items WHERE trade_id=?', id).n, 0);
  assert.equal(one('SELECT count(*) n FROM trade_reviews WHERE trade_id=?', id).n, 0);
  assert.equal(all('PRAGMA foreign_key_check').length, 0);
});

test('a removed photo kept only for Undo and capture files go with the account; shared files stay (D11)', async () => {
  const { installJournal } = await import('../server/journal.mjs');
  const { pathOf } = await import('../server/collections-media.mjs');
  const { capturePath } = await import('../server/collections-captures.mjs');
  const { mkdirSync, writeFileSync, existsSync } = await import('node:fs');
  installJournal();
  const put = (f) => (mkdirSync(join(f, '..'), { recursive: true }), writeFileSync(f, 'x'), f);
  const owner = Number(run("INSERT INTO users(handle,password,visible) VALUES('d11','hash',1)").lastInsertRowid);
  const other = Number(run("INSERT INTO users(handle,password,visible) VALUES('d11b','hash',1)").lastInsertRowid);
  const removed = '1'.repeat(64),
    shared = '2'.repeat(64),
    mesh = '3'.repeat(64);
  // A photo the owner removed earlier: only the change history still knows it.
  const fRemoved = put(pathOf(removed, 'image/jpeg'));
  run(
    "INSERT INTO journal_actions(id,user_id,kind) VALUES(900001,?,'item-photo-remove')",
    owner,
  );
  run(
    "INSERT INTO journal_rows(action_id,owner,tbl,k_old,k_new,old,new) VALUES(900001,?,'item_photos','[1]',NULL,?,NULL)",
    owner,
    JSON.stringify({ id: 1, hash: removed, mime: 'image/jpeg' }),
  );
  // A photo with the same content in both members' collections.
  const fShared = put(pathOf(shared, 'image/jpeg'));
  for (const u of [owner, other]) {
    const sp = call('POST collections', u, { name: 'S' }).id;
    const it = call('POST items', u, { space: sp, title: 'I' }).id;
    run("INSERT INTO item_photos(item_id,role,hash,mime) VALUES(?,'front',?,'image/jpeg')", it, shared);
    if (u === owner) {
      const cap = Number(
        run("INSERT INTO item_captures(item_id,user_id,mode,status,state,verifier) VALUES(?,?,'object','exported','d11-st','v')", it, u).lastInsertRowid,
      );
      run("INSERT INTO item_capture_files(capture_id,role,hash,mime,bytes) VALUES(?,'mesh',?,'model/gltf-binary',1)", cap, mesh);
    }
  }
  const fMesh = put(capturePath(mesh, 'glb'));
  purgeUser(owner);
  assert.equal(existsSync(fRemoved), false);
  assert.equal(existsSync(fMesh), false);
  assert.equal(existsSync(fShared), true);
});
