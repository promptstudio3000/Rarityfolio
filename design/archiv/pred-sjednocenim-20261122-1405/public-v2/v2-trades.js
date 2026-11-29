// P8 · many-for-many trades: proposals, two-way matching, the trade composer, handover
// confirmation by both sides, reviews, trading region, binder showcase and a counterfeit guide.
import { state, t, e, f, icon, api, action, anchor, href, pageHead, empty, segmented, toast, money, photo, date } from './ui.js';
import { balance } from './v2-trade-math.js';

const czk = (n) => (n == null ? '—' : money(n, 'CZK', 1000));
const go = (name, q) => {
  const h = href(name, q);
  if (location.hash !== h) location.hash = h;
};
const REGION = () => ({
  PHA: 'Praha',
  STC: t('Středočeský kraj', 'Central Bohemia'),
  JHC: t('Jihočeský kraj', 'South Bohemia'),
  PLK: t('Plzeňský kraj', 'Plzeň Region'),
  KVK: t('Karlovarský kraj', 'Karlovy Vary Region'),
  ULK: t('Ústecký kraj', 'Ústí Region'),
  LBK: t('Liberecký kraj', 'Liberec Region'),
  HKK: t('Královéhradecký kraj', 'Hradec Králové Region'),
  PAK: t('Pardubický kraj', 'Pardubice Region'),
  VYS: t('Kraj Vysočina', 'Vysočina Region'),
  JHM: t('Jihomoravský kraj', 'South Moravia'),
  OLK: t('Olomoucký kraj', 'Olomouc Region'),
  ZLK: t('Zlínský kraj', 'Zlín Region'),
  MSK: t('Moravskoslezský kraj', 'Moravian-Silesian Region'),
  SK: t('Slovensko', 'Slovakia'),
  EU: t('Jinde v EU', 'Elsewhere in the EU'),
});
const STATE = () => ({
  proposed: ['accent', t('Návrh', 'Proposed')],
  accepted: ['warn', t('Probíhá předání', 'Handover pending')],
  completed: ['ok', t('Dokončeno', 'Completed')],
  declined: ['', t('Odmítnuto', 'Declined')],
  cancelled: ['', t('Zrušeno', 'Cancelled')],
  countered: ['', t('Nahrazeno protinávrhem', 'Countered')],
});
const stateChip = (s) => '<span class="chip ' + (STATE()[s]?.[0] || '') + '">' + e(STATE()[s]?.[1] || s) + '</span>';
const CONDITIONS = ['MT', 'NM', 'EX', 'GD', 'LP', 'PL', 'PO'];
const errors = {
  invalid_trade: ['Výměnu teď nejde provést. Partner možná skryl profil nebo se stav změnil.', 'This trade cannot go ahead; the partner may have hidden their profile or it changed.'],
  not_offered: ['Partner tuto kartu (v tomto počtu) nenabízí.', 'The partner does not offer this card (in that quantity).'],
  not_enough: ['Některá karta už není k dispozici (prodaná, odstupňovaná nebo rezervovaná jinde).', 'A card is no longer available (sold, graded or reserved elsewhere).'],
  empty_trade: ['Přidej karty na obě strany, nebo doplatek od strany bez karet.', 'Add cards on both sides, or a top-up from the side without cards.'],
  too_many_items: ['Nejvýš 30 položek na stranu.', 'At most 30 items per side.'],
  too_many_open: ['Máš 20 otevřených návrhů. Počkej na odpovědi nebo některé zruš.', 'You have 20 open proposals. Wait for answers or cancel some.'],
  review_exists: ['Hodnocení už jsi poslal.', 'You already reviewed this trade.'],
  member_required: ['Pro výměny si založ účet.', 'Create an account to trade.'],
};
const say = (err) => (errors[err?.message] ? t(...errors[err.message]) : t('Akci se nepodařilo dokončit', 'Could not complete the action') + (err?.message ? ' (' + err.message + ')' : ''));
function trustChips(p) {
  if (!p) return '';
  return (
    '<span class="v2-tags">' +
    '<span class="chip">' +
    icon('trade', 14) +
    f(p.trades) +
    ' ' +
    t('výměn', 'trades') +
    '</span>' +
    (p.reviews ? '<span class="chip ' + (p.rating >= 4 ? 'ok' : p.rating < 3 ? 'warn' : '') + '">★ ' + p.rating + ' · ' + f(p.reviews) + '</span>' : '<span class="chip">' + t('bez hodnocení', 'no reviews') + '</span>') +
    (p.region ? '<span class="chip">' + icon('map', 14) + e(REGION()[p.region] || p.region) + '</span>' : '') +
    (p.meetup ? '<span class="chip">' + t('osobně', 'in person') + '</span>' : '') +
    (p.post ? '<span class="chip">' + t('poštou', 'by post') + '</span>' : '') +
    '</span>'
  );
}
const variant = (i) => [i.variant, i.edition].filter(Boolean).join(' · ');
const itemRow = (i, end = '') =>
  '<div class="row v2-trade-item"><span class="row-thumb">' +
  photo(i) +
  '</span><span class="row-main"><span class="row-title">' +
  (i.card_id ? anchor('card', { id: i.card_id }, e(i.name)) : e(i.name || i.printing)) +
  ' <small class="muted">' +
  e((i.code || '') + ' ' + (i.number || '')) +
  '</small></span><span class="row-sub">' +
  e([variant(i), i.condition].filter(Boolean).join(' · ')) +
  (i.value != null ? ' · ' + czk(i.value) : ' · ' + t('bez ceny', 'no price')) +
  '</span></span><span class="row-end">' +
  end +
  '</span></div>';
