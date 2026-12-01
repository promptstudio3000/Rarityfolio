// Consistency checks of the one Rarityfolio app before a release:
//   node scripts/check-release.mjs [ROOT]
// - every module and stylesheet in public/ is declared in the worker cache manifest;
// - every listed file exists and index.html loads only listed files;
// - named imports between the modules exist in the module they come from;
// - the former /v2/ worker (public/v2-retired-sw.js) exists and intercepts no requests;
// - nothing is left of the separate public-v2/ edition.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const WORKERS = new Set(['sw.js', 'v2-retired-sw.js']);

export function checkRelease(root) {
  const problems = [];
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
  const root = resolve(process.argv[2] || fileURLToPath(new URL('../', import.meta.url)));
  const problems = checkRelease(root);
  for (const p of problems) console.error('✗ ' + p);
  if (problems.length) process.exit(1);
  console.log('release checks passed');
}
