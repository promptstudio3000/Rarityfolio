// The geometry of a photographed binder page and of a scrolled web page. Pure functions with no DOM,
// used by binder-scan.js and tested in tests/card-pages.test.mjs.
//
//   layoutCards   the detected cards → pages of pockets in reading order, with the empty pockets
//   sizeOf        width, height and tilt of one detected card
//   suggestBySet  among reprints of one picture prefer the set the rest of the page is from
//   ScrollTrack   how far a recorded page scrolled between two frames, and when to look for cards
//   mergeSheet    cards of several frames in the coordinates of the whole page, each of them once

const median = (list) => {
  if (!list.length) return 0;
  const a = [...list].sort((x, y) => x - y);
  return a.length % 2 ? a[a.length >> 1] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2;
};
const mean = (list) => list.reduce((a, b) => a + b, 0) / (list.length || 1);

/** Corners are 0–1 of the picture; aspect = width / height, so that both axes have one unit. */
export function sizeOf(corners, aspect = 1) {
  const p = corners.map(([x, y]) => [x * aspect, y]);
  const cx = mean(p.map((q) => q[0])),
    cy = mean(p.map((q) => q[1]));
  p.sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
  const side = (i, j) => [p[j][0] - p[i][0], p[j][1] - p[i][1]];
  const pair = (u, v) => [(u[0] - v[0]) / 2, (u[1] - v[1]) / 2];
  const a = pair(side(0, 1), side(2, 3)),
    b = pair(side(1, 2), side(3, 0));
  const la = Math.hypot(...a),
    lb = Math.hypot(...b);
  let long = la >= lb ? a : b;
  if (long[1] < 0) long = [-long[0], -long[1]];
  // Tilt of the long side from the vertical, -90° to 90°.
  return { x: cx, y: cy, w: Math.min(la, lb), h: Math.max(la, lb), tilt: Math.atan2(-long[0], long[1]) };
}

/** Splits sorted values into groups wherever the step is larger than gap. */
function clusters(values, gap) {
  const order = values.map((v, i) => [v, i]).sort((a, b) => a[0] - b[0]);
  const groups = [];
  for (const [v, i] of order) {
    const last = groups[groups.length - 1];
    if (last && v - last.end <= gap) (last.ids.push(i), (last.end = v));
    else groups.push({ ids: [i], end: v });
  }
  return groups.map((g) => ({ ids: g.ids, at: mean(g.ids.map((i) => values[i])) }));
}

/** Where a whole row or column is missing between two found ones, the step is a multiple of the usual one. */
function withGaps(groups, size) {
  const steps = groups.slice(1).map((g, i) => g.at - groups[i].at);
  const pitch = steps.length ? Math.max(Math.min(...steps), size) : size;
  const out = [];
  groups.forEach((g, i) => {
    if (i) {
      const missing = Math.round((g.at - groups[i - 1].at) / pitch) - 1;
      if ((g.at - groups[i - 1].at) / pitch >= 1.8)
        for (let k = 1; k <= Math.min(missing, 3); k++) out.push({ ids: [], at: groups[i - 1].at + ((g.at - groups[i - 1].at) * k) / (missing + 1) });
    }
    out.push(g);
  });
  return out;
}

/**
 * cards: [{ corners, … }] → [{ rows, cols, cells }], cells in reading order with { row, col, card }
 * or, for a pocket where no card was found, { row, col, card: null, corners } (the place to look at).
 * A photo of an open binder gives two pages, the left one first. fill = false keeps only the cards.
 */
