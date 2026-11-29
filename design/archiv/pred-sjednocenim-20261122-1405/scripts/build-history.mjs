// Builds the History timeline data for the client (HISTORIE-plan.md §5.3, steps 4–7).
//   node scripts/build-history.mjs
// Inputs: the resolved model (history-model.mjs), card images and the product catalogues.
// Outputs:
//   public/assets/history.json.gz     timeline for the History page, cached offline like the catalogue
//   data/release-dates.json           verified release dates the catalogue build and the seed apply
// Stops without writing when check-history.mjs reports an error. The output carries no build
// time, so the same inputs always give the same bytes.
import { readFileSync, writeFileSync, existsSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { loadModel, logoFor, root } from './history-model.mjs';
import { validate } from './check-history.mjs';
import { pickExamples } from './history-examples.mjs';

const readJson = (p) => {
  const file = join(root, p);
  if (!existsSync(file)) return null;
  const raw = readFileSync(file);
  return JSON.parse(p.endsWith('.gz') ? gunzipSync(raw) : raw);
};
const KIND_ORDER = ['main', 'special', 'subset', 'deck', 'promo', 'energy', 'pop', 'trainer-kit', 'mcdonalds', 'other', 'announced'];
// A month or year sorts before the days inside it.
const sortKey = (d) => (d || '9999').padEnd(10, d?.length === 4 ? '-00-00' : '-00');
const compact = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined && !(Array.isArray(v) && !v.length)));

export function buildHistory(model, extras = {}) {
  const { curated, jp, sets, milestones, catalogue, nodeByCatalog } = model;
  const images = extras.images ?? Object.fromEntries((readJson('data/card-images.json.gz')?.cards || []).map((c) => [c.id, c]));
  const productLists = extras.products ?? [
    readJson('data/origin-products.json')?.products,
    readJson('data/products.json.gz')?.products,
    readJson('data/catalog-products.json.gz')?.products,
  ];

  // Sealed products per timeline node: counts by kind. The list itself stays in Products.
  const seen = new Set(),
    products = new Map();
  for (const list of productLists)
    for (const p of list || []) {
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      const node = nodeByCatalog.get(p.set_id);
      if (!node) continue;
      const entry = products.get(node.id) || { total: 0, kinds: {} };
      entry.total++;
      entry.kinds[p.kind] = (entry.kinds[p.kind] || 0) + 1;
      products.set(node.id, entry);
    }

  const threadsOf = new Map();
  for (const t of curated.threads || []) for (const n of t.nodes) threadsOf.set(n.ref, [...(threadsOf.get(n.ref) || []), t.id]);
  const introduces = new Map();
  for (const m of milestones) if (m.set) introduces.set(m.set, [...(introduces.get(m.set) || []), m.id]);

  const setDates = new Map(catalogue.map((c) => [c.id, c.released]));
  const outSets = [...sets.values()]
    .sort((a, b) => sortKey(a.date).localeCompare(sortKey(b.date)) || KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.id.localeCompare(b.id))
    .map((s) =>
      compact({
        id: s.id,
        catalog: s.catalog.length ? s.catalog : null,
        name: s.name,
        code: s.code || null,
        series: s.series,
        era: s.era,
        kind: s.kind,
        parent: s.parent,
        date: s.date,
        precision: s.precision === 'day' ? null : s.precision,
        status: s.status,
        alt_dates: s.alt_dates,
        note: s.note,
        cards: s.cards,
        logo: logoFor(s, sets),
        jp: (jp.sets[s.id] || []).map((j) => compact({ name: j.name, name_ja: j.name_ja, date: j.date, relation: j.relation, share: j.share && j.share !== 'part' && j.share !== 'subset' ? j.share : null })),
        introduces: introduces.get(s.id),
        threads: threadsOf.get(s.id),
        products: products.get(s.id),
        sources: s.sources,
      }),
    );

  const outMilestones = milestones
    .slice()
    .sort((a, b) => sortKey(a.date).localeCompare(sortKey(b.date)) || a.id.localeCompare(b.id))
    .map((m) =>
      compact({
        id: m.id,
        lane: m.lane,
        set: m.set,
        date: m.date,
        precision: m.precision === 'day' ? null : m.precision,
        status: m.status,
        title: m.title,
        summary: m.summary,
        note: m.note,
        jp: m.jp,
        ended: m.ended,
        threads: threadsOf.get(m.id),
        examples: pickExamples(curated.milestone_examples?.[m.id], m, model.catalog.cards, setDates).map((c) =>
          compact({ id: c.id, name: c.name, number: c.number, set: c.set_id, image: images[c.id]?.asset || null }),
        ),
        sources: m.sources,
      }),
    );

  const english = [...sets.values()].filter((s) => s.kind !== 'announced');
  const sum = (k) => english.reduce((n, s) => n + (s.cards?.[k] || 0), 0);
  const body = {
    publishers: curated.publishers,
    eras: curated.eras.map((e) => compact({ id: e.id, title: e.title, blurb: e.blurb, from: e.from, to: e.to, publisher: e.publisher, token: e.token })),
    sets: outSets,
    milestones: outMilestones,
    threads: curated.threads,
    links: curated.links,
    // Links from other screens: a card's rarity and a product's kind open their milestone.
    rarity_milestones: Object.fromEntries(
      Object.entries(curated.milestone_examples || {}).flatMap(([id, rule]) => (rule.rarity || []).map((r) => [r, id])),
    ),
    product_milestones: curated.product_kind_milestones || {},
    stats: {
      sets: english.length,
      announced: sets.size - english.length,
      cards_official: sum('official'),
      cards_total: sum('total'),
      milestones: outMilestones.length,
      threads: (curated.threads || []).length,
      first: curated.eras[0].from,
      last: english.map((s) => s.date).sort().at(-1),
    },
    sources: {
      snapshot: model.dates.day,
      curated: curated.version,
      jp: jp.version,
      catalog: model.catalog.version,
      licence: 'Set metadata: TCGdex (MIT). Dates checked against Bulbapedia, pokemon-tcg-data and Pokémon Press; facts only, texts are original.',
    },
  };
  const hash = createHash('sha256').update(JSON.stringify(body)).digest('hex').slice(0, 12);
  return { version: 'history-' + model.dates.day + '-' + hash, ...body };
}