function memberGate() {
  if (state.user?.member) return '';
  return (
    '<div class="notice">' +
    icon('lock', 18) +
    '<span>' +
    e(t('Výměny jsou pro registrované sběratele. Účet založíš zdarma, sbírka zůstane.', 'Trading is for registered collectors. Sign up for free; your collection stays.')) +
    '</span>' +
    anchor('register', {}, t('Založit účet', 'Sign up'), 'btn btn-sm btn-primary') +
    '</div>'
  );
}

/* ---------- Trades overview ---------- */
export async function tradesView(q) {
  const tab = ['matches', 'settings'].includes(q.tab) ? q.tab : 'proposals';
  const head = pageHead({
    eyebrow: 'V2',
    title: t('Výměny více za více', 'Many-for-many trades'),
    sub: e(
      t(
        'Více karet za více karet, rozdíl vyrovnaný doplatkem v CZK. Karty se přesunou, až předání potvrdíte oba.',
        'Many cards for many, the difference settled with a CZK top-up. Cards move once you both confirm the handover.',
      ),
    ),
    actions: anchor('v2-fakes', {}, icon('eye', 18) + '<span>' + t('Padělky a bezpečí', 'Fakes & safety') + '</span>', 'btn btn-secondary'),
  });
  const tabs = segmented(
    [
      ['v2-trades', {}, t('Návrhy', 'Proposals'), tab === 'proposals'],
      ['v2-trades', { tab: 'matches' }, t('Párování', 'Matches'), tab === 'matches'],
      ['v2-trades', { tab: 'settings' }, t('Region a vitrína', 'Region & showcase'), tab === 'settings'],
    ],
    t('Výměny', 'Trades'),
  );
  let body = '';
  if (tab === 'settings') body = await settingsPanel();
  else if (!state.user?.member) body = '';
  else if (tab === 'matches') body = matchesPanel(await api('v2/trade-matches'));
  else body = proposalsPanel(await api('v2/trades'));
  return head + memberGate() + '<div class="v2-filters">' + tabs + '</div>' + body;
}
function proposalsPanel(list) {
  const row = (x) =>
    '<a class="row" href="' +
    e(href('v2-trade', { id: x.id })) +
    '"><span class="row-icon">' +
    icon('trade', 18) +
    '</span><span class="row-main"><span class="row-title">@' +
    e(x.partner || '?') +
    ' · #' +
    x.id +
    '</span><span class="row-sub">' +
    e(
      t('dáváš ', 'you give ') +
        x.give +
        ' (' +
        czk(x.giveValue) +
        ') · ' +
        t('dostáváš ', 'you get ') +
        x.get +
        ' (' +
        czk(x.getValue) +
        ')' +
        (x.cash ? ' · ' + t('doplatek ', 'top-up ') + czk(Math.abs(x.cash)) : '') +
        ' · ' +
        date(String(x.updated).slice(0, 10)),
    ) +
    '</span></span><span class="row-end">' +
    (x.waiting ? '<span class="chip accent">' + t('Na tobě', 'Your turn') + '</span>' : '') +
    stateChip(x.state) +
    '</span></a>';
  const open = list.filter((x) => ['proposed', 'accepted'].includes(x.state) || (x.state === 'completed' && x.waiting));
  const closed = list.filter((x) => !open.includes(x));
  if (!list.length)
    return (
      '<section class="panel">' +
      empty(
        t('Zatím žádné výměny', 'No trades yet'),
        t('V Párování najdeš sběratele, kteří mají tvé hledané karty a chtějí tvoje.', 'Matches shows collectors who have your wanted cards and want yours.'),
        anchor('v2-trades', { tab: 'matches' }, t('Otevřít párování', 'Open matches'), 'btn btn-primary'),
        'trade',
      ) +
      '</section>'
    );
  return (
    (open.length ? '<section class="panel"><div class="panel-head"><h2>' + t('Otevřené', 'Open') + '</h2></div><div class="list">' + open.map(row).join('') + '</div></section>' : '') +
    (closed.length ? '<section class="panel"><div class="panel-head"><h2>' + t('Uzavřené', 'Closed') + '</h2></div><div class="list">' + closed.map(row).join('') + '</div></section>' : '')
  );
}
function matchesPanel(list) {
  if (!list.length)
    return (
      '<section class="panel">' +
      empty(
        t('Zatím žádná shoda', 'No matches yet'),
        t(
          'Párování porovná tvůj Seznam přání a hledané karty s veřejnými nabídkami ostatních. Přidej hledané karty, nebo nabídni svoje v detailu karty tlačítkem Výměna.',
          'Matching compares your wishlist and wanted cards with others’ public offers. Add wanted cards, or offer yours on a card page with the Trade button.',
        ),
        anchor('wishlist', {}, t('Seznam přání', 'Wishlist'), 'btn btn-secondary'),
        'trade',
      ) +
      '</section>'
    );
  const mini = (items) =>
    items
      .slice(0, 6)
      .map((i) => '<span class="v2-mini" title="' + e(i.name + ' ' + (i.code || '') + ' ' + (i.number || '')) + '">' + photo(i) + '</span>')
      .join('') + (items.length > 6 ? '<span class="v2-more">+' + (items.length - 6) + '</span>' : '');
  return list
    .map(
      (m) =>
        '<section class="panel v2-match"><div class="panel-head"><h2>' +
        anchor('v2-trader', { handle: m.partner.handle }, '@' + e(m.partner.handle)) +
        (m.both ? ' <span class="chip ok">' + t('oboustranná shoda', 'two-way match') + '</span>' : '') +
        '</h2>' +
        anchor('v2-trade-new', { partner: m.partner.id }, icon('trade', 16) + '<span>' + t('Sestavit výměnu', 'Build a trade') + '</span>', 'btn btn-sm btn-primary') +
        '</div>' +
        trustChips(m.partner) +
        '<div class="v2-match-sides"><div><small class="muted">' +
        e(t('Má ' + m.get.length + ' z tvých hledaných', 'Has ' + m.get.length + ' of your wanted') + ' · ' + czk(m.balance.get)) +
        '</small><div class="v2-minis">' +
        (m.get.length ? mini(m.get) : '<span class="muted">—</span>') +
        '</div></div><div><small class="muted">' +
        e(t('Chce ' + m.give.length + ' z tvých karet', 'Wants ' + m.give.length + ' of your cards') + ' · ' + czk(m.balance.give)) +
        '</small><div class="v2-minis">' +
        (m.give.length ? mini(m.give) : '<span class="muted">—</span>') +
        '</div></div></div></section>',
    )
    .join('');
}
async function settingsPanel() {
  const s = await api('v2/trade-settings');
  const regions = REGION();
  return (
    (!s.visible && s.member
      ? '<div class="notice">' +
        icon('eyeoff', 18) +
        '<span>' +
        e(t('Tvůj profil je soukromý. Ostatní nevidí tvoje nabídky, region ani vitrínu.', 'Your profile is private: others don’t see your offers, region or showcase.')) +
        '</span>' +
        anchor('profile', {}, t('Zveřejnit', 'Make public'), 'btn btn-sm btn-primary') +
        '</div>'
      : '') +
    '<section class="panel"><div class="panel-head"><h2>' +
    icon('map', 18) +
    t('Kde měníš', 'Where you trade') +
    '</h2>' +
    (s.visible && state.user?.handle ? anchor('v2-trader', { handle: state.user.handle }, t('Můj veřejný profil', 'My public profile'), 'btn btn-sm btn-ghost') : '') +
    '</div><form data-form="v2-trade-settings" class="v2-trade-settings"><label class="field"><span class="field-label">' +
    t('Region', 'Region') +
    '</span><select class="input" name="region"><option value="">' +
    t('Neuvádět', 'Not shown') +
    '</option>' +
    s.regions.map((r) => '<option value="' + r + '"' + (s.region?.region === r ? ' selected' : '') + '>' + e(regions[r] || r) + '</option>').join('') +
    '</select></label><label class="choice"><input type="checkbox" name="meetup"' +
    (s.region ? (s.region.meetup ? ' checked' : '') : ' checked') +
    '><span>' +
    t('Předání osobně', 'Meet in person') +
    '</span></label><label class="choice"><input type="checkbox" name="post"' +
    (s.region ? (s.region.post ? ' checked' : '') : ' checked') +
    '><span>' +
    t('Poštou', 'By post') +
    '</span></label><p class="field-label v2-showcase-label">' +
    t('Vitrína: alba, která uvidí ostatní na tvém profilu (nejvýš 6)', 'Showcase: binders others see on your profile (up to 6)') +
    '</p><div class="v2-tags">' +
    s.albums
      .map((a) => '<label class="choice"><input type="checkbox" name="showcase" value="' + a.id + '"' + (a.shown ? ' checked' : '') + '><span>' + e(a.name) + ' · ' + f(a.items) + '</span></label>')
      .join('') +
    '</div><div class="v2-actions"><button class="btn btn-primary" type="submit"' +
    (s.member ? '' : ' disabled') +
    '>' +
    t('Uložit', 'Save') +
    '</button></div></form></section>'
  );
}

