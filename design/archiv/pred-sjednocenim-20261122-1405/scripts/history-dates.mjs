// Cross-checks English release dates of the History timeline (HISTORIE-plan.md §5.3, step 3).
//   node scripts/history-dates.mjs [day] [--json file]
// Reads the snapshot written by history-sources.mjs and compares TCGdex with pokemon-tcg-data,
// Bulbapedia and, from 2017, Pokémon Press. Prints a Markdown report and writes the per-source
// dates to data/history/dates.json. Only dates and matched names are kept there, so the build
// and the tests run without the private reference copies in runtime/.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const months = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];

/** "November 14, 2025" → "2025-11-14"; null when the text holds no full date. */
export function isoDate(text) {
  const m = /([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})/.exec(text || '');
  const month = m && months.indexOf(m[1].toLowerCase()) + 1;
  return month ? m[3] + '-' + String(month).padStart(2, '0') + '-' + m[2].padStart(2, '0') : null;
}

/** Names that differ only in prefixes, punctuation or accents compare equal. */
export function nameKey(name) {
  return String(name || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/^pokemon tcg:\s*/, '')
    .replace(/^(mega evolution|scarlet & violet|sword & shield|sun & moon|xy|black & white)\s*[—–-]\s*/, '')
    .replace(/^ex\s+/, '')
    .replace(/\s*\(tcg\)$/, '')
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '');
}

const cleanWiki = (v) =>
  v
    .replace(/<ref[^>]*\/>|<ref[^>]*>[\s\S]*?<\/ref>/g, '')
    .replace(/\{\{(?:tcg|TCG)\|([^}|]+)(?:\|([^}]+))?\}\}/g, (_, a, b) => b || a)
    .replace(/\[\[File:[^\]]*\]\]/gi, '')
    .replace(/\[\[(?:[^\]|]+\|)?([^\]]+)\]\]/g, '$1')
    .replace(/\{\{tt\|([^}|]+)(?:\|[^}]*)?\}\}/gi, '$1')
    .replace(/\{\{[^}]*\}\}/g, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .trim();

