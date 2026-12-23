// P5 · collector calendar (releases, prereleases, products) and notifications on this device.
import { localStore, state, t, e, f, icon, api, action, anchor, pageHead, empty, segmented, toast, modal, toggle, plural, jpOn, csOrEn, tr } from './ui.js';

const kindName = (k) =>
  ({
    set: t('Edice', 'Set'),
    'special-set': t('Speciální edice', 'Special set'),
    prerelease: t('Předpremiéry', 'Prerelease'),
    product: t('Produkt', 'Product'),
    event: t('Událost', 'Event'),
  })[k] || k;
const statusChip = (s) => {
  const [cls, text, hint] = {
    official: ['ok', t('Oficiálně', 'Official'), t('Potvrzeno na pokemon.com nebo pokemon-card.com', 'Confirmed on pokemon.com or pokemon-card.com')],
    announced: ['', t('Ohlášeno', 'Announced'), t('Shodují se přehledy, oficiální potvrzení chybí', 'Trackers agree, no official confirmation yet')],
    rumor: ['warn', t('Neověřeno', 'Unconfirmed'), t('Jediný zdroj, datum se může změnit', 'Single source, the date may change')],
    catalog: ['', t('Katalog', 'Catalogue'), t('Datum vydání z katalogu Rarityfolia', 'Release date from the Rarityfolio catalogue')],
  }[s] || ['', s, ''];
  return '<span class="chip ' + cls + '" title="' + e(hint) + '">' + e(text) + '</span>';
};
const locale = () => (state.lang === 'cs' ? 'cs-CZ' : state.lang === 'en' ? 'en-GB' : state.lang);
const noon = (iso) => new Date((iso.length === 7 ? iso + '-01' : iso) + 'T12:00:00Z');
const monthTitle = (iso) => new Intl.DateTimeFormat(locale(), { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(noon(iso));
const weekday = (iso) => new Intl.DateTimeFormat(locale(), { weekday: 'short', timeZone: 'UTC' }).format(noon(iso));
const shortDate = (iso) => new Intl.DateTimeFormat(locale(), { day: 'numeric', month: 'numeric', timeZone: 'UTC' }).format(noon(iso));
const days = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400000);
const site = (u) => {
  try {
    return new URL(u).hostname.replace(/^www\./, '');
  } catch {
    return u;
  }
};
const note = (n) => (!n ? '' : typeof n === 'string' ? n : (state.lang === 'cs' ? n.cs : tr(n.en) || n.cs) || '');
function when(ev, today) {
  if (ev.precision === 'month') return t('Během měsíce', 'During the month');
  const d = days(today, ev.date);
  if (d === 0) return t('Dnes', 'Today');
  if (d === 1) return t('Zítra', 'Tomorrow');
  if (d > 1) return t('za ', 'in ') + f(d) + ' ' + plural(d, ['den', 'dny', 'dní'], ['day', 'days']);
  if (ev.end && ev.end >= today) return t('Právě probíhá', 'On now');
  return ev.kind === 'event' || ev.kind === 'prerelease' ? t('Proběhlo', 'Took place') : t('Vyšlo', 'Out');
}

/* ---------- Notifications on this device ---------- */
const supported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const apple = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const bytes = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0));
const registration = () => navigator.serviceWorker.getRegistration('/');
/** Moves a subscription made under the former /v2/ worker to the app's worker (same VAPID
 * key, topics and language copied by the server through `renew`), then retires that worker. */
