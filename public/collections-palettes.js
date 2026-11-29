// Colour palettes of the collections (design/SBIRKY-VRSTVY.md §3). Pure data, no DOM: the
// switcher (collections.js) turns it into CSS custom properties and tests/collections.test.mjs
// checks the WCAG AA contrast of every palette in both themes.
//
// Each palette overrides the same small set of tokens from tokens.css. Pokémon has no entry: it
// keeps the Master Ball violet defined in tokens.css, byte for byte.
//   accent / accentStrong   icons, rings, active marks
//   accentText              text in the accent colour on --surface (≥ 4.5 : 1)
//   onAccent                text on a plain --accent fill (≥ 4.5 : 1)
//   soft                    tinted backgrounds
//   grad                    three stops of the primary fill; white text sits on it (≥ 3 : 1 per stop)
//   glow                    rgb triple of the shadows and focus ring
//   night                   two rgb glows of the dark hero backgrounds

export const SURFACE = { light: '#ffffff', dark: '#15121f' };

export const PALETTES = {
  emerald: {
    name: ['Smaragd', 'Emerald'],
    light: { accent: '#047857', accentStrong: '#065f46', accentText: '#047857', onAccent: '#ffffff', soft: '#e3f6ee' },
    dark: { accent: '#34d399', accentStrong: '#6ee7b7', accentText: '#6ee7b7', onAccent: '#04140e', soft: 'rgba(52, 211, 153, 0.16)' },
    grad: ['#047857', '#0f766e', '#0e7490'],
    glow: '4, 120, 87',
    night: ['6, 78, 59', '14, 116, 144'],
  },
  coral: {
    name: ['Korál', 'Coral'],
    light: { accent: '#c2410c', accentStrong: '#9a3412', accentText: '#c2410c', onAccent: '#ffffff', soft: '#fdeee6' },
    dark: { accent: '#fb923c', accentStrong: '#fdba74', accentText: '#fdba74', onAccent: '#1f0b02', soft: 'rgba(251, 146, 60, 0.16)' },
    grad: ['#c2410c', '#be3a34', '#be185d'],
    glow: '194, 65, 12',
    night: ['124, 45, 18', '131, 24, 67'],
  },
  steel: {
    name: ['Ocel', 'Steel'],
    light: { accent: '#475569', accentStrong: '#334155', accentText: '#475569', onAccent: '#ffffff', soft: '#eef1f5' },
    dark: { accent: '#94a3b8', accentStrong: '#cbd5e1', accentText: '#cbd5e1', onAccent: '#0b1220', soft: 'rgba(148, 163, 184, 0.16)' },
    grad: ['#334155', '#475569', '#52657e'],
    glow: '71, 85, 105',
    night: ['30, 41, 59', '51, 65, 85'],
  },
  indigo: {
    name: ['Indigo', 'Indigo'],
    light: { accent: '#4338ca', accentStrong: '#3730a3', accentText: '#4338ca', onAccent: '#ffffff', soft: '#ecebfd' },
    dark: { accent: '#818cf8', accentStrong: '#a5b4fc', accentText: '#a5b4fc', onAccent: '#0b0b24', soft: 'rgba(129, 140, 248, 0.16)' },
    grad: ['#3730a3', '#4338ca', '#4f46e5'],
    glow: '67, 56, 202',
    night: ['49, 46, 129', '67, 56, 202'],
  },
  ruby: {
    name: ['Rubín', 'Ruby'],
    light: { accent: '#be123c', accentStrong: '#9f1239', accentText: '#be123c', onAccent: '#ffffff', soft: '#fde8ed' },
    dark: { accent: '#fb7185', accentStrong: '#fda4af', accentText: '#fda4af', onAccent: '#2a050d', soft: 'rgba(251, 113, 133, 0.16)' },
    grad: ['#9f1239', '#be123c', '#c2185b'],
    glow: '190, 18, 60',
    night: ['136, 19, 55', '157, 23, 77'],
  },
  forest: {
    name: ['Les', 'Forest'],
    light: { accent: '#3f6212', accentStrong: '#365314', accentText: '#3f6212', onAccent: '#ffffff', soft: '#eef5e3' },
    dark: { accent: '#a3e635', accentStrong: '#bef264', accentText: '#bef264', onAccent: '#142004', soft: 'rgba(163, 230, 53, 0.14)' },
    grad: ['#365314', '#3f6212', '#15803d'],
    glow: '63, 98, 18',
    night: ['54, 83, 20', '20, 83, 45'],
  },
  sand: {
    name: ['Písek', 'Sand'],
    light: { accent: '#92400e', accentStrong: '#78350f', accentText: '#92400e', onAccent: '#ffffff', soft: '#fbf1e3' },
    dark: { accent: '#fbbf24', accentStrong: '#fcd34d', accentText: '#fcd34d', onAccent: '#241400', soft: 'rgba(251, 191, 36, 0.14)' },
    grad: ['#78350f', '#92400e', '#a16207'],
    glow: '146, 64, 14',
    night: ['120, 53, 15', '113, 63, 18'],
  },
  night: {
    name: ['Noc', 'Night'],
    light: { accent: '#1e40af', accentStrong: '#1e3a8a', accentText: '#1e40af', onAccent: '#ffffff', soft: '#e8eefb' },
    dark: { accent: '#60a5fa', accentStrong: '#93c5fd', accentText: '#93c5fd', onAccent: '#04112a', soft: 'rgba(96, 165, 250, 0.16)' },
    grad: ['#172554', '#1e3a8a', '#1d4ed8'],
    glow: '30, 64, 175',
    night: ['23, 37, 84', '30, 58, 138'],
  },
  // Coins: amber → copper for fills, dark bronze for text (yellow text on white fails AA).
  gold: {
    name: ['Zlato', 'Gold'],
    light: { accent: '#a16207', accentStrong: '#854d0e', accentText: '#854d0e', onAccent: '#ffffff', soft: '#fdf4dc' },
    dark: { accent: '#f59e0b', accentStrong: '#fbbf24', accentText: '#fcd34d', onAccent: '#1f1300', soft: 'rgba(245, 158, 11, 0.16)' },
    grad: ['#92400e', '#a3520f', '#9a3412'],
    glow: '161, 98, 7',
    night: ['120, 53, 15', '124, 45, 18'],
  },
  // Stamps: petrol → blue.
  post: {
    name: ['Pošta', 'Post'],
    light: { accent: '#0f766e', accentStrong: '#115e59', accentText: '#0f766e', onAccent: '#ffffff', soft: '#e2f4f2' },
    dark: { accent: '#2dd4bf', accentStrong: '#5eead4', accentText: '#5eead4', onAccent: '#032320', soft: 'rgba(45, 212, 191, 0.16)' },
    grad: ['#115e59', '#0f766e', '#1d4ed8'],
    glow: '15, 118, 110',
    night: ['19, 78, 74', '30, 64, 175'],
  },
};

