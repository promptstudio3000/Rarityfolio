// The Rarityfolio mark: one generated sign whose shape and inside follow the collection.
//
//   vessel   the outer shape, by kind of collecting (circle, spark, arch, hexagon, wheel, coin…)
//   edge     the shared perforated edge: every vessel is "torn out" like a stamp
//   core     the small diamond in the middle, present in every layer
//   motif    the inner drawing taken from the collection's skin (collections-skins.js)
//   colour   the collection's palette, as a layered gradient (base, second hue, sheen, shade)
//
// Every vessel is a radius per angle (N samples), so any two morph by blending numbers.
// Abstract shapes only, never a game's logo or symbol. Proposal: design/ZNAK.md.

const N = 360;
const TAU = Math.PI * 2;
const START = -Math.PI / 2;

/* ---------------- Vessels as radius functions ---------------- */
const poly = (n, R, ph) => (t) => {
  const s = TAU / n;
  const u = ((((t - ph) % s) + s) % s) - s / 2;
  return (R * Math.cos(Math.PI / n)) / Math.cos(u);
};
const superellipse = (p, R) => (t) =>
  R / Math.pow(Math.pow(Math.abs(Math.cos(t)), p) + Math.pow(Math.abs(Math.sin(t)), p), 1 / p);
/** A star-shaped outline given as points, read back as a radius per angle. */
function fromPoints(pts) {
  const q = pts.map(([x, y]) => [Math.atan2(y, x), Math.hypot(x, y)]).sort((a, b) => a[0] - b[0]);
  q.unshift([q[q.length - 1][0] - TAU, q[q.length - 1][1]]);
  q.push([q[1][0] + TAU, q[1][1]]);
  return (t) => {
    t = Math.atan2(Math.sin(t), Math.cos(t));
    let lo = 0;
    let hi = q.length - 1;
    while (hi - lo > 1) {
      const m = (lo + hi) >> 1;
      if (q[m][0] <= t) lo = m;
      else hi = m;
    }
    const [a0, r0] = q[lo];
    const [a1, r1] = q[hi];
    return r0 + (r1 - r0) * ((t - a0) / (a1 - a0 || 1));
  };
}
/** A pointed arch (window, shield): Magic and other fantasy card games. */
function archPoints() {
  const p = [];
  const c = 37.5;
  const R = 97.5;
  const dy = 6;
  const seg = (n, f) => {
    for (let i = 0; i <= n; i++) p.push(f(i / n));
  };
  seg(80, (u) => [60, 80 * u + dy]);
  seg(80, (u) => [60 - 120 * u, 80 + dy]);
  seg(80, (u) => [-60, 80 - 80 * u + dy]);
  const a0 = Math.PI;
  const a1 = Math.atan2(-90, -c) + TAU;
  seg(120, (u) => [c + R * Math.cos(a0 + (a1 - a0) * u), R * Math.sin(a0 + (a1 - a0) * u) + dy]);
  const b0 = Math.atan2(-90, c);
  seg(120, (u) => [-c + R * Math.cos(b0 * (1 - u)), R * Math.sin(b0 * (1 - u)) + dy]);
  return p;
}
/** A ship's wheel: octagon with eight handles. */
function wheel() {
  const base = poly(8, 74, START + Math.PI / 8);
  const s = TAU / 8;
  return (t) => {
    const u = (((t - START) % s) + s) % s;
    const d = Math.min(u, s - u);
    return base(t) + 14 * Math.exp(-Math.pow(d / 0.07, 2));
  };
}
const circle = () => 80;
const coin = poly(12, 84, START);
const VESSEL = {
  circle,
  spark: superellipse(0.8, 96),
  arch: fromPoints(archPoints()),
  hexagon: poly(6, 88, START),
  wheel: wheel(),
  coin: (t) => (circle(t) + coin(t)) / 2,
  stamp: superellipse(9, 76),
  squircle: superellipse(4.6, 78),
};

/**
 * The shared edge: notches spaced evenly along the outline, like a stamp's perforation.
 * Small marks get fewer, larger notches so the edge still reads; tiny ones none.
 */
function perforate(r, count, depth) {
  if (!count) return r;
  const xy = [];
  for (let i = 0; i < N; i++) {
    const t = START + (TAU * i) / N;
    xy.push([r[i] * Math.cos(t), r[i] * Math.sin(t)]);
  }
  const at = [0];
  for (let i = 1; i <= N; i++) {
    const [x0, y0] = xy[i - 1];
    const [x1, y1] = xy[i % N];
    at.push(at[i - 1] + Math.hypot(x1 - x0, y1 - y0));
  }
  const step = at[N] / count;
  const out = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const d = Math.abs(((at[i] / step) % 1) - 0.5) * step;
    out[i] = r[i] - (d < depth ? Math.sqrt(depth * depth - d * d) : 0);
  }
  return out;
}

