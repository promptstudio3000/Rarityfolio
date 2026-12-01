import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('V06 latest shows a newer failed attempt and identifies the last successful run', async () => {
  const temp = mkdtempSync(join(tmpdir(), 'rf-review-latest-'));
  process.env.RARITYFOLIO_DB = join(temp, 'db.sqlite');
  process.env.RARITYFOLIO_SCREENREVIEW_DIR = temp;
  try {
    const { shots } = await import('../server/screenreview.mjs');
    for (const [id,day,failed] of [['old','01',false],['new','02',true]]) {
      const dir = join(temp,'runs',id);
      mkdirSync(dir, {recursive:true});
      const record = {id,created:'2026-11-' + day,shots:[{run:id,key:'screen',file:'screen.png',failed}]};
      writeFileSync(join(dir,'manifest.json'), JSON.stringify(record));
    }
    const [result] = shots();
    assert.equal(result.run,'new');
    assert.ok(result.failed);
    assert.deepEqual(result.lastSuccess,{run:'old',file:'screen.png',created:'2026-11-01'});
  } finally { rmSync(temp,{recursive:true,force:true}); }
});
