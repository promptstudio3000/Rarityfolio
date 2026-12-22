// The legal texts (data/legal/*.md) are drafts until the operator's company exists: they carry a
// "KONCEPT" note and [placeholders] for the company ID, address, contacts, hosting and retention
// periods. Lubos wants those reminders kept until then, but they must never reach the final
// version (K07, 2026-12-01). This lists what is still a draft:
//   node scripts/check-legal.mjs [ROOT]        exits 1 while anything is left
// check-release.mjs runs it too and blocks a final release (build-release.mjs --final, or
// RARITYFOLIO_FINAL=1); npm run ios:store runs it before an App Store build.
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** A [placeholder]: square brackets that are not a Markdown link's text. */
const PLACEHOLDER = /\[([^\]\n]+)\](?!\()/g;
const NOTE = /^>\s*KONCEPT\b/;

export function legalDrafts(root, { requirePages = false } = {}) {
  const dir = join(root, 'data', 'legal');
  const problems = [];
  if (requirePages) {
    for (const page of ['support', 'terms', 'privacy']) {
      const file = join(dir, page + '.cs.md');
      if (!existsSync(file) || !readFileSync(file, 'utf8').trim())
        problems.push('data/legal/' + page + '.cs.md is missing or empty');
    }
  }
  if (!existsSync(dir)) return problems;
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.md')).sort()) {
    readFileSync(join(dir, file), 'utf8')
      .split('\n')
      .forEach((line, i) => {
        const at = `data/legal/${file}:${i + 1}`;
        if (NOTE.test(line)) problems.push(`${at} still has the KONCEPT note`);
        for (const m of line.matchAll(PLACEHOLDER)) problems.push(`${at} placeholder [${m[1]}]`);
      });
  }
  return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(process.argv[2] || fileURLToPath(new URL('../', import.meta.url)));
  const problems = legalDrafts(root, { requirePages: true });
  for (const p of problems) console.error('✗ ' + p);
  if (problems.length) {
    console.error('The legal texts are still a draft: fill in the operator details and have them checked before the final version.');
    process.exit(1);
  }
  console.log('legal texts are final');
}
