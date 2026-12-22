// Read-only smoke test of the public beta. No account creation, cookies, or writes.
//   node scripts/check-beta.mjs [expected-release-id]
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

export const betaOrigin = 'https://rarityfolio.promptstudio3000.com';
export async function inspectBeta(expected = '', request = fetch) {
  const issues = [];
  const docs = {};
  // / shows the landing page to a visitor without cookies; the app itself is /index.html.
  const paths = ['/api/v2/health', '/index.html', '/support', '/privacy', '/terms'];
  await Promise.all(paths.map(async (path) => {
    try {
      const r = await request(betaOrigin + path, {redirect:'error', cache:'no-store', signal:AbortSignal.timeout(12000)});
      if (r.status !== 200) throw new Error('HTTP ' + r.status);
      const body = await r.text();
      if (!body.trim()) throw new Error('Prázdná odpověď.');
      docs[path] = body;
    } catch (e) {
      issues.push(path + ' · ' + (e.cause?.code || e.message));
    }
  }));
  if (!Object.keys(docs).length) return {origin:betaOrigin,issues};
  let health = {};
  try { health = JSON.parse(docs[paths[0]]) || {}; } catch { issues.push('Neplatná odpověď služby.'); }
  if (health.app !== 'Rarityfolio' || health.beta !== true || !(health.schema >= 39))
    issues.push('Server nepotvrdil beta režim se schématem 39 nebo novějším.');
  if (expected && health.release !== expected) issues.push('Nesouhlasí identifikátor sestavení.');
  if (docs['/index.html'] && !docs['/index.html'].includes('/app.js')) issues.push('Chybí aplikace.');

  for (const p of ['/support','/terms','/privacy']) {
    const s = docs[p];
    if (!s) continue;
    if (!s.includes('<h1>') || !s.includes('mailto:promptstudio3000@gmail.com')) issues.push(p + ' · chybí nadpis nebo kontakt.');
    if (s && /KONCEPT|\[[^\]\n]+\]/i.test(s)) issues.push(p + ' · dokument je stále koncept.');
  }
  return { origin:betaOrigin, release:health.release, issues };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = await inspectBeta(process.argv[2]);
  console.log(report.origin, report.release || 'bez potvrzené verze');
  for (const issue of report.issues) console.error('✗ ' + issue);
  if (report.issues.length) process.exitCode = 1;
  else console.log('Veřejné stránky a sestavení odpovídají. Zvlášť ověř reálný účet, telefon a právní podklady.');
}
