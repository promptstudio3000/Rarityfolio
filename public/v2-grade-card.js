// AI grading on the card detail: one clear "Grade this card" button and the attempts the user
// already made for this card, each with the estimated grade, the chance of a 10, a rough slab
// value and the proof video (v2-grade-video.js). These are Rarityfolio estimates, no certificate:
// certificates of grading companies stay in "Certifikát" (app.js grade-dialog).
import { state, t, e, icon, api, anchor, href, money, date } from './ui.js';
import { gradedValues, slabOutlook, soldSearchLinks } from './v2-grade-value.js';
import { videoBlock } from './v2-grade-video.js';

const dec = (v) => String(v).replace('.', state.lang === 'en' ? '.' : ',');
const pct = (p) => Math.round((p || 0) * 100) + ' %';
const bucket = (g) => (g >= 10 ? '10' : g >= 9 ? '9' : g >= 8 ? '8' : 'low');

/** Rough value in a slab of one attempt, in the list's currency. */
function slabValue(r, cur, card) {
  const eur = cur === 'EUR' ? 1 : state.opts?.fx?.rates?.EUR || 25;
  const set = state.opts?.sets?.find((s) => s.id === card?.set_id);
  const values = gradedValues(r.raw, { eur, released: set?.released, rarity: card?.rarity });
  if (!values) return null;
  if (r.odds) return slabOutlook(values, r.odds)?.expected ?? null;
  const g = parseFloat(String(r.psa?.label || r.own || '').replace(',', '.'));
  return Number.isFinite(g) ? values[bucket(g)] : null;
}

function row(r, cur, card) {
  const label = r.score?.psa || r.psa?.label || r.own;
  const v = slabValue(r, cur, card);
  const sub = [
    date(String(r.updated || '').slice(0, 10)),
    r.score ? t('rohy, hrany i povrch', 'corners, edges and surface') : t('jen centrování', 'centering only'),
    r.printing ? [r.printing.variant, r.printing.edition].filter(Boolean).join(' · ') : '',
  ].filter(Boolean);
  return (
    '<a class="row vg-row" href="' +
    e(href('centering', { report: r.id })) +
    '"><span class="row-thumb vg-thumb">' +
    (r.thumb ? '<img alt="" loading="lazy" src="' + e(r.thumb) + '">' : icon('award', 20)) +
    (r.video ? '<span class="vg-play" title="' + e(t('Má video', 'Has a video')) + '">' + icon('camera', 12) + '</span>' : '') +
    '</span><span class="row-main"><span class="row-title">' +
    (label ? e(t('Odhad PSA ', 'Estimate PSA ') + dec(label)) : e(t('Rozpracované', 'In progress'))) +
    (r.score?.psa10 != null ? ' <small class="muted">' + e(t('na 10: ', '10: ') + pct(r.score.psa10)) + '</small>' : '') +
    '</span><span class="row-sub">' +
    e(sub.join(' · ')) +
    '</span></span><span class="row-end">' +
    (v ? '<span class="vg-value"><b>≈ ' + e(money(v, cur, cur === 'CZK' ? 10 : 1000)) + '</b><small>' + e(t('ve slabu', 'in a slab')) + '</small></span>' : '') +
    icon('right', 16) +
    '</span></a>'
  );
}

