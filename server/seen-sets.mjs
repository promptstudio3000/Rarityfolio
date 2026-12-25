// What the collections of things seen share (art in museums: server/art-sets.mjs, films:
// server/film-sets.mjs). In such a collection "owned" means seen and "wanted" means "want to
// see"; an item counts for a work of the catalogue when its catalog_ref is the work ("wd:Q…").
import { all, fail } from './db.mjs';
import { ownSpace, saveItem } from './collections.mjs';

/** The collector's collection, which must be made from the given template. */
export function seenSpace(u, sp, preset, error) {
  const s = ownSpace(u, sp);
  if (s.preset !== preset) fail(error, 409);
  return s;
}

/** ref → { owned: times seen, wanted, id: the first item, wantedId } for one collection. */
export function holdings(u, s) {
  const map = new Map();
  for (const r of all(
    `SELECT id,catalog_ref,state,qty FROM items WHERE space_id=? AND user_id=? AND removed IS NULL AND catalog_ref LIKE 'wd:%' ORDER BY id`,
    s.id,
    u,
  )) {
    const h = map.get(r.catalog_ref) || { owned: 0, wanted: 0, id: null, wantedId: null };
    if (r.state === 'owned') {
      h.owned += r.qty;
      h.id ??= r.id;
    } else {
      h.wanted++;
      h.wantedId ??= r.id;
    }
    map.set(r.catalog_ref, h);
  }
  return map;
}
const NONE = { owned: 0, wanted: 0, id: null, wantedId: null };
export const statusOf = (w, map) => {
  const h = map.get(w.ref) || NONE;
  return { owned: h.owned, wanted: h.owned ? 0 : h.wanted, item: h.id, wantedItem: h.wantedId };
};

/**
 * "Viděno" / "Chci vidět" on a work of a set: a new item made from the catalogue (`item`, what
 * the work gives it), or a wanted one moved to seen with the day it was seen.
 */
export function markSeen(u, s, w, state, item) {
  const st = statusOf(w, holdings(u, s));
  if (state === 'owned' && !st.owned && st.wantedItem) return saveItem(u, { id: st.wantedItem, state: 'owned', ...(item.f_seen_date ? { f_seen_date: item.f_seen_date } : {}) });
  if (st.owned || (state === 'wanted' && st.wanted)) return { ok: true, already: true, id: st.item || st.wantedItem };
  return saveItem(u, { space: s.id, state, qty: 1, ...item });
}

/** The day a work was seen, as the collector's calendar gave it, or null. */
export const seenDay = (date) => (/^\d{4}-\d{2}-\d{2}$/.test(String(date || '')) ? date : null);
