// The landing page: what a person sees at / before this browser has ever opened the app.
//
// It is one HTML page made on the server (no app code, so it is quick and readable by search
// engines) with the registration form in its first screen. /welcome always shows it.
//
// Who gets it: a browser with neither a session nor the rf_app cookie, which public/app.js sets on
// every start. So returning collectors, signed-out ones and the installed app keep opening the app.
// /app is the way in for links from here: it sets the cookie and sends the browser to /, which
// keeps the #screen. A first visit to /#card?id=… is sent on by public/assets/landing/landing.js.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { all, root } from './db.mjs';
import { LANGS } from './langs.mjs';
import { TEXTS } from './landing-texts.mjs';
import { MIN_PASSWORD } from './auth.mjs';
import { siteOrigin } from './site.mjs';
import { homeSpec, markSpec, markSvg } from '../public/rf-mark.js';
import { PALETTES } from '../public/collections-palettes.js';

const NAMES = { en: 'English', cs: 'Čeština', de: 'Deutsch', es: 'Español', fr: 'Français', it: 'Italiano', pl: 'Polski', ja: '日本語' };
const LOCALE = { en: 'en-US', cs: 'cs-CZ', de: 'de-DE', es: 'es-ES', fr: 'fr-FR', it: 'it-IT', pl: 'pl-PL', ja: 'ja-JP' };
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

// Catalogue sizes for the page, rounded down to thousands and read once in six hours.
let counts = null;
function cardCounts() {
  if (counts && counts.until > Date.now()) return counts;
  const rows = all("SELECT game_of(id) game,count(*) n FROM cards GROUP BY 1");
  counts = { until: Date.now() + 6 * 3600000, ...Object.fromEntries(rows.map((r) => [r.game, Math.floor(r.n / 1000) * 1000])) };
  return counts;
}

const card = (file, name) => `<img src="/assets/landing/${file}.webp" alt="${esc(name)}" width="360" height="502" decoding="async">`;
const CARDS = {
  charizard: 'Charizard ex', pikachu: 'Pikachu', lucario: 'Mega Lucario ex', blastoise: 'Blastoise ex', venusaur: 'Venusaur ex',
  bolt: 'Lightning Bolt', liliana: 'Liliana of the Veil', ragavan: 'Ragavan, Nimble Pilferer',
};
const pic = (k) => card(k, CARDS[k]);

