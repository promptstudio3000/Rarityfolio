// AI grading G2 · guided capture with the live camera (design/GRADING-AI.md, kap. 5.2 a 5.3).
// Full-screen camera over the page, one step at a time (front, back, angled shots). Every
// ~150 ms a small frame is checked: card found, close enough for 20 px/mm, held parallel (or
// tilted over the asked axis), no clipped highlights, steady. When everything holds for a
// moment the photo is taken in full resolution (ImageCapture where the browser has it, else the
// full video frame) and handed to the caller, who measures it and says whether it is usable.
// The scanner's camera (public/camera.js) is separate; this one stops when it closes.
import { t, e, icon } from './ui.js';
import { coarseQuad, lineQuad, edgeMap, CARD_MM } from './v2-grade-cv.js';

const SMALL = 420; // px, longer side of the frame the live checks use
const LIVE = { ppm: 20, keystone: 0.05, tilt: 0.06, glare: 0.02, dark: 45, steady: 0.012, hold: 700 };

export const cameraSupported = () => !!navigator.mediaDevices?.getUserMedia && window.isSecureContext !== false;

/**
 * Opens the wizard. steps: [{ key, kind: 'flat'|'tilt', axis, title, hint, optional }];
 * shoot(step, blob) → Promise<{ ok, issues: [text] }> measures the photo; done() when the last
 * step is accepted or the user closes. `fallback(step)` opens the system camera instead.
 */
