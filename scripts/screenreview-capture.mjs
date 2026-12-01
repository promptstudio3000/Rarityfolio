#!/usr/bin/env node
// Screenshots of the web app for Screenreview (/screenreview, docs/screenreview.md): every screen
// of every collection (Pokémon, Magic, Yu-Gi-Oh!, coins, an own collection) plus shared screens,
// on desktop, tablet and phone, light and dark. Writes <out>/manifest.json + pictures and, with
// --upload, sends the run to the server.
//
//   node scripts/screenreview-capture.mjs --base=http://localhost:4340 --login=demo-pokemon:heslo
//   node scripts/screenreview-capture.mjs --base=https://rarityfolio.promptstudio3000.com --token=<poke_session> \
//     --upload=https://rarityfolio.promptstudio3000.com          # token from RARITYFOLIO_SCREENREVIEW_TOKEN
//
// Options: --devices=desktop,tablet,mobile  --collections=pokemon,mtg,ygo,op,coins,custom,common
//          --dark=key|all|none (default key: dark only for the main screens)  --match=<substring of screen>
//          --out=runtime/screenreview/<run>  --label="po PR #44"  --max-height=3 (page heights per picture)
//          --lang=en (switches the account's language for the run, then back; also the browser locale)
// The screens are not listed by hand: the desktop sidebar of each collection says which routes
// exist (so new screens appear on their own); EXTRAS add states behind a click (detail, filters, menu).
// Needs Playwright (PLAYWRIGHT_MODULE, optionally CHROME_BIN / PLAYWRIGHT_CHANNEL like wiki-screens.mjs).
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { uploadRun } from './screenreview-upload.mjs';
import { localeOf, useAccountLang } from './screenreview-lang.mjs';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const arg = (name, fallback) => process.argv.find((a) => a.startsWith('--' + name + '='))?.split('=').slice(1).join('=') ?? fallback;
const list = (v) => String(v || '').split(',').map((x) => x.trim()).filter(Boolean);
const base = arg('base', 'http://localhost:4340').replace(/\/+$/, '');
const stamp = new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
const runId = arg('run', stamp + '-web');
const out = resolve(arg('out', join('runtime', 'screenreview', runId)));
const wantDevices = list(arg('devices', 'desktop,tablet,mobile'));
const wantCollections = list(arg('collections', 'pokemon,mtg,ygo,op,coins,custom,common'));
const darkMode = arg('dark', 'key');
const match = arg('match', '');
const maxHeight = Number(arg('max-height', '3'));
const upload = arg('upload', '');

export const DEVICES = {
  desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
  tablet: { viewport: { width: 820, height: 1180 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  mobile: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
};
/** Screens that also get a dark picture with --dark=key. */
const DARK_KEY = ['dashboard', 'collection', 'karta', 'c-items', 'polozka', 'trade', 'menu', 'prihlaseni'];
/** Routes that belong to no collection: captured once, under "Společné". */
const COMMON_ROUTES = ['profile', 'admin', 'v2-requests', 'v2-moderation'];

// The first match that is really on screen: Playwright counts the phone's hidden side panel
// (moved off to the left) as visible, and a click on it waits until the timeout.
const click = (selector) => async (page) => {
  const at = await page.evaluate((sel) => [...document.querySelectorAll(sel)].findIndex((el) => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight && getComputedStyle(el).visibility !== 'hidden';
  }), selector);
  if (at < 0) return 'skip';
  await page.locator(selector).nth(at).click();
  await page.waitForTimeout(600);
};
/** Follow the first link of a kind on a page: the detail of whatever the collection shows first. */
const firstLink = (from, selector) => async (page, sp) => {
  await go(page, from + sp);
  const href = await page.locator(selector).first().getAttribute('href').catch(() => null);
  return href ? href.replace(/^.*#/, '#') : null;
};
// screen, title, kinds (pokemon | tcg | own | coins), route or a function finding it, step after load.
const EXTRAS = [
  { screen: 'karta', title: 'Detail karty', kinds: ['pokemon', 'tcg'], find: firstLink('#collection', 'main a[href*="#card?id="]') },
  { screen: 'edice-detail', title: 'Detail edice', kinds: ['pokemon', 'tcg'], find: firstLink('#sets', 'main a[href*="#cards?set="]') },
  { screen: 'sbirka-filtry', title: 'Sbírka: filtry', kinds: ['pokemon', 'tcg'], route: '#collection', step: click('[data-action=catalog-filters]') },
  { screen: 'hledani', title: 'Hledání (paleta)', kinds: ['pokemon', 'tcg'], route: '#dashboard', step: async (page, sp, kind) => {
    const t = page.locator('.search-trigger').filter({ visible: true }).first();
    if (!(await t.count())) return 'skip';
    await t.click();
    await page.locator('#search input[name=q]').fill(kind === 'pokemon' ? 'Pikachu' : 'Dragon');
    await page.waitForTimeout(1000);
  } },
  { screen: 'polozka', title: 'Detail položky', kinds: ['own', 'coins'], find: firstLink('#c-items', 'main a[href*="#c-item?id="]') },
  { screen: 'nova-polozka', title: 'Nová položka', kinds: ['own', 'coins'], route: '#c-edit' },
  { screen: 'prepinac', title: 'Přepínač sbírek', kinds: ['pokemon', 'tcg', 'own', 'coins'], route: '#dashboard', step: click('[data-space-open]') },
  { screen: 'menu', title: 'Menu (telefon)', kinds: ['pokemon', 'tcg', 'own', 'coins'], route: '#dashboard', step: click('.tabbar [data-action=menu]'), devices: ['mobile', 'tablet'] },
];

async function go(page, hash) {
  await page.goto('about:blank');
  await page.goto(base + '/' + hash, { waitUntil: 'domcontentloaded' });
  await page.locator('main[aria-busy=false]').waitFor();
  await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});
  await page.waitForTimeout(500);
}

