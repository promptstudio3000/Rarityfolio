// V2 collector edition. app.js loads this module only under /v2/ and merges what it
// returns: navigation, views, click actions and forms. Everything else is shared with V1.
import { state, t, e, icon, pageHead, route } from './ui.js';
import { mountCopies, copiesView, requestsView, copyActions, copyForms } from './v2-copies.js';
import { goalsView, goalView, importView, collectActions, collectForms, collectChange } from './v2-collect.js';
import { valueView, sealedView, valueActions, valueForms } from './v2-value.js';
import { dexView, speciesView, artistsView, artistView, binderView, dexActions, dexForms, dexChange } from './v2-dex.js';
import { calendarView, calendarActions, calendarChange } from './v2-calendar.js';
import { gradingView, mountGrading, gradingActions, gradingForms, gradingChange } from './v2-grading.js';
import { tradesView, composeView, tradeView, traderView, fakesView, mountTrades, tradeActions, tradeForms } from './v2-trades.js';
import { jpView, jpSetView, searchView, jpActions, jpForms } from './v2-jp.js';
import { mountProduct, packsView, packsChange, packsForms } from './v2-products.js';

const ready = 'ready',
  next = 'next',
  later = 'later';
// Delivery plan of the collector edition (STRATEGIE-SBERATEL.md). Kept in the UI so testers
// see what already works in V2 and what is coming.
const phases = () => [
  [ready, 'P0', t('Základ V2 a přepínač verzí', 'V2 foundation and version switch'), t('Samostatná adresa /v2/, vlastní offline cache, společný účet a sbírka.', 'Own /v2/ address and offline cache, same account and collection.')],
  [ready, 'P1', t('Kusy se stavem, jazykem a nákupní cenou', 'Copies with condition, language and purchase price'), t('Každý kus může mít stav MT–PO, datum, původ, fotku a cenu. Export CSV a JSON. Návrh chybějícího tisku.', 'Each copy can carry MT–PO condition, date, origin, photo and price. CSV and JSON export. Report a missing printing.')],
  [ready, 'P2', t('Cíle sbírky a import CSV', 'Collection goals and CSV import'), t('Základní set, master set nebo vlastní výběr variant. Import z Collectr, Dex, Cardmarketu, TCGplayeru i vlastní tabulky s náhledem.', 'Base set, master set or a custom variant filter. Import from Collectr, Dex, Cardmarket, TCGplayer or any spreadsheet, with a preview.')],
  [ready, 'P3', t('Hodnota, zisk a sealed', 'Value, profit and sealed'), t('Zisk a ztráta podle nákupních cen kusů, rozpad po albech a edicích, největší pohyby, sealed balení ve sbírce. Vývoj hodnoty v čase je na Přehledu.', 'Profit and loss from purchase prices, by binder and set, biggest movers, sealed products. Value over time is on the Overview.')],
  [ready, 'P4', t('Pokémoni, ilustrátoři a binder', 'Pokémon, illustrators and binder'), t('Pokédex binder 1–1025 s nejlevnější chybějící kartou, stránky Pokémonů a ilustrátorů, plán binderu na 4, 9 nebo 12 kapes s tiskem a hledáním pozice.', 'A 1–1025 Pokédex binder with the cheapest missing card, Pokémon and illustrator pages, a 4/9/12-pocket binder plan with printing and pocket finder.')],
  [ready, 'P5', t('Kalendář a upozornění', 'Calendar and notifications'), t('Vydání anglických a japonských edic se zdroji, odběr do kalendáře v telefonu (iCal), upozornění na slevy hlídaných karet a nové edice.', 'English and Japanese releases with sources, a calendar feed for your phone (iCal), notifications for wishlist price drops and new sets.')],
  [ready, 'P6', t('Grading', 'Grading'), t('Ověření certifikátu PSA, který vyplní kartu, známku a populaci, a kalkulačka, zda se grading vyplatí, s ceníky PSA (Frankfurt), CGC, PCA a ACE.', 'PSA certificate lookup that fills in card, grade and population, plus a calculator for whether grading pays off with PSA (Frankfurt), CGC, PCA and ACE prices.')],
  [ready, 'P7', t('Statistiky balíčků a obsah balení', 'Pull statistics and product contents'), t('Šance na rarity z publikovaných studií a z celých balíčků sběratelů (od 30 balíčků a 5 sběratelů, interval 95 %), u balení obsah podle výrobce propojený s edicemi a promo kartami.', 'Rarity odds from published studies and collectors’ complete packs (from 30 packs and 5 collectors, 95 % interval); product contents from the publisher linked to sets and promo cards.')],
  [ready, 'P8', t('Výměny více za více', 'Multi-card trades'), t('Párování nabídek s hledanými kartami, vyrovnání doplatkem v CZK, rezervace a předání potvrzené oběma stranami, hodnocení, region, vitrína alb a průvodce padělky.', 'Offer matching, CZK top-up, reservation and handover confirmed by both sides, reviews, region, binder showcase and a counterfeit guide.')],
  [ready, 'P10', t('Další jazyky a éry', 'More languages and eras'), t('Japonské edice všech ér (TCGdex) s vlastní sbírkou, rarity a ceny u SV a MEGA, hledání podle německých, francouzských, španělských, italských, portugalských i japonských jmen, jména karet v dalších jazycích.', 'Japanese sets from every era (TCGdex) with their own collection, rarity and prices for SV and MEGA, search by German, French, Spanish, Italian, Portuguese or Japanese names, card names in other languages.')],
];

