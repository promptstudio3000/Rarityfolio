// Public collector profile (#collector?handle=…, shared as /u/<handle>) and its settings panel
// in Profile. Server: server/v2/profile.mjs. #v2-trader?handle=… opens the same page.
import { publicUrl, state, t, e, f, icon, api, action, anchor, href, label, toggle, field, empty, toast, money, photo, art, date, tier, plural, cardsWord, message, modal } from './ui.js';
import { REGION } from './v2-trades.js';
// Report / block (App Store 1.2); v2.js wires the re-exported actions with this module.
import { safetyMenu, blockedNotice } from './v2-safety.js';
import { writeButton } from './messages.js';
import { askText, sealedPanel } from './offers.js';
export { safetyActions, safetyForms } from './v2-safety.js';

const czk = (n) => (n == null ? '' : money(n, 'CZK', 0));
const variantOf = (i) => [i.variant, i.edition].filter(Boolean).join(' · ');
const editionsWord = (n) => plural(n, ['edice', 'edice', 'edic'], ['set', 'sets']);
const printsWord = (n) => plural(n, ['tisk', 'tisky', 'tisků'], ['printing', 'printings']);
const copiesWord = (n) => plural(n, ['kus', 'kusy', 'kusů'], ['copy', 'copies']);
const yearsWord = (n) => plural(n, ['rok', 'roky', 'let'], ['year', 'years']);
// Day, month and year: Czech then uses the genitive month ("od 1. listopadu 2026").
const longDate = (iso) => (iso ? new Intl.DateTimeFormat(state.lang, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(iso + 'T12:00:00Z')) : '');
const initials = (h) => e([...String(h || '?')].slice(0, 2).join(''));
const absolute = publicUrl;
const own = (handle) => !!state.user?.member && String(handle || '').toLowerCase() === String(state.user.handle || '').toLowerCase();

/** Navigation entry of a profile: my own profile, or someone's within Trades. */
export const profileKey = (q) => (!q.handle || own(q.handle) ? 'collector' : 'trade');

