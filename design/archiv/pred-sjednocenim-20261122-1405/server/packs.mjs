import { pricesForCards } from './market-data.mjs';
import { db, one, all, run, transaction, albumFor, changeQuantity, int, str, fail } from './db.mjs';
export function packView(user, id) {
  const pack = id
    ? one('SELECT * FROM opened_packs WHERE user_id=? AND id=?', user, id)
    : one('SELECT * FROM opened_packs WHERE user_id=? AND closed IS NULL', user);
  if (!pack) return null;
  const rows = all(
    `SELECT c.id,c.name,c.number,c.image,p.id printing_id,p.variant,p.edition,SUM(i.qty) qty
    FROM pack_pulls i JOIN printings p ON p.id=i.printing_id JOIN illustrated_cards c ON c.id=p.card_id
    WHERE i.user_id=? AND i.pack_id=? GROUP BY p.id ORDER BY max(i.rowid) DESC`,
    user,
    pack.id,
  );
  const prices = pricesForCards(
    db,
    rows.map((r) => r.id),
  );
  for (const r of rows) r.printQuotes = prices.get(r.id).filter((p) => p.id === r.printing_id);
  return {
    ...pack,
    rows,
    album: one('SELECT name FROM albums WHERE user_id=? AND id=?', user, pack.album_id).name,
  };
}
export function packAction(user, input) {
  return transaction(() => {
    if (input.action === 'open') {
      const album = albumFor(user, int(input.album, 1, Number.MAX_SAFE_INTEGER));
      const active = packView(user);
      if (active) {
        if (active.album_id !== album) fail('pack_changed', 409);
        return active;
      }
      const id = Number(
        run('INSERT INTO opened_packs(user_id,album_id) VALUES(?,?)', user, album).lastInsertRowid,
      );
      return packView(user, id);
    }
    const id = int(input.id, 1, Number.MAX_SAFE_INTEGER);
    const pack = one('SELECT * FROM opened_packs WHERE user_id=? AND id=?', user, id);
    if (!pack) fail('pack_changed', 409);
    if (input.action === 'close') {
      run(
        'UPDATE opened_packs SET closed=coalesce(closed,CURRENT_TIMESTAMP) WHERE user_id=? AND id=?',
        user,
        id,
      );
      return packView(user, id);
    }
    if (input.action !== 'add') fail('invalid_action');
    const key = str(input.key, 100),
      printing = str(input.printing, 500),
      qty = int(input.qty, 1, 999);
    const previous = one('SELECT * FROM pack_pulls WHERE user_id=? AND request_key=?', user, key);
    if (previous) {
      if (previous.pack_id !== id || previous.qty !== qty || previous.printing_id !== printing)
        fail('pack_changed', 409);
    } else {
      if (pack.closed) fail('pack_changed', 409);
      changeQuantity(user, printing, pack.album_id, qty);
      run('INSERT INTO pack_pulls VALUES(?,?,?,?,?)', user, id, key, printing, qty);
    }
    return packView(user, id);
  });
}
