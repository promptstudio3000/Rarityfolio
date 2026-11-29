// Consistency checks for both editions before a release:
//   node scripts/check-release.mjs [ROOT]
// - every V1 and V2 module/stylesheet is precached by the V2 service worker;
// - every precached shell file exists;
// - V2 index.html loads everything V1 index.html loads (under /v2/);
// - named imports of V2 modules exist in the shared V1 modules they come from;
// - the V2 worker only deletes its own caches.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export function checkRelease(root) {
  const problems = [];
  const pub = join(root, 'public'),
    v2 = join(root, 'public-v2');
  if (!existsSync(v2)) return ['public-v2 is missing'];
  const shellOf = (file) => {
    const src = readFileSync(file, 'utf8');
    const m = /const shell = \[([\s\S]*?)\];/.exec(src);
    if (!m) return null;
    return [...m[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
  };
  const v1Shell = shellOf(join(pub, 'sw.js')) || [];
  const v2Shell = shellOf(join(v2, 'sw.js'));
  if (!v2Shell) return ['public-v2/sw.js has no shell list'];
  const code = (dir) => readdirSync(dir).filter((f) => /\.(js|css)$/.test(f) && f !== 'sw.js');
  for (const f of new Set([...code(pub), ...code(v2)]))
    if (!v2Shell.includes('/v2/' + f)) problems.push(`V2 worker does not precache /v2/${f}`);
  for (const f of code(pub))
    if (!v1Shell.includes('/' + f)) problems.push(`V1 worker does not precache /${f}`);
  const exists = (path) => {
    if (path === '/' || path === '/v2/') return true;
    if (path.startsWith('/v2/')) {
      const rel = path.slice(4);
      return existsSync(join(v2, rel)) || existsSync(join(pub, rel));
    }
    return existsSync(join(pub, path.slice(1)));
  };
  for (const p of [...v1Shell, ...v2Shell]) if (!exists(p)) problems.push(`precached file missing: ${p}`);
  const refs = (file) =>
    [...readFileSync(file, 'utf8').matchAll(/(?:href|src)="([^"]+\.(?:css|js))"/g)].map((m) => m[1]);
  const v2Refs = refs(join(v2, 'index.html'));
  for (const r of refs(join(pub, 'index.html')))
    if (!v2Refs.includes('/v2' + r)) problems.push(`V2 index.html does not load /v2${r}`);
  const swSrc = readFileSync(join(v2, 'sw.js'), 'utf8');
  if (!/const prefix = 'pokelandia-v2-shell-'/.test(swSrc) || /pokelandia-shell-'/.test(swSrc))
    problems.push('V2 worker must only delete pokelandia-v2-shell-* caches');
  for (const f of readdirSync(v2).filter((x) => x.endsWith('.js') && x !== 'sw.js')) {
    const src = readFileSync(join(v2, f), 'utf8');
    for (const m of src.matchAll(/import\s*\{([^}]+)\}\s*from\s*'\.\/([^']+)'/g)) {
      const target = existsSync(join(v2, m[2])) ? join(v2, m[2]) : join(pub, m[2]);
      if (!existsSync(target)) {
        problems.push(`${f} imports missing ./${m[2]}`);
        continue;
      }
      const lib = readFileSync(target, 'utf8');
      for (const raw of m[1].split(',')) {
        const name = raw.trim().split(/\s+as\s+/)[0];
        if (!name) continue;
        const re = new RegExp(
          `export\\s+(?:async\\s+)?(?:function\\*?|const|let|class)\\s+${name}\\b|export\\s*\\{[^}]*\\b${name}\\b`,
        );
        if (!re.test(lib)) problems.push(`${f} imports ${name} which ./${m[2]} does not export`);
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
