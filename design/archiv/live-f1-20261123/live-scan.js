// Live view of the scanner: the camera looks at a table and every card it finds gets a label
// pinned to it (in the collection or not, price), tap → card detail.
// Detection: POST /api/scan-frame (detector + matcher on the server) when the server has it;
// until then the browser finds card outlines itself (edges → closed shapes → card-shaped
// rectangles) and each new card is identified once: by the image matcher (/api/scan-match) when
// the server has it, otherwise through the existing AI reading (/api/scan-ai).
import { state, t, e, f, api, href, icon, plural } from './ui.js';
import { summaryPrice } from './price-view.js';

let run = null;
let serverFrames = null; // null = not tried yet, true/false after the first /api/scan-frame call
let serverMatch = null; // the same for /api/scan-match (image matcher for one card, ~0.1–0.4 s)
const cards = new Map(); // card id → { name, owned, price, number }

export function stopLive() {
  if (!run) return;
  run.stopped = true;
  clearTimeout(run.timer);
  run.layer.remove();
  run = null;
}

export function startLive(main) {
  stopLive();
  const stage = main.querySelector('#scan-stage');
  const bar = main.querySelector('#live-bar');
  if (!stage || !bar) return;
  const layer = document.createElement('div');
  layer.className = 'live-layer';
  layer.innerHTML = '<svg aria-hidden="true"></svg>';
  stage.append(layer);
  run = { stage, bar, layer, svg: layer.firstChild, tracks: [], recent: [], next: 1, inflight: 0, stopped: false, timer: 0, member: !!state.user?.member, frames: 0, found: 0 };
  bar.innerHTML = '<span>' + e(t('Namiř kameru na karty na stole.', 'Point the camera at the cards on the table.')) + '</span>';
  // For the browser checks: the running state is readable from the page.
  globalThis.__liveRun = run;
  loop(run);
}

/* ---------- Frame loop ---------- */
async function loop(r) {
  if (r.stopped) return;
  const video = r.stage.querySelector('video');
  if (!video?.videoWidth || r.stage.dataset.state !== 'live') {
    r.timer = setTimeout(() => loop(r), 300);
    return;
  }
  const started = performance.now();
  try {
    if (serverFrames !== false) await serverFrame(r, video);
    if (serverFrames === false) localFrame(r, video);
  } catch (err) {
    console.error('live', err);
  }
  render(r, video);
  if (r.stopped) return;
  // About three passes a second on a phone; slower devices simply wait for the previous pass.
  r.timer = setTimeout(() => loop(r), Math.max(60, 320 - (performance.now() - started)));
}

/* ---------- Server detector (when available) ---------- */
async function serverFrame(r, video) {
  const c = grab(video, 960);
  const image = c.toDataURL('image/jpeg', 0.8).split(',')[1];
  let res;
  try {
    res = await api('scan-frame', { image, w: c.width, h: c.height });
  } catch {
    if (serverFrames == null) serverFrames = false;
    return;
  }
  serverFrames = true;
  if (r.stopped) return;
  const seen = (res.cards || []).map((x) => {
    const [bx, by, bw, bh] = x.box;
    const corners = x.corners || [
      [bx, by],
      [bx + bw, by],
      [bx + bw, by + bh],
      [bx, by + bh],
    ];
    if (x.card_id) cards.set(x.card_id, { name: x.name, number: x.number, owned: x.owned ?? 0, price: x.price ? fmtPrice(x.price) : '' });
    return { corners, card: x.card_id || null, score: x.score };
  });
  r.tracks = seen.map((s, i) => ({ id: i + 1, ...s, state: s.card ? 'known' : 'unknown', seen: performance.now() }));
}

