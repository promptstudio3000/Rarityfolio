// P2 · CSV import from Collectr, Dex, Cardmarket, TCGplayer or any spreadsheet.
// Columns are recognised by header names; every row is matched to a catalogue printing,
// shown in a preview, fixable by hand and committed in one transaction.
import { one, all, run, transaction, str, int, fail, albumFor, changeQuantity } from '../db.mjs';
import { register } from './routes.mjs';
import { parseCsv } from './csv.mjs';
import { cardmarketIndex, tcgplayerIndex } from './traits.mjs';
import { CONDITIONS } from './copies.mjs';

/* ---------- Columns ---------- */
const SYNONYMS = {
  name: ['name', 'card name', 'product name', 'english name', 'card', 'cardname', 'pokemon'],
  set: ['set', 'set name', 'expansion', 'exp. name', 'expansion name', 'edition', 'setname', 'group'],
  setCode: ['set code', 'exp.', 'exp', 'setcode', 'code', 'set id', 'abbreviation'],
  number: ['number', 'card number', 'collector number', 'no', 'no.', '#', 'num', 'card no', 'card #', 'nr'],
  variant: ['variant', 'variance', 'printing', 'finish', 'version', 'print', 'type'],
  foil: ['foil', 'foil?', 'is foil', 'isfoil', 'reverse', 'reverse holo'],
  qty: ['quantity', 'qty', 'amount', 'count', 'copies', 'pocet', 'počet', 'have'],
  condition: ['condition', 'card condition', 'cond', 'stav'],
  lang: ['language', 'lang', 'jazyk'],
  price: ['average cost paid', 'purchase price', 'price paid', 'cost', 'paid', 'buy price', 'price', 'cena'],
  currency: ['currency', 'měna', 'mena'],
  date: ['date added', 'date', 'added', 'acquired', 'purchase date', 'datum'],
  note: ['notes', 'note', 'comments', 'comment', 'poznámka', 'poznamka'],
  tcgplayer: ['tcgplayer id', 'tcgplayer product id', 'product id', 'productid', 'tcgplayerid'],
  cardmarket: ['idproduct', 'cardmarket id', 'cardmarket product id', 'cm id'],
  grade: ['grade', 'graded', 'grading'],
};
const norm = (s) =>
  String(s ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
export function mapColumns(header) {
  const h = header.map((x) => norm(x).replace(/\s+/g, ' '));
  const columns = {};
  for (const [field, names] of Object.entries(SYNONYMS)) {
    const i = h.findIndex((x) => names.includes(x));
    if (i >= 0 && !Object.values(columns).includes(i)) columns[field] = i;
  }
  // "Price" in a Collectr or TCGplayer export is the market price, not what was paid.
  const has = (n) => h.includes(n);
  let format = 'generic';
  if (has('portfolio name') || has('average cost paid') || has('variance')) format = 'collectr';
  else if (has('idproduct') || has('idarticle') || has('exp. name')) format = 'cardmarket';
  else if (has('tcgplayer id') || (has('product line') && has('set name'))) format = 'tcgplayer';
  else if (has('dex') || h.some((x) => x.startsWith('dex '))) format = 'dex';
  if (['collectr', 'tcgplayer'].includes(format) && !has('average cost paid') && !has('purchase price')) delete columns.price;
  return { columns, format };
}
export const defaultCurrency = (format) => ({ cardmarket: 'EUR', collectr: 'USD', tcgplayer: 'USD', dex: 'USD' })[format] || 'CZK';

/* ---------- Normalising values ---------- */
const LANGS = {
  en: 'en', english: 'en', eng: 'en', anglictina: 'en',
  ja: 'ja', jp: 'ja', japanese: 'ja', japonstina: 'ja',
  de: 'de', german: 'de', deutsch: 'de', nemcina: 'de',
  fr: 'fr', french: 'fr', francais: 'fr',
  it: 'it', italian: 'it', italiano: 'it',
  es: 'es', spanish: 'es', espanol: 'es',
  pt: 'pt', portuguese: 'pt', 'portuguese (brazil)': 'pt',
  ko: 'ko', korean: 'ko', kr: 'ko',
  zh: 'zh', chinese: 'zh', 's-chinese': 'zh', 't-chinese': 'zh', 'simplified chinese': 'zh', 'traditional chinese': 'zh',
  nl: 'nl', dutch: 'nl', pl: 'pl', polish: 'pl', ru: 'ru', russian: 'ru',
};
const ASIAN = new Set(['ja', 'ko', 'zh']);
const COND = [
  [/^(mt|mint|m|gem mint)$/, 'MT'],
  [/^(nm|near mint|nm-mt|near-mint|nm\/m)$/, 'NM'],
  [/^(ex|excellent|ex\+|lightly played\+)$/, 'EX'],
  [/^(gd|good|gd\+|very good)$/, 'GD'],
  [/^(lp|light played|lightly played|lp\+)$/, 'LP'],
  [/^(pl|played|mp|moderately played)$/, 'PL'],
  [/^(po|poor|hp|heavily played|damaged|dmg)$/, 'PO'],
];
export function condition(value) {
  const v = norm(value).replace(/\s+/g, ' ');
  if (!v) return null;
  if (CONDITIONS.includes(v.toUpperCase())) return v.toUpperCase();
  for (const [re, code] of COND) if (re.test(v)) return code;
  return null;
}
export function language(value) {
  const v = norm(value);
  return v ? LANGS[v] || LANGS[v.split(/[\s(]/)[0]] || 'xx' : null;
}
export function money(value) {
  let s = String(value ?? '').replace(/[^\d,.\-]/g, '');
  if (!s) return null;
  if (s.includes(',') && s.includes('.')) s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (s.includes(',')) s = /,\d{3}$/.test(s) && !/^0,/.test(s) ? s.replace(/,/g, '') : s.replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) && n >= 0 && n < 1e9 ? Math.round(n * 100) / 100 : null;
}
export function day(value) {
  const s = String(value ?? '').trim();
  let m;
  let y, mo, d;
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(s))) [, y, mo, d] = m;
  else if ((m = /^(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/.exec(s))) [, d, mo, y] = m;
  else if ((m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s))) [, mo, d, y] = m;
  else return null;
  const iso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const t = Date.parse(iso + 'T12:00:00Z');
  if (Number.isNaN(t) || new Date(t).toISOString().slice(0, 10) !== iso) return null;
  return iso > new Date().toISOString().slice(0, 10) ? null : iso;
}
const truthy = (v) => ['1', 'y', 'yes', 'true', 'x', 'foil', 'ano', 'reverse', 'reverse holo'].includes(norm(v));

