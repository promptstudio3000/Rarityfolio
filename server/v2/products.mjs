// Richer sealed-product pages for V2: contents facts from data/product-extra.json.gz (TCGplayer
// contents lists) merged with the curated contents in products.details, linked to the catalogue:
// booster packs → their sets (collection progress, chase cards, pull odds), promo cards and
// theme-deck lists → catalogue cards, plus related products of the same set.
import { env } from '../env.mjs';
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { one, all, str, fail, root } from '../db.mjs';
import { readData } from '../importer.mjs';
import { register } from './routes.mjs';
import { tiles } from './dex.mjs';
import { setStats } from './packstats.mjs';

let cache = null;
export function productExtra() {
  const path = join(env('DATA') || root + 'data', 'product-extra.json.gz');
  const mtime = existsSync(path) ? statSync(path).mtimeMs : 0;
  if (cache?.path === path && cache.mtime === mtime) return cache.data;
  cache = { path, mtime, data: mtime ? readData(path) : { products: {} } };
  return cache.data;
}

const norm = (s) =>
  String(s || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
let setIndex = null;
function sets() {
  const rows = all("SELECT id,code,name,series,released FROM sets WHERE released<>''");
  if (setIndex?.n === rows.length) return setIndex;
  setIndex = { n: rows.length, rows, byName: rows.map((s) => [norm(s.name), s]) };
  return setIndex;
}
/** "Scarlet & Violet—Paldea Evolved", "Sun & Moon - Lost Thunder" → a catalogue set. */
export function expansionSet(text) {
  if (!text) return null;
  const cleaned = String(text).replace(/\b(?:four|4|three|3|six|6|ten|10)[- ]card\b/gi, '').replace(/\bcolletion\b/gi, 'collection');
  const parts = [cleaned, ...cleaned.split(/\s*[—–-]\s*|:\s*/)]
    .map(norm)
    .flatMap((x) => (x.length <= 3 ? ['pokemon ' + x] : [x]))
    .filter((x) => x.length > 2);
  const { byName } = sets();
  for (const part of parts.reverse()) {
    const exact = byName.find(([n]) => n === part);
    if (exact) return exact[1];
  }
  const full = norm(text);
  const contained = byName.filter(([n]) => n.length > 3 && full.endsWith(n)).sort((a, b) => b[0].length - a[0].length)[0];
  return contained ? contained[1] : null;
}
/** Catalogue printing for a promo named on the box, released no later than ~2 months after it. */
export function promoCard(name, opts = {}) {
  const base = String(name || '').trim();
  for (const candidate of [base, base.replace(/\s+from\s+.*$/i, ''), base.replace(/^Shiny\s+/i, ''), base.replace(/^Shiny\s+/i, '').replace(/\s+from\s+.*$/i, '')])
    if (candidate) {
      const hit = promoCardExact(candidate, opts);
      if (hit) return hit;
    }
  return null;
}
function promoCardExact(name, { stamp, released, setId, number } = {}) {
  // Names on boxes write "Charizard GX" for "Charizard-GX" and so on: compare without punctuation.
  const key = norm(str(name, 120));
  const first = key.split(' ')[0];
  if (!first) return null;
  const rows = all(
    `SELECT c.id,c.name,c.number,c.set_id,s.name set_name,s.released FROM cards c JOIN sets s ON s.id=c.set_id WHERE instr(lower(c.name),?)>0`,
    first,
  ).filter((r) => norm(r.name) === key);
  if (!rows.length) return null;
  const limit = released ? new Date(Date.parse(released) + 62 * 86400000).toISOString().slice(0, 10) : '9999';
  const pick = (list) => list.filter((r) => !released || String(r.released) <= limit).sort((a, b) => String(b.released).localeCompare(String(a.released)))[0];
  // A promo number on the box ("SM86") identifies the card; otherwise the newest promo before release.
  const coded = number ? rows.find((r) => /promo/i.test(r.set_name) && String(r.number).toUpperCase().replace(/^([A-Z]*)0+/, '$1') === number.replace(/^([A-Z]*)0+/, '$1')) : null;
  const inPromo = pick(rows.filter((r) => /promo/i.test(r.set_name)));
  const inSet = pick(rows.filter((r) => r.set_id === setId));
  const card = coded || inPromo || inSet || pick(rows);
  if (!card) return null;
  const match = coded ? 'number' : inPromo ? 'promo' : inSet ? 'set' : 'name';
  const printings = all('SELECT id,variant,edition FROM printings WHERE card_id=? ORDER BY variant,edition', card.id);
  const wantsCenter = /pok[eé]mon center/i.test(stamp || '');
  const printing =
    (wantsCenter && printings.find((p) => /pokemon-center/.test(p.edition))) ||
    printings.find((p) => !/stamp|pokemon-center/i.test(p.variant + ' ' + p.edition) && p.variant === 'Holo') ||
    printings.find((p) => !/stamp|pokemon-center/i.test(p.variant + ' ' + p.edition)) ||
    printings[0];
  return { card_id: card.id, printing_id: printing?.id || null, variant: printing ? [printing.variant, printing.edition].filter(Boolean).join(' · ') : null, match };
}
function setBlock(u, set, count) {
  const total = one('SELECT count(*) n FROM cards WHERE set_id=?', set.id).n;
  const owned = one('SELECT count(DISTINCT c.id) n FROM card_holdings h JOIN cards c ON c.id=h.card_id WHERE h.user_id=? AND c.set_id=?', u, set.id).n;
  // The set's most valuable cards (latest reference per printing, USD first).
  const chase = all(
    `SELECT c.id,max(x.amount) top FROM cards c JOIN printings p ON p.card_id=c.id JOIN prices x ON x.printing_id=p.id
     WHERE c.set_id=? AND x.currency='USD' GROUP BY c.id ORDER BY top DESC LIMIT 8`,
    set.id,
  ).map((r) => r.id);
  let odds = null;
  try {
    const s = setStats(u, set.id);
    odds = { published: s.published, community: s.community, mine: s.mine.packs };
  } catch {
    odds = null;
  }
  return { set, count, total, owned, chase: tiles(u, chase, 'CZK'), odds };
}

export function productInfo(u, id) {
  const p = one('SELECT * FROM products WHERE id=?', str(id, 200));
  if (!p) fail('product_not_found', 404);
  const details = JSON.parse(p.details || '{}');
  const extra = productExtra().products?.[p.id] || null;
  const facts = extra?.contents || [];
  const released = p.released || extra?.released || null;
  // Booster packs: curated counts first, otherwise the contents list.
  let packs = (details.packs || []).map((x) => ({ count: x.count, set_id: x.set_id }));
  if (!packs.length)
    packs = facts
      .filter((f) => f.kind === 'packs')
      .map((f) => ({ count: f.count, set_id: expansionSet(f.expansion)?.id || (/^(?:|pok[eé]mon tcg|tcg)$/i.test(f.expansion || '') ? p.set_id : null), label: f.expansion }));
  const packSets = [];
  for (const x of packs) {
    const set = x.set_id ? one('SELECT id,code,name,series,released FROM sets WHERE id=?', x.set_id) : null;
    if (set) {
      const prev = packSets.find((b) => b.set.id === set.id);
      if (prev) prev.count += x.count || 0;
      else packSets.push(setBlock(u, set, x.count || 0));
    } else packSets.push({ set: null, count: x.count || 0, label: x.label || null });
  }
  // Promo cards: curated guaranteed cards, otherwise matched from the contents list.
  let promos = (details.guaranteed || []).map((g) => ({ name: g.name, card_id: g.card_id, printing_id: g.printing_id || null, variant: [g.variant, g.edition].filter(Boolean).join(' · ') }));
  if (!promos.length)
    for (const f of facts.filter((x) => x.kind === 'promo'))
      for (const [i, name] of f.names.entries())
        promos.push({ name, text: f.text, oversize: f.oversize, choice: !!f.choice, ...(promoCard(name, { stamp: f.stamp, released, setId: p.set_id, number: f.numbers?.[i] }) || {}) });
  const promoTiles = new Map(tiles(u, [...new Set(promos.map((x) => x.card_id).filter(Boolean))], 'CZK').map((c) => [c.id, c]));
  const promoOwned = new Map(
    all('SELECT printing_id,sum(qty) n FROM holdings WHERE user_id=? AND printing_id IN (SELECT value FROM json_each(?)) GROUP BY printing_id', u, JSON.stringify(promos.map((x) => x.printing_id).filter(Boolean))).map((r) => [r.printing_id, r.n]),
  );
  // Theme-deck lists: card names resolved inside the product's set.
  const deck = facts
    .filter((f) => f.kind === 'card')
    .map((f) => ({
      count: f.count,
      name: f.name,
      // Inside the product's set, otherwise the earliest set released before it (theme decks).
      card_id:
        (p.set_id && one('SELECT id FROM cards WHERE set_id=? AND lower(name)=lower(?)', p.set_id, f.name)?.id) ||
        one(
          "SELECT c.id FROM cards c JOIN sets s ON s.id=c.set_id WHERE lower(c.name)=lower(?) AND s.released<>'' AND (? IS NULL OR s.released<=?) ORDER BY s.released,c.id LIMIT 1",
          f.name,
          released,
          released,
        )?.id ||
        null,
    }));
  const items = facts.filter((f) => !['packs', 'promo', 'card'].includes(f.kind));
  return {
    id: p.id,
    name: p.name,
    kind: p.kind,
    released,
    set: p.set_id ? one('SELECT id,code,name FROM sets WHERE id=?', p.set_id) : null,
    curated: !!(details.contents?.length && details.contents_status !== 'unknown'),
    packs: packSets,
    promos: promos.map((x) => ({ ...x, card: x.card_id ? promoTiles.get(x.card_id) || null : null, owned: x.printing_id ? promoOwned.get(x.printing_id) || 0 : 0 })),
    deck,
    items,
    lines: facts.map((f) => f.text),
    source: extra?.source || p.source,
    related: p.set_id
      ? all('SELECT id,name,kind,image,released FROM products WHERE set_id=? AND id<>? ORDER BY released,name LIMIT 8', p.set_id, p.id)
      : [],
  };
}

register({
  'GET product-info': { auth: 'user', fn: ({ u, q }) => productInfo(u, q.id) },
});
