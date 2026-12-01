// P4 · Pokédex binder, collecting by Pokémon and illustrator, binder page planner.
import { state, t, e, f, goalName, icon, api, href, anchor, select, field, modal, close, pageHead, empty, segmented, bar, pct, photo, cardTile, grid, pager, money, sourceCurrency, spaceLink } from './ui.js';
import { jpSpeciesSection } from './v2-jp.js';

const cur = () => sourceCurrency();
const TYPE_ORDER = ['Grass', 'Fire', 'Water', 'Lightning', 'Psychic', 'Fighting', 'Darkness', 'Metal', 'Dragon', 'Fairy', 'Colorless'];
const TYPE = () => ({
  Grass: t('Tráva', 'Grass'),
  Fire: t('Oheň', 'Fire'),
  Water: t('Voda', 'Water'),
  Lightning: t('Blesk', 'Lightning'),
  Psychic: t('Psychika', 'Psychic'),
  Fighting: t('Boj', 'Fighting'),
  Darkness: t('Temnota', 'Darkness'),
  Metal: t('Kov', 'Metal'),
  Dragon: t('Drak', 'Dragon'),
  Fairy: t('Víla', 'Fairy'),
  Colorless: t('Bezbarvý', 'Colorless'),
});
const SUPER = () => ({ pokemon: 'Pokémon', trainer: t('Trenéři', 'Trainers'), energy: t('Energie', 'Energy') });
const TRAINER = () => ({ Supporter: t('Podporovatel', 'Supporter'), Item: t('Předmět', 'Item'), Tool: t('Nástroj', 'Tool'), Stadium: t('Stadion', 'Stadium'), 'Technical Machine': t('Technický stroj', 'Technical Machine'), "Rocket's Secret Machine": "Rocket's Secret Machine" });
const num = (d) => '#' + String(d).padStart(4, '0');
const go = (name, q) => {
  const h = href(name, q);
  if (location.hash !== h) location.hash = h;
};

/* ---------- Pokédex binder ---------- */
export async function dexView(q) {
  const d = await api('v2/dex?currency=' + cur());
  const gen = Number(q.gen) || 0;
  const show = ['owned', 'missing'].includes(q.show) ? q.show : 'all';
  const list = d.species.filter((s) => (!gen || s.gen === gen) && (show === 'all' || (show === 'owned' ? s.owned : !s.owned)));
  const gens = [['v2-dex', { show: q.show }, t('Vše', 'All'), !gen]].concat(
    d.gens.map((g) => ['v2-dex', { gen: g.gen, show: q.show }, 'Gen ' + g.gen + ' · ' + pct(g.owned, g.total), gen === g.gen]),
  );
  const shows = [
    ['v2-dex', { gen: q.gen }, t('Vše', 'All'), show === 'all'],
    ['v2-dex', { gen: q.gen, show: 'missing' }, t('Chybí', 'Missing'), show === 'missing'],
    ['v2-dex', { gen: q.gen, show: 'owned' }, t('Mám', 'Owned'), show === 'owned'],
  ];
  return (
    pageHead({
      title: 'Pokédex',
      hint: ['dex', t('Sbírej aspoň jednu kartu od každého Pokémona. U chybějících vidíš tu nejlevnější.', 'Collect at least one card of every Pokémon. Missing ones show the cheapest card.')],
      actions: anchor('v2-binder', { source: 'dex' }, icon('grid', 18) + '<span>' + t('Plán binderu', 'Binder plan') + '</span>', 'btn btn-secondary'),
    }) +
    '<section class="panel v2-dex-head"><div class="v2-goal-top"><span><b>' +
    f(d.owned) +
    ' / ' +
    f(d.total) +
    '</b><small>' +
    t('druhů ve sbírce', 'species collected') +
    '</small></span><span class="v2-goal-pct">' +
    pct(d.owned, d.total) +
    '</span></div>' +
    bar(d.owned, d.total, 'Pokédex') +
    '</section><div class="v2-filters">' +
    segmented(gens, t('Generace', 'Generation')) +
    segmented(shows, t('Zobrazit', 'Show')) +
    '</div>' +
    (list.length
      ? '<div class="v2-dex-grid">' +
        list
          .map(
            (s) =>
              '<a class="v2-dex-cell' +
              (s.owned ? ' is-owned' : '') +
              '" href="' +
              e(href('v2-species', { dex: s.dex })) +
              '"><span class="v2-dex-art">' +
              (s.card ? photo(s.card) : icon('pokeball', 28)) +
              '</span><span class="v2-dex-num">' +
              num(s.dex) +
              '</span><b>' +
              e(s.name) +
              '</b><small>' +
              (s.owned
                ? f(s.owned) + ' / ' + f(s.cards) + ' ' + t('karet', 'cards')
                : s.cheapest != null
                  ? t('od ', 'from ') + money(s.cheapest, d.currency)
                  : f(s.cards) + ' ' + t('karet', 'cards')) +
              '</small></a>',
          )
          .join('') +
        '</div>'
      : empty(t('Nic tu není', 'Nothing here'), t('Zkuste jinou generaci nebo filtr.', 'Try another generation or filter.'), '', 'pokeball'))
  );
}

