// The landing page: what a person sees at / before this browser has ever opened the app.
//
// It is one HTML page made on the server (no app code, so it is quick and readable by search
// engines). Its buttons open the registration form in a dialog. /welcome always shows it.
// The pictures are our own 3D renders and screenshots of the app (scripts/landing-pictures/README.md).
//
// Who gets it: a browser with neither a session nor the rf_app cookie, which public/app.js sets on
// every start. So returning collectors, signed-out ones and the installed app keep opening the app.
// /app is the way in for links from here: it sets the cookie and sends the browser to /, which
// keeps the #screen. A first visit to /#card?id=… is sent on by public/assets/landing/landing.js.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { root } from './db.mjs';
import { LANGS } from './langs.mjs';
import { TEXTS } from './landing-texts.mjs';
import { MIN_PASSWORD, loginNote } from './auth.mjs';
import { siteOrigin } from './site.mjs';
import { icon } from '../public/ui.js';
import { homeSpec, markSvg } from '../public/rf-mark.js';

const NAMES = { en: 'English', cs: 'Čeština', de: 'Deutsch', es: 'Español', fr: 'Français', it: 'Italiano', pl: 'Polski', ja: '日本語' };
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Files in /assets are cached for a day: their content is part of the address, so a release shows at once.
const versions = {};
const file = (name) => {
  const v = (versions[name] ||= createHash('sha256').update(readFileSync(root + 'public/assets/landing/' + name)).digest('hex').slice(0, 10));
  return '/assets/landing/' + name + '?v=' + v;
};

export const APP_COOKIE = 'rf_app=1; Path=/; Max-Age=31536000; SameSite=Lax';
export const wantsLanding = (req) => !/\b(?:poke_session|rf_app)=/.test(req.headers.cookie || '');

/** ?lang=, else the first browser language the app speaks (Slovak reads Czech), else English. */
export function landingLang(req, query) {
  const asked = query.get('lang');
  if (LANGS.includes(asked)) return asked;
  const list = String(req.headers['accept-language'] || '')
    .split(',')
    .slice(0, 20)
    .map((part, i) => {
      const [tag, ...rest] = part.trim().toLowerCase().split(';');
      const q = Number(/q=([\d.]+)/.exec(rest.join(';'))?.[1] ?? 1);
      return { code: tag.split('-')[0], q: Number.isFinite(q) ? q : 0, i };
    })
    .filter((x) => x.q > 0)
    .sort((a, b) => b.q - a.q || a.i - b.i);
  for (const { code } of list) {
    if (code === 'sk') return 'cs';
    if (LANGS.includes(code)) return code;
  }
  return 'en';
}

const mark = (size) => markSvg(homeSpec(), size);

// Where the things lie in the two first pictures, in % of the picture: [x, y, width, height].
const THINGS = JSON.parse(readFileSync(root + 'public/assets/landing/positions.json', 'utf8'));
const CARDS = {
  charizard: 'Charizard ex', pikachu: 'Pikachu', lucario: 'Mega Lucario ex', blastoise: 'Blastoise ex', venusaur: 'Venusaur ex',
  bolt: 'Lightning Bolt', gardevoir: 'Gardevoir ex', liliana: 'Liliana of the Veil', ragavan: 'Ragavan, Nimble Pilferer', 'sv03.5-173': 'Pikachu', 'sv01-245': 'Gardevoir ex',
};
const TEXT_OF = {
  blue:'o_ball', green:'o_ball', red:'o_ball', robot: 'o_robot', mug: 'o_mug', camera: 'o_camera', vinyl: 'o_vinyl', coin: 'o_coin', coin2: 'o_coin2', coin3: 'o_coin3', brick: 'o_brick', brick2: 'o_brick', house: 'o_house',
  car: 'o_car', ammonite: 'o_shell', book: 'o_book', watch: 'o_watch', handheld: 'o_game', stamp: 'o_stamp', stamp2: 'o_stamp', postcard: 'o_post',
  marble: 'o_ball', marble2: 'o_ball', marble3: 'o_ball', die: 'o_die', cap: 'o_cap', cap2: 'o_cap',
};

