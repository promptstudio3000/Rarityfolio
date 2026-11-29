import { env } from './env.mjs';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync, openSync, closeSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { AsyncLocalStorage } from 'node:async_hooks';
import { migrate } from './migrations.mjs';
export const root = fileURLToPath(new URL('../', import.meta.url));
// Without RARITYFOLIO_DB a local copy keeps using runtime/pokelandia.sqlite from before the rename.
const legacyFile = root + 'runtime/pokelandia.sqlite';
const defaultFile = !existsSync(root + 'runtime/rarityfolio.sqlite') && existsSync(legacyFile) ? legacyFile : root + 'runtime/rarityfolio.sqlite';
export const databaseFile = resolve(env('DB') || defaultFile);
mkdirSync(dirname(databaseFile), { recursive: true, mode: 0o700 });
closeSync(openSync(databaseFile, 'a', 0o600));
export const db = new DatabaseSync(databaseFile);
db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
// Additive, versioned steps for the V2 collector edition (see migrations.mjs).
migrate(db);
// Japanese cards (ids "ja-…", server/jp-catalogue.mjs) are switched on per device; a request
// runs inside withLanguages() and lang_hidden(id) tells queries to leave them out. Outside a
// request (background jobs, direct calls in tests) they count as switched off.
// Other card games share the catalogue tables with an id prefix ("mtg-…", server/mtg-catalogue.mjs;
// "ygo-…", server/ygo-catalogue.mjs; "op-…", server/op-catalogue.mjs).
// The request's game (header X-Collector-Game, Pokémon without it) hides every other game's sets,
// cards and printings through the same lang_hidden(id), so queries that already leave out Japanese
// cards also stay inside the active game. Outside a request the game is Pokémon.
export const GAMES = ['pokemon', 'mtg', 'ygo', 'op'];
const PREFIX = { mtg: 'mtg-', ygo: 'ygo-', op: 'op-' };
const OTHER = Object.entries(PREFIX);
/** The game of a set, card or printing id: its prefix, Pokémon without one. */
export const gameOf = (id) => (typeof id === 'string' && OTHER.find(([, p]) => id.startsWith(p))?.[0]) || 'pokemon';
/** SQL that keeps only Pokémon rows of an id column (no other game's prefix), for Pokémon-only readers. */
export const pokemonOnly = (col) => OTHER.map(([, p]) => `${col} NOT LIKE '${p}%'`).join(' AND ');
const languages = new AsyncLocalStorage();
export const withLanguages = (jp, fn, game = 'pokemon') =>
  languages.run({ jp: !!jp, game: GAMES.includes(game) ? game : 'pokemon' }, fn);
export const jpShown = () => languages.getStore()?.jp === true;
export const activeGame = () => languages.getStore()?.game || 'pokemon';
db.function('lang_hidden', { deterministic: false }, (id) =>
  typeof id !== 'string' ? 0 : gameOf(id) !== activeGame() ? 1 : id.startsWith('ja-') && !jpShown() ? 1 : 0,
);
db.function('game_of', { deterministic: true }, (id) => gameOf(id));
db.function('active_game', { deterministic: false }, () => activeGame());
/**
 * lang_hidden(col)=0 as plain SQL, for the catalogue's hot queries: a JavaScript function called on
 * every row of a 150k-row scan costs ~25 ms. The unary + keeps SQLite off the id index, which is
 * slower than a scan when a whole game matches. The SQL text differs per game and switch, so each
 * variant is its own cached statement.
 */
/** Only the active game's rows of an id column, as plain SQL (Japanese cards are not touched). */
const notOther = (col) => OTHER.map(([, p]) => `+${col} NOT GLOB '${p}*'`).join(' AND ');
export const gameVisible = (col) => (PREFIX[activeGame()] ? `+${col} GLOB '${PREFIX[activeGame()]}*'` : notOther(col));
export const catalogVisible = (col) =>
  PREFIX[activeGame()]
    ? `+${col} GLOB '${PREFIX[activeGame()]}*'`
    : notOther(col) + (jpShown() ? '' : ` AND +${col} NOT GLOB 'ja-*'`);
