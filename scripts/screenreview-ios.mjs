#!/usr/bin/env node
// Screenshots of the iOS app (Capacitor, ios/) in the Xcode simulator for Screenreview. Runs on a
// Mac with Xcode (xcode-select set). It builds a review copy of the app with a tour script
// (screenreview/ios-tour.js) that asks this script which screen to open next; the screenshot is
// taken by `xcrun simctl io screenshot`, so it is the real app in the real simulator. At the end the
// normal app build (ios/www) is restored.
//
//   node scripts/screenreview-ios.mjs --login=demo-pokemon:heslo \
//     --plan=https://rarityfolio.promptstudio3000.com     # screens from the latest web run (token)
//     --upload=https://rarityfolio.promptstudio3000.com   # RARITYFOLIO_SCREENREVIEW_TOKEN
//
// Options: --api=<server the app talks to> (default production)  --plan=<server URL | path to a web manifest.json>
//          --devices=ios-phone,ios-tablet  --phone="iPhone 16 Pro"  --tablet="iPad Air 13-inch (M3)"
//          --dark=key|all|none  --match=<screen>  --out=runtime/screenreview/<run>  --skip-build (reuse the last build)
//          --simulate=<web base>  test the tour without a Mac: Chromium plays the simulator.
//          --lang=en  the account's language for the run (put back at the end)
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { buildWeb } from '../ios/scripts/build-web.mjs';
import { uploadRun } from './screenreview-upload.mjs';
import { signIn, useAccountLang } from './screenreview-lang.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, fallback) => process.argv.find((a) => a.startsWith('--' + name + '='))?.split('=').slice(1).join('=') ?? fallback;
const flag = (name) => process.argv.includes('--' + name);
const list = (v) => String(v || '').split(',').map((x) => x.trim()).filter(Boolean);
const apiBase = arg('api', process.env.RARITYFOLIO_API_BASE || 'https://rarityfolio.promptstudio3000.com');
const token = arg('upload-token', process.env.RARITYFOLIO_SCREENREVIEW_TOKEN || '');
const stamp = new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
const runId = arg('run', stamp + '-ios');
const out = resolve(arg('out', join(root, 'runtime', 'screenreview', runId)));
const devices = list(arg('devices', 'ios-phone,ios-tablet'));
const darkMode = arg('dark', 'key');
const match = arg('match', '');
const simulate = arg('simulate', '');
const port = Number(arg('port', '4398'));
const SIMS = { 'ios-phone': arg('phone', 'iPhone 16 Pro'), 'ios-tablet': arg('tablet', 'iPad Air 13-inch (M3)') };
const DARK_KEY = ['dashboard', 'collection', 'karta', 'c-items', 'polozka', 'trade', 'menu'];
const [loginHandle, ...loginRest] = arg('login', '').split(':');
const login = loginHandle ? { handle: loginHandle, password: loginRest.join(':') } : null;

const sh = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], ...opts });

/* ---------------- the plan: which screens ---------------- */

async function loadPlan() {
  const from = arg('plan', apiBase);
  let shots;
  if (/^https?:/.test(from)) {
    const res = await fetch(from.replace(/\/+$/, '') + '/screenreview/api/shots?run=latest', { headers: { Authorization: 'Bearer ' + token } });
    if (!res.ok) throw new Error('Plán ze serveru: ' + res.status + ' (je nastavený RARITYFOLIO_SCREENREVIEW_TOKEN?)');
    shots = (await res.json()).shots.filter((s) => s.device === 'mobile' || s.device === 'desktop');
  } else shots = JSON.parse(readFileSync(from, 'utf8')).shots;
  // One entry per screen; screens that need the web-only search palette or a signed-out page are left out.
  const seen = new Map();
  for (const s of shots.sort((a, b) => a.order - b.order)) {
    if (seen.has(s.collection + '/' + s.screen) || s.route.startsWith('/') || s.screen === 'hledani') continue;
    if (match && !s.screen.includes(match)) continue;
    seen.set(s.collection + '/' + s.screen, {
      collection: s.collection, collectionName: s.collectionName, screen: s.screen, title: s.title,
      route: s.sp ? s.route + (s.route.includes('?') ? '&' : '?') + s.sp : s.route,
      bareRoute: s.route, sp: s.sp || '', order: s.order,
    });
  }
  return [...seen.values()];
}

/* ---------------- build the review app ---------------- */

