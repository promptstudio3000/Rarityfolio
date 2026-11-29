// AI grading G1 · the centering tool (#centering, design/GRADING-AI.md kap. 5 a 6.3).
// A photo of the front and of the back (system camera in full resolution, or an upload) is
// straightened in the browser (v2-grade-cv.js); eight lines mark the cut and the printed frame
// of each edge. They can be dragged with a loupe or nudged by 0.05 mm. The borders and splits are
// compared with the tables of the grading companies (v2-grade-standards.js) and can be saved
// to the card or copy (server/v2/grade-reports.mjs). No AI here: free, unlimited, offline.
// G2: photo quality checks (v2-grade-quality.js) and retake requests marked on the card.
// Since 23. 11. 2026 the default #centering screen is the full-screen wizard (v2-grade-wizard.js);
// this tool with the eight lines is its "Detail měření" (#centering?detail=1). Both share the
// screen state S and the functions exported below.
import { state, t, e, icon, api, action, anchor, href, pageHead, toast, photo, date, money } from './ui.js';
import { gradingCalc } from './v2-grading-math.js';
import { analyse, CARD_MM, MARGIN_MM, PPM } from './v2-grade-cv.js';
import { assess } from './v2-grade-quality.js';
import { ensureLocalDetector, detectOnDevice, portraitQuad, detWorker, askWorker } from './scan-detect.js';
import { whitening } from './v2-grade-wear.js';
import { estimate, mergeFindings, wearFindings, potential, CORNER_IDS, EDGE_IDS } from './v2-grade-score.js';
import { templateCheck, mergeTemplate } from './v2-grade-template.js';
import { cameraSupported } from './v2-grade-capture.js';
import { STANDARDS, allGrades, measureLines, splitText } from './v2-grade-standards.js';

// Own stylesheet (precached by sw.js), so the shared app.css/v2.css stay untouched.
if (typeof document !== 'undefined' && !document.querySelector('link[data-gc-css]')) {
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = '/v2-grade.css';
  link.dataset.gcCss = '';
  document.head.append(link);
}

const SIDES = ['front', 'back'];
const TILTS = ['front_tilt_h', 'front_tilt_v'];
// Printings whose surface needs the angled shots (foil scratches only show under raking light).
const FOIL = /holo|reverse|foil|full ?art|rainbow|gold|etched|cosmos|textur|secret|illustration|galaxy|cracked/i;
const EDGES = ['left', 'right', 'top', 'bottom'];
const MAX_SOURCE = 4200; // longer side of the photo that is analysed, px
const PREVIEW_H = 1760; // saved preview height, px: 20 px/mm, the detail the line editor and a later AI run need
const DISPLAY_H = 1400; // on-screen canvas height, px
const LOUPE = { px: 150, mm: 4 };
const NUDGE = 0.05; // mm
const VERTICAL = new Set(['left', 'right']);

/** Frame with corner marks: the centering tool. */
export const centeringIcon = (size = 18) =>
  '<svg class="i" aria-hidden="true" width="' +
  size +
  '" height="' +
  size +
  '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M9 8h6v8H9z"/></svg>';

const sideName = (s) => (s === 'front' ? t('Přední strana', 'Front') : t('Zadní strana', 'Back'));
const edgeName = (k) => ({ left: t('Vlevo', 'Left'), right: t('Vpravo', 'Right'), top: t('Nahoře', 'Top'), bottom: t('Dole', 'Bottom') })[k];
const mm = (v) => (v == null || !Number.isFinite(v) ? '—' : v.toFixed(2).replace('.', state.lang === 'en' ? '.' : ',') + ' mm');
const pp = (v) => (v == null ? '' : '± ' + v.toFixed(1).replace('.', state.lang === 'en' ? '.' : ','));
const limitText = (v) => (v == null ? '—' : String(v).replace('.', state.lang === 'en' ? '.' : ',') + '/' + String(100 - v).replace('.', state.lang === 'en' ? '.' : ','));
const errors = {
  no_card: ['Kartu na fotce nevidím. Polož ji na tmavou podložku, nebo označ rohy ručně.', 'I can’t find the card. Put it on a dark mat, or mark the corners by hand.'],
  no_edges: ['Hrany karty nejsou dost zřetelné. Zkontroluj rohy a narovnej kartu.', 'The card edges are not clear enough. Check the corners and straighten the card.'],
  unsure: [
    'Nejsem si jistý, že jsem našel celou kartu (rovné hrany, poměr stran). Zkontroluj rohy, nebo vyfoť kartu znovu na tmavé podložce.',
    'I am not sure I found the whole card (straight edges, proportions). Check the corners, or photograph the card again on a dark mat.',
  ],
  invalid_measure: ['Čáry nedávají smysl (vnitřní rámeček je mimo kartu).', 'The lines make no sense (the frame lies outside the card).'],
  report_limit: ['Máš uloženo maximum měření. Smaž některá starší v Gradingu.', 'You have the maximum of saved measurements. Delete older ones in Grading.'],
  copy_not_found: ['Tento kus už ve sbírce není.', 'This copy is no longer in your collection.'],
  invalid_image: ['Náhled se nepodařilo uložit.', 'The preview could not be saved.'],
};
export const say = (err) => (errors[err?.message] ? t(...errors[err.message]) : t('Akci se nepodařilo dokončit', 'Could not complete the action') + (err?.message ? ' (' + err.message + ')' : ''));
const regionName = (r) =>
  ({
    corner_tl: t('v levém horním rohu', 'at the top-left corner'),
    corner_tr: t('v pravém horním rohu', 'at the top-right corner'),
    corner_bl: t('v levém dolním rohu', 'at the bottom-left corner'),
    corner_br: t('v pravém dolním rohu', 'at the bottom-right corner'),
    edge_top: t('u horní hrany', 'along the top edge'),
    edge_bottom: t('u dolní hrany', 'along the bottom edge'),
    edge_left: t('u levé hrany', 'along the left edge'),
    edge_right: t('u pravé hrany', 'along the right edge'),
    surface: t('na ploše karty', 'on the card face'),
  })[r] || '';
const num = (v, d = 2) => (v == null ? '' : Number(v).toFixed(d).replace('.', state.lang === 'en' ? '.' : ','));
/** One quality issue (v2-grade-quality.js) as a sentence for the user. */
function issueText(i) {
  const where = i.edge ? edgeName(i.edge).toLowerCase() : '';
  switch (i.code) {
    case 'low_ppm':
      return t('Málo detailu: ' + Math.round(i.value) + ' px/mm (cíl 20 a víc). Přibliž telefon nebo použij zoom 2×.', 'Low detail: ' + Math.round(i.value) + ' px/mm (aim for 20+). Move closer or use 2× zoom.');
    case 'touches':
      return t('Karta se dotýká okraje fotky. Nech kolem ní kousek podložky.', 'The card touches the photo edge. Leave some mat around it.');
    case 'dark':
      return t('Málo světla. Přidej rozptýlené světlo.', 'Too dark. Add diffuse light.');
    case 'bright':
      return t('Fotka je přesvětlená.', 'The photo is overexposed.');
    case 'glare':
      return t('Odlesk ' + regionName(i.region) + ' (' + i.value + ' %). Změň úhel světla nebo telefonu.', 'Glare ' + regionName(i.region) + ' (' + i.value + ' %). Change the angle of the light or the phone.');
    case 'askew':
      return t('Fotka je šikmo. Narovnání to opraví, ale drž telefon rovnoběžně s kartou.', 'The photo is askew. Straightening fixes it, but hold the phone parallel to the card.');
    case 'bent':
      return t('Hrany nejsou úplně rovné (zkreslení objektivu nebo prohnutá karta). Oddal telefon a použij zoom.', 'The edges are not quite straight (lens distortion or a bent card). Move back and zoom in.');
    case 'blur':
      return t('Fotka je neostrá (hrana karty ' + num(i.value) + ' mm). Zaostři a drž telefon v klidu.', 'The photo is soft (card edge ' + num(i.value) + ' mm). Focus and hold the phone still.');
    case 'cut_uncertain':
      return t('Hranu karty ' + where + ' jsem nenašel jistě. Zkontroluj tyrkysovou čáru.', 'The card edge ' + where + ' is uncertain. Check the cyan line.');
    case 'frame_uncertain':
      return t('Rámeček ' + where + ' jsem nenašel jistě. Přetáhni fialovou čáru na hranu rámečku.', 'The frame ' + where + ' is uncertain. Drag the magenta line onto the frame edge.');
    case 'tilt_more':
      return t('Karta není dost nakloněná. Nakloň telefon víc, asi o 30–45°.', 'The card is not tilted enough. Tilt the phone more, about 30–45°.');
    case 'tilt_axis':
      return t('Karta je nakloněná jiným směrem, než krok chce.', 'The card is tilted the other way than this step asks.');
    default:
      return i.code;
  }
}
export const isFoil = () => {
  const p = S.card?.printings?.find((x) => x.id === S.printing) || S.printingInfo;
  return p ? FOIL.test([p.variant, p.edition].filter(Boolean).join(' ')) : null;
};
/** Steps of the guided capture. The angled shots are required for foil printings. */
function steps() {
  const optional = !isFoil();
  return [
    { key: 'front', kind: 'flat', title: t('Přední strana', 'Front'), hint: t('Přední stranu kolmo shora. Karta bez obalu na tmavé matné podložce, celá v rámečku, rozptýlené světlo.', 'Front, straight down. Card out of its sleeve on a dark matte mat, whole in the frame, diffuse light.') },
    { key: 'back', kind: 'flat', title: t('Zadní strana', 'Back'), hint: t('Otoč kartu. Zadní stranu kolmo shora, stejně jako přední.', 'Turn the card over. Back straight down, like the front.') },
    {
      key: 'front_tilt_h',
      kind: 'tilt',
      axis: 'h',
      optional,
      title: t('Šikmo ↕', 'Angled ↕'),
      hint: t('Přední stranou nahoru. Nakloň telefon asi o 30–45°, aby horní hrana karty byla dál. Lampa z boku, ať světlo klouže po povrchu.', 'Front up. Tilt the phone about 30–45° so the top edge is further away. A lamp from the side, so the light skims the surface.'),
    },
    {
      key: 'front_tilt_v',
      kind: 'tilt',
      axis: 'v',
      optional,
      title: t('Šikmo ↔', 'Angled ↔'),
      hint: t('Teď nakloň telefon do strany, aby levá hrana karty byla dál. Světlo dál z boku.', 'Now tilt the phone sideways so the left edge is further away. Keep the light at the side.'),
    },
  ];
}

/* ---------- State ---------- */
// One screen state per route; it survives re-renders (language switch, toasts).
let S = null;
const side = () => S?.sides[S.active] || null;
/** The screen state shared with the wizard. */
export const gradeState = () => S;

function blank(key, q) {
  return {
    key,
    card: null,
    printing: q.printing || null,
    printingInfo: null,
    copy: q.copy ? Number(q.copy) : null,
    reportId: q.report ? Number(q.report) : null,
    batch: q.batch ? Number(q.batch) : null, // G6: photographing the cards of a batch
    active: q.side === 'back' || q.side === 'tilt' ? q.side : 'front',
    sides: { front: null, back: null },
    tilts: { front_tilt_h: null, front_tilt_v: null },
    ai: null, // G3: { status, job, ahead, ai, score, quota } from /v2/grade-ai
    video: null, // proof video { url, duration } (saved) or { blob, url, duration, local } (v2-grade-video.js)
    aiQuota: null,
    sel: null,
    mode: 'lines',
    busy: null,
    dirty: false,
    main: null,
  };
}

async function loadReport(id) {
  const r = await api('v2/grade-report?id=' + id);
  S.card = r.card;
  S.printing = r.printing?.id || null;
  S.printingInfo = r.printing || null;
  S.copy = r.copy;
  for (const s of SIDES) {
    if (!r[s]) continue;
    const st = r[s];
    S.sides[s] = {
      img: null,
      corners: null,
      lines: st.lines,
      at: st.at,
      size: st.size,
      handles: handlesFor(),
      quality: { ...st.quality, sourcePpm: st.sourcePpm, ppm: st.ppm },
      method: st.method,
      manual: st.manual,
      canvas: null,
      ppm: st.ppm,
      preview: r.photos[s] || null,
      photoChanged: false,
      issues: st.issues || [],
    };
  }
  if (r.score || r.ai) S.ai = { status: r.status, ai: r.ai, score: r.score };
  S.video = r.video || null;
  for (const k of TILTS)
    if (r.photos[k]) S.tilts[k] = { img: null, canvas: null, preview: r.photos[k], quality: r.photoQuality?.[k] || {}, issues: r.photoQuality?.[k]?.issues || [], photoChanged: false };
}
const handlesFor = () => {
  const m = MARGIN_MM;
  return { y: [m + 0.15 * CARD_MM.h, m + 0.85 * CARD_MM.h], x: [m + 0.15 * CARD_MM.w, m + 0.85 * CARD_MM.w] };
};

/* ---------- View ---------- */
/** The state for the address (card, printing, copy or saved report); kept while the key is the same. */
export async function gradeSession(q) {
  const key = [q.card || '', q.printing || '', q.copy || '', q.report || ''].join('|');
  // start=1 (the Grading tab of the scanner) always begins a new card.
  if (!S || S.key !== key || q.start) {
    S = blank(key, q);
    try {
      if (S.reportId) await loadReport(S.reportId);
      else if (q.card) S.card = await api('card?id=' + encodeURIComponent(q.card));
    } catch {
      S.card = null;
    }
  }
  if (q.batch) S.batch = Number(q.batch);
  return S;
}
/** Address of the wizard for this state (a step to retake, or the result). */
export function wizardHref(step = null) {
  const base = S?.reportId ? { report: S.reportId } : { card: S?.card?.id || undefined, printing: S?.printing || undefined, copy: S?.copy || undefined };
  return href('centering', { ...base, ...(S?.batch ? { batch: S.batch } : {}), ...(step ? { step } : {}) });
}

