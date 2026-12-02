// AI grading · the full-screen wizard (#centering), like the scanner: one step per screen and one
// clear instruction at a time. Preparation → front → check of the photo → back → check →
// angled shots (foil printings only) → grading → result with the likely grade, the four
// sub-grades in plain words and a rough value of the card in a slab.
// The live camera shows only a card-shaped frame that turns green, and one tip ("Přibliž
// telefon", "Drž v klidu…"); the detected outline and the checks are behind the eye button.
// Measuring, saving and the AI run in v2-grade-centering.js, whose eight-line editor is the
// "Detail měření" (#centering?detail=1). Both share its screen state.
import { state, t, e, icon, api, action, anchor, href, toast, money, photo, decSep } from './ui.js';
import {
  gradeSession,
  gradeState,
  wizardHref,
  takePhoto,
  save,
  buildAiInputs,
  localEstimate,
  isFoil,
  loadPreview,
  placeName,
  defectName,
  aiErrors,
  say,
  batchNext,
} from './v2-grade-centering.js';
import { cameraSupported, liveCheck, tipText, openCamera, LIVE, SMALL } from './v2-grade-capture.js';
import { CARD_MM } from './v2-grade-cv.js';
import { detWorker, askWorker } from './scan-detect.js';
import { potential } from './v2-grade-score.js';
import { gradingCalc } from './v2-grading-math.js';
import { gradedValues, slabOutlook, psaWord, round, eraInfo, soldSearchLinks } from './v2-grade-value.js';
import * as GV from './v2-grade-video.js';
import { identify, identHtml, bindIdentify } from './v2-grade-identify.js';
import { overlayHtml, drawOverlay, bindOverlay } from './v2-grade-overlay.js';

const STEPS = {
  front: { key: 'front', kind: 'flat', title: () => t('Přední strana', 'Front'), lead: () => t('Vyfoť přední stranu karty', 'Photograph the front') },
  back: { key: 'back', kind: 'flat', title: () => t('Zadní strana', 'Back'), lead: () => t('Otoč kartu a vyfoť zadní stranu', 'Turn the card over and photograph the back') },
  front_tilt_h: { key: 'front_tilt_h', kind: 'tilt', axis: 'h', title: () => t('Šikmo 1', 'Angled 1'), lead: () => t('Přední strana šikmo, kvůli škrábancům', 'The front at an angle, for scratches') },
  front_tilt_v: { key: 'front_tilt_v', kind: 'tilt', axis: 'v', title: () => t('Šikmo 2', 'Angled 2'), lead: () => t('Ještě jednou šikmo, z boku', 'Once more at an angle, from the side') },
};
const TILTS = ['front_tilt_h', 'front_tilt_v'];
/** Photos of this card: front and back, the angled shots unless the printing is known not to be foil. */
const flow = () => ['front', 'back', ...(isFoil() === false ? [] : TILTS)];
const done = (S, k) => (TILTS.includes(k) ? !!(S.tilts[k]?.canvas || S.tilts[k]?.preview) : !!S.sides[k]?.lines);

let S = null; // gradeState() while the wizard is open
let W = null; // S.wiz: { screen, step, review, phase, value, detail }
const C = { cam: null, opening: false, error: null, timer: 0, ctx: {}, okSince: 0, startedAt: 0, busy: false, shown: null, pending: null, pendingN: 0, live: null, darkSince: 0, torchByUser: null };
let lastOutside = null; // where the user came from, for the close button
// Saves run one after another: after every accepted photo (so a crash or a closed app keeps the
// work), before the grading, after edits on the result.
let saving = Promise.resolve();
function autosave() {
  const s = S;
  saving = saving
    .then(() => (s && (s.dirty || !s.reportId) && (s.sides.front?.lines || s.sides.back?.lines) ? save(null, true) : null))
    .catch(() => {});
  return saving;
}
if (typeof addEventListener === 'function')
  addEventListener('hashchange', (ev) => {
    const from = new URL(ev.oldURL || location.href).hash;
    if (!from.startsWith('#centering')) lastOutside = from || null;
    // the route re-renders; mountWizard starts the camera again when it is needed. Going back to
    // the scanner, it takes the stream over (no new camera prompt).
    stopCam(location.hash.startsWith('#scanner') || location.hash.startsWith('#centering'));
    GV.closeStream();
  });
if (typeof document !== 'undefined')
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stopCam();
      if (!GV.recording()) GV.closeStream();
    }
    else if (W?.screen === 'shoot' && S?.main?.isConnected) startCam();
  });

let detailPref = false;
// Automatic shutter by default: it fires only when the neural outline holds, the phone is parallel
// (or tilted as asked) and steady, and takes the sharpest of a short burst. The user can switch it off.
let autoPref = true;
try {
  detailPref = localStorage.getItem('poke-gw-detail') === '1';
  autoPref = localStorage.getItem('poke-gw-auto') !== '0';
} catch {}

/* ---------- View ---------- */
export async function wizardView(q) {
  S = await gradeSession(q);
  S.view = 'wizard';
  if (q.start) {
    // The Grading tab of the scanner: straight to the camera, the card is identified from the front.
    S.wiz = { screen: 'shoot', step: 'front' };
    history.replaceState(null, '', wizardHref());
  } else if (q.step && STEPS[q.step]) {
    S.wiz = { ...(S.wiz || {}), screen: 'shoot', step: q.step, review: null };
    // The step is taken over; a re-render (language switch) must not reopen it.
    history.replaceState(null, '', wizardHref());
  } else if (!S.wiz) {
    const has = S.ai?.score || S.sides.front?.lines || S.sides.back?.lines;
    // In a batch the user already knows the routine: the next card opens straight on the camera.
    S.wiz = { screen: has ? 'result' : S.batch ? 'shoot' : 'intro', step: 'front' };
  }
  W = S.wiz;
  W.detail ??= detailPref;
  W.auto ??= autoPref;
  return (
    '<h1 class="sr-only">' +
    e(t('AI grading', 'AI grading')) +
    '</h1><section class="gw" data-gw data-screen="' +
    e(W.screen) +
    '">' +
    '<div class="gw-top"><button type="button" class="icon-btn gw-close" data-gw-act="close" aria-label="' +
    e(t('Zavřít', 'Close')) +
    '">' +
    icon('x', 20) +
    '</button><div class="gw-progress" data-gw-progress></div><span class="gw-top-end" data-gw-top-end></span></div>' +
    '<div class="gw-corner-stack" data-gw-corner hidden></div>' +
    '<div class="gw-cam" aria-hidden="true"><video autoplay muted playsinline></video><svg class="gw-guide" preserveAspectRatio="xMidYMid slice"></svg><div class="gw-flash"></div></div>' +
    '<div class="gw-body" data-gw-body></div></section>'
  );
}

export function mountWizard(main) {
  S = gradeState();
  if (!S?.wiz) return;
  W = S.wiz;
  S.main = main;
  globalThis.__gcState = S; // for the browser checks
  globalThis.__gwCam = C;
  const root = main.querySelector('[data-gw]');
  root.addEventListener('click', onClick);
  root.querySelector('.gw-cam')?.addEventListener('click', () => {
    if (W?.screen === 'shoot' && C.cam?.refocus) {
      C.cam.refocus();
      toast(t('Doostřuji…', 'Refocusing…'));
    }
  });
  bindIdentify(root, () => S, updateIdent);
  bindOverlay(root, () => S, {
    repaint: () => {
      const box = S.main?.querySelector('[data-ov]');
      if (!box) return;
      box.outerHTML = overlayHtml(S);
      drawOverlay(S.main, S);
    },
    // New lines: recalculate estimate immediately on release, then save & refresh AI score cleanly.
    commit: async () => {
      S.dirty = true;
      const scrollY = window.scrollY;
      // Instant local estimate refresh so the top grade badge responds with 0 ms latency.
      if (W.screen === 'result') {
        const local = localEstimate();
        if (local && (!S.ai?.score || S.ai.status === 'local')) {
          S.ai = { ...(S.ai || {}), status: S.ai?.status || 'local', score: local };
        }
        paint();
        window.scrollTo(0, scrollY);
      }
      await autosave();
      if (S.ai?.score && S.reportId) {
        const fresh = await api('v2/grade-ai?report=' + S.reportId).catch(() => null);
        if (fresh) {
          S.ai = fresh;
          if (W.screen === 'result') {
            const y2 = window.scrollY;
            paint();
            window.scrollTo(0, y2);
          }
        }
      }
    },
  });
  root.addEventListener('change', (ev) => {
    const input = ev.target.closest('input[data-gw-file]');
    const file = input?.files?.[0];
    if (file) capture(file);
    if (input) input.value = '';
    const slot = ev.target.closest('input[data-gw-upload]');
    if (slot?.files?.[0]) uploadSlot(slot.dataset.gwUpload, slot.files[0]);
    if (slot) slot.value = '';
  });
  if (!S.aiQuota)
    api('v2/grade-ai-quota')
      .then((q) => (S.aiQuota = q))
      .catch(() => {});
  paint();
  // A saved report whose AI grading is still running: wait for it.
  if (W.screen === 'result' && ['queued', 'ai_running'].includes(S.ai?.status)) waitAi().then(paint);
}

/** The identification moved on: its block, the steps (foil is known now) and, on the result, the price. */
function updateIdent() {
  if (!S?.main?.isConnected) return;
  if (W.screen === 'result') {
    if (S.dirty && S.reportId) save(null, true).catch(() => {});
    return paint();
  }
  const box = S.main.querySelector('[data-gi-box]');
  if (box) box.innerHTML = identHtml(S);
  const root = S.main.querySelector('[data-gw]');
  if (root && W.screen !== 'shoot') paintProgress(root);
}