/* ---------- Composer ---------- */
let draft = null;
let found = [];
function syncDraft(form) {
  if (!draft || !form) return;
  for (const el of form.elements) {
    const [kind, printing] = (el.name || '').split('|');
    if (kind === 'want' && draft.want.has(printing)) draft.want.get(printing).qty = Number(el.value) || 0;
    if (kind === 'give' && draft.give.has(printing)) draft.give.get(printing).qty = Number(el.value) || 0;
    if (kind === 'cond' && draft.give.has(printing)) draft.give.get(printing).condition = el.value || null;
  }
  draft.cash = Math.round(Number(form.elements.cash?.value) || 0);
  draft.note = form.elements.note?.value || '';
}
const qtyInput = (name, value, max) =>
  '<input class="input v2-qty" type="number" inputmode="numeric" min="0" max="' + max + '" step="1" name="' + e(name) + '" value="' + value + '" aria-label="' + e(t('Počet', 'Quantity')) + '">';
function summary() {
  const give = [...draft.give.values()].filter((i) => i.qty > 0),
    get = [...draft.want.values()].filter((i) => i.qty > 0);
  const b = balance({ give, get, cash: draft.cash, mine: 'a' });
  return (
    '<div class="v2-trade-sum"><div><small>' +
    t('Dáváš', 'You give') +
    (b.cashOut ? t(' (vč. doplatku)', ' (incl. top-up)') : '') +
    '</small><b>' +
    czk(b.out) +
    '</b></div><div><small>' +
    t('Dostáváš', 'You get') +
    (b.cashIn ? t(' (vč. doplatku)', ' (incl. top-up)') : '') +
    '</small><b>' +
    czk(b.in) +
    '</b></div><div><small>' +
    t('Bilance', 'Balance') +
    '</small><b class="v2-pl ' +
    (b.diff > 0 ? 'up' : b.diff < 0 ? 'down' : '') +
    '">' +
    (b.diff === 0 ? t('vyrovnáno', 'even') : czk(b.diff)) +
    '</b></div></div>' +
    (b.unbalanced ? '<p class="v2-alert">' + e(t('Dostáváš méně než 40 % hodnoty toho, co dáváš.', 'You get less than 40 % of the value you give.')) + '</p>' : '') +
    (b.unpriced ? '<p class="fineprint">' + e(t(b.unpriced + ' ks bez tržní ceny, hodnotu ověř sám.', b.unpriced + ' pcs without a market price; check their value yourself.')) + '</p>' : '')
  );
}
function composer() {
  const d = draft;
  const p = d.partner;
  const wantRows = d.offers
    .map((o) => itemRow(o, (o.wanted ? '<span class="chip ok">' + t('hledáš', 'wanted') + '</span>' : '') + qtyInput('want|' + o.printing, d.want.get(o.printing)?.qty || 0, o.qty)))
    .join('');
  const giveRows = [...d.give.values()]
    .map((g) =>
      itemRow(
        g,
        '<select class="input v2-cond" name="cond|' +
          e(g.printing) +
          '" aria-label="' +
          e(t('Stav', 'Condition')) +
          '"><option value="">' +
          t('stav', 'cond.') +
          '</option>' +
          CONDITIONS.map((c) => '<option' + (g.condition === c ? ' selected' : '') + '>' + c + '</option>').join('') +
          '</select>' +
          qtyInput('give|' + g.printing, g.qty, g.free),
      ),
    )
    .join('');
  const suggestions = d.theirWants.filter((w) => !d.give.has(w.printing));
  return (
    '<form data-form="v2-trade-send" class="v2-compose"><div class="v2-compose-grid"><section class="panel"><div class="panel-head"><h2>' +
    t('Dostaneš od @', 'You get from @') +
    e(p.handle) +
    '</h2></div>' +
    (wantRows ? '<div class="list">' + wantRows + '</div>' : '<p class="muted">' + e(t('Partner teď nic veřejně nenabízí. Můžeš nabídnout karty za doplatek.', 'The partner offers nothing publicly right now; you can offer cards for a top-up.')) + '</p>') +
    '</section><section class="panel"><div class="panel-head"><h2>' +
    t('Dáš', 'You give') +
    '</h2></div>' +
    (giveRows ? '<div class="list">' + giveRows + '</div>' : '<p class="muted">' + e(t('Přidej karty z vyhledávání níže.', 'Add cards from the search below.')) + '</p>') +
    (suggestions.length
      ? '<p class="field-label">' +
        t('@' + p.handle + ' hledá od tebe', '@' + p.handle + ' wants from you') +
        '</p><div class="list">' +
        suggestions.map((w) => itemRow(w, action('v2-trade-add', icon('plus', 16) + '<span>' + t('Přidat', 'Add') + '</span>', 'btn btn-sm btn-soft', 'data-printing="' + e(w.printing) + '" data-from="wants"'))).join('') +
        '</div>'
      : '') +
    '</section></div><section class="panel v2-compose-sum"><div class="panel-head"><h2>' +
    t('Vyrovnání', 'Settlement') +
    '</h2></div><div class="v2-sum-live">' +
    summary() +
    '</div><div class="v2-pair"><label class="field"><span class="field-label">' +
    t('Doplatek v CZK', 'Top-up in CZK') +
    '</span><input class="input" type="number" step="1" name="cash" value="' +
    (d.cash || 0) +
    '"><small class="field-hint">' +
    e(t('kladné = doplácíš ty, záporné = doplácí partner; aplikace peníze nepřevádí, jen zapíše dohodu', 'positive = you pay, negative = the partner pays; the app moves no money, it only records the deal')) +
    '</small></label><label class="field"><span class="field-label">' +
    t('Zpráva pro partnera', 'Message to the partner') +
    '</span><textarea class="input" name="note" rows="3" maxlength="1000" placeholder="' +
    e(t('Např. předání v Brně, stav karet, fotky…', 'E.g. meeting place, card condition, photos…')) +
    '">' +
    e(d.note || '') +
    '</textarea></label></div><div class="v2-actions">' +
    action('v2-trade-even', t('Vyrovnat doplatkem', 'Even out with a top-up'), 'btn btn-secondary') +
    '<button class="btn btn-primary" type="submit">' +
    icon('trade', 18) +
    '<span>' +
    (d.parent ? t('Poslat protinávrh', 'Send counter-offer') : t('Poslat návrh', 'Send proposal')) +
    '</span></button></div></section></form>'
  );
}
export async function composeView(q) {
  const key = (q.partner || '') + ':' + (q.parent || '');
  if (!draft || draft.key !== key) {
    const c = await api('v2/trade-compose?' + new URLSearchParams({ partner: q.partner || '', ...(q.parent ? { parent: q.parent } : {}) }));
    const offers = new Map(c.offers.map((o) => [o.printing, o]));
    draft = {
      key,
      partner: c.partner,
      parent: c.parent,
      offers: c.offers,
      theirWants: c.theirWants,
      give: new Map(c.mine.map((g) => [g.printing, { ...g, qty: Math.min(g.qty, g.free), condition: g.condition || null }])),
      want: new Map(c.offers.map((o) => [o.printing, { ...o, qty: c.prefill.want.find((w) => w.printing === o.printing)?.qty || 0 }])),
      cash: c.prefill.cash || 0,
      note: '',
    };
    for (const w of c.prefill.want) if (!offers.has(w.printing)) draft.want.delete(w.printing);
    found = [];
  }
  return (
    pageHead({
      back: ['v2-trades', {}, t('Výměny', 'Trades')],
      eyebrow: draft.parent ? t('Protinávrh k #', 'Counter-offer to #') + draft.parent : 'V2',
      title: t('Výměna s @', 'Trade with @') + e(draft.partner.handle),
      sub: trustChips(draft.partner),
    }) +
    composer() +
    '<section class="panel"><div class="panel-head"><h2>' +
    icon('search', 18) +
    t('Přidat moje karty', 'Add my cards') +
    '</h2></div><form data-form="v2-trade-search" class="v2-copyline"><input class="input" name="q" type="search" minlength="2" placeholder="' +
    e(t('Jméno, číslo nebo kód edice', 'Name, number or set code')) +
    '"><button class="btn btn-secondary" type="submit">' +
    t('Hledat', 'Search') +
    '</button></form>' +
    (found.length
      ? '<div class="list">' +
        found
          .map((r) =>
            itemRow(
              r,
              draft.give.has(r.printing)
                ? '<span class="chip ok">' + t('přidáno', 'added') + '</span>'
                : '<small class="muted">' + t('volné ', 'free ') + r.free + '</small>' + action('v2-trade-add', icon('plus', 16) + '<span>' + t('Přidat', 'Add') + '</span>', 'btn btn-sm btn-soft', 'data-printing="' + e(r.printing) + '" data-from="found"'),
            ),
          )
          .join('') +
        '</div>'
      : '') +
    '</section>'
  );
}
export function mountTrades(name, main) {
  if (name !== 'v2-trade-new') return;
  const form = main.querySelector('form[data-form="v2-trade-send"]');
  if (!form) return;
  form.addEventListener('input', () => {
    syncDraft(form);
    const live = form.querySelector('.v2-sum-live');
    if (live) live.innerHTML = summary();
  });
}

