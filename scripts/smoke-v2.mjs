// Smoke test of the collector modules (the former V2 edition, now part of the app at /) and their API.
//   node scripts/smoke-v2.mjs http://127.0.0.1:4387            read-only (production)
//   node scripts/smoke-v2.mjs http://127.0.0.1:4196 --full     creates a guest, previews and
//                                                               cancels a CSV import (local copy only)
// Options: --schema=N (expected PRAGMA user_version, default: the last step in server/migrations.mjs
// of this tree). Avoid port 4190: fetch blocks it.
import { migrations } from '../server/migrations.mjs';
// Exits with 1 and prints every failed check.
const [base = 'http://127.0.0.1:4173', ...flags] = process.argv.slice(2);
const full = flags.includes('--full');
const expectSchema = Number((flags.find((f) => f.startsWith('--schema=')) || '--schema=' + migrations.at(-1).v).split('=')[1]);
const failures = [];
const check = (ok, what) => {
  console.log((ok ? '✓ ' : '✗ ') + what);
  if (!ok) failures.push(what);
};
let cookie = '';
async function get(path, opts = {}) {
  const { headers = {}, ...rest } = opts;
  const res = await fetch(base + path, { redirect: 'manual', ...rest, headers: { Cookie: cookie, ...headers } });
  if (res.headers.get('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0];
  return res;
}
const json = (path, body) =>
  get('/api/' + path, body ? { method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } } : {}).then(
    async (r) => [r.status, await r.json().catch(() => null)],
  );

const [hs, health] = await json('v2/health');
check(hs === 200 && health?.edition === 'v2', 'GET /api/v2/health → edition v2');
check(health?.schema === expectSchema, `schema ${health?.schema} = ${expectSchema}`);
const redirect = await get('/v2/');
check(redirect.status === 301 && redirect.headers.get('location') === '/', '/v2/ → 301 / (one app)');
// / shows the landing page to a visitor without cookies; the app itself is /index.html.
const index = await get('/index.html');
const html = await index.text();
check(index.status === 200 && html.includes('/app.js') && html.includes('/v2.css') && !html.includes('noindex'), '/index.html serves the one app with the collector modules');
const sw = await (await get('/sw.js')).text();
const shell = [.../const shell = \[([\s\S]*?)\];/.exec(sw)?.[1].matchAll(/'([^']+)'/g) || []].map((m) => m[1]);
check(shell.length > 30 && shell.includes('/v2.js') && sw.includes("addEventListener('push'"), 'app worker precaches the collector modules and handles push');
const missing = [];
for (const p of shell) if ((await get(p, { method: 'HEAD' })).status !== 200) missing.push(p);
check(!missing.length, 'every precached file answers 200' + (missing.length ? ': ' + missing.join(', ') : ''));
const retired = await get('/v2/sw.js');
check(retired.status === 200 && (await retired.text()).includes('unregister()'), '/v2/sw.js is the retiring worker');
for (const p of ['v2/copies-summary', 'v2/goals', 'v2/value', 'v2/sealed', 'v2/imports', 'v2/push', 'v2/psa-status', 'v2/grading', 'v2/trades', 'v2/trade-settings', 'v2/jp-sets', 'v2/pack-stats'])
  check((await json(p))[0] === 401, `${p} requires a session (401 without cookie)`);
// P5 · public calendar and its iCalendar feed (no session needed, nothing written).
const [cs, cal] = await json('v2/calendar');
check(cs === 200 && cal?.events?.length > 0 && cal.events.every((e) => e.status === 'catalog' || e.sources.length), 'calendar lists sourced events');
const ics = await get('/api/v2/calendar.ics?region=en');
const icsText = await ics.text();
check(ics.status === 200 && (ics.headers.get('content-type') || '').startsWith('text/calendar') && icsText.startsWith('BEGIN:VCALENDAR\r\n'), 'iCalendar feed');

if (full) {
  check((await json('start', {}))[0] === 200, 'guest session');
  for (const p of ['v2/copies-summary', 'v2/goals', 'v2/value?currency=CZK', 'v2/sealed', 'v2/imports', 'v2/push', 'v2/psa-status', 'v2/grading?currency=CZK'])
    check((await json(p))[0] === 200, `GET /api/${p} with a session`);
  check((await json('v2/trade-settings'))[0] === 200, 'GET /api/v2/trade-settings with a session');
  check((await json('v2/trades'))[0] === 403, 'trades need a registered account (403 for guests)');
  const [js, jp] = await json('v2/jp-sets');
  check(js === 200 && jp?.series?.length > 5 && jp.series.some((x) => x.detailed), 'Japanese catalogue with pilot details');
  const [ps, stats] = await json('v2/pack-stats?set=sv02');
  check(ps === 200 && stats?.published?.length >= 4, 'pull statistics with published rates (Paldea Evolved)');
  const [bs, plan] = await json('v2/binder?source=set:sv02&order=type&group=type');
  check(bs === 200 && plan?.labels?.length > 1 && Object.keys(plan.facets.types).length > 3, 'binder plan grouped by type');
  const [ss, found] = await json('v2/search-all?q=glurak');
  check(ss === 200 && found?.en?.length > 0 && found.species.some((x) => x.dex === 6), 'search by German name (Glurak → Charizard)');
  const csv = 'Set,Product Name,Card Number,Variance,Quantity\nSWSH05: Battle Styles,Sordward & Shielbert,135/163,Normal,1';
  const [is, imp] = await json('v2/import', { text: csv, filename: 'smoke.csv' });
  check(is === 200 && imp?.counts?.matched?.rows === 1, 'CSV preview matches Sordward & Shielbert BST 135');
  if (imp?.id) check((await json('v2/import-cancel', { id: imp.id }))[0] === 200, 'preview cancelled (nothing written)');
  const es = await get('/api/v2/export?format=csv');
  check(es.status === 200 && (es.headers.get('content-type') || '').startsWith('text/csv'), 'CSV export');
}
if (failures.length) {
  console.error(`\n${failures.length} V2 check(s) failed`);
  process.exit(1);
}
console.log('\nV2 smoke test passed');
