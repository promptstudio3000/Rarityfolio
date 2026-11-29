// Scanner: identify a card (camera, photo or text), pick the exact printing,
// see its price and add it to a binder or a list.
import { cameraDialog } from './camera.js';
import { summaryPrice } from './price-view.js';
import { scanPhoto, suggestPrinting, attachPhoto } from './scan-flow.js';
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
  art,
  state,
  section,
  empty,
  rarityChip,
  tier,
  cardTile,
  toggle,
  setSymbol,
  celebrate,
} from './ui.js';

const albumOpts = () => state.opts.albums.map((a) => [a.id, a.name]);
const printName = (p) => [p.variant, p.edition].filter(Boolean).join(' · ');
let celebrated = '';

/** Other cards the scan could be, collapsed under the result ("Další návrhy"). */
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

function result(card, q) {
  const owned = card.printings.reduce((n, p) => n + p.qty, 0);
  const shot = scanPhoto(card.id);
  const chosen =
    card.printings.find((p) => p.id === q.print)?.id ||
    card.printings.find((p) => p.id === shot?.printing)?.id ||
    (card.printings.length === 1 ? card.printings[0].id : '');
  // The scanned photo is kept with the copy (members; V2 copy details).
  const extras =
    shot && state.user?.member
      ? '<div class="scan-keep">' +
        toggle('photo', t('Uložit fotku ke kusu', 'Save the photo with the copy'), !shot.saved, t('Uvidíte ji v detailu kusu.', 'You will see it in the copy details.')) +
        field(
          t('Původ', 'Origin'),
          select('origin', [['pack', t('Vylosoval jsem (z balíčku)', 'Pulled from a pack')], ['shop', t('Koupeno', 'Bought')], ['trade', t('Výměna', 'Trade')], ['gift', t('Dárek', 'Gift')]], '', t('Neuvádět', 'Not specified')),
        ) +
        '</div>'
      : '';
  const head =
    '<div class="page-head-row" style="margin-bottom:16px">' +
    anchor('scanner', {}, icon('left', 18) + '<span>' + t('Skener', 'Scanner') + '</span>', 'back-link') +
    anchor('scanner', { camera: 1 }, label('scan', t('Skenovat další', 'Scan next'), 16), 'btn btn-sm btn-secondary') +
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
  const alts = alternatives(card, shot);
  const catalogueArt =
    '<div class="card3d" data-tier="' +
    tier(card.rarity) +
    '"><div class="card3d-inner">' +
    photo(card, true) +
    '<span class="card3d-holo"></span><span class="card3d-glare"></span></div></div>';
  return (
    head +
    // Your photo is the hero of the result; the catalogue front sits beside it for comparison.
    '<section class="panel confirm scan-result' +
    (shot ? ' has-shot' : '') +
    '"><div class="confirm-art">' +
    (shot
      ? '<figure class="scan-photo is-hero"><img src="' +
        shot.url +
        '" alt="' +
        e(t('Vaše fotka', 'Your photo')) +
        '"></figure><figure class="scan-ref">' +
        catalogueArt +
        '<figcaption>' +
        t('Katalog', 'Catalogue') +
        '</figcaption></figure>'
      : catalogueArt) +
    '</div>' +
    '<form data-form="scan-add" class="form-grid" data-key="' +
    crypto.randomUUID() +
    '"><div class="scan-id"><span class="eyebrow">' +
    (unsure ? t('Nejspíš tahle karta', 'Most likely this card') : t('Nalezená karta', 'Identified card')) +
    '</span><h1>' +
    e(card.name) +
    '</h1><p class="scan-set">' +
    setSymbol(card.set_id, 18) +
    e(card.set_name + ' · ' + card.code + ' · #' + card.number) +
    '</p><div class="chip-row">' +
    rarityChip(card.rarity) +
    (owned
      ? '<span class="chip ok">' + icon('check', 14) + t('Máš ji', 'You own it') + ' · ' + f(owned) + '×</span>'
      : '<span class="chip chip-new">' + icon('pokeball', 14) + t('Zatím ji nemáš', 'Not in your collection') + '</span>') +
    '</div></div><div id="scan-quote" class="scan-price" aria-live="polite"></div>' +
    (unsure
      ? '<p class="notice">' +
        icon('info', 16) +
        '<span>' +
        (shot.reason === 'worlds_twin'
          ? t(
              'Karta existuje i v balíčku World Championships. Ta verze má přes ilustraci podpis hráče a jinou rubovou stranu.',
              'This card also exists in a World Championships deck. That version has a player signature across the artwork and a different back.',
            )
          : t('Zkontrolujte, že sedí s fotkou. Jiné shody jsou v Dalších návrzích.', 'Check it matches your photo. Other matches are under Other suggestions.')) +
        '</span></p>'
      : '') +
    '<fieldset style="border:0;margin:0;padding:0"><legend class="field-label" style="margin-bottom:8px">' +
    t('Který tisk máte v ruce?', 'Which printing are you holding?') +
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
    (shot?.printing && shot.printing === chosen && card.printings.length > 1 ? t('Tisk určila AI podle fotky. Zkontrolujte ho.', 'The AI picked the printing from the photo. Please check it.') : '') +
    '</p></fieldset>' +
    extras +
    '<div class="split" style="gap:12px">' +
    field(t('Album', 'Binder'), select('album', albumOpts(), state.albumId())) +
    field(t('Počet kusů', 'Copies'), '<input class="input" required name="qty" type="number" inputmode="numeric" value="1" min="1" max="999">') +
    '</div><p class="form-error" role="alert"></p><button class="btn btn-primary btn-lg btn-block">' +
    label('plus', t('Přidat do sbírky', 'Add to collection')) +
    '</button><div class="scan-more">' +
    action('wish-dialog', label('heart', 'Wishlist', 16), 'btn btn-sm btn-secondary') +
    action('track-dialog', label('radar', 'Radar', 16), 'btn btn-sm btn-secondary') +
    action('list-dialog', label('trade', t('Výměna', 'Trade'), 16), 'btn btn-sm btn-secondary') +
    anchor('card', { id: card.id }, label('right', t('Detail', 'Details'), 16), 'btn btn-sm btn-ghost') +
    '</div>' +
    (alts
      ? action('scan-alts', t('Není to ona? Další návrhy', 'Not this one? Other suggestions') + icon('down', 16), 'link-more scan-alts-link')
      : '') +
    '</form></section>' +
    alts
  );
}

