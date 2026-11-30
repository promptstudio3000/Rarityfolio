// Time-series chart (line + area) drawn as SVG at the container's real width.
// Views emit chartBlock(); app.js calls mountCharts() after rendering and on resize.
import { e, t, state, money, icon } from './ui.js';

// Short label and its spoken name; built on render so they follow the language.
const RANGES = () => [
  [30, t('1M', '1M'), t('1 měsíc', '1 month')],
  [90, t('3M', '3M'), t('3 měsíce', '3 months')],
  [365, t('1R', '1Y'), t('1 rok', '1 year')],
  [0, t('Vše', 'All'), t('Celé období', 'All time')],
];
const fmtDay = (day, opts) =>
  new Intl.DateTimeFormat(state.lang, { timeZone: 'UTC', ...opts }).format(new Date(day + 'T12:00:00Z'));
const compact = (v, currency) =>
  new Intl.NumberFormat(state.lang, { style: 'currency', currency, notation: 'compact', maximumFractionDigits: 1 }).format(v);

/**
 * spec: { id, currency, series: [{ key, label, cls, points: [[day, value]] }], marker?: { day, label }, range?: days }
 */
export function chartBlock(spec) {
  const range = spec.range ?? 0;
  return (
    '<div class="chart-block" data-chart="' +
    e(JSON.stringify(spec)) +
    '"><div class="chart-top">' +
    (spec.series.length > 1
      ? '<div class="chart-legend">' +
        spec.series.map((s) => '<span><i class="' + s.cls + '"></i>' + e(s.label) + '</span>').join('') +
        '</div>'
      : '<span></span>') +
    '<div class="segmented chart-range" role="group" aria-label="' +
    t('Období', 'Range') +
    '">' +
    RANGES().map(
      ([days, text, spoken]) =>
        '<button type="button" data-action="chart-range" data-range="' +
        days +
        '" class="' +
        (days === range ? 'is-active' : '') +
        '" aria-pressed="' +
        (days === range) +
        '" aria-label="' +
        e(spoken) +
        '">' +
        e(text) +
        '</button>',
    ).join('') +
    '</div></div><div class="chart" role="img" aria-label="' +
    e(spec.label || '') +
    '"></div><div class="chart-tip" hidden></div></div>'
  );
}

function visible(spec) {
  const range = spec.range ?? 0;
  const all = spec.series.flatMap((s) => s.points.map((p) => p[0]));
  if (!all.length) return spec.series;
  const lastDay = all.sort().at(-1);
  const from = range ? new Date(Date.parse(lastDay + 'T00:00:00Z') - range * 86400000).toISOString().slice(0, 10) : '';
  return spec.series.map((s) => ({ ...s, points: s.points.filter((p) => p[0] >= from) }));
}