export function layoutCards(cards, aspect = 1, { fill = true, half = false } = {}) {
  if (!cards.length) return [];
  const box = cards.map((c) => sizeOf(c.corners, aspect));
  const W = median(box.map((b) => b.w)),
    H = median(box.map((b) => b.h));
  let tilt = median(box.map((b) => b.tilt));
  // Tilts around ±90° (a page photographed sideways) are the same direction with two signs.
  if (box.filter((b) => Math.abs(b.tilt) > 1.2).length > box.length / 2) tilt = median(box.map((b) => (b.tilt < 0 ? b.tilt + Math.PI : b.tilt)));
  const cos = Math.cos(-tilt),
    sin = Math.sin(-tilt);
  const px = box.map((b) => b.x * cos - b.y * sin),
    py = box.map((b) => b.x * sin + b.y * cos);

  let rows = clusters(py, 0.35 * H);
  let cols = clusters(px, 0.35 * W);
  // An open binder: an even number of columns and a wider gap (the rings) in the middle. Each page
  // lies at its own angle, so each is laid out alone.
  if (!half && cols.length >= 4 && cols.length % 2 === 0) {
    const steps = cols.slice(1).map((c, i) => c.at - cols[i].at);
    const mid = cols.length / 2 - 1;
    if (steps[mid] > 1.12 * Math.max(...steps.filter((_, i) => i !== mid))) {
      const left = new Set(cols.slice(0, mid + 1).flatMap((c) => c.ids));
      const part = (on) => layoutCards(cards.filter((_, i) => left.has(i) === on), aspect, { fill, half: true });
      return [...part(true), ...part(false)];
    }
  }
  const clash = () => {
    const seen = new Set();
    const colOf = new Map(cols.flatMap((c, k) => c.ids.map((i) => [i, k])));
    for (const [r, row] of rows.entries())
      for (const i of row.ids) {
        const key = r + ':' + colOf.get(i);
        if (seen.has(key)) return true;
        seen.add(key);
      }
    return false;
  };
  // Cards scattered on a table have no columns: keep the rows and number the cards along each.
  const regular = !clash() && cards.length / (rows.length * cols.length) >= 0.4;
  if (!regular) {
    rows = [];
    for (const i of [...py.keys()].sort((a, b) => py[a] - py[b])) {
      const row = rows.find((r) => Math.abs(py[i] - r.at) < 0.5 * H);
      if (row) (row.ids.push(i), (row.at = mean(row.ids.map((k) => py[k]))));
      else rows.push({ ids: [i], at: py[i] });
    }
    rows.sort((a, b) => a.at - b.at);
    const wide = Math.max(...rows.map((r) => r.ids.length));
    const cells = rows.flatMap((r, row) => r.ids.sort((a, b) => px[a] - px[b]).map((i, col) => ({ row, col, card: cards[i] })));
    return [{ rows: rows.length, cols: wide, regular: false, cells }];
  }

  rows = withGaps(rows, H);
  cols = withGaps(cols, W);
  const colOf = new Map(cols.flatMap((c, k) => c.ids.map((i) => [i, k])));
  const grid = rows.map(() => cols.map(() => null));
  rows.forEach((r, k) => r.ids.forEach((i) => (grid[k][colOf.get(i)] = i)));

  const corners = (r, c) => {
    // Perspective moves columns with the row and rows with the column: neighbours say by how much.
    const near = cards.map((_, i) => i).filter((i) => rows[r].ids.includes(i) || cols[c].ids.includes(i));
    const inCol = cols[c].ids,
      inRow = rows[r].ids;
    const line = (ids, at, val, x) => {
      if (ids.length < 2) return ids.length ? val[ids[0]] : null;
      const ma = mean(ids.map((i) => at[i])),
        mv = mean(ids.map((i) => val[i]));
      const den = ids.reduce((s, i) => s + (at[i] - ma) ** 2, 0);
      return mv + (den ? (ids.reduce((s, i) => s + (at[i] - ma) * (val[i] - mv), 0) / den) * (x - ma) : 0);
    };
    const y = line(inRow, px, py, cols[c].at) ?? rows[r].at;
    const x = line(inCol, py, px, y) ?? cols[c].at;
    const w = (near.length ? median(near.map((i) => box[i].w)) : W) / 2,
      h = (near.length ? median(near.map((i) => box[i].h)) : H) / 2;
    return [
      [x - w, y - h],
      [x + w, y - h],
      [x + w, y + h],
      [x - w, y + h],
    ].map(([a, b]) => [(a * cos + b * sin) / aspect, -a * sin + b * cos]);
  };
  const cells = [];
  for (let r = 0; r < rows.length; r++)
    for (let c = 0; c < cols.length; c++) {
      const i = grid[r][c];
      if (i != null) cells.push({ row: r, col: c, card: cards[i] });
      else if (fill) cells.push({ row: r, col: c, card: null, corners: corners(r, c) });
    }
  return [{ rows: rows.length, cols: cols.length, regular: true, cells }];
}

/** A page photographed upside down reads from the other end. */
export function turnPage(page) {
  return {
    ...page,
    cells: page.cells.map((c) => ({ ...c, row: page.rows - 1 - c.row, col: page.cols - 1 - c.col })).sort((a, b) => a.row - b.row || a.col - b.col),
  };
}

/**
 * Reprints share a picture, so the picture alone cannot tell the set; the neighbours in a binder
 * usually can. pockets: [{ status, card: id, candidates: [{ id, name, set_id }] }]. Returns
 * index → card id for the pockets where the sets of the sure cards on the page point to another
 * candidate of the same name than the one shown now. A suggestion only, never a certain result.
 */
