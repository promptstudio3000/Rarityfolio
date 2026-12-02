// LabMasking · Experimental live object-keying studio camera for both photos and video.
// Combines off-thread U²-Netp ONNX segmentation (lab-mask-worker.js) with a 60 FPS WebGL2
// joint-bilateral guided compositor (lab-mask-gl.js) and supports:
//  - 6 live studio backgrounds: Dim, Studio White, Studio Black, 3D Grid, Bokeh Blur, Transparent
//  - Smooth background dimming / replacement slider (0–100%)
//  - Tap-to-lock subject isolation (connected component around tap point) + Auto reset
//  - Live masked photo capture (PNG alpha in Transparent mode, WebP/JPEG in studio modes)
//  - Live masked video recording via canvas.captureStream(30) + MediaRecorder (with live bg switching)
//  - Gallery / test-photo mode so live masking works even without a camera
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

/**
 * Mounts LabMasking inside `host` (the `.cw-body` container of the Capture Wizard).
 * Returns `{ dispose() }`.
 */
export function mountLabMasking(host, opts) {
  const st = {
    captureKind: 'photo', // 'photo' | 'video'
    bgMode: 'grid',       // 'dim' | 'white' | 'black' | 'grid' | 'blur' | 'transparent'
    strength: 0.9,
    edgeGlow: true,
    focus: null,          // { x, y } normalized [0..1] or null (Auto)
    modelState: 'loading', // 'loading' | 'ready' | 'error'
    backend: '',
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
    camReady: false,
    camError: '',
    staticImg: null,      // HTMLImageElement / ImageBitmap when testing from gallery photo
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
      // Gently decay any brief scan shimmer down to 0 (dead-straight locked line)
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

    // 1. Live motion energy (mean abs diff)
    let diffSum = 0;
    for (let i = 0; i < currTrackLuma.length; i += 2) {
      diffSum += Math.abs(currTrackLuma[i] - prevTrackLuma[i]);
    }
    const meanDiff = diffSum / (currTrackLuma.length / 2);
    const instMotion = Math.max(0, Math.min(1, (meanDiff - 1.8) / 14));
    // Fast attack when moving, smooth calm settle when stopping
    const k = instMotion > st.motion ? 0.48 : 0.16;
    st.motion = st.motion + (instMotion - st.motion) * k;
    if (st.motion < 0.01) st.motion = 0;

    if (st.motion < 0.05) {
      if (!st.steadySince) st.steadySince = now;
    } else {
      st.steadySince = 0;
      st.settledAt = 0;
    }

    // 2. Fast ±3px block-matching around subject centroid to glide the mask at 30-60 FPS
    if (st.coverage > 0.02 && instMotion > 0.02 && instMotion < 0.85) {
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
          // Slight center bias prevents noise drift when flat
          err += (Math.abs(dx) + Math.abs(dy)) * 18;
          if (err < bestErr) {
            bestErr = err;
            bestDx = dx;
            bestDy = dy;
          }
        }
      }
      st.shiftX = Math.max(-0.12, Math.min(0.12, st.shiftX + bestDx / TW));
      st.shiftY = Math.max(-0.12, Math.min(0.12, st.shiftY + bestDy / TH));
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
      '<div class="cw-badges">' +
      '<span class="cw-badge cw-lab-stat" data-lab-stat><i class="cw-dot"></i><span>' + t('Načítám model…', 'Loading model…') + '</span></span>' +
      '</div>' +
      '<div class="cw-cam-tools">' +
      '<button type="button" class="cw-pill is-on" data-lab-act="auto" title="' + e(t('Automatický výběr předmětu', 'Automatic subject detection')) + '">' + icon('sparkles', 14) + '<span>' + t('Auto', 'Auto') + '</span></button>' +
      '<button type="button" class="cw-pill is-on" data-lab-act="edge" title="' + e(t('Zvýraznit obrys v náhledu', 'Highlight cutout edge in preview')) + '">' + icon('eye', 14) + '<span>' + t('Obrys', 'Edge') + '</span></button>' +
      '<button type="button" class="cw-pill" data-lab-act="lens" hidden>' + icon('camera', 14) + '<span>' + t('Čočka', 'Lens') + '</span></button>' +
      '<button type="button" class="cw-pill" data-lab-act="torch" aria-label="' + e(t('Přisvícení', 'Torch')) + '">' + icon('sun', 14) + '</button>' +
      '</div></div>' +
      '<div class="cw-lab-rec-pill" hidden><i></i><span>00:00</span></div>' +
      '<p class="cw-live-tip cw-lab-tip" data-lab-tip>' + e(t('Ťukni na předmět pro zamčení, nebo nech Auto.', 'Tap an object to lock on, or leave on Auto.')) + '</p>' +
      '<p class="cw-cam-err" data-lab-err hidden></p>' +
      '<div class="cw-lab-vid-sheet" data-lab-vid-sheet hidden>' +
      '<video controls playsinline></video>' +
      '<div class="cw-lab-vid-acts">' +
      '<button type="button" class="cw-sec-btn" data-lab-act="vid-discard">' + icon('trash', 16) + '<span>' + t('Zahodit', 'Discard') + '</span></button>' +
      '<a class="cw-sec-btn" data-lab-vid-dl download="rarityfolio-masked.mp4">' + icon('download', 16) + '<span>' + t('Stáhnout', 'Download') + '</span></a>' +
      '<button type="button" class="cw-done-btn" data-lab-act="vid-save">' + icon('check', 16) + '<span>' + t('Uložit video', 'Save video') + '</span></button>' +
      '</div></div>' +
      '</div>' +
      '<div class="cw-dock cw-lab-dock">' +
      (!opts.getItemId()
        ? '<div class="cw-title-row"><input type="text" class="cw-input" data-cw-title value="' + e(opts.getTitle()) + '" placeholder="' + e(t('Název položky (např. LEGO 71043)', 'Item title (e.g. LEGO 71043)')) + '" maxlength="200"></div>'
        : '') +
      '<div class="cw-lab-bgs">' +
      BG_PRESETS.map(
        ([k, lbl]) =>
          '<button type="button" class="cw-bg-chip' + (st.bgMode === k ? ' is-active' : '') + '" data-lab-bg="' + k + '"><i class="cw-sw cw-sw-' + k + '"></i><span>' + e(t(...lbl)) + '</span></button>',
      ).join('') +
      '</div>' +
      '<div class="cw-lab-slider-row">' +
      '<label>' + t('Pozadí', 'Backdrop') + '</label>' +
      '<input type="range" min="0" max="100" value="' + Math.round(st.strength * 100) + '" data-lab-strength aria-label="' + e(t('Intenzita maskování pozadí', 'Background masking strength')) + '">' +
      '<span data-lab-strength-val>' + Math.round(st.strength * 100) + ' %</span>' +
      '</div>' +
      '<div class="cw-lab-shots" data-lab-shots hidden></div>' +
      '<div class="cw-lab-kind-row">' +
      '<button type="button" class="cw-chip is-active" data-lab-kind="photo">' + icon('camera', 13) + ' ' + t('Foto', 'Photo') + '</button>' +
      '<button type="button" class="cw-chip" data-lab-kind="video">' + icon('film', 13) + ' ' + t('Video', 'Video') + '</button>' +
      '<button type="button" class="cw-chip" data-lab-act="use-cam" hidden>' + icon('camera', 13) + ' ' + t('Zpět na kameru', 'Back to camera') + '</button>' +
      '</div>' +
      '<div class="cw-controls">' +
      '<label class="cw-sec-btn" title="' + e(t('Otestovat na fotce ze zařízení', 'Test on a photo from device')) + '">' + icon('image', 19) + '<span>' + t('Z fotky', 'From photo') + '</span><input type="file" accept="image/*" data-lab-pick hidden></label>' +
      '<button type="button" class="cw-shutter" data-lab-act="shutter" aria-label="' + e(t('Vyfotit / natočit s maskou', 'Capture masked photo or video')) + '"><span></span></button>' +
      '<button type="button" class="cw-done-btn" data-lab-act="save-photos" disabled>' + icon('check', 18) + '<span>' + t('Uložit', 'Save') + '</span></button>' +
      '</div>' +
      '<p class="cw-note" data-lab-note aria-live="polite"></p>' +
      '</div>';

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
    const tgt = host.querySelector('.cw-lab-target');
    if (autoBtn) {
      autoBtn.classList.toggle('is-on', !st.focus);
      autoBtn.querySelector('span').textContent = st.focus ? t('Odemknout', 'Unlock') : t('Auto', 'Auto');
    }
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
    const strip = host.querySelector('[data-lab-shots]');
    const saveBtn = host.querySelector('[data-lab-act="save-photos"]');
    if (strip) {
      strip.hidden = !st.photos.length;
      strip.innerHTML = st.photos
        .map(
          (p, i) =>
            '<div class="cw-lab-shot"><img src="' + p.url + '" alt=""><a href="' + p.url + '" download="' + e(p.file.name) + '" class="cw-lab-shot-dl" aria-label="' + e(t('Stáhnout', 'Download')) + '">' + icon('download', 12) + '</a><button type="button" class="cw-lab-shot-rm" data-lab-rm="' + i + '" aria-label="' + e(t('Odebrat', 'Remove')) + '">×</button></div>',
        )
        .join('');
    }
    if (saveBtn) {
      saveBtn.disabled = !st.photos.length || st.recording;
      const lbl = saveBtn.querySelector('span');
      if (lbl) lbl.textContent = (opts.getItemId() ? t('Uložit', 'Save') : t('Použít', 'Use')) + (st.photos.length ? ` (${st.photos.length})` : '');
    }
  }

  function updateCamUi() {
    const errEl = host.querySelector('[data-lab-err]');
    if (errEl) {
      const show = !!st.camError && !st.staticImg;
      errEl.hidden = !show;
      errEl.textContent = st.camError;
    }
    const lensBtn = host.querySelector('[data-lab-act="lens"]');
    if (lensBtn) {
      lensBtn.hidden = st.lenses.length < 2 || !!st.staticImg;
      const lbl = lensBtn.querySelector('span');
      if (lbl && st.lenses[st.lensIdx]) lbl.textContent = shortLensName(st.lenses[st.lensIdx].label, st.lensIdx);
    }
    const torchBtn = host.querySelector('[data-lab-act="torch"]');
    if (torchBtn) {
      torchBtn.hidden = !!st.staticImg;
      torchBtn.classList.toggle('is-on', st.torch);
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
          // Fresh neural mask resets accumulated optical shift cleanly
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
                : t(`Hrany zamčeny (${pct} %) ✓ · Ťukni pro uzamčení kusu`, `Edges locked (${pct}%) ✓ · Tap to lock a piece`);
              tip.classList.add('is-ok');
            } else if (st.coverage > 0.02 && st.quality >= 0.38) {
              tip.textContent = t(`Částečný obrys (${pct} % hran) · Zkus klidnější ruku nebo víc světla`, `Partial outline (${pct}% edges) · Hold steady or add light`);
              tip.classList.add('is-mid');
            } else {
              tip.textContent = t('Hledám hrany předmětu · Namiř proti kontrastnějšímu pozadí', 'Searching for object edges · Aim against clearer contrast');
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
      // Keep render canvas crisp (up to 1280px longer side for 60 FPS mobile & clean HD recording)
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

      // Adaptive neural cadence: target ~10–30 FPS when fast, pause redundant re-runs once rock-steady!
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

  async function startCamera(explicitDeviceId = '') {
    stopCamera();
    st.camError = '';
    updateCamUi();
    if (!hasCameraApi()) {
      st.camError = t('Živá kamera není dostupná — nahraj testovací fotku přes „Z fotky“ a vyzkoušej živé maskování!', 'Live camera unavailable — pick a photo via "From photo" to test live masking!');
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
      st.stream = stream;
      st.lenses = await listBackCameras();
      const curId = stream.getVideoTracks()[0]?.getSettings?.().deviceId || '';
      const found = st.lenses.findIndex((l) => l.deviceId === curId);
      if (found >= 0) st.lensIdx = found;
      videoEl.srcObject = stream;
      await videoEl.play().catch(() => {});
      st.camReady = true;
      updateCamUi();
    } catch {
      st.camError = t('Kameru se nepodařilo spustit. Můžeš vyzkoušet živé klíčování na libovolné fotce přes „Z fotky“.', 'Could not start camera. You can still test live masking on any photo via "From photo".');
      updateCamUi();
    }
  }

  function stopCamera() {
    if (st.stream) {
      for (const tr of st.stream.getTracks()) tr.stop();
      st.stream = null;
    }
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

      // Render a clean export frame (no preview rim glow; true alpha in transparent mode)
      compositor.render(src, {
        width: ew,
        height: eh,
        bgMode: st.bgMode,
        strength: st.strength,
        edgeGlow: false,
        exportMode: true,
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
        if (sec >= 30) stopVideoRecord(); // 30s safety cap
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
          { item: itemId, upload: uid, part: p, parts, data: arrayBufferToBase64(slice) },
          { timeout: 120000 },
        );
      }
      toast(t('Maskované video uloženo.', 'Masked video saved.'));
      opts.finishSaved({ itemId, mode: 'video' });
    } catch (err) {
      setNote(err?.message && !/^[a-z0-9_]+$/.test(err.message) ? err.message : message(err), true);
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
      setNote(err?.message && !/^[a-z0-9_]+$/.test(err.message) ? err.message : message(err), true);
    } finally {
      st.busy = false;
    }
  }

  async function onClick(ev) {
    const bgBtn = ev.target.closest?.('[data-lab-bg]');
    if (bgBtn) {
      st.bgMode = bgBtn.dataset.labBg;
      for (const el of host.querySelectorAll('[data-lab-bg]')) el.classList.toggle('is-active', el === bgBtn);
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
    if (!actBtn) return;
    const act = actBtn.dataset.labAct;
    if (act === 'auto') {
      st.focus = null;
      updateFocusUi();
      triggerStaticSegment();
      return;
    }
    if (act === 'edge') {
      st.edgeGlow = !st.edgeGlow;
      actBtn.classList.toggle('is-on', st.edgeGlow);
      return;
    }
    if (act === 'torch') {
      const track = st.stream?.getVideoTracks?.()[0];
      if (!track?.getCapabilities?.()?.torch) return toast(t('Tento objektiv nepodporuje přisvícení.', 'This lens does not support torch.'));
      st.torch = !st.torch;
      await track.applyConstraints({ advanced: [{ torch: st.torch }] }).catch(() => (st.torch = false));
      updateCamUi();
      return;
    }
    if (act === 'lens' && st.lenses.length > 1) {
      st.lensIdx = (st.lensIdx + 1) % st.lenses.length;
      await startCamera(st.lenses[st.lensIdx].deviceId);
      return;
    }
    if (act === 'use-cam') {
      st.sourceEpoch++;
      st.pendingStatic = false;
      st.staticImg?.close?.();
      st.staticImg = null;
      compositor?.clearMask();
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

  async function onChange(ev) {
    if (ev.target.matches?.('[data-lab-pick]') && ev.target.files?.[0]) {
      const file = ev.target.files[0];
      ev.target.value = '';
      try {
        const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
        st.sourceEpoch++;
        st.staticImg?.close?.();
        st.staticImg = bmp;
        st.focus = null;
        st.motion = 0.35;
        st.shiftX = 0;
        st.shiftY = 0;
        compositor?.clearMask();
        updateFocusUi();
        updateCamUi();
        triggerStaticSegment();
      } catch (err) {
        toast(message(err));
      }
    }
  }

  function onCanvasTap(ev) {
    if (!canvasEl || ev.target !== canvasEl) return;
    const rect = canvasEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = Math.max(0.02, Math.min(0.98, (ev.clientX - rect.left) / rect.width));
    const y = Math.max(0.02, Math.min(0.98, (ev.clientY - rect.top) / rect.height));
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
      stopCamera();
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
