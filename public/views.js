// The history timeline (history.js) is a screen of its own: loaded only for the links it offers.
const historyLinks = () => import('./history.js').then((m) => m.historyLinks());
import { cardOriginsView } from './card-origins.js';
import { chartBlock } from './chart.js';
import { catalogueControls, catalogueParams, pickGroups } from './catalogue-controls.js';
import { pickSheet } from './picker.js';
import './tile-menu.js';
import { seriesName, seriesOrder } from './game-filters.js';
import { can } from './collections.js';
import { printPrices, priceTable, summaryPrice } from './price-view.js';
import { cardmarketBlock } from './cardmarket-pick.js';
import { isMtg, mtgCredit, mtgPrices, mtgLangChips, mtgChips, mtgFormats } from './mtg-detail.js';
import { isYgo, ygoCredit, ygoPrices } from './ygo-detail.js';
import { isOp, opCredit, opPrices } from './op-detail.js';
import {
  spaceLink,
  jpOn,
  localStore,
  approx,
  inShown,
  byShownValue,
  state,
  t,
  e,
  f,
  pct,
  icon,
  api,
  anchor,
  href,
  action,
  label,
  select,
  empty,
  art,
  photo,
  cardTile,
  grid,
  pageHead,
  section,
  more,
  segmented,
  ring,
  bar,
  price,
  source,
  money,
  date,
  rarityChip,
  liquidityChip,
  tier,
  pager,
  setLogo,
  setSymbol,
  cardsWord,
  plural, shownCurrency, sourceCurrency,
} from './ui.js';

/* ================= Dashboard ================= */
/** Change badge: ▲/▼ with percentage; text carries the meaning, colour only reinforces it. */
export function delta(ch, caption) {
  if (!ch) return '';
  const pctText = new Intl.NumberFormat(state.lang, { style: 'percent', maximumFractionDigits: 1, signDisplay: 'always' }).format(ch.pct);
  const dir = Math.abs(ch.pct) < 0.0005 ? 'flat' : ch.pct > 0 ? 'up' : 'down';
  return (
    '<span class="delta ' + dir + '">' + (dir === 'up' ? '▲' : dir === 'down' ? '▼' : '•') + ' ' + pctText + (caption ? ' · ' + caption : '') + '</span>'
  );
}
async function withQuotes(cards) {
  if (!cards.length) return cards;
  const quotes = await api(
    'card-quotes?ids=' + encodeURIComponent([...new Set(cards.map((c) => c.id))].slice(0, 24).join(',')),
  );
  for (const c of cards) c.quotes = quotes[c.id] || [];
  return cards;
}
function progressItem(s, i = 0) {
  return anchor(
    'cards',
    { set: s.id },
    '<span class="set-logo">' +
      setLogo(s) +
      '</span><span class="row-main"><span class="row-title">' +
      setSymbol(s, 16) +
      e(s.name) +
      '</span>' +
      bar(s.owned, s.total, s.name) +
      '</span><span class="num">' +
      f(s.owned) +
      '/' +
      f(s.total) +
      '</span>',
    'progress-item',
    'style="--i:' + i + '"',
  );
}
/** The dashboard's most valuable cards: one row per printing (USD reference first), by shown value. */
function topValued(rows) {
  const seen = new Map();
  for (const x of rows) {
    const key = x.id + '|' + x.variant;
    if (!seen.has(key) || x.currency === 'USD') seen.set(key, x);
  }
  return [...seen.values()].sort((a, b) => (inShown(b.amount, b.currency) ?? b.amount) - (inShown(a.amount, a.currency) ?? a.amount));
}
/** The last 30 days of the collection's value as a small line; decoration next to the number. */
function sparkline(points) {
  if (!points || points.length < 2) return '';
  const min = Math.min(...points),
    span = Math.max(...points) - min || 1,
    w = 96,
    h = 36;
  const xy = points.map((v, i) => ((i * w) / (points.length - 1)).toFixed(1) + ',' + (h - 4 - ((v - min) / span) * (h - 8)).toFixed(1));
  return (
    '<svg class="spark ' +
    (points.at(-1) < points[0] ? 'down' : 'up') +
    '" viewBox="0 0 ' + w + ' ' + h + '" aria-hidden="true"><polyline points="' +
    xy.join(' ') +
    '"/></svg>'
  );
}
/** One currency in a row of the dashboard; the source amount and its date wait in the tooltip. */
const todayRow = (name, q, lead, title, sub, side = '') =>
  anchor(
    name,
    q,
    lead + '<span class="row-main"><span class="row-title">' + title + '</span><span class="row-sub">' + sub + '</span></span>' + side + icon('right', 18),
    'row today-row',
  );
const todayIcon = (name, cls = '') => '<span class="today-ic ' + cls + '">' + icon(name, 20) + '</span>';
/**
 * "Dnes": at most five things worth a look right now. What rose in my collection, an offer or a
 * collector that matches my wishes, the goal (or set) closest to completion, a set about to come out.
 */