const tourTags = () =>
  '<script>window.SCREENREVIEW_DRIVER = ' + JSON.stringify('http://localhost:' + port) + ';</script>\n    <script src="/screenreview-tour.js"></script>\n    ';
function buildReviewApp() {
  const web = buildWeb({ apiBase });
  copyFileSync(join(root, 'screenreview', 'ios-tour.js'), join(web.dst, 'screenreview-tour.js'));
  const index = join(web.dst, 'index.html');
  const html = readFileSync(index, 'utf8');
  const at = html.indexOf('<script');
  writeFileSync(index, html.slice(0, at) + tourTags() + html.slice(at));
  sh('npx', ['cap', 'sync', 'ios'], { cwd: root, stdio: 'inherit' });
  sh('xcodebuild', [
    '-project', 'ios/App/App.xcodeproj', '-scheme', 'App', '-configuration', 'Debug', '-sdk', 'iphonesimulator',
    '-destination', 'generic/platform=iOS Simulator', '-derivedDataPath', 'runtime/screenreview-ios-build',
    'CODE_SIGNING_ALLOWED=NO', 'build',
  ], { cwd: root, stdio: ['ignore', 'ignore', 'inherit'] });
}
const appPath = () => join(root, 'runtime', 'screenreview-ios-build', 'Build', 'Products', 'Debug-iphonesimulator', 'App.app');
function restoreApp() {
  buildWeb({ apiBase: process.env.RARITYFOLIO_API_BASE });
  sh('npx', ['cap', 'sync', 'ios'], { cwd: root, stdio: 'inherit' });
}

/* ---------------- simulators ---------------- */

function simulator(name) {
  const all = JSON.parse(sh('xcrun', ['simctl', 'list', 'devices', 'available', '-j'])).devices;
  const found = Object.entries(all)
    .filter(([runtime]) => runtime.includes('iOS'))
    .sort((a, b) => b[0].localeCompare(a[0], undefined, { numeric: true }))
    .flatMap(([, list]) => list)
    .find((d) => d.name === name);
  if (!found) {
    const names = Object.values(all).flat().map((d) => d.name);
    throw new Error('Simulátor "' + name + '" není. K dispozici: ' + [...new Set(names)].join(', '));
  }
  return found.udid;
}

/* ---------------- the driver the tour talks to ---------------- */

function driver(steps, takeShot) {
  let at = -1;
  let finished;
  const done = new Promise((r) => (finished = r));
  const results = [];
  const server = createServer(async (req, res) => {
    const reply = (v) => {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Content-Type' });
      res.end(JSON.stringify(v));
    };
    if (req.method === 'OPTIONS') return reply({});
    let body = '';
    for await (const c of req) body += c;
    const b = body ? JSON.parse(body) : {};
    if (req.url === '/config') return reply({ login, run: runId });
    if (req.url === '/log') {
      console.log('  app:', b.message);
      return reply({ ok: true });
    }
    if (req.url === '/next') {
      at++;
      if (at >= steps.length) {
        reply({ done: true });
        return finished(results);
      }
      const s = steps[at];
      if (s.before) await s.before();
      return reply({ i: at, route: s.route, screen: s.screen });
    }
    if (req.url === '/shot') {
      const s = steps[b.i];
      if (!b.skip) results.push(await takeShot(s, b));
      return reply({ ok: true });
    }
    reply({ error: 'not_found' });
  });
  server.listen(port, '127.0.0.1');
  return { done: done.finally(() => server.close()) };
}

/* ---------------- run ---------------- */

