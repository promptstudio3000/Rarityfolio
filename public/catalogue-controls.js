// The filter bar of card lists (search · order · set · quick filters · all filters), the set picker and the filter sheet.
import { t, e, f, icon, select, field, anchor, href, route, state, modal, action, cardsWord, api, setSymbol } from './ui.js';
import { pickSheet } from './picker.js';
import { gameFilters, FILTER_KEYS, seriesName, seriesOrder } from './game-filters.js';

const filters = ['series', 'set', ...FILTER_KEYS, 'album'];
function selectedFilter(key, rows, value) {
  if (key !== 'rarity' || !value) return value || '';
  const normalized = value.trim().toLowerCase();
  return rows.find(([v]) => v.trim().toLowerCase() === normalized)?.[0] || value;
}
function filterName(k, value) {
  if (k === 'set') return state.opts.sets.find((s) => s.id === value)?.name || value;
  if (k === 'album') return state.opts.albums.find((a) => String(a.id) === value)?.name || value;
  // The game's own word for the value ("mythic" → Mýtická, "grass" → Tráva).
  const rows = gameFilters().find((x) => x.key === k)?.rows || [];
  const selected = selectedFilter(k, rows, value);
  return rows.find(([v]) => v === selected)?.[1] || value;
}
/** Default order: newest release first; owned cards group by series, then set (server/catalog.mjs). */
function sortChoices(mode) {
  const owned = mode === 'owned';
  return [
    ['', owned ? t('Série a edice', 'Series & sets') : t('Nejnovější vydání', 'Newest release')],
    ...(owned
      ? [
          ['newest', t('Nejnovější vydání', 'Newest release')],
          ['recent', t('Naposledy přidané', 'Recently added')],
        ]
      : []),
    ['oldest', t('Nejstarší vydání', 'Oldest release')],
    ['number', t('Číslo ↑', 'Number ↑')],
    ['number-desc', t('Číslo ↓', 'Number ↓')],
    ['az', t('Název A–Z', 'Name A–Z')],
    ['za', t('Název Z–A', 'Name Z–A')],
    ['copies', t('Nejvíc kusů', 'Most copies')],
    ['prints', t('Nejvíc tisků', 'Most printings')],
    // Market price (TCGplayer / Cardmarket), the same price the tiles and the collection value show.
    ['price-high', t('Nejvyšší cena', 'Highest price')],
    ['price-low', t('Nejnižší cena', 'Lowest price')],
    // Offers of Czech shops seen in the last 48 hours: for cards still to buy, not for owned ones.
    ...(owned ? [] : [['ask-low', t('Nejlevnější v českých obchodech', 'Cheapest in Czech shops')]]),
  ];
}
/** A set page states its set in the hero, so the set is not repeated as a chip there. */
const lockedSet = (name, q) => !!q.set && name !== 'collection' && name !== 'missing';
const implicit = (name, k, q) => k === 'set' && lockedSet(name, q);
/** Filters inside the filter sheet (series and set have their own picker). */
const sheetKeys = (name, q) => [...FILTER_KEYS, 'album', ...(name === 'collection' && q.mode === 'missing' ? ['mode'] : [])];

/** Binders the binder filter offers: those holding a card of the active game. */
const albumsHere = () => {
  const used = state.opts.albums_used;
  return used ? state.opts.albums.filter((a) => used.includes(a.id)) : state.opts.albums;
};
/** The binder filter, where the list is the collection and there is more than one binder to choose from. */
const albumFilter = (name, mode) =>
  name === 'collection' && mode === 'owned' && albumsHere().length > 1
    ? [{ key: 'album', caption: t('Album', 'Binder'), all: t('Všechna alba', 'All binders'), rows: albumsHere().map((a) => [String(a.id), a.name]), quick: true }]
    : [];
/** Filters of this list: the game's own (game-filters.js), then the binder. A single choice is no filter. */
const listFilters = (name, mode) => [...gameFilters(), ...albumFilter(name, mode)].filter((x) => x.rows.length > 1);
/** Quick filters of the bar. Each opens its own picker. */
const quickFilters = (name, mode) => listFilters(name, mode).filter((x) => x.quick);
const without = (q, ...keys) => Object.fromEntries(Object.entries(q).filter(([k]) => !keys.includes(k) && k !== 'page'));
/**
 * Missing lists the sets already started (server/catalog.mjs `started`); the chip says so and its
 * "remove" widens the list to every set. Once widened, the same chip narrows it back.
 */
