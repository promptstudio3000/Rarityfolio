// AI grading · the centering overlay on the result of the grading wizard. Like the transparent
// centering tools collectors lay over a card: the straightened photo with the card cut (white)
// and the printed frame (pink), and under it the four borders magnified, each with its width in
// mm and the bands where the frame may lie for a PSA 10 (green) and a PSA 9 (amber) — a few
// tenths of a millimetre, too thin to see over the whole card. The splits and the best grade the
// centering allows sit under the borders.
// "Upravit hrany" lets the user drag the lines on the card (with a loupe) or, more precisely, in
// the magnified borders, or nudge one by 0.05 mm; "Hotovo" saves, and the score follows.
import { state, t, e, icon } from './ui.js';
import { measureLines, splitText, allGrades, STANDARDS } from './v2-grade-standards.js';
import { loadPreview } from './v2-grade-centering.js';

const EDGES = ['left', 'right', 'top', 'bottom'];
const VERTICAL = new Set(['left', 'right']);
const NUDGE = 0.05; // mm
const mmText = (v) => (v == null || !Number.isFinite(v) ? '—' : v.toFixed(2).replace('.', state.lang === 'en' ? '.' : ',') + ' mm');
const edgeName = (k) => ({ left: t('levá', 'left'), right: t('pravá', 'right'), top: t('horní', 'top'), bottom: t('dolní', 'bottom') })[k];
const at = (l, v) => l.a + l.b * v;
const psaRows = () => STANDARDS.companies.find((c) => c.id === 'psa').rows;
/** Front / back limit (bigger share in %) of a PSA grade. */
const limit = (grade, side) => psaRows().find((r) => r.grade === grade)?.[side];

// A magnified border: 8.4 mm across the edge (2.4 mm outside the cut), 4.5 mm along it, at its middle.
const TILE = { w: 280, h: 180, out: 2.4, across: 8.4, along: 4.5 };
const tileScale = () => TILE.w / TILE.across; // tile px per mm
/** Position (mm) of a line at the middle of its edge. */
const mid = (sd, edge, l) => (VERTICAL.has(edge) ? at(l, sd.size.h / 2) : at(l, sd.size.w / 2));
/** Distance (mm) of a point inward from the tile's anchor (the cut when the overlay opened). */
const inward = (edge, anchor, pos) => (edge === 'left' || edge === 'top' ? pos - anchor : anchor - pos);

const sideOf = (S) => S.ov?.side && S.sides[S.ov.side]?.lines ? S.ov.side : S.sides.front?.lines ? 'front' : 'back';

/** The overlay block (side switch, card with lines and bands, readout, tools). */
export function overlayHtml(S) {
  const side = sideOf(S);
  const sd = S.sides[side];
  if (!sd?.lines) return '';
  // Edit mode is enabled by default so users can fine-tune edges immediately without extra clicks.
  S.ov ||= { side, edit: true, sel: 'inner.left', auto: {} };
  S.ov.side = side;
  S.ov.edit = true;
  S.ov.auto ||= {};
  S.ov.auto[side] ||= JSON.parse(JSON.stringify(sd.lines));
  const both = ['front', 'back'].filter((s) => S.sides[s]?.lines);
  const edit = S.ov.edit;
  return (
    '<div class="ov' +
    (edit ? ' is-edit' : '') +
    '" data-ov>' +
    '<div class="ov-head"><h3>' +
    e(t('Centrování na kartě', 'Centering on the card')) +
    '</h3>' +
    (both.length > 1
      ? '<span class="ov-sides">' +
        both.map((s) => '<button type="button" data-ov-act="side" data-side="' + s + '" class="' + (s === side ? 'is-on' : '') + '">' + e(s === 'front' ? t('Přední strana', 'Front') : t('Zadní strana', 'Back')) + '</button>').join('') +
        '</span>'
      : '') +
    '</div><div class="ov-stage" data-ov-stage style="aspect-ratio:' +
    sd.size.w +
    ' / ' +
    sd.size.h +
    '">' +
    (sd.canvas ? '<canvas data-ov-img></canvas>' : sd.preview ? '<img alt="" src="' + e(sd.preview) + '">' : '') +
    '<svg viewBox="0 0 ' +
    sd.size.w +
    ' ' +
    sd.size.h +
    '" preserveAspectRatio="none" data-ov-svg>' +
    svgInner(S, side) +
    '</svg><canvas class="ov-loupe" width="132" height="132" hidden data-ov-loupe></canvas></div>' +
    '<div class="ov-zoom">' +
    EDGES.map((edge) => '<figure class="ov-tile" data-ov-tile="' + edge + '"><canvas width="' + TILE.w + '" height="' + TILE.h + '"></canvas><figcaption data-ov-cap="' + edge + '"></figcaption></figure>').join('') +
    '</div>' +
    '<div data-ov-read>' +
    readoutHtml(S, side) +
    '</div>' +
    toolsHtml(S) +
    '</div>'
  );
}