function panel(card, data, cur, ebay) {
  const list = data.reports || [];
  // Only show the proof video if it belongs to the latest grading attempt (never bleed an older card's clip).
  const latest = list[0]?.video ? list[0] : null;
  const g10 = ebay?.grades?.['10'];
  const g9 = ebay?.grades?.['9'];
  const ebayRow =
    g10 || g9
      ? '<div class="chip-row" style="margin-top:8px">' +
        (g10 ? '<span class="chip ok">eBay PSA 10 · ' + e(money(g10.median, cur, cur === 'CZK' ? 10 : 1000)) + ' (' + g10.samples + '×)</span>' : '') +
        (g9 ? '<span class="chip">eBay PSA 9 · ' + e(money(g9.median, cur, cur === 'CZK' ? 10 : 1000)) + ' (' + g9.samples + '×)</span>' : '') +
        '</div>'
      : '';
  return (
    '<div class="panel-head"><h2>' +
    icon('award', 18) +
    t('Grading', 'Grading') +
    '</h2>' +
    (list.length ? '<span class="chip">' + e(list.length + ' ' + t(list.length === 1 ? 'pokus' : list.length < 5 ? 'pokusy' : 'pokusů', list.length === 1 ? 'attempt' : 'attempts')) + '</span>' : '') +
    '</div>' +
    '<a class="vg-cta" href="' +
    e(href('centering', { card: card.id, ...(list.length ? { start: 1 } : {}) })) +
    '"><span class="vg-cta-icon">' +
    icon('award', 22) +
    '</span><span class="vg-cta-main"><b>' +
    e(list.length ? t('Ohodnotit znovu', 'Grade it again') : t('Ohodnotit kartu', 'Grade this card')) +
    '</b><small>' +
    e(t('Fotky + krátké video, odhad PSA a cena ve slabu', 'Photos + a short video, PSA estimate and slab value')) +
    '</small></span>' +
    icon('right', 18) +
    '</a>' +
    ebayRow +
    (list.length ? '<div class="list vg-list">' + list.slice(0, 5).map((r) => row(r, cur, card)).join('') + '</div>' : '') +
    (latest ? videoBlock(latest.video, { actions: false }) : '') +
    '<div class="chip-row" style="margin-top:8px"><a class="btn btn-ghost btn-sm" target="_blank" rel="noreferrer" href="' +
    e(soldSearchLinks(card, 10).ebay) +
    '">' +
    icon('external', 14) +
    '<span>' +
    e(t('Prodané PSA 10 na eBay', 'Sold PSA 10 on eBay')) +
    '</span></a>' +
    anchor('v2-grading', { card: card.id }, icon('up', 14) + '<span>' + e(t('Kalkulačka gradingu', 'Grading calculator')) + '</span>', 'btn btn-ghost btn-sm') +
    '</div><p class="fineprint">' +
    e(
      g10
        ? t('Odhad Rarityfolia, ne certifikát. Ceny PSA slabů pocházejí z oficiálního eBay Browse API.', 'A Rarityfolio estimate, not a certificate. PSA slab medians come from the official eBay Browse API.')
        : t(
            'Odhad Rarityfolia, ne certifikát. Ceny ve slabu jsou hrubý odhad z ceny bez gradingu. Oficiální známku dá jen grading firma.',
            'A Rarityfolio estimate, not a certificate. Slab values are rough estimates from the raw price. Only a grading company gives an official grade.',
          ),
    ) +
    '</p>'
  );
}

export async function mountGradeCard(main) {
  const card = state.card;
  if (!card?.id || !state.user) return;
  // The panel sits under the tabs (prices, copies), as the last block of the detail.
  const after = [...main.querySelectorAll('.page[data-view="card"] .detail > .stack > section.panel')].at(-1);
  if (!after) return;
  // Offered where grading can pay off (views.js marks the page), or where the card already has a
  // grading attempt. A card for a few crowns keeps grading in the ⋯ sheet only.
  const worthy = !!main.querySelector('.detail[data-grade]');
  const cur = state.lang === 'en' ? 'EUR' : 'CZK';
  let el = main.querySelector('[data-v2-grade-card]');
  const place = () => {
    if (el) return el;
    el = document.createElement('section');
    el.className = 'panel vg-panel';
    el.dataset.v2GradeCard = '';
    el.innerHTML = '<div class="sk sk-block" style="height:72px"></div>';
    after.after(el);
    return el;
  };
  if (worthy) place();
  try {
    const [data, gr] = await Promise.all([
      api('v2/grade-reports?' + new URLSearchParams({ card: card.id, currency: cur })),
      worthy ? api('v2/grading?' + new URLSearchParams({ card: card.id, currency: cur })).catch(() => null) : null,
    ]);
    if (state.card?.id !== card.id || !after.isConnected) return;
    if (!worthy && !(data.reports || []).length) return el?.remove();
    place().innerHTML = panel(card, data, cur, gr?.ebay || null);
  } catch {
    if (worthy) place().innerHTML = panel(card, { reports: [] }, cur, null);
  }
}