export async function scanner(q = {}) {
  if (q.pick) {
    attachPhoto(q.pick);
    const card = await api('card?id=' + encodeURIComponent(q.pick));
    state.card = state.scanCard = card;
    return result(card, q);
  }
  const guide = state.featured?.cards?.[2] || state.featured?.cards?.[0];
  const series = [...new Set(state.opts.sets.map((s) => s.series))];
  const recent = (await api('dashboard').catch(() => ({ recent: [] }))).recent.slice(0, 8);
  return (
    '<section class="scan-hero night on-dark"><div class="viewfinder" aria-hidden="true">' +
    (guide ? '<img src="' + e(art(guide)) + '" alt="">' : '') +
    '<i></i><i></i><i></i><i></i><span class="scanline"></span></div><div><h1>' +
    t('Naskenuj kartu', 'Scan a card') +
    '</h1><p style="margin-top:6px">' +
    t('Zaber celou přední stranu včetně čísla.', 'Frame the whole front, including the number.') +
    '</p></div><div class="scan-actions">' +
    action('open-camera', label('camera', t('Otevřít kameru', 'Open camera')), 'btn btn-white btn-lg', 'aria-haspopup="dialog"') +
    action('capture-file', label('image', t('Z galerie', 'From gallery')), 'btn btn-glass btn-lg', 'data-input="scan-file"') +
    '</div><input hidden type="file" accept="image/*" id="scan-file"><p id="scan-status" class="scan-status" role="status"></p></section>' +
    // Candidates of a scan (and manual search results) appear right under the status line.
    '<div id="scan-results" class="panel scan-results" aria-live="polite"></div>' +
    '<section class="panel" style="margin-top:16px"><form data-form="scan-text" class="form-grid">' +
    section(t('Nebo hledej ručně', 'Or search manually')) +
    '<div class="toolbar"><label class="searchbox">' +
    icon('search', 18) +
    '<input class="input" name="text" required maxlength="16000" enterkeyhint="search" autocomplete="off" placeholder="' +
    t('Název nebo číslo, např. 199/165', 'Name or number, e.g. 199/165') +
    '"></label><button class="btn btn-primary" aria-label="' +
    t('Hledat', 'Search') +
    '">' +
    icon('search', 18) +
    '</button></div><details class="disclosure" style="border:0"><summary style="min-height:36px;font-size:var(--fs-sm);color:var(--text-2)">' +
    icon('sliders', 16) +
    t('Zúžit na sérii nebo edici', 'Narrow to a series or set') +
    icon('down', 16) +
    '</summary><div class="split" style="gap:8px">' +
    select('series', series.map((v) => [v, v]), '', t('Všechny série', 'All series')) +
    select('set', state.opts.sets.map((s) => [s.id, s.name + ' · ' + s.code]), '', t('Všechny edice', 'All sets')) +
    '</div></details></form></section>' +
    (recent.length
      ? '<section class="section">' +
        section(t('Naposledy přidané', 'Recently added')) +
        '<div class="carousel">' +
        recent.map((c, i) => cardTile(c, { index: i })).join('') +
        '</div></section>'
      : '') +
    cameraDialog()
  );
}

