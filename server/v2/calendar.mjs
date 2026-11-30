// P5 · collector calendar: curated release dates with sources (data/calendar.json) merged with
// catalogue sets, as JSON for the app and as an iCalendar feed (RFC 5545) for phone calendars.
import { env } from '../env.mjs';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { all, root, pokemonOnly } from '../db.mjs';
import { register } from './routes.mjs';

export const KINDS = ['set', 'special-set', 'prerelease', 'product', 'event'];
export const REGIONS = ['en', 'jp'];
const STATUSES = ['official', 'announced', 'rumor', 'catalog'];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-\d{2}$/;

/** Calendar day and hour in Prague, where the reminders are timed. */
export function pragueNow(now = new Date()) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Prague', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' })
      .formatToParts(now)
      .map((x) => [x.type, x.value]),
  );
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
}
export const addDays = (iso, n) => new Date(Date.parse(iso + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);

function normalise(ev) {
  const fail = (why) => {
    throw new Error(`calendar.json ${ev?.id || '?'}: ${why}`);
  };
  if (!/^[a-z0-9-]{3,80}$/.test(ev.id || '')) fail('id');
  if (!DAY.test(ev.date) && !MONTH.test(ev.date)) fail('date');
  if (DAY.test(ev.date) && Number.isNaN(Date.parse(ev.date))) fail('date');
  if (ev.end && (!DAY.test(ev.end) || ev.end < ev.date)) fail('end');
  if (!REGIONS.includes(ev.region)) fail('region');
  if (!KINDS.includes(ev.kind)) fail('kind');
  if (!STATUSES.includes(ev.status) || ev.status === 'catalog') fail('status');
  if (!ev.title) fail('title');
  const sources = ev.sources || [];
  if (!sources.length || sources.some((u) => !/^https:\/\/[^\s"<>]+$/.test(u))) fail('sources');
  return {
    id: ev.id,
    date: ev.date,
    end: ev.end || null,
    precision: DAY.test(ev.date) ? 'day' : 'month',
    region: ev.region,
    kind: ev.kind,
    title: String(ev.title),
    title_local: ev.title_local || null,
    code: ev.code || null,
    set: ev.set || null,
    status: ev.status,
    sources,
    note: ev.note || null,
  };
}

let cache = null;
/** Curated events, re-read when the file changes. Invalid entries fail loudly (tests cover the file). */
export function curated() {
  const path = join(env('DATA') || root + 'data', 'calendar.json');
  const mtime = existsSync(path) ? statSync(path).mtimeMs : 0;
  if (cache?.path === path && cache.mtime === mtime) return cache.data;
  const raw = mtime ? JSON.parse(readFileSync(path, 'utf8')) : { events: [] };
  const events = (raw.events || []).map(normalise);
  const ids = new Set();
  for (const ev of events) {
    if (ids.has(ev.id)) throw new Error('calendar.json duplicate id ' + ev.id);
    ids.add(ev.id);
  }
  cache = { path, mtime, data: { updated: raw.updated || null, events } };
  return cache.data;
}

const kindOrder = (k) => KINDS.indexOf(k);
const lastDay = (ev) => ev.end || (ev.precision === 'month' ? ev.date + '-31' : ev.date);
/**
 * Events in a window (default: 45 days back, 400 days ahead). Catalogue sets inside the window
 * appear on their own unless a curated event already covers them.
 */
export function calendarEvents({ from, to, regions = REGIONS, kinds = KINDS, now = new Date() } = {}) {
  const today = pragueNow(now).date;
  from ||= addDays(today, -45);
  to ||= addDays(today, 400);
  // The calendar is Pokémon's: sets of the other games stay out of it.
  const sets = new Map(all(`SELECT id,code,name,series,released FROM sets WHERE ${pokemonOnly('id')}`).map((s) => [s.id, s]));
  const covered = new Set();
  const list = curated().events.map((ev) => {
    // A curated EN set links to the catalogue as soon as the set appears there (id = code).
    const set = ev.set || (ev.region === 'en' && ev.code && sets.has(ev.code.toLowerCase()) ? ev.code.toLowerCase() : null);
    if (set && ev.kind === 'set') covered.add(set);
    return { ...ev, set: set && sets.has(set) ? set : null };
  });
  for (const s of sets.values())
    if (s.released && DAY.test(s.released) && s.released >= from && s.released <= to && !covered.has(s.id))
      list.push({
        id: 'set-' + s.id.toLowerCase().replace(/[^a-z0-9-]/g, '-'),
        date: s.released,
        end: null,
        precision: 'day',
        region: 'en',
        kind: 'set',
        title: s.name,
        title_local: null,
        code: s.code || null,
        set: s.id,
        series: s.series,
        status: 'catalog',
        sources: [],
        note: null,
      });
  return list
    .filter((ev) => lastDay(ev) >= from && ev.date <= to && regions.includes(ev.region) && kinds.includes(ev.kind))
    .sort((a, b) => a.date.localeCompare(b.date) || a.region.localeCompare(b.region) || kindOrder(a.kind) - kindOrder(b.kind) || a.title.localeCompare(b.title));
}

/* ---------- iCalendar (RFC 5545) ---------- */
const escapeText = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
/** Folds a content line at 75 octets without splitting a UTF-8 sequence. */
export function fold(line) {
  const buf = Buffer.from(line);
  if (buf.length <= 75) return line;
  const parts = [];
  let start = 0,
    limit = 75;
  while (start < buf.length) {
    let end = Math.min(start + limit, buf.length);
    while (end < buf.length && (buf[end] & 0xc0) === 0x80) end--;
    parts.push(buf.subarray(start, end).toString());
    start = end;
    limit = 74; // continuation lines start with a space
  }
  return parts.join('\r\n ');
}
const L = (lang, cs, en) => (lang === 'en' ? en : cs);
export function summary(ev, lang) {
  const jp = ev.region === 'jp' ? 'JP ' : '';
  const name = ev.title + (ev.code ? ` (${ev.code})` : '');
  const head = {
    set: L(lang, 'Vydání', 'Release'),
    'special-set': L(lang, 'Speciální edice', 'Special set'),
    prerelease: L(lang, 'Předpremiéry', 'Prereleases'),
    product: L(lang, 'Produkt', 'Product'),
    event: '',
  }[ev.kind];
  return (head ? jp + head + ': ' : jp) + name + (ev.status === 'rumor' ? L(lang, ' (neověřeno)', ' (unconfirmed)') : '');
}
const statusText = (s, lang) =>
  ({
    official: L(lang, 'Oficiálně potvrzeno', 'Officially confirmed'),
    announced: L(lang, 'Ohlášeno v přehledech, bez oficiálního potvrzení', 'Listed by trackers, not officially confirmed'),
    rumor: L(lang, 'Jediný zdroj, může se změnit', 'Single source, may change'),
    catalog: L(lang, 'Podle katalogu Rarityfolia', 'From the Rarityfolio catalogue'),
  })[s];

export function toIcs(events, { lang = 'cs', now = new Date(), name } = {}) {
  const stamp = now.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Rarityfolio//Collector calendar//' + (lang === 'en' ? 'EN' : 'CS'),
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-CALNAME:' + escapeText(name || L(lang, 'Rarityfolio · kalendář sběratele', 'Rarityfolio · collector calendar')),
    'X-WR-TIMEZONE:Europe/Prague',
    'REFRESH-INTERVAL;VALUE=DURATION:PT12H',
    'X-PUBLISHED-TTL:PT12H',
  ];
  for (const ev of events) {
    if (ev.precision !== 'day') continue; // month-only dates have no calendar day yet
    const note = ev.note ? (typeof ev.note === 'string' ? ev.note : ev.note[lang] || ev.note.cs) : '';
    const description = [note, statusText(ev.status, lang), ...ev.sources].filter(Boolean).join('\n');
    lines.push(
      'BEGIN:VEVENT',
      'UID:' + ev.id + '@pokelandia',
      'DTSTAMP:' + stamp,
      'DTSTART;VALUE=DATE:' + ev.date.replace(/-/g, ''),
      'DTEND;VALUE=DATE:' + addDays(ev.end || ev.date, 1).replace(/-/g, ''),
      'SUMMARY:' + escapeText(summary(ev, lang)),
      'DESCRIPTION:' + escapeText(description),
      ...(ev.sources[0] ? ['URL:' + ev.sources[0]] : []),
      'CATEGORIES:' + [ev.region.toUpperCase(), ev.kind].map(escapeText).join(','), // a list: commas separate values
      'STATUS:' + (ev.status === 'rumor' ? 'TENTATIVE' : 'CONFIRMED'),
      'TRANSP:TRANSPARENT',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

/* ---------- API ---------- */
function filters(q) {
  const regions = q.region && REGIONS.includes(q.region) ? [q.region] : REGIONS;
  const asked = String(q.kinds || '')
    .split(',')
    .filter((k) => KINDS.includes(k));
  return { regions, kinds: asked.length ? asked : KINDS };
}
function withCollection(u, events) {
  if (!u) return events;
  const ids = [...new Set(events.map((ev) => ev.set).filter(Boolean))];
  if (!ids.length) return events;
  const owned = new Map(
    all(
      `SELECT c.set_id,count(DISTINCT c.id) n FROM card_holdings h JOIN cards c ON c.id=h.card_id
       WHERE h.user_id=? AND c.set_id IN (SELECT value FROM json_each(?)) GROUP BY c.set_id`,
      u,
      JSON.stringify(ids),
    ).map((r) => [r.set_id, r.n]),
  );
  const totals = new Map(
    all('SELECT set_id,count(*) n FROM cards WHERE set_id IN (SELECT value FROM json_each(?)) GROUP BY set_id', JSON.stringify(ids)).map((r) => [r.set_id, r.n]),
  );
  return events.map((ev) => (ev.set ? { ...ev, owned: owned.get(ev.set) || 0, cards: totals.get(ev.set) || 0 } : ev));
}

register({
  'GET calendar': {
    auth: 'none',
    fn: ({ u, q }) => ({
      today: pragueNow().date,
      updated: curated().updated,
      events: withCollection(u, calendarEvents(filters(q))),
    }),
  },
  // Public feed without personal data, so calendar apps can subscribe without a session.
  'GET calendar.ics': {
    auth: 'none',
    fn: ({ res, q }) => {
      const lang = q.lang === 'en' ? 'en' : 'cs';
      const body = toIcs(calendarEvents(filters(q)), { lang });
      res.writeHead(200, {
        'Content-Type': 'text/calendar; charset=utf-8',
        'Content-Disposition': 'inline; filename="rarityfolio.ics"',
        'Cache-Control': 'public, max-age=3600',
      });
      res.end(body);
    },
  },
});