function startedChip(name, q, started) {
  if (name !== 'missing' || q.set || q.series) return '';
  const text = t('Edice, které sbírám', 'Sets I collect');
  if (started)
    return (
      '<span class="pill-link filter-chip is-on"><span>' +
      text +
      '</span>' +
      anchor(name, { ...without(q, 'scope'), scope: 'all' }, icon('x', 14), 'filter-chip-x', 'aria-label="' + e(t('Ukázat všechny edice', 'Show all sets')) + '"') +
      '</span>'
    );
  return q.scope === 'all' ? anchor(name, without(q, 'scope'), '<span>' + text + '</span>', 'pill-link filter-chip') : '';
}
/** A chip of the bar. With a value it shows the value and carries its own "remove". */
function chip(act, attrs, text, name, cleared, value) {
  const open = action(act, text + (value ? '' : icon('down', 14)), value ? '' : 'pill-link filter-chip', 'aria-haspopup="dialog" ' + attrs);
  if (!value) return open;
  return (
    '<span class="pill-link filter-chip is-on">' +
    open +
    anchor(name, cleared, icon('x', 14), 'filter-chip-x', 'aria-label="' + e(t('Odebrat filtr', 'Remove filter') + ' ' + value) + '"') +
    '</span>'
  );
}

/**
 * The one filter bar of every card list: search, then chips for the order, the set and the quick
 * filters, then the sheet with all filters. A line with the result count shows while something narrows the list.
 */