export async function centeringView(q) {
  await gradeSession(q);
  S.view = 'detail';
  const c = S.card;
  const printing = c?.printings?.find((p) => p.id === S.printing) || S.printingInfo;
  return (
    pageHead({
      title: t('Detail měření', 'Measurement detail'),
      back: ['centering', S.reportId ? { report: S.reportId, ...(S.batch ? { batch: S.batch } : {}) } : { card: S.card?.id, printing: S.printing || undefined, copy: S.copy || undefined }, t('Výsledek', 'Result')],
      hint: [
        'ai-grading-detail',
        t('Tyrkysové čáry jsou hrana karty, fialové tištěný rámeček. Když nesedí, přetáhni je. Výsledek se přepočítá.', 'Cyan lines are the card cut, magenta the printed frame. Drag them if they are off; the result updates.'),
      ],
    }) +
    '<div class="gc">' +
    (c
      ? '<section class="panel gc-card"><span class="gc-card-art">' +
        photo(c) +
        '</span><span class="gc-card-main"><b>' +
        anchor('card', { id: c.id }, e(c.name)) +
        '</b><small>' +
        e([c.set_name || c.set?.name, c.code || c.set?.code, c.number ? '#' + c.number : '', printing ? [printing.variant, printing.edition].filter(Boolean).join(' · ') : ''].filter(Boolean).join(' · ')) +
        (S.copy ? ' · ' + e(t('kus ze sbírky', 'copy in your collection')) : '') +
        '</small></span></section>'
      : '') +
    '<section class="panel gc-panel">' +
    '<div class="gc-wizard-row">' +
    action('gc-wizard', icon('camera', 18) + '<span>' + t('Vyfotit s průvodcem', 'Guided photos') + '</span>', SIDES.some((x) => S.sides[x]?.lines) ? 'btn btn-secondary' : 'btn btn-primary') +
    '<small>' +
    e(t('Průvodce poradí, jak kartu vyfotit, a vyfotí sám.', 'The wizard tells you how to shoot the card and takes the photo itself.')) +
    '</small></div>' +
    '<div class="segmented gc-tabs" data-gc-tabs role="tablist"></div>' +
    '<div class="gc-work" data-gc-work></div><div class="gc-measure" data-gc-measure aria-live="polite"></div></section>' +
    '<section class="panel gc-ai" data-gc-ai aria-live="polite"></section>' +
    '<section class="panel"><div class="panel-head"><h2>' +
    icon('award', 18) +
    t('Co centrování dovolí', 'What the centering allows') +
    '</h2></div><div data-gc-grades></div><p class="fineprint">' +
    e(
      t(
        'Nejlepší známka podle tabulky centrování každé firmy. Rohy, hrany a povrch ji můžou snížit (AI grading výše). Odhad Rarityfolia, ne známka grading firmy. S PSA, BGS, CGC, TAG, SGC, ACE ani PCA nejsme spojeni. Tabulky ověřeny ',
        'The best grade each company’s centering table allows. Corners, edges and surface can lower it (AI grading above). A Rarityfolio estimate, not a grade from a grading company. We are not affiliated with PSA, BGS, CGC, TAG, SGC, ACE or PCA. Tables checked ',
      ) +
        date(STANDARDS.checked) +
        '.',
    ) +
    '</p></section><div class="gc-save" data-gc-save></div></div>'
  );
}

/* ---------- Painting ---------- */
function paint() {
  const main = S?.main;
  if (!main?.isConnected) return;
  const tabs = main.querySelector('[data-gc-tabs]');
  if (!tabs) return;
  // One primary action: the guided capture only until something is measured.
  const wiz = main.querySelector('.gc-wizard-row [data-action="gc-wizard"]');
  if (wiz) {
    const measured = SIDES.some((x) => S.sides[x]?.lines);
    wiz.classList.toggle('btn-primary', !measured);
    wiz.classList.toggle('btn-secondary', measured);
  }
  const tiltDone = TILTS.filter((k) => S.tilts[k]?.canvas || S.tilts[k]?.preview).length;
  tabs.innerHTML = SIDES.map((s) => {
    const sd = S.sides[s];
    const m = sd?.lines ? measureLines(sd.lines, sd.at) : null;
    return (
      '<button type="button" role="tab" data-action="gc-side" data-side="' +
      s +
      '" class="' +
      (S.active === s ? 'is-active' : '') +
      '" aria-selected="' +
      (S.active === s) +
      '"><span>' +
      sideName(s) +
      '</span>' +
      (m ? '<b>' + splitText(m.left, m.right) + ' · ' + splitText(m.top, m.bottom) + '</b>' : '') +
      '</button>'
    );
  }).join('') +
    '<button type="button" role="tab" data-action="gc-side" data-side="tilt" class="' +
    (S.active === 'tilt' ? 'is-active' : '') +
    '" aria-selected="' +
    (S.active === 'tilt') +
    '"><span>' +
    t('Šikmo', 'Angled') +
    '</span><b>' +
    tiltDone +
    '/2</b></button>';
  const work = main.querySelector('[data-gc-work]');
  if (S.active === 'tilt') {
    work.innerHTML = tiltHtml();
    drawTilts();
    renderMeasure();
    renderGrades();
    renderSave();
    renderAi();
    return;
  }
  const sd = side();
  // A photo whose card was not found has no lines yet: only the corners can be edited.
  if (sd && !sd.lines && sd.img) {
    S.mode = 'corners';
    sd.cornersDraft ||= defaultCorners(sd.img.naturalWidth, sd.img.naturalHeight);
  }
  if (S.busy === S.active) work.innerHTML = '<div class="gc-busy"><span class="spinner" aria-hidden="true"></span>' + e(t('Narovnávám kartu a hledám okraje…', 'Straightening the card and finding the borders…')) + '</div>';
  else if (!sd) work.innerHTML = emptyHtml();
  else {
    work.innerHTML =
      (sd.error ? '<p class="v2-alert">' + e(t(...errors[sd.error])) + '</p>' : '') +
      '<div class="gc-stage" tabindex="0" aria-label="' +
      e(S.mode === 'corners' ? t('Rohy karty na fotce', 'Card corners on the photo') : t('Narovnaná karta s čarami okrajů', 'Straightened card with border lines')) +
      '"><canvas class="gc-img"></canvas><svg class="gc-svg" role="presentation" preserveAspectRatio="none"></svg><canvas class="gc-loupe" width="' +
      LOUPE.px +
      '" height="' +
      LOUPE.px +
      '" hidden></canvas></div>' +
      toolsHtml(sd);
    drawStage();
  }
  renderMeasure();
  renderGrades();
  renderSave();
  renderAi();
}

function emptyHtml() {
  const s = S.active;
  return (
    '<div class="gc-empty"><p><b>' +
    e(s === 'front' ? t('Vyfoť přední stranu karty', 'Photograph the front') : t('Vyfoť zadní stranu karty', 'Photograph the back')) +
    '</b></p><ul class="gc-tips">' +
    [
      t('Vyndej kartu z obalu a polož ji na tmavou matnou podložku.', 'Take the card out of its sleeve and lay it on a dark matte mat.'),
      t('Foť kolmo shora, asi z 25–30 cm, se zoomem 2×. Zblízka se hrany prohnou.', 'Shoot straight down from about 25–30 cm with 2× zoom. Up close the edges bend.'),
      t('Rozptýlené světlo, bez blesku a bez odlesku na kartě.', 'Diffuse light, no flash, no glare on the card.'),
      t('Karta má zabírat většinu záběru, celá i s rohy.', 'The card should fill most of the frame, corners included.'),
    ]
      .map((x) => '<li>' + e(x) + '</li>')
      .join('') +
    '</ul><div class="gc-pick">' +
    '<label class="btn ' +
    (cameraSupported() ? 'btn-secondary' : 'btn-primary') +
    '">' +
    icon('camera', 18) +
    '<span>' +
    t('Systémový fotoaparát', 'System camera') +
    '</span><input type="file" accept="image/*" capture="environment" data-gc-file="' +
    s +
    '" hidden></label><label class="btn btn-secondary">' +
    icon('upload', 18) +
    '<span>' +
    t('Nahrát fotku', 'Upload photo') +
    '</span><input type="file" accept="image/*" data-gc-file="' +
    s +
    '" hidden></label></div><p class="fineprint">' +
    e(t('Fotka zůstává v telefonu. Uloží se jen narovnaný náhled a čáry, když měření uložíš.', 'The photo stays on your device. Only the straightened preview and the lines are stored when you save.')) +
    '</p></div>'
  );
}

function toolsHtml(sd) {
  if (S.mode === 'corners')
    return (
      '<p class="fineprint gc-hint">' +
      e(t('Přetáhni čtyři body na rohy karty. Lupa ukáže detail.', 'Drag the four points onto the card corners. The loupe shows the detail.')) +
      '</p><div class="gc-tools">' +
      action('gc-corners-apply', icon('check', 18) + '<span>' + t('Narovnat', 'Straighten') + '</span>', 'btn btn-primary btn-sm') +
      (sd.lines ? action('gc-corners-cancel', t('Zpět', 'Back'), 'btn btn-ghost btn-sm') : '') +
      '</div>'
    );
  const sel = S.sel;
  const vertical = sel && VERTICAL.has(sel.key.split('.')[1]);
  return (
    '<p class="fineprint gc-hint">' +
    e(
      t(
        'Tyrkysové čáry = hrana karty, fialové = tištěný rámeček. Táhni úchyt (natočí čáru) nebo čáru (posune ji).',
        'Cyan lines = card cut, magenta = printed frame. Drag a handle (tilts the line) or the line (moves it).',
      ),
    ) +
    '</p>' +
    (sel
      ? '<div class="gc-nudge"><span>' +
        e((sel.key.startsWith('outer') ? t('Hrana ', 'Cut ') : t('Rámeček ', 'Frame ')) + edgeName(sel.key.split('.')[1]).toLowerCase()) +
        '</span>' +
        action('gc-nudge', icon(vertical ? 'left' : 'up', 18), 'icon-btn sm', 'data-step="-1" aria-label="' + e(t('Posunout o 0,05 mm', 'Move by 0.05 mm')) + '"') +
        action('gc-nudge', icon(vertical ? 'right' : 'down', 18), 'icon-btn sm', 'data-step="1" aria-label="' + e(t('Posunout o 0,05 mm', 'Move by 0.05 mm')) + '"') +
        '<small>0,05 mm</small></div>'
      : '') +
    '<div class="gc-tools">' +
    (sd.img ? action('gc-auto', icon('refresh', 16) + '<span>' + t('Znovu automaticky', 'Detect again') + '</span>', 'btn btn-ghost btn-sm') : '') +
    (sd.img ? action('gc-corners', centeringIcon(16) + '<span>' + t('Upravit rohy', 'Adjust corners') + '</span>', 'btn btn-ghost btn-sm') : '') +
    (sd.img ? action('gc-rotate', icon('refresh', 16) + '<span>' + t('Otočit o 180°', 'Rotate 180°') + '</span>', 'btn btn-ghost btn-sm') : '') +
    action('gc-clear', icon('camera', 16) + '<span>' + t('Nová fotka', 'New photo') + '</span>', 'btn btn-ghost btn-sm') +
    '</div>'
  );
}

/* ---------- Stage: canvas + SVG overlay ---------- */
function drawStage() {
  const stage = S.main.querySelector('.gc-stage');
  const sd = side();
  if (!stage || !sd) return;
  const cv = stage.querySelector('.gc-img');
  const svg = stage.querySelector('.gc-svg');
  if (S.mode === 'corners') {
    const k = Math.min(1, DISPLAY_H / Math.max(sd.img.naturalWidth, sd.img.naturalHeight));
    cv.width = Math.round(sd.img.naturalWidth * k);
    cv.height = Math.round(sd.img.naturalHeight * k);
    cv.getContext('2d').drawImage(sd.img, 0, 0, cv.width, cv.height);
    svg.setAttribute('viewBox', '0 0 ' + sd.img.naturalWidth + ' ' + sd.img.naturalHeight);
    stage.style.aspectRatio = sd.img.naturalWidth + ' / ' + sd.img.naturalHeight;
    stage.style.setProperty('--gc-ratio', String(sd.img.naturalWidth / sd.img.naturalHeight));
  } else {
    const src = sd.canvas;
    if (!src) {
      // A saved report: the preview loads first.
      if (sd.preview) loadPreview(sd).then(() => S.main?.isConnected && side() === sd && drawStage());
      cv.width = Math.round(sd.size.w * 10);
      cv.height = Math.round(sd.size.h * 10);
    } else {
      const k = Math.min(1, DISPLAY_H / src.height);
      cv.width = Math.round(src.width * k);
      cv.height = Math.round(src.height * k);
      cv.getContext('2d').drawImage(src, 0, 0, cv.width, cv.height);
    }
    svg.setAttribute('viewBox', '0 0 ' + sd.size.w + ' ' + sd.size.h);
    stage.style.aspectRatio = sd.size.w + ' / ' + sd.size.h;
    stage.style.setProperty('--gc-ratio', String(sd.size.w / sd.size.h));
  }
  drawOverlay();
  if (!stage.dataset.bound) bindStage(stage);
}

export async function loadPreview(sd) {
  const img = new Image();
  img.src = sd.preview;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  c.getContext('2d').drawImage(img, 0, 0);
  sd.canvas = c;
  sd.ppm = c.height / sd.size.h;
}

