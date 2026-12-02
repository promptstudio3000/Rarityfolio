// The middle button of the phone tab bar (Sken / Přidat) in the look of the active collection:
// a shape and a material per hobby, while the icon in the middle never changes, so the button is
// always recognisable. The bar's glass carries a notch that follows the button's silhouette
// (app.css .tabbar::before, mask from fabNotch()). Approved by Lubos 2026-11-30, proposal artifact
// /mnt/project-files/skenovat-tlacitko/tlacitka-skenovat.html.
//
// Generic hints of material and object only (wood, metal, brick, crown cap): never a game's logo,
// name, symbols or card frame (trademarks, App Store review), same rule as collections-skins.js.
//
// Every drawing lives in a 72×72 box with the button's centre at 36,36 and its core radius 28;
// shapes may reach out of the circle (ears, studs, spokes), the notch follows them.

import { PALETTES } from './collections-palettes.js';

const VIOLET = ['#7c3aed', '#a23be6', '#e0338f'];
const BY_KEY = { pokemon: 'pokemon', mtg: 'mtg', ygo: 'ygo', op: 'op' };
const BY_KIND = { coins: 'coins', stamps: 'stamps', pokemon: 'pokemon' };

/* ---------------- silhouettes ---------------- */
const P = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const polar = (r, a) => [36 + r * Math.cos(a), 36 + r * Math.sin(a)];
const num = (v) => +v.toFixed(2);
const poly = (pts) => 'M' + pts.map((p) => p.map(num).join(' ')).join('L') + 'Z';
const hex = (r) => poly(P(6, (i) => polar(r, -Math.PI / 2 + (i * Math.PI) / 3)));
const crown = poly(P(42, (i) => polar(i % 2 ? 26.6 : 29.6, (i * Math.PI) / 21)));
const scallop = poly(P(180, (i) => { const a = (i / 180) * 2 * Math.PI; return polar(27.2 + 1.7 * Math.cos(16 * a), a); }));
const pixel = 'M24 8H48V12H56V16H60V24H64V48H60V56H56V60H48V64H24V60H16V56H12V48H8V24H12V16H16V12H24Z';
const ear = 'M17 26Q9 11 13 4Q24 7 31 13Z';
const earR = 'M55 26Q63 11 59 4Q48 7 41 13Z';
const shield = 'M36 7L60 14Q61 46 36 65Q11 46 12 14Z';
const shieldIn = 'M36 12L56 18Q56 44 36 59Q16 44 16 18Z';
const sticker = 'M19 9H53Q63 9 63 19V46L46 63H19Q9 63 9 53V19Q9 9 19 9Z';
const corners = [[8, 10], [64, 10], [8, 62], [64, 62]];
const C = '<circle cx="36" cy="36" r="28"/>';
const spoke = (a, r1, r2, extra) => { const [x1, y1] = polar(r1, a), [x2, y2] = polar(r2, a); return `<line x1="${num(x1)}" y1="${num(y1)}" x2="${num(x2)}" y2="${num(y2)}" ${extra}/>`; };
const dot = (r, a, rr, extra = '') => { const [x, y] = polar(r, a); return `<circle cx="${num(x)}" cy="${num(y)}" r="${rr}" ${extra}/>`; };

