// Collector modules of Pokelandia (once the separate /v2/ edition, now part of the one app).
// app.js always loads this module and merges what it returns: navigation, views, click
// actions and forms. Routes keep their historical v2-* names so old links still work.
import { state, t, route } from './ui.js';
import { mountCopies, copiesView, requestsView, copyActions, copyForms } from './v2-copies.js';
import { goalsView, goalView, importView, collectActions, collectForms, collectChange } from './v2-collect.js';
import { valueView, sealedView, valueActions, valueForms } from './v2-value.js';
import { dexView, speciesView, artistsView, artistView, binderView, dexActions, dexForms, dexChange } from './v2-dex.js';
import { calendarView, calendarActions, calendarChange, adoptPush } from './v2-calendar.js';
import { gradingView, mountGrading, gradingActions, gradingForms, gradingChange } from './v2-grading.js';
import { tradesView, composeView, tradeView, fakesView, mountTrades, tradeActions, tradeForms } from './v2-trades.js';
import { collectorView, publicProfilePanel, profileKey, profileActions, profileForms, profileChange } from './v2-profile.js';
import { profileView } from './features.js';
import { jpView, jpSetView, searchView, jpActions, jpForms } from './v2-jp.js';
import { mountProduct, packsView, packsChange, packsForms } from './v2-products.js';
import { centeringView, mountCentering, mountScanGrading, centeringActions } from './v2-grade-centering.js';
import { wizardView, mountWizard } from './v2-grade-wizard.js';
import { batchView, mountBatch, batchActions } from './v2-grade-batch.js';

/** Collector entries placed into the app's own navigation groups. */
const extraItems = () => ({
  'v2-copies': ['v2-copies', 'tag', t('Moje kusy', 'My copies')],
  'v2-goals': ['v2-goals', 'star', t('Cíle sbírky', 'Collection goals')],
  'v2-value': ['v2-value', 'up', t('Hodnota a zisk', 'Value & profit')],
  'v2-jp': ['v2-jp', 'globe', t('Japonské karty', 'Japanese cards')],
  'v2-dex': ['v2-dex', 'pokeball', t('Pokédex', 'Pokédex')],
  'v2-artists': ['v2-artists', 'image', t('Ilustrátoři', 'Illustrators')],
  'v2-search': ['v2-search', 'search', t('Hledat ve všech jazycích', 'Search all languages')],
  'v2-calendar': ['v2-calendar', 'bell', t('Kalendář a upozornění', 'Calendar & alerts')],
  'v2-packs': ['v2-packs', 'box', t('Statistiky balíčků', 'Pull statistics')],
  'v2-binder': ['v2-binder', 'grid', t('Plán binderu', 'Binder plan')],
  'v2-import': ['v2-import', 'upload', t('Import a export', 'Import & export')],
  collector: state.user?.member ? ['collector', 'user', t('Můj veřejný profil', 'My public profile')] : null,
  'v2-requests': state.user?.admin ? ['v2-requests', 'settings', t('Návrhy tisků', 'Printing reports')] : null,
});
// Order inside each group of app.js (Collection, Catalogue, Market & community, Tools).
// Entries app.js adds later and this list does not know yet stay at the end of their group.
const LAYOUT = [
  ['dashboard', 'collection', 'v2-copies', 'missing', 'wishlist', 'v2-goals', 'v2-value', 'changes'],
  ['sets', 'cards', 'v2-jp', 'v2-dex', 'v2-artists', 'v2-search', 'history', 'v2-calendar', 'scanner'],
  ['products', 'v2-packs', 'radar', 'trade', 'collector'],
  ['grades', 'v2-binder', 'v2-import', 'unidentified', 'v2-requests', 'admin'],
];

export default {
  init() {
    // Bookmarks of the former "What's new in V2" page land on the overview.
    if (/^#v2(\?|$)/.test(location.hash)) history.replaceState(null, '', '#dashboard');
    // Push subscriptions made under the former /v2/ worker move to the app's worker.
    setTimeout(() => adoptPush().catch(() => {}), 3000);
  },
  navGroups(groups) {
    const extra = extraItems();
    const out = groups.map(([caption, items], i) => {
      const own = new Map(items.map((it) => [it[0], it]));
      const order = LAYOUT[i] || [];
      const placed = order.map((k) => own.get(k) || extra[k]).filter(Boolean);
      const rest = items.filter((it) => !order.includes(it[0]));
      return [caption, [...placed, ...rest].map((it) => (it[0] === 'grades' ? [it[0], it[1], t('Grading', 'Grading'), it[3]] : it))];
    });
    // A collector entry whose group app.js no longer has still appears, in the last group.
    const shown = new Set(out.flatMap(([, items]) => items.map((it) => it[0])));
    const lost = Object.values(extra).filter((it) => it && !shown.has(it[0]));
    if (lost.length && out.length) out[out.length - 1][1].push(...lost);
    return out;
  },
  views(q) {
    return {
      v2: () => {
        location.replace('#dashboard');
        return '';
      },
      trade: () => tradesView(q),
      grades: () => gradingView(q),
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
      // Public collector profile; #v2-trader is its older address.
      collector: () => collectorView(q),
      'v2-trader': () => collectorView(q),
      profile: async () => profileView({ publicPanel: await publicProfilePanel() }),
      'v2-fakes': fakesView,
      'v2-jp': jpView,
      'v2-jp-set': () => jpSetView(q),
      'v2-search': () => searchView(q),
      'v2-packs': () => packsView(q),
      // AI grading (design/GRADING-AI.md): the full-screen wizard, its measurement detail, batches.
      centering: () => (q.detail ? centeringView(q) : wizardView(q)),
      'grade-batch': () => batchView(q),
    };
  },
  activeKey(name, q = {}) {
    if (name === 'collector' || name === 'v2-trader') return profileKey(q);
    return {
      'v2-goal': 'v2-goals',
      'v2-sealed': 'v2-value',
      'v2-species': 'v2-dex',
      'v2-artist': 'v2-artists',
      'v2-trades': 'trade',
      'v2-trade': 'trade',
      'v2-trade-new': 'trade',
      'v2-fakes': 'trade',
      'v2-grading': 'grades',
      centering: 'grades',
      'grade-batch': 'grades',
      'v2-jp-set': 'v2-jp',
    }[name];
  },
  change: (el, app) => collectChange(el, app) || dexChange(el, app) || calendarChange(el, app) || gradingChange(el, app) || packsChange(el, app) || profileChange(el, app),
  mounted(name, main) {
    if (name === 'card') mountCopies(main);
    if (name === 'v2-grading' || name === 'grades') mountGrading(main);
    mountTrades(name, main);
    if (name === 'products') mountProduct(main, route().q);
    if (name === 'centering') (route().q.detail ? mountCentering : mountWizard)(main);
    if (name === 'grade-batch') mountBatch(main, route().q);
    if (name === 'scanner') mountScanGrading(main);
  },
  actions: { ...copyActions, ...collectActions, ...valueActions, ...dexActions, ...calendarActions, ...gradingActions, ...tradeActions, ...jpActions, ...profileActions, ...centeringActions, ...batchActions },
  forms: { ...copyForms, ...collectForms, ...valueForms, ...dexForms, ...gradingForms, ...tradeForms, ...jpForms, ...packsForms, ...profileForms },
};