export async function speciesView(q) {
  const r = await api('v2/species?dex=' + encodeURIComponent(q.dex || '') + '&currency=' + cur());
  const s = r.species;
  const mine = r.cards.filter((c) => c.copies > 0).length;
  const others = Object.entries(s.names || {})
    .filter(([k]) => ['de', 'fr', 'ja'].includes(k))
    .map(([k, v]) => k.toUpperCase() + ' ' + v)
    .join(' · ');
  return (
    pageHead({
      back: ['v2-dex', { gen: s.gen }, 'Pokédex'],
      eyebrow: num(s.dex) + ' · Gen ' + s.gen + (s.legendary ? ' · ' + t('legendární', 'legendary') : s.mythical ? ' · ' + t('mýtický', 'mythical') : ''),
      title: s.name,
      sub: e((others ? others + ' · ' : '') + t('Karet: ', 'Cards: ') + r.total + ' · ' + t('ve sbírce: ', 'owned: ') + mine),
      actions: anchor('v2-binder', { source: 'species:' + s.dex }, icon('grid', 18) + '<span>' + t('Plán binderu', 'Binder plan') + '</span>', 'btn btn-secondary'),
    }) +
    (r.cards.length ? grid(r.cards.map((c, i) => cardTile(c, { index: i, dim: true }))) : empty(t('Žádné karty v katalogu', 'No cards in the catalogue'))) +
    (await jpSpeciesSection(s.dex))
  );
}

/* ---------- Illustrators ---------- */
export async function artistsView(q) {
  const {items:list,page,pages} = await api('v2/artists?' + new URLSearchParams({q:q.q || '',page:q.page || 1}));
  return (
    pageHead({
      title: t('Ilustrátoři', 'Illustrators'),
      hint: ['artists', t('Sbírej podle ilustrátora. Uvidíš, kolik karet od každého máš.', 'Collect by illustrator and see how many cards of each you own.')],
    }) +
    '<form data-form="v2-artist-search" class="v2-search"><input class="input" name="q" type="search" placeholder="' +
    e(t('Hledat ilustrátora', 'Search illustrators')) +
    '" value="' +
    e(q.q || '') +
    '"></form><section class="panel"><div class="list">' +
    list
      .map((a) =>
        anchor(
          'v2-artist',
          { name: a.name },
          '<span class="row-main"><span class="row-title">' +
            e(a.name) +
            '</span><span class="row-sub">' +
            f(a.owned) +
            ' / ' +
            f(a.cards) +
            ' ' +
            t('karet', 'cards') +
            '</span>' +
            bar(a.owned, a.cards, a.name) +
            '</span>' +
            icon('right', 18),
          'row v2-artist-row',
        ),
      )
      .join('') +
    '</div></section>' + pager('v2-artists',q,page,pages)
  );
}
export async function artistView(q) {
  const r = await api('v2/artist?name=' + encodeURIComponent(q.name || '') + '&currency=' + cur() + '&page=' + encodeURIComponent(q.page || 1));
  const mine = r.owned;
  return (
    pageHead({
      back: ['v2-artists', {}, t('Ilustrátoři', 'Illustrators')],
      eyebrow: t('Ilustrátor', 'Illustrator'),
      title: r.name,
      sub: e(t('Karet: ', 'Cards: ') + r.total + ' · ' + t('ve sbírce: ', 'owned: ') + mine),
      actions: anchor('v2-binder', { source: 'illustrator:' + r.name }, icon('grid', 18) + '<span>' + t('Plán binderu', 'Binder plan') + '</span>', 'btn btn-secondary'),
    }) + grid(r.cards.map((c, i) => cardTile(c, { index: i, dim: true }))) + pager('v2-artist',q,r.page,r.pages)
  );
}