/** The palettes a custom collection can pick (gold and post belong to coins and stamps). */
export const CUSTOM_PALETTES = ['emerald', 'coral', 'steel', 'indigo', 'ruby', 'forest', 'sand', 'night'];

function vars(p, theme) {
  const c = p[theme];
  const [a, b, d] = p.grad;
  return [
    ['--accent', c.accent],
    ['--accent-strong', c.accentStrong],
    ['--accent-soft', c.soft],
    ['--accent-text', c.accentText],
    ['--on-accent', c.onAccent],
    ['--grad', `linear-gradient(135deg, ${a} 0%, ${b} 48%, ${d} 100%)`],
    ['--grad-hover', `linear-gradient(135deg, ${a} 0%, ${a} 30%, ${b} 100%)`],
    ['--grad-a', a],
    ['--grad-b', b],
    ['--grad-c', d],
    ['--focus-ring', `0 0 0 3px rgba(${p.glow}, ${theme === 'dark' ? 0.5 : 0.38})`],
    ['--glow', `0 10px 26px -10px rgba(${p.glow}, 0.7)`],
    [
      '--night',
      `radial-gradient(120% 90% at 0% 0%, rgb(${p.night[0]}) 0%, transparent 55%), ` +
        `radial-gradient(90% 80% at 100% 100%, rgb(${p.night[1]}) 0%, transparent 60%), ` +
        `linear-gradient(160deg, #0f1117 0%, #141722 50%, #0d0f15 100%)`,
    ],
  ]
    .map(([k, v]) => `${k}: ${v};`)
    .join(' ');
}

/**
 * CSS for every palette. The selectors are one attribute more specific than the theme rules in
 * tokens.css, so a palette wins over the default violet in both themes, and the dark variant wins
 * over the light one exactly where tokens.css switches to dark.
 */
export function paletteCss() {
  return Object.entries(PALETTES)
    .map(([key, p]) => {
      const sel = `:root[data-palette='${key}']`;
      return (
        `${sel} { ${vars(p, 'light')} }\n` +
        `${sel}[data-theme='dark'] { ${vars(p, 'dark')} }\n` +
        `@media (prefers-color-scheme: dark) { ${sel}:not([data-theme='light']) { ${vars(p, 'dark')} } }`
      );
    })
    .join('\n');
}

/* ---------- WCAG contrast (used by the test) ---------- */
function channel(v) {
  v /= 255;
  return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
}
function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}
export function contrast(a, b) {
  const [x, y] = [luminance(a), luminance(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}
