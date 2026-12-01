// History page (HISTORIE-plan.md): 30 years of the Pokémon TCG on one interactive timeline.
// Data: /assets/history.json.gz from scripts/build-history.mjs. app.js routes #history here and
// delegates the page's actions, forms and search input. Views: all · sets · cards · products ·
// lines; zoom: eras · years · detail. The URL keeps every choice, so a link opens the same place.
import { state, t, e, f, icon, api, href, route, anchor, action, label, modal, close, empty, segmented, ring, plural, photo, source, toast, jpOn, tr } from './ui.js';
import { pokedexView, pokedexActions, pokedexInput } from './history-dex.js';

let data = null,
  loading = null;
// The timeline's own texts (data/history-curated.json) are Czech and English; other languages
// read them from public/i18n/history/<lang>.json, keyed by the English text like the dictionaries.
let hist = { lang: '', d: null };
async function historyDict(lang = state.lang) {
  if (lang === 'cs' || lang === 'en' || hist.lang === lang) return;
  let d = null;
  try {
    const r = await fetch(new URL('./i18n/history/' + lang + '.json', import.meta.url));
    d = r.ok ? await r.json() : null;
  } catch {}
  hist = { lang, d };
}
const tx = (o) => (o ? (state.lang === 'cs' ? o.cs || o.en : (hist.lang === state.lang && hist.d?.[o.en]) || tr(o.en) || o.cs) || '' : '');
const ms = (d) => Date.UTC(+d.slice(0, 4), d.length >= 7 ? +d.slice(5, 7) - 1 : 6, d.length >= 10 ? +d.slice(8, 10) : d.length === 7 ? 15 : 1);

/** Loads and indexes the timeline once per session (the service worker keeps it offline). */
export async function historyData() {
  await historyDict();
  if (data) return data;
  loading ||= (async () => {
    if (!globalThis.DecompressionStream) throw new Error('history_unavailable');
    const res = await fetch('/assets/history.json.gz', { cache: 'no-cache' });
    if (!res.ok) throw new Error('history_unavailable');
    const d = JSON.parse(await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).text());
    d.byId = new Map([...d.sets, ...d.milestones].map((x) => [x.id, x]));
    d.byCatalog = new Map();
    for (const s of d.sets) for (const c of s.catalog || []) d.byCatalog.set(c, s);
    d.era = new Map(d.eras.map((x) => [x.id, x]));
    d.thread = new Map(d.threads.map((x) => [x.id, x]));
    // Neighbours along each thread: what a node follows and what continues it.
    d.links = new Map();
    for (const th of d.threads)
      th.nodes.forEach((n, i) => {
        const list = d.links.get(n.ref) || [];
        list.push({ thread: th, prev: th.nodes[i - 1], next: th.nodes[i + 1], relation: n.relation, nextRelation: th.nodes[i + 1]?.relation });
        d.links.set(n.ref, list);
      });
    d.start = ms('1996-10-01');
    d.end = Math.max(ms(d.sets.at(-1).date), Date.now()) + 120 * 864e5;
    return (data = d);
  })().finally(() => (loading = null));
  return loading;
}
/** Links from other screens: rarity of a card, kind of a sealed product. */
export async function historyLinks() {
  try {
    const d = await historyData();
    return { rarity: d.rarity_milestones || {}, product: d.product_milestones || {} };
  } catch {
    return { rarity: {}, product: {} };
  }
}

/* ---------- Vocabulary ---------- */
const LANES = {
  set: ['layers', 'Edice', 'Expansion'],
  mechanic: ['sparkles', 'Mechanika', 'Mechanic'],
  rarity: ['star', 'Rarita', 'Rarity'],
  print: ['image', 'Tisk', 'Print'],
  product: ['box', 'Produkt', 'Product'],
  rule: ['note', 'Pravidla', 'Rules'],
  format: ['award', 'Formát', 'Format'],
  company: ['globe', 'Vydavatel', 'Publisher'],
};
const laneName = (l) => t(LANES[l][1], LANES[l][2]);
const KINDS = {
  main: ['Hlavní edice', 'Main expansions'],
  special: ['Speciální edice', 'Special sets'],
  subset: ['Podedice', 'Subsets'],
  deck: ['Balíčky a sady', 'Decks and boxes'],
  promo: ['Promo série', 'Promo series'],
  energy: ['Energie', 'Energy'],
  pop: ['POP', 'POP'],
  'trainer-kit': ['Trenérské sady', 'Trainer Kits'],
  mcdonalds: ["McDonald's", "McDonald's"],
  other: ['Ostatní', 'Other'],
  announced: ['Ohlášené', 'Announced'],
};
const kindName = (k) => t(KINDS[k][0], KINDS[k][1]);
const YEAR_KINDS = ['main', 'special', 'deck', 'announced'];
const SHORT = { jp96: 'JP', base: 'Base', neo: 'Neo', ecard: 'e', ex: 'EX', dp: 'DP', hgss: 'HS', bw: 'BW', xy: 'XY', sm: 'SM', swsh: 'SWSH', sv: 'SV', me: 'ME' };
const VIEW_LANES = { all: null, sets: [], cards: ['mechanic', 'rarity', 'print'], products: ['product'] };
const STATUS = {
  verified: ['Ověřeno', 'Verified', 'ok'],
  single: ['Jeden zdroj', 'One source', ''],
  disputed: ['Sporné datum', 'Disputed date', 'warn'],
  approximate: ['Přibližné datum', 'Approximate date', 'warn'],
  announced: ['Ohlášeno', 'Announced', 'accent'],
  pending: ['Čeká na ověření', 'Awaiting review', 'warn'],
};
const RELATION = {
  successor: ['nahrazuje', 'replaces'],
  revival: ['návrat', 'returns'],
  reprint: ['dotisk', 'reprint'],
  anniversary: ['výročí', 'anniversary'],
  continuation: ['navazuje', 'continues'],
  subset: ['podedice', 'subset'],
};
const relName = (r) => (RELATION[r] ? t(RELATION[r][0], RELATION[r][1]) : '');