export function catalogueControls(name, q, mode, total, { started = false } = {}) {
  const sortName = sortChoices(mode).find(([v]) => v === (q.sort || ''))?.[1] || '';
  const inSheet = sheetKeys(name, q).filter((k) => q[k]).length;
  const setName = q.set ? filterName('set', q.set) : seriesName(q.series || '');
  const missingMode = name === 'collection' && q.mode === 'missing';
  const narrowed = filters.filter((k) => q[k] && !implicit(name, k, q)).length + (missingMode ? 1 : 0) + (q.q ? 1 : 0);
  const chips =
    action('filter-search', icon('search', 18), 'pill-link filter-chip only-phone', 'aria-label="' + t('Hledat v seznamu', 'Search this list') + '"') +
    action(
      'pick-sort',
      icon('sort', 16) + '<span>' + e(sortName) + '</span>' + icon('down', 14),
      'pill-link filter-chip' + (q.sort ? ' is-set' : ''),
      'aria-haspopup="dialog" aria-label="' + e(t('Řazení', 'Sort') + ': ' + sortName) + '"',
    ) +
    startedChip(name, q, started) +
    (lockedSet(name, q)
      ? ''
      : chip(
          'set-picker',
          'aria-label="' + e(t('Série a edice', 'Series & sets') + (setName ? ': ' + setName : '')) + '"',
          (q.set ? setSymbol(q.set, 16) : '') + '<span>' + e(setName || t('Edice', 'Sets')) + '</span>',
          name,
          without(q, 'set', 'series'),
          setName,
        )) +
    quickFilters(name, mode)
      .map(({ key, caption }) => {
        const value = q[key] ? filterName(key, q[key]) : '';
        return chip(
          'pick-filter',
          'data-key="' + key + '" aria-label="' + e(caption + (value ? ': ' + value : '')) + '"',
          '<span>' + e(value || caption) + '</span>',
          name,
          without(q, key),
          value,
        );
      })
      .join('') +
    (missingMode ? chip('catalog-filters', '', '<span>' + t('Chybí ve sbírce', 'Missing from collection') + '</span>', name, without(q, 'mode'), t('Chybí ve sbírce', 'Missing from collection')) : '') +
    action(
      'catalog-filters',
      icon('sliders', 16) + '<span>' + t('Filtry', 'Filters') + '</span>' + (inSheet ? '<span class="count">' + inSheet + '</span>' : ''),
      'pill-link filter-chip',
      'aria-haspopup="dialog"',
    );
  return (
    '<section class="filter-bar' +
    (q.q ? ' is-searching' : '') +
    '" data-filter-bar aria-label="' +
    t('Hledání a filtry', 'Search and filters') +
    '"><form data-form="catalog-search" class="searchbox filter-search" role="search">' +
    icon('search', 18) +
    '<input class="input" type="search" name="q" enterkeyhint="search" autocomplete="off" aria-label="' +
    t('Název nebo číslo karty', 'Card name or number') +
    '" placeholder="' +
    t('Název nebo číslo', 'Name or number') +
    '" value="' +
    e(q.q) +
    '"></form><div class="filter-chips chip-scroll">' +
    chips +
    '</div></section>' +
    (narrowed
      ? '<div class="toolbar-meta"><span class="result-count"><b>' +
        f(total) +
        '</b> ' +
        cardsWord(total) +
        '</span>' +
        anchor(name, without(q, ...filters, 'q', ...(missingMode ? ['mode'] : [])), t('Zrušit filtry', 'Clear filters'), 'link-more') +
        '</div>'
      : '')
  );
}
/** The search box of the bar is one chip on a phone; a tap opens it. */
export function openListSearch() {
  const bar = document.querySelector('[data-filter-bar]');
  if (!bar) return;
  bar.classList.add('is-searching');
  bar.querySelector('input[name=q]')?.focus();
}
export function pickSort(btn) {
  const { name, q } = route(),
    mode = q.mode || (name === 'collection' ? 'owned' : name === 'missing' ? 'missing' : '');
  pickSheet({
    title: t('Řazení', 'Sort'),
    options: sortChoices(mode).map(([value, label]) => ({ value, label })),
    value: q.sort || '',
    anchor: btn,
    search: false,
    pick: (o) => (location.hash = href(name, { ...q, sort: o.value, page: undefined })),
  });
}
export function pickFilter(btn) {
  const { name, q } = route(),
    mode = q.mode || (name === 'collection' ? 'owned' : '');
  const row = quickFilters(name, mode).find((x) => x.key === btn.dataset.key);
  if (!row) return;
  const { key, caption, rows, all } = row;
  pickSheet({
    title: caption,
    options: [{ value: '', label: all }, ...rows.map(([value, label, group, lead]) => ({ value, label, group, lead }))],
    value: selectedFilter(key, rows, q[key]),
    search: rows.length > 16,
    anchor: btn.closest('.filter-chip') || btn,
    pick: (o) => (location.hash = href(name, { ...q, [key]: o.value, page: undefined })),
  });
}

