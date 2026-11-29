// Scanner benchmark on real photos through the running app (OCR in the browser + server + AI).
// node scan-eval.cjs <baseUrl> <manifest.json> <out.json>
// manifest: [{ file, truth: "<card id>", label }]
const { chromium } = require(process.env.PLAYWRIGHT_MODULE);
const fs = require('fs');
const [base, manifestPath, outPath] = process.argv.slice(2);
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await page.goto(base + '/');
  await page.evaluate(() => localStorage.setItem('poke-guest', '1'));
  await page.goto(base + '/#dashboard');
  await page.waitForTimeout(1200);
  const handle = 'eval' + Math.random().toString(36).slice(2, 8);
  const pass = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  await page.evaluate(async ([h, p]) => fetch('/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ handle: h, password: p }) }), [handle, pass]);
  await page.reload();
  const results = [];
  let count = 0;
  const register = async () => {
    const h = 'eval' + Math.random().toString(36).slice(2, 8), p2 = Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
    await page.evaluate(async () => fetch('/api/logout', { method: 'POST' }).catch(() => {}));
    await page.goto(base + '/#dashboard'); await page.waitForTimeout(800);
    await page.evaluate(async ([a, b]) => fetch('/api/register', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ handle: a, password: b }) }), [h, p2]);
    await page.reload(); await page.waitForTimeout(800);
  };
  for (const item of manifest) {
    if (++count % 10 === 0) await register();
    // Leave the scanner first so it renders fresh (same hash would keep the old results).
    await page.goto(base + '/#dashboard');
    await page.waitForTimeout(400);
    await page.goto(base + '/#scanner');
    await page.locator('#scan-file').waitFor({ state: 'attached' });
    await page.waitForFunction(() => !document.querySelector('#scan-results .row, #scan-results .empty'));
    const t0 = Date.now();
    await page.locator('#scan-file').setInputFiles(item.file);
    let outcome = 'timeout';
    try {
      await page.waitForFunction(() => { const st = document.querySelector('#scan-status'); const busy = st?.classList.contains('is-busy') || !!st?.querySelector('.spinner'); return !busy && (location.hash.includes('pick=') || document.querySelector('#scan-results .row, #scan-results .empty') || /could not|nepodařilo|rub |back|nevidím/.test(st?.textContent || '')); }, {}, { timeout: 120000, polling: 500 });
      outcome = 'done';
    } catch {}
    await page.waitForTimeout(500);
    const state = await page.evaluate(() => ({
      hash: decodeURIComponent(location.hash),
      status: document.querySelector('#scan-status')?.textContent?.trim() || '',
      candidates: [...document.querySelectorAll('#scan-results a.row')].map((a) => new URLSearchParams(a.getAttribute('href').split('?')[1] || '').get('pick')).filter(Boolean),
    }));
    const pick = state.hash.includes('pick=') ? new URLSearchParams(state.hash.split('?')[1]).get('pick') : null;
    const r = { label: item.label, truth: item.truth, ms: Date.now() - t0, outcome, pick, candidates: state.candidates.slice(0, 6), status: state.status.slice(0, 80) };
    r.verdict = pick ? (pick === item.truth ? 'auto-correct' : 'AUTO-WRONG') : state.candidates.includes(item.truth) ? 'in-candidates' : state.candidates.length ? 'candidates-miss' : 'nothing';
    console.log(r.verdict.padEnd(16), (r.ms / 1000).toFixed(1) + 's', item.label, pick ? '→ ' + pick : '', state.candidates.length ? '[' + state.candidates.slice(0, 3).join(',') + ']' : '', r.status.slice(0, 50));
    results.push(r);
  }
  fs.writeFileSync(outPath, JSON.stringify(results, null, 1));
  const n = (v) => results.filter((r) => r.verdict === v).length;
  console.log(JSON.stringify({ total: results.length, autoCorrect: n('auto-correct'), autoWrong: n('AUTO-WRONG'), inCandidates: n('in-candidates'), candidatesMiss: n('candidates-miss'), nothing: n('nothing') }));
  await browser.close();
})();