function shareButton(p, cls = 'btn btn-glass') {
  return action(
    'collector-share',
    label('upload', t('Sdílet', 'Share')),
    cls,
    'data-url="' + e(p.url) + '" data-title="' + e('@' + p.handle + ' · Rarityfolio') + '"',
  );
}
const chip = (ic, text, extra = '') => '<span class="cp-chip"' + extra + '>' + (ic ? icon(ic, 14) : '') + '<span>' + text + '</span></span>';
function heroChips(p) {
  const tr = p.trust;
  const rating = tr.reviews
    ? chip('star', tr.rating.toLocaleString(state.lang) + ' · ' + f(tr.reviews), ' aria-label="' + e(t('Hodnocení ', 'Rating ') + tr.rating + '/5, ' + tr.reviews + ' ' + t('hodnocení', 'reviews')) + '"')
    : '';
  return (
    '<div class="cp-chips">' +
    chip('trade', f(tr.trades) + ' ' + plural(tr.trades, ['výměna', 'výměny', 'výměn'], ['trade', 'trades'])) +
    rating +
    (tr.region ? chip('map', e(REGION()[tr.region] || tr.region)) : '') +
    (tr.meetup && tr.post ? chip('', t('osobně i poštou', 'in person or by post')) : tr.meetup ? chip('', t('osobně', 'in person')) : tr.post ? chip('', t('poštou', 'by post')) : '') +
    '</div>'
  );
}
function eyebrow(p) {
  const y = p.since?.year;
  if (y) {
    const n = new Date().getFullYear() - y;
    return t('Sbírá od ', 'Collecting since ') + y + (n > 0 ? ' · ' + n + ' ' + yearsWord(n) : '');
  }
  return t('Sběratel na Rarityfoliu od ', 'Collector on Rarityfolio since ') + longDate(p.joined);
}
function heroStats(p) {
  const s = p.stats;
  const items = [];
  if (s) {
    items.push([f(s.cards), cardsWord(s.cards)], [f(s.printings), printsWord(s.printings)], [f(s.sets), editionsWord(s.sets)], [f(s.copies), copiesWord(s.copies)]);
  }
  if (p.value) items.push([e(money(p.value.amount, p.value.currency, 1000)), t('hodnota sbírky', 'collection value')]);
  if (!items.length) return '';
  return '<div class="cp-stats">' + items.map(([v, l]) => '<div class="glass-stat"><b>' + v + '</b><span>' + l + '</span></div>').join('') + '</div>';
}
function heroActions(p) {
  const out = [];
  const matches = p.match ? p.match.get + p.match.give : 0;
  if (p.self) out.push(anchor('profile', {}, label('edit', t('Upravit profil', 'Edit profile')), 'btn btn-glass'));
  else if (p.public && state.user?.member)
    out.push(
      anchor(
        'v2-trade-new',
        { partner: p.id },
        label('trade', t('Navrhnout výměnu', 'Propose a trade')) + (matches ? '<b class="cp-count">' + f(matches) + '</b>' : ''),
        'btn btn-primary',
      ),
    );
  if (!p.self && p.public && state.user?.member) out.push(writeButton(p.handle, '', 'btn btn-glass'));
  if (!p.self && p.public && !state.user?.member) out.push(anchor('register', {}, label('sparkles', t('Založit účet a měnit', 'Sign up to trade')), 'btn btn-primary'));
  out.push(shareButton(p));
  if (!p.self) out.push(safetyMenu({ user: p.id, handle: p.handle, cls: 'btn btn-glass' }));
  return '<div class="cp-actions">' + out.join('') + '</div>';
}
function hero(p) {
  const fan = (p.top || []).filter((c) => art(c)).slice(0, 3);
  // The fan shows #2 · #1 · #2 order like a hand of cards: the best card in the middle.
  const hand = fan.length === 3 ? [fan[1], fan[0], fan[2]] : fan;
  return (
    '<section class="hero night on-dark cp-hero' +
    (hand.length === 3 ? '' : ' no-fan') +
    '"><div class="cp-main"><div class="cp-id"><span class="cp-avatar" aria-hidden="true">' +
    initials(p.handle) +
    '</span><div class="cp-who"><span class="cp-eyebrow">' +
    e(eyebrow(p)) +
    '</span><h1>@' +
    e(p.handle) +
    '</h1></div></div>' +
    (p.bio ? '<p class="cp-bio">' + e(p.bio) + '</p>' : '') +
    heroChips(p) +
    heroStats(p) +
    heroActions(p) +
    '</div>' +
    (hand.length === 3 ? '<div class="hero-fan" aria-hidden="true">' + hand.map((c) => photo(c)).join('') + '</div>' : '') +
    '</section>'
  );
}