/* ---------- In the browser: outlines + one AI reading per new card ---------- */
function localFrame(r, video) {
  const small = grab(video, 360);
  const found = detectCards(small.getContext('2d').getImageData(0, 0, small.width, small.height));
  const now = performance.now();
  r.frames++;
  r.found = found.length;
  // Match each outline to the nearest existing track so labels follow the cards.
  for (const q of found) {
    const c = centre(q.corners);
    let best = null,
      bestD = Infinity;
    for (const tr of r.tracks) {
      const d = Math.hypot(c[0] - tr.c[0], c[1] - tr.c[1]);
      if (d < bestD && d < q.size * 0.6) (best = tr), (bestD = d);
    }
    if (best) {
      // Smooth the corners a little so labels do not jitter.
      best.corners = best.corners.map((p, i) => [p[0] * 0.4 + q.corners[i][0] * 0.6, p[1] * 0.4 + q.corners[i][1] * 0.6]);
      best.rect = q.rect;
      best.c = c;
      best.seen = now;
      best.hits++;
    } else {
      // A card identified a moment ago at the same spot (the outline flickered) keeps its answer.
      const back = r.recent.find((x) => Math.hypot(c[0] - x.c[0], c[1] - x.c[1]) < q.size * 0.5);
      if (back) r.recent.splice(r.recent.indexOf(back), 1);
      r.tracks.push(
        back
          ? { ...back, id: r.next++, corners: q.corners, rect: q.rect, c, seen: now, hits: 3 }
          : { id: r.next++, corners: q.corners, rect: q.rect, c, seen: now, hits: 1, state: 'new', card: null },
      );
    }
  }
  // Cards out of view for a moment keep their label; gone after 2.5 s, remembered for 20 s more.
  for (const tr of r.tracks) if (now - tr.seen >= 2500 && tr.card) r.recent.push({ ...tr, lost: now });
  r.tracks = r.tracks.filter((tr) => now - tr.seen < 2500);
  r.recent = r.recent.filter((x) => now - x.lost < 20000).slice(-30);
  // A card that stayed in place for a few passes is identified (at most three at a time).
  for (const tr of r.tracks)
    if (tr.state === 'new' && tr.hits >= 3 && r.inflight < 3 && (r.member || serverMatch !== false) && !r.paused) identify(r, tr, video);
}

async function identify(r, tr, video) {
  tr.state = 'pending';
  r.inflight++;
  try {
    const crop = rectify(video, tr.rect);
    const image = crop.toDataURL('image/jpeg', 0.9).split(',')[1];
    // The image matcher when the server has it; otherwise the AI reading (2–5 s per card).
    let ai = null;
    if (serverMatch !== false)
      ai = await api('scan-match', { image, crop: true }).then(
        (res) => ((serverMatch = true), res),
        (err) => {
          if (serverMatch == null) serverMatch = false;
          else throw err;
          return null;
        },
      );
    // No model, or the model sees no card it knows: the AI reading (members only).
    if ((!ai || ai.status === 'none') && r.member) ai = await api('scan-ai', { image, text: '' });
    const id = ai?.status === 'certain' ? ai.card : ai?.hint || ai?.candidates?.[0]?.id || ai?.candidates?.[0]?.card || null;
    if (!id) {
      tr.state = ai?.reason === 'not_a_card' || ai?.reason === 'card_back' ? 'gone' : 'unknown';
      return;
    }
    tr.card = id;
    tr.sure = ai.status === 'certain';
    tr.printing = ai.printing || null;
    // The model already sends the card with the owned count and a reference price.
    const fromModel = ai.via === 'model' && ai.candidates?.find((c) => c.id === id);
    if (!cards.has(id) && fromModel)
      cards.set(id, {
        name: fromModel.name,
        number: fromModel.number,
        owned: fromModel.owned || 0,
        price: fromModel.price ? fmtPrice(fromModel.price) : '',
        amount: fromModel.price?.amount,
        currency: fromModel.price?.currency,
      });
    if (!cards.has(id)) {
      const card = await api('card?id=' + encodeURIComponent(id));
      const owned = card.printings.reduce((n, p) => n + p.qty, 0);
      const price = summaryPrice(card.quotes || [], { printingId: tr.printing || undefined, lang: state.lang, currency: state.lang === 'cs' ? 'CZK' : 'USD' });
      cards.set(id, { name: card.name, number: card.number, owned, price: price.kind === 'unavailable' ? '' : price.amountText, amount: price.amount, currency: price.currency });
    }
    tr.state = 'known';
  } catch (err) {
    // Rate limit or offline: try this card again later.
    tr.state = 'new';
    tr.hits = 0;
    if (err?.message === 'try_later' && !r.paused) {
      r.paused = true;
      setTimeout(() => (r.paused = false), 60000);
    }
  } finally {
    r.inflight--;
  }
}

