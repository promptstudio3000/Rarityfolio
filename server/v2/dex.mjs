// P4 · collecting by Pokémon and illustrator: Pokédex binder 1–1025, species and artist
// pages, and a binder page planner (4/9/12 pockets) for albums, goals, sets and the Pokédex.
import { one, all, str, int, fail, activeGame, gameOf } from '../db.mjs';
import { register } from './routes.mjs';
import { speciesList, traitIndex, cardTypes } from './traits.mjs';
import { convert } from './value.mjs';
import { CURRENCIES } from './copies.mjs';
import { scopeRows } from './goals.mjs';

const natural = (a, b) => String(a).localeCompare(String(b), 'en', { numeric: true });

/* ---------- Catalogue-wide caches (rebuilt when the catalogue version changes) ---------- */
let cache = null;
function catalogue() {
  const version = one("SELECT value FROM meta WHERE key='catalog'")?.value || '';
  const priceVersion = one('SELECT max(id) n FROM prices')?.n || 0;
  if (cache && cache.version === version && cache.priceVersion === priceVersion && Date.now() - cache.built < 600000)
    return cache;
  const printingsOf = new Map();
  for (const p of all('SELECT id,card_id FROM printings')) {
    if (!printingsOf.has(p.card_id)) printingsOf.set(p.card_id, []);
    printingsOf.get(p.card_id).push(p.id);
  }
  // Latest reference per printing: TCGplayer USD first, then Cardmarket EUR.
  const price = new Map(
    all(
      `SELECT printing_id,amount,currency FROM (SELECT printing_id,amount,currency,
         row_number() OVER (PARTITION BY printing_id ORDER BY currency='USD' DESC,observed DESC,id DESC) r
         FROM prices WHERE printing_id IS NOT NULL AND currency IN ('USD','EUR')) WHERE r=1`,
    ).map((r) => [r.printing_id, r]),
  );
  cache = { version, priceVersion, built: Date.now(), printingsOf, price };
  return cache;
}
/** Cheapest reference price of any printing of a card, in the requested currency. */
function cheapest(card, currency) {
  const cat = catalogue();
  let best = null;
  for (const p of cat.printingsOf.get(card) || []) {
    const q = cat.price.get(p);
    if (!q) continue;
    const v = convert(q.amount, q.currency, currency);
    if (v != null && (best == null || v < best)) best = v;
  }
  return best == null ? null : Math.round(best * 100) / 100;
}
const owned = (u) =>
  new Map(
    all('SELECT card_id,sum(qty) copies,count(DISTINCT printing_id) prints FROM card_holdings WHERE user_id=? GROUP BY card_id', u).map((r) => [
      r.card_id,
      r,
    ]),
  );
/** Tile-shaped rows (same fields as the V1 catalogue) for a list of card ids. */
export function tiles(u, ids, currency) {
  if (!ids.length) return [];
  const rows = all(
    `SELECT c.id,c.name,c.number,c.rarity,c.image,c.set_id,s.code,s.name set_name,s.released,
       (SELECT count(*) FROM printings p WHERE p.card_id=c.id) printings
     FROM illustrated_cards c JOIN sets s ON s.id=c.set_id WHERE c.id IN (SELECT value FROM json_each(?))`,
    JSON.stringify(ids),
  );
  const mine = owned(u);
  return rows
    .map((r) => {
      const o = mine.get(r.id);
      const price = cheapest(r.id, currency);
      return { ...r, copies: o?.copies || 0, owned_prints: o?.prints || 0, ask: price, ask_czk: currency === 'CZK' ? price : undefined };
    })
    .sort((a, b) => natural(b.released || '', a.released || '') || natural(a.number, b.number) || natural(a.id,b.id));
}

/* ---------- Pokédex binder ---------- */
export function dexBinder(u, currency = 'CZK') {
  const { byDex } = traitIndex();
  const mine = owned(u);
  const species = speciesList();
  const cards = new Map(all('SELECT id,name,number,image,set_id FROM illustrated_cards').map((c) => [c.id, c]));
  const codes = new Map(all('SELECT id,code FROM sets').map((s) => [s.id, s.code]));
  const pick = (c) => (c ? { id: c.id, name: c.name, number: c.number, image: c.image, code: codes.get(c.set_id) } : null);
  const gens = new Map();
  const out = species.map((s) => {
    const ids = (byDex.get(s.dex) || []).filter((id) => cards.has(id));
    const mineIds = ids.filter((id) => mine.has(id));
    let card = null,
      price = null;
    if (mineIds.length) card = pick(cards.get(mineIds[0]));
    else {
      for (const id of ids) {
        const p = cheapest(id, currency);
        if (p != null && (price == null || p < price)) {
          price = p;
          card = pick(cards.get(id));
        }
      }
      if (!card && ids.length) card = pick(cards.get(ids[0]));
    }
    const g = gens.get(s.gen) || { gen: s.gen, total: 0, owned: 0 };
    g.total++;
    if (mineIds.length) g.owned++;
    gens.set(s.gen, g);
    return {
      dex: s.dex,
      name: s.name,
      gen: s.gen,
      cards: ids.length,
      owned: mineIds.length,
      card,
      cheapest: mineIds.length ? null : price,
    };
  });
  return {
    currency,
    total: out.length,
    owned: out.filter((s) => s.owned).length,
    gens: [...gens.values()].sort((a, b) => a.gen - b.gen),
    species: out,
  };
}

