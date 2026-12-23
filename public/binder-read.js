// Reading of whole pages for the binder scanner (binder-scan.js): finds every card in a photo or in
// a recording of a scrolled web page, cuts the cards out and has them recognised in batches.
// The page layout and the stitching are pure functions in card-pages.js.
import { t, api } from './ui.js';
import { ensureLocalDetector, detectOnDevice, portraitQuad, warpQuad, detWorker, askWorker } from './scan-detect.js';
import { layoutCards, turnPage, suggestBySet, ScrollTrack, mergeSheet, sheetPages } from './card-pages.js';

// A still photo is searched at 960 px with the detector fine-tuned for small cards: on 28 real binder
// pages it found every card (295 of 295) where the server's detector at 1280 px found 280.
const SIDE = 960;
const CONF = 0.28;
const BATCH = 12; // the service takes up to 12 crops at once (deploy/scan-service MAX_QUADS)
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

const b64 = (blob) =>
  new Promise((ok, no) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => no(r.error);
    r.readAsDataURL(blob);
  });
const plain = (url) => (url ? url.split(',')[1] : null);

/** Finds and cuts cards of one picture, in the detector's worker when it runs, on the page otherwise. */
class Eye {
  async open(canvas) {
    this.canvas = canvas;
    this.frame = null;
    const det = detWorker();
    for (let i = 0; i < 150 && det.state === 'loading'; i++) await wait(200);
    if (det.state === 'ready') {
      const bitmap = await createImageBitmap(canvas);
      const r = await askWorker({ type: 'detect', bitmap, conf: CONF, side: SIDE }, [bitmap], 45000);
      if (r.quads) {
        this.frame = r.id;
        return r.quads.map((q) => ({ corners: q.corners, score: q.score }));
      }
    }
    if (await ensureLocalDetector()) {
      const q = await detectOnDevice(canvas, canvas.width, canvas.height, CONF, SIDE);
      if (q) return q.map((x) => ({ corners: x.corners, score: x.score }));
    }
    return null;
  }
  /** corners[] → [{ thumb (data URL, 256 px wide), num (base64, 640 px wide) } | null] */
  async cut(list) {
    if (!list.length) return [];
    if (this.frame) {
      const r = await askWorker({ type: 'crop', frame: this.frame, items: list.map((corners) => ({ corners })) }, [], 90000);
      if (r.items) return Promise.all(r.items.map(async (x) => (x ? { thumb: await b64(x.fast), num: x.num ? plain(await b64(x.num)) : null } : null)));
    }
    return list.map((corners) => {
      const q = portraitQuad(corners, this.canvas.width, this.canvas.height);
      const fast = warpQuad(this.canvas, q, 256, 358),
        num = fast && warpQuad(this.canvas, q, 640, 890);
      return fast ? { thumb: fast.toDataURL('image/jpeg', 0.8), num: num ? plain(num.toDataURL('image/jpeg', 0.86)) : null } : null;
    });
  }
}

/** The server's detector, for a browser that cannot run the one on the device (Pokémon only). */
async function serverQuads(canvas) {
  const k = Math.min(1, 1280 / Math.max(canvas.width, canvas.height));
  const small = document.createElement('canvas');
  small.width = Math.round(canvas.width * k);
  small.height = Math.round(canvas.height * k);
  small.getContext('2d').drawImage(canvas, 0, 0, small.width, small.height);
  const res = await api('scan-frame', { image: plain(small.toDataURL('image/jpeg', 0.82)) }, { timeout: 12000 });
  return (res.cards || []).map((c) => ({ corners: c.corners, score: c.score }));
}

/** A whole collection is many requests: when the service is busy or the limit is reached, wait and go on. */
async function patient(run, alive) {
  for (let i = 0; ; i++) {
    try {
      return await run();
    } catch (err) {
      const soon = err?.status === 429 || ['scan_busy', 'timeout'].includes(err?.message);
      if (!alive() || !soon || i > 7) throw err;
      await wait(Math.min(60000, 2000 * 2 ** i));
    }
  }
}

/**
 * crops: [{ thumb, num }] → the answer for each: { status, card, candidates, flipped }.
 *   certain  the picture is unmistakable, or the printed number confirmed it
 *   check    a good guess (a reprint, a number that cannot be read)
 *   unknown  no card of this collection's catalogue
 */
