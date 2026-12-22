// Privacy Policy and Terms of Use as public pages (/privacy, /terms), rendered from
// data/legal/*.md. App Store Connect links to them, and the app links to them from the
// registration form and Settings. Only the Markdown those files use is supported: headings,
// paragraphs, bullet lists, tables, blockquotes, **bold**, `code` and links.
import { readFileSync } from 'node:fs';
import { root } from './db.mjs';

const PAGES = { support: 'support.cs.md', privacy: 'privacy.cs.md', terms: 'terms.cs.md' };
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const inline = (s) =>
  esc(s)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+|\/[^)\s]*)\)/g, '<a href="$2">$1</a>');

export function markdownToHtml(md) {
  const out = [];
  const lines = md.replace(/\r/g, '').split('\n');
  for (let i = 0; i < lines.length; ) {
    const line = lines[i];
    if (!line.trim()) {
      i++;
      continue;
    }
    const h = /^(#{1,3}) (.*)$/.exec(line);
    if (h) {
      out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`);
      i++;
      continue;
    }
    const take = (re) => {
      const block = [];
      while (i < lines.length && re.test(lines[i])) block.push(lines[i++]);
      return block;
    };
    if (/^\s*[-*] /.test(line)) {
      out.push('<ul>' + take(/^\s*[-*] /).map((l) => '<li>' + inline(l.replace(/^\s*[-*] /, '')) + '</li>').join('') + '</ul>');
      continue;
    }
    if (/^> ?/.test(line)) {
      out.push('<blockquote><p>' + take(/^> ?/).map((l) => inline(l.replace(/^> ?/, ''))).join(' ') + '</p></blockquote>');
      continue;
    }
    if (/^\|/.test(line)) {
      const rows = take(/^\|/)
        .filter((l) => !/^\|[\s|:-]+\|$/.test(l))
        .map((l) => l.replace(/^\||\|$/g, '').split('|').map((c) => inline(c.trim())));
      const [head, ...body] = rows;
      out.push(
        '<table><thead><tr>' + head.map((c) => '<th>' + c + '</th>').join('') + '</tr></thead><tbody>' +
          body.map((r) => '<tr>' + r.map((c) => '<td>' + c + '</td>').join('') + '</tr>').join('') + '</tbody></table>',
      );
      continue;
    }
    out.push('<p>' + take(/^(?!\s*$)(?!#{1,3} )(?!\s*[-*] )(?!> ?)(?!\|)/).map(inline).join(' ') + '</p>');
  }
  return out.join('\n');
}

/** The page for /privacy or /terms, or null for any other name. */
export function legalPage(name) {
  const file = Object.hasOwn(PAGES, name) && PAGES[name];
  if (!file) return null;
  const md = readFileSync(root + 'data/legal/' + file, 'utf8');
  const title = (/^# (.*)$/m.exec(md)?.[1] || 'Rarityfolio').trim();
  return `<!doctype html><html lang="cs"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><style>
body{font:16px/1.6 system-ui,-apple-system,sans-serif;max-width:760px;margin:0 auto;padding:24px 16px 64px;color:#1d1d22;background:#fff}
h1{font-size:1.7em;line-height:1.25}h2{font-size:1.2em;margin-top:2em}table{border-collapse:collapse;width:100%;font-size:.92em;display:block;overflow-x:auto}
th,td{border:1px solid #ddd;padding:6px 8px;text-align:left;vertical-align:top}blockquote{margin:0;padding:8px 14px;background:#f6f5f2;border-left:3px solid #c9c4b8}
a{color:#4b3fc5}nav{margin-bottom:16px;font-size:.92em}
@media (prefers-color-scheme:dark){body{background:#151518;color:#eceaf2}th,td{border-color:#3a3a42}blockquote{background:#222228;border-color:#4a4a55}a{color:#a99cff}}
</style></head><body><nav><a href="/">Rarityfolio</a> · <a href="/privacy">Ochrana soukromí</a> · <a href="/terms">Podmínky použití</a> · <a href="/support">Podpora / Help</a></nav>
${markdownToHtml(md).replaceAll('promptstudio3000@gmail.com', '<a href="mailto:promptstudio3000@gmail.com">promptstudio3000@gmail.com</a>')}
</body></html>`;
}