/** Layout facts a screenshot does not show reliably (same checks as wiki-screens.mjs). */
const measure = () => {
  const vw = innerWidth;
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && r.bottom > 0 && r.top < innerHeight * 3;
  };
  const name = (el) =>
    el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '') +
    ' "' + (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 30) + '"';
  const scrollsX = (el) => {
    for (let p = el.parentElement; p; p = p.parentElement) {
      const o = getComputedStyle(p).overflowX;
      if ((o === 'auto' || o === 'scroll' || o === 'hidden') && p !== document.documentElement && p !== document.body) return true;
    }
    return false;
  };
  const wide = [];
  const small = [];
  for (const el of document.querySelectorAll('main *, .topbar *, .tabbar *, dialog[open] *')) {
    if (!visible(el)) continue;
    const r = el.getBoundingClientRect();
    if ((r.right > vw + 1 || r.left < -1) && !scrollsX(el) && wide.length < 8) wide.push(name(el) + ' ' + Math.round(r.left) + '–' + Math.round(r.right));
    if (el.matches('a[href], button, [role=button], input:not([type=hidden]), select, summary') && (r.height < 32 || r.width < 32) && small.length < 12)
      small.push(name(el) + ' ' + Math.round(r.width) + '×' + Math.round(r.height));
  }
  return {
    pageOverflowX: document.documentElement.scrollWidth > vw,
    scrollHeight: document.documentElement.scrollHeight,
    h1: document.querySelector('main h1')?.textContent.trim() || null,
    wide,
    small,
  };
};