/* ---------- Trade detail ---------- */
function warningText(w) {
  return {
    unbalanced: t('Dostáváš jen ' + Math.round((w.ratio || 0) * 100) + ' % hodnoty toho, co dáváš (pod 40 %). Ověř, že je to záměr.', 'You get only ' + Math.round((w.ratio || 0) * 100) + ' % of the value you give (below 40 %). Make sure that is intended.'),
    unpriced: t(w.count + ' ks nemá tržní cenu, hodnotu ověř sám.', w.count + ' pcs have no market price; check their value yourself.'),
    new_trader: t('Partner zatím nemá žádnou dokončenou výměnu.', 'The partner has no completed trade yet.'),
    new_account: t('Účet partnera existuje teprve ' + w.days + ' dní.', 'The partner’s account is only ' + w.days + ' days old.'),
    low_rating: t('Partner má nízké hodnocení (' + w.rating + '/5).', 'The partner has a low rating (' + w.rating + '/5).'),
    no_region: t('Partner neuvádí region. Domluvte si předání předem.', 'The partner shows no region; agree on the handover first.'),
    high_value: t('Výměna za ' + czk(w.value) + ': předávejte osobně na veřejném místě, nebo pojištěnou zásilkou s videem balení.', 'Trade worth ' + czk(w.value) + ': meet in a public place or use insured shipping and film the packing.'),
  }[w.code];
}
export async function tradeView(q) {
  const d = await api('v2/trade?id=' + encodeURIComponent(q.id || ''));
  const cash =
    d.cash === 0
      ? ''
      : (d.me === 'a') === d.cash > 0
        ? t('Doplácíš ', 'You pay ') + czk(Math.abs(d.cash))
        : t('Partner doplácí ', 'The partner pays ') + czk(Math.abs(d.cash));
  const side = (title, items, total) =>
    '<section class="panel"><div class="panel-head"><h2>' +
    title +
    '</h2><b>' +
    czk(total) +
    '</b></div>' +
    (items.length ? '<div class="list">' + items.map((i) => itemRow(i, '<b>' + i.qty + '×</b>')).join('') + '</div>' : '<p class="muted">' + t('Bez karet', 'No cards') + '</p>') +
    '</section>';
  const btn = {
    accept: action('v2-trade-act', icon('check', 18) + '<span>' + t('Přijmout', 'Accept') + '</span>', 'btn btn-primary', 'data-id="' + d.id + '" data-act="accept"'),
    decline: action('v2-trade-act', t('Odmítnout', 'Decline'), 'btn btn-secondary', 'data-id="' + d.id + '" data-act="decline"'),
    counter: anchor('v2-trade-new', { partner: d.partner.id, parent: d.id }, t('Protinávrh', 'Counter-offer'), 'btn btn-secondary'),
    cancel: action('v2-trade-act', t('Zrušit výměnu', 'Cancel trade'), 'btn btn-ghost', 'data-id="' + d.id + '" data-act="cancel"'),
    done: action('v2-trade-act', icon('check', 18) + '<span>' + t('Předáno a převzato', 'Handed over & received') + '</span>', 'btn btn-primary', 'data-id="' + d.id + '" data-act="done"'),
    undo: action('v2-trade-act', t('Vzít potvrzení zpět', 'Withdraw confirmation'), 'btn btn-ghost', 'data-id="' + d.id + '" data-act="undo"'),
  };
  const status = {
    proposed: d.me === 'b' ? t('@' + d.partner.handle + ' ti navrhuje výměnu. Přijetím se karty obou stran rezervují.', '@' + d.partner.handle + ' proposes a trade. Accepting reserves both sides’ cards.') : t('Čeká se na odpověď @' + d.partner.handle + '.', 'Waiting for @' + d.partner.handle + '.'),
    accepted: t('Karty jsou rezervované. Až si je předáte a zkontrolujete, potvrďte to oba – teprve pak se přesunou mezi sbírkami.', 'Cards are reserved. Once you have exchanged and checked them, both confirm; only then do they move between collections.'),
    completed: t('Výměna je dokončená a karty jsou převedené.', 'The trade is complete and the cards have moved.'),
    declined: t('Návrh byl odmítnut.', 'The proposal was declined.'),
    cancelled: t('Výměna byla zrušena, nic se nepřesunulo.', 'The trade was cancelled; nothing moved.'),
    countered: t('Nahrazeno protinávrhem.', 'Replaced by a counter-offer.'),
  }[d.state];
  return (
    pageHead({
      back: ['v2-trades', {}, t('Výměny', 'Trades')],
      eyebrow: '#' + d.id + ' · ' + date(String(d.created).slice(0, 10)),
      title: t('Výměna s @', 'Trade with @') + e(d.partner.handle),
      sub: stateChip(d.state) + ' ' + trustChips(d.partner),
      actions: anchor('v2-trader', { handle: d.partner.handle }, t('Profil', 'Profile'), 'btn btn-secondary'),
    }) +
    '<section class="panel v2-trade-status"><p>' +
    e(status) +
    '</p>' +
    (d.state === 'accepted'
      ? '<div class="v2-tags"><span class="chip ' + (d.doneMe ? 'ok' : '') + '">' + t('Ty: ', 'You: ') + (d.doneMe ? t('potvrzeno', 'confirmed') : t('čeká', 'pending')) + '</span><span class="chip ' + (d.doneThem ? 'ok' : '') + '">@' + e(d.partner.handle) + ': ' + (d.doneThem ? t('potvrzeno', 'confirmed') : t('čeká', 'pending')) + '</span></div>'
      : '') +
    (d.note ? '<blockquote class="v2-note-quote">' + e(d.note) + '</blockquote>' : '') +
    (d.parent ? '<p class="fineprint">' + anchor('v2-trade', { id: d.parent }, t('Původní návrh #', 'Original proposal #') + d.parent) + '</p>' : '') +
    (d.child ? '<p class="fineprint">' + anchor('v2-trade', { id: d.child }, t('Protinávrh #', 'Counter-offer #') + d.child) + '</p>' : '') +
    (d.actions.filter((a) => btn[a]).length ? '<div class="v2-actions">' + d.actions.map((a) => btn[a] || '').join('') + '</div>' : '') +
    '</section>' +
    (d.warnings.length
      ? '<section class="panel v2-trust"><div class="panel-head"><h2>' +
        icon('info', 18) +
        t('Na co si dát pozor', 'Things to check') +
        '</h2>' +
        anchor('v2-fakes', {}, t('Průvodce bezpečnou výměnou', 'Safe trading guide'), 'btn btn-sm btn-ghost') +
        '</div><ul class="v2-warn">' +
        d.warnings.map((w) => '<li>' + e(warningText(w)) + '</li>').join('') +
        '</ul></section>'
      : '') +
    '<div class="v2-compose-grid">' +
    side(t('Dáváš', 'You give'), d.give, d.balance.give) +
    side(t('Dostáváš', 'You get'), d.get, d.balance.get) +
    '</div><section class="panel"><div class="v2-trade-sum"><div><small>' +
    t('Dáváš celkem', 'You give in total') +
    '</small><b>' +
    czk(d.balance.out) +
    '</b></div><div><small>' +
    t('Dostáváš celkem', 'You get in total') +
    '</small><b>' +
    czk(d.balance.in) +
    '</b></div><div><small>' +
    t('Bilance', 'Balance') +
    '</small><b class="v2-pl ' +
    (d.balance.diff > 0 ? 'up' : d.balance.diff < 0 ? 'down' : '') +
    '">' +
    czk(d.balance.diff) +
    '</b></div></div>' +
    (cash ? '<p>' + icon('tag', 16) + ' ' + e(cash) + ' <small class="muted">' + e(t('(dohoda, aplikace peníze nepřevádí)', '(agreement; the app moves no money)')) + '</small></p>' : '') +
    '<p class="fineprint">' +
    e(t('Hodnoty jsou tržní reference v CZK ke dni návrhu.', 'Values are CZK market references as of the proposal.')) +
    '</p></section>' +
    (d.actions.includes('review')
      ? '<section class="panel"><div class="panel-head"><h2>' +
        icon('star', 18) +
        t('Ohodnoť @', 'Review @') +
        e(d.partner.handle) +
        '</h2></div><form data-form="v2-trade-review"><input type="hidden" name="id" value="' +
        d.id +
        '"><div class="v2-tags v2-stars">' +
        [5, 4, 3, 2, 1].map((n) => '<label class="choice"><input type="radio" name="rating" value="' + n + '"' + (n === 5 ? ' checked' : '') + ' required><span>' + '★'.repeat(n) + '</span></label>').join('') +
        '</div><label class="field"><span class="field-label">' +
        t('Komentář (nepovinné)', 'Comment (optional)') +
        '</span><textarea class="input" name="comment" rows="2" maxlength="300"></textarea></label><div class="v2-actions"><button class="btn btn-primary" type="submit">' +
        t('Odeslat hodnocení', 'Send review') +
        '</button></div></form></section>'
      : '') +
    (d.reviews.length
      ? '<section class="panel"><div class="panel-head"><h2>' +
        t('Hodnocení', 'Reviews') +
        '</h2></div><div class="list">' +
        d.reviews.map((r) => '<div class="row"><span class="row-main"><span class="row-title">' + '★'.repeat(r.rating) + ' · ' + (r.mine ? t('tvoje', 'yours') : '@' + e(d.partner.handle)) + '</span><span class="row-sub">' + e(r.comment || '') + '</span></span></div>').join('') +
        '</div></section>'
      : '')
  );
}