/* ---------- Painting ---------- */
function paint() {
  const root = S?.main?.querySelector('[data-gw]');
  if (!root?.isConnected) return;
  root.dataset.screen = W.screen;
  paintProgress(root);
  const body = root.querySelector('[data-gw-body]');
  const end = root.querySelector('[data-gw-top-end]');
  const corner = root.querySelector('[data-gw-corner]');
  end.innerHTML = '';
  if (corner) {
    corner.innerHTML = '';
    corner.hidden = true;
  }
  if (W.screen.startsWith('video')) {
    pauseLoop();
    paintVideo(root, body);
  } else if (W.screen === 'shoot') {
    body.innerHTML = shootHtml();
    end.innerHTML =
      '<button type="button" class="gw-chip' +
      (W.auto ? ' is-on' : '') +
      '" data-gw-act="auto" aria-pressed="' +
      !!W.auto +
      '" title="' +
      e(t('Automatická spoušť po zaměření', 'Auto shutter when aligned')) +
      '">' +
      e(W.auto ? t('Auto', 'Auto') : t('Manuál', 'Manual')) +
      '</button>';
    const cornerHtml =
      (C.cam?.cameras?.length > 1
        ? '<button type="button" class="gw-corner-btn gw-corner-pill" data-gw-act="lens" title="' +
          e(t('Přepnout zadní čočku (Makro / Hlavní)', 'Switch rear camera lens')) +
          '">' +
          icon('refresh', 16) +
          '<span>' +
          e(C.cam.lensName || t('Čočka', 'Lens')) +
          '</span></button>'
        : '') +
      (C.cam?.torchSupported
        ? '<button type="button" class="gw-corner-btn gw-torch' + (C.cam.torch ? ' is-on' : '') + '" data-gw-act="torch" aria-pressed="' + !!C.cam.torch + '" aria-label="' + e(t('Svítilna', 'Torch')) + '">' + icon('sun', 20) + '</button>'
        : '') +
      (C.cam?.zoom ? '<button type="button" class="gw-corner-btn' + (C.cam.zoom > 1 ? ' is-on' : '') + '" data-gw-act="zoom" aria-label="2×">2×</button>' : '');
    if (corner) {
      corner.innerHTML = cornerHtml;
      corner.hidden = !cornerHtml;
    }
    startCam();
  } else {
    pauseLoop();
    body.innerHTML = W.screen === 'review' ? reviewHtml() : W.screen === 'working' ? workingHtml() : W.screen === 'result' ? resultHtml() : introHtml();
    drawPhotos(body);
    if (W.screen === 'result') {
      drawOverlay(body, S);
      loadValue();
      animateResult(body);
    }
  }
  body.scrollTop = 0;
}

function paintProgress(root) {
  const box = root.querySelector('[data-gw-progress]');
  const steps = flow();
  if (W.screen.startsWith('video')) {
    box.innerHTML = '<span class="gw-progress-title">' + e(t('Video', 'Video')) + '</span><span class="gw-dots">' + steps.map(() => '<i class="is-done"></i>').join('') + '<i class="is-now"></i></span>';
    return;
  }
  if (W.screen === 'intro' || W.screen === 'result') {
    box.innerHTML = W.screen === 'result' ? '<span class="gw-progress-title">' + e(t('Výsledek', 'Result')) + '</span>' : '';
    return;
  }
  const at = W.screen === 'working' ? steps.length : Math.max(0, steps.indexOf(W.step));
  box.innerHTML =
    '<span class="gw-progress-title">' +
    e(W.screen === 'working' ? t('Hodnotím', 'Grading') : STEPS[W.step].title()) +
    '</span><span class="gw-dots">' +
    steps.map((k, i) => '<i class="' + (i < at || (i !== at && done(S, k)) ? 'is-done' : i === at ? 'is-now' : '') + '"></i>').join('') +
    '</span>';
}

/** Card art for the intro and the slab: the straightened front, the saved preview, or the catalogue image. */
function frontArt() {
  const sd = S.sides.front;
  if (sd?.canvas) return '<canvas data-gw-photo="front"></canvas>';
  if (sd?.preview) return '<img alt="" src="' + e(sd.preview) + '">';
  return S.card ? photo(S.card) : '<span class="gw-art-empty">' + icon('cards', 40) + '</span>';
}
function drawPhotos(box) {
  for (const cv of box.querySelectorAll('canvas[data-gw-photo]')) {
    const key = cv.dataset.gwPhoto;
    const src = TILTS.includes(key) ? S.tilts[key]?.canvas : cv.dataset.raw ? null : S.sides[key]?.canvas;
    const img = cv.dataset.raw ? S.sides[key]?.img : null;
    const w = src ? src.width : img?.naturalWidth,
      h = src ? src.height : img?.naturalHeight;
    if (!w) continue;
    const k = Math.min(1, 900 / h);
    cv.width = Math.round(w * k);
    cv.height = Math.round(h * k);
    cv.getContext('2d').drawImage(src || img, 0, 0, cv.width, cv.height);
  }
}

/* ---------- Intro ---------- */
function introHtml() {
  const c = S.card;
  const n = flow().length;
  const tips = [
    ['cards', t('Vyndej kartu z obalu', 'Take the card out of its sleeve')],
    ['layers', t('Polož ji na tmavou matnou podložku', 'Lay it on a dark matte mat')],
    ['sun', t('Hodně světla, ale bez blesku', 'Plenty of light, but no flash')],
  ];
  const measured = S.sides.front?.lines || S.sides.back?.lines;
  return (
    '<div class="gw-intro"><div class="gw-intro-art">' +
    frontArt() +
    '</div><h2>' +
    e(t('Ohodnotíme tvou kartu', 'Let’s grade your card')) +
    '</h2><p class="gw-lead">' +
    e(
      c
        ? c.name + ' · ' + t('{0} fotky, zabere to asi minutu.', '{0} photos, about a minute.', [n])
        : t('{0} fotky, zabere to asi minutu.', '{0} photos, about a minute.', [n]),
    ) +
    '</p><ul class="gw-tips">' +
    tips.map(([ic, text]) => '<li><span class="gw-tip-icon">' + icon(ic, 20) + '</span>' + e(text) + '</li>').join('') +
    '</ul><div class="gw-actions">' +
    '<button type="button" class="btn btn-white btn-lg btn-block" data-gw-act="start">' +
    icon('camera', 20) +
    '<span>' +
    e(t('Jdeme na to', 'Let’s go')) +
    '</span></button>' +
    (measured ? '<button type="button" class="btn btn-glass btn-block" data-gw-act="result">' + e(t('Zpět na výsledek', 'Back to the result')) + '</button>' : '') +
    '</div>' +
    (!c ? '<p class="gw-fine">' + e(t('Kartu poznám z první fotky, stejně jako skener. Pak ukážu i její cenu ve slabu.', 'I recognise the card from the first photo, like the scanner, and then show its slab value too.')) + '</p>' : '') +
    '</div>'
  );
}

/* ---------- Shooting ---------- */
function shootHtml() {
  const st = STEPS[W.step];
  const tilt = st.kind === 'tilt';
  const [main, sub] = tipText(C.shown || 'find', st);
  const fallback = !cameraSupported() || C.error;
  return (
    '<div class="gw-shoot' +
    (fallback ? ' is-fallback' : '') +
    '"><p class="gw-step-lead">' +
    e(st.lead()) +
    '</p>' +
    (fallback
      ? '<div class="gw-nocam"><b>' +
        e(t('Živý fotoaparát tu nejede', 'The live camera is not available')) +
        '</b><span>' +
        e(t('Vyfoť kartu fotoaparátem telefonu, nebo nahraj fotku. Zkontroluju ji stejně.', 'Take the photo with the phone camera, or upload one. I check it just the same.')) +
        '</span><label class="btn btn-white btn-lg btn-block">' +
        icon('camera', 20) +
        '<span>' +
        e(t('Vyfotit', 'Take photo')) +
        '</span><input type="file" accept="image/*" capture="environment" data-gw-file hidden></label></div>'
      : '<div class="gw-tip' +
        (C.shown === 'ok' || C.shown === 'steady' ? ' is-good' : C.shown && C.shown !== 'find' ? ' is-fix' : '') +
        '" data-gw-tip aria-live="polite"><span class="gw-tip-pict">' +
        pictogram(st) +
        '</span><span><b>' +
        e(main) +
        '</b><small>' +
        e(sub) +
        '</small></span></div>' +
        '<div class="gw-level" data-gw-level hidden><span class="gw-level-label" data-gw-level-label></span><span class="gw-level-bar"><i class="gw-level-zone" data-gw-level-zone></i><i class="gw-level-mark" data-gw-level-mark></i></span><b data-gw-level-value></b></div>') +
    '<div class="gw-controls"><label class="icon-btn gw-ctl" title="' +
    e(t('Nahrát fotku', 'Upload a photo')) +
    '">' +
    icon('image', 22) +
    '<span class="sr-only">' +
    e(t('Nahrát fotku', 'Upload a photo')) +
    '</span><input type="file" accept="image/*" data-gw-file hidden></label>' +
    (fallback
      ? '<span></span>'
      : '<button type="button" class="gw-shutter" data-gw-act="shutter" aria-label="' + e(t('Vyfotit', 'Take photo')) + '"><span></span></button>') +
    (tilt
      ? '<button type="button" class="btn btn-glass btn-sm gw-ctl-text" data-gw-act="skip">' + e(t('Přeskočit', 'Skip')) + '</button>'
      : W.step === 'back'
        ? '<button type="button" class="btn btn-glass btn-sm gw-ctl-text" data-gw-act="skip-back">' + e(t('Bez zadní strany', 'Skip back')) + '</button>'
        : fallback
          ? '<span></span>'
          : '<button type="button" class="icon-btn gw-ctl' +
            (W.detail ? ' is-on' : '') +
            '" data-gw-act="detail" aria-pressed="' +
            !!W.detail +
            '" title="' +
            e(t('Ukázat, co kamera vidí', 'Show what the camera sees')) +
            '">' +
            icon('eye', 22) +
            '</button>') +
    '</div><p class="gw-manual" data-gw-manual hidden>' +
    e(t('Nejde to? Klidně zmáčkni spoušť, fotku pak zkontroluju.', 'Not working? Just press the shutter, I check the photo afterwards.')) +
    '</p><div class="gw-checks" data-gw-checks' +
    (W.detail ? '' : ' hidden') +
    '></div></div>'
  );
}
/** Small drawing of how to hold the phone: flat over the card, or tilted. */
function pictogram(st) {
  const card = '<rect x="9" y="27" width="22" height="7" rx="1.5" fill="currentColor" opacity=".35"/>';
  if (st.kind === 'flat')
    return '<svg viewBox="0 0 40 40" width="36" height="36" aria-hidden="true">' + card + '<rect x="7" y="6" width="26" height="5" rx="2" fill="none" stroke="currentColor" stroke-width="2"/><path d="M20 13v10m-3-3 3 3 3-3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  return (
    '<svg viewBox="0 0 40 40" width="36" height="36" aria-hidden="true">' +
    card +
    '<g transform="rotate(' +
    (st.axis === 'v' ? 35 : -35) +
    ' 20 10)"><rect x="7" y="6" width="26" height="5" rx="2" fill="none" stroke="currentColor" stroke-width="2"/></g><path d="M20 15v8m-3-3 3 3 3-3" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>'
  );
}

