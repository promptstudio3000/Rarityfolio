// Draws the background patterns of the collection skins (public/collections-skins.js) into
// public/assets/skins/. Abstract line art only: no game logos, symbols or card frames.
// Usage: node scripts/skin-patterns.mjs
import { writeFileSync } from 'node:fs';

const out = new URL('../public/assets/skins/', import.meta.url);
const svg = (view, body) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${view}">${body}</svg>\n`;
const ring = (cx, cy, R, a, n, off, steps = 360) => {
  let d = '';
  for (let i = 0; i < steps; i++) {
    const th = (i / steps) * Math.PI * 2;
    const r = R + a * Math.sin(n * th + off);
    d += (i ? 'L' : 'M') + (cx + r * Math.cos(th)).toFixed(1) + ' ' + (cy + r * Math.sin(th)).toFixed(1);
  }
  return `<path d="${d}Z"/>`;
};

// Coins: a guilloche rosette, the engraved wave rings of coins and banknotes.
const rosette = [[188, 6, 40], [162, 8, 32], [134, 7, 26], [106, 6, 20], [78, 5, 14]]
  .flatMap(([R, a, n]) => [ring(200, 200, R, a, n, 0), ring(200, 200, R, a, n, Math.PI)])
  .join('');
writeFileSync(new URL('mint.svg', out), svg('0 0 400 400', `<g fill="none" stroke="#fde68a" stroke-opacity=".26" stroke-width=".9">${rosette}</g>`));

// Card games with a fantasy feel: an astrolabe of thin circles, rays and an eight-point star.
const ticks = Array.from({ length: 72 }, (_, i) => {
  const th = (i / 72) * Math.PI * 2, r1 = 182, r2 = i % 6 ? 188 : 196;
  return `M${(200 + r1 * Math.cos(th)).toFixed(1)} ${(200 + r1 * Math.sin(th)).toFixed(1)}L${(200 + r2 * Math.cos(th)).toFixed(1)} ${(200 + r2 * Math.sin(th)).toFixed(1)}`;
}).join('');
writeFileSync(
  new URL('arcane.svg', out),
  svg(
    '0 0 400 400',
    '<g fill="none" stroke="#f6d9a0" stroke-opacity=".28" stroke-width="1">' +
      '<circle cx="200" cy="200" r="182"/><circle cx="200" cy="200" r="150" stroke-dasharray="1 7"/>' +
      '<circle cx="200" cy="200" r="118"/><circle cx="200" cy="200" r="64"/><circle cx="200" cy="200" r="20"/>' +
      `<path d="${ticks}"/>` +
      '<path d="M200 18v364M18 200h364M71 71l258 258M329 71 71 329" stroke-opacity=".16"/>' +
      '<path d="M200 82l22 96 96 22-96 22-22 96-22-96-96-22 96-22z"/>' +
      '<path d="M200 136l12 52 52 12-52 12-12 52-12-52-52-12 52-12z" transform="rotate(45 200 200)"/>' +
      '</g>',
  ),
);

// Duel card games: a hexagon grid (tiles seamlessly).
writeFileSync(
  new URL('duel.svg', out),
  svg('0 0 56 98', '<path d="M28 66 0 50V17L28 1l28 16v33zM28 98V66" fill="none" stroke="#c7d2fe" stroke-opacity=".16" stroke-width="1"/>'),
);

// Pokémon and other bright collections: scattered four-point sparkles (tiles seamlessly).
const sparkle = (x, y, s, o) =>
  `<path d="M${x} ${y - s}C${x + s * 0.16} ${y - s * 0.16} ${x + s * 0.16} ${y - s * 0.16} ${x + s} ${y}C${x + s * 0.16} ${y + s * 0.16} ${x + s * 0.16} ${y + s * 0.16} ${x} ${y + s}C${x - s * 0.16} ${y + s * 0.16} ${x - s * 0.16} ${y + s * 0.16} ${x - s} ${y}C${x - s * 0.16} ${y - s * 0.16} ${x - s * 0.16} ${y - s * 0.16} ${x} ${y - s}Z" fill-opacity="${o}"/>`;
writeFileSync(
  new URL('spark.svg', out),
  svg(
    '0 0 240 240',
    '<g fill="#fff">' +
      [[30, 40, 9, 0.28], [150, 22, 5, 0.22], [206, 96, 11, 0.24], [92, 120, 4, 0.3], [40, 190, 6, 0.2], [170, 186, 8, 0.26], [118, 62, 3, 0.3], [224, 222, 4, 0.2]]
        .map((s) => sparkle(...s))
        .join('') +
      '</g>',
  ),
);

// Stamps: wavy cancellation lines next to a round postmark.
const waves = Array.from({ length: 6 }, (_, i) => {
  const y = 150 + i * 20;
  return `M150 ${y}` + Array.from({ length: 8 }, (_, k) => `q12 -9 24 0t24 0`).join('');
}).join('');
writeFileSync(
  new URL('post.svg', out),
  svg(
    '0 0 600 400',
    '<g fill="none" stroke="#ccfbf1" stroke-opacity=".24" stroke-width="2">' +
      '<circle cx="120" cy="200" r="84"/><circle cx="120" cy="200" r="62" stroke-dasharray="3 5"/>' +
      `<path d="${waves}"/></g>`,
  ),
);
console.log('written', out.pathname);
