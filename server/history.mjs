// Pokémon search of the History page (HISTORIE-plan.md §4.7): on which sets a Pokémon appears.
// Matches whole words of the card name, so "Umbreon" finds Umbreon ex, Umbreon VMAX and
// Dark Umbreon but not Umbreonite. Public catalogue data only, no user data.
import { all } from './db.mjs';

const escapeLike = (s) => s.replace(/[\\%_]/g, (c) => '\\' + c);
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function historyPokemon(raw) {
  const q = String(raw || '').trim().replace(/\s+/g, ' ').slice(0, 40);
  if (q.length < 3) return { q, total: 0, sets: [] };
  const word = new RegExp('(^|[^\\p{L}\\p{N}])' + escapeRe(q) + '($|[^\\p{L}\\p{N}])', 'iu');
  const rows = all(
    "SELECT c.id,c.set_id,c.number,c.name,COALESCE(f.asset,c.image) image FROM cards c LEFT JOIN card_fronts f ON f.card_id=c.id WHERE c.type IN ('Pokemon','') AND c.name LIKE ? ESCAPE '\\'",
    '%' + escapeLike(q) + '%',
  ).filter((r) => word.test(r.name));
  const bySet = new Map();
  for (const r of rows) {
    const entry = bySet.get(r.set_id) || { set: r.set_id, count: 0, first: null };
    entry.count++;
    if (!entry.first || r.number.localeCompare(entry.first.number, 'en', { numeric: true }) < 0)
      entry.first = { id: r.id, name: r.name, number: r.number, image: r.image || '' };
    bySet.set(r.set_id, entry);
  }
  return { q, total: rows.length, sets: [...bySet.values()] };
}
