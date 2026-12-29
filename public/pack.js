// Scanner: identify a card (camera, photo or text), pick the exact printing,
// see its price and add it to a binder or a list. Two modes on one screen: "Rozpoznat kartu"
// (one card, then the result) and "Live view" (labels over every card on the table, live-scan.js).
import { cameraStage, resumeCamera } from './camera.js';
import { can, activeSpace } from './collections.js';
import { summaryPrice } from './price-view.js';
import { scanPhoto, suggestPrinting, attachPhoto, scanConflict } from './scan-flow.js';
import {
  api,
  t,
  e,
  f,
  icon,
  field,
  select,
  action,
  anchor,
  label,
  photo,
  state,
  empty,
  rarityChip,
  tier,
  toggle,
  setSymbol,
  celebrate,
  localStore,
  approx, sourceCurrency,
  href,
} from './ui.js';
import { pickSheet } from './picker.js';

const albumOpts = () => state.opts.albums.map((a) => [a.id, a.name]);
// Glass scanner: a tap on the camera picture puts the candidate sheet away (scan-glass.css).
if (typeof document !== 'undefined')
  document.addEventListener('click', (ev) => {
    if (!ev.target.closest?.('.scan-glass .scan-stage')) return;
    const sheet = document.querySelector('.scan-glass #scan-results');
    if (sheet?.innerHTML) sheet.innerHTML = '';
  });
// The cross on the candidate sheet: away with the suggestions, and from a taken photo back to the camera.
if (typeof document !== 'undefined')
  document.addEventListener('click', (ev) => {
    const cross = ev.target.closest?.('[data-scan-sheet-close]');
    if (!cross) return;
    cross.closest('#scan-results').innerHTML = '';
    if (document.querySelector('#scan-stage')?.dataset.state === 'still') resumeCamera();
  });
// The scanner screen a result was opened from (one card, Live view, Lot): the way back leads there.
let cameFrom = {};
const printName = (p) => [p.variant, p.edition].filter(Boolean).join(' · ');
const ORIGINS = () => [
  ['pack', t('Vylosoval jsem (z balíčku)', 'Pulled from a pack')],
  ['shop', t('Koupeno', 'Bought')],
  ['trade', t('Výměna', 'Trade')],
  ['gift', t('Dárek', 'Gift')],
];
let celebrated = '';

/** Other cards the scan could be, collapsed under the result ("Není to ona?"). */
function alternatives(card, shot) {
  const rows = (shot?.pool || []).filter((c) => c.id !== card.id).slice(0, 8);
  if (!rows.length) return '';
  return (
    '<details class="panel disclosure scan-alts" id="scan-alts"><summary>' +
    icon('cards', 18) +
    '<span>' +
    t('Další návrhy', 'Other suggestions') +
    ' <span class="muted">' +
    f(rows.length) +
    '</span></span>' +
    icon('down', 18) +
    '</summary><div class="list">' +
    rows
      .map((c) =>
        anchor(
          'scanner',
          { pick: c.id, print: c.printings?.length === 1 ? c.printings[0].id : undefined },
          '<span class="row-thumb">' +
            photo(c) +
            '</span><span class="row-main"><span class="row-title">' +
            e(c.name) +
            '</span><span class="row-sub">' +
            setSymbol(c.set_id, 14) +
            e(c.set_name + ' · ' + c.code + ' · ' + c.number + (c.total ? '/' + c.total : '')) +
            '</span></span>' +
            icon('right', 18),
          'row',
          'data-scan-choice="' + e(c.id) + '"',
        ),
      )
      .join('') +
    '</div></details>'
  );
}

/** "do alba Hlavní · 1×" under the add button: where the copy goes without opening the options. */
export function scanAddSummary(form = document.querySelector('[data-form=scan-add]')) {
  const out = form?.querySelector('.scan-add-to');
  if (!out) return;
  const album = form.elements.album?.selectedOptions?.[0]?.textContent || '';
  const qty = Number(form.elements.qty?.value) || 1;
  if (!form.elements.printing?.value) {
    out.textContent = t('Nejdřív vyber tisk', 'Choose the printing first');
    return;
  }
  form.querySelector('.scan-prints')?.classList.remove('is-missing');
  const origin = form.elements.origin?.selectedOptions?.[0];
  out.textContent =
    t('do alba ', 'to ') + album + ' · ' + f(qty) + '×' + (origin?.value ? ' · ' + origin.textContent.replace(/\s*\(.*\)$/, '') : '');
}

