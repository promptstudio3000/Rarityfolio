// History timeline data (HISTORIE-plan.md §5, §7): curated inputs, the built file and its links
// to the catalogue. Rebuild with `node scripts/build-history.mjs` after changing the inputs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { loadModel } from '../scripts/history-model.mjs';
import { validate } from '../scripts/check-history.mjs';
import { buildHistory } from '../scripts/build-history.mjs';

const model = loadModel();
const report = validate(model);
const fresh = buildHistory(model);
const shippedRaw = readFileSync(new URL('../public/assets/history.json.gz', import.meta.url));
const shipped = JSON.parse(gunzipSync(shippedRaw));
const publicFile = (path) => existsSync(new URL('../public' + path, import.meta.url));
// Card art (public/assets/card-fronts) is gitignored and shipped separately, so a fresh clone has
// none: there only the path shape is checked, with the art present every file must exist.
const fronts = publicFile('/assets/card-fronts');
const cardImage = (path) => (fronts ? publicFile(path) : /^\/assets\/card-fronts\/[\w.-]+\/[\w.-]+\.webp$/.test(path));

test('curated history data passes every check', () => {
  assert.deepEqual(report.errors, []);
});

test('the build is deterministic and the shipped file matches the inputs', () => {
  assert.equal(JSON.stringify(buildHistory(loadModel())), JSON.stringify(fresh));
  assert.deepEqual(shipped.stats, fresh.stats, 'rebuild with node scripts/build-history.mjs');
  assert.deepEqual(shipped.sets.map((s) => s.id), fresh.sets.map((s) => s.id));
  assert.deepEqual(shipped.milestones.map((m) => m.id), fresh.milestones.map((m) => m.id));
  assert(shippedRaw.length <= 60 * 1024, 'history.json.gz stays within 60 kB: ' + shippedRaw.length);
});

test('every catalogue set is on the timeline or explicitly off-axis', () => {
  const onAxis = new Set(shipped.sets.flatMap((s) => s.catalog || []));
  for (const c of model.catalogue) assert(onAxis.has(c.id) || model.excluded.has(c.id), c.id + ' ' + c.name);
});

test('sets are dated, ordered and point at existing logos', () => {
  let previous = '';
  for (const s of shipped.sets) {
    assert.match(s.date, /^\d{4}(-\d{2}){0,2}$/, s.id);
    assert(s.date.slice(0, 7) >= previous.slice(0, 7), s.id + ' is out of order');
    previous = s.date;
    assert(s.sources?.length, s.id + ' has a source');
    assert(shipped.eras.some((e) => e.id === s.era), s.id + ' has an era');
    if (s.logo) assert(publicFile(s.logo), s.logo);
  }
  const ids = new Set(shipped.sets.map((s) => s.id));
  for (const s of shipped.sets) if (s.parent) assert(ids.has(s.parent), s.id + ' parent');
});

test('milestones carry Czech and English text, a date, sources and real example cards', () => {
  const cards = new Set(model.catalog.cards.map((c) => c.id));
  for (const m of shipped.milestones) {
    for (const k of ['title', 'summary']) assert(m[k]?.cs && m[k]?.en, m.id + ' ' + k);
    assert(m.date, m.id + ' date');
    assert(m.sources?.length, m.id + ' sources');
    for (const e of m.examples || []) {
      assert(cards.has(e.id), m.id + ' example ' + e.id);
      if (e.image) assert(cardImage(e.image), e.image);
    }
  }
  assert(shipped.milestones.filter((m) => m.examples?.length).length >= 30, 'example cards for the catalogue eras');
});

test('threads only link known nodes in date order', () => {
  const when = new Map([...shipped.sets.map((s) => [s.id, s.date]), ...shipped.milestones.map((m) => [m.id, m.date])]);
  for (const t of shipped.threads) {
    assert(t.nodes.length >= 3, t.id);
    const dates = t.nodes.map((n) => when.get(n.ref));
    assert(dates.every(Boolean), t.id + ' refs');
    assert.deepEqual(dates, [...dates].sort(), t.id + ' order');
  }
});

test('release dates fix catalogue sets so Expansions and History agree', () => {
  const file = JSON.parse(readFileSync(new URL('../data/release-dates.json', import.meta.url), 'utf8'));
  assert.deepEqual(file.sets, report.release, 'rebuild with node scripts/build-history.mjs');
  const catalogue = new Map(model.catalogue.map((c) => [c.id, c]));
  for (const [id, r] of Object.entries(file.sets)) {
    assert(catalogue.has(id), id);
    assert.match(r.date, /^\d{4}-\d{2}-\d{2}$/, id);
    assert.notEqual(r.date, r.upstream, id);
    assert(['verified', 'single'].includes(r.status), id);
  }
  // With the release dates applied, only disputed or month-precision sets may still differ.
  for (const d of report.dateDiffs) assert(d.status === 'disputed' || d.precision !== 'day', d.id + ' still differs');
});
