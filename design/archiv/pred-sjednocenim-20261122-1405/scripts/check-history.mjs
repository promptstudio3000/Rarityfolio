// Checks the curated History inputs against the source snapshot and the catalogue
// (HISTORIE-plan.md §5.3). Exit code 1 on errors; warnings and open items are listed.
//   node scripts/check-history.mjs
import { fileURLToPath } from 'node:url';
import { loadModel, logoFor, releaseDates, isDate, LANES, STATUS, RELATIONS, KINDS } from './history-model.mjs';
import { pickExamples } from './history-examples.mjs';

/** { errors, warnings, open, stats } for a model from loadModel(). */
export function validate(model) {
  const { curated, jp, sets, milestones: ms, catalogue, excluded, nodeByCatalog } = model;
  const errors = [],
    warnings = [],
    open = [];
  const err = (m) => errors.push(m),
    warn = (m) => warnings.push(m);

  for (const x of curated.extra_sets || []) {
    if (model.dates.rows.some((r) => r.id === x.id)) err('extra set duplicates TCGdex id ' + x.id);
    if (!x.sources?.length) err('extra set ' + x.id + ': no source');
  }
  for (const [kind, ids] of Object.entries(curated.set_kinds || {})) {
    if (!KINDS.includes(kind)) err('set_kinds: unknown kind ' + kind);
    for (const id of ids) if (!sets.has(id)) err('set_kinds.' + kind + ': unknown set ' + id);
  }
  for (const [id, parent] of Object.entries(curated.subsets || {}))
    if (!sets.has(id) || !sets.has(parent)) err('subsets: unknown ' + (!sets.has(id) ? id : parent));
  for (const [id, o] of Object.entries(curated.date_overrides || {})) {
    if (!sets.has(id)) err('date_overrides: unknown set ' + id);
    if (!isDate(o.date, o.precision)) err('date_overrides.' + id + ': bad date ' + o.date);
    if (!STATUS.includes(o.status)) err('date_overrides.' + id + ': bad status ' + o.status);
    if (!o.sources?.length) err('date_overrides.' + id + ': no source');
  }
  for (const s of sets.values()) {
    if (!KINDS.includes(s.kind)) err('set ' + s.id + ': unknown kind ' + s.kind);
    if (!s.era) err('set ' + s.id + ': no era');
    if (!s.date || !isDate(s.date, s.precision)) open.push('date: ' + s.id + ' ' + s.name + ' — ' + JSON.stringify(s.source_dates));
    else if (s.status === 'disputed' && !s.override) open.push('date: ' + s.id + ' ' + s.name + ' — ' + JSON.stringify(s.source_dates));
    if (!s.sources.length) err('set ' + s.id + ': no source');
  }

  // Eras: ordered and contiguous.
  const eras = curated.eras || [];
  for (const [i, e] of eras.entries()) {
    if (!e.title?.cs || !e.title?.en || !e.blurb?.cs || !e.blurb?.en) err('era ' + e.id + ': missing cs/en text');
    const next = eras[i + 1];
    if (next) {
      const gap = (Date.parse(next.from) - Date.parse(e.to)) / 864e5;
      if (gap !== 1) err('era ' + e.id + ' → ' + next.id + ': gap of ' + gap + ' days');
    }
  }

  // Milestones.
  const ids = new Set();
  for (const m of ms) {
    if (ids.has(m.id)) err('duplicate milestone ' + m.id);
    ids.add(m.id);
  }
  const known = (ref) => ids.has(ref) || sets.has(ref);
  for (const m of ms) {
    const where = 'milestone ' + m.id;
    if (!LANES.includes(m.lane) || m.lane === 'set') err(where + ': bad lane ' + m.lane);
    if (!STATUS.includes(m.status)) err(where + ': bad status ' + m.status);
    if (!m.title?.cs || !m.title?.en || !m.summary?.cs || !m.summary?.en) err(where + ': missing cs/en text');
    if (m.set && !sets.has(m.set)) err(where + ': unknown set ' + m.set);
    if (!m.date) err(where + ': no date');
    else if (!isDate(m.date, m.precision)) err(where + ': bad date ' + m.date + ' for precision ' + m.precision);
    const own = (model.curated.milestones || []).find((x) => x.id === m.id);
    // Products may launch weeks after their set (UPC, Build & Battle Stadium), other lanes may not.
    if (own.set && own.date && m.lane !== 'product' && m.precision === 'day' && sets.get(own.set)?.date !== own.date)
      warn(where + ': date ' + own.date + ' differs from set ' + own.set + ' ' + sets.get(own.set)?.date);
    if (m.ended?.set && !sets.has(m.ended.set)) err(where + ': unknown ended set ' + m.ended.set);
    if (!m.sources?.length) (m.status === 'pending' ? open : errors).push(where + ': no source');
    if (m.status === 'pending' || m.status === 'disputed') open.push(where + ': status ' + m.status);
  }
  const when = (ref) => String(ms.find((x) => x.id === ref)?.date || sets.get(ref)?.date || '');

  // Threads: known refs, chronological, at least three nodes.
  for (const t of curated.threads || []) {
    if (!t.title?.cs || !t.title?.en) err('thread ' + t.id + ': missing cs/en title');
    if ((t.nodes || []).length < 3) err('thread ' + t.id + ': fewer than three nodes');
    let prev = '';
    for (const [i, n] of (t.nodes || []).entries()) {
      if (!known(n.ref)) err('thread ' + t.id + ': unknown ref ' + n.ref);
      if (i && !RELATIONS.includes(n.relation)) err('thread ' + t.id + ': bad relation ' + n.relation + ' at ' + n.ref);
      const d = when(n.ref);
      if (prev && d && d < prev) err('thread ' + t.id + ': ' + n.ref + ' (' + d + ') is before the previous node (' + prev + ')');
      prev = d || prev;
    }
  }
  for (const l of curated.links || []) {
    if (!sets.has(l.from) || !sets.has(l.to)) err('link ' + l.from + ' → ' + l.to + ': unknown set');
    if (!RELATIONS.includes(l.kind)) err('link ' + l.from + ' → ' + l.to + ': bad kind ' + l.kind);
  }

  // Catalogue: every catalogue set has a node, and its date (after data/release-dates.json,
  // which the catalogue build and the seed apply) matches the timeline.
  let mapped = 0;
  const dateDiffs = [];
  const release = releaseDates(model);
  for (const c of catalogue) {
    const s = nodeByCatalog.get(c.id);
    if (!s && excluded.has(c.id)) {
      open.push('off-axis catalogue set: ' + c.id + ' ' + c.name + ' — ' + curated.excluded_sets[c.id]);
      mapped++;
      continue;
    }
    if (!s) {
      err('catalogue set ' + c.id + ' (' + c.name + ') has no timeline node');
      continue;
    }
    mapped++;
    const effective = release[c.id]?.date || c.released;
    if (s.date && effective && s.date !== effective) dateDiffs.push({ id: c.id, name: c.name, catalogue: effective, timeline: s.date, precision: s.precision, status: s.status });
  }
  for (const d of dateDiffs) open.push('catalogue date: ' + d.id + ' ' + d.name + ' catalogue ' + d.catalogue + ' · timeline ' + d.timeline + ' (' + d.status + ')');

  // Logos: every node that has one points at an existing file; the rest fall back to the code.
  const noLogo = [...sets.values()].filter((s) => s.kind !== 'announced' && !logoFor(s, sets)).map((s) => s.id);
  if (noLogo.length) open.push('no logo, code fallback: ' + noLogo.join(', '));

  // Example cards: every rule names a milestone and finds at least one catalogue card.
  const cards = model.catalog.cards;
  const setDates = new Map(catalogue.map((c) => [c.id, c.released]));
  let withExamples = 0;
  for (const [id, rule] of Object.entries(curated.milestone_examples || {})) {
    const m = ms.find((x) => x.id === id);
    if (!m) {
      err('milestone_examples: unknown milestone ' + id);
      continue;
    }
    const picked = pickExamples(rule, m, cards, setDates);
    if (!picked.length) err('milestone_examples.' + id + ': no catalogue card matches');
    else withExamples++;
    if (rule.cards) for (const c of rule.cards) if (!cards.some((x) => x.id === c)) err('milestone_examples.' + id + ': unknown card ' + c);
    if (m.set && picked.length && !picked.some((c) => c.set_id === m.set) && !rule.cards)
      warn('milestone_examples.' + id + ': no example from the first set ' + m.set + ' (first: ' + picked[0].id + ')');
  }

  for (const [kind, id] of Object.entries(curated.product_kind_milestones || {}))
    if (!ms.some((m) => m.id === id && m.lane === 'product')) err('product_kind_milestones.' + kind + ': unknown product milestone ' + id);

  // Japanese originals: referenced English sets exist.
  for (const id of Object.keys(jp.sets)) if (!sets.has(id) && !excluded.has(id)) err('history-jp: unknown English set ' + id);

  const lanes = ms.reduce((m, x) => ((m[x.lane] = (m[x.lane] || 0) + 1), m), {});
  return {
    errors,
    warnings,
    open,
    dateDiffs,
    release,
    stats: { sets: sets.size, eras: eras.length, milestones: ms.length, lanes, threads: (curated.threads || []).length, catalogue: mapped + '/' + catalogue.length, jp: Object.keys(jp.sets).length, examples: withExamples },
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { errors, warnings, open, stats } = validate(loadModel());
  console.log(JSON.stringify(stats));
  for (const [label, list] of [['ERROR', errors], ['warning', warnings], ['open', open]]) for (const m of list) console.log(label + ': ' + m);
  process.exitCode = errors.length ? 1 : 0;
}