/** "Add" without a printing: point at the choice (the browser's own bubble is easy to miss). */
export function askPrinting(form) {
  const box = form.querySelector('.scan-prints');
  box.classList.add('is-missing');
  form.querySelector('#scan-print-hint').textContent = t('Karta má víc tisků. Klepni na ten, který máš, a pak ji přidej.', 'This card has several printings. Tap the one you have, then add it.');
  box.scrollIntoView({ block: 'center', behavior: 'smooth' });
  box.querySelector('input[name=printing]')?.focus({ preventScroll: true });
}

/** A short note over the result that can be closed. */
const note = (html) =>
  '<div class="notice scan-note" data-dismiss>' +
  icon('info', 16) +
  '<span>' +
  html +
  '</span>' +
  action('dismiss', icon('x', 16), 'icon-btn sm', 'aria-label="' + e(t('Zavřít', 'Close')) + '"') +
  '</div>';

/** What happens next, in the label itself: wishlist, Radar, trade. */
const nextRow = (act, ic, title, sub) =>
  action(
    act,
    '<span class="row-icon">' + icon(ic, 18) + '</span><span class="row-main"><span class="row-title">' + title + '</span><span class="row-sub">' + sub + '</span></span>' + icon('right', 18),
    'row scan-next',
  );

function result(card, q) {
  const owned = card.printings.reduce((n, p) => n + p.qty, 0);
  const shot = scanPhoto(card.id);
  const chosen =
    card.printings.find((p) => p.id === q.print)?.id ||
    card.printings.find((p) => p.id === shot?.printing)?.id ||
    (card.printings.length === 1 ? card.printings[0].id : '');
  const alts = alternatives(card, shot);
  // "Není to ona?" opens the other suggestions, or the manual search when there are none.
  const notIt = alts
    ? action('scan-alts', icon('cards', 18) + '<span>' + t('Není to ona?', 'Not this one?') + '</span>', 'btn btn-secondary scan-alts-link')
    : anchor('scanner', { find: card.name }, icon('search', 18) + '<span>' + t('Není to ona?', 'Not this one?') + '</span>', 'btn btn-secondary scan-alts-link');
  const head =
    '<div class="scan-head">' +
    anchor('scanner', cameFrom, icon('left', 22), 'icon-btn scan-back', 'data-back aria-label="' + e(t('Zpět na sken', 'Back to scanning')) + '"') +
    '<div class="scan-head-actions">' +
    notIt +
    anchor('scanner', { camera: 1 }, label('scan', t('Další', 'Next'), 16), 'btn btn-secondary btn-sm', 'aria-label="' + e(t('Skenovat další', 'Scan next')) + '"') +
    '</div>' +
    anchor('dashboard', {}, icon('x', 20), 'icon-btn scan-exit', 'aria-label="' + e(t('Zavřít skener', 'Close scanner')) + '"') +
    '</div>';
  if (!card.printings.length)
    return (
      head +
      empty(
        card.name,
        t('Tisk této karty zatím čeká na ověření, proto ho nelze přidat.', 'This card’s printing is awaiting review, so it cannot be added yet.'),
        anchor('card', { id: card.id }, t('Detail karty', 'Card details'), 'btn btn-secondary'),
        'lock',
      )
    );
  // Celebrate once per identification (not again after adding a copy).
  const key = card.id + ':' + (shot?.url || '');
  if (celebrated !== key) {
    celebrated = key;
    setTimeout(() => celebrate(tier(card.rarity), document.querySelector('.scan-result .confirm-art'), card.energy_type), 260);
  }
  const unsure = shot?.likely === card.id;
  const notes = unsure
    ? note(
        shot.reason === 'worlds_twin'
          ? t(
              'Karta existuje i v balíčku World Championships. Ta verze má přes ilustraci podpis hráče a jinou zadní stranu.',
              'This card also exists in a World Championships deck. That version has a player signature across the artwork and a different back.',
            )
          : t('Nejspíš tahle karta. Porovnej ji s fotkou.', 'Most likely this card. Compare it with your photo.'),
      )
    : '';
  const catalogueArt =
    '<div class="card3d" data-tier="' +
    tier(card.rarity) +
    '"><div class="card3d-inner">' +
    photo(card, true) +
    '<span class="card3d-holo"></span><span class="card3d-glare"></span></div></div>';
  const savedOrigin = localStore('poke-origin') || '';
  // Album, origin and count wait behind the options icon; the last used values apply otherwise.
  const options =
    '<div class="scan-opts" id="scan-opts" hidden><div class="split" style="gap:12px">' +
    field(t('Album', 'Binder'), select('album', albumOpts(), state.albumId())) +
    field(t('Počet kusů', 'Copies'), '<input class="input" required name="qty" type="number" inputmode="numeric" value="1" min="1" max="999">') +
    '</div>' +
    (state.user?.member ? field(t('Původ', 'Origin'), select('origin', ORIGINS(), savedOrigin, t('Neuvádět', 'Not specified'))) : '') +
    (shot && state.user?.member
      ? toggle('photo', t('Uložit fotku ke kusu', 'Save the photo with the copy'), !shot.saved, t('Uvidíš ji v detailu kusu.', 'You will see it in the copy details.'))
      : '') +
    '</div>';
  return (
    head +
    notes +
    // Your photo is the hero of the result; the catalogue front sits beside it for comparison.
    '<section class="panel confirm scan-result' +
    (shot ? ' has-shot' : '') +
    '"><div class="confirm-art">' +
    (shot
      ? '<figure class="scan-photo is-hero"><img src="' +
        shot.url +
        '" alt="' +
        e(t('Tvoje fotka', 'Your photo')) +
        '"></figure><figure class="scan-ref">' +
        catalogueArt +
        '<figcaption>' +
        t('Katalog', 'Catalogue') +
        '</figcaption></figure>'
      : catalogueArt) +
    '</div>' +
    '<form data-form="scan-add" novalidate class="form-grid scan-form" data-key="' +
    crypto.randomUUID() +
    '"><div class="scan-id"><span class="eyebrow">' +
    (unsure ? t('Nejspíš tahle karta', 'Most likely this card') : t('Nalezená karta', 'Identified card')) +
    '</span><h1>' +
    anchor('card', { id: card.id }, '<span>' + e(card.name) + '</span>' + icon('right', 22), 'scan-name', 'title="' + e(t('Detail karty', 'Card details')) + '"') +
    '</h1><p class="scan-set">' +
    setSymbol(card.set_id, 18) +
    e(card.set_name + ' · ' + card.code + ' · #' + card.number) +
    '</p><div class="chip-row">' +
    rarityChip(card.rarity) +
    (owned
      ? '<span class="chip ok">' + icon('check', 14) + t('Máš ji', 'You own it') + ' · ' + f(owned) + '×</span>'
      : '<span class="chip chip-new">' + icon(activeSpace().kind === 'pokemon' ? 'pokeball' : 'cards', 14) + t('Zatím ji nemáš', 'Not in your collection') + '</span>') +
    '</div></div><div id="scan-quote" class="scan-price" aria-live="polite"></div>' +
    '<fieldset class="scan-prints"><legend class="field-label">' +
    t('Tisk', 'Printing') +
    '</legend><div class="choice-group">' +
    card.printings
      .map(
        (p) =>
          '<label class="choice"><input type="radio" name="printing" required value="' +
          e(p.id) +
          '"' +
          (p.id === chosen ? ' checked' : '') +
          '><span>' +
          e(printName(p)) +
          (p.qty ? ' <b class="muted">' + f(p.qty) + '×</b>' : '') +
          '</span></label>',
      )
      .join('') +
    '</div><p class="fineprint" id="scan-print-hint" aria-live="polite">' +
    (shot?.printing && shot.printing === chosen && card.printings.length > 1
      ? t('Tisk určila AI podle fotky. Zkontroluj ho.', 'The AI picked the printing from the photo. Please check it.')
      : chosen
        ? ''
        : t('Karta má víc tisků. Klepni na ten, který máš, a pak ji přidej.', 'This card has several printings. Tap the one you have, then add it.')) +
    '</p></fieldset>' +
    '<div class="scan-add-row"><button class="btn btn-primary btn-lg scan-add-btn">' +
    icon('plus', 20) +
    '<span><b>' +
    t('Přidat do sbírky', 'Add to collection') +
    '</b><small class="scan-add-to"></small></span></button>' +
    action('scan-opts', icon('sliders', 20), 'icon-btn scan-opts-btn', 'aria-expanded="false" aria-controls="scan-opts" aria-label="' + e(t('Album, počet a původ', 'Binder, count and origin')) + '"') +
    '</div>' +
    options +
    '<p class="form-error" role="alert"></p>' +
    '<div class="list scan-nexts">' +
    nextRow('wish-dialog', 'heart', t('Chci ji – na wishlist', 'I want it – add to wishlist'), t('Dám vědět, až cena klesne pod tvůj limit', 'I’ll tell you when the price drops below your limit')) +
    (can('radar') ? nextRow('track-dialog', 'radar', t('Hlídat cenu v Radaru', 'Watch the price in Radar'), t('Jen sleduju vývoj ceny, do sbírky se nepřidá', 'Just follows the price, nothing is added to your collection')) : '') +
    nextRow('list-dialog', 'trade', t('Nabídnout nebo hledat k výměně', 'Offer or request for trade'), t('Uvidí ji ostatní sběratelé ve Výměnách', 'Other collectors see it in Trades')) +
    '</div></form></section>' +
    alts
  );
}

