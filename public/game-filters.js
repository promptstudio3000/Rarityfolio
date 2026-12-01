// What each card game filters by in its lists, in its own words: the "Typ" picker, the names of
// rarities and finishes, and which quick filters the bar shows. The server side of ?kind= is
// server/card-kinds.mjs.
import { t, e, state, spaceLink, rarityName, RARITY_ORDER } from './ui.js';

export const activeGame = () => spaceLink.headers['X-Collector-Game'] || 'pokemon';

/* ---------- Names ---------- */
// Magic keeps Scryfall's finishes in the catalogue (rarities: rarityName in ui.js).
const FINISHES = { Nonfoil: ['Bez foilu', 'Non-foil'], Foil: ['Foil', 'Foil'], Etched: ['Etched foil', 'Etched foil'] };
export const variantName = (v) => (activeGame() === 'mtg' && FINISHES[v] ? t(...FINISHES[v]) : v);

// Series of Magic sets are product kinds in English (server/mtg-catalogue.mjs SET_GROUPS).
const SERIES = {
  'Magic · Expansions': ['Hlavní edice', 'Expansions'],
  'Magic · Commander': ['Commander', 'Commander'],
  'Magic · Masters': ['Masters a reprinty', 'Masters & reprints'],
  'Magic · Supplemental': ['Doplňkové', 'Supplemental'],
  'Magic · Promos': ['Promo a žetony', 'Promos & tokens'],
};
export const seriesName = (series) => (SERIES[series] ? t(...SERIES[series]) : series);
/** Series in the order a collector expects (main sets first); series without a rank keep their place. */
export function seriesOrder(list) {
  const rank = (x) => Object.keys(SERIES).indexOf(x);
  return list.every((x) => rank(x) >= 0) ? [...list].sort((a, b) => rank(a) - rank(b)) : list;
}

/* ---------- Typ ---------- */
const dot = (k) => '<i class="kind-dot" data-kind="' + e(k) + '" aria-hidden="true"></i>';
const KINDS = {
  pokemon: () => [
    ['pokemon', t('Pokémoni', 'Pokémon'), ''],
    ['trainer', t('Trenéři', 'Trainers'), ''],
    ['energy', t('Energie', 'Energy'), ''],
    ...[
      ['grass', 'Tráva', 'Grass'],
      ['fire', 'Oheň', 'Fire'],
      ['water', 'Voda', 'Water'],
      ['lightning', 'Elektřina', 'Lightning'],
      ['psychic', 'Psychika', 'Psychic'],
      ['fighting', 'Boj', 'Fighting'],
      ['darkness', 'Temnota', 'Darkness'],
      ['metal', 'Kov', 'Metal'],
      ['dragon', 'Drak', 'Dragon'],
      ['fairy', 'Víla', 'Fairy'],
      ['colorless', 'Bezbarvá', 'Colorless'],
    ].map(([k, cs, en]) => [k, t(cs, en), t('Typ Pokémona', 'Pokémon type'), dot(k)]),
  ],
  ygo: () => [
    ['monster', t('Monstra', 'Monsters'), ''],
    ['spell', t('Kouzla', 'Spells'), ''],
    ['trap', t('Pasti', 'Traps'), ''],
    ...[
      ['normal', 'Normální', 'Normal'],
      ['effect', 'Efektová', 'Effect'],
      ['fusion', 'Fúzní', 'Fusion'],
      ['ritual', 'Rituální', 'Ritual'],
      ['synchro', 'Synchro', 'Synchro'],
      ['xyz', 'Xyz', 'Xyz'],
      ['pendulum', 'Pendulum', 'Pendulum'],
      ['link', 'Link', 'Link'],
      ['tuner', 'Tuner', 'Tuner'],
    ].map(([k, cs, en]) => [k, t(cs, en), t('Druh monstra', 'Monster family')]),
  ],
};
KINDS.mtg = () =>
  [
    ['creature', 'Bytost', 'Creature'],
    ['instant', 'Instant', 'Instant'],
    ['sorcery', 'Sorcery', 'Sorcery'],
    ['artifact', 'Artefakt', 'Artifact'],
    ['enchantment', 'Očarování', 'Enchantment'],
    ['planeswalker', 'Planeswalker', 'Planeswalker'],
    ['land', 'Země', 'Land'],
    ['battle', 'Bitva', 'Battle'],
    ['legendary', 'Legendární', 'Legendary'],
    ['token', 'Žeton', 'Token'],
  ].map(([k, cs, en]) => [k, t(cs, en), '']);
