// AI grading · which card is it? The Grading tab of the scanner starts the wizard without a card.
// The straightened front photo is then identified like a scan (identifyPhoto in scan-flow.js:
// image model, the number and name read on the device, AI) while the user goes on with the back.
// The answer shows on the check of the front and on the result, with "Jiná karta" (candidates
// and a search) and the printing, which decides the price and whether angled shots are needed.
import { t, e, icon, api, photo } from './ui.js';
import { identifyPhoto } from './scan-flow.js';

const printingName = (p) => [p.variant, p.edition].filter(Boolean).join(' · ') || t('Základní', 'Regular');

/** Identifies the card of S from its front photo (once; only while no card is known). */
export async function identify(S, update) {
  if (S.card || S.ident?.status === 'running' || !S.sides.front?.canvas) return;
  S.ident = { status: 'running', text: t('Poznávám kartu…', 'Identifying the card…') };
  update();
  try {
    const blob = await new Promise((r) => S.sides.front.canvas.toBlob(r, 'image/jpeg', 0.9));
    const r = await identifyPhoto(blob, (text) => {
      if (S.ident?.status !== 'running') return;
      S.ident.text = text;
      update();
    });
    if (S.card) return; // picked by hand meanwhile
    S.ident = { status: r.card ? 'found' : 'unsure', ...r };
    if (r.card) await choose(S, r.card, r.printing, update, false);
  } catch (err) {
    console.error(err);
    S.ident = { status: 'unsure', candidates: [] };
  }
  update();
}

/** The card (and printing) the user or the identification picked. */
async function choose(S, id, printing, update, manual = true) {
  const card = await api('card?id=' + encodeURIComponent(id));
  // A copy from the collection belongs to the card it was picked for; another card drops it.
  if (S.card?.id && S.card.id !== card.id) S.copy = null;
  S.card = card;
  S.printing = printing && card.printings?.some((p) => p.id === printing) ? printing : card.printings?.length === 1 ? card.printings[0].id : null;
  S.dirty = true;
  S.ident = { ...(S.ident || {}), status: 'found', card: id, pick: false, manual };
  if (S.wiz) S.wiz.value = undefined; // the price follows the card
  update();
}

/** The block "Je to tahle karta?" for the check of the front and the result. */
export function identHtml(S) {
  const id = S.ident;
  if (!id) return '';
  if (id.status === 'running')
    return '<div class="gi gi-running"><span class="spinner" aria-hidden="true"></span><span><b>' + e(t('Poznávám kartu…', 'Identifying the card…')) + '</b><small>' + e(id.text || '') + '</small></span></div>';
  const c = S.card;
  const head =
    c && !id.pick
      ? '<div class="gi"><div class="gi-found"><span class="gi-art">' +
        photo(c) +
        '</span><span class="gi-main"><small>' +
        e(id.manual ? t('Vybraná karta', 'Picked card') : t('Poznal jsem kartu', 'I recognised the card')) +
        '</small><b>' +
        e(c.name) +
        '</b><small>' +
        e([c.set_name || c.set?.name, c.number ? '#' + c.number : ''].filter(Boolean).join(' · ')) +
        '</small></span><button type="button" class="btn btn-glass btn-sm" data-gi-act="pick">' +
        e(t('Jiná karta', 'Another card')) +
        '</button></div>' +
        (c.printings?.length > 1
          ? '<label class="gi-printing"><span>' +
            e(t('Tisk', 'Printing')) +
            '</span><select data-gi-printing>' +
            (S.printing ? '' : '<option value="" selected>' + e(t('Vyber tisk', 'Pick the printing')) + '</option>') +
            c.printings.map((p) => '<option value="' + e(p.id) + '"' + (p.id === S.printing ? ' selected' : '') + '>' + e(printingName(p)) + '</option>').join('') +
            '</select></label>'
          : '') +
        '</div>'
      : '';
  if (head) return head;
  const list = id.candidates || [];
  return (
    '<div class="gi gi-pick"><b>' +
    e(
      id.back
        ? t('Na fotce je zadní strana. Vyber kartu, nebo ji vyhledej.', 'That is the back. Pick the card or search for it.')
        : c
          ? t('Která karta to je?', 'Which card is it?')
          : t('Kartu jsem s jistotou nepoznal. Která to je?', 'I am not sure which card this is. Which one?'),
    ) +
    '</b>' +
    (list.length
      ? '<div class="gi-list">' +
        list
          .slice(0, 6)
          .map(
            (x, i) =>
              '<button type="button" class="gi-row" data-gi-act="choose" data-card="' +
              e(x.id) +
              '"><span class="gi-thumb">' +
              photo(x) +
              '</span><span class="gi-main"><b>' +
              e(x.name) +
              '</b><small>' +
              e([x.set_name, x.code, x.number ? x.number + (x.total ? '/' + x.total : '') : ''].filter(Boolean).join(' · ')) +
              '</small></span>' +
              (i === 0 && id.hint === x.id ? '<span class="chip accent">' + e(t('Nejspíš', 'Likely')) + '</span>' : icon('right', 18)) +
              '</button>',
          )
          .join('') +
        '</div>'
      : '') +
    '<form class="gi-search" data-gi-search><input class="input" name="q" autocomplete="off" enterkeyhint="search" placeholder="' +
    e(t('Název nebo číslo, např. 4/102', 'Name or number, e.g. 4/102')) +
    '"><button class="btn btn-glass btn-sm" type="submit">' +
    icon('search', 16) +
    '</button></form>' +
    (c ? '<button type="button" class="gw-link" data-gi-act="keep">' + e(t('Nechat ', 'Keep ') + c.name) + '</button>' : '') +
    '</div>'
  );
}

/** Clicks, the printing select and the search inside the wizard root. update() repaints. */
export function bindIdentify(root, getS, update) {
  root.addEventListener('click', (ev) => {
    const btn = ev.target.closest('[data-gi-act]');
    const S = getS();
    if (!btn || !S) return;
    const act = btn.dataset.giAct;
    if (act === 'pick') {
      S.ident = { ...(S.ident || { candidates: [] }), pick: true };
      update();
    } else if (act === 'keep') {
      S.ident.pick = false;
      update();
    } else if (act === 'choose') {
      btn.disabled = true;
      choose(S, btn.dataset.card, null, update).catch(() => (btn.disabled = false));
    }
  });
  root.addEventListener('change', (ev) => {
    const sel = ev.target.closest('select[data-gi-printing]');
    const S = getS();
    if (!sel || !S) return;
    S.printing = sel.value || null;
    S.dirty = true;
    if (S.wiz) S.wiz.value = undefined;
    update();
  });
  root.addEventListener('submit', async (ev) => {
    const form = ev.target.closest('form[data-gi-search]');
    const S = getS();
    if (!form || !S) return;
    ev.preventDefault();
    const q = form.elements.q.value.trim();
    if (!q) return;
    const r = await api('identify', { text: q }).catch(() => null);
    const rows = r ? (r.certain ? [r.certain, ...r.candidates.filter((c) => c.id !== r.certain.id)] : r.candidates) : [];
    S.ident = { ...(S.ident || {}), pick: true, candidates: rows, hint: r?.certain?.id || null, back: false };
    update();
  });
}