async function startCam(preferredDeviceId = '') {
  const root = S?.main?.querySelector('[data-gw]');
  const video = root?.querySelector('.gw-cam video');
  if (!video || !cameraSupported() || C.error) return;
  if (C.cam && !preferredDeviceId) {
    video.classList.remove('is-warming');
    if (C.cam.video !== video) {
      C.cam.video = video;
      video.srcObject = C.cam.stream;
    }
    // Always re-trigger play() when returning from Review -> Retake so iOS WebKit keeps full-screen video active.
    video.play().catch(() => {});
    beginLoop();
    return;
  }
  if (C.opening) return;
  C.opening = true;
  detWorker(); // the neural card detector loads in its worker while the camera starts
  if (preferredDeviceId && C.cam) {
    pauseLoop();
    C.cam.stop();
    C.cam = null;
  }
  try {
    const cam = await openCamera(video, preferredDeviceId);
    if (W?.screen !== 'shoot' || !video.isConnected) {
      cam.stop();
      return;
    }
    C.cam = cam;
    if (C.torchByUser) await cam.setTorch(true);
    if (cam.zoom || cam.torchSupported || cam.cameras?.length > 1) paint();
    else beginLoop();
  } catch (err) {
    console.warn(err);
    C.error = err?.name || 'camera';
    paint();
  } finally {
    C.opening = false;
  }
}
function stopCam(keep = false) {
  clearTimeout(C.timer);
  C.timer = 0;
  C.cam?.stop(keep);
  C.cam = null;
  C.error = null;
}
function pauseLoop() {
  clearTimeout(C.timer);
  C.timer = 0;
}
function beginLoop() {
  if (C.timer) return;
  C.ctx = {};
  C.okSince = 0;
  C.startedAt = performance.now();
  C.shown = null;
  C.pending = null;
  loop();
}
const small = typeof document !== 'undefined' ? document.createElement('canvas') : null;
function loop() {
  if (!C.cam || W?.screen !== 'shoot') return (C.timer = 0);
  C.timer = setTimeout(loop, 150);
  const video = C.cam.video;
  if (C.busy || !video.videoWidth || !video.isConnected) return;
  const vw = video.videoWidth,
    vh = video.videoHeight;
  const k = SMALL / Math.max(vw, vh);
  small.width = Math.round(vw * k);
  small.height = Math.round(vh * k);
  const sctx = small.getContext('2d', { willReadFrequently: true });
  sctx.drawImage(video, 0, 0, small.width, small.height);
  const st = STEPS[W.step];
  const now = performance.now();
  C.ctx.relaxed = now - C.startedAt > LIVE.relaxAfter;
  C.ctx.capW = C.cam.capW;
  // Search only in and around the guide frame (as drawn last time), not the whole table.
  const g = C.guide;
  C.ctx.roi = g ? { x: (g.x - g.w * 0.14) * k, y: (g.y - g.h * 0.14) * k, w: g.w * 1.28 * k, h: g.h * 1.28 * k } : null;
  // The neural detector runs in its worker on a 640 px copy, one frame at a time; its outline of
  // the card nearest the guide (at most ~0.45 s old) is what the checks below measure.
  if (detWorker().state === 'ready' && !C.dnnBusy && typeof createImageBitmap === 'function') {
    C.dnnBusy = true;
    const kk = Math.min(1, 640 / Math.max(vw, vh));
    createImageBitmap(video, { resizeWidth: Math.round(vw * kk), resizeHeight: Math.round(vh * kk), resizeQuality: 'low' })
      .then((bitmap) => askWorker({ type: 'detect', bitmap, conf: 0.3, side: 640 }, [bitmap], 3000))
      .then((res) => {
        if (res?.quads) C.dnn = { quads: res.quads, at: performance.now() };
      })
      .catch(() => {})
      .finally(() => (C.dnnBusy = false));
  }
  C.ctx.dnn = null;
  if (C.dnn && now - C.dnn.at < 450) {
    const gx = g ? (g.x + g.w / 2) / vw : 0.5,
      gy = g ? (g.y + g.h / 2) / vh : 0.5;
    const near = C.dnn.quads
      .filter((q) => q.corners?.length === 4 && (q.score ?? 1) >= 0.35)
      .map((q) => ({ q, d: Math.hypot(q.corners.reduce((a, p) => a + p[0], 0) / 4 - gx, q.corners.reduce((a, p) => a + p[1], 0) / 4 - gy) }))
      .sort((a, b) => a.d - b.d)[0];
    if (near && near.d < 0.35) C.ctx.dnn = near.q.corners.map(([x, y]) => [x * small.width, y * small.height]);
  }
  const live = liveCheck(sctx.getImageData(0, 0, small.width, small.height), st, C.ctx);
  // The outline of this frame goes with the photo (video px), so the photo never loses the card.
  C.live = live.quad ? { quad: live.quad.map(([x, y]) => [x / k, y / k]), at: now } : null;
  // Too dark for a while: the torch goes on by itself, unless the user switched it off.
  if (live.tip === 'dark' && C.cam.torchSupported && !C.cam.torch && C.torchByUser !== false) {
    C.darkSince ||= now;
    if (now - C.darkSince > 1500) {
      C.darkSince = 0;
      C.cam.setTorch(true).then((on) => {
        if (!on) return;
        S.main?.querySelector('[data-gw-act=torch]')?.classList.add('is-on');
        toast(t('Rozsvítil jsem svítilnu', 'Switched the torch on'));
      });
    }
  } else C.darkSince = 0;
  // Glare with the torch on: say where it comes from.
  if (live.tip === 'glare' && C.cam.torch) live.tip = 'glare_torch';
  if (live.tip === 'dark' && C.cam.torch) live.tip = 'dark_torch';
  // A tip changes only after two frames in a row agree, so the text does not flicker.
  if (live.tip === C.shown || live.tip === 'ok') C.pendingN = 0;
  else if (live.tip === C.pending) C.pendingN++;
  else (C.pending = live.tip), (C.pendingN = 1);
  if (live.tip === 'ok' || C.pendingN >= 2 || !C.shown) C.shown = live.tip;
  let progress = 0;
  if (W.auto) {
    if (live.ok) {
      C.lostSince = 0;
      C.okSince ||= now;
      progress = Math.min(1, (now - C.okSince) / LIVE.hold);
    } else if (C.okSince) {
      // 350 ms grace hysteresis: a single jittery frame does not wipe out the lock progress.
      C.lostSince ||= now;
      if (now - C.lostSince > 350) (C.okSince = 0), (C.lostSince = 0);
      else progress = Math.min(0.95, (now - C.okSince) / LIVE.hold);
    }
  } else {
    C.okSince = 0;
    C.lostSince = 0;
  }
  drawLive(live, vw, vh, k, progress);
  if (W.auto && progress >= 1) capture();
}
function drawLive(live, vw, vh, k, progress) {
  const root = S.main?.querySelector('[data-gw]');
  if (!root) return;
  const st = STEPS[W.step];
  const svg = root.querySelector('.gw-guide');
  svg.setAttribute('viewBox', '0 0 ' + vw + ' ' + vh);
  const tone = live.ok ? 'is-good' : live.quad ? 'is-fix' : 'is-find';
  svg.setAttribute('class', 'gw-guide ' + tone);
  // Fixed viewport-fraction margins (never measured from changing tip DOM height) so the card
  // guide frame stays rock-steady and never jumps or scales when tips change.
  const cw = svg.clientWidth || vw,
    ch = svg.clientHeight || vh;
  const sc = Math.max(cw / vw, ch / vh);
  const visW = cw / sc,
    visH = ch / sc;
  const top = (vh - visH) / 2 + 78 / sc,
    bottom = (vh + visH) / 2 - Math.min(248, ch * 0.32) / sc;
  const cardMm = S?.cardMm || CARD_MM;
  const gh = Math.max(visH * 0.34, Math.min((bottom - top) * 0.92, ((visW * 0.82) / cardMm.w) * cardMm.h)),
    gw = (gh / cardMm.h) * cardMm.w,
    x = (vw - gw) / 2,
    y = Math.max(top, (top + bottom - gh) / 2),
    r = gw * 0.05;
  C.guide = { x, y, w: gw, h: gh };
  const shape =
    st.kind === 'flat'
      ? 'M' + (x + r) + ' ' + y + 'H' + (x + gw - r) + 'Q' + (x + gw) + ' ' + y + ' ' + (x + gw) + ' ' + (y + r) + 'V' + (y + gh - r) + 'Q' + (x + gw) + ' ' + (y + gh) + ' ' + (x + gw - r) + ' ' + (y + gh) + 'H' + (x + r) + 'Q' + x + ' ' + (y + gh) + ' ' + x + ' ' + (y + gh - r) + 'V' + (y + r) + 'Q' + x + ' ' + y + ' ' + (x + r) + ' ' + y + 'Z'
      : st.axis === 'v'
        ? 'M' + (x + gw * 0.12) + ' ' + (y + gh * 0.08) + 'L' + (x + gw) + ' ' + y + 'L' + (x + gw) + ' ' + (y + gh) + 'L' + (x + gw * 0.12) + ' ' + (y + gh * 0.92) + 'Z'
        : 'M' + (x + gw * 0.1) + ' ' + (y + gh * 0.1) + 'L' + (x + gw * 0.9) + ' ' + (y + gh * 0.1) + 'L' + (x + gw) + ' ' + (y + gh) + 'L' + x + ' ' + (y + gh) + 'Z';
  const sw = Math.max(vw, vh) / 160;
  svg.innerHTML =
    '<path class="gw-guide-shape" d="' +
    shape +
    '" stroke-width="' +
    sw +
    '" pathLength="100"/>' +
    (progress > 0 ? '<path class="gw-guide-progress" d="' + shape + '" stroke-width="' + sw * 1.6 + '" pathLength="100" stroke-dasharray="100" stroke-dashoffset="' + (100 - progress * 100).toFixed(1) + '"/>' : '') +
    (W.detail && live.quad
      ? '<polygon class="gw-guide-quad" stroke-width="' + sw * 0.6 + '" points="' + live.quad.map(([qx, qy]) => qx / k + ',' + qy / k).join(' ') + '"/>' + live.quad.map(([qx, qy]) => '<circle class="gw-guide-dot" cx="' + qx / k + '" cy="' + qy / k + '" r="' + sw * 1.4 + '"/>').join('')
      : '');
  const tip = root.querySelector('[data-gw-tip]');
  const tipKey = C.shown + ':' + (W.auto ? 'a' : 'm');
  if (tip && tip.dataset.tip !== tipKey) {
    let [main, sub] = tipText(C.shown, st);
    if (!W.auto && C.shown === 'ok') {
      main = t('Srovnáno — můžeš vyfotit', 'Aligned — ready to shoot');
      sub = t('Zmáčkni spoušť dole (nebo klepni na náhled pro doostření).', 'Press the shutter below (or tap preview to refocus).');
    }
    tip.dataset.tip = tipKey;
    tip.className = 'gw-tip' + (C.shown === 'ok' || C.shown === 'steady' ? ' is-good' : C.shown !== 'find' ? ' is-fix' : '');
    tip.querySelector('b').textContent = main;
    tip.querySelector('small').textContent = sub;
    tip.querySelector('.gw-tip-pict').innerHTML = C.shown === 'ok' || C.shown === 'steady' ? icon('check', 26) : pictogram(st);
  }
  drawLevel(root, st, live);
  const manual = root.querySelector('[data-gw-manual]');
  if (manual) manual.hidden = !(C.ctx.relaxed && !live.ok && performance.now() - C.startedAt > LIVE.relaxAfter + 4000);
  const checks = root.querySelector('[data-gw-checks]');
  if (checks && W.detail) {
    const names = {
      card: t('Karta', 'Card'),
      whole: t('Celá', 'Whole'),
      near: t('Detail', 'Detail'),
      flat: t('Rovně', 'Straight'),
      tilt: t('Náklon', 'Tilt'),
      glare: t('Bez odlesku', 'No glare'),
      light: t('Světlo', 'Light'),
      steady: t('Klid', 'Steady'),
    };
    const list = live.quad ? Object.entries(live.checks) : [['card', false]];
    checks.innerHTML =
      list.map(([key, ok]) => '<span class="' + (ok ? 'is-ok' : '') + '">' + (ok ? icon('check', 12) : '') + e(names[key] || key) + '</span>').join('') +
      (live.ppm ? '<span>' + Math.round(live.ppm) + ' px/mm</span>' : '');
  }
}