const lineAt = (l, v) => l.a + l.b * v;
function handlePoints(sd) {
  const out = [];
  for (const k of ['outer', 'inner'])
    for (const edge of EDGES) {
      const l = sd.lines[k][edge];
      const stations = VERTICAL.has(edge) ? sd.handles.y : sd.handles.x;
      stations.forEach((s, idx) => out.push({ key: k + '.' + edge, idx, x: VERTICAL.has(edge) ? lineAt(l, s) : s, y: VERTICAL.has(edge) ? s : lineAt(l, s) }));
    }
  return out;
}
function drawOverlay() {
  const svg = S.main.querySelector('.gc-svg');
  const sd = side();
  if (!svg || !sd) return;
  if (S.mode === 'corners') {
    const c = sd.cornersDraft;
    const longSide = Math.max(sd.img.naturalWidth, sd.img.naturalHeight);
    const r = longSide * 0.022;
    const hr = longSide * 0.056;
    const cr = r * 0.55;
    svg.innerHTML =
      '<polygon class="gc-quad" points="' +
      c.map((p) => p.join(',')).join(' ') +
      '"/>' +
      c
        .map(
          (p, i) =>
            '<g class="gc-hit">' +
            '<circle class="gc-touch" cx="' + p[0] + '" cy="' + p[1] + '" r="' + hr + '"/>' +
            '<circle class="gc-handle' + (S.sel?.corner === i ? ' is-sel' : '') + '" cx="' + p[0] + '" cy="' + p[1] + '" r="' + r + '"/>' +
            '<line class="gc-cross" x1="' + (p[0] - cr) + '" y1="' + p[1] + '" x2="' + (p[0] + cr) + '" y2="' + p[1] + '"/>' +
            '<line class="gc-cross" x1="' + p[0] + '" y1="' + (p[1] - cr) + '" x2="' + p[0] + '" y2="' + (p[1] + cr) + '"/>' +
            '</g>',
        )
        .join('');
    return;
  }
  const { w, h } = sd.size;
  const seg = (k, edge) => {
    const l = sd.lines[k][edge];
    const cls = 'gc-line ' + (k === 'outer' ? 'is-outer' : 'is-inner') + (l.found === false ? ' is-guess' : '') + (S.sel?.key === k + '.' + edge ? ' is-sel' : '');
    return VERTICAL.has(edge)
      ? '<line class="' + cls + '" x1="' + lineAt(l, 0) + '" y1="0" x2="' + lineAt(l, h) + '" y2="' + h + '"/>'
      : '<line class="' + cls + '" x1="0" y1="' + lineAt(l, 0) + '" x2="' + w + '" y2="' + lineAt(l, w) + '"/>';
  };
  const m = measureLines(sd.lines, sd.at);
  // Border widths printed inside each border, at the middle of the edge.
  const label = (edge, value) => {
    const o = sd.lines.outer[edge],
      i = sd.lines.inner[edge];
    const mid = VERTICAL.has(edge) ? h / 2 : w / 2;
    const pos = (lineAt(o, mid) + lineAt(i, mid)) / 2;
    const [x, y] = VERTICAL.has(edge) ? [pos, mid] : [mid, pos];
    const rot = VERTICAL.has(edge) ? ' transform="rotate(-90 ' + x + ' ' + y + ')"' : '';
    return '<text class="gc-label" x="' + x + '" y="' + y + '"' + rot + '>' + e(mm(value).replace(' mm', '')) + '</text>';
  };
  const alt = S.active === 'front' ? sd.template?.alt : null;
  const altSeg = (edge) => {
    const l = alt[edge];
    return VERTICAL.has(edge)
      ? '<line class="gc-line is-alt" x1="' + lineAt(l, 0) + '" y1="0" x2="' + lineAt(l, h) + '" y2="' + h + '"/>'
      : '<line class="gc-line is-alt" x1="0" y1="' + lineAt(l, 0) + '" x2="' + w + '" y2="' + lineAt(l, w) + '"/>';
  };
  svg.innerHTML =
    (alt ? Object.keys(alt).map(altSeg).join('') : '') +
    EDGES.map((edge) => seg('outer', edge) + seg('inner', edge)).join('') +
    label('left', m.left) +
    label('right', m.right) +
    label('top', m.top) +
    label('bottom', m.bottom) +
    handlePoints(sd)
      .map(
        (p) =>
          '<g class="gc-hit">' +
          '<circle class="gc-touch" cx="' + p.x + '" cy="' + p.y + '" r="4.8"/>' +
          '<circle class="gc-handle ' +
          (p.key.startsWith('outer') ? 'is-outer' : 'is-inner') +
          (S.sel?.key === p.key && S.sel?.idx === p.idx ? ' is-sel' : '') +
          '" cx="' + p.x + '" cy="' + p.y + '" r="2.1"/>' +
          '</g>',
      )
      .join('') +
    // Places the quality check wants retaken (glare) or checked.
    (sd.issues || [])
      .filter((i) => i.box && (i.code === 'glare' || i.level === 'retake'))
      .map((i) => '<rect class="gc-issue' + (i.level === 'retake' ? ' is-retake' : '') + '" x="' + i.box.x + '" y="' + i.box.y + '" width="' + i.box.w + '" height="' + i.box.h + '" rx="1"/>')
      .join('') +
    aiPins(sd);
}

/* ---------- Dragging, loupe, keyboard ---------- */
function bindStage(stage) {
  stage.dataset.bound = '1';
  const svg = stage.querySelector('.gc-svg');
  let drag = null;
  const local = (ev) => {
    const pt = svg.createSVGPoint();
    pt.x = ev.clientX;
    pt.y = ev.clientY;
    return pt.matrixTransform(svg.getScreenCTM().inverse());
  };
  const unitsPerPx = () => svg.viewBox.baseVal.width / svg.getBoundingClientRect().width;
  svg.addEventListener('pointerdown', (ev) => {
    const sd = side();
    if (!sd) return;
    const p = local(ev);
    const reach = 24 * unitsPerPx();
    if (S.mode === 'corners') {
      let best = -1,
        bd = Infinity;
      sd.cornersDraft.forEach((c, i) => {
        const d = Math.hypot(c[0] - p.x, c[1] - p.y);
        if (d < bd) (bd = d), (best = i);
      });
      if (bd > reach * 2) return;
      drag = { corner: best, dx: sd.cornersDraft[best][0] - p.x, dy: sd.cornersDraft[best][1] - p.y };
      S.sel = { corner: best };
    } else {
      const pts = handlePoints(sd);
      let best = null,
        bd = Infinity;
      for (const h of pts) {
        const d = Math.hypot(h.x - p.x, h.y - p.y);
        if (d < bd) (bd = d), (best = h);
      }
      if (best && bd <= reach) drag = { key: best.key, idx: best.idx, off: VERTICAL.has(best.key.split('.')[1]) ? best.x - p.x : best.y - p.y };
      else {
        // Near a line: move the whole line.
        let lineBest = null,
          ld = Infinity;
        for (const k of ['outer', 'inner'])
          for (const edge of EDGES) {
            const l = sd.lines[k][edge];
            const d = VERTICAL.has(edge) ? Math.abs(lineAt(l, p.y) - p.x) : Math.abs(lineAt(l, p.x) - p.y);
            if (d < ld) (ld = d), (lineBest = k + '.' + edge);
          }
        if (!lineBest || ld > reach * 0.6) return;
        const edge = lineBest.split('.')[1];
        drag = { key: lineBest, idx: 'line', start: VERTICAL.has(edge) ? p.x : p.y, a0: get(sd, lineBest).a };
      }
      S.sel = { key: drag.key, idx: drag.idx };
    }
    ev.preventDefault();
    svg.setPointerCapture(ev.pointerId);
    move(ev);
    renderTools();
  });
  const move = (ev) => {
    if (!drag) return;
    const sd = side();
    const p = local(ev);
    if (S.mode === 'corners') {
      sd.cornersDraft[drag.corner] = [p.x + drag.dx, p.y + drag.dy];
      loupe(ev, sd.cornersDraft[drag.corner]);
    } else {
      const edge = drag.key.split('.')[1];
      const v = VERTICAL.has(edge);
      const l = get(sd, drag.key);
      if (drag.idx === 'line') l.a = drag.a0 + ((v ? p.x : p.y) - drag.start);
      else {
        const st = v ? sd.handles.y : sd.handles.x;
        const pos = [lineAt(l, st[0]), lineAt(l, st[1])];
        pos[drag.idx] = (v ? p.x : p.y) + drag.off;
        const b = Math.max(-0.05, Math.min(0.05, (pos[1] - pos[0]) / (st[1] - st[0])));
        l.b = b;
        l.a = pos[drag.idx] - b * st[drag.idx];
      }
      touched(sd, l);
      const at = drag.idx === 'line' ? (v ? p.y : p.x) : (v ? sd.handles.y : sd.handles.x)[drag.idx];
      loupe(ev, v ? [lineAt(l, at), at] : [at, lineAt(l, at)]);
    }
    schedule();
  };
  svg.addEventListener('pointermove', move);
  const up = () => {
    if (!drag) return;
    drag = null;
    stage.querySelector('.gc-loupe').hidden = true;
    schedule(true);
  };
  svg.addEventListener('pointerup', up);
  svg.addEventListener('pointercancel', up);
  stage.addEventListener('keydown', (ev) => {
    if (!S.sel?.key || S.mode !== 'lines') return;
    const v = VERTICAL.has(S.sel.key.split('.')[1]);
    const dir = { ArrowLeft: v ? -1 : 0, ArrowRight: v ? 1 : 0, ArrowUp: v ? 0 : -1, ArrowDown: v ? 0 : 1 }[ev.key];
    if (!dir) return;
    ev.preventDefault();
    nudge(dir * (ev.shiftKey ? 10 : 1));
  });
}
const get = (sd, key) => {
  const [k, edge] = key.split('.');
  return sd.lines[k][edge];
};
/** A line moved by hand: its uncertainty is the pixel size of the preview, not the fit. */
function touched(sd, l) {
  l.sigma = Math.max(0.5 / (sd.ppm || PPM.good), 0.015);
  delete l.found;
  sd.manual = true;
  S.dirty = true;
}
function nudge(steps) {
  const sd = side();
  if (!sd || !S.sel?.key) return;
  const l = get(sd, S.sel.key);
  l.a += steps * NUDGE;
  touched(sd, l);
  schedule(true);
}

let frame = 0,
  full = false;
/** Redraw the overlay on the next frame; `all` also refreshes the numbers and grades. */
function schedule(all = false) {
  full = full || all;
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    drawOverlay();
    renderMeasure();
    if (full) {
      renderGrades();
      renderSave();
      renderTabs();
    }
    full = false;
  });
}
function renderTabs() {
  const tabs = S.main?.querySelector('[data-gc-tabs]');
  if (!tabs) return;
  for (const btn of tabs.querySelectorAll('[data-side]')) {
    const sd = S.sides[btn.dataset.side];
    const m = sd?.lines ? measureLines(sd.lines, sd.at) : null;
    const b = btn.querySelector('b');
    const text = m ? splitText(m.left, m.right) + ' · ' + splitText(m.top, m.bottom) : '';
    if (b) b.textContent = text;
  }
}
function renderTools() {
  const tools = S.main?.querySelector('.gc-stage')?.parentElement;
  if (!tools) return;
  tools.querySelector('.gc-hint')?.remove();
  tools.querySelector('.gc-nudge')?.remove();
  tools.querySelector('.gc-tools')?.remove();
  tools.insertAdjacentHTML('beforeend', toolsHtml(side()));
}

/** The loupe: 4 × 4 mm around `pt` (stage units), above the finger. */
function loupe(ev, pt) {
  const stage = S.main.querySelector('.gc-stage');
  const lp = stage.querySelector('.gc-loupe');
  const sd = side();
  const ctx = lp.getContext('2d');
  const box = stage.getBoundingClientRect();
  const corners = S.mode === 'corners';
  const src = corners ? sd.img : sd.canvas;
  if (!src) return;
  // Source pixels per stage unit.
  const k = corners ? 1 : sd.ppm;
  const half = corners ? Math.max(sd.img.naturalWidth, sd.img.naturalHeight) * 0.025 : LOUPE.mm / 2;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, LOUPE.px, LOUPE.px);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(src, (pt[0] - half) * k, (pt[1] - half) * k, 2 * half * k, 2 * half * k, 0, 0, LOUPE.px, LOUPE.px);
  const to = (x, y) => [((x - pt[0] + half) / (2 * half)) * LOUPE.px, ((y - pt[1] + half) / (2 * half)) * LOUPE.px];
  ctx.lineWidth = 1;
  if (!corners)
    for (const kk of ['outer', 'inner'])
      for (const edge of EDGES) {
        const l = sd.lines[kk][edge];
        ctx.strokeStyle = kk === 'outer' ? '#22d3ee' : '#e879f9';
        ctx.beginPath();
        const [a, b] = VERTICAL.has(edge) ? [to(lineAt(l, pt[1] - half), pt[1] - half), to(lineAt(l, pt[1] + half), pt[1] + half)] : [to(pt[0] - half, lineAt(l, pt[0] - half)), to(pt[0] + half, lineAt(l, pt[0] + half))];
        ctx.moveTo(...a);
        ctx.lineTo(...b);
        ctx.stroke();
      }
  ctx.strokeStyle = 'rgba(255,255,255,.85)';
  ctx.beginPath();
  ctx.moveTo(LOUPE.px / 2, LOUPE.px / 2 - 10);
  ctx.lineTo(LOUPE.px / 2, LOUPE.px / 2 + 10);
  ctx.moveTo(LOUPE.px / 2 - 10, LOUPE.px / 2);
  ctx.lineTo(LOUPE.px / 2 + 10, LOUPE.px / 2);
  ctx.stroke();
  const x = Math.min(box.width - LOUPE.px - 4, Math.max(4, ev.clientX - box.left - LOUPE.px / 2));
  let y = ev.clientY - box.top - LOUPE.px - 36;
  if (y < 4) y = ev.clientY - box.top + 36;
  lp.style.left = x + 'px';
  lp.style.top = y + 'px';
  lp.hidden = false;
}

/* ---------- Numbers, grades, save ---------- */
/**
 * What to tell about a measured side: the photo issues from the quality check (G2; for older or
 * saved measurements the quality numbers), the line flags (live: moving a line clears them) and
 * the measurement itself. Each entry: { text, level, retake }.
 */
function warnings(sd, m) {
  const out = [];
  const q = sd.quality || {};
  const photoIssues = sd.issues?.length
    ? sd.issues.filter((i) => i.code !== 'cut_uncertain' && i.code !== 'frame_uncertain')
    : [
        ...(q.sourcePpm && q.sourcePpm < PPM.good ? [{ code: 'low_ppm', level: 'warn', value: q.sourcePpm }] : []),
        ...(q.keystone > 0.05 ? [{ code: 'askew', level: 'warn' }] : []),
        ...(q.residual > 1.5 ? [{ code: 'bent', level: 'warn' }] : []),
        ...(q.touches ? [{ code: 'touches', level: 'warn' }] : []),
      ];
  for (const i of photoIssues) out.push({ text: issueText(i), level: i.level });
  if (m.err > 2)
    out.push({
      text: t(
        'Měření je nejisté (± ' + m.err.toFixed(1).replace('.', ',') + ' bodu). Dolaď čáry s lupou, nebo vyfoť kartu ostřeji a zblízka na tmavé podložce.',
        'The measurement is uncertain (± ' + m.err.toFixed(1) + ' points). Fine-tune the lines with the loupe, or take a sharper close photo on a dark mat.',
      ),
      level: 'warn',
    });
  for (const edge of EDGES) if (sd.lines.outer[edge].found === false) out.push({ text: issueText({ code: 'cut_uncertain', edge }), level: 'warn' });
  for (const edge of EDGES) if (sd.lines.inner[edge].found === false) out.push({ text: issueText({ code: 'frame_uncertain', edge }), level: 'warn' });
  if (m.skewDeg > 0.2) out.push({ text: t('Rámeček je vůči hraně pootočený o ' + m.skewDeg.toFixed(2).replace('.', ',') + '°: možný šikmý ořez (diamond cut).', 'The frame is turned ' + m.skewDeg.toFixed(2) + '° against the cut: possible diamond cut.'), level: 'warn' });
  return out;
}
/** Issues as a list; a photo that should be retaken gets the buttons to do it. */
function issuesHtml(list, stepKey) {
  if (!list.length) return '';
  const retake = list.some((w) => w.level === 'retake');
  return (
    '<ul class="v2-warn gc-issues">' +
    list.map((w) => '<li class="' + (w.level === 'retake' ? 'is-retake' : '') + '">' + e(w.text) + '</li>').join('') +
    '</ul>' +
    (retake
      ? '<div class="gc-retake"><b>' +
        e(t('Pro přesný výsledek vyfoť znovu.', 'Retake the photo for an exact result.')) +
        '</b>' +
        retakeButtons(stepKey) +
        '</div>'
      : '')
  );
}
const retakeButtons = (key) =>
  action('gc-wizard', icon('camera', 16) + '<span>' + t('Vyfotit znovu', 'Retake') + '</span>', 'btn btn-secondary btn-sm', 'data-step="' + key + '" data-only="1"') +
  '<label class="btn btn-secondary btn-sm">' +
  icon('upload', 16) +
  '<span>' +
  t('Jiná fotka', 'Other photo') +
  '</span><input type="file" accept="image/*" data-gc-file="' +
  key +
  '" hidden></label>';
