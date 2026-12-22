import { test, before, after, mock } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
const dir = mkdtempSync(join(tmpdir(), 'poke-cal-'));
process.env.RARITYFOLIO_DB = join(dir, 'db.sqlite');
const { db, run, changeQuantity } = await import('../server/db.mjs');
const { upsertSet, importRows } = await import('../server/importer.mjs');
const { curated, calendarEvents, toIcs, fold, pragueNow, summary } = await import('../server/v2/calendar.mjs');
const { routes } = await import('../server/v2/routes.mjs');
await import('../server/v2/index.mjs');

const src = 'https://example.test/fixture';
const now = new Date('2026-11-22T10:00:00Z');
let u;
before(() => {
  upsertSet({ id: 'me06', code: 'DLR', name: 'Delta Reign', series: 'Mega Evolution', released: '2026-11-06', source: src });
  upsertSet({ id: 'old1', code: 'OLD', name: 'Old Set', series: 'Old', released: '2020-01-01', source: src });
  upsertSet({ id: 'cat1', code: 'CAT', name: 'Catalogue Only', series: 'Test', released: '2026-12-04', source: src });
  importRows('fixture', [
    { kind: 'card', id: 'me06-1', set_id: 'me06', number: '1', name: 'Bulbasaur', source: src },
    { kind: 'printing', id: 'me06-1:N', card_id: 'me06-1', variant: 'Normal', source: src },
    { kind: 'card', id: 'me06-2', set_id: 'me06', number: '2', name: 'Ivysaur', source: src },
    { kind: 'printing', id: 'me06-2:N', card_id: 'me06-2', variant: 'Normal', source: src },
  ]);
  u = Number(run("INSERT INTO users(handle,password) VALUES('misty','x')").lastInsertRowid);
  const album = Number(run("INSERT INTO albums(user_id,name) VALUES(?,'A')", u).lastInsertRowid);
  changeQuantity(u, 'me06-1:N', album, 1);
});
after(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true });
});