// Things drawn for this page (a coin, a record, a brick…): our own shapes, no one's design.
const coin = `<svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="63" r="50" fill="#7a4a06"/><circle cx="60" cy="59" r="50" fill="#e8b23a"/><path d="M60 9a50 50 0 0 1 50 50H60z" fill="#f6d06b"/><circle cx="60" cy="59" r="45" fill="none" stroke="#9c650c" stroke-width="4" stroke-dasharray="1.6 3.3"/><circle cx="60" cy="59" r="38" fill="#d99b22"/><path d="M60 21a38 38 0 0 1 38 38c-20-4-34-18-38-38z" fill="#f0c14e"/><path d="M60 33l17 26-17 26-17-26z" fill="#fff1c2"/><path d="M60 33l17 26H43z" fill="#fffaf0"/><path d="M43 59h34L60 85z" fill="#c98a16"/></svg>`;
const vinyl = `<svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="54" fill="#0c0815"/><g fill="none" stroke="#3a2f55" stroke-width="1.4"><circle cx="60" cy="60" r="48"/><circle cx="60" cy="60" r="42"/><circle cx="60" cy="60" r="36"/><circle cx="60" cy="60" r="30"/></g><path d="M60 60L30 15A54 54 0 0 1 58 6zM60 60l30 45a54 54 0 0 1-28 9z" fill="#fff" opacity=".13"/><circle cx="60" cy="60" r="21" fill="#ff5d8f"/><path d="M39 60a21 21 0 0 1 42 0z" fill="#ff86ac"/><circle cx="60" cy="60" r="3.6" fill="#f6f3fb"/></svg>`;
const brick = `<svg viewBox="0 0 120 120" aria-hidden="true"><path d="M14 58l46 24v30L14 88z" fill="#b31232"/><path d="M60 82l46-24v30l-46 24z" fill="#8a0a24"/><path d="M14 58l46-24 46 24-46 24z" fill="#ec2f50"/>${[[60, 45], [37, 57], [83, 57], [60, 69]].map(([x, y]) => `<path d="M${x - 12} ${y - 9}v9a12 6.4 0 0 0 24 0v-9z" fill="#c41a3b"/><ellipse cx="${x}" cy="${y - 9}" rx="12" ry="6.4" fill="#ff5a76"/>`).join('')}</svg>`;
const book = `<svg viewBox="0 0 120 120" aria-hidden="true"><path d="M26 14h62a8 8 0 0 1 8 8v84H34a10 10 0 0 1-10-10V18z" fill="#0e5f66"/><path d="M34 90h62v14H34a7 7 0 0 1 0-14z" fill="#f4ead2"/><path d="M36 14v76" stroke="#0a464c" stroke-width="5"/><path d="M52 32h32v22H52z" fill="#f7c948"/><path d="M52 64h32M52 72h20" stroke="#8fd3d1" stroke-width="4"/></svg>`;
const figure = `<svg viewBox="0 0 120 120" aria-hidden="true"><ellipse cx="60" cy="106" rx="34" ry="8" fill="#2b1a52"/><path d="M40 62h40l6 40H34z" fill="#1ea7c9"/><path d="M60 62h20l6 40H60z" fill="#1583a0"/><path d="M36 66l-12 20M84 66l12 20" stroke="#f3c9a5" stroke-width="10" stroke-linecap="round"/><rect x="30" y="12" width="60" height="50" rx="22" fill="#f3c9a5"/><path d="M28 36c0-20 14-28 32-28s32 8 32 28c-12-2-20-8-24-14-8 10-24 14-40 14z" fill="#5a2b16"/><circle cx="47" cy="44" r="4" fill="#1b1030"/><circle cx="73" cy="44" r="4" fill="#1b1030"/></svg>`;
const watch = `<svg viewBox="0 0 120 120" aria-hidden="true"><path d="M44 4h32l5 30H39zM39 86h42l-5 30H44z" fill="#6b3a1e"/><rect x="92" y="55" width="9" height="10" rx="2" fill="#aeb4c4"/><circle cx="60" cy="60" r="34" fill="#cfd4e0"/><circle cx="60" cy="60" r="28" fill="#14203f"/><path d="M60 38v4M60 78v4M38 60h4M78 60h4" stroke="#fff" stroke-width="3"/><path d="M60 60V45M60 60l12 7" stroke="#fff" stroke-width="3.6" stroke-linecap="round"/></svg>`;

const mark = (s, size) => markSvg(s ? markSpec(s, PALETTES) : homeSpec(), size);