/**
 * The tilt meter under the tip: how far the phone leans against the card now, on a 0–60° scale with
 * the band that is wanted (flat shots: nearly parallel; angled shots: 22–50° in the asked direction).
 * The angle comes from the card outline; without a card (Android) from the phone's own sensor,
 * which works because the card lies on a table.
 */
const LEVEL_MAX = 60;
let gyro = null;
if (typeof addEventListener === 'function')
  addEventListener('deviceorientation', (ev) => {
    if (ev.beta == null || ev.gamma == null) return;
    const r = Math.PI / 180;
    gyro = { tilt: Math.acos(Math.min(1, Math.abs(Math.cos(ev.beta * r) * Math.cos(ev.gamma * r)))) / r, at: performance.now() };
  });
function drawLevel(root, st, live) {
  const box = root.querySelector('[data-gw-level]');
  if (!box) return;
  const tilt = st.kind === 'tilt';
  const lim = tilt ? LIVE.tilt : C.ctx.relaxed ? LIVE.relaxed : LIVE.flat;
  let value = null,
    source = 'card';
  if (live.angle) value = tilt ? Math.abs(st.axis === 'v' ? live.angle.yaw : live.angle.pitch) : live.angle.total;
  else if (gyro && performance.now() - gyro.at < 1000) (value = gyro.tilt), (source = 'phone');
  box.hidden = value == null;
  if (value == null) return void (C.level = null);
  // Smoothed, so one odd outline does not make the marker jump.
  value = C.level = C.level == null ? value : C.level * 0.6 + value * 0.4;
  const [lo, hi] = tilt ? [lim.angle, 50] : [0, lim.angle];
  const pct = (v) => (Math.min(LEVEL_MAX, Math.max(0, v)) / LEVEL_MAX) * 100;
  const good = value >= lo && value <= hi;
  box.classList.toggle('is-good', good);
  box.querySelector('[data-gw-level-zone]').style.cssText = 'left:' + pct(lo) + '%;width:' + (pct(hi) - pct(lo)) + '%';
  box.querySelector('[data-gw-level-mark]').style.left = pct(value) + '%';
  box.querySelector('[data-gw-level-value]').textContent = Math.round(value) + '°';
  box.querySelector('[data-gw-level-label]').textContent =
    source === 'phone'
      ? t('Náklon telefonu', 'Phone tilt')
      : tilt
        ? good
          ? t('Náklon akorát', 'Tilt just right')
          : value < lo
            ? t('Nakloň víc', 'Tilt more')
            : t('Moc nakloněné', 'Too steep')
        : good
          ? t('Rovně nad kartou', 'Flat over the card')
          : t('Narovnej telefon', 'Level the phone');
}

/** Takes the photo (camera, or a file) and measures it; then the check of the photo. */
async function capture(file = null) {
  if (C.busy) return;
  C.busy = true;
  C.okSince = 0;
  const root = S.main?.querySelector('[data-gw]');
  root?.classList.add('is-flash');
  setTimeout(() => root?.classList.remove('is-flash'), 380);
  const step = W.step;
  const body = root?.querySelector('[data-gw-body]');
  if (body) body.insertAdjacentHTML('beforeend', '<div class="gw-busy"><span class="spinner" aria-hidden="true"></span><b>' + e(t('Kontroluju fotku…', 'Checking the photo…')) + '</b></div>');
  try {
    // The card outline of the last live frame (if fresh) helps the measurement find the card.
    const live = !file && C.live && performance.now() - C.live.at < 600 ? C.live.quad : null;
    // The card's box (video px) from the live outline: the burst judges sharpness on the card.
    const roi = live
      ? (() => {
          const xs = live.map((p) => p[0]),
            ys = live.map((p) => p[1]);
          const x0 = Math.min(...xs),
            y0 = Math.min(...ys);
          return { x: Math.max(0, x0), y: Math.max(0, y0), w: Math.max(...xs) - x0, h: Math.max(...ys) - y0 };
        })()
      : null;
    const shot = file ? { blob: file, scale: 1 } : await C.cam?.grab(roi);
    if (!shot?.blob) throw new Error('no_photo');
    const hint = live ? live.map(([x, y]) => [x * shot.scale, y * shot.scale]) : null;
    const r = await takePhoto(step, shot.blob, hint);
    // No card yet (Grading tab of the scanner): the front tells which one it is, in the background.
    if (step === 'front' && !S.card) identify(S, updateIdent);
    if (!S.main?.isConnected || W.step !== step) return;
    W.review = r;
    if (r.ok || (STEPS[step].kind === 'flat' ? S.sides[step]?.lines : S.tilts[step]?.canvas)) autosave();
    // An angled shot that is fine needs no check screen: straight on to the next step.
    if (STEPS[step].kind === 'tilt' && r.ok) {
      toast(t('Šikmý snímek mám', 'Got the angled shot'));
      return next();
    }
    W.screen = 'review';
  } catch (err) {
    console.error(err);
    toast(t('Fotku se nepodařilo pořídit. Zkus to znovu.', 'Could not take the photo. Try again.'));
  } finally {
    C.busy = false;
    C.startedAt = performance.now();
    C.ctx = {};
    paint();
  }
}

/** The next photo that is still missing, or the grading. */
function next() {
  // One photo retaken from the result's materials: back to the result.
  if (W.single) {
    W.single = false;
    W.screen = 'result';
    W.review = null;
    if (S.ai?.score) S.stale = true;
    autosave();
    return paint();
  }
  const steps = flow().filter((k) => !(k === 'back' && W.backSkipped) && !(TILTS.includes(k) && W.tiltsSkipped));
  const after = steps.slice(steps.indexOf(W.step) + 1).find((k) => !done(S, k));
  const missing = after || steps.find((k) => !TILTS.includes(k) && !done(S, k));
  if (missing) {
    W.step = missing;
    W.screen = 'shoot';
    W.review = null;
    paint();
  } else if (GV.videoSupported() && !S.video && !W.videoSkipped && !S.batch) {
    // Last step before grading: the proof video (optional).
    W.screen = 'video-intro';
    W.videoFrom = 'flow';
    paint();
  } else runGrading();
}

/* ---------- Check of a photo ---------- */
const where = (r) =>
  ({
    corner_tl: t('v levém horním rohu', 'at the top-left corner'),
    corner_tr: t('v pravém horním rohu', 'at the top-right corner'),
    corner_bl: t('v levém dolním rohu', 'at the bottom-left corner'),
    corner_br: t('v pravém dolním rohu', 'at the bottom-right corner'),
    edge_top: t('u horní hrany', 'along the top edge'),
    edge_bottom: t('u dolní hrany', 'along the bottom edge'),
    edge_left: t('u levé hrany', 'along the left edge'),
    edge_right: t('u pravé hrany', 'along the right edge'),
  })[r] || '';