export function releaseFile(release) {
  return {
    about:
      'Ověřená data vydání z Historie, která se liší od TCGdex nebo TCG Collector. Uplatňuje je scripts/build-catalog.cjs i server/seed.mjs, takže Edice a Historie ukazují stejné datum. Vytváří scripts/build-history.mjs z data/history-curated.json a data/history/dates.json.',
    sets: release,
  };
}

const writeAtomic = (file, data) => {
  writeFileSync(file + '.tmp', data);
  renameSync(file + '.tmp', file);
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const model = loadModel();
  const report = validate(model);
  for (const m of report.errors) console.error('ERROR: ' + m);
  if (report.errors.length) {
    process.exitCode = 1;
  } else {
    const history = buildHistory(model);
    const json = JSON.stringify(history);
    const gz = gzipSync(json, { level: 9 });
    writeAtomic(join(root, 'public/assets/history.json.gz'), gz);
    writeAtomic(join(root, 'data/release-dates.json'), JSON.stringify(releaseFile(report.release), null, 1) + '\n');
    console.log(history.version, '·', (json.length / 1024).toFixed(1), 'kB JSON ·', (gz.length / 1024).toFixed(1), 'kB gzip');
    console.log(JSON.stringify(history.stats));
    console.log('release dates for the catalogue:', Object.keys(report.release).length, '· catalogue dates still different:', report.dateDiffs.length, '· open items:', report.open.length, '· warnings:', report.warnings.length);
  }
}
