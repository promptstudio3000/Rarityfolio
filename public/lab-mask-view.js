// LabMasking · Full-bleed Liquid Glass live object-keying studio camera for both photos and video.
// Combines off-thread U²-Netp ONNX segmentation (lab-mask-worker.js, WebGPU + WASM fallback)
// with a 60 FPS WebGL2 joint-bilateral guided compositor (lab-mask-gl.js) and supports:
//  - 6 live studio backgrounds inside a floating Glass Studio Sheet (Pozadí ▾)
//  - Smooth background dimming / replacement slider (0–100%, 44px touch height)
//  - Tap-to-lock subject isolation (aspect-aware coords) + Auto reset in floating ⋯ menu
//  - Live masked photo capture (PNG alpha in Transparent mode, WebP/JPEG in studio modes)
//  - Live masked video recording via canvas.captureStream(30) + MediaRecorder (with live bg switching)
//  - Shared camera stream handoff from Capture Wizard + gallery test-photo mode
import { api, e, t, icon, message, toast } from './ui.js';
import { uploadPhoto } from './collections-photos.js';
import { pickBestCloseUpLens, listBackCameras, shortLensName } from './camera.js';
import { createMaskCompositor } from './lab-mask-gl.js';

const MODEL_CHUNK_BYTES = 1800000;
const BG_PRESETS = [
  ['dim', ['Ztlumit', 'Dim']],
  ['white', ['Bílá', 'White']],
  ['black', ['Černá', 'Black']],
  ['grid', ['3D Grid', '3D Grid']],
  ['blur', ['Rozmazat', 'Blur']],
  ['transparent', ['Průhledné', 'Cutout']],
];

const hasCameraApi = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && globalThis.isSecureContext !== false;

function arrayBufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode(...bytes.subarray(i, Math.min(i + step, bytes.length)));
  }
  return btoa(bin);
}

function pickVideoMime() {
  if (typeof MediaRecorder === 'undefined') return '';
  const candidates = ['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  return candidates.find((m) => MediaRecorder.isTypeSupported?.(m)) || '';
}

function fmtSec(sec) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
}

function bgLabel(key) {
  const found = BG_PRESETS.find(([k]) => k === key);
  return found ? t(...found[1]) : key;
}

/**
 * Mounts LabMasking inside `host` (the `.cw-body` container of the Capture Wizard).
 * Returns `{ dispose() }`.
 */
