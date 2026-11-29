// P10 · more languages and eras.
// - Japanese catalogue (all eras from TCGdex; rarity, Pokédex numbers, variants and Cardmarket
//   references for the pilot series) read from data/jp-catalog.json.gz. Since 25. 11. 2026 the
//   same cards are also in the main catalogue (server/jp-catalogue.mjs, ids "ja-…") and the
//   collection lives in holdings; these endpoints read and write it through jp_printings.
//   jp_holdings is the frozen copy of the former separate collection (kept for rollbacks).
// - Search across languages: English catalogue cards by their German, French, Spanish,
//   Italian or Portuguese names, and Pokémon by their name in any language (Japanese too).
import { env } from '../env.mjs';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { one, all, str, int, fail, root, albumFor, changeQuantity, transaction } from '../db.mjs';
import { jaPrinting } from '../jp-catalogue.mjs';
import { readData } from '../importer.mjs';
import { register } from './routes.mjs';
import { cardTraits, speciesList, traitIndex } from './traits.mjs';
import { convert } from './value.mjs';
import { tiles } from './dex.mjs';

export const VARIANTS = ['normal', 'holo', 'reverse', 'firstEdition'];
const fold = (s) =>
  String(s || '')
    .normalize('NFKC')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[ァ-ヶ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60)) // katakana → hiragana
    .replace(/[\s'’.\-:]+/g, '');

/* ---------- Japanese catalogue ---------- */
let cache = null;
export function jpCatalog() {
  const path = join(env('DATA') || root + 'data', 'jp-catalog.json.gz');
  const mtime = existsSync(path) ? statSync(path).mtimeMs : 0;
  if (cache?.path === path && cache.mtime === mtime) return cache;
  const raw = mtime ? readData(path) : { series: [], sets: [], cards: [] };
  const cards = raw.cards.map(([id, set, number, name, image, rarity, dex, illustrator, variants, price]) => ({
    id,
    set,
    number,
    name,
    image,
    rarity,
    dex: dex || [],
    illustrator,
    variants: variants?.length ? variants.filter((v) => VARIANTS.includes(v)) : null,
    price,
  }));
  const byId = new Map(cards.map((c) => [c.id, c]));
  const bySet = new Map();
  const byDex = new Map();
  for (const c of cards) {
    if (!bySet.has(c.set)) bySet.set(c.set, []);
    bySet.get(c.set).push(c);
    for (const d of c.dex) {
      if (!byDex.has(d)) byDex.set(d, []);
      byDex.get(d).push(c);
    }
  }
  cache = {
    path,
    mtime,
    version: raw.version || null,
    source: raw.source || null,
    built: raw.built || null,
    details: raw.details || [],
    series: raw.series || [],
    sets: new Map((raw.sets || []).map((s) => [s.id, s])),
    cards,
    byId,
    bySet,
    byDex,
  };
  return cache;
}
const speciesName = (() => {
  let map = null,
    key = null;
  return (dex) => {
    const list = speciesList();
    if (key !== list) {
      map = new Map(list.map((s) => [s.dex, s]));
      key = list;
    }
    return map.get(dex) || null;
  };
})();
const czk = (price, currency) => {
  if (!price?.eur) return null;
  const v = convert(price.eur, 'EUR', currency);
  return v == null ? null : Math.round(v * 100) / 100;
};
/** The collector's Japanese cards: TCGdex card id → { variant: copies over all binders }. */
function mine(u, ids = null) {
  const held = `SELECT j.jp_card card_id,j.jp_variant variant,sum(h.qty) qty FROM holdings h JOIN jp_printings j ON j.printing_id=h.printing_id
    WHERE h.user_id=?`;
  const rows = ids
    ? all(held + ' AND j.jp_card IN (SELECT value FROM json_each(?)) GROUP BY j.jp_card,j.jp_variant', u, JSON.stringify(ids))
    : all(held + ' GROUP BY j.jp_card,j.jp_variant', u);
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.card_id)) map.set(r.card_id, {});
    map.get(r.card_id)[r.variant] = r.qty;
  }
  return map;
}
const qtyOf = (owned) => Object.values(owned || {}).reduce((n, q) => n + q, 0);
function view(c, owned, currency) {
  const en = c.dex.map((d) => speciesName(d)?.name).filter(Boolean);
  return { ...c, en, owned: owned || {}, qty: qtyOf(owned), value: czk(c.price, currency), variants: c.variants || ['normal'] };
}