/** One photo problem in plain words: what happened and what to do. */
export function friendly(i) {
  if (i.level === 'warn' && i.code === 'low_ppm') return t('Na měření to stačí. Příště můžeš telefon přiblížit, bude víc detailu.', 'Good enough to measure. Next time move a little closer for more detail.');
  if (i.level === 'warn' && i.code === 'blur') return t('Je trošku měkká, ale změřit se dá.', 'A little soft, but it can be measured.');
  if (i.level === 'warn' && i.code === 'glare') return t('Je tam malý odlesk, měření nevadí.', 'There is a little glare; it does not spoil the measurement.');
  switch (i.code) {
    case 'blur':
      return t('Fotka je rozmazaná. Drž telefon chvilku v klidu, ať zaostří.', 'The photo is blurry. Hold the phone still for a moment so it can focus.');
    case 'low_ppm':
      return t('Karta je moc daleko. Přibliž telefon, ať karta vyplní rámeček.', 'The card is too far away. Move closer so it fills the frame.');
    case 'glare':
      return t('Na kartě je odlesk{0}. Posuň trochu telefon nebo lampu.', 'There is glare on the card{0}. Move the phone or the lamp a little.', [where(i.region) ? ' ' + where(i.region) : '']);
    case 'tilt_more':
      return t('Karta není dost nakloněná. Nakloň telefon víc, zhruba o 30–45°.', 'The card is not tilted enough. Tilt the phone more, about 30–45°.');
    case 'tilt_axis':
      return t('Nakloněné je to jiným směrem, než jsem chtěl. Projde to, ale zkus to podle obrázku.', 'Tilted the other way than asked. It will do, but try it like the picture.');
    case 'touches':
      return t('Karta se dotýká okraje fotky. Nech kolem ní kousek podložky.', 'The card touches the edge of the photo. Leave a little mat around it.');
    case 'dark':
      return t('Je tu dost tma. Přidej světlo.', 'It is quite dark. Add some light.');
    case 'bright':
      return t('Fotka je přesvětlená. Uber světlo nebo se posuň do stínu.', 'The photo is too bright. Less light, or move into the shade.');
    case 'askew':
      return t('Fotka je trochu šikmo. Narovnám ji, ale příště drž telefon rovně nad kartou.', 'The photo is a little askew. I straighten it, but next time hold the phone flat over the card.');
    case 'bent':
      return t('Okraje karty vypadají prohnuté. Oddal telefon a použij zoom 2×.', 'The card edges look bent. Move back and use 2× zoom.');
    default:
      return '';
  }
}
/** The four checks of a flat photo as ok / warn / bad. */
function checksOf(issues) {
  const lvl = (codes) => {
    const hit = issues.filter((i) => codes.includes(i.code));
    return hit.some((i) => i.level === 'retake') ? 'bad' : hit.length ? 'warn' : 'ok';
  };
  return [
    [t('Ostrá', 'Sharp'), lvl(['blur'])],
    [t('Celá karta', 'Whole card'), lvl(['touches'])],
    [t('Bez odlesku', 'No glare'), lvl(['glare'])],
    [t('Dost detailu', 'Enough detail'), lvl(['low_ppm'])],
    ...(issues.some((i) => i.code === 'dark' || i.code === 'bright') ? [[t('Světlo', 'Light'), 'warn']] : []),
  ];
}
function reviewHtml() {
  const st = STEPS[W.step];
  const flat = st.kind === 'flat';
  const sd = flat ? S.sides[W.step] : S.tilts[W.step];
  const notFound = flat ? !sd?.lines : !!sd?.error || !sd?.canvas;
  const issues = sd?.issues || [];
  const bad = issues.filter((i) => i.level === 'retake');
  const warn = issues.filter((i) => i.level === 'warn' && friendly(i));
  const retake = notFound || bad.length > 0;
  const nextKey = (() => {
    const steps = flow();
    return steps.slice(steps.indexOf(W.step) + 1).find((k) => !done(S, k)) || steps.find((k) => !TILTS.includes(k) && k !== W.step && !done(S, k));
  })();
  const nextLabel = W.single ? t('Zpět na výsledek', 'Back to the result') : nextKey ? t('Dál: ', 'Next: ') + STEPS[nextKey].title().toLowerCase() : t('Ohodnotit kartu', 'Grade the card');
  const head = notFound
    ? t('Kartu jsem na fotce nenašel', 'I can’t find the card in the photo')
    : retake
      ? t('Tuhle radši vyfotíme znovu', 'Let’s retake this one')
      : warn.length
        ? t('Projde to', 'That will do')
        : t('Tahle je dobrá', 'This one is good');
  const text = notFound
    ? flat
      ? t('Polož kartu na tmavou podložku, celou do rámečku, a zkus to znovu.', 'Put the card on a dark mat, whole inside the frame, and try again.')
      : t('Na šikmé fotce musí být vidět celá karta. Zkus to znovu.', 'The whole card has to be visible on the angled photo. Try again.')
    : retake
      ? friendly(bad[0])
      : warn.length
        ? friendly(warn[0])
        : flat
          ? t('Ostrá, celá a bez odlesku. Z té změřím centrování i stav rohů.', 'Sharp, whole and no glare. Good for the centering and the corners.')
          : '';
  return (
    '<div class="gw-review is-' +
    (retake ? 'bad' : warn.length ? 'warn' : 'ok') +
    '"><div class="gw-review-photo' +
    (notFound ? ' is-raw' : '') +
    '">' +
    (notFound && flat && sd?.img ? '<canvas data-gw-photo="' + W.step + '" data-raw="1"></canvas>' : sd?.canvas ? '<canvas data-gw-photo="' + W.step + '"></canvas>' : '') +
    '<span class="gw-review-badge">' +
    icon(retake ? 'refresh' : 'check', 22) +
    '</span></div><h2>' +
    e(head) +
    '</h2>' +
    (text ? '<p class="gw-lead">' + e(text) + '</p>' : '') +
    (flat && !notFound
      ? '<ul class="gw-checklist">' +
        checksOf(issues)
          .map(([name, lv]) => '<li class="is-' + lv + '">' + icon(lv === 'ok' ? 'check' : lv === 'warn' ? 'info' : 'x', 14) + e(name) + '</li>')
          .join('') +
        '</ul>'
      : '') +
    (W.step === 'front' && S.ident ? '<div data-gi-box>' + identHtml(S) + '</div>' : '') +
    '<div class="gw-actions">' +
    (retake
      ? '<button type="button" class="btn btn-white btn-lg btn-block" data-gw-act="retake">' +
        icon('camera', 20) +
        '<span>' +
        e(t('Vyfotit znovu', 'Retake')) +
        '</span></button>' +
        (!notFound ? '<button type="button" class="btn btn-glass btn-block" data-gw-act="next">' + e(t('I tak pokračovat', 'Continue anyway')) + '</button>' : '') +
        (notFound && flat ? anchor('centering', { ...hrefBase(), detail: 1, side: W.step }, e(t('Označit rohy karty ručně', 'Mark the card corners by hand')), 'btn btn-glass btn-block') : '') +
        (notFound && !flat ? '<button type="button" class="btn btn-glass btn-block" data-gw-act="skip">' + e(t('Přeskočit šikmé snímky', 'Skip the angled shots')) + '</button>' : '')
      : '<button type="button" class="btn btn-white btn-lg btn-block" data-gw-act="next">' +
        '<span>' +
        e(nextLabel) +
        '</span>' +
        icon('right', 20) +
        '</button>' +
        (W.step === 'front' && !W.single && !S.batch
          ? '<button type="button" class="btn btn-glass btn-block" data-gw-act="grade-now">' +
            icon('sparkles', 16) +
            '<span>' +
            e(t('Rovnou vyhodnotit (jen přední strana)', 'Grade now (front only)')) +
            '</span></button>'
          : '') +
        '<button type="button" class="btn btn-glass btn-block" data-gw-act="retake">' +
        e(t('Vyfotit znovu', 'Retake')) +
        '</button>') +
    '</div></div>'
  );
}
const hrefBase = () => (S.reportId ? { report: S.reportId } : { card: S.card?.id, printing: S.printing || undefined, copy: S.copy || undefined });

/* ---------- Grading ---------- */
const PHASES = {
  ident: () => t('Dopoznávám kartu…', 'Finishing the card identification…'),
  save: () => t('Ukládám fotky…', 'Saving the photos…'),
  local: () => t('Měřím centrování…', 'Measuring the centering…'),
  upload: () => t('Posílám výřezy rohů a hran…', 'Sending the crops of corners and edges…'),
  ai: () => t('AI prohlíží rohy, hrany a povrch…', 'The AI is looking at corners, edges and surface…'),
  batch: () => t('Ukládám a řadím do fronty…', 'Saving and queueing…'),
  video: () => t('Nahrávám video…', 'Uploading the video…'),
};
function workingHtml() {
  const ahead = W.phase === 'ai' ? S.ai?.ahead || 0 : 0;
  return (
    '<div class="gw-working"><div class="gw-scan-art">' +
    frontArt() +
    '<span class="gw-scanline"></span></div><h2>' +
    e(t('Hodnotím kartu', 'Grading the card')) +
    '</h2><p class="gw-lead" aria-live="polite"><span class="spinner" aria-hidden="true"></span>' +
    e((PHASES[W.phase] || PHASES.save)()) +
    '</p><p class="gw-fine">' +
    e(ahead ? t('Ve frontě, před tebou {0}.', 'Queued, {0} ahead.', [ahead]) : t('Obvykle do minuty. Můžeš to tu nechat otevřené.', 'Usually within a minute. Keep this open.')) +
    '</p></div>'
  );
}
const aiReady = () => navigator.onLine !== false && S.aiQuota?.enabled !== false && !(S.aiQuota && S.aiQuota.left <= 0);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** A saved angled shot as a canvas (the AI wants pixels). */
async function tiltCanvas(tl) {
  const img = new Image();
  img.src = tl.preview;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = img.naturalWidth;
  c.height = img.naturalHeight;
  c.getContext('2d').drawImage(img, 0, 0);
  tl.canvas = c;
}
async function waitAi() {
  const key = S.key;
  while (['queued', 'ai_running'].includes(S.ai?.status)) {
    await wait(1600);
    if (gradeState() !== S || S.key !== key || !S.main?.isConnected) return;
    try {
      S.ai = await api('v2/grade-ai?report=' + S.reportId);
      S.aiQuota = S.ai.quota || S.aiQuota;
    } catch {
      /* try again */
    }
    if (W.screen === 'working' || W.screen === 'result') paint();
  }
}
/** Progressive grading: immediately shows recognized card + local centering result while
 * saving, uploading video, and running AI corners/edges/surface in the background. */
async function runGrading() {
  stopCam();
  W.value = undefined;
  if (S.batch) {
    W.screen = 'working';
    W.phase = 'batch';
    paint();
    try {
      if (!(await batchNext())) throw new Error('save');
    } catch (err) {
      toast(say(err));
      W.screen = 'result';
      paint();
    }
    return;
  }
  // Open result IMMEDIATELY so the collector sees the recognized card, slab & centering right away.
  W.screen = 'result';
  W.bgPhase = 'save';
  paint();
  const key = S.key;
  const alive = () => gradeState() === S && S.key === key && S.main?.isConnected;
  try {
    // Wait briefly for in-flight card identification so the saved report links the recognized card.
    if (S.ident?.status === 'running') {
      W.bgPhase = 'ident';
      paint();
      for (let i = 0; i < 30 && S.ident?.status === 'running'; i++) await wait(300);
      if (alive()) paint();
    }
    await saving;
    if (!S.reportId || S.dirty) {
      W.bgPhase = 'save';
      if (!(await save(null, true))) throw new Error('save_failed');
    }
    S.stale = false;
    // Upload proof video asynchronously in parallel with AI prep so it never delays the result.
    if (S.video?.local && S.reportId) {
      W.videoUploading = true;
      if (alive()) paint();
      sendVideo()
        .catch(() => toast(t('Video se nepodařilo nahrát, zkusíš to na výsledku.', 'Could not upload the video; try again on the result.')))
        .finally(() => {
          W.videoUploading = false;
          if (alive()) paint();
        });
    }
    if (!S.aiQuota) S.aiQuota = await api('v2/grade-ai-quota').catch(() => null);
    if (aiReady() && alive()) {
      W.bgPhase = 'ai';
      paint();
      for (const s of ['front', 'back']) if (S.sides[s]?.preview && !S.sides[s].canvas && S.sides[s].size) await loadPreview(S.sides[s]).catch(() => {});
      for (const k of TILTS) if (S.tilts[k]?.preview && !S.tilts[k].canvas) await tiltCanvas(S.tilts[k]).catch(() => {});
      const { inputs, wear } = await buildAiInputs();
      const res = await api('v2/grade-ai', { report: S.reportId, inputs, metrics: { wear } });
      S.ai = res;
      S.aiQuota = res.quota || S.aiQuota;
      if (alive()) paint();
      await waitAi();
    }
  } catch (err) {
    if (err?.message !== 'save_failed') toast(aiErrors[err?.message] ? t(...aiErrors[err.message]) : say(err));
  } finally {
    W.bgPhase = null;
    if (alive()) paint();
  }
}

/* ---------- Result ---------- */
const SUBS = [
  ['centering', () => t('Centrování', 'Centering'), (x) => x.type === 'centering'],
  ['corners', () => t('Rohy', 'Corners'), (x) => /^[FB][1-4]$/.test(x.where)],
  ['edges', () => t('Hrany', 'Edges'), (x) => /^[FB][TRBL]$/.test(x.where)],
  ['surface', () => t('Povrch', 'Surface'), (x) => /^S[FB]$/.test(x.where)],
];
const subWord = (v) =>
  v == null ? t('neviděl jsem', 'not seen') : v >= 9.5 ? t('perfektní', 'perfect') : v >= 9 ? t('skvělé', 'great') : v >= 8 ? t('dobré', 'good') : v >= 7 ? t('ujde', 'fair') : t('slabší', 'weak');