export function suggestBySet(pockets) {
  const votes = new Map();
  let sure = 0;
  for (const p of pockets) {
    const c = p.status === 'certain' && p.candidates?.find((x) => x.id === p.card);
    if (!c?.set_id) continue;
    sure++;
    votes.set(c.set_id, (votes.get(c.set_id) || 0) + 1);
  }
  const out = new Map();
  if (sure < 2) return out;
  pockets.forEach((p, i) => {
    if (p.status !== 'check' || !(p.candidates?.length > 1)) return;
    const now = p.candidates.find((x) => x.id === p.card) || p.candidates[0];
    const same = p.candidates.filter((x) => x.name === now.name && x.set_id);
    const best = same.reduce((a, b) => ((votes.get(b.set_id) || 0) > (votes.get(a?.set_id) || 0) ? b : a), null);
    const n = votes.get(best?.set_id) || 0;
    // The set must hold at least two sure cards and a third of them, and beat the present choice.
    if (best && best.id !== now.id && n >= 2 && n >= sure / 3 && n > (votes.get(now.set_id) || 0)) out.set(i, best.id);
  });
  return out;
}

/* ---------- Scrolled pages ---------- */

/**
 * The vertical scroll between two small greyscale frames of the same size: { dy, sure }. dy is a
 * share of the frame height, positive when the page moved up (the user scrolled down). sure is
 * false when no shift explains the picture: another page, or a jump longer than the frame.
 */
export function scrollShift(a, b, w, h) {
  const span = Math.round(h * 0.72);
  const step = w > 80 ? 2 : 1;
  // Bars that stay in place while the page moves (a header, a filter row) say nothing about the
  // shift: rows that are the same in both frames count only when nothing else moved either.
  const still = new Uint8Array(h);
  let moved = 0;
  for (let y = 0; y < h; y++) {
    let d = 0;
    for (let x = 0; x < w; x += step) d += Math.abs(a[y * w + x] - b[y * w + x]);
    still[y] = d / (w / step) < 1.5 ? 1 : 0;
    if (!still[y]) moved++;
  }
  if (moved < h * 0.03) return { dy: 0, sure: true, moved: moved / h };
  const cost = (d) => {
    let sum = 0,
      n = 0;
    const from = Math.max(0, -d),
      to = Math.min(h, h - d);
    for (let y = from; y < to; y++) {
      if (still[y] && still[y + d]) continue;
      const ra = (y + d) * w,
        rb = y * w;
      for (let x = 0; x < w; x += step) {
        sum += Math.abs(a[ra + x] - b[rb + x]);
        n++;
      }
    }
    return n < w * h * 0.06 ? null : { c: sum / n };
  };
  let best = { d: 0, c: Infinity };
  const all = [];
  for (let d = -span; d <= span; d++) {
    const r = cost(d);
    if (!r) continue;
    all.push(r.c);
    // A grid of cards looks alike one row further; of two similar fits the shorter move is right.
    const c = r.c * (1 + (0.25 * Math.abs(d)) / h);
    if (c < best.c) best = { d, c };
  }
  const usual = median(all);
  // A true shift lines the picture up: far below the usual difference of two unrelated positions.
  const sure = best.c < 0.45 * usual;
  return { dy: best.d / h, sure, moved: moved / h };
}

/**
 * Follows a scrolled page. add(grey, w, h) returns { y, segment, key }: the position of this frame
 * on the page in frame heights, the number of the page (a jump or another page starts a new one)
 * and whether cards should be looked for in it, because enough of the page is new.
 */
export class ScrollTrack {
  constructor({ step = 0.38 } = {}) {
    this.step = step;
    this.last = null;
    this.y = 0;
    this.segment = 0;
    this.keyed = null;
    this.lost = 0;
    this.pending = false;
  }
  add(grey, w, h) {
    const at = (extra) => ({ y: this.y, segment: this.segment, key: false, moved: true, ...extra });
    if (!this.last || this.last.length !== grey.length) {
      if (this.last) this.segment++;
      this.last = grey;
      this.y = 0;
      this.keyed = 0;
      return at({ key: true });
    }
    const s = scrollShift(this.last, grey, w, h);
    this.last = grey;
    if (!s.sure) {
      this.segment++;
      this.lost++;
      this.y = 0;
      this.keyed = 0;
      return at({ key: true, lost: true });
    }
    this.y += s.dy;
    // The bottom of the page: it stopped after moving a little since the last look.
    const rest = !s.dy && Math.abs(this.y - this.keyed) > 0.04 && s.moved < 0.03;
    // Pictures that loaded late change the frame without moving it.
    const changed = !s.dy && s.moved > 0.08;
    if (changed) this.pending = true;
    if (Math.abs(this.y - this.keyed) >= this.step || rest || (this.pending && !changed && !s.dy)) {
      this.keyed = this.y;
      this.pending = false;
      return at({ key: true });
    }
    return at({ moved: !!s.dy });
  }
}