function renderMeasure() {
  const box = S.main?.querySelector('[data-gc-measure]');
  if (!box) return;
  if (S.active === 'tilt') {
    box.innerHTML = '';
    return;
  }
  const sd = side();
  if (!sd?.lines || S.mode === 'corners') {
    box.innerHTML = '';
    return;
  }
  const m = measureLines(sd.lines, sd.at);
  const warn = warnings(sd, m);
  box.innerHTML =
    '<div class="gc-numbers">' +
    EDGES.map((edge) => '<div><small>' + edgeName(edge) + '</small><b>' + mm(m[edge]) + '</b></div>').join('') +
    '</div><div class="gc-splits"><div><small>' +
    t('Vlevo / vpravo', 'Left / right') +
    '</small><b>' +
    splitText(m.left, m.right) +
    '</b><small>' +
    pp(m.lrErr) +
    '</small></div><div><small>' +
    t('Nahoře / dole', 'Top / bottom') +
    '</small><b>' +
    splitText(m.top, m.bottom) +
    '</b><small>' +
    pp(m.tbErr) +
    '</small></div></div>' +
    templateHtml(sd) +
    issuesHtml(warn, S.active) +
    '<p class="fineprint">' +
    e(
      (sd.manual ? t('Čáry upravené ručně', 'Lines adjusted by hand') : t('Čáry nalezené automaticky', 'Lines found automatically')) +
        (sd.quality?.sourcePpm ? ' · ' + Math.round(sd.quality.sourcePpm) + ' px/mm' : '') +
        ' · ' +
        t('měří se na koncích každé hrany, platí horší místo', 'measured at both ends of each edge, the worse point counts'),
    ) +
    '</p>';
}

export const sharesOf = (sd) => {
  if (!sd?.lines) return null;
  const m = measureLines(sd.lines, sd.at);
  return { lr: m.lr, tb: m.tb, err: m.err };
};
function gradeNote(g) {
  const out = [];
  if (g.limiting && g.next) {
    const lim = g.limiting === 'back' ? limitText(g.next.back) : limitText(g.next.front);
    out.push(
      g.limiting === 'both'
        ? t('na lepší známku brzdí přední i zadní strana', 'both sides hold back a better grade')
        : (g.limiting === 'front' ? t('lepší známku brzdí přední strana', 'the front holds back a better grade') : t('lepší známku brzdí zadní strana', 'the back holds back a better grade')) +
            ' (' +
            g.next.label +
            ': ' +
            lim +
            ')',
    );
  }
  if (g.lenient) out.push(t('s tolerancí PSA možná ', 'with PSA’s leeway maybe ') + g.lenient.label);
  if (g.scope === 'sports') out.push(t('CGC tuto hranici uvádí jen pro sportovní karty', 'CGC states this limit for sports cards only'));
  if (g.derivedBack) out.push(t('limit zadní strany odvozen z nižší známky', 'back limit taken from a lower grade'));
  if (g.frontOnly) out.push(t('změřena jen přední strana', 'front only'));
  if (g.backOnly) out.push(t('změřena jen zadní strana', 'back only'));
  return out.join(' · ');
}
function renderGrades() {
  const box = S.main?.querySelector('[data-gc-grades]');
  if (!box) return;
  const front = sharesOf(S.sides.front),
    back = sharesOf(S.sides.back);
  if (!front && !back) {
    box.innerHTML = '<p class="muted">' + e(t('Až vyfotíš přední a zadní stranu, uvidíš tu nejlepší možnou známku u každé firmy.', 'Photograph the front and the back to see the best possible grade at each company.')) + '</p>';
    return;
  }
  const all = allGrades(front, back);
  const row = (g, own = false) =>
    '<div class="row gc-grade' +
    (own ? ' is-own' : '') +
    '"><span class="row-main"><span class="row-title">' +
    e(own ? t('Rarityfolio · centrování', 'Rarityfolio · centering') : g.name) +
    '</span><span class="row-sub">' +
    e(gradeNote(g)) +
    '</span></span><span class="row-end">' +
    (g.borderline ? '<span class="chip warn">' + t('na hraně', 'borderline') + '</span>' : '') +
    '<b class="gc-grade-value">' +
    e(g.label) +
    '</b></span></div>';
  // PSA in view, the other companies folded (kept open once the user opens them).
  const [psa, ...rest] = all.companies;
  const open = box.querySelector('details.gc-more')?.open ? ' open' : '';
  box.innerHTML =
    '<div class="list">' +
    row(all.own, true) +
    row(psa) +
    '</div><details class="gc-more"' +
    open +
    '><summary>' +
    e(t('Další firmy: ', 'Other companies: ') + rest.map((g) => g.name).join(', ')) +
    '</summary><div class="list">' +
    rest.map((g) => row(g)).join('') +
    '</div></details>';
}
function renderSave() {
  const box = S.main?.querySelector('[data-gc-save]');
  if (!box) return;
  const any = SIDES.some((s) => S.sides[s]?.lines);
  if (!any) {
    box.innerHTML = '';
    return;
  }
  const both = SIDES.every((s) => S.sides[s]?.lines);
  box.innerHTML =
    (both ? '' : '<p class="muted">' + e(S.sides.front?.lines ? t('Vyfoť ještě zadní stranu: její centrování také rozhoduje.', 'Photograph the back too: its centering also counts.') : t('Vyfoť ještě přední stranu.', 'Photograph the front too.')) + '</p>') +
    '<div class="gc-save-row">' +
    action('gc-save', icon('check', 18) + '<span>' + (S.reportId ? (S.dirty ? t('Uložit změny', 'Save changes') : t('Uloženo', 'Saved')) : t('Uložit měření', 'Save measurement')) + '</span>', aiIsNext() || S.batch ? 'btn btn-secondary' : 'btn btn-primary', S.reportId && !S.dirty ? 'disabled' : '') +
    (S.reportId && !S.batch ? anchor('grades', {}, t('Všechna měření', 'All measurements'), 'btn btn-ghost') : '') +
    (S.batch ? action('gc-batch-next', icon('right', 18) + '<span>' + t('Uložit, ohodnotit AI a další karta', 'Save, AI-grade and next card') + '</span>', 'btn btn-primary') + anchor('grade-batch', { id: S.batch }, t('Zpět na dávku', 'Back to the batch'), 'btn btn-ghost') : '') +
    '</div><p class="fineprint">' +
    e(t('Uloží se čáry a narovnaný náhled každé strany (asi 0,3 MB). Původní fotka se neukládá.', 'Saves the lines and a straightened preview of each side (about 0.3 MB). The original photo is not stored.')) +
    '</p>';
}

/* ---------- Photo → measurement ---------- */
async function loadImage(file) {
  const img = new Image();
  img.src = URL.createObjectURL(file);
  await img.decode();
  return img;
}
const frameOf = (img, maxSide) => {
  const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas');
  c.width = Math.round(img.naturalWidth * k);
  c.height = Math.round(img.naturalHeight * k);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(img, 0, 0, c.width, c.height);
  return { data: ctx.getImageData(0, 0, c.width, c.height), k };
};
function toCanvas(image) {
  const c = document.createElement('canvas');
  c.width = image.width;
  c.height = image.height;
  c.getContext('2d').putImageData(new ImageData(image.data, image.width, image.height), 0, 0);
  return c;
}
/**
 * Runs the measurement on the photo of a side; corners (photo px) skip the automatic outline.
 * Returns { ok, issues } for the guided capture: ok = measured and no issue asks for a retake.
 */
/**
 * The outline the live camera saw (hint, photo px) decides when the automatic search fails or finds
 * something else than the card in the frame (a smaller rectangle, the mat): far apart or of another size.
 */
function trustHint(found, hint) {
  if (!hint) return false;
  if (!found) return true;
  const area = (c) => Math.abs(c.reduce((a, p, i) => a + p[0] * c[(i + 1) % 4][1] - c[(i + 1) % 4][0] * p[1], 0) / 2);
  const mid = (c) => [c.reduce((a, p) => a + p[0], 0) / 4, c.reduce((a, p) => a + p[1], 0) / 4];
  const [ax, ay] = mid(found),
    [bx, by] = mid(hint);
  const diag = Math.sqrt(area(hint));
  const ratio = area(found) / (area(hint) || 1);
  return Math.hypot(ax - bx, ay - by) > 0.25 * diag || ratio < 0.6 || ratio > 1.6;
}
async function neuralCorners(img, scale) {
  if (typeof document === 'undefined' || !img?.naturalWidth) return null;
  const W0 = img.naturalWidth,
    H0 = img.naturalHeight;
  // Detections come as corners 0-1 of the photo; portraitQuad turns them into photo px (upright
  // portrait order), and the measurement works at `scale` of the photo. (This used to read a
  // `quad` field that does not exist and to scale twice: the neural outline was never used, and
  // the classic edge search alone gave the skewed outlines.)
  const toPortraitPx = (corners) => {
    if (!corners || corners.length !== 4) return null;
    return portraitQuad(corners, W0, H0).map(([x, y]) => [x * scale, y * scale]);
  };
  // The card the photo is of: the largest detection near the middle.
  const pick = (list) =>
    (list || [])
      .filter((d) => d?.corners?.length === 4)
      .map((d) => {
        const cx = d.corners.reduce((a, p) => a + p[0], 0) / 4,
          cy = d.corners.reduce((a, p) => a + p[1], 0) / 4;
        return { d, rank: (d.size || 0) - Math.hypot(cx - 0.5, cy - 0.5) * 0.5 };
      })
      .sort((a, b) => b.rank - a.rank)[0]?.d || null;
  let weakLocal = null;
  try {
    let found = null;
    if (detWorker().state === 'ready' && typeof createImageBitmap === 'function') {
      const k = Math.min(1, 1280 / Math.max(W0, H0));
      const bitmap = await createImageBitmap(img, { resizeWidth: Math.round(W0 * k), resizeHeight: Math.round(H0 * k) });
      const res = await askWorker({ type: 'detect', bitmap, conf: 0.25, side: 640 }, [bitmap], 6000);
      found = pick(res?.quads);
    } else if (await ensureLocalDetector()) {
      found = pick(await detectOnDevice(img, W0, H0, 0.25));
    }
    if (found) {
      const px = toPortraitPx(found.corners);
      if ((found.score ?? 1) >= 0.4) return px;
      weakLocal = px;
    }
  } catch {}
  // Server QuadDet fallback (handles iOS/Safari devices where local ONNX isn't loaded or has low confidence).
  if (typeof navigator !== 'undefined' && navigator.onLine) {
    try {
      const k = Math.min(1, 640 / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k);
      c.height = Math.round(img.naturalHeight * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      const b64 = c.toDataURL('image/jpeg', 0.82).split(',')[1];
      const r = await api('scan-frame', { image: b64 });
      const best = pick((r?.cards || []).map((x) => ({ ...x, size: Math.max(...x.corners.map((p) => p[1])) - Math.min(...x.corners.map((p) => p[1])) })));
      if (best) return toPortraitPx(best.corners);
    } catch {}
  }
  return weakLocal;
}

async function measure(s, corners = null, hint = null) {
  const sd = S.sides[s];
  S.busy = s;
  paint();
  await new Promise((r) => setTimeout(r, 40)); // let the spinner show
  try {
    const big = frameOf(sd.img, MAX_SOURCE);
    const small = corners ? null : frameOf(sd.img, 640);
    // Run on-device neural QuadDet first (handles silver borders on light desks cleanly).
    const aiCorners = corners ? null : await neuralCorners(sd.img, big.k);
    let res = analyse(big.data, {
      small: small ? { image: small.data, sx: big.data.width / small.data.width, sy: big.data.height / small.data.height } : null,
      corners: corners ? corners.map(([x, y]) => [x * big.k, y * big.k]) : null,
      aiCorners,
    });
    // Only fall back to the live frame hint when its refined geometry is actually trustworthy
    // (never silently accept a skewed/chopped outline with high residual or odd borders).
    let viaHint = false;
    if (!corners && trustHint(res.error ? null : res.corners.map(([x, y]) => [x / big.k, y / big.k]), hint)) {
      const again = analyse(big.data, { corners: hint.map(([x, y]) => [x * big.k, y * big.k]) });
      const q = again.quality || {};
      if (!again.error && !(q.residual > 4.5) && !(q.keystone > 0.14)) {
        res = again;
        viaHint = true;
      }
    }
    if (res.error) {
      sd.error = res.error;
      sd.cornersDraft = (res.corners || defaultCorners(big.data.width, big.data.height)).map(([x, y]) => [x / big.k, y / big.k]);
      S.mode = 'corners';
      return { ok: false, issues: [t(...errors[res.error])] };
    }
    const quality = assess(res, { kind: 'flat' });
    Object.assign(sd, {
      error: null,
      corners: res.corners.map(([x, y]) => [x / big.k, y / big.k]),
      lines: res.lines,
      at: res.at,
      handles: res.handles,
      size: res.rect.size,
      ppm: res.rect.ppm,
      quality: { ...res.quality, light: quality.light, glare: quality.glare },
      issues: quality.issues,
      method: corners ? 'corners' : viaHint ? 'live' : 'auto',
      manual: false,
      canvas: toCanvas(res.rect.image),
      photoChanged: true,
    });
    S.mode = 'lines';
    S.sel = null;
    S.dirty = true;
    const retake = quality.issues.filter((i) => i.level === 'retake');
    if (s === 'front') setTimeout(() => runTemplate(sd), 60);
    return { ok: !retake.length, issues: retake.map(issueText) };
  } catch (err) {
    console.error(err);
    toast(say(err));
    return { ok: false, issues: [] };
  } finally {
    S.busy = null;
    paint();
  }
}

/* ---------- G4: the catalogue image as a template ---------- */
const templates = new Map();
/** Pixels of the catalogue image of the card (local assets only: remote images taint the canvas). */
async function templateImage() {
  const src = S.card?.image;
  if (!src?.startsWith('/assets/card-fronts/')) return null;
  if (!templates.has(src))
    templates.set(
      src,
      (async () => {
        const img = new Image();
        img.src = src;
        await img.decode();
        const c = document.createElement('canvas');
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0);
        return ctx.getImageData(0, 0, c.width, c.height);
      })().catch(() => null),
    );
  return templates.get(src);
}
/** Method B on the front: confirms, replaces or questions the frame lines of method A. */
async function runTemplate(sd) {
  if (!sd?.canvas || !sd.lines || sd.manual) return;
  const img = await templateImage();
  if (!img || S.sides.front !== sd) return;
  sd.template = { status: 'running' };
  renderMeasure();
  await new Promise((r) => setTimeout(r, 30));
  try {
    const check = templateCheck(rectOf(sd), sd.lines, img);
    if (!check.ok) sd.template = { status: 'no_match', score: check.score };
    else {
      const m = mergeTemplate(sd.lines, check);
      sd.lines = m.lines;
      sd.template = { status: 'ok', reg: check.reg, agree: m.agree, alt: m.alt };
      sd.quality = { ...(sd.quality || {}), templateScore: Math.round(check.reg.score * 1000) / 1000, templateDx: Math.round(check.reg.dx * 1000) / 1000, templateDy: Math.round(check.reg.dy * 1000) / 1000 };
    }
  } catch (err) {
    console.error(err);
    sd.template = { status: 'error' };
  }
  if (S.sides.front !== sd) return;
  if (S.active === 'front') drawOverlay();
  renderMeasure();
  renderGrades();
  renderTabs();
}
function templateHtml(sd) {
  const tp = sd.template;
  if (!tp || S.active !== 'front') return '';
  if (tp.status === 'running') return '<p class="gc-template">' + icon('refresh', 14) + e(t('Ověřuji polohu rámečku šablonou z katalogu…', 'Checking the frame against the catalogue image…')) + '</p>';
  if (tp.status === 'no_match') return '<p class="gc-template muted">' + e(t('Obrázek z katalogu se nepodařilo přiložit (jiný tisk nebo málo detailu). Platí měření z okrajů.', 'The catalogue image could not be aligned (another printing or too little detail). The border measurement stands.')) + '</p>';
  if (tp.status !== 'ok') return '';
  const differs = Object.entries(tp.agree || {}).filter(([, v]) => v === 'differs').map(([k]) => edgeName(k).toLowerCase());
  const replaced = Object.entries(tp.agree || {}).filter(([, v]) => v === 'template').map(([k]) => edgeName(k).toLowerCase());
  return (
    '<p class="gc-template">' +
    icon('check', 14) +
    e(
      t('Šablona z katalogu přiložena (shoda ' + Math.round(tp.reg.score * 100) + ' %). ', 'Catalogue image aligned (match ' + Math.round(tp.reg.score * 100) + ' %). ') +
        (differs.length
          ? t('Rámeček nesedí: ' + differs.join(', ') + '. Bílá čárkovaná čára ukazuje polohu podle ilustrace.', 'The frame differs: ' + differs.join(', ') + '. The dashed white line shows the position from the artwork.')
          : t('Rámeček sedí s ilustrací.', 'The frame agrees with the artwork.')) +
        (replaced.length ? t(' Doplněno podle šablony: ' + replaced.join(', ') + '.', ' Filled in from the template: ' + replaced.join(', ') + '.') : ''),
    ) +
    '</p>' +
    (tp.alt ? '<div class="gc-tools">' + action('gc-template-apply', icon('check', 16) + '<span>' + t('Použít polohu podle šablony', 'Use the template position') + '</span>', 'btn btn-secondary btn-sm') + '</div>' : '')
  );
}