export async function recognise(crops, { alive = () => true, progress = () => {} } = {}) {
  const out = crops.map(() => ({ status: 'unknown', card: null, candidates: [], flipped: false }));
  const ids = crops.map((_, i) => i).filter((i) => crops[i]?.thumb);
  const number = [];
  let done = 0;
  for (let i = 0; i < ids.length && alive(); i += BATCH) {
    const part = ids.slice(i, i + BATCH);
    const res = await patient(() => api('scan-match', { crops: part.map((k) => plain(crops[k].thumb)) }, { timeout: 40000 }), alive);
    part.forEach((k, j) => {
      const m = res.results?.[j];
      if (!m?.candidates?.length) return;
      out[k] = { status: m.status === 'certain' ? 'certain' : 'check', card: m.card || m.candidates[0].id, candidates: m.candidates, flipped: !!m.flipped };
      if (m.status !== 'certain' && m.need_number !== false && m.sims?.length && crops[k].num) number.push([k, m.sims]);
    });
    progress((done += part.length), ids.length);
  }
  // Reprints: the printed number decides. Two at a time, so that others get their turn.
  const next = async () => {
    for (let job; alive() && (job = number.shift()); ) {
      const [k, sims] = job;
      const r = await patient(() => api('scan-match', { image: crops[k].num, numberOnly: true, candidates: sims, flipped: out[k].flipped }, { timeout: 25000 }), alive).catch(() => null);
      if (r?.card && r.candidates?.length) out[k] = { ...out[k], status: r.status === 'certain' ? 'certain' : 'check', card: r.card, candidates: r.candidates };
    }
  };
  await Promise.all([next(), next()]);
  return out;
}

const toPocket = (cell, crop, m, { guess = false } = {}) => ({
  uid: crypto.randomUUID(),
  row: cell.row,
  col: cell.col,
  // The detector saw no card in this pocket: only a sure match says otherwise, a mere resemblance
  // is the plastic of an empty pocket (its candidates stay on offer in the pocket's sheet).
  status: guess && m.status !== 'certain' ? 'empty' : m.status,
  card: m.candidates.find((c) => c.id === m.card) || m.candidates[0] || null,
  candidates: m.candidates.slice(0, 12),
  thumb: crop?.thumb || '',
  flipped: m.flipped,
  suggested: false,
});

/** Turns an upside-down page round and lets the sure cards of the page suggest the set of its reprints. */
function finish(page) {
  const known = page.cells.filter((p) => p.card);
  if (page.regular !== false && known.length > 2 && known.filter((p) => p.flipped).length > known.length / 2) page = turnPage(page);
  const cells = page.cells;
  for (const [i, id] of suggestBySet(cells.map((p) => ({ status: p.status, card: p.card?.id, candidates: p.candidates })))) {
    cells[i].card = cells[i].candidates.find((c) => c.id === id);
    cells[i].suggested = true;
  }
  return { rows: page.rows, cols: page.cols, regular: page.regular !== false, pockets: cells };
}

/** One photo → its binder pages (an open binder gives two): [{ rows, cols, pockets }]. */
export async function readPhoto(canvas, { alive = () => true, progress = () => {} } = {}) {
  const eye = new Eye();
  progress(t('Hledám karty…', 'Finding cards…'));
  let quads = await eye.open(canvas);
  if (!quads) quads = await serverQuads(canvas).catch(() => []);
  if (!quads.length || !alive()) return [];
  const pages = layoutCards(quads, canvas.width / canvas.height);
  const cells = pages.flatMap((p) => p.cells);
  const crops = await eye.cut(cells.map((c) => c.card?.corners || c.corners.map(([x, y]) => [Math.min(1, Math.max(0, x)), Math.min(1, Math.max(0, y))])));
  if (!alive()) return [];
  const say = (n, all) => progress(t('Rozpoznávám {0} z {1}…', 'Identifying {0} of {1}…', [n, all]));
  say(0, cells.length);
  const found = await recognise(crops, { alive, progress: say });
  let k = 0;
  return pages.map((p) => finish({ ...p, cells: p.cells.map((c) => (k++, toPocket(c, crops[k - 1], found[k - 1], { guess: !c.card }))) }));
}

/* ---------- Recording of a scrolled web page ---------- */

