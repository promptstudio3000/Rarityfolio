// The app moved to a new address (server/site.mjs). leave() runs at the earlier one and takes this
// browser's sign-in and settings along; arrive() runs at /move of the new one and puts them down.
import { t, icon, empty, localStore, e } from './ui.js';

const LATER = 'rf-move-later';
const host = (origin) => new URL(origin).host;
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const post = async (path, body) => {
  const r = await fetch('/api/' + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || 'request_failed');
  return data;
};
function settings() {
  const out = {};
  try {
    for (const k of Object.keys(localStorage)) if (k !== LATER) out[k] = localStorage.getItem(k);
  } catch {
    /* no storage */
  }
  return out;
}
/** Whether a store of this browser holds a record with pages in it. */
function pagesIn(name, table) {
  return new Promise((done) => {
    try {
      const open = indexedDB.open(name, 1);
      open.onupgradeneeded = () => open.result.createObjectStore(table);
      open.onerror = open.onblocked = () => done(false);
      open.onsuccess = () => {
        const db = open.result;
        const rows = db.transaction(table).objectStore(table).getAll();
        rows.onsuccess = () => (db.close(), done(rows.result.some((x) => x?.pages?.length)));
        rows.onerror = () => (db.close(), done(false));
      };
    } catch {
      done(false);
    }
  });
}
/** Work kept only in this browser at this address: a binder (binder-scan.js) or saved pages (tcg-pages.js). */
const unfinished = async () => (await pagesIn('rarityfolio-binder', 'drafts')) || (await pagesIn('rarityfolio-import', 'tcg'));
/** Opens the new address signed in. A failure leaves the person where they are. */
async function go(to) {
  const reg = await navigator.serviceWorker?.getRegistration('/').catch(() => null);
  const sub = await reg?.pushManager?.getSubscription().catch(() => null);
  const { code } = await post('move', { settings: settings(), push: sub?.endpoint || '' });
  location.replace(to + '/move#' + code + location.hash);
}
function bar(to, text) {
  if (Number(localStore(LATER)) > Date.now() || document.querySelector('.move-bar')) return;
  const el = document.createElement('div');
  el.className = 'move-bar';
  el.setAttribute('role', 'region');
  el.setAttribute('aria-label', t('Nová adresa', 'New address'));
  el.innerHTML =
    '<p>' + e(text) + '</p><button type="button" class="btn btn-sm btn-primary" data-go>' + e(t('Otevřít novou adresu', 'Open the new address')) +
    '</button><button type="button" class="icon-btn" data-later aria-label="' + e(t('Později', 'Later')) + '">' + icon('x', 18) + '</button>';
  el.querySelector('[data-go]').addEventListener('click', () => go(to).catch(() => (location.href = to)));
  el.querySelector('[data-later]').addEventListener('click', () => {
    localStore(LATER, String(Date.now() + 86400000));
    el.remove();
  });
  document.body.append(el);
}
/** At the earlier address. True when the browser is on its way and the app must not start. */
export async function leave(to) {
  // The iOS app only uses the server's API; its next version brings the new address itself.
  if (globalThis.RarityfolioNative) return false;
  try {
    // A new account whose recovery code nobody has written down yet: that comes first.
    if (sessionStorage.getItem('rf-recovery')) return false;
  } catch {
    /* no storage */
  }
  if (standalone()) {
    bar(to, t('Rarityfolio má novou adresu {0}. Otevři ji a přidej si aplikaci na plochu odtamtud. Tahle zatím funguje dál.', 'Rarityfolio has a new address, {0}. Open it and add the app to your home screen from there. This one keeps working for now.', [host(to)]));
    return false;
  }
  if (await unfinished()) {
    bar(to, t('Rarityfolio má novou adresu {0}. Nejdřív tu dokonči rozdělaný binder nebo import, je uložený jen v tomhle prohlížeči.', 'Rarityfolio has a new address, {0}. Finish the binder or import you started here first; it is saved only in this browser.', [host(to)]));
    return false;
  }
  try {
    await go(to);
    return true;
  } catch {
    return false;
  }
}

/** The question before a sign-in that may not be the person's own wish. */
function question({ name, here }) {
  const who = (x) => (x ? '@' + x : t('Sbírka bez účtu', 'Collection without an account'));
  document.body.classList.add('auth-page');
  document.querySelector('#shell').innerHTML =
    '<main id="main" class="page">' +
    empty(
      t('Pokračovat jako {0}?', 'Continue as {0}?', [who(name)]),
      here
        ? t('Tady je teď otevřená jiná sbírka: {0}.', 'Another collection is open here now: {0}.', [who(here.name)])
        : t('Přihlášení se převede ze staré adresy.', 'The sign-in is taken over from the earlier address.'),
      '<button type="button" class="btn btn-primary" data-yes>' + e(t('Pokračovat', 'Continue')) + '</button> <button type="button" class="btn btn-secondary" data-no>' +
        e(here ? t('Zůstat u téhle', 'Stay with this one') : t('Ne', 'No')) + '</button>',
      'info',
    ) +
    '</main>';
  return new Promise((done) => {
    document.querySelector('[data-yes]').addEventListener('click', () => done(true));
    document.querySelector('[data-no]').addEventListener('click', () => done(false));
  });
}
/** At the new address, /move#<code>#<screen>. Always ends by opening the app at that screen. */
export async function arrive() {
  const [, code = '', screen = ''] = /^#([0-9a-f]{64})?(#.*)?$/.exec(location.hash) || [];
  const referrer = document.referrer;
  history.replaceState(null, '', '/move'); // the code does not stay in the address bar or the history
  try {
    let r = await post('arrive', { code, referrer });
    if (r.ask) r = (await question(r)) ? await post('arrive', { code, referrer, confirm: true }) : {};
    if (r.ok) {
      for (const [k, v] of Object.entries(r.settings)) if (localStore(k) == null) localStore(k, v);
      if (r.push) localStore('rf-push-old', r.push);
      try {
        sessionStorage.setItem(
          'rf-flash',
          r.push
            ? t('Jsi na nové adrese. Upozornění si tu zapni znovu v Kalendáři.', 'You are at the new address. Turn notifications on again in the Calendar.')
            : t('Jsi na nové adrese rarityfolio.com', 'You are at the new address, rarityfolio.com'),
        );
      } catch {
        /* no storage */
      }
    }
  } catch {
    /* expired or used: the app opens and offers the sign-in */
  }
  location.replace('/' + screen);
}