function todayBlock(d, started) {
  const td = d.today || {},
    rows = [];
  if (td.trades)
    rows.push(
      todayRow(
        'v2-trades',
        {},
        todayIcon('trade'),
        t('Výměny čekají na tebe: {0}', 'Trades waiting for you: {0}', [f(td.trades)]),
        t('Odpověz na návrh nebo potvrď předání', 'Answer a proposal or confirm a handover'),
      ),
    );
  if (td.traders)
    rows.push(
      todayRow(
        'v2-trades',
        { tab: 'matches' },
        todayIcon('trade'),
        f(td.traders) + ' ' + plural(td.traders, ['sběratel nabízí', 'sběratelé nabízejí', 'sběratelů nabízí'], ['collector offers', 'collectors offer']) + ' ' + t('karty, které hledáš', 'cards you are looking for'),
        t('Shody ve výměnách', 'Trade matches'),
      ),
    );
  if (td.alerts)
    rows.push(
      todayRow(
        'wishlist',
        {},
        todayIcon('bell'),
        f(td.alerts) + ' ' + plural(td.alerts, ['nová nabídka', 'nové nabídky', 'nových nabídek'], ['new offer', 'new offers']) + ' ' + t('na karty z tvých přání', 'for cards on your wishlist'),
        t('Seznam přání', 'Wishlist'),
      ),
    );
  for (const x of (td.risers || []).slice(0, 2))
    rows.push(
      todayRow(
        'card',
        { id: x.id },
        '<span class="row-thumb">' + photo(x) + '</span>',
        e(x.name),
        '<span class="today-up">▲ ' + e(pct(x.now_usd - x.base_usd, x.base_usd)) + '</span> ' + t('za ', 'in ') + f(td.days) + t(' dní', ' days') + ' · ' + e(x.code),
        '<span class="today-side" title="' + e(money(x.now_usd, 'USD') + ' · ' + x.variant) + '"><b>' + e(approx(x.now_usd, 'USD', { short: true })) + '</b></span>',
      ),
    );
  const near = started[0];
  if (td.goal) {
    const g = td.goal,
      left = g.total - g.owned;
    rows.push(
      todayRow(
        'v2-goal',
        { id: g.id },
        ring(g.owned, g.total, 40, g.name),
        e(g.name),
        t('Do cíle chybí ', 'To the goal: ') + f(left) + ' ' + (g.unit === 'printings' ? plural(left, ['tisk', 'tisky', 'tisků'], ['printing', 'printings']) : cardsWord(left)),
      ),
    );
  } else if (near) {
    const left = near.total - near.owned;
    rows.push(
      todayRow(
        'missing',
        { set: near.id },
        ring(near.owned, near.total, 40, near.name),
        e(near.name),
        t('Do kompletní edice chybí ', 'To a complete set: ') + f(left) + ' ' + cardsWord(left),
      ),
    );
  }
  if (td.release) {
    const days = Math.round((Date.parse(td.release.date) - Date.parse(new Date().toISOString().slice(0, 10))) / 86400000);
    rows.push(
      todayRow(
        td.release.set ? 'cards' : 'v2-calendar',
        td.release.set ? { set: td.release.set } : {},
        todayIcon('clock'),
        e(td.release.name),
        days <= 0 ? t('Vychází dnes', 'Out today') : days === 1 ? t('Vychází zítra', 'Out tomorrow') : t('Vychází za ', 'Out in ') + f(days) + ' ' + plural(days, ['den', 'dny', 'dní'], ['day', 'days']),
      ),
    );
  }
  if (d.totals.pending_copies)
    rows.push(
      todayRow(
        'unidentified',
        {},
        todayIcon('layers'),
        f(d.totals.pending_copies) + ' ' + plural(d.totals.pending_copies, ['kus čeká', 'kusy čekají', 'kusů čeká'], ['copy waits', 'copies wait']) + ' ' + t('na přiřazení', 'to be assigned'),
        t('Přiřadit ke kartám katalogu', 'Assign to catalogue cards'),
      ),
    );
  if (!rows.length) return '';
  return '<section class="panel today">' + section(t('Dnes', 'Today')) + '<div class="list">' + rows.slice(0, 5).join('') + '</div></section>';
}
/** The other ways to add cards, behind the one main action (Skenovat). */
function addMenu(btn) {
  const lead = (name) => '<span class="q-icon">' + icon(name, 20) + '</span>';
  const importSub =
    spaceLink.headers?.['X-Collector-Game'] === 'mtg'
      ? t('ManaBox, Moxfield, CSV nebo Tabulky Google', 'ManaBox, Moxfield, CSV or Google Sheets')
      : spaceLink.headers?.['X-Collector-Game'] === 'ygo'
        ? t('TCGplayer, YGOPRODeck, Dragon Shield, Cardmarket', 'TCGplayer, YGOPRODeck, Dragon Shield, Cardmarket')
        : t('Collectr, TCGplayer, Cardmarket, Tabulky Google', 'Collectr, TCGplayer, Cardmarket, Google Sheets');
  pickSheet({
    title: t('Přidat jinak', 'Other ways to add'),
    anchor: btn,
    search: false,
    options: [
      ...(can('scanPages')
        ? [{ value: href('scanner', { mode: 'binder' }), label: t('Vyfotit celý binder', 'Capture a whole binder'), sub: t('Stránku za stránkou, nebo z webu', 'Page after page, or from a website'), lead: lead('layers') }]
        : []),
      ...(can('scanImage')
        ? [{ value: href('scanner', { mode: 'lot', lotMode: 'portfolio' }), label: t('Vyfotit hromadu', 'Scan a pile'), sub: t('Více karet z jedné fotky', 'Several cards from one photo'), lead: lead('cards') }]
        : []),
      ...(can('import')
        ? [{ value: href('v2-import', { welcome: 1 }), label: t('Import z odkazu nebo CSV', 'Import from a link or CSV'), sub: importSub, lead: lead('upload') }]
        : []),
      { value: href('cards'), label: t('Najít v katalogu', 'Find in the catalogue'), sub: t('Podle názvu, čísla nebo edice', 'By name, number or set'), lead: lead('search') },
      ...(can('grading')
        ? [{ value: href('scanner', { mode: 'grade' }), label: t('AI Grading', 'AI Grading'), sub: t('Centrování, rohy a odhad známky', 'Centering, corners and a grade estimate'), lead: lead('award') }]
        : []),
    ],
    pick: (o) => (location.hash = o.value),
  });
}
document.addEventListener('click', (ev) => {
  const btn = ev.target instanceof Element && ev.target.closest('[data-home-add]');
  if (btn) addMenu(btn);
});
export async function home() {
  const cur = shownCurrency();
  const [d, sets] = await Promise.all([api('dashboard?currency=' + cur), api('sets')]);
  const n = d.totals,
    u = state.user,
    feat = state.featured || { cards: [] };
  // featured.json holds Pokémon cards: another game gets no catalogue highlights instead of
  // Pikachu under Magic (audit U01).
  const gallery = spaceLink.sp ? [] : (feat.gallery || feat.cards || []).slice(0, 8);
  const recent = d.recent.slice(0, 8);
  await withQuotes([...recent, ...gallery]);
  // The fan shows featured Pokémon cards; another card game shows the collector's own newest cards.
  const fan = (spaceLink.sp ? recent.filter((c) => art(c)) : feat.cards || [])
    .slice(0, 3)
    .map((c) => '<img src="' + e(art(c)) + '" alt="" loading="lazy">')
    .join('');
  const pf = d.portfolio;
  // One currency here; the source currency and the date of the rate are on the Value page behind it.
  const valueRow =
    pf && pf.copies
      ? anchor(
          'portfolio',
          {},
          '<span class="row-main"><small>' +
            t('Hodnota sbírky', 'Collection value') +
            '</small><b>' +
            (pf.priced ? e(money(pf.value.amount, pf.value.currency, 1000)) : '—') +
            '</b>' +
            delta(pf.change30, t('30 dní', '30 days')) +
            '</span>' +
            sparkline(pf.spark) +
            icon('right', 20),
          'hero-value',
        )
      : '';
  // Progress is measured by the sets the collector actually collects, never against the whole catalogue.
  const inSets = sets.filter((s) => s.owned > 0).length;
  const counts = n.copies
    ? anchor(
        'collection',
        {},
        '<b>' + f(n.copies) + '</b> ' + plural(n.copies, ['kus', 'kusy', 'kusů'], ['copy', 'copies']) +
          ' · <b>' + f(n.owned) + '</b> ' + plural(n.owned, ['různá karta', 'různé karty', 'různých karet'], ['unique card', 'unique cards']) +
          (inSets ? ' · <b>' + f(inSets) + '</b> ' + plural(inSets, ['edice', 'edice', 'edic'], ['set', 'sets']) : ''),
        'hero-counts',
        'title="' +
          e(f(n.owned_prints) + ' ' + plural(n.owned_prints, ['tisk', 'tisky', 'tisků'], ['printing', 'printings']) +
            (n.pending_copies ? ' · ' + t('včetně ', 'includes ') + f(n.pending_copies) + ' ' + t('čekajících na přiřazení', 'awaiting assignment') : '')) +
          '"',
      )
    : '';
  const actions = n.copies
    ? '<div class="hero-actions">' +
      anchor('scanner', {}, icon('scan', 20) + '<span>' + t('Skenovat', 'Scan') + '</span>', 'btn btn-primary') +
      '<button type="button" class="btn btn-glass" data-home-add aria-haspopup="dialog">' + icon('plus', 20) + '<span>' + t('Přidat jinak', 'Other ways') + '</span></button></div>'
    : '';
  const hero =
    '<section class="hero night on-dark home-hero"><div class="stack"><div class="hero-top"><div><span class="hero-greet">' +
    (u.member ? t('Ahoj, ', 'Hi, ') + e(u.handle) : t('Vítej, sběrateli', 'Welcome, collector')) +
    '</span><h1>' +
    t('Moje sbírka', 'My collection') +
    '</h1></div></div>' +
    valueRow +
    counts +
    actions +
    '</div><div class="hero-fan" aria-hidden="true">' +
    fan +
    '</div></section>';
  // Sets in progress: started but not complete, the closest to completion first.
  const started = sets
    .filter((s) => s.owned > 0 && s.owned < s.total)
    .sort((a, b) => b.owned / b.total - a.owned / a.total || b.owned - a.owned)
    .slice(0, 5);
  const progress =
    '<section class="panel">' +
    section(
      started.length ? t('Rozpracované edice', 'Sets in progress') : t('Nejnovější edice', 'Latest expansions'),
      more('sets', started.length ? { owned: 1 } : {}, t('Vše', 'All')),
    ) +
    '<div class="progress-list">' +
    (started.length ? started : sets.slice(0, 5)).map(progressItem).join('') +
    '</div></section>';
  const valuable =
    '<section class="panel">' +
    section(t('Nejcennější karty', 'Most valuable'), more('portfolio', {}, t('Hodnota', 'Value'))) +
    (d.top.length
      ? '<div class="list">' +
        topValued(d.top)
          .slice(0, 5)
          .map((x, i) =>
            anchor(
              'card',
              { id: x.id },
              '<span class="rank' + (i ? '' : ' gold') + '">' + (i + 1) + '</span><span class="row-thumb">' + photo(x) + '</span><span class="row-main"><span class="row-title">' + e(x.name) + '</span><span class="row-sub">' + e(x.code + ' · ' + x.variant) + (x.qty > 1 ? ' · ' + f(x.qty) + '×' : '') + '</span></span>' + price(x, { shown: true }),
              'row',
            ),
          )
          .join('') +
        '</div>'
      : '<p class="fineprint">' +
        t('Jakmile přidáš karty s dostupnou cenou, objeví se tu jejich žebříček.', 'Once you add cards with a known price, they will be ranked here.') +
        '</p>') +
    '</section>';
  const recentBlock = recent.length
    ? '<section class="section home-recent">' +
      section(t('Nejnovější přírůstky', 'Recent additions'), more('collection', {}, t('Celá sbírka', 'All'))) +
      '<div class="carousel">' +
      recent.map((c, i) => cardTile(c, { index: i })).join('') +
      '</div></section>'
    : '<section class="section"><div class="panel v2-dash-welcome"><div class="panel-head"><h2>' +
      t('Přidej první kartu', 'Add your first card') + '</h2>' +
      anchor('c-interests', {}, t('Co sbírám', 'My interests'), 'btn btn-sm btn-ghost') +
      '</div><div class="v2-onboard-grid">' +
      anchor('scanner', {}, '<b>' + icon('scan', 20) + t('Naskenovat kartu', 'Scan a card') + '</b><small>' +
        t('Vyfoť kartu a před uložením zkontroluj edici a tisk.', 'Take a photo and check the set and printing before saving.') + '</small>', 'v2-onboard-tile is-first') +
      action('search', '<b>' + icon('search', 20) + t('Vyhledat ručně', 'Search manually') + '</b><small>' +
        t('Stačí jméno, číslo karty nebo název edice.', 'Enter a card name, number or set.') + '</small>', 'v2-onboard-tile', 'aria-haspopup="dialog"') +
      (can('import') ? anchor('v2-import', { welcome: 1 }, '<b>' + icon('external', 20) +
        t('Přenést sbírku', 'Import a collection') + '</b><small>' +
        t('Zkontroluj náhled z tabulky nebo exportu z jiné aplikace.', 'Preview a spreadsheet or an export from another app.') + '</small>', 'v2-onboard-tile') : '') +
      '</div>' +
      (can('scanImage') ? anchor('scanner', { mode: 'lot', lotMode: 'portfolio' }, icon('layers', 16) +
        t('Naskenovat víc karet najednou', 'Scan multiple cards at once'), 'btn btn-ghost btn-sm rf-lot-link') : '') +
      '</div></section>';
  const highlights = !gallery.length
    ? ''
    : '<section class="section">' +
    section(t('Výběr z katalogu', 'Catalogue highlights'), more('cards', {}, t('Katalog', 'Catalogue'))) +
    '<div class="carousel">' +
    gallery.map((c, i) => cardTile(c, { index: i })).join('') +
    '</div></section>';
  // An empty collection gets one way in: the welcome panel (import, pile, scan), the newest sets
  // and the catalogue. The value, the actions and the Dnes block have nothing to say yet.
  if (!recent.length && !n.copies) return hero + recentBlock + '<div class="section">' + progress + '</div>' + highlights;
  // A phone reads top to bottom: Dnes, the newest cards, sets, the ranking. From a tablet up the
  // panels sit in two columns and the carousel runs under them (app.css, .home-grid).
  return hero + '<div class="home-grid">' + todayBlock(d, started) + recentBlock + progress.replace('class="panel"', 'class="panel home-sets"') + valuable.replace('class="panel"', 'class="panel home-top"') + '</div>' + highlights;
}