/* ---------- Angled shots (surface, for the AI phase) ---------- */
async function measureTilt(key, hint = null) {
  const tl = S.tilts[key];
  S.busy = key;
  paint();
  await new Promise((r) => setTimeout(r, 40));
  try {
    const big = frameOf(tl.img, MAX_SOURCE);
    const small = frameOf(tl.img, 640);
    const aiCorners = await neuralCorners(tl.img, big.k);
    let res = analyse(big.data, {
      small: { image: small.data, sx: big.data.width / small.data.width, sy: big.data.height / small.data.height },
      aiCorners,
      tilt: true,
    });
    if (trustHint(res.error ? null : res.corners?.map(([x, y]) => [x / big.k, y / big.k]), hint)) {
      const again = analyse(big.data, { corners: hint.map(([x, y]) => [x * big.k, y * big.k]), tilt: true });
      if (!again.error) res = again;
    }
    if (res.error) {
      tl.error = res.error;
      tl.canvas = null;
      return { ok: false, issues: [t('Kartu na šikmé fotce nevidím celou. Nech kolem ní kousek podložky.', 'The card is not fully visible on the angled photo. Leave some mat around it.')] };
    }
    const step = steps().find((x) => x.key === key);
    const quality = assess(res, step);
    Object.assign(tl, { error: null, canvas: toCanvas(res.rect.image), quality: { ...res.quality, light: quality.light, glare: quality.glare }, issues: quality.issues, photoChanged: true });
    S.dirty = true;
    const retake = quality.issues.filter((i) => i.level === 'retake');
    return { ok: !retake.length, issues: retake.map(issueText) };
  } catch (err) {
    console.error(err);
    return { ok: false, issues: [] };
  } finally {
    S.busy = null;
    paint();
  }
}
function tiltHtml() {
  const all = steps().filter((x) => x.kind === 'tilt');
  const foil = isFoil();
  return (
    '<p class="gc-tilt-lead">' +
    e(
      foil === false
        ? t('Šikmé snímky ukážou škrábance a promáčkliny na povrchu. U karty bez foilu jsou doporučené.', 'Angled shots show scratches and dents on the surface. Recommended for a non-foil card.')
        : t('Šikmé snímky ukážou škrábance na foilu a promáčkliny. U foilových karet jsou potřeba. Vyhodnotí je AI v další fázi.', 'Angled shots show foil scratches and dents. Needed for foil cards. The AI phase will read them.'),
    ) +
    '</p><div class="gc-tilts">' +
    all
      .map((st) => {
        const tl = S.tilts[st.key];
        const busy = S.busy === st.key;
        const has = tl?.canvas || tl?.preview;
        const list = (tl?.issues || []).map((i) => ({ text: issueText(i), level: i.level }));
        return (
          '<figure class="gc-tilt"><div class="gc-tilt-img">' +
          (busy
            ? '<span class="spinner" aria-hidden="true"></span>'
            : tl?.canvas
              ? '<canvas data-gc-tilt="' + st.key + '"></canvas>'
              : tl?.preview
                ? '<img alt="" src="' + e(tl.preview) + '">'
                : '<span class="gc-tilt-empty">' + icon('camera', 28) + '</span>') +
          '</div><figcaption><b>' +
          e(st.title) +
          '</b><small>' +
          e(st.hint) +
          '</small>' +
          (tl?.error ? '<p class="v2-alert">' + e(t('Kartu na šikmé fotce nevidím celou. Zkus to znovu.', 'The card is not fully visible on the angled photo. Try again.')) + '</p>' : '') +
          (list.length ? '<ul class="v2-warn gc-issues">' + list.map((w) => '<li class="' + (w.level === 'retake' ? 'is-retake' : '') + '">' + e(w.text) + '</li>').join('') + '</ul>' : '') +
          '<div class="gc-tilt-actions">' +
          action('gc-wizard', icon('camera', 16) + '<span>' + (has ? t('Znovu', 'Retake') : t('Vyfotit', 'Take')) + '</span>', 'btn btn-secondary btn-sm', 'data-step="' + st.key + '" data-only="1"') +
          '<label class="btn btn-secondary btn-sm">' +
          icon('upload', 16) +
          '<span>' +
          t('Nahrát', 'Upload') +
          '</span><input type="file" accept="image/*" data-gc-file="' +
          st.key +
          '" hidden></label>' +
          (has ? action('gc-tilt-clear', icon('trash', 16), 'icon-btn sm', 'data-step="' + st.key + '" aria-label="' + e(t('Odebrat snímek', 'Remove the photo')) + '"') : '') +
          '</div></figcaption></figure>'
        );
      })
      .join('') +
    '</div>'
  );
}
function drawTilts() {
  for (const cv of S.main?.querySelectorAll('canvas[data-gc-tilt]') || []) {
    const src = S.tilts[cv.dataset.gcTilt]?.canvas;
    if (!src) continue;
    const k = Math.min(1, 700 / src.height);
    cv.width = Math.round(src.width * k);
    cv.height = Math.round(src.height * k);
    cv.getContext('2d').drawImage(src, 0, 0, cv.width, cv.height);
  }
}

/* ---------- Guided capture ---------- */
/** A photo from the wizard or a file: measured as a side or kept as an angled shot. */
/** hint: the card corners (photo px) the live camera saw, when the photo comes from the wizard. */
export async function takePhoto(key, file, hint = null) {
  const img = await loadImage(file);
  if (TILTS.includes(key)) {
    const old = S.tilts[key];
    if (old?.img) URL.revokeObjectURL(old.img.src);
    S.tilts[key] = { img, photoChanged: true };
    S.active = 'tilt';
    return measureTilt(key, hint);
  }
  const old = S.sides[key];
  if (old?.img) URL.revokeObjectURL(old.img.src);
  S.sides[key] = { img, method: 'auto', manual: false, photoChanged: true };
  S.active = key;
  return measure(key, null, hint);
}
/** The wizard (v2-grade-wizard.js) for one step, or from the first missing photo. */
function startWizard(stepKey) {
  const have = (k) => (TILTS.includes(k) ? S.tilts[k]?.canvas || S.tilts[k]?.preview : S.sides[k]?.lines);
  const first = stepKey || steps().find((x) => !have(x.key) && !(x.kind === 'tilt' && x.optional))?.key || 'front';
  location.hash = wizardHref(first);
}
function defaultCorners(w, h) {
  const ch = 0.8 * h,
    cw = Math.min(0.8 * w, (ch * CARD_MM.w) / CARD_MM.h);
  const x0 = (w - cw) / 2,
    y0 = (h - (cw * CARD_MM.h) / CARD_MM.w) / 2,
    y1 = h - y0;
  return [
    [x0, y0],
    [x0 + cw, y0],
    [x0 + cw, y1],
    [x0, y1],
  ];
}

/** JPEG as base64, as good as fits under maxBytes (the server's limit): quality first, then size. */
async function jpegFit(canvas, maxBytes, q = 0.9) {
  let src = canvas;
  for (;;) {
    const blob = await new Promise((r) => src.toBlob(r, 'image/jpeg', q));
    if (blob.size <= maxBytes || (q <= 0.7 && src.height < 900)) {
      const buf = new Uint8Array(await blob.arrayBuffer());
      let bin = '';
      for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
      return btoa(bin);
    }
    if (q > 0.72) q -= 0.06;
    else src = scaled(src, Math.round(src.height * 0.85));
  }
}
async function previewOf(sd) {
  return jpegFit(scaled(sd.canvas, PREVIEW_H), 780000, 0.9); // server limit 800 kB
}
const sideBody = (sd) =>
  sd?.lines
    ? {
        lines: sd.lines,
        size: sd.size,
        at: sd.at,
        ppm: sd.ppm || 0,
        sourcePpm: sd.quality?.sourcePpm || 0,
        method: sd.method,
        manual: !!sd.manual,
        quality: Object.fromEntries(Object.entries(sd.quality || {}).filter(([, v]) => Number.isFinite(v))),
        issues: (sd.issues || []).map(({ code, level, edge, region }) => ({ code, level, ...(edge ? { edge } : {}), ...(region ? { region } : {}) })),
      }
    : null;

export async function save(btn = null, quiet = false) {
  if (btn) btn.disabled = true;
  try {
    const photos = {};
    for (const s of SIDES) {
      if (S.sides[s]?.photoChanged && S.sides[s].canvas) photos[s] = await previewOf(S.sides[s]);
      else if (!S.sides[s] && S.reportId) photos[s] = null; // deleted in the wizard's materials
    }
    // Angled shots: the straightened photo and its quality; null removes a deleted one.
    const photoQuality = {};
    for (const k of TILTS) {
      const tl = S.tilts[k];
      if (tl?.photoChanged && tl.canvas) {
        photos[k] = await previewOf(tl);
        photoQuality[k] = {
          ...Object.fromEntries(Object.entries(tl.quality || {}).filter(([, v]) => Number.isFinite(v))),
          issues: (tl.issues || []).map(({ code, level, region }) => ({ code, level, ...(region ? { region } : {}) })),
        };
      } else if (!tl && S.reportId) photos[k] = null;
    }
    const body = { front: sideBody(S.sides.front), back: sideBody(S.sides.back), photos, photoQuality };
    // A saved report keeps its card unless the user picked another one (the wizard identifies it).
    if (S.reportId) body.id = S.reportId;
    if (S.copy) body.copy = S.copy;
    else if (S.printing) body.printing = S.printing;
    else if (S.card?.id) body.card = S.card.id;
    const r = await api('v2/grade-report', body);
    S.reportId = r.id;
    for (const s of SIDES) if (S.sides[s]) S.sides[s].photoChanged = false;
    for (const k of TILTS) if (S.tilts[k]) S.tilts[k].photoChanged = false;
    S.dirty = false;
    // The address now points at the saved report; the state stays (same key → same screen).
    const q = S.view === 'detail' ? { report: r.id, detail: 1, ...(S.active !== 'front' ? { side: S.active } : {}) } : { report: r.id };
    if (S.batch) q.batch = S.batch;
    S.key = ['', '', '', r.id].join('|');
    history.replaceState(null, '', href('centering', q));
    if (!quiet) toast(t('Měření uloženo', 'Measurement saved'));
    return true;
  } catch (err) {
    toast(say(err));
    return false;
  } finally {
    if (btn) btn.disabled = false;
    renderSave();
  }
}