const subTone = (v) => (v == null ? 'none' : v >= 9 ? 'good' : v >= 8 ? 'ok' : 'low');
const dec = (v) => String(v).replace('.', decSep());
const pct = (p) => Math.round((p || 0) * 100) + ' %';

function resultHtml() {
  const score = S.ai?.score || null;
  const r = score || localEstimate();
  const running = ['queued', 'ai_running'].includes(S.ai?.status);
  if (!r)
    return (
      '<div class="gw-intro"><h2>' +
      e(t('Zatím nemám co hodnotit', 'Nothing to grade yet')) +
      '</h2><p class="gw-lead">' +
      e(t('Vyfoť aspoň přední stranu karty.', 'Photograph at least the front of the card.')) +
      '</p><div class="gw-actions"><button type="button" class="btn btn-white btn-lg btn-block" data-gw-act="start">' +
      e(t('Vyfotit kartu', 'Photograph the card')) +
      '</button></div></div>'
    );
  const psa = r.companies.psa;
  const likely = psa.likely;
  const c = S.card;
  const top = !!score && (psa.p10 >= 0.5 || likely.grade >= 10);
  const unassessable = (score?.findings?.unassessable || []).filter((u) => u.reason !== 'missing');
  const odds = [
    ['10', psa.p10],
    ['9', psa.p9],
    ['8', psa.p8],
    ['≤ 7', psa.pLow],
  ];
  return (
    '<div class="gw-result' +
    (top ? ' is-top' : '') +
    '">' +
    (top ? '<div class="gw-confetti" aria-hidden="true">' + '<i></i>'.repeat(14) + '</div>' : '') +
    '<div class="gw-slab"><div class="gw-slab-label"><span class="gw-slab-name"><b>' +
    e(c?.name || t('Tvoje karta', 'Your card')) +
    '</b><small>' +
    e(c ? [c.set_name || c.set?.name, c.number ? '#' + c.number : ''].filter(Boolean).join(' · ') : t('odhad Rarityfolia', 'Rarityfolio estimate')) +
    '</small><small class="gw-slab-brand">' +
    e(t('Odhad Rarityfolia', 'Rarityfolio estimate')) +
    '</small></span><span class="gw-slab-grade"><small>' +
    e(psaWord(likely.grade) || 'PSA') +
    '</small><b data-gw-count="' +
    e(String(likely.grade)) +
    '">' +
    e(dec(likely.label)) +
    '</b></span></div><div class="gw-slab-card">' +
    frontArt() +
    '<span class="gw-shine"></span></div></div>' +
    '<h2 class="gw-verdict">' +
    e((score ? t('Nejspíš PSA ', 'Most likely PSA ') : t('Zatím to vypadá na PSA ', 'So far it looks like PSA ')) + dec(likely.label)) +
    '</h2><p class="gw-lead">' +
    e(score ? t('Šance na desítku: ', 'Chance of a 10: ') + pct(psa.p10) : t('Jen podle centrování. Šance na desítku: ', 'From the centering only. Chance of a 10: ') + pct(psa.p10)) +
    '</p><div class="gw-odds" role="img" aria-label="' +
    e(odds.map(([g, p]) => 'PSA ' + g + ': ' + pct(p)).join(', ')) +
    '">' +
    odds.map(([g, p]) => '<span class="gw-odd' + (p === Math.max(...odds.map((o) => o[1] || 0)) ? ' is-likely' : '') + '"><i style="--h:' + Math.max(4, Math.round((p || 0) * 100)) + '%"></i><b>' + pct(p) + '</b><small>' + e(g) + '</small></span>').join('') +
    '</div>' +
    (running || W.bgPhase
      ? '<p class="gw-note"><span class="spinner" aria-hidden="true"></span>' +
        e(
          W.bgPhase === 'ident'
            ? t('Dopoznávám kartu a cenu…', 'Finishing card identification & price…')
            : W.bgPhase === 'save'
              ? t('Ukládám fotky a připravuji AI kontrolu…', 'Saving photos and starting AI check…')
              : t('AI na pozadí kontroluje rohy, hrany a povrch…', 'AI is checking corners, edges and surface in the background…'),
        ) +
        '</p>'
      : !score
        ? '<div class="gw-note"><span>' +
          e(t('Zatím je to odhad jen z centrování. Rohy, hrany a povrch zkontroluje AI.', 'So far this is an estimate from the centering only. The AI checks corners, edges and surface.')) +
          '</span>' +
          (aiReady() && (S.sides.front?.canvas || S.sides.front?.preview) ? '<button type="button" class="btn btn-white btn-sm" data-gw-act="ai">' + icon('sparkles', 16) + '<span>' + e(t('Zkontrolovat AI', 'Check with AI')) + '</span></button>' : '') +
          '</div>'
        : '') +
    (S.stale && !running
      ? '<div class="gw-note"><span>' +
        e(t('Podklady nebo hrany se od hodnocení změnily.', 'The photos or the edges changed since the grading.')) +
        '</span>' +
        (aiReady() ? '<button type="button" class="btn btn-white btn-sm" data-gw-act="ai">' + icon('sparkles', 16) + '<span>' + e(t('Ohodnotit znovu', 'Grade again')) + '</span></button>' : '') +
        '</div>'
      : '') +
    '<div class="gw-subs">' +
    SUBS.map(([k, name, match]) => {
      const v = r.subs[k];
      const reason = (r.reasons || []).find(match);
      const unknown = !score && k !== 'centering';
      return (
        '<div class="gw-sub is-' +
        (unknown ? 'none' : subTone(v)) +
        '"><small>' +
        e(name()) +
        '</small><b>' +
        (unknown || v == null ? '—' : e(dec(v))) +
        '</b><span>' +
        e(unknown ? t('zkontroluje AI', 'AI checks it') : subWord(v)) +
        '</span>' +
        (reason && !unknown && !(v >= 9.5) ? '<em>' + e(reason.type === 'centering' ? t('okraje nejsou stejně široké', 'the borders differ') : defectName(reason.type) + ' · ' + placeName(reason.where)) + '</em>' : '') +
        '</div>'
      );
    }).join('') +
    '</div>' +
    (unassessable.length
      ? '<div class="gw-note"><span>' +
        e(t('Některá místa AI neviděla dobře: ', 'The AI could not see some places well: ') + unassessable.slice(0, 3).map((u) => placeName(u.id)).join(', ') + (unassessable.length > 3 ? '…' : '') + '.') +
        '</span><button type="button" class="btn btn-white btn-sm" data-gw-act="retake-side" data-step="' +
        (unassessable.some((u) => u.id.startsWith('B')) && !unassessable.some((u) => u.id.startsWith('F')) ? 'back' : 'front') +
        '">' +
        icon('camera', 16) +
        '<span>' +
        e(t('Dofotit', 'Retake')) +
        '</span></button></div>'
      : '') +
    '<section class="gw-section">' +
    overlayHtml(S) +
    '</section>' +
    materialsHtml() +
    (W.videoUploading
      ? '<p class="gw-note"><span class="spinner" aria-hidden="true"></span>' + e(t('Nahrávám video na pozadí…', 'Uploading video in the background…')) + '</p>'
      : GV.videoBlock(S.video?.local ? null : S.video)) +
    (S.ident && (!S.card || S.ident.pick || !S.ident.manual) ? '<div data-gi-box>' + identHtml(S) + '</div>' : '') +
    '<section class="gw-value" data-gw-value>' +
    valueHtml(r) +
    '</section>' +
    '<div class="gw-actions">' +
    saveHtml() +
    '</div>' +
    '<details class="gw-more"><summary>' +
    e(t('Další firmy: BGS, CGC, TAG, SGC, ACE, PCA', 'Other companies: BGS, CGC, TAG, SGC, ACE, PCA')) +
    '</summary><div class="gw-more-list">' +
    ['bgs', 'cgc', 'tag', 'sgc', 'ace', 'pca']
      .filter((id) => r.companies[id])
      .map((id) => '<span><b>' + id.toUpperCase() + ' ' + e(dec(r.companies[id].likely.label)) + '</b><small>' + e(t('na 10: ', '10: ') + pct(r.companies[id].p10)) + '</small></span>')
      .join('') +
    '</div></details><p class="gw-fine">' +
    e(
      t(
        'Odhad Rarityfolia, ne známka grading firmy. S PSA ani dalšími firmami nejsme spojeni. AI jen hlásí vady, známku počítá Rarityfolio podle tabulek firem.',
        'A Rarityfolio estimate, not a grade from a grading company. We are not affiliated with PSA or the others. The AI only reports defects; Rarityfolio computes the grade from the companies’ tables.',
      ),
    ) +
    '</p></div>'
  );
}