/** Lines, the PSA 10 / 9 bands, the border widths and the handles (edit mode). */
function svgInner(S, side) {
  const sd = S.sides[side];
  const { lines, size } = sd;
  const o = lines.outer,
    i = lines.inner;
  const W = size.w,
    H = size.h;
  const out = [];
  const seg = (l, edge, kind) => {
    const vertical = VERTICAL.has(edge);
    const [x1, y1, x2, y2] = vertical ? [at(l, 0), 0, at(l, H), H] : [0, at(l, 0), W, at(l, W)];
    const key = kind + '.' + edge;
    const sel = S.ov?.sel === key ? ' is-sel' : '';
    const frac = kind === 'outer' ? 0.3 : 0.7;
    const hx = vertical ? at(l, H * frac) : W * frac;
    const hy = vertical ? H * frac : at(l, W * frac);
    // Big fixed-shape pill grab tab (easy to catch with a thumb) + generous invisible hit target.
    const pw = vertical ? 3.8 : 8.4;
    const ph = vertical ? 8.4 : 3.8;
    const grip = vertical
      ? '<line class="ov-grip" x1="' + (hx - 0.55) + '" y1="' + (hy - 2.1) + '" x2="' + (hx - 0.55) + '" y2="' + (hy + 2.1) + '"/>' +
        '<line class="ov-grip" x1="' + (hx + 0.55) + '" y1="' + (hy - 2.1) + '" x2="' + (hx + 0.55) + '" y2="' + (hy + 2.1) + '"/>'
      : '<line class="ov-grip" x1="' + (hx - 2.1) + '" y1="' + (hy - 0.55) + '" x2="' + (hx + 2.1) + '" y2="' + (hy - 0.55) + '"/>' +
        '<line class="ov-grip" x1="' + (hx - 2.1) + '" y1="' + (hy + 0.55) + '" x2="' + (hx + 2.1) + '" y2="' + (hy + 0.55) + '"/>';
    return (
      '<line class="ov-line is-' + kind + sel + '" x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + y2 + '"/>' +
      (S.ov?.edit
        ? '<line class="ov-hit" data-ov-line="' + key + '" x1="' + x1 + '" y1="' + y1 + '" x2="' + x2 + '" y2="' + y2 + '"/>' +
          '<g class="ov-pill-wrap" data-ov-line="' + key + '">' +
          '<circle class="ov-pill-hit" cx="' + hx + '" cy="' + hy + '" r="5.6"/>' +
          '<rect class="ov-handle is-' + kind + sel + '" x="' + (hx - pw / 2) + '" y="' + (hy - ph / 2) + '" width="' + pw + '" height="' + ph + '" rx="1.9"/>' +
          grip +
          '</g>'
        : '')
    );
  };
  for (const edge of EDGES) out.push(seg(o[edge], edge, 'outer'), seg(i[edge], edge, 'inner'));
  return out.join('');
}