/** The landing page. `member` is true for someone signed in who opened /welcome. */
export function landingPage(lang, { member = false } = {}) {
  const x = TEXTS[lang];
  const ORIGIN = siteOrigin();
  const T = (k) => esc(x[k]);
  const n = cardCounts();
  const num = (v) => new Intl.NumberFormat(LOCALE[lang], { useGrouping: 'always' }).format(v);
  const size = (g) => (n[g] ? `<p>${esc(x.cards.replace('{n}', num(n[g]) + '+'))}</p>` : '');
  const legal = esc(x.legal)
    .replace('{terms}', `<a href="/terms" target="_blank" rel="noopener">${T('terms')}</a>`)
    .replace('{privacy}', `<a href="/privacy" target="_blank" rel="noopener">${T('privacy')}</a>`);
  const cta = member ? `<a class="btn" href="/app">${T('open')}</a>` : `<a class="btn" href="#lp-join">${T('start')}</a>`;
  // The texts landing.js needs, as data on the form (the page's CSP has no inline scripts).
  const say = JSON.stringify(Object.fromEntries(['taken', 'use', 'badName', 'badPass', 'badWord', 'later', 'failed', 'busy', 'show', 'hide', 'found'].map((k) => [k, x[k]])));
  const pick = (v, label, on) => `<label><input type="checkbox" name="pick" value="${v}"${on ? ' checked' : ''}><span>${esc(label)}</span></label>`;
  const form = member
    ? `<div class="join" id="lp-join">${cta}</div>`
    : `<form class="join" id="lp-join" novalidate data-min="${MIN_PASSWORD}" data-lang="${lang}" data-say="${esc(say)}">
      <fieldset class="picks"><legend>${T('pick')}</legend>${pick('pokemon', 'Pokémon', true)}${pick('mtg', 'Magic')}${pick('other', x.other)}</fieldset>
      <div class="fields">
        <p class="f"><label for="lp-handle">${T('handle')}</label><input id="lp-handle" name="handle" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="40" required aria-describedby="lp-handle-note"></p>
        <p class="f"><label for="lp-pass">${T('pass')} <small>${T('passHint')}</small></label><span class="pw"><input id="lp-pass" name="password" type="password" autocomplete="new-password" maxlength="256" required><button type="button" class="eye" aria-pressed="false" aria-label="${T('show')}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg></button></span></p>
      </div>
      <p class="note" id="lp-handle-note" role="alert"></p>
      <button class="btn wide">${T('submit')}</button>
      <p class="fine"><b>${T('noemail')}</b> ${legal}</p>
      <p class="fine"><a href="/app">${T('guest')}</a></p>
    </form>`;
  const pockets = [pic('pikachu'), pic('bolt'), coin, vinyl, pic('charizard'), pic('ragavan'), pic('lucario'), brick, pic('liliana')];
  const names = [CARDS.pikachu, CARDS.bolt, '', '', CARDS.charizard, CARDS.ragavan, CARDS.lucario, '', CARDS.liliana];
  const things = [
    [mark({ key: 'ygo', palette: 'indigo' }, 84), 'Yu-Gi-Oh!'], [mark({ key: 'op', palette: 'coral' }, 84), 'One Piece'], [coin, x.coins], [brick, 'LEGO'], [vinyl, x.vinyl],
    [book, x.books], [figure, x.figures], [watch, x.watches], [mark(null, 84), x.own],
  ];
  const sources = ['Collectr', 'TCGplayer', 'PriceCharting', 'Dex', 'TCG Collector', 'Cardmarket', 'Dragon Shield', 'ManaBox', 'Moxfield'];
  const alt = LANGS.map((l) => `<link rel="alternate" hreflang="${l}" href="${ORIGIN}/?lang=${l}">`).join('');
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${T('title')}</title>
<meta name="description" content="${T('desc')}">
<meta name="theme-color" content="#150a30">
<link rel="canonical" href="${ORIGIN}/${lang === 'en' ? '' : '?lang=' + lang}">${alt}<link rel="alternate" hreflang="x-default" href="${ORIGIN}/">
<meta property="og:type" content="website"><meta property="og:site_name" content="Rarityfolio"><meta property="og:title" content="${T('title')}"><meta property="og:description" content="${T('desc')}"><meta property="og:url" content="${ORIGIN}/"><meta property="og:image" content="${ORIGIN}/assets/landing/share.jpg"><meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/assets/mark.svg?jiskra=2" type="image/svg+xml"><link rel="apple-touch-icon" href="/assets/icon-192.png?jiskra=2"><link rel="manifest" href="/manifest.webmanifest">
<link rel="preload" href="/assets/fonts/dm-sans.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${file('landing.css')}">
<script src="${file('landing.js')}" defer></script>
</head>
<body>
<a class="skip" href="#lp-join">${T('skip')}</a>
<header><a class="brand" href="/welcome?lang=${lang}">${mark(null, 38)}<b>Rarityfolio</b></a><nav>${member ? '' : `<a href="/app#login">${T('signin')}</a>`}${cta}</nav></header>
<main>
<section class="hero">
  <div class="say"><h1>${T('h1')}</h1><p class="lead">${T('lead')}</p>${form}</div>
  <figure class="stage" aria-label="${T('sample')}"><div class="page">${pockets.map((p, i) => `<div class="pocket${/^<img/.test(p) ? '' : ' thing'}" data-name="${esc(names[i])}"><div class="drop">${p}</div></div>`).join('')}<div class="finder" aria-hidden="true"><i></i><span></span></div></div></figure>
</section>

<section class="how"><h2>${T('how')}</h2>
  <div class="steps">
    <article class="scan"><div class="art"><div class="shot">${pic('blastoise')}<i class="beam"></i><i class="corners"></i></div></div><div><h3>${T('s1')}</h3><p>${T('s1t')}</p></div></article>
    <article class="worth"><div class="art"><svg viewBox="0 0 320 180" preserveAspectRatio="none" aria-hidden="true"><path class="area" d="M0 138C30 130 44 146 70 128S112 96 138 104s40 22 64 6 34-52 60-50 36-26 58-34v154H0z"/><path class="line" d="M0 138C30 130 44 146 70 128S112 96 138 104s40 22 64 6 34-52 60-50 36-26 58-34"/></svg>${pic('venusaur')}</div><div><h3>${T('s2')}</h3><p>${T('s2t')}</p></div></article>
    <article class="gaps"><div class="art"><div class="grid">${['pikachu', '', 'charizard', 'blastoise', 'lucario', 'venusaur', '', 'ragavan', 'bolt', 'liliana'].map((k) => (k ? `<span>${card(k, '')}</span>` : '<span class="gap"></span>')).join('')}</div></div><div><h3>${T('s3')}</h3><p>${T('s3t')}</p></div></article>
    <article class="swap"><div class="art"><div class="a">${pic('ragavan')}</div><svg viewBox="0 0 80 60" aria-hidden="true"><path d="M8 20h56M52 8l14 12-14 12M72 44H16M28 32L14 44l14 12"/></svg><div class="b">${pic('lucario')}</div></div><div><h3>${T('s4')}</h3><p>${T('s4t')}</p></div></article>
  </div>
</section>

<section class="bring"><div><h2>${T('imp')}</h2><p>${T('impt')}</p></div><div><p>${T('reads')}</p><ul>${sources.map((s) => `<li>${s}</li>`).join('')}</ul></div></section>

<section class="all"><div class="intro"><h2>${T('all')}</h2><p>${T('allt')}</p></div>
  <div class="games"><div class="game pk"><div><h3>Pokémon</h3>${size('pokemon')}</div><div class="fan">${pic('lucario')}${pic('charizard')}${pic('pikachu')}</div></div><div class="game mg"><div><h3>Magic: The Gathering</h3>${size('mtg')}</div><div class="fan">${pic('ragavan')}${pic('liliana')}${pic('bolt')}</div></div></div>
  <ul class="things">${things.map(([svg, name]) => `<li>${svg}<span>${esc(name)}</span></li>`).join('')}</ul>
</section>

<section class="phone"><div><h2>${T('phone')}</h2><p>${T('phonet')}</p><button type="button" class="btn" data-install hidden>${T('install')}</button></div><ul><li data-os="ios">${T('ios')}</li><li data-os="android">${T('android')}</li><li data-os="desktop">${T('desktop')}</li></ul></section>

<section class="last"><h2>${T('last')}</h2>${cta}<p>${T('priv')}</p></section>
</main>
<footer>
  <nav aria-label="${T('lang')}">${LANGS.map((l) => `<a href="/welcome?lang=${l}" hreflang="${l}" lang="${l}"${l === lang ? ' aria-current="true"' : ''}>${NAMES[l]}</a>`).join('')}</nav>
  <p>${T('off')}</p>
  <p>${T('data')} <a href="https://tcgdex.dev" rel="noopener">TCGdex</a>, <a href="https://cardcorpus.com" rel="noopener">CardCorpus</a>, <a href="https://scryfall.com" rel="noopener">Scryfall</a>.</p>
  <p><a href="/terms">${T('terms')}</a><a href="/privacy">${T('privacy')}</a><a href="/support">${T('help')}</a></p>
</footer>
</body></html>`;
}