/* ---------- Formatting ---------- */
function when(d, precision) {
  if (!d) return '—';
  if (precision === 'year' || d.length === 4) return d.slice(0, 4);
  const [y, m, day] = d.split('-').map(Number);
  if (precision === 'month' || d.length === 7)
    return new Intl.DateTimeFormat(state.lang, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(Date.UTC(y, m - 1, 15));
  return new Intl.DateTimeFormat(state.lang, state.lang === 'cs' ? { day: 'numeric', month: 'numeric', year: 'numeric', timeZone: 'UTC' } : { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(Date.UTC(y, m - 1, day));
}
const approx = (x) => (x.status === 'disputed' || x.status === 'approximate' ? '≈ ' : '');
const dateOf = (x) => approx(x) + when(x.date, x.precision);
const timeTag = (x) => '<time datetime="' + e(x.date) + '">' + e(dateOf(x)) + '</time>';
const pos = (d, x) => (((ms(x) - d.start) / (d.end - d.start)) * 100).toFixed(2) + '%';
const eraAt = (d, date) => d.eras.find((x) => date >= x.from && (!x.to || date.slice(0, 10) <= x.to)) || d.eras.at(-1);
const eraVar = (id) => 'var(--era-' + id + ')';
const weeks = (a, b) => Math.round((ms(b) - ms(a)) / (7 * 864e5));
const logo = (s, cls = 'tl-logo') =>
  '<span class="' + cls + '">' + (s.logo ? '<img loading="lazy" decoding="async" src="' + e(s.logo) + '" alt="">' : '<span class="set-code">' + e(s.code || s.name.slice(0, 3)) + '</span>') + '</span>';
const cardsLine = (s) =>
  s.cards?.official
    ? f(s.cards.official) + (s.cards.total > s.cards.official ? ' + ' + f(s.cards.total - s.cards.official) : '') + ' ' + plural(s.cards.total || s.cards.official, ['karta', 'karty', 'karet'], ['card', 'cards'])
    : '';
const searchText = (x) => (x.name || tx(x.title)) + ' ' + (x.code || '') + ' ' + (x.kind ? kindName(x.kind) : laneName(x.lane)) + ' ' + (x.jp || []).map?.((j) => j.name).join(' ');

/* ---------- Query ---------- */
function resolveFocus(d, q) {
  if (q.rarity) return d.rarity_milestones?.[q.rarity] || null;
  if (q.product) return d.product_milestones?.[q.product] || null;
  if (!q.focus) return null;
  if (d.byId.has(q.focus)) return q.focus;
  return d.byCatalog.get(q.focus)?.id || null;
}
function pick(d, q, pokemonSets) {
  const view = VIEW_LANES[q.view] !== undefined || q.view === 'lines' ? q.view || 'all' : 'all';
  const zoom = ['eras', 'detail'].includes(q.zoom) ? q.zoom : 'years';
  const kinds = q.kinds ? new Set(q.kinds.split(',')) : new Set(zoom === 'detail' ? Object.keys(KINDS) : YEAR_KINDS);
  const lanes = q.lanes ? new Set(q.lanes.split(',')) : null;
  const sets = view === 'cards' ? [] : d.sets.filter((s) => (view !== 'products' || s.products) && (q.cat !== '1' || s.catalog) && (pokemonSets ? s.catalog?.some((c) => pokemonSets.has(c)) : kinds.has(s.kind)));
  const minor =
    view === 'cards' || pokemonSets || q.kinds || zoom === 'detail'
      ? []
      : d.sets.filter((s) => !kinds.has(s.kind) && (view !== 'products' || s.products) && (q.cat !== '1' || s.catalog));
  const milestones =
    view === 'sets' || pokemonSets ? [] : d.milestones.filter((m) => (!VIEW_LANES[view] || VIEW_LANES[view].includes(m.lane)) && (!lanes || lanes.has(m.lane)));
  return { view, zoom, kinds, lanes, sets, minor, milestones };
}

/* ---------- Page ---------- */
/** The switch between the TCG timeline and the Pokédex of the first 151 Pokémon. */
const modes = (q) =>
  '<div class="history-modes">' +
  segmented(
    [
      ['history', { mine: q.view === 'dex' ? undefined : q.mine }, t('Časová osa', 'Timeline'), q.view !== 'dex'],
      ['history', { view: 'dex' }, 'Pokédex 151', q.view === 'dex'],
    ],
    t('Historie', 'History'),
  ) +
  '</div>';
export async function historyView(q) {
  if (q.view === 'dex') return pokedexView(q, modes(q));
  const d = await historyData();
  const mine = q.mine === '1';
  const [owned, poke] = await Promise.all([
    mine ? api('sets').then((list) => new Map(list.map((s) => [s.id, s]))).catch(() => new Map()) : null,
    q.pokemon ? api('history/pokemon?' + new URLSearchParams({ q: q.pokemon })).catch(() => null) : null,
  ]);
  const pokemonSets = poke ? new Map(poke.sets.map((s) => [s.set, s])) : null;
  const sel = pick(d, q, pokemonSets);
  const ctx = { d, q, sel, owned, poke, pokemonSets, focus: resolveFocus(d, q) };
  return (
    '<div class="history" data-history>' +
    hero(ctx) +
    tools(ctx) +
    (poke ? pokemonPanel(ctx) : '') +
    (sel.view === 'lines' ? linesView(ctx) : sel.zoom === 'eras' ? erasView(ctx) : timeline(ctx)) +
    '<p class="fineprint history-foot">' +
    t(
      'Data edic: TCGdex (MIT). Data vydání jsou ověřená proti Bulbapedii, pokemon-tcg-data a Pokémon Press, texty jsou vlastní. Stav dat ',
      'Set data: TCGdex (MIT). Release dates are checked against Bulbapedia, pokemon-tcg-data and Pokémon Press; texts are our own. Data as of ',
    ) +
    e(when(d.sources.snapshot)) +
    '. ' +
    t('Neoficiální fanouškovská aplikace.', 'Unofficial fan app.') +
    '</p></div>'
  );
}

function hero({ d, q, owned, sel }) {
  const years = new Date().getUTCFullYear() - 1996;
  const last = d.sets.filter((s) => s.kind !== 'announced').at(-1);
  const stat = (value, caption) => '<div class="glass-stat"><b>' + value + '</b><span>' + caption + '</span></div>';
  let mineLine = '';
  if (owned) {
    const have = d.sets.filter((s) => s.catalog?.some((c) => owned.get(c)?.owned > 0));
    mineLine = have.length
      ? '<div class="history-mine"><span>' +
        icon('binder', 16) +
        t('Tvoje sbírka: ', 'Your collection: ') +
        '<b>' +
        e(have[0].date.slice(0, 4) + '–' + have.at(-1).date.slice(0, 4)) +
        '</b> · ' +
        f(have.length) +
        ' ' +
        plural(have.length, ['edice', 'edice', 'edic'], ['set', 'sets']) +
        ' · ' +
        t('nejstarší ', 'oldest ') +
        e(have[0].name) +
        '</span>' +
        action('history-locate', label('right', t('Přejít na nejstarší', 'Go to the oldest'), 16), 'btn btn-glass btn-sm', 'data-id="' + e(have[0].id) + '"') +
        '</div>'
      : '<div class="history-mine"><span>' + icon('binder', 16) + t('Ve sbírce zatím nemáš žádnou kartu.', 'Your collection has no cards yet.') + '</span></div>';
  }
  return (
    '<section class="history-hero night on-dark">' +
    modes(q) +
    '<div class="history-hero-top"><div class="history-title"><span class="eyebrow">Pokémon TCG · 1996–' +
    e(last.date.slice(0, 4)) +
    '</span><h1>' +
    t('Časová osa', 'Timeline') +
    '</h1><p>' +
    t('Edice, mechaniky, rarity a balení na jedné ose. Klepni na éru nebo táhni po pruhu.', 'Sets, mechanics, rarities and products on one timeline. Tap an era or drag along the strip.') +
    '</p></div><div class="history-stats">' +
    stat(f(d.stats.sets), plural(d.stats.sets, ['edice', 'edice', 'edic'], ['sets', 'sets'])) +
    stat(f(d.stats.cards_total), t('karet', 'cards')) +
    stat(f(d.stats.milestones), t('milníků', 'milestones')) +
    stat(f(years), plural(years, ['rok', 'roky', 'let'], ['year', 'years'])) +
    '</div></div>' +
    strip(d, sel, owned) +
    mineLine +
    '</section>'
  );
}

function strip(d, sel, owned) {
  const today = new Date().toISOString().slice(0, 10);
  const segs = d.eras
    .map((x) => {
      const days = Math.max(30, (ms(x.to || today) - ms(x.from)) / 864e5);
      const count = d.sets.filter((s) => s.era === x.id && s.kind !== 'announced').length;
      const name = tx(x.title) + ', ' + x.from.slice(0, 4) + '–' + (x.to ? x.to.slice(0, 4) : t('dnes', 'today')) + (count ? ', ' + f(count) + ' ' + plural(count, ['edice', 'edice', 'edic'], ['set', 'sets']) : '');
      // data-long: three or more letters need a wider segment before the label shows (app.css).
      return action('history-era', '<span>' + SHORT[x.id] + '</span>', 'era-seg', 'data-era="' + x.id + '"' + (SHORT[x.id].length > 2 ? ' data-long' : '') + ' style="flex:' + days.toFixed(0) + ' 1 0;--era-c:' + eraVar(x.id) + '" aria-label="' + e(name) + '" title="' + e(name) + '"');
    })
    .join('');
  const ticks = d.sets
    .filter((s) => s.kind !== 'subset')
    .map((s) => {
      const h = Math.max(18, Math.min(100, Math.sqrt(s.cards?.total || 30) * 6.5));
      const mine = owned && s.catalog?.some((c) => owned.get(c)?.owned > 0);
      return '<i class="' + (s.kind === 'announced' ? 'is-announced' : YEAR_KINDS.includes(s.kind) ? '' : 'is-minor') + (mine ? ' is-mine' : '') + '" style="left:' + pos(d, s.date) + ';height:' + h.toFixed(0) + '%"></i>';
    })
    .join('');
  const marks = d.milestones
    .filter((m) => !sel.lanes || sel.lanes.has(m.lane))
    .map((m) => '<i data-lane="' + m.lane + '" style="left:' + pos(d, m.date) + '"></i>')
    .join('');
  // "Today" sits on the axis under its dashed line, not over the set ticks; a year less than
  // 2.5 years before it gives way on a phone (app.css .near-today).
  const axis =
    ['1996-10-20', '2000', '2005', '2010', '2015', '2020', '2025']
      .map((y) => {
        const day = y.length === 4 ? y + '-01-01' : y;
        const near = ms(today) - ms(day) < 2.5 * 365 * 864e5;
        return '<span' + (near ? ' class="near-today"' : '') + ' style="left:' + pos(d, day) + '">' + y.slice(0, 4) + '</span>';
      })
      .join('') +
    '<span class="era-axis-today" style="left:' +
    pos(d, today) +
    '">' +
    t('Dnes', 'Today') +
    '</span>';
  return (
    '<div class="era-strip" data-strip role="group" aria-label="' +
    t('Éry Pokémon TCG', 'Pokémon TCG eras') +
    '"><div class="era-marks" aria-hidden="true">' +
    marks +
    '</div><div class="era-bar">' +
    segs +
    '</div><div class="era-ticks" aria-hidden="true">' +
    ticks +
    '<span class="era-today" style="left:' +
    pos(d, today) +
    '"></span></div><div class="era-axis" aria-hidden="true">' +
    axis +
    '</div><span class="era-window" aria-hidden="true"></span></div>'
  );
}

function tools({ d, q, sel }) {
  const base = { view: q.view, zoom: q.zoom, mine: q.mine, kinds: q.kinds, lanes: q.lanes, cat: q.cat, jp: q.jp };
  const views = [
    ['all', t('Vše', 'All')],
    ['sets', t('Edice', 'Expansions')],
    ['cards', t('Karty', 'Cards')],
    ['products', t('Produkty', 'Products')],
    ['lines', t('Linie', 'Lines')],
  ].map(([v, text]) => ['history', { ...base, view: v === 'all' ? undefined : v, focus: undefined }, text, sel.view === v]);
  const zooms = [
    ['eras', t('Éry', 'Eras')],
    ['years', t('Roky', 'Years')],
    ['detail', t('Detail', 'Detail')],
  ].map(([z, text]) => ['history', { ...base, zoom: z === 'years' ? undefined : z, kinds: undefined, focus: undefined }, text, sel.zoom === z]);
  const filters = [q.kinds, q.lanes, q.cat, jpOn() && q.jp].filter(Boolean).length;
  const pills = [];
  const drop = (key) => anchor('history', { ...base, [key]: undefined }, '<span>', 'pill-link removable');
  if (q.kinds) pills.push(drop('kinds').replace('<span>', '<span>' + e(q.kinds.split(',').map((k) => (KINDS[k] ? kindName(k) : k)).join(', ')) + '</span>' + icon('x', 14)));
  if (q.lanes) pills.push(drop('lanes').replace('<span>', '<span>' + e(q.lanes.split(',').map((l) => (LANES[l] ? laneName(l) : l)).join(', ')) + '</span>' + icon('x', 14)));
  if (q.cat) pills.push(drop('cat').replace('<span>', '<span>' + t('Jen v katalogu', 'In catalogue only') + '</span>' + icon('x', 14)));
  if (q.jp && jpOn()) pills.push(drop('jp').replace('<span>', '<span>' + t('Japonské originály', 'Japanese originals') + '</span>' + icon('x', 14)));
  return (
    '<div class="history-tools"><div class="toolbar"><label class="searchbox">' +
    icon('search', 18) +
    '<input class="input" id="history-q" type="search" autocomplete="off" enterkeyhint="search" value="' +
    e(q.find || '') +
    '" placeholder="' +
    t('Edice, mechanika, rarita nebo Pokémon', 'Set, mechanic, rarity or Pokémon') +
    '" aria-label="' +
    t('Hledat v historii', 'Search the history') +
    '"></label>' +
    action('history-filters', icon('sliders', 18) + '<span class="hide-sm">' + t('Filtry', 'Filters') + '</span>' + (filters ? '<b class="badge">' + filters + '</b>' : ''), 'btn btn-secondary', 'aria-haspopup="dialog"') +
    anchor('history', { ...base, mine: q.mine ? undefined : 1 }, icon('check', 18) + '<span>' + t('Moje', 'Mine') + '</span>', 'btn ' + (q.mine ? 'btn-soft' : 'btn-secondary'), 'aria-pressed="' + !!q.mine + '"') +
    '</div><div class="history-switch">' +
    segmented(views, t('Pohled', 'View')) +
    (sel.view === 'lines' ? '' : segmented(zooms, t('Přiblížení', 'Zoom'))) +
    '</div>' +
    (pills.length ? '<div class="chip-scroll history-pills">' + pills.join('') + '</div>' : '') +
    '<div class="history-find" id="history-find" aria-live="polite"></div></div>'
  );
}

function pokemonPanel({ d, q, poke }) {
  const base = { view: q.view, zoom: q.zoom, mine: q.mine };
  const clear = anchor('history', base, label('x', t('Zrušit', 'Clear'), 16), 'btn btn-ghost btn-sm');
  if (!poke.total)
    return '<section class="panel history-poke">' + empty(t('Pokémona jsme v katalogu nenašli', 'No such Pokémon in the catalogue'), t('Zkus anglický název, například Umbreon nebo Charizard.', 'Try the English name, for example Umbreon or Charizard.'), clear, 'search') + '</section>';
  const sets = poke.sets.map((p) => ({ p, s: d.byCatalog.get(p.set) })).filter((x) => x.s).sort((a, b) => a.s.date.localeCompare(b.s.date));
  const first = sets[0];
  return (
    '<section class="panel history-poke"><div class="history-poke-head"><span class="row-thumb">' +
    photo(first.p.first) +
    '</span><div class="row-main"><span class="eyebrow">' +
    t('Pokémon na ose', 'Pokémon on the timeline') +
    '</span><h2>' +
    e(poke.q) +
    '</h2><p class="row-sub">' +
    f(poke.total) +
    ' ' +
    plural(poke.total, ['karta', 'karty', 'karet'], ['card', 'cards']) +
    ' · ' +
    f(sets.length) +
    ' ' +
    plural(sets.length, ['edice', 'edice', 'edic'], ['set', 'sets']) +
    ' · ' +
    t('poprvé ', 'first in ') +
    e(first.s.name) +
    ' (' +
    e(first.s.date.slice(0, 4)) +
    ')</p></div>' +
    clear +
    '</div><p class="fineprint">' +
    t('Podle názvů karet v katalogu Rarityfolia, včetně variant ex, V, Dark a dalších.', 'By card names in the Rarityfolio catalogue, including ex, V, Dark and other variants.') +
    '</p></section>'
  );
}

/* ---------- Timeline ---------- */
function setCard(ctx, s) {
  const { owned, pokemonSets, q } = ctx;
  const mine = owned && s.catalog ? s.catalog.reduce((a, c) => ({ owned: a.owned + (owned.get(c)?.owned || 0), total: a.total + (owned.get(c)?.total || 0) }), { owned: 0, total: 0 }) : null;
  const poke = pokemonSets && s.catalog?.map((c) => pokemonSets.get(c)).find(Boolean);
  const tags = (s.introduces || [])
    .map((id) => ctx.d.byId.get(id))
    .filter((m) => m && !['company', 'rule', 'format'].includes(m.lane))
    .slice(0, 3)
    .map((m) => '<span class="mini-chip" data-lane="' + m.lane + '">' + e(tx(m.title)) + '</span>')
    .join('');
  const jp = q.jp && jpOn() && s.jp?.length ? '<span class="tl-jp">JP ' + e(s.jp.map((j) => j.name).join(' + ')) + ' · ' + e(when(s.jp[0].date)) + (s.jp[0].date < s.date ? ' · ' + t('o ', '') + f(weeks(s.jp[0].date, s.date)) + ' ' + t('týdnů dříve', 'weeks earlier') : '') + '</span>' : '';
  const products =
    q.view === 'products' && s.products
      ? '<span class="tl-products">' +
        Object.entries(s.products.kinds)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 4)
          .map(([k, n]) => '<span class="mini-chip">' + e(k) + ' ' + f(n) + '</span>')
          .join('') +
        '</span>'
      : '';
  const sub = poke ? f(poke.count) + ' × ' + e(q.pokemon) : s.kind === 'main' ? cardsLine(s) : kindName(s.kind) + (cardsLine(s) ? ' · ' + cardsLine(s) : '');
  const dim = mine && !mine.owned;
  return (
    '<li class="tl-item is-set kind-' + s.kind + (dim ? ' is-dim' : '') + '" data-col="1" data-id="' + e(s.id) + '" data-text="' + e(searchText(s).toLowerCase()) + '" style="--era-c:' + eraVar(s.era) + '">' +
    '<button type="button" class="tl-card" data-action="history-open" data-id="' + e(s.id) + '" aria-haspopup="dialog">' +
    (poke ? '<span class="tl-logo tl-pokecard">' + photo(poke.first) + '</span>' : logo(s)) +
    '<span class="tl-body"><span class="tl-when">' + timeTag(s) + (s.code ? '<span>' + e(s.code) + '</span>' : '') + (s.kind === 'announced' ? '<span class="tl-flag">' + t('Ohlášeno', 'Announced') + '</span>' : '') + '</span>' +
    '<b class="tl-title">' + e(s.name) + '</b><span class="tl-sub">' + sub + '</span>' + jp + products +
    (tags ? '<span class="tl-tags">' + tags + '</span>' : '') +
    '</span>' +
    (mine?.total ? ring(mine.owned, mine.total, 44, s.name) : '') +
    '</button></li>'
  );
}
function milestoneCard(m) {
  const thumbs = (m.examples || []).slice(0, 3).map((c) => '<span class="tl-thumb">' + photo(c) + '</span>').join('');
  return (
    '<li class="tl-item is-milestone" data-col="2" data-lane="' + m.lane + '" data-id="' + e(m.id) + '" data-text="' + e(searchText(m).toLowerCase()) + '">' +
    '<button type="button" class="tl-card" data-action="history-open" data-id="' + e(m.id) + '" aria-haspopup="dialog">' +
    '<span class="tl-icon">' + icon(LANES[m.lane][0], 18) + '</span>' +
    '<span class="tl-body"><span class="tl-when"><span class="tl-lane">' + e(laneName(m.lane)) + '</span>' + timeTag(m) + '</span>' +
    '<b class="tl-title">' + e(tx(m.title)) + '</b><span class="tl-sub tl-clamp">' + e(tx(m.summary)) + '</span></span>' +
    (thumbs ? '<span class="tl-thumbs" aria-hidden="true">' + thumbs + '</span>' : '') +
    '</button></li>'
  );
}
function eraHead(d, x) {
  const count = d.sets.filter((s) => s.era === x.id && s.kind !== 'announced').length;
  return (
    '<li class="tl-era" id="era-' + x.id + '" style="--era-c:' + eraVar(x.id) + '"><span class="eyebrow">' +
    e(x.from.slice(0, 4) + '–' + (x.to ? x.to.slice(0, 4) : t('dnes', 'today'))) +
    ' · ' +
    e(d.publishers.find((p) => p.id === x.publisher)?.name || '') +
    '</span><h2>' +
    e(tx(x.title)) +
    '</h2><p>' +
    e(tx(x.blurb)) +
    '</p>' +
    (count ? '<span class="tl-era-count">' + f(count) + ' ' + plural(count, ['edice', 'edice', 'edic'], ['set', 'sets']) + '</span>' : '') +
    '</li>'
  );
}
function timeline(ctx) {
  const { d, q, sel } = ctx;
  const items = [...sel.sets.map((s) => ({ x: s, set: true })), ...sel.milestones.map((m) => ({ x: m, set: false }))].sort(
    (a, b) => ms(a.x.date) - ms(b.x.date) || (a.set === b.set ? 0 : a.set ? -1 : 1),
  );
  if (!items.length)
    return empty(t('Výběru nic neodpovídá', 'Nothing matches this selection'), t('Zkus jiný pohled nebo zruš filtry.', 'Try another view or clear the filters.'), anchor('history', {}, t('Celá historie', 'Whole history'), 'btn btn-secondary'), 'clock');
  const minorByYear = new Map();
  for (const s of sel.minor) minorByYear.set(s.date.slice(0, 4), (minorByYear.get(s.date.slice(0, 4)) || 0) + 1);
  let html = '',
    era = null,
    year = null,
    open = false;
  const closeBlock = () => {
    if (!open) return;
    const n = minorByYear.get(year);
    html +=
      (n && !closeBlock.more?.has(year)
        ? '<li class="tl-more">' + anchor('history', { ...q, zoom: 'detail', y: year, focus: undefined }, '<span>+' + f(n) + ' ' + t('dalších vydání', 'more releases') + '</span>' + icon('right', 14), 'pill-link') + '</li>'
        : '') + '</ol></li>';
    if (n) (closeBlock.more ||= new Set()).add(year);
    open = false;
  };
  for (const { x, set } of items) {
    const y = x.date.slice(0, 4);
    const at = eraAt(d, x.date);
    if (at.id !== era) {
      closeBlock();
      html += eraHead(d, at);
      era = at.id;
      year = null;
    }
    if (y !== year) {
      closeBlock();
      html += '<li class="tl-block" id="y-' + y + '" data-year="' + y + '"><h3 class="tl-year"><span>' + y + '</span></h3><ol class="tl-items">';
      year = y;
      open = true;
    }
    html += set ? setCard(ctx, x) : milestoneCard(x);
  }
  closeBlock();
  return '<ol class="tl' + (sel.view === 'sets' || sel.view === 'cards' || ctx.pokemonSets ? ' is-single' : '') + '" data-timeline>' + html + '</ol>';
}

/* ---------- Eras ---------- */
function erasView({ d, q }) {
  return (
    '<div class="era-grid">' +
    d.eras
      .map((x) => {
        const sets = d.sets.filter((s) => s.era === x.id && s.kind !== 'announced');
        const main = sets.filter((s) => s.kind === 'main' || s.kind === 'special');
        const from = ms(x.from),
          to = ms(x.to || new Date().toISOString().slice(0, 10));
        const all = d.milestones.filter((m) => m.date >= x.from && (!x.to || m.date.slice(0, 10) <= x.to));
        const intro = all.filter((m) => m.lane !== 'company');
        return anchor(
          'history',
          { era: x.id, mine: q.mine },
          '<span class="eyebrow">' + e(x.from.slice(0, 4) + '–' + (x.to ? x.to.slice(0, 4) : t('dnes', 'today'))) + '</span><h2>' + e(tx(x.title)) + '</h2><p>' + e(tx(x.blurb)) + '</p>' +
            '<span class="era-card-ticks" aria-hidden="true">' + sets.map((s) => '<i style="left:' + (((ms(s.date) - from) / Math.max(1, to - from)) * 100).toFixed(1) + '%"></i>').join('') + '</span>' +
            '<span class="era-card-meta">' + f(main.length) + ' ' + plural(main.length, ['edice', 'edice', 'edic'], ['set', 'sets']) + ' · ' + f(all.length) + ' ' + plural(all.length, ['milník', 'milníky', 'milníků'], ['milestone', 'milestones']) + '</span>' +
            '<span class="tl-tags">' + intro.slice(0, 4).map((m) => '<span class="mini-chip" data-lane="' + m.lane + '">' + e(tx(m.title)) + '</span>').join('') + '</span>',
          'era-card',
          'style="--era-c:' + eraVar(x.id) + '"',
        );
      })
      .join('') +
    '</div>'
  );
}

/* ---------- Lines ---------- */
function linesView({ d, q, focus }) {
  const lanes = q.lanes ? new Set(q.lanes.split(',')) : null;
  const threads = d.threads.filter((th) => !lanes || lanes.has(th.lane) || th.lane === 'set');
  const focusThread = q.thread || (focus && d.links.get(focus)?.[0]?.thread.id);
  return (
    '<div class="history-lines">' +
    threads
      .map((th) => {
        const nodes = th.nodes.map((n) => ({ n, x: d.byId.get(n.ref) })).filter((v) => v.x);
        const first = nodes[0].x.date,
          last = nodes.at(-1).x.date;
        const lane = th.lane === 'set' ? 'set' : th.lane;
        return (
          '<article class="thread panel' + (th.id === focusThread ? ' is-focus' : '') + '" id="thread-' + th.id + '" data-lane="' + lane + '"><header class="thread-head"><span class="tl-icon">' + icon(LANES[lane][0], 18) + '</span><div><h2>' + e(tx(th.title)) + '</h2><p class="fineprint">' + e(first.slice(0, 4) + '–' + last.slice(0, 4)) + ' · ' + f(nodes.length) + ' ' + plural(nodes.length, ['krok', 'kroky', 'kroků'], ['step', 'steps']) + '</p></div></header>' +
          '<div class="thread-axis" aria-hidden="true"><span class="thread-span" style="left:' + pos(d, first) + ';right:calc(100% - ' + pos(d, last) + ')"></span>' + nodes.map(({ x }) => '<i style="left:' + pos(d, x.date) + '"></i>').join('') + '</div>' +
          '<ol class="thread-track">' +
          nodes
            .map(({ n, x }, i) => {
              const isSet = !!x.kind;
              return (
                '<li class="thread-node' + (x.id === focus ? ' is-focus' : '') + '">' +
                (i ? '<span class="thread-rel">' + e(relName(n.relation)) + '</span>' : '') +
                '<button type="button" class="thread-card" data-action="history-open" data-id="' + e(x.id) + '" aria-haspopup="dialog">' +
                (isSet ? logo(x, 'thread-logo') : '<span class="tl-icon" data-lane="' + x.lane + '">' + icon(LANES[x.lane][0], 16) + '</span>') +
                '<span class="tl-when">' + timeTag(x) + '</span><b>' + e(isSet ? x.name : tx(x.title)) + '</b></button></li>'
              );
            })
            .join('') +
          '</ol></article>'
        );
      })
      .join('') +
    '</div>'
  );
}

/* ---------- Detail sheet ---------- */
function rowButton(d, id, extra = '') {
  const x = d.byId.get(id);
  if (!x) return '';
  const isSet = !!x.kind;
  return action(
    'history-open',
    (isSet ? '<span class="set-thumb">' + logo(x, 'set-logo') + '</span>' : '<span class="row-icon" data-lane="' + x.lane + '">' + icon(LANES[x.lane][0], 18) + '</span>') +
      '<span class="row-main"><span class="row-title">' + e(isSet ? x.name : tx(x.title)) + '</span><span class="row-sub">' + e(dateOf(x)) + ' · ' + e(isSet ? kindName(x.kind) : laneName(x.lane)) + extra + '</span></span>' + icon('right', 18),
    'row',
    'data-id="' + e(id) + '"',
  );
}
function relations(d, id) {
  const list = d.links.get(id) || [];
  if (!list.length) return '';
  return (
    '<section class="hd-section"><h3>' + t('Co na co navazuje', 'What follows what') + '</h3>' +
    list
      .map(
        (l) =>
          '<div class="hd-thread"><span class="eyebrow">' + e(tx(l.thread.title)) + '</span>' +
          (l.prev ? rowButton(d, l.prev.ref, ' · ' + t('předchozí', 'before')) : '') +
          (l.next ? rowButton(d, l.next.ref, ' · ' + relName(l.nextRelation)) : '') +
          anchor('history', { view: 'lines', thread: l.thread.id }, label('map', t('Celá linie', 'Whole line'), 16), 'link-more') +
          '</div>',
      )
      .join('') +
    '</section>'
  );
}
function sources(list) {
  return list?.length ? '<p class="fineprint hd-sources">' + t('Zdroje: ', 'Sources: ') + list.map((s) => source(s, new URL(s).hostname.replace(/^www\./, ''))).join(' ') + '</p>' : '';
}
function statusChip(x) {
  const s = STATUS[x.status];
  return s ? '<span class="chip ' + s[2] + '">' + t(s[0], s[1]) + '</span>' : '';
}
async function setDetail(d, s) {
  let mine = '';
  if (s.catalog?.length && !s.extra) {
    const list = await api('sets').catch(() => []);
    const rows = list.filter((x) => s.catalog.includes(x.id));
    const o = rows.reduce((n, x) => n + x.owned, 0),
      total = rows.reduce((n, x) => n + x.total, 0);
    if (total) mine = '<div class="hd-mine">' + ring(o, total, 56, t('Nasbíráno', 'Collected')) + '<span><b>' + f(o) + ' / ' + f(total) + '</b>' + t('karet ve tvé sbírce', 'cards in your collection') + '</span></div>';
  }
  const parent = s.parent && d.byId.get(s.parent);
  const children = d.sets.filter((x) => x.parent === s.id);
  // Japanese originals show only while Japanese cards are on (Profile → Settings).
  const jp = (jpOn() ? s.jp || [] : [])
    .map(
      (j) =>
        '<div class="row"><span class="row-icon"><b class="jp-mark">JP</b></span><span class="row-main"><span class="row-title">' + e(j.name || j.name_ja) + '</span><span class="row-sub">' + e(j.name_ja) + ' · ' + e(when(j.date)) +
        (j.date && j.date < s.date ? ' · ' + f(weeks(j.date, s.date)) + ' ' + t('týdnů před EN', 'weeks before EN') : '') +
        '</span></span><span class="chip">' + e({ direct: t('přímý originál', 'direct'), merged: t('sloučeno', 'merged'), split: t('rozděleno', 'split'), part: j.share ? j.share : t('část', 'part') }[j.relation] || j.relation) + '</span></div>',
    )
    .join('');
  const intro = (s.introduces || []).map((id) => rowButton(d, id)).join('');
  const products = s.products
    ? '<section class="hd-section"><h3>' + t('Balení', 'Sealed products') + ' <span class="muted">' + f(s.products.total) + '</span></h3><div class="chip-row">' +
      Object.entries(s.products.kinds)
        .sort((a, b) => b[1] - a[1])
        .map(([k, n]) => (d.product_milestones?.[k] ? action('history-open', e(k) + ' · ' + f(n), 'chip', 'data-id="' + e(d.product_milestones[k]) + '"') : '<span class="chip">' + e(k) + ' · ' + f(n) + '</span>'))
        .join('') +
      '</div>' + anchor('products', {}, '<span>' + t('Otevřít Produkty', 'Open Products') + '</span>' + icon('right', 16), 'link-more') + '</section>'
    : '';
  const era = d.era.get(s.era);
  return (
    '<div class="history-detail" style="--era-c:' + eraVar(s.era) + '"><div class="hd-head">' + logo(s, 'set-logo hd-logo') + '<div><span class="eyebrow">' + e(tx(era?.title)) + ' · ' + e(kindName(s.kind)) + '</span><p class="hd-date">' + timeTag(s) + '</p></div></div>' +
    '<div class="chip-row">' + (s.code ? '<span class="chip">' + e(s.code) + '</span>' : '') + (cardsLine(s) ? '<span class="chip">' + cardsLine(s) + '</span>' : '') + statusChip(s) + '</div>' +
    (s.alt_dates?.length && s.status !== 'verified' ? '<div class="notice">' + icon('info', 18) + '<span>' + t('Další uváděná data: ', 'Other reported dates: ') + e(s.alt_dates.map((x) => when(x)).join(', ')) + '</span></div>' : '') +
    (s.note ? '<p class="hd-note">' + e(tx(s.note)) + '</p>' : '') +
    mine +
    (parent ? '<section class="hd-section"><h3>' + t('Součást edice', 'Part of') + '</h3>' + rowButton(d, parent.id) + '</section>' : '') +
    (children.length ? '<section class="hd-section"><h3>' + t('Podedice', 'Subsets') + '</h3>' + children.map((c) => rowButton(d, c.id)).join('') + '</section>' : '') +
    (jp ? '<section class="hd-section"><h3>' + t('Japonský originál', 'Japanese original') + '</h3>' + jp + '</section>' : '') +
    (intro ? '<section class="hd-section"><h3>' + t('Co edice přinesla', 'What the set introduced') + '</h3>' + intro + '</section>' : '') +
    relations(d, s.id) +
    products +
    sources(s.sources) +
    '<div class="sheet-foot">' +
    action('history-locate', label('clock', t('Na ose', 'On the timeline')), 'btn btn-secondary', 'data-id="' + e(s.id) + '"') +
    (s.catalog?.length ? anchor('cards', { set: s.catalog[0] }, label('layers', t('Otevřít edici', 'Open set')), 'btn btn-primary') : '') +
    '</div></div>'
  );
}
function milestoneDetail(d, m) {
  const set = m.set && d.byId.get(m.set);
  const ended = m.ended && (m.ended.set ? d.byId.get(m.ended.set) : null);
  const examples = (m.examples || [])
    .map((c) => anchor('card', { id: c.id }, '<span class="hd-card-art">' + photo(c) + '</span><span class="hd-card-name">' + e(c.name) + '</span>', 'hd-card'))
    .join('');
  return (
    '<div class="history-detail" data-lane="' + m.lane + '"><div class="hd-head"><span class="tl-icon hd-icon">' + icon(LANES[m.lane][0], 22) + '</span><div><span class="eyebrow">' + e(laneName(m.lane)) + '</span><p class="hd-date">' + timeTag(m) + (m.jp?.date ? ' · JP ' + e(when(m.jp.date)) + (m.jp.set ? ' (' + e(m.jp.set) + ')' : '') : '') + '</p></div></div>' +
    '<p class="hd-summary">' + e(tx(m.summary)) + '</p>' +
    (m.note ? '<p class="hd-note">' + e(tx(m.note)) + '</p>' : '') +
    (m.status !== 'verified' ? '<div class="chip-row">' + statusChip(m) + '</div>' : '') +
    (set ? '<section class="hd-section"><h3>' + t('Poprvé v edici', 'First in') + '</h3>' + rowButton(d, set.id) + '</section>' : '') +
    (ended ? '<section class="hd-section"><h3>' + t('Naposledy', 'Last') + '</h3>' + rowButton(d, ended.id) + '</section>' : m.ended?.date ? '<p class="hd-note">' + t('Naposledy ', 'Last ') + e(when(m.ended.date)) + '</p>' : '') +
    (examples ? '<section class="hd-section"><h3>' + t('Ukázky z katalogu', 'Examples from the catalogue') + '</h3><div class="hd-cards">' + examples + '</div></section>' : '') +
    relations(d, m.id) +
    sources(m.sources) +
    '<div class="sheet-foot">' + action('history-locate', label('clock', t('Na ose', 'On the timeline')), 'btn btn-secondary', 'data-id="' + e(m.id) + '"') + '</div></div>'
  );
}
async function openNode(id) {
  const d = await historyData();
  const x = d.byId.get(id);
  if (!x) return;
  const html = x.kind ? await setDetail(d, x) : milestoneDetail(d, x);
  modal(html, { title: x.kind ? x.name : tx(x.title) });
  select(d, id);
  const { name, q } = route();
  if (name === 'history' && q.focus !== id) history.replaceState(null, '', href('history', { ...q, focus: id, rarity: undefined, product: undefined }));
}
/** Marks the node and its neighbours along every thread on the timeline. */
function select(d, id) {
  for (const el of document.querySelectorAll('.tl-item.is-selected, .tl-item.is-linked')) el.classList.remove('is-selected', 'is-linked');
  const near = new Set((d.links.get(id) || []).flatMap((l) => [l.prev?.ref, l.next?.ref]).filter(Boolean));
  for (const el of document.querySelectorAll('.tl-item[data-id]')) {
    if (el.dataset.id === id) el.classList.add('is-selected');
    else if (near.has(el.dataset.id)) el.classList.add('is-linked');
  }
}
function locate(id) {
  close();
  const el = document.querySelector('.tl-item[data-id="' + CSS.escape(id) + '"], .thread-node .thread-card[data-id="' + CSS.escape(id) + '"]');
  if (!el) {
    location.hash = href('history', { view: undefined, zoom: data?.byId.get(id)?.kind && !YEAR_KINDS.includes(data.byId.get(id).kind) ? 'detail' : undefined, focus: id });
    return;
  }
  el.scrollIntoView({ block: 'center', behavior: reduced() ? 'auto' : 'smooth' });
  el.classList.remove('is-pulse');
  void el.offsetWidth;
  el.classList.add('is-pulse');
}
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------- Filters ---------- */
function filtersSheet() {
  const { q } = route();
  const sel = pick(data, q, null);
  const box = (name, value, text, on) => '<label class="choice"><input type="checkbox" name="' + name + '" value="' + e(value) + '"' + (on ? ' checked' : '') + '><span>' + text + '</span></label>';
  modal(
    '<form data-form="history-filters" class="form-grid"><fieldset class="history-checks choice-group"><legend>' + t('Typy vydání', 'Release types') + '</legend>' +
      Object.keys(KINDS).map((k) => box('kind', k, e(kindName(k)), sel.kinds.has(k))).join('') +
      '</fieldset><fieldset class="history-checks choice-group"><legend>' + t('Milníky', 'Milestones') + '</legend>' +
      Object.keys(LANES).filter((l) => l !== 'set').map((l) => box('lane', l, icon(LANES[l][0], 16) + e(laneName(l)), !sel.lanes || sel.lanes.has(l))).join('') +
      '</fieldset><fieldset class="history-checks choice-group"><legend>' + t('Zobrazení', 'Display') + '</legend>' +
      box('cat', '1', t('Jen edice v katalogu', 'Catalogue sets only'), q.cat === '1') +
      (jpOn() ? box('jp', '1', t('Japonské originály u edic', 'Japanese originals on sets'), q.jp === '1') : '') +
      '</fieldset><div class="sheet-foot">' + anchor('history', { view: q.view, zoom: q.zoom, mine: q.mine }, t('Obnovit', 'Reset'), 'btn btn-secondary') + '<button class="btn btn-primary">' + t('Použít', 'Apply') + '</button></div></form>',
    { title: t('Filtry historie', 'History filters') },
  );
}
function applyFilters(form) {
  const { q } = route();
  const fd = new FormData(form);
  const zoom = ['eras', 'detail'].includes(q.zoom) ? q.zoom : 'years';
  const def = zoom === 'detail' ? Object.keys(KINDS) : YEAR_KINDS;
  const kinds = fd.getAll('kind');
  const lanes = fd.getAll('lane');
  const all = Object.keys(LANES).filter((l) => l !== 'set');
  const next = {
    ...q,
    kinds: kinds.length && (kinds.length !== def.length || kinds.some((k) => !def.includes(k))) ? kinds.join(',') : undefined,
    lanes: lanes.length && lanes.length < all.length ? lanes.join(',') : undefined,
    cat: fd.get('cat') ? '1' : undefined,
    jp: fd.get('jp') ? '1' : undefined,
    focus: undefined,
  };
  close();
  location.hash = href('history', next);
}

/* ---------- Search ---------- */
export function historyInput(el) {
  const dex = document.querySelector('[data-pokedex]');
  if (dex) return pokedexInput(el, dex);
  const needle = el.value.trim().toLowerCase();
  const root = document.querySelector('[data-history]');
  if (!root) return;
  const items = root.querySelectorAll('.tl-item[data-text], .era-card, .thread');
  let shown = 0;
  for (const it of items) {
    const text = it.dataset.text ?? it.textContent.toLowerCase();
    const hit = !needle || text.includes(needle);
    it.hidden = !hit;
    shown += hit;
  }
  for (const block of root.querySelectorAll('.tl-block')) block.hidden = !!needle && !block.querySelector('.tl-item:not([hidden])');
  root.classList.toggle('is-searching', !!needle);
  const out = root.querySelector('#history-find');
  if (out)
    out.innerHTML = needle
      ? '<span class="result-count"><b>' + f(shown) + '</b> ' + plural(shown, ['výsledek', 'výsledky', 'výsledků'], ['result', 'results']) + '</span>' +
        (needle.length >= 3 ? action('history-pokemon', label('search', t('Hledat Pokémona „', 'Find the Pokémon “') + e(el.value.trim()) + t('“ v kartách', '” in cards'), 16), 'btn btn-soft btn-sm', 'data-q="' + e(el.value.trim()) + '"') : '')
      : '';
  const { name, q } = route();
  if (name === 'history') history.replaceState(null, '', href('history', { ...q, find: el.value.trim() || undefined }));
}

/* ---------- Actions and forms (delegated from app.js) ---------- */
export const historyActions = {
  ...pokedexActions,
  'history-open': (btn) => openNode(btn.dataset.id),
  'history-locate': (btn) => locate(btn.dataset.id),
  'history-filters': () => filtersSheet(),
  'history-era': (btn) => {
    const el = document.getElementById('era-' + btn.dataset.era);
    if (el) return el.scrollIntoView({ block: 'start', behavior: reduced() ? 'auto' : 'smooth' });
    location.hash = href('history', { ...route().q, view: route().q.view === 'lines' ? undefined : route().q.view, zoom: undefined, era: btn.dataset.era, focus: undefined });
  },
  'history-pokemon': (btn) => {
    const { q } = route();
    location.hash = href('history', { view: q.view === 'cards' || q.view === 'lines' ? undefined : q.view, mine: q.mine, pokemon: btn.dataset.q });
  },
};
export const historyForms = { 'history-filters': (_b, form) => applyFilters(form) };

/* ---------- After render: scroll target, strip window, entry motion ---------- */
let teardown = () => {};
export function unmountHistory() { teardown(); }
export function mountHistory(main) {
  teardown();
  const dex = main.querySelector('[data-pokedex] #history-q');
  if (dex?.value) pokedexInput(dex, main.querySelector('[data-pokedex]'));
  const root = main.querySelector('[data-history]');
  if (!root || !data) return;
  const d = data;
  const { q } = route();
  const stripEl = root.querySelector('[data-strip]');
  const win = stripEl?.querySelector('.era-window');
  const blocks = [...root.querySelectorAll('.tl-block')];
  // Era window: the span of years currently on screen.
  let frame = 0;
  const sync = () => {
    frame = 0;
    if (!win || !blocks.length) return;
    const vis = blocks.filter((b) => {
      if (b.hidden) return false;
      const r = b.getBoundingClientRect();
      return r.bottom > 80 && r.top < innerHeight;
    });
    if (!vis.length) return win.classList.remove('is-on');
    const from = vis[0].dataset.year,
      to = vis.at(-1).dataset.year;
    win.style.left = pos(d, from + '-01-01');
    win.style.width = 'max(6px, calc(' + pos(d, Number(to) + 1 + '-01-01') + ' - ' + pos(d, from + '-01-01') + '))';
    win.classList.add('is-on');
  };
  const onScroll = () => (frame ||= requestAnimationFrame(sync));
  addEventListener('scroll', onScroll, { passive: true });
  addEventListener('resize', onScroll, { passive: true });
  // Drag along the strip to scrub through the years.
  let scrubbing = false;
  const scrub = (ev) => {
    const r = stripEl.getBoundingClientRect();
    const at = d.start + ((ev.clientX - r.left) / r.width) * (d.end - d.start);
    const year = new Date(at).getUTCFullYear();
    const target = blocks.find((b) => !b.hidden && Number(b.dataset.year) >= year) || blocks.at(-1);
    target?.scrollIntoView({ block: 'start' });
  };
  const down = (ev) => {
    if (!blocks.length || ev.button) return;
    scrubbing = true;
    stripEl.setPointerCapture?.(ev.pointerId);
  };
  const move = (ev) => scrubbing && ev.buttons && scrub(ev);
  const up = () => (scrubbing = false);
  stripEl?.addEventListener('pointerdown', down);
  stripEl?.addEventListener('pointermove', move);
  stripEl?.addEventListener('pointerup', up);
  // Entry motion: items rise in as they come into view.
  let io = null;
  if ('IntersectionObserver' in globalThis && !reduced()) {
    root.classList.add('history-anim');
    io = new IntersectionObserver(
      (entries) => {
        for (const en of entries)
          if (en.isIntersecting) {
            en.target.classList.add('is-in');
            io.unobserve(en.target);
          }
      },
      { rootMargin: '0px 0px -40px 0px' },
    );
    for (const el of root.querySelectorAll('.tl-item, .tl-era, .era-card, .thread')) io.observe(el);
  }
  teardown = () => {
    removeEventListener('scroll', onScroll);
    removeEventListener('resize', onScroll);
    if (frame) cancelAnimationFrame(frame);
    stripEl?.removeEventListener('pointerdown',down);
    stripEl?.removeEventListener('pointermove',move);
    stripEl?.removeEventListener('pointerup',up);
    io?.disconnect();
    teardown = () => {};
  };
  // Restore a search, then go to the requested place.
  const input = root.querySelector('#history-q');
  if (q.find && input) historyInput(input);
  const focus = resolveFocus(d, q);
  if ((q.rarity || q.product) && !focus) toast(t('Tahle položka zatím na ose není.', 'This item is not on the timeline yet.'));
  requestAnimationFrame(() => {
    let target = null;
    if (focus) {
      select(d, focus);
      target = root.querySelector('.tl-item[data-id="' + CSS.escape(focus) + '"], .thread-node.is-focus');
      if (!target && q.view !== 'lines' && !q.pokemon) {
        // The node is hidden by the current zoom or view: show it in Detail.
        const x = d.byId.get(focus);
        if (x) {
          history.replaceState(null, '', href('history', { mine: q.mine, zoom: x.kind && !YEAR_KINDS.includes(x.kind) ? 'detail' : undefined, focus }));
          dispatchEvent(new HashChangeEvent('hashchange'));
          return;
        }
      }
    } else if (q.thread) target = root.querySelector('#thread-' + CSS.escape(q.thread));
    else if (q.era) target = root.querySelector('#era-' + CSS.escape(q.era));
    else if (q.y) target = root.querySelector('#y-' + CSS.escape(q.y));
    if (target) {
      target.scrollIntoView({ block: focus ? 'center' : 'start' });
      if (focus) target.classList.add('is-pulse');
    }
    // Whatever is on screen after the jump is shown at once; the rest rises in on scroll.
    for (const el of root.querySelectorAll('.tl-item, .tl-era, .era-card, .thread')) {
      const r = el.getBoundingClientRect();
      if (r.top < innerHeight && r.bottom > 0) el.classList.add('is-in');
    }
    sync();
  });
}