function draw(block) {
  const spec = JSON.parse(block.dataset.chart);
  const host = block.querySelector('.chart');
  const series = visible(spec).filter((s) => s.points.length);
  const W = Math.max(260, Math.round(host.clientWidth || 600)),
    H = W < 480 ? 190 : 240;
  const pad = { l: 8, r: 8, t: 12, b: 26 };
  const points = series.flatMap((s) => s.points);
  if (points.length < 2) {
    host.innerHTML =
      '<div class="chart-empty">' +
      icon('clock', 22) +
      '<span>' +
      (points.length
        ? t('Zatím máme cenu jen z jednoho dne. Graf se bude každý den doplňovat.', 'Only one day of prices so far. The chart fills in day by day.')
        : t('Pro tento výběr zatím nejsou historické ceny.', 'No price history for this selection yet.')) +
      '</span></div>';
    block._geo = null;
    return;
  }
  const times = points.map((p) => Date.parse(p[0] + 'T00:00:00Z'));
  let x0 = Math.min(...times),
    x1 = Math.max(...times);
  if (x0 === x1) x1 = x0 + 86400000;
  const values = points.map((p) => p[1]);
  let y0 = Math.min(...values),
    y1 = Math.max(...values);
  const span = y1 - y0 || Math.max(1, y1 * 0.1);
  y0 = Math.max(0, y0 - span * 0.12);
  y1 = y1 + span * 0.12;
  const X = (day) => pad.l + ((Date.parse(day + 'T00:00:00Z') - x0) / (x1 - x0)) * (W - pad.l - pad.r);
  const Y = (v) => pad.t + (1 - (v - y0) / (y1 - y0)) * (H - pad.t - pad.b);
  const ticks = [0.25, 0.5, 0.75].map((f) => y0 + (y1 - y0) * (1 - f));
  const xTicks = W < 480 ? 3 : 5;
  const xs = Array.from({ length: xTicks }, (_, i) => x0 + ((x1 - x0) * i) / (xTicks - 1));
  const long = x1 - x0 > 200 * 86400000;
  let svg =
    '<svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '" aria-hidden="true"><defs><linearGradient id="area-' + spec.id + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="chart-area-top"/><stop offset="1" class="chart-area-bottom"/></linearGradient></defs>';
  for (const v of ticks)
    svg +=
      '<line class="chart-grid" x1="' + pad.l + '" x2="' + (W - pad.r) + '" y1="' + Y(v).toFixed(1) + '" y2="' + Y(v).toFixed(1) + '"/>' +
      '<text class="chart-label" x="' + (pad.l + 2) + '" y="' + (Y(v) - 5).toFixed(1) + '">' + e(compact(v, spec.currency)) + '</text>';
  let lastLabel = '';
  xs.forEach((time, i) => {
    const anchor = i === 0 ? 'start' : i === xs.length - 1 ? 'end' : 'middle';
    const text = fmtDay(new Date(time).toISOString().slice(0, 10), long ? { month: 'short', year: '2-digit' } : { day: 'numeric', month: 'short' });
    if (text === lastLabel) return;
    lastLabel = text;
    svg +=
      '<text class="chart-label" text-anchor="' + anchor + '" x="' + (pad.l + ((time - x0) / (x1 - x0)) * (W - pad.l - pad.r)).toFixed(1) + '" y="' + (H - 7) + '">' +
      e(text) +
      '</text>';
  });
  if (spec.marker && spec.marker.day >= new Date(x0).toISOString().slice(0, 10) && spec.marker.day <= new Date(x1).toISOString().slice(0, 10)) {
    const mx = X(spec.marker.day).toFixed(1);
    svg +=
      '<line class="chart-marker" x1="' + mx + '" x2="' + mx + '" y1="' + pad.t + '" y2="' + (H - pad.b) + '"/>' +
      '<text class="chart-label chart-marker-label" text-anchor="' + (X(spec.marker.day) > W * 0.7 ? 'end' : 'start') + '" x="' + (Number(mx) + (X(spec.marker.day) > W * 0.7 ? -6 : 6)) + '" y="' + (pad.t + 10) + '">' + e(spec.marker.label) + '</text>';
  }
  series.forEach((s, i) => {
    const d = s.points.map((p, j) => (j ? 'L' : 'M') + X(p[0]).toFixed(1) + ' ' + Y(p[1]).toFixed(1)).join(' ');
    if (i === 0 && s.points.length > 1)
      svg += '<path fill="url(#area-' + spec.id + ')" d="' + d + ' L' + X(s.points.at(-1)[0]).toFixed(1) + ' ' + (H - pad.b) + ' L' + X(s.points[0][0]).toFixed(1) + ' ' + (H - pad.b) + ' Z"/>';
    svg += '<path class="chart-line ' + s.cls + '" d="' + d + '"/>';
    if (s.points.length === 1)
      svg += '<circle class="chart-dot ' + s.cls + '" r="4" cx="' + X(s.points[0][0]).toFixed(1) + '" cy="' + Y(s.points[0][1]).toFixed(1) + '"/>';
  });
  svg += '<g class="chart-cross" hidden><line class="chart-crossline" y1="' + pad.t + '" y2="' + (H - pad.b) + '"/>' + series.map((s) => '<circle class="chart-dot ' + s.cls + '" r="4.5"/>').join('') + '</g></svg>';
  host.innerHTML = svg;
  block._geo = { series, X, Y, W, x0, x1, pad };
}

