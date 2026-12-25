// MARC as national libraries hand it out: MARC 21 in XML (the "slim" schema, with or without a
// namespace prefix), MARC 21 in JSON (the Polish National Library) and UNIMARC in XML (the French
// one). Just enough reading to take a book's title, people, publisher, year, pages, edition and
// series out of one record. Used by the lookup of a book by ISBN (server/isbn.mjs).

const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, n) => {
    if (n[0] !== '#') return ENTITY[n.toLowerCase()] ?? m;
    const code = n[1] === 'x' || n[1] === 'X' ? parseInt(n.slice(2), 16) : parseInt(n.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
  });
// Catalogues mark the article a title is not filed under ("¬Der¬ kleine Hobbit", or the control
// characters 0x98 and 0x9C, in UNIMARC 0x88 and 0x89, around it): the title reads without the marks.
const plain = (s) => s.replace(/[\u0088\u0089\u0098\u009c\u00ac]/g, '').replace(/\s+/g, ' ').trim();
const clean = (s) => plain(decode(s));

/** Every <record> of an XML answer as { control: {tag: text}, fields: [{ tag, ind1, ind2, subs: [[code, text]] }] }. */
export function marcRecords(xml) {
  const out = [];
  const src = String(xml || '');
  // A record may sit inside another element called record (SRU wraps it): the inner one has the fields.
  for (const m of src.matchAll(/<(?:\w+:)?record\b[^>]*>((?:(?!<(?:\w+:)?record\b)[\s\S])*?)<\/(?:\w+:)?record>/g)) {
    const body = m[1];
    if (!/<(?:\w+:)?(?:datafield|controlfield)\b/.test(body)) continue;
    const control = {};
    for (const c of body.matchAll(/<(?:\w+:)?controlfield\b[^>]*\btag="(\w{3})"[^>]*>([\s\S]*?)<\/(?:\w+:)?controlfield>/g)) control[c[1]] ??= decode(c[2]);
    const fields = [];
    for (const d of body.matchAll(/<(?:\w+:)?datafield\b([^>]*)>([\s\S]*?)<\/(?:\w+:)?datafield>/g)) {
      const attr = (name) => d[1].match(new RegExp('\\b' + name + '="([^"]*)"'))?.[1] ?? '';
      const subs = [];
      for (const s of d[2].matchAll(/<(?:\w+:)?subfield\b[^>]*\bcode="([^"])"[^>]*>([\s\S]*?)<\/(?:\w+:)?subfield>/g)) {
        const v = clean(s[2]);
        if (v) subs.push([s[1], v]);
      }
      if (subs.length) fields.push({ tag: attr('tag'), ind1: attr('ind1'), ind2: attr('ind2'), subs });
    }
    out.push({ control, fields });
  }
  return out;
}

/** A record in MARC-in-JSON ({ fields: [{ tag: text | { ind1, ind2, subfields: [{ code: text }] } }] }) in the shape marcRecords gives. */
export function marcFromJson(marc) {
  const control = {};
  const fields = [];
  for (const entry of Array.isArray(marc?.fields) ? marc.fields : []) {
    for (const [tag, v] of Object.entries(entry && typeof entry === 'object' ? entry : {})) {
      if (typeof v === 'string') control[tag] ??= v;
      else if (v && Array.isArray(v.subfields)) {
        const subs = [];
        for (const s of v.subfields) {
          for (const [code, text] of Object.entries(s && typeof s === 'object' ? s : {})) {
            const t = typeof text === 'string' ? plain(text) : '';
            if (t) subs.push([code, t]);
          }
        }
        if (subs.length) fields.push({ tag, ind1: typeof v.ind1 === 'string' ? v.ind1 : '', ind2: typeof v.ind2 === 'string' ? v.ind2 : '', subs });
      }
    }
  }
  return { control, fields };
}

const field = (rec, tag, test) => rec.fields.find((f) => f.tag === tag && (!test || test(f)));
const sub = (f, code) => f?.subs.find((s) => s[0] === code)?.[1] ?? null;
// Cataloguing rules end a part with the sign that opens the next one ("Title /", "Praha :").
const trim = (s) => (s ? s.replace(/\s*[/:;,=]+\s*$/, '').replace(/^\[(.*)\]$/, '$1').trim() || null : null);
/** "Tolkien, J. R. R." → "J. R. R. Tolkien"; a name without a comma stays. A full stop that only ends the field goes ("Galster, Jan."), the one of an initial stays. */
const person = (s) => {
  const v = trim(s)?.replace(/(\p{Ll}{2})\.$/u, '$1');
  if (!v) return null;
  const m = v.match(/^([^,]+),\s*(.+)$/);
  return m ? m[2].trim() + ' ' + m[1].trim() : v;
};
const yearIn = (s) => {
  const m = typeof s === 'string' && s.match(/\b(1[4-9]\d\d|20\d\d)\b/);
  return m ? Number(m[1]) : null;
};

