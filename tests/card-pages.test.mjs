// Geometry of the binder scanner (public/card-pages.js): pockets of a photographed page, reprints
// suggested by the page, and the stitching of a scrolled web page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutCards, turnPage, suggestBySet, scrollShift, ScrollTrack, mergeSheet, sheetPages } from '../public/card-pages.js';

/** A page of cards as a camera sees it: tilted by deg, with a little perspective. */
function page({ rows, cols, x0 = 0.1, y0 = 0.1, w = 0.2, deg = 0, squeeze = 0, aspect = 0.75, skip = () => false, gap = 0 }) {
  const h = (w * aspect * 88) / 63; // card height in shares of the picture height
  const a = (deg * Math.PI) / 180;
  const out = [];
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      if (skip(r, c)) continue;
      const x = x0 + c * w * 1.1 + (gap && c >= cols / 2 ? gap : 0),
        y = y0 + r * h * 1.08;
      const corners = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]].map(([px, py]) => {
        const k = 1 - squeeze * py;
        const X = (0.5 + (px - 0.5) * k) * aspect,
          Y = py;
        const dx = X - 0.5 * aspect,
          dy = Y - 0.5;
        return [(0.5 * aspect + dx * Math.cos(a) - dy * Math.sin(a)) / aspect, 0.5 + dx * Math.sin(a) + dy * Math.cos(a)];
      });
      out.push({ corners, name: r + '/' + c });
    }
  return out;
}
const names = (p) => p.cells.map((c) => c.card?.name || '-');
const shuffled = (list) => [...list].sort((a, b) => a.corners[2][0] * 7919 % 1 - (b.corners[2][0] * 7919 % 1));

test('a 3 × 3 page reads by rows, also tilted, in perspective and with the cards in any order', () => {
  for (const o of [{}, { deg: 8 }, { deg: -9, squeeze: 0.15 }, { squeeze: 0.2 }]) {
    const [p, ...more] = layoutCards(shuffled(page({ rows: 3, cols: 3, ...o })), 0.75);
    assert.equal(more.length, 0);
    assert.deepEqual([p.rows, p.cols, p.regular], [3, 3, true], JSON.stringify(o));
    assert.deepEqual(names(p), ['0/0', '0/1', '0/2', '1/0', '1/1', '1/2', '2/0', '2/1', '2/2']);
  }
});

test('an empty pocket stays in its place, with the corners to look at', () => {
  const full = page({ rows: 3, cols: 3, deg: 5 });
  const [p] = layoutCards(full.filter((c) => c.name !== '1/1' && c.name !== '2/0'), 0.75);
  assert.deepEqual(names(p), ['0/0', '0/1', '0/2', '1/0', '-', '1/2', '-', '2/1', '2/2']);
  const centre = (q) => [0, 1].map((k) => q.reduce((s, c) => s + c[k], 0) / 4);
  const want = centre(full.find((c) => c.name === '1/1').corners),
    got = centre(p.cells[4].corners);
  assert.ok(Math.hypot(want[0] - got[0], want[1] - got[1]) < 0.02, 'close to the real place');
  assert.equal(layoutCards(full.slice(1), 0.75, { fill: false })[0].cells.length, 8);
  // A whole empty row between two full ones.
  assert.equal(layoutCards(page({ rows: 4, cols: 3, w: 0.15, skip: (r) => r === 1 }), 0.75)[0].rows, 4);
});

test('an open binder gives the left page first, then the right one', () => {
  const pages = layoutCards(page({ rows: 3, cols: 6, w: 0.12, x0: 0.05, gap: 0.05, aspect: 1.33 }), 1.33);
  assert.equal(pages.length, 2);
  assert.deepEqual(names(pages[0]).slice(0, 4), ['0/0', '0/1', '0/2', '1/0']);
  assert.deepEqual(names(pages[1]).slice(0, 4), ['0/3', '0/4', '0/5', '1/3']);
});

test('cards scattered on a table keep their rows and get no invented pockets; nothing gives nothing', () => {
  const at = (x, y) => ({ corners: [[x, y], [x + 0.1, y], [x + 0.1, y + 0.14], [x, y + 0.14]] });
  const [p] = layoutCards([at(0.1, 0.1), at(0.33, 0.12), at(0.7, 0.09), at(0.22, 0.4), at(0.52, 0.42), at(0.15, 0.7)], 1);
  assert.equal(p.regular, false);
  assert.ok(p.cells.every((c) => c.card));
  assert.deepEqual(p.cells.map((c) => c.row), [0, 0, 0, 1, 1, 2]);
  assert.deepEqual(layoutCards([], 1), []);
});