/** Rows of every wikitable in a Bulbapedia expansion list, tagged with their section. */
export function wikiRows(wikitext) {
  const rows = [];
  let section = '',
    head = [],
    row = null,
    carry = []; // [column] = { text, left } for cells spanning several rows
  const flush = () => {
    if (row && row.length) {
      const cells = [];
      let src = 0;
      for (let col = 0; col < Math.max(head.length, row.length); col++) {
        const span = carry[col];
        if (span?.left > 0 && !span.fresh) {
          cells[col] = span.text;
          span.left--;
          continue;
        }
        const cell = row[src++];
        if (cell === undefined) break;
        cells[col] = cell.text;
        if (cell.rowspan > 1) carry[col] = { text: cell.text, left: cell.rowspan - 1, fresh: true };
      }
      for (const span of carry) if (span) span.fresh = false;
      rows.push({ section, cells: Object.fromEntries(head.map((h, i) => [h, cells[i] ?? ''])) });
    }
    row = null;
  };
  const cell = (raw) => {
    const attr = /^\s*((?:[a-z-]+\s*=\s*(?:"[^"]*"|[^\s|]+)\s*)+)\|(?!\|)/i.exec(raw);
    const rowspan = Number(/rowspan\s*=\s*"?(\d+)/i.exec(attr?.[1] || '')?.[1] || 1);
    return { text: cleanWiki(attr ? raw.slice(attr[0].length) : raw), rowspan };
  };
  for (const line of wikitext.split('\n')) {
    const h = /^={2,4}\s*(.+?)\s*={2,4}$/.exec(line);
    if (h) {
      flush();
      section = cleanWiki(h[1]);
      continue;
    }
    if (line.startsWith('{|')) {
      head = [];
      carry = [];
    } else if (line.startsWith('|}')) flush();
    else if (line.startsWith('|-')) {
      flush();
      row = [];
    } else if (line.startsWith('!')) head.push(cell(line.slice(1)).text.split('|').pop().trim());
    else if (line.startsWith('|') && row) row.push(cell(line.slice(1)));
  }
  flush();
  return rows;
}

const pick = (cells, re) => Object.entries(cells).find(([k]) => re.test(k))?.[1] ?? '';

/** English Bulbapedia list → [{ name, abb, date, section, kind }]. */
export function bulbapediaEnglish(wikitext) {
  return wikiRows(wikitext)
    .map(({ section, cells }) => {
      const name = pick(cells, /^name/i).split('\n')[0].trim();
      return {
        name,
        abb: pick(cells, /abb/i).trim(),
        date: isoDate(pick(cells, /release/i)),
        type: pick(cells, /^type/i),
        section,
      };
    })
    .filter((r) => r.name);
}

/** Japanese Bulbapedia list → [{ ja, translated, english, part_of, cards, date, section }]. */
export function bulbapediaJapanese(wikitext) {
  return wikiRows(wikitext)
    .map(({ section, cells }) => {
      const [ja = '', translated = ''] = pick(cells, /japanese name/i).split('\n').map((s) => s.trim());
      const english = pick(cells, /english/i).trim();
      const part = /part of\s+(.+)/i.exec(english);
      return {
        ja,
        translated,
        english: part ? '' : english,
        part_of: part ? part[1].trim() : '',
        cards: pick(cells, /cards/i).split('\n')[0].trim(),
        date: isoDate(pick(cells, /release/i)),
        section,
      };
    })
    .filter((r) => r.ja || r.translated);
}

/** Pokémon Press schedule pages → [{ name, date, url }] of TCG items. */
export function pressItems(html) {
  const out = [];
  const re = /<a class="prod-name" href="([^"]+)">([^<]+)<\/a>[\s\S]*?<td class="td-date">\s*([^<]+?)\s*<\/td>/g;
  for (let m; (m = re.exec(html)); ) {
    const name = m[2].replace(/&#(\d+);/g, (_, c) => String.fromCodePoint(+c)).replace(/&amp;/g, '&');
    if (/^Pokémon TCG:/.test(name)) out.push({ name, date: isoDate(m[3]), url: 'https://press.pokemon.com' + m[1] });
  }
  return out;
}

export function loadSources(day) {
  const shipped = join(root, 'data/history/sources', day),
    reference = join(root, 'runtime/history-sources', day);
  const gz = (dir, f) => gunzipSync(readFileSync(join(dir, f))).toString('utf8');
  const press = [];
  for (let page = 1; existsSync(join(reference, 'press-schedule-' + page + '.html.gz')); page++)
    press.push(...pressItems(gz(reference, 'press-schedule-' + page + '.html.gz')));
  return {
    tcgdex: JSON.parse(gz(shipped, 'tcgdex-graphql-en.json.gz')).data.sets.filter((s) => s.serie?.id !== 'tcgp'),
    tcgdexJa: JSON.parse(gz(shipped, 'tcgdex-graphql-ja.json.gz')).data.sets,
    details: JSON.parse(gz(shipped, 'tcgdex-sets-en.json.gz')),
    ptcg: JSON.parse(gz(reference, 'pokemon-tcg-data-sets-en.json.gz')),
    bpEn: bulbapediaEnglish(JSON.parse(gz(reference, 'bulbapedia-en-expansions.json.gz')).parse.wikitext),
    bpJa: bulbapediaJapanese(JSON.parse(gz(reference, 'bulbapedia-ja-expansions.json.gz')).parse.wikitext),
    press,
  };
}

/** One row per TCGdex set with the date of every source that could be matched. */
export function compareDates(src, aliases = {}) {
  const used = { ptcg: new Set(), bp: new Set(), press: new Set() };
  const byKey = (list, key) => {
    const m = new Map();
    for (const x of list) for (const k of key(x)) if (k && !m.has(k)) m.set(k, x);
    return m;
  };
  const ptcgByCode = byKey(src.ptcg, (p) => [p.ptcgoCode && 'code:' + p.ptcgoCode.toUpperCase()]);
  const ptcgByName = byKey(src.ptcg, (p) => ['name:' + nameKey(p.name)]);
  const bpByAbb = byKey(src.bpEn, (b) => [b.abb && 'code:' + b.abb.toUpperCase()]);
  const bpByName = byKey(src.bpEn, (b) => ['name:' + nameKey(b.name)]);
  const pressByName = byKey(src.press, (p) => ['name:' + nameKey(p.name)]);
  return src.tcgdex.map((s) => {
    const d = src.details[s.id] || {};
    const codes = [d.abbreviation?.official, s.tcgOnline].filter(Boolean).map((c) => 'code:' + c.toUpperCase());
    const names = [s.name, ...(aliases[s.id] || [])].map((n) => 'name:' + nameKey(n));
    // Name first, code second. A match more than a year away is a different set that shares a
    // code (TCGdex gives Team Rocket Returns the old Team Rocket code, for example).
    const near = (x, date) => !x || !s.releaseDate || !date || Math.abs(Date.parse(date.replace(/\//g, '-')) - Date.parse(s.releaseDate)) < 400 * 864e5;
    const find = (byCode, byName, dateOf) =>
      [...names.map((n) => byName.get(n)), ...codes.map((c) => byCode?.get(c))].find((x) => x && near(x, dateOf(x)));
    const p = find(ptcgByCode, ptcgByName, (x) => x.releaseDate),
      b = find(bpByAbb, bpByName, (x) => x.date),
      pr = find(null, pressByName, (x) => x.date);
    if (p) used.ptcg.add(p);
    if (b) used.bp.add(b);
    if (pr) used.press.add(pr);
    const dates = {
      tcgdex: s.releaseDate || null,
      ptcg: p?.releaseDate ? p.releaseDate.replace(/\//g, '-') : null,
      bulbapedia: b?.date || null,
      press: pr?.date || null,
    };
    // A 1st-of-month date is a placeholder when another source gives an exact day within 40 days.
    const exact = Object.values(dates).filter((v) => v && !/-01$/.test(v));
    const close = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) <= 40 * 864e5;
    const votes = new Map();
    for (const [source, v] of Object.entries(dates)) {
      if (!v || (/-01$/.test(v) && exact.some((x) => close(x, v)))) continue;
      if (!votes.has(v)) votes.set(v, []);
      votes.get(v).push(source);
    }
    const ranked = [...votes].sort((a, b) => b[1].length - a[1].length);
    const placeholders = Object.values(dates).filter(Boolean).length > ranked.reduce((n, [, s]) => n + s.length, 0);
    let status, date;
    if (ranked.length === 0) [status, date] = ['missing', null];
    else if (ranked.length === 1) [status, date] = [ranked[0][1].length > 1 ? 'agree' : placeholders ? 'resolved' : 'single', ranked[0][0]];
    else if (ranked[0][1].length >= 2 && ranked[0][1].length > ranked[1][1].length) [status, date] = ['majority', ranked[0][0]];
    else [status, date] = ['conflict', null];
    return {
      id: s.id,
      name: s.name,
      serie: s.serie?.id,
      code: d.abbreviation?.official || s.tcgOnline || '',
      dates,
      date,
      status,
      votes: Object.fromEntries(ranked),
      matched: { ptcg: p?.id || null, bulbapedia: b?.name || null, press: pr?.url || null },
    };
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const day = args.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a)) || new Date().toISOString().slice(0, 10);
  const jsonOut = args.includes('--json') ? args[args.indexOf('--json') + 1] : null;
  const curatedPath = join(root, 'data/history-curated.json');
  const curated = existsSync(curatedPath) ? JSON.parse(readFileSync(curatedPath, 'utf8')) : {};
  const src = loadSources(day);
  const rows = compareDates(src, curated.name_aliases || {});
  const count = (st) => rows.filter((r) => r.status === st).length;
  const lines = [
    '| ID | Edice | TCGdex | pokemon-tcg-data | Bulbapedia | Press | Stav | Datum |',
    '|---|---|---|---|---|---|---|---|',
    ...rows
      .filter((r) => !['agree', 'single'].includes(r.status) || (r.date && r.date !== r.dates.tcgdex))
      .map((r) => '| ' + [r.id, r.name, r.dates.tcgdex, r.dates.ptcg, r.dates.bulbapedia, r.dates.press, r.status, r.date].map((v) => v || '–').join(' | ') + ' |'),
  ];
  console.log(['agree', 'single', 'resolved', 'majority', 'conflict', 'missing'].map((st) => st + ' ' + count(st)).join(', '), 'of', rows.length);
  console.log(lines.join('\n'));
  const sources = {
    tcgdex: 'https://api.tcgdex.net/v2/en/sets/',
    ptcg: 'https://github.com/PokemonTCG/pokemon-tcg-data/blob/master/sets/en.json',
    bulbapedia: 'https://bulbapedia.bulbagarden.net/wiki/List_of_Pok%C3%A9mon_Trading_Card_Game_expansions',
    press: 'https://press.pokemon.com/en/Items/Schedule/Pokemon-Trading-Card-Game',
  };
  writeFileSync(join(root, 'data/history/dates.json'), JSON.stringify({ day, sources, rows }, null, 1) + '\n');
  if (jsonOut) writeFileSync(jsonOut, JSON.stringify({ day, rows, bpEn: src.bpEn, press: src.press }, null, 1));
}
