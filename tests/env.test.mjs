import test from 'node:test';
import assert from 'node:assert/strict';
import { env } from '../server/env.mjs';

test('RARITYFOLIO_* settings win, former POKELANDIA_* names still work', () => {
  const keep = { ...process.env };
  try {
    delete process.env.RARITYFOLIO_ENVTEST;
    delete process.env.POKELANDIA_ENVTEST;
    assert.equal(env('ENVTEST'), undefined);
    process.env.POKELANDIA_ENVTEST = 'old';
    assert.equal(env('ENVTEST'), 'old');
    process.env.RARITYFOLIO_ENVTEST = 'new';
    assert.equal(env('ENVTEST'), 'new');
    process.env.RARITYFOLIO_ENVTEST = '';
    assert.equal(env('ENVTEST'), '', 'an empty new value is still a value');
  } finally {
    delete process.env.RARITYFOLIO_ENVTEST;
    delete process.env.POKELANDIA_ENVTEST;
    Object.assign(process.env, keep);
  }
});