/* ---------- Drawing ---------- */
function render(r, video) {
  const box = r.stage.getBoundingClientRect();
  const W = box.width,
    H = box.height;
  const scale = Math.max(W / video.videoWidth, H / video.videoHeight);
  const ox = (W - video.videoWidth * scale) / 2,
    oy = (H - video.videoHeight * scale) / 2;
  const toScreen = ([x, y]) => [x * video.videoWidth * scale + ox, y * video.videoHeight * scale + oy];
  r.svg.setAttribute('viewBox', '0 0 ' + Math.round(W) + ' ' + Math.round(H));
  const shown = r.tracks.filter((tr) => tr.state !== 'gone');
  r.svg.innerHTML = shown
    .map((tr) => {
      const info = tr.card && cards.get(tr.card);
      const cls = info ? (info.owned ? 'is-owned' : 'is-missing') : '';
      return '<polygon class="' + cls + '" points="' + tr.corners.map((p) => toScreen(p).map((v) => v.toFixed(1)).join(',')).join(' ') + '"/>';
    })
    .join('');
  // Labels: one element per track, reused between passes so they glide instead of blinking.
  const keep = new Set();
  // Only cards whose centre is in the visible part of the preview get a label.
  const visible = shown.filter((tr) => {
    const [x, y] = toScreen(centre(tr.corners));
    return x > 0 && x < W && y > 0 && y < H;
  });
  for (const tr of visible) {
    const top = tr.corners.reduce((a, p) => (p[1] < a[1] ? p : a));
    const [cx] = toScreen(centre(tr.corners));
    const [, ty] = toScreen(top);
    let tag = r.layer.querySelector('[data-track="' + tr.id + '"]');
    const info = tr.card && cards.get(tr.card);
    const html = labelHtml(tr, info, r.member || serverMatch !== false);
    if (!tag) {
      tag = document.createElement(info ? 'a' : 'span');
      tag.dataset.track = tr.id;
      r.layer.append(tag);
    }
    if (info && tag.tagName !== 'A') {
      const a = document.createElement('a');
      a.dataset.track = tr.id;
      tag.replaceWith(a);
      tag = a;
    }
    if (info) tag.href = tr.sure ? href('card', { id: tr.card }) : href('scanner', { pick: tr.card });
    tag.className = 'live-tag ' + (info ? (info.owned ? 'is-owned' : 'is-missing') : tr.state === 'pending' ? 'is-pending' : '');
    if (tag.dataset.html !== html) (tag.innerHTML = html), (tag.dataset.html = html);
    // Labels stay whole inside the preview and below the mode switch.
    const half = tag.offsetWidth / 2 + 8;
    tag.style.left = Math.min(Math.max(cx, half), Math.max(half, W - half)) + 'px';
    tag.style.top = Math.min(Math.max(ty - 6, 60 + tag.offsetHeight), H - 8) + 'px';
    keep.add(String(tr.id));
  }
  for (const tag of r.layer.querySelectorAll('.live-tag')) if (!keep.has(tag.dataset.track)) tag.remove();
  summary(r, visible);
}