/* ---------- Sections ---------- */
/** Showcase: the owner's picks, or the five most valuable copies (then ranked) until they pick. */
function topPanel(p) {
  const top = p.top;
  if (!top?.length) return '';
  const ranked = !p.topChosen;
  return (
    '<section class="panel cp-top"><div class="panel-head"><h2>' +
    icon('star', 18) +
    t('Hvězdy sbírky', 'Collection highlights') +
    '</h2>' +
    (p.self ? anchor('profile', {}, t('Vybrat', 'Choose'), 'btn btn-sm btn-ghost') : '') +
    '</div><ol class="cp-podium">' +
    top
      .map(
        (c, i) =>
          '<li class="cp-rank" data-tier="' +
          tier(c.rarity) +
          '" data-place="' +
          (i + 1) +
          '"><a href="' +
          e(href('card', { id: c.card_id })) +
          '"><span class="cp-art">' +
          photo(c) +
          '<span class="tile-shine" aria-hidden="true"></span>' +
          (ranked ? '<b class="cp-place" aria-label="' + e(t('Pořadí ', 'Rank ') + (i + 1)) + '">' + (i + 1) + '</b>' : '') +
          '</span><span class="cp-name">' +
          e(c.name) +
          '</span><small>' +
          e([c.code + ' · ' + c.number, variantOf(c)].filter(Boolean).join(' · ')) +
          '</small>' +
          (c.value != null ? '<b class="cp-price">' + e(czk(c.value)) + '</b>' : '') +
          '</a></li>',
      )
      .join('') +
    '</ol>' +
    (top.some((c) => c.value != null) ? '<p class="fineprint">' + e(t('Tržní reference v CZK, cena za kus.', 'Market references in CZK, per copy.')) + '</p>' : '') +
    '</section>'
  );
}
/** Card tile of an offered or wanted printing; the flag marks what matches the viewer. */
function tile(i, n, flag) {
  return (
    '<article class="tile" data-tier="' +
    tier(i.rarity) +
    '" style="--i:' +
    Math.min(n, 16) +
    '"><a class="tile-link" href="' +
    e(href('card', { id: i.card_id })) +
    '"><div class="tile-art">' +
    photo(i) +
    '<span class="tile-shine" aria-hidden="true"></span>' +
    (i.qty > 1 ? '<span class="tile-qty">' + f(i.qty) + '×</span>' : '') +
    (flag ? '<span class="cp-flag">' + icon('check', 12) + e(flag) + '</span>' : '') +
    '</div><div class="tile-body"><span class="tile-meta"><span>' +
    e(i.code + ' · ' + i.number) +
    '</span></span><b class="tile-name">' +
    e(i.name) +
    '</b><span class="cp-variant" title="' +
    e(variantOf(i)) +
    '">' +
    e(variantOf(i)) +
    '</span>' +
    (i.condition ? '<span class="cp-variant">' + e(i.condition) + '</span>' : '') +
    (i.ask_amount != null
      ? '<span class="tile-price">' + e(askText(i)) + '</span>'
      : i.value != null
        ? '<span class="cp-variant">' + e(t('Trh ≈ ', 'Market ≈ ') + czk(i.value)) + '</span>'
        : '') +
    '</div></a></article>'
  );
}
function listPanel(p, kind) {
  const items = kind === 'offers' ? p.offers : p.wants;
  const title = kind === 'offers' ? t('Nabízí', 'Offers') : t('Hledá', 'Looking for');
  if (!items.length) return '';
  const flag = (i) => (kind === 'offers' ? (i.wanted ? t('hledáš', 'you want') : '') : i.have > 0 ? t('máš ', 'you have ') + f(i.have) + '×' : '');
  const cta =
    kind === 'offers' && !p.self && state.user?.member
      ? anchor('v2-trade-new', { partner: p.id }, label('trade', t('Vybrat do výměny', 'Pick for a trade'), 16), 'btn btn-sm btn-soft')
      : '';
  return (
    '<section class="panel cp-list"><div class="panel-head"><h2>' +
    icon(kind === 'offers' ? 'trade' : 'heart', 18) +
    title +
    ' <small class="muted">' +
    f(items.length) +
    '</small></h2>' +
    cta +
    '</div><div class="card-grid cp-grid">' +
    items.map((i, n) => tile(i, n, flag(i))).join('') +
    '</div></section>'
  );
}
/** The owner without any listing gets one hint instead of two empty sections. */
function listingsHint(p) {
  if (!p.self || p.offers.length || p.wants.length || p.sealed?.length) return '';
  return (
    '<section class="panel">' +
    empty(
      t('Ukaž, co měníš', 'Show what you trade'),
      t('Kartu nabídneš nebo poptáš v jejím detailu přes ⋯ → Nabídnout nebo hledat. Objeví se tady i v párování.', 'Offer or request a card from its page via ⋯ → Offer or request. It shows up here and in matching.'),
      anchor('collection', {}, t('Otevřít sbírku', 'Open collection'), 'btn btn-secondary'),
      'trade',
    ) +
    '</section>'
  );
}
function matchPanel(p) {
  if (!p.match || !(p.match.get || p.match.give)) return '';
  const parts = [];
  if (p.match.get) parts.push(t('Má ', 'Has ') + f(p.match.get) + ' ' + plural(p.match.get, ['kartu', 'karty', 'karet'], ['card', 'cards']) + t(', které hledáš', ' you want'));
  if (p.match.give) parts.push(t('hledá ', 'wants ') + f(p.match.give) + ' ' + plural(p.match.give, ['kartu', 'karty', 'karet'], ['card', 'cards']) + t(', které máš', ' you have'));
  const text = parts.join(' · ');
  return (
    '<section class="panel cp-match"><span class="row-icon">' +
    icon('sparkles', 20) +
    '</span><div><b>' +
    (p.match.get && p.match.give ? t('Oboustranná shoda', 'Two-way match') : t('Shoda pro tebe', 'A match for you')) +
    '</b><p>' +
    e(text.charAt(0).toUpperCase() + text.slice(1)) +
    '</p></div></section>'
  );
}
function factsPanel(s) {
  if (!s) return '';
  const facts = [];
  const fact = (ic, value, caption, link) =>
    (link ? '<a class="stat" href="' + e(href(...link)) + '">' : '<div class="stat">') +
    '<span class="stat-icon">' +
    icon(ic, 18) +
    '</span><span class="stat-value">' +
    value +
    '</span><span class="stat-label">' +
    caption +
    '</span>' +
    (link ? '</a>' : '</div>');
  facts.push(fact('layers', f(s.complete), t('kompletních edic', 'complete sets')));
  if (s.species) facts.push(fact('pokeball', f(s.species), t('druhů Pokémonů', 'Pokémon species')));
  if (s.favourite)
    facts.push(fact('heart', e(s.favourite.name), t('nejvíc karet · ', 'most cards · ') + f(s.favourite.cards), ['v2-species', { dex: s.favourite.dex }]));
  if (s.topSet)
    facts.push(fact('binder', e(s.topSet.code), e(s.topSet.name) + ' · ' + f(s.topSet.owned) + '/' + f(s.topSet.total), ['cards', { set: s.topSet.id }]));
  if (s.oldest) facts.push(fact('clock', e(String(s.oldest.released).slice(0, 4)), t('nejstarší edice · ', 'oldest set · ') + e(s.oldest.name), ['cards', { set: s.oldest.id }]));
  if (s.graded) facts.push(fact('award', f(s.graded), t('odstupňovaných', 'graded')));
  if (s.sealed) facts.push(fact('box', f(s.sealed), t('zapečetěných balení', 'sealed products')));
  if (s.japanese) facts.push(fact('globe', f(s.japanese), t('japonských karet', 'Japanese cards')));
  return '<section class="panel"><div class="panel-head"><h2>' + icon('grid', 18) + t('Sbírka v číslech', 'Collection in numbers') + '</h2></div><div class="stats cp-facts">' + facts.join('') + '</div></section>';
}
function binders(list) {
  return list
    .map(
      (a) =>
        '<section class="panel"><div class="panel-head"><h2>' +
        icon('binder', 18) +
        e(a.name) +
        '</h2><small class="muted">' +
        f(a.total) +
        ' ' +
        cardsWord(a.total) +
        '</small></div><div class="v2-showcase">' +
        a.cards.map((c) => anchor('card', { id: c.id }, photo(c), 'v2-showcase-card', 'title="' + e(c.name + ' ' + c.code + ' ' + c.number) + '"')).join('') +
        '</div></section>',
    )
    .join('');
}
function reviewsPanel(p) {
  if (!p.public && !p.self) return '';
  return (
    '<section class="panel"><div class="panel-head"><h2>' +
    icon('star', 18) +
    t('Hodnocení z výměn', 'Trade reviews') +
    '</h2></div>' +
    (p.reviews.length
      ? '<div class="list">' +
        p.reviews
          .map(
            (r) =>
              '<div class="row"><span class="row-main"><span class="row-title"><span class="cp-stars" aria-label="' +
              r.rating +
              '/5">' +
              '★'.repeat(r.rating) +
              '<i>' +
              '★'.repeat(5 - r.rating) +
              '</i></span> · ' +
              anchor('collector', { handle: r.author || '' }, '@' + e(r.author || '?')) +
              '</span><span class="row-sub">' +
              e([r.comment, date(String(r.created).slice(0, 10))].filter(Boolean).join(' · ')) +
              '</span></span>' +
              (r.comment && r.trade_id ? '<span class="row-end">' + safetyMenu({ user: r.author_id, handle: r.author, kind: 'review', ref: r.trade_id + ':' + r.author_id }) + '</span>' : '') +
              '</div>',
          )
          .join('') +
        '</div>'
      : '<p class="muted">' + t('Zatím bez hodnocení.', 'No reviews yet.') + '</p>') +
    '</section>'
  );
}