/* ---------- Public trader page ---------- */
export async function traderView(q) {
  const p = await api('v2/trader?handle=' + encodeURIComponent(q.handle || ''));
  const tr = p.trader;
  const list = (items) => '<div class="list">' + items.map((i) => itemRow(i, '<b>' + i.qty + '×</b>')).join('') + '</div>';
  return (
    pageHead({
      back: ['v2-trades', { tab: 'matches' }, t('Výměny', 'Trades')],
      eyebrow: t('Sběratel', 'Collector') + (tr.since ? ' · ' + t('od ', 'since ') + date(tr.since) : ''),
      title: '@' + e(tr.handle),
      sub: trustChips(tr),
      actions: !p.self && state.user?.member ? anchor('v2-trade-new', { partner: tr.id }, icon('trade', 18) + '<span>' + t('Navrhnout výměnu', 'Propose a trade') + '</span>', 'btn btn-primary') : '',
    }) +
    p.showcase
      .map(
        (a) =>
          '<section class="panel"><div class="panel-head"><h2>' +
          icon('binder', 18) +
          e(a.name) +
          '</h2><small class="muted">' +
          f(a.total) +
          ' ' +
          t('karet', 'cards') +
          '</small></div><div class="v2-showcase">' +
          a.cards.map((c) => anchor('card', { id: c.id }, photo(c), 'v2-showcase-card', 'title="' + e(c.name + ' ' + c.code + ' ' + c.number) + '"')).join('') +
          '</div></section>',
      )
      .join('') +
    (p.offers.length ? '<section class="panel"><div class="panel-head"><h2>' + t('Nabízí', 'Offers') + '</h2></div>' + list(p.offers) + '</section>' : '') +
    (p.wants.length ? '<section class="panel"><div class="panel-head"><h2>' + t('Hledá', 'Looking for') + '</h2></div>' + list(p.wants) + '</section>' : '') +
    '<section class="panel"><div class="panel-head"><h2>' +
    icon('star', 18) +
    t('Hodnocení', 'Reviews') +
    '</h2></div>' +
    (p.reviews.length
      ? '<div class="list">' +
        p.reviews.map((r) => '<div class="row"><span class="row-main"><span class="row-title">' + '★'.repeat(r.rating) + ' · @' + e(r.author || '?') + '</span><span class="row-sub">' + e([r.comment, date(String(r.created).slice(0, 10))].filter(Boolean).join(' · ')) + '</span></span></div>').join('') +
        '</div>'
      : '<p class="muted">' + t('Zatím bez hodnocení.', 'No reviews yet.') + '</p>') +
    '</section>'
  );
}