function labelHtml(tr, info, member) {
  if (info)
    return (
      '<span class="dot">' +
      icon(info.owned ? 'check' : 'plus', 12) +
      '</span><b>' +
      e(info.name) +
      (tr.sure ? '' : ' ?') +
      '</b>' +
      (info.price ? '<small>' + e(info.price) + '</small>' : '') +
      (info.owned ? '<small>' + f(info.owned) + '×</small>' : '')
    );
  if (tr.state === 'pending') return '<span class="dot"></span><b>' + e(t('Poznávám…', 'Identifying…')) + '</b>';
  if (tr.state === 'unknown') return '<span class="dot">?</span><b>' + e(t('Nepoznáno', 'Unknown')) + '</b>';
  return '<span class="dot"></span><b>' + e(member ? t('Drž v klidu…', 'Hold still…') : t('Karta', 'Card')) + '</b>';
}

function summary(r, shown) {
  const known = shown.map((tr) => tr.card && cards.get(tr.card)).filter(Boolean);
  if (!shown.length) {
    r.bar.innerHTML =
      '<span>' +
      e(
        serverFrames === false
          ? t('Namiř kameru na karty na stole. Pomůže tmavý, jednobarevný podklad a karty, které se nedotýkají.', 'Point the camera at the cards. A dark, plain surface and cards that do not touch work best.')
          : t('Namiř kameru na karty na stole.', 'Point the camera at the cards on the table.'),
      ) +
      '</span>';
    return;
  }
  const owned = known.filter((c) => c.owned).length;
  const sums = {};
  for (const c of known) if (c.amount && c.currency) sums[c.currency] = (sums[c.currency] || 0) + c.amount;
  const total = Object.entries(sums)
    .map(([cur, v]) => new Intl.NumberFormat(state.lang === 'cs' ? 'cs-CZ' : 'en-US', { style: 'currency', currency: cur, maximumFractionDigits: v < 10 ? 2 : 0 }).format(v))
    .join(' + ');
  r.bar.innerHTML =
    '<span><b>' +
    f(shown.length) +
    '</b> ' +
    e(plural(shown.length, ['karta', 'karty', 'karet'], ['card', 'cards'])) +
    '</span>' +
    (known.length ? '<span class="chip">' + icon('check', 14) + f(owned) + ' ' + e(t('máš', 'owned')) + '</span><span class="chip">' + icon('plus', 14) + f(known.length - owned) + ' ' + e(t('chybí', 'missing')) + '</span>' : '') +
    (total ? '<span>≈ <b>' + e(total) + '</b></span>' : '') +
    (!r.member && serverMatch === false ? '<span>' + e(t('Karty pozná AI pro přihlášené sběratele.', 'Signed-in collectors get the cards identified by AI.')) + '</span>' : '') +
    (r.paused ? '<span>' + e(t('Limit rozpoznávání, chvíli počkej.', 'Recognition limit reached, wait a moment.')) + '</span>' : '');
}

const fmtPrice = (p) =>
  new Intl.NumberFormat(state.lang === 'cs' ? 'cs-CZ' : 'en-US', { style: 'currency', currency: p.currency, maximumFractionDigits: p.amount < 10 ? 2 : 0 }).format(p.amount);

/* ---------- Image helpers ---------- */
function grab(video, maxW) {
  const s = Math.min(1, maxW / video.videoWidth);
  const c = document.createElement('canvas');
  c.width = Math.round(video.videoWidth * s);
  c.height = Math.round(video.videoHeight * s);
  c.getContext('2d', { willReadFrequently: true }).drawImage(video, 0, 0, c.width, c.height);
  return c;
}
const centre = (pts) => [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length];

/** The card cut out of the full-resolution frame and turned upright (portrait, 600 × 825). */
function rectify(video, rect) {
  const vw = video.videoWidth,
    vh = video.videoHeight;
  let { cx, cy, w, h, angle } = rect;
  // Portrait: the long side vertical.
  if (w * vw > h * vh) [w, h, angle] = [h, w, angle + Math.PI / 2];
  const out = document.createElement('canvas');
  out.width = 600;
  out.height = 825;
  const ctx = out.getContext('2d');
  const sx = out.width / (w * vw),
    sy = out.height / (h * vh);
  ctx.translate(out.width / 2, out.height / 2);
  ctx.scale(sx, sy);
  ctx.rotate(-angle);
  ctx.translate(-cx * vw, -cy * vh);
  ctx.drawImage(video, 0, 0);
  return out;
}

