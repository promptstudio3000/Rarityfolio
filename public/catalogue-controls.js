// One-row catalogue toolbar (search · sets · filters · sort), the set picker and the filter sheet.
import { t, e, f, icon, select, field, anchor, href, route, state, modal, action, cardsWord, api, setSymbol } from './ui.js';

const filters = ['series', 'set', 'variant', 'rarity', 'album'];
function filterName(k, value) {
  if (k === 'set') return state.opts.sets.find((s) => s.id === value)?.name || value;
  if (k === 'album') return state.opts.albums.find((a) => String(a.id) === value)?.name || value;
  return value;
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
const sheetKeys = (name, q) => ['variant', 'rarity', 'album', ...(name === 'collection' && q.mode === 'missing' ? ['mode'] : [])];

export function catalogueControls(name, q, mode, total) {
  const active = filters.filter((k) => q[k] && !implicit(name, k, q));
  const removable = [...active, ...(name === 'collection' && q.mode === 'missing' ? ['mode'] : [])];
  const chips = removable
    .map((k) => {
      const next = { ...q, page: undefined, [k]: undefined };
      if (k === 'series') next.set = undefined;
      const label = k === 'mode' ? t('Chybí ve sbírce', 'Missing from collection') : filterName(k, q[k]);
      return anchor(
        name,
        next,
        (k === 'set' ? setSymbol(q.set, 16) : '') + e(label) + icon('x', 14),
        'pill-link removable',
        'aria-label="' + e(t('Odebrat filtr', 'Remove filter') + ' ' + label) + '"',
      );
    })
    .join('');
  const sortName = sortChoices(mode).find(([v]) => v === (q.sort || ''))?.[1] || '';
  const inSheet = sheetKeys(name, q).filter((k) => q[k]).length;
  const setName = q.set ? filterName('set', q.set) : q.series || '';
  const setButton = lockedSet(name, q)
    ? ''
    : action(
        'set-picker',
        (q.set ? setSymbol(q.set, 22) : icon('layers', 20)) + '<span class="set-btn-label">' + e(setName || t('Edice', 'Sets')) + '</span>',
        'btn btn-secondary set-btn' + (setName ? ' is-active' : ''),
        'aria-haspopup="dialog" aria-label="' +
          e(t('Série a edice', 'Series & sets') + (setName ? ': ' + setName : '')) +
          '" title="' +
          e(t('Série a edice', 'Series & sets')) +
          '"',
      );
  return (
    '<section class="catalog-controls" aria-label="' +
    t('Hledání a filtry', 'Search and filters') +
    '"><div class="toolbar"><form data-form="catalog-search" class="searchbox" role="search">' +
    icon('search', 18) +
    '<input class="input" type="search" name="q" enterkeyhint="search" autocomplete="off" aria-label="' +
    t('Název nebo číslo karty', 'Card name or number') +
    '" placeholder="' +
    t('Název nebo číslo', 'Name or number') +
    '" value="' +
    e(q.q) +
    '"></form>' +
    setButton +
    action(
      'catalog-filters',
      icon('sliders', 20) + (inSheet ? '<span class="count">' + inSheet + '</span>' : ''),
      'icon-btn outlined',
      'aria-haspopup="dialog" aria-label="' + t('Filtry', 'Filters') + '" title="' + t('Filtry', 'Filters') + '"',
    ) +
    '<label class="icon-btn outlined sort-btn" title="' +
    e(t('Řazení', 'Sort') + ': ' + sortName) +
    '">' +
    icon('sort', 20) +
    '<select name="catalog-order" aria-label="' +
    t('Řazení', 'Sort') +
    '">' +
    sortChoices(mode)
      .map(([v, l]) => '<option value="' + v + '"' + ((q.sort || '') === v ? ' selected' : '') + '>' + e(l) + '</option>')
      .join('') +
    '</select></label></div><div class="toolbar-meta"><span class="result-count"><b>' +
    f(total) +
    '</b> ' +
    cardsWord(total) +
    (q.sort ? ' · ' + e(sortName) : '') +
    '</span>' +
    chips +
    (removable.length > 1
      ? anchor(
          name,
          Object.fromEntries(Object.entries(q).filter(([k]) => !removable.includes(k) && k !== 'page')),
          t('Zrušit vše', 'Clear all'),
          'link-more',
        )
      : '') +
    '</div></section>'
  );
}
export function openCatalogueFilters() {
  const { name, q } = route(),
    mode = q.mode || (name === 'collection' ? 'owned' : '');
  const picker = (caption, key, rows, none) => field(caption, select(key, rows, q[key], none, caption));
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
          '</div></fieldset>' +
          (mode === 'owned' && state.opts.albums.length > 1
            ? picker(t('Album', 'Binder'), 'album', state.opts.albums.map((a) => [a.id, a.name]), t('Všechna alba', 'All binders'))
            : '')
        : '') +
      picker(t('Varianta tisku', 'Printing variant'), 'variant', state.opts.variants.map((v) => [v, v]), t('Všechny varianty', 'All variants')) +
      picker(t('Rarita', 'Rarity'), 'rarity', state.opts.rarities.map((v) => [v, v]), t('Všechny rarity', 'All rarities')) +
      '<div class="sheet-foot">' +
      action('filter-reset', t('Vymazat', 'Reset'), 'btn btn-secondary btn-lg') +
      '<button class="btn btn-primary btn-lg">' +
      t('Použít', 'Apply') +
      '</button></div></form>',
    { title: t('Filtry', 'Filters') },
  );
}
export function filterAction(name) {
  const form = document.querySelector('[data-form=catalog-filters]');
  if (name === 'filter-reset' && form) {
    for (const s of form.querySelectorAll('select')) s.value = '';
    const all = form.querySelector('input[name=mode][value=""]');
    if (all) all.checked = true;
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
  const series = [...new Set(sets.map((s) => s.series))];
  return series
    .map(
      (x) =>
        '<section class="set-pick-group" data-series="' +
        e(x) +
        '"><div class="set-pick-head"><span>' +
        e(x) +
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
  const series = [...new Set(mine.map((s) => s.series))];
  modal(
    '<div class="set-picker" data-set-picker><label class="searchbox">' +
      icon('search', 18) +
      '<input class="input" id="set-pick-q" type="search" autocomplete="off" enterkeyhint="search" placeholder="' +
      t('Najít edici nebo kód', 'Find a set or code') +
      '" aria-label="' +
      t('Najít edici', 'Find an expansion') +
      '"></label><div class="chip-scroll set-pick-series">' +
      action('set-pick-series', t('Všechny série', 'All series'), 'pill-link is-active', 'data-series="" aria-pressed="true"') +
      series.map((x) => action('set-pick-series', e(x), 'pill-link', 'data-series="' + e(x) + '" aria-pressed="false"')).join('') +
      '</div><div class="set-pick-list">' +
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
