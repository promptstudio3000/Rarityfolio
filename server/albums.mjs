// Binder management: list with counts, rename, delete. A deleted binder hands everything that
// points at it (cards, V2 copies, import allocations, pending source cards, goals, imports,
// old pack sessions) to another binder of the same account, so nothing is lost or orphaned.
import { all, one, run, transaction, fail, str, int, albumFor, now } from './db.mjs';

const id = (value) => int(Number(value), 1, Number.MAX_SAFE_INTEGER);

export function albumList(user) {
  return all(
    `SELECT a.id,a.name,
       coalesce((SELECT sum(qty) FROM card_holdings h WHERE h.user_id=a.user_id AND h.album_id=a.id),0) cards
     FROM albums a WHERE a.user_id=? ORDER BY a.id`,
    user,
  );
}

export function renameAlbum(user, body) {
  const album = albumFor(user, id(body.album)),
    name = str(body.name, 70);
  if (one('SELECT id FROM albums WHERE user_id=? AND name=? AND id<>?', user, name, album)) fail('album_exists', 409);
  run('UPDATE albums SET name=? WHERE user_id=? AND id=?', name, user, album);
  return { id: album, name };
}

/** Deletes a binder; a binder with cards needs `into`, the binder that receives them. */
export function deleteAlbum(user, body) {
  return transaction(() => {
    const album = albumFor(user, id(body.album));
    const other = one('SELECT id FROM albums WHERE user_id=? AND id<>? ORDER BY id LIMIT 1', user, album);
    if (!other) fail('last_album', 409);
    const cards = one('SELECT coalesce(sum(qty),0) n FROM card_holdings WHERE user_id=? AND album_id=?', user, album).n;
    if (cards && !body.into) fail('album_not_empty', 409);
    const target = body.into ? albumFor(user, id(body.into)) : other.id;
    if (target === album) fail('invalid_album');
    // Copies move first: deleting the old holdings would otherwise retire them (copies_drop).
    run('UPDATE copies SET album_id=? WHERE user_id=? AND album_id=?', target, user, album);
    run(
      `INSERT INTO holdings(user_id,printing_id,album_id,qty,updated)
       SELECT user_id,printing_id,?,qty,? FROM holdings WHERE user_id=? AND album_id=?
       ON CONFLICT(user_id,printing_id,album_id) DO UPDATE SET qty=holdings.qty+excluded.qty,updated=excluded.updated`,
      target,
      now(),
      user,
      album,
    );
    run('DELETE FROM holdings WHERE user_id=? AND album_id=?', user, album);
    for (const table of ['external_allocations', 'source_album_cards', 'opened_packs', 'goals', 'user_imports'])
      run(`UPDATE ${table} SET album_id=? WHERE user_id=? AND album_id=?`, target, user, album);
    run('DELETE FROM albums WHERE user_id=? AND id=?', user, album);
    return { ok: true, moved: cards, into: target };
  });
}