/** The ways of capturing: key, the scene's picture, and whether it knows only Pokémon cards so far. */
const MODES = [
  ['m5','card'], ['live','live',true], ['binder','binder',true],
  ['grade','grade'], ['m7','pile',true], ['m4','spin'],
  ['m1','coin'], ['m2','box'], ['m3','record'],
];
const ICONS = {
  card: 'M6 3h12v18H6zM9 7h6m-6 10h3',
  live: 'M2 5h14v14H2zM16 10l6-4v12l-6-4M6 9h3',
  binder: 'M2 4h8l2 2 2-2h8v15h-8l-2 2-2-2H2zM12 6v14M6 8h2m8 0h2',
  grade: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6m5-3 3 3 5-6',
  pile: 'M2 8l10-5 10 5-10 5zM2 12l10 5 10-5M2 16l10 5 10-5',
  spin: 'M3 14c-4 4 5 7 11 6s10-3 7-6M3 14l-1 4M3 14l4 2M6 6l6-3 6 3v7l-6 3-6-3zM6 6l6 3 6-3m-6 3v7',
  coin: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 7l3.5 5-3.5 5-3.5-5z',
  box: 'M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5m-9 5v10M8 4l9 5',
  record: 'M3 5v14M6 5v14M10 5v14m4-14v14m3-14v14m4-14v14',
};

/** The collections on the shelf: picture, name and the colour behind it. */
const SHELF = [['cards', 'cards', '#6529da'], ['coins', 'coins', '#0f7355'], ['lego', 'LEGO', '#3fa6e0'], ['vinyl', 'vinyl', '#f07233'], ['cars', 'cars', '#f2b62f'], ['own', 'own', '#f584a8']];
const SPIN_FRAMES = 24;

