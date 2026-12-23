// Image takedowns: when a rights holder asks, card pictures go away at once, for a whole game
// ("op"), a set ("op-op01", "base1") or one card ("op-op01-001"). Card data, prices and collections
// stay; only the picture is gone, everywhere the app shows it.
//
// How it holds (server/schema.sql): taking down nulls cards.image and drops card_fronts rows of the
// hits, keeping each original in image_takedown_saved. Triggers do the same for every later write, so
// a catalogue load or the daily refresh can never bring a removed picture back. Our own files under
// /assets/card-fronts/ are refused by the static server too (blockedAsset), also for a browser that
// still has the old address. Lifting a takedown puts the saved originals back.
//
// Admin: Správa katalogu → Stažení obrázků, or `node scripts/manage.mjs takedown add <scope> <target> [note]`.
// The process for rights holders is in data/legal/terms.cs.md (§ Duševní vlastnictví).
import { one, all, run, str, fail, transaction, GAMES } from './db.mjs';
import { register } from './v2/routes.mjs';

const SCOPES = ['game', 'set', 'card'];

let blocked = null; // local picture paths that are taken down, for the static server
const refresh = () => {
  blocked = new Set(
    all("SELECT value FROM image_takedown_saved WHERE value LIKE '/assets/%'").map((r) => r.value.replace(/\.thumb(\.\w+)$/, '$1')),
  );
};

/** Whether the static server must refuse this path (a picture that was taken down, or its thumbnail). */
export function blockedAsset(path) {
  if (!path.startsWith('/assets/card-fronts/')) return false;
  // Sealed products: sealed/<set>/… for Pokémon, sealed/ygo/<set code>.jpg for Yu-Gi-Oh! sets.
  const sealed = /^\/assets\/card-fronts\/sealed\/([^/]+)\/([^/.]+)/.exec(path);
  if (sealed) {
    const [game, set] = sealed[1] === 'ygo' ? ['ygo', 'ygo-' + sealed[2]] : ['pokemon', sealed[1]];
    return !!one("SELECT 1 FROM image_takedowns WHERE (scope='game' AND target=?) OR (scope='set' AND target=?)", game, set);
  }
  if (!blocked) refresh();
  return blocked.has(path.replace(/\.thumb(\.\w+)$/, '$1'));
}

/** Takes the pictures of the current hits down (the triggers cover every later write). */
function apply() {
  run(
    `INSERT OR REPLACE INTO image_takedown_saved SELECT 'card',id,image FROM cards
     WHERE image IS NOT NULL AND id IN (SELECT card_id FROM image_takedown_hits)`,
  );
  run('UPDATE cards SET image=NULL WHERE image IS NOT NULL AND id IN (SELECT card_id FROM image_takedown_hits)');
  run(
    `INSERT OR REPLACE INTO image_takedown_saved SELECT 'front',card_id,asset FROM card_fronts
     WHERE card_id IN (SELECT card_id FROM image_takedown_hits)`,
  );
  run('DELETE FROM card_fronts WHERE card_id IN (SELECT card_id FROM image_takedown_hits)');
}

/** Puts back the pictures no takedown covers any more. */
function restore() {
  const back = all('SELECT kind,card_id,value FROM image_takedown_saved WHERE card_id NOT IN (SELECT card_id FROM image_takedown_hits)');
  for (const r of back) {
    if (r.kind === 'card') run('UPDATE cards SET image=? WHERE id=? AND image IS NULL', r.value, r.card_id);
    else run('INSERT OR IGNORE INTO card_fronts SELECT id,? FROM cards WHERE id=?', r.value, r.card_id);
    run('DELETE FROM image_takedown_saved WHERE kind=? AND card_id=?', r.kind, r.card_id);
  }
  return back.length;
}

const count = (t) =>
  one(
    `SELECT count(DISTINCT card_id) n FROM image_takedown_saved WHERE card_id IN (
       SELECT c.id FROM cards c WHERE ${t.scope === 'card' ? 'c.id=?' : t.scope === 'set' ? 'c.set_id=?' : "CASE WHEN c.id GLOB 'mtg-*' THEN 'mtg' WHEN c.id GLOB 'ygo-*' THEN 'ygo' WHEN c.id GLOB 'op-*' THEN 'op' ELSE 'pokemon' END=?"})`,
    t.target,
  ).n;

export function listTakedowns() {
  return all('SELECT id,scope,target,note,created FROM image_takedowns ORDER BY id DESC').map((t) => ({ ...t, pictures: count(t) }));
}

/** Adds a takedown and applies it at once; returns it with the number of pictures it removed. */
export function addTakedown(scope, target, note = '') {
  if (!SCOPES.includes(scope)) fail('invalid_choice');
  target = str(target, 120).trim();
  if (scope === 'game' && !GAMES.includes(target)) fail('invalid_choice');
  if (scope === 'set' && !one('SELECT 1 FROM sets WHERE id=?', target)) fail('set_not_found', 404);
  if (scope === 'card' && !one('SELECT 1 FROM cards WHERE id=?', target)) fail('card_not_found', 404);
  transaction(() => {
    run('INSERT INTO image_takedowns(scope,target,note) VALUES(?,?,?) ON CONFLICT(scope,target) DO UPDATE SET note=excluded.note', scope, target, note ? str(note, 500) : '');
    apply();
  });
  refresh();
  const t = one('SELECT id,scope,target,note,created FROM image_takedowns WHERE scope=? AND target=?', scope, target);
  return { ...t, pictures: count(t) };
}

/** Lifts a takedown; the pictures it held come back unless another takedown still covers them. */
export function removeTakedown(id) {
  let restored = 0;
  transaction(() => {
    if (!run('DELETE FROM image_takedowns WHERE id=?', Number(id)).changes) fail('not_found', 404);
    restored = restore();
  });
  refresh();
  return { restored };
}

register({
  'GET admin/takedowns': { auth: 'admin', fn: () => ({ takedowns: listTakedowns() }) },
  'POST admin/takedown': { auth: 'admin', fn: ({ b }) => addTakedown(String(b.scope || ''), String(b.target || ''), String(b.note || '')) },
  'POST admin/takedown-remove': { auth: 'admin', fn: ({ b }) => removeTakedown(b.id) },
});

