// Builds a release archive for deploy/activate.sh:
//   node scripts/build-release.mjs [--skip-tests] [--with-fronts] [--beta | --final] [--root DIR] [--out DIR]
// --final marks the final version: it refuses draft legal texts (check-legal.mjs), and so does
// activate.sh for the release it builds (RELEASE.json "final": true).
// The archive holds server, the app (public), data, scripts, deploy and a
// RELEASE.json manifest. Card art (public/assets/card-fronts, 1–2 GB) is left out; activate.sh
// reuses it from the running release, or --with-fronts builds a separate artwork archive that
// deploy/push-release.sh uploads as RARITYFOLIO_FRONTS_ARCHIVE (needed after catalogue changes).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkRelease } from './check-release.mjs';

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
if (flag('--beta') && (flag('--final') || process.env.RARITYFOLIO_FINAL === '1'))
  throw new Error('Choose a beta build or a final build.');
// --root DIR packs another tree, e.g. the running release plus only the files of one feature,
// while concurrent work in the checkout is not ready to ship.
const root = resolve(args.includes('--root') ? args[args.indexOf('--root') + 1] : fileURLToPath(new URL('../', import.meta.url)));
const outDir = resolve(
  args.includes('--out') ? args[args.indexOf('--out') + 1] : fileURLToPath(new URL('../runtime/releases', import.meta.url)),
);

const problems = checkRelease(root, { final: flag('--final') || process.env.RARITYFOLIO_FINAL === '1', warn: (w) => console.warn('! ' + w) });
if (problems.length) {
  for (const p of problems) console.error('✗ ' + p);
  process.exit(1);
}
if (!flag('--skip-tests')) execFileSync(process.execPath, ['--test', ...readdirSync(join(root, 'tests')).filter((f) => f.endsWith('.test.mjs')).map((f) => join('tests', f))], { cwd: root, stdio: 'inherit' });

const include = ['server', 'public', 'screenreview', 'data', 'scripts', 'deploy', 'package.json', 'README.md', 'ZDROJE.md'];
const skip = (rel) =>
  rel.startsWith('public/assets/card-fronts') || /(^|\/)\.DS_Store$/.test(rel) || /(^|\/)__pycache__(\/|$)/.test(rel);
const files = [];
function walk(path) {
  const rel = relative(root, path);
  if (skip(rel)) return;
  const st = statSync(path);
  if (st.isDirectory()) for (const name of readdirSync(path).sort()) walk(join(path, name));
  else if (st.isFile()) files.push(rel);
}
for (const entry of include) walk(join(root, entry));
files.sort();

const digest = createHash('sha256');
if (flag('--beta')) digest.update('beta-v1');
for (const f of files) digest.update(f + '\0').update(readFileSync(join(root, f)));
const now = new Date();
const stamp = now.toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 13);
const id = `${stamp}-${digest.digest('hex').slice(0, 8)}`;

const staging = mkdtempSync(join(tmpdir(), 'rarityfolio-release-'));
writeFileSync(
  join(staging, 'RELEASE.json'),
  JSON.stringify({ id, built: now.toISOString(), files: files.length, editions: ['one'], ...(flag('--beta') ? { beta:true } : {}), ...(flag('--final') ? { final: true } : {}) }, null, 2) + '\n',
);
// One -C for the whole list; the manifest from the staging folder is renamed into the root.
const manifest = join(staging, 'RELEASE.json');
writeFileSync(join(staging, 'files.txt'), [...files, manifest].join('\n') + '\n');
mkdirSync(outDir, { recursive: true });
const archive = join(outDir, `rarityfolio-${id}.tar.gz`);
execFileSync(
  'tar',
  ['--no-mac-metadata', '--no-xattrs', '-s', ',^.*/RELEASE\\.json$,RELEASE.json,', '-czf', archive, '-C', root, '-T', join(staging, 'files.txt')],
  { env: { ...process.env, COPYFILE_DISABLE: '1' } },
);
// Streamed: the artwork archive is larger than a single Buffer can hold.
const sha256 = async (file) => {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(file)) h.update(chunk);
  return h.digest('hex');
};
const sha = await sha256(archive);
writeFileSync(archive + '.sha256', `${sha}  rarityfolio-${id}.tar.gz\n`);
let fronts = null;
if (flag('--with-fronts')) {
  fronts = join(outDir, `card-fronts-${id}.tar`);
  execFileSync('tar', ['--no-mac-metadata', '--no-xattrs', '-cf', fronts, '-C', root, 'public/assets/card-fronts'], {
    env: { ...process.env, COPYFILE_DISABLE: '1' },
  });
  writeFileSync(fronts + '.sha256', (await sha256(fronts)) + '  ' + `card-fronts-${id}.tar` + '\n');
}
console.log(JSON.stringify({ id, archive, sha256: sha, bytes: statSync(archive).size, files: files.length, fronts }, null, 2));