/**
 * Card outlines in a small frame: gradient edges, everything enclosed by edges (not reachable
 * from the frame border) grouped into shapes, and each shape tested for a card-like rectangle
 * (side ratio near 63 : 88, well filled). Returns corners in 0–1 frame coordinates.
 */
export function detectCards(img) {
  const { width: w, height: h, data } = img;
  const n = w * h;
  let g = new Float32Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) g[i] = 0.299 * data[j] + 0.587 * data[j + 1] + 0.114 * data[j + 2];
  g = blur(blur(g, w, h), w, h);
  const mag = new Float32Array(n);
  const hist = new Uint32Array(256);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const gx = g[i - w + 1] + 2 * g[i + 1] + g[i + w + 1] - g[i - w - 1] - 2 * g[i - 1] - g[i + w - 1];
      const gy = g[i + w - 1] + 2 * g[i + w] + g[i + w + 1] - g[i - w - 1] - 2 * g[i - w] - g[i - w + 1];
      const m = Math.min(255, (Math.abs(gx) + Math.abs(gy)) / 4);
      mag[i] = m;
      hist[m | 0]++;
    }
  // Edges: the strongest 14 % of gradients, but never faint noise.
  let acc = 0,
    thr = 255;
  while (thr > 0 && acc < n * 0.14) acc += hist[thr--];
  thr = Math.max(thr, 10);
  // Second cue: colour far from the table. The table colour is the median of the frame border.
  const ring = [];
  for (let x = 0; x < w; x += 2) ring.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y += 2) ring.push(y * w, y * w + w - 1);
  const med = (k) => {
    const v = ring.map((i) => data[i * 4 + k]).sort((a, b) => a - b);
    return v[v.length >> 1];
  };
  const [br, bg, bb] = [med(0), med(1), med(2)];
  let edge = new Uint8Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const dr = data[j] - br,
      dg = data[j + 1] - bg,
      db = data[j + 2] - bb;
    edge[i] = mag[i] > thr || dr * dr + dg * dg + db * db > 2200 ? 1 : 0;
  }
  edge = dilate(edge, w, h);
  // Flood the background from the border; whatever it cannot reach is enclosed by an outline.
  const outside = new Uint8Array(n);
  const stack = new Int32Array(n);
  let sp = 0;
  const push = (i) => {
    if (!outside[i] && !edge[i]) (outside[i] = 1), (stack[sp++] = i);
  };
  for (let x = 0; x < w; x++) push(x), push((h - 1) * w + x);
  for (let y = 0; y < h; y++) push(y * w), push(y * w + w - 1);
  while (sp) {
    const i = stack[--sp];
    const x = i % w;
    if (x > 0) push(i - 1);
    if (x < w - 1) push(i + 1);
    if (i >= w) push(i - w);
    if (i < n - w) push(i + w);
  }
  // Shapes: connected groups of enclosed pixels. Shrinking them by a few pixels first separates
  // cards that lie close together (shadows and edges bridge the gap); the size is added back.
  const shrink = 3;
  let inside = new Uint8Array(n);
  for (let i = 0; i < n; i++) inside[i] = outside[i] ? 0 : 1;
  for (let k = 0; k < shrink; k++) inside = erode(inside, w, h);
  const seen = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (!inside[i]) seen[i] = 1;
  const out = [];
  const minArea = n * 0.012;
  for (let s = 0; s < n; s++) {
    if (seen[s]) continue;
    let count = 0;
    const border = [];
    sp = 0;
    stack[sp++] = s;
    seen[s] = 1;
    while (sp) {
      const i = stack[--sp];
      count++;
      const x = i % w,
        y = (i / w) | 0;
      let edgeOfShape = x === 0 || y === 0 || x === w - 1 || y === h - 1;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i >= w ? i - w : -1, i < n - w ? i + w : -1]) {
        if (j < 0) continue;
        if (!inside[j]) edgeOfShape = true;
        else if (!seen[j]) (seen[j] = 1), (stack[sp++] = j);
      }
      if (edgeOfShape) border.push([x, y]);
    }
    if (count < minArea || count > n * 0.85 || border.length < 8) continue;
    const r = minRect(hull(border), shrink);
    if (!r) continue;
    const ratio = Math.min(r.w, r.h) / Math.max(r.w, r.h);
    const fill = count / r.core;
    if (ratio < 0.6 || ratio > 0.84 || fill < 0.78) continue;
    out.push({
      corners: r.corners.map(([x, y]) => [x / w, y / h]),
      rect: { cx: r.cx / w, cy: r.cy / h, w: r.w / w, h: r.h / h, angle: r.angle },
      size: Math.max(r.w / w, r.h / h),
    });
  }
  return out;
}
function blur(src, w, h) {
  const out = new Float32Array(src.length);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let s = 0,
        c = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx,
            yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          s += src[yy * w + xx];
          c++;
        }
      out[y * w + x] = s / c;
    }
  return out;
}
function dilate(src, w, h) {
  const out = new Uint8Array(src.length);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (!src[y * w + x]) continue;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx,
            yy = y + dy;
          if (xx >= 0 && yy >= 0 && xx < w && yy < h) out[yy * w + xx] = 1;
        }
    }
  return out;
}
/** Convex hull (monotone chain). */
function hull(points) {
  const p = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower = [],
    upper = [];
  for (const q of p) {
    while (lower.length >= 2 && cross(lower.at(-2), lower.at(-1), q) <= 0) lower.pop();
    lower.push(q);
  }
  for (const q of p.reverse()) {
    while (upper.length >= 2 && cross(upper.at(-2), upper.at(-1), q) <= 0) upper.pop();
    upper.push(q);
  }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}