function whatsNew() {
  const chip = (s) =>
    s === ready
      ? '<span class="chip ok">' + t('Hotovo', 'Ready') + '</span>'
      : s === next
        ? '<span class="chip accent">' + t('Právě vzniká', 'In progress') + '</span>'
        : '<span class="chip">' + t('Plánováno', 'Planned') + '</span>';
  return (
    pageHead({
      eyebrow: 'V2 beta',
      title: t('Sběratelská edice', 'Collector edition'),
      sub: e(
        t(
          'V2 používá stejný účet a stejnou sbírku jako V1. Nové funkce přibývají sem postupně, V1 zůstává beze změny.',
          'V2 uses the same account and collection as V1. New features land here step by step; V1 stays as it is.',
        ),
      ),
      actions: '<a class="btn btn-secondary" href="/">' + icon('left', 18) + '<span>' + t('Zpět na V1', 'Back to V1') + '</span></a>',
    }) +
    '<section class="panel"><div class="panel-head"><h2>' +
    icon('sparkles', 18) +
    t('Plán sběratelské edice', 'Collector edition roadmap') +
    '</h2></div>' +
    '<div class="list v2-roadmap">' +
    phases()
      .map(
        ([s, code, title, sub]) =>
          '<div class="row" data-state="' +
          s +
          '"><span class="row-icon v2-phase">' +
          code +
          '</span><span class="row-main"><span class="row-title">' +
          e(title) +
          '</span><span class="row-sub">' +
          e(sub) +
          '</span></span><span class="row-end">' +
          chip(s) +
          '</span></div>',
      )
      .join('') +
    '</div></section>' +
    '<p class="fineprint v2-note">' +
    e(
      t(
        'Neoficiální fanouškovská aplikace bez vazby na Nintendo, Creatures, GAME FREAK a The Pokémon Company.',
        'Unofficial fan app, not affiliated with Nintendo, Creatures, GAME FREAK or The Pokémon Company.',
      ),
    ) +
    '</p>'
  );
}

export default {
  init() {
    document.documentElement.dataset.ui = 'v2';
  },
  navGroups(groups) {
    return [
      ...groups,
      [
        t('Sběratelská edice', 'Collector edition'),
        [
          ['v2-goals', 'star', t('Cíle sbírky', 'Collection goals')],
          ['v2-value', 'up', t('Hodnota a zisk', 'Value & profit')],
          ['v2-dex', 'pokeball', t('Pokédex binder', 'Pokédex binder')],
          ['v2-artists', 'image', t('Ilustrátoři', 'Illustrators')],
          ['v2-binder', 'grid', t('Plán binderu', 'Binder plan')],
          ['v2-calendar', 'bell', t('Kalendář a upozornění', 'Calendar & alerts')],
          ['v2-grading', 'award', t('Grading', 'Grading')],
          ['v2-trades', 'trade', t('Výměny více za více', 'Multi-card trades')],
          ['v2-jp', 'globe', t('Japonské karty', 'Japanese cards')],
          ['v2-search', 'search', t('Hledat ve všech jazycích', 'Search in all languages')],
          ['v2-packs', 'box', t('Statistiky balíčků', 'Pull statistics')],
          ['v2-copies', 'tag', t('Moje kusy', 'My copies')],
          ['v2-import', 'upload', t('Import a export', 'Import & export')],
          state.user?.admin ? ['v2-requests', 'settings', t('Návrhy tisků', 'Printing reports')] : null,
          ['v2', 'sparkles', t('Novinky ve V2', 'What’s new in V2')],
        ].filter(Boolean),
      ],
    ];
  },
  views(q) {
    return {
      v2: whatsNew,
      'v2-copies': copiesView,
      'v2-requests': requestsView,
      'v2-goals': goalsView,
      'v2-goal': () => goalView(q),
      'v2-import': () => importView(q),
      'v2-value': () => valueView(q),
      'v2-sealed': () => sealedView(q),
      'v2-dex': () => dexView(q),
      'v2-species': () => speciesView(q),
      'v2-artists': () => artistsView(q),
      'v2-artist': () => artistView(q),
      'v2-binder': () => binderView(q),
      'v2-calendar': () => calendarView(q),
      'v2-grading': () => gradingView(q),
      'v2-trades': () => tradesView(q),
      'v2-trade-new': () => composeView(q),
      'v2-trade': () => tradeView(q),
      'v2-trader': () => traderView(q),
      'v2-fakes': fakesView,
      'v2-jp': jpView,
      'v2-jp-set': () => jpSetView(q),
      'v2-search': () => searchView(q),
      'v2-packs': () => packsView(q),
    };
  },
  activeKey(name) {
    return { 'v2-goal': 'v2-goals', 'v2-sealed': 'v2-value', 'v2-species': 'v2-dex', 'v2-artist': 'v2-artists', 'v2-trade': 'v2-trades', 'v2-trade-new': 'v2-trades', 'v2-trader': 'v2-trades', 'v2-fakes': 'v2-trades', 'v2-jp-set': 'v2-jp' }[name];
  },
  change: (el, app) => collectChange(el, app) || dexChange(el, app) || calendarChange(el, app) || gradingChange(el, app) || packsChange(el, app),
  mounted(name, main) {
    if (name === 'card') mountCopies(main);
    if (name === 'v2-grading') mountGrading(main);
    mountTrades(name, main);
    if (name === 'products') mountProduct(main, route().q);
  },
  actions: { ...copyActions, ...collectActions, ...valueActions, ...dexActions, ...calendarActions, ...gradingActions, ...tradeActions, ...jpActions },
  forms: { ...copyForms, ...collectForms, ...valueForms, ...dexForms, ...gradingForms, ...tradeForms, ...jpForms, ...packsForms },
};
