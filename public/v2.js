// Collector modules of Rarityfolio (merged into the single app at /).
// Heavy feature modules (AI grading CV/wizard, imports, trades, Pokédex, Japanese, etc.) are
// lazy-loaded on demand per route so initial mobile boot downloads ~70% less JS.
import { state, route, jpOn, href, api, storagePanel } from './ui.js';
// Old Japanese pages lead to the main catalogue, where Japanese sets now live (server/jp-catalogue.mjs).
const moved = (name, q) => (location.replace(href(name, q)), '');

const loaded = new Map();
let initialized = false;
const actions = {};
const forms = {};
const changes = [];

function wire(mod) {
  for (const [k, v] of Object.entries(mod)) {
    if (k.endsWith('Actions') && v && typeof v === 'object') Object.assign(actions, v);
    else if (k.endsWith('Forms') && v && typeof v === 'object') Object.assign(forms, v);
    else if (k.endsWith('Change') && typeof v === 'function' && !changes.includes(v)) changes.push(v);
  }
  return mod;
}

function load(path) {
  if (!loaded.has(path)) loaded.set(path, import(path).then(wire).catch(error => { loaded.delete(path); throw error; }));
  return loaded.get(path);
}

const ownHandle = (handle) => !!state.user?.member && String(handle || '').toLowerCase() === String(state.user.handle || '').toLowerCase();
const profileKey = (q) => (!q.handle || ownHandle(q.handle) ? 'profile' : 'trade');