/* ---------- G3: AI grading of corners, edges and surface ---------- */
const PLACE = {
  F1: ['přední strana, levý horní roh', 'front, top-left corner'],
  F2: ['přední strana, pravý horní roh', 'front, top-right corner'],
  F3: ['přední strana, pravý dolní roh', 'front, bottom-right corner'],
  F4: ['přední strana, levý dolní roh', 'front, bottom-left corner'],
  B1: ['zadní strana, levý horní roh', 'back, top-left corner'],
  B2: ['zadní strana, pravý horní roh', 'back, top-right corner'],
  B3: ['zadní strana, pravý dolní roh', 'back, bottom-right corner'],
  B4: ['zadní strana, levý dolní roh', 'back, bottom-left corner'],
  FT: ['přední strana, horní hrana', 'front, top edge'],
  FR: ['přední strana, pravá hrana', 'front, right edge'],
  FB: ['přední strana, dolní hrana', 'front, bottom edge'],
  FL: ['přední strana, levá hrana', 'front, left edge'],
  BT: ['zadní strana, horní hrana', 'back, top edge'],
  BR: ['zadní strana, pravá hrana', 'back, right edge'],
  BB: ['zadní strana, dolní hrana', 'back, bottom edge'],
  BL: ['zadní strana, levá hrana', 'back, left edge'],
  SF: ['povrch přední strany', 'front surface'],
  SB: ['povrch zadní strany', 'back surface'],
  centering: ['centrování', 'centering'],
};
export const placeName = (id) => (PLACE[id] ? t(...PLACE[id]) : id);
const DEFECT = {
  whitening: ['bělení', 'whitening'],
  ding: ['otlučení', 'ding'],
  soft_corner: ['měkký roh', 'soft corner'],
  bend: ['ohyb', 'bend'],
  chip: ['odštípnutí', 'chip'],
  rough_cut: ['nerovný ořez', 'rough cut'],
  silvering: ['stříbření', 'silvering'],
  scratch: ['škrábanec', 'scratch'],
  holo_scratch: ['škrábanec na foilu', 'holo scratch'],
  print_line: ['tisková čára', 'print line'],
  dent: ['promáčklina', 'dent'],
  crease: ['sklad', 'crease'],
  wave: ['zvlnění', 'wave'],
  stain: ['skvrna', 'stain'],
  ink_defect: ['vada tisku', 'ink defect'],
  fingerprint: ['otisk prstu (otři)', 'fingerprint (wipe it)'],
  other: ['jiná vada', 'other defect'],
  centering: ['centrování', 'centering'],
};
export const defectName = (d) => (DEFECT[d] ? t(...DEFECT[d]) : d);
export const sevName = (i) => [t('jen pod lupou', 'only under a loupe'), t('lehké', 'light'), t('viditelné', 'visible'), t('výrazné', 'heavy')][i] || '';
export const aiErrors = {
  ai_unavailable: ['AI teď není dostupná. Měření centrování funguje dál.', 'The AI is not available right now. Centering still works.'],
  ai_quota: ['Limit AI hodnocení je vyčerpaný. Zkus to později.', 'The AI limit is used up. Try again later.'],
  ai_inputs: ['Chybí fotky pro AI. Vyfoť přední i zadní stranu.', 'Photos for the AI are missing. Take the front and the back.'],
  measure_first: ['Nejdřív změř centrování.', 'Measure the centering first.'],
};

/** The straightened side as the pure modules expect it ({ image, ppm, size }). */
function rectOf(sd) {
  const c = sd.canvas;
  return { image: c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height), ppm: sd.ppm, size: sd.size };
}
/** Card corner (mm) where two outer lines meet. */
function cornerAt(lines, v, h) {
  const L = lines.outer[v],
    T = lines.outer[h];
  let x = L.a,
    y = T.a;
  for (let i = 0; i < 3; i++) {
    x = L.a + L.b * y;
    y = T.a + T.b * x;
  }
  return [x, y];
}
/**
 * Draws a rectangle of the source (centre cx, cy in px; `along` and `inward` unit vectors) onto
 * out at scale k: the strip's length runs left to right, the card side of the cut downwards.
 */
function drawStrip(out, ox, oy, w, h, src, cx, cy, along, inward, k) {
  const ctx = out.getContext('2d');
  ctx.save();
  ctx.beginPath();
  ctx.rect(ox, oy, w, h);
  ctx.clip();
  const ocx = ox + w / 2,
    ocy = oy + h / 2;
  ctx.setTransform(k * along[0], k * inward[0], k * along[1], k * inward[1], ocx - k * (along[0] * cx + along[1] * cy), ocy - k * (inward[0] * cx + inward[1] * cy));
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0);
  ctx.restore();
}
function label(out, x, y, text) {
  const ctx = out.getContext('2d');
  ctx.font = 'bold 22px sans-serif';
  const w = ctx.measureText(text).width + 12;
  ctx.fillStyle = 'rgba(0,0,0,.75)';
  ctx.fillRect(x + 4, y + 4, w, 28);
  ctx.fillStyle = '#fff';
  ctx.fillText(text, x + 10, y + 26);
}
const jpegOf = async (canvas, q = 0.9) => {
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', q));
  const buf = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  return btoa(bin);
};
const scaled = (src, height) => {
  const k = Math.min(1, height / src.height);
  const c = document.createElement('canvas');
  c.width = Math.round(src.width * k);
  c.height = Math.round(src.height * k);
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return c;
};
/** Contact sheets of the corners and edges, the straightened photos, and pixel whitening. */
export async function buildAiInputs() {
  const sides = SIDES.filter((s) => S.sides[s]?.canvas && S.sides[s]?.lines);
  const tile = 300,
    gap = 8;
  const corners = document.createElement('canvas');
  corners.width = 4 * tile + 3 * gap;
  corners.height = 2 * tile + gap;
  const cctx = corners.getContext('2d');
  cctx.fillStyle = '#000';
  cctx.fillRect(0, 0, corners.width, corners.height);
  const edges = document.createElement('canvas');
  const stripW = 1200;
  edges.width = stripW;
  edges.height = 8 * 128 + 7 * gap;
  const ectx = edges.getContext('2d');
  ectx.fillStyle = '#000';
  ectx.fillRect(0, 0, edges.width, edges.height);
  const wear = {};
  for (const s of SIDES) {
    const sd = S.sides[s];
    const row = s === 'front' ? 0 : 1;
    const p = s === 'front' ? 'F' : 'B';
    if (!sides.includes(s)) {
      for (let i = 0; i < 4; i++) label(corners, i * (tile + gap), row * (tile + gap), p + (i + 1) + ' –');
      continue;
    }
    const ppm = sd.ppm;
    const L = sd.lines;
    // Corners: 9 × 9 mm, the corner 1 mm in from the tile edge (a little table shows).
    const spec = [
      ['left', 'top', 1, 1],
      ['right', 'top', -1, 1],
      ['right', 'bottom', -1, -1],
      ['left', 'bottom', 1, -1],
    ];
    spec.forEach(([v, h, sx, sy], i) => {
      const [x, y] = cornerAt(L, v, h);
      const cx = (x + sx * 3.5) * ppm,
        cy = (y + sy * 3.5) * ppm;
      drawStrip(corners, i * (tile + gap), row * (tile + gap), tile, tile, sd.canvas, cx, cy, [1, 0], [0, 1], tile / (9 * ppm));
      label(corners, i * (tile + gap), row * (tile + gap), p + (i + 1));
    });
    // Edges: the middle 70 % of each edge, 1 mm of table and 3 mm of card.
    const dirs = {
      top: { along: [1, 0], inward: [0, 1] },
      right: { along: [0, 1], inward: [-1, 0] },
      bottom: { along: [-1, 0], inward: [0, -1] },
      left: { along: [0, -1], inward: [1, 0] },
    };
    ['top', 'right', 'bottom', 'left'].forEach((edge, i) => {
      const vertical = edge === 'left' || edge === 'right';
      const span = vertical ? sd.size.h : sd.size.w;
      const mid = span / 2;
      const pos = L.outer[edge].a + L.outer[edge].b * mid;
      const { along, inward } = dirs[edge];
      // Centre of the strip: 1 mm inside the cut (strip depth −1 … +3 mm).
      const cxm = vertical ? pos + inward[0] * 1 : mid,
        cym = vertical ? mid : pos + inward[1] * 1;
      const len = (vertical ? 88 : 63) * 0.7;
      const k = stripW / (len * ppm);
      const h = Math.round(4 * ppm * k);
      const y = (row * 4 + i) * (128 + gap);
      drawStrip(edges, 0, y, stripW, Math.min(128, h), sd.canvas, cxm * ppm, cym * ppm, along, inward, k);
      label(edges, 0, y, p + { top: 'T', right: 'R', bottom: 'B', left: 'L' }[edge]);
    });
    wear[s] = whitening(rectOf(sd), L);
  }
  const inputs = { corners: await jpegOf(corners), edges: await jpegOf(edges) };
  // The surface at 1 600 px (about 18 px/mm): scratches and print lines survive (was 1 024).
  for (const s of sides) inputs[s] = await jpegFit(scaled(S.sides[s].canvas, 1600), 1400000, 0.9);
  for (const k of TILTS) if (S.tilts[k]?.canvas) inputs[k] = await jpegFit(scaled(S.tilts[k].canvas, 1600), 1400000, 0.9);
  return { inputs, wear };
}

/** Without the AI: centering and pixel whitening only (a preview, not the full grade). */
export function localEstimate() {
  const centering = { front: sharesOf(S.sides.front), back: sharesOf(S.sides.back) };
  if (!centering.front && !centering.back) return null;
  const parts = [];
  for (const s of SIDES) {
    const sd = S.sides[s];
    if (sd?.canvas && sd.lines) {
      sd.wear ||= whitening(rectOf(sd), sd.lines);
      parts.push(wearFindings(sd.wear, s));
    }
  }
  return estimate(mergeFindings(...parts), centering, { samples: 300 });
}

/** The AI grading is the next step (its button is the screen's one primary action). */
const aiIsNext = () => !S.batch && SIDES.some((x) => S.sides[x]?.lines) && !S.ai?.score && S.aiQuota?.enabled !== false && !(S.aiQuota && S.aiQuota.left <= 0);
let aiTimer = 0;
async function startAi(btn) {
  if (!S.sides.front?.lines && !S.sides.back?.lines) return toast(t(...aiErrors.measure_first));
  if (!SIDES.every((s) => S.sides[s]?.canvas)) {
    if (!confirm(t('Chybí fotka jedné strany. AI tak neuvidí její rohy a hrany. Pokračovat?', 'A side has no photo, so the AI cannot see its corners and edges. Continue?'))) return;
  }
  if (btn) btn.disabled = true;
  try {
    if (!S.reportId || S.dirty) {
      const ok = await save();
      if (!ok) return;
    }
    S.ai = { ...(S.ai || {}), status: 'preparing' };
    renderAi();
    const { inputs, wear } = await buildAiInputs();
    const res = await api('v2/grade-ai', { report: S.reportId, inputs, metrics: { wear }, ...(S.batch ? { batch: S.batch } : {}) });
    S.ai = res;
    S.aiQuota = res.quota;
    renderAi();
    pollAi();
  } catch (err) {
    S.ai = { ...(S.ai || {}), status: 'error' };
    toast(aiErrors[err.message] ? t(...aiErrors[err.message]) : say(err));
    renderAi();
  } finally {
    if (btn) btn.disabled = false;
  }
}
function pollAi() {
  clearTimeout(aiTimer);
  const key = S.key,
    id = S.reportId;
  aiTimer = setTimeout(async () => {
    if (!S || S.key !== key || !S.main?.isConnected) return;
    try {
      const r = await api('v2/grade-ai?report=' + id);
      S.ai = r;
      S.aiQuota = r.quota;
      renderAi();
      drawOverlay();
      if (['queued', 'ai_running'].includes(r.status)) pollAi();
    } catch {
      pollAi();
    }
  }, 2000);
}

