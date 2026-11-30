// Browser acceptance run for the collector UI on desktop, phone and tablet.
// Needs Playwright (PLAYWRIGHT_MODULE may point at playwright or playwright-core) with Chromium.
import { env } from '../server/env.mjs';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtempSync, mkdirSync, rmSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { once } from 'node:events';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const folder = mkdtempSync(join(tmpdir(), 'poke-browser-'));
const evidence = env('SCREENSHOTS');
if (evidence) mkdirSync(evidence, { recursive: true });
const server = spawn(process.execPath, ['server/main.mjs'], {
  env: { ...process.env, RARITYFOLIO_DB: join(folder, 'test.sqlite'), PORT: '0' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
const ready = (page) => page.locator('main[aria-busy=false]').waitFor();
let browser;
try {
  let err = '';
  server.stderr.on('data', (chunk) => {
    err += chunk;
  });
  const addr = await Promise.race([
    once(server.stdout, 'data').then(([chunk]) => chunk.toString().match(/http:\/\/\S+/)[0]),
    once(server, 'exit').then(() => {
      throw Error(err);
    }),
  ]);
  browser = await chromium.launch({
    headless: true,
    args: [
      '--use-fake-device-for-media-stream',
      ...(env('CAMERA_FIXTURE')
        ? ['--use-file-for-fake-video-capture=' + env('CAMERA_FIXTURE')]
        : []),
    ],
    ...(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : {}),
    // The headless shell of newer Playwright builds has no media capture; PLAYWRIGHT_CHANNEL=chromium uses full Chromium.
    ...(process.env.PLAYWRIGHT_CHANNEL ? { channel: process.env.PLAYWRIGHT_CHANNEL } : {}),
  });
  for (const [label, viewport] of [
    ['desktop', { width: 1440, height: 1024 }],
    ['mobile', { width: 390, height: 844 }],
    ['tablet', { width: 820, height: 1180 }],
  ]) {
    const ctx = await browser.newContext({ viewport, deviceScaleFactor: 1, hasTouch: label !== 'desktop' });
    const page = await ctx.newPage();
    page.setDefaultTimeout(22000);
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));

    // First run opens the account screen with a sign-in / registration switch.
    await page.goto(addr, { waitUntil: 'domcontentloaded' });
    await page.locator('form[data-form=login]').waitFor();
    await page.locator('.auth-switch a[href="#register"]').click();
    await page.locator('form[data-form=register]').waitFor();
    if (evidence) await page.screenshot({ path: join(evidence, label + '-register.png') });
    await page.locator('[data-action=guest]').click();
    await page.getByRole('heading', { name: 'Moje sbírka' }).waitFor();
    // Carousel art is lazy-loaded; on a phone it sits below the fold, so scroll to it first.
    await page.locator('.carousel').first().scrollIntoViewIfNeeded();
    await page.waitForFunction(() =>
      [...document.querySelectorAll('.carousel img')].some((i) => i.complete && i.naturalWidth > 0),
    );
    await page.evaluate(() => window.scrollTo(0, 0));
    assert.equal(await noOverflow(page), true, label + ' horizontal overflow');
    if (evidence) await page.screenshot({ path: join(evidence, label + '-overview.png') });

    // Search palette → exact card → printing → copy count.
    await page.locator('.search-trigger').click();
    await page.locator('#search input[name=q]').fill('Sordward');
    await page.locator('#palette-results a.row').filter({ hasText: 'BST · 135' }).click();
    await page.getByRole('heading', { name: 'Sordward & Shielbert' }).waitFor();
    await page.getByRole('button', { name: 'Přidat kus: Reverse' }).click();
    await page.waitForFunction(() => document.querySelector('#toast.show')?.textContent.includes('Reverse'));
    await page.locator('.print-row.is-owned').filter({ hasText: 'Reverse' }).waitFor();
    await page.getByRole('tab', { name: 'Poznámka' }).click();
    await page.locator('textarea[name=note]').fill('Soukromá poznámka');
    await page.getByRole('button', { name: 'Uložit poznámku' }).click();
    await page.waitForFunction(() => document.querySelector('#toast.show')?.textContent.includes('Poznámka uložena'));
    if (evidence) await page.screenshot({ path: join(evidence, label + '-card.png') });

    // Missing variants keep the other documented printing only.
    await page.goto(addr + '/#missing?mode=missingPrints&set=swsh5&q=Sordward');
    await page.locator('.tile-missing').first().waitFor();
    assert.match(await page.locator('.tile-missing').first().innerText(), /Normal/);
    assert.doesNotMatch(await page.locator('.tile-missing').first().innerText(), /Reverse/);
    await page.goto(addr + '/#collection');
    await page.locator('.tile').filter({ hasText: 'Sordward' }).waitFor();

    // Registration keeps the guest collection.
    await page.goto(addr + '/#register');
    const form = page.locator('form[data-form=register]');
    await form.locator('[name=handle]').fill('Collector-' + label);
    await form.locator('[name=password]').fill('test-password-123');
    await form.getByRole('button', { name: 'Vytvořit účet' }).click();
    // A new member lands in the migration wizard (import from another app).
    await page.getByRole('heading', { name: 'Máš sbírku jinde?' }).waitFor();
    await page.goto(addr + '/#collection');
    await page.locator('.tile').filter({ hasText: 'Sordward' }).waitFor();

    // Collection: low header, one control row, cards grouped by set; catalogue views sit in the filters.
    assert.equal(await page.locator('main .segmented').count(), 0, label + ' collection header has no catalogue tabs');
    await page.locator('.grid-group').filter({ hasText: 'Battle Styles' }).waitFor();
    const controls = await page
      .locator('.filter-bar .filter-chips > *:visible')
      .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
    assert.equal(new Set(controls).size, 1, label + ' collection filter chips fit one row');
    await page.locator('[data-action=set-picker]').click();
    const own = page.locator('#dialog [data-set-picker]');
    await own.locator('a.set-pick').filter({ hasText: 'Battle Styles' }).waitFor();
    assert.equal(await own.locator('.set-pick-rest').evaluate((d) => d.open), false, label + ' sets without cards stay collapsed');
    if (evidence) await page.screenshot({ path: join(evidence, label + '-collection-sets.png') });
    await own.locator('a.set-pick').filter({ hasText: 'Battle Styles' }).click();
    await page.waitForURL((u) => u.hash === '#collection?set=swsh5');
    await page.locator('.filter-chip.is-on').filter({ hasText: 'Battle Styles' }).waitFor();
    if (evidence) await page.screenshot({ path: join(evidence, label + '-collection.png') });

    // Collection value from the dashboard hero, with its chart.
    await page.goto(addr + '/#dashboard');
    await page.locator('.hero-value').click();
    await page.getByRole('heading', { name: 'Hodnota sbírky' }).waitFor();
    await page.locator('.chart-block .chart').waitFor();
    assert.equal(await noOverflow(page), true, label + ' portfolio overflow');
    if (evidence) await page.screenshot({ path: join(evidence, label + '-portfolio.png') });

    // Wishlist approval.
    await page.goto(addr + '/#wishlist');
    await page.locator('[data-form=wish-approve] input[name=ids]').first().check();
    await page.getByRole('button', { name: 'Hlídat vybrané' }).click();
    await page.locator('.segmented a').filter({ hasText: 'Hlídám' }).click();
    await page.locator('[data-action=wish-remove]').first().waitFor();

    // Expansions with logos and progress.
    await page.goto(addr + '/#sets');
    await page.waitForFunction(() => document.querySelectorAll('.set-tile').length >= 60);
    const sets = await page.locator('.set-tile').count();
    // Only sets documented without any published logo (data/set-logos.json) show their code.
    const logoless = existsSync('data/set-logos.json')
      ? JSON.parse(readFileSync('data/set-logos.json', 'utf8')).missing.length
      : 0;
    assert.equal(await page.locator('.set-tile .set-logo img').count(), sets - logoless);
    assert.equal(await page.locator('.set-tile .set-logo .set-code').count(), logoless);
    await page.locator('#set-filter').fill('Battle');
    await page.waitForFunction(() => [...document.querySelectorAll('.set-tile')].filter((t) => !t.hidden).length < 5);
    if (evidence) await page.screenshot({ path: join(evidence, label + '-sets.png') });

    // Card fronts: thumbnail in the grid, full image on the detail page.
    await page.goto(addr + '/#cards?set=me06');
    await page.locator('.set-hero').waitFor();
    const firstTile = page.locator('.tile').first();
    const thumbnail = await firstTile.locator('.tile-art img').evaluate(async (img) => {
      await img.decode();
      return img.getAttribute('src');
    });
    assert.match(thumbnail, /\/assets\/card-fronts\/me06\/.+\.thumb\.webp$/);
    await firstTile.locator('.tile-link').click();
    const front = page.locator('.card3d img');
    assert.equal(
      await front.evaluate(async (img) => {
        await img.decode();
        return img.getAttribute('src');
      }),
      thumbnail.replace('.thumb.webp', '.webp'),
    );
    assert(await front.evaluate((img) => img.naturalWidth >= 320));
    await page.getByRole('tab', { name: 'Původ' }).click();
    await page.locator('#origin-results').waitFor();
    assert.equal(await noOverflow(page), true);
    if (evidence) await page.screenshot({ path: join(evidence, label + '-card-origin.png') });

    // Catalogue: newest release first, In collection / Missing switch, set picker with symbols.
    await page.goto(addr + '/#cards');
    await page.locator('.grid-group').first().waitFor();
    const firstSet = new URLSearchParams((await page.locator('.grid-group-head').first().getAttribute('href')).split('?')[1]).get('set');
    const released = await page.evaluate(() => fetch('/api/sets').then((r) => r.json()));
    const newest = released.filter((x) => x.total > 0).reduce((m, x) => ((x.released || '') > m ? x.released : m), '');
    assert.equal(released.find((x) => x.id === firstSet).released, newest, label + ' newest release first');
    await page.locator('main .segmented').getByRole('link', { name: 'V kolekci', exact: true }).click();
    await page.waitForURL((u) => u.hash === '#cards?mode=owned');
    await page.locator('.tile').filter({ hasText: 'Sordward' }).waitFor();
    await page.locator('main .segmented').getByRole('link', { name: 'Chybí v kolekci', exact: true }).click();
    await page.waitForURL((u) => u.hash === '#cards?mode=missing');
    await page.goto(addr + '/#cards');
    await page.getByRole('button', { name: 'Filtry', exact: true }).click();
    const filterForm = page.locator('[data-form=catalog-filters]');
    await filterForm.locator('[name=rarity]').first().waitFor({ state: 'attached' });
    if (evidence) await page.screenshot({ path: join(evidence, label + '-filters.png') });
    await page.locator('#dialog [data-action=close]').click();
    await page.locator('[data-action=set-picker]').click();
    const picker = page.locator('#dialog [data-set-picker]');
    await picker.locator('[data-action=set-pick-series][data-series="Sword & Shield"]').click();
    assert.equal(await picker.locator('a.set-pick[href="#cards?set=sv03"]:visible').count(), 0);
    assert.ok((await picker.locator('a.set-pick:visible .set-sym img').count()) > 10, label + ' set symbols');
    await picker.locator('#set-pick-q').fill('Pokémon GO');
    if (evidence) await page.screenshot({ path: join(evidence, label + '-set-picker.png') });
    await picker.locator('a.set-pick').filter({ hasText: 'Pokémon GO' }).click();
    await page.getByRole('heading', { name: 'Pokémon GO', exact: true }).waitFor();
    await page.locator('[data-action=pick-sort]').click();
    await page.locator('#picker .picker-row').filter({ hasText: 'Číslo ↓' }).click();
    await page.waitForURL('**/*sort=number-desc*');
    await page.locator('.pager a[aria-label="Další"]').click();
    await page.waitForURL('**/*page=2*');
    await page.goto(addr + '/#cards?series=Sword%20%26%20Shield&sort=number-desc&page=2');
    await page.getByRole('link', { name: 'Odebrat filtr Sword & Shield' }).click();
    await page.waitForFunction(() => !location.hash.includes('series=') && !location.hash.includes('page='));
    assert.match(page.url(), /sort=number-desc/);

    // Assign an imported copy to a printing and binder.
    const testDb = new DatabaseSync(join(folder, 'test.sqlite'));
    // The server may still be importing price history in the background; wait for its write lock.
    testDb.exec('PRAGMA busy_timeout = 60000');
    const uid = testDb.prepare('SELECT id FROM users WHERE handle=?').get('Collector-' + label).id;
    testDb.prepare("INSERT INTO albums(user_id,name) VALUES(?,'Test binder')").run(uid);
    testDb
      .prepare(
        "INSERT INTO external_items VALUES(?,'1234',2,1,'Sordward','Battle Styles','135','Reverse Holo',2,'https://www.tcgcollector.com',NULL,'variant')",
      )
      .run(uid);
    await page.goto(addr + '/#unidentified');
    await page.reload();
    await page.locator('main a.row').first().click();
    // The source list row also reads "Battle Styles": pick the candidate only once the search panel shows.
    await page.locator('[data-form=identify-search]').waitFor();
    await page.locator('main .list a.row').filter({ hasText: 'Battle Styles' }).first().click();
    const assign = page.locator('[data-form=identify-save]');
    await assign.locator('label.choice').filter({ hasText: /^Reverse$/ }).click();
    await assign.locator('[name=album]').selectOption({ label: 'Test binder' });
    await assign.locator('[name=qty]').fill('1');
    await assign.getByRole('button', { name: 'Potvrdit přiřazení' }).click();
    await page.waitForFunction(() => location.hash.startsWith('#unidentified') && !location.hash.includes('target='));
    await ready(page);
    assert.equal(testDb.prepare('SELECT remaining FROM external_item_progress WHERE user_id=?').get(uid).remaining, 1);

    // "Vylosoval jsem" adds a copy with origin pack (V2 copies) and Undo takes exactly it back.
    const reverse = () =>
      testDb.prepare("SELECT coalesce(sum(qty),0) n FROM holdings WHERE user_id=? AND printing_id LIKE 'swsh5-135:Reverse%'").get(uid).n;
    const pulled = () => testDb.prepare("SELECT count(*) n FROM copies WHERE user_id=? AND origin='pack' AND removed IS NULL").get(uid).n;
    await page.goto(addr + '/#cards?set=swsh5&mode=owned');
    const pullTile = page.locator('.tile').filter({ hasText: 'Sordward' });
    await pullTile.hover();
    const held = reverse();
    await pullTile.getByRole('button', { name: 'Vylosoval jsem: Sordward & Shielbert' }).click();
    await page.waitForFunction(() => document.querySelector('#toast.show')?.textContent.includes('Vylosováno'));
    assert.equal(reverse(), held + 1);
    assert.equal(pulled(), 1);
    if (evidence) await page.screenshot({ path: join(evidence, label + '-pulled.png') });
    await page.locator('#toast .toast-action').click();
    for (let i = 0; i < 50 && pulled(); i++) await page.waitForTimeout(100);
    assert.equal(pulled(), 0);
    assert.equal(reverse(), held);

    // Scanner: the camera runs on the first screen (no extra "frame your card" step), the mode
    // switch sits on top, the app header is hidden and camera, "Identify" and search fit one screen.
    await ctx.grantPermissions(['camera'], { origin: addr });
    await page.goto(addr + '/#scanner');
    const stage = page.locator('#scan-stage');
    await stage.locator('video').waitFor({ state: 'attached' });
    await page.waitForFunction(() => document.querySelector('#scan-stage')?.dataset.state === 'live');
    assert.equal(await page.locator('.topbar').isVisible(), false, label + ' scanner hides the app header');
    assert.equal(await page.locator('.scan-modes a').count(), 4);
    const modesFit = await page.locator('.scan-modes').evaluate((el) => el.getBoundingClientRect().right <= innerWidth + 1);
    assert.ok(modesFit, label + ' four scanner modes fit the width');
    assert.equal(await stage.locator('.camera-guide i').count(), 4);
    const heights = await page
      .locator('.scan-shutter, [data-form=scan-text] input[name=text], [data-form=scan-text] .sg-narrow summary')
      .evaluateAll((els) => els.filter((el) => el.getClientRects().length).map((el) => [el.className || el.name, el.getBoundingClientRect().height]));
    const heightOk = heights.every(([name, h]) => (/btn-lg/.test(name) ? h === 52 : h === 44));
    assert.ok(heights.length >= 3 && heightOk, label + ' control heights ' + JSON.stringify(heights));
    const searchBottom = await page.locator('[data-form=scan-text] .sg-searchrow').evaluate((el) => el.getBoundingClientRect().bottom);
    assert.ok(searchBottom <= viewport.height, label + ' camera and search on one screen (' + searchBottom + ')');
    const live = await stage.locator('video').evaluateHandle((v) => v.srcObject);
    assert.equal(await live.evaluate((s) => s.getAudioTracks().length), 0);
    if (evidence) await page.screenshot({ path: join(evidence, label + '-camera.png') });
    if (label === 'desktop' && env('CAMERA_FIXTURE')) {
      await page.locator('[data-action=camera-shutter]').click();
      await page.locator('#scan-results a.row').filter({ hasText: 'Sordward' }).first().waitFor({ timeout: 90000 });
    }
    // Live view: its own screen with the label layer and the summary bar.
    await page.locator('.scan-modes a').filter({ hasText: 'Live view' }).click();
    await page.locator('.scan-cam.is-live #live-bar').waitFor();
    await page.locator('#scan-stage .live-layer').waitFor({ state: 'attached' });
    assert.equal(await page.locator('.scan-cam.is-live .camera-guide').isVisible(), false);
    // Grading: its own tab with one "Začít" that opens the grading wizard straight on the camera.
    await page.locator('.scan-modes a').filter({ hasText: 'Grading' }).click();
    await page.locator('.scan-grade .scan-grade-start').waitFor();
    assert.equal(await page.locator('.scan-grade h2').textContent(), 'Ohodnoť kartu');
    await page.locator('.scan-grade-start').click();
    await page.locator('.gw[data-screen=shoot]').waitFor();
    await page.locator('.gw [data-gw-act=close]').click();
    await page.waitForFunction(() => location.hash === '#scanner?mode=grade');
    // Leaving the scanner stops the camera; after a capture it is only paused (tracks disabled).
    await page.goto(addr + '/#dashboard');
    await page.waitForTimeout(300);
    assert.equal(await live.evaluate((s) => s.getTracks().every((tr) => tr.readyState === 'ended' || !tr.enabled)), true);
    await live.dispose();
    await ctx.clearPermissions();
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Browser.setPermission', {
      permission: { name: 'camera' },
      setting: 'denied',
      origin: addr,
      browserContextId: (await cdp.send('Target.getTargetInfo')).targetInfo.browserContextId,
    });
    await page.goto(addr + '/#scanner');
    await stage.getByText(/Kamera je zablokovaná/).waitFor();
    if (evidence) await page.screenshot({ path: join(evidence, label + '-scanner.png') });
    await cdp.detach();
    await page.locator('[data-form=scan-text] [name=text]').fill('Sordward & Shielbert 135/163');
    await page.locator('[data-form=scan-text] [name=text]').press('Enter');
    await page.locator('#scan-results a.row').first().click();
    const add = page.locator('[data-form=scan-add]');
    await add.locator('label.choice').filter({ hasText: /^Reverse/ }).click();
    await page.locator('#scan-quote').filter({ hasText: /\S/ }).waitFor();
    const before = testDb.prepare("SELECT coalesce(sum(qty),0) n FROM holdings WHERE user_id=? AND printing_id LIKE 'swsh5-135:Reverse%'").get(uid).n;
    await add.getByRole('button', { name: 'Přidat do sbírky' }).click();
    await page.waitForFunction(() => document.querySelector('#toast.show')?.textContent.includes('Vrátit'));
    // The toast slides in under the top bar (never over the tab bar) and leaves on its own.
    const toastBox = await page.locator('#toast').boundingBox();
    assert.ok(toastBox.y < 160 && toastBox.height < 120, label + ' toast at the top ' + JSON.stringify(toastBox));
    await page.waitForFunction(() => !document.querySelector('#toast.show'), null, { timeout: 6000 });
    await page.locator('[data-form=scan-add] .chip.ok').waitFor();
    assert.equal(
      testDb.prepare("SELECT coalesce(sum(qty),0) n FROM holdings WHERE user_id=? AND printing_id LIKE 'swsh5-135:Reverse%'").get(uid).n,
      before + 1,
    );
    if (evidence) await page.screenshot({ path: join(evidence, label + '-scan-result.png') });
    testDb.close();

    // English interface across modules.
    await page.goto(addr + '/#profile');
    await page.locator('[data-action=set-lang][data-value=en]').click();
    await page.getByRole('heading', { name: 'Collector-' + label }).waitFor();
    for (const [route, title] of [
      ['dashboard', 'My collection'],
      ['portfolio', 'Collection value'],
      ['wishlist', 'Wishlist'],
      ['sets', 'Expansions'],
      ['products', 'Sealed products'],
      ['radar', 'Radar'],
      ['scanner', 'Scanner'],
      ['trade', 'Trades'],
      ['grades', 'Grading'],
      ['history', 'History'],
    ]) {
      await page.goto(addr + '/#' + route);
      await page.getByRole('heading', { name: title, exact: true }).first().waitFor();
      // One app: Trades and Grading are the merged screens of the former V1 and V2.
      if (route === 'trade') await page.getByRole('link', { name: 'My listings' }).first().waitFor();
      if (route === 'grades') await page.locator('[data-action=export]').first().waitFor();
      if (route === 'products') {
        await page.locator('.product-grid a').first().click();
        await page.getByRole('heading', { name: 'Contents' }).waitFor();
      }
      if (route === 'scanner') {
        await page.locator('[data-form=scan-text] [name=text]').fill('Sordward & Shielbert 135/163');
        await page.locator('[data-form=scan-text] [name=text]').press('Enter');
        await page.locator('#scan-results a.row').first().waitFor();
        if (env('OCR_IMAGE') && label === 'desktop') {
          await page.locator('#scan-file').setInputFiles(env('OCR_IMAGE'));
          await page.waitForFunction(() => /found|Pick|could not|nalezena|Vyber/.test(document.querySelector('#scan-status')?.textContent || ''), {}, { timeout: 90000 });
          console.log('OCR matches: ' + (await page.locator('#scan-results').innerText()).slice(0, 220));
        }
      }
      assert.equal(await noOverflow(page), true, label + ' ' + route + ' overflow');
    }
    // History: deep link, detail sheet, Lines and Eras, Pokémon search.
    await page.goto(addr + '/#history?focus=m-vstar');
    await page.locator('.tl-item.is-selected[data-id="m-vstar"]').waitFor();
    await page.locator('.tl-item[data-id="m-vstar"] .tl-card').click();
    await page.getByRole('heading', { name: 'Pokémon VSTAR', exact: true }).waitFor();
    await page.locator('#dialog .hd-card').first().waitFor();
    await page.locator('#dialog [data-action=close]').click();
    await page.goto(addr + '/#history?view=lines');
    await page.locator('.thread .thread-card').first().waitFor();
    assert.equal(await noOverflow(page), true, label + ' history lines overflow');
    await page.goto(addr + '/#history?zoom=eras');
    assert.equal(await page.locator('.era-card').count(), 13);
    await page.goto(addr + '/#history?pokemon=Umbreon');
    await page.locator('.history-poke h2').waitFor();
    if (label === 'mobile') {
      await page.setViewportSize({ width: 320, height: 740 });
      for (const route of ['dashboard', 'scanner', 'cards', 'cards?mode=missing', 'cards?set=sv03.5', 'cards?set=swsh5&mode=owned', 'sets', 'sets?owned=1', 'collection', 'collection?set=swsh5', 'missing', 'wishlist', 'trade', 'profile', 'card?id=sv03.5-199', 'history', 'history?view=lines', 'history?zoom=eras', 'history?view=products&mine=1']) {
        await page.goto(addr + '/#' + route);
        await ready(page);
        assert.equal(await noOverflow(page), true, '320px overflow ' + route);
      }
      await page.setViewportSize(viewport);
    }
    await page.goto(addr + '/#cards');
    await page.locator('.pager a[aria-label="Next"]').click();
    await page.waitForFunction(() => document.querySelector('.pager-label')?.textContent.startsWith('2 /'));
    const standalone = await page.evaluate(async () => ({
      registered: !!(await navigator.serviceWorker.ready),
      icons: (await (await fetch('/manifest.webmanifest')).json()).icons.length,
    }));
    assert.ok(standalone.registered && standalone.icons >= 2, 'PWA');
    await ctx.setOffline(true);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('#offline-query').fill('Sordward');
    assert.match(await page.locator('#offline-rows').innerText(), /Sordward.*Shielbert/);
    await ctx.setOffline(false);
    assert.deepEqual(errors, []);
    await ctx.close();
    console.log(label + ' UI passed');
  }
} finally {
  if (browser) await browser.close();
  if (server.exitCode === null && server.signalCode === null) {
    const end = once(server, 'exit');
    server.kill();
    await end;
  }
  rmSync(folder, { recursive: true, force: true });
}