test('the curated calendar in data/ is valid and sourced', () => {
  const { events, updated } = curated();
  assert.match(updated, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(events.length >= 10);
  for (const ev of events) {
    assert.ok(ev.sources.length, ev.id);
    if (ev.status === 'official')
      assert.ok(ev.sources.some((s) => /pokemon\.com|pokemon-card\.com|bulbapedia/.test(s)), ev.id + ' official needs a primary source');
  }
});

test('events merge the catalogue, link sets and filter by window, region and kind', () => {
  const list = calendarEvents({ now });
  const ids = list.map((e) => e.id);
  // Curated Delta Reign covers the catalogue set; the catalogue-only set shows up on its own.
  assert.ok(ids.includes('en-me06-delta-reign'));
  assert.ok(!ids.includes('set-me06'));
  assert.ok(ids.includes('set-cat1'));
  assert.ok(!ids.includes('set-old1'));
  assert.equal(list.find((e) => e.id === 'set-cat1').status, 'catalog');
  assert.deepEqual([...list.map((e) => e.date)], [...list.map((e) => e.date)].sort());
  assert.ok(calendarEvents({ now, regions: ['jp'] }).every((e) => e.region === 'jp'));
  assert.ok(calendarEvents({ now, kinds: ['set'] }).every((e) => e.kind === 'set'));
  assert.ok(calendarEvents({ now, from: '2027-02-01', to: '2027-02-28' }).every((e) => e.date >= '2027-01-23' && e.date <= '2027-02-28'));
});

test('API marks how much of a linked set the collector owns', (ctx) => {
  // The calendar shows a window around today; the fixture's set must stay inside it.
  mock.timers.enable({ apis: ['Date'], now });
  ctx.after(() => mock.timers.reset());
  const r = routes.get('GET calendar').fn({ u, q: { region: 'en', kinds: 'set' } });
  const dr = r.events.find((e) => e.id === 'en-me06-delta-reign');
  assert.equal(dr.owned, 1);
  assert.equal(dr.cards, 2);
  const guest = routes.get('GET calendar').fn({ u: 0, q: {} });
  assert.equal(guest.events.find((e) => e.id === 'en-me06-delta-reign').owned, undefined);
});

test('iCalendar output: all-day events, escaping, folding and CRLF', () => {
  const events = [
    { id: 'a', date: '2027-02-06', end: null, precision: 'day', region: 'en', kind: 'set', title: 'Flowing Fists; part, one', code: 'ME07', status: 'official', sources: ['https://www.pokemon.com/x'], note: { cs: 'Řádek\npoznámky', en: 'Note' } },
    { id: 'b', date: '2027-01-23', end: '2027-01-31', precision: 'day', region: 'en', kind: 'prerelease', title: 'Flowing Fists', code: null, status: 'rumor', sources: ['https://pokeinsider.com/x'], note: null },
    { id: 'c', date: '2027-03', end: null, precision: 'month', region: 'jp', kind: 'set', title: 'Month only', status: 'announced', sources: ['https://x.test'] },
  ];
  const ics = toIcs(events, { lang: 'cs', now });
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n'));
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
  assert.ok(!/[^\r]\n/.test(ics), 'every line ends with CRLF');
  assert.equal((ics.match(/BEGIN:VEVENT/g) || []).length, 2, 'month-only dates are left out');
  assert.match(ics, /DTSTART;VALUE=DATE:20270206\r\nDTEND;VALUE=DATE:20270207/);
  assert.match(ics, /DTSTART;VALUE=DATE:20270123\r\nDTEND;VALUE=DATE:20270201/);
  assert.match(ics, /SUMMARY:Vydání: Flowing Fists\\; part\\, one \(ME07\)/);
  assert.match(ics, /DESCRIPTION:Řádek\\npoznámky\\nOficiálně potvrzeno/);
  assert.match(ics, /STATUS:TENTATIVE/);
  assert.match(ics, /CATEGORIES:EN,set\r\n/);
  assert.match(ics, /DTSTAMP:20261122T100000Z/);
  for (const line of ics.split('\r\n')) assert.ok(Buffer.byteLength(line) <= 75, line);
  // Unfolding gives the original text back, multi-byte characters intact.
  const long = 'DESCRIPTION:' + 'Žluťoučký kůň úpěl ďábelské ódy. '.repeat(6);
  const folded = fold(long);
  assert.equal(folded.replace(/\r\n /g, ''), long);
  assert.ok(folded.split('\r\n').every((l) => Buffer.byteLength(l) <= 75));
  assert.equal(summary(events[1], 'en'), 'Prereleases: Flowing Fists (unconfirmed)');
});

test('feed endpoint answers text/calendar without a session', () => {
  let head, body;
  const res = { writeHead: (s, h) => (head = { s, h }), end: (b) => (body = b) };
  routes.get('GET calendar.ics').fn({ res, q: { region: 'jp', lang: 'en' } });
  assert.equal(head.s, 200);
  assert.match(head.h['Content-Type'], /^text\/calendar/);
  assert.match(body, /X-WR-CALNAME:Rarityfolio · collector calendar/);
  assert.ok(!/SUMMARY:Release: Mega Evolution/.test(body), 'region filter applies');
  assert.equal(routes.get('GET calendar.ics').auth, 'none');
});

test('a broken calendar file fails loudly', () => {
  const bad = mkdtempSync(join(tmpdir(), 'poke-cal-bad-'));
  process.env.RARITYFOLIO_DATA = bad;
  try {
    writeFileSync(join(bad, 'calendar.json'), JSON.stringify({ events: [{ id: 'x-1', date: '2027-13-45', region: 'en', kind: 'set', title: 'X', status: 'official', sources: ['https://a.test'] }] }));
    assert.throws(() => curated(), /calendar\.json x-1: date/);
    writeFileSync(join(bad, 'calendar.json'), JSON.stringify({ events: [{ id: 'x-2', date: '2027-01-01', region: 'en', kind: 'set', title: 'X', status: 'official', sources: [] }] }));
    assert.throws(() => curated(), /sources/);
  } finally {
    delete process.env.RARITYFOLIO_DATA;
    rmSync(bad, { recursive: true, force: true });
  }
  assert.equal(pragueNow(new Date('2026-11-22T23:30:00Z')).date, '2026-11-23');
  assert.equal(pragueNow(new Date('2026-07-01T06:30:00Z')).hour, 8);
});