/* ---------- Binder planner ---------- */
let lastPlan = null;
const SETTINGS = ['order', 'show', 'super', 'type', 'trainer', 'set', 'group'];
// The order the server picks for a source when none is asked for: choosing it is no setting.
const defaultOrder = new Map();
const POCKETS = () => [['4', t('4 kapsy', '4 pockets')], ['9', t('9 kapes', '9 pockets')], ['12', t('12 kapes', '12 pockets')]];
/** Order and filters of the plan, in a sheet: they apply together with "Zobrazit". */
function binderSettings() {
  const p = lastPlan;
  if (!p) return;
  const pokemon = !spaceLink.sp;
  const current = p.kind === 'dex' || p.kind === 'none' ? p.kind : p.kind + ':' + p.ref;
  modal(
    '<form data-form="v2-binder-sheet" class="form-grid">' +
      '<input type="hidden" name="source" value="' + e(current) + '"><input type="hidden" name="pocket" value="' + p.pocket + '">' +
      field(t('Řazení', 'Order'), select('order', [['number', t('Podle čísla', 'By number')], ...(pokemon ? [['dex', t('Podle Pokédexu', 'By Pokédex')], ['type', t('Podle typu (energie)', 'By type (energy)')]] : []), ['name', t('Podle jména', 'By name')], ['release', t('Podle vydání', 'By release')]], p.order, '', t('Řazení', 'Order'))) +
      field(t('Zobrazit', 'Show'), select('show', [['all', t('Všechny', 'All')], ['missing', t('Jen chybějící', 'Missing only')], ['owned', t('Jen vlastněné', 'Owned only')]], p.show, '', t('Zobrazit', 'Show'))) +
      (pokemon
        ? field(t('Druh karty', 'Card kind'), select('super', [['', t('Všechny druhy', 'All kinds')], ...['pokemon', 'trainer', 'energy'].filter((k) => p.facets.supers[k]).map((k) => [k, SUPER()[k] + ' · ' + p.facets.supers[k]])], p.filters.super || '', '', t('Druh karty', 'Card kind'))) +
          field(t('Typ (energie)', 'Type (energy)'), select('type', [['', t('Všechny typy', 'All types')], ...TYPE_ORDER.filter((k) => p.facets.types[k]).map((k) => [k, TYPE()[k] + ' · ' + p.facets.types[k]])], p.filters.type || '', '', t('Typ (energie)', 'Type (energy)')))
        : '') +
      (Object.keys(p.facets.trainers).length
        ? field(t('Trenér', 'Trainer'), select('trainer', [['', t('Všichni trenéři', 'All trainers')], ...Object.entries(p.facets.trainers).map(([k, n]) => [k, (TRAINER()[k] || k) + ' · ' + n])], p.filters.trainer || '', '', t('Trenér', 'Trainer')))
        : '') +
      (p.facets.sets.length > 1
        ? field(t('Edice', 'Set'), select('set', [['', t('Všechny edice', 'All sets')], ...[...p.facets.sets].sort((a, b) => a.name.localeCompare(b.name)).map((x) => [x.id, x.name + (x.code ? ' (' + x.code + ')' : '') + ' · ' + x.n])], p.filters.set || '', '', t('Edice', 'Set')))
        : '') +
      (pokemon
        ? '<label class="choice v2-group"><input type="checkbox" name="group" value="type"' + (p.filters.group ? ' checked' : '') + '><span>' + t('Každý typ na novou stránku', 'Each type on a new page') + '</span></label>'
        : '') +
      '<div class="form-actions"><button class="btn btn-primary" type="submit">' + icon('check', 18) + '<span>' + t('Zobrazit', 'Show') + '</span></button>' +
      '<button type="button" class="btn btn-ghost" data-action="v2-binder-defaults">' + t('Výchozí', 'Defaults') + '</button>' +
      '</div></form>',
    { title: t('Řazení a filtry', 'Order and filters') },
  );
}
const planQuery = (b, keepSet = true) => ({
  source: b.source,
  pocket: b.pocket,
  order: b.order && b.order !== defaultOrder.get(b.source) ? b.order : undefined,
  show: b.show === 'all' ? undefined : b.show || undefined,
  super: b.super || undefined,
  type: b.type || undefined,
  trainer: b.trainer || undefined,
  set: keepSet ? b.set || undefined : undefined,
  group: b.group || undefined,
});
export async function binderView(q) {
  // Outside Pokémon there is no Pokédex and no energy types: the server picks the first album or
  // set of the active game, and the Pokémon-only choices are left out (server/v2/dex.mjs).
  const pokemon = !spaceLink.sp;
  const params = new URLSearchParams({
    ...(q.source ? { source: q.source } : {}),
    pocket: q.pocket || '9',
    order: q.order || '',
    show: q.show || 'all',
    ...(q.type ? { type: q.type } : {}),
    ...(q.super ? { super: q.super } : {}),
    ...(q.trainer ? { trainer: q.trainer } : {}),
    ...(q.set ? { set: q.set } : {}),
    ...(q.group ? { group: q.group } : {}),
  });
  const [p, goals] = await Promise.all([api('v2/binder?' + params), api('v2/goals').catch(() => [])]);
  lastPlan = p;
  const current = p.kind === 'dex' || p.kind === 'none' ? p.kind : p.kind + ':' + p.ref;
  params.set('source', current);
  const sources = [
    ...(pokemon ? [['dex', 'Pokédex 1–1025']] : []),
    ...(state.opts?.albums || []).map((a) => ['album:' + a.id, t('Album: ', 'Binder: ') + a.name]),
    ...goals.map((g) => ['goal:' + g.id, t('Cíl: ', 'Goal: ') + goalName(g.name)]),
    ...(state.opts?.sets || []).map((s) => ['set:' + s.id, t('Edice: ', 'Set: ') + s.name + ' (' + s.code + ')']),
  ];
  if (current !== 'none' && !sources.some(([k]) => k === current)) sources.unshift([current, p.title]);
  const grid = { 4: 2, 9: 3, 12: 4 }[p.pocket];
  // Grouped plans have short pages, so slot numbers come from real page lengths.
  const offsets = p.pages.reduce((acc, page, i) => (acc.push(i ? acc[i - 1] + p.pages[i - 1].length : 0), acc), []);
  // The bar keeps the two choices that change the plan itself: what to plan and the page size.
  // Order and filters live in the settings sheet; the bar carries their values along.
  if (!q.order) defaultOrder.set(current, p.order);
  const set = SETTINGS.filter((k) => (k === 'show' ? p.show !== 'all' : k === 'order' ? q.order && q.order !== defaultOrder.get(current) : p.filters[k])).length;
  const keep = (name, v) => (v ? '<input type="hidden" name="' + name + '" value="' + e(v) + '">' : '');
  const controls =
    '<form data-form="v2-binder" class="v2-binder-controls">' +
    select('source', sources, params.get('source'), '', t('Co plánovat', 'What to plan')) +
    select('pocket', POCKETS(), String(p.pocket), '', t('Kapes na stranu', 'Pockets per page')) +
    keep('order', q.order) + keep('show', p.show) + keep('super', p.filters.super) + keep('type', p.filters.type) +
    keep('trainer', p.filters.trainer) + keep('set', p.filters.set) + keep('group', p.filters.group) +
    '<button type="button" class="pill-link filter-chip' + (set ? ' is-set' : '') + '" data-action="v2-binder-settings" aria-haspopup="dialog">' +
    icon('sliders', 16) + '<span>' + t('Řazení a filtry', 'Order and filters') + '</span>' + (set ? '<span class="count">' + set + '</span>' : '') +
    '</button></form>';
  const pages = p.pages
    .map(
      (page, i) =>
        '<section class="v2-page" style="--cols:' +
        grid +
        '" aria-label="' +
        e(t('Strana ', 'Page ') + (i + 1)) +
        '"><header>' +
        (p.labels?.[i] ? '<b class="v2-type-label" data-type="' + e(p.labels[i]) + '">' + e(TYPE()[p.labels[i]] || TRAINER()[p.labels[i]] || (p.labels[i] === 'Energy' ? SUPER().energy : p.labels[i])) + '</b> · ' : '') +
        t('Strana ', 'Page ') +
        (i + 1) +
        ' · ' +
        t('list ', 'sheet ') +
        Math.ceil((i + 1) / 2) +
        (i % 2 ? t(' zadní', ' back') : t(' přední', ' front')) +
        '</header><div class="v2-pockets">' +
        page
          .map(
            (s, j) =>
              '<div class="v2-pocket' +
              (s.owned ? ' is-owned' : '') +
              '"' +
              (s.type ? ' data-type="' + e(s.type) + '"' : '') +
              ' data-slot="' +
              (offsets[i] + j) +
              '" title="' +
              e((s.label || s.name || '') + (s.code ? ' · ' + s.code + ' ' + (s.number || '') : '') + (s.variant ? ' · ' + s.variant : '')) +
              '">' +
              (s.id ? photo(s) : '<span class="art-missing">' + icon(spaceLink.icon || 'pokeball', 22) + '</span>') +
              '<span class="v2-pocket-label">' +
              e(s.label || [s.code, s.number].filter(Boolean).join(' ')) +
              (s.variant ? ' · ' + e(s.variant) : '') +
              '</span></div>',
          )
          .join('') +
        '</div></section>',
    )
    .join('');
  return (
    pageHead({
      title: 'Binder',
      sub: e(p.title + ' · ' + f(p.owned) + ' / ' + f(p.total) + ' ' + t('ve sbírce', 'owned') + ' · ' + f(p.pages.length) + ' ' + t('stran', 'pages')),
      actions:
        '<button type="button" class="btn btn-secondary" data-action="v2-print">' +
        icon('download', 18) +
        '<span>' +
        t('Tisk / PDF', 'Print / PDF') +
        '</span></button>',
    }) +
    controls +
    '<form data-form="v2-binder-find" class="v2-search"><input class="input" name="find" type="search" placeholder="' +
    e(t('Kam patří karta? Jméno nebo číslo', 'Where does a card go? Name or number')) +
    '"><output class="muted" data-v2-found></output></form>' +
    (p.pages.length ? '<div class="v2-binder">' + pages + '</div>' : empty(t('Nic k rozložení', 'Nothing to lay out'), '', '', 'grid'))
  );
}
function find(text) {
  const out = document.querySelector('[data-v2-found]');
  document.querySelectorAll('.v2-pocket.is-hit').forEach((el) => el.classList.remove('is-hit'));
  const needle = text.trim().toLowerCase();
  if (!needle || !lastPlan) return (out.textContent = '');
  const flat = lastPlan.pages.flat();
  const i = flat.findIndex((s) =>
    [s.label, s.name, s.number, s.code && s.number ? s.code + ' ' + s.number : ''].some((x) => x && String(x).toLowerCase().includes(needle)),
  );
  if (i < 0) return (out.textContent = t('Nenalezeno', 'Not found'));
  let page = 0,
    rest = i;
  while (rest >= lastPlan.pages[page].length) rest -= lastPlan.pages[page++].length;
  page += 1;
  const slot = rest + 1;
  const cols = { 4: 2, 9: 3, 12: 4 }[lastPlan.pocket];
  out.textContent =
    (flat[i].label || flat[i].name) +
    ': ' +
    t('strana ', 'page ') +
    page +
    ', ' +
    t('řádek ', 'row ') +
    Math.ceil(slot / cols) +
    ', ' +
    t('pozice ', 'pocket ') +
    (((slot - 1) % cols) + 1);
  const el = document.querySelector('.v2-pocket[data-slot="' + i + '"]');
  el?.classList.add('is-hit');
  el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

/* ---------- Hooks ---------- */
export const dexActions = {
  'v2-binder-settings': binderSettings,
  'v2-binder-defaults': () => {
    close();
    const p = lastPlan;
    go('v2-binder', { source: p.kind === 'dex' || p.kind === 'none' ? p.kind : p.kind + ':' + p.ref, pocket: p.pocket });
  },
  'v2-print': () => {
    document.body.classList.add('v2-printing');
    addEventListener('afterprint', () => document.body.classList.remove('v2-printing'), { once: true });
    window.print();
  },
};
export const dexForms = {
  'v2-artist-search': (b) => go('v2-artists', { q: b.q || undefined }),
  'v2-binder-find': (b) => find(b.find || ''),
  'v2-binder-sheet': (b) => {
    close();
    go('v2-binder', planQuery(b));
  },
};
export function dexChange(el, app) {
  const form = el.closest('form[data-form="v2-binder"]');
  if (!form) return false;
  const b = Object.fromEntries(new FormData(form));
  // A new source has other sets; drop a set filter that would no longer apply.
  go('v2-binder', planQuery(b, el.name !== 'source'));
  return true;
}
export function traitChips(traits) {
  if (!traits) return '';
  return (
    (traits.species || [])
      .map((s) => anchor('v2-species', { dex: s.dex }, icon('pokeball', 14) + '<span>' + num(s.dex) + ' ' + e(s.name) + '</span>', 'chip v2-trait'))
      .join('') +
    (traits.illustrator ? anchor('v2-artist', { name: traits.illustrator }, icon('image', 14) + '<span>' + e(traits.illustrator) + '</span>', 'chip v2-trait') : '') +
    // P10: the card's name in other languages.
    (traits.names
      ? '<span class="chip v2-trait v2-names" title="' +
        e(t('Jméno karty v dalších jazycích', 'Card name in other languages')) +
        '">' +
        icon('globe', 14) +
        '<span>' +
        e(
          Object.entries(traits.names)
            .map(([k, v]) => k.toUpperCase() + ' ' + v)
            .join(' · '),
        ) +
        '</span></span>'
      : '')
  );
}