/* ================= Expansions ================= */
function setTile(s, i) {
  return anchor(
    'cards',
    { set: s.id },
    '<span class="set-logo">' +
      setLogo(s) +
      '</span><span class="set-info"><b>' +
      setSymbol(s, 18) +
      e(s.name) +
      '</b><span>' +
      e(s.code) +
      ' · ' +
      e((s.released || '').slice(0, 4) || '—') +
      ' · ' +
      f(s.owned) +
      '/' +
      f(s.total) +
      (s.coverage_complete === 0 ? ' · ' + t('částečný seznam', 'partial list') : '') +
      '</span></span>' +
      ring(s.owned, s.total, 50, s.name),
    'set-tile',
    'style="--i:' + Math.min(i, 16) + '" data-set-name="' + e((s.name + ' ' + s.code).toLowerCase()) + '"',
  );
}
/**
 * Japanese sets while Japanese cards are switched off: still here, but collapsed at the end of
 * Expansions and outside every count of the page (server/jp-catalogue.mjs).
 */
function hiddenJapanese(list) {
  if (!list.length) return '';
  const series = [...new Set(list.map((s) => s.series))];
  let index = 0;
  return (
    '<details class="rest-sets disclosure ja-sets"><summary>' +
    icon('globe', 18) +
    '<span>' +
    t('Japonské edice', 'Japanese sets') +
    ' <span class="muted">' +
    f(list.length) +
    '</span></span>' +
    icon('down', 18) +
    '</summary><div><p class="fineprint">' +
    t(
      'Japonské karty máš vypnuté: jsou tu pro nahlédnutí, ale nepočítají se do Chybí mi, kompletace edic, hodnoty ani statistik. Obrázky má zhruba polovina z nich.',
      'Japanese cards are off: they are here to browse but never count in Missing, set completion, value or stats. About half of them have images.',
    ) +
    ' ' +
    action('set-jp', t('Zapnout japonské karty', 'Turn on Japanese cards'), 'btn btn-ghost btn-sm', 'data-value="on" data-toast="1"') +
    '</p>' +
    series
      .map(
        (x) =>
          '<section class="section" style="margin-top:16px">' +
          section(e(x) + ' <span class="muted">' + f(list.filter((s) => s.series === x).length) + '</span>') +
          '<div class="set-grid">' +
          list
            .filter((s) => s.series === x)
            .map((s) => setTile(s, index++))
            .join('') +
          '</div></section>',
      )
      .join('') +
    '</div></details>'
  );
}
export async function editions(q) {
  // ja=1: Japanese sets come too, flagged hidden while switched off (then shown apart, collapsed).
  const everything = await api('sets?ja=1' + (q.album ? '&album=' + encodeURIComponent(q.album) : ''));
  const hidden = everything.filter((s) => s.hidden);
  const sets = everything.filter((s) => !s.hidden && (q.lang !== 'ja' || s.lang === 'ja'));
  const series = seriesOrder([...new Set(sets.map((s) => s.series))]);
  const inScope = sets.filter((s) => !q.series || q.series === s.series);
  const list = inScope.filter((s) => (!q.owned || s.owned > 0) && (!q.missing || !s.owned));
  // Announced sets (release still ahead) wait in their own folded section: the list opens with what is out.
  const today = new Date().toISOString().slice(0, 10);
  const soon = list.filter((s) => s.released > today);
  const out = soon.length && soon.length < list.length ? list.filter((s) => !(s.released > today)) : list;
  const announced = out === list ? [] : soon;
  const groups = q.series ? [[q.series, out]] : series.map((x) => [x, out.filter((s) => s.series === x)]).filter(([, l]) => l.length);
  // One series (Yu-Gi-Oh!, One Piece) needs no chips to choose from.
  const pills =
    series.length < 2
      ? ''
      : '<div class="chip-scroll">' +
        anchor('sets', { owned: q.owned, missing: q.missing }, t('Všechny série', 'All series'), 'pill-link' + (q.series ? '' : ' is-active')) +
        series.map((x) => anchor('sets', { series: x, owned: q.owned, missing: q.missing }, e(seriesName(x)), 'pill-link' + (q.series === x ? ' is-active' : ''))).join('') +
        '</div>';
  const dist = (state.opts.distributions || []).filter(() => !q.series && !q.owned && !q.missing);
  const have = inScope.filter((s) => s.owned > 0).length;
  let index = 0;
  return (
    pageHead({
      title: q.lang === 'ja' ? t('Japonské edice', 'Japanese sets') : q.owned ? t('Moje edice', 'My expansions') : t('Edice', 'Expansions'),
      hint: ['sets', t('Vyber edici a uvidíš, které karty z ní máš a které ti chybí.', 'Pick a set to see which of its cards you own and which are missing.')],
      sub: '<span id="set-count">' + f(list.length) + '</span> ' + plural(list.length, ['edice', 'edice', 'edic'], ['expansion', 'expansions']) + ' · ' + f(sets.reduce((n, s) => n + s.owned, 0)) + ' ' + plural(sets.reduce((n, s) => n + s.owned, 0), ['nasbíraná karta', 'nasbírané karty', 'nasbíraných karet'], ['card collected', 'cards collected']),
    }) +
    '<div class="view-switch">' +
    segmented(
      [
        ['sets', { series: q.series }, t('Vše', 'All'), !q.owned && !q.missing, inScope.length],
        ['sets', { series: q.series, owned: 1 }, t('V kolekci', 'In collection'), !!q.owned, have],
        ['sets', { series: q.series, missing: 1 }, t('Chybí v kolekci', 'Missing'), !!q.missing, inScope.length - have],
      ],
      t('Edice podle sbírky', 'Sets by collection'),
    ) +
    '</div><div class="toolbar"><label class="searchbox">' +
    icon('search', 18) +
    '<input class="input" id="set-filter" type="search" autocomplete="off" placeholder="' +
    t('Najít edici nebo kód', 'Find a set or code') +
    '" aria-label="' +
    t('Najít edici', 'Find an expansion') +
    '"></label>' +
    '</div>' +
    (pills ? '<div style="margin:12px 0 4px">' + pills + '</div>' : '') +
    (list.length
      ? groups
          .map(
            ([name, items]) =>
              '<section class="section" style="margin-top:20px">' +
              section(e(seriesName(name)) + ' <span class="muted">' + f(items.length) + '</span>') +
              '<div class="set-grid">' +
              items.map((s) => setTile(s, index++)).join('') +
              '</div></section>',
          )
          .join('')
      : empty(
          t('Zatím tu nic není', 'Nothing here yet'),
          t('Přidej kartu a edice se objeví mezi tvými.', 'Add a card and its set will appear here.'),
          anchor('sets', {}, t('Všechny edice', 'All expansions'), 'btn btn-secondary'),
        )) +
    (announced.length
      ? '<details class="announced-sets"><summary class="btn btn-ghost">' +
        icon('clock', 18) +
        '<span>' +
        e(t('Ohlášené edice', 'Announced sets') + ' · ' + f(announced.length)) +
        '</span></summary><div class="set-grid">' +
        announced.map((s) => setTile(s, index++)).join('') +
        '</div></details>'
      : '') +
    (q.series || q.lang ? '' : hiddenJapanese(hidden.filter((s) => (!q.owned || s.owned > 0) && (!q.missing || !s.owned)))) +
    (dist.length
      ? '<section class="section">' +
        section(t('Speciální distribuce', 'Special distributions')) +
        '<div class="panel flush list">' +
        dist
          .map((d) =>
            anchor(
              'cards',
              { variant: d.variant },
              '<span class="row-icon">' + icon('sparkles', 18) + '</span><span class="row-main"><span class="row-title">' + e(d.variant) + '</span><span class="row-sub">' + f(d.cards) + ' ' + t('karet', 'cards') + ' · ' + f(d.printings) + ' ' + t('tisků', 'printings') + '</span></span>' + icon('right', 18),
              'row',
            ),
          )
          .join('') +
        '</div></section>'
      : '')
  );
}

