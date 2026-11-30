// "Where to get this card" · renders the server's { entries, printings, lookup } evidence.
// Each entry keeps its product, the exact printings it can yield and every source link.
import { icon, tr } from './ui.js';

const copy = {
  cs: {
    empty: 'Pro tuto kartu zatím chybí doklad o způsobu získání.',
    emptyPrint: 'Pro vybraný tisk zatím chybí doklad o způsobu získání.',
    other: 'Zdroj uvádí kartu bez určení konkrétního tisku',
    source: 'Zdroj',
    evidence: 'Doklad',
    lookup: 'Dohledat',
    card: 'Bez určení tisku',
    more: 'Další balení',
    random: 'Karta může padnout v uvedeném boosteru, šance se liší podle tisku.',
    sealed: 'Najít neotevřené',
    sources: 'Zdroje',
    possible: 'Náhodně v boosteru',
    guaranteed: 'Garantovaně',
    distribution: 'Speciální distribuce',
  },
  en: {
    empty: 'How to obtain this card is not documented yet.',
    emptyPrint: 'No documented origin for the selected printing yet.',
    other: 'Sources without specifying this printing',
    source: 'Source',
    evidence: 'Evidence',
    lookup: 'Look up',
    card: 'Printing not specified',
    more: 'More products',
    random: 'The named booster can contain this card; odds vary by printing.',
    sealed: 'Find sealed',
    sources: 'Sources',
    possible: 'Random booster pull',
    guaranteed: 'Guaranteed',
    distribution: 'Special distribution',
  },
};
const order = { guaranteed: 0, distribution: 1, possible: 2 };
const kindIcon = { guaranteed: 'star', distribution: 'sparkles', possible: 'box' };
const escape = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
function external(url, label) {
  try {
    const u = new URL(url);
    if (u.protocol === 'https:' && !u.username && !u.password)
      return (
        '<a class="source" href="' +
        escape(u.href) +
        '" target="_blank" rel="noopener noreferrer">' +
        icon('external', 13) +
        '<span>' +
        escape(label) +
        '</span></a>'
      );
  } catch {
    /* not a link */
  }
  return '';
}

export function cardOriginsView(origins, lang = 'cs', printingId = null) {
  const loc = lang === 'cs' ? 'cs' : 'en',
    t = loc === 'cs' || lang === 'en' ? copy[loc] : Object.fromEntries(Object.entries(copy.en).map(([k, v]) => [k, tr(v)]));
  const data = Array.isArray(origins) ? { entries: origins } : origins || {};
  const prints = new Map(
    (data.printings || []).map((p) => [p.id, [p.variant, p.edition].filter(Boolean).join(' · ')]),
  );
  const all = (data.entries || []).filter((x) => Array.isArray(x.printing_ids));
  const entries = printingId ? all.filter((x) => x.printing_ids.includes(printingId)) : all;
  const unspecified = printingId ? all.filter((x) => !x.printing_ids.length) : [];
  const host = (url) => {
    try {
      return new URL(url).hostname.replace(/^www\./, '');
    } catch {
      return '';
    }
  };
  const line = (row) => {
    const checked = row.printing_ids.map((id) => prints.get(id)).filter(Boolean);
    const name = escape(row.product_name || row.label || '');
    const title = row.product_id
      ? '<a class="row-title" href="#products?id=' + encodeURIComponent(row.product_id) + '">' + name + '</a>'
      : '<span class="row-title">' + name + '</span>';
    const image =
      /^\/assets\/[-\w./]+$/.test(row.product_image || '') && !row.product_image.includes('..')
        ? '<img loading="lazy" src="' + escape(row.product_image) + '" alt="">'
        : icon(kindIcon[row.kind] || 'box', 20);
    const sealed =
      row.kind !== 'distribution' || row.product_id || /Prize Pack|Holiday Calendar|BOOster Bundle|Battle Academy/i.test(row.product_name || '');
    const proof = [row.source, ...(row.evidence || [])]
      .map((u) => external(u, host(u)))
      .filter(Boolean);
    return (
      '<div class="origin"><span class="origin-thumb">' +
      image +
      '</span><div class="row-main"><span class="chip ' +
      (row.kind === 'guaranteed' ? 'ok' : row.kind === 'distribution' ? 'accent' : '') +
      '" style="height:22px;margin-bottom:4px">' +
      escape(row.title?.[loc] || t[row.kind] || '') +
      '</span>' +
      title +
      (row.detail?.[loc] ? '<span class="row-sub" style="white-space:normal">' + escape(row.detail[loc]) + '</span>' : '') +
      '<span class="print-meta"><span>' +
      escape(checked.length ? checked.join(', ') : t.card) +
      '</span>' +
      (sealed
        ? external('https://www.ebay.com/sch/i.html?_nkw=' + encodeURIComponent('Pokémon TCG ' + (row.product_name || '') + ' English sealed'), t.sealed)
        : '') +
      '</span>' +
      (proof.length
        ? '<details class="origin-proof"><summary class="source">' + escape(t.sources) + ' (' + proof.length + ')</summary><div class="chip-row" style="margin-top:6px">' + proof.join('') + '</div></details>'
        : '') +
      '</div></div>'
    );
  };
  const sorted = [...entries].sort((a, b) => (order[a.kind] ?? 3) - (order[b.kind] ?? 3));
  const fold = (summary, rows) =>
    '<details class="disclosure"><summary>' +
    escape(summary) +
    ' <span class="muted">' +
    rows.length +
    '</span>' +
    icon('down', 18) +
    '</summary><div>' +
    rows.map(line).join('') +
    '</div></details>';
  const content = sorted.length
    ? sorted.slice(0, 4).map(line).join('') + (sorted.length > 4 ? fold(t.more, sorted.slice(4)) : '')
    : '<p class="fineprint">' + escape(printingId ? t.emptyPrint : t.empty) + '</p>';
  const related = unspecified.length ? fold(t.other, unspecified) : '';
  const links = (data.lookup || []).map((x) => external(x.url, x.label?.[loc])).filter(Boolean);
  const chance = sorted.some((x) => x.kind === 'possible' && x.product_id)
    ? '<p class="fineprint" style="margin-bottom:4px">' + escape(t.random) + '</p>'
    : '';
  return (
    chance +
    content +
    related +
    (links.length
      ? '<p class="quote-print" style="margin-top:16px">' + escape(t.lookup) + '</p><div class="chip-row">' + links.join('') + '</div>'
      : '')
  );
}
