// Downloads the raw inputs of the History timeline (HISTORIE-plan.md §5.3) once, at build time.
//   node scripts/history-sources.mjs [day]
// TCGdex (MIT) goes to data/history/sources/<day>/ and may ship with the app. Reference-only
// sources go to runtime/history-sources/<day>/ and stay private: pokemon-tcg-data has no
// licence, Bulbapedia is CC BY-NC-SA and Pokémon Press pages are copyrighted. Both folders get
// a manifest.json with URL, time, size and SHA-256 of every file. One request per second per
// host, timeouts, Retry-After on 429 and a few retries on temporary errors.
import { mkdirSync, writeFileSync, renameSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const root = fileURLToPath(new URL('../', import.meta.url));
const day = process.argv[2] || new Date().toISOString().slice(0, 10);
const shipped = join(root, 'data/history/sources', day);
const reference = join(root, 'runtime/history-sources', day);
const headers = { 'User-Agent': 'RarityfolioHistoryBuilder/1.0 (one-off build fetch)' };
const manifests = new Map();
const lastHit = new Map();

async function get(url, init = {}, attempts = 4) {
  const host = new URL(url).host;
  for (let i = 0; ; i++) {
    const wait = (lastHit.get(host) || 0) + 1000 - Date.now();
    if (wait > 0) await delay(wait);
    lastHit.set(host, Date.now());
    try {
      const r = await fetch(url, { ...init, headers: { ...headers, ...init.headers }, signal: AbortSignal.timeout(30000) });
      if (r.status === 429 || r.status >= 500) {
        const after = Number(r.headers.get('retry-after'));
        throw Object.assign(Error('HTTP ' + r.status), { retryAfter: after > 0 ? after * 1000 : 0 });
      }
      if (!r.ok) throw Object.assign(Error('HTTP ' + r.status + ' ' + url), { final: true });
      return { body: Buffer.from(await r.arrayBuffer()), type: r.headers.get('content-type') || '' };
    } catch (error) {
      if (error.final || i === attempts - 1) throw error;
      await delay(error.retryAfter || 1500 * 2 ** i);
    }
  }
}

function save(dir, name, url, { body, type }, method = 'GET') {
  mkdirSync(dir, { recursive: true });
  const gz = name.endsWith('.gz');
  const data = gz ? gzipSync(body, { level: 9 }) : body;
  writeFileSync(join(dir, name + '.tmp'), data);
  renameSync(join(dir, name + '.tmp'), join(dir, name));
  if (!manifests.has(dir)) manifests.set(dir, []);
  manifests.get(dir).push({
    file: name,
    url,
    method,
    fetched: new Date().toISOString(),
    content_type: type,
    bytes: body.length,
    sha256: createHash('sha256').update(body).digest('hex'),
  });
}

const graphql = 'https://api.tcgdex.net/v2/graphql';
const setsQuery = (locale) =>
  '{ sets' + (locale ? '@locale(lang: "' + locale + '")' : '') +
  ' { id name releaseDate tcgOnline serie { id name } cardCount { total official } } }';
async function tcgdexSets(locale) {
  const res = await get(graphql, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ query: setsQuery(locale) }),
  });
  const json = JSON.parse(res.body);
  if (!json.data?.sets?.length) throw Error('TCGdex GraphQL returned no sets for ' + (locale || 'en'));
  save(shipped, 'tcgdex-graphql-' + (locale || 'en') + '.json.gz', graphql + '#' + setsQuery(locale), res, 'POST');
  return json.data.sets;
}

// 1. TCGdex: every set with date and series, Japanese list, series and per-set detail.
const en = await tcgdexSets();
await tcgdexSets('ja');
save(shipped, 'tcgdex-series-en.json.gz', 'https://api.tcgdex.net/v2/en/series', await get('https://api.tcgdex.net/v2/en/series'));
const details = {};
const wanted = en.filter((s) => s.serie?.id !== 'tcgp');
for (const [i, s] of wanted.entries()) {
  const url = 'https://api.tcgdex.net/v2/en/sets/' + encodeURIComponent(s.id);
  const json = JSON.parse((await get(url)).body);
  delete json.cards; // card lists belong to the catalogue build, not to the timeline
  details[s.id] = json;
  if ((i + 1) % 25 === 0) console.log('TCGdex detail', i + 1, '/', wanted.length);
}
save(shipped, 'tcgdex-sets-en.json.gz', 'https://api.tcgdex.net/v2/en/sets/{id}', {
  body: Buffer.from(JSON.stringify(details)),
  type: 'application/json',
});

// 2. Reference-only cross-checks.
const ptcg = 'https://raw.githubusercontent.com/PokemonTCG/pokemon-tcg-data/master/sets/en.json';
save(reference, 'pokemon-tcg-data-sets-en.json.gz', ptcg, await get(ptcg));
const wiki = (page) =>
  'https://bulbapedia.bulbagarden.net/w/api.php?action=parse&format=json&formatversion=2&prop=wikitext&page=' +
  encodeURIComponent(page);
save(reference, 'bulbapedia-en-expansions.json.gz', wiki('List of Pokémon Trading Card Game expansions'), await get(wiki('List of Pokémon Trading Card Game expansions')));
save(reference, 'bulbapedia-ja-expansions.json.gz', wiki('List of Japanese Pokémon Trading Card Game expansions'), await get(wiki('List of Japanese Pokémon Trading Card Game expansions')));
const press = 'https://press.pokemon.com/en/Items/Schedule/Pokemon-Trading-Card-Game?types=3';
save(reference, 'press-schedule-1.html.gz', press, await get(press));
for (let page = 2; page <= 8; page++) {
  const url =
    'https://press.pokemon.com/en/Items/_SchedulePage/Pokemon-Trading-Card-Game?sortBy=Date&sortAsc=False&period=All&types=3&page=' + page;
  const res = await get(url);
  if (!/prod-name/.test(res.body.toString('utf8'))) break;
  save(reference, 'press-schedule-' + page + '.html.gz', url, res);
}

for (const [dir, files] of manifests) {
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ day, files }, null, 2) + '\n');
  console.log(dir, files.length, 'files');
}