/* ================= Catalogue · collection · missing ================= */
function setHero(s) {
  const remaining = s.printing_total - s.owned_printings;
  return (
    '<section class="set-hero night on-dark"><div class="stack"><div class="set-hero-top"><span class="set-hero-logo">' +
    setLogo(s) +
    '</span><div style="min-width:0"><span class="eyebrow" style="color:#d8c4ff">' +
    e(seriesName(s.series)) +
    '</span><h1>' +
    e(s.name) +
    '</h1></div>' +
    ring(s.owned, s.total, 64, t('Dokončeno', 'Complete')).replace('class="ring"', 'class="ring ring-mobile"') +
    '</div><div class="chip-row"><span class="chip">' +
    e(s.code) +
    '</span>' +
    anchor('history', { focus: s.id }, icon('clock', 14) + e(date(s.released)), 'chip', 'title="' + e(t('Edice v historii', 'This set in history')) + '"') +
    '<span class="chip">' +
    f(s.total) +
    ' ' +
    cardsWord(s.total) +
    '</span>' +
    (s.coverage_complete === 0 ? '<span class="chip">' + t('Částečný seznam', 'Partial checklist') + '</span>' : '') +
    '</div></div><div class="set-hero-stats">' +
    ring(s.owned, s.total, 76, t('Dokončeno', 'Complete')) +
    anchor('cards', { set: s.id, mode: 'owned' }, '<b>' + f(s.owned) + '</b><span>' + t('Mám', 'Owned') + '</span>', 'glass-stat') +
    anchor('missing', { set: s.id, mode: 'missing' }, '<b>' + f(s.total - s.owned) + '</b><span>' + t('Chybí karet', 'Cards missing') + '</span>', 'glass-stat') +
    anchor('missing', { set: s.id, mode: 'missingPrints' }, '<b>' + f(remaining) + '</b><span>' + t('Zbývá tisků', 'Prints left') + '</span>', 'glass-stat') +
    '</div></section>'
  );
}
export async function catalogue(name, q) {
  const params = catalogueParams(name,q);
  const {mode} = params;
  const scoped = name === 'collection' && mode === 'owned' && q.album;
  const [list, allSets] = await Promise.all([
    api('cards?' + new URLSearchParams(params)),
    api('sets?ja=1' + (scoped ? '&album=' + encodeURIComponent(q.album) : '')),
  ]);
  // Japanese sets switched off count nowhere, but one can still be opened on purpose.
  const setData = allSets.filter((x) => !x.hidden);
  // The set picker reuses these counts while this page is open.
  state.setStats = setData;
  // A direct search, an explicit scope or a filtered deep link always shows its own results.
  if (params.started && !list.started && !setData.some((x) => x.owned > 0) &&
      Object.keys(q).every((key) => ['mode', 'sp'].includes(key))) {
    return '<section class="panel">' + empty(
      t('Kterou edici chceš dokončit?', 'Which set would you like to complete?'),
      t('Po přidání první karty tu uvidíš, co ti do její edice chybí.', 'Add a card to see what’s missing from its set.'),
      '<div class="rf-empty-actions">' +
      anchor('sets', {}, t('Vybrat edici', 'Choose a set'), 'btn btn-primary') +
      anchor('scanner', {}, t('Přidat kartu', 'Add a card'), 'btn btn-secondary') +
      anchor('missing', { ...q, scope: 'all' }, t('Procházet celý katalog', 'Browse all cards'), 'btn btn-ghost') +
      '</div>', 'cards') + '</section>';
  }
  const s = allSets.find((x) => x.id === q.set);
  const albumName = state.opts.albums.find((a) => String(a.id) === q.album)?.name;
  let head = '',
    tabs = '';
  if (name === 'collection') {
    // Low header: what the collection holds. Catalogue views (missing cards, binders, variants)
    // live in the filter sheet; series and sets in the set picker.
    const mine = setData.filter((x) => x.owned > 0);
    const copies = mine.reduce((n, x) => n + x.copies, 0),
      unique = mine.reduce((n, x) => n + x.owned, 0);
    head = pageHead({
      title: albumName || t('Moje sbírka', 'My collection'),
      hint: ['collection', t('Tvoje karty podle edic. Klepnutím otevřeš detail, „+“ přidá další kus.', 'Your cards by set. Tap a card for details; “+” adds another copy.')],
      sub:
        (albumName ? t('Album', 'Binder') + ' · ' : '') +
        f(copies) +
        ' ' +
        plural(copies, ['kus', 'kusy', 'kusů'], ['copy', 'copies']) +
        ' · ' +
        f(unique) +
        ' ' +
        cardsWord(unique) +
        ' · ' +
        f(mine.length) +
        ' ' +
        plural(mine.length, ['edice', 'edice', 'edic'], ['set', 'sets']),
      actions:
        // Change history is under ⋯ of the section; on a phone the scan button of the tab bar adds.
        action('albums', label('binder', t('Alba', 'Binders')), 'btn btn-secondary btn-sm', 'aria-label="' + t('Alba', 'Binders') + '"') +
        anchor('scanner', {}, label('scan', t('Přidat', 'Add')), 'btn btn-primary btn-sm not-phone', 'aria-label="' + t('Přidat kartu', 'Add a card') + '"'),
    }).replace('class="page-head"', 'class="page-head is-compact"');
  } else if (name === 'missing') {
    head = pageHead({
      title: s ? s.name : t('Chybí mi', 'Missing'),
      hint: s ? null : ['missing', t('Co ti chybí do kompletních edic. Přepni mezi kartami, tisky a rozpracovanými edicemi.', 'What you still need to complete your sets. Switch between cards, printings and sets in progress.')],
      sub: s
        ? t('Chybí', 'Missing') + ' ' + f(s.total - s.owned) + ' ' + cardsWord(s.total - s.owned) + ' · ' + t('do kompletu zbývá', 'to complete') + ' ' + f(s.printing_total - s.owned_printings) + ' ' + plural(s.printing_total - s.owned_printings, ['tisk', 'tisky', 'tisků'], ['printing', 'printings'])
        : '',
      back: s ? ['cards', { set: s.id }, s.name] : null,
    });
    if (!s) head = head.replace('class="page-head"', 'class="page-head is-compact"');
    tabs = segmented(
      [
        ['missing', { ...q, mode: 'missing', page: undefined }, t('Karty', 'Cards'), mode === 'missing'],
        ['missing', { ...q, mode: 'missingPrints', page: undefined }, t('Tisky', 'Printings'), mode === 'missingPrints'],
        ['missing', { ...q, mode: 'partial', page: undefined }, t('Rozpracované', 'Partial'), mode === 'partial'],
        ['missing', { ...q, mode: 'complete', page: undefined }, t('Kompletní', 'Complete'), mode === 'complete'],
      ],
      t('Chybí mi', 'Missing'),
    );
  } else if (s) {
    head = anchor('sets', { series: s.series }, icon('left', 18) + '<span>' + t('Edice', 'Expansions') + '</span>', 'back-link') + setHero(s);
    tabs = segmented(
      [
        ['cards', { ...q, mode: undefined, page: undefined }, t('Vše', 'All'), !mode, s.total],
        ['cards', { ...q, mode: 'owned', page: undefined }, t('V kolekci', 'In collection'), mode === 'owned', s.owned],
        ['cards', { ...q, mode: 'missing', page: undefined }, t('Chybí v kolekci', 'Missing'), mode === 'missing', s.total - s.owned],
      ],
      t('Karty edice', 'Set cards'),
    );
  } else {
    head = pageHead({
      title: q.variant ? q.variant : t('Karty', 'Cards'),
      hint: jpOn()
        ? ['cards', t('Celý katalog anglických i japonských karet. Hledej podle názvu nebo čísla, „+“ přidá kartu do sbírky.', 'The full English and Japanese catalogue. Search by name or number; “+” adds a card to your collection.')]
        : ['cards', t('Celý katalog anglických karet. Hledej podle názvu nebo čísla, „+“ přidá kartu do sbírky.', 'The full English catalogue. Search by name or number; “+” adds a card to your collection.')],
    }).replace('class="page-head"', 'class="page-head is-compact"');
    tabs = segmented(
      [
        ['cards', { ...q, mode: undefined, page: undefined }, t('Vše', 'All'), !mode],
        ['cards', { ...q, mode: 'owned', page: undefined }, t('V kolekci', 'In collection'), mode === 'owned'],
        ['cards', { ...q, mode: 'missing', page: undefined }, t('Chybí v kolekci', 'Missing'), mode === 'missing'],
      ],
      t('Karty katalogu', 'Catalogue cards'),
    );
  }
  // Release-ordered lists read as sets: a heading wherever the set changes (and the series,
  // when the list is grouped by series).
  const bySet = !s && ['', 'newest', 'oldest'].includes(q.sort || '');
  const bySeries = bySet && !q.sort && mode === 'owned';
  const stat = new Map(allSets.map((x) => [x.id, x]));
  const groupLink = (id) => (name === 'cards' ? ['cards', { set: id }] : [name, { ...q, set: id, series: undefined, page: undefined }]);
  const tiles = [];
  let lastSet = null,
    lastSeries = null;
  list.rows.forEach((c, i) => {
    if (bySet && c.set_id !== lastSet) {
      const x = stat.get(c.set_id) || { id: c.set_id, name: c.set_name, code: c.code };
      const series = bySeries && x.series !== lastSeries ? '<span class="eyebrow">' + e(seriesName(x.series)) + '</span>' : '';
      tiles.push(
        '<h2 class="grid-group' +
          (series ? ' has-series' : '') +
          '">' +
          series +
          anchor(
            ...groupLink(c.set_id),
            setSymbol(x, 22) +
              '<span class="grid-group-name">' +
              e(x.name) +
              '</span><span class="grid-group-meta">' +
              e([x.code, (x.released || '').slice(0, 4)].filter(Boolean).join(' · ')) +
              '</span>' +
              (x.total ? '<span class="num">' + f(x.owned) + '/' + f(x.total) + '</span>' : ''),
            'grid-group-head',
          ) +
          '</h2>',
      );
      lastSet = c.set_id;
      lastSeries = x.series;
    }
    tiles.push(
      cardTile(c, {
        index: i,
        quick: true,
        pull: mode === 'owned',
        dim: !!s && !mode,
        album: name === 'collection' ? q.album : undefined,
        missing: mode === 'missingPrints' ? c.missing : null,
        bare: bySet || !!s,
      }),
    );
  });
  // Sets without a single owned card wait below the collection, collapsed.
  const plain = !q.q && !q.set && !q.series && !q.album && !q.variant && !q.rarity;
  const rest = name === 'collection' && mode === 'owned' && plain ? setData.filter((x) => !x.owned) : [];
  const restBlock = rest.length
    ? '<details class="rest-sets disclosure"><summary>' +
      icon('layers', 18) +
      '<span>' +
      t('Edice bez karet ve sbírce', 'Sets with no cards in your collection') +
      ' <span class="muted">' +
      f(rest.length) +
      '</span></span>' +
      icon('down', 18) +
      '</summary><div>' +
      pickGroups('cards', {}, rest) +
      '</div></details>'
    : '';
  const pages = Math.max(1, Math.ceil(list.total / list.limit));
  const noResults =
    name === 'collection' && mode === 'owned' && !q.q && !q.set && !q.rarity && !q.variant
      ? empty(
          t('Sbírka je zatím prázdná', 'Your collection is empty'),
          t('Naskenuj kartu nebo ji vyhledej a přidej konkrétní tisk.', 'Scan a card or search for it and add the exact printing.'),
          '<div class="form-actions" style="justify-content:center">' + anchor('scanner', {}, label('scan', t('Skenovat', 'Scan')), 'btn btn-primary') + anchor('sets', {}, label('layers', t('Katalog', 'Catalogue')), 'btn btn-secondary') + '</div>',
          'binder',
        )
      : name === 'missing' && ['missing', 'missingPrints'].includes(mode) && !q.q && !q.rarity
        ? empty(t('Nic nechybí!', 'Nothing missing!'), t('V tomto výběru máš všechno. Gratulujeme.', 'You own everything in this selection. Congratulations.'), '', 'star')
        : empty(t('Žádné karty', 'No cards'), t('Zkus upravit hledání nebo filtry.', 'Try adjusting the search or filters.'), '', 'search');
  // Japanese cards switched off: a search shows them in their own group after the English results.
  const jaBlock = list.ja
    ? '<section class="section ja-results">' +
      section(icon('globe', 18) + t('Japonské karty', 'Japanese cards') + ' <span class="muted">' + f(list.ja.total) + '</span>') +
      grid(list.ja.rows.map((c, i) => cardTile(c, { index: i, quick: true, dim: true }))) +
      (list.ja.total > list.ja.rows.length
        ? '<p class="fineprint">' + t('Zobrazeno prvních ', 'Showing the first ') + f(list.ja.rows.length) + '. ' + t('Zapni japonské karty a uvidíš všechny.', 'Turn on Japanese cards to see all of them.') + '</p>'
        : '') +
      '</section>'
    : '';
  return (
    head +
    (tabs ? '<div class="view-switch">' + tabs + '</div>' : '') +
    catalogueControls(name, q, mode, list.total, { started: !!list.started }) +
    (list.rows.length ? grid(tiles) : list.ja ? '' : noResults) +
    pager(name, q, list.page, pages) +
    jaBlock +
    restBlock
  );
}