function readoutHtml(S, side) {
  const sd = S.sides[side];
  const m = measureLines(sd.lines, sd.at);
  const shares = (x) => (x?.lines ? (({ lr, tb, err }) => ({ lr, tb, err }))(measureLines(x.lines, x.at)) : null);
  const g = allGrades(shares(S.sides.front), shares(S.sides.back));
  const psa = g.companies.find((c) => c.company === 'psa');
  const tone = (share) => (share <= limit(10, side) ? 'is-10' : share <= limit(9, side) ? 'is-9' : 'is-low');
  return (
    '<div class="ov-read"><span class="ov-split ' +
    tone(m.lr) +
    '"><small>' +
    e(t('Vlevo / vpravo', 'Left / right')) +
    '</small><b>' +
    e(splitText(m.left, m.right)) +
    '</b></span><span class="ov-split ' +
    tone(m.tb) +
    '"><small>' +
    e(t('Nahoře / dole', 'Top / bottom')) +
    '</small><b>' +
    e(splitText(m.top, m.bottom)) +
    '</b></span><span class="ov-grade"><small>' +
    e(t('Centrování dovolí', 'Centering allows')) +
    '</small><b>PSA ' +
    e(psa?.grade != null ? String(psa.grade) : psa?.label || '—') +
    '</b></span></div><p class="ov-legend"><i class="is-10"></i>' +
    e(t('pásmo pro PSA 10', 'PSA 10 zone')) +
    ' (' +
    limit(10, side) +
    '/' +
    (100 - limit(10, side)) +
    ')<i class="is-9"></i>' +
    e(t('pro PSA 9', 'PSA 9')) +
    ' (' +
    limit(9, side) +
    '/' +
    (100 - limit(9, side)) +
    ')' +
    (sd.manual ? ' · ' + e(t('hrany upravené ručně', 'edges adjusted by hand')) : '') +
    '</p>'
  );
}

function toolsHtml(S) {
  if (!S.ov.edit)
    return (
      '<div class="ov-tools"><button type="button" class="btn btn-glass btn-sm" data-ov-act="edit">' +
      icon('edit', 16) +
      '<span>' +
      e(t('Upravit hrany', 'Adjust the edges')) +
      '</span></button></div>'
    );
  const sel = S.ov.sel || 'inner.left';
  if (!S.ov.sel) S.ov.sel = sel;
  const [kind, edge] = sel.split('.');
  const edgeShort = { left: t('Levá', 'Left'), right: t('Pravá', 'Right'), top: t('Horní', 'Top'), bottom: t('Dolní', 'Bottom') };
  const dirPrev = VERTICAL.has(edge) ? 'left' : 'up';
  const dirNext = VERTICAL.has(edge) ? 'right' : 'down';
  return (
    '<p class="ov-hint">' +
    e(
      t(
        'Táhni za pevné táhlo na hraně, posouvej prstem zvětšený výřez, nebo vyber hranu níže. Stránkou posouvej uprostřed karty.',
        'Drag a pill handle, slide a zoomed border tile, or pick an edge below. Scroll normally from the middle of the card.',
      ),
    ) +
    '</p><div class="ov-picker"><div class="ov-pick-row">' +
    '<button type="button" class="ov-pick' +
    (kind === 'outer' ? ' is-on' : '') +
    '" data-ov-act="pick-kind" data-kind="outer">' +
    e(t('Řez (bílá)', 'Cut (white)')) +
    '</button><button type="button" class="ov-pick' +
    (kind === 'inner' ? ' is-on' : '') +
    '" data-ov-act="pick-kind" data-kind="inner">' +
    e(t('Rámeček (růžová)', 'Frame (pink)')) +
    '</button></div><div class="ov-pick-row">' +
    EDGES.map(
      (ed) =>
        '<button type="button" class="ov-pick' +
        (edge === ed ? ' is-on' : '') +
        '" data-ov-act="pick-edge" data-edge="' +
        ed +
        '">' +
        e(edgeShort[ed]) +
        '</button>',
    ).join('') +
    '</div></div><div class="ov-tools">' +
    '<button type="button" class="btn btn-glass btn-sm ov-step" data-ov-act="nudge" data-step="-5" aria-label="' +
    e(t('Posunout o 0,25 mm', 'Move by 0.25 mm')) +
    '">−0,25</button>' +
    '<button type="button" class="icon-btn ov-nudge" data-ov-act="nudge" data-step="-1" aria-label="' +
    e(t('Posunout o 0,05 mm', 'Move by 0.05 mm')) +
    '">' +
    icon(dirPrev, 18) +
    '</button><button type="button" class="icon-btn ov-nudge" data-ov-act="nudge" data-step="1" aria-label="' +
    e(t('Posunout o 0,05 mm', 'Move by 0.05 mm')) +
    '">' +
    icon(dirNext, 18) +
    '</button>' +
    '<button type="button" class="btn btn-glass btn-sm ov-step" data-ov-act="nudge" data-step="5" aria-label="' +
    e(t('Posunout o 0,25 mm', 'Move by 0.25 mm')) +
    '">+0,25</button>' +
    '<button type="button" class="btn btn-ghost btn-sm" data-ov-act="reset">' +
    icon('refresh', 14) +
    '<span>' +
    e(t('Reset', 'Reset')) +
    '</span></button></div>'
  );
}