export function openWizard({ steps, start = 0, shoot, done, fallback }) {
  const ui = document.createElement('div');
  ui.className = 'gc-cam';
  ui.setAttribute('role', 'dialog');
  ui.setAttribute('aria-modal', 'true');
  ui.innerHTML =
    '<video class="gc-cam-video" autoplay playsinline muted></video><svg class="gc-cam-svg" preserveAspectRatio="xMidYMid slice" aria-hidden="true"></svg>' +
    '<div class="gc-cam-top"><div class="gc-cam-steps"></div><button type="button" class="icon-btn gc-cam-close" aria-label="' +
    e(t('Zavřít fotoaparát', 'Close the camera')) +
    '">' +
    icon('x', 22) +
    '</button></div><div class="gc-cam-bottom"><p class="gc-cam-hint" aria-live="polite"></p><div class="gc-cam-checks"></div>' +
    '<div class="gc-cam-actions"><button type="button" class="btn btn-ghost btn-sm gc-cam-zoom" hidden>2×</button>' +
    '<button type="button" class="gc-cam-shutter" aria-label="' +
    e(t('Vyfotit', 'Take photo')) +
    '"><span></span></button><button type="button" class="btn btn-ghost btn-sm gc-cam-skip" hidden>' +
    e(t('Přeskočit', 'Skip')) +
    '</button></div><button type="button" class="gc-cam-fallback">' +
    e(t('Použít systémový fotoaparát', 'Use the system camera')) +
    '</button></div><div class="gc-cam-busy" hidden><span class="spinner"></span><b></b></div>';
  document.body.append(ui);
  document.documentElement.classList.add('gc-cam-open');
  const $ = (s) => ui.querySelector(s);
  const video = $('video'),
    svg = $('svg');
  const st = { i: start, stream: null, track: null, capture: null, timer: 0, closed: false, busy: false, history: [], okSince: 0, zoom: 1, live: null, lines: 0 };
  globalThis.__gcCam = st; // for the browser checks

  const step = () => steps[st.i];
  const close = (finished = false) => {
    if (st.closed) return;
    st.closed = true;
    clearTimeout(st.timer);
    st.stream?.getTracks().forEach((tr) => tr.stop());
    ui.remove();
    document.documentElement.classList.remove('gc-cam-open');
    removeEventListener('hashchange', onHash);
    done?.(finished);
  };
  const onHash = () => close(false);
  addEventListener('hashchange', onHash);
  $('.gc-cam-close').addEventListener('click', () => close(false));
  $('.gc-cam-fallback').addEventListener('click', () => {
    const s = step();
    close(false);
    fallback?.(s);
  });
  $('.gc-cam-skip').addEventListener('click', () => next());
  $('.gc-cam-shutter').addEventListener('click', () => take());
  $('.gc-cam-zoom').addEventListener('click', async () => {
    st.zoom = st.zoom > 1 ? 1 : 2;
    try {
      await st.track.applyConstraints({ advanced: [{ zoom: st.zoom }] });
    } catch {
      /* zoom not applied: keep going */
    }
    $('.gc-cam-zoom').classList.toggle('is-on', st.zoom > 1);
  });

  const paintStep = () => {
    const s = step();
    $('.gc-cam-steps').innerHTML = steps
      .map((x, k) => '<span class="' + (k === st.i ? 'is-now' : k < st.i ? 'is-done' : '') + '">' + (k < st.i ? icon('check', 12) : '') + e(x.title) + '</span>')
      .join('');
    $('.gc-cam-hint').textContent = s.hint;
    $('.gc-cam-skip').hidden = !s.optional;
    st.history = [];
    st.okSince = 0;
  };
  const next = () => {
    if (st.i >= steps.length - 1) return close(true);
    st.i++;
    paintStep();
  };

  /* ---------- Camera ---------- */
  (async () => {
    try {
      st.stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } },
      });
    } catch (err) {
      $('.gc-cam-hint').textContent = t('Fotoaparát není dostupný. Použij systémový fotoaparát nebo nahraj fotku.', 'The camera is not available. Use the system camera or upload a photo.');
      console.warn(err);
      return;
    }
    if (st.closed) return st.stream.getTracks().forEach((tr) => tr.stop());
    st.track = st.stream.getVideoTracks()[0];
    video.srcObject = st.stream;
    await video.play().catch(() => {});
    if ('ImageCapture' in window) {
      try {
        st.capture = new ImageCapture(st.track);
        const caps = await st.capture.getPhotoCapabilities();
        st.photoWidth = caps.imageWidth?.max || 0;
        st.photoHeight = caps.imageHeight?.max || 0;
      } catch {
        st.capture = null;
      }
    }
    const zoom = st.track.getCapabilities?.().zoom;
    if (zoom && zoom.max >= 2) $('.gc-cam-zoom').hidden = false;
    loop();
  })();
  paintStep();

  /* ---------- Live checks ---------- */
  const small = document.createElement('canvas');
  const sctx = small.getContext('2d', { willReadFrequently: true });
  function loop() {
    if (st.closed) return;
    st.timer = setTimeout(loop, 150);
    if (st.busy || !video.videoWidth) return;
    const vw = video.videoWidth,
      vh = video.videoHeight;
    const k = SMALL / Math.max(vw, vh);
    small.width = Math.round(vw * k);
    small.height = Math.round(vh * k);
    sctx.drawImage(video, 0, 0, small.width, small.height);
    const img = sctx.getImageData(0, 0, small.width, small.height);
    st.live = check(img, vw, vh);
    draw(st.live, vw, vh, k);
    if (st.live.ok) {
      st.okSince ||= performance.now();
      if (performance.now() - st.okSince > LIVE.hold) take();
    } else st.okSince = 0;
  }
  function check(img, vw, vh) {
    const s = step();
    const len = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
    let q = coarseQuad(img);
    const ratioDev = (c) => {
      const r = (len(c[0], c[1]) + len(c[3], c[2])) / (len(c[1], c[2]) + len(c[0], c[3]));
      return Math.abs(Math.min(r, 1 / r) / (CARD_MM.w / CARD_MM.h) - 1);
    };
    // Straight lines when the colour outline fails (busy background), every few frames: slower.
    if ((!q || q.touches || (s.kind === 'flat' && ratioDev(q.corners) > 0.12)) && st.lines++ % 3 === 0) q = lineQuad(img, edgeMap(img), { aspect: s.kind === 'flat' }) || q;
    const res = { quad: q?.corners || null, checks: [] };
    const add = (key, ok, label) => res.checks.push({ key, ok, label });
    if (!q) {
      add('card', false, t('Hledám kartu', 'Looking for the card'));
      res.ok = false;
      return res;
    }
    const c = q.corners;
    add('card', true, t('Karta', 'Card'));
    // Edges near the frame border: the card is cut off.
    const margin = 0.015 * Math.max(img.width, img.height);
    const inside = c.every(([x, y]) => x > margin && y > margin && x < img.width - margin && y < img.height - margin);
    add('whole', inside, inside ? t('Celá', 'Whole') : t('Oddal telefon', 'Move back'));
    // Resolution of the photo that will be taken.
    const capW = st.capture && st.photoWidth ? Math.max(st.photoWidth, st.photoHeight) : Math.max(vw, vh);
    const scale = capW / Math.max(img.width, img.height);
    const short = Math.min(len(c[0], c[1]), len(c[3], c[2]), len(c[1], c[2]), len(c[0], c[3])) * scale;
    const long = Math.max(len(c[0], c[1]), len(c[3], c[2]), len(c[1], c[2]), len(c[0], c[3])) * scale;
    const ppm = Math.min(short / CARD_MM.w, long / CARD_MM.h);
    const needPpm = s.kind === 'flat' ? LIVE.ppm : 12;
    add('near', ppm >= needPpm, ppm >= needPpm ? t('Detail', 'Detail') : t('Přibliž telefon', 'Move closer'));
    const kTB = Math.abs(len(c[0], c[1]) / len(c[3], c[2]) - 1),
      kLR = Math.abs(len(c[1], c[2]) / len(c[0], c[3]) - 1);
    if (s.kind === 'flat') {
      const flat = Math.max(kTB, kLR) <= LIVE.keystone;
      add('flat', flat, flat ? t('Rovně', 'Straight') : t('Drž telefon rovnoběžně', 'Hold the phone parallel'));
    } else {
      const want = s.axis === 'v' ? kLR : kTB;
      add('tilt', want >= LIVE.tilt, want >= LIVE.tilt ? t('Náklon', 'Tilt') : t('Nakloň víc', 'Tilt more'));
    }
    // Clipped highlights inside the card (bounding box of the outline, a good approximation).
    const xs = c.map((p) => p[0]),
      ys = c.map((p) => p[1]);
    const x0 = Math.max(0, Math.floor(Math.min(...xs))),
      x1 = Math.min(img.width - 1, Math.ceil(Math.max(...xs)));
    const y0 = Math.max(0, Math.floor(Math.min(...ys))),
      y1 = Math.min(img.height - 1, Math.ceil(Math.max(...ys)));
    let clip = 0,
      n = 0,
      lum = 0;
    for (let y = y0; y <= y1; y += 2)
      for (let x = x0; x <= x1; x += 2) {
        const i = (y * img.width + x) * 4;
        const d = img.data;
        n++;
        lum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
        if (Math.min(d[i], d[i + 1], d[i + 2]) >= 235 && Math.max(d[i], d[i + 1], d[i + 2]) >= 250) clip++;
      }
    const glare = n ? clip / n : 0;
    const glareOk = s.kind === 'flat' ? glare <= LIVE.glare : glare <= 0.15;
    add('glare', glareOk, glareOk ? t('Bez odlesku', 'No glare') : t('Odlesk – změň světlo', 'Glare – move the light'));
    const light = n ? lum / n : 0;
    if (light < LIVE.dark) add('light', false, t('Málo světla', 'Too dark'));
    // Steady: the outline barely moves over the last frames.
    st.history.push(c);
    if (st.history.length > 5) st.history.shift();
    const diag = Math.hypot(img.width, img.height);
    const moved = st.history.length < 4 ? 1 : Math.max(...st.history.map((h) => Math.max(...h.map((p, j) => Math.hypot(p[0] - c[j][0], p[1] - c[j][1]))))) / diag;
    add('steady', moved <= LIVE.steady, moved <= LIVE.steady ? t('Klid', 'Steady') : t('Drž v klidu', 'Hold still'));
    res.ok = res.checks.every((x) => x.ok);
    res.ppm = ppm;
    return res;
  }
  function draw(live, vw, vh, k) {
    svg.setAttribute('viewBox', '0 0 ' + vw + ' ' + vh);
    const s = step();
    // Guide: a card-shaped frame filling ~80 % of the shorter side (portrait card).
    const gh = Math.min(vh * 0.86, ((vw * 0.86) / CARD_MM.w) * CARD_MM.h),
      gw = (gh / CARD_MM.h) * CARD_MM.w;
    const guide =
      s.kind === 'flat'
        ? '<rect class="gc-cam-guide" x="' + (vw - gw) / 2 + '" y="' + (vh - gh) / 2 + '" width="' + gw + '" height="' + gh + '" rx="' + gw * 0.05 + '"/>'
        : '';
    const quad = live.quad
      ? '<polygon class="gc-cam-quad' + (live.ok ? ' is-ok' : '') + '" points="' + live.quad.map(([x, y]) => x / k + ',' + y / k).join(' ') + '"/>'
      : '';
    svg.innerHTML = guide + quad;
    $('.gc-cam-checks').innerHTML = live.checks.map((x) => '<span class="' + (x.ok ? 'is-ok' : '') + '">' + (x.ok ? icon('check', 12) : '') + e(x.label) + '</span>').join('');
  }

  /* ---------- Shot ---------- */
  async function grab() {
    if (st.capture) {
      try {
        const opts = st.photoWidth ? { imageWidth: st.photoWidth, imageHeight: st.photoHeight } : {};
        return await st.capture.takePhoto(opts);
      } catch {
        /* fall back to the video frame */
      }
    }
    const c = document.createElement('canvas');
    c.width = video.videoWidth;
    c.height = video.videoHeight;
    c.getContext('2d').drawImage(video, 0, 0);
    return new Promise((r) => c.toBlob(r, 'image/jpeg', 0.95));
  }
  async function take() {
    if (st.busy || st.closed || !st.stream) return;
    st.busy = true;
    st.okSince = 0;
    const busy = $('.gc-cam-busy');
    busy.querySelector('b').textContent = t('Fotím a měřím…', 'Taking and measuring…');
    busy.hidden = false;
    try {
      const blob = await grab();
      const r = await shoot(step(), blob);
      if (st.closed) return;
      if (r.ok) {
        ui.classList.add('is-flash');
        setTimeout(() => ui.classList.remove('is-flash'), 350);
        next();
      } else $('.gc-cam-hint').textContent = (r.issues?.length ? r.issues.join(' ') : t('Fotka se nepovedla.', 'The photo did not work.')) + ' ' + t('Zkus to znovu.', 'Try again.');
    } catch (err) {
      console.error(err);
      $('.gc-cam-hint').textContent = t('Fotku se nepodařilo pořídit. Zkus to znovu.', 'Could not take the photo. Try again.');
    } finally {
      busy.hidden = true;
      st.busy = false;
      st.history = [];
    }
  }
  return { close };
}