const cache = new Map();
/** Radii of a vessel with its edge for a level of detail (2 full, 1 simple, 0 tiny). */
export function radii(vessel, level) {
  const id = vessel + level;
  if (!cache.has(id)) {
    const f = VESSEL[vessel] || circle;
    const r = new Float64Array(N);
    for (let i = 0; i < N; i++) r[i] = f(START + (TAU * i) / N);
    cache.set(id, perforate(r, [0, 12, 24][level], [0, 7.5, 4.6][level]));
  }
  return cache.get(id);
}
export function outline(r, scale = 1) {
  let d = '';
  for (let i = 0; i < N; i++) {
    const t = START + (TAU * i) / N;
    d += (i ? 'L' : 'M') + (r[i] * scale * Math.cos(t)).toFixed(1) + ' ' + (r[i] * scale * Math.sin(t)).toFixed(1);
  }
  return d + 'Z';
}

/* ---------------- Colour ---------------- */
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const hex = (c) => '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
export const mix = (a, b, k) => hex(rgb(a).map((v, i) => v + (rgb(b)[i] - v) * k));

/** A palette's three stops opened up into a richer gradient: light edge, base, deep end, second hue. */
export function richGradient([a, b, c], second) {
  return {
    stops: [
      [0, mix(a, '#ffffff', 0.32)],
      [0.3, a],
      [0.64, b],
      [1, mix(c, '#000000', 0.3)],
    ],
    glow: second || mix(c, '#ffffff', 0.2),
  };
}

/* ---------------- Which mark a collection gets ---------------- */
const VIOLET = ['#7c3aed', '#6d28d9', '#4c1d95'];
const HOLO = {
  stops: [
    [0, '#c4b5fd'],
    [0.28, '#7c3aed'],
    [0.55, '#c026d3'],
    [0.8, '#db2777'],
    [1, '#0e7490'],
  ],
  glow: '#22d3ee',
  holo: true,
};

/**
 * The mark of a collection (collections.js space): vessel, motif, colours, seed.
 * `palettes` is PALETTES from collections-palettes.js.
 */
export function markSpec(s, palettes) {
  const pal = (s?.palette && palettes?.[s.palette]?.grad) || VIOLET;
  const by = {
    pokemon: { vessel: 'spark', motif: 'spark', grad: HOLO },
    mtg: { vessel: 'arch', motif: 'astrolabe', grad: richGradient(pal, '#fbbf24') },
    ygo: { vessel: 'hexagon', motif: 'duel', grad: richGradient(pal, '#22d3ee') },
    op: { vessel: 'wheel', motif: 'compass', grad: richGradient(pal, '#fbbf24') },
  }[s?.key];
  if (by) return { key: s.key, ...by };
  if (s?.kind === 'tcg') return { key: s.key, vessel: 'arch', motif: 'astrolabe', grad: richGradient(pal) };
  if (s?.kind === 'coins') return { key: s.key, vessel: 'coin', motif: 'guilloche', grad: richGradient(pal, '#fde68a') };
  if (s?.kind === 'stamps') return { key: s.key, vessel: 'stamp', motif: 'postmark', grad: richGradient(pal) };
  if (s?.kind === 'custom') return { key: s.key, vessel: 'squircle', motif: 'grid', grad: richGradient(pal), seed: String(s.id ?? s.key) };
  return { key: 'rarityfolio', vessel: 'circle', motif: 'ring', grad: richGradient(VIOLET, '#22d3ee') };
}
/** The app's own mark (sign-in, icon): the circle with the diamond. */
export const homeSpec = () => markSpec(null);

/* ---------------- Drawing ---------------- */
const W = '#fff';
const line = (o, w = 1.4) => 'fill="none" stroke="' + W + '" stroke-opacity="' + o + '" stroke-width="' + w + '"';
const diamond = (s = 1, x = 0, y = 0) =>
  '<g transform="translate(' + x + ' ' + y + ') scale(' + s + ')"><path d="M0 -15L11 0L-11 0Z" fill="' + W + '"/><path d="M-11 0L11 0L0 15Z" fill="' + W + '" fill-opacity=".7"/></g>';
const split = (s) =>
  '<g transform="scale(' + s + ')"><path d="M0 -16L11 -2.5L-11 -2.5Z" fill="' + W + '"/><path d="M-11 2.5L11 2.5L0 16Z" fill="' + W + '" fill-opacity=".7"/></g>';
