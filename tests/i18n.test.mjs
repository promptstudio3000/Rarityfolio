// Interface dictionaries (public/i18n/<lang>.json, scripts/i18n-extract.mjs): valid JSON keyed by
// English texts the app still uses, and the language picker lists only languages that have one.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { englishTexts, readDict } from '../scripts/i18n-extract.mjs';
import { LANGS } from '../public/ui.js';
import { LANGS as SERVER_LANGS, knownLang } from '../server/langs.mjs';

const texts = englishTexts();
const dicts = LANGS.map(([code]) => code).filter((c) => c !== 'en' && c !== 'cs');

test('every listed language other than English and Czech has a dictionary', () => {
  for (const lang of dicts) assert.ok(fs.existsSync(new URL('../public/i18n/' + lang + '.json', import.meta.url)), lang);
});

test('dictionaries hold only texts of the app, as non-empty strings', () => {
  for (const lang of dicts) {
    const d = readDict(lang);
    for (const [en, v] of Object.entries(d)) {
      assert.ok(texts.has(en) || (en.endsWith('|few') && texts.has(en.slice(0, -4))), lang + ': unused "' + en + '"');
      assert.equal(typeof v, 'string');
      assert.ok(v.trim(), lang + ': empty "' + en + '"');
    }
    // A dictionary that covers less than nine tenths of the app is not ready for the picker.
    assert.ok(Object.keys(d).length / texts.size > 0.9, lang + ' covers too little');
  }
});

test('HTML tags and line breaks survive translation', () => {
  for (const lang of dicts)
    for (const [en, v] of Object.entries(readDict(lang))) {
      const tags = (s) => (s.match(/<\/?[a-z]+/g) || []).join();
      assert.equal(tags(v), tags(en), lang + ': tags in "' + en + '"');
    }
});

test('the server accepts every interface language', () => {
  for (const [code] of LANGS) assert.ok(knownLang(code), code);
  assert.ok(SERVER_LANGS.includes('en') && !knownLang('xx'));
});
