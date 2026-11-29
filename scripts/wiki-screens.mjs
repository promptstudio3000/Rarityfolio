// Screenshots of every screen on phone and desktop, plus a layout report, for wiki/screenshots.
// Usage: node scripts/wiki-screens.mjs --base=http://localhost:4340 --token=<poke_session> --out=wiki/screenshots/<label>
//   [--only=mobile|desktop] [--match=substring]
// The server must run against a database where the session token belongs to a member with a collection.
// Needs Playwright: PLAYWRIGHT_MODULE (path to playwright), optionally CHROME_BIN and PLAYWRIGHT_CHANNEL.
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const arg = (name, fallback) => process.argv.find((a) => a.startsWith('--' + name + '='))?.split('=').slice(1).join('=') ?? fallback;
const base = arg('base', 'http://localhost:4340');
const token = arg('token', '');
const out = arg('out', 'wiki/screenshots/run');
const only = arg('only', '');
const match = arg('match', '');
const card = arg('card', 'sv3pt5-6');
const set = arg('set', 'sv3pt5');
const handle = arg('handle', '');

// [slug, hash route, optional step run after the view is ready]
const click = (selector) => async (page) => {
  await page.locator(selector).first().click();
  await page.waitForTimeout(450);
};
const SCREENS = [
  ['prehled', '#dashboard'],
  ['portfolio', '#portfolio'],
  ['sbirka', '#collection'],
  ['sbirka-filtry', '#collection', click('[data-action=catalog-filters]')],
  ['sbirka-vyber-edice', '#collection', click('[data-action=set-picker]')],
  ['moje-kusy', '#v2-copies'],
  ['chybejici', '#missing'],
  ['wishlist', '#wishlist'],
  ['cile', '#v2-goals'],
  ['hodnota', '#v2-value'],
  ['sealed', '#v2-sealed'],
  ['historie-zmen', '#changes'],
  ['edice', '#sets'],
  ['edice-detail', '#cards?set=' + set],
  ['karty', '#cards'],
  ['karta', '#card?id=' + card],
  ['japonske', '#v2-jp'],
  ['pokedex', '#v2-dex'],
  ['druh', '#v2-species?dex=25'],
  ['ilustratori', '#v2-artists'],
  ['hledani-jazyky', '#v2-search'],
  ['historie', '#history'],
  ['kalendar', '#v2-calendar'],
  ['skener', '#scanner'],
  ['skener-vysledek', '#scanner?pick=' + card],
  ['produkty', '#products'],
  ['baliky', '#v2-packs'],
  ['radar', '#radar'],
  ['vymeny', '#trade'],
  ['vymena-nova', '#v2-trade-new'],
  ['padelky', '#v2-fakes'],
  ['verejny-profil-nastaveni', '#collector'],
  ['grading', '#grades'],
  ['centrovani', '#centering'],
  ['binder-plan', '#v2-binder'],
  ['import', '#v2-import'],
  ['profil', '#profile'],
  ['sprava', '#admin'],
  ['navrhy-tisku', '#v2-requests'],
  ['hledani-paleta', '#dashboard', async (page) => {
    await page.locator('.search-trigger').click();
    await page.locator('#search input[name=q]').fill('Pikachu');
    await page.waitForTimeout(900);
  }],
  ['menu', '#dashboard', async (page, label) => {
    if (label === 'mobile') await page.locator('.tabbar [data-action=menu]').click();
    await page.waitForTimeout(450);
  }],
];
const DARK = ['prehled', 'sbirka', 'karta', 'skener-vysledek', 'edice'];
const VIEWPORTS = [
  ['mobile', { width: 390, height: 844 }, 2],
  ['desktop', { width: 1440, height: 900 }, 1],
].filter(([label]) => !only || only === label);

const report = [];
const browser = await chromium.launch({
  headless: true,
  args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  ...(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : {}),
  ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}),
});

/** Layout facts a screenshot does not show reliably: overflow, small touch targets, clipped text. */
const measure = () => {
  const vw = innerWidth;
  const visible = (el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && r.bottom > 0 && r.top < innerHeight * 3;
  };
  const name = (el) =>
    (el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '') +
      ' "' + (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 30) + '"');
  const scrollsX = (el) => {
    for (let p = el.parentElement; p; p = p.parentElement) {
      const o = getComputedStyle(p).overflowX;
      if ((o === 'auto' || o === 'scroll' || o === 'hidden') && p !== document.documentElement && p !== document.body) return true;
    }
    return false;
  };
  const wide = [];
  const small = [];
  const clipped = [];
  for (const el of document.querySelectorAll('main *, .topbar *, .tabbar *, dialog[open] *')) {
    if (!visible(el)) continue;
    const r = el.getBoundingClientRect();
    if ((r.right > vw + 1 || r.left < -1) && !scrollsX(el) && wide.length < 8) wide.push(name(el) + ' ' + Math.round(r.left) + '–' + Math.round(r.right));
    if (el.matches('a[href], button, [role=button], input:not([type=hidden]), select, summary') && (r.height < 32 || r.width < 32) && small.length < 12)
      small.push(name(el) + ' ' + Math.round(r.width) + '×' + Math.round(r.height));
    if (el.children.length === 0 && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).textOverflow !== 'ellipsis' && getComputedStyle(el).overflowX === 'hidden' && clipped.length < 8)
      clipped.push(name(el));
  }
  const h1 = document.querySelector('main h1');
  const page = document.querySelector('main .page');
  return {
    pageOverflowX: document.documentElement.scrollWidth > vw,
    scrollHeight: document.documentElement.scrollHeight,
    h1: h1?.textContent.trim() || null,
    h1Left: h1 ? Math.round(h1.getBoundingClientRect().left) : null,
    pagePadding: page ? getComputedStyle(page).padding : null,
    words: (document.querySelector('main')?.innerText || '').split(/\s+/).filter(Boolean).length,
    wide,
    small,
    clipped,
  };
};

