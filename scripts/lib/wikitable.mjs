// Minimal reader of MediaWiki tables for the catalogue builds (scripts/coin-sets-mints.mjs).
// Minimal wikitable parser: rows of cleaned cell texts, rowspans carried down.
export function clean(s) {
  let t = String(s);
  t = t.replace(/<ref[^>]*\/>/g, '').replace(/<ref[\s\S]*?<\/ref>/g, '');
  t = t.replace(/\[\[(File|Image):[^\]]*(\[\[[^\]]*\]\][^\]]*)*\]\]/gi, '');
  for (let i = 0; i < 5; i++) t = t.replace(/\{\{[^{}]*\}\}/g, (m) => {
    const parts = m.slice(2, -2).split('|');
    const name = parts[0].trim().toLowerCase();
    if (/^(nowrap|small|nobr)$/.test(name)) return parts.slice(1).join('|');
    if (/^(sortname)$/.test(name)) return parts.slice(1, 3).join(' ');
    if (/^(dts|date|start date)$/.test(name)) return parts.slice(1).join(' ');
    if (/^(nts|n)$/.test(name)) return parts[1] || '';
    return '';
  });
  t = t.replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2').replace(/\[https?:\S+ ([^\]]*)\]/g, '$1');
  t = t.replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, '').replace(/'''?/g, '').replace(/&nbsp;/g, ' ');
  return t.replace(/\s+/g, ' ').trim();
}
/** Split on '|' that is not inside [[ ]] or {{ }}. */
function splitTop(s, sep) {
  const out = []; let d = 0, cur = '';
  for (let i = 0; i < s.length; i++) {
    const two = s.slice(i, i + 2);
    if (two === '[[' || two === '{{') { d++; cur += two; i++; continue; }
    if ((two === ']]' || two === '}}') && d > 0) { d--; cur += two; i++; continue; }
    if (d === 0 && s.startsWith(sep, i)) { out.push(cur); cur = ''; i += sep.length - 1; continue; }
    cur += s[i];
  }
  out.push(cur);
  return out;
}
function cell(raw) {
  const parts = splitTop(raw, '|');
  let attrs = '', text = raw;
  if (parts.length > 1 && /=/.test(parts[0]) && !/\[\[|\{\{/.test(parts[0])) { attrs = parts[0]; text = parts.slice(1).join('|'); }
  const rs = Number((attrs.match(/rowspan\s*=\s*"?(\d+)/) || [])[1] || 1);
  const cs = Number((attrs.match(/colspan\s*=\s*"?(\d+)/) || [])[1] || 1);
  return { raw: text, text: clean(text), rs, cs };
}
export function tables(wiki) {
  const out = [];
  const re = /\{\|[^\n]*wikitable[\s\S]*?\n\|\}/g;
  let m;
  while ((m = re.exec(wiki))) {
    const body = m[0];
    const rows = [];
    let carry = []; // per column: { c, left }
    for (const chunk of body.split(/\n\|-[^\n]*/).slice(1)) {
      const cells = [];
      let isHead = true;
      // a cell may span lines: join continuation lines
      const lines = chunk.split('\n');
      let buf = null;
      const flush = () => { if (buf) { for (const c of splitTop(buf.s, buf.head ? '!!' : '||')) cells.push({ ...cell(c), head: buf.head }); buf = null; } };
      for (const ln of lines) {
        if (/^\|\}/.test(ln)) break;
        if (/^[|!]/.test(ln) && !/^\|\+/.test(ln)) { flush(); buf = { s: ln.slice(1), head: ln[0] === '!' }; if (ln[0] === '|') isHead = false; }
        else if (buf) buf.s += '\n' + ln;
      }
      flush();
      if (!cells.length) continue;
      const row = [];
      let col = 0, ci = 0;
      const next = [];
      while (ci < cells.length || (carry[col] && carry[col].left > 0)) {
        if (carry[col] && carry[col].left > 0) { row.push(carry[col].c); next[col] = { c: carry[col].c, left: carry[col].left - 1 }; col++; continue; }
        if (ci >= cells.length) break;
        const c = cells[ci++];
        for (let k = 0; k < c.cs; k++) { row.push(c); if (c.rs > 1) next[col] = { c, left: c.rs - 1 }; col++; }
      }
      for (let k = col; k < carry.length; k++) if (carry[k] && carry[k].left > 0) next[k] = carry[k];
      carry = next.map((x, i) => x || carry[i] && { ...carry[i], left: 0 });
      rows.push({ head: isHead, cells: row.map((c) => c.text), raw: row.map((c) => c.raw) });
    }
    out.push(rows);
  }
  return out;
}
export const num = (s) => { const m = String(s).replace(/[,\s]/g, '').match(/^\d+/); return m ? Number(m[0]) : null; };