const statements = new Map();
const MAX_STATEMENTS = 500;
function statement(sql) {
  let stmt = statements.get(sql);
  if (stmt) {
    // Touch for LRU eviction.
    statements.delete(sql);
    statements.set(sql, stmt);
    return stmt;
  }
  stmt = db.prepare(sql);
  statements.set(sql, stmt);
  if (statements.size > MAX_STATEMENTS) statements.delete(statements.keys().next().value);
  return stmt;
}
export const one = (sql, ...args) => statement(sql).get(...args);
export const all = (sql, ...args) => statement(sql).all(...args);
export const run = (sql, ...args) => statement(sql).run(...args);
let savepoint = 0;
export function transaction(fn) {
  if (db.isTransaction) {
    const name = 'pokelandia_' + ++savepoint;
    db.exec('SAVEPOINT ' + name);
    try {
      const result = fn();
      db.exec('RELEASE ' + name);
      return result;
    } catch (error) {
      db.exec('ROLLBACK TO ' + name);
      db.exec('RELEASE ' + name);
      throw error;
    }
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
export function fail(message, status = 400) {
  throw Object.assign(new Error(message), { status });
}
export const hash = (text) => createHash('sha256').update(text).digest('hex');
export function str(value, max = 250, required = true) {
  if (value == null && !required) return '';
  if (typeof value !== 'string' || value.length > max || (required && !value.trim()))
    fail('invalid_text');
  return value.trim();
}
export function int(value, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) fail('invalid_number');
  return value;
}
export function url(value, local = false) {
  if (!value) return '';
  if (local && /^\/assets\/[\w./-]+$/.test(value) && !value.includes('..')) return value;
  try {
    const u = new URL(value);
    if (u.protocol === 'https:' && !u.username && !u.password) return u.href;
  } catch {}
  fail('invalid_url');
}
export const now = () => new Date().toISOString();
export function albumFor(user, id) {
  const album = id
    ? one('SELECT * FROM albums WHERE user_id=? AND id=?', user, id)
    : one('SELECT * FROM albums WHERE user_id=? ORDER BY id LIMIT 1', user);
  if (!album) fail('album_not_found', 404);
  return album.id;
}
export function quantity(user, printing) {
  return one(
    'SELECT coalesce(sum(qty),0) n FROM holdings WHERE user_id=? AND printing_id=?',
    user,
    printing,
  ).n;
}
export function changeQuantity(user, printing, album, delta) {
  if (!one('SELECT id FROM printings WHERE id=?', printing)) fail('printing_not_found', 404);
  const current =
    one(
      'SELECT qty FROM holdings WHERE user_id=? AND printing_id=? AND album_id=?',
      user,
      printing,
      album,
    )?.qty || 0;
  const next = current + delta;
  if (next < 0 || next > 999999) fail('invalid_quantity', 409);
  if (delta < 0) {
    const graded = one(
      'SELECT count(*) n FROM grades WHERE user_id=? AND printing_id=?',
      user,
      printing,
    ).n;
    if (quantity(user, printing) + delta < graded) fail('graded_copy', 409);
  }
  if (next === 0)
    run(
      'DELETE FROM holdings WHERE user_id=? AND printing_id=? AND album_id=?',
      user,
      printing,
      album,
    );
  else
    run(
      'INSERT INTO holdings VALUES(?,?,?,?,?) ON CONFLICT(user_id,printing_id,album_id) DO UPDATE SET qty=excluded.qty,updated=CASE WHEN excluded.qty>holdings.qty THEN excluded.updated ELSE holdings.updated END',
      user,
      printing,
      album,
      next,
      now(),
    );
  const total = quantity(user, printing);
  run(
    "DELETE FROM listings WHERE user_id=? AND printing_id=? AND kind='offer' AND qty>?",
    user,
    printing,
    total,
  );
}