const pct = (p) => Math.round((p || 0) * 100) + ' %';
function renderAi() {
  const box = S.main?.querySelector('[data-gc-ai]');
  if (!box) return;
  const head = '<div class="panel-head"><h2>' + icon('sparkles', 18) + t('AI grading · stav karty', 'AI grading · condition') + '</h2></div>';
  const st = S.ai?.status;
  const score = S.ai?.score || null;
  const q = S.aiQuota;
  const running = ['preparing', 'queued', 'ai_running'].includes(st);
  const measured = SIDES.some((s) => S.sides[s]?.lines);
  const quotaText = q ? (q.enabled ? t('Zbývá ' + q.left + ' AI hodnocení (limit ' + q.limits.hour + ' za hodinu, ' + q.limits.day + ' denně).', q.left + ' AI gradings left (limit ' + q.limits.hour + ' an hour, ' + q.limits.day + ' a day).') : t(...aiErrors.ai_unavailable)) : '';
  const startBtn =
    measured && q?.enabled !== false
      ? action('gc-ai', icon('sparkles', 18) + '<span>' + (score ? t('Znovu ohodnotit', 'Grade again') : t('Ohodnotit rohy, hrany a povrch', 'Grade corners, edges and surface')) + '</span>', 'btn ' + (aiIsNext() ? 'btn-primary' : 'btn-secondary'), running || (q && q.left <= 0 && !score) ? 'disabled' : '')
      : '';
  if (running) {
    const ahead = S.ai?.ahead || 0;
    box.innerHTML =
      head +
      '<div class="gc-busy gc-ai-busy"><span class="spinner" aria-hidden="true"></span>' +
      e(
        st === 'preparing'
          ? t('Připravuji výřezy rohů a hran v plném rozlišení…', 'Preparing full-resolution crops of the corners and edges…')
          : ahead
            ? t('Ve frontě, před tebou ' + ahead + '…', 'Queued, ' + ahead + ' ahead…')
            : t('AI prohlíží rohy, hrany a povrch (obvykle do minuty)…', 'The AI is looking at the corners, edges and surface (usually within a minute)…'),
      ) +
      '</div>';
    return;
  }
  const preview = !score ? localEstimate() : null;
  const r = score || preview;
  if (!r) {
    box.innerHTML = head + '<p class="muted">' + e(t('Změř centrování přední a zadní strany. Pak AI zkontroluje rohy, hrany a povrch a spočítá skóre.', 'Measure the centering of the front and back. Then the AI checks corners, edges and surface and works out the score.')) + '</p>';
    return;
  }
  const subs = [
    ['centering', t('Centrování', 'Centering')],
    ['corners', t('Rohy', 'Corners')],
    ['edges', t('Hrany', 'Edges')],
    ['surface', t('Povrch', 'Surface')],
  ];
  const companies = ['psa', 'bgs', 'cgc', 'tag', 'sgc', 'ace', 'pca'];
  const names = { psa: 'PSA', bgs: 'BGS', cgc: 'CGC', tag: 'TAG', sgc: 'SGC', ace: 'ACE', pca: 'PCA' };
  const unassessable = (score?.findings?.unassessable || []).filter((u) => u.reason !== 'missing');
  const oddsRow = (id) => {
    const c = r.companies[id];
    const top = c.dist.slice(0, 3);
    return (
      '<div class="row"><span class="row-main"><span class="row-title">' +
      names[id] +
      '</span><span class="row-sub">' +
      e(top.map((d) => d.label + ': ' + pct(d.p)).join(' · ')) +
      '</span></span><span class="row-end"><span class="gc-odds-10" title="' +
      e(t('Šance na 10 a výš', 'Chance of a 10 or higher')) +
      '">10: ' +
      pct(c.p10) +
      '</span><b class="gc-grade-value">' +
      e(c.likely.label) +
      '</b></span></div>'
    );
  };
  box.innerHTML =
    head +
    (preview
      ? '<p class="v2-alert">' + e(t('Předběžné skóre jen z centrování a bělení měřeného z pixelů. Rohy, hrany a povrch zhodnotí AI.', 'A preview from centering and pixel-measured whitening only. The AI grades corners, edges and surface.')) + '</p>'
      : '') +
    '<div class="gc-score"><div class="gc-score-big"><small>' +
    t('Skóre Rarityfolia', 'Rarityfolio score') +
    '</small><b>' +
    e(String(r.score).replace('.', state.lang === 'en' ? '.' : ',')) +
    '</b></div><div class="gc-subs">' +
    subs
      .map(([k, name]) => {
        const v = r.subs[k];
        return '<div><small>' + e(name) + '</small><span class="gc-bar"><i style="width:' + (v == null ? 0 : v * 10) + '%"></i></span><b>' + (v == null ? '—' : e(String(v).replace('.', state.lang === 'en' ? '.' : ','))) + '</b></div>';
      })
      .join('') +
    '</div></div>' +
    '<div class="list gc-odds">' +
    oddsRow('psa') +
    '</div><details class="gc-more"' +
    (S.main?.querySelector('[data-gc-ai] details.gc-more')?.open ? ' open' : '') +
    '><summary>' +
    e(t('Šance u dalších firem: BGS, CGC, TAG, SGC, ACE, PCA', 'Odds at other companies: BGS, CGC, TAG, SGC, ACE, PCA')) +
    '</summary><div class="list gc-odds">' +
    companies
      .filter((id) => id !== 'psa')
      .map((id) => oddsRow(id))
      .join('') +
    '</div></details>' +
    potentialHtml(r) +
    (r.reasons?.length
      ? '<h3 class="gc-h3">' +
        e(t('Co brání lepší známce', 'What holds the grade back')) +
        '</h3><ul class="gc-reasons">' +
        r.reasons
          .map(
            (x) =>
              '<li><b>' +
              e(placeName(x.where)) +
              '</b>: ' +
              e(defectName(x.type)) +
              (x.severity != null ? ' · ' + e(sevName(x.severity)) : '') +
              (x.source === 'cv' && x.type !== 'centering' ? ' · ' + e(t('změřeno z pixelů', 'measured from pixels')) : x.source === 'ai' ? ' · AI ' + pct(x.confidence) : '') +
              '</li>',
          )
          .join('') +
        '</ul>'
      : '<p class="muted">' + e(t('Žádné vady, které by bránily desítce.', 'No defects keeping it from a 10.')) + '</p>') +
    (unassessable.length
      ? '<div class="gc-retake"><b>' +
        e(t('AI některá místa neviděla dobře: ', 'The AI could not see some places well: ') + unassessable.map((u) => placeName(u.id) + ' (' + ({ glare: t('odlesk', 'glare'), blur: t('rozmazané', 'blur'), sleeve: t('obal', 'sleeve'), cropped: t('oříznuté', 'cropped'), ai_failed: t('AI neodpověděla', 'no AI answer') }[u.reason] || t('nejasné', 'unclear')) + ')').join(', ') + '. ' + t('Dofoť je a ohodnoť znovu (zdarma).', 'Retake them and grade again (free).')) +
        '</b>' +
        retakeButtons(unassessable.some((u) => u.id.startsWith('B')) ? 'back' : 'front') +
        '</div>'
      : '') +
    (S.ai?.job?.status === 'failed' ? '<p class="v2-alert">' + e(t('AI hodnocení se nepovedlo. Zkus to znovu, kredit se nestrhl.', 'The AI grading failed. Try again; it did not count.')) + '</p>' : '') +
    '<div class="gc-save-row">' +
    startBtn +
    '</div><p class="fineprint">' +
    e(
      (quotaText ? quotaText + ' ' : '') +
        t(
          'Model jen hlásí vady s jistotou, známky počítá Rarityfolio podle tabulek firem. Pravděpodobnosti počítají s nejistotou měření i nálezů. Odhad, ne známka grading firmy.',
          'The model only reports defects with a confidence; Rarityfolio computes the grades from the companies’ tables. The odds include the uncertainty of the measurement and the findings. An estimate, not a grade from a grading company.',
        ) +
        (S.ai?.ai?.model ? ' · ' + S.ai.ai.model + (S.ai.ai.ms ? ' · ' + Math.round(S.ai.ai.ms / 1000) + ' s' : '') : ''),
    ) +
    '</p>';
}
/** Findings of the active side as pins over the card (stage, lines mode). */
function aiPins(sd) {
  const f = S.ai?.score?.findings;
  if (!f || S.mode !== 'lines') return '';
  const p = S.active === 'front' ? 'F' : 'B';
  const out = [];
  const L = sd.lines;
  const at = { 1: ['left', 'top', 1, 1], 2: ['right', 'top', -1, 1], 3: ['right', 'bottom', -1, -1], 4: ['left', 'bottom', 1, -1] };
  for (const [id, list] of Object.entries(f.corners || {})) {
    if (!id.startsWith(p) || !list.some((d) => (d.confidence ?? 1) >= 0.5)) continue;
    const [v, h, sx, sy] = at[id[1]];
    const [x, y] = cornerAt(L, v, h);
    out.push([x + sx * 2, y + sy * 2, id, list]);
  }
  const mid = { T: ['top', 0.5], B: ['bottom', 0.5], L: ['left', 0.5], R: ['right', 0.5] };
  for (const [id, list] of Object.entries(f.edges || {})) {
    if (!id.startsWith(p) || !list.some((d) => (d.confidence ?? 1) >= 0.5)) continue;
    const [edge] = mid[id[1]];
    const vertical = edge === 'left' || edge === 'right';
    const span = vertical ? sd.size.h : sd.size.w;
    const pos = L.outer[edge].a + L.outer[edge].b * (span / 2) + (edge === 'left' || edge === 'top' ? 1.2 : -1.2);
    out.push([vertical ? pos : span / 2, vertical ? span / 2 : pos, id, list]);
  }
  for (const d of f.surface?.[S.active] || []) if ((d.confidence ?? 1) >= 0.5) out.push([MARGIN_MM + d.x * CARD_MM.w, MARGIN_MM + d.y * CARD_MM.h, S.active === 'front' ? 'SF' : 'SB', [d]]);
  return out
    .map(
      ([x, y, id, list]) =>
        '<g class="gc-pin"><title>' +
        e(placeName(id) + ': ' + list.map((d) => defectName(d.type) + ' (' + sevName(d.severity) + ')').join(', ')) +
        '</title><circle cx="' +
        x +
        '" cy="' +
        y +
        '" r="1.6"/><text x="' +
        x +
        '" y="' +
        y +
        '">!</text></g>',
    )
    .join('');
}

/* ---------- G5: potential, calculator, submission plan ---------- */
const POTENTIAL = {
  top: ['Top kandidát na grading', 'Top grading candidate'],
  consider: ['Stojí za zvážení', 'Worth considering'],
  no: ['Spíš neposílat', 'Probably not worth it'],
  skip: ['Neposílat: stav nedovolí 9 ani 10', 'Do not send: the condition rules out a 9 or 10'],
};
const potentialName = (k) => t(...(POTENTIAL[k] || POTENTIAL.no));
function potentialHtml(r) {
  const psa = r.companies?.psa;
  if (!psa) return '';
  const k = potential({ p10: psa.p10, p9: psa.p9, likely: psa.likely.grade });
  const calc = S.card?.id ? href('v2-grading', { card: S.card.id, ...(S.printing ? { printing: S.printing } : {}), p10: Math.round(psa.p10 * 100) }) : null;
  return (
    '<div class="gc-potential is-' +
    k +
    '"><b>' +
    e(potentialName(k)) +
    '</b><small>' +
    e(t('PSA: šance na 10 je ' + pct(psa.p10) + ', na 9 ' + pct(psa.p9) + '.', 'PSA: ' + pct(psa.p10) + ' chance of a 10, ' + pct(psa.p9) + ' of a 9.')) +
    '</small>' +
    (calc ? '<a class="btn btn-secondary btn-sm" href="' + e(calc) + '">' + icon('up', 16) + '<span>' + t('Spočítat, jestli se vyplatí', 'Work out if it pays') + '</span></a>' : '') +
    '</div>'
  );
}

