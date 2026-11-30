// P2 · collection goals per set: base set, all cards, master set or a custom variant filter.
import { one, all, run, str, int, fail, albumFor } from '../db.mjs';
import { printedCounts } from '../set-printed-counts.mjs';
import { register } from './routes.mjs';

export const MODES = ['base', 'cards', 'master', 'custom'];
const natural = (a, b) => String(a).localeCompare(String(b), 'en', { numeric: true });

export function scopeRows(u, g) {
  const albumSql = g.album_id ? ' AND h.album_id=?' : '';
  const args = g.album_id ? [g.album_id] : [];
  if (g.mode === 'master' || g.mode === 'custom') {
    const variants = new Set(JSON.parse(g.variants || '[]'));
    return all(
      `SELECT p.id printing_id,p.variant,p.edition,c.id card_id,c.name,c.number,c.rarity,
        (SELECT coalesce(sum(h.qty),0) FROM holdings h WHERE h.user_id=? AND h.printing_id=p.id${albumSql}) qty
       FROM printings p JOIN cards c ON c.id=p.card_id WHERE c.set_id=?`,
      u,
      ...args,
      g.set_id,
    )
      .filter((r) => g.mode === 'master' || variants.has(r.variant))
      .sort((a, b) => natural(a.number, b.number) || natural(a.variant, b.variant));
  }
  const printed = printedCounts[g.set_id] || 0;
  return all(
    `SELECT c.id card_id,c.name,c.number,c.rarity,
      (SELECT coalesce(sum(h.qty),0) FROM card_holdings h WHERE h.user_id=? AND h.card_id=c.id${albumSql}) qty
     FROM cards c WHERE c.set_id=?`,
    u,
    ...args,
    g.set_id,
  )
    .filter((r) => g.mode !== 'base' || !printed || (/^\d+$/.test(r.number) && Number(r.number) <= printed))
    .sort((a, b) => natural(a.number, b.number));
}

export function progress(u, g, missingLimit = 0) {
  const rows = scopeRows(u, g);
  const owned = rows.filter((r) => r.qty > 0).length;
  const set = one('SELECT id,code,name,series,released,logo FROM sets WHERE id=?', g.set_id);
  return {
    id: g.id,
    name: g.name,
    mode: g.mode,
    variants: JSON.parse(g.variants || '[]'),
    album_id: g.album_id,
    album: g.album_id ? one('SELECT name FROM albums WHERE id=?', g.album_id)?.name : null,
    set,
    total: rows.length,
    owned,
    unit: g.mode === 'master' || g.mode === 'custom' ? 'printings' : 'cards',
    missing: missingLimit ? rows.filter((r) => !r.qty).slice(0, missingLimit) : undefined,
    missingTotal: rows.length - owned,
  };
}

const ownGoal = (u, id) => {
  const g = one('SELECT * FROM goals WHERE id=? AND user_id=?', int(Number(id), 1, Number.MAX_SAFE_INTEGER), u);
  if (!g) fail('goal_not_found', 404);
  return g;
};

function createGoal(u, b) {
  const set = one('SELECT id,name FROM sets WHERE id=?', str(b.set, 60));
  if (!set) fail('set_not_found', 404);
  const mode = MODES.includes(b.mode) ? b.mode : fail('invalid_choice');
  const variants =
    mode === 'custom'
      ? [...new Set((Array.isArray(b.variants) ? b.variants : [b.variants]).filter(Boolean).map((v) => str(v, 60)))]
      : [];
  if (mode === 'custom' && !variants.length) fail('variants_required');
  const album = b.album ? albumFor(u, int(Number(b.album), 1, Number.MAX_SAFE_INTEGER)) : null;
  if (one('SELECT count(*) n FROM goals WHERE user_id=?', u).n >= 50) fail('too_many_goals', 409);
  // The app shows the part after the dot in the viewer's language (public/ui.js goalName()).
  const cs = one('SELECT lang FROM users WHERE id=?', u)?.lang === 'cs';
  const labels = cs
    ? { base: 'základní set', cards: 'všechny karty', master: 'master set', custom: 'vlastní výběr' }
    : { base: 'base set', cards: 'all cards', master: 'master set', custom: 'custom selection' };
  const name = b.name ? str(b.name, 80) : `${set.name} · ${labels[mode]}`;
  const id = run(
    'INSERT INTO goals(user_id,name,set_id,mode,variants,album_id) VALUES(?,?,?,?,?,?)',
    u,
    name,
    set.id,
    mode,
    JSON.stringify(variants),
    album,
  ).lastInsertRowid;
  return { id: Number(id) };
}

register({
  'GET goals': {
    auth: 'user',
    // A goal belongs to the game of its set; every game lists its own.
    fn: ({ u }) => all('SELECT * FROM goals WHERE user_id=? AND lang_hidden(set_id)=0 ORDER BY id DESC', u).map((g) => progress(u, g)),
  },
  'GET goal': { auth: 'user', fn: ({ u, q }) => progress(u, ownGoal(u, q.id), 600) },
  'POST goal': { auth: 'user', fn: ({ u, b }) => createGoal(u, b) },
  'POST goal-remove': {
    auth: 'user',
    fn: ({ u, b }) => {
      run('DELETE FROM goals WHERE id=? AND user_id=?', ownGoal(u, b.id).id, u);
      return { ok: true };
    },
  },
  'GET goal-options': {
    auth: 'user',
    fn: ({ q }) => {
      const set = one('SELECT id,name FROM sets WHERE id=?', str(q.set || '-', 60));
      if (!set) fail('set_not_found', 404);
      return {
        set,
        printed: printedCounts[set.id] || 0,
        cards: one('SELECT count(*) n FROM cards WHERE set_id=?', set.id).n,
        variants: all(
          'SELECT p.variant,count(*) n FROM printings p JOIN cards c ON c.id=p.card_id WHERE c.set_id=? GROUP BY p.variant ORDER BY n DESC',
          set.id,
        ),
      };
    },
  },
});