/* ================= Card detail ================= */
// Lists a card detail returns to exactly as they were left (page, set, filters, binder).
const BACK_LISTS = {
  collection: () => t('Sbírka', 'Collection'),
  missing: () => t('Chybí mi', 'Missing'),
  dashboard: () => t('Přehled', 'Overview'),
  sets: () => t('Edice', 'Expansions'),
  wishlist: () => 'Wishlist',
};
/**
 * The back link above a card detail: the list it was opened from (a click steps back in history
 * when that list is the previous entry, see the click handler in app.js); otherwise the card's set.
 */
function detailBack(c) {
  const from = state.lastList;
  let to = null,
    text = '';
  if (from && BACK_LISTS[from.name]) {
    to = from;
    text = BACK_LISTS[from.name]();
  } else if (from?.name === 'cards') {
    to = from;
    text = from.q.set
      ? state.opts.sets.find((s) => s.id === from.q.set)?.name || (from.q.set === c.set_id ? c.set_name : t('Edice', 'Expansion'))
      : t('Karty', 'Cards');
  } else if (from && /^v2-/.test(from.name) && from.name !== 'v2-import') {
    to = from;
    text = t('Zpět', 'Back');
  }
  if (!to) {
    to = { name: 'cards', q: { set: c.set_id } };
    text = c.set_name;
  }
  return anchor(to.name, to.q, icon('left', 18) + '<span>' + e(text) + '</span>', 'back-link', 'data-back');
}
export function updateOriginFilter(printingId) {
  const results = document.querySelector('#origin-results');
  if (results && state.card) results.innerHTML = cardOriginsView(state.card.origins, state.lang, printingId || null);
}
const printName = (p) => [p.variant, p.edition].filter(Boolean).join(' · ');
const printAttrs = (p, album) => 'data-id="' + e(p.id) + '" data-album="' + album + '" data-label="' + e(printName(p)) + '"';
/** − N + of one printing in one binder. */
function stepper(c, p, album) {
  const n = c.holdings.find((h) => h.printing_id === p.id && h.album_id === album)?.qty || 0,
    name = printName(p),
    attrs = printAttrs(p, album);
  return (
    '<div class="stepper">' +
    action('quantity', icon('minus', 18), '', attrs + ' data-delta="-1" aria-label="' + e(t('Odebrat kus: ', 'Remove copy: ') + name) + '"' + (n ? '' : ' disabled')) +
    '<output data-out="' + e(p.id) + '" aria-live="polite">' + f(n) + '</output>' +
    action('quantity', icon('plus', 18), 'plus', attrs + ' data-delta="1" aria-label="' + e(t('Přidat kus: ', 'Add copy: ') + name) + '"') +
    '</div>'
  );
}
/**
 * Printings of a card with steppers for the chosen binder. Shared by detail page and quick-add sheet.
 * { lone: true } (the detail of a card with one printing): no heading and no list; the counter is
 * up in the summary (stepper()), this row keeps the printing's name, the binder and `tail`.
 */
