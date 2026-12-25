// The short item draft: which fields a collection shows first (BRIEF, briefOf) and the values a
// tool filled in that still wait for the collector's yes (items.ai_fields, `suggested`).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'rf-draft-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { db, run, one } = await import('../server/db.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');
const { PRESETS, BRIEF } = await import('../server/collection-presets.mjs');
const { briefOf } = await import('../server/collections.mjs');

const call = (key, u, b = {}, q = {}) => routes.get(key).fn({ u, b, q });
let ann, lego, own;
before(() => {
  ann = Number(run("INSERT INTO users(handle,password,visible) VALUES('ann','x',1)").lastInsertRowid);
  lego = call('POST collections', ann, { name: 'LEGO', preset: 'lego', lang: 'cs' }).id;
  own = call('POST collections', ann, { name: 'Moje', preset: 'blank', lang: 'cs' }).id;
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('every template names at most four draft fields, all of them its own', () => {
  for (const [preset, list] of Object.entries(BRIEF)) {
    assert.ok(PRESETS[preset], preset + ' is a template');
    assert.ok(list.length >= 1 && list.length <= 4, preset + ' has 1 to 4 draft fields');
    assert.equal(new Set(list).size, list.length, preset + ' repeats none');
    const keys = new Set(PRESETS[preset].fields.map((f) => f[0]));
    for (const k of list) assert.ok(k.startsWith('@') ? ['@year', '@country', '@condition'].includes(k) : keys.has(k), preset + ': ' + k);
  }
  // A template with fields and no list would fall back to its first four: every one has a list.
  for (const [preset, p] of Object.entries(PRESETS)) if (p.fields.length) assert.ok(BRIEF[preset], preset + ' has a draft list');
});

test('the collection says which fields its draft shows', () => {
  assert.deepEqual(call('GET collection', ann, {}, { sp: lego }).brief, ['set_number', 'build', 'complete']);
  assert.deepEqual(call('GET collection', ann, {}, { sp: own }).brief, []);
  // Own fields: the first four, a long text is never one of them.
  for (const [label, type] of [['Popis', 'longtext'], ['Barva', 'text'], ['Váha', 'number'], ['Rok', 'number'], ['Místo', 'text'], ['Pátý', 'text']])
    call('POST collection/field', ann, { space: own, label, type });
  const d = call('GET collection', ann, {}, { sp: own });
  assert.equal(d.brief.length, 4);
  const types = d.brief.map((k) => d.fields.find((f) => f.key === k).type);
  assert.ok(!types.includes('longtext'));
  assert.deepEqual(d.brief.map((k) => d.fields.find((f) => f.key === k).label), ['Barva', 'Váha', 'Rok', 'Místo']);
  // A template whose listed fields are gone falls back the same way; the common ones alone do not count.
  assert.deepEqual(briefOf('books', [{ key: 'x', type: 'text' }]), ['x']);
  assert.deepEqual(briefOf('coins', [{ key: 'grade', type: 'select' }]), ['@country', '@year', 'grade']);
});

test('values a tool filled in stay suggested until confirmed or rewritten', () => {
  const marks = (it) => it.ai_fields.map((m) => m.key + ':' + m.source + (m.via ? ':' + m.via : '')).sort();
  const made = call('POST items', ann, {
    space: lego, title: 'London Bus', year_from: '2017', f_set_number: '10258', f_pieces: '1686', f_theme: '',
    suggested: JSON.stringify([
      { key: 'title', source: 'photo', via: 'Rebrickable' },
      { key: 'year_from', source: 'photo', via: 'Rebrickable' },
      { key: 'f_pieces', source: 'photo', via: 'Rebrickable' },
      { key: 'f_theme', source: 'photo' }, // empty value: no mark
      { key: 'f_nope', source: 'photo' }, // not a field of this collection
      { key: 'f_set_number', source: 'magic' }, // not a source
      { key: 'title', source: 'ai' }, // twice: the first one counts
      { key: 'qty', source: 'photo' }, // never suggested
    ]),
  });
  assert.deepEqual(marks(made), ['f_pieces:photo:Rebrickable', 'title:photo:Rebrickable', 'year_from:photo:Rebrickable']);
  assert.equal(made.todo, false);

  // A save that does not speak of suggestions keeps them, except where it changed the value.
  const requantified = call('POST items', ann, { id: made.id, qty: 2 });
  assert.equal(marks(requantified).length, 3);
  const rewritten = call('POST items', ann, { id: made.id, f_pieces: '1687' });
  assert.deepEqual(marks(rewritten), ['title:photo:Rebrickable', 'year_from:photo:Rebrickable']);
  const sameValue = call('POST items', ann, { id: made.id, year_from: '2017', title: 'London Bus' });
  assert.equal(marks(sameValue).length, 2);

  // The form sends the whole list; an empty one confirms everything.
  const partly = call('POST items', ann, { id: made.id, suggested: JSON.stringify([{ key: 'year_from', source: 'photo', via: 'Rebrickable' }]) });
  assert.deepEqual(marks(partly), ['year_from:photo:Rebrickable']);
  const cleared = call('POST items', ann, { id: made.id, year_from: '' });
  assert.deepEqual(marks(cleared), []);
  const again = call('POST items', ann, { id: made.id, year_from: '2017', suggested: [{ key: 'year_from', source: 'barcode', via: 'x'.repeat(60) }] });
  assert.equal(again.ai_fields[0].via.length, 40);
  assert.deepEqual(call('POST items', ann, { id: made.id, suggested: '[]' }).ai_fields, []);
  assert.throws(() => call('POST items', ann, { id: made.id, suggested: '{' }), /invalid_text/);
  assert.throws(() => call('POST items', ann, { id: made.id, suggested: '{"key":"title"}' }), /invalid_text/);
});

test('an item that waits for its name keeps that mark beside its suggestions', () => {
  const made = call('POST items', ann, {
    space: lego, title: '', untitled: '1', f_pieces: '145',
    suggested: JSON.stringify([{ key: 'title', source: 'photo' }, { key: 'f_pieces', source: 'photo', via: 'Rebrickable' }]),
  });
  assert.equal(made.todo, true);
  assert.deepEqual(made.ai_fields, [{ key: 'f_pieces', source: 'photo', via: 'Rebrickable' }, { key: 'title', source: 'placeholder' }]);
  // Confirming the suggestions does not name the item; naming it does not confirm them.
  const confirmed = call('POST items', ann, { id: made.id, suggested: '[]' });
  assert.equal(confirmed.todo, true);
  assert.deepEqual(confirmed.ai_fields, [{ key: 'title', source: 'placeholder' }]);
  const marked = call('POST items', ann, { id: made.id, suggested: JSON.stringify([{ key: 'f_pieces', source: 'ai' }]) });
  const named = call('POST items', ann, { id: marked.id, title: 'Magical Unicorn' });
  assert.equal(named.todo, false);
  assert.deepEqual(named.ai_fields, [{ key: 'f_pieces', source: 'ai' }]);
  assert.equal(one('SELECT count(*) n FROM items WHERE space_id=?', lego).n, 2);
});