const GREY_W = 96;
function greyOf(video, small) {
  const h = Math.round((GREY_W * video.videoHeight) / video.videoWidth);
  // Tall enough to follow the scroll to about half a per cent of the frame, small enough to be quick.
  const H = Math.min(260, Math.max(200, h));
  if (small.width !== GREY_W || small.height !== H) (small.width = GREY_W), (small.height = H);
  const ctx = small.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(video, 0, 0, GREY_W, H);
  const d = ctx.getImageData(0, 0, GREY_W, H).data;
  const g = new Uint8Array(GREY_W * H);
  for (let i = 0; i < g.length; i++) g[i] = (d[i * 4] * 77 + d[i * 4 + 1] * 150 + d[i * 4 + 2] * 29) >> 8;
  return { g, h: H };
}

const LONGEST = 1200; // seconds

/** Plays the recording at double speed and hands over its frames; false when the browser will not play it. */
function play(video, every, each, alive) {
  return new Promise((ok, no) => {
    let last = -1,
      idle = 0,
      back = -1,
      over = false;
    const end = (value) => {
      if (over) return;
      over = true;
      clearInterval(watch);
      video.pause();
      ok(value);
    };
    // Nothing for ten seconds: a hidden page or a browser that does not play in the background.
    const watch = setInterval(() => {
      if (!alive()) return end(true);
      if (++idle <= 20 || document.hidden) return;
      if (last < 0) return end(false);
      over = true;
      clearInterval(watch);
      no(new Error('invalid_video'));
    }, 500);
    video.addEventListener('ended', () => end(true), { once: true });
    video.playbackRate = 2;
    const frame = async (_, meta) => {
      if (over) return;
      idle = 0;
      try {
        const gap = meta.mediaTime - last;
        if (last >= 0 && gap > every * 2 && back !== last) {
          // A busy device skipped frames: go back once and play that part slowly.
          back = last;
          video.playbackRate = 1;
          video.currentTime = last + every * 0.7;
        } else if (gap >= every * 0.6 || last < 0) {
          last = meta.mediaTime;
          const work = each(video);
          if (work) {
            video.pause();
            const alone = setInterval(() => (idle = 0), 400);
            await work.finally(() => clearInterval(alone));
          }
        }
        if (video.ended || last > LONGEST) return end(true);
        video.requestVideoFrameCallback(frame);
        if (video.paused) await video.play();
      } catch (err) {
        if (over) return;
        over = true;
        clearInterval(watch);
        no(err);
      }
    };
    video.requestVideoFrameCallback(frame);
    video.play().catch(() => end(false));
  });
}

/** Calls each(video) for frames of a recording about `every` seconds apart; when it answers with a promise, waits for it. */
async function frames(blob, every, each, alive) {
  const video = document.createElement('video');
  video.muted = video.playsInline = true;
  video.preload = 'auto';
  video.style.cssText = 'position:fixed;width:2px;height:2px;opacity:0;pointer-events:none';
  const url = URL.createObjectURL(blob);
  document.body.append(video);
  const event = (name, ms) =>
    new Promise((ok, no) => {
      const off = () => (clearTimeout(timer), video.removeEventListener(name, good), video.removeEventListener('error', bad));
      const good = () => (off(), ok(true)),
        bad = () => (off(), no(new Error('invalid_video')));
      const timer = setTimeout(() => (off(), ok(false)), ms);
      video.addEventListener(name, good);
      video.addEventListener('error', bad);
    });
  try {
    video.src = url;
    if (video.readyState < 2 && !(await event('loadeddata', 20000))) throw new Error('invalid_video');
    if (!video.videoWidth) throw new Error('invalid_video');
    // Playing is many times faster than jumping from frame to frame; it stops while cards are read.
    if (video.requestVideoFrameCallback && (await play(video, every, each, alive))) return;
    if (!Number.isFinite(video.duration)) {
      // A recording made in the browser does not know its length until it has been read to the end.
      video.currentTime = 1e7;
      await event('seeked', 8000);
    }
    const length = Number.isFinite(video.duration) ? Math.min(video.duration, LONGEST) : 0;
    if (!length) throw new Error('invalid_video');
    for (let at = 0; at < length && alive(); at += every) {
      const seen = event('seeked', 6000);
      video.currentTime = Math.min(at + 0.001, length);
      await seen;
      await each(video);
    }
  } finally {
    video.removeAttribute('src');
    video.load();
    video.remove();
    URL.revokeObjectURL(url);
  }
}