const needle = (s) =>
  '<g transform="rotate(20) scale(' + s + ')"><path d="M0 -36L8 0L-8 0Z" fill="' + W + '"/><path d="M-8 0L8 0L0 36Z" fill="' + W + '" fill-opacity=".45"/></g>';
const sparkle = (x, y, s) =>
  '<path transform="translate(' + x.toFixed(1) + ' ' + y.toFixed(1) + ') scale(' + s + ')" d="M0 -6Q1 -1 6 0Q1 1 0 6Q-1 1 -6 0Q-1 -1 0 -6Z" fill="' + W + '"/>';

function hash(str) {
  let h = 2166136261;
  for (const c of str) h = Math.imul(h ^ c.codePointAt(0), 16777619);
  return h >>> 0;
}
/** Which of the eight cells around the centre glow, from the seed: stable per collection. */
export function cells(seed) {
  let s = (hash(seed) % 2147483646) + 1;
  const on = [];
  for (let i = 0; i < 8; i++) {
    s = (s * 16807) % 2147483647;
    on.push(s % 100 < 50);
  }
  if (on.filter(Boolean).length < 3) on[0] = on[4] = on[6] = true;
  return on;
}

function motif(spec, level, hasIcon) {
  const m = spec.motif;
  if (level < 2) {
    if (m === 'grid') return hasIcon ? '' : diamond(2);
    if (m === 'duel') return split(2);
    if (m === 'compass') return needle(1.15);
    if (m === 'spark') return diamond(1.8) + [45, 135, 225, 315].map((a) => sparkle(44 * Math.cos((a * Math.PI) / 180), 44 * Math.sin((a * Math.PI) / 180), 1.3)).join('');
    return diamond(m === 'astrolabe' ? 1.9 : 2.1, 0, m === 'astrolabe' ? 8 : 0);
  }
  const r = radii(spec.vessel, 0);
  switch (m) {
    case 'ring':
      return '<circle r="58" ' + line(0.32, 1.6) + '/>' + diamond(1.9);
    case 'spark':
      return (
        '<path d="' + outline(r, 0.68) + '" ' + line(0.35) + '/>' +
        [45, 135, 225, 315].map((a) => sparkle(40 * Math.cos((a * Math.PI) / 180), 40 * Math.sin((a * Math.PI) / 180), 1.2)).join('') +
        diamond(1.5)
      );
    case 'astrolabe':
      return (
        '<path d="' + outline(r, 0.8) + '" ' + line(0.42) + '/><path d="' + outline(r, 0.74) + '" ' + line(0.26, 1) + '/>' +
        '<circle cy="10" r="34" ' + line(0.55) + '/><ellipse cy="10" rx="40" ry="13" transform="rotate(-22 0 10)" ' + line(0.4, 1.1) + '/>' +
        '<circle cx="37" cy="-5" r="2.6" fill="' + W + '"/>' + diamond(1.3, 0, 10)
      );
    case 'duel':
      return '<path d="' + outline(r, 0.74) + '" ' + line(0.4) + '/><path d="' + outline(r, 0.58) + '" ' + line(0.22, 1) + '/>' + split(1.7);
    case 'compass': {
      let spokes = '';
      for (let i = 0; i < 8; i++) {
        const a = START + (i * TAU) / 8;
        spokes += '<line x1="' + (44 * Math.cos(a)).toFixed(1) + '" y1="' + (44 * Math.sin(a)).toFixed(1) + '" x2="' + (66 * Math.cos(a)).toFixed(1) + '" y2="' + (66 * Math.sin(a)).toFixed(1) + '" stroke="' + W + '" stroke-opacity=".5" stroke-width="2.2" stroke-linecap="round"/>';
      }
      return '<circle r="44" ' + line(0.5, 1.6) + '/>' + spokes + needle(1) + '<circle r="3" fill="' + W + '"/>';
    }
    case 'guilloche': {
      let g = '';
      for (let i = 0; i < 12; i++) g += '<ellipse rx="44" ry="15" transform="rotate(' + i * 15 + ')" ' + line(0.22, 0.9) + '/>';
      return '<circle r="64" ' + line(0.5, 1.6) + '/><circle r="59" ' + line(0.22, 1) + '/>' + g + '<circle r="21" fill="' + W + '" fill-opacity=".14"/>' + diamond(1.25);
    }
    case 'postmark':
      return (
        '<rect x="-52" y="-52" width="104" height="104" rx="4" ' + line(0.45) + '/>' +
        [0, 1, 2].map((i) => '<path d="M-4 ' + (-30 + i * 10) + 'q8 -6 16 0t16 0t16 0" ' + line(0.4) + '/>').join('') +
        diamond(1.3, -22, 18)
      );
    case 'grid': {
      const on = cells(spec.seed || spec.key || '');
      const pos = [[-30, -30], [0, -30], [30, -30], [30, 0], [30, 30], [0, 30], [-30, 30], [-30, 0]];
      // With the collection's own icon in the middle, its diamond takes the top right cell.
      return (
        pos.map(([x, y], i) => (hasIcon && i === 2 ? diamond(0.75, x, y) : '<circle cx="' + x + '" cy="' + y + '" r="' + (hasIcon ? 6 : 8) + '" fill="' + W + '" fill-opacity="' + (on[i] ? 0.92 : 0.2) + '"/>')).join('') +
        (hasIcon ? '' : diamond(1.05))
      );
    }
  }
  return diamond(1.9);
}