/**
 * Adds the cards of one frame to a sheet (all the cards of one scrolled page, in frame heights) and
 * returns the items whose picture should be cut from this frame: new cards, and cards that were seen
 * only partly before (cut by the edge of the frame or by a bar over the page) and are whole now.
 */
export function mergeSheet(sheet, found, frame, aspect) {
  const boxes = found.map((c) => ({ card: c, ...sizeOf(c.corners, aspect) }));
  // On a web page all the cards are equally large; how far a card is from that says how whole it is.
  const all = [...boxes, ...sheet.slice(-60)];
  const H = median(all.map((b) => b.h)),
    W = median(all.map((b) => b.w));
  const off = (b) => Math.abs(b.h / H - 1) + Math.abs(b.w / W - 1);
  // The estimate of the scroll drifts a little from frame to frame; cards seen twice correct it.
  const whole = boxes.filter((b) => off(b) < 0.12);
  const drift = [];
  for (const b of whole) {
    const twin = sheet.find((s) => s.off < 0.12 && Math.abs(s.x - b.x) < 0.3 * W && Math.abs(s.y - (b.y + frame.y)) < 0.3 * H);
    if (twin) drift.push(twin.y - (b.y + frame.y));
  }
  const fix = drift.length ? median(drift) : 0;
  const cut = [];
  for (const b of boxes) {
    const ys = b.card.corners.map((p) => p[1]);
    const edge = Math.min(...ys) < 0.004 || Math.max(...ys) > 0.996;
    const q = off(b) + (edge ? 0.2 : 0);
    if (q > 0.9) continue;
    const y = b.y + frame.y + fix;
    let twin = null,
      near = Infinity;
    for (const s of sheet) {
      const d = Math.hypot((s.x - b.x) / W, (s.y - y) / H);
      if (d < near && Math.abs(s.x - b.x) < 0.5 * W && Math.abs(s.y - y) < 0.55 * H) (twin = s), (near = d);
    }
    if (twin) {
      twin.seen++;
      // Cut the picture again only for a clearly better view.
      if (q > twin.off - 0.06) continue;
      Object.assign(twin, { x: b.x, y, w: b.w, h: b.h, off: q, card: b.card });
      if (!cut.includes(twin)) cut.push(twin);
      continue;
    }
    const item = { x: b.x, y, w: b.w, h: b.h, off: q, seen: 1, card: b.card };
    sheet.push(item);
    cut.push(item);
  }
  return cut;
}

/** Leaves out the pieces of cards that lie over a whole card of the sheet. */
export function cleanSheet(sheet) {
  const W = median(sheet.map((s) => s.w)),
    H = median(sheet.map((s) => s.h));
  const by = [...sheet].sort((a, b) => a.off - b.off);
  const kept = [];
  for (const s of by) if (!kept.some((k) => Math.abs(k.x - s.x) < 0.6 * W && Math.abs(k.y - s.y) < 0.8 * H)) kept.push(s);
  return kept;
}

/** The cards of a sheet in reading order, cut into pages of whole rows (about perPage cards each). */
export function sheetPages(sheet, perPage = 20) {
  if (!sheet.length) return [];
  sheet = cleanSheet(sheet);
  const H = median(sheet.map((s) => s.h));
  const rows = [];
  for (const s of [...sheet].sort((a, b) => a.y - b.y)) {
    const row = rows[rows.length - 1];
    if (row && s.y - row.y < 0.5 * H) row.items.push(s);
    else rows.push({ y: s.y, items: [s] });
  }
  const pages = [];
  for (const row of rows) {
    row.items.sort((a, b) => a.x - b.x);
    let page = pages[pages.length - 1];
    if (!page || page.cells.length + row.items.length > perPage) pages.push((page = { rows: 0, cols: 0, regular: true, cells: [] }));
    row.items.forEach((s, col) => page.cells.push({ row: page.rows, col, card: s }));
    page.rows++;
    page.cols = Math.max(page.cols, row.items.length);
  }
  return pages;
}