/** Draws the straightened photo into the overlay (after the block was painted). */
export async function drawOverlay(root, S) {
  const side = sideOf(S);
  const sd = S.sides[side];
  if (!sd?.lines) return;
  // The magnified borders need pixels: a saved report brings only its preview.
  if (!sd.canvas && sd.preview && sd.size) await loadPreview(sd).catch(() => {});
  const cv = root.querySelector('canvas[data-ov-img]');
  if (cv && sd.canvas) {
    const k = Math.min(1, 1400 / sd.canvas.height);
    cv.width = Math.round(sd.canvas.width * k);
    cv.height = Math.round(sd.canvas.height * k);
    cv.getContext('2d').drawImage(sd.canvas, 0, 0, cv.width, cv.height);
  }
  drawTiles(root, S);
}
/** The four magnified borders with the cut, the frame, the PSA 10 / 9 bands and the width. */
function drawTiles(root, S) {
  const side = sideOf(S);
  const sd = S.sides[side];
  if (!sd?.canvas) return;
  const m = measureLines(sd.lines, sd.at);
  const o = sd.lines.outer,
    i = sd.lines.inner;
  S.ov.anchor ||= {};
  const anchors = (S.ov.anchor[side] ||= Object.fromEntries(EDGES.map((edge) => [edge, mid(sd, edge, o[edge])])));
  const ppm = sd.canvas.height / sd.size.h;
  const k = tileScale();
  const width = { left: m.left, right: m.right, top: m.top, bottom: m.bottom };
  for (const edge of EDGES) {
    const cv = root.querySelector('[data-ov-tile="' + edge + '"] canvas');
    if (!cv) continue;
    const ctx = cv.getContext('2d');
    const vertical = VERTICAL.has(edge);
    const anchor = anchors[edge];
    // Tile → photo: u (mm, inward from the anchor) runs left to right, v along the edge downwards.
    const dirU = edge === 'left' ? [1, 0] : edge === 'right' ? [-1, 0] : edge === 'top' ? [0, 1] : [0, -1];
    const dirV = vertical ? [0, 1] : [1, 0];
    const midAlong = (vertical ? sd.size.h : sd.size.w) / 2;
    const origin = vertical ? [anchor, midAlong] : [midAlong, anchor]; // mm, u = 0, v = 0
    // Pixel of the tile (x, y) = origin + dirU·(x/k − out) + dirV·(y/k − along/2), in photo px.
    const s = ppm / k;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#05030b';
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.save();
    const ox = (origin[0] - dirU[0] * TILE.out - (dirV[0] * TILE.along) / 2) * ppm,
      oy = (origin[1] - dirU[1] * TILE.out - (dirV[1] * TILE.along) / 2) * ppm;
    // photo = M·tile + O with M = [[dirU.x·s, dirV.x·s], [dirU.y·s, dirV.y·s]]; tile = M⁻¹·(photo − O).
    const M = [dirU[0] * s, dirV[0] * s, dirU[1] * s, dirV[1] * s];
    const mdet = M[0] * M[3] - M[1] * M[2];
    const inv = [M[3] / mdet, -M[1] / mdet, -M[2] / mdet, M[0] / mdet];
    ctx.setTransform(inv[0], inv[2], inv[1], inv[3], -(inv[0] * ox + inv[1] * oy), -(inv[2] * ox + inv[3] * oy));
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(sd.canvas, 0, 0);
    ctx.restore();
    const x = (u) => (u + TILE.out) * k;
    const cut = inward(edge, anchor, mid(sd, edge, o[edge]));
    const frame = inward(edge, anchor, mid(sd, edge, i[edge]));
    // The bands use the widths at the middle of both edges, where the tile looks.
    const other = { left: 'right', right: 'left', top: 'bottom', bottom: 'top' }[edge];
    const at2 = (ed) => inward(ed, anchors[ed], mid(sd, ed, i[ed])) - inward(ed, anchors[ed], mid(sd, ed, o[ed]));
    const here = at2(edge),
      opposite = at2(other);
    const total = here + opposite;
    const band = (lim, fill) => {
      if (lim == null || !(total > 0)) return;
      const lo = cut + (total * (100 - lim)) / 100,
        hi = cut + (total * lim) / 100;
      ctx.fillStyle = fill;
      ctx.fillRect(x(lo), 0, Math.max(2, x(hi) - x(lo)), cv.height);
    };
    const share = (Math.max(here, opposite) / total) * 100;
    band(limit(9, side), 'rgba(251, 191, 36, 0.30)');
    band(limit(10, side), share <= limit(10, side) ? 'rgba(52, 211, 153, 0.45)' : 'rgba(251, 113, 133, 0.38)');
    const line = (u, colour, w, sel) => {
      ctx.strokeStyle = sel ? '#34d399' : colour;
      ctx.lineWidth = sel ? w + 1.5 : w;
      ctx.beginPath();
      ctx.moveTo(x(u), 0);
      ctx.lineTo(x(u), cv.height);
      ctx.stroke();
    };
    line(cut, 'rgba(255,255,255,0.95)', 2, S.ov.sel === 'outer.' + edge);
    line(frame, '#f472b6', 2, S.ov.sel === 'inner.' + edge);
    const cap = root.querySelector('[data-ov-cap="' + edge + '"]');
    if (cap) cap.innerHTML = '<b>' + e(edgeName(edge)) + '</b> ' + e(mmText(width[edge]));
  }
}