export function speciesPage(u, dex, currency) {
  const d = int(Number(dex), 1, 5000);
  const s = speciesList().find((x) => x.dex === d);
  if (!s) fail('species_not_found', 404);
  return { species: s, cards: tiles(u, traitIndex().byDex.get(d) || [], currency) };
}

export function artists(u, q = '') {
  const { byArtist } = traitIndex();
  const mine = owned(u);
  const needle = String(q || '').toLowerCase().trim();
  return [...byArtist.entries()]
    .filter(([name]) => !needle || name.toLowerCase().includes(needle))
    .map(([name, ids]) => ({ name, cards: ids.length, owned: ids.filter((id) => mine.has(id)).length }))
    .sort((a, b) => b.owned - a.owned || b.cards - a.cards || a.name.localeCompare(b.name));
}
function artistSlice(items, requested) {
  const size = 60;
  const pages = Math.max(1, Math.ceil(items.length / size));
  const page = Math.min(pages, Math.max(1, Math.trunc(Number(requested)) || 1));
  return { total: items.length, page, pages, items: items.slice((page - 1) * size, page * size) };
}
export function artistPage(u, name, currency, requested) {
  const n = str(name, 120);
  const ids = traitIndex().byArtist.get(n);
  if (!ids) fail('artist_not_found', 404);
  if (requested === undefined) return { name: n, cards: tiles(u, ids, currency) };
  // Only rank identifiers here. Art, prices and printing counts are needed for the visible page.
  const ranked = all('SELECT c.id,c.number,s.released FROM cards c JOIN sets s ON s.id=c.set_id WHERE c.id IN (SELECT value FROM json_each(?))', JSON.stringify(ids))
    .sort((a, b) => natural(b.released || '', a.released || '') || natural(a.number, b.number) || natural(a.id, b.id));
  const { items, ...meta } = artistSlice(ranked, requested);
  const mine = owned(u);
  return {
    name: n,
    cards: tiles(u, items.map((card) => card.id), currency),
    owned: ranked.reduce((count, card) => count + Number(mine.has(card.id)), 0),
    ...meta,
  };
}

/* ---------- Binder planner ---------- */
const POCKETS = [4, 9, 12];
// Deck-building order: the energy types in the usual order, then trainers, then energy cards.
export const TYPES = ['Grass', 'Fire', 'Water', 'Lightning', 'Psychic', 'Fighting', 'Darkness', 'Metal', 'Dragon', 'Fairy', 'Colorless'];
export const TRAINERS = ['Supporter', 'Item', 'Tool', 'Stadium', 'Technical Machine', "Rocket's Secret Machine"];
/** Supertype, first Pokémon type and trainer kind of a card. */
function kindOf(id, fallback) {
  const t = cardTypes();
  const types = [].concat(t.types[id] || []);
  if (types.length) return { super: 'pokemon', type: types[0], types };
  if (t.trainer[id]) return { super: 'trainer', trainer: t.trainer[id] };
  if (t.energy[id]) return { super: 'energy', energy: t.energy[id] };
  const f = String(fallback || '').toLowerCase();
  return { super: f === 'trainer' ? 'trainer' : f === 'energy' ? 'energy' : f === 'pokemon' ? 'pokemon' : null };
}
const groupKey = (s) => (s.super === 'pokemon' ? s.type || 'pokemon' : s.super === 'trainer' ? s.trainer || 'Trainer' : s.super === 'energy' ? 'Energy' : 'other');
const groupRank = (s) =>
  s.super === 'pokemon'
    ? TYPES.indexOf(s.type) + (s.type ? 0 : 50)
    : s.super === 'trainer'
      ? 100 + Math.max(0, TRAINERS.indexOf(s.trainer))
      : s.super === 'energy'
        ? 200 + (s.energy === 'Special' ? 1 : 0)
        : 300;
/**
 * The first binder to plan outside Pokémon, where the Pokédex does not exist: the first album with
 * a card of the active game, else the game's newest set.
 */