/* ---------- Views ---------- */
export async function collectorView(q) {
  if (!q.handle && !state.user?.member)
    return (
      '<section class="panel">' +
      empty(
        t('Veřejný profil mají sběratelé s účtem', 'Public profiles are for collectors with an account'),
        t('Po registraci dostaneš vlastní odkaz, na kterém ostatní uvidí tvou sbírku, nabídky a hledané karty.', 'Sign up to get your own link where others see your collection, offers and wanted cards.'),
        anchor('register', {}, t('Založit účet', 'Sign up'), 'btn btn-primary'),
        'user',
      ) +
      '</section>'
    );
  let p;
  try {
    p = await api('v2/collector?' + new URLSearchParams(q.handle ? { handle: q.handle } : {}));
  } catch (err) {
    if (err.message !== 'collector_not_found') throw err;
    return (
      '<section class="panel">' +
      empty(
        t('Sběratel nenalezen', 'Collector not found'),
        t('Profil s touto přezdívkou neexistuje.', 'There is no profile with this handle.'),
        anchor('trade', { tab: 'people' }, t('Najít sběratele', 'Find collectors'), 'btn btn-secondary'),
        'user',
      ) +
      '</section>'
    );
  }
  if (p.blocked) return blockedNotice(p);
  const privateNote = p.self && !p.public
    ? '<div class="notice">' +
      icon('eyeoff', 18) +
      '<span>' +
      e(t('Profil je soukromý. Ostatní vidí jen přezdívku, datum registrace a výměny.', 'Your profile is private. Others only see your handle, join date and trades.')) +
      '</span>' +
      action('collector-publish', t('Zveřejnit', 'Make public'), 'btn btn-sm btn-primary') +
      '</div>'
    : '';
  const closed = !p.public && !p.self
    ? '<section class="panel">' +
      empty(t('Sbírka je soukromá', 'This collection is private'), t('@{0} zatím svou sbírku nesdílí.', '@{0} does not share their collection yet.', [p.handle]), '', 'lock') +
      '</section>'
    : '';
  return (
    '<div class="cp">' +
    hero(p) +
    privateNote +
    closed +
    matchPanel(p) +
    topPanel(p) +
    listPanel(p, 'offers') +
    sealedPanel(p) +
    listPanel(p, 'wants') +
    listingsHint(p) +
    binders(p.showcase) +
    factsPanel(p.stats) +
    reviewsPanel(p) +
    '</div>'
  );
}