function jpSets(u, currency) {
  const jp = jpCatalog();
  const owned = mine(u);
  const perSet = new Map();
  let value = 0,
    cards = 0,
    priced = 0;
  for (const [id, o] of owned) {
    const c = jp.byId.get(id);
    if (!c) continue;
    perSet.set(c.set, (perSet.get(c.set) || 0) + 1);
    const q = qtyOf(o);
    cards += q;
    const v = czk(c.price, currency);
    if (v != null) {
      value += v * q;
      priced += q;
    }
  }
  return {
    currency,
    version: jp.version,
    built: jp.built,
    source: jp.source,
    details: jp.details,
    owned: { cards, distinct: owned.size, value: Math.round(value), priced },
    series: jp.series
      .map((s) => ({
        id: s.id,
        name: s.name,
        detailed: jp.details.includes(s.id),
        sets: s.sets
          .map((id) => jp.sets.get(id))
          .filter(Boolean)
          .map((set) => ({ ...set, cards: jp.bySet.get(set.id)?.length || 0, owned: perSet.get(set.id) || 0 }))
          .sort((a, b) => String(b.released || '').localeCompare(String(a.released || ''))),
      }))
      .filter((s) => s.sets.length)
      .reverse(),
  };
}
function jpSet(u, id, currency) {
  const jp = jpCatalog();
  const set = jp.sets.get(str(id, 40));
  if (!set) fail('set_not_found', 404);
  const list = jp.bySet.get(set.id) || [];
  const owned = mine(
    u,
    list.map((c) => c.id),
  );
  const cards = list.map((c) => view(c, owned.get(c.id), currency));
  return {
    set: { ...set, seriesName: jp.series.find((s) => s.id === set.series)?.name || null, detailed: jp.details.includes(set.series) },
    currency,
    cards,
    owned: cards.filter((c) => c.qty).length,
    value: Math.round(cards.reduce((n, c) => n + (c.value || 0) * c.qty, 0)),
  };
}
function setHolding(u, b) {
  const c = jpCatalog().byId.get(str(b.card, 60));
  if (!c) fail('card_not_found', 404);
  const variant = VARIANTS.includes(b.variant) ? b.variant : fail('invalid_choice');
  if (c.variants && !c.variants.includes(variant)) fail('invalid_choice');
  const printing = jaPrinting(c.id, variant);
  if (!one('SELECT 1 FROM printings WHERE id=?', printing)) fail('card_not_found', 404);
  const current = one('SELECT coalesce(sum(qty),0) n FROM holdings WHERE user_id=? AND printing_id=?', u, printing).n;
  const qty = b.qty != null ? int(Number(b.qty), 0, 999) : Math.max(0, Math.min(999, current + int(Number(b.delta), -999, 999)));
  // Additions go to the first binder; removals take from the binders holding the card, newest first.
  transaction(() => {
    if (qty > current) changeQuantity(u, printing, albumFor(u, 0), qty - current);
    let left = current - qty;
    for (const h of all('SELECT album_id,qty FROM holdings WHERE user_id=? AND printing_id=? ORDER BY album_id DESC', u, printing)) {
      if (left <= 0) break;
      const take = Math.min(h.qty, left);
      changeQuantity(u, printing, h.album_id, -take);
      left -= take;
    }
  });
  return { card: c.id, variant, qty };
}

