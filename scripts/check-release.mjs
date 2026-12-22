// Consistency checks of the one Rarityfolio app before a release:
//   node scripts/check-release.mjs [ROOT]
// - every module and stylesheet in public/ is declared in the worker cache manifest;
// - every listed file exists and index.html loads only listed files;
// - named imports between the modules exist in the module they come from;
// - the former /v2/ worker (public/v2-retired-sw.js) exists and intercepts no requests;
// - nothing is left of the separate public-v2/ edition;
// - a final release (RELEASE.json "final", build-release.mjs --final, or RARITYFOLIO_FINAL=1) has
//   no draft legal text (check-legal.mjs, K07). Other releases only warn about it.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { legalDrafts } from './check-legal.mjs';

const WORKERS = new Set(['sw.js', 'v2-retired-sw.js']);

/** Whether this tree is meant as the final version, where draft legal texts are not allowed. */
export function isFinal(root, env = process.env) {
  if (env.RARITYFOLIO_FINAL === '1') return true;
  try {
    return JSON.parse(readFileSync(join(root, 'RELEASE.json'), 'utf8')).final === true;
  } catch {
    return false;
  }
}

export function checkRelease(root, { final = isFinal(root), warn = () => {} } = {}) {
  const problems = [];
  const drafts = legalDrafts(root, { requirePages: true });
  if (drafts.length && final) problems.push(...drafts.map((d) => 'final release with a draft legal text: ' + d));
  else if (drafts.length) warn(`legal texts are still a draft (${drafts.length} places); a final release will refuse them`);
  const pub = join(root, 'public');
  if (existsSync(join(root, 'public-v2'))) problems.push('public-v2/ still exists; the app has one edition in public/');
  const src = readFileSync(join(pub, 'sw.js'), 'utf8');
  const m = /const shell = \[([\s\S]*?)\];/.exec(src);
  if (!m) return [...problems, 'public/sw.js has no shell list'];
  const shell = [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
  const code = readdirSync(pub).filter((f) => /\.(js|css)$/.test(f) && !WORKERS.has(f));
  for (const f of code) if (!shell.includes('/' + f)) problems.push(`worker cache manifest omits /${f}`);
  for (const p of shell) if (p !== '/' && !existsSync(join(pub, p.slice(1)))) problems.push(`worker cache file missing: ${p}`);
  for (const r of readFileSync(join(pub, 'index.html'), 'utf8').matchAll(/(?:href|src)="([^"]+\.(?:css|js))"/g))
    if (!shell.includes(r[1])) problems.push(`index.html loads ${r[1]}, which the worker cache manifest omits`);
  for (const ev of ['push', 'notificationclick', 'pushsubscriptionchange'])
    if (!src.includes(`addEventListener('${ev}'`)) problems.push(`worker has no ${ev} handler`);
  const retired = join(pub, 'v2-retired-sw.js');
  if (!existsSync(retired)) problems.push('public/v2-retired-sw.js (served as /v2/sw.js) is missing');
  else if (/addEventListener\('fetch'/.test(readFileSync(retired, 'utf8'))) problems.push('the retired /v2/ worker must not handle fetch');
  for (const f of code.filter((x) => x.endsWith('.js'))) {
    const text = readFileSync(join(pub, f), 'utf8');
    for (const im of text.matchAll(/import\s*\{([^}]+)\}\s*from\s*'\.\/([^']+)'/g)) {
      const target = join(pub, im[2]);
      if (!existsSync(target)) {
        problems.push(`${f} imports missing ./${im[2]}`);
        continue;
      }
      const lib = readFileSync(target, 'utf8');
      for (const raw of im[1].split(',')) {
        const name = raw.trim().split(/\s+as\s+/)[0];
        if (!name) continue;
        const re = new RegExp(
          `export\\s+(?:async\\s+)?(?:function\\*?|const|let|class)\\s+${name}\\b|export\\s*\\{[^}]*\\b${name}\\b`,
        );
        if (!re.test(lib)) problems.push(`${f} imports ${name} which ./${im[2]} does not export`);
      }
    }
  }
  return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(process.argv.slice(2).find((arg) => arg !== '--final') || fileURLToPath(new URL('../', import.meta.url)));
  const problems = checkRelease(root, { final: isFinal(root) || process.argv.includes('--final'), warn: (w) => console.warn('! ' + w) });
  for (const p of problems) console.error('✗ ' + p);
  if (problems.length) process.exit(1);
  console.log('release checks passed');
}