function erode(src, w, h) {
  const out = new Uint8Array(src.length);
  for (let y = 1; y < h - 1; y++)
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      out[i] = src[i] && src[i - 1] && src[i + 1] && src[i - w] && src[i + w] ? 1 : 0;
    }
  return out;
}
/** Smallest rectangle around a convex hull (one side lies on a hull edge), grown by pad px. */
function minRect(hp, pad = 0) {
  if (hp.length < 3) return null;
  let best = null;
  for (let i = 0; i < hp.length; i++) {
    const a = hp[i],
      b = hp[(i + 1) % hp.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (!len) continue;
    const ux = (b[0] - a[0]) / len,
      uy = (b[1] - a[1]) / len;
    let minU = Infinity,
      maxU = -Infinity,
      minV = Infinity,
      maxV = -Infinity;
    for (const p of hp) {
      const u = p[0] * ux + p[1] * uy,
        v = -p[0] * uy + p[1] * ux;
      if (u < minU) minU = u;
      if (u > maxU) maxU = u;
      if (v < minV) minV = v;
      if (v > maxV) maxV = v;
    }
    const area = (maxU - minU) * (maxV - minV);
    if (!best || area < best.area) best = { area, ux, uy, minU, maxU, minV, maxV };
  }
  let { ux, uy, minU, maxU, minV, maxV } = best;
  (minU -= pad), (maxU += pad), (minV -= pad), (maxV += pad);
  const pt = (u, v) => [u * ux - v * uy, u * uy + v * ux];
  const corners = [pt(minU, minV), pt(maxU, minV), pt(maxU, maxV), pt(minU, maxV)];
  const [cx, cy] = pt((minU + maxU) / 2, (minV + maxV) / 2);
  return { corners, cx, cy, w: maxU - minU, h: maxV - minV, angle: Math.atan2(uy, ux), core: best.area };
}
