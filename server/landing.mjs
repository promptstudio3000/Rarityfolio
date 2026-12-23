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
import { MIN_PASSWORD } from './auth.mjs';
import { siteOrigin } from './site.mjs';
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
const THINGS = JSON.parse(readFileSync(root + 'public/assets/landing/things.json', 'utf8'));
const CARDS = {
  charizard: 'Charizard ex', pikachu: 'Pikachu', lucario: 'Mega Lucario ex', blastoise: 'Blastoise ex', venusaur: 'Venusaur ex',
  bolt: 'Lightning Bolt', gardevoir: 'Gardevoir ex', liliana: 'Liliana of the Veil', ragavan: 'Ragavan, Nimble Pilferer', 'sv03.5-173': 'Pikachu', 'sv01-245': 'Gardevoir ex',
};
const TEXT_OF = {
  robot: 'o_robot', mug: 'o_mug', camera: 'o_camera', vinyl: 'o_vinyl', coin: 'o_coin', coin2: 'o_coin2', coin3: 'o_coin3', brick: 'o_brick', brick2: 'o_brick', house: 'o_house',
  car: 'o_car', ammonite: 'o_shell', book: 'o_book', watch: 'o_watch', handheld: 'o_game', stamp: 'o_stamp', stamp2: 'o_stamp', postcard: 'o_post',
  marble: 'o_ball', marble2: 'o_ball', marble3: 'o_ball', die: 'o_die', cap: 'o_cap', cap2: 'o_cap',
};

/** The ways of capturing: key, the scene's picture, and whether it knows only Pokémon cards so far. */
const MODES = [['m5', 'card'], ['m1', 'coin'], ['m2', 'box'], ['m3', 'record'], ['m4', 'spin'], ['m6', 'live', true], ['m7', 'pile', true]];

/** The collections on the shelf: key, picture, its colour at the bottom edge, and whether its text is white. */
const SHELF = [['cards', '#6529da', true], ['coins', '#0f7355', true], ['lego', '#3fa6e0'], ['vinyl', '#f07233'], ['books', '#e9cfa6'], ['cars', '#f2b62f'], ['watches', '#a81c38', true], ['own', '#f584a8']];
const SPIN_FRAMES = 24;
// The colour of the table in the first picture, which runs on into the page.
const TABLE = '#fec232';