function nearest(points, day) {
  let best = null;
  for (const p of points) if (p[0] <= day) best = p;
  return best || points[0];
}
function hover(block, clientX) {
  const geo = block._geo;
  if (!geo) return;
  const svg = block.querySelector('svg'),
    rect = svg.getBoundingClientRect();
  const x = Math.min(Math.max(clientX - rect.left, geo.pad.l), geo.W - geo.pad.r);
  const time = geo.x0 + ((x - geo.pad.l) / (geo.W - geo.pad.l - geo.pad.r)) * (geo.x1 - geo.x0);
  const all = [...new Set(geo.series.flatMap((s) => s.points.map((p) => p[0])))].sort();
  const target = new Date(time).toISOString().slice(0, 10);
  const day = all.reduce((a, b) => (Math.abs(Date.parse(b) - Date.parse(target)) < Math.abs(Date.parse(a) - Date.parse(target)) ? b : a));
  const cross = svg.querySelector('.chart-cross');
  cross.hidden = false;
  const cx = geo.X(day);
  cross.querySelector('line').setAttribute('x1', cx);
  cross.querySelector('line').setAttribute('x2', cx);
  const spec = JSON.parse(block.dataset.chart);
  const rows = geo.series.map((s, i) => {
    const p = nearest(s.points, day);
    const dot = cross.querySelectorAll('circle')[i];
    const shown = p && p[0] <= day;
    dot.style.display = shown ? '' : 'none';
    if (shown) {
      dot.setAttribute('cx', geo.X(p[0]));
      dot.setAttribute('cy', geo.Y(p[1]));
    }
    return shown ? '<span><i class="' + s.cls + '"></i>' + e(s.label) + '<b>' + e(money(p[1], spec.currency)) + '</b></span>' : '';
  });
  const tip = block.querySelector('.chart-tip');
  tip.innerHTML = '<small>' + e(fmtDay(day, { day: 'numeric', month: 'long', year: 'numeric' })) + '</small>' + rows.join('');
  tip.hidden = false;
  const left = cx / geo.W;
  tip.style.left = Math.min(Math.max(cx, 80), geo.W - 80) + 'px';
  tip.dataset.side = left > 0.5 ? 'left' : 'right';
}

export function mountCharts(root = document) {
  for (const block of root.querySelectorAll('.chart-block')) {
    draw(block);
    if (block._bound) continue;
    block._bound = true;
    const svgHost = block.querySelector('.chart');
    svgHost.addEventListener('pointermove', (ev) => hover(block, ev.clientX));
    svgHost.addEventListener('pointerdown', (ev) => hover(block, ev.clientX));
    svgHost.addEventListener('pointerleave', () => {
      block.querySelector('.chart-tip').hidden = true;
      const cross = block.querySelector('.chart-cross');
      if (cross) cross.hidden = true;
    });
  }
}
export function setRange(btn) {
  const block = btn.closest('.chart-block');
  const spec = JSON.parse(block.dataset.chart);
  spec.range = Number(btn.dataset.range);
  block.dataset.chart = JSON.stringify(spec);
  for (const b of block.querySelectorAll('[data-action=chart-range]')) {
    const on = b === btn;
    b.classList.toggle('is-active', on);
    b.setAttribute('aria-pressed', String(on));
  }
  block.querySelector('.chart-tip').hidden = true;
  draw(block);
}
export function updateChart(block, patch) {
  block.dataset.chart = JSON.stringify({ ...JSON.parse(block.dataset.chart), ...patch });
  block.querySelector('.chart-tip').hidden = true;
  draw(block);
}
let resizeTimer = 0;
addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    for (const block of document.querySelectorAll('.chart-block')) draw(block);
  }, 150);
});