/**
 * Clicks and drags inside the wizard root. repaint() repaints the overlay block, commit() saves
 * the new lines (the result's score follows them).
 */
export function bindOverlay(root, getS, { repaint, commit }) {
  const lineOf = (S, key) => {
    const [kind, edge] = key.split('.');
    return S.sides[S.ov.side].lines[kind][edge];
  };
  const refresh = (S) => {
    const box = root.querySelector('[data-ov-svg]');
    if (box) box.innerHTML = svgInner(S, S.ov.side);
    const read = root.querySelector('[data-ov-read]');
    if (read) read.innerHTML = readoutHtml(S, S.ov.side);
    drawTiles(root, S);
  };
  let nudgeTimer = 0;
  const scheduleCommit = (delay = 0) => {
    clearTimeout(nudgeTimer);
    if (!delay) return commit();
    nudgeTimer = setTimeout(() => commit(), delay);
  };
  root.addEventListener('click', async (ev) => {
    const btn = ev.target.closest('[data-ov-act]');
    const S = getS();
    if (!btn || !S?.ov) return;
    const act = btn.dataset.ovAct;
    const sd = S.sides[S.ov.side];
    if (act === 'side') {
      S.ov = { ...S.ov, side: btn.dataset.side, edit: true, sel: 'inner.left' };
      return repaint();
    }
    if (act === 'edit') {
      if (!sd.canvas && sd.preview && sd.size) await loadPreview(sd).catch(() => {});
      S.ov.edit = true;
      S.ov.auto ||= {};
      S.ov.auto[S.ov.side] ||= JSON.parse(JSON.stringify(sd.lines));
      return repaint();
    }
    if (act === 'pick-kind') {
      const curEdge = (S.ov.sel || 'inner.left').split('.')[1] || 'left';
      S.ov.sel = btn.dataset.kind + '.' + curEdge;
      refresh(S);
      return repaintTools(root, S);
    }
    if (act === 'pick-edge') {
      const curKind = (S.ov.sel || 'inner.left').split('.')[0] || 'inner';
      S.ov.sel = curKind + '.' + btn.dataset.edge;
      refresh(S);
      return repaintTools(root, S);
    }
    if (act === 'nudge' && S.ov.sel) {
      const l = lineOf(S, S.ov.sel);
      l.a += Number(btn.dataset.step) * NUDGE;
      l.found = true;
      sd.manual = true;
      S.ov.changed = false;
      refresh(S);
      return scheduleCommit(320);
    }
    if (act === 'reset') {
      const auto = S.ov.auto?.[S.ov.side];
      if (auto) sd.lines = JSON.parse(JSON.stringify(auto));
      sd.manual = false;
      S.ov.changed = false;
      repaint();
      return scheduleCommit(0);
    }
    if (act === 'done') {
      const changed = S.ov.changed;
      S.ov.changed = false;
      repaint();
      if (changed) scheduleCommit(0);
    }
  });
  // Drag: the line follows the finger (its slope stays), the loupe shows the edge up close.
  let drag = null;
  root.addEventListener('pointerdown', (ev) => {
    // In a magnified border: the nearer of its two lines follows the finger across the edge.
    const tile = ev.target.closest('[data-ov-tile]');
    const St = getS();
    if (tile && St?.ov?.edit) {
      ev.preventDefault();
      const edge = tile.dataset.ovTile;
      const sd = St.sides[St.ov.side];
      const anchor = St.ov.anchor?.[St.ov.side]?.[edge];
      if (anchor == null) return;
      const cv = tile.querySelector('canvas');
      const r = cv.getBoundingClientRect();
      const u = ((ev.clientX - r.left) / r.width) * TILE.across - TILE.out;
      const dist = (kind) => Math.abs(inward(edge, anchor, mid(sd, edge, sd.lines[kind][edge])) - u);
      const kind = St.ov.sel?.endsWith('.' + edge) ? St.ov.sel.split('.')[0] : dist('outer') <= dist('inner') ? 'outer' : 'inner';
      St.ov.sel = kind + '.' + edge;
      drag = { S: St, tile: cv, key: St.ov.sel, id: ev.pointerId };
      try {
        cv.setPointerCapture(ev.pointerId);
      } catch {
        /* the pointer is gone already */
      }
      repaintTools(root, St);
      move(ev);
      return;
    }

    const hit = ev.target.closest('[data-ov-line]');
    const S = getS();
    if (!hit || !S?.ov?.edit) return;
    ev.preventDefault();
    S.ov.sel = hit.dataset.ovLine;
    const svg = root.querySelector('[data-ov-svg]');
    drag = { S, svg, key: S.ov.sel, id: ev.pointerId };
    try {
      svg.setPointerCapture(ev.pointerId);
    } catch {
      /* the pointer is gone already */
    }
    refresh(S);
    repaintTools(root, S);
    move(ev);
  });
  const move = (ev) => {
    if (!drag || ev.pointerId !== drag.id) return;
    if (drag.tile) {
      const { S, tile, key } = drag;
      const [kind, edge] = key.split('.');
      const sd = S.sides[S.ov.side];
      const l = sd.lines[kind][edge];
      const anchor = S.ov.anchor[S.ov.side][edge];
      const r = tile.getBoundingClientRect();
      const u = Math.max(-TILE.out, Math.min(TILE.across - TILE.out, ((ev.clientX - r.left) / r.width) * TILE.across - TILE.out));
      const pos = edge === 'left' || edge === 'top' ? anchor + u : anchor - u;
      const along = (VERTICAL.has(edge) ? sd.size.h : sd.size.w) / 2;
      // A frame placed by hand runs parallel to the cut: the magnified middle and the grade agree.
      if (kind === 'inner') l.b = sd.lines.outer[edge].b;
      l.a = pos - l.b * along;
      l.found = true;
      sd.manual = true;
      S.ov.changed = true;
      refresh(S);
      return;
    }
    const { S, svg, key } = drag;
    const pt = svg.createSVGPoint();
    pt.x = ev.clientX;
    pt.y = ev.clientY;
    const p = pt.matrixTransform(svg.getScreenCTM().inverse());
    const [kind, edge] = key.split('.');
    const sd = S.sides[S.ov.side];
    const l = sd.lines[kind][edge];
    if (kind === 'inner') l.b = sd.lines.outer[edge].b;
    if (VERTICAL.has(edge)) l.a = Math.max(0, Math.min(sd.size.w, p.x - l.b * p.y));
    else l.a = Math.max(0, Math.min(sd.size.h, p.y - l.b * p.x));
    l.found = true;
    sd.manual = true;
    S.ov.changed = true;
    refresh(S);
    loupe(root, sd, p, l, edge);
  };
  root.addEventListener('pointermove', move);
  const end = (ev) => {
    if (!drag || ev.pointerId !== drag.id) return;
    drag = null;
    const lp = root.querySelector('[data-ov-loupe]');
    if (lp) lp.hidden = true;
    const St = getS();
    repaintTools(root, St);
    // Recalculate grade & estimate immediately upon finger release!
    if (St?.ov?.changed) {
      St.ov.changed = false;
      scheduleCommit(0);
    }
  };
  root.addEventListener('pointerup', end);
  root.addEventListener('pointercancel', end);
}
function repaintTools(root, S) {
  const ov = root.querySelector('[data-ov]');
  if (!ov) return;
  ov.querySelector('.ov-hint')?.remove();
  ov.querySelector('.ov-picker')?.remove();
  ov.querySelector('.ov-tools')?.remove();
  ov.insertAdjacentHTML('beforeend', toolsHtml(S));
}
/** 4 mm of the photo around the finger, 132 px wide, with the dragged line. */
function loupe(root, sd, p, l, edge) {
  const lp = root.querySelector('[data-ov-loupe]');
  if (!lp || !sd.canvas) return;
  const ppm = sd.canvas.height / sd.size.h;
  const span = 4 * ppm;
  const ctx = lp.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.clearRect(0, 0, lp.width, lp.height);
  ctx.drawImage(sd.canvas, p.x * ppm - span / 2, p.y * ppm - span / 2, span, span, 0, 0, lp.width, lp.height);
  const k = lp.width / 4; // px per mm in the loupe
  ctx.strokeStyle = '#34d399';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  if (VERTICAL.has(edge)) {
    const x = (at(l, p.y) - p.x) * k + lp.width / 2;
    ctx.moveTo(x - l.b * 2 * k, 0);
    ctx.lineTo(x + l.b * 2 * k, lp.height);
  } else {
    const y = (at(l, p.x) - p.y) * k + lp.height / 2;
    ctx.moveTo(0, y - l.b * 2 * k);
    ctx.lineTo(lp.width, y + l.b * 2 * k);
  }
  ctx.stroke();
  lp.hidden = false;
}