export async function adoptPush() {
  if (!supported()) return;
  const old = (await navigator.serviceWorker.getRegistrations()).find((r) => new URL(r.scope).pathname === '/v2/');
  if (!old) return;
  const sub = await old.pushManager.getSubscription().catch(() => null);
  if (sub && Notification.permission === 'granted') {
    const { publicKey } = await api('v2/push');
    const reg = await navigator.serviceWorker.ready;
    const fresh = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(publicKey) }));
    await api('v2/push-subscribe', { ...fresh.toJSON(), renew: sub.endpoint });
    await sub.unsubscribe().catch(() => {});
  }
  await old.unregister();
}
async function device() {
  const s = { supported: supported(), apple: apple(), standalone: standalone(), permission: 'Notification' in window ? Notification.permission : 'default', sub: null, server: null };
  try {
    s.server = await api('v2/push');
  } catch {
    /* signed out or offline: the panel still explains what is possible */
  }
  if (s.supported)
    try {
      s.sub = (await (await registration())?.pushManager.getSubscription()) || null;
    } catch {
      s.sub = null;
    }
  s.here = s.sub && s.server ? s.server.devices.find((d) => d.endpoint === s.sub.endpoint) : null;
  return s;
}
const TOPICS = () => [
  ['trade', t('Výměny a zprávy', 'Trades and messages'), t('Když ti někdo navrhne výměnu, odpoví na tvůj návrh nebo ti napíše.', 'When someone proposes a trade, answers your proposal or writes to you.')],
  ['wish', t('Slevy na hlídané karty', 'Price drops on watched cards'), t('Když nabídka v obchodě klesne pod tvůj limit ze Seznamu přání.', 'When a shop offer falls below your wishlist limit.')],
  ['release', t('Nové anglické edice', 'New English sets'), t('Den před vydáním a před předpremiérami, v 9:00.', 'The day before a release or prerelease, at 9:00.')],
  ['release-jp', t('Japonské edice', 'Japanese sets'), t('Den před vydáním v Japonsku.', 'The day before a Japanese release.')],
].filter(([k]) => k !== 'release-jp' || jpOn());
function pushPanel(s) {
  const head =
    '<div class="panel-head"><h2>' + icon('bell', 18) + t('Upozornění na telefon', 'Notifications on your phone') + '</h2></div>';
  let body;
  if (!s.supported && s.apple && !s.standalone)
    body =
      '<p>' +
      e(t('Na iPhonu a iPadu posílá Safari upozornění jen aplikacím přidaným na plochu (iOS 16.4 a novější).', 'On iPhone and iPad, Safari only notifies apps added to the Home Screen (iOS 16.4 or later).')) +
      '</p><ol class="v2-steps"><li>' +
      e(t('Klepni na tlačítko Sdílet ve spodní liště Safari.', 'Tap the Share button in Safari’s toolbar.')) +
      '</li><li>' +
      e(t('Vyber „Přidat na plochu“ a potvrď.', 'Choose “Add to Home Screen” and confirm.')) +
      '</li><li>' +
      e(t('Otevři Rarityfolio z plochy a zapni upozornění tady v Kalendáři.', 'Open Rarityfolio from the Home Screen and turn notifications on here in Calendar.')) +
      '</li></ol>';
  else if (!s.supported) body = '<p class="muted">' + e(t('Tento prohlížeč upozornění neumí. Zkus Chrome, Edge, Firefox nebo Safari.', 'This browser cannot show notifications. Try Chrome, Edge, Firefox or Safari.')) + '</p>';
  else if (s.permission === 'denied')
    body =
      '<p class="muted">' +
      e(t('Upozornění jsou pro tuto stránku v prohlížeči zakázaná. Povol je v nastavení webu a načti stránku znovu.', 'Notifications are blocked for this site. Allow them in the site settings and reload.')) +
      '</p>';
  else if (!s.server) body = '<p class="muted">' + e(t('Upozornění se nastavují po načtení účtu. Zkus to za chvíli znovu.', 'Notifications can be set up once your account loads. Try again shortly.')) + '</p>';
  else if (!s.here)
    body =
      '<p>' +
      e(t('Dáme vědět, když ti někdo navrhne výměnu nebo napíše, když hlídaná karta zlevní a den před novou edicí. Co z toho chceš, si pak vybereš.', 'We let you know when someone proposes a trade or writes to you, when a watched card drops in price and the day before a new set. You choose which of these you want.')) +
      '</p><div class="v2-actions">' +
      action('v2-push-on', icon('bell', 18) + '<span>' + t('Zapnout upozornění', 'Turn on notifications') + '</span>', 'btn btn-primary') +
      '</div>';
  else
    body =
      '<form data-form="v2-push-topics" class="v2-push-topics">' +
      TOPICS()
        .map(([k, label, hint]) => toggle(k, label, s.here.topics.includes(k), hint))
        .join('') +
      '</form><div class="v2-actions">' +
      action('v2-push-test', icon('sparkles', 18) + '<span>' + t('Poslat zkušební', 'Send a test') + '</span>', 'btn btn-secondary') +
      action('v2-push-off', '<span>' + t('Vypnout na tomto zařízení', 'Turn off on this device') + '</span>', 'btn btn-ghost') +
      '</div>' +
      (s.server.devices.length > 1
        ? '<p class="fineprint">' +
          e(t('Upozornění chodí i na další zařízení: ', 'Also sending to: ')) +
          s.server.devices
            .filter((d) => d.id !== s.here.id)
            .map((d) => e(d.agent || t('zařízení', 'device')) + ' ' + action('v2-push-remove', t('odebrat', 'remove'), 'v2-linkbtn', 'data-id="' + d.id + '"'))
            .join(' · ') +
          '</p>'
        : '');
  return '<section class="panel v2-push">' + head + body + '</section>';
}

