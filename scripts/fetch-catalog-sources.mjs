// Download the inputs of the catalogue build into a staging directory (outside the release).
//
//   node scripts/fetch-catalog-sources.mjs STAGING_DIR [--revision SHA] [--cardcorpus RELEASE] [--only tcgdex,api,tcgcsv,cardcorpus]
//
// STAGING_DIR/tcgdex/repo/data     cards-database at the pinned revision (tarball, extracted)
// STAGING_DIR/tcgdex-api/<id>.json  English API response of every set
// STAGING_DIR/tcgcsv/               groups, products and prices of TCGplayer category 3
// STAGING_DIR/cardcorpus/           release ZIP verified against SHA256SUMS, extracted v1/sets and v1/marketplaces
// Everything downloaded is data; nothing from it is executed. Requests are sequential and paced.
// The tarball filter uses bsdtar (macOS) `--include`; with GNU tar extract the whole archive instead.
import { writeFileSync, existsSync, mkdirSync, readFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';

const argv = process.argv.slice(2),
  positional = [],
  options = {};
for (let i = 0; i < argv.length; i++)
  if (argv[i].startsWith('--')) options[argv[i].slice(2)] = argv[++i];
  else positional.push(argv[i]);
const root = positional[0];
if (!root) throw Error('Usage: node scripts/fetch-catalog-sources.mjs STAGING_DIR [--revision SHA] [--cardcorpus RELEASE] [--only list]');
const revision = options.revision || '36e2f1af67b2b37d1bbf3d6eb8211e223caaf352';
const release = options.cardcorpus || '2026-11-21';
const only = new Set((options.only || 'tcgdex,api,tcgcsv,cardcorpus').split(','));
const headers = { 'User-Agent': 'Rarityfolio-catalogue-build/1.0' };

async function get(url, { binary = false, missingOk = false } = {}) {
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(url, { headers, signal: AbortSignal.timeout(120000) });
      if (r.status === 404 && missingOk) return null;
      if (r.status === 429) {
        await delay(Number(r.headers.get('retry-after') || 5) * 1000);
        continue;
      }
      if (!r.ok) throw Error('HTTP ' + r.status + ' ' + url);
      return binary ? Buffer.from(await r.arrayBuffer()) : await r.text();
    } catch (error) {
      if (i === 3) throw error;
      await delay(1500 * (i + 1));
    }
  }
}
function save(file, body) {
  writeFileSync(file + '.part', body);
  renameSync(file + '.part', file);
}
const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');

if (only.has('tcgdex')) {
  const dir = join(root, 'tcgdex');
  mkdirSync(dir, { recursive: true });
  const tarball = join(dir, 'cards-database-' + revision.slice(0, 8) + '.tar.gz');
  if (!existsSync(tarball))
    save(tarball, await get('https://codeload.github.com/tcgdex/cards-database/tar.gz/' + revision, { binary: true }));
  if (!existsSync(join(dir, 'repo', 'data'))) {
    execFileSync('tar', ['-xzf', tarball, '-C', dir, '--include=*/data/*', '--include=*/LICENSE']);
    renameSync(join(dir, 'cards-database-' + revision), join(dir, 'repo'));
  }
  console.log('tcgdex', revision, sha256(readFileSync(tarball)));
}
if (only.has('api')) {
  const dir = join(root, 'tcgdex-api');
  mkdirSync(dir, { recursive: true });
  const list = JSON.parse(await get('https://api.tcgdex.net/v2/en/sets'));
  save(join(dir, '_sets.json'), JSON.stringify(list));
  for (const s of list) {
    const file = join(dir, s.id + '.json');
    if (existsSync(file)) continue;
    const body = await get('https://api.tcgdex.net/v2/en/sets/' + encodeURIComponent(s.id), { missingOk: true });
    if (body) save(file, body);
    await delay(250);
  }
  console.log('tcgdex api', list.length, 'sets');
}
if (only.has('tcgcsv')) {
  // https://tcgcsv.com/docs: one pass per day, custom user agent, a short pause between requests.
  const dir = join(root, 'tcgcsv');
  for (const sub of ['products', 'prices']) mkdirSync(join(dir, sub), { recursive: true });
  const updated = (await get('https://tcgcsv.com/last-updated.txt')).trim();
  const previous = existsSync(join(dir, 'last-updated.txt')) ? readFileSync(join(dir, 'last-updated.txt'), 'utf8').trim() : '';
  const fresh = previous !== updated;
  save(join(dir, 'last-updated.txt'), updated);
  const groups = await get('https://tcgcsv.com/tcgplayer/3/groups');
  save(join(dir, 'groups.json'), groups);
  for (const g of JSON.parse(groups).results)
    for (const kind of ['products', 'prices']) {
      const file = join(dir, kind, g.groupId + '.json');
      if (existsSync(file) && !fresh) continue;
      save(file, await get(`https://tcgcsv.com/tcgplayer/3/${g.groupId}/${kind}`));
      await delay(120);
    }
  console.log('tcgcsv', updated);
}
if (only.has('cardcorpus')) {
  const dir = join(root, 'cardcorpus');
  mkdirSync(dir, { recursive: true });
  const base = 'https://github.com/cardcorpus/pokemon-card-dataset/releases/download/' + release + '/';
  const name = 'cardcorpus-dataset-' + release + '.zip';
  const zip = join(dir, name);
  if (!existsSync(zip)) save(zip, await get(base + name, { binary: true }));
  const sums = await get(base + 'SHA256SUMS');
  const expected = sums.split('\n').find((l) => l.endsWith(name))?.split(/\s+/)[0];
  if (!expected || expected !== sha256(readFileSync(zip))) throw Error('CardCorpus checksum mismatch');
  save(join(dir, 'SHA256SUMS'), sums);
  const top = 'cardcorpus-dataset-' + release;
  execFileSync('unzip', ['-q', '-o', zip, `${top}/v1/sets/*`, `${top}/v1/marketplaces/*`, `${top}/v1/index.json`, `${top}/LICENSE`, `${top}/NOTICE`, `${top}/README.md`, '-d', dir]);
  console.log('cardcorpus', release, expected);
}
