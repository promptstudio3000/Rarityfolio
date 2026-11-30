// "Chybí mi" of a Coins collection (design/SBIRKY-VRSTVY.md, kap. 8 a F4): the sets of the offline
// coin catalogue (ČNB commemoratives by nominal, €2 commemoratives by year) against the items of
// one collection. An item counts for a catalogue coin when its catalog_ref is the coin itself, the
// Wikidata type the coin is paired with, or the same Numista N#.
// "Mám" and "Hledám" create the item from the catalogue (or move a wanted one into the collection).
import { all, fail } from './db.mjs';
import { register } from './v2/routes.mjs';
import { ownSpace, saveItem } from './collections.mjs';
import { catalogue, coinByRef, coinView, setName } from './coins-catalogue.mjs';

function coinSpace(u, sp) {
  const s = ownSpace(u, sp);
  if (s.kind !== 'coins') fail('not_a_coin_collection', 409);
  return s;
}

/** ref → { owned: pieces, wanted: items, id: the first item } for one collection. */
function holdings(u, s) {
  const map = new Map();
  for (const r of all(
    `SELECT id,catalog_ref,state,qty FROM items WHERE space_id=? AND user_id=? AND removed IS NULL AND catalog_ref IS NOT NULL ORDER BY id`,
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
function statusOf(c, map) {
  const keys = [c.ref, c.type, c.numista ? 'numista:' + c.numista : null].filter(Boolean);
  const out = { owned: 0, wanted: 0, item: null, wantedItem: null };
  for (const k of keys) {
    const h = map.get(k);
    if (!h) continue;
    out.owned += h.owned;
    out.wanted += h.wanted;
    out.item ??= h.id;
    out.wantedItem ??= h.wantedId;
  }
  return out;
}

export function listSets(u, sp, lang = 'en') {
  const s = coinSpace(u, sp);
  const map = holdings(u, s);
  const { sets, byRef } = catalogue();
  return {
    sets: sets.map((set) => {
      let owned = 0,
        wanted = 0;
      const years = [];
      for (const ref of set.refs) {
        const c = byRef.get(ref);
        const st = statusOf(c, map);
        if (st.owned) owned++;
        else if (st.wanted) wanted++;
        years.push(c.year);
      }
      return { key: set.key, name: setName(set, lang), country: set.country, by: set.by, total: set.refs.length, owned, wanted, from: Math.min(...years), to: Math.max(...years) };
    }),
  };
}

export function setView(u, sp, key, lang) {
  const s = coinSpace(u, sp);
  const set = catalogue().sets.find((x) => x.key === key) || fail('set_not_found', 404);
  const map = holdings(u, s);
  const coins = set.refs.map((ref) => {
    const c = coinByRef(ref);
    return { ...coinView(c, lang), order: c.order || '', ...statusOf(c, map) };
  });
  return { set: { key: set.key, name: setName(set, lang), country: set.country, source: set.source, by: set.by, data: set.data || null }, coins };
}

/** "Mám" / "Hledám" from a set: a new item from the catalogue, or a wanted one moved to the collection. */
export function markCoin(u, b) {
  const s = coinSpace(u, b.space);
  const c = coinByRef(String(b.ref || '')) || fail('coin_not_found', 404);
  const state = b.state === 'wanted' ? 'wanted' : 'owned';
  const st = statusOf(c, holdings(u, s));
  if (state === 'owned' && !st.owned && st.wantedItem) return saveItem(u, { id: st.wantedItem, state: 'owned' });
  if (state === 'wanted' && (st.wanted || st.owned)) return { ok: true, already: true };
  const v = coinView(c, b.lang);
  return saveItem(u, {
    space: s.id,
    state,
    title: v.title.slice(0, 200),
    country: v.country,
    face_value: v.value,
    face_unit: v.value != null ? v.unit : null,
    year_from: v.year,
    year_to: v.year,
    catalog_ref: c.ref,
    f_mintage: v.mintage,
    f_diameter: v.diameter,
    f_weight: v.weight,
    note: c.ref.startsWith('ecb:') ? v.name.slice(0, 4000) : null,
  });
}

register({
  'GET coins/sets': { auth: 'user', fn: ({ u, q }) => listSets(u, q.sp, q.lang) },
  'GET coins/set': { auth: 'user', fn: ({ u, q }) => setView(u, q.sp, String(q.key || ''), q.lang) },
  'POST coins/mark': { auth: 'user', fn: ({ u, b }) => markCoin(u, b) },
});
