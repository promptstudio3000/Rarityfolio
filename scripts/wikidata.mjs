// What the catalogue builds that read Wikidata share (scripts/film-catalog.mjs): the question
// to its SPARQL endpoint, kept on disk when asked to, and the small things around an answer.
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

/** The app's languages besides English; a name is kept in one only where it differs. */
export const LANGS = ['cs', 'de', 'es', 'fr', 'it', 'pl', 'ja'];
export const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
/** `--name value` of the command line. */
export const arg = (name, dflt) => {
  const i = process.argv.indexOf('--' + name);
  return i > 0 ? process.argv[i + 1] : dflt;
};
/** "Q42" of an answer's entity. */
export const qid = (b) => b?.value.slice(b.value.lastIndexOf('/') + 1);
export const chunks = (list, n) => Array.from({ length: Math.ceil(list.length / n) }, (_, i) => list.slice(i * n, i * n + n));
export const values = (ids) => ids.map((q) => 'wd:' + q).join(' ');
/** The labels of ?v in the app's languages, each in a variable named after its language. */
export const labels = (v) => LANGS.map((l) => `OPTIONAL { ?${v} rdfs:label ?${l} . FILTER(LANG(?${l})="${l}") }`).join(' ');
export const langVars = LANGS.map((l) => '?' + l).join(' ');
/** { cs: …, ja: … } of the languages whose wording differs from the main one, or 0. */
export function others(row, main) {
  const out = {};
  for (const l of LANGS) if (row[l] && row[l].value !== main) out[l] = row[l].value;
  return Object.keys(out).length ? out : 0;
}

/**
 * The question to Wikidata: `sparql(query)` answers its rows. POST, so a long VALUES list fits;
 * retried when Wikidata is busy; with `cache` every answer is kept in that directory, so a run
 * that was cut short carries on where it stopped.
 */
export function asker({ cache = '', agent }) {
  if (cache) mkdirSync(cache, { recursive: true });
  return async function sparql(query, keep = true) {
    const file = cache && keep ? join(cache, createHash('sha1').update(query).digest('hex') + '.json') : null;
    if (file && existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
    for (let i = 0; ; i++) {
      let r = null;
      try {
        r = await fetch('https://query.wikidata.org/sparql', {
          method: 'POST',
          headers: { 'User-Agent': agent, Accept: 'application/sparql-results+json', 'Content-Type': 'application/x-www-form-urlencoded' },
          body: 'query=' + encodeURIComponent(query),
          signal: AbortSignal.timeout(90000),
        });
        if (r.ok) {
          // A query cut by the 60 s limit answers 200 with a broken body: JSON.parse throws and we retry.
          const rows = JSON.parse(await r.text()).results.bindings;
          if (file) writeFileSync(file, JSON.stringify(rows));
          await sleep(600);
          return rows;
        }
      } catch (err) {
        if (i >= 5) throw err;
      }
      if (i >= 5) throw new Error('Wikidata → ' + (r ? r.status : 'no answer'));
      await sleep(r?.status === 429 ? 30000 : 4000 * (i + 1));
    }
  };
}