export default {
  init() {
    if (initialized) return;
    initialized = true;
    if (/^#v2(\?|$)/.test(location.hash)) history.replaceState(null, '', '#dashboard');
    // A dot on the profile button while a message is unread (public/messages.js).
    const unread = () => load('./messages.js').then((m) => m.checkUnread()).catch(() => {});
    setTimeout(unread, 2500);
    setInterval(() => document.visibilityState === 'visible' && unread(), 120000);
    // Only load calendar module to migrate legacy /v2/ push subscriptions when PushManager exists.
    if ('serviceWorker' in navigator && 'PushManager' in window)
      setTimeout(() => {
        navigator.serviceWorker
          .getRegistrations()
          .then((regs) => {
            if (regs.some((r) => new URL(r.scope).pathname.startsWith('/v2'))) return load('./v2-calendar.js').then((m) => m.adoptPush());
          })
          .catch(() => {});
      }, 3000);
  },
  views(q) {
    return {
      v2: () => {
        location.replace('#dashboard');
        return '';
      },
      trade: () => load('./v2-trades.js').then((m) => m.tradesView(q, 'trade')),
      grades: () => load('./v2-grading.js').then((m) => m.gradingView(q)),
      'v2-copies': () => load('./v2-copies.js').then((m) => m.copiesView(q)),
      'v2-requests': () => load('./v2-copies.js').then((m) => m.requestsView(q)),
      'v2-goals': () => load('./v2-collect.js').then((m) => m.goalsView(q)),
      'v2-goal': () => load('./v2-collect.js').then((m) => m.goalView(q)),
      'v2-import': () => load('./v2-collect.js').then((m) => m.importView(q)),
      'v2-value': () => load('./v2-value.js').then((m) => m.valueView(q)),
      'v2-sealed': () => load('./v2-value.js').then((m) => m.sealedView(q)),
      'v2-dex': () => load('./v2-dex.js').then((m) => m.dexView(q)),
      'v2-species': () => (jpOn() && load('./v2-jp.js'), load('./v2-dex.js').then((m) => m.speciesView(q))),
      'v2-artists': () => load('./v2-dex.js').then((m) => m.artistsView(q)),
      'v2-artist': () => load('./v2-dex.js').then((m) => m.artistView(q)),
      'v2-binder': () => load('./v2-dex.js').then((m) => m.binderView(q)),
      'v2-calendar': () => load('./v2-calendar.js').then((m) => m.calendarView(q)),
      'v2-grading': () => load('./v2-grading.js').then((m) => m.gradingView(q)),
      'v2-trades': () => load('./v2-trades.js').then((m) => m.tradesView(q, 'v2-trades')),
      'v2-shops': () => load('./v2-trades.js').then((m) => m.shopsView(q)),
      'v2-trade-new': () => load('./v2-trades.js').then((m) => m.composeView(q)),
      'v2-trade': () => load('./v2-trades.js').then((m) => m.tradeView(q)),
      collector: () => load('./v2-profile.js').then((m) => m.collectorView(q)),
      'v2-trader': () => load('./v2-profile.js').then((m) => m.collectorView(q)),
      profile: async () => {
        // The public profile panel and the Messages row are extras: if either fails, the profile
        // with its settings and Sign out still opens (Lubos 2026-12-01: "This view could not load").
        const extra = (what, p) =>
          p.catch((err) => {
            console.error('profile ' + what, err);
            return '';
          });
        const [{ profileView }, panel, inbox, storage] = await Promise.all([
          import('./features.js'),
          extra('panel', load('./v2-profile.js').then((m) => m.publicProfilePanel())),
          extra('messages', load('./messages.js').then((m) => m.messagesRow())),
          extra('storage', api('v2/collection/storage', undefined, { timeout: 5000 }).then((s) => storagePanel(s, true))),
        ]);
        return profileView({ publicPanel: inbox + panel, storage });
      },
      'v2-fakes': () => load('./v2-trades.js').then((m) => m.fakesView(q)),
      'v2-moderation': () => load('./v2-safety.js').then((m) => m.moderationView(q)),
      'v2-blocked': () => load('./v2-safety.js').then((m) => m.blockedView(q)),
      'v2-jp': () => (jpOn() ? moved('sets', { lang: 'ja' }) : load('./v2-jp.js').then((m) => m.jpOffView())),
      'v2-jp-set': () => moved('cards', { set: 'ja-' + (q.id || '') }),
      'v2-search': () => load('./v2-jp.js').then((m) => m.searchView(q)),
      'v2-packs': () => load('./v2-products.js').then((m) => m.packsView(q)),
      centering: () =>
        (load('./v2-grade-centering.js'),
        q.detail
          ? load('./v2-grade-centering.js').then((m) => m.centeringView(q))
          : load('./v2-grade-wizard.js').then((m) => m.wizardView(q))),
      'grade-batch': () => load('./v2-grade-batch.js').then((m) => m.batchView(q)),
      // Fórum (server/forum.mjs): one main forum per topic, also inside own collections.
      forum: () => load('./forum.js').then((m) => m.forumView(q)),
      'forum-thread': () => load('./forum.js').then((m) => m.threadView(q)),
      'forum-new': () => load('./forum.js').then((m) => m.newThreadView(q)),
      // Výloha: an own collection shared by a secret link (/s/<token>, server/showcase.mjs).
      showcase: () => load('./showcase.js').then((m) => m.showcaseView(q)),
      // Zprávy (server/messages.mjs): Profile → Zprávy, a conversation, writing to a showcase's owner.
      messages: () => load('./messages.js').then((m) => m.messagesView(q)),
      message: () => load('./messages.js').then((m) => m.messageView(q)),
      'message-new': () => load('./messages.js').then((m) => m.messageNewView(q)),
    };
  },
  activeKey(name, q = {}) {
    if (name === 'collector' || name === 'v2-trader') return profileKey(q);
    return {
      'v2-goal': 'v2-goals',
      'v2-sealed': 'v2-value',
      'v2-species': 'v2-dex',
      'v2-artist': 'v2-artists',
      // Market tabs: a trade and its composer belong to Výměny, the price radar to Hlídám.
      'v2-trade': 'v2-trades',
      'v2-trade-new': 'v2-trades',
      'v2-fakes': 'trade',
      radar: 'wishlist',
      'v2-blocked': 'profile',
      'v2-grading': 'grades',
      centering: 'grades',
      'grade-batch': 'grades',
      'v2-jp-set': 'v2-jp',
      'forum-thread': 'forum',
      'forum-new': 'forum',
      messages: 'profile',
      message: 'profile',
      'message-new': 'profile',
    }[name];
  },
  change(el, app) {
    for (const fn of changes) if (fn(el, app)) return true;
    return false;
  },
  mounted(name, main) {
    if (name === 'card') {
      load('./v2-copies.js').then((m) => main.isConnected && m.mountCopies(main)).catch(console.error);
      load('./v2-grade-card.js').then((m) => main.isConnected && m.mountGradeCard(main)).catch(console.error);
      load('./offers.js').then((m) => main.isConnected && m.mountCardOffers(main)).catch(console.error);
    }
    if (name === 'v2-grading' || name === 'grades')
      load('./v2-grading.js').then((m) => main.isConnected && m.mountGrading(main)).catch(console.error);
    if (['trade', 'v2-trades', 'v2-shops', 'v2-trade-new', 'v2-trade', 'v2-fakes'].includes(name))
      load('./v2-trades.js').then((m) => main.isConnected && m.mountTrades(name, main)).catch(console.error);
    // Report / block on a public lot (lot-view.js renders the ⋯ button, v2-safety.js handles it).
    if (name === 'lot') load('./v2-safety.js').catch(console.error);
    if (name === 'showcase') load('./v2-safety.js').catch(console.error);
    if (name === 'message') load('./v2-safety.js').catch(console.error);
    // Reading a conversation or the inbox clears the dot on the profile button.
    if (name === 'messages' || name === 'message' || name === 'profile') load('./messages.js').then((m) => m.checkUnread()).catch(() => {});
    if (name === 'forum-thread')
      Promise.all([load('./v2-safety.js'), load('./forum.js')]).then(([, m]) => main.isConnected && m.mountForum(main)).catch(console.error);
    if (name === 'products' && route().q.id) load('./offers.js').then((m) => main.isConnected && m.mountProductOffers(main, route().q.id)).catch(console.error);
    if (name === 'products')
      load('./v2-products.js').then((m) => main.isConnected && m.mountProduct(main, route().q)).catch(console.error);
    if (name === 'centering') {
      const q = route().q;
      (q.detail
        ? load('./v2-grade-centering.js').then((m) => main.isConnected && m.mountCentering(main))
        : load('./v2-grade-wizard.js').then((m) => main.isConnected && m.mountWizard(main))
      ).catch(console.error);
    }
    if (name === 'grade-batch')
      load('./v2-grade-batch.js').then((m) => main.isConnected && m.mountBatch(main, route().q)).catch(console.error);
    if (name === 'scanner' && route().q.pick)
      load('./v2-grade-centering.js').then((m) => main.isConnected && m.mountScanGrading(main)).catch(console.error);
  },
  actions,
  forms,
};
