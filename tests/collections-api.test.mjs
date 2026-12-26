// Custom collections (server/collections.mjs, migration 21): collections, template fields,
// albums, items, value, CSV export, privacy between users and Undo through the change history.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'rf-collections-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { db, run, one } = await import('../server/db.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');
const { installJournal, asChange, undoLast } = await import('../server/journal.mjs');

const call = (key, u, b = {}, q = {}) => routes.get(key).fn({ u, b, q });
let ann, ben;
before(() => {
  installJournal();
  const user = (h) => Number(run("INSERT INTO users(handle,password,visible) VALUES(?,'x',1)", h).lastInsertRowid);
  ann = user('ann');
  ben = user('ben');
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('a preset collection starts with its fields; the list counts items and keeps the order', () => {
  const pins = call('POST collections', ann, { name: 'Odznaky', preset: 'pins', palette: 'ruby', mark: 'award' });
  assert.equal(pins.kind, 'custom');
  assert.deepEqual(pins.noun.cs, ['odznak', 'odznaky', 'odznaků']);
  const detail = call('GET collection', ann, {}, { sp: pins.id });
  assert.deepEqual(detail.fields.map((f) => f.key), ['material', 'fastening', 'size', 'theme']);
  const sports = call('POST collections', ann, { name: 'Hokej', preset: 'sports', lang: 'cs' });
  assert.equal(sports.palette, 'indigo', 'an unchosen palette falls back to the default');
  assert.ok(call('GET collection', ann, {}, { sp: sports.id }).fields.some((f) => f.key === 'player'));
  const list = call('GET collections', ann);
  assert.deepEqual(list.spaces.map((s) => s.name), ['Odznaky', 'Hokej']);
  assert.ok(list.presets.some((p) => p.key === 'stickers'));
  assert.throws(() => call('POST collections', ann, { name: '' }), /invalid_text/);
  assert.throws(() => call('POST collections', ann, { name: 'X', palette: 'pink' }), /invalid_choice/);
  const order = call('POST collections/order', ann, { order: [String(sports.id), 'pokemon', String(pins.id), '999'], hidden: ['mtg'] });
  assert.deepEqual(order.order, [String(sports.id), 'pokemon', String(pins.id)], "another user's or unknown id is dropped");
  assert.deepEqual(call('GET collections', ann).spaces.map((s) => s.name), ['Hokej', 'Odznaky']);
});

test('items: common fields, template fields, tags, filters, wanted list and validation', () => {
  const sp = call('POST collections', ann, { name: 'Pohledy', preset: 'postcards', lang: 'cs' }).id;
  const album = call('POST collection/album', ann, { space: sp, name: 'Krabice A' }).albums[0].id;
  const a = call('POST items', ann, {
    space: sp, title: 'Praha, Karlův most', qty: 2, year_from: 1925, country: 'ČSR', album,
    est_amount: 150, est_currency: 'CZK', f_place: 'Praha', f_sent: 'on', tags: 'Praha, most, praha',
  });
  assert.equal(a.qty, 2);
  assert.equal(a.ident, 'identified', 'country and year make it identified');
  assert.deepEqual(a.fields, { place: 'Praha', sent: true });
  assert.deepEqual(a.tags, ['most', 'praha']);
  assert.equal(a.album, 'Krabice A');
  call('POST items', ann, { space: sp, title: 'Brno 100% _test_', est_amount: 5, est_currency: 'EUR' });
  call('POST items', ann, { space: sp, title: 'Hledaná Olomouc', state: 'wanted' });
  const owned = call('GET items', ann, {}, { sp });
  assert.equal(owned.total, 2);
  assert.equal(call('GET items', ann, {}, { sp, state: 'wanted' }).total, 1);
  assert.equal(call('GET items', ann, {}, { sp, q: '100%' }).total, 1, 'LIKE wildcards are plain text');
  assert.equal(call('GET items', ann, {}, { sp, q: 'most' }).total, 1, 'tags are searched');
  assert.equal(call('GET items', ann, {}, { sp, f_sent: '1' }).total, 1);
  assert.equal(call('GET items', ann, {}, { sp, album }).total, 1);
  assert.equal(call('GET items', ann, {}, { sp, unpriced: '1' }).total, 0);
  // The list filters by decade and face value; the collection says which of them it has.
  call('POST items', ann, { space: sp, title: 'Pamětní 200', year_from: 1993, face_value: 200, face_unit: 'Kč' });
  assert.equal(call('GET items', ann, {}, { sp, decade: '1920' }).total, 1);
  assert.equal(call('GET items', ann, {}, { sp, decade: '1990' }).items[0].title, 'Pamětní 200');
  assert.equal(call('GET items', ann, {}, { sp, decade: '1925' }).total, 0, 'a decade starts at a round year');
  assert.equal(call('GET items', ann, {}, { sp, face: '200 Kč' }).total, 1);
  assert.equal(call('GET items', ann, {}, { sp, face: '200 €' }).total, 0);
  assert.equal(call('GET items', ann, {}, { sp, face: 'dvě stě' }).total, 0);
  // A face value without a unit gets the filter the list offers for it (L01): "10 " with an empty unit.
  const ten = call('POST items', ann, { space: sp, title: 'Desítka', face_value: 10 });
  assert.equal(call('GET items', ann, {}, { sp, face: '10 ' }).items[0].title, 'Desítka');
  call('POST items/remove', ann, { id: ten.id });
  const meta = call('GET collection', ann, {}, { sp });
  assert.deepEqual(meta.decades.map((d) => d.decade), [1920, 1990]);
  assert.deepEqual(meta.faces.map((x) => [x.face_value, x.face_unit]), [[200, 'Kč']]);
  assert.deepEqual(meta.field_values, { sent: [1] }, 'only values some item holds');
  call('POST items/remove', ann, { id: call('GET items', ann, {}, { sp, face: '200 Kč' }).items[0].id });
  // Partial update keeps the rest.
  const b = call('POST items', ann, { id: a.id, note: 'Prošlá poštou 1926' });
  assert.equal(b.title, 'Praha, Karlův most');
  assert.equal(b.fields.place, 'Praha');
  assert.equal(b.note, 'Prošlá poštou 1926');
  assert.throws(() => call('POST items', ann, { space: sp, title: 'X', year_from: 1950, year_to: 1940 }), /invalid_years/);
  assert.throws(() => call('POST items', ann, { space: sp, title: 'X', f_place: 'x'.repeat(600) }), /invalid_text/);
  assert.throws(() => call('POST items', ann, { space: sp, title: 'X', est_currency: 'GBP', est_amount: 1 }), /invalid_choice/);
  // Split: one piece gets its own record with the same data.
  const split = call('POST items/split', ann, { id: a.id, qty: 1 });
  assert.equal(split.from.qty, 1);
  assert.equal(split.item.qty, 1);
  assert.deepEqual(split.item.tags, ['most', 'praha']);
  assert.throws(() => call('POST items/split', ann, { id: a.id, qty: 1 }), /nothing_to_split|invalid_number/);
});

test("another collector's collection and items stay private", () => {
  const sp = call('POST collections', ann, { name: 'Tajné' }).id;
  const it = call('POST items', ann, { space: sp, title: 'Moje' });
  assert.throws(() => call('GET items', ben, {}, { sp }), /collection_not_found/);
  assert.throws(() => call('GET item', ben, {}, { id: it.id }), /item_not_found/);
  assert.throws(() => call('POST items', ben, { id: it.id, title: 'Cizí' }), /item_not_found/);
  assert.throws(() => call('POST items', ben, { space: sp, title: 'Cizí' }), /collection_not_found/);
  assert.equal(call('GET collections', ben).spaces.length, 0);
});

test('fields: a similar field is offered instead of a second one; a used field keeps its type', () => {
  const sp = call('POST collections', ann, { name: 'Figurky', preset: 'figures', lang: 'cs' }).id;
  assert.throws(() => call('POST collection/field', ann, { space: sp, label: 'Série', type: 'text' }), /field_exists/);
  const added = call('POST collection/field', ann, { space: sp, label: 'Rok výroby', type: 'number' });
  assert.equal(added.key, 'rok_vyroby');
  call('POST items', ann, { space: sp, title: 'Rytíř', f_rok_vyroby: '1999' });
  assert.throws(() => call('POST collection/field', ann, { space: sp, key: 'rok_vyroby', label: 'Rok', type: 'text' }), /field_type_locked/);
  const renamed = call('POST collection/field', ann, { space: sp, key: 'rok_vyroby', label: 'Rok', type: 'number' });
  assert.equal(renamed.fields.find((f) => f.key === 'rok_vyroby').label, 'Rok');
  const retired = call('POST collection/field-retire', ann, { space: sp, key: 'rok_vyroby' });
  assert.ok(retired.fields.find((f) => f.key === 'rok_vyroby').retired);
  assert.ok(!call('GET collection', ann, {}, { sp }).fields.some((f) => f.key === 'rok_vyroby'));
  const item = one('SELECT fields FROM items WHERE space_id=?', sp);
  assert.equal(JSON.parse(item.fields).rok_vyroby, 1999, 'data of a retired field stays');
  assert.throws(() => call('POST collection/field', ann, { space: sp, label: 'Stav', type: 'select', options: '' }), /options_required/);
});

test('dimensions, long text and link fields (migration 24); LEGO and objects presets', () => {
  const lego = call('POST collections', ann, { name: 'LEGO', preset: 'lego', lang: 'cs' });
  const fields = call('GET collection', ann, {}, { sp: lego.id }).fields;
  assert.deepEqual(fields.find((f) => f.key === 'dimensions'), { key: 'dimensions', label: 'Rozměry', type: 'dimensions', unit: 'cm', options: null, position: 8, retired: null, private: false, i18n: { label: ['Rozměry', 'Dimensions'] } });
  assert.equal(fields.find((f) => f.key === 'link').type, 'url');
  // Preset fields carry both languages: a collection made in Czech still reads in English (and back).
  assert.deepEqual(fields.find((f) => f.key === 'build').i18n.options[0], ['postaveno', 'Built']);
  assert.deepEqual(fields.find((f) => f.key === 'pieces').i18n.unit, ['ks', 'pcs']);
  const en = call('GET collection', ann, {}, { sp: call('POST collections', ann, { name: 'LEGO EN', preset: 'lego', lang: 'en' }).id }).fields;
  assert.equal(en.find((f) => f.key === 'build').label, 'Condition');
  assert.deepEqual(en.find((f) => f.key === 'build').options, ['Built', 'Disassembled', 'In the box', 'Sealed']);
  assert.deepEqual(en.find((f) => f.key === 'build').i18n.label, ['Stav', 'Condition']);
  const own = call('POST collection/field', ann, { space: lego.id, key: 'theme', label: 'Moje téma', type: 'text' }).fields;
  assert.equal(own.find((f) => f.key === 'theme').i18n, undefined, "a renamed field keeps the collector's own label");
  // The form sends the three sides; other clients may send an object or "38 x 26 x 19".
  const a = call('POST items', ann, {
    space: lego.id, title: 'Hogwarts Castle', f_set_number: '71043', f_pieces: '6020',
    f_dimensions: '', f_dimensions__l: '69', f_dimensions__w: '43,5', f_dimensions__h: '58', f_link: 'brickset.com/sets/71043-1',
  });
  assert.deepEqual(a.fields.dimensions, { l: 69, w: 43.5, h: 58 });
  assert.equal(a.fields.link, 'https://brickset.com/sets/71043-1');
  assert.deepEqual(call('POST items', ann, { id: a.id, f_dimensions: '70 x 44 × 58' }).fields.dimensions, { l: 70, w: 44, h: 58 });
  assert.deepEqual(call('POST items', ann, { id: a.id, fields: { dimensions: { l: 1, h: 2 } } }).fields.dimensions, { l: 1, h: 2 });
  const cleared = call('POST items', ann, { id: a.id, f_dimensions: '', f_dimensions__l: '', f_dimensions__w: '', f_dimensions__h: '' });
  assert.equal(cleared.fields.dimensions, undefined, 'all sides empty clears the field');
  assert.equal(cleared.fields.pieces, 6020, 'a field not in the body stays');
  assert.throws(() => call('POST items', ann, { id: a.id, f_dimensions__l: '-1' }), /invalid_number/);
  assert.throws(() => call('POST items', ann, { id: a.id, f_dimensions: '1x2x3x4' }), /invalid_dimensions/);
  assert.throws(() => call('POST items', ann, { id: a.id, f_link: 'javascript:alert(1)' }), /invalid_url/);
  assert.throws(() => call('POST items', ann, { id: a.id, f_link: 'ftp://x.cz' }), /invalid_url/);

  const obj = call('POST collections', ann, { name: 'Věci', preset: 'objects', lang: 'cs' }).id;
  const long = 'Řádek 1\n'.repeat(300);
  assert.equal(call('POST items', ann, { space: obj, title: 'Lampa', f_description: long }).fields.description, long.trim());
  assert.throws(() => call('POST items', ann, { space: obj, title: 'X', f_description: 'x'.repeat(4001) }), /invalid_text/);
  // A dimensions field takes a length unit only.
  assert.equal(call('POST collection/field', ann, { space: obj, label: 'Krabice', type: 'dimensions', unit: 'mm' }).fields.at(-1).unit, 'mm');
  assert.throws(() => call('POST collection/field', ann, { space: obj, label: 'Obal', type: 'dimensions', unit: 'kg' }), /invalid_choice/);
  assert.equal(call('POST collection/field', ann, { space: obj, label: 'Obal 2', type: 'dimensions' }).fields.at(-1).unit, 'cm');

  const res = { head: null, body: '', writeHead(s, h) { this.head = [s, h]; }, end(b) { this.body = b; } };
  call('POST items', ann, { id: a.id, fields: { dimensions: { l: 69, w: 43.5 } } });
  routes.get('GET collection/export').fn({ u: ann, q: { sp: lego.id }, res });
  assert.ok(res.body.includes('69 × 43.5 × ?'), 'CSV writes dimensions as text');
});

test('collection modes: every preset has a group, a capture hint, a known mark and valid fields', async () => {
  const { PRESETS, MARKS, FIELD_TYPES } = await import('../server/collections.mjs');
  const list = call('GET collections', ann).presets;
  for (const key of ['figures', 'cars', 'plush', 'music', 'books', 'games', 'lego', 'objects', 'drinks', 'watches', 'art', 'artseen', 'myart', 'antiques', 'cameras', 'memorabilia', 'films', 'filmseen']) {
    const p = list.find((x) => x.key === key);
    assert.ok(p, key);
    assert.equal(p.kind, 'custom');
    assert.ok(['toys', 'media', 'art', 'paper', 'other'].includes(p.group), key);
    assert.ok(['photo', 'spin', 'object'].includes(p.capture), key);
  }
  for (const [key, p] of Object.entries(PRESETS)) {
    assert.ok(MARKS.includes(p.mark), key + ' mark');
    const keys = p.fields.map((f) => f[0]);
    assert.equal(new Set(keys).size, keys.length, key + ' duplicate field');
    for (const [k, , type, , options] of p.fields) {
      assert.match(k, /^[a-z][a-z0-9_]*$/, key + '.' + k);
      assert.ok(FIELD_TYPES.includes(type), key + '.' + k);
      // Options are a list, or { cs, en } lists of the same length (the coin scanner maps by position).
      const lists = Array.isArray(options) ? [options] : options ? [options.cs, options.en] : [];
      if (type === 'select') for (const o of lists) assert.ok(o.length >= 2 && o.length === lists[0].length, key + '.' + k);
    }
  }
  const music = call('POST collections', ann, { name: 'Desky', preset: 'music', mark: 'disc' });
  assert.equal(music.mark, 'disc');
  const lp = call('POST items', ann, { space: music.id, title: 'Abbey Road', f_artist: 'The Beatles', f_format: 'LP 12"', f_media_grade: 'VG+' });
  assert.deepEqual(lp.fields, { artist: 'The Beatles', format: 'LP 12"', media_grade: 'VG+' });
  assert.throws(() => call('POST items', ann, { space: music.id, title: 'X', f_media_grade: 'A+' }), /invalid_choice/);
});

test('value counts only priced items, converts currencies and reports how many are priced', () => {
  const sp = call('POST collections', ann, { name: 'Hodnota' }).id;
  call('POST items', ann, { space: sp, title: 'A', qty: 3, est_amount: 100, est_currency: 'CZK', paid_amount: 50, paid_currency: 'CZK' });
  call('POST items', ann, { space: sp, title: 'B', est_amount: 200, est_currency: 'CZK' });
  call('POST items', ann, { space: sp, title: 'C' });
  call('POST items', ann, { space: sp, title: 'Hledám', state: 'wanted', est_amount: 999, est_currency: 'CZK' });
  const v = call('GET collection/value', ann, {}, { sp });
  assert.equal(v.amount, 500);
  assert.equal(v.paid, 150);
  assert.equal(v.priced, 2);
  assert.equal(v.items, 3);
  assert.equal(v.top[0].title, 'A');
  const o = call('GET collection/overview', ann, {}, { sp });
  assert.equal(o.space.pieces, 5);
  assert.equal(o.space.wanted, 1);
  assert.equal(o.unidentified, 3);
});

test('CSV export: template columns, quoting and no formula injection', () => {
  const sp = call('POST collections', ann, { name: 'Export', preset: 'coasters', lang: 'cs' }).id;
  call('POST items', ann, { space: sp, title: '=HYPERLINK("x")', f_brewery: 'Plzeň, "Prazdroj"', note: 'řádek\nnový' });
  const res = { head: null, body: '', writeHead(s, h) { this.head = [s, h]; }, end(b) { this.body = b; } };
  routes.get('GET collection/export').fn({ u: ann, q: { sp }, res });
  assert.equal(res.head[0], 200);
  assert.match(res.head[1]['Content-Disposition'], /Export\.csv/);
  const lines = res.body.replace(/^﻿/, '').split('\r\n');
  assert.ok(lines[0].includes('Pivovar'));
  assert.ok(res.body.includes(`"'=HYPERLINK(""x"")"`));
  assert.ok(res.body.includes('"Plzeň, ""Prazdroj"""'));
  assert.throws(() => routes.get('GET collection/export').fn({ u: ben, q: { sp }, res }), /collection_not_found/);
});

test('changes go to the history and Undo restores a deleted item and collection', () => {
  const sp = asChange(ann, 'collection-new', () => call('POST collections', ann, { name: 'Zpět' })).id;
  const it = asChange(ann, 'item-new', () => call('POST items', ann, { space: sp, title: 'Vrať mě' }));
  asChange(ann, 'item-remove', () => call('POST items/remove', ann, { id: it.id }));
  assert.throws(() => call('GET item', ann, {}, { id: it.id }), /item_not_found/);
  undoLast(ann);
  assert.equal(call('GET item', ann, {}, { id: it.id }).title, 'Vrať mě');
  assert.throws(() => asChange(ann, 'collection-remove', () => call('POST collections/remove', ann, { id: sp, confirm: 'špatně' })), /confirm_name/);
  asChange(ann, 'collection-remove', () => call('POST collections/remove', ann, { id: sp, confirm: 'Zpět' }));
  assert.equal(one('SELECT count(*) n FROM items WHERE space_id=?', sp).n, 0);
  undoLast(ann);
  assert.equal(one('SELECT name FROM spaces WHERE id=?', sp).name, 'Zpět');
  assert.equal(call('GET item', ann, {}, { id: it.id }).title, 'Vrať mě');
});

test('private fields: presets mark serial numbers, edits keep the flag, the export can leave them out', async () => {
  const { exportCsv } = await import('../server/collections.mjs');
  const w = call('POST collections', ann, { name: 'Hodinky', preset: 'watches', lang: 'cs' });
  let fields = call('GET collection', ann, {}, { sp: w.id }).fields;
  assert.equal(fields.find((f) => f.key === 'serial').private, true);
  assert.equal(fields.find((f) => f.key === 'brand').private, false);
  call('POST items', ann, { space: w.id, title: 'Speedmaster', fields: { brand: 'Omega', serial: 'SN-12345' } });
  // A rename without the flag keeps it; an explicit flag changes it.
  call('POST collection/field', ann, { space: w.id, key: 'serial', label: 'Výrobní číslo', type: 'text' });
  assert.equal(call('GET collection', ann, {}, { sp: w.id }).fields.find((f) => f.key === 'serial').private, true);
  const added = call('POST collection/field', ann, { space: w.id, label: 'Číslo pojistky', type: 'text', private: '1' });
  assert.equal(added.fields.find((f) => f.key === added.key).private, true);
  call('POST collection/field', ann, { space: w.id, key: added.key, label: 'Číslo pojistky', type: 'text', private: false });
  fields = call('GET collection', ann, {}, { sp: w.id }).fields;
  assert.equal(fields.find((f) => f.key === added.key).private, false);
  const full = exportCsv(ann, w.id).csv;
  assert.match(full, /SN-12345/);
  assert.match(full, /Výrobní číslo/);
  const shared = exportCsv(ann, w.id, { withPrivate: false }).csv;
  assert.doesNotMatch(shared, /SN-12345|Výrobní číslo/);
  assert.match(shared, /Omega/);
});

test('the CSV to share leaves out what was paid, where from, where it is kept and notes', async () => {
  const { exportCsv } = await import('../server/collections.mjs');
  const b = call('POST collections', ann, { name: 'Knihy', preset: 'books', lang: 'cs' });
  call('POST items', ann, {
    space: b.id, title: 'Duna', paid_amount: '777', paid_currency: 'EUR', acquired: '2024-05-01', origin: 'auction',
    location: 'Trezor v ložnici', note: 'Tajná poznámka', est_amount: '120', est_currency: 'EUR',
  });
  const full = exportCsv(ann, b.id).csv;
  for (const x of ['777', '2024-05-01', 'auction', 'Trezor v ložnici', 'Tajná poznámka']) assert.ok(full.includes(x), x);
  const shared = exportCsv(ann, b.id, { withPrivate: false }).csv;
  for (const x of ['777', '2024-05-01', 'auction', 'Trezor v ložnici', 'Tajná poznámka', 'cena pořízení', 'umístění', 'poznámka'])
    assert.ok(!shared.includes(x), x);
  assert.ok(shared.includes('Duna') && shared.includes('120'), 'title and estimate stay');
  // Header and rows keep the same number of cells.
  const [head, row] = shared.replace(/^\uFEFF/, '').trim().split('\r\n');
  assert.equal(head.split(',').length, row.split(',').length);
});

test('saving a new item twice with the same operation key keeps one item', () => {
  const s = call('POST collections', ann, { name: 'Krabice', preset: 'lego', lang: 'cs' });
  const op = 'op-' + 'a1b2c3d4e5';
  const a = call('POST items', ann, { space: s.id, title: 'Hrad', op });
  const b = call('POST items', ann, { space: s.id, title: 'Hrad', op });
  assert.equal(a.id, b.id);
  assert.equal(one('SELECT count(*) n FROM items WHERE space_id=?', s.id).n, 1);
  // Another collector may use the same key; a bad key is refused.
  assert.notEqual(call('POST items', ben, { space: call('POST collections', ben, { name: 'B', preset: 'lego' }).id, title: 'Hrad', op }).id, a.id);
  assert.throws(() => call('POST items', ann, { space: s.id, title: 'X', op: 'bad key!' }), /invalid_op/);
  // After the item is removed, saving the same operation again says so instead of making a new
  // item every time (audit D08); a new key makes a new item.
  call('POST items/remove', ann, { id: a.id });
  assert.throws(() => call('POST items', ann, { space: s.id, title: 'Hrad', op }), /item_removed_since/);
  assert.throws(() => call('POST items', ann, { space: s.id, title: 'Hrad', op }), /item_removed_since/);
  const c = call('POST items', ann, { space: s.id, title: 'Hrad', op: 'op-' + 'ffff000011' });
  assert.notEqual(c.id, a.id);
});

test('an item saved with an operation key can be split, and Undo puts it back (D08)', () => {
  const s = call('POST collections', ann, { name: 'Split', preset: 'lego', lang: 'cs' });
  const a = call('POST items', ann, { space: s.id, title: 'Kostky', qty: 3, op: 'op-' + 'split00001' });
  const r = call('POST items/split', ann, { id: a.id, qty: 1 });
  assert.equal(r.from.qty, 2);
  assert.equal(r.item.qty, 1);
  assert.equal(one('SELECT client_op FROM items WHERE id=?', r.item.id).client_op, null);
  // Replaying the original save still returns the original item.
  assert.equal(call('POST items', ann, { space: s.id, title: 'Kostky', op: 'op-' + 'split00001' }).id, a.id);
});

test('Undo of a deleted collection brings back its 3D records and daily values (D09)', () => {
  const sp = asChange(ann, 'collection-new', () => call('POST collections', ann, { name: 'Zpět 3D' })).id;
  const it = asChange(ann, 'item-new', () => call('POST items', ann, { space: sp, title: 'Soška' }));
  const cap = Number(
    run("INSERT INTO item_captures(item_id,user_id,mode,status,state,verifier) VALUES(?,?,'object','exported','st-d09','v')", it.id, ann).lastInsertRowid,
  );
  run("INSERT INTO item_capture_files(capture_id,role,hash,mime,bytes) VALUES(?,'mesh',?,'model/gltf-binary',10)", cap, 'ab'.repeat(32));
  run("INSERT INTO space_snapshots(space_id,day,amount,currency,priced,items) VALUES(?,'2026-11-01',100,'CZK',1,1)", sp);
  asChange(ann, 'collection-remove', () => call('POST collections/remove', ann, { id: sp, confirm: 'Zpět 3D' }));
  assert.equal(one('SELECT count(*) n FROM item_captures WHERE id=?', cap).n, 0);
  undoLast(ann);
  assert.equal(call('GET item', ann, {}, { id: it.id }).title, 'Soška');
  assert.equal(one('SELECT count(*) n FROM item_captures WHERE id=?', cap).n, 1);
  assert.equal(one('SELECT count(*) n FROM item_capture_files WHERE capture_id=?', cap).n, 1);
  assert.equal(one('SELECT amount FROM space_snapshots WHERE space_id=?', sp).amount, 100);
});

test('M03 converts before cutting the value page and breaks equal values by item id', () => {
  const sp = call('POST collections', ann, { name: 'FX', preset: 'blank' }).id;
  for (let n = 0; n < 65; n++) call('POST items', ann, { space: sp, title: 'Crown ' + n, est_amount: 100, est_currency: 'CZK' });
  const euro = call('POST items', ann, { space: sp, title: 'Euro', est_amount: 20, est_currency: 'EUR' }).id;
  const first = call('GET items', ann, {}, { sp, sort: 'value' });
  assert.equal(first.items[0].id, euro);
  const ties = first.items.slice(1).map((v) => v.id);
  assert.deepEqual(ties, ties.toSorted((a, b) => a - b));
});