let uid = 0;
/** Level of detail for a size in CSS pixels. */
export const levelFor = (size) => (size >= 48 ? 2 : size >= 20 ? 1 : 0);

/**
 * The mark as an SVG string. `hasIcon`: a custom collection's own icon sits on top (spaceMark).
 * `standalone`: adds xmlns for a data: URL (favicon).
 */
export function markSvg(spec, size = 34, { hasIcon = false, standalone = false, label = '' } = {}) {
  const level = levelFor(size);
  const id = 'rfm' + uid++;
  const g = spec.grad;
  const stops = g.stops.map(([o, c]) => '<stop offset="' + o + '" stop-color="' + c + '"/>').join('');
  const holo = g.holo
    ? '<linearGradient id="' + id + 'h" x1="0" y1="1" x2="1" y2="0"><stop offset=".2" stop-color="#fff" stop-opacity="0"/><stop offset=".42" stop-color="#a5f3fc" stop-opacity=".45"/><stop offset=".5" stop-color="#fef08a" stop-opacity=".5"/><stop offset=".58" stop-color="#f9a8d4" stop-opacity=".45"/><stop offset=".8" stop-color="#fff" stop-opacity="0"/></linearGradient>'
    : '';
  const d = outline(radii(spec.vessel, level));
  return (
    '<svg ' + (standalone ? 'xmlns="http://www.w3.org/2000/svg" ' : '') + 'class="rf-mark-svg" viewBox="-100 -100 200 200" width="' + size + '" height="' + size + '"' +
    (label ? ' role="img" aria-label="' + label + '"' : ' aria-hidden="true"') + ' data-vessel="' + spec.vessel + '">' +
    '<defs><linearGradient id="' + id + 'a" x1="0" y1="0" x2="1" y2="1">' + stops + '</linearGradient>' +
    '<radialGradient id="' + id + 'b" cx=".86" cy=".14" r=".7"><stop offset="0" stop-color="' + g.glow + '" stop-opacity=".62"/><stop offset="1" stop-color="' + g.glow + '" stop-opacity="0"/></radialGradient>' +
    '<radialGradient id="' + id + 'c" cx=".26" cy=".2" r=".5"><stop offset="0" stop-color="#fff" stop-opacity=".34"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>' +
    '<radialGradient id="' + id + 'd" cx=".6" cy="1.05" r=".75"><stop offset="0" stop-color="#000" stop-opacity=".3"/><stop offset="1" stop-color="#000" stop-opacity="0"/></radialGradient>' +
    holo + '</defs>' +
    '<g class="rf-vessel">' +
    ['a', 'b', ...(g.holo ? ['h'] : []), 'c', 'd'].map((k) => '<path d="' + d + '" fill="url(#' + id + k + ')"/>').join('') +
    '</g>' +
    motif(spec, level, hasIcon) +
    '</svg>'
  );
}

/**
 * Pours the vessels of `root`'s marks from one shape into another (the switcher after a change of
 * collection). Skipped when the person asked for less motion.
 */
export function morph(svg, fromVessel, ms = 560) {
  const to = svg?.dataset.vessel;
  if (!to || !fromVessel || to === fromVessel) return;
  if (globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
  const size = svg.width?.baseVal?.value || 34;
  const level = levelFor(size);
  const a = radii(fromVessel, level);
  const b = radii(to, level);
  const paths = [...svg.querySelectorAll('.rf-vessel path')];
  const tmp = new Float64Array(N);
  const t0 = performance.now();
  const step = (now) => {
    const t = Math.min(1, (now - t0) / ms);
    const k = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    for (let i = 0; i < N; i++) tmp[i] = a[i] + (b[i] - a[i]) * k;
    const d = outline(tmp);
    for (const p of paths) p.setAttribute('d', d);
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