/** Magic colours: the five, colourless and multicolour. */
const mtgColors = () =>
  [
    ['w', 'Bílá', 'White'],
    ['u', 'Modrá', 'Blue'],
    ['b', 'Černá', 'Black'],
    ['r', 'Červená', 'Red'],
    ['g', 'Zelená', 'Green'],
    ['c', 'Bezbarvá', 'Colourless'],
    ['m', 'Vícebarevná', 'Multicolour'],
  ].map(([k, cs, en]) => [k, t(cs, en), '', dot('mtg-' + k)]);
const mtgFormats = () => [
  ['standard', 'Standard'],
  ['pioneer', 'Pioneer'],
  ['modern', 'Modern'],
  ['legacy', 'Legacy'],
  ['vintage', 'Vintage'],
  ['commander', 'Commander'],
  ['pauper', 'Pauper'],
];
/** Rows of the "Typ" picker in the active game: [value, label, group, lead]. Empty: the game has none. */
export const kinds = () => KINDS[activeGame()]?.() || [];
export const kindName = (k) => kinds().find(([v]) => v === k)?.[1] || k;

/**
 * Filters of the active game, in the order of the bar: { key, caption, all, rows: [[value, label, group?, lead?]], quick }.
 * `quick` ones are chips of the bar; all of them are in the filter sheet. The binder filter is added by the list itself.
 */
export function gameFilters() {
  const game = activeGame();
  const o = state.opts;
  const byRank = (a, b) => (RARITY_ORDER.indexOf(a) + 1 || 99) - (RARITY_ORDER.indexOf(b) + 1 || 99);
  const rarity = { key: 'rarity', caption: t('Rarita', 'Rarity'), all: t('Všechny rarity', 'All rarities'), quick: true };
  const kind = { key: 'kind', caption: t('Typ', 'Type'), all: t('Všechny typy', 'All types'), rows: kinds(), quick: true };
  const variant = { key: 'variant', caption: t('Varianta', 'Variant'), all: t('Všechny varianty', 'All variants'), rows: o.variants.map((v) => [v, v]), quick: true };
  if (game === 'mtg')
    return [
      { key: 'color', caption: t('Barva', 'Colour'), all: t('Všechny barvy', 'All colours'), rows: mtgColors(), quick: true },
      kind,
      { ...rarity, rows: [...o.rarities].sort(byRank).map((v) => [v, rarityName(v)]) },
      { ...variant, caption: t('Úprava', 'Finish'), all: t('Všechny úpravy', 'All finishes'), rows: o.variants.map((v) => [v, variantName(v)]) },
      {
        key: 'mv',
        caption: t('Cena many', 'Mana value'),
        all: t('Jakákoli', 'Any'),
        rows: [0, 1, 2, 3, 4, 5, 6, 7].map((n) => [String(n), n === 7 ? '7+' : String(n)]),
        quick: false,
      },
      { key: 'format', caption: t('Formát', 'Format'), all: t('Všechny formáty', 'All formats'), rows: mtgFormats(), quick: false },
    ];
  // A Yu-Gi-Oh! print is its rarity: the same card comes in several, each its own printing.
  if (game === 'ygo') return [kind, { ...variant, caption: rarity.caption, all: rarity.all }];
  // One Piece has Cardmarket's versions only ("Promo V.2", "The Best (Asia)"): too many for a chip.
  if (game === 'op') return [{...rarity, rows:o.rarities.map(v => [v,v])}, ...(kind.rows.length ? [kind] : []), { ...variant, caption: t('Verze', 'Version'), all: t('Všechny verze', 'All versions'), quick: false }];
  return [{ ...rarity, rows: o.rarities.map((v) => [v, v]) }, kind, variant];
}
/** Keys that narrow a list (for the count line and "clear filters"). */
export const FILTER_KEYS = ['variant', 'rarity', 'kind', 'color', 'mv', 'format'];