/** The landing page. `member` is true for someone signed in who opened /welcome. */
export function landingPage(lang, { member = false } = {}) {
  const x = TEXTS[lang];
  const ORIGIN = siteOrigin();
  const T = (k) => esc(x[k]);
  const name = (k) => CARDS[k] || x[TEXT_OF[k]] || '';
  const legal = esc(x.legal)
    .replace('{terms}', `<a href="/terms" target="_blank" rel="noopener">${T('terms')}</a>`)
    .replace('{privacy}', `<a href="/privacy" target="_blank" rel="noopener">${T('privacy')}</a>`);
  // A headline of two lines; landing.js stretches the letters so that both are equally wide.
  const fit = (tag, k, attrs = '') => `<${tag} class="fit"${attrs}>${T(k).split('|').map((l) => `<span>${l}</span>`).join(' ')}</${tag}>`;
  const cta = member ? `<a class="btn" href="/app">${T('open')}</a>` : `<a class="btn" href="/app#register" data-join>${T('start')}</a>`;
  // The texts landing.js needs, as data on the form (the page's CSP has no inline scripts).
  const say = JSON.stringify(Object.fromEntries(['taken', 'use', 'badName', 'badPass', 'badWord', 'later', 'failed', 'busy', 'show', 'hide'].map((k) => [k, x[k]])));
  const pick = (v, label) => `<label><input type="checkbox" name="pick" value="${v}"><span>${esc(label)}</span></label>`;
  const form = member
    ? ''
    : `<dialog id="lp-join" aria-labelledby="lp-join-h"><form class="join" novalidate data-min="${MIN_PASSWORD}" data-lang="${lang}" data-say="${esc(say)}">
      <div class="top"><h2 id="lp-join-h">${T('submit')}</h2><button type="button" class="close" aria-label="${T('close')}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19"/></svg></button></div>
      <fieldset class="picks"><legend>${T('pick')}</legend>${pick('pokemon', 'Pokémon')}${pick('mtg', 'Magic')}${pick('coins', x.coins)}${pick('lego', 'LEGO')}${pick('music', x.vinyl)}${pick('books', x.books)}${pick('other', x.other)}</fieldset>
      <div class="fields">
        <p class="f"><label for="lp-handle">${T('handle')}</label><input id="lp-handle" name="handle" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="40" required aria-describedby="lp-handle-note"></p>
        <p class="f"><label for="lp-pass">${T('pass')} <small>${T('passHint')}</small></label><span class="pw"><input id="lp-pass" name="password" type="password" autocomplete="new-password" maxlength="256" required><button type="button" class="eye" aria-pressed="false" aria-label="${T('show')}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg></button></span></p>
      </div>
      <p class="note" id="lp-handle-note" role="alert"></p>
      <button class="btn wide">${T('submit')}</button>
      <p class="fine"><b>${T('noemail')}</b> ${legal}</p>
      <p class="fine"><a href="/app">${T('guest')}</a></p>
    </form></dialog>`;
  // The scan frame needs every thing's place and name; landing.js reads them from the picture.
  const things = (set) => esc(JSON.stringify(Object.entries(THINGS[set]).map(([k, box]) => [name(k), ...box])));
  const scene = ([key, pic, pokemon], i) => {
    const spin = pic === 'spin';
    const src = spin ? file('spin-02.webp') : file('scene-' + pic + '.webp');
    const boxes = (THINGS[pic] ? Object.entries(THINGS[pic]) : []).map(([k, [l, t, w, h]]) => `<i style="left:${l}%;top:${t}%;width:${w}%;height:${h}%">${pic === 'card' ? `<b>${k === 'charizard' ? T('r5') : esc(CARDS[k])}</b>` : pic === 'live' ? `<b>${esc(CARDS[k])}</b>` : ''}</i>`).join('');
    const frames = spin ? ` data-frames="${Array.from({ length: SPIN_FRAMES }, (_, n) => file('spin-' + String(n).padStart(2, '0') + '.webp')).join(' ')}"` : '';
    return `<figure id="lp-${key}" role="tabpanel" aria-labelledby="lp-${key}-t" data-mode="${pic}"${i ? '' : ' class="on"'}><div class="plane"><img src="${src}" alt="" width="${spin ? 900 : 1600}" height="${spin ? 562 : 1000}" loading="lazy" fetchpriority="low" decoding="async" draggable="false"${frames}>${boxes}</div>${x['r' + key[1]] && pic !== 'card' ? `<span class="got">${T('r' + key[1])}</span>` : ''}<figcaption><h3>${T(key)}</h3><p>${T(key + 't')}</p>${pokemon ? `<p class="only">${T('only')}</p>` : ''}${spin ? `<p class="only">${T('drag')}</p>` : ''}</figcaption></figure>`;
  };
  const label = { coins: x.coins, lego: 'LEGO', vinyl: x.vinyl, books: x.books, cards: x.cards, cars: x.cars, watches: x.watches, own: x.own };
  const tile = ([k, colour, light]) => `<button type="button" class="tile${light ? ' light' : ''}" style="--c:${colour}" aria-expanded="false"><img src="${file('tile-' + k + '.webp')}" alt="" width="720" height="720" loading="lazy" fetchpriority="low" decoding="async"><span class="name">${esc(label[k])}</span><span class="what"><span>${T('k_' + k)}</span></span></button>`;
  const screen = (kind, text) => `<li><div class="phone"><img src="${file(`app-${kind}-${lang}.webp`)}" alt="" width="585" height="1200" loading="lazy" fetchpriority="low" decoding="async"></div><p>${T(text)}</p></li>`;
  const alt = LANGS.map((l) => `<link rel="alternate" hreflang="${l}" href="${ORIGIN}/?lang=${l}">`).join('');
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${T('title')}</title>
<meta name="description" content="${T('desc')}">
<meta name="theme-color" content="#5a22cf">
<link rel="canonical" href="${ORIGIN}/${lang === 'en' ? '' : '?lang=' + lang}">${alt}<link rel="alternate" hreflang="x-default" href="${ORIGIN}/">
<meta property="og:type" content="website"><meta property="og:site_name" content="Rarityfolio"><meta property="og:title" content="${T('title')}"><meta property="og:description" content="${T('desc')}"><meta property="og:url" content="${ORIGIN}/"><meta property="og:image" content="${ORIGIN}/assets/landing/share.jpg"><meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/assets/mark.svg?jiskra=2" type="image/svg+xml"><link rel="apple-touch-icon" href="/assets/icon-192.png?jiskra=2"><link rel="manifest" href="/manifest.webmanifest">
<link rel="preload" href="/assets/fonts/anybody-latin.woff2" as="font" type="font/woff2" crossorigin>${['cs', 'pl'].includes(lang) ? '<link rel="preload" href="/assets/fonts/anybody-latin-ext.woff2" as="font" type="font/woff2" crossorigin>' : ''}<link rel="preload" href="/assets/fonts/dm-sans.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" as="image" type="image/webp" href="${file('hero-wide.webp')}" media="(min-aspect-ratio: 1/1)" fetchpriority="high"><link rel="preload" as="image" type="image/webp" href="${file('hero-tall.webp')}" media="not all and (min-aspect-ratio: 1/1)" fetchpriority="high">
<link rel="stylesheet" href="${file('landing.css')}">
<script src="${file('landing.js')}" defer></script>
</head>
<body>
<a class="skip" href="/app#register"${member ? '' : ' data-join'}>${T('skip')}</a>
<header><a class="brand" href="/welcome?lang=${lang}">${mark(34)}<b>Rarityfolio</b></a><nav>${member ? '' : `<a href="/app#login">${T('signin')}</a>`}</nav></header>
<main>
<section class="hero">
  <div class="table" aria-hidden="true"><div class="plane" data-wide="${things('wide')}" data-tall="${things('tall')}"><picture><source srcset="${file('hero-wide.webp')}" media="(min-aspect-ratio: 1/1)" width="2560" height="1080"><img src="${file('hero-tall.webp')}" alt="" width="1170" height="1400" fetchpriority="high"></picture><div class="finder"><i></i><span></span></div></div><p class="tray" data-n="${T('got_n')}" data-all="${T('got_all')}" hidden><span class="thumbs"></span><b></b></p></div>
  <div class="say">${fit('h1', 'h1')}<div class="row"><p>${T('lead')}</p>${cta}</div></div>
</section>

<section class="snap">${fit('h2', 'snap')}
  <div class="view">${MODES.map(scene).join('')}<div class="dock"><span class="shot" aria-hidden="true"></span><button type="button" class="shutter" aria-label="${T('shoot')}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5.5 12.5l4.3 4.3L18.5 8"/></svg></button><button type="button" class="next" aria-label="${T('next')}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg></button></div></div>
  <div class="wheel" role="tablist">${MODES.map(([k], i) => `<button type="button" role="tab" id="lp-${k}-t" aria-controls="lp-${k}" aria-selected="${!i}"${i ? ' tabindex="-1"' : ''}>${T(k)}</button>`).join('')}</div>
</section>

<section class="shelf"><div class="intro">${fit('h2', 'shelf')}<p>${T('shelft')}</p></div>
  <div class="tiles">${[0, 4].map((row) => `<div class="tiles-row">${[0, 2].map((n) => `<div class="pair">${SHELF.slice(row + n, row + n + 2).map(tile).join('')}</div>`).join('')}</div>`).join('')}</div>
</section>

<section class="look"><div class="intro">${fit('h2', 'look')}<p>${T('lookt')}</p></div>
  <ul class="phones" tabindex="0" aria-label="${T('look').replace('|', ' ')}">${screen('card', 'd4')}${screen('lego', 'd1')}${screen('magic', 'd5')}${screen('coin', 'd2')}${screen('record', 'd3')}</ul>
</section>

<section class="swap"><div class="art" aria-hidden="true"><img src="${file('cut-car.webp')}" alt="" width="640" height="420" loading="lazy" fetchpriority="low"><svg viewBox="0 0 80 60"><path d="M8 20h56M52 8l14 12-14 12M72 44H16M28 32L14 44l14 12"/></svg><img src="${file('cut-robot.webp')}" alt="" width="420" height="640" loading="lazy" fetchpriority="low"></div><div>${fit('h2', 'swap')}<p>${T('swapt')}</p></div></section>

<section class="end"><picture aria-hidden="true"><source srcset="${file('end-wide.webp')}" media="(min-width: 640px)" width="2560" height="1360"><img src="${file('end-tall.webp')}" alt="" width="1170" height="2000" loading="lazy" fetchpriority="low" decoding="async"></picture>
  <div><h2>${T('pick')}</h2>${cta}</div>
</section>
</main>
${form}
<footer>
  <nav aria-label="${T('lang')}">${LANGS.map((l) => `<a href="/welcome?lang=${l}" hreflang="${l}" lang="${l}"${l === lang ? ' aria-current="true"' : ''}>${NAMES[l]}</a>`).join('')}</nav>
  <p>${T('off')}</p>
  <p>${T('data')} <a href="https://tcgdex.dev" rel="noopener">TCGdex</a>, <a href="https://cardcorpus.com" rel="noopener">CardCorpus</a>, <a href="https://scryfall.com" rel="noopener">Scryfall</a>.</p>
  <p><a href="/terms">${T('terms')}</a><a href="/privacy">${T('privacy')}</a><a href="/support">${T('help')}</a></p>
</footer>
</body></html>`;
}