/* ---------- Counterfeits & safe trading ---------- */
export function fakesView() {
  const block = (ic, title, items) =>
    '<section class="panel"><div class="panel-head"><h2>' + icon(ic, 18) + e(title) + '</h2></div><ol class="v2-steps">' + items.map((x) => '<li>' + e(x) + '</li>').join('') + '</ol></section>';
  return (
    pageHead({
      back: ['v2-trades', {}, t('Výměny', 'Trades')],
      eyebrow: 'V2',
      title: t('Padělky a bezpečná výměna', 'Fakes and safe trading'),
      sub: e(t('Krátký kontrolní seznam před každou výměnou nebo nákupem.', 'A short checklist before every trade or purchase.')),
    }) +
    block('eye', t('Jak poznat padělek', 'Spotting a fake'), [
      t('Porovnej kartu s fotkou v katalogu: barvu a odstín rubu, ostrost tisku, rozložení textu.', 'Compare the card with the catalogue photo: back colour and shade, print sharpness, text layout.'),
      t('Hledej překlepy, jiné písmo, posunuté symboly energií, chybějící © a číslo karty.', 'Look for typos, a different font, shifted energy symbols, a missing © line or card number.'),
      t('Hologram má u originálu hloubku a vzor typický pro edici. Padělky bývají ploché, přehnaně lesklé nebo duhové po celé ploše.', 'Genuine holo has depth and the set’s pattern. Fakes are often flat, overly glossy or rainbow all over.'),
      t('Posviť na kartu zezadu baterkou: originál propustí jen málo světla díky tmavé vnitřní vrstvě, padělky často prosvítají.', 'Shine a torch through the card: genuine cards let little light through thanks to a dark core layer; fakes often glow.'),
      t('Okraj a tuhost: originál má čistý řez a typickou pružnost. Padělky bývají tenčí, kluzké nebo naopak plastové.', 'Edges and stiffness: genuine cards have a clean cut and typical flex. Fakes are often thinner, slick or plasticky.'),
      t('Slaby: ověř číslo certifikátu přímo u společnosti (u PSA v Gradingu) a zkontroluj štítek a pouzdro. Padělané slaby existují.', 'Slabs: verify the certificate number with the company (PSA in Grading) and check the label and case. Fake slabs exist.'),
      t('Cena výrazně pod trhem je varování. Pokud dostáváš méně než 40 % hodnoty, aplikace tě upozorní.', 'A price far below market is a warning sign. The app warns you when you get less than 40 % of the value.'),
    ]) +
    block('trade', t('Bezpečná výměna', 'Safe trading'), [
      t('Osobně se potkejte na veřejném místě, ideálně v obchodě s kartami nebo v nákupním centru přes den.', 'Meet in a public place, ideally a card shop or shopping centre in daylight.'),
      t('Před odesláním si vyměňte fotky karet s lístkem s datem a přezdívkou.', 'Before posting, swap photos of the cards with a note showing the date and username.'),
      t('Posílej doporučeně a pojištěně, natoč balení i rozbalení zásilky.', 'Send registered and insured, and film both packing and unpacking.'),
      t('U doplatků používej platbu s ochranou kupujícího. Aplikace peníze nepřevádí, jen zapíše dohodu.', 'Use a payment method with buyer protection for top-ups. The app moves no money; it only records the deal.'),
      t('V aplikaci potvrď předání až po kontrole karet. Dokud nepotvrdíte oba, nic se nepřesune a výměnu jde zrušit.', 'Confirm the handover only after checking the cards. Until both confirm, nothing moves and the trade can be cancelled.'),
      t('Po výměně ohodnoť partnera, pomůžeš tím ostatním.', 'Review your partner afterwards to help others.'),
    ]) +
    '<p class="fineprint v2-note">' +
    e(t('Rady jsou obecné a nenahrazují ověření u odborníka nebo gradingové společnosti.', 'General advice only; it does not replace checking with an expert or a grading company.')) +
    '</p>'
  );
}

