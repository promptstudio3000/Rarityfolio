// Japanese originals of English sets for the History timeline (HISTORIE-plan.md §2, §5).
//   node scripts/history-jp.mjs [day]
// Bulbapedia's Japanese list says which English set each Japanese set became ("English
// equivalent" or "Part of …"). TCGdex (MIT) supplies the Japanese set IDs, names and dates. The
// result data/history-jp.json is reviewed by hand; entries in the "manual" section of
// data/history-curated.json (jp_manual) win over the generated ones.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSources, compareDates, nameKey } from './history-dates.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const jaKey = (s) =>
  String(s || '')
    .normalize('NFKC')
    .replace(/[\s・•·&＆:：\-ー—–'’"“”!！?？()（）]/g, '')
    .toLowerCase();

export function buildJpMap(src, rows, curated = {}) {
  const enByName = new Map();
  // TCGdex names first. A Bulbapedia name only fills gaps, because subsets such as a Trainer
  // Gallery share their parent's Bulbapedia row.
  for (const r of rows) enByName.set(nameKey(r.name), r.id);
  for (const r of rows) if (r.matched.bulbapedia && !enByName.has(nameKey(r.matched.bulbapedia))) enByName.set(nameKey(r.matched.bulbapedia), r.id);
  for (const [id, names] of Object.entries(curated.name_aliases || {})) for (const n of names) enByName.set(nameKey(n), id);
  for (const x of curated.extra_sets || []) enByName.set(nameKey(x.name), x.id);
  const jaByName = new Map();
  for (const j of src.tcgdexJa) {
    const k = jaKey(j.name);
    if (!jaByName.has(k)) jaByName.set(k, []);
    jaByName.get(k).push(j);
  }
  const pickOne = (name, date) => {
    const list = jaByName.get(jaKey(name)) || [];
    return list.find((j) => j.releaseDate === date) || (list.length === 1 ? list[0] : null);
  };
  // Twin sets ("Sword • Shield") are separate sets in TCGdex.
  const pickJa = (row) => {
    const whole = pickOne(row.ja, row.date);
    if (whole) return [whole];
    const parts = row.ja.split(/[•・]/).map((p) => p.trim()).filter(Boolean);
    return parts.length > 1 ? parts.map((p) => pickOne(p, row.date)).filter(Boolean) : [];
  };
  // "⅔ of Paldea Evolved", "Parts of Triumphant", "Hidden Fates's Shiny Vault",
  // "Trainer Galleries of Brilliant Stars", "Black Bolt & White Flare", "N/A".
  const subsetOf = { 'radiant collection': { bw11: 'rc' }, 'shiny vault': { sm115: 'sma' } };
  const tgOf = { swsh9: 'swsh9tg', swsh10: 'swsh10tg', swsh11: 'swsh11tg', swsh12: 'swsh12tg' };
  const resolve = (text, rowGallery) => {
    let t = text.replace(/^and\s+/i, '').trim(),
      share = null,
      gallery = rowGallery;
    const frac = /^(⅓|⅔|½|¼|¾|parts?)\s+of\s+(.+)$/i.exec(t);
    if (frac) [share, t] = [/^parts?$/i.test(frac[1]) ? 'part' : frac[1], frac[2]];
    if (/^trainer galler(?:y|ies) of\s+/i.test(t)) [gallery, t] = [true, t.replace(/^trainer galler(?:y|ies) of\s+/i, '')];
    const sub = /^(.+?)'s?\s+(radiant collection|shiny vault)$/i.exec(t);
    let ids = [];
    if (sub) {
      const parent = enByName.get(nameKey(sub[1]));
      ids = [subsetOf[sub[2].toLowerCase()]?.[parent] || parent];
      share = share || 'subset';
    } else if (/ (&|and) /.test(t) && !enByName.get(nameKey(t))) ids = t.split(/\s+(?:&|and)\s+/).map((x) => enByName.get(nameKey(x)));
    else ids = [enByName.get(nameKey(t))];
    if (gallery) ids = ids.map((id) => tgOf[id] || id);
    return { ids, share };
  };
  const sets = {},
    review = [],
    jpOnly = [];
  for (const row of src.bpJa) {
    if (/promotional/i.test(row.section)) continue;
    const targets = (row.part_of || row.english)
      .split(/\n|\s+\/\s+|,\s+/)
      .map((t) => t.trim())
      .filter((t) => t && !/^[—–-]$/.test(t));
    const ja = pickJa(row);
    const entry = {
      ja_ids: ja.map((j) => j.id),
      name_ja: row.ja,
      name: row.translated,
      date: row.date || ja[0]?.releaseDate || null,
      cards: row.cards,
      part: !!row.part_of,
      section: row.section,
    };
    if (targets.length === 1 && /^n\/a$/i.test(targets[0])) {
      jpOnly.push(entry);
      continue;
    }
    if (!ja.length) review.push({ reason: 'no-tcgdex-ja', name: row.translated, ja: row.ja, date: row.date });
    if (!targets.length) review.push({ reason: 'no-english-equivalent', name: row.translated, date: row.date });
    // "Trainer Galleries of Brilliant Stars, …, and Silver Tempest" applies to every listed set.
    const rowGallery = targets.some((t) => /^trainer galler/i.test(t));
    const resolved = targets.map((t) => resolve(t, rowGallery));
    const ids = resolved.flatMap((r) => r.ids);
    for (const [i, t] of targets.entries()) {
      for (const id of resolved[i].ids) {
        if (!id) {
          review.push({ reason: 'unknown-english-set', name: row.translated, english: t });
          continue;
        }
        (sets[id] ||= []).push({ ...entry, part: entry.part || !!resolved[i].share, share: resolved[i].share, split: ids.length > 1 });
      }
    }
  }
  for (const [id, manual] of Object.entries(curated.jp_manual || {})) sets[id] = manual;
  for (const list of Object.values(sets)) {
    list.sort((a, b) => String(a.date).localeCompare(String(b.date)));
    const whole = list.filter((e) => !e.part);
    for (const e of list) e.relation = e.relation || (e.part ? 'part' : e.split ? 'split' : whole.length > 1 || list.length > 1 ? 'merged' : 'direct');
  }
  return { sets, review, jpOnly };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const day = process.argv[2] || new Date().toISOString().slice(0, 10);
  const curated = JSON.parse(readFileSync(join(root, 'data/history-curated.json'), 'utf8'));
  const src = loadSources(day);
  const rows = compareDates(src, curated.name_aliases || {});
  const { sets, review, jpOnly } = buildJpMap(src, rows, curated);
  const out = {
    version: day + '-jp',
    about:
      'Japonské originály anglických edic. Vazby podle sloupce English equivalent / Part of na Bulbapedii (ověření, CC BY-NC-SA, převzata jen fakta), japonská ID, názvy a data z TCGdex (MIT).',
    sources: [
      'https://bulbapedia.bulbagarden.net/wiki/List_of_Japanese_Pok%C3%A9mon_Trading_Card_Game_expansions',
      'https://api.tcgdex.net/v2/ja/sets',
    ],
    sets,
    jp_only: jpOnly,
    review,
  };
  writeFileSync(join(root, 'data/history-jp.json'), JSON.stringify(out, null, 1) + '\n');
  const counts = Object.values(sets).flat().reduce((m, e) => ((m[e.relation] = (m[e.relation] || 0) + 1), m), {});
  console.log('EN sets with JP originals', Object.keys(sets).length, 'entries', Object.values(sets).flat().length, counts);
  console.log('review', review.length);
  for (const r of review) console.log(' ', r.reason, '|', r.name, '|', r.english || r.ja || '', '|', r.date || '');
}