/* ---------- Search across languages ---------- */
let nameIndex = null;
function names() {
  const traits = cardTraits();
  if (nameIndex?.traits === traits) return nameIndex;
  const rows = [];
  for (const [id, t] of Object.entries(traits)) for (const [lang, name] of Object.entries(t.names || {})) rows.push([fold(name), id, lang, name]);
  nameIndex = { traits, rows };
  return nameIndex;
}
/** Pokémon whose name in any language contains the term. */
function speciesMatches(term) {
  return speciesList()
    .map((s) => {
      const all = [['en', s.name], ...Object.entries(s.names || {})];
      const hit = all.find(([, n]) => fold(n).includes(term));
      return hit ? { dex: s.dex, name: s.name, lang: hit[0], matched: hit[1] } : null;
    })
    .filter(Boolean)
    .slice(0, 12);
}
/** opts.jp === false skips the Japanese catalogue (the app hides it until switched on). */
export function searchAll(u, q, currency = 'CZK', opts = {}) {
  const raw = String(q || '').trim();
  const term = fold(raw);
  if (term.length < 2) fail('query_too_short');
  // English catalogue by localized card name (German "Glurak", French "Dracaufeu"…).
  const hits = new Map();
  for (const [name, id, lang, original] of names().rows) {
    if (hits.size >= 60) break;
    if (name.includes(term) && !hits.has(id)) hits.set(id, { lang, name: original });
  }
  const species = speciesMatches(term);
  const { byDex } = traitIndex();
  for (const s of species) for (const id of (byDex.get(s.dex) || []).slice(0, 24)) if (hits.size < 60 && !hits.has(id)) hits.set(id, { lang: s.lang, name: s.matched });
  const en = tiles(u, [...hits.keys()], currency).map((c) => ({ ...c, matched: hits.get(c.id) }));
  // Japanese catalogue: Japanese name, number ("SV2a 001") or the Pokémon's name in any language.
  const jp = jpCatalog();
  const dexes = new Set(species.map((s) => s.dex));
  const [setPart, numPart] = raw.split(/\s+/);
  const jpHits = (opts.jp === false ? [] : jp.cards)
    .filter(
      (c) =>
        fold(c.name).includes(term) ||
        c.dex.some((d) => dexes.has(d)) ||
        (numPart && c.set.toLowerCase() === setPart.toLowerCase() && String(c.number).replace(/^0+/, '') === numPart.replace(/^0+/, '')),
    )
    .slice(0, 60);
  const owned = mine(
    u,
    jpHits.map((c) => c.id),
  );
  return {
    query: raw,
    species,
    en,
    jp: jpHits.map((c) => ({ ...view(c, owned.get(c.id), currency), setName: jp.sets.get(c.set)?.name || c.set })),
  };
}
function jpSpecies(u, dex, currency) {
  const d = int(Number(dex), 1, 5000);
  const list = jpCatalog().byDex.get(d) || [];
  const owned = mine(
    u,
    list.map((c) => c.id),
  );
  const sets = jpCatalog().sets;
  return list.map((c) => ({ ...view(c, owned.get(c.id), currency), setName: sets.get(c.set)?.name || c.set, released: sets.get(c.set)?.released || null }));
}

const cur = (q) => (q.currency === 'EUR' || q.currency === 'USD' ? q.currency : 'CZK');
register({
  'GET jp-sets': { auth: 'user', fn: ({ u, q }) => jpSets(u, cur(q)) },
  'GET jp-set': { auth: 'user', fn: ({ u, q }) => jpSet(u, q.id, cur(q)) },
  'POST jp-holding': { auth: 'user', fn: ({ u, b }) => setHolding(u, b) },
  'GET jp-species': { auth: 'user', fn: ({ u, q }) => jpSpecies(u, q.dex, cur(q)) },
  'GET search-all': { auth: 'user', fn: ({ u, q }) => searchAll(u, q.q, cur(q), { jp: q.jp !== '0' }) },
});