/** The landing page. `member` is true for someone signed in who opened /welcome. */
export function landingPage(lang, { member = false } = {}) {
  const x = TEXTS[lang];
  const ORIGIN = siteOrigin();
  // Czech and Polish leave no one-letter word at the end of a line.
  const T = (k) => (['cs', 'pl'].includes(lang) ? esc(x[k]).replace(/(?<= )([aikosuvwz]) /gi, '$1\u00a0') : esc(x[k]));
  const name = (k) => CARDS[k] || x[TEXT_OF[k]] || '';
  const legal = esc(x.legal)
    .replace('{terms}', `<a href="/terms" target="_blank" rel="noopener">${T('terms')}</a>`)
    .replace('{privacy}', `<a href="/privacy" target="_blank" rel="noopener">${T('privacy')}</a>`);
  const lines = (k) => T(k).split('|').map((l) => `<span>${l}</span>`).join(' ');
  const arrow = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 12h16m-7-7 7 7-7 7"/></svg>';
  const close = `<button type="button" class="close" aria-label="${T('close')}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>`;
  const cta = `<a class="btn" ${member ? 'href="/app"' : 'href="/app#register" data-join'}>${T(member ? 'open' : 'start')}${arrow}</a>`;
  const say = JSON.stringify(Object.fromEntries(['taken','use','badName','badPass','badWord','later','failed','busy','show','hide','invalidLogin','signing','signin','submit','welcomeBack','first','saveCode','savedCode'].map(k => [k,x[k]])));
  const pick = (v, label, art=v) => `<label><input type="checkbox" name="pick" value="${v}"><span><img src="${file('pick-'+art+'.webp')}" alt="" width="216" height="216" loading="lazy" decoding="async"><b>${esc(label)}</b><i>${icon('check',16)}</i></span></label>`;
  // While testing runs: the password of accounts we set up (server/auth.mjs loginNote), only when signing in.
  const given = member ? '' : loginNote();
  const tester = given ? `      <p class="tester" data-login data-login-note>${T('tester').replace('{0}', () => `<b>${esc(given)}</b>`)}</p>\n` : '';
  const form = member ? '' : `<dialog id="lp-join" aria-labelledby="lp-join-h">
    <form class="join" method="post" novalidate data-min="${MIN_PASSWORD}" data-lang="${lang}" data-say="${esc(say)}">
      <div class="top"><b><svg width="28" height="28" aria-hidden="true"><use href="#lp-brand" width="28" height="28"/></svg>Rarityfolio</b>${close}</div>
      <div class="join-body">
        <div class="auth-head">
          <h2 id="lp-join-h" tabindex="-1">${T('first')}</h2>
          <p class="sub" data-register>${T('noemail')}</p>
          <div class="switch"><button type="button" data-mode="login">${T('loginLabel')}</button><button type="button" data-mode="register">${T('registerLabel')}</button></div>
        </div>
        <div class="choose" data-register>
          <fieldset class="picks"><legend>${T('pick')} <small>${T('optional')}</small></legend>
            <div class="gallery">
              ${pick('pokemon','Pokémon')}${pick('mtg','Magic')}${pick('coins',x.coins)}${pick('lego','LEGO')}
              ${pick('music',x.vinyl,'vinyl')}${pick('cars',x.cars)}${pick('books',x.books)}${pick('other',x.other,'own')}
            </div>
          </fieldset>
        </div>
        <div class="account">
${tester}          <div class="fields">
            <label for="lp-handle">${T('handle')}</label>
            <input id="lp-handle" name="handle" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="40" required aria-describedby="lp-note">
            <label for="lp-pass">${T('pass')} <small data-register>${T('passHint')}</small></label>
            <div class="pw"><input id="lp-pass" name="password" type="password" autocomplete="new-password" maxlength="256" required aria-describedby="lp-note"><button type="button" class="eye" aria-pressed="false" aria-label="${T('show')}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3"/><path d="M3 3l18 18"/></svg></button></div>
            <a data-login href="/app#login?recover=1">${T('forgot')}</a>
          </div>
          <p class="fine" data-register>${legal}</p>
          <p class="note" id="lp-note" role="alert"></p>
          <button type="submit" class="btn wide">${T('submit')}</button>
          <a class="guest" href="/app">${T('guest')}</a>
        </div>
      </div>
    </form>
  </dialog>`;
  const things = (set) => esc(JSON.stringify(Object.entries(THINGS[set]).filter(([k]) => name(k)).map(([k, box]) => [name(k), ...box])));
  // The reticles follow the rendered camera frame, independent of the width of the phone.
  const scanTargets = {
    live: ['pikachu','lucario','venusaur'], grade: ['blastoise'],
    pile: ['venusaur','lucario','gardevoir','blastoise','charizard','pikachu'], coin: ['head','tails'],
  };
  const fixed = {
    card: [[21.3,26.4,57.4,57.6]],
    binder: [[26,26,30,30],[58,28,29,30],[23,58,30,30],[54,60,30,30]],
    box: [[17,12,20,9]], record: [[48,65,37,17]], spin: [],
  };
  const scene = ([, pic], i) => {
    const spin = pic === 'spin';
    const src = file(spin ? 'spin-02.webp' : 'desk-' + pic + '.webp');
    const boxes = fixed[pic] || scanTargets[pic].map(k => THINGS[pic][k]);
    const targets = boxes.map(([l,t,w,h],j) => {
      const label = pic === 'live' ? esc(CARDS[scanTargets.live[j]]) : pic === 'binder' || pic === 'pile' ? j+1 : icon('check',15);
      return `<i style="left:${l}%;top:${t}%;width:${w}%;height:${h}%;--i:${j}"><b>${label}</b></i>`;
    }).join('');
    const frames = spin ? ` data-frames="${Array.from({ length: SPIN_FRAMES }, (_, n) => file('spin-' + String(n).padStart(2, '0') + '.webp')).join(' ')}"` : '';
    // Reuse the loaded photo for each result thumbnail. A hidden tab requires no other downloads.
    const crops = ['live','binder','pile'].includes(pic) ? boxes : [];
    const thumbs = crops.map(([l,t,w,h]) => {
      const dx = w * .09, dy = h * .09;
      const cw = w - 2*dx, ch = h - 2*dy;
      const percent = n => n.toFixed(2) + '%';
      return `<span style="background-size:${percent(10000/cw)} ${percent(10000/ch)};background-position:${percent(100*(l+dx)/(100-cw))} ${percent(100*(t+dy)/(100-ch))}"></span>`;
    }).join('');
    const [title,detail,chips] = {
      card: ['Charizard ex', 'Pokémon · 151', ['199/165','Special Illustration Rare']],
      live: ['Pokémon', 'Pikachu · Mega Lucario ex · Venusaur ex', '3 / 3'],
      binder: [T('binder'), 'Pikachu · Venusaur ex · Gardevoir ex · Mega Lucario ex', '4 / 4'],
      grade: ['Blastoise ex', T('centering') + ' · 51 / 49', [T('estimate'),'9 / 10']],
      pile: [T('r7'), 'Pokémon', '6 / 6'],
      spin: [T('o_robot'),'360°',[]],
      coin: ['5 Crowns', '1907 · Sail &amp; Shore', [T('m1'),'1907']],
      box: [T('r2'), 'Seaside House', ['LEGO','70421']],
      record: ['Sunday', 'Slow Kettle · Window Seat · Two Sugars', ['LP','4 000000 190742']],
    }[pic];
    return `<figure data-mode="${pic}"${i ? ' hidden' : ''}>
      <div class="plane">
        <img ${i ? 'data-src' : 'src'}="${src}" alt="" width="${spin ? 1280 : 736}" height="${spin ? 800 : 960}" loading="lazy" fetchpriority="low" decoding="async" draggable="false"${frames}>
        ${targets}
      </div>
      <div class="result">
        <div class="receipt">${icon(spin ? 'camera' : 'check',15)}${spin ? '360°' : T('result')}${thumbs ? `<b>${chips}</b>` : ''}</div>
        <strong>${title}</strong>
        ${spin ? '' : `<p>${detail}</p>`}
        ${thumbs ? `<div class="matches">${thumbs}</div>` : spin ? '' : `<div class="tags">${chips.map(c => `<span>${c}</span>`).join('')}</div>`}
      </div>
    </figure>`;
  };

  const about = ([key, , pokemon], i) => `<p id="lp-panel-${key}" role="tabpanel" tabindex="0" aria-labelledby="lp-${key}-t"${i ? ' hidden' : ''}>${T(key + 't')}${pokemon ? ` ${T('only')}.` : ''}</p>`;
  const tile = ([pic, label, colour]) => {
    const chosen = { coins:'coins', lego:'lego', vinyl:'music', cars:'cars', own:'other' }[pic] || '';
    const title = esc(x[label] || label);
    return `<li style="--c:${colour}" data-kind="${pic}">
        <a ${member ? 'href="/app"' : `href="/app#register" data-join="${chosen}"`}>
          <span class="still"><img src="${file('shelf-' + pic + '.webp')}" alt="" width="800" height="600" loading="lazy" fetchpriority="low" decoding="async"></span>
          <b>${title}${arrow}</b>
        </a>
        <button type="button" class="replay" hidden data-film="${file('move-'+pic+'.webp')}" aria-label="${T('shoot')} · ${title}">${icon('refresh',17)}</button>
      </li>`;
  };
  const screen = (kind, label) => `<li><button class="phone" aria-label="${T('zoom')} · ${label}" type="button"><img src="${file(`app-${kind}-${lang}.webp`)}" alt="${label}" width="585" height="1200" loading="lazy" fetchpriority="low" decoding="async"><span>${label}<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 4H4v5m11-5h5v5M4 15v5h5m6 0h5v-5"/></svg></span></button></li>`;
  const nav = `<nav class="sections"><a href="#lp-scan">${T('capture')}</a><a href="#lp-collections">${T('collections')}</a><a href="#lp-market">Market</a></nav>`;
  const languages = `<details><summary aria-label="${T('lang')}: ${NAMES[lang]}"><svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4" ry="9"/><path d="M3 12h18"/></svg>${lang.toUpperCase()}</summary><nav aria-label="${T('lang')}">${LANGS.map(l => `<a href="/welcome?lang=${l}" lang="${l}" hreflang="${l}"${l===lang?' aria-current="true"':''}>${NAMES[l]}</a>`).join('')}</nav></details>`;

  const alt = LANGS.map((l) => `<link rel="alternate" hreflang="${l}" href="${ORIGIN}/?lang=${l}">`).join('');
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${T('title')}</title>
<meta name="description" content="${T('desc')}">
<meta name="theme-color" content="#f8c34b">
<link rel="canonical" href="${ORIGIN}/${lang === 'en' ? '' : '?lang=' + lang}">${alt}<link rel="alternate" hreflang="x-default" href="${ORIGIN}/">
<meta property="og:type" content="website"><meta property="og:site_name" content="Rarityfolio"><meta property="og:title" content="${T('title')}"><meta property="og:description" content="${T('desc')}"><meta property="og:url" content="${ORIGIN}/"><meta property="og:image" content="${ORIGIN}/assets/landing/share.jpg"><meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/assets/mark.svg?jiskra=2" type="image/svg+xml"><link rel="apple-touch-icon" href="/assets/icon-192.png?jiskra=2"><link rel="manifest" href="/manifest.webmanifest">
<link rel="preload" href="/assets/fonts/dm-sans.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${file('landing.css')}">
<script src="${file('landing.js')}" defer></script>
</head>
<body>
<a class="skip" ${member ? 'href="/app"' : 'href="/app#register" data-join'}>${T(member ? 'open' : 'skip')}</a>
<header class="wrap"><a class="brand" href="/welcome?lang=${lang}">${mark(38).replace('<svg ', '<svg id="lp-brand" ')}<b>Rarityfolio</b></a>${nav}
  <div class="tools">${languages}${member ? '' : `<a class="signin" href="/app#login" data-signin>${T('signin')}</a>`}</div>
</header>
<main>
<section class="hero">
  <div class="table">
    <div class="plane" tabindex="0" role="group" aria-label="${T('collections')} · ← ${T('previous')} · ${T('next')} →" data-wide="${things('welcome')}" data-tall="${things('welcome-phone')}">
      <picture><source media="(max-width: 700px)" srcset="${file('desk-welcome-phone.webp')}" width="900" height="1560">
      <img src="${file('desk-welcome.webp')}" srcset="${file('desk-welcome-sm.webp')} 1360w, ${file('desk-welcome.webp')} 2048w" sizes="100vw" alt="" width="2048" height="1024" fetchpriority="high" draggable="false"></picture>
      <div class="finder" hidden><output></output></div>
    </div>
  </div>
  <div class="say">
    <h1>${lines('h1')}</h1>
    <p>${T('lead')}</p>
    <div class="actions">${cta}<a class="demo" href="#lp-scan"><svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M10 8.5v7l5.5-3.5z"/></svg>${T('demo')}</a></div>
    ${member ? '' : `<small>${T('noemail')}</small>`}
  </div>
</section>
<section class="snap" id="lp-scan">
  <div class="wrap scanner">
    <div class="intro"><small>${T('preview')}</small><h2>${lines('snap')}</h2></div>
    <div class="wheel" role="tablist" aria-label="${T('capture')}">${MODES.map(([k, pic], i) => `<button type="button" role="tab" id="lp-${k}-t" aria-controls="lp-panel-${k}" aria-selected="${!i}"${i ? ' tabindex="-1"' : ''}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[pic]}"/></svg>${T(k)}</button>`).join('')}</div>
    <div class="about">${MODES.map(about).join('')}</div>
    <div class="camera">
      <div class="handset">
        <div class="glass">
          <div class="statusline" aria-hidden="true"><b>9:41</b><span></span><svg viewBox="0 0 48 13" width="48" height="13" fill="currentColor"><path d="M0 10V7h2v3zm4 0V5h2v5zm4 0V3h2v7zm4 0V1h2v9zM16 4q6-6 12 0l-2 2q-4-4-8 0zm3 3q3-3 6 0l-3 4z"/><rect x="30" y="2" width="16" height="9" rx="2" fill="none" stroke="currentColor"/><rect x="31.5" y="3.5" width="12" height="6" rx="1"/></svg></div>
          <div class="view" aria-hidden="true">${MODES.map(scene).join('')}</div>
          <label class="mode-cap">${icon('scan',16)}<span>${T(MODES[0][0])}</span>${icon('down',14)}
            <select aria-label="${T('capture')}">${MODES.map(([k],i) => `<option value="${i}">${T(k)}</option>`).join('')}</select>
          </label>
          <button type="button" class="shutter" aria-label="${T('shoot')}" title="${T('shoot')}">${icon('refresh',18)}</button>
          <div class="controls"><label hidden>${T('rotate')}<input type="range" min="0" max="23" value="2"></label></div>
        </div>
      </div>
    </div>
  </div>
</section>

<section class="shelf wrap" id="lp-collections">
  <div class="intro"><h2>${lines('shelf')}</h2><p>${T('shelft')}</p></div>
  <ul class="tiles">${SHELF.map(tile).join('')}</ul>
</section>
<section class="look wrap">
  <div class="intro"><h2>${lines('look')}</h2><p>${T('lookt')}</p></div>
  <ul class="phones">${screen('card','Pokémon')}${screen('lego','LEGO')}${screen('magic','Magic')}</ul>
</section>
<dialog id="lp-zoom" aria-label="${T('zoom')}">${close}<img alt=""></dialog>
<section id="lp-market" class="market"><div class="wrap">
  <div class="intro"><small>Market</small><h2>${lines('marketTitle')}</h2></div>
  <div><p>${T('marketText')}</p><a class="btn" href="/app#trade">${T('browse')}${arrow}</a></div>
</div></section>
<section class="end"><picture aria-hidden="true"><source srcset="${file('end-wide.webp')}" media="(min-width: 640px)" width="2560" height="1360"><img src="${file('end-tall.webp')}" alt="" width="1170" height="2000" loading="lazy" fetchpriority="low" decoding="async"></picture>
  <div><h2>${T('pick')}</h2>${cta}</div>
</section>
</main>
${form}
<footer><div class="wrap">
  <div>${nav}<nav><a href="/terms">${T('terms')}</a><a href="/privacy">${T('privacy')}</a><a href="/support">${T('help')}</a></nav></div>
  <p>${T('off')} ${T('data')} <a href="https://tcgdex.dev" rel="noopener">TCGdex</a>, <a href="https://cardcorpus.com" rel="noopener">CardCorpus</a>, <a href="https://scryfall.com" rel="noopener">Scryfall</a>.</p>
</div></footer>
</body></html>`;
}