/**
 * Scanner modes: one card, live table, lot/sale, or grading. Live view and Lot run on the image
 * model, which knows only some games (caps.scanImage); Binder needs caps.scanPages.
 */
const MODES = () => [
  { value: '', icon: 'scan', label: t('Rozpoznat kartu', 'Identify a card'), short: t('Rozpoznat', 'Identify'), sub: t('Jedna karta před kamerou, výsledek hned', 'One card in front of the camera, the result at once') },
  ...(can('scanPages')
    ? [{ value: 'binder', icon: 'layers', label: t('Celý binder', 'Whole binder'), short: 'Binder', sub: t('Foť stránku za stránkou, opravíš to potom', 'Capture page after page, correct it afterwards') }]
    : []),
  ...(can('scanImage')
    ? [
        { value: 'live', icon: 'eye', label: 'Live view', short: 'Live', sub: t('Karty na stole, ceny přímo v obraze', 'Cards on the table, prices right in the picture') },
        { value: 'lot', icon: 'cards', label: t('Hromada a prodej', 'Lot & Sale'), short: t('Hromada', 'Lot'), sub: t('Více karet na jedné fotce, součet hodnoty', 'Several cards in one photo, their total value') },
      ]
    : []),
  { value: 'grade', icon: 'award', label: 'Grading', short: 'Grading', sub: t('Odhad známky z několika fotek', 'A grade estimate from a few photos') },
];
/**
 * Mode switch at the top of the scanner. A phone shows the current mode as one chip that opens the
 * list of modes with a line on each; wider screens have room for all of them as tabs.
 */