/* ---------- Showcase picker ---------- */
// The picks shown in Profile; actions change this list and save it whole.
let picks = { custom: false, cards: [] };
const MAX_PICKS = 5;
function picksBlock(h) {
  picks = h;
  const n = h.cards.length;
  return (
    '<div class="cp-picks"><div class="cp-picks-head"><span>' +
    e(h.custom ? t('Tvůj výběr', 'Your choice') : t('Zatím nejcennější karty', 'For now your most valuable cards')) +
    ' · ' +
    n +
    '/' +
    MAX_PICKS +
    '</span>' +
    (h.custom ? action('collector-pick-reset', t('Nejcennější', 'Most valuable'), 'btn btn-sm btn-ghost', 'title="' + e(t('Vrátit pět nejcennějších karet', 'Back to the five most valuable cards')) + '"') : '') +
    '</div><div class="cp-pick-row">' +
    h.cards
      .map(
        (c, i) =>
          '<div class="cp-pick"><span class="cp-pick-art" title="' +
          e(c.name + ' · ' + c.code + ' ' + c.number) +
          '">' +
          photo(c) +
          '</span>' +
          action('collector-pick-remove', icon('x', 14), 'cp-pick-x', 'data-printing="' + e(c.printing) + '" aria-label="' + e(t('Odebrat ', 'Remove ') + c.name) + '"') +
          (i
            ? action('collector-pick-left', icon('left', 14), 'cp-pick-left', 'data-printing="' + e(c.printing) + '" aria-label="' + e(t('Posunout dopředu: ', 'Move forward: ') + c.name) + '"')
            : '') +
          '</div>',
      )
      .join('') +
    (n < MAX_PICKS ? action('collector-pick-open', icon('plus', 20) + '<span>' + t('Přidat', 'Add') + '</span>', 'cp-pick-add') : '') +
    '</div></div>'
  );
}
const chosenIds = () => picks.cards.map((c) => c.printing);
async function savePicks(list, app) {
  try {
    await api('v2/collector-settings', { highlights: list });
  } catch (err) {
    toast(message(err), { tone: 'error' });
    return false;
  }
  await app.render(true);
  return true;
}
function pickRows(list) {
  if (!list.length) return '<p class="muted">' + e(t('Nic nenalezeno ve tvé sbírce.', 'Nothing found in your collection.')) + '</p>';
  const ids = new Set(chosenIds());
  const full = ids.size >= MAX_PICKS;
  return (
    '<div class="list">' +
    list
      .map(
        (c) =>
          '<div class="row"><span class="row-thumb">' +
          photo(c) +
          '</span><span class="row-main"><span class="row-title">' +
          e(c.name) +
          '</span><span class="row-sub">' +
          e([c.code + ' · ' + c.number, variantOf(c), c.value != null ? czk(c.value) : ''].filter(Boolean).join(' · ')) +
          '</span></span><span class="row-end">' +
          (ids.has(c.printing)
            ? '<span class="chip ok">' + icon('check', 14) + t('Vybráno', 'Chosen') + '</span>'
            : action('collector-pick-add', icon('plus', 16) + '<span>' + t('Přidat', 'Add') + '</span>', 'btn btn-sm btn-soft', 'data-printing="' + e(c.printing) + '"' + (full ? ' disabled' : ''))) +
          '</span></div>',
      )
      .join('') +
    '</div>'
  );
}
async function openPicker() {
  const list = await api('v2/collector-cards');
  modal(
    '<form data-form="collector-pick-search" class="cp-pick-search"><label class="searchbox">' +
      icon('search', 18) +
      '<input class="input" name="q" type="search" enterkeyhint="search" placeholder="' +
      e(t('Jméno, číslo nebo kód edice', 'Name, number or set code')) +
      '"></label></form><p class="fineprint cp-pick-hint">' +
      e(t('Bez hledání ukazuje tvé nejcennější karty.', 'Without a search it shows your most valuable cards.')) +
      '</p><div class="cp-pick-results">' +
      pickRows(list) +
      '</div>',
    { title: t('Hvězdy sbírky', 'Collection highlights') },
  );
  pickerList = list;
}
let pickerList = [];

