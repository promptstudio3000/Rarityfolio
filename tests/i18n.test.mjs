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

test('dictionaries hold texts of the app, as non-empty strings', () => {
  for (const lang of dicts) {
    const d = readDict(lang);
    // Other threads keep rewording English texts, so a few stale entries are allowed until the next
    // `npm run i18n -- --prune`; a large share means the dictionary was built against another app.
    const stale = Object.keys(d).filter((en) => !texts.has(en) && !(/\|(few|title)$/.test(en) && texts.has(en.replace(/\|(few|title)$/, ''))));
    assert.ok(stale.length / Object.keys(d).length < 0.05, lang + ': ' + stale.length + ' unused, e.g. "' + stale[0] + '"');
    for (const [en, v] of Object.entries(d)) {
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

test('the History timeline texts are translated into every dictionary language', () => {
  // data/history-curated.json holds { cs, en } pairs; public/i18n/history/<lang>.json the rest (history.js tx()).
  const en = new Set();
  const walk = (o) => {
    if (Array.isArray(o)) return o.forEach(walk);
    if (!o || typeof o !== 'object') return;
    if (typeof o.en === 'string' && typeof o.cs === 'string') return void en.add(o.en);
    Object.values(o).forEach(walk);
  };
  walk(JSON.parse(fs.readFileSync(new URL('../data/history-curated.json', import.meta.url), 'utf8')));
  for (const lang of dicts) {
    const d = JSON.parse(fs.readFileSync(new URL('../public/i18n/history/' + lang + '.json', import.meta.url), 'utf8'));
    const missing = [...en].filter((x) => !d[x]);
    assert.ok(missing.length <= 5, lang + ': ' + missing.length + ' History texts missing, e.g. "' + missing[0] + '"');
  }
});

test('collection templates have every English text in the dictionaries', () => {
  for (const lang of dicts) {
    const d = readDict(lang);
    for (const x of ['Strike', 'Fastening', 'Bottles and drinks', 'Screw back', 'coins']) assert.ok(d[x], lang + ': ' + x);
  }
});