const slug = (route) =>
  route.replace(/^#/, '').replace(/\?.*$/, '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) || 'dashboard';
const spOf = (key) => (key === 'pokemon' ? '' : 'sp=' + key);
const withSp = (route, sp) => (sp ? route + (route.includes('?') ? '&' : '?') + sp : route);

async function session(browser) {
  let token = arg('token', '');
  const login = arg('login', '');
  if (!token && login) {
    const [handle, ...rest] = login.split(':');
    const ctx = await browser.newContext();
    const r1 = await ctx.request.post(base + '/api/start', { data: {}, headers: { Origin: base } });
    if (!r1.ok()) throw new Error('start ' + r1.status());
    const r = await ctx.request.post(base + '/api/login', { data: { handle, password: rest.join(':') }, headers: { Origin: base } });
    if (!r.ok()) throw new Error('login ' + r.status() + ' ' + (await r.text()));
    token = (await ctx.cookies()).find((c) => c.name === 'poke_session')?.value;
    await ctx.close();
  }
  return token;
}

/** Collections to capture: the built-in ones plus the first coin and the first own collection. */
async function collections(page) {
  const r = await page.evaluate(async () => {
    const res = await fetch('/api/v2/collections');
    return res.ok ? res.json() : { spaces: [] };
  });
  const all = [
    { key: 'pokemon', kind: 'pokemon', name: 'Pokémon', sp: '' },
    { key: 'mtg', kind: 'tcg', name: 'Magic', sp: 'sp=mtg' },
    { key: 'ygo', kind: 'tcg', name: 'Yu-Gi-Oh!', sp: 'sp=ygo' },
    { key: 'op', kind: 'tcg', name: 'One Piece', sp: 'sp=op' },
  ];
  const coins = r.spaces.find((s) => s.kind === 'coins');
  const own = r.spaces.find((s) => s.kind === 'custom');
  if (coins) all.push({ key: 'coins', kind: 'coins', name: 'Mince', sp: 'sp=' + coins.id });
  if (own) all.push({ key: 'custom', kind: 'own', name: 'Vlastní: ' + own.name, sp: 'sp=' + own.id });
  return all.filter((c) => wantCollections.includes(c.key));
}

/** Screens of one collection, read from the desktop sidebar, in its order. */
async function discover(page, col) {
  await go(page, withSp('#dashboard', col.sp));
  const links = await page.evaluate(() =>
    [...document.querySelectorAll('.nav-item[href], .nav-sub-item[href]')].map((a) => [a.getAttribute('href'), a.textContent.trim().replace(/\s+/g, ' ')]),
  );
  const seen = new Map();
  for (const [href, label] of links) {
    const route = href.replace(/[?&]sp=[^&]*/, '').replace(/\?$/, '');
    const screen = slug(route);
    if (COMMON_ROUTES.includes(screen) || seen.has(screen)) continue;
    seen.set(screen, { screen, title: label || screen, route });
  }
  const screens = [...seen.values()];
  for (const x of EXTRAS) if (x.kinds.includes(col.kind)) screens.push({ ...x, extra: true });
  return screens;
}

const shots = [];
async function capture(page, device, theme, col, s, order) {
  const conf = DEVICES[device];
  const name = String(order).padStart(3, '0') + '-' + col.key + '-' + s.screen + (theme === 'dark' ? '-dark' : '') + '.jpg';
  const shot = {
    collection: col.key, collectionName: col.name, screen: s.screen, title: s.title, route: s.route, sp: col.sp, device, theme,
    file: device + '/' + name, order, capturedAt: new Date().toISOString(),
  };
  const errors = [];
  const onError = (err) => errors.push('pageerror: ' + err.message);
  const onConsole = (m) => m.type() === 'error' && !m.text().startsWith('Failed to load resource') && errors.push('console: ' + m.text().slice(0, 200));
  const onResponse = (r) => r.status() >= 400 && errors.push(r.status() + ' ' + r.url().replace(base, '').slice(0, 120));
  page.on('pageerror', onError);
  page.on('console', onConsole);
  page.on('response', onResponse);
  try {
    const started = Date.now();
    if (s.signedOut) {
      await page.goto('about:blank');
      await page.goto(base + s.route, { waitUntil: 'domcontentloaded' });
      await page.locator(s.wait || 'body').first().waitFor();
      await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});
      await page.waitForTimeout(500);
    } else await go(page, withSp(s.route, col.sp));
    const readyMs = Date.now() - started;
    if (s.step && (await s.step(page, col.sp, col.kind, device)) === 'skip') return null;
    const facts = await page.evaluate(measure);
    const vh = conf.viewport.height;
    const height = s.step ? vh : Math.min(facts.scrollHeight, Math.round(vh * maxHeight));
    mkdirSync(join(out, device), { recursive: true });
    // A taller window instead of fullPage: the sidebar, tab bar and sheets are drawn where they really sit.
    if (height > vh) {
      await page.setViewportSize({ width: conf.viewport.width, height });
      await page.waitForTimeout(400);
    }
    await page.screenshot({ path: join(out, shot.file), type: 'jpeg', quality: 82 });
    if (height > vh) await page.setViewportSize(conf.viewport);
    Object.assign(shot, { width: conf.viewport.width, height, facts: { ...facts, readyMs, errors: [...new Set(errors)] } });
  } catch (err) {
    shot.failed = err.message.split('\n')[0];
    shot.facts = { errors: [...new Set(errors)] };
    await page.screenshot({ path: join(out, shot.file), type: 'jpeg', quality: 70 }).then(() => (shot.failedPicture = true), () => {});
  } finally {
    page.off('pageerror', onError);
    page.off('console', onConsole);
    page.off('response', onResponse);
  }
  shots.push(shot);
  console.log(device, theme, col.key, s.screen, shot.failed ? 'FAILED ' + shot.failed : 'ok');
  return shot;
}