function firstSource(u) {
  for (const a of all('SELECT id FROM albums WHERE user_id=? ORDER BY id', u))
    if (all('SELECT DISTINCT card_id FROM card_holdings WHERE user_id=? AND album_id=?', u, a.id).some((r) => gameOf(r.card_id) === activeGame())) return 'album:' + a.id;
  const set = all('SELECT id FROM sets ORDER BY released DESC,id').find((x) => gameOf(x.id) === activeGame());
  return set ? 'set:' + set.id : 'none';
}
export function binderPlan(u, q) {
  const pocket = POCKETS.includes(Number(q.pocket)) ? Number(q.pocket) : 9;
  const filter = ['owned', 'missing'].includes(q.show) ? q.show : 'all';
  // Every source holds only the active game's cards (header X-Collector-Game): the Pokédex,
  // species and illustrators are Pokémon only, a set must be the game's own, and an album or a
  // goal shows just its cards of this game.
  const pokemon = activeGame() === 'pokemon';
  const [kind, ...rest] = String(q.source || (pokemon ? 'dex' : firstSource(u))).split(':');
  const ref = rest.join(':');
  if (!pokemon && ['dex', 'species', 'illustrator'].includes(kind)) fail('invalid_choice');
  const mine = owned(u);
  let title = '',
    slots = [];
  const codes = new Map(all('SELECT id,code FROM sets').map((s) => [s.id, s.code]));
  const cardRows = (ids) =>
    all(
      `SELECT c.id,c.name,c.number,c.image,c.set_id,c.type,s.released FROM illustrated_cards c JOIN sets s ON s.id=c.set_id
       WHERE c.id IN (SELECT value FROM json_each(?))`,
      JSON.stringify(ids.filter((id) => gameOf(id) === activeGame())),
    ).map((c) => ({ id: c.id, name: c.name, number: c.number, image: c.image, set_id: c.set_id, code: codes.get(c.set_id), released: c.released, owned: mine.has(c.id), ...kindOf(c.id, c.type) }));
  if (kind === 'dex') {
    title = 'Pokédex 1–1025';
    const d = dexBinder(u, 'USD');
    const setOf = new Map(all('SELECT id,set_id FROM cards WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(d.species.map((s) => s.card?.id).filter(Boolean))).map((r) => [r.id, r.set_id]));
    slots = d.species.map((s) => ({
      ...(s.card || {}),
      id: s.card?.id || null,
      set_id: s.card ? setOf.get(s.card.id) : null,
      dex: s.dex,
      label: '#' + String(s.dex).padStart(4, '0') + ' ' + s.name,
      owned: s.owned > 0,
      ...(s.card ? kindOf(s.card.id, 'pokemon') : { super: 'pokemon' }),
    }));
  } else if (kind === 'set') {
    const set = one('SELECT id,name FROM sets WHERE id=?', str(ref, 60));
    if (!set || gameOf(set.id) !== activeGame()) fail('set_not_found', 404);
    title = set.name;
    slots = cardRows(all('SELECT id FROM cards WHERE set_id=?', set.id).map((c) => c.id));
  } else if (kind === 'album') {
    const a = one('SELECT id,name FROM albums WHERE id=? AND user_id=?', int(Number(ref), 1, Number.MAX_SAFE_INTEGER), u);
    if (!a) fail('album_not_found', 404);
    title = a.name;
    const ids = all('SELECT DISTINCT card_id FROM card_holdings WHERE user_id=? AND album_id=?', u, a.id).map((r) => r.card_id);
    slots = cardRows(ids).map((c) => ({ ...c, owned: true }));
  } else if (kind === 'goal') {
    const g = one('SELECT * FROM goals WHERE id=? AND user_id=?', int(Number(ref), 1, Number.MAX_SAFE_INTEGER), u);
    if (!g) fail('goal_not_found', 404);
    title = g.name;
    const rows = scopeRows(u, g);
    const look = new Map(cardRows([...new Set(rows.map((r) => r.card_id))]).map((c) => [c.id, c]));
    slots = rows.filter((r) => look.has(r.card_id)).map((r) => ({
      ...look.get(r.card_id),
      printing: r.printing_id,
      variant: r.printing_id ? [r.variant, r.edition].filter(Boolean).join(' · ') : undefined,
      owned: r.qty > 0,
    }));
  } else if (kind === 'none') {
    // A game without a catalogue yet: an empty plan, not an error.
  } else if (kind === 'species') {
    const d = int(Number(ref), 1, 5000);
    title = speciesList().find((s) => s.dex === d)?.name || '#' + d;
    slots = cardRows(traitIndex().byDex.get(d) || []);
  } else if (kind === 'illustrator') {
    title = str(ref, 120);
    slots = cardRows(traitIndex().byArtist.get(title) || []);
  } else fail('invalid_choice');
  // Facets before filtering, so the controls offer only what exists in this source.
  const facets = { types: {}, supers: {}, trainers: {}, sets: {} };
  for (const s of slots) {
    if (s.type) facets.types[s.type] = (facets.types[s.type] || 0) + 1;
    if (s.super) facets.supers[s.super] = (facets.supers[s.super] || 0) + 1;
    if (s.trainer) facets.trainers[s.trainer] = (facets.trainers[s.trainer] || 0) + 1;
    if (s.set_id) facets.sets[s.set_id] = (facets.sets[s.set_id] || 0) + 1;
  }
  const typeFilter = TYPES.includes(q.type) ? q.type : null;
  const superFilter = ['pokemon', 'trainer', 'energy'].includes(q.super) ? q.super : null;
  const trainerFilter = TRAINERS.includes(q.trainer) ? q.trainer : null;
  const setFilter = q.set && facets.sets[q.set] ? q.set : null;
  if (typeFilter) slots = slots.filter((s) => (s.types || []).includes(typeFilter));
  if (superFilter) slots = slots.filter((s) => s.super === superFilter);
  if (trainerFilter) slots = slots.filter((s) => s.trainer === trainerFilter);
  if (setFilter) slots = slots.filter((s) => s.set_id === setFilter);
  const order = ['number', 'name', 'release', 'dex', 'type'].includes(q.order) ? q.order : kind === 'dex' ? 'dex' : 'number';
  if (order === 'type') {
    const dexOf = traitIndex().dexOf;
    slots.sort((a, b) => groupRank(a) - groupRank(b) || (a.dex || dexOf.get(a.id)?.[0] || 99999) - (b.dex || dexOf.get(b.id)?.[0] || 99999) || natural(a.name || '', b.name || '') || natural(a.number, b.number));
  } else if (kind !== 'dex') {
    const dexOf = traitIndex().dexOf;
    const cmp = {
      number: (a, b) => natural(a.code || '', b.code || '') || natural(a.number, b.number) || natural(a.variant || '', b.variant || ''),
      name: (a, b) => natural(a.name, b.name) || natural(a.number, b.number),
      release: (a, b) => natural(a.released || '', b.released || '') || natural(a.number, b.number),
      dex: (a, b) => (dexOf.get(a.id)?.[0] || 99999) - (dexOf.get(b.id)?.[0] || 99999) || natural(a.number, b.number),
    }[order];
    slots.sort(cmp);
  }
  const total = slots.length,
    ownedCount = slots.filter((s) => s.owned).length;
  if (filter !== 'all') slots = slots.filter((s) => (filter === 'owned' ? s.owned : !s.owned));
  if (slots.length > 3000) fail('too_many_slots', 413);
  // Pages: fixed pockets, or a fresh page for every type when grouping (a binder by deck section).
  const group = q.group === 'type';
  const pages = [],
    labels = [];
  let page = [],
    key = null;
  for (const { released, ...s } of slots) {
    const k = group ? groupKey(s) : null;
    if (page.length === pocket || (group && page.length && k !== key)) {
      pages.push(page);
      labels.push(key);
      page = [];
    }
    key = k;
    page.push(s);
  }
  if (page.length) {
    pages.push(page);
    labels.push(key);
  }
  const setNames = new Map(all('SELECT id,name,code FROM sets WHERE id IN (SELECT value FROM json_each(?))', JSON.stringify(Object.keys(facets.sets))).map((r) => [r.id, r]));
  return {
    title,
    kind,
    ref,
    pocket,
    order,
    show: filter,
    total,
    owned: ownedCount,
    filters: { type: typeFilter, super: superFilter, trainer: trainerFilter, set: setFilter, group },
    facets: { ...facets, sets: Object.entries(facets.sets).map(([id, n]) => ({ id, n, name: setNames.get(id)?.name || id, code: setNames.get(id)?.code || '' })) },
    labels: group ? labels : undefined,
    pages,
  };
}

const cur = (q) => (CURRENCIES.includes(q.currency) ? q.currency : 'CZK');
register({
  'GET dex': { auth: 'user', fn: ({ u, q }) => dexBinder(u, cur(q)) },
  'GET species': { auth: 'user', fn: ({ u, q }) => speciesPage(u, q.dex, cur(q)) },
  'GET artists': { auth: 'user', fn: ({ u, q }) => q.page === undefined ? artists(u,q.q) : artistSlice(artists(u,q.q),q.page) },
  'GET artist': { auth: 'user', fn: ({ u, q }) => artistPage(u, q.name, cur(q),q.page) },
  'GET binder': { auth: 'user', fn: ({ u, q }) => binderPlan(u, q) },
});