const OFFER_KEY = 'rf-push-offer';
/** A short offer to turn on trade and message notifications, shown where trades and messages are; '' once they are on, dismissed or impossible here. */
export async function pushOffer() {
  if (!state.user?.member || globalThis.RarityfolioNative || localStore(OFFER_KEY)) return '';
  if (!supported() && !(apple() && !standalone())) return '';
  const s = await device();
  if (!s.server || s.permission === 'denied' || s.here?.topics.includes('trade')) return '';
  return (
    '<div class="notice" data-push-offer>' + icon('bell', 18) + '<span>' +
    e(t('Dostávej na telefon upozornění na návrhy výměn a zprávy.', 'Get trade proposals and messages as notifications on your phone.')) +
    '</span>' +
    (s.supported ? action('v2-push-on', t('Zapnout', 'Turn on'), 'btn btn-sm btn-primary') : anchor('v2-calendar', {}, t('Jak na to', 'How to'), 'btn btn-sm btn-primary')) +
    action('v2-push-later', icon('x', 16), 'icon-btn sm ghost', 'aria-label="' + e(t('Skrýt', 'Hide')) + '"') +
    '</div>'
  );
}

/* ---------- Calendar ---------- */
export async function calendarView(q) {
  // With Japanese cards off (Profile → Settings) the calendar shows English releases only.
  const region = !jpOn() ? 'en' : ['en', 'jp'].includes(q.region) ? q.region : '';
  const everything = q.all === '1';
  const [cal, s] = await Promise.all([
    api('v2/calendar?' + new URLSearchParams({ region, kinds: everything ? '' : 'set,special-set,prerelease,event' })),
    device(),
  ]);
  const today = cal.today;
  const next = cal.events.find((ev) => ev.precision === 'day' && ev.date >= today && ['set', 'special-set'].includes(ev.kind) && ev.status !== 'rumor');
  // What is ahead comes first; what already took place folds away under it, newest first.
  const gone = (ev) => (ev.precision === 'day' ? (ev.end || ev.date) < today : ev.date.slice(0, 7) < today.slice(0, 7));
  const byMonth = (list) => {
    const months = new Map();
    for (const ev of list) {
      const key = ev.date.slice(0, 7);
      if (!months.has(key)) months.set(key, []);
      months.get(key).push(ev);
    }
    return [...months.entries()];
  };
  const ahead = cal.events.filter((ev) => !gone(ev)),
    behind = cal.events.filter(gone).reverse();
  const month = ([m, list]) =>
    '<section class="panel v2-cal-month"><div class="panel-head"><h2>' + e(monthTitle(m)) + '</h2></div><div class="list">' + list.map(row).join('') + '</div></section>';
  const regions = [
    ['v2-calendar', { all: q.all }, t('Vše', 'All'), !region],
    ['v2-calendar', { region: 'en', all: q.all }, t('Anglické', 'English'), region === 'en'],
    ['v2-calendar', { region: 'jp', all: q.all }, t('Japonské', 'Japanese'), region === 'jp'],
  ];
  const scope = [
    ['v2-calendar', { region: (jpOn() && region) || undefined }, t('Edice a akce', 'Sets & events'), !everything],
    ['v2-calendar', { region: (jpOn() && region) || undefined, all: '1' }, t('Včetně produktů', 'With products'), everything],
  ];
  const row = (ev) => {
    const past = (ev.end || ev.date) < today && ev.precision === 'day';
    const d = ev.precision === 'day' ? ev.date : null;
    return (
      '<div class="row v2-cal-row' +
      (past ? ' is-past' : '') +
      '" data-kind="' +
      ev.kind +
      '"><span class="v2-cal-date">' +
      (d ? '<b>' + Number(d.slice(8)) + '.</b><small>' + e(weekday(d)) + '</small>' : '<b>?</b><small>' + t('měsíc', 'month') + '</small>') +
      '</span><span class="row-main"><span class="row-title">' +
      e(ev.title) +
      (ev.code ? ' <small class="muted">' + e(ev.code) + '</small>' : '') +
      '</span><span class="row-sub">' +
      e(
        [kindName(ev.kind), ev.title_local, ev.end ? shortDate(ev.date) + ' – ' + shortDate(ev.end) : '', note(ev.note)]
          .filter(Boolean)
          .join(' · '),
      ) +
      '</span><span class="v2-tags"><span class="chip ' +
      (past ? '' : 'accent') +
      '">' +
      e(when(ev, today)) +
      '</span><span class="chip">' +
      ev.region.toUpperCase() +
      '</span>' +
      statusChip(ev.status) +
      (ev.set
        ? anchor(
            'cards',
            { set: ev.set },
            icon('layers', 14) + '<span>' + (ev.cards ? t('Máš ', 'You have ') + f(ev.owned) + ' / ' + f(ev.cards) : t('Otevřít edici', 'Open set')) + '</span>',
            'chip',
          )
        : '') +
      '</span></span><span class="row-end v2-cal-sources">' +
      ev.sources
        .filter((u, i, list) => list.findIndex((x) => site(x) === site(u)) === i)
        .slice(0, 2)
        .map((u) => '<a href="' + e(u) + '" target="_blank" rel="noopener noreferrer" title="' + e(u) + '">' + e(site(u)) + icon('external', 12) + '</a>')
        .join('') +
      '</span></div>'
    );
  };
  return (
    pageHead({
      title: t('Kalendář sběratele', 'Collector calendar'),
      hint: ['calendar', t('Kdy vycházejí nové edice a produkty. Termíny si můžeš přidat do svého kalendáře.', 'When new sets and products come out. You can add the dates to your own calendar.')],
      actions: action('v2-cal-subscribe', icon('download', 18) + '<span>' + t('Přidat do kalendáře', 'Add to calendar') + '</span>', 'btn btn-secondary', 'data-region="' + region + '" data-all="' + (everything ? 1 : 0) + '"'),
    }) +
    (next
      ? '<section class="panel v2-cal-next"><span class="v2-cal-count"><b>' +
        f(Math.max(0, days(today, next.date))) +
        '</b><small>' +
        plural(Math.max(0, days(today, next.date)), ['den', 'dny', 'dní'], ['day', 'days']) +
        '</small></span><span><small class="muted">' +
        t('Nejbližší vydání', 'Next release') +
        ' · ' +
        next.region.toUpperCase() +
        '</small><b>' +
        e(next.title) +
        '</b><small>' +
        e(new Intl.DateTimeFormat(locale(), { dateStyle: 'full', timeZone: 'UTC' }).format(noon(next.date))) +
        '</small></span></section>'
      : '') +
    pushPanel(s) +
    '<div class="v2-filters">' +
    (jpOn() ? segmented(regions, t('Region', 'Region')) : '') +
    segmented(scope, t('Rozsah', 'Scope')) +
    '</div>' +
    (cal.events.length
      ? (ahead.length ? byMonth(ahead).map(month).join('') : '<p class="muted v2-note">' + e(t('Nic ohlášeného. Jakmile vydavatel oznámí termín, objeví se tady.', 'Nothing announced. A date shows up here as soon as the publisher confirms it.')) + '</p>') +
        (behind.length
          ? '<details class="v2-cal-past"><summary class="btn btn-ghost">' +
            icon('clock', 18) +
            '<span>' +
            e(t('Už proběhlo', 'Already out') + ' · ' + f(behind.length)) +
            '</span></summary>' +
            byMonth(behind).map(month).join('') +
            '</details>'
          : '')
      : empty(t('Nic v kalendáři', 'Nothing in the calendar'), jpOn() ? t('Zkus jiný region.', 'Try another region.') : '', '', 'clock')) +
    '<p class="fineprint v2-note">' +
    e(t('Kalendář aktualizován ', 'Calendar updated ') + (cal.updated ? shortDate(cal.updated) + '. ' : '') + t('Termíny se mohou změnit, rozhoduje oznámení vydavatele.', 'Dates may change; the publisher’s announcement prevails.')) +
    '</p>'
  );
}