/** The parts of one MARC record a collection of books uses, shaped like tidyEdition (server/isbn.mjs). */
export function tidyMarcBook(rec) {
  const t = field(rec, '245');
  const main = trim(sub(t, 'a'));
  if (!main) return null;
  const rest = trim(sub(t, 'b'));
  const part = [trim(sub(t, 'n')), trim(sub(t, 'p'))].filter(Boolean).join(' ');
  const title = [main + (rest ? ': ' + rest : ''), part].filter(Boolean).join('. ').slice(0, 200);
  // The author first, then whoever else is entered as an author (not translators or illustrators).
  const authors = [];
  const add = (f) => {
    const n = person(sub(f, 'a'));
    if (n && !authors.includes(n)) authors.push(n.slice(0, 120));
  };
  const first = field(rec, '100');
  if (first) add(first);
  for (const f of rec.fields) if (f.tag === '700' && f.subs.some((s) => s[0] === '4' && s[1] === 'aut')) add(f);
  const pub = field(rec, '264', (f) => f.ind2 === '1') || field(rec, '260') || field(rec, '264');
  // "333 S.", "254 stran", and with unnumbered pages after the count: "330, [6] stron", "356, [1] s.".
  const pages = sub(field(rec, '300'), 'a')?.match(/(\d{1,5})(?:\s*,\s*\[\d+\])?\s*(?:s\b|S\b|stran|stron|p\b|pages|Seiten|Bl\b)/)?.[1];
  const series = field(rec, '490');
  const no = trim(sub(series, 'v'));
  return {
    title,
    authors: authors.slice(0, 5),
    // Some catalogues write the publisher's name in quotation marks ('"Comer"').
    publisher: trim(sub(pub, 'b'))?.replace(/^["„“](.+)["”“]$/, '$1').slice(0, 120) ?? null,
    year: yearIn(sub(pub, 'c')) ?? yearIn((rec.control['008'] || '').slice(7, 11)),
    pages: pages ? Number(pages) : null,
    edition: trim(sub(field(rec, '250'), 'a'))?.slice(0, 120) ?? null,
    // "Wiedźmin / Andrzej Sapkowski": the name of the series ends where who made it begins.
    series: series ? [trim(sub(series, 'a')?.replace(/\s+\/\s+.*$/, '')), no].filter(Boolean).join(' ').slice(0, 120) || null : null,
    cover: null,
    url: null,
  };
}

/**
 * The same parts out of a UNIMARC record, shaped like tidyMarcBook. UNIMARC keeps the title in
 * 200, the people in 700 and 701 (surname and forename apart), the publisher in 210 or 214, the
 * pages in 215, the edition in 205 and the series in 225.
 */
export function tidyUnimarcBook(rec) {
  const t = field(rec, '200');
  const main = trim(sub(t, 'a'));
  if (!main) return null;
  const rest = trim(sub(t, 'e'));
  const part = [trim(sub(t, 'h')), trim(sub(t, 'i'))].filter(Boolean).join(' ');
  const title = [main + (rest ? ': ' + rest : ''), part].filter(Boolean).join('. ').slice(0, 200);
  // 700 is the author the book is entered under; 701 another author, unless its role says otherwise
  // (070 is "author"; translators, illustrators and writers of prefaces sit in 702).
  const authors = [];
  for (const f of rec.fields) {
    if (f.tag !== '700' && f.tag !== '701') continue;
    const role = sub(f, '4');
    if (f.tag === '701' && role && role !== '070') continue;
    const n = [trim(sub(f, 'b')), trim(sub(f, 'a'))].filter(Boolean).join(' ');
    if (n && !authors.includes(n)) authors.push(n.slice(0, 120));
  }
  const pub = field(rec, '214', (f) => f.ind2 === '0') || field(rec, '210') || field(rec, '214');
  const pages = sub(field(rec, '215'), 'a')?.match(/(\d{1,5})\s*(?:p\b|pages)/)?.[1];
  const series = field(rec, '225');
  const no = trim(sub(series, 'v'));
  return {
    title,
    authors: authors.slice(0, 5),
    publisher: trim(sub(pub, 'c'))?.slice(0, 120) ?? null,
    // 100 $a holds the date the record was made and then the year of the book ("20070503d2007…").
    year: yearIn(sub(pub, 'd')) ?? yearIn((sub(field(rec, '100'), 'a') || '').slice(9, 13)),
    pages: pages ? Number(pages) : null,
    edition: trim(sub(field(rec, '205'), 'a'))?.slice(0, 120) ?? null,
    series: series ? [trim(sub(series, 'a')), no].filter(Boolean).join(' ').slice(0, 120) || null : null,
    cover: null,
    url: null,
  };
}