test('a page read upside down is turned round', () => {
  const [p] = layoutCards(page({ rows: 2, cols: 3 }), 0.75);
  assert.deepEqual(names(turnPage(p)), ['1/2', '1/1', '1/0', '0/2', '0/1', '0/0']);
});

test('the set of the sure cards suggests the print of a reprint, and only of a card with that name', () => {
  const c = (id, name, set_id) => ({ id, name, set_id });
  const sure = (id) => ({ status: 'certain', card: id, candidates: [c(id, id, 'base4')] });
  const pick = { status: 'check', card: 'base1-58', candidates: [c('base1-58', 'Pikachu', 'base1'), c('base4-87', 'Pikachu', 'base4'), c('base4-1', 'Raichu', 'base4')] };
  assert.deepEqual([...suggestBySet([sure('a'), sure('b'), pick])], [[2, 'base4-87']]);
  assert.equal(suggestBySet([sure('a'), pick]).size, 0, 'one sure card is not enough');
  assert.equal(suggestBySet([sure('a'), sure('b'), { ...pick, status: 'certain' }]).size, 0, 'a certain result stays');
  assert.equal(suggestBySet([sure('a'), sure('b'), { ...pick, candidates: [pick.candidates[0], pick.candidates[2]] }]).size, 0);
});

/* A web page 6 screens long: rows of different "cards", under a header that does not move. */
const W = 48,
  H = 200;
const seed = (n) => ((Math.sin(n * 127.1) * 43758.5453) % 1 + 1) % 1;
const screen = (top) => {
  const g = new Uint8Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const Y = y + top;
      const row = Math.floor(Y / 60),
        col = Math.floor(x / 12);
      const card = Y % 60 > 8 && x % 12 > 1;
      g[y * W + x] = y < 14 ? 40 : card ? 40 + 200 * seed(row * 31 + col * 7 + Math.floor((Y % 60) / 6) * 13 + (x % 12) * 3) : 250;
    }
  return g;
};

test('the scroll between two frames is measured both ways, a different page is not', () => {
  assert.equal(scrollShift(screen(100), screen(100), W, H).dy, 0);
  for (const d of [7, 35, 90, -24]) {
    const s = scrollShift(screen(300), screen(300 + d), W, H);
    assert.ok(s.sure, String(d));
    assert.equal(Math.round(s.dy * H), d);
  }
  const other = screen(300).map((v, i) => 255 * seed(i * 3.7));
  assert.equal(scrollShift(screen(300), other, W, H).sure, false);
});

test('a scrolled recording asks for cards often enough and once more at the bottom', () => {
  const track = new ScrollTrack();
  const keys = [];
  let last = null;
  for (const top of [0, 0, 20, 50, 80, 110, 150, 190, 230, 250, 250, 250]) {
    last = track.add(screen(top), W, H);
    if (last.key) keys.push(top);
  }
  assert.equal(keys[0], 0);
  assert.ok(keys.includes(250) || keys[keys.length - 1] >= 230, 'the bottom is looked at');
  for (let i = 1; i < keys.length; i++) assert.ok(keys[i] - keys[i - 1] <= 0.6 * H, 'no gap longer than a card needs');
  assert.ok(Math.abs(last.y - 250 / H) < 0.01);
  assert.equal(track.segment, 0);
});

test('cards of overlapping frames are counted once, whole, and in reading order', () => {
  // 7 rows of 3 cards; a frame shows two whole rows and parts of others.
  const h = 0.3,
    w = 0.21,
    aspect = 1;
  const frame = (y) => {
    const found = [];
    for (let r = 0; r < 7; r++)
      for (let c = 0; c < 3; c++) {
        const top = Math.max(0, r * 0.36 - y),
          bottom = Math.min(1, r * 0.36 + h - y);
        if (bottom - top < 0.08) continue; // a sliver the detector does not see
        const x = 0.05 + c * 0.3;
        found.push({ id: r * 3 + c, whole: bottom - top > h - 0.001, corners: [[x, top], [x + w, top], [x + w, bottom], [x, bottom]] });
      }
    return found;
  };
  const sheet = [];
  // The measured scroll is off by a little each time.
  [0, 0.35, 0.74, 1.12, 1.46].forEach((y, i) => mergeSheet(sheet, frame(y), { y: y + i * 0.004 }, aspect));
  const pages = sheetPages(sheet, 9);
  const ids = pages.flatMap((p) => p.cells.map((c) => c.card.card.id));
  assert.deepEqual(ids, Array.from({ length: 21 }, (_, i) => i));
  assert.ok(pages.flatMap((p) => p.cells).every((c) => c.card.card.whole), 'each picture is of the whole card');
  assert.deepEqual(pages.map((p) => [p.rows, p.cols]), [[3, 3], [3, 3], [1, 3]]);
});