/* ---------- Actions ---------- */
const errors = {
  push_endpoint: ['Tento prohlížeč používá nepodporovanou službu upozornění.', 'This browser uses an unsupported push service.'],
  push_key: ['Prohlížeč vrátil neplatný klíč upozornění.', 'The browser returned an invalid notification key.'],
  push_none: ['Na tomto účtu nejsou zapnutá žádná upozornění.', 'No notifications are set up for this account.'],
  try_later: ['Zkušební upozornění jde poslat jednou za 20 sekund.', 'You can send a test once every 20 seconds.'],
};
const say = (err) =>
  errors[err?.message] ? t(...errors[err.message]) : t('Upozornění se nepodařilo nastavit', 'Could not set up notifications') + (err?.message ? ' (' + err.message + ')' : '');
const feed = (region, all, protocol) =>
  protocol +
  '//' +
  location.host +
  '/api/v2/calendar.ics?' +
  new URLSearchParams({ ...(region ? { region } : {}), ...(all ? {} : { kinds: 'set,special-set,prerelease,event' }), lang: csOrEn() });

/** Used by every screen with a notification offer (Calendar, Market, messages). */
export const pushActions = {
  'v2-push-later': (btn) => {
    localStore(OFFER_KEY, '1');
    btn.closest('[data-push-offer]')?.remove();
  },
  'v2-push-on': async (_btn, app) => {
    // Ask first, while the tap still counts as a user gesture (Safari requires it).
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') {
      toast(t('Bez povolení v prohlížeči upozornění posílat nejde.', 'Notifications need your permission in the browser.'));
      return app.refresh();
    }
    try {
      const { publicKey, devices } = await api('v2/push');
      const reg = (await registration()) || (await navigator.serviceWorker.ready);
      let sub = await reg.pushManager.getSubscription();
      const key = bytes(publicKey);
      const current = sub?.options?.applicationServerKey ? new Uint8Array(sub.options.applicationServerKey) : null;
      if (sub && (!current || current.length !== key.length || current.some((b, i) => b !== key[i]))) {
        await sub.unsubscribe();
        sub = null;
      }
      // A device that already gets something keeps its choice and adds trades.
      const here = sub && devices.find((d) => d.endpoint === sub.endpoint);
      const topics = here ? [...here.topics, 'trade'] : ['trade', 'wish', 'release'];
      sub ||= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      // After the move to a new address this subscription replaces the earlier address's one, so
      // nothing arrives twice (public/move.js).
      const renew = localStore('rf-push-old') || undefined;
      await api('v2/push-subscribe', { ...sub.toJSON(), topics, lang: csOrEn(), renew });
      if (renew) localStore('rf-push-old', null);
      toast(t('Upozornění jsou zapnutá', 'Notifications are on'));
    } catch (err) {
      toast(say(err));
    }
    await app.refresh();
  },
};
export const calendarActions = {
  'v2-push-off': async (_btn, app) => {
    const sub = await (await registration())?.pushManager.getSubscription();
    if (sub) {
      await api('v2/push-unsubscribe', { endpoint: sub.endpoint }).catch(() => {});
      await sub.unsubscribe().catch(() => {});
    }
    toast(t('Na tomto zařízení vypnuto', 'Turned off on this device'));
    await app.refresh();
  },
  'v2-push-remove': async (btn, app) => {
    await api('v2/push-unsubscribe', { id: Number(btn.dataset.id) });
    await app.refresh();
  },
  'v2-push-test': async () => {
    try {
      const r = await api('v2/push-test', {});
      toast(r.sent ? t('Odesláno, za pár sekund by mělo dorazit', 'Sent, it should arrive in a few seconds') : t('Push služba zprávu nepřijala', 'The push service did not accept the message'));
    } catch (err) {
      toast(say(err));
    }
  },
  'v2-cal-subscribe': (btn) => {
    const region = btn.dataset.region || '',
      all = btn.dataset.all === '1';
    const https = feed(region, all, location.protocol);
    modal(
      '<p>' +
        e(t('Kalendář se v telefonu sám aktualizuje, když přibude nové datum.', 'The calendar updates itself on your phone when a new date is added.')) +
        '</p><div class="v2-actions v2-cal-links"><a class="btn btn-primary" href="' +
        e(feed(region, all, 'webcal:')) +
        '">' +
        icon('clock', 18) +
        '<span>' +
        t('Odebírat (iPhone, Mac, Outlook)', 'Subscribe (iPhone, Mac, Outlook)') +
        '</span></a><a class="btn btn-secondary" href="' +
        e(https) +
        '" download="rarityfolio.ics">' +
        icon('download', 18) +
        '<span>' +
        t('Stáhnout .ics', 'Download .ics') +
        '</span></a></div><label class="field"><span class="field-label">' +
        e(t('Adresa pro Google Kalendář', 'Address for Google Calendar')) +
        '</span><span class="v2-copyline"><input class="input" readonly value="' +
        e(https) +
        '">' +
        action('v2-cal-copy', icon('check', 16) + '<span>' + t('Kopírovat', 'Copy') + '</span>', 'btn btn-secondary', 'data-value="' + e(https) + '"') +
        '</span><small class="field-hint">' +
        e(t('Google Kalendář → Další kalendáře → Přidat podle adresy URL.', 'Google Calendar → Other calendars → From URL.')) +
        '</small></label>',
      { title: t('Přidat do kalendáře', 'Add to calendar') },
    );
  },
  'v2-cal-copy': async (btn) => {
    try {
      await navigator.clipboard.writeText(btn.dataset.value);
      toast(t('Adresa zkopírována', 'Address copied'));
    } catch {
      btn.closest('.v2-copyline')?.querySelector('input')?.select();
    }
  },
};

export function calendarChange(el, app) {
  const form = el.closest('form[data-form="v2-push-topics"]');
  if (!form) return false;
  const topics = [...form.querySelectorAll('input[type=checkbox]:checked')].map((i) => i.name);
  (async () => {
    const sub = await (await registration())?.pushManager.getSubscription();
    if (!sub) return app.refresh();
    try {
      await api('v2/push-topics', { endpoint: sub.endpoint, topics });
      toast(t('Uloženo', 'Saved'));
    } catch (err) {
      toast(say(err));
      await app.refresh();
    }
  })();
  return true;
}