const plan = await loadPlan();
console.log('Plán:', plan.length, 'obrazovek ×', devices.join('/'));
if (!simulate && !flag('skip-build')) buildReviewApp();
const shots = [];
let order = 0;
const lang = arg('lang', '');
const langBase = simulate || apiBase;
const restoreLang = login && lang ? await useAccountLang(langBase, await signIn(langBase, login), lang) : async () => {};
try {
  for (const device of devices) {
    const themes = darkMode === 'none' ? ['light'] : ['light', 'dark'];
    const steps = [];
    let udid = null,
      page = null,
      browser = null;
    if (simulate) {
      const require = createRequire(import.meta.url);
      const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
      browser = await chromium.launch();
    } else {
      udid = simulator(SIMS[device]);
      try {
        sh('xcrun', ['simctl', 'boot', udid]);
      } catch {}
      sh('xcrun', ['simctl', 'bootstatus', udid, '-b']);
      sh('xcrun', ['simctl', 'status_bar', udid, 'override', '--time', '9:41', '--batteryLevel', '100', '--cellularBars', '4']);
      sh('xcrun', ['simctl', 'install', udid, appPath()]);
    }
    for (const theme of themes) {
      for (const s of plan) {
        if (theme === 'dark' && darkMode !== 'all' && !DARK_KEY.includes(s.screen)) continue;
        if (s.screen === 'menu' && device === 'ios-tablet') continue;
        steps.push({ ...s, theme, device });
      }
    }
    // Switch the appearance when the theme changes (the simulator redraws the app).
    let currentTheme = null;
    for (const s of steps)
      s.before = async () => {
        if (s.theme === currentTheme) return;
        currentTheme = s.theme;
        if (udid) sh('xcrun', ['simctl', 'ui', udid, 'appearance', s.theme]);
        else await page?.emulateMedia({ colorScheme: s.theme });
        await new Promise((r) => setTimeout(r, 800));
      };
    mkdirSync(join(out, device), { recursive: true });
    const takeShot = async (s, b) => {
      order++;
      const file = device + '/' + String(s.order || order).padStart(3, '0') + '-' + s.collection + '-' + s.screen + (s.theme === 'dark' ? '-dark' : '') + '.png';
      if (udid) sh('xcrun', ['simctl', 'io', udid, 'screenshot', '--type=png', join(out, file)]);
      else await page.screenshot({ path: join(out, file) });
      const shot = {
        collection: s.collection, collectionName: s.collectionName, screen: s.screen, title: s.title, route: s.bareRoute, sp: s.sp,
        device, theme: s.theme, file, order: s.order || order, capturedAt: new Date().toISOString(),
        facts: {
          h1: b.h1 || null, readyMs: b.timing?.readyMs,
          errors: [...(b.timing?.stillLoading ? ['still loading after ' + Math.round(b.timing.contentMs / 1000) + ' s'] : []), ...(b.timing?.imagesPending ? ['images still loading'] : [])],
        }, ...(b.failed ? { failed: b.failed, failedPicture: true } : {}),
      };
      console.log(device, s.theme, s.collection, s.screen, b.failed ? 'FAILED ' + b.failed : 'ok');
      return shot;
    };
    const d = driver(steps, takeShot);
    if (udid) {
      try {
        sh('xcrun', ['simctl', 'terminate', udid, 'com.promptstudio3000.rarityfolio']);
      } catch {}
      sh('xcrun', ['simctl', 'launch', udid, 'com.promptstudio3000.rarityfolio']);
    } else {
      const viewport = device === 'ios-tablet' ? { width: 820, height: 1180 } : { width: 393, height: 852 };
      const ctx = await browser.newContext({ viewport, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'cs-CZ', bypassCSP: true });
      await ctx.addInitScript(
        (src) => {
          window.SCREENREVIEW_DRIVER = src.driver;
          document.addEventListener('DOMContentLoaded', () => {
            const s = document.createElement('script');
            s.textContent = src.code;
            document.head.append(s);
          });
        },
        { driver: 'http://localhost:' + port, code: readFileSync(join(root, 'screenreview', 'ios-tour.js'), 'utf8') },
      );
      page = await ctx.newPage();
      await page.goto(simulate.replace(/\/+$/, '') + '/#dashboard');
    }
    const timeout = setTimeout(() => console.error('Tour neodpovídá déle než 10 minut; je aplikace spuštěná?'), 600000);
    shots.push(...(await d.done));
    clearTimeout(timeout);
    if (browser) await browser.close();
    if (udid) sh('xcrun', ['simctl', 'status_bar', udid, 'clear']);
  }
} finally {
  if (!simulate) restoreApp();
  await restoreLang().catch((e) => console.error('Jazyk účtu se nepodařilo vrátit:', e.message));
}

const manifest = { id: runId, source: 'ios', label: arg('label', ''), commit: '', base: apiBase, created: new Date().toISOString(), shots };
try {
  manifest.commit = sh('git', ['rev-parse', '--short', 'HEAD'], { cwd: root }).trim();
} catch {}
writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 1));
console.log('\nSnímků:', shots.length, '·', join(out, 'manifest.json'));
const upload = arg('upload', '');
if (upload) {
  const r = await uploadRun(out, { to: upload, token });
  console.log('Nahráno:', r.count, 'snímků →', upload.replace(/\/+$/, '') + '/screenreview');
}