/* ---------- Actions and forms ---------- */
export const tradeActions = {
  'v2-trade-act': async (btn, app) => {
    const act = btn.dataset.act;
    const confirmText = {
      accept: t('Přijmout výměnu? Karty obou stran se rezervují.', 'Accept the trade? Both sides’ cards get reserved.'),
      done: t('Potvrdit, že jste si karty předali a zkontrolovali? Až potvrdí i partner, karty se přesunou.', 'Confirm you exchanged and checked the cards? Once the partner confirms too, the cards move.'),
      cancel: t('Zrušit výměnu? Rezervace se uvolní.', 'Cancel the trade? Reservations are released.'),
      decline: t('Odmítnout návrh?', 'Decline the proposal?'),
    }[act];
    if (confirmText && !(await app.ask(confirmText, t('Potvrdit', 'Confirm'), act === 'cancel' || act === 'decline'))) return;
    try {
      const d = await api('v2/trade-action', { id: Number(btn.dataset.id), action: act });
      toast(d.state === 'completed' ? t('Výměna dokončena, karty jsou ve sbírkách', 'Trade complete; the cards are in the collections') : t('Uloženo', 'Saved'));
    } catch (err) {
      toast(say(err));
    }
    await app.render(true);
  },
  'v2-trade-add': (btn, app) => {
    const form = document.querySelector('form[data-form="v2-trade-send"]');
    syncDraft(form);
    const src = (btn.dataset.from === 'wants' ? draft.theirWants : found).find((x) => x.printing === btn.dataset.printing);
    if (src && !draft.give.has(src.printing)) draft.give.set(src.printing, { ...src, qty: 1, condition: null });
    app.render(true);
  },
  'v2-trade-even': () => {
    const form = document.querySelector('form[data-form="v2-trade-send"]');
    syncDraft(form);
    const give = [...draft.give.values()].filter((i) => i.qty > 0),
      get = [...draft.want.values()].filter((i) => i.qty > 0);
    draft.cash = balance({ give, get, mine: 'a' }).even;
    form.elements.cash.value = draft.cash;
    form.querySelector('.v2-sum-live').innerHTML = summary();
  },
};
export const tradeForms = {
  'v2-trade-search': async (b, _form, app) => {
    const form = document.querySelector('form[data-form="v2-trade-send"]');
    syncDraft(form);
    found = await api('v2/trade-mine?q=' + encodeURIComponent(b.q || ''));
    if (!found.length) toast(t('Nic volného k výměně nenalezeno', 'No free cards found'));
    await app.render(true);
  },
  'v2-trade-send': async (_b, form) => {
    syncDraft(form);
    const give = [...draft.give.values()].filter((i) => i.qty > 0).map((i) => ({ printing: i.printing, qty: i.qty, condition: i.condition || undefined }));
    const want = [...draft.want.values()].filter((i) => i.qty > 0).map((i) => ({ printing: i.printing, qty: i.qty }));
    try {
      const r = await api('v2/trade', { partner: draft.partner.id, parent: draft.parent || undefined, give, want, cash: draft.cash, note: draft.note });
      draft = null;
      found = [];
      toast(t('Návrh odeslán', 'Proposal sent'));
      go('v2-trade', { id: r.id });
    } catch (err) {
      toast(say(err));
    }
  },
  'v2-trade-review': async (b, _form, app) => {
    try {
      await api('v2/trade-review', { id: Number(b.id), rating: Number(b.rating), comment: b.comment || '' });
      toast(t('Díky za hodnocení', 'Thanks for the review'));
    } catch (err) {
      toast(say(err));
    }
    await app.render(true);
  },
  'v2-trade-settings': async (_b, form, app) => {
    const fd = new FormData(form);
    try {
      await api('v2/trade-settings', { region: fd.get('region') || '', meetup: fd.has('meetup'), post: fd.has('post'), showcase: fd.getAll('showcase').map(Number) });
      toast(t('Uloženo', 'Saved'));
    } catch (err) {
      toast(say(err));
    }
    await app.render(true);
  },
};