export function printingsEditor(c, album, { lone = false, tail = '' } = {}) {
  const albums = state.opts.albums;
  const albumPick = albums.length
    ? '<label class="album-pick">' + icon('binder', 16) + select('album-pick', albums.map((a) => [a.id, a.name]), album, '', t('Album', 'Binder'), '').replace('class="select"', 'class="select sm"') + '</label>'
    : '';
  // Copies of a printing kept in other binders than the selected one: "2× v albu Binder 02".
  const elsewhere = (id) =>
    c.holdings
      .filter((h) => h.printing_id === id && h.album_id !== album)
      .map((h) => f(h.qty) + '× ' + t('v albu', 'in') + ' ' + e(albums.find((a) => a.id === h.album_id)?.name || ''))
      .join(', ');
  const rows = c.printings.map((p) => {
    const n = c.holdings.find((h) => h.printing_id === p.id && h.album_id === album)?.qty || 0;
    const name = printName(p);
    const attrs = printAttrs(p, album);
    return (
      '<div class="print-row' +
      (p.qty && !lone ? ' is-owned' : '') +
      '"><div class="print-main"><span class="print-name">' +
      e(p.variant) +
      (p.edition ? '<span class="mini-chip">' + e(p.edition) + '</span>' : '') +
      '</span>' +
      (lone
        ? // The counter says how many; only copies kept in another binder need a line.
          albums.length > 1 && p.qty !== n && p.qty
          ? '<span class="print-meta"><span>' + elsewhere(p.id) + '</span></span>'
          : ''
        : '<span class="print-meta"><span>' +
          (p.qty
            ? t('Máš', 'Owned') + ' ' + f(p.qty) + '×' + (albums.length > 1 && p.qty !== n ? ' · ' + elsewhere(p.id) : '')
            : t('Nemáš', 'Not owned')) +
          '</span>' +
          source(p.source, t('Doklad', 'Source')) +
          (n > 1
            ? action('remove-printing', t('Odebrat vše', 'Remove all'), 'source', 'data-id="' + e(p.id) + '" data-album="' + album + '" data-qty="' + n + '"')
            : '') +
          '</span>') +
      '</div>' +
      // One printing: binder and buttons travel together, so a long name sends them to a line of their own.
      (lone ? '<div class="print-tools">' + albumPick : '') +
      // One tap for a pulled copy: adds it with origin "pack" (V2 copies), undo in the toast.
      action('pull', icon('pack', 18), 'icon-btn sm pull-btn', attrs + ' aria-label="' + e(t('Vylosoval jsem: ', 'I pulled: ') + name) + '" title="' + e(t('Vylosoval jsem', 'I pulled this')) + '"') +
      (lone ? tail + '</div>' : stepper(c, p, album)) +
      '</div>'
    );
  });
  return (
    '<div' + (lone ? ' class="prints-lone"' : '') + '>' +
    (lone
      ? ''
      : '<div class="panel-head"><h2>' + t('Tisky', 'Printings') + ' <span class="muted">' + f(c.printings.length) + '</span></h2>' + albumPick + '</div>') +
    (c.pending || [])
      .map(
        (p) =>
          '<div class="pending-row">' +
          icon('info', 18) +
          '<span class="row-main">' +
          e(p.album) +
          ' · ' +
          f(p.qty) +
          '× ' +
          t('čeká na určení tisku', 'awaiting printing') +
          '</span>' +
          anchor('unidentified', { source_card: p.source_card, source_variant: p.source_variant, source_lang: p.source_lang, target: c.id }, t('Určit', 'Assign'), 'btn btn-sm btn-secondary') +
          '</div>',
      )
      .join('') +
    (rows.length
      ? rows.join('')
      : empty(t('Tisky čekají na ověření', 'Printings awaiting review'), t('Dokud tisk nemá doklad, nelze ho přidat.', 'A printing can only be added once it is documented.'), '', 'lock')) +
    '</div>'
  );
}
function marketDetail(c) {
  const groups = printPrices(c.quotes || [], { lang: state.lang }).filter((p) => p.offers.length || p.references.length);
  if (!groups.length)
    // A Cardmarket estimate (cardmarket-pick.js) follows when the product is not certain.
    return c.cardmarket?.status === 'guess' ? '' : '<p class="fineprint">' + t('Pro tuto kartu zatím nemáme cenu.', 'No price for this card yet.') + '</p>';
  return groups
    .map(
      (p) =>
        '<p class="quote-print">' +
        e(p.printLabel) +
        '</p>' +
        [...p.offers, ...p.references]
          .map(
            (q) =>
              '<div class="quote"><div class="row-main"><span class="row-title">' +
              e(q.amountText) +
              '</span><span class="row-sub">' +
              e([q.provider, q.label, q.conditionLabel].filter(Boolean).join(' · ')) +
              ' · ' +
              e(q.dateText) +
              (q.stale ? ' · <span class="stale" style="color:var(--warning)">' + t('starší údaj', 'older') + '</span>' : '') +
              '</span></div>' +
              (q.productUrl || q.source
                ? '<a class="btn btn-sm btn-secondary" target="_blank" rel="noreferrer" href="' + e(q.productUrl || q.source) + '">' + (q.kind === 'ask' ? t('Koupit', 'Buy') : t('Trh', 'Market')) + icon('external', 14) + '</a>'
                : '') +
              '</div>',
          )
          .join(''),
    )
    .join('');
}
/** Sheet behind the card's price: the same card on every site we have a price from (app.js price-sources). */
export function priceSources(c) {
  const rows = priceTable(c.quotes || [], { lang: state.lang, currency: sourceCurrency() });
  if (!rows.length) return '';
  const prints = new Set(rows.map((r) => r.printingId)).size > 1;
  return (
    '<table class="price-table"><thead><tr><th scope="col">' + t('Zdroj', 'Source') + '</th>' +
    (prints ? '<th scope="col">' + t('Tisk', 'Printing') + '</th>' : '') +
    '<th scope="col" class="num">' + t('Cena', 'Price') + '</th></tr></thead><tbody>' +
    rows
      .map((q) => {
        const link = q.productUrl || q.source;
        const main = approx(q.amount, q.currency, { short: true });
        return (
          '<tr' + (q.used ? ' class="is-used"' : '') + '><td>' +
          (link ? '<a target="_blank" rel="noopener noreferrer" href="' + e(link) + '">' + e(q.provider || t('Zdroj', 'Source')) + icon('external', 13) + '</a>' : '<b>' + e(q.provider) + '</b>') +
          '<small>' + e([q.label, q.conditionLabel, q.dateText].filter(Boolean).join(' · ')) + '</small>' +
          (q.marketText ? '<small>' + e(t('Zdroj uvádí ', 'The source says ') + q.marketText) + '</small>' : '') +
          (q.used ? '<span class="mini-chip">' + t('Zobrazená cena', 'Shown price') + '</span>' : '') +
          '</td>' +
          (prints ? '<td>' + e(q.printLabel) + '</td>' : '') +
          '<td class="num"><b>' + e(main) + '</b><small>' + e(q.amountText) + '</small></td></tr>'
        );
      })
      .join('') +
    '</tbody></table>' +
    (rows.some((q) => q.marketText)
      ? '<p class="fineprint">' + t('Cena z TCGplayeru byla víc než dvakrát mimo aktuální nabídky i prodeje na Cardmarketu, proto jsme ji upravili.', 'The TCGplayer price was more than twice off both the current listings and the Cardmarket sales, so we adjusted it.') + '</p>'
      : '') +
    (rows.some((q) => q.unsure)
      ? '<p class="fineprint">' + t('Nejistá cena: karta se skoro neprodává a i nejlevnější nabídka je víc než třikrát dražší. Ber ji s rezervou.', 'Uncertain price: the card hardly sells and even the cheapest listing is more than three times higher. Take it with caution.') + '</p>'
      : '') +
    '<p class="fineprint">' +
    t(
      'TCGplayer je americký trh, Cardmarket evropský, proto se jejich ceny liší. Cardmarket počítáme z průměru prodejů za 7 a 30 dní, takže pár levných poškozených kusů cenu nesrazí. Nabídky obchodů použijeme jen tehdy, když tržní cena chybí.',
      'TCGplayer is the US market and Cardmarket the European one, so their prices differ. The Cardmarket price blends the average sales of the last 7 and 30 days, so a few cheap damaged copies do not drag it down. Shop offers are used only when no market price is known.',
    ) +
    '</p>'
  );
}
const TABS = ['prices', 'copies', 'about'];
/** Grading is offered on the page from this price up (USD or EUR; CZK counts 25 to one). */
const GRADE_FROM = 20;
const SHOP_STATUS = {
  synced_guide: ['Denní ceny', 'Daily guide'],
  synced_market: ['Denní trh', 'Daily market'],
  synced_offers: ['Živý sklad', 'Live stock'],
  synced_feed: ['Živý feed', 'Live feed'],
  api_live: ['eBay API', 'eBay API'],
};
export function renderShopList(shopsData, continent = 'EU') {
  if (!shopsData?.shops?.length) return '';
  const allShops = shopsData.shops;
  const shown = continent === 'ALL' ? allShops : allShops.filter((s) => s.continent === continent);
  const offers = (shopsData.offers || []).filter((o) => continent === 'ALL' || o.continent === continent);
  const offerHtml = offers.length
    ? '<div class="shop-live-offers">' +
      offers
        .slice(0, 6)
        .map(
          (o) =>
            '<a class="shop-offer-row" target="_blank" rel="noopener noreferrer" href="' +
            e(o.source) +
            '"><span class="row-main"><span class="row-title">' +
            e(o.seller) +
            ' <span class="mini-chip">' +
            e(o.continent + ' · ' + o.country) +
            '</span></span><span class="row-sub">' +
            e([o.variant, o.condition].filter(Boolean).join(' · ')) +
            '</span></span><span class="row-end"><b>' +
            e(money(o.amount, o.currency)) +
            '</b>' +
            icon('external', 14) +
            '</span></a>',
        )
        .join('') +
      '</div>'
    : '';
  const cardsHtml =
    '<div class="shop-grid">' +
    shown
      .map((s) => {
        const badge = SHOP_STATUS[s.status] ? '<span class="shop-badge">' + e(t(...SHOP_STATUS[s.status])) + '</span>' : '';
        return (
          '<a class="shop-card" target="_blank" rel="noopener noreferrer" href="' +
          e(s.url) +
          '"><div class="shop-card-top"><b>' +
          e(s.name) +
          '</b>' +
          badge +
          '</div><div class="shop-card-meta"><span>' +
          e(s.continent + ' · ' + s.country + ' · ' + s.currency) +
          '</span>' +
          icon('external', 13) +
          '</div></a>'
        );
      })
      .join('') +
    '</div>';
  return offerHtml + cardsHtml;
}
function continentalShopsBlock(c) {
  const sd = c.shops;
  if (!sd?.shops?.length) return '';
  const curCont = state.shopContinent || localStore('poke-shop-continent') || 'EU';
  const pills = [
    ...(sd.continents || []).map((x) => [x.id, t(x.labelCs, x.labelEn) + ' (' + x.shopCount + ')']),
    ['ALL', t('Vše', 'All')],
  ];
  return (
    '<div class="shop-region-wrap" data-shop-region><div class="panel-head" style="margin:18px 0 10px"><h3>' +
    t('Obchody podle kontinentu', 'Shops by continent') +
    '</h3><span class="muted" style="font-size:var(--fs-xs)">' +
    e(t('EU · Amerika · Asie', 'EU · Americas · Asia')) +
    '</span></div><div class="chip-row" style="margin-bottom:10px">' +
    pills
      .map(
        ([id, lbl]) =>
          action(
            'shop-continent',
            e(lbl),
            'pill-link' + (curCont === id ? ' is-active' : ''),
            'data-continent="' + e(id) + '" aria-pressed="' + (curCont === id) + '"',
          ),
      )
      .join('') +
    '</div><div data-shop-list>' +
    renderShopList(sd, curCont) +
    '</div><p class="fineprint" style="margin-top:8px">' +
    e(
      t(
        'Rozděleno podle kontinentů (stát a měna jsou uvedeny u každého obchodu pro budoucí jemnější filtr). Kliknutí otevře vyhledávání přesně této karty.',
        'Grouped by continent first (country and currency are shown on each shop for finer filtering later). Tapping opens search for this exact card.',
      ),
    ) +
    '</p></div>'
  );
}
function historyBlock(c, hist) {
  const prints = c.printings.filter((p) => hist.series?.[p.id]?.length);
  if (!prints.length)
    return '<p class="fineprint" style="margin-bottom:12px">' + t('Historie ceny tohoto tisku zatím není k dispozici.', 'No price history for this printing yet.') + '</p>';
  const chosen = prints.find((p) => p.id === state.histPrint) || prints.find((p) => p.qty > 0) || prints[0];
  const name = (p) => [p.variant, p.edition].filter(Boolean).join(' · ');
  return (
    (prints.length > 1
      ? '<div class="chip-row" style="margin-bottom:10px">' +
        prints
          .map((p) => action('price-print', e(name(p)), 'pill-link' + (p.id === chosen.id ? ' is-active' : ''), 'data-id="' + e(p.id) + '" aria-pressed="' + (p.id === chosen.id) + '"'))
          .join('') +
        '</div>'
      : '') +
    chartBlock({
      id: 'card',
      currency: 'USD',
      label: t('Vývoj ceny: ', 'Price history: ') + c.name + ' ' + name(chosen),
      series: [{ key: chosen.id, label: name(chosen), cls: 's1', points: hist.series[chosen.id] }],
      range: 0,
    }) +
    '<p class="fineprint" style="margin:4px 0 12px">' + t('Tržní cena TCGplayer (USD), denní data TCGCSV.', 'TCGplayer market price (USD), daily TCGCSV data.') + '</p>'
  );
}
// A slower answer for a card the collector already left must not become state.card (audit D04):
// the note form and the card menu would then act on the card that is no longer on screen.
let detailSeq = 0;
export async function detail(q) {
  const seq = ++detailSeq;
  const [c, hist, links] = await Promise.all([
    api('card?id=' + encodeURIComponent(q.id)),
    api('card-history?id=' + encodeURIComponent(q.id)).catch(() => ({ series: {} })),
    historyLinks(),
  ]);
  if (seq !== detailSeq) return '';
  state.card = c;
  state.cardHistory = hist;
  // Without a binder chosen by the collector the detail opens in the binder that holds the card,
  // so the counters show the copies that are really there.
  const held = new Map();
  for (const h of c.holdings) held.set(h.album_id, (held.get(h.album_id) || 0) + h.qty);
  const home = [...held].sort((x, y) => y[1] - x[1])[0]?.[0];
  const album = Number(q.album) || (!localStore('poke-album') && home) || state.albumId();
  const owned = c.printings.reduce((n, p) => n + p.qty, 0);
  const ownedPrints = c.printings.filter((p) => p.qty > 0).length;
  const set = state.opts.sets.find((s) => s.id === c.set_id) || { id: c.set_id, name: c.set_name, code: c.code };
  const tab = TABS.includes(state.detailTab) ? state.detailTab : 'prices';
  const img = art(c);
  const originPicker =
    c.printings.length > 1 && (c.origins?.entries || []).some((x) => x.printing_ids?.length)
      ? '<label class="album-pick" style="margin-bottom:8px">' +
        icon('sliders', 16) +
        select('origin-printing', c.printings.map((p) => [p.id, [p.variant, p.edition].filter(Boolean).join(' · ')]), '', t('Všechny tisky', 'All printings'), t('Tisk', 'Printing')).replace('class="select"', 'class="select sm"') +
        '</label>'
      : '';
  const panels = {
    prices:
      '<div class="panel-head"><h2>' +
      t('Ceny', 'Prices') +
      '</h2>' +
      action('refresh-prices', label('refresh', t('Ověřit', 'Check'), 16), 'btn btn-sm btn-ghost', 'data-card="' + e(c.id) + '"') +
      '</div>' +
      (isMtg(c) ? mtgPrices(c) : isYgo(c) ? ygoPrices(c) : isOp(c) ? opPrices(c) : historyBlock(c, hist) + marketDetail(c) + cardmarketBlock(c) + continentalShopsBlock(c)),
    // Filled by v2-copies.js (mountCopies): condition, price, date and origin of each copy.
    copies: '<div data-v2-copies><div class="sk sk-block" style="height:72px"></div></div>',
    // Everything about the card that is not a price or a copy: species and illustrator
    // (v2-copies.js fills #card-traits), formats, where to get it, the private note.
    about:
      '<div class="chip-row v2-traits" id="card-traits" hidden></div>' +
      mtgFormats(c) +
      (c.printings.length === 1 && c.printings[0].source ? '<p class="fineprint about-source">' + source(c.printings[0].source, t('Doklad tisku', 'Source of the printing')) + '</p>' : '') +
      '<div class="panel-head"><h2>' + t('Kde kartu získat', 'Where to get it') + '</h2></div>' + originPicker + '<div id="origin-results">' + cardOriginsView(c.origins, state.lang) + '</div>' +
      '<form data-form="note" class="form-grid about-note"><input type="hidden" name="card" value="' + e(c.id) + '"><div class="panel-head" style="margin:0"><h2>' + t('Soukromá poznámka', 'Private note') + '</h2>' + icon('lock', 16) + '</div><textarea class="input" name="note" maxlength="4000" placeholder="' + t('Stav, odkud karta je, plány…', 'Condition, where it came from, plans…') + '">' + e(c.note) + '</textarea><div><button class="btn btn-secondary">' + t('Uložit poznámku', 'Save note') + '</button></div></form>',
  };
  const tabLabels = {
    prices: t('Ceny', 'Prices'),
    copies: t('Moje kusy', 'My copies') + (owned ? ' <span class="tab-count">' + f(owned) + '</span>' : ''),
    about: t('O kartě', 'About') + (c.note ? ' •' : ''),
  };
  const headline = summaryPrice(c.quotes || [], { lang: state.lang, currency: sourceCurrency() });
  const headlinePrice =
    headline.kind !== 'unavailable'
      ? '<button type="button" class="detail-price" data-action="price-sources" aria-haspopup="dialog" title="' +
        e([headline.printLabel, headline.label, headline.amountText].filter(Boolean).join(' · ')) +
        '"><b>' +
        e(headline.amount && headline.currency ? approx(headline.amount, headline.currency, { short: true }) : headline.amountText) +
        '</b><small>' +
        e(headline.printLabel || '') +
        '</small><small class="detail-price-source">' +
        e([headline.provider, headline.label, headline.stale ? t('Starší než 30 dní', 'Over 30 days old') : ''].filter(Boolean).join(' · ')) +
        icon('right', 12) +
        '</small></button>'
      : '';
  // One way into grading on the page, and only where it can pay off: from a price up, or a top
  // rarity without a known price. Every card still has it in the ⋯ sheet.
  const perUnit = headline.amount && headline.currency ? headline.amount / (headline.currency === 'CZK' ? 25 : 1) : null;
  const gradeWorthy = perUnit != null ? perUnit >= GRADE_FROM : ['secret', 'ultra'].includes(tier(c.rarity));
  const lone = c.printings.length === 1;
  // Watching a price is the everyday action; the rest (Radar, trade, grading, certificate,
  // price check) is in the ⋯ sheet, so the page has no second row of the same buttons.
  const more2 =
    action('wish-dialog', icon('heart', 20), 'icon-btn outlined', 'aria-label="' + t('Hlídat cenu', 'Watch price') + '" title="' + t('Hlídat cenu', 'Watch price') + '"') +
    action('card-actions', icon('dots', 20), 'icon-btn outlined', 'aria-label="' + t('Další akce', 'More actions') + '"');
  return (
    detailBack(c) +
    '<div class="detail" data-card-id="' + e(c.id) + '"' + (gradeWorthy ? ' data-grade' : '') + '><div class="detail-art"><div class="card3d" data-tier="' +
    tier(c.rarity) +
    '"><div class="card3d-inner">' +
    photo(c, true) +
    '<span class="card3d-holo"></span><span class="card3d-glare"></span></div></div>' +
    (img ? '<a class="zoom-link" href="' + e(img) + '" target="_blank" rel="noopener noreferrer">' + icon('image', 14) + t('Otevřít obrázek', 'Open image') + '</a>' : '') +
    mtgCredit(c) +
    ygoCredit(c) +
    opCredit(c) +
    '</div><div class="stack"><div class="detail-head">' +
    anchor('cards', { set: c.set_id }, '<span class="set-logo">' + setLogo(set) + '</span><span>' + setSymbol(c.set_id, 16) + e(c.set_name) + '</span>', 'set-link') +
    '<div class="detail-title-row"><h1>' +
    e(c.name) +
    '</h1>' +
    headlinePrice +
    '</div><div class="chip-row"><span class="chip">#' +
    e(c.number) +
    ' · ' +
    e(c.code) +
    '</span>' +
    (links.rarity[c.rarity]
      ? anchor('history', { rarity: c.rarity }, rarityChip(c.rarity).replace(/^<span class="chip chip-rarity"([^>]*)>/, '').replace(/<\/span>$/, '') + icon('clock', 12), 'chip chip-rarity', 'data-tier="' + tier(c.rarity) + '" title="' + e(t('Rarita v historii', 'Rarity in history')) + '"')
      : rarityChip(c.rarity)) +
    (c.type ? '<span class="chip">' + e(c.type) + '</span>' : '') +
    mtgChips(c) +
    (isMtg(c) ? mtgLangChips(c) : '<span class="chip">' + (c.printings?.some((p) => p.lang === 'ja') ? (c.op && c.printings.some((p) => p.lang === 'en') ? 'EN · JA' : 'JA') : 'EN') + '</span>') +
    liquidityChip(c.liquidity) +
    '</div></div><section class="panel own-panel"><div class="own-summary' +
    (owned ? ' is-owned' : '') +
    '"><span class="row-icon">' +
    icon(owned ? 'check' : isMtg(c) || isYgo(c) ? 'cards' : 'pokeball', 18) +
    '</span><span class="row-main"><b>' +
    (owned ? t('Mám ', 'I have ') + f(owned) : t('Zatím ji nemáš', 'Not in your collection yet')) +
    '</b>' +
    (lone
      ? ''
      : f(ownedPrints) + ' / ' + f(c.printings.length) + ' ' + t('tisků', 'printings') + (ownedPrints && ownedPrints === c.printings.length ? ' · ' + t('kompletní', 'complete') : '')) +
    '</span>' +
    (lone ? stepper(c, c.printings[0], album) : more2) +
    '</div>' +
    printingsEditor(c, album, { lone, tail: more2 }) +
    '</section><section class="panel detail-tabs"><div class="segmented full" role="tablist">' +
    TABS.map((k) => '<button type="button" role="tab" data-action="detail-tab" data-tab="' + k + '" aria-selected="' + (k === tab) + '"' + (k === tab ? ' class="is-active"' : '') + '>' + tabLabels[k] + '</button>').join('') +
    '</div>' +
    TABS.map((k) => '<div class="tab-panel" role="tabpanel" data-panel="' + k + '"' + (k === tab ? '' : ' hidden') + '>' + panels[k] + '</div>').join('') +
    '</section></div></div>'
  );
}