export function mountLabMasking(host, opts) {
  const usesSharedCamera = typeof opts.ensureCameraStream === 'function';

  const st = {
    captureKind: opts.initialKind === 'video' ? 'video' : 'photo', // 'photo' | 'video'
    bgMode: opts.initialBg || 'grid',       // 'dim' | 'white' | 'black' | 'grid' | 'blur' | 'transparent'
    strength: typeof opts.initialStrength === 'number' ? opts.initialStrength : 0.9,
    edgeGlow: typeof opts.initialStrength === 'number' ? opts.initialStrength > 0.05 : true,
    focus: null,          // { x, y } normalized [0..1] or null (Auto)
    popover: '',          // '' | 'bg' | 'menu' | 'shots'
    modelState: 'loading', // 'loading' | 'ready' | 'error'
    backend: '',
    webgpuReason: '',
    lastMs: 0,
    coverage: 0,
    edgeLock: 0,
    quality: 0,
    centerX: 0.5,
    centerY: 0.5,
    motion: 0,
    shiftX: 0,
    shiftY: 0,
    steadySince: 0,
    settledAt: 0,
    stream: null,
    ownsStream: false,
    camReady: false,
    camError: '',
    staticImg: null,      // ImageBitmap when testing from gallery photo
    lenses: [],
    lensIdx: 0,
    torch: false,
    photos: [],           // [{ file, url }]
    recording: false,
    recStartAt: 0,
    recTimer: 0,
    recorder: null,
    recChunks: [],
    videoBlob: null,
    videoUrl: '',
    videoPosterB64: '',
    busy: false,
    disposed: false,
    workerBusy: false,
    pendingStatic: false,
    sourceEpoch: 0,
    seq: 0,
  };

  let worker = null;
  let compositor = null;
  let rafId = 0;
  let lastSegAt = 0;
  let lastTrackAt = 0;
  let videoEl = null;
  let canvasEl = null;

  // Lightweight 64×48 motion & optical-shift tracker (runs at 30 FPS in <0.3 ms)
  const TW = 64,
    TH = 48;
  const trackCanvas = document.createElement('canvas');
  trackCanvas.width = TW;
  trackCanvas.height = TH;
  const trackCtx = trackCanvas.getContext('2d', { willReadFrequently: true });
  let prevTrackLuma = null;
  let currTrackLuma = new Uint8Array(TW * TH);

  function sampleMotionAndShift(src) {
    if (st.staticImg) {
      st.motion *= 0.88;
      if (st.motion < 0.005) st.motion = 0;
      st.shiftX = 0;
      st.shiftY = 0;
      return;
    }
    const now = performance.now();
    if (now - lastTrackAt < 32) return;
    lastTrackAt = now;

    trackCtx.drawImage(src, 0, 0, TW, TH);
    const data = trackCtx.getImageData(0, 0, TW, TH).data;
    for (let i = 0, p = 0; i < currTrackLuma.length; i++, p += 4) {
      currTrackLuma[i] = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
    }
    if (!prevTrackLuma) {
      prevTrackLuma = new Uint8Array(currTrackLuma);
      return;
    }

    let diffSum = 0;
    for (let i = 0; i < currTrackLuma.length; i += 2) {
      diffSum += Math.abs(currTrackLuma[i] - prevTrackLuma[i]);
    }
    const meanDiff = diffSum / (currTrackLuma.length / 2);
    const instMotion = Math.max(0, Math.min(1, (meanDiff - 1.8) / 14));
    const k = instMotion > st.motion ? 0.48 : 0.16;
    st.motion = st.motion + (instMotion - st.motion) * k;
    if (st.motion < 0.01) st.motion = 0;

    if (st.motion < 0.05) {
      if (!st.steadySince) st.steadySince = now;
    } else {
      st.steadySince = 0;
      st.settledAt = 0;
    }

    // Only apply optical-shift glide when neural inference is fast (<= 140 ms, e.g. WebGPU).
    // On slower CPU/WASM paths, accumulating multi-frame shift causes visible lag-snap jumps.
    if (st.lastMs > 0 && st.lastMs <= 140 && st.coverage > 0.02 && instMotion > 0.02 && instMotion < 0.85) {
      const cx = Math.max(12, Math.min(TW - 12, Math.round(st.centerX * TW)));
      const cy = Math.max(10, Math.min(TH - 10, Math.round(st.centerY * TH)));
      let bestDx = 0,
        bestDy = 0,
        bestErr = Infinity;
      for (let dy = -3; dy <= 3; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
          let err = 0;
          for (let py = cy - 7; py <= cy + 7; py += 2) {
            const r0 = py * TW;
            const r1 = (py + dy) * TW;
            for (let px = cx - 9; px <= cx + 9; px += 2) {
              err += Math.abs(prevTrackLuma[r0 + px] - currTrackLuma[r1 + px + dx]);
            }
          }
          err += (Math.abs(dx) + Math.abs(dy)) * 18;
          if (err < bestErr) {
            bestErr = err;
            bestDx = dx;
            bestDy = dy;
          }
        }
      }
      st.shiftX = Math.max(-0.08, Math.min(0.08, st.shiftX + bestDx / TW));
      st.shiftY = Math.max(-0.08, Math.min(0.08, st.shiftY + bestDy / TH));
    } else {
      st.shiftX = 0;
      st.shiftY = 0;
    }

    prevTrackLuma.set(currTrackLuma);
  }

  function renderHtml() {
    host.innerHTML =
      '<div class="cw-stage cw-lab-stage">' +
      '<video class="cw-video cw-lab-src" playsinline autoplay muted></video>' +
      '<canvas class="cw-lab-canvas"></canvas>' +
      '<div class="cw-lab-target" hidden></div>' +
      '<div class="cw-flash" aria-hidden="true"></div>' +
      '<div class="cw-hud-top">' +
      '<span class="cw-badge cw-lab-stat" data-lab-stat><i class="cw-dot"></i><span>' + t('Načítám model…', 'Loading model…') + '</span></span>' +
      '<button type="button" class="cw-icon-glass" data-lab-popover="menu" aria-label="' + e(t('Nastavení LabMasking', 'LabMasking settings')) + '" aria-expanded="false">' + icon('dots', 20) + '</button>' +
      '</div>' +
      '<div class="cw-popover cw-popover-top" data-lab-pop="menu" hidden>' +
      '<div class="cw-pop-list">' +
      '<button type="button" class="cw-pop-item is-on" data-lab-act="edge">' + icon('eye', 18) + '<span>' + t('Reaktivní obrys hran', 'Reactive edge contour') + '</span><i data-lab-edge-lbl>' + t('ZAP', 'ON') + '</i></button>' +
      '<button type="button" class="cw-pop-item is-on" data-lab-act="auto">' + icon('sparkles', 18) + '<span>' + t('Automatický výběr předmětu', 'Auto subject detection') + '</span><i data-lab-auto-lbl>' + t('Auto', 'Auto') + '</i></button>' +
      '<button type="button" class="cw-pop-item" data-lab-act="torch">' + icon('sun', 18) + '<span>' + t('Přisvícení (blesk)', 'Torch light') + '</span><i data-lab-torch-lbl>' + t('VYP', 'OFF') + '</i></button>' +
      '<button type="button" class="cw-pop-item" data-lab-act="lens" hidden>' + icon('camera', 18) + '<span>' + t('Objektiv', 'Lens') + '</span><i data-lab-lens-lbl>' + t('Čočka', 'Lens') + '</i></button>' +
      '<button type="button" class="cw-pop-item" data-lab-act="use-cam" hidden>' + icon('camera', 18) + '<span>' + t('Zpět na živou kameru', 'Back to live camera') + '</span><i>↺</i></button>' +
      '</div>' +
      '</div>' +
      '<div class="cw-lab-rec-pill" hidden><i></i><span>00:00</span></div>' +
      '<p class="cw-cam-err" data-lab-err hidden></p>' +
      '</div>' +
      '<div class="cw-dock cw-dock-glass cw-lab-dock">' +
      '<div class="cw-popover cw-popover-bottom" data-lab-pop="bg" hidden>' +
      '<div class="cw-pop-head"><b>' + t('Studio pozadí', 'Studio backdrop') + '</b></div>' +
      '<div class="cw-lab-bg-grid">' +
      BG_PRESETS.map(
        ([k, lbl]) =>
          '<button type="button" class="cw-bg-chip' + (st.bgMode === k ? ' is-active' : '') + '" data-lab-bg="' + k + '"><i class="cw-sw cw-sw-' + k + '"></i><span>' + e(t(...lbl)) + '</span></button>',
      ).join('') +
      '</div>' +
      '<div class="cw-lab-slider-row">' +
      '<label for="cw-lab-str">' + t('Síla pozadí', 'Backdrop') + '</label>' +
      '<input id="cw-lab-str" type="range" min="0" max="100" value="' + Math.round(st.strength * 100) + '" data-lab-strength aria-label="' + e(t('Intenzita maskování pozadí', 'Background masking strength')) + '">' +
      '<span data-lab-strength-val>' + Math.round(st.strength * 100) + ' %</span>' +
      '</div>' +
      '</div>' +
      '<div class="cw-popover cw-popover-bottom" data-lab-pop="shots" hidden>' +
      '<div class="cw-pop-head"><b>' + t('Zachycené masky', 'Captured masks') + '</b></div>' +
      '<div class="cw-lab-shots" data-lab-shots></div>' +
      '<div class="cw-pop-actions">' +
      '<label class="cw-sec-btn">' + icon('image', 18) + '<span>' + t('Z fotky', 'From photo') + '</span><input type="file" accept="image/*" data-lab-pick-more hidden></label>' +
      '<button type="button" class="cw-done-btn" data-lab-act="save-photos">' + icon('check', 18) + '<span data-lab-save-lbl>' + t('Uložit', 'Save') + '</span></button>' +
      '</div>' +
      '</div>' +
      '<p class="cw-live-tip cw-lab-tip" data-lab-tip>' + e(t('Ťukni na předmět pro zamčení, nebo nech Auto.', 'Tap an object to lock on, or leave on Auto.')) + '</p>' +
      '<div class="cw-dock-bar">' +
      '<div class="cw-kind-pill" role="tablist">' +
      '<button type="button" class="cw-kind-btn' + (st.captureKind === 'photo' ? ' is-active' : '') + '" data-lab-kind="photo">' + icon('camera', 14) + '<span>' + t('Foto', 'Photo') + '</span></button>' +
      '<button type="button" class="cw-kind-btn' + (st.captureKind === 'video' ? ' is-active' : '') + '" data-lab-kind="video">' + icon('film', 14) + '<span>' + t('Video', 'Video') + '</span></button>' +
      '</div>' +
      '<button type="button" class="cw-done-btn cw-lab-save-pill" data-lab-act="save-photos" hidden>' + icon('check', 16) + '<span data-lab-save-pill-lbl>' + t('Uložit', 'Save') + '</span></button>' +
      '</div>' +
      '<div class="cw-controls">' +
      '<label class="cw-sec-btn" data-lab-pick-btn title="' + e(t('Otestovat na fotce ze zařízení', 'Test on a photo from device')) + '">' + icon('image', 20) + '<span>' + t('Z fotky', 'Photo') + '</span><input type="file" accept="image/*" data-lab-pick hidden></label>' +
      '<button type="button" class="cw-stack-btn" data-lab-popover="shots" data-lab-stack-btn hidden aria-label="' + e(t('Zachycené fotky', 'Captured photos')) + '"><img src="" alt=""><span data-lab-stack-count>0</span></button>' +
      '<button type="button" class="cw-shutter' + (st.captureKind === 'video' ? ' is-video' : '') + '" data-lab-act="shutter" aria-label="' + e(t('Vyfotit / natočit s maskou', 'Capture masked photo or video')) + '"><span></span></button>' +
      '<button type="button" class="cw-sec-btn cw-bg-trigger" data-lab-popover="bg" aria-expanded="false"><i class="cw-sw cw-sw-' + st.bgMode + '" data-lab-bg-sw></i><span data-lab-bg-lbl>' + e(bgLabel(st.bgMode)) + '</span>' + icon('down', 15) + '</button>' +
      '</div>' +
      '<p class="cw-note" data-lab-note aria-live="polite"></p>' +
      '</div>' +
      '<div class="cw-lab-vid-sheet" data-lab-vid-sheet hidden>' +
      '<video controls playsinline></video>' +
      '<div class="cw-lab-vid-acts">' +
      '<button type="button" class="cw-sec-btn" data-lab-act="vid-discard">' + icon('trash', 16) + '<span>' + t('Zahodit', 'Discard') + '</span></button>' +
      '<a class="cw-sec-btn" data-lab-vid-dl download="rarityfolio-masked.mp4">' + icon('download', 16) + '<span>' + t('Stáhnout', 'Download') + '</span></a>' +
      '<button type="button" class="cw-done-btn" data-lab-act="vid-save">' + icon('check', 16) + '<span>' + t('Uložit video', 'Save video') + '</span></button>' +
      '</div></div>';

    videoEl = host.querySelector('video.cw-lab-src');
    canvasEl = host.querySelector('canvas.cw-lab-canvas');
    compositor = createMaskCompositor(canvasEl);
  }

  function setNote(text, isErr = false) {
    const el = host.querySelector('[data-lab-note]');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('is-err', isErr);
  }

  function updatePopoversUi() {
    for (const pop of host.querySelectorAll('[data-lab-pop]')) {
      pop.hidden = pop.dataset.labPop !== st.popover;
    }
    for (const btn of host.querySelectorAll('[data-lab-popover]')) {
      const open = btn.dataset.labPopover === st.popover;
      btn.classList.toggle('is-active', open);
      btn.setAttribute('aria-expanded', String(open));
    }
  }

  function updateBgTriggerUi() {
    const sw = host.querySelector('[data-lab-bg-sw]');
    if (sw) sw.className = 'cw-sw cw-sw-' + st.bgMode;
    const lbl = host.querySelector('[data-lab-bg-lbl]');
    if (lbl) lbl.textContent = bgLabel(st.bgMode);
    for (const el of host.querySelectorAll('[data-lab-bg]')) {
      el.classList.toggle('is-active', el.dataset.labBg === st.bgMode);
    }
  }

  function updateStatusBadge() {
    const badge = host.querySelector('[data-lab-stat]');
    if (!badge) return;
    const span = badge.querySelector('span');
    badge.classList.remove('is-ok', 'is-mid', 'is-low');
    if (st.modelState === 'loading') {
      span.textContent = t('Načítám AI masku (4,4 MB)…', 'Loading AI mask (4.4 MB)…');
    } else if (st.modelState === 'error') {
      badge.classList.add('is-low');
      span.textContent = t('Maska nedostupná', 'Mask unavailable');
    } else {
      const pct = Math.round(st.edgeLock * 100);
      const q = st.quality;
      if (q >= 0.72 && st.motion < 0.14) badge.classList.add('is-ok');
      else if (q >= 0.38) badge.classList.add('is-mid');
      else badge.classList.add('is-low');
      const bk = st.backend === 'webgpu' ? 'GPU' : 'WASM';
      const ms = st.lastMs ? ` · ${st.lastMs} ms` : '';
      const edgeLbl = st.coverage > 0.02 ? t(`Hrany ${pct}%`, `Edges ${pct}%`) : t('Hledám…', 'Scanning…');
      span.textContent = `${edgeLbl} · ${bk}${ms}`;
    }
  }

  function updateFocusUi() {
    const autoBtn = host.querySelector('[data-lab-act="auto"]');
    const autoLbl = host.querySelector('[data-lab-auto-lbl]');
    const tgt = host.querySelector('.cw-lab-target');
    if (autoBtn) autoBtn.classList.toggle('is-on', !st.focus);
    if (autoLbl) autoLbl.textContent = st.focus ? t('Odemknout', 'Unlock') : t('Auto', 'Auto');
    if (tgt) {
      if (st.focus) {
        tgt.hidden = false;
        tgt.style.left = (st.focus.x * 100).toFixed(1) + '%';
        tgt.style.top = (st.focus.y * 100).toFixed(1) + '%';
      } else {
        tgt.hidden = true;
      }
    }
  }

  function updateShotsUi() {
    const count = st.photos.length;
    const strip = host.querySelector('[data-lab-shots]');
    const pickBtn = host.querySelector('[data-lab-pick-btn]');
    const stackBtn = host.querySelector('[data-lab-stack-btn]');
    const savePill = host.querySelector('.cw-lab-save-pill');
    const saveLbl = (opts.getItemId() ? t('Uložit', 'Save') : t('Použít', 'Use')) + (count ? ` (${count})` : '');

    if (pickBtn) pickBtn.hidden = count > 0;
    if (stackBtn) {
      stackBtn.hidden = count === 0;
      if (count > 0) {
        const last = st.photos[count - 1];
        const img = stackBtn.querySelector('img');
        if (img) img.src = last.url;
        const cntEl = stackBtn.querySelector('[data-lab-stack-count]');
        if (cntEl) cntEl.textContent = String(count);
      }
    }
    if (savePill) {
      savePill.hidden = count === 0 || st.recording;
      const lbl = savePill.querySelector('[data-lab-save-pill-lbl]');
      if (lbl) lbl.textContent = saveLbl;
    }
    const popSaveLbl = host.querySelector('[data-lab-save-lbl]');
    if (popSaveLbl) popSaveLbl.textContent = saveLbl;

    if (strip) {
      strip.innerHTML = st.photos
        .map(
          (p, i) =>
            '<div class="cw-lab-shot"><img src="' + p.url + '" alt=""><a href="' + p.url + '" download="' + e(p.file.name) + '" class="cw-lab-shot-dl" aria-label="' + e(t('Stáhnout', 'Download')) + '">' + icon('download', 14) + '</a><button type="button" class="cw-lab-shot-rm" data-lab-rm="' + i + '" aria-label="' + e(t('Odebrat', 'Remove')) + '">×</button></div>',
        )
        .join('');
    }
    if (count === 0 && st.popover === 'shots') {
      st.popover = '';
      updatePopoversUi();
    }
  }

  function updateCamUi() {
    const stage = host.querySelector('.cw-lab-stage');
    if (stage) stage.classList.toggle('is-static', !!st.staticImg);

    const errEl = host.querySelector('[data-lab-err]');
    if (errEl) {
      const show = !!st.camError && !st.staticImg;
      errEl.hidden = !show;
      errEl.textContent = st.camError;
    }
    const lenses = usesSharedCamera ? opts.getLenses?.() || [] : st.lenses;
    const lensIdx = usesSharedCamera ? opts.getLensIdx?.() || 0 : st.lensIdx;
    const torchOn = usesSharedCamera ? !!opts.isTorchOn?.() : st.torch;

    const lensBtn = host.querySelector('[data-lab-act="lens"]');
    if (lensBtn) {
      lensBtn.hidden = lenses.length < 2 || !!st.staticImg;
      const lbl = lensBtn.querySelector('[data-lab-lens-lbl]');
      if (lbl && lenses[lensIdx]) lbl.textContent = shortLensName(lenses[lensIdx].label, lensIdx);
    }
    const torchBtn = host.querySelector('[data-lab-act="torch"]');
    if (torchBtn) {
      torchBtn.hidden = !!st.staticImg;
      torchBtn.classList.toggle('is-on', torchOn);
      const tLbl = torchBtn.querySelector('[data-lab-torch-lbl]');
      if (tLbl) tLbl.textContent = torchOn ? t('ZAP', 'ON') : t('VYP', 'OFF');
    }
    const backCam = host.querySelector('[data-lab-act="use-cam"]');
    if (backCam) backCam.hidden = !st.staticImg;
  }

  function initWorker() {
    worker = new Worker('/lab-mask-worker.js', { type: 'module' });
    worker.onmessage = (ev) => {
      if (st.disposed) return;
      const m = ev.data || {};
      if (m.type === 'init') {
        st.modelState = m.ok ? 'ready' : 'error';
        st.backend = m.backend || '';
        st.webgpuReason = m.webgpuReason || '';
        if (st.webgpuReason) console.info('[LabMasking] WebGPU fallback:', st.webgpuReason);
        updateStatusBadge();
        if (m.ok && st.staticImg) triggerStaticSegment();
      } else if (m.type === 'segment') {
        st.workerBusy = false;
        const stale = m.epoch !== st.sourceEpoch;
        if (!stale && !m.error) {
          st.lastMs = m.ms || 0;
          st.coverage = m.bbox?.coverage || 0;
          st.edgeLock = m.bbox?.edgeLock || 0;
          st.quality = m.bbox?.quality || 0;
          if (m.bbox && st.coverage > 0.02) {
            st.centerX = m.bbox.cx ?? 0.5;
            st.centerY = m.bbox.cy ?? 0.5;
          }
          st.shiftX = 0;
          st.shiftY = 0;
          if (st.steadySince && performance.now() - st.steadySince > 250) st.settledAt = performance.now();
          st.backend = m.backend || st.backend;
          if (st.modelState !== 'ready') st.modelState = 'ready';
          compositor?.updateMask(new Uint8Array(m.alpha), m.width, m.height);
          updateStatusBadge();
          const tip = host.querySelector('[data-lab-tip]');
          if (tip) {
            tip.classList.remove('is-ok', 'is-mid', 'is-low');
            const pct = Math.round(st.edgeLock * 100);
            if (st.coverage > 0.02 && st.quality >= 0.72) {
              tip.textContent = st.focus
                ? t(`Hrany zamčeny (${pct} %) ✓ · Připraveno`, `Edges locked (${pct}%) ✓ · Ready`)
                : t(`Hrany zamčeny (${pct} %) ✓ · Ťukni pro uzamčení`, `Edges locked (${pct}%) ✓ · Tap to lock`);
              tip.classList.add('is-ok');
            } else if (st.coverage > 0.02 && st.quality >= 0.38) {
              tip.textContent = t(`Částečný obrys (${pct} %) · Klidnější ruka`, `Partial outline (${pct}%) · Hold steady`);
              tip.classList.add('is-mid');
            } else {
              tip.textContent = t('Hledám hrany · Namiř proti kontrastu', 'Searching edges · Aim against contrast');
              tip.classList.add('is-low');
            }
          }
        }
        if (st.pendingStatic && st.staticImg && st.modelState === 'ready') {
          st.pendingStatic = false;
          requestSegment(st.staticImg);
        }
      }
    };
    worker.onerror = () => {
      st.modelState = 'error';
      st.workerBusy = false;
      updateStatusBadge();
    };
    worker.postMessage({ type: 'init', id: ++st.seq });
  }

  function activeSource() {
    if (st.staticImg) return st.staticImg;
    if (st.camReady && videoEl && videoEl.videoWidth > 0 && videoEl.videoHeight > 0) return videoEl;
    return null;
  }

  async function requestSegment(src) {
    if (!worker || st.workerBusy || st.modelState === 'error' || !src) return;
    st.workerBusy = true;
    const epoch = st.sourceEpoch;
    try {
      const bitmap = await createImageBitmap(src);
      if (st.disposed || epoch !== st.sourceEpoch) {
        bitmap.close();
        st.workerBusy = false;
        if (st.pendingStatic && st.staticImg) {
          st.pendingStatic = false;
          requestSegment(st.staticImg);
        }
        return;
      }
      worker.postMessage(
        {
          type: 'segment',
          id: ++st.seq,
          epoch,
          bitmap,
          focus: st.focus,
          threshold: 0.48,
          closeHoles: true,
        },
        [bitmap],
      );
    } catch {
      st.workerBusy = false;
    }
  }

  function triggerStaticSegment() {
    if (!st.staticImg) return;
    if (st.modelState !== 'ready' || st.workerBusy) {
      st.pendingStatic = true;
      return;
    }
    st.pendingStatic = false;
    requestSegment(st.staticImg);
  }

  function renderLoop() {
    if (st.disposed) return;
    const src = activeSource();
    if (src && compositor) {
      const sw = src.videoWidth || src.width || 0;
      const sh = src.videoHeight || src.height || 0;
      const k = Math.min(1, 1280 / Math.max(sw, sh, 1));
      const rw = Math.max(2, Math.round((sw * k) / 2) * 2);
      const rh = Math.max(2, Math.round((sh * k) / 2) * 2);

      sampleMotionAndShift(src);

      compositor.render(src, {
        width: rw,
        height: rh,
        bgMode: st.bgMode,
        strength: st.strength,
        edgeGlow: st.edgeGlow && !st.recording,
        exportMode: st.recording,
        shiftX: st.shiftX,
        shiftY: st.shiftY,
        motion: st.motion,
        quality: st.quality,
        centerX: st.centerX,
        centerY: st.centerY,
      });

      if (!st.staticImg && st.modelState === 'ready' && !st.workerBusy) {
        const now = performance.now();
        const isLockedSteady = st.settledAt && st.steadySince && now - st.steadySince > 650 && st.motion < 0.04;
        const minGap = st.backend === 'webgpu' ? 33 : 80;
        if (!isLockedSteady && now - lastSegAt >= minGap) {
          lastSegAt = now;
          requestSegment(src);
        }
      }
    }
    rafId = requestAnimationFrame(renderLoop);
  }

  async function attachStream(stream) {
    if (!stream || st.disposed) return;
    st.stream = stream;
    if (videoEl) {
      if (videoEl.srcObject !== stream) videoEl.srcObject = stream;
      await videoEl.play().catch(() => {});
    }
    st.camReady = true;
    st.camError = '';
    updateCamUi();
  }

  async function startCamera(explicitDeviceId = '') {
    st.camError = '';
    updateCamUi();

    if (usesSharedCamera && !explicitDeviceId) {
      const stream = await opts.ensureCameraStream();
      if (st.disposed) return;
      if (stream) {
        st.ownsStream = false;
        await attachStream(stream);
      } else {
        st.camReady = false;
        st.camError = opts.getCamError?.() || t('Živá kamera není dostupná — nahraj testovací fotku přes „Z fotky“!', 'Live camera unavailable — pick a photo via "Photo"!');
        updateCamUi();
      }
      return;
    }

    stopOwnCamera();
    if (!hasCameraApi()) {
      st.camError = t('Živá kamera není dostupná — nahraj testovací fotku přes „Z fotky“!', 'Live camera unavailable — pick a photo via "Photo"!');
      updateCamUi();
      return;
    }
    const base = explicitDeviceId
      ? { deviceId: { exact: explicitDeviceId }, width: { ideal: 1280 }, height: { ideal: 960 } }
      : { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 960 } };
    try {
      let stream = await navigator.mediaDevices.getUserMedia({ video: base, audio: false });
      if (st.disposed) {
        for (const tr of stream.getTracks()) tr.stop();
        return;
      }
      if (!explicitDeviceId) {
        try {
          stream = await pickBestCloseUpLens(stream, base, '');
        } catch {}
      }
      st.ownsStream = true;
      st.lenses = await listBackCameras();
      const curId = stream.getVideoTracks()[0]?.getSettings?.().deviceId || '';
      const found = st.lenses.findIndex((l) => l.deviceId === curId);
      if (found >= 0) st.lensIdx = found;
      await attachStream(stream);
    } catch {
      st.camError = t('Kameru se nepodařilo spustit. Můžeš vyzkoušet živé klíčování na fotce přes „Z fotky“.', 'Could not start camera. You can still test live masking on any photo via "Photo".');
      updateCamUi();
    }
  }

  function stopOwnCamera() {
    if (videoEl) videoEl.srcObject = null;
    if (st.ownsStream && st.stream) {
      for (const tr of st.stream.getTracks()) tr.stop();
    }
    st.stream = null;
    st.ownsStream = false;
    st.camReady = false;
    st.torch = false;
  }

  function flashShutter() {
    const fl = host.querySelector('.cw-flash');
    if (!fl) return;
    fl.classList.add('is-on');
    setTimeout(() => fl.classList.remove('is-on'), 140);
  }

  async function captureMaskedPhoto() {
    const src = activeSource();
    if (!src || !compositor || st.busy) return;
    st.busy = true;
    flashShutter();
    try {
      const sw = src.videoWidth || src.width;
      const sh = src.videoHeight || src.height;
      const k = Math.min(1, 1600 / Math.max(sw, sh, 1));
      const ew = Math.max(2, Math.round(sw * k));
      const eh = Math.max(2, Math.round(sh * k));

      compositor.render(src, {
        width: ew,
        height: eh,
        bgMode: st.bgMode,
        strength: st.strength,
        edgeGlow: false,
        exportMode: true,
        shiftX: st.shiftX,
        shiftY: st.shiftY,
      });

      const isAlpha = st.bgMode === 'transparent';
      const mime = isAlpha ? 'image/png' : 'image/webp';
      const blob = await new Promise((res) =>
        canvasEl.toBlob((b) => (b ? res(b) : canvasEl.toBlob(res, isAlpha ? 'image/png' : 'image/jpeg', 0.92)), mime, 0.92),
      );
      if (!blob) throw new Error('invalid_image');
      const ext = blob.type === 'image/png' ? 'png' : blob.type === 'image/webp' ? 'webp' : 'jpg';
      const file = new File([blob], `labmask-${st.bgMode}-${Date.now()}.${ext}`, { type: blob.type });
      st.photos.push({ file, url: URL.createObjectURL(blob) });
      updateShotsUi();
      toast(t('Maskovaná fotka zachycena.', 'Masked photo captured.'));
    } catch (err) {
      toast(message(err));
    } finally {
      st.busy = false;
    }
  }

  function toggleVideoRecord() {
    if (st.recording) {
      stopVideoRecord();
      return;
    }
    const src = activeSource();
    if (!src || !canvasEl?.captureStream || typeof MediaRecorder === 'undefined') {
      toast(t('Nahrávání videa z plátna není v tomto prohlížeči podporováno.', 'Canvas video recording is not supported in this browser.'));
      return;
    }
    st.popover = '';
    updatePopoversUi();
    // Grab a crisp JPEG poster frame right at recording start
    st.videoPosterB64 = '';
    try {
      const dataUrl = canvasEl.toDataURL('image/jpeg', 0.8);
      if (dataUrl.startsWith('data:image/jpeg;base64,')) st.videoPosterB64 = dataUrl.slice('data:image/jpeg;base64,'.length);
    } catch {}
    const mime = pickVideoMime();
    try {
      const stream = canvasEl.captureStream(30);
      st.recChunks = [];
      st.recorder = mime ? new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 4500000 }) : new MediaRecorder(stream);
      st.recorder.ondataavailable = (ev) => {
        if (ev.data?.size) st.recChunks.push(ev.data);
      };
      st.recorder.onstop = () => {
        const type = st.recorder?.mimeType || mime || 'video/webm';
        st.videoBlob = new Blob(st.recChunks, { type });
        if (st.videoUrl) URL.revokeObjectURL(st.videoUrl);
        st.videoUrl = URL.createObjectURL(st.videoBlob);
        showVideoPreview();
      };
      st.recorder.start(250);
      st.recording = true;
      st.recStartAt = Date.now();
      host.querySelector('[data-lab-act="shutter"]')?.classList.add('is-recording');
      const pill = host.querySelector('.cw-lab-rec-pill');
      if (pill) {
        pill.hidden = false;
        pill.querySelector('span').textContent = '00:00';
      }
      clearInterval(st.recTimer);
      st.recTimer = setInterval(() => {
        const sec = (Date.now() - st.recStartAt) / 1000;
        const sp = host.querySelector('.cw-lab-rec-pill span');
        if (sp) sp.textContent = fmtSec(sec);
        if (sec >= 30) stopVideoRecord();
      }, 250);
      updateShotsUi();
    } catch (err) {
      toast(t('Nepodařilo se spustit nahrávání: ', 'Could not start recording: ') + (err?.message || ''));
    }
  }

  function stopVideoRecord() {
    if (!st.recording) return;
    st.recording = false;
    clearInterval(st.recTimer);
    st.recTimer = 0;
    host.querySelector('[data-lab-act="shutter"]')?.classList.remove('is-recording');
    const pill = host.querySelector('.cw-lab-rec-pill');
    if (pill) pill.hidden = true;
    try {
      st.recorder?.stop();
    } catch {}
    updateShotsUi();
  }

  function showVideoPreview() {
    const sheet = host.querySelector('[data-lab-vid-sheet]');
    if (!sheet || !st.videoUrl) return;
    const v = sheet.querySelector('video');
    v.src = st.videoUrl;
    const dl = sheet.querySelector('[data-lab-vid-dl]');
    const isMp4 = (st.videoBlob?.type || '').includes('mp4');
    dl.href = st.videoUrl;
    dl.download = 'rarityfolio-masked.' + (isMp4 ? 'mp4' : 'webm');
    sheet.hidden = false;
  }

  async function saveRecordedVideo() {
    if (!st.videoBlob || st.busy) return;
    st.busy = true;
    setNote(t('Ukládám maskované video…', 'Saving masked video…'));
    try {
      const itemId = await opts.ensureItemId();
      const buf = await st.videoBlob.arrayBuffer();
      const parts = Math.max(1, Math.ceil(buf.byteLength / MODEL_CHUNK_BYTES));
      const uid = 'v_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
      for (let p = 0; p < parts; p++) {
        const pct = Math.round(((p + 1) / parts) * 100);
        setNote(t('Nahrávám video (' + pct + ' %)…', 'Uploading video (' + pct + '%)…'));
        const slice = buf.slice(p * MODEL_CHUNK_BYTES, Math.min((p + 1) * MODEL_CHUNK_BYTES, buf.byteLength));
        await api(
          'v2/items/capture-local-video',
          {
            item: itemId,
            upload: uid,
            part: p,
            parts,
            data: arrayBufferToBase64(slice),
            ...(p === parts - 1 && st.videoPosterB64 ? { poster: st.videoPosterB64 } : {}),
          },
          { timeout: 120000 },
        );
      }
      toast(t('Maskované video uloženo.', 'Masked video saved.'));
      opts.finishSaved({ itemId, mode: 'video' });
    } catch (err) {
      if (err?.message === opts.cancelSentinel) {
        setNote('');
      } else {
        setNote(err?.message && !/^[a-z0-9_]+$/.test(err.message) ? err.message : message(err), true);
      }
    } finally {
      st.busy = false;
    }
  }

  async function saveCapturedPhotos() {
    if (!st.photos.length || st.busy) return;
    const files = st.photos.map((p) => p.file);
    if (!opts.getItemId() && opts.onPhotosReady) {
      opts.finishPhotos({ files, roles: files.map((_, i) => (i === 0 ? 'front' : 'detail')), identify: false });
      return;
    }
    st.busy = true;
    setNote(t('Nahrávám fotky…', 'Uploading photos…'));
    try {
      const itemId = await opts.ensureItemId();
      for (let i = 0; i < files.length; i++) {
        setNote(t('Nahrávám fotku ', 'Uploading photo ') + (i + 1) + ' / ' + files.length + '…');
        await uploadPhoto(itemId, files[i], i === 0 ? 'front' : 'detail');
      }
      toast(t('Maskované fotky uloženy (' + files.length + ').', 'Masked photos saved (' + files.length + ').'));
      opts.finishSaved({ itemId, mode: 'photos' });
    } catch (err) {
      if (err?.message === opts.cancelSentinel) {
        setNote('');
      } else {
        setNote(err?.message && !/^[a-z0-9_]+$/.test(err.message) ? err.message : message(err), true);
      }
    } finally {
      st.busy = false;
    }
  }

  async function onClick(ev) {
    const dlLink = ev.target.closest?.('[data-lab-vid-dl]');
    if (dlLink && globalThis.Capacitor?.Plugins?.NativeCapture?.shareBase64 && st.videoBlob) {
      ev.preventDefault();
      try {
        const buf = await st.videoBlob.arrayBuffer();
        const isMp4 = (st.videoBlob.type || '').includes('mp4');
        await globalThis.Capacitor.Plugins.NativeCapture.shareBase64({
          data: arrayBufferToBase64(buf),
          filename: 'rarityfolio-masked.' + (isMp4 ? 'mp4' : 'webm'),
          mime: st.videoBlob.type || 'video/mp4',
        });
      } catch (err) {
        toast(message(err));
      }
      return;
    }

    const popBtn = ev.target.closest?.('[data-lab-popover]');
    if (popBtn && !st.recording) {
      const next = popBtn.dataset.labPopover;
      st.popover = st.popover === next ? '' : next;
      updatePopoversUi();
      return;
    }

    const bgBtn = ev.target.closest?.('[data-lab-bg]');
    if (bgBtn) {
      st.bgMode = bgBtn.dataset.labBg;
      updateBgTriggerUi();
      return;
    }

    const kindBtn = ev.target.closest?.('[data-lab-kind]');
    if (kindBtn && !st.recording) {
      st.captureKind = kindBtn.dataset.labKind;
      for (const el of host.querySelectorAll('[data-lab-kind]')) el.classList.toggle('is-active', el === kindBtn);
      host.querySelector('[data-lab-act="shutter"]')?.classList.toggle('is-video', st.captureKind === 'video');
      return;
    }

    const rmBtn = ev.target.closest?.('[data-lab-rm]');
    if (rmBtn) {
      const idx = Number(rmBtn.dataset.labRm);
      const [removed] = st.photos.splice(idx, 1);
      if (removed?.url) URL.revokeObjectURL(removed.url);
      updateShotsUi();
      return;
    }

    const actBtn = ev.target.closest?.('[data-lab-act]');
    if (actBtn) {
      const act = actBtn.dataset.labAct;
      if (act === 'auto') {
        st.focus = null;
        updateFocusUi();
        triggerStaticSegment();
        st.popover = '';
        updatePopoversUi();
        return;
      }
      if (act === 'edge') {
        st.edgeGlow = !st.edgeGlow;
        actBtn.classList.toggle('is-on', st.edgeGlow);
        const lbl = actBtn.querySelector('[data-lab-edge-lbl]');
        if (lbl) lbl.textContent = st.edgeGlow ? t('ZAP', 'ON') : t('VYP', 'OFF');
        return;
      }
      if (act === 'torch') {
        if (usesSharedCamera && opts.toggleTorch) {
          await opts.toggleTorch();
        } else {
          const track = st.stream?.getVideoTracks?.()[0];
          if (!track?.getCapabilities?.()?.torch) return toast(t('Tento objektiv nepodporuje přisvícení.', 'This lens does not support torch.'));
          st.torch = !st.torch;
          await track.applyConstraints({ advanced: [{ torch: st.torch }] }).catch(() => (st.torch = false));
        }
        updateCamUi();
        return;
      }
      if (act === 'lens') {
        if (usesSharedCamera && opts.switchLens) {
          const nextStream = await opts.switchLens();
          if (nextStream) await attachStream(nextStream);
        } else if (st.lenses.length > 1) {
          st.lensIdx = (st.lensIdx + 1) % st.lenses.length;
          await startCamera(st.lenses[st.lensIdx].deviceId);
        }
        updateCamUi();
        return;
      }
      if (act === 'use-cam') {
        st.sourceEpoch++;
        st.pendingStatic = false;
        st.staticImg?.close?.();
        st.staticImg = null;
        compositor?.clearMask();
        st.popover = '';
        updatePopoversUi();
        updateCamUi();
        if (!st.stream) startCamera();
        return;
      }
      if (act === 'shutter') {
        if (st.captureKind === 'video') toggleVideoRecord();
        else await captureMaskedPhoto();
        return;
      }
      if (act === 'save-photos') {
        await saveCapturedPhotos();
        return;
      }
      if (act === 'vid-discard') {
        const sheet = host.querySelector('[data-lab-vid-sheet]');
        if (sheet) sheet.hidden = true;
        if (st.videoUrl) URL.revokeObjectURL(st.videoUrl);
        st.videoUrl = '';
        st.videoBlob = null;
        return;
      }
      if (act === 'vid-save') {
        await saveRecordedVideo();
        return;
      }
    }

    // Dismiss open popover when clicking outside any popover box
    if (st.popover && !ev.target.closest?.('[data-lab-pop]')) {
      st.popover = '';
      updatePopoversUi();
    }
  }

  function onInput(ev) {
    if (ev.target.matches?.('[data-lab-strength]')) {
      const v = Number(ev.target.value) || 0;
      st.strength = Math.max(0, Math.min(1, v / 100));
      const lbl = host.querySelector('[data-lab-strength-val]');
      if (lbl) lbl.textContent = Math.round(st.strength * 100) + ' %';
    }
  }

  async function loadTestPhoto(file) {
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      st.sourceEpoch++;
      st.staticImg?.close?.();
      st.staticImg = bmp;
      st.focus = null;
      st.motion = 0.35;
      st.shiftX = 0;
      st.shiftY = 0;
      st.popover = '';
      compositor?.clearMask();
      updatePopoversUi();
      updateFocusUi();
      updateCamUi();
      triggerStaticSegment();
    } catch (err) {
      toast(message(err));
    }
  }

  async function onChange(ev) {
    if ((ev.target.matches?.('[data-lab-pick]') || ev.target.matches?.('[data-lab-pick-more]')) && ev.target.files?.[0]) {
      const file = ev.target.files[0];
      ev.target.value = '';
      await loadTestPhoto(file);
    }
  }

  function onCanvasTap(ev) {
    if (!canvasEl || ev.target !== canvasEl) return;
    if (st.popover) {
      st.popover = '';
      updatePopoversUi();
      return;
    }
    const rect = canvasEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return;

    // Aspect-aware coordinate mapping for both object-fit: cover (live) and contain (static)
    const cw = canvasEl.width || rect.width;
    const ch = canvasEl.height || rect.height;
    const canvasAr = cw / ch;
    const rectAr = rect.width / rect.height;
    let drawW = rect.width,
      drawH = rect.height,
      offX = 0,
      offY = 0;
    const isContain = !!st.staticImg;
    if (isContain) {
      if (canvasAr > rectAr) {
        drawH = rect.width / canvasAr;
        offY = (rect.height - drawH) / 2;
      } else {
        drawW = rect.height * canvasAr;
        offX = (rect.width - drawW) / 2;
      }
    } else {
      if (canvasAr > rectAr) {
        drawW = rect.height * canvasAr;
        offX = (rect.width - drawW) / 2;
      } else {
        drawH = rect.width / canvasAr;
        offY = (rect.height - drawH) / 2;
      }
    }

    const x = Math.max(0.02, Math.min(0.98, (ev.clientX - rect.left - offX) / drawW));
    const y = Math.max(0.02, Math.min(0.98, (ev.clientY - rect.top - offY) / drawH));
    st.focus = { x, y };
    updateFocusUi();
    triggerStaticSegment();
  }

  renderHtml();
  host.addEventListener('click', onClick);
  host.addEventListener('input', onInput);
  host.addEventListener('change', onChange);
  canvasEl.addEventListener('pointerdown', onCanvasTap);

  initWorker();
  startCamera();
  rafId = requestAnimationFrame(renderLoop);

  return {
    dispose() {
      st.disposed = true;
      cancelAnimationFrame(rafId);
      clearInterval(st.recTimer);
      try {
        if (st.recording) st.recorder?.stop();
      } catch {}
      stopOwnCamera();
      st.staticImg?.close?.();
      try {
        worker?.terminate();
      } catch {}
      try {
        compositor?.dispose();
      } catch {}
      for (const p of st.photos) if (p.url) URL.revokeObjectURL(p.url);
      if (st.videoUrl) URL.revokeObjectURL(st.videoUrl);
      host.removeEventListener('click', onClick);
      host.removeEventListener('input', onInput);
      host.removeEventListener('change', onChange);
    },
  };
}