/** "Public profile" panel in Profile: link, share, master switch, sections and about. */
export async function publicProfilePanel() {
  if (!state.user?.member) return '';
  const s = await api('v2/collector-settings');
  const row = (html) => '<div class="row">' + html.replace('class="switch-row"', 'class="switch-row" style="flex:1"') + '</div>';
  const year = new Date().getFullYear();
  return (
    '<section class="panel settings-list cp-settings" data-settings><div class="panel-head"><h2>' +
    icon('user', 18) +
    t('Veřejný profil', 'Public profile') +
    '</h2>' +
    anchor('collector', {}, t('Zobrazit', 'View'), 'btn btn-sm btn-ghost') +
    '</div><div class="cp-link"><span class="cp-url" title="' +
    e(absolute(s.url)) +
    '">' +
    e(location.host + s.url) +
    '</span>' +
    shareButton(s, 'btn btn-sm btn-soft') +
    '</div>' +
    row(toggle('visible', t('Veřejný profil', 'Public profile'), s.visible, t('Ostatní uvidí tvou sbírku, nabídky a hledané karty a můžou ti navrhnout výměnu.', 'Others see your collection, offers and wanted cards and can propose trades.'))) +
    row(toggle('cp-stats', t('Sbírka v číslech', 'Collection in numbers'), s.stats, t('Počty karet, tisků a edic', 'Counts of cards, printings and sets'))) +
    row(toggle('cp-top', t('Hvězdy sbírky', 'Collection highlights'), s.top, t('Až pět karet podle tvého výběru', 'Up to five cards you choose'))) +
    picksBlock(s.highlights) +
    row(toggle('cp-value', t('Hodnota sbírky', 'Collection value'), s.value, t('Celková hodnota a ceny nejcennějších karet', 'Total value and prices of the top cards'))) +
    anchor(
      'trade',
      { tab: 'settings' },
      '<span class="row-main"><span class="row-title">' +
        t('Region a vitrína', 'Region & showcase') +
        '</span><span class="row-sub">' +
        e(
          (s.region ? t('region uveden', 'region set') : t('bez regionu', 'no region')) +
            ' · ' +
            f(s.showcase) +
            ' ' +
            plural(s.showcase, ['album', 'alba', 'alb'], ['binder', 'binders']) +
            ' ' +
            t('ve vitríně', 'in the showcase'),
        ) +
        '</span></span>' +
        icon('right', 18),
      'row',
    ) +
    '<form data-form="collector-about" class="cp-about">' +
    field(t('O mně', 'About me'), '<textarea class="input" name="bio" rows="2" maxlength="200" placeholder="' + e(t('Např. sbírám Eevee a vintage holo karty', 'E.g. I collect Eevee and vintage holos')) + '">' + e(s.bio) + '</textarea>') +
    field(
      t('Sbírám od roku', 'Collecting since'),
      '<input class="input" name="since" type="number" inputmode="numeric" min="1900" max="' + year + '" step="1" value="' + e(s.since ?? '') + '" placeholder="' + (year - 5) + '">',
    ) +
    '<div class="form-actions"><button class="btn btn-secondary" type="submit">' +
    t('Uložit', 'Save') +
    '</button></div></form></section>'
  );
}