function modes(mode) {
  const list = MODES();
  const now = list.find((m) => m.value === mode) || list[0];
  return (
    '<button type="button" class="scan-mode-pick" data-scan-mode="' + e(now.value) + '" aria-haspopup="dialog" aria-label="' +
    e(t('Režim skeneru', 'Scanner mode') + ': ' + now.label) + '">' + icon(now.icon, 16) + '<span>' + now.label + '</span>' + icon('down', 14) + '</button>' +
    '<nav class="scan-modes" aria-label="' +
    e(t('Režim skeneru', 'Scanner mode')) +
    '">' +
    list
      .map((m) => anchor('scanner', m.value ? { mode: m.value } : {}, icon(m.icon, 15) + '<span>' + m.label + '</span>', m === now ? 'is-active' : '', m === now ? 'aria-current="page"' : ''))
      .join('') +
    '</nav>'
  );
}
document.addEventListener('click', (ev) => {
  const btn = ev.target.closest?.('[data-scan-mode]');
  if (!btn) return;
  pickSheet({
    title: t('Režim skeneru', 'Scanner mode'),
    options: MODES().map((m) => ({ ...m, lead: icon(m.icon, 20) })),
    value: btn.dataset.scanMode,
    anchor: btn,
    search: false,
    pick: (m) => {
      location.hash = href('scanner', m.value ? { mode: m.value } : {});
    },
  });
});