/** Price of the selected printing, refreshed whenever the choice changes. */
export function scanQuote() {
  const form = document.querySelector('[data-form=scan-add]');
  if (!form) return;
  // Card found on the device: let the AI suggest the printing from the photo (finish, stamps).
  const card = state.scanCard;
  if (card && !form.elements.printing?.value && scanPhoto(card.id))
    suggestPrinting(card).then((id) => {
      const radio = id && [...form.querySelectorAll('input[name=printing]')].find((r) => r.value === id);
      if (!radio || !form.isConnected || form.elements.printing.value) return;
      radio.checked = true;
      form.querySelector('#scan-print-hint').textContent = t('Tisk určila AI podle fotky. Zkontrolujte ho.', 'The AI picked the printing from the photo. Please check it.');
      scanQuote();
    });
  const id = form.elements.printing?.value,
    el = form.querySelector('#scan-quote');
  if (!id) {
    // No printing chosen yet: the card's headline price, so name and price read together.
    const any = summaryPrice(state.scanCard?.quotes || [], { lang: state.lang, currency: state.lang === 'cs' ? 'CZK' : 'USD' });
    el.innerHTML =
      any.kind === 'unavailable'
        ? '<span class="fineprint">' + t('Cenu zatím neznáme. Vyberte tisk.', 'No price yet. Pick a printing.') + '</span>'
        : '<b>' + e(any.amountText) + '</b><span>' + e([any.printLabel, any.label, t('vyberte tisk pro přesnou cenu', 'pick the printing for its exact price')].filter(Boolean).join(' · ')) + '</span>';
    return;
  }
  const value = summaryPrice(state.scanCard?.quotes || [], {
    printingId: id,
    lang: state.lang,
    currency: state.lang === 'cs' ? 'CZK' : 'USD',
  });
  el.innerHTML =
    value.kind === 'unavailable'
      ? '<span class="fineprint">' + t('Cena tohoto tisku zatím chybí.', 'No price for this printing yet.') + '</span>'
      : '<b>' +
        e(value.amountText) +
        '</b><span>' +
        e([value.label, value.condition, value.dateText].filter(Boolean).join(' · ')) +
        '</span>';
}