/* ---------- Actions, forms, switches ---------- */
async function share(url, title) {
  if (navigator.share && matchMedia('(pointer: coarse)').matches) {
    try {
      await navigator.share({ title, url });
      return;
    } catch (err) {
      if (err?.name === 'AbortError') return;
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    toast(t('Odkaz zkopírován', 'Link copied'));
  } catch {
    toast(url);
  }
}
export const profileActions = {
  'collector-share': (btn) => share(absolute(btn.dataset.url), btn.dataset.title),
  'collector-pick-open': () => openPicker(),
  'collector-pick-add': async (btn, app) => {
    const ids = chosenIds();
    if (ids.length >= MAX_PICKS || ids.includes(btn.dataset.printing)) return;
    if (!await savePicks([...ids, btn.dataset.printing], app)) return;
    const box = document.querySelector('#dialog .cp-pick-results');
    if (box) box.innerHTML = pickRows(pickerList);
    toast(t('Přidáno do Hvězd sbírky', 'Added to your highlights'));
  },
  'collector-pick-remove': (btn, app) => savePicks(chosenIds().filter((p) => p !== btn.dataset.printing), app),
  'collector-pick-left': (btn, app) => {
    const ids = chosenIds();
    const i = ids.indexOf(btn.dataset.printing);
    if (i > 0) [ids[i - 1], ids[i]] = [ids[i], ids[i - 1]];
    return savePicks(ids, app);
  },
  'collector-pick-reset': (_btn, app) => savePicks(null, app),
  'collector-publish': async (_btn, app) => {
    try {
      state.user = await api('profile', { lang: state.lang, visible: true });
      toast(t('Profil je veřejný', 'Your profile is public'));
    } catch (err) {
      toast(message(err), { tone: 'error' });
    }
    await app.render(true);
  },
};
export const profileForms = {
  'collector-pick-search': async (b) => {
    pickerList = await api('v2/collector-cards?' + new URLSearchParams({ q: b.q || '' }));
    const box = document.querySelector('#dialog .cp-pick-results');
    if (box) box.innerHTML = pickRows(pickerList);
  },
  'collector-about': async (b) => {
    await api('v2/collector-settings', { bio: b.bio || '', since: b.since || '' });
    toast(t('Uloženo', 'Saved'));
  },
};
/** Section switches save at once (like every switch in the app). */
export function profileChange(el) {
  const key = { 'cp-stats': 'stats', 'cp-top': 'top', 'cp-value': 'value' }[el.name];
  if (!key || !el.closest('[data-settings]')) return false;
  api('v2/collector-settings', { [key]: el.checked })
    .then(() => toast(t('Uloženo', 'Saved')))
    .catch((err) => {
      el.checked = !el.checked;
      toast(message(err), { tone: 'error' });
    });
  return true;
}
