// Interface texts for the dictionaries in public/i18n/<lang>.json.
//
// The app writes every text as t('česky', 'English'). Czech and English need no dictionary; the
// other languages are looked up by the English text (public/ui.js tr()). This script collects the
// English texts from public/*.js (t() calls, plural() forms, [cs, en] pairs in tables and
// { en: … } fields) and compares them with each dictionary.
//
//   node scripts/i18n-extract.mjs            coverage of every dictionary
//   node scripts/i18n-extract.mjs --missing de > /tmp/de-missing.json
//                                            the English texts German lacks, as { "text": "" }
//   node scripts/i18n-extract.mjs --prune    drops dictionary entries no longer used in the app
//
// A text built with + inside t() cannot be looked up and shows in English; write such texts as
// separate t() parts around the value.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'acorn';
import { simple } from 'acorn-walk';
import { PRESETS } from '../server/collection-presets.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const pub = path.join(root, 'public');
const dictDir = path.join(pub, 'i18n');
export const DICT_LANGS = (process.env.I18N_LANGS || 'de,es,fr,it,pl,ja').split(',');
const CZ = /[ěščřžýáíéůúťďňĚŠČŘŽÝÁÍÉŮÚŤĎŇ]/;

const str = (n) =>
  !n ? null : n.type === 'Literal' && typeof n.value === 'string' ? n.value : n.type === 'TemplateLiteral' && !n.expressions.length ? n.quasis[0].value.cooked : null;

/** Every English interface text of public/*.js. */
export function englishTexts() {
  const out = new Set();
  const add = (s) => {
    if (typeof s === 'string' && /[A-Za-z]/.test(s)) out.add(s);
  };
  for (const f of fs.readdirSync(pub).filter((f) => f.endsWith('.js')).sort()) {
    const ast = parse(fs.readFileSync(path.join(pub, f), 'utf8'), { ecmaVersion: 'latest', sourceType: 'module' });
    simple(ast, {
      CallExpression(n) {
        const name = n.callee.type === 'Identifier' ? n.callee.name : null;
        if (name === 't' && n.arguments.length === 2) add(str(n.arguments[1]));
        if (name === 'tr' && n.arguments.length === 1) add(str(n.arguments[0]));
        if (name === 'plural' && n.arguments[2]?.type === 'ArrayExpression') n.arguments[2].elements.forEach((x) => add(str(x)));
      },
      // ['Tráva', 'Grass'] or ['grass', 'Tráva', 'Grass']: the text after a Czech one.
      ArrayExpression(n) {
        const v = n.elements.map(str);
        if (v.length < 2 || v.length > 4 || v.some((x) => x == null)) return;
        const i = v.findIndex((x) => CZ.test(x));
        if (i >= 0 && i < v.length - 1 && !CZ.test(v[i + 1])) add(v[i + 1]);
      },
      // { cs: '…', en: '…' }, { en: ['card', 'cards'] }, { en: { key: '…' } }, labelEn: '…'.
      Property(n) {
        const k = n.key.name || n.key.value;
        if (!/^(en|labelEn|nameEn|textEn|countLabelEn|badgeEn)$/.test(k)) return;
        if (n.value.type === 'ArrayExpression') n.value.elements.forEach((x) => add(str(x)));
        else if (n.value.type === 'ObjectExpression') n.value.properties.forEach((p) => add(str(p.value)));
        else add(str(n.value));
      },
    });
  }
  // Templates of own collections (server/collection-presets.mjs): name, noun, field labels, units, options.
  const en = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v.en : null);
  for (const p of Object.values(PRESETS)) {
    add(p.name?.[1]);
    (p.noun?.en || []).forEach(add);
    for (const f of p.fields) {
      add(en(f[1]));
      add(en(f[3]));
      (en(f[4]) || []).forEach(add);
    }
  }
  return out;
}

export const readDict = (lang) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(dictDir, lang + '.json'), 'utf8'));
  } catch {
    return {};
  }
};
const writeDict = (lang, d) =>
  fs.writeFileSync(path.join(dictDir, lang + '.json'), JSON.stringify(Object.fromEntries(Object.entries(d).sort(([a], [b]) => (a < b ? -1 : 1))), null, 0).replace(/","/g, '",\n"').replace(/^\{/, '{\n').replace(/\}$/, '\n}\n'));

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const texts = englishTexts();
  const arg = process.argv[2];
  // Polish plural "few" forms ("2 karty") live under "<plural>|few", and a collection's things as
  // a heading ("Monety", not "monet") under "<plural>|title" (nounTitle()); --prune keeps both.
  const used = (d, k) => texts.has(k) || (/\|(few|title)$/.test(k) && texts.has(k.replace(/\|(few|title)$/, '')));
  if (arg === '--missing') {
    const d = readDict(process.argv[3]);
    console.log(JSON.stringify(Object.fromEntries([...texts].filter((k) => !d[k]).sort().map((k) => [k, ''])), null, 1));
  } else if (arg === '--prune') {
    for (const lang of DICT_LANGS) {
      const d = readDict(lang);
      writeDict(lang, Object.fromEntries(Object.entries(d).filter(([k]) => used(d, k))));
    }
  } else {
    console.log(texts.size + ' English texts');
    for (const lang of DICT_LANGS) {
      const d = readDict(lang);
      const have = [...texts].filter((k) => d[k]).length;
      console.log(lang + ': ' + have + ' translated, ' + (texts.size - have) + ' missing, ' + Object.keys(d).filter((k) => !used(d, k)).length + ' unused');
    }
  }
}