/**
 * A recording of a web page being scrolled → pages of cards, each card once.
 * Answers { pages, cards, jumps }; jumps counts the places where the scroll was too fast to follow.
 */
export async function readRecording(blob, { alive = () => true, progress = () => {} } = {}) {
  const track = new ScrollTrack();
  const small = document.createElement('canvas'),
    full = document.createElement('canvas');
  const sheets = [];
  const eye = new Eye();
  const look = async (at) => {
    const quads = await eye.open(full);
    if (!quads?.length) return;
    const cut = mergeSheet((sheets[at.segment] ||= []), quads, at, full.width / full.height);
    const crops = await eye.cut(cut.map((s) => s.card.corners));
    cut.forEach((s, i) => (s.crop = crops[i]));
    progress(t('Procházím záznam, karet: {0}', 'Going through the recording, cards: {0}', [sheets.reduce((n, x) => n + (x?.length || 0), 0)]));
  };
  await frames(
    blob,
    0.2,
    (video) => {
      const { g, h } = greyOf(video, small);
      const at = track.add(g, GREY_W, h);
      if (!at.key) return null;
      // The frame is copied at once: the recording may move on before the detector gets to it.
      full.width = video.videoWidth;
      full.height = video.videoHeight;
      full.getContext('2d', { willReadFrequently: true }).drawImage(video, 0, 0);
      return look(at);
    },
    alive,
  );
  const pages = sheets.filter(Boolean).flatMap((s) => sheetPages(s));
  const cells = pages.flatMap((p) => p.cells);
  if (!alive() || !cells.length) return { pages: [], cards: 0, jumps: track.lost };
  const crops = cells.map((c) => c.card.crop);
  const found = await recognise(crops, { alive, progress: (n, all) => progress(t('Rozpoznávám {0} z {1}…', 'Identifying {0} of {1}…', [n, all])) });
  let k = 0;
  return {
    pages: pages.map((p) =>
      finish({
        ...p,
        cells: p.cells.map((c) => {
          const pocket = toPocket(c, crops[k], found[k++]);
          // A card that never came whole into the recording is worth a look even when it was recognised.
          if (c.card.off > 0.12 && pocket.status === 'certain') pocket.status = 'check';
          return pocket;
        }),
      }),
    ),
    cards: cells.length,
    jumps: track.lost,
  };
}

/* ---------- Automatic shutter ---------- */

/**
 * Watches the camera while the collector turns the pages: when the picture has been still for a
 * moment, is not the page taken last and shows several cards, shoot() is called.
 */
export function autoShutter(video, { shoot, enabled = () => true, signal }) {
  const c = document.createElement('canvas');
  c.width = 24;
  c.height = 32;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  let prev = null,
    taken = null,
    still = 0,
    pause = 0,
    busy = false;
  const look = () => {
    ctx.drawImage(video, 0, 0, 24, 32);
    const d = ctx.getImageData(0, 0, 24, 32).data;
    return Uint8Array.from({ length: 768 }, (_, i) => (d[i * 4] * 77 + d[i * 4 + 1] * 150 + d[i * 4 + 2] * 29) >> 8);
  };
  const diff = (a, b) => (a && b ? a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length : 255);
  const timer = setInterval(async () => {
    if (busy || document.hidden || !video.videoWidth || video.paused || !enabled()) return;
    const now = look();
    still = diff(prev, now) < 5 ? still + 1 : 0;
    prev = now;
    if (still < 3 || Date.now() < pause || diff(taken, now) < 12) return;
    busy = true;
    try {
      const det = detWorker();
      if (det.state === 'failed') return clearInterval(timer);
      if (det.state !== 'ready') return;
      const bitmap = await createImageBitmap(video);
      const r = await askWorker({ type: 'detect', bitmap, conf: 0.35, side: 640 }, [bitmap], 8000);
      if (signal.aborted) return;
      if ((r.quads?.length || 0) >= 4) {
        taken = now;
        still = 0;
        shoot();
      } else pause = Date.now() + 700;
    } finally {
      busy = false;
    }
  }, 250);
  signal.addEventListener('abort', () => clearInterval(timer), { once: true });
  // A photo taken by hand counts too, so the same page is not taken again by itself.
  return { mark: () => (taken = prev || look()) };
}
