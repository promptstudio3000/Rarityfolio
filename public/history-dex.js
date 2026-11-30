// Pokédex view of the History page (#history?view=dex): the 151 Pokémon of the first generation
// and their evolution families drawn as family trees, with the relatives later generations added
// (Pichu, Crobat, Espeon …). Data: /assets/pokedex-151.json from scripts/build-pokedex.mjs
// (PokeAPI, BSD-3-Clause). Card pictures come from the Pokédex binder (v2/dex) when the server is
// reachable; without them the page is typographic. history.js routes the view, its actions and
// its search input here.
import { state, t, e, f, icon, api, href, route, anchor, action, label, modal, empty, segmented, plural, photo, source, sourceCurrency } from './ui.js';

let data = null,
  loading = null;
/** Loads and indexes the Pokédex once per session (the service worker keeps it offline). */
export async function dexData() {
  if (data) return data;
  loading ||= (async () => {
    const res = await fetch('/assets/pokedex-151.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error('pokedex_unavailable');
    const d = await res.json();
    d.byDex = new Map(d.species.map((s) => [s.dex, s]));
    d.kids = new Map();
    for (const s of d.species) if (s.from) (d.kids.get(s.from) || d.kids.set(s.from, []).get(s.from)).push(s);
    d.families = new Map();
    for (const s of d.species) (d.families.get(s.chain) || d.families.set(s.chain, []).get(s.chain)).push(s);
    return (data = d);
  })().finally(() => (loading = null));
  return loading;
}
// Card pictures and owned counts from the Pokédex binder; null when the server is not reachable.
let cardsAt = 0,
  cards = null;
async function binder() {
  if (cards && Date.now() - cardsAt < 60e3) return cards;
  try {
    const r = await api('v2/dex?currency=' + sourceCurrency());
    cards = new Map(r.species.filter((s) => s.dex <= 1025).map((s) => [s.dex, s]));
    cardsAt = Date.now();
  } catch {
    cards = null;
  }
  return cards;
}

/* ---------- Vocabulary ---------- */
const TYPES = {
  normal: ['Normální', 'Normal'],
  fire: ['Ohnivý', 'Fire'],
  water: ['Vodní', 'Water'],
  grass: ['Travní', 'Grass'],
  electric: ['Elektrický', 'Electric'],
  ice: ['Ledový', 'Ice'],
  fighting: ['Bojový', 'Fighting'],
  poison: ['Jedovatý', 'Poison'],
  ground: ['Zemní', 'Ground'],
  flying: ['Létající', 'Flying'],
  psychic: ['Psychický', 'Psychic'],
  bug: ['Hmyzí', 'Bug'],
  rock: ['Kamenný', 'Rock'],
  ghost: ['Duchový', 'Ghost'],
  dragon: ['Dračí', 'Dragon'],
  dark: ['Temný', 'Dark'],
  steel: ['Ocelový', 'Steel'],
  fairy: ['Vílí', 'Fairy'],
};
// Czech has no official item names; the evolution stones get Czech words, the rest stays English.
const ITEMS_CS = { 'fire-stone': 'Ohnivý kámen', 'water-stone': 'Vodní kámen', 'thunder-stone': 'Hromový kámen', 'leaf-stone': 'Listový kámen', 'moon-stone': 'Měsíční kámen', 'sun-stone': 'Sluneční kámen' };
const local = (o, id) => (o ? o[state.lang] || o.en : id);
// Polish has no official names in PokeAPI; the other languages take the games' own type names.
const TYPES_PL = { normal: 'Normalny', fire: 'Ognisty', water: 'Wodny', grass: 'Trawiasty', electric: 'Elektryczny', ice: 'Lodowy', fighting: 'Walczący', poison: 'Trujący', ground: 'Ziemny', flying: 'Latający', psychic: 'Psychiczny', bug: 'Robaczy', rock: 'Skalny', ghost: 'Duch', dragon: 'Smoczy', dark: 'Mroczny', steel: 'Stalowy', fairy: 'Baśniowy' };
const typeName = (id) =>
  !TYPES[id] ? id : state.lang === 'cs' || state.lang === 'en' ? t(TYPES[id][0], TYPES[id][1]) : state.lang === 'pl' ? TYPES_PL[id] : local(data?.types?.[id], TYPES[id][1]);
const itemName = (id) => (state.lang === 'cs' && ITEMS_CS[id]) || local(data?.items?.[id], id);
const moveName = (id) => local(data?.moves?.[id], id);
/** The species name in the app's language (Czech and Polish use the English names). */
export const pokeName = (s) => s.names?.[state.lang] || s.name;
const num = (n) => '#' + String(n).padStart(3, '0');
const isGen1 = (s) => s.dex <= 151;

/** TCG stage: babies sit before Basic, so Pikachu stays Basic although Pichu comes first. */
function stage(d, s) {
  if (s.baby) return 'baby';
  let n = 0;
  for (let p = d.byDex.get(s.from); p; p = d.byDex.get(p.from)) if (!p.baby) n++;
  return n;
}
const stageName = (st) => (st === 'baby' ? t('Mládě', 'Baby') : st === 0 ? t('Základní', 'Basic') : st === 1 ? t('1. stupeň', 'Stage 1') : t('2. stupeň', 'Stage 2'));

/** How a species evolves from its parent, as a short label. */
function howText(h) {
  if (!h) return '';
  const parts = [];
  if (h.region) parts.push(t('Galarská forma', 'Galarian form'));
  if (h.by === 'use-item' && h.item) parts.push(itemName(h.item));
  else if (h.by === 'trade') parts.push(t('Výměna', 'Trade'));
  else if (h.by === 'three-critical-hits') parts.push(t('3 kritické zásahy v jednom boji', '3 critical hits in one battle'));
  else if (h.by === 'use-move' && h.move) parts.push(t('Použít ', 'Use ') + moveName(h.move) + ' ×20');
  if (h.by === 'trade' && h.held) parts.push(itemName(h.held));
  if (h.lv) parts.push(t('Úr. ', 'Lv. ') + h.lv);
  if (h.by === 'level-up' && h.held) parts.push(itemName(h.held));
  if (h.by === 'level-up' && h.move) parts.push(t('Umí ', 'Knows ') + moveName(h.move));
  if (h.moveType) parts.push(t('Útok: ', 'Move: ') + typeName(h.moveType));
  if (h.friend) parts.push(t('Přátelství', 'Friendship'));
  if (h.place) parts.push(t('Na zvláštním místě', 'At a special place'));
  if (h.time === 'day') parts.push(t('ve dne', 'by day'));
  if (h.time === 'night') parts.push(t('v noci', 'at night'));
  if (h.by === 'level-up' && parts.length === (h.region ? 1 : 0)) parts.push(t('Úroveň', 'Level up'));
  return parts.join(' · ');
}

/* ---------- Query ---------- */
function pick(d, q) {
  const layout = q.layout === 'grid' ? 'grid' : 'tree';
  const type = TYPES[q.type] ? q.type : '';
  const only = q.only === '1';
  return { layout, type, only };
}
/** Roots of a family; with only=1 the first-generation members whose parent is a later Pokémon. */
function roots(d, fam, only) {
  return fam.filter((s) => (!s.from || (only && !isGen1(d.byDex.get(s.from)))) && (!only || isGen1(s)));
}
const kidsOf = (d, s, only) => (d.kids.get(s.dex) || []).filter((k) => !only || isGen1(k));
const searchText = (s) => [s.name, ...Object.values(s.names || {}), num(s.dex), String(s.dex), ...s.types.map((x) => TYPES[x]?.[1] || x)].join(' ').toLowerCase();

/* ---------- Page ---------- */
export async function pokedexView(q, modes) {
  const [d, owned] = await Promise.all([dexData(), binder()]);
  const sel = pick(d, q);
  const gen1 = d.species.filter(isGen1);
  const fams = [...d.families.values()].filter((fam) => fam.some(isGen1));
  const lone = fams.filter((fam) => fam.length === 1).length;
  const later = d.species.length - gen1.length;
  const mine = owned ? gen1.filter((s) => owned.get(s.dex)?.owned).length : null;
  const stat = (value, caption) => '<div class="glass-stat"><b>' + value + '</b><span>' + caption + '</span></div>';
  const ctx = { d, q, sel, owned };
  return (
    '<div class="history pokedex" data-pokedex>' +
    '<section class="history-hero night on-dark pokedex-hero">' +
    modes +
    '<div class="history-hero-top"><div class="history-title"><span class="eyebrow">' +
    t('1. generace · Kanto · 1996', 'Generation 1 · Kanto · 1996') +
    '</span><h1>Pokédex 151</h1><p>' +
    t(
      'Všech 151 původních Pokémonů a jejich rodokmen: kdo se z koho vyvíjí, čím a kteří příbuzní přibyli v dalších generacích.',
      'All 151 original Pokémon and their family tree: who evolves from whom, how, and which relatives later generations added.',
    ) +
    '</p></div><div class="history-stats">' +
    stat('151', 'Pokémon') +
    stat(f(fams.length), plural(fams.length, ['rodina', 'rodiny', 'rodin'], ['family', 'families'])) +
    stat(f(lone), t('bez vývoje', 'no evolution')) +
    stat('+' + f(later), t('pozdějších příbuzných', 'later relatives')) +
    (mine ? stat(f(mine) + ' / 151', t('ve sbírce', 'in collection')) : '') +
    '</div></div></section>' +
    tools(ctx) +
    (sel.layout === 'grid' ? gridView(ctx) : treeView(ctx, fams)) +
    '<p class="fineprint history-foot">' +
    t('Data Pokédexu: ', 'Pokédex data: ') +
    source(d.source, 'PokeAPI') +
    ' (BSD-3-Clause). ' +
    t(
      'Obrázky jsou karty z katalogu Rarityfolia, u každé karty je uveden zdroj. Pokémon a jména Pokémonů jsou ochranné známky společnosti Nintendo. Neoficiální fanouškovská aplikace.',
      'Pictures are cards from the Rarityfolio catalogue; each card credits its source. Pokémon and Pokémon character names are trademarks of Nintendo. Unofficial fan app.',
    ) +
    '</p></div>'
  );
}

function tools({ q, sel }) {
  const base = { view: 'dex', layout: q.layout, type: q.type, only: q.only };
  const layouts = [
    ['tree', t('Rodokmen', 'Family tree')],
    ['grid', t('Mřížka', 'Grid')],
  ].map(([v, text]) => ['history', { ...base, layout: v === 'tree' ? undefined : v }, text, sel.layout === v]);
  const types = Object.keys(TYPES)
    .filter((k) => data.species.some((s) => isGen1(s) && s.types.includes(k)))
    .map((k) =>
      anchor('history', { ...base, type: sel.type === k ? undefined : k }, typeName(k), 'chip dex-type-chip' + (sel.type === k ? ' is-active' : ''), 'data-type="' + k + '"' + (sel.type === k ? ' aria-pressed="true"' : '')),
    )
    .join('');
  return (
    '<div class="history-tools"><div class="toolbar"><label class="searchbox">' +
    icon('search', 18) +
    '<input class="input" id="history-q" type="search" autocomplete="off" enterkeyhint="search" value="' +
    e(q.find || '') +
    '" placeholder="' +
    t('Jméno nebo číslo Pokémona', 'Pokémon name or number') +
    '" aria-label="' +
    t('Hledat v Pokédexu', 'Search the Pokédex') +
    '"></label>' +
    (sel.layout === 'tree'
      ? anchor('history', { ...base, only: sel.only ? undefined : 1 }, icon('check', 18) + '<span>' + t('Jen 1. generace', 'Gen 1 only') + '</span>', 'btn ' + (sel.only ? 'btn-soft' : 'btn-secondary'), 'aria-pressed="' + sel.only + '"')
      : '') +
    '</div><div class="history-switch">' +
    segmented(layouts, t('Zobrazení', 'Display')) +
    '</div><div class="chip-scroll dex-types" role="group" aria-label="' +
    t('Typ', 'Type') +
    '">' +
    types +
    '</div><div class="history-find" id="history-find" aria-live="polite"></div></div>'
  );
}

/* ---------- Pieces ---------- */
const typeDots = (s) => '<span class="dex-types-row">' + s.types.map((x) => '<span class="dex-type" data-type="' + x + '">' + e(typeName(x)) + '</span>').join('') + '</span>';
function art(s, owned) {
  const c = owned?.get(s.dex)?.card;
  return '<span class="dex-art" data-type="' + s.types[0] + '">' + (c ? photo(c) : '<span class="dex-art-num">' + s.dex + '</span>') + '</span>';
}
const ownedMark = (s, owned) => (owned?.get(s.dex)?.owned ? '<span class="dex-owned" title="' + t('Ve sbírce', 'In collection') + '">' + icon('check', 12) + '</span>' : '');

function node(ctx, s, current) {
  const later = !isGen1(s);
  return action(
    'history-dex-open',
    art(s, ctx.owned) +
      '<span class="evo-text"><span class="dex-num">' + num(s.dex) + (later ? ' · Gen ' + s.gen : '') + '</span><b>' + e(pokeName(s)) + '</b>' + typeDots(s) + '</span>' +
      ownedMark(s, ctx.owned),
    'evo-node' + (later ? ' is-later' : '') + (s.dex === current ? ' is-current' : ''),
    'data-dex="' + s.dex + '" data-text="' + e(searchText(s)) + '" aria-haspopup="dialog"',
  );
}
function branch(ctx, s, only, current) {
  const kids = kidsOf(ctx.d, s, only);
  return (
    '<div class="evo-branch">' +
    node(ctx, s, current) +
    (kids.length
      ? '<ul class="evo-kids">' +
        kids.map((k) => '<li><div class="evo-step"><span class="evo-how">' + e(howText(k.how)) + '</span>' + branch(ctx, k, only, current) + '</div></li>').join('') +
        '</ul>'
      : '') +
    '</div>'
  );
}
/** One evolution family as a tree. */
export function familyTree(ctx, fam, { only = false, current = 0 } = {}) {
  return '<div class="evo-tree">' + roots(ctx.d, fam, only).map((r) => branch(ctx, r, only, current)).join('') + '</div>';
}

/* ---------- Views ---------- */
function treeView(ctx, fams) {
  const { d, sel } = ctx;
  const list = fams
    .map((fam) => fam.slice().sort((a, b) => a.dex - b.dex))
    .sort((a, b) => a.find(isGen1).dex - b.find(isGen1).dex)
    .filter((fam) => !sel.type || fam.some((s) => isGen1(s) && s.types.includes(sel.type)));
  if (!list.length) return empty(t('Výběru nic neodpovídá', 'Nothing matches this selection'), '', anchor('history', { view: 'dex' }, t('Celý Pokédex', 'Whole Pokédex'), 'btn btn-secondary'), 'pokeball');
  return (
    '<div class="evo-families">' +
    list
      .map((fam) => {
        const gen1 = fam.filter(isGen1);
        const first = gen1[0];
        const extra = fam.length - gen1.length;
        return (
          '<article class="panel evo-family" data-text="' + e(fam.map(searchText).join(' ')) + '" style="--dex-c:var(--type-' + first.types[0] + ')"><header class="evo-family-head"><h2>' +
          e(pokeName(first)) +
          (gen1.length > 1 ? ' ' + t('a rodina', 'and family') : '') +
          '</h2><span class="fineprint">' +
          (fam.length === 1
            ? t('Nevyvíjí se', 'Does not evolve')
            : f(gen1.length) + ' ' + t('z Kanta', 'from Kanto') + (extra && !sel.only ? ' · +' + f(extra) + ' ' + t('později', 'later') : '')) +
          (first.legendary ? ' · ' + t('Legendární', 'Legendary') : first.mythical ? ' · ' + t('Mýtický', 'Mythical') : '') +
          '</span></header>' +
          familyTree(ctx, fam, { only: sel.only }) +
          '</article>'
        );
      })
      .join('') +
    '</div>'
  );
}
function gridView(ctx) {
  const { d, sel, owned } = ctx;
  const list = d.species.filter((s) => isGen1(s) && (!sel.type || s.types.includes(sel.type)));
  return (
    '<div class="dex151-grid">' +
    list
      .map((s) =>
        action(
          'history-dex-open',
          art(s, owned) + '<span class="dex-num">' + num(s.dex) + '</span><b>' + e(pokeName(s)) + '</b>' + typeDots(s) + '<small>' + e(stageName(stage(d, s))) + '</small>' + ownedMark(s, owned),
          'dex151-cell',
          'data-dex="' + s.dex + '" data-text="' + e(searchText(s)) + '" aria-haspopup="dialog"',
        ),
      )
      .join('') +
    '</div>'
  );
}

/* ---------- Detail sheet ---------- */
async function openSpecies(dex) {
  const [d, owned] = await Promise.all([dexData(), binder()]);
  const s = d.byDex.get(Number(dex));
  if (!s) return;
  const ctx = { d, q: route().q, owned };
  const parent = d.byDex.get(s.from);
  const kids = d.kids.get(s.dex) || [];
  const b = owned?.get(s.dex);
  const others = Object.entries(s.names || {})
    .filter(([k, v]) => ['de', 'fr', 'ja'].includes(k) && v !== s.name)
    .map(([k, v]) => '<span class="mini-chip">' + k.toUpperCase() + ' ' + e(v) + '</span>')
    .join('');
  const fact = (k, v) => '<div><dt>' + k + '</dt><dd>' + v + '</dd></div>';
  modal(
    '<div class="dex-sheet" style="--dex-c:var(--type-' + s.types[0] + ')"><div class="dex-sheet-head">' +
      art(s, owned) +
      '<div><span class="eyebrow">' + num(s.dex) + ' · Gen ' + s.gen + '</span>' + typeDots(s) + (others ? '<span class="tl-tags">' + others + '</span>' : '') + '</div></div>' +
      '<dl class="dex-facts">' +
      fact(t('Stupeň', 'Stage'), e(stageName(stage(d, s)))) +
      (parent ? fact(t('Vyvíjí se z', 'Evolves from'), e(pokeName(parent)) + (s.how ? ' · ' + e(howText(s.how)) : '')) : '') +
      (kids.length ? fact(t('Vyvíjí se v', 'Evolves into'), kids.map((k) => e(pokeName(k))).join(', ')) : '') +
      (b ? fact(t('Karty', 'Cards'), f(b.cards) + (b.owned ? ' · ' + t('ve sbírce ', 'owned ') + f(b.owned) : '')) : '') +
      '</dl><section class="hd-section"><h3>' + t('Rodokmen', 'Family tree') + '</h3>' +
      familyTree(ctx, d.families.get(s.chain), { current: s.dex }) +
      '</section><div class="sheet-foot">' +
      anchor('v2-species', { dex: s.dex }, label('cards', t('Karty Pokémona', 'Pokémon cards')), 'btn btn-primary') +
      anchor('history', { pokemon: s.name }, label('clock', t('Na časové ose', 'On the timeline')), 'btn btn-secondary') +
      '</div><p class="fineprint">' + t('Více o Pokémonovi: ', 'More about this Pokémon: ') + source('https://bulbapedia.bulbagarden.net/wiki/' + encodeURIComponent(s.name.replace(/ /g, '_')) + '_(Pok%C3%A9mon)', 'Bulbapedia') + ' · ' + source('https://pokeapi.co/api/v2/pokemon-species/' + s.dex, 'PokeAPI') + '</p></div>',
    { title: pokeName(s) },
  );
}

/* ---------- Search ---------- */
export function pokedexInput(el, root) {
  const needle = el.value.trim().toLowerCase().replace(/^#0*/, '');
  const items = root.querySelectorAll('.evo-family, .dex151-cell');
  let shown = 0;
  for (const it of items) {
    const hit = !needle || it.dataset.text.includes(needle);
    it.hidden = !hit;
    shown += hit;
  }
  for (const n of root.querySelectorAll('.evo-family:not([hidden]) .evo-node')) n.classList.toggle('is-hit', !!needle && n.dataset.text.includes(needle));
  const out = root.querySelector('#history-find');
  if (out) out.innerHTML = needle ? '<span class="result-count"><b>' + f(shown) + '</b> ' + plural(shown, ['výsledek', 'výsledky', 'výsledků'], ['result', 'results']) + '</span>' : '';
  const { name, q } = route();
  if (name === 'history') history.replaceState(null, '', href('history', { ...q, find: el.value.trim() || undefined }));
}
export const pokedexActions = { 'history-dex-open': (btn) => openSpecies(btn.dataset.dex) };
