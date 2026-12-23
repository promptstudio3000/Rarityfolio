// "Kde máš karty teď?" – the one question that starts a collection. The empty overview and the
// Import welcome screen show the same panel; a collection offers only the ways it supports.
import { t, e, f, icon, anchor, api, state } from './ui.js';
import { can } from './collections.js';
import { activeGame } from './game-filters.js';
import { loadTcg, tcgSummary } from './tcg-pages.js';

const row = (ic, title, sub) =>
  '<span class="row-icon">' + icon(ic, 22) + '</span><span class="row-main"><span class="row-title">' + e(title) + '</span><span class="row-sub">' + e(sub) + '</span></span>' + icon('right', 18);

/** Unfinished imports: pages waiting in this browser and reviews waiting on the server. */
export async function unfinished() {
  if (!can('import')) return [];
  const [work, imports] = await Promise.all([
    activeGame() === 'pokemon' ? loadTcg(state.user?.id).catch(() => null) : null,
    api('v2/imports').catch(() => []),
  ]);
  const out = [];
  if (work?.pages.length) {
    const s = tcgSummary(work.pages);
    out.push(anchor('v2-import', { service: 'tcgcollector' }, row('refresh', t('Pokračovat: TCG Collector', 'Continue: TCG Collector'), t('{0} z {1} stran', '{0} of {1} pages', [f(s.have.size), f(s.count)])), 'row is-first'));
  }
  const open = (Array.isArray(imports) ? imports : []).find((i) => i.state === 'preview');
  if (open)
    out.push(anchor('v2-import', { id: open.id }, row('refresh', t('Pokračovat: {0}', 'Continue: {0}', [open.filename || 'CSV']), t('{0} řádků čeká na kontrolu', '{0} rows await your review', [f(open.rows)])), 'row is-first'));
  return out;
}

export async function startPanel() {
  const resume = await unfinished();
  const ways = [
    // The binder capture (page after page, or a web page while scrolling) comes before the pile scan.
    can('scanPages')
      ? anchor('scanner', { mode: 'binder' }, row('layers', t('V albu nebo v krabici', 'In a binder or a box'), t('Stránku za stránkou, nebo z webu', 'Page after page, or from a website')), 'row')
      : can('scanImage')
        ? anchor('scanner', { mode: 'lot', lotMode: 'portfolio' }, row('layers', t('V albu nebo v krabici', 'In a binder or a box'), t('Vyfoť víc karet najednou.', 'Photograph several cards at once.')), 'row')
        : '',
    can('import')
      ? anchor('v2-import', {}, row('grid', t('V jiné aplikaci nebo tabulce', 'In another app or a spreadsheet'), activeGame() === 'pokemon' ? t('TCG Collector, Cardmarket, Excel a další.', 'TCG Collector, Cardmarket, Excel and more.') : t('Soubor z aplikace, Excel nebo Google tabulka.', 'An app’s file, Excel or a Google Sheet.')), 'row')
      : '',
    anchor('sets', {}, row('search', t('Vyberu je ze seznamu', 'I’ll pick them from a list'), t('Otevři edici a přidej karty, které máš.', 'Open a set and add the cards you have.')), 'row'),
  ];
  return (
    '<div class="rf-start"><div class="list">' +
    resume.join('') +
    ways.join('') +
    '</div>' +
    anchor('scanner', {}, icon('scan', 18) + '<span>' + t('Zatím naskenuju jednu kartu', 'Just scan one card for now') + '</span>', 'btn btn-ghost') +
    '</div>'
  );
}