/* ---------- The sheet with all filters ---------- */
const CHIPS_MAX = 14;
/** Short lists are chips to tap; long ones open the picker. */
function choices(caption, key, rows, all, value) {
  value = selectedFilter(key, rows, value);
  if (rows.length > CHIPS_MAX) return field(caption, select(key, rows.map(([v, text]) => [v, text]), value, all, caption));
  const one = (v, text, _group, lead = '') =>
    '<label class="choice"><input type="radio" name="' + key + '" value="' + e(v) + '"' + (String(value || '') === String(v) ? ' checked' : '') + '><span>' + lead + e(text) + '</span></label>';
  return (
    '<fieldset class="field"><legend class="field-label">' +
    e(caption) +
    '</legend><div class="choice-group">' +
    one('', all) +
    rows.map((row) => one(...row)).join('') +
    '</div></fieldset>'
  );
}
export function openCatalogueFilters() {
  const { name, q } = route(),
    mode = q.mode || (name === 'collection' ? 'owned' : '');
  const choice = (value, text) =>
    '<label class="choice"><input type="radio" name="mode" value="' + value + '"' + ((q.mode || '') === value ? ' checked' : '') + '><span>' + text + '</span></label>';
  modal(
    '<form data-form="catalog-filters" class="form-grid">' +
      (name === 'collection'
        ? '<fieldset class="field"><legend class="field-label">' +
          t('Zobrazit', 'Show') +
          '</legend><div class="choice-group">' +
          choice('', t('Vlastním', 'Owned')) +
          choice('missing', t('Chybí ve sbírce', 'Missing from collection')) +
          '</div></fieldset>'
        : '') +
      // The binder first (it is the collector's own sorting), then what the game filters by.
      [...albumFilter(name, mode), ...gameFilters()]
        .filter((x) => x.rows.length > 1)
        .map((x) => choices(x.caption, x.key, x.rows, x.all, q[x.key]))
        .join('') +
      '<div class="sheet-foot">' +
      action('filter-reset', t('Vymazat', 'Reset'), 'btn btn-secondary btn-lg') +
      '<button class="btn btn-primary btn-lg" data-filter-count>' +
      t('Zobrazit', 'Show') +
      '</button></div></form>',
    { title: t('Filtry', 'Filters') },
  );
  countFiltered();
}
/** What the sheet would show: the count goes on its button while the choices change. */
let counting = 0;
export function catalogueParams(name, q) {
  const mode = q.mode || (name === 'collection' ? 'owned' : name === 'missing' ? 'missing' : '');
  const params = {...q, mode};
  if (name === 'missing' && ['missing','missingPrints'].includes(mode) && !q.set && !q.series && q.scope !== 'all') params.started = '1';
  return params;
}
export async function countFiltered() {
  const form = document.querySelector('[data-form=catalog-filters]');
  const btn = form?.querySelector('[data-filter-count]');
  if (!btn) return;
  const { name, q } = route();
  const b = Object.fromEntries(new FormData(form));
  if (b.mode === 'missing') b.album = '';
  const params = catalogueParams(name, {...q,...b,page:1,limit:1});
  const mine = ++counting;
  try {
    const list = await api('cards?' + new URLSearchParams(Object.entries(params).filter(([, v]) => v !== '' && v != null)));
    if (mine !== counting || !btn.isConnected) return;
    btn.textContent = t('Zobrazit', 'Show') + ' ' + f(list.total) + ' ' + cardsWord(list.total);
  } catch {
    if (mine === counting && btn.isConnected) btn.textContent = t('Zobrazit', 'Show');
  }
}
export function filterAction(name) {
  const form = document.querySelector('[data-form=catalog-filters]');
  if (name === 'filter-reset' && form) {
    for (const s of form.querySelectorAll('select')) s.value = '';
    for (const r of form.querySelectorAll('input[type=radio][value=""]')) r.checked = true;
    countFiltered();
  }
}
/* ---------- Set picker: series and sets with their symbols ---------- */
const year = (s) => (s.released || '').slice(0, 4);
function pickRow(name, q, s) {
  const on = s.id === q.set;
  return anchor(
    name,
    { ...q, set: s.id, series: undefined, page: undefined },
    setSymbol(s, 28) +
      '<span class="row-main"><span class="row-title">' +
      e(s.name) +
      '</span><span class="row-sub">' +
      e([s.code, year(s)].filter(Boolean).join(' · ')) +
      '</span></span>' +
      (s.owned ? '<span class="num">' + f(s.owned) + '/' + f(s.total) + '</span>' : '') +
      (on ? icon('check', 18) : ''),
    'set-pick' + (on ? ' is-active' : ''),
    'data-pick="' + e((s.name + ' ' + s.code).toLowerCase()) + '"' + (on ? ' aria-current="true"' : ''),
  );
}
export function pickGroups(name, q, sets) {
  const series = seriesOrder([...new Set(sets.map((s) => s.series))]);
  return series
    .map(
      (x) =>
        '<section class="set-pick-group" data-series="' +
        e(x) +
        '"><div class="set-pick-head"><span>' +
        e(seriesName(x)) +
        '</span>' +
        anchor(
          name,
          { ...q, series: x, set: undefined, page: undefined },
          t('Celá série', 'Whole series'),
          'link-more' + (q.series === x && !q.set ? ' is-active' : ''),
        ) +
        '</div>' +
        sets
          .filter((s) => s.series === x)
          .map((s) => pickRow(name, q, s))
          .join('') +
        '</section>',
    )
    .join('');
}
/**
 * Sets grouped by series, newest first. In the collection the owned sets come first; sets
 * without any owned card wait below a divider in a collapsed section.
 */