export async function scanner(q = {}) {
  if (q.pick) {
    attachPhoto(q.pick);
    const card = await api('card?id=' + encodeURIComponent(q.pick));
    state.card = state.scanCard = card;
    return result(card, q);
  }
  cameFrom = { mode: q.mode, lotMode: q.lotMode };
  const live = q.mode === 'live' && can('scanImage');
  const lot = q.mode === 'lot' && can('scanImage');
  const binder = q.mode === 'binder' && can('scanPages');
  const mode = live ? 'live' : lot ? 'lot' : binder ? 'binder' : q.mode === 'grade' ? 'grade' : '';
  const top =
    '<h1 class="sr-only">' +
    (live ? 'Live view' : lot ? t('Hromada a prodej', 'Lot & Sale') : binder ? t('Celý binder', 'Whole binder') : t('Skener', 'Scanner')) +
    '</h1><div class="scan-top">' +
    anchor('dashboard', {}, icon('x', 20), 'icon-btn scan-close', 'aria-label="' + e(t('Zavřít skener', 'Close scanner')) + '"') +
    modes(mode) +
    '</div>';
  if (mode === 'grade') return gradeTab(top);
  if (lot) return lotTab(top, q.lotMode);
  // The camera bar and the review below are filled in by binder-scan.js.
  if (binder) return '<div class="lot-page"><section class="scan-cam night on-dark lot-cam-wrap">' + top + cameraStage() + '<div class="lot-cam-bar"></div></section><div id="binder-body"></div></div>';
  if (live)
    return (
      '<section class="scan-cam is-live night on-dark">' +
      top +
      cameraStage() +
      '<div class="live-bar" id="live-bar" aria-live="polite"></div>' +
      '</section>'
    );
  const series = [...new Set(state.opts.sets.map((s) => s.series))];
  // Full-screen camera; status, candidates, manual search and the shutter float over it as glass
  // (public/scan-glass.css). The ids and the scan-text form stay, scan-flow.js fills them.
  return (
    '<section class="scan-cam scan-glass night on-dark">' +
    top +
    cameraStage() +
    '<div class="sg-dock">' +
    '<p id="scan-status" class="scan-status" role="status"></p>' +
    // Candidates of a scan (and manual search results) slide up over the camera.
    '<div id="scan-results" class="scan-results sg-sheet" aria-live="polite"></div>' +
    '<form data-form="scan-text" class="scan-search sg-search">' +
    '<div class="sg-searchrow"><label class="searchbox">' +
    icon('search', 18) +
    '<input class="input" name="text" required maxlength="200" enterkeyhint="search" autocomplete="off" value="' +
    e(q.find || '') +
    '" placeholder="' +
    t('Hledat ručně: název nebo číslo', 'Search by hand: name or number') +
    '"></label><button type="submit" class="icon-btn sg-go" aria-label="' +
    e(t('Hledat', 'Search')) +
    '" title="' +
    e(t('Hledat', 'Search')) +
    '">' +
    icon('right', 18) +
    '</button><details class="sg-narrow"><summary class="icon-btn" aria-label="' +
    e(t('Zúžit na sérii nebo edici', 'Narrow to a series or set')) +
    '" title="' +
    e(t('Zúžit na sérii nebo edici', 'Narrow to a series or set')) +
    '">' +
    icon('sliders', 18) +
    '</summary><div class="sg-narrow-body">' +
    select('series', series.map((v) => [v, v]), '', t('Všechny série', 'All series')) +
    select('set', state.opts.sets.map((s) => [s.id, s.name + ' · ' + s.code]), '', t('Všechny edice', 'All sets')) +
    '</div></details></div><p class="scan-read" id="scan-read" hidden></p></form>' +
    '<div class="scan-controls">' +
    action('capture-file', icon('image', 22), 'icon-btn scan-upload', 'data-input="scan-file" aria-label="' + e(t('Nahrát fotku', 'Upload a photo')) + '" title="' + e(t('Nahrát fotku', 'Upload a photo')) + '"') +
    action('camera-shutter', icon('scan', 22) + '<span>' + t('Rozpoznat', 'Identify') + '</span>', 'btn btn-white btn-lg scan-shutter', 'disabled') +
    '<span class="scan-controls-end"></span>' +
    '</div><input hidden type="file" accept="image/*" id="scan-file"></div></section>'
  );
}

