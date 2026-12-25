// MARC 21 as national libraries hand it out in XML (the "slim" schema, with or without a
// namespace prefix): just enough reading to take a book's title, people, publisher, year, pages,
// edition and series out of one record. Used by the lookup of a book by ISBN (server/isbn.mjs).

const ENTITY = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, n) => {
    if (n[0] !== '#') return ENTITY[n.toLowerCase()] ?? m;
    const code = n[1] === 'x' || n[1] === 'X' ? parseInt(n.slice(2), 16) : parseInt(n.slice(1), 10);
    return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
  });
// Catalogues mark the article a title is not filed under ("¬Der¬ kleine Hobbit", or the control
// characters 0x98 and 0x9C around it): the title reads without the marks.
const clean = (s) => decode(s).replace(/[\u0098\u009c\u00ac]/g, '').replace(/\s+/g, ' ').trim();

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

const field = (rec, tag, test) => rec.fields.find((f) => f.tag === tag && (!test || test(f)));
const sub = (f, code) => f?.subs.find((s) => s[0] === code)?.[1] ?? null;
// Cataloguing rules end a part with the sign that opens the next one ("Title /", "Praha :").
const trim = (s) => (s ? s.replace(/\s*[/:;,=]+\s*$/, '').replace(/^\[(.*)\]$/, '$1').trim() || null : null);
/** "Tolkien, J. R. R." → "J. R. R. Tolkien"; a name without a comma stays. */
const person = (s) => {
  const v = trim(s);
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
  const pages = sub(field(rec, '300'), 'a')?.match(/(\d{1,5})\s*(?:s\b|S\b|stran|p\b|pages|Seiten|Bl\b)/)?.[1];
  const series = field(rec, '490');
  const no = trim(sub(series, 'v'));
  return {
    title,
    authors: authors.slice(0, 5),
    publisher: trim(sub(pub, 'b'))?.slice(0, 120) ?? null,
    year: yearIn(sub(pub, 'c')) ?? yearIn((rec.control['008'] || '').slice(7, 11)),
    pages: pages ? Number(pages) : null,
    edition: trim(sub(field(rec, '250'), 'a'))?.slice(0, 120) ?? null,
    series: series ? [trim(sub(series, 'a')), no].filter(Boolean).join(' ').slice(0, 120) || null : null,
    cover: null,
    url: null,
  };
}
