// RFC 4180 CSV parsing with BOM handling and delimiter detection (comma, semicolon, tab).

/** Picks the delimiter that splits the header line (outside quotes) into most fields. */
export function detectDelimiter(text) {
  const line = firstLine(text);
  let best = ',',
    bestCount = -1;
  for (const d of [',', ';', '\t', '|']) {
    let n = 0,
      quoted = false;
    for (const ch of line) {
      if (ch === '"') quoted = !quoted;
      else if (!quoted && ch === d) n++;
    }
    if (n > bestCount) {
      best = d;
      bestCount = n;
    }
  }
  return best;
}
function firstLine(text) {
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') quoted = !quoted;
    else if (!quoted && (ch === '\n' || ch === '\r')) return text.slice(0, i);
  }
  return text;
}

/** Parses CSV text into { header, rows, delimiter }. Rows are arrays of strings. */
export function parseCsv(text, { maxRows = 50000 } = {}) {
  if (typeof text !== 'string') throw Object.assign(new Error('invalid_csv'), { status: 400 });
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  // Excel's "sep=," hint (Dragon Shield exports start with it) names the delimiter.
  const hint = /^sep=([,;\t|])[ \t]*\r?\n/i.exec(text);
  if (hint) text = text.slice(hint[0].length);
  const delimiter = hint ? hint[1] : detectDelimiter(text);
  const rows = [];
  let row = [],
    cell = '',
    quoted = false,
    i = 0;
  const pushRow = () => {
    row.push(cell);
    cell = '';
    if (row.length > 1 || row[0].trim() !== '') rows.push(row);
    row = [];
    if (rows.length > maxRows + 1) throw Object.assign(new Error('too_many_rows'), { status: 413 });
  };
  while (i < text.length) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        quoted = false;
      } else cell += ch;
      i++;
      continue;
    }
    if (ch === '"' && cell.trim() === '') {
      quoted = true;
      cell = '';
    } else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' || ch === '\n') {
      pushRow();
      if (ch === '\r' && text[i + 1] === '\n') i++;
    } else cell += ch;
    i++;
  }
  if (cell !== '' || row.length) pushRow();
  if (!rows.length) throw Object.assign(new Error('empty_csv'), { status: 400 });
  const header = rows.shift().map((h) => h.trim());
  return { header, rows, delimiter };
}