export async function openSetPicker() {
  const { name, q } = route();
  const stats = state.setStats || (await api('sets'));
  const byId = new Map(stats.map((s) => [s.id, s]));
  const sets = state.opts.sets.map((s) => ({ ...s, ...byId.get(s.id) }));
  const own = name === 'collection';
  const mine = own ? sets.filter((s) => s.owned > 0) : sets;
  const rest = own ? sets.filter((s) => !(s.owned > 0)) : [];
  const series = seriesOrder([...new Set(mine.map((s) => s.series))]);
  modal(
    '<div class="set-picker" data-set-picker><label class="searchbox">' +
      icon('search', 18) +
      '<input class="input" id="set-pick-q" type="search" autocomplete="off" enterkeyhint="search" placeholder="' +
      t('Najít edici nebo kód', 'Find a set or code') +
      '" aria-label="' +
      t('Najít edici', 'Find an expansion') +
      '"></label>' +
      (series.length < 2
        ? ''
        : '<div class="chip-scroll set-pick-series">' +
          action('set-pick-series', t('Všechny série', 'All series'), 'pill-link is-active', 'data-series="" aria-pressed="true"') +
          series.map((x) => action('set-pick-series', e(seriesName(x)), 'pill-link', 'data-series="' + e(x) + '" aria-pressed="false"')).join('') +
          '</div>') +
      '<div class="set-pick-list">' +
      anchor(
        name,
        { ...q, set: undefined, series: undefined, page: undefined },
        '<span class="set-sym is-all" style="--sym:28px" aria-hidden="true">' +
          icon('layers', 18) +
          '</span><span class="row-main"><span class="row-title">' +
          (own ? t('Celá sbírka', 'Whole collection') : t('Všechny edice', 'All expansions')) +
          '</span></span>' +
          (!q.set && !q.series ? icon('check', 18) : ''),
        'set-pick' + (!q.set && !q.series ? ' is-active' : ''),
        'data-pick=""',
      ) +
      (mine.length
        ? pickGroups(name, q, mine)
        : '<p class="fineprint">' + t('Ve sbírce zatím nemáš žádnou edici.', 'No sets in your collection yet.') + '</p>') +
      (rest.length
        ? '<details class="set-pick-rest disclosure"><summary>' +
          t('Edice bez karet ve sbírce', 'Sets with no cards in your collection') +
          ' <span class="muted">' +
          f(rest.length) +
          '</span>' +
          icon('down', 18) +
          '</summary><div>' +
          // Nothing owned there yet: these lead to the catalogue page of the set.
          pickGroups('cards', {}, rest) +
          '</div></details>'
        : '') +
      '<p class="fineprint set-pick-none" hidden>' +
      t('Žádná edice neodpovídá.', 'No matching set.') +
      '</p></div></div>',
    { title: own ? t('Edice ve sbírce', 'Sets in collection') : t('Série a edice', 'Series & sets') },
  );
}
/** Narrows the picker by text and series; the collapsed section opens when only it matches. */
export function filterSetPicker(series) {
  const root = document.querySelector('[data-set-picker]');
  if (!root) return;
  if (series !== undefined) {
    root.dataset.series = series;
    for (const b of root.querySelectorAll('[data-action=set-pick-series]')) {
      const on = b.dataset.series === series;
      b.classList.toggle('is-active', on);
      b.setAttribute('aria-pressed', String(on));
    }
  }
  const scope = root.dataset.series || '';
  const needle = (root.querySelector('#set-pick-q')?.value || '').trim().toLowerCase();
  let shown = 0,
    hidden = 0;
  for (const group of root.querySelectorAll('.set-pick-group')) {
    let n = 0;
    for (const row of group.querySelectorAll('[data-pick]')) {
      const hit = (!scope || group.dataset.series === scope) && row.dataset.pick.includes(needle);
      row.hidden = !hit;
      n += hit;
    }
    group.hidden = !n;
    if (group.closest('.set-pick-rest')) hidden += n;
    else shown += n;
  }
  const rest = root.querySelector('.set-pick-rest');
  if (rest) {
    rest.hidden = !hidden;
    if (needle && hidden && !shown) rest.open = true;
  }
  const all = root.querySelector('.set-pick-list > [data-pick=""]');
  if (all) all.hidden = !!(needle || scope);
  root.querySelector('.set-pick-none').hidden = shown + hidden > 0;
}
export { href };