const browser = await chromium.launch({
  headless: true,
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  ...(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : {}),
  ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}),
});
const token = await session(browser);
if (!token) console.warn('Bez --token/--login: jen obrazovky bez přihlášení.');
const lang = arg('lang', '');
const restoreLang = token && lang ? await useAccountLang(base, token, lang) : async () => {};
const contextFor = async (device, theme, signedIn = true) => {
  const ctx = await browser.newContext({ ...DEVICES[device], colorScheme: theme, locale: lang ? localeOf(lang) : 'cs-CZ' });
  if (token && signedIn) await ctx.addCookies([{ name: 'poke_session', value: token, url: base }]);
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  return { ctx, page };
};

// The plan comes from desktop: the same screens (keys) on every device.
const plan = [];
{
  const { ctx, page } = await contextFor('desktop', 'light');
  await go(page, '#dashboard');
  const cols = token ? await collections(page) : [];
  for (const col of cols) {
    const screens = await discover(page, col);
    for (const s of screens) {
      if (s.find) {
        const route = await s.find(page, col.sp ? '?' + col.sp : '');
        if (!route) continue;
        s.route = route.replace(/[?&]sp=[^&]*/, '').replace(/\?$/, '');
      }
      plan.push({ col, s });
    }
  }
  if (wantCollections.includes('common')) {
    const common = { key: 'common', kind: 'common', name: 'Společné', sp: '' };
    if (token)
      for (const [screen, title] of [['profile', 'Profil a nastavení'], ['admin', 'Správa'], ['v2-requests', 'Návrhy tisku'], ['v2-moderation', 'Moderace'], ['c-new', 'Nová sbírka']])
        plan.push({ col: common, s: { screen, title, route: '#' + screen } });
    plan.push({ col: common, s: { screen: 'prihlaseni', title: 'Přihlášení', route: '/#login', signedOut: true, wait: 'form[data-form=login]' } });
    plan.push({ col: common, s: { screen: 'registrace', title: 'Registrace', route: '/#register', signedOut: true, wait: 'form[data-form=register]' } });
  }
  await ctx.close();
}
const todo = plan.filter(({ s }) => !match || s.screen.includes(match));
console.log('Plán:', todo.length, 'obrazovek ×', wantDevices.join('/'), '→', out);

for (const device of wantDevices) {
  for (const theme of ['light', 'dark']) {
    if (theme === 'dark' && darkMode === 'none') continue;
    let signed = null,
      anon = null;
    let order = 0;
    for (const { col, s } of todo) {
      order++;
      if (s.devices && !s.devices.includes(device)) continue;
      if (theme === 'dark' && darkMode !== 'all' && !DARK_KEY.includes(s.screen)) continue;
      const pair = s.signedOut ? (anon ||= await contextFor(device, theme, false)) : (signed ||= await contextFor(device, theme));
      await capture(pair.page, device, theme, col, s, order);
    }
    await signed?.ctx.close();
    await anon?.ctx.close();
  }
}
await browser.close();
await restoreLang();

let commit = '';
try {
  commit = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim();
} catch {}
const manifest = { id: runId, source: 'web', label: arg('label', ''), commit, base, created: new Date().toISOString(), shots };
writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 1));
const bad = shots.filter((s) => s.failed || s.facts?.pageOverflowX || s.facts?.errors?.length);
console.log('\nSnímků:', shots.length, '· s nálezy:', bad.length, '·', join(out, 'manifest.json'));
if (process.argv.includes('--strict') && (bad.length || !shots.length)) process.exitCode = 1;
if (upload) {
  const r = await uploadRun(out, { to: upload, token: arg('upload-token', process.env.RARITYFOLIO_SCREENREVIEW_TOKEN || '') });
  console.log('Nahráno:', r.count, 'snímků →', upload.replace(/\/+$/, '') + '/screenreview');
}