const SIL = {
  default: C,
  pokemon: C + `<path d="${ear}"/><path d="${earR}"/>`,
  mtg: C,
  ygo: `<path d="${hex(31)}"/>`,
  op: '<circle cx="36" cy="36" r="27"/>' + P(8, (i) => spoke((i * Math.PI) / 4, 22, 33, 'stroke-width="6" stroke-linecap="round"')).join(''),
  coins: '<circle cx="36" cy="36" r="28.5"/>',
  stamps: '<rect x="10" y="10" width="52" height="52" rx="2"/>',
  objects: '<rect x="10" y="10" width="52" height="52" rx="16"/>',
  lego: '<rect x="9" y="16" width="54" height="42" rx="7"/><rect x="16" y="8" width="15" height="11" rx="3"/><rect x="41" y="8" width="15" height="11" rx="3"/>',
  pins: `<path d="${shield}"/>`,
  postcards: '<rect x="6" y="14" width="60" height="44" rx="5"/>',
  figures: C,
  cars: C,
  plush: '<rect x="9" y="9" width="54" height="54" rx="23"/><rect x="58" y="39" width="9" height="11" rx="2"/>',
  music: '<circle cx="36" cy="36" r="29"/>',
  books: '<rect x="11" y="8" width="50" height="55" rx="5"/><path d="M43 58V70L47.5 66L52 70V58Z"/>',
  games: `<path d="${pixel}"/>`,
  drinks: `<path d="${crown}"/>`,
  coasters: `<path d="${scallop}"/>`,
  sports: '<rect x="14" y="4" width="44" height="64" rx="6"/>',
  stickers: `<path d="${sticker}"/>`,
  watches: '<circle cx="36" cy="36" r="27"/><rect x="61" y="31" width="6.5" height="10" rx="1.5"/>',
  art: '<rect x="7" y="9" width="58" height="54" rx="3"/>' + corners.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="4.5"/>`).join(''),
  cameras: C,
  memorabilia: '<rect x="5" y="15" width="62" height="42" rx="5"/>',
  films: C,
};

/* ---------------- drawings ---------------- */
const stops = (cs) => cs.map((c, i) => `<stop offset="${num(i / (cs.length - 1))}" stop-color="${c}"/>`).join('');
const lin = (id, cs, x2 = 1, y2 = 1) => `<linearGradient id="${id}" x1="0" y1="0" x2="${x2}" y2="${y2}">${stops(cs)}</linearGradient>`;
const rad = (id, cs, cx = 0.35, cy = 0.3) => `<radialGradient id="${id}" cx="${cx}" cy="${cy}" r=".85">${stops(cs)}</radialGradient>`;
const spark = ([x, y, s]) => `<path d="M${x} ${y - s}Q${x} ${y} ${x + s} ${y}Q${x} ${y} ${x} ${y + s}Q${x} ${y} ${x - s} ${y}Q${x} ${y} ${x} ${y - s}Z" fill="#fff" opacity=".9"/>`;
const arc = (r, a1, a2) => `L${polar(r, a1).map(num).join(' ')}A${r} ${r} 0 0 1 ${polar(r, a2).map(num).join(' ')}Z`;

const ART = {
  default: (u, pal) => `<defs>${lin(u + 'a', pal)}</defs><circle cx="36" cy="36" r="28" fill="url(#${u}a)"/><ellipse cx="36" cy="18" rx="17" ry="7" fill="#fff" opacity=".18"/>`,
  pokemon: (u, pal) => `<defs>${lin(u + 'a', pal)}${lin(u + 'h', ['rgba(255,255,255,0)', 'rgba(120,255,240,.35)', 'rgba(255,240,120,.35)', 'rgba(255,120,220,.35)', 'rgba(255,255,255,0)'], 1, 0.6)}</defs>
    <path d="${ear}" fill="${pal[0]}"/><path d="${earR}" fill="${pal[2]}"/>
    <path d="M18 22Q13 12 15.5 8Q22 10 27 14Z" fill="#fbcfe8" opacity=".85"/><path d="M54 22Q59 12 56.5 8Q50 10 45 14Z" fill="#fbcfe8" opacity=".85"/>
    <circle cx="36" cy="36" r="28" fill="url(#${u}a)"/><circle cx="36" cy="36" r="28" fill="url(#${u}h)"/>
    ${[[18, 24, 3], [54, 47, 2.4], [50, 20, 1.8]].map(spark).join('')}`,
  mtg: (u, pal) => `<defs>${lin(u + 'w', ['#a26a36', '#6e3f18', '#8a5527', '#4f2b10'])}${lin(u + 'a', pal)}</defs>
    <circle cx="36" cy="36" r="28" fill="url(#${u}w)"/>
    ${[26.5, 25, 23.6, 22.6].map((r, i) => `<circle cx="36" cy="36" r="${r}" fill="none" stroke="rgba(30,12,0,.28)" stroke-width=".6" stroke-dasharray="${9 + i * 4} ${3 + i} ${5 + i * 2} 2"/>`).join('')}
    <circle cx="36" cy="36" r="20.6" fill="url(#${u}a)" stroke="#e0b155" stroke-width="1.4"/>
    ${P(4, (i) => dot(24.3, Math.PI / 4 + (i * Math.PI) / 2, 1.7, 'fill="#f2cf7a" stroke="#7a4f12" stroke-width=".5"')).join('')}`,
  ygo: (u, pal) => `<defs>${lin(u + 'a', pal)}</defs><path d="${hex(31)}" fill="url(#${u}a)"/>
    <path d="${poly([polar(31, -Math.PI / 2), polar(31, -Math.PI / 6), polar(25, -Math.PI / 6), polar(25, -Math.PI / 2)])}" fill="#fff" opacity=".14"/>
    <path d="${poly([polar(31, (-5 * Math.PI) / 6), polar(31, -Math.PI / 2), polar(25, -Math.PI / 2), polar(25, (-5 * Math.PI) / 6)])}" fill="#fff" opacity=".22"/>
    <path d="${hex(25)}" fill="none" stroke="#e9c46a" stroke-width="1.5"/><path d="${hex(22.5)}" fill="none" stroke="#e9c46a" stroke-width=".6" opacity=".7"/>`,
  op: (u, pal) => `<defs>${lin(u + 'a', pal)}${lin(u + 'w', ['#b07a43', '#6e4320'])}</defs>
    ${P(8, (i) => spoke((i * Math.PI) / 4, 22, 32.5, `stroke="url(#${u}w)" stroke-width="5" stroke-linecap="round"`)).join('')}
    <circle cx="36" cy="36" r="25.5" fill="#7a4a22"/><circle cx="36" cy="36" r="22.6" fill="url(#${u}a)"/><circle cx="36" cy="36" r="18.5" fill="none" stroke="rgba(255,255,255,.28)" stroke-width="1"/>`,
  coins: (u) => `<defs>${rad(u + 'g', ['#fff3c4', '#f0c24b', '#b7791f', '#8a5a12'])}</defs>
    <circle cx="36" cy="36" r="28.5" fill="#9a6a14"/>${P(64, (i) => spoke((i * Math.PI) / 32, 26.4, 28.4, 'stroke="#f7d77c" stroke-width=".9"')).join('')}
    <circle cx="36" cy="36" r="26" fill="url(#${u}g)"/><circle cx="36" cy="36" r="22.5" fill="none" stroke="rgba(110,64,0,.45)" stroke-width="1.2"/>
    ${P(12, (i) => dot(9, (i * Math.PI) / 6, 9, 'fill="none" stroke="rgba(255,255,255,.28)" stroke-width=".55"')).join('')}`,
  stamps: (u, pal) => `<defs>${lin(u + 'a', pal)}<mask id="${u}m"><rect width="72" height="72" fill="#fff"/>${P(9, (i) => { const v = num(12.5 + i * 5.875); return [[v, 10], [v, 62], [10, v], [62, v]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="2" fill="#000"/>`).join(''); }).join('')}</mask></defs>
    <rect x="10" y="10" width="52" height="52" fill="#fffaf0" mask="url(#${u}m)"/><rect x="15.5" y="15.5" width="41" height="41" rx="1" fill="url(#${u}a)"/>
    <g fill="none" stroke="rgba(20,20,30,.4)" stroke-width="1">${[0, 4, 8].map((d) => `<path d="M38 ${50 + d}q4-3 8 0t8 0t8 0"/>`).join('')}<circle cx="44" cy="50" r="9" stroke-dasharray="3 2"/></g>`,
  objects: (u, pal) => `<defs>${lin(u + 'a', pal)}</defs><rect x="10" y="10" width="52" height="52" rx="16" fill="url(#${u}a)"/>
    <rect x="10" y="10" width="52" height="15" rx="14" fill="#fff" opacity=".12"/><line x1="11" y1="24.5" x2="61" y2="24.5" stroke="rgba(0,0,0,.3)" stroke-width="1.4"/><rect x="31" y="21" width="10" height="7" rx="2" fill="#e0b155"/>`,
  lego: (u, pal) => `<defs>${lin(u + 'a', pal, 0, 1)}</defs>
    ${[16, 41].map((x) => `<rect x="${x}" y="9" width="15" height="10" rx="2.5" fill="${pal[0]}"/><ellipse cx="${x + 7.5}" cy="10" rx="7.5" ry="2.6" fill="#fff" opacity=".4"/>`).join('')}
    <rect x="9" y="16" width="54" height="42" rx="7" fill="url(#${u}a)"/><rect x="9" y="16" width="54" height="6" rx="3" fill="#fff" opacity=".18"/><rect x="9" y="52" width="54" height="6" rx="3" fill="#000" opacity=".15"/>`,
  pins: (u, pal) => `<defs>${lin(u + 'm', ['#fde68a', '#c48a1c', '#f6d27a', '#8a5a12'])}${lin(u + 'a', pal)}</defs>
    <path d="${shield}" fill="url(#${u}m)"/><path d="${shieldIn}" fill="url(#${u}a)"/><path d="M22 20L36 16V40Q28 34 22 20Z" fill="#fff" opacity=".16"/>`,
  postcards: (u, pal) => `<defs>${lin(u + 'a', ['#99f6e4', pal[1], pal[2]], 0.3, 1)}</defs>
    <rect x="6" y="14" width="60" height="44" rx="5" fill="#fffaf0"/><rect x="9.5" y="17.5" width="53" height="37" rx="2.5" fill="url(#${u}a)"/>
    <path d="M9.5 46Q22 36 33 44T62.5 41V52Q62.5 54.5 60 54.5H12Q9.5 54.5 9.5 52Z" fill="${pal[0]}" opacity=".75"/>
    <rect x="51" y="19.5" width="9" height="11" fill="#fff"/><rect x="52.5" y="21" width="6" height="8" fill="#f59e0b"/>
    <path d="M45 24q3-2 6 0t6 0t6 0M45 27q3-2 6 0t6 0t6 0" fill="none" stroke="rgba(20,20,30,.45)" stroke-width=".8"/>`,
  figures: (u, pal) => `<defs>${lin(u + 'a', pal)}${rad(u + 't', ['#fff7f2', '#ffe3d6', '#f6c2ab'])}</defs>
    <circle cx="36" cy="36" r="28" fill="url(#${u}t)"/><path d="M8.4 44A28 28 0 0 0 63.6 44Z" fill="url(#${u}a)"/><rect x="8.2" y="42" width="55.6" height="3.4" fill="#000" opacity=".25"/>
    <ellipse cx="27" cy="19" rx="8" ry="4" fill="#fff" opacity=".7" transform="rotate(-25 27 19)"/>`,
  cars: (u) => `<defs>${rad(u + 'h', ['#f8fafc', '#cbd5e1', '#64748b'])}</defs><circle cx="36" cy="36" r="28" fill="#1c2026"/>
    ${P(28, (i) => spoke((i * Math.PI) / 14, 24.2, 28, 'stroke="#383e48" stroke-width="2.6"')).join('')}
    <circle cx="36" cy="36" r="21.5" fill="none" stroke="#2f343d" stroke-width="1.2"/><circle cx="36" cy="36" r="17.5" fill="url(#${u}h)"/>
    ${P(5, (i) => dot(15, -Math.PI / 2 + (i * 2 * Math.PI) / 5, 1.3, 'fill="#334155"')).join('')}`,
  plush: (u, pal) => `<defs>${lin(u + 'a', pal)}</defs><rect x="58" y="39" width="9" height="11" rx="2" fill="#fff"/>
    <line x1="61" y1="42.5" x2="65" y2="42.5" stroke="#94a3b8"/><line x1="61" y1="45.5" x2="64" y2="45.5" stroke="#94a3b8"/>
    <rect x="9" y="9" width="54" height="54" rx="23" fill="url(#${u}a)"/><rect x="13.5" y="13.5" width="45" height="45" rx="19" fill="none" stroke="rgba(255,255,255,.75)" stroke-width="1.4" stroke-dasharray="3 2.6" stroke-linecap="round"/>`,
  music: (u, pal) => `<defs>${rad(u + 'v', ['#2a2a33', '#0b0b0f'], 0.5, 0.5)}${lin(u + 'a', pal)}</defs><circle cx="36" cy="36" r="29" fill="url(#${u}v)"/>
    ${P(7, (i) => `<circle cx="36" cy="36" r="${num(17.5 + i * 1.55)}" fill="none" stroke="rgba(255,255,255,.07)" stroke-width=".7"/>`).join('')}
    <path d="M36 36${arc(29, -1.2, -0.7)}" fill="#fff" opacity=".1"/><path d="M36 36${arc(29, 1.95, 2.45)}" fill="#fff" opacity=".08"/>
    <circle cx="36" cy="36" r="15" fill="url(#${u}a)"/>`,
  books: (u, pal) => `<defs>${lin(u + 'a', pal)}</defs><path d="M43 58V70L47.5 66L52 70V58Z" fill="#b91c1c"/>
    <rect x="11" y="8" width="50" height="55" rx="5" fill="url(#${u}a)"/><rect x="11" y="8" width="9" height="55" rx="4" fill="#000" opacity=".22"/>
    <path d="M12 15H19M12 56H19" stroke="#e9c46a" stroke-width="1"/><rect x="24" y="13" width="32" height="45" rx="2" fill="none" stroke="#e9c46a" stroke-width=".8" opacity=".75"/>`,
  games: (u, pal) => `<defs>${lin(u + 'a', pal)}</defs><path d="${pixel}" fill="url(#${u}a)"/><path d="M24 12H48V16H56V24H60V28H16V24H12V16H24Z" fill="#fff" opacity=".14"/>
    ${P(13, (i) => `<rect x="8" y="${num(10 + i * 4.3)}" width="56" height="1" fill="#000" opacity=".1"/>`).join('')}`,
  drinks: (u, pal) => `<defs>${lin(u + 'a', [pal[0], pal[1], '#14532d'])}${rad(u + 'b', ['#ffffff', pal[2], pal[0]])}</defs><path d="${crown}" fill="url(#${u}a)"/>
    ${P(21, (i) => spoke(((i + 0.5) * 2 * Math.PI) / 21, 23.5, 28.4, 'stroke="rgba(255,255,255,.22)" stroke-width="1.2"')).join('')}
    <circle cx="36" cy="36" r="22.5" fill="url(#${u}b)"/><circle cx="36" cy="36" r="22.5" fill="none" stroke="rgba(255,255,255,.35)" stroke-width="1"/>`,
  coasters: (u, pal) => {
    let s = 7;
    const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    return `<defs>${lin(u + 'a', pal)}</defs><path d="${scallop}" fill="#ead7b0"/>
    ${P(70, () => dot(22.5 + rnd() * 5, rnd() * 7, 0.45, 'fill="#8a6a3a" opacity=".5"')).join('')}
    <circle cx="36" cy="36" r="24.6" fill="none" stroke="rgba(90,60,20,.25)" stroke-width="1.1"/><circle cx="36" cy="36" r="21" fill="url(#${u}a)"/><circle cx="36" cy="36" r="18.2" fill="none" stroke="#f5deb3" stroke-width=".9" opacity=".7"/>`;
  },
  sports: (u, pal) => `<defs>${lin(u + 'p', ['#f8fafc', '#cbd5e1', '#e2e8f0'])}${lin(u + 'a', pal)}</defs><rect x="14" y="4" width="44" height="64" rx="6" fill="url(#${u}p)" stroke="#94a3b8" stroke-width="1"/>
    <rect x="17" y="7" width="38" height="11" rx="2" fill="#fff" stroke="#cbd5e1" stroke-width=".7"/><rect x="20" y="10" width="17" height="1.6" rx=".8" fill="#64748b"/><rect x="20" y="13.6" width="11" height="1.6" rx=".8" fill="#94a3b8"/><rect x="45" y="9" width="8" height="7" rx="1.2" fill="${pal[1]}"/>
    <rect x="19" y="22" width="34" height="43" rx="3" fill="url(#${u}a)"/><path d="M19 30L53 22V30L19 40Z" fill="#fff" opacity=".12"/>`,
  stickers: (u, pal) => `<defs>${lin(u + 'a', pal)}${lin(u + 'f', ['#ffffff', '#cbd5e1'])}</defs><path d="${sticker}" fill="#fff"/>
    <path d="M20 12.5H52Q59.5 12.5 59.5 20V44.5L44.5 59.5H20Q12.5 59.5 12.5 52V20Q12.5 12.5 20 12.5Z" fill="url(#${u}a)"/>
    <path d="M63 46L46 63Q47 52 49 49Q52 47 63 46Z" fill="url(#${u}f)" stroke="rgba(0,0,0,.12)" stroke-width=".6"/>`,
  watches: (u) => `<defs>${lin(u + 's', ['#f1f5f9', '#94a3b8', '#e2e8f0', '#64748b'])}</defs><rect x="61" y="31" width="6.5" height="10" rx="1.5" fill="url(#${u}s)"/>
    <circle cx="36" cy="36" r="27" fill="url(#${u}s)"/><circle cx="36" cy="36" r="21.5" fill="#16202e"/>
    ${P(12, (i) => { const big = i % 3 === 0; return spoke((i * Math.PI) / 6, big ? 16.5 : 18, 20.3, `stroke="#e2e8f0" stroke-width="${big ? 1.8 : 0.9}" stroke-linecap="round"`); }).join('')}`,
  art: (u, pal) => `<defs>${lin(u + 'g', ['#fbe39a', '#c8941f', '#f3cf6e', '#7a5a12'])}${lin(u + 'a', pal)}</defs>
    ${corners.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="4.5" fill="url(#${u}g)" stroke="#7a5a12" stroke-width=".6"/>`).join('')}
    <rect x="7" y="9" width="58" height="54" rx="3" fill="url(#${u}g)"/><rect x="11.5" y="13.5" width="49" height="45" rx="1.5" fill="none" stroke="rgba(80,50,0,.35)" stroke-width="1"/>
    <rect x="15" y="17" width="42" height="38" fill="url(#${u}a)"/><circle cx="47" cy="26" r="4" fill="#fde68a" opacity=".6"/>`,
  cameras: (u) => `<defs>${rad(u + 'g', ['#4c1d95', '#1e1b4b', '#020617'], 0.45, 0.4)}</defs><circle cx="36" cy="36" r="28" fill="#18181b"/>
    ${P(60, (i) => spoke((i * Math.PI) / 30, 25, 27.6, 'stroke="#3f3f46" stroke-width=".9"')).join('')}
    <circle cx="36" cy="36" r="22.5" fill="#27272a" stroke="#52525b" stroke-width="1"/><circle cx="36" cy="36" r="19" fill="url(#${u}g)"/>
    <path d="M24 26A15 15 0 0 1 36 21" fill="none" stroke="#c084fc" stroke-width="2" stroke-linecap="round" opacity=".7"/><path d="M48 46A15 15 0 0 1 40 50.5" fill="none" stroke="#4ade80" stroke-width="1.6" stroke-linecap="round" opacity=".5"/>`,
  memorabilia: (u, pal) => `<defs>${lin(u + 'a', pal)}<mask id="${u}m"><rect width="72" height="72" fill="#fff"/><circle cx="5" cy="36" r="5"/><circle cx="67" cy="36" r="5"/><circle cx="51" cy="15" r="3"/><circle cx="51" cy="57" r="3"/></mask></defs>
    <rect x="5" y="15" width="62" height="42" rx="5" fill="url(#${u}a)" mask="url(#${u}m)"/><line x1="51" y1="19" x2="51" y2="53" stroke="rgba(255,255,255,.6)" stroke-width="1.2" stroke-dasharray="2 2.6"/>
    <g fill="#fff" opacity=".65"><rect x="55" y="27" width="8" height="1.6" rx=".8"/><rect x="55" y="31" width="6" height="1.6" rx=".8"/><rect x="55" y="40" width="7" height="1.6" rx=".8"/></g>`,
  films: (u, pal) => `<defs>${lin(u + 's', ['#f1f5f9', '#94a3b8', '#cbd5e1', '#64748b'])}${lin(u + 'a', pal)}<mask id="${u}m"><rect width="72" height="72" fill="#fff"/>${P(6, (i) => dot(19.5, -Math.PI / 2 + (i * Math.PI) / 3, 4.6, 'fill="#000"')).join('')}</mask></defs>
    <circle cx="36" cy="36" r="28" fill="url(#${u}s)" mask="url(#${u}m)"/><circle cx="36" cy="36" r="25.5" fill="none" stroke="rgba(0,0,0,.18)" stroke-width="1"/><circle cx="36" cy="36" r="12.5" fill="url(#${u}a)"/>`,
};

/** Where the icon sits on a style whose middle is not free or not dark: offset, scale, colour. */
const ICON = {
  cars: { c: '#1e293b', s: 0.78 }, coins: { c: '#5b3a06' }, figures: { c: '#7c2d12', y: -5 }, music: { s: 0.8 }, films: { s: 0.62 },
  sports: { y: 7, s: 0.85 }, memorabilia: { x: -6 }, coasters: { s: 0.85 }, mtg: { s: 0.9 }, books: { x: 2 }, watches: { s: 0.85 },
  cameras: { s: 0.85 }, stamps: { y: -2, s: 0.85 }, postcards: { x: -4, s: 0.85 }, lego: { y: 1 },
};
const SCAN = 'M27 32V29.5A2.5 2.5 0 0 1 29.5 27H32M40 27H42.5A2.5 2.5 0 0 1 45 29.5V32M45 40V42.5A2.5 2.5 0 0 1 42.5 45H40M32 45H29.5A2.5 2.5 0 0 1 27 42.5V40M29 36H43';
const PLUS = 'M36 27V45M27 36H45';

/** The button style of a collection: built-in games by key, coins and stamps by kind, own collections by their preset. */
export function fabStyleOf(s) {
  if (BY_KEY[s?.key]) return BY_KEY[s.key];
  if (BY_KIND[s?.kind]) return BY_KIND[s.kind];
  return SIL[s?.preset] && s.preset !== 'default' ? s.preset : 'default';
}

/** The button's drawing with its icon ('scan' or 'add'), coloured by the collection's palette. */
export function fabSvg(s, action) {
  const style = fabStyleOf(s),
    pal = PALETTES[s?.palette]?.grad || VIOLET,
    ic = ICON[style] || {},
    k = ic.s || 1,
    hasTx = k !== 1 || !!ic.x || !!ic.y,
    tx = hasTx ? ` transform="translate(${36 + (ic.x || 0)},${36 + (ic.y || 0)}) scale(${k}) translate(-36,-36)"` : '',
    isAdd = action === 'add' || action === 'plus';
  return (
    `<svg class="fab-art" viewBox="0 0 72 72" width="72" height="72" aria-hidden="true" focusable="false">${ART[style]('fab-', pal)}` +
    `<g${tx} fill="none" stroke="${ic.c || '#fff'}" stroke-width="${num(2.4 / k)}" stroke-linecap="round" stroke-linejoin="round"><path d="${isAdd ? PLUS : SCAN}"/></g></svg>`
  );
}

const url = (svg) => "url('data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 72 72" width="72" height="72">${svg}</svg>`).replace(/'/g, '%27') + "')";
/**
 * CSS variables for the tab bar: the notch (the silhouette grown by a 6px gap) and the hairline
 * around it in light and dark mode (app.css .tabbar::before).
 */
export function fabVars(s) {
  const sil = SIL[fabStyleOf(s)];
  const ring = (c) => url(`<g fill="none" stroke="${c}" stroke-width="13.5" stroke-linejoin="round">${sil}</g>`);
  return (
    `--fab-notch:${url(`<g fill="#000" stroke="#000" stroke-width="12" stroke-linejoin="round">${sil}</g>`)};` +
    `--fab-rim-l:${ring('rgba(22,18,42,.12)')};--fab-rim-d:${ring('rgba(255,255,255,.12)')}`
  );
}

export const FAB_STYLES = Object.keys(SIL);