/** Raw price, rough slab values and whether sending it pays off. */
function valueHtml(r) {
  const info = W.value;
  if (!S.card) return '';
  if (info === undefined || info === null)
    return '<h3>' + e(t('Kolik má karta hodnotu', 'What the card is worth')) + '</h3><p class="gw-fine"><span class="spinner" aria-hidden="true"></span>' + e(t('Načítám ceny…', 'Loading prices…')) + '</p>';
  if (info.error || !info.card) return '';
  const ps = info.card.printings || [];
  const p = ps.find((x) => x.id === S.printing && x.value != null) || ps.find((x) => x.owned && x.value != null) || ps.find((x) => x.value != null);
  const head = '<h3>' + e(t('Kolik má karta hodnotu', 'What the card is worth')) + '</h3>';
  if (!p) return head + '<p class="gw-fine">' + e(t('Cenu této karty zatím nemáme.', 'We have no price for this card yet.')) + '</p>';
  const cur = info.currency;
  const m = (v) => money(round(v), cur, cur === 'CZK' ? 10 : 1000);
  const eur = cur === 'EUR' ? 1 : state.opts?.fx?.rates?.EUR || 25;
  const est = gradedValues(p.value, { eur, released: info.card.released, rarity: info.card.rarity });
  const eg = info.ebay?.grades || {};
  const hasReal = !!(eg['10']?.median > 0);
  const values = hasReal
    ? {
        ...est,
        10: eg['10'].median,
        ...(eg['9']?.median > 0 ? { 9: eg['9'].median } : {}),
        ...(eg['8']?.median > 0 ? { 8: eg['8'].median } : {}),
      }
    : est;
  const era = eraInfo(info.card.released, info.card.rarity);
  const comps = soldSearchLinks(info.card, 10);
  const psa = r.companies.psa;
  const outlook = slabOutlook(values, psa);
  const svc = info.services.find((s) => s.company === 'PSA') || info.services[0];
  // Shipping and insurance split over a typical order of ten cards.
  const calc = svc ? gradingCalc({ raw: p.value, fee: svc.value, shipping: svc.shippingValue || 0, cards: 10, p10: psa.p10, v10: values[10], v9: outlook.ifNot10 }) : null;
  const roi = calc && calc.base > 0 ? Math.round((calc.profit / calc.base) * 100) : null;
  const rows = [
    [t('Bez gradingu', 'Raw'), p.value, null, true],
    ['PSA 10', values[10], psa.p10],
    ['PSA 9', values[9], psa.p9],
    ['PSA 8', values[8], psa.p8],
  ];
  const k = potential({ p10: psa.p10, p9: psa.p9, likely: psa.likely.grade, profit: calc?.profit ?? null });
  const verdict = calc?.verdict ? { yes: t('Vyplatí se poslat', 'Worth sending'), close: t('Na hraně', 'Borderline'), no: t('Spíš neposílat', 'Probably not worth it') }[calc.verdict] : null;
  const ebaySamples = [eg['10'], eg['9'], eg['8']].reduce((s, x) => s + (x?.samples || 0), 0);
  return (
    head +
    '<div class="gw-ladder">' +
    rows
      .map(
        ([name, v, prob, raw]) =>
          '<div class="gw-rung' +
          (raw ? ' is-raw' : '') +
          '"><span class="gw-rung-name">' +
          e(name) +
          (prob != null ? '<small>' + e(pct(prob)) + '</small>' : '<small>' + e([p.variant, p.edition].filter(Boolean).join(' · ')) + '</small>') +
          '</span><span class="gw-rung-bar"><i style="width:' +
          Math.round(Math.min(1, v / values[10]) * 100) +
          '%"></i></span><b>' +
          e(raw ? money(v, cur, cur === 'CZK' ? 10 : 1000) : (hasReal ? '' : '≈ ') + m(v)) +
          '</b></div>',
      )
      .join('') +
    '</div>' +
    (verdict
      ? '<div class="gw-pays is-' +
        calc.verdict +
        ' is-' +
        k +
        '"><b>' +
        e(verdict + (roi != null ? ' (' + (roi > 0 ? '+' : '') + roi + ' % ROI)' : '')) +
        '</b><small>' +
        e(
          (S.ai?.score ? '' : t('Zatím jen podle centrování. ', 'From the centering only so far. ')) +
          (hasReal
            ? t('Reálná data z eBay API ({0} nabídek). ', 'Real eBay API comps ({0} listings). ', [ebaySamples])
            : era.era !== 'modern'
              ? t(era.labelCs, era.labelEn) + ' · '
              : '') +
          t('Průměrně by slab vynesl ≈ {0}. Grading {1} {2} stojí ≈ {3} na kartu, takže ', 'On average the slab would bring ≈ {0}. {1} {2} costs ≈ {3} per card, so ', [m(outlook.expected), svc.company, svc.tier, m(calc.cost)]) +
            (calc.profit >= 0 ? t('vyděláš ≈ ', 'you gain ≈ ') + m(calc.profit) : t('proděláš ≈ ', 'you lose ≈ ') + m(-calc.profit)) +
            t(' proti prodeji bez gradingu.', ' against selling it raw.'),
        ) +
        '</small><div class="chip-row" style="margin-top:6px"><a class="btn btn-glass btn-sm" href="' +
        e(href('v2-grading', { card: S.card.id, printing: p.id, p10: Math.round(psa.p10 * 100), v10: Math.round(values[10]), v9: Math.round(outlook.ifNot10) })) +
        '">' +
        icon('up', 16) +
        '<span>' +
        e(t('Spočítat přesně', 'Work it out exactly')) +
        '</span></a>' +
        (info.ebay?.enabled
          ? '<button type="button" class="btn btn-glass btn-sm" data-gw-act="ebay-fetch">' +
            icon('refresh', 14) +
            '<span>' +
            e(hasReal ? t('Obnovit eBay API', 'Refresh eBay API') : t('Načíst ceny z eBay API', 'Fetch eBay API prices')) +
            '</span></button>'
          : '') +
        '<a class="btn btn-glass btn-sm" target="_blank" rel="noreferrer" href="' +
        e(comps.ebay) +
        '">' +
        icon('external', 14) +
        '<span>' +
        e(t('Prodané PSA 10 (eBay)', 'Sold PSA 10 (eBay)')) +
        '</span></a></div></div>'
      : '') +
    '<p class="gw-fine">' +
    e(
      hasReal
        ? t('Ceny PSA slabů vycházejí z reálného mediánu nabídek přes oficiální eBay Browse API.', 'PSA slab prices use the outlier-trimmed median from the official eBay Browse API.')
        : t('Ceny ve slabu jsou hrubý odhad podle typických násobků ceny bez gradingu, ne z prodaných aukcí. Přesnou cenu v 10 si můžeš zadat v kalkulačce.', 'Slab prices are a rough estimate from typical multiples of the raw price, not from sold listings. Enter the exact value as a 10 in the calculator.'),
    ) +
    '</p>'
  );
}
function loadValue() {
  if (!S.card?.id || W.value !== undefined) return;
  W.value = null;
  const currency = state.lang === 'cs' ? 'CZK' : 'EUR';
  api('v2/grading?' + new URLSearchParams({ currency, card: S.card.id }))
    .then((info) => (W.value = info))
    .catch(() => (W.value = { error: true }))
    .finally(() => {
      const box = S.main?.querySelector('[data-gw-value]');
      if (!box || W.screen !== 'result') return;
      const r = S.ai?.score || localEstimate();
      if (r) box.innerHTML = valueHtml(r);
    });
}
/** The grade on the slab counts up; the sub-grade bars and odds grow in (CSS). */
function animateResult(body) {
  const b = body.querySelector('[data-gw-count]');
  const target = Number(b?.dataset.gwCount);
  if (!b || !Number.isFinite(target) || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const label = b.textContent;
  const t0 = performance.now();
  const tick = (now) => {
    const k = Math.min(1, (now - t0) / 900);
    b.textContent = k < 1 ? String(Math.max(1, Math.round(target * (1 - Math.pow(1 - k, 3))))) : label;
    if (k < 1 && b.isConnected) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/* ---------- Proof video (v2-grade-video.js) ---------- */
function paintVideo(root, body) {
  stopCam();
  if (W.screen === 'video-intro') {
    GV.closeStream();
    body.innerHTML = GV.introHtml({ card: S.card, fromResult: W.videoFrom === 'result' });
    GV.mountDemo(body);
  } else if (W.screen === 'video-rec') {
    W.rec ||= { recording: false, elapsed: 0 };
    body.innerHTML = GV.recHtml(W.rec);
    const video = root.querySelector('.gw-cam video');
    video?.classList.remove('is-warming');
    GV.openStream(video).catch((err) => {
      console.error(err);
      W.rec.error = t('Fotoaparát se nepodařilo zapnout. Povol ho v prohlížeči.', 'Could not start the camera. Allow it in the browser.');
      if (W.screen === 'video-rec') body.innerHTML = GV.recHtml(W.rec);
    });
  } else if (W.screen === 'video-review') {
    GV.closeStream();
    body.innerHTML = GV.reviewHtml(S.video, { uploading: !!W.uploading });
  }
}
/** Live update of the recording screen without re-rendering DOM or flickering the camera. */
function tickVideo(sec) {
  if (!W?.rec || W.screen !== 'video-rec') return;
  W.rec.elapsed = sec;
  const body = S.main?.querySelector('[data-gw-body]');
  if (body) GV.updateRecDom(body, W.rec);
}
/** Uploads the local clip to the saved report (scoped to the exact session/report that filmed it). */
async function sendVideo() {
  const session = S;
  const reportId = session?.reportId;
  const v = session?.video;
  if (!v?.local || !reportId) return;
  const saved = await GV.uploadVideo(reportId, v);
  URL.revokeObjectURL(v.url);
  if (session.video === v) session.video = saved;
}
async function videoAct(act) {
  if (act === 'video-add') {
    W.videoFrom = 'result';
    W.screen = 'video-intro';
    return paint();
  }
  if (act === 'video-open' || act === 'video-retake') {
    if (act === 'video-retake' && S.video?.local) {
      URL.revokeObjectURL(S.video.url);
      S.video = W.savedVideo || null;
    }
    W.rec = { recording: false, elapsed: 0 };
    W.screen = 'video-rec';
    return paint();
  }
  if (act === 'video-cancel') {
    GV.stopRecording();
    GV.closeStream();
    W.rec = null;
    W.screen = 'video-intro';
    return paint();
  }
  if (act === 'video-skip') {
    W.videoSkipped = true;
    GV.closeStream();
    return runGrading();
  }
  if (act === 'video-rec') {
    try {
      W.rec = { recording: true, elapsed: 0 };
      tickVideo(0);
      if (navigator.vibrate) navigator.vibrate(30);
      GV.startRecording({
        onTick: tickVideo,
        onDone: (v) => {
          if (!S.video?.local) W.savedVideo = S.video;
          S.video = v;
          W.rec = null;
          W.screen = 'video-review';
          if (navigator.vibrate) navigator.vibrate([20, 40, 20]);
          paint();
        },
      });
    } catch (err) {
      W.rec = { recording: false, elapsed: 0, error: t(...(GV.videoErrors[err.message] || GV.videoErrors.no_camera)) };
      paint();
    }
    return;
  }
  if (act === 'video-stop') return GV.stopRecording();
  if (act === 'video-use') {
    // In the flow the report is saved first (runGrading uploads the clip right after).
    if (W.videoFrom !== 'result' || !S.reportId) return runGrading();
    W.uploading = true;
    paint();
    try {
      await sendVideo();
      W.savedVideo = null;
      toast(t('Video je uložené u karty', 'The video is saved with the card'));
      W.screen = 'result';
    } catch (err) {
      toast(t(...(GV.videoErrors[err.message] || GV.videoErrors.upload_failed)));
    } finally {
      W.uploading = false;
      paint();
    }
  }
}

/* ---------- Materials: every view the grading uses, to retake, upload or delete ---------- */
const SLOTS = [
  ['front', () => t('Přední strana', 'Front'), () => t('centrování, rohy, hrany, povrch', 'centering, corners, edges, surface')],
  ['back', () => t('Zadní strana', 'Back'), () => t('centrování zadní strany, rohy a hrany', 'back centering, corners and edges')],
  ['front_tilt_h', () => t('Šikmo ↕', 'Angled ↕'), () => t('škrábance a promáčkliny', 'scratches and dents')],
  ['front_tilt_v', () => t('Šikmo ↔', 'Angled ↔'), () => t('škrábance z druhé strany', 'scratches from the other side')],
];
function materialsHtml() {
  const foil = isFoil();
  const sides = ['front', 'back'].filter((k) => S.sides[k]?.lines).length;
  return (
    '<section class="gw-section gw-materials"><h3>' +
    e(t('Podklady', 'Materials')) +
    '</h3><p class="gw-fine">' +
    e(t('Fotky, ze kterých hodnocení vychází. Každou můžeš přefotit, nahrát vlastní nebo smazat.', 'The photos the grading is based on. Retake, upload your own or delete any of them.')) +
    '</p><div class="gw-slots">' +
    SLOTS.map(([key, name, what]) => {
      const tilt = TILTS.includes(key);
      const x = tilt ? S.tilts[key] : S.sides[key];
      const has = tilt ? !!(x?.canvas || x?.preview) : !!x?.lines;
      const retake = (x?.issues || []).some((i) => i.level === 'retake');
      const status = has
        ? retake
          ? t('radši přefotit', 'better retake')
          : t('v pořádku', 'fine')
        : tilt
          ? foil === false
            ? t('volitelné', 'optional')
            : t('doporučeno u foilu', 'recommended for foil')
          : t('chybí', 'missing');
      const img = x?.canvas ? '<canvas data-gw-photo="' + key + '"></canvas>' : x?.preview ? '<img alt="" loading="lazy" src="' + e(x.preview) + '">' : icon('camera', 22);
      const canDelete = has && (tilt || sides > 1);
      return (
        '<div class="gw-slot' +
        (has ? '' : ' is-empty') +
        (retake ? ' is-retake' : '') +
        '"><span class="gw-slot-img">' +
        img +
        '</span><span class="gw-slot-main"><b>' +
        e(name()) +
        '</b><small>' +
        e(what()) +
        '</small><em>' +
        e(status) +
        '</em></span><span class="gw-slot-acts"><button type="button" class="icon-btn sm" data-gw-act="redo" data-step="' +
        key +
        '" aria-label="' +
        e(t('Vyfotit', 'Take photo')) +
        '">' +
        icon('camera', 18) +
        '</button><label class="icon-btn sm" aria-label="' +
        e(t('Nahrát fotku', 'Upload a photo')) +
        '">' +
        icon('upload', 18) +
        '<input type="file" accept="image/*" data-gw-upload="' +
        key +
        '" hidden></label>' +
        (canDelete ? '<button type="button" class="icon-btn sm" data-gw-act="del" data-step="' + key + '" aria-label="' + e(t('Smazat fotku', 'Delete the photo')) + '">' + icon('trash', 18) + '</button>' : '') +
        '</span></div>'
      );
    }).join('') +
    '</div>' +
    anchor('centering', { ...hrefBase(), detail: 1 }, e(t('Pokročilý editor měření', 'Advanced measurement editor')), 'gw-link') +
    '</section>'
  );
}
/** A photo for one view from a file: measured like a shot; a photo without a card keeps the old one. */
async function uploadSlot(key, file) {
  const tilt = TILTS.includes(key);
  const before = tilt ? S.tilts[key] : S.sides[key];
  const body = S.main?.querySelector('[data-gw-body]');
  body?.insertAdjacentHTML('beforeend', '<div class="gw-busy"><span class="spinner" aria-hidden="true"></span><b>' + e(t('Kontroluju fotku…', 'Checking the photo…')) + '</b></div>');
  try {
    const r = await takePhoto(key, file);
    const now = tilt ? S.tilts[key] : S.sides[key];
    const found = tilt ? !!now?.canvas : !!now?.lines;
    if (!found) {
      if (tilt) S.tilts[key] = before;
      else S.sides[key] = before;
      toast(t('Kartu jsem na fotce nenašel, zůstává původní.', 'No card found in the photo; the old one stays.'));
    } else {
      if (!tilt && key === 'front' && !S.card) identify(S, updateIdent);
      const bad = (now.issues || []).find((i) => i.level === 'retake');
      if (bad) toast(friendly(bad));
      if (S.ai?.score) S.stale = true;
      S.dirty = true;
      autosave();
    }
    return r;
  } catch (err) {
    console.error(err);
    toast(t('Fotku se nepodařilo otevřít.', 'Could not open the photo.'));
  } finally {
    W.screen = 'result';
    paint();
  }
}
function deleteSlot(key) {
  const tilt = TILTS.includes(key);
  if (!confirm(t('Smazat tuhle fotku z hodnocení?', 'Delete this photo from the grading?'))) return;
  if (tilt) S.tilts[key] = null;
  else {
    if (!['front', 'back'].some((k) => k !== key && S.sides[k]?.lines)) return;
    S.sides[key] = null;
    if (S.ov?.side === key) S.ov.side = null;
  }
  S.dirty = true;
  if (S.ai?.score) S.stale = true;
  autosave();
  paint();
}
/** "Uložit ke kartě": saved automatically after every photo; this confirms it or saves edits now. */
function saveHtml() {
  const saved = S.reportId && !S.dirty;
  return (
    (saved
      ? '<p class="gw-saved">' +
        icon('check', 16) +
        e(S.card ? t('Uloženo u karty ', 'Saved with ') + S.card.name : t('Hodnocení je uložené', 'The grading is saved')) +
        (S.card ? ' · ' + anchor('card', { id: S.card.id }, e(t('Otevřít kartu', 'Open the card'))) : '') +
        '</p>'
      : '<button type="button" class="btn btn-white btn-lg btn-block" data-gw-act="save">' +
        icon('check', 20) +
        '<span>' +
        e(S.card ? t('Uložit ke kartě', 'Save to the card') : t('Uložit hodnocení', 'Save the grading')) +
        '</span></button>') +
    '<button type="button" class="btn ' +
    (saved ? 'btn-white btn-lg' : 'btn-glass') +
    ' btn-block" data-gw-act="close">' +
    e(t('Hotovo', 'Done')) +
    '</button>'
  );
}

/* ---------- Actions ---------- */
function close() {
  stopCam();
  location.hash = S.batch ? href('grade-batch', { id: S.batch }) : lastOutside && !lastOutside.startsWith('#centering') ? lastOutside : S.card ? href('card', { id: S.card.id }) : href('grades');
}
function onClick(ev) {
  const btn = ev.target.closest('[data-gw-act]');
  if (!btn) return;
  const act = btn.dataset.gwAct;
  if (act === 'close') return close();
  if (act === 'start') {
    W.step = flow().find((k) => !done(S, k) && !TILTS.includes(k)) || 'front';
    W.screen = 'shoot';
    return paint();
  }
  if (act === 'restart') {
    W.step = 'front';
    W.screen = 'shoot';
    return paint();
  }
  if (act === 'retake-side' || act === 'redo') {
    W.step = btn.dataset.step || 'front';
    W.single = true;
    W.screen = 'shoot';
    return paint();
  }
  if (act === 'del') return deleteSlot(btn.dataset.step);
  if (act === 'ebay-fetch') {
    if (!S.card?.id) return;
    btn.disabled = true;
    const currency = state.lang === 'cs' ? 'CZK' : 'EUR';
    return api('v2/ebay-graded?' + new URLSearchParams({ card: S.card.id, currency, refresh: '1' }))
      .then((eb) => {
        if (W.value && !W.value.error) W.value.ebay = eb;
        const box = S.main?.querySelector('[data-gw-value]');
        const r = S.ai?.score || localEstimate();
        if (box && r) box.innerHTML = valueHtml(r);
        toast(Object.keys(eb.grades || {}).length ? t('Načteny ceny z eBay API', 'Loaded eBay API prices') : t('Bez odpovídajících PSA nabídek na eBay', 'No matching PSA listings on eBay'));
      })
      .catch(() => toast(t('Nepodařilo se načíst ceny z eBay', 'Could not load eBay prices')))
      .finally(() => (btn.disabled = false));
  }
  if (act === 'save') {
    S.dirty = true;
    btn.disabled = true;
    return autosave().then(() => {
      toast(S.card ? t('Uloženo ke kartě', 'Saved to the card') : t('Hodnocení uloženo', 'Grading saved'));
      paint();
    });
  }
  if (act === 'result') {
    W.screen = 'result';
    return paint();
  }
  if (act.startsWith('video-')) return videoAct(act);
  if (act === 'shutter') return capture();
  if (act === 'retake') {
    W.screen = 'shoot';
    W.review = null;
    return paint();
  }
  if (act === 'next') return next();
  if (act === 'grade-now') {
    W.backSkipped = true;
    W.tiltsSkipped = true;
    W.videoSkipped = true;
    return runGrading();
  }
  if (act === 'skip-back') {
    W.backSkipped = true;
    return next();
  }
  if (act === 'skip') {
    // Skipping one angled shot skips both: they belong together.
    W.tiltsSkipped = true;
    const steps = flow().filter((k) => !TILTS.includes(k) && !(k === 'back' && W.backSkipped));
    const missing = steps.find((k) => !done(S, k));
    if (missing) {
      W.step = missing;
      W.screen = 'shoot';
      return paint();
    }
    return next();
  }
  if (act === 'auto') {
    W.auto = !W.auto;
    autoPref = W.auto;
    try {
      localStorage.setItem('poke-gw-auto', W.auto ? '1' : '0');
    } catch {}
    C.okSince = 0;
    C.lostSince = 0;
    btn.classList.toggle('is-on', W.auto);
    btn.setAttribute('aria-pressed', String(W.auto));
    btn.textContent = W.auto ? t('Auto', 'Auto') : t('Manuál', 'Manual');
    toast(W.auto ? t('Automatická spoušť zapnuta', 'Auto shutter enabled') : t('Manuální spoušť — fotíš kdy chceš', 'Manual shutter — snap anytime'));
    return;
  }
  if (act === 'detail') {
    W.detail = !W.detail;
    detailPref = W.detail;
    try {
      localStorage.setItem('poke-gw-detail', W.detail ? '1' : '0');
    } catch {}
    btn.classList.toggle('is-on', W.detail);
    btn.setAttribute('aria-pressed', String(W.detail));
    const checks = S.main.querySelector('[data-gw-checks]');
    if (checks) checks.hidden = !W.detail;
    return;
  }
  if (act === 'lens' && C.cam?.cameras?.length > 1) {
    const list = C.cam.cameras;
    const cur = list.findIndex((c) => c.deviceId === C.cam.deviceId);
    const nextCam = list[(cur + 1) % list.length];
    if (nextCam?.deviceId) {
      try {
        localStorage.setItem('poke-camera-device', nextCam.deviceId);
      } catch {}
      startCam(nextCam.deviceId).then(() => {
        if (C.cam?.lensName) toast(t('Čočka: ', 'Lens: ') + C.cam.lensName);
      });
    }
    return;
  }
  if (act === 'torch' && C.cam) {
    const on = !C.cam.torch;
    C.torchByUser = on;
    C.cam.setTorch(on).then((now) => {
      btn.classList.toggle('is-on', now);
      btn.setAttribute('aria-pressed', String(now));
    });
    return;
  }
  if (act === 'zoom' && C.cam) {
    C.cam.setZoom(C.cam.zoom > 1 ? 1 : 2).then(() => btn.classList.toggle('is-on', C.cam?.zoom > 1));
    return;
  }
  if (act === 'ai') return runGrading();
}

