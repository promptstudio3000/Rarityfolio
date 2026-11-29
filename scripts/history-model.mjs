// Resolved History model shared by check-history.mjs, build-history.mjs and the tests
// (HISTORIE-plan.md §5). Reads only shipped files: the TCGdex snapshot, data/history/dates.json,
// data/history-curated.json, data/history-jp.json and the catalogue.
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

export const root = fileURLToPath(new URL('../', import.meta.url));
export const LANES = ['mechanic', 'rarity', 'print', 'product', 'rule', 'format', 'company', 'set'];
export const STATUS = ['verified', 'single', 'disputed', 'pending', 'approximate', 'announced'];
export const RELATIONS = ['successor', 'revival', 'reprint', 'anniversary', 'continuation', 'subset', 'jp-equivalent'];
export const KINDS = ['main', 'special', 'subset', 'promo', 'energy', 'pop', 'trainer-kit', 'mcdonalds', 'deck', 'other', 'announced'];
// Status of an automatic date: several sources agree, a dissent was outvoted, one source only,
// or a 1st-of-month placeholder was replaced by the one exact source.
const AUTO_STATUS = { agree: 'verified', majority: 'verified', single: 'single', resolved: 'single', conflict: 'disputed', missing: 'pending' };

const read = (p) => JSON.parse(readFileSync(join(root, p), 'utf8'));
const readGz = (p) => JSON.parse(gunzipSync(readFileSync(join(root, p))));
export const isDate = (d, p) => ({ day: /^\d{4}-\d{2}-\d{2}$/, month: /^\d{4}-\d{2}$/, year: /^\d{4}$/ })[p || 'day']?.test(d || '') || false;

export function loadModel(paths = {}) {
  const curated = paths.curated || read('data/history-curated.json');
  const jp = paths.jp || read('data/history-jp.json');
  const dates = paths.dates || read('data/history/dates.json');
  const snapshot = 'data/history/sources/' + dates.day + '/';
  const details = readGz(snapshot + 'tcgdex-sets-en.json.gz');
  const catalog = paths.catalog || readGz('data/catalog.json.gz');
  const collector = paths.collector || readGz('data/collector.json.gz');
  const catalogue = [...new Map([...collector.sets, ...catalog.sets].map((s) => [s.id, s])).values()];

  const excluded = new Set(Object.keys(curated.excluded_sets || {}));
  const kindOf = new Map();
  for (const [kind, ids] of Object.entries(curated.set_kinds || {})) for (const id of ids) kindOf.set(id, kind);
  const subsets = curated.subsets || {};
  const eraBySeries = new Map();
  for (const e of curated.eras || []) for (const s of e.series || []) eraBySeries.set(s, e.id);
  const eraByDate = (d) => (curated.eras || []).find((e) => d && d >= e.from && (!e.to || d.slice(0, 10) <= e.to))?.id || null;

  const sets = new Map();
  for (const r of dates.rows) {
    if (excluded.has(r.id)) continue;
    const d = details[r.id] || {};
    const auto = [dates.sources.tcgdex + encodeURIComponent(r.id)];
    if (r.matched?.bulbapedia) auto.push(dates.sources.bulbapedia);
    if (r.matched?.press) auto.push(r.matched.press);
    const alt = [...new Set(Object.values(r.dates).filter((v) => v && v !== r.date))];
    sets.set(r.id, {
      id: r.id,
      name: r.name,
      code: d.abbreviation?.official || r.code || '',
      series: r.serie,
      kind: subsets[r.id] ? 'subset' : kindOf.get(r.id) || curated.series_kinds?.[r.serie] || 'main',
      parent: subsets[r.id] || null,
      date: r.date,
      precision: 'day',
      status: AUTO_STATUS[r.status] || 'pending',
      auto_status: r.status,
      source_dates: r.dates,
      alt_dates: r.status === 'resolved' ? [] : alt,
      cards: d.cardCount ? { official: d.cardCount.official ?? null, total: d.cardCount.total ?? null } : null,
      catalog_id: r.id,
      sources: auto,
    });
  }
  for (const x of curated.extra_sets || [])
    sets.set(x.id, {
      id: x.id,
      name: x.name,
      code: x.code || '',
      series: x.series,
      kind: x.kind,
      parent: null,
      date: x.date,
      precision: x.precision || 'day',
      status: x.status,
      alt_dates: [],
      cards: null,
      catalog_id: x.catalog_id ?? null,
      note: x.note,
      sources: x.sources || [],
      extra: true,
    });
  for (const [id, o] of Object.entries(curated.date_overrides || {})) {
    const s = sets.get(id);
    if (!s) continue;
    Object.assign(s, {
      date: o.date,
      precision: o.precision || 'day',
      status: o.status,
      alt_dates: o.alt_dates || [],
      note: o.note || s.note,
      sources: [...new Set([...(o.sources || []), ...s.sources])],
      override: true,
    });
  }
  for (const s of sets.values()) s.era = eraBySeries.get(s.series) || eraByDate(s.date);

  const catalogIds = new Set(catalogue.map((c) => c.id));
  const nodeByCatalog = new Map();
  for (const s of sets.values())
    for (const c of [s.catalog_id].flat()) if (c && catalogIds.has(c)) nodeByCatalog.set(c, s);
  for (const s of sets.values()) s.catalog = [s.catalog_id].flat().filter((c) => c && catalogIds.has(c));

  const milestones = (curated.milestones || []).map((m) => {
    const s = m.set ? sets.get(m.set) : null;
    return { ...m, date: m.date || s?.date || null, precision: m.precision || (m.date ? 'day' : s?.precision) || 'day' };
  });
  return { curated, jp, dates, details, catalog, collector, catalogue, excluded, sets, nodeByCatalog, milestones };
}

/**
 * Verified release dates that differ from the upstream date (TCGdex, or TCG Collector for the
 * extra sets), keyed by catalogue set ID. Written to data/release-dates.json; the catalogue build
 * and the database seed apply them, so Expansions and History show the same day. Compared with
 * the upstream date rather than the catalogue, so the list stays stable once applied.
 */
export function releaseDates(model) {
  const raw = new Map(model.catalogue.map((c) => [c.id, c.released]));
  const out = {};
  for (const s of model.sets.values()) {
    if (s.precision !== 'day' || !['verified', 'single'].includes(s.status) || !s.date) continue;
    const upstream = s.extra ? null : s.source_dates?.tcgdex;
    for (const id of s.catalog) {
      const before = upstream ?? raw.get(id);
      if (before && before !== s.date) out[id] = { date: s.date, upstream: before, status: s.status, node: s.id };
    }
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}

export const logoFor = (s, sets) => {
  const candidates = [...(s.catalog || []), s.parent && sets.get(s.parent)?.catalog?.[0]].filter(Boolean);
  for (const c of candidates) if (existsSync(join(root, 'public/assets/sets', c + '.webp'))) return '/assets/sets/' + c + '.webp';
  return null;
};