/**
 * Grading tab: what will happen and one "Začít". The grading wizard (v2-grade-wizard.js) then opens
 * straight on the camera, identifies the card from the front photo and photographs it in detail.
 */
function gradeTab(top) {
  const steps = [
    ['scan', t('Poznám kartu', 'I identify the card'), t('z první fotky, jako skener', 'from the first photo, like the scanner')],
    ['camera', t('Vyfotím přední a zadní stranu', 'I shoot front and back'), t('sám, až bude karta v rámečku', 'by myself once the card is in the frame')],
    ['sparkles', t('Detail rohů a povrchu', 'Corners and surface up close'), t('u foilu i šikmo', 'at an angle for foil')],
    ['award', t('Známka a cena ve slabu', 'Grade and slab value'), t('odhad PSA a jestli se vyplatí poslat', 'likely PSA grade and whether to send it')],
  ];
  return (
    '<section class="scan-cam night on-dark scan-grade">' +
    top +
    '<div class="scan-grade-body"><span class="scan-grade-badge">' +
    icon('award', 34) +
    '</span><h2>' +
    e(t('Ohodnoť kartu', 'Grade a card')) +
    '</h2><p>' +
    e(t('Polož kartu na tmavou podložku a zmáčkni Začít. Zbytek pohlídám.', 'Lay the card on a dark mat and press Start. I take care of the rest.')) +
    '</p><ol class="scan-grade-steps">' +
    steps.map(([ic, a, b]) => '<li><span>' + icon(ic, 18) + '</span><b>' + e(a) + '</b><small>' + e(b) + '</small></li>').join('') +
    '</ol>' +
    anchor('centering', { start: 1 }, icon('camera', 20) + '<span>' + t('Začít', 'Start') + '</span>', 'btn btn-white btn-lg btn-block scan-grade-start') +
    '<div class="scan-grade-more">' +
    anchor('grade-batch', {}, icon('layers', 16) + '<span>' + t('Více karet najednou', 'Several cards at once') + '</span>', 'btn btn-glass btn-sm') +
    anchor('grades', {}, icon('award', 16) + '<span>' + t('Moje hodnocení', 'My gradings') + '</span>', 'btn btn-glass btn-sm') +
    '</div></div></section>'
  );
}

function lotTab(top, lotMode = '') {
  const isPortfolio = lotMode === 'portfolio';
  return (
    '<div class="lot-page">' +
    '<section class="scan-cam night on-dark lot-cam-wrap">' +
    top +
    cameraStage() +
    '<div class="lot-cam-bar">' +
    '<p class="lot-cam-hint">' +
    e(
      isPortfolio
        ? t('Rozlož karty na stůl nebo nahraj fotku — rozpoznám všechny najednou a jedním klikem je přidáš do portfolia.', 'Lay cards on a table or upload a photo — I’ll identify every card at once and add them to your portfolio.')
        : t('Rozlož karty na stůl nebo nahraj fotku inzerátu — ocením vše a připravím odkaz i obrázek k prodeji nebo přidání do portfolia.', 'Lay cards on a table or upload an ad photo — I’ll price everything and let you add to portfolio or create a shareable listing.'),
    ) +
    '</p><div class="scan-controls">' +
    '<label class="icon-btn scan-upload" title="' +
    e(t('Nahrát fotku karet na stole', 'Upload photo of cards')) +
    '" aria-label="' +
    e(t('Nahrát fotku', 'Upload photo')) +
    '">' +
    icon('image', 22) +
    '<input type="file" id="lot-file-input" accept="image/*" hidden></label>' +
    '<button type="button" class="btn btn-primary btn-lg scan-shutter" data-lot-act="snap" disabled>' +
    icon('camera', 20) +
    '<span>' +
    e(isPortfolio ? t('Vyfotit do portfolia', 'Capture to portfolio') : t('Vyfotit stůl', 'Capture table')) +
    '</span></button>' +
    '<span></span></div></div></section>' +
    '<div id="lot-body"></div></div>'
  );
}