/* ================= Collection value ================= */
export async function portfolioView() {
  const cur = shownCurrency();
  const p = await api('portfolio?currency=' + cur);
  const conv = (rows) => rows.map((r) => [r.day, Math.round(r.usd * p.rate * 100) / 100]);
  const chg = (c, caption) => (c ? delta({ pct: c.pct }, caption) : '');
  const series = [
    { key: 'current', label: t('Dnešní sbírka v cenách daného dne', 'Today’s collection at past prices'), cls: 's1', points: conv(p.current) },
    { key: 'actual', label: t('Skutečná hodnota (denní snímek)', 'Actual value (daily snapshot)'), cls: 's2', points: conv(p.actual) },
  ];
  const fxNote = p.fx
    ? t('Přepočet kurzem ČNB ze dne ', 'Converted at the ČNB rate of ') + date(p.fx.date) + '. '
    : p.currency !== cur
      ? t('Aktuální kurz ČNB není k dispozici, hodnota je v USD. ', 'No current ČNB rate, so values are in USD. ')
      : '';
  return (
    pageHead({ title: t('Hodnota sbírky', 'Collection value'), back: ['dashboard', {}, t('Přehled', 'Overview')] }) +
    '<section class="panel value-hero"><div class="big">' +
    (p.priced ? e(money(p.value, p.currency, 1000)) : '—') +
    '</div><div class="chip-row">' +
    chg(p.changes.d7, t('7 dní', '7 days')) +
    chg(p.changes.d30, t('30 dní', '30 days')) +
    chg(p.changes.d365, t('rok', '1 year')) +
    '<span class="chip">' +
    t('Oceněno', 'Priced') +
    ' ' +
    f(p.priced) +
    ' / ' +
    f(p.copies) +
    ' ' +
    t('kusů', 'copies') +
    '</span></div>' +
    chartBlock({
      id: 'portfolio',
      currency: p.currency,
      label: t('Vývoj hodnoty sbírky', 'Collection value over time'),
      series,
      marker: p.created ? { day: p.created, label: t('Založení účtu', 'Account created') } : null,
      range: 0,
    }) +
    '<p class="fineprint">' +
    t(
      'Plná křivka ukazuje kusy, které vlastníš dnes, oceněné tržní cenou TCGplayer z každého dne. Čárkovaná křivka je skutečná hodnota sbírky uložená každý den od založení účtu. ',
      'The solid line shows the copies you own today, priced at each day’s TCGplayer market price. The dashed line is the actual value recorded every day since the account was created. ',
    ) +
    fxNote +
    t('Karty bez ceny se nezapočítávají.', 'Cards without a price are not counted.') +
    ' ' +
    source(p.source, 'TCGCSV') +
    '</p></section><section class="panel">' +
    section(t('Nejcennější kusy', 'Most valuable copies')) +
    (p.top.length
      ? '<div class="list">' +
        p.top
          .map((x, i) =>
            anchor(
              'card',
              { id: x.id },
              '<span class="rank' + (i ? '' : ' gold') + '">' + (i + 1) + '</span><span class="row-thumb">' + photo(x) + '</span><span class="row-main"><span class="row-title">' + e(x.name) + '</span><span class="row-sub">' + e(x.code + ' · ' + x.variant) + ' · ' + f(x.qty) + '× ' + e(approx(x.amount, x.currency)) + '</span></span><b class="num" title="' + e(money(x.amount * x.qty, x.currency)) + '">' + e(approx(x.amount * x.qty, x.currency)) + '</b>',
              'row',
            ),
          )
          .join('') +
        '</div>'
      : '<p class="fineprint">' + t('Zatím žádná oceněná karta.', 'No priced cards yet.') + '</p>') +
    '</section>'
  );
}
