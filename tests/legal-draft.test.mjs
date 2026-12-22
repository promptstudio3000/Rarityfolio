// K07: the draft notes and [placeholders] stay in the legal texts as a reminder, but a final
// release refuses them (scripts/check-legal.mjs, check-release.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { legalDrafts } from '../scripts/check-legal.mjs';
import { checkRelease, isFinal } from '../scripts/check-release.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));

test('draft notes and placeholders are detected even after the real documents are finalized', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'rf-drafts-'));
  t.after(() => rmSync(dir, { recursive:true, force:true }));
  const files = join(dir, 'data', 'legal');
  mkdirSync(files, { recursive:true });
  writeFileSync(join(files,'terms.cs.md'), '> KONCEPT. [web](https://example.com)');
  writeFileSync(join(files,'privacy.cs.md'), 'Provozovatel [IČO, adresa]');
  const found = legalDrafts(dir, { requirePages: true });
  assert.ok(found.some((p) => p.includes('support.cs.md is missing')));
  assert.ok(found.some((p) => /terms\.cs\.md:\d+ still has the KONCEPT note/.test(p)));
  assert.ok(found.some((p) => /privacy\.cs\.md:\d+ placeholder \[IČO, adresa\]/.test(p)));
  assert.ok(!found.some((p) => /placeholder \[[^\]]*\]\(/.test(p)), 'Markdown links are not placeholders');
});

test('only a final release is refused; others warn', () => {
  const warnings = [];
  assert.deepEqual(checkRelease(repo, { final: false, warn: (w) => warnings.push(w) }), []);
  const issues = legalDrafts(repo, { requirePages:true });
  if (issues.length) assert.match(warnings[0], /legal texts are still a draft/);
  assert.deepEqual(checkRelease(repo, { final:true }), issues.map((p) => 'final release with a draft legal text: ' + p));
});

test('final comes from RELEASE.json or RARITYFOLIO_FINAL; a filled-in text passes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rf-legal-'));
  try {
    mkdirSync(join(dir, 'data', 'legal'), { recursive: true });
    writeFileSync(join(dir, 'data', 'legal', 'terms.cs.md'), '# Podmínky\n\nProvozovatel: Firma s.r.o., viz [web](https://example.com).\n');
    assert.deepEqual(legalDrafts(dir), []);
    assert.equal(isFinal(dir, {}), false);
    assert.equal(isFinal(dir, { RARITYFOLIO_FINAL: '1' }), true);
    writeFileSync(join(dir, 'RELEASE.json'), JSON.stringify({ id: 'x', final: true }));
    assert.equal(isFinal(dir, {}), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