/** "The AI sees another card" over the result, once, with a switch to that card. */
async function showConflict(other) {
  const c = await api('card?id=' + encodeURIComponent(other)).catch(() => null);
  const head = document.querySelector('.scan-head');
  if (!head?.isConnected || document.querySelector('.scan-note.is-conflict') || state.scanCard?.id === other) return;
  head.insertAdjacentHTML(
    'afterend',
    note(
      e(t('AI na fotce vidí jinou kartu', 'The AI sees a different card in the photo')) +
        (c ? ': <b>' + e(c.name) + '</b> · ' + e(c.code + ' · #' + c.number) : '.') +
        ' ' +
        anchor('scanner', { pick: other }, t('Přepnout na ni', 'Switch to it'), 'btn btn-sm btn-primary'),
    ).replace('scan-note', 'scan-note is-conflict'),
  );
}

/** Price of the selected printing, refreshed whenever the choice changes. */
export function scanQuote() {
  const form = document.querySelector('[data-form=scan-add]');
  if (!form) return;
  scanAddSummary(form);
  const card = state.scanCard;
  // Card found on the device while the AI read the same photo: when the AI is sure it is another
  // card, a note on top offers a one-tap switch (whatever printing is selected).
  const shot = card && scanPhoto(card.id);
  if (['device', 'model'].includes(shot?.via) && shot.ai)
    shot.ai.then((r) => {
      if (r?.status !== 'certain' || r.card === card.id) return;
      shot.conflict = r.card;
      shot.conflictPrinting = r.printing || null;
      showConflict(r.card);
    });
  // Card found on the device: let the AI suggest the printing from the photo (finish, stamps).
  if (card && !form.elements.printing?.value && shot)
    suggestPrinting(card).then((id) => {
      const other = scanConflict(card.id);
      if (other && form.isConnected) showConflict(other);
      const radio = id && [...form.querySelectorAll('input[name=printing]')].find((r) => r.value === id);
      if (!radio || !form.isConnected || form.elements.printing.value) return;
      radio.checked = true;
      form.querySelector('#scan-print-hint').textContent = t('Tisk určila AI podle fotky. Zkontroluj ho.', 'The AI picked the printing from the photo. Please check it.');
      scanQuote();
    });
  const id = form.elements.printing?.value,
    el = form.querySelector('#scan-quote');
  const shownAmt = (val) => (val.amount && val.currency ? approx(val.amount, val.currency) : val.amountText);
  if (!id) {
    // No printing chosen yet: the card's headline price in the shown currency (CZK/USD).
    const any = summaryPrice(state.scanCard?.quotes || [], { lang: state.lang, currency: sourceCurrency() });
    el.innerHTML =
      any.kind === 'unavailable'
        ? '<span class="fineprint">' + t('Cenu zatím neznáme. Vyber tisk.', 'No price yet. Pick a printing.') + '</span>'
        : '<b title="' + e(any.amountText) + '">' + e(shownAmt(any)) + '</b><span>' + e([any.printLabel, any.label, t('vyber tisk pro přesnou cenu', 'pick the printing for its exact price')].filter(Boolean).join(' · ')) + '</span>';
    return;
  }
  const value = summaryPrice(state.scanCard?.quotes || [], {
    printingId: id,
    lang: state.lang,
    currency: sourceCurrency(),
  });
  el.innerHTML =
    value.kind === 'unavailable'
      ? '<span class="fineprint">' + t('Cena tohoto tisku zatím chybí.', 'No price for this printing yet.') + '</span>'
      : '<b title="' +
        e(value.amountText) +
        '">' +
        e(shownAmt(value)) +
        '</b><span>' +
        e([value.label, value.condition, value.dateText].filter(Boolean).join(' · ')) +
        '</span>';
}