for (const [label, viewport, scale] of VIEWPORTS) {
  const dir = join(out, label);
  mkdirSync(dir, { recursive: true });
  for (const scheme of ['light', 'dark']) {
    const ctx = await browser.newContext({ viewport, deviceScaleFactor: scale, hasTouch: label === 'mobile', isMobile: label === 'mobile', colorScheme: scheme, locale: 'cs-CZ' });
    if (token) await ctx.addCookies([{ name: 'poke_session', value: token, url: base }]);
    const page = await ctx.newPage();
    page.setDefaultTimeout(15000);
    const errors = [];
    page.on('pageerror', (err) => errors.push('pageerror: ' + err.message));
    page.on('console', (m) => m.type() === 'error' && errors.push('console: ' + m.text().slice(0, 200)));
    page.on('response', (r) => r.status() >= 400 && errors.push(r.status() + ' ' + r.url().replace(base, '').slice(0, 120)));
    await page.goto(base + '/#dashboard', { waitUntil: 'domcontentloaded' });
    await page.locator('main[aria-busy=false]').waitFor();
    let index = 0;
    for (const [slug, hash, step] of SCREENS) {
      index++;
      if (scheme === 'dark' && !DARK.includes(slug)) continue;
      if (match && !slug.includes(match)) continue;
      const file = String(index).padStart(2, '0') + '-' + slug + (scheme === 'dark' ? '-tmavy' : '');
      errors.length = 0;
      const started = Date.now();
      let failed = null;
      try {
        // A fresh document per screen: no state (open sheets, scroll, camera) leaks from the previous one.
        await page.goto('about:blank');
        await page.goto(base + '/' + hash, { waitUntil: 'domcontentloaded' });
        await page.locator('main[aria-busy=false]').waitFor();
        const ready = Date.now() - started;
        await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});
        await page.waitForTimeout(500);
        if (step) await step(page, label);
        const facts = await page.evaluate(measure);
        await page.screenshot({ path: join(dir, file + '.jpg'), type: 'jpeg', quality: 88 });
        // A second frame one screen lower shows what sits below the fold.
        if (!step && facts.scrollHeight > viewport.height * 1.35) {
          await page.evaluate((y) => window.scrollTo(0, y), Math.round(viewport.height * 0.85));
          await page.waitForTimeout(350);
          await page.screenshot({ path: join(dir, file + '-b.jpg'), type: 'jpeg', quality: 88 });
        }
        report.push({ viewport: label, scheme, slug, hash, file, readyMs: ready, ...facts, errors: [...new Set(errors)] });
      } catch (err) {
        failed = err.message.split('\n')[0];
        await page.screenshot({ path: join(dir, file + '-CHYBA.jpg'), type: 'jpeg', quality: 80 }).catch(() => {});
        report.push({ viewport: label, scheme, slug, hash, file, failed, errors: [...new Set(errors)] });
      }
      console.log(label, scheme, file, failed ? 'FAILED ' + failed : 'ok');
    }
    await ctx.close();
  }
  // Signed-out screens and the public profile.
  const ctx = await browser.newContext({ viewport, deviceScaleFactor: scale, hasTouch: label === 'mobile', isMobile: label === 'mobile', locale: 'cs-CZ' });
  const page = await ctx.newPage();
  page.setDefaultTimeout(15000);
  for (const [slug, path, wait] of [
    ['90-prihlaseni', '/#login', 'form[data-form=login]'],
    ['91-registrace', '/#register', 'form[data-form=register]'],
    ...(handle ? [['92-verejny-profil', '/u/' + handle, 'body']] : []),
  ]) {
    if (match && !slug.includes(match)) continue;
    try {
      await page.goto('about:blank');
      await page.goto(base + path, { waitUntil: 'domcontentloaded' });
      await page.locator(wait).first().waitFor();
      await page.waitForLoadState('networkidle', { timeout: 6000 }).catch(() => {});
      await page.waitForTimeout(500);
      const facts = await page.evaluate(measure);
      await page.screenshot({ path: join(dir, slug + '.jpg'), type: 'jpeg', quality: 88 });
      report.push({ viewport: label, scheme: 'light', slug, hash: path, file: slug, ...facts, errors: [] });
      console.log(label, slug, 'ok');
    } catch (err) {
      report.push({ viewport: label, slug, hash: path, failed: err.message.split('\n')[0] });
      console.log(label, slug, 'FAILED');
    }
  }
  await ctx.close();
}
await browser.close();
writeFileSync(join(out, 'report.json'), JSON.stringify(report, null, 1));
const bad = report.filter((r) => r.failed || r.pageOverflowX || r.errors?.length || r.wide?.length);
console.log('\nscreens:', report.length, '· with findings:', bad.length);
for (const r of bad)
  console.log('-', r.viewport, r.slug, r.failed ? 'FAILED: ' + r.failed : '', r.pageOverflowX ? 'OVERFLOW-X' : '', (r.wide || []).join(' | '), (r.errors || []).join(' | '));