/** Collector number key: "135/163" → "135", "TG01" → "TG1", "SWSH001" → "SWSH1". */
export function numberKey(value) {
  const s = String(value ?? '')
    .split('/')[0]
    .replace(/^#/, '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
  const m = /^([A-Z-]*?)0*(\d+)([A-Z]*)$/.exec(s);
  return m ? m[1] + m[2] + m[3] : s;
}
const nameKey = (s) =>
  norm(s)
    .replace(/[’'`]/g, '')
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]+/g, '');
const SERIES_PREFIX = /^(scarletandviolet|scarletviolet|swordandshield|swordshield|megaevolution|sunandmoon|sunmoon|pokemon)/;
/** Set name key without TCGplayer-style prefixes such as "SWSH05:" or "SV:". */
export function setKey(value) {
  const raw = norm(value).replace(/^(swsh|sv|sm|me|xy|bw|dp)[0-9.]*[a-z]?\s*[:\-–—]\s*/, '');
  return nameKey(raw).replace(/(baseset|set)$/, '');
}
function variantFromText(text) {
  const v = norm(text);
  if (!v) return null;
  if (/master\s*ball/.test(v)) return 'Master Ball';
  if (/poke\s*ball|pokeball/.test(v)) return 'Poké Ball';
  if (/energy\s*ball/.test(v)) return 'Energy Ball';
  if (/cosmos/.test(v)) return /reverse/.test(v) ? 'Cosmos Reverse' : 'Cosmos';
  if (/reverse/.test(v)) return 'Reverse';
  if (/prerelease/.test(v)) return 'Prerelease';
  if (/stamp/.test(v)) return 'Stamped';
  if (/holo|foil/.test(v)) return 'Holo';
  if (/normal|non.?holo|unlimited|regular|standard/.test(v)) return 'Normal';
  return null;
}

/* ---------- Catalogue index ---------- */
function catalogue() {
  const sets = all('SELECT id,code,name FROM sets');
  const byKey = new Map();
  const add = (k, id) => {
    if (!k) return;
    if (!byKey.has(k)) byKey.set(k, new Set());
    byKey.get(k).add(id);
  };
  for (const s of sets) {
    add('id:' + s.id.toLowerCase(), s.id);
    add('code:' + s.code.toLowerCase(), s.id);
    const k = setKey(s.name);
    add('name:' + k, s.id);
    add('name:' + k.replace(SERIES_PREFIX, ''), s.id);
  }
  // Promo sets under their marketplace names.
  for (const [alias, id] of [
    ['swordshieldpromocards', 'swshp'], ['swshpromocards', 'swshp'], ['swordandshieldpromocards', 'swshp'],
    ['scarletvioletpromocards', 'svp'], ['svpromocards', 'svp'], ['scarletandvioletpromocards', 'svp'],
    ['megaevolutionpromocards', 'mep'], ['mepromocards', 'mep'],
  ])
    if (sets.some((s) => s.id === id)) add('name:' + alias, id);
  const cards = all('SELECT id,set_id,number,name FROM cards');
  const bySetNumber = new Map(),
    byNameNumber = new Map(),
    cardById = new Map();
  for (const c of cards) {
    cardById.set(c.id, c);
    const k = c.set_id + '\u0000' + numberKey(c.number);
    if (!bySetNumber.has(k)) bySetNumber.set(k, []);
    bySetNumber.get(k).push(c);
    const n = nameKey(c.name) + '\u0000' + numberKey(c.number);
    if (!byNameNumber.has(n)) byNameNumber.set(n, []);
    byNameNumber.get(n).push(c);
  }
  const printings = new Map();
  for (const p of all("SELECT id,card_id,variant,edition FROM printings WHERE lang='en' ORDER BY rowid")) {
    if (!printings.has(p.card_id)) printings.set(p.card_id, []);
    printings.get(p.card_id).push(p);
  }
  return { byKey, bySetNumber, byNameNumber, cardById, printings };
}
function findSets(cat, r) {
  const hits = new Set();
  const take = (k) => cat.byKey.get(k)?.forEach((id) => hits.add(id));
  if (r.setCode) {
    take('code:' + norm(r.setCode));
    take('id:' + norm(r.setCode));
    const m = /^(swsh|sv|sm|me)0*(\d+(?:\.\d+)?)([a-z]*)$/.exec(norm(r.setCode).replace(/\s+/g, ''));
    if (m) for (const id of [m[1] + m[2] + m[3], m[1] + m[2].padStart(2, '0') + m[3]]) take('id:' + id);
  }
  if (r.set) {
    const code = /^(swsh|sv|sm|me)0*(\d+(?:\.\d+)?)\s*:/i.exec(String(r.set).trim());
    const k = setKey(r.set);
    if (!hits.size) {
      take('name:' + k);
      take('name:' + k.replace(SERIES_PREFIX, ''));
    }
    if (!hits.size && code) for (const id of [code[1].toLowerCase() + code[2], code[1].toLowerCase() + code[2].padStart(2, '0')]) take('id:' + id);
  }
  return [...hits];
}
function pickPrinting(cat, card, wanted) {
  const list = cat.printings.get(card.id) || [];
  if (!list.length) return { candidates: [] };
  if (wanted) {
    const exact = list.filter((p) => p.variant === wanted && !p.edition);
    if (exact.length === 1) return { printing: exact[0] };
    const any = list.filter((p) => p.variant === wanted);
    if (any.length === 1) return { printing: any[0] };
    if (any.length) return { candidates: any };
    // A holo rare has no separate "Holo" vs "Normal" choice on most marketplaces.
    if (wanted === 'Holo' || wanted === 'Normal') {
      const base = list.filter((p) => ['Normal', 'Holo'].includes(p.variant) && !p.edition);
      if (base.length === 1) return { printing: base[0], assumed: true };
    }
    return { candidates: list };
  }
  if (list.length === 1) return { printing: list[0] };
  const base = list.filter((p) => ['Normal', 'Holo'].includes(p.variant) && !p.edition);
  if (base.length === 1) return { printing: base[0], assumed: true };
  return { candidates: list };
}

/** Matches one normalised row to a printing. */
export function matchRow(cat, r) {
  const out = (status, reason, extra = {}) => ({ status, reason, ...extra });
  if (r.lang && ASIAN.has(r.lang)) return out('unmatched', 'language');
  if (r.lang === 'xx') return out('unmatched', 'language');
  if (r.tcgplayer) {
    const hit = tcgplayerIndex().get(Number(r.tcgplayer));
    if (hit) {
      const p = (cat.printings.get(hit[0]) || []).find((x) => x.variant === hit[1]);
      if (p) return out('matched', 'tcgplayer', { printing: p.id });
    }
  }
  let cards = [];
  if (r.cardmarket) cards = (cardmarketIndex().get(Number(r.cardmarket)) || []).map((id) => cat.cardById.get(id)).filter(Boolean);
  let how = cards.length ? 'cardmarket' : '';
  let sets = [];
  if (!cards.length && r.number) {
    sets = findSets(cat, r);
    for (const s of sets) cards.push(...(cat.bySetNumber.get(s + '\u0000' + numberKey(r.number)) || []));
    how = sets.length ? 'set' : '';
    if (cards.length > 1 && r.name) {
      const named = cards.filter((c) => nameKey(c.name) === nameKey(r.name));
      if (named.length) cards = named;
    }
    if (!cards.length && r.name) {
      cards = cat.byNameNumber.get(nameKey(r.name) + '\u0000' + numberKey(r.number)) || [];
      how = 'name';
    }
  }
  if (!cards.length) return out('unmatched', !r.number ? 'number' : sets.length ? 'card' : 'set');
  if (cards.length > 1) {
    const candidates = cards.flatMap((c) => cat.printings.get(c.id) || []).slice(0, 12);
    return out('ambiguous', 'card', { candidates: candidates.map((p) => p.id) });
  }
  const card = cards[0];
  if (r.name && how !== 'name') {
    const a = nameKey(card.name),
      b = nameKey(r.name);
    if (a !== b && !a.includes(b) && !b.includes(a))
      return out('ambiguous', 'name', { candidates: (cat.printings.get(card.id) || []).map((p) => p.id) });
  }
  const wanted = variantFromText(r.variant) || (r.foil ? 'Reverse' : null);
  // A variant the importer does not understand needs a human choice, never a guess.
  if (r.variant && !variantFromText(r.variant) && (cat.printings.get(card.id) || []).length > 1)
    return out('ambiguous', 'variant', { candidates: (cat.printings.get(card.id) || []).map((p) => p.id) });
  let pick = pickPrinting(cat, card, wanted);
  if (!pick.printing && r.foil && wanted === 'Reverse') pick = pickPrinting(cat, card, 'Holo');
  if (pick.printing) return out('matched', pick.assumed ? 'assumed_variant' : how || 'set', { printing: pick.printing.id });
  return out('ambiguous', 'variant', { candidates: (pick.candidates || []).map((p) => p.id) });
}

/** Reads one CSV row into normalised fields using the detected columns. */
export function normalise(cells, columns) {
  const get = (f) => (columns[f] == null ? '' : String(cells[columns[f]] ?? '').trim());
  const qtyRaw = get('qty');
  const qty = qtyRaw === '' ? 1 : Math.trunc(Number(qtyRaw.replace(/\s/g, '').replace(',', '.')));
  return {
    name: get('name').slice(0, 200),
    set: get('set').slice(0, 200),
    setCode: get('setCode').slice(0, 40),
    number: get('number').slice(0, 40),
    variant: get('variant').slice(0, 80),
    foil: truthy(get('foil')),
    qty: Number.isSafeInteger(qty) ? qty : NaN,
    condition: condition(get('condition')),
    conditionRaw: get('condition').slice(0, 40),
    lang: language(get('lang')),
    price: money(get('price')),
    currency: ['CZK', 'EUR', 'USD'].includes(get('currency').toUpperCase()) ? get('currency').toUpperCase() : null,
    date: day(get('date')),
    note: [get('note'), get('grade') ? 'Grade: ' + get('grade') : ''].filter(Boolean).join(' · ').slice(0, 1000),
    tcgplayer: /^\d{3,9}$/.test(get('tcgplayer')) ? get('tcgplayer') : '',
    cardmarket: /^\d{3,9}$/.test(get('cardmarket')) ? get('cardmarket') : '',
  };
}

/* ---------- Import lifecycle ---------- */
function ownImport(u, id) {
  const imp = one('SELECT * FROM user_imports WHERE id=? AND user_id=?', int(Number(id), 1, Number.MAX_SAFE_INTEGER), u);
  if (!imp) fail('import_not_found', 404);
  return imp;
}
export function addImportText(u, b) {
  const text = str(b.text, 4500000);
  const parsed = parseCsv(text, { maxRows: 20000 });
  return transaction(() => {
    let imp;
    if (b.id) {
      imp = ownImport(u, b.id);
      if (imp.state !== 'preview') fail('import_closed', 409);
    } else {
      if (one("SELECT count(*) n FROM user_imports WHERE user_id=? AND state='preview'", u).n >= 5) {
        run("UPDATE user_imports SET state='cancelled' WHERE user_id=? AND state='preview' AND id=(SELECT min(id) FROM user_imports WHERE user_id=? AND state='preview')", u, u);
      }
      const { columns, format } = mapColumns(parsed.header);
      if (columns.name == null && columns.number == null && columns.tcgplayer == null && columns.cardmarket == null) fail('unknown_columns', 400);
      const id = run(
        'INSERT INTO user_imports(user_id,format,filename,columns,header) VALUES(?,?,?,?,?)',
        u,
        format,
        str(b.filename || '', 200, false),
        JSON.stringify(columns),
        JSON.stringify(parsed.header.slice(0, 60)),
      ).lastInsertRowid;
      imp = one('SELECT * FROM user_imports WHERE id=?', id);
    }
    const columns = JSON.parse(imp.columns);
    const start = one('SELECT coalesce(max(n),0) n FROM user_import_rows WHERE import_id=?', imp.id).n;
    if (start + parsed.rows.length > 20000) fail('too_many_rows', 413);
    const cat = catalogue();
    const insert = (n, r, m) =>
      run(
        'INSERT INTO user_import_rows(import_id,n,raw,status,reason,printing_id,candidates,qty) VALUES(?,?,?,?,?,?,?,?)',
        imp.id,
        n,
        JSON.stringify(r),
        m.status,
        m.reason,
        m.printing || null,
        JSON.stringify(m.candidates || []),
        Number.isFinite(r.qty) ? Math.max(0, Math.min(r.qty, 9999)) : 0,
      );
    parsed.rows.forEach((cells, i) => {
      const r = normalise(cells, columns);
      let m;
      if (!Number.isFinite(r.qty) || r.qty < 1 || r.qty > 9999) m = { status: 'skipped', reason: 'quantity' };
      else m = matchRow(cat, r);
      insert(start + i + 1, r, m);
    });
    return importView(u, imp.id);
  });
}
const LABEL_SQL = `SELECT p.id,p.variant,p.edition,c.id card_id,c.name,c.number,s.code set_code,s.name set_name
  FROM printings p JOIN cards c ON c.id=p.card_id JOIN sets s ON s.id=c.set_id WHERE p.id=?`;
export function importView(u, id, q = {}) {
  const imp = ownImport(u, id);
  const counts = Object.fromEntries(
    all('SELECT status,count(*) n,coalesce(sum(qty),0) copies FROM user_import_rows WHERE import_id=? GROUP BY status', imp.id).map((r) => [r.status, { rows: r.n, copies: r.copies }]),
  );
  const status = ['matched', 'ambiguous', 'unmatched', 'skipped'].includes(q.status) ? q.status : null;
  const page = Math.max(1, Math.min(1000, Number(q.page) || 1));
  const filter = status ? 'status=?' : "status IN ('ambiguous','unmatched')";
  const rows = all(
    `SELECT n,raw,status,reason,printing_id,candidates,qty FROM user_import_rows WHERE import_id=? AND ${filter} ORDER BY n LIMIT 50 OFFSET ?`,
    imp.id,
    ...(status ? [status] : []),
    (page - 1) * 50,
  ).map((r) => ({
    ...r,
    raw: JSON.parse(r.raw),
    printing: r.printing_id ? one(LABEL_SQL, r.printing_id) : null,
    candidates: JSON.parse(r.candidates).map((p) => one(LABEL_SQL, p)).filter(Boolean),
  }));
  return {
    id: imp.id,
    format: imp.format,
    filename: imp.filename,
    state: imp.state,
    created: imp.created,
    columns: JSON.parse(imp.columns),
    header: JSON.parse(imp.header || '[]'),
    currency: defaultCurrency(imp.format),
    counts,
    report: imp.report ? JSON.parse(imp.report) : null,
    status,
    page,
    rows,
  };
}
function resolveRow(u, b) {
  const imp = ownImport(u, b.id);
  if (imp.state !== 'preview') fail('import_closed', 409);
  const n = int(Number(b.n), 1, 100000);
  const row = one('SELECT * FROM user_import_rows WHERE import_id=? AND n=?', imp.id, n);
  if (!row) fail('row_not_found', 404);
  if (b.printing == null || b.printing === '') {
    run("UPDATE user_import_rows SET status='skipped',reason='by_user',printing_id=NULL WHERE import_id=? AND n=?", imp.id, n);
  } else {
    const p = str(b.printing, 500);
    if (!one('SELECT id FROM printings WHERE id=?', p)) fail('printing_not_found', 404);
    if (row.qty < 1) fail('invalid_quantity');
    run("UPDATE user_import_rows SET status='matched',reason='by_user',printing_id=? WHERE import_id=? AND n=?", p, imp.id, n);
  }
  return { ok: true };
}
function commitImport(u, b) {
  return transaction(() => {
    const imp = ownImport(u, b.id);
    if (imp.state !== 'preview') fail('import_closed', 409);
    let album;
    if (b.album) album = albumFor(u, int(Number(b.album), 1, Number.MAX_SAFE_INTEGER));
    else {
      const base = str(b.albumName || `Import ${imp.format} ${new Date().toISOString().slice(0, 10)}`, 70);
      let name = base;
      for (let i = 2; one('SELECT id FROM albums WHERE user_id=? AND name=?', u, name); i++) name = `${base} (${i})`.slice(0, 70);
      album = Number(run('INSERT INTO albums(user_id,name) VALUES(?,?)', u, name).lastInsertRowid);
    }
    const currency = ['CZK', 'EUR', 'USD'].includes(b.currency) ? b.currency : defaultCurrency(imp.format);
    const rows = all("SELECT * FROM user_import_rows WHERE import_id=? AND status='matched' ORDER BY n", imp.id);
    let copies = 0,
      described = 0;
    for (const row of rows) {
      const r = JSON.parse(row.raw);
      changeQuantity(u, row.printing_id, album, row.qty);
      copies += row.qty;
      const lang = r.lang && r.lang !== 'en' ? r.lang : null;
      const has = r.condition || lang || r.price != null || r.date || r.note;
      if (!has) continue;
      for (let i = 0; i < Math.min(row.qty, 500); i++) {
        run(
          `INSERT INTO copies(user_id,printing_id,album_id,condition,lang,price_amount,price_currency,acquired,origin,origin_note,note)
           VALUES(?,?,?,?,?,?,?,?,?,?,?)`,
          u,
          row.printing_id,
          album,
          r.condition,
          lang,
          r.price,
          r.price == null ? null : r.currency || currency,
          r.date,
          null,
          'Import ' + imp.format,
          r.note || null,
        );
        described++;
      }
    }
    const report = { album, rows: rows.length, copies, described };
    run("UPDATE user_imports SET state='committed',committed=CURRENT_TIMESTAMP,album_id=?,report=? WHERE id=?", album, JSON.stringify(report), imp.id);
    return report;
  });
}

register({
  'POST import': { auth: 'user', fn: ({ u, b }) => addImportText(u, b) },
  'GET import': { auth: 'user', fn: ({ u, q }) => importView(u, q.id, q) },
  'GET imports': {
    auth: 'user',
    fn: ({ u }) =>
      all(
        `SELECT i.id,i.format,i.filename,i.state,i.created,i.report,(SELECT count(*) FROM user_import_rows r WHERE r.import_id=i.id) rows
         FROM user_imports i WHERE i.user_id=? AND i.state!='cancelled' ORDER BY i.id DESC LIMIT 20`,
        u,
      ).map((i) => ({ ...i, report: i.report ? JSON.parse(i.report) : null })),
  },
  'POST import-resolve': { auth: 'user', fn: ({ u, b }) => resolveRow(u, b) },
  'POST import-commit': { auth: 'user', fn: ({ u, b }) => commitImport(u, b) },
  'POST import-cancel': {
    auth: 'user',
    fn: ({ u, b }) => {
      const imp = ownImport(u, b.id);
      if (imp.state === 'preview') run("UPDATE user_imports SET state='cancelled' WHERE id=?", imp.id);
      return { ok: true };
    },
  },
});