let PLAN = null; // { data, service, v10: Map(id → value) }
async function openPlan(btn) {
  const box = btn.closest('section')?.querySelector('[data-gc-plan]');
  if (!box) return;
  const picked = [...btn.closest('section').querySelectorAll('.gc-pick:checked')].map((x) => x.value);
  const all = [...btn.closest('section').querySelectorAll('.gc-pick')].map((x) => x.value);
  return openPlanFor(box, (picked.length ? picked : all).join(','), btn);
}
/** The submission plan for report ids (comma list) into box (also used by the batch page). */
export async function openPlanFor(box, ids, btn) {
  if (!box) return;
  btn.disabled = true;
  try {
    const data = await api('v2/grade-plan?' + new URLSearchParams({ reports: ids, currency: state.lang === 'en' ? 'EUR' : 'CZK' }));
    PLAN = { data, service: PLAN?.service && data.services.some((x) => x.id === PLAN.service) ? PLAN.service : data.services[0]?.id, v10: PLAN?.v10 || new Map() };
    box.innerHTML = planHtml();
    planCompute(box);
  } catch (err) {
    toast(say(err));
  } finally {
    btn.disabled = false;
  }
}
function planHtml() {
  const { data } = PLAN;
  const groups = [...new Set(data.services.map((s) => s.company))];
  return (
    '<div class="gc-plan"><h3 class="gc-h3">' +
    e(t('Plán zásilky', 'Submission plan')) +
    '</h3><label class="field"><span class="field-label">' +
    t('Služba', 'Service') +
    '</span><select class="input" name="gc-plan-service">' +
    groups
      .map(
        (g) =>
          '<optgroup label="' +
          e(g) +
          '">' +
          data.services
            .filter((s) => s.company === g)
            .map((s) => '<option value="' + e(s.id) + '"' + (s.id === PLAN.service ? ' selected' : '') + '>' + e(s.company + ' · ' + s.tier + ' · ' + money(s.value, data.currency)) + '</option>')
            .join('') +
          '</optgroup>',
      )
      .join('') +
    '</select></label><div class="gc-plan-table" role="table">' +
    '<div class="gc-plan-row is-head" role="row"><span>' +
    t('Karta', 'Card') +
    '</span><span>' +
    t('Bez gradingu', 'Raw') +
    '</span><span>' +
    t('Šance na 10', 'Chance of 10') +
    '</span><span>' +
    t('Cena v 10', 'Value as 10') +
    '</span><span>' +
    t('Očekávaný zisk', 'Expected gain') +
    '</span></div>' +
    data.rows
      .map(
        (r) =>
          '<div class="gc-plan-row" role="row" data-id="' +
          r.id +
          '"><span><b>' +
          e(r.card?.name || '—') +
          '</b><small>' +
          e([r.card?.set_name, r.printing ? [r.printing.variant, r.printing.edition].filter(Boolean).join(' · ') : '', r.centeringOnly ? t('jen centrování', 'centering only') : ''].filter(Boolean).join(' · ')) +
          '</small><small class="gc-plan-pot"></small></span><span>' +
          (r.raw == null ? '—' : money(r.raw, data.currency)) +
          '</span><span class="gc-plan-p10"></span><span><input class="input" type="number" min="0" step="any" inputmode="decimal" name="gc-plan-v10" data-id="' +
          r.id +
          '" value="' +
          e(PLAN.v10.get(String(r.id)) ?? '') +
          '" placeholder="' +
          e(t('z aukcí', 'sold price')) +
          '"></span><span class="gc-plan-gain"></span></div>',
      )
      .join('') +
    '</div><div class="gc-plan-sum" aria-live="polite"></div><div class="gc-save-row">' +
    action('gc-plan-csv', icon('download', 16) + '<span>' + t('Export CSV', 'Export CSV') + '</span>', 'btn btn-ghost btn-sm') +
    '</div><p class="fineprint">' +
    e(
      t(
        'Šance na 10 je pro firmu zvolené služby (odhad Rarityfolia). Cenu v 10 doplň z prodaných aukcí; bez ní se zisk nepočítá. Ceník ověřen ',
        'The chance of a 10 is for the company of the chosen service (a Rarityfolio estimate). Add the value as a 10 from sold listings; without it no gain is computed. Price list checked ',
      ) + date(data.checked),
    ) +
    '.</p></div>'
  );
}
/** Recomputes the plan rows and totals for the chosen service and entered values. */
function planCompute(box) {
  if (!PLAN) return;
  const { data } = PLAN;
  const svc = data.services.find((x) => x.id === PLAN.service) || data.services[0];
  if (!svc) return;
  const n = data.rows.length;
  let fees = 0,
    tens = 0,
    gain = 0,
    gainKnown = 0,
    over = 0;
  for (const r of data.rows) {
    const row = box.querySelector('.gc-plan-row[data-id="' + r.id + '"]');
    const o = r.odds[svc.grader] || r.odds.psa;
    const v10 = Number(PLAN.v10.get(String(r.id))) || null;
    const calc = r.raw != null && v10 ? gradingCalc({ raw: r.raw, fee: svc.value, shipping: svc.shippingValue || 0, cards: n, p10: o?.p10 || 0, v10 }) : null;
    const pot = potential({ p10: o?.p10 || 0, p9: o?.p9 || 0, likely: o?.likely != null ? Number(o.likely) : null, profit: calc?.profit ?? null });
    if (row) {
      row.querySelector('.gc-plan-p10').textContent = o ? pct(o.p10) : '—';
      row.querySelector('.gc-plan-pot').textContent = potentialName(pot);
      row.querySelector('.gc-plan-pot').className = 'gc-plan-pot is-' + pot;
      row.querySelector('.gc-plan-gain').textContent = calc ? (calc.profit > 0 ? '+' : '') + money(calc.profit, data.currency) : r.raw == null ? t('chybí cena bez gradingu', 'no raw price') : v10 ? '—' : t('doplň cenu v 10', 'add value as 10');
    }
    fees += svc.value;
    tens += o?.p10 || 0;
    if (calc) {
      gain += calc.profit;
      gainKnown++;
    }
    if (svc.max != null && Math.max(r.raw || 0, v10 || 0) > svc.max) over++;
  }
  const shipping = svc.shippingValue || 0;
  const warn = [];
  if (over) warn.push(t(over + ' karet přesahuje limit deklarované hodnoty služby (' + money(svc.max, data.currency) + '). Zvol vyšší úroveň služby.', over + ' cards exceed the service’s declared value limit (' + money(svc.max, data.currency) + '). Pick a higher tier.'));
  if (svc.min_cards && n < svc.min_cards) warn.push(t('Služba chce aspoň ' + svc.min_cards + ' karet.', 'The service needs at least ' + svc.min_cards + ' cards.'));
  if (!svc.shippingValue) warn.push(t('Doprava služby není v ceníku, připočti ji.', 'Shipping is not in the price list; add it.'));
  box.querySelector('.gc-plan-sum').innerHTML =
    '<div class="gc-numbers"><div><small>' +
    t('Karet', 'Cards') +
    '</small><b>' +
    n +
    '</b></div><div><small>' +
    t('Grading celkem', 'Grading total') +
    '</small><b>' +
    money(fees + shipping, data.currency) +
    '</b></div><div><small>' +
    t('Očekávaných desítek', 'Expected 10s') +
    '</small><b>' +
    tens.toFixed(1).replace('.', state.lang === 'en' ? '.' : ',') +
    '</b></div><div><small>' +
    t('Očekávaný zisk', 'Expected gain') +
    '</small><b>' +
    (gainKnown ? (gain > 0 ? '+' : '') + money(gain, data.currency) + (gainKnown < n ? ' *' : '') : '—') +
    '</b></div></div>' +
    (warn.length ? '<ul class="v2-warn">' + warn.map((w) => '<li>' + e(w) + '</li>').join('') + '</ul>' : '') +
    (gainKnown && gainKnown < n ? '<p class="fineprint">' + e(t('* jen karty s vyplněnou cenou v 10', '* only cards with a value as a 10')) + '</p>' : '');
}
function planCsv() {
  if (!PLAN) return;
  const { data } = PLAN;
  const svc = data.services.find((x) => x.id === PLAN.service) || data.services[0];
  const q = (v) => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const head = ['card', 'set', 'number', 'printing', 'raw_' + data.currency, 'value_10_' + data.currency, 'declared_' + data.currency, 'chance_10_' + (svc?.company || 'PSA'), 'score', 'potential'];
  const lines = data.rows.map((r) => {
    const o = r.odds[svc?.grader] || r.odds.psa;
    const v10 = Number(PLAN.v10.get(String(r.id))) || '';
    return [r.card?.name, r.card?.set_name, r.card?.number, r.printing ? [r.printing.variant, r.printing.edition].filter(Boolean).join(' / ') : '', r.raw ?? '', v10, Math.max(r.raw || 0, v10 || 0) || '', o ? Math.round(o.p10 * 100) + '%' : '', r.score ?? '', o ? o.potential : '']
      .map(q)
      .join(',');
  });
  const blob = new Blob(['﻿' + [head.join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'rarityfolio-grading-plan-' + new Date().toISOString().slice(0, 10) + '.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
if (typeof document !== 'undefined')
  for (const type of ['input', 'change'])
    document.addEventListener(type, (ev) => {
      const box = ev.target.closest?.('[data-gc-plan]');
      if (!box || !PLAN) return;
      if (ev.target.name === 'gc-plan-service') PLAN.service = ev.target.value;
      if (ev.target.name === 'gc-plan-v10') PLAN.v10.set(ev.target.dataset.id, ev.target.value);
      planCompute(box);
    });

/* ---------- G7: published accuracy ---------- */
async function calibrationHtml() {
  const c = await api('v2/grade-calibration').catch(() => null);
  if (!c) return '';
  const p = (v) => (v == null ? '—' : Math.round(v * 100) + ' %');
  const psa = c.companies?.psa;
  return (
    '<div class="gc-calibration"><b>' +
    e(t('Přesnost odhadů', 'Accuracy of the estimates')) +
    '</b><small>' +
    e(
      c.published && psa
        ? t(
            'Z ' + psa.n + ' karet se skutečnou známkou PSA: nejpravděpodobnější známka sedla v ' + p(psa.exact) + ', do jednoho stupně v ' + p(psa.within1) + '. Brierovo skóre šance na 10: ' + psa.brier.toFixed(3).replace('.', ',') + '.',
            'Of ' + psa.n + ' cards with a real PSA grade: the most likely grade matched in ' + p(psa.exact) + ', within one grade in ' + p(psa.within1) + '. Brier score of the chance of a 10: ' + psa.brier.toFixed(3) + '.',
          )
        : t(
            'Zatím ' + c.pairs + ' karet má odhad i skutečnou známku. Přesnost zveřejníme od ' + c.publish + '. Pomůžeš, když kus ohodnotíš před odesláním a po návratu k němu uložíš certifikát.',
            'So far ' + c.pairs + ' cards have both an estimate and a real grade. We publish the accuracy from ' + c.publish + ' on. You help by grading a copy before sending it and saving its certificate when it comes back.',
          ),
    ) +
    '</small></div>'
  );
}

/* ---------- Mount and actions ---------- */
export function mountCentering(main) {
  if (!S) return;
  S.main = main;
  if (!S.aiQuota)
    api('v2/grade-ai-quota')
      .then((q) => {
        S.aiQuota = q;
        renderAi();
      })
      .catch(() => {});
  if (S.reportId && ['queued', 'ai_running'].includes(S.ai?.status)) pollAi();
  // For the browser checks (scripts/browser-check.mjs): the screen state is readable from the page.
  globalThis.__gcState = S;
  globalThis.__gcAiInputs = buildAiInputs;
  main.querySelector('.gc')?.addEventListener('change', async (ev) => {
    const input = ev.target.closest('input[data-gc-file]');
    const file = input?.files?.[0];
    if (!file) return;
    try {
      await takePhoto(input.dataset.gcFile, file);
    } catch (err) {
      console.error(err);
      toast(t('Fotku se nepodařilo otevřít.', 'Could not open the photo.'));
    }
  });
  paint();
}

export const centeringActions = {
  'gc-side': (btn) => {
    S.active = btn.dataset.side;
    S.sel = null;
    S.mode = 'lines';
    paint();
  },
  'gc-auto': () => measure(S.active),
  'gc-corners': () => {
    const sd = side();
    if (!sd?.img) return;
    sd.cornersDraft = (sd.corners || defaultCorners(sd.img.naturalWidth, sd.img.naturalHeight)).map((p) => [...p]);
    S.mode = 'corners';
    S.sel = null;
    paint();
  },
  'gc-corners-apply': () => measure(S.active, side().cornersDraft),
  'gc-corners-cancel': () => {
    S.mode = 'lines';
    paint();
  },
  'gc-rotate': () => {
    const c = side()?.corners;
    if (c) measure(S.active, [c[2], c[3], c[0], c[1]]);
  },
  'gc-clear': () => {
    const sd = side();
    if (sd?.img) URL.revokeObjectURL(sd.img.src);
    S.sides[S.active] = null;
    S.sel = null;
    S.mode = 'lines';
    S.dirty = true;
    paint();
  },
  'gc-nudge': (btn) => nudge(Number(btn.dataset.step) || 0),
  'gc-wizard': (btn) => startWizard(btn.dataset.step || null),
  'gc-ai': (btn) => startAi(btn),
  'gc-batch-next': async (btn) => {
    btn.disabled = true;
    try {
      await batchNext();
    } finally {
      btn.disabled = false;
    }
  },
  'gc-plan': (btn) => openPlan(btn),
  'gc-plan-csv': () => planCsv(),
  'gc-template-apply': () => {
    const sd = S.sides.front;
    if (!sd?.template?.alt) return;
    for (const [edge, l] of Object.entries(sd.template.alt)) sd.lines.inner[edge] = { ...l };
    for (const edge of Object.keys(sd.template.alt)) sd.template.agree[edge] = 'template';
    sd.template.alt = null;
    S.dirty = true;
    drawOverlay();
    renderMeasure();
    renderGrades();
    renderTabs();
    renderSave();
  },
  'gc-tilt-clear': (btn) => {
    const tl = S.tilts[btn.dataset.step];
    if (tl?.img) URL.revokeObjectURL(tl.img.src);
    S.tilts[btn.dataset.step] = null;
    S.dirty = true;
    paint();
  },
  'gc-save': (btn) => save(btn),
  'gc-delete': async (btn, app) => {
    if (!confirm(t('Smazat toto měření?', 'Delete this measurement?'))) return;
    await api('v2/grade-report-delete', { id: Number(btn.dataset.id) });
    toast(t('Měření smazáno', 'Measurement deleted'));
    await app.refresh();
  },
  // From the scanner result: the card and the printing picked in the form.
  'gc-from-scan': (btn) => {
    const form = btn.closest('form');
    const printing = form?.querySelector('input[name=printing]:checked')?.value;
    location.hash = href('centering', { card: btn.dataset.card, ...(printing ? { printing } : {}) });
  },
};

/** Batch mode: save, queue the AI grading (it runs in the background) and open the next card. */
export async function batchNext() {
  if (!S.reportId || S.dirty) if (!(await save())) return false;
  if (S.aiQuota?.enabled !== false && SIDES.some((s) => S.sides[s]?.canvas) && !['queued', 'ai_running'].includes(S.ai?.status)) {
    S.ai = { ...(S.ai || {}), status: 'preparing' };
    const { inputs, wear } = await buildAiInputs();
    await api('v2/grade-ai', { report: S.reportId, inputs, metrics: { wear }, batch: S.batch })
      .then((r) => (S.ai = r))
      .catch((err) => toast(aiErrors[err.message] ? t(...aiErrors[err.message]) : say(err)));
  }
  const b = await api('v2/grade-batch?id=' + S.batch);
  const next = b.items.find((x) => x.status === 'draft' && x.report !== S.reportId);
  location.hash = next ? href('centering', { report: next.report, batch: S.batch }) : href('grade-batch', { id: S.batch });
  return true;
}

/* ---------- Entry points elsewhere ---------- */

/** Scanner result: one more row under "Add to collection". */
export function mountScanGrading(main) {
  const list = main.querySelector('form[data-form="scan-add"] .scan-nexts');
  const card = main.querySelector('form[data-form="scan-add"] .scan-name')?.getAttribute('href')?.match(/[?&]id=([^&]+)/)?.[1];
  if (!list || !card || list.querySelector('[data-action="gc-from-scan"]')) return;
  list.insertAdjacentHTML(
    'afterbegin',
    action(
      'gc-from-scan',
      '<span class="row-icon">' +
        centeringIcon(18) +
        '</span><span class="row-main"><span class="row-title">' +
        t('Ohodnotit stav karty (AI grading)', 'Grade the condition (AI grading)') +
        '</span><span class="row-sub">' +
        t('Pár fotek a uvidíš odhad PSA a hodnotu ve slabu', 'A few photos and you see the likely PSA grade and the slab value') +
        '</span></span>' +
        icon('right', 18),
      'row scan-next',
      'data-card="' + e(decodeURIComponent(card)) + '"',
    ),
  );
}

/** Panel of the Grading screen: open the tool and the saved measurements. */
export async function centeringPanel() {
  const data = await api('v2/grade-reports').catch(() => null);
  const rows = data?.reports || [];
  const share = (s) => (s ? Math.round(Math.max(s.lr, s.tb)) + '/' + Math.round(100 - Math.max(s.lr, s.tb)) : '—');
  return (
    '<section class="panel gc-reports"><div class="panel-head"><h2>' +
    centeringIcon(18) +
    t('AI grading', 'AI grading') +
    '</h2></div><p class="muted">' +
    e(t('Pár fotek s průvodcem a uvidíš odhad známky PSA, stav rohů, hran a povrchu a kolik by karta stála ve slabu.', 'A few guided photos and you see the likely PSA grade, the state of corners, edges and surface, and what the card could be worth in a slab.')) +
    '</p><div class="gc-save-row gc-start">' +
    anchor('centering', {}, icon('camera', 18) + '<span>' + t('Ohodnotit kartu', 'Grade a card') + '</span>', 'btn btn-primary') +
    anchor('grade-batch', {}, icon('layers', 18) + '<span>' + t('Více karet', 'Several cards') + '</span>', 'btn btn-secondary') +
    '</div>' +
    (rows.length
      ? '<div class="list gc-report-list">' +
        rows
          .map(
            (r) =>
              '<div class="row"><input type="checkbox" class="gc-pick" value="' +
              r.id +
              '" aria-label="' +
              e(t('Vybrat do plánu zásilky', 'Pick for the submission plan')) +
              '"><span class="row-thumb gc-thumb">' +
              (r.thumb ? '<img loading="lazy" alt="" src="' + e(r.thumb) + '">' : centeringIcon(20)) +
              '</span><span class="row-main">' +
              anchor('centering', { report: r.id }, e(r.card?.name || t('Karta bez určení', 'Unidentified card')), 'row-title') +
              '<span class="row-sub">' +
              e(
                [
                  r.card?.set_name,
                  t('přední ', 'front ') + share(r.front),
                  t('zadní ', 'back ') + share(r.back),
                  r.score?.psa ? 'PSA ' + r.score.psa + ' · 10: ' + Math.round((r.score.psa10 || 0) * 100) + ' %' : r.psa ? 'PSA ≤ ' + r.psa.label + t(' (centrování)', ' (centering)') : '',
                  date(r.updated),
                ]
                  .filter(Boolean)
                  .join(' · '),
              ) +
              '</span></span><span class="row-end">' +
              (r.score ? '<span class="chip accent" title="' + e(t('Skóre Rarityfolia', 'Rarityfolio score')) + '">' + e(String(r.score.score).replace('.', state.lang === 'en' ? '.' : ',')) + '</span>' : r.own ? '<span class="chip">' + e(r.own) + '</span>' : '') +
              action('gc-delete', icon('trash', 18), 'icon-btn sm', 'data-id="' + r.id + '" aria-label="' + e(t('Smazat měření', 'Delete measurement')) + '"') +
              '</span></div>',
          )
          .join('') +
        '</div><div class="gc-save-row">' +
        action('gc-plan', icon('box', 16) + '<span>' + t('Naplánovat zásilku', 'Plan a submission') + '</span>', 'btn btn-secondary btn-sm') +
        '<small class="muted">' +
        e(t('Vyber karty zaškrtnutím (bez výběru se vezmou všechny).', 'Tick cards to pick them (none ticked = all).')) +
        '</small></div><div data-gc-plan></div>' +
        (await calibrationHtml())
      : '') +
    '</section>'
  );
}
