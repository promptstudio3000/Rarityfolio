// Guided multi-photo, local 360° spin, LabMasking and 3D / Splat capture wizard for own collections
// (LEGO sets, figures, coins, watches, objects, etc.). Uses a unified 100% full-bleed Liquid Glass
// camera layout matching public/scan-glass.css while staying 100% independent of card-game code.
import { api, e, t, icon, message, toast } from './ui.js';
import { uploadPhoto } from './collections-photos.js';
import { sharpness } from './scan-detect.js';
import { pickBestCloseUpLens, listBackCameras, shortLensName } from './camera.js';

const MAX_PHOTOS = 12;
const MODEL_CHUNK_BYTES = 1800000; // ~2.4 MB base64 per JSON request (under 5 MB server body limit)
const MAX_MODEL_BYTES = 50 * 1024 * 1024;
const SPIN_SIZE = 960;
const CANCEL_SENTINEL = '__cw_cancel__';

function getNativeCapture() {
  return globalThis.Capacitor?.Plugins?.NativeCapture || null;
}

let cachedNativeCaps = null;
async function probeNativeCaps() {
  if (cachedNativeCaps) return cachedNativeCaps;
  const plug = getNativeCapture();
  if (!plug?.capabilities) {
    cachedNativeCaps = { objectCapture: false, lidar: false, labMask: false };
    return cachedNativeCaps;
  }
  try {
    cachedNativeCaps = (await plug.capabilities()) || { objectCapture: false, lidar: false, labMask: false };
  } catch {
    cachedNativeCaps = { objectCapture: false, lidar: false, labMask: false };
  }
  return cachedNativeCaps;
}

function base64ToBlob(b64, mime = 'application/octet-stream') {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return new Blob([out], { type: mime });
}

const webpOk = (() => {
  try {
    const c = document.createElement('canvas');
    c.width = c.height = 1;
    return c.toDataURL('image/webp').startsWith('data:image/webp');
  } catch {
    return false;
  }
})();

const hasCameraApi = () => typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && globalThis.isSecureContext !== false;

/** Guided photo steps tailored to the active collection preset. */
export function photoStepsFor(preset, kind) {
  if (kind === 'coins') {
    return [
      { id: 'front', role: 'front', title: ['Líc mince', 'Obverse'], tip: ['Polož minci na tmavý matný podklad a drž telefon rovně nad ní.', 'Lay the coin on a dark matte surface and hold the phone flat above it.'] },
      { id: 'back', role: 'back', title: ['Rub mince', 'Reverse'], tip: ['Otoč minci ze stejné výšky a světla jako u líce.', 'Flip the coin at the same distance and light as the obverse.'] },
      { id: 'detail', role: 'detail', title: ['Detail / značka / hrana', 'Detail / mintmark / edge'], tip: ['Přibliž na značku mincovny, letopočet nebo vady povrchu.', 'Move closer to the mintmark, year or surface details.'] },
      { id: 'doc', role: 'document', title: ['Certifikát / kapsle', 'Certificate / capsule'], tip: ['Vyfoť certifikát pravosti nebo popis etue (volitelné).', 'Photograph the certificate or box label (optional).'] },
    ];
  }
  if (preset === 'lego') {
    return [
      { id: 'front', role: 'front', title: ['Celý set zepředu', 'Full set (front)'], tip: ['Postav set na čisté pozadí v dobrém světle. Nech trochu místa kolem okrajů.', 'Place the set on a clean background in even light with a small margin around it.'] },
      { id: 'back', role: 'back', title: ['Zadní / boční pohled', 'Back / side view'], tip: ['Otoč set o 90°–180°, aby byla vidět zadní strana a vnitřní detaily.', 'Turn the set 90°–180° to show the back and interior details.'] },
      { id: 'detail', role: 'detail', title: ['Detail minifigurek / potisků', 'Minifigures & print detail'], tip: ['Přepni na Makro nebo přibliž na minifigurky, samolepky a unikátní dílky.', 'Switch to Macro or move closer to minifigures, stickers and printed pieces.'] },
      { id: 'doc', role: 'document', title: ['Krabice / číslo setu / návod', 'Box / set number / manual'], tip: ['Vyfoť krabici nebo štítek s číslem setu (pomůže i pro OCR/katalog).', 'Shoot the box or label with the set number (also great for OCR lookup).'] },
    ];
  }
  if (preset === 'figures' || preset === 'cars' || preset === 'plush') {
    return [
      { id: 'front', role: 'front', title: ['Hlavní pohled (3/4)', 'Main angle (3/4)'], tip: ['Zachyť celý model lehce ze strany, ať vynikne tvar a proporce.', 'Capture the whole piece at a slight 3/4 angle to show its shape.'] },
      { id: 'back', role: 'back', title: ['Zadní strana', 'Back view'], tip: ['Otoč předmět a vyfoť zadní část ve stejném světle.', 'Turn the item around and shoot the back in the same light.'] },
      { id: 'detail', role: 'detail', title: ['Detail / potisk / značení', 'Detail / paint / markings'], tip: ['Přibliž na obličej, lak, spodek nebo výrobní značku.', 'Move closer to face, paintwork, underside or maker mark.'] },
      { id: 'doc', role: 'document', title: ['Balení / krabička', 'Box / packaging'], tip: ['Vyfoť originální krabičku, štítek nebo certifikát (volitelné).', 'Photograph the original box, barcode or certificate (optional).'] },
    ];
  }
  if (preset === 'watches' || preset === 'cameras') {
    return [
      { id: 'front', role: 'front', title: ['Ciferník / přední strana', 'Dial / front view'], tip: ['Vyhni se přímému odlesku ze stropu — mírně nakloň světlo ze strany.', 'Avoid harsh overhead glare — light slightly from the side.'] },
      { id: 'back', role: 'back', title: ['Dýnko / zadní strana', 'Caseback / rear view'], tip: ['Vyfoť zadní stranu včetně sériového čísla a značení.', 'Shoot the back including serial numbers and engravings.'] },
      { id: 'detail', role: 'detail', title: ['Detail / korunka / objektiv', 'Close-up detail'], tip: ['Zachyť stav sklíčka, optiky nebo drobné známky nošení.', 'Capture glass, lens condition or fine wear marks.'] },
      { id: 'doc', role: 'document', title: ['Doklady / krabička', 'Papers / box'], tip: ['Vyfoť záruční kartu, návod nebo originální balení (volitelné).', 'Photograph warranty card, papers or box (optional).'] },
    ];
  }
  if (preset === 'plants' || preset === 'animals' || preset === 'mushrooms') {
    return [
      { id: 'front', role: 'front', title: ['Celkový pohled', 'Whole specimen'], tip: ['Vyfoť celý druh v jeho prostředí s dobrým zaostřením.', 'Capture the whole specimen in its surroundings sharply.'] },
      { id: 'detail', role: 'detail', title: ['Detail znaku (list / květ / lupeny)', 'Key feature detail'], tip: ['Přibliž na klíčový určovací znak — list, květ, klobouk/lupeny nebo křídla.', 'Move close to the diagnostic feature — leaf, flower, gills or wings.'] },
      { id: 'back', role: 'back', title: ['Druhý úhel / spodek', 'Second angle / underside'], tip: ['Vyfoť druhý pohled (spodní strana klobouku, profil, kůra).', 'Capture a second angle (underside, profile, bark).'] },
    ];
  }
  return [
    { id: 'front', role: 'front', title: ['Hlavní pohled', 'Main view'], tip: ['Zachyť celý předmět rovnoměrně osvětlený proti čistému pozadí.', 'Capture the full item evenly lit against a clean background.'] },
    { id: 'back', role: 'back', title: ['Zadní / druhý pohled', 'Back / alternate view'], tip: ['Otoč předmět a vyfoť ho z druhé strany.', 'Turn the item and capture the opposite side.'] },
    { id: 'detail', role: 'detail', title: ['Detail / značení', 'Close-up / markings'], tip: ['Přibliž na logo, sériové číslo, potisk nebo stav povrchu.', 'Move close to logos, serial numbers, prints or surface condition.'] },
    { id: 'doc', role: 'document', title: ['Obal / štítek / doklad', 'Box / label / receipt'], tip: ['Vyfoť obal, čárový kód nebo certifikát (volitelné).', 'Photograph box, barcode or certificate (optional).'] },
  ];
}

function fileToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1]);
    r.onerror = () => reject(new Error('invalid_image'));
    r.readAsDataURL(blob);
  });
}

function arrayBufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode(...bytes.subarray(i, Math.min(i + step, bytes.length)));
  }
  return btoa(bin);
}

async function encodeCanvasFrame(canvas, maxSide = SPIN_SIZE, quality = 0.82) {
  const w0 = canvas.width || 1,
    h0 = canvas.height || 1;
  const k = Math.min(1, maxSide / Math.max(w0, h0));
  const out = document.createElement('canvas');
  out.width = Math.max(1, Math.round(w0 * k));
  out.height = Math.max(1, Math.round(h0 * k));
  const ctx = out.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(canvas, 0, 0, out.width, out.height);
  const mime = webpOk ? 'image/webp' : 'image/jpeg';
  const blob = await new Promise((res, rej) => out.toBlob((b) => (b ? res(b) : rej(new Error('invalid_image'))), mime, quality));
  return { blob, mime };
}

async function fileToCanvas(file, maxSide = 1600) {
  let src;
  try {
    src = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      src = img;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
  const w0 = src.width || 1,
    h0 = src.height || 1;
  const k = Math.min(1, maxSide / Math.max(w0, h0));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w0 * k));
  c.height = Math.max(1, Math.round(h0 * k));
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  src.close?.();
  return c;
}

/**
 * Shared animated mini-demo previews for the unified Liquid Glass Capture Hub
 * (used identically by #c-add across all categories and by the in-wizard Hub).
 */
export const captureDemos = {
  photo: () =>
    '<div class="cw-demo cw-demo-photo" aria-hidden="true">' +
    '<div class="cw-photo-fan">' +
    '<span class="p1"></span><span class="p2"></span><span class="p3">' +
    '<svg viewBox="0 0 44 44" width="26" height="26"><rect x="7" y="14" width="30" height="20" rx="4" fill="url(#cw-g0)"/><rect x="12" y="9" width="8" height="6" rx="1.8" fill="#fde047"/><rect x="24" y="9" width="8" height="6" rx="1.8" fill="#fb923c"/><defs><linearGradient id="cw-g0" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f59e0b"/><stop offset="1" stop-color="#ec4899"/></linearGradient></defs></svg>' +
    '</span></div>' +
    '<span class="cw-photo-check">✓</span>' +
    '<span class="cw-demo-tag">' + t('FOTO', 'PHOTO') + '</span>' +
    '</div>',

  ai: () =>
    '<div class="cw-demo cw-demo-ai" aria-hidden="true">' +
    '<div class="cw-ai-frame">' +
    '<svg viewBox="0 0 44 44" width="30" height="30"><path d="M22 6l3.4 10.6L36 20l-10.6 3.4L22 34l-3.4-10.6L8 20l10.6-3.4z" fill="url(#cw-gai)"/><defs><linearGradient id="cw-gai" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fde047"/><stop offset="1" stop-color="#ec4899"/></linearGradient></defs></svg>' +
    '</div>' +
    '<span class="cw-scan-beam cw-scan-beam-ai"></span>' +
    '<span class="cw-demo-tag cw-demo-tag-ai">AI ✦</span>' +
    '</div>',

  scan3d: () =>
    '<div class="cw-demo cw-demo-3d" aria-hidden="true">' +
    '<div class="cw-cube-scene"><div class="cw-cube">' +
    '<i class="f1"></i><i class="f2"></i><i class="f3"></i><i class="f4"></i><i class="f5"></i><i class="f6"></i>' +
    '</div></div>' +
    '<span class="cw-splat-dots"><i></i><i></i><i></i><i></i><i></i><i></i></span>' +
    '<span class="cw-scan-beam"></span>' +
    '<span class="cw-demo-tag">3D</span>' +
    '</div>',

  spin: () =>
    '<div class="cw-demo cw-demo-spin" aria-hidden="true">' +
    '<div class="cw-turntable"></div>' +
    '<div class="cw-spin-obj">' +
    '<svg viewBox="0 0 44 44" width="38" height="38"><rect x="7" y="14" width="30" height="20" rx="4" fill="url(#cw-g1)"/><rect x="12" y="9" width="8" height="6" rx="1.8" fill="#f472b6"/><rect x="24" y="9" width="8" height="6" rx="1.8" fill="#c084fc"/><defs><linearGradient id="cw-g1" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#c084fc"/><stop offset="1" stop-color="#ec4899"/></linearGradient></defs></svg>' +
    '</div>' +
    '<div class="cw-spin-track"><i></i></div>' +
    '<span class="cw-demo-tag">360°</span>' +
    '</div>',

  video: () =>
    '<div class="cw-demo cw-demo-video" aria-hidden="true">' +
    '<div class="cw-vid-frame"></div>' +
    '<div class="cw-vid-subject">' +
    '<svg viewBox="0 0 44 44" width="34" height="34"><rect x="7" y="14" width="30" height="20" rx="4" fill="url(#cw-g2)"/><rect x="12" y="9" width="8" height="6" rx="1.8" fill="#60a5fa"/><rect x="24" y="9" width="8" height="6" rx="1.8" fill="#a78bfa"/><defs><linearGradient id="cw-g2" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#38bdf8"/><stop offset="1" stop-color="#8b5cf6"/></linearGradient></defs></svg>' +
    '</div>' +
    '<span class="cw-rec"><i></i>REC</span>' +
    '<div class="cw-vid-bar"><i></i></div>' +
    '</div>',

  lab: () =>
    '<div class="cw-demo cw-demo-lab" aria-hidden="true">' +
    '<div class="cw-lab-bg-morph"></div>' +
    '<div class="cw-lab-cutout">' +
    '<svg viewBox="0 0 44 44" width="36" height="36"><rect x="7" y="14" width="30" height="20" rx="4" fill="url(#cw-g3)"/><rect x="12" y="9" width="8" height="6" rx="1.8" fill="#67e8f9"/><rect x="24" y="9" width="8" height="6" rx="1.8" fill="#a78bfa"/><defs><linearGradient id="cw-g3" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#22d3ee"/><stop offset="1" stop-color="#a855f7"/></linearGradient></defs></svg>' +
    '</div>' +
    '<span class="cw-demo-tag cw-demo-tag-lab">LAB</span>' +
    '</div>',

  barcode: () =>
    '<div class="cw-demo cw-demo-barcode" aria-hidden="true">' +
    '<div class="cw-bc-bars"><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i><i></i></div>' +
    '<span class="cw-bc-laser"></span>' +
    '<span class="cw-demo-tag">EAN</span>' +
    '</div>',

  ocr: () =>
    '<div class="cw-demo cw-demo-ocr" aria-hidden="true">' +
    '<div class="cw-ocr-sheet"><i class="l1"></i><i class="l2"></i><i class="l3"></i><span class="cw-ocr-hi"></span></div>' +
    '<span class="cw-demo-tag">OCR</span>' +
    '</div>',

  catalog: () =>
    '<div class="cw-demo cw-demo-catalog" aria-hidden="true">' +
    '<div class="cw-cat-rows"><i></i><i></i><i></i></div>' +
    '<span class="cw-cat-lens">' + icon('search', 18) + '</span>' +
    '<span class="cw-demo-tag">' + t('KAT', 'CAT') + '</span>' +
    '</div>',

  manual: () =>
    '<div class="cw-demo cw-demo-manual" aria-hidden="true">' +
    '<div class="cw-man-card"><i class="m1"></i><i class="m2"></i><i class="m3"></i></div>' +
    '<span class="cw-man-pen">' + icon('edit', 15) + '</span>' +
    '<span class="cw-demo-tag">' + t('POPIS', 'TEXT') + '</span>' +
    '</div>',
};

/**
 * Opens the full-screen guided capture wizard.
 * @param {object} opts
 */
export function openCaptureWizard(opts = {}) {
  const existing = document.querySelector('.cw');
  if (existing) existing.remove();

  const requestedMode = opts.initialMode || 'hub';
  const directMode = !!opts.directMode;
  const state = {
    mode: ['hub', 'photos', 'spin', 'lab'].includes(requestedMode) ? requestedMode : 'hub',
    itemId: opts.itemId ? Number(opts.itemId) : null,
    spaceId: opts.spaceId ? Number(opts.spaceId) : null,
    spaceKey: opts.spaceKey || '',
    title: String(opts.title || '').trim(),
    preset: opts.preset || 'objects',
    kind: opts.kind || 'own',
    steps: photoStepsFor(opts.preset || 'objects', opts.kind || 'own').map((s) => ({ ...s, file: null, url: '' })),
    activeStep: 0,
    extraCount: 0,
    spinTarget: 12,
    spinFrames: [], // [{ blob, url, angle }]
    spinPreviewIdx: 0,
    onionSkin: true,
    autoShutter: false,
    torch: false,
    exposureLocked: false,
    lenses: [],
    lensIdx: 0,
    stream: null,
    camReady: false,
    camError: '',
    popover: '', // '' | 'menu' | 'steps' | 'spin-review'
    busy: false,
    closed: false,
    steadySince: 0,
    lastShotAt: 0,
    prevLuma: null,
    metrics: { steady: 0, sharp: 0, light: 0, lightOk: false, steadyOk: false, sharpOk: false, ok: false, tip: '' },
    labInit: null,
    labHandle: null,
  };

  const root = document.createElement('div');
  root.className = 'cw';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', t('Foto průvodce a 3D záznam', 'Photo guide & 3D capture'));
  document.body.append(root);
  document.documentElement.classList.add('cw-open');

  // Reusable offscreen canvases (2-canvas RAM-safe burst + analysis canvas)
  const meterCanvas = document.createElement('canvas');
  meterCanvas.width = 160;
  meterCanvas.height = 120;
  const meterCtx = meterCanvas.getContext('2d', { willReadFrequently: true });

  const scoreCanvas = document.createElement('canvas');
  const burstA = document.createElement('canvas');
  const burstB = document.createElement('canvas');
  let meterTimer = 0;

  function hasLiveStream() {
    return !!state.stream && state.stream.getVideoTracks().some((tr) => tr.readyState === 'live');
  }

  async function setExposureLock(lock) {
    const track = state.stream?.getVideoTracks?.()[0];
    if (!track || !track.getCapabilities || !track.applyConstraints) {
      state.exposureLocked = false;
      return;
    }
    try {
      const caps = track.getCapabilities();
      const adv = {};
      let any = false;
      if (Array.isArray(caps.exposureMode)) {
        const want = lock ? 'manual' : 'continuous';
        if (caps.exposureMode.includes(want)) {
          adv.exposureMode = want;
          any = true;
        }
      }
      if (Array.isArray(caps.whiteBalanceMode)) {
        const want = lock ? 'manual' : 'continuous';
        if (caps.whiteBalanceMode.includes(want)) {
          adv.whiteBalanceMode = want;
          any = true;
        }
      }
      if (any) {
        await track.applyConstraints({ advanced: [adv] });
        state.exposureLocked = !!lock;
      } else if (!lock) {
        state.exposureLocked = false;
      }
    } catch {
      if (!lock) state.exposureLocked = false;
    }
  }

  function stopMeterLoop() {
    clearInterval(meterTimer);
    meterTimer = 0;
    state.prevLuma = null;
    state.steadySince = 0;
  }

  function stopCamera() {
    stopMeterLoop();
    if (state.stream) {
      for (const tr of state.stream.getTracks()) tr.stop();
      state.stream = null;
    }
    state.camReady = false;
    state.torch = false;
    state.exposureLocked = false;
  }

  function close() {
    if (state.closed) return;
    state.closed = true;
    try {
      state.labHandle?.dispose?.();
      state.labHandle = null;
    } catch {}
    stopCamera();
    for (const s of state.steps) if (s.url) URL.revokeObjectURL(s.url);
    for (const f of state.spinFrames) if (f.url) URL.revokeObjectURL(f.url);
    document.documentElement.classList.remove('cw-open');
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('hashchange', close);
    root.remove();
  }

  function onKey(ev) {
    if (ev.key === 'Escape' && !state.busy) {
      if (root.querySelector('.cw-name-backdrop')) {
        root.querySelector('[data-cw-name-cancel]')?.click();
      } else if (state.popover) {
        state.popover = '';
        renderBody();
      } else {
        close();
      }
    }
  }
  document.addEventListener('keydown', onKey);
  window.addEventListener('hashchange', close);

  function videoEl() {
    return root.querySelector('video.cw-video');
  }

  /**
   * Acquires or reuses the shared MediaStream across Foto ↔ 360° ↔ Lab so switching tabs
   * never flashes black or re-initializes the hardware camera.
   */
  async function ensureCameraStream(explicitDeviceId = '') {
    if (!explicitDeviceId && hasLiveStream()) {
      state.camReady = true;
      state.camError = '';
      return state.stream;
    }
    stopCamera();
    state.camError = '';
    if (!hasCameraApi()) {
      state.camError = t('Živá kamera není v tomto prohlížeči dostupná. Fotky můžeš nahrát přímo ze souboru nebo galerie.', 'Live camera is not available in this browser. You can pick photos from files or gallery.');
      return null;
    }
    const baseConstraints = explicitDeviceId
      ? { deviceId: { exact: explicitDeviceId }, width: { ideal: 1920 }, height: { ideal: 1440 } }
      : { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } };
    try {
      let stream = await navigator.mediaDevices.getUserMedia({ video: baseConstraints, audio: false });
      if (state.closed || state.mode === 'hub') {
        for (const tr of stream.getTracks()) tr.stop();
        return null;
      }
      if (!explicitDeviceId) {
        try {
          stream = await pickBestCloseUpLens(stream, baseConstraints, '');
        } catch {}
      }
      state.stream = stream;
      state.lenses = await listBackCameras();
      const curId = stream.getVideoTracks()[0]?.getSettings?.().deviceId || '';
      const foundIdx = state.lenses.findIndex((l) => l.deviceId === curId);
      if (foundIdx >= 0) state.lensIdx = foundIdx;
      state.camReady = true;
      state.camError = '';
      return stream;
    } catch (err) {
      state.camReady = false;
      state.camError =
        err?.name === 'NotAllowedError'
          ? t('Přístup ke kameře byl zamítnut. Povol kameru v nastavení, nebo nahraj fotky z galerie.', 'Camera access was denied. Allow camera in settings, or pick photos from your gallery.')
          : t('Kameru se nepodařilo spustit. Můžeš vybrat fotky ze zařízení.', 'Could not start the camera. You can pick photos from your device.');
      return null;
    }
  }

  async function startCamera(explicitDeviceId = '') {
    if (state.closed || state.mode === 'hub' || state.mode === 'lab') return;
    updateCamUi();
    const stream = await ensureCameraStream(explicitDeviceId);
    if (state.closed || state.mode === 'hub' || state.mode === 'lab') return;
    if (stream) {
      const v = videoEl();
      if (v) {
        if (v.srcObject !== stream) v.srcObject = stream;
        await v.play().catch(() => {});
      }
      updateCamUi();
      startMeterLoop();
    } else {
      updateCamUi();
    }
  }

  function startMeterLoop() {
    clearInterval(meterTimer);
    meterTimer = setInterval(() => {
      if (state.closed || !state.camReady || state.busy || state.mode === 'hub' || state.mode === 'lab') return;
      const v = videoEl();
      if (!v || !v.videoWidth || !v.videoHeight) return;
      const w = meterCanvas.width,
        h = meterCanvas.height;
      meterCtx.drawImage(v, 0, 0, w, h);
      const data = meterCtx.getImageData(0, 0, w, h).data;
      const luma = new Float32Array(w * h);
      let sumLum = 0;
      for (let i = 0, p = 0; i < data.length; i += 4, p++) {
        const y = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        luma[p] = y;
        sumLum += y;
      }
      const avgLum = sumLum / (w * h);
      let diff = 0;
      if (state.prevLuma && state.prevLuma.length === luma.length) {
        for (let i = 0; i < luma.length; i += 4) diff += Math.abs(luma[i] - state.prevLuma[i]);
        diff /= luma.length / 4;
      } else {
        diff = 99;
      }
      state.prevLuma = luma;

      const sharpVal = sharpness(meterCanvas);
      const lightOk = avgLum >= 42;
      const steadyOk = diff < 5.5;
      const sharpOk = sharpVal >= 45;
      const allOk = lightOk && steadyOk && sharpOk;

      let tip = t('Připraveno k vyfocení ✓', 'Ready to shoot ✓');
      if (!lightOk) tip = t('Málo světla — přisviť nebo zapni blesk', 'Low light — add light or toggle flash');
      else if (!steadyOk) tip = t('Stabilizuji… drž telefon klidně', 'Stabilizing… hold steady');
      else if (!sharpOk) tip = t('Zaostři nebo mírně poodstup', 'Focus or move slightly back');

      state.metrics = {
        steady: Math.max(0, Math.min(100, Math.round(100 - diff * 8))),
        sharp: Math.max(0, Math.min(100, Math.round(Math.min(1, sharpVal / 260) * 100))),
        light: Math.max(0, Math.min(100, Math.round(Math.min(1, avgLum / 150) * 100))),
        lightOk,
        steadyOk,
        sharpOk,
        ok: allOk,
        tip,
      };
      updateTelemetry();

      // Auto-shutter when enabled and steady + sharp for 500ms (with 1.6s cooldown)
      const now = Date.now();
      if (state.autoShutter && allOk && now - state.lastShotAt > 1600) {
        if (!state.steadySince) state.steadySince = now;
        else if (now - state.steadySince >= 500) {
          state.steadySince = 0;
          if (state.mode === 'photos') takePhotoBurst();
          else if (state.mode === 'spin' && state.spinFrames.length < state.spinTarget) takeSpinBurst();
        }
      } else {
        state.steadySince = 0;
      }
    }, 160);
  }

  /**
   * RAM-safe 2-canvas 3-frame sharpest burst. In Photo mode when the device is steady
   * and supports native ImageCapture.takePhoto(), prefers hardware ISP still capture.
   */
  async function captureSharpestBurst({ allowNativeStill = false } = {}) {
    const v = videoEl();
    if (!v || !v.videoWidth || !v.videoHeight) throw new Error('camera_not_ready');

    if (allowNativeStill && state.metrics.steadyOk && typeof globalThis.ImageCapture !== 'undefined') {
      const track = state.stream?.getVideoTracks?.()[0];
      if (track && track.readyState === 'live') {
        try {
          const ic = new globalThis.ImageCapture(track);
          const photoBlob = await Promise.race([
            ic.takePhoto(),
            new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 1400)),
          ]);
          if (photoBlob && photoBlob.size > 4000) {
            return { canvas: null, blob: photoBlob, score: 999 };
          }
        } catch {
          // Silently fall back to 2-canvas sharpest burst
        }
      }
    }

    const vw = v.videoWidth,
      vh = v.videoHeight;
    let bestScore = -1;
    let bestCanvas = burstA;
    let scratchCanvas = burstB;
    scoreCanvas.width = 320;
    scoreCanvas.height = Math.max(180, Math.round((vh / vw) * 320));
    const scoreCtx = scoreCanvas.getContext('2d');

    for (let i = 0; i < 3; i++) {
      scratchCanvas.width = vw;
      scratchCanvas.height = vh;
      scratchCanvas.getContext('2d').drawImage(v, 0, 0, vw, vh);
      scoreCtx.drawImage(scratchCanvas, 0, 0, scoreCanvas.width, scoreCanvas.height);
      const sc = sharpness(scoreCanvas);
      if (sc > bestScore) {
        bestScore = sc;
        const prevBest = bestCanvas;
        bestCanvas = scratchCanvas;
        scratchCanvas = prevBest;
      }
      if (i < 2) await new Promise((r) => setTimeout(r, 55));
    }

    const mime = webpOk ? 'image/webp' : 'image/jpeg';
    const bestBlob = await new Promise((res, rej) =>
      bestCanvas.toBlob((b) => (b ? res(b) : rej(new Error('invalid_image'))), mime, 0.9),
    );
    return { canvas: bestCanvas, blob: bestBlob, score: bestScore };
  }

  function flashShutter() {
    const fl = root.querySelector('.cw-flash');
    if (!fl) return;
    fl.classList.add('is-on');
    setTimeout(() => fl.classList.remove('is-on'), 140);
  }

  async function takePhotoBurst() {
    if (state.busy || !state.camReady) return;
    state.busy = true;
    state.lastShotAt = Date.now();
    flashShutter();
    try {
      const { blob } = await captureSharpestBurst({ allowNativeStill: true });
      const step = state.steps[state.activeStep];
      const ext = blob.type === 'image/webp' ? 'webp' : blob.type === 'image/png' ? 'png' : 'jpg';
      const file = new File([blob], `${step.id}-${Date.now()}.${ext}`, { type: blob.type || 'image/jpeg' });
      assignStepFile(state.activeStep, file);
    } catch (err) {
      toast(message(err));
    } finally {
      state.busy = false;
    }
  }

  function assignStepFile(idx, file) {
    const step = state.steps[idx];
    if (!step) return;
    if (step.url) URL.revokeObjectURL(step.url);
    step.file = file;
    step.url = URL.createObjectURL(file);
    const nextEmpty = state.steps.findIndex((s, i) => i > idx && !s.file);
    if (nextEmpty >= 0) state.activeStep = nextEmpty;
    renderBody();
  }

  async function takeSpinBurst() {
    if (state.busy || !state.camReady || state.spinFrames.length >= state.spinTarget) return;
    state.busy = true;
    state.lastShotAt = Date.now();
    flashShutter();
    try {
      const { canvas } = await captureSharpestBurst({ allowNativeStill: false });
      const { blob } = await encodeCanvasFrame(canvas, SPIN_SIZE, 0.82);
      const angle = Math.round((state.spinFrames.length / state.spinTarget) * 360);
      state.spinFrames.push({ blob, url: URL.createObjectURL(blob), angle });
      state.spinPreviewIdx = state.spinFrames.length - 1;
      // Lock exposure & white balance after Frame #1 for uniform 360° lighting
      if (state.spinFrames.length === 1) await setExposureLock(true);
      renderBody();
    } catch (err) {
      toast(message(err));
    } finally {
      state.busy = false;
    }
  }

  async function toggleTorch() {
    const track = state.stream?.getVideoTracks?.()[0];
    if (!track) return false;
    const caps = track.getCapabilities?.() || {};
    if (!caps.torch) {
      toast(t('Tento objektiv nepodporuje přisvícení.', 'This lens does not support torch.'));
      return false;
    }
    state.torch = !state.torch;
    try {
      await track.applyConstraints({ advanced: [{ torch: state.torch }] });
      updateCamUi();
      return state.torch;
    } catch {
      state.torch = false;
      return false;
    }
  }

  async function switchLens() {
    if (state.lenses.length < 2) return null;
    state.lensIdx = (state.lensIdx + 1) % state.lenses.length;
    const devId = state.lenses[state.lensIdx].deviceId;
    if (state.mode === 'lab') {
      return await ensureCameraStream(devId);
    }
    await startCamera(devId);
    return state.stream;
  }

  /** Lightweight Floating Liquid Glass Name Sheet shown ONLY when saving a new untitled item. */
  function askItemTitle() {
    return new Promise((resolve) => {
      const old = root.querySelector('.cw-name-backdrop');
      if (old) old.remove();
      const wrap = document.createElement('div');
      wrap.className = 'cw-name-backdrop';
      wrap.innerHTML =
        '<form class="cw-name-sheet">' +
        '<h3>' + t('Pojmenuj předmět', 'Name this item') + '</h3>' +
        '<p>' + t('Zadej název pro uložení záznamu do sbírky.', 'Enter a title to save this capture to your collection.') + '</p>' +
        '<input type="text" class="cw-input" data-cw-name-input value="' + e(state.title) + '" placeholder="' + e(t('Např. LEGO 71043 Bradavice', 'e.g. LEGO 71043 Hogwarts')) + '" maxlength="200" autocomplete="off" required>' +
        '<div class="cw-name-acts">' +
        '<button type="button" class="cw-sec-btn" data-cw-name-cancel>' + t('Zrušit', 'Cancel') + '</button>' +
        '<button type="submit" class="cw-done-btn">' + icon('check', 16) + '<span>' + t('Uložit', 'Save') + '</span></button>' +
        '</div>' +
        '</form>';
      root.append(wrap);
      const input = wrap.querySelector('[data-cw-name-input]');
      setTimeout(() => input?.focus(), 30);

      const finish = (val) => {
        wrap.remove();
        resolve(val);
      };
      wrap.addEventListener('click', (ev) => {
        if (ev.target === wrap || ev.target.closest?.('[data-cw-name-cancel]')) finish(null);
      });
      wrap.querySelector('form').addEventListener('submit', (ev) => {
        ev.preventDefault();
        const v = String(input?.value || '').trim();
        if (!v) {
          input?.focus();
          return;
        }
        finish(v);
      });
    });
  }

  /** Ensures we have a saved item id before saving a 360° spin, 3D capture, or LabMasking video/photo. */
  async function ensureItemId() {
    if (state.itemId) return state.itemId;
    let title = String(state.title || '').trim();
    if (!title) {
      const asked = await askItemTitle();
      if (!asked) throw new Error(CANCEL_SENTINEL);
      title = asked;
      state.title = title;
    }
    if (!state.spaceId) throw new Error(t('Chybí aktivní sbírka.', 'Active collection is missing.'));
    const created = await api('v2/items', { space: state.spaceId, title, state: 'owned', qty: 1 });
    state.itemId = created.id;
    state.title = title;
    return state.itemId;
  }

  function showErrNote(err) {
    if (err?.message === CANCEL_SENTINEL) {
      setNote('');
      return;
    }
    setNote(err?.message && !/^[a-z0-9_]+$/.test(err.message) ? err.message : message(err), true);
  }

  async function savePhotos({ identify = false } = {}) {
    const taken = state.steps.filter((s) => s.file);
    if (!taken.length) {
      toast(t('Nejdřív vyfoť nebo vyber alespoň jednu fotku.', 'Capture or pick at least one photo first.'));
      return;
    }
    if (!state.itemId && opts.onPhotosReady) {
      const files = taken.map((s) => s.file);
      const roles = taken.map((s) => s.role);
      close();
      opts.onPhotosReady({ files, roles, identify });
      return;
    }
    state.busy = true;
    setNote(t('Nahrávám fotky…', 'Uploading photos…'));
    try {
      const id = await ensureItemId();
      for (let i = 0; i < taken.length; i++) {
        setNote(t('Nahrávám fotku ', 'Uploading photo ') + (i + 1) + ' / ' + taken.length + '…');
        await uploadPhoto(id, taken[i].file, taken[i].role);
      }
      toast(t('Fotky uloženy (' + taken.length + ').', 'Photos saved (' + taken.length + ').'));
      const savedId = id;
      close();
      opts.onSaved?.({ itemId: savedId, mode: 'photos' });
    } catch (err) {
      showErrNote(err);
    } finally {
      state.busy = false;
    }
  }

  async function saveLocalSpin() {
    if (state.spinFrames.length < 4) {
      toast(t('Vyfoť alespoň 4 úhly kolem předmětu (doporučeno 8–16).', 'Capture at least 4 angles around the item (8–16 recommended).'));
      return;
    }
    state.busy = true;
    setNote(t('Ukládám 360° záznam…', 'Saving 360° capture…'));
    try {
      const id = await ensureItemId();
      const started = await api('v2/items/capture-local-start', { item: id, mode: 'spin' });
      const cid = started.capture;
      for (let i = 0; i < state.spinFrames.length; i++) {
        setNote(t('Nahrávám snímek ', 'Uploading frame ') + (i + 1) + ' / ' + state.spinFrames.length + '…');
        const image = await fileToBase64(state.spinFrames[i].blob);
        await api('v2/items/capture-local-frame', { capture: cid, position: i, image }, { timeout: 60000 });
      }
      toast(t('360° záznam uložen.', '360° capture saved.'));
      const savedId = id;
      close();
      opts.onSaved?.({ itemId: savedId, mode: 'spin' });
    } catch (err) {
      showErrNote(err);
    } finally {
      state.busy = false;
    }
  }

  async function uploadNativeChunked({ fileId, bytes, endpoint, filename, posterBase64 = '', label }) {
    const plug = getNativeCapture();
    if (!plug?.readChunk) throw new Error('native_unavailable');
    const id = await ensureItemId();
    const parts = Math.max(1, Math.ceil(bytes / MODEL_CHUNK_BYTES));
    const uid = 'n_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
    try {
      for (let p = 0; p < parts; p++) {
        const pct = Math.round(((p + 1) / parts) * 100);
        setNote(label + ' (' + pct + ' %)…');
        const offset = p * MODEL_CHUNK_BYTES;
        const length = Math.min(MODEL_CHUNK_BYTES, bytes - offset);
        const { data } = await plug.readChunk({ fileId, offset, length });
        await api(
          endpoint,
          {
            item: id,
            upload: uid,
            part: p,
            parts,
            ...(filename ? { filename } : {}),
            data,
            ...(p === parts - 1 && posterBase64 ? { poster: posterBase64 } : {}),
          },
          { timeout: 120000 },
        );
      }
      return id;
    } finally {
      plug.releaseFile?.({ fileId }).catch(() => {});
    }
  }

  /** In-app LiDAR 3D Object Capture on iOS 17+ Pro, or in-app 360° fallback on Web/non-LiDAR. Never jumps out to Spacesnaiper! */
  async function startInApp3dScan() {
    if (state.busy) return;
    const caps = await probeNativeCaps();
    const plug = getNativeCapture();
    if (!caps.objectCapture || !plug?.scanObject3D) {
      toast(t('3D LiDAR skener je dostupný na iPhonu/iPadu Pro — přepínám na 360° záznam (nebo použij Import).', '3D LiDAR scanner requires iPhone/iPad Pro — switching to 360° capture (or use Import).'));
      state.mode = 'spin';
      renderAll();
      return;
    }
    state.busy = true;
    stopCamera();
    setNote(t('Spouštím 3D LiDAR skener…', 'Starting 3D LiDAR scanner…'));
    try {
      const res = await plug.scanObject3D({ title: state.title || t('3D sken předmětu', '3D object scan') });
      if (!res || res.cancelled) {
        setNote('');
        if (directMode && state.mode === 'hub') close();
        return;
      }
      if (res.kind === 'glb' || res.kind === 'usdz') {
        const itemId = await uploadNativeChunked({
          fileId: res.fileId,
          bytes: res.bytes,
          endpoint: 'v2/items/capture-local-model',
          filename: res.filename || (res.kind === 'glb' ? 'scan.glb' : 'scan.usdz'),
          posterBase64: res.posterBase64 || '',
          label: t('Nahrávám 3D model', 'Uploading 3D model'),
        });
        toast(t('3D model uložen.', '3D model saved.'));
        close();
        opts.onSaved?.({ itemId, mode: '3d' });
        return;
      }
      if (res.kind === 'frames' && Array.isArray(res.frames) && res.frames.length >= 4) {
        const itemId = await ensureItemId();
        const started = await api('v2/items/capture-local-start', { item: itemId, mode: 'spin' });
        const cid = started.capture;
        for (let i = 0; i < res.frames.length; i++) {
          setNote(t('Nahrávám snímek ', 'Uploading frame ') + (i + 1) + ' / ' + res.frames.length + '…');
          await api('v2/items/capture-local-frame', { capture: cid, position: i, image: res.frames[i] }, { timeout: 60000 });
        }
        toast(t('360° záznam uložen.', '360° capture saved.'));
        close();
        opts.onSaved?.({ itemId, mode: 'spin' });
      }
    } catch (err) {
      if (err?.code === 'CANCELLED' || /cancel/i.test(String(err?.message || ''))) {
        setNote('');
      } else {
        showErrNote(err);
      }
    } finally {
      state.busy = false;
    }
  }

  /** Native 60 FPS Apple Neural Engine + LiDAR Depth LabMasking / Video right inside Rarityfolio (iOS 17+). */
  async function startNativeLabOrVideo({ mode = 'photo', bgMode = 'grid', strength = 0.9 } = {}) {
    if (state.busy) return false;
    const caps = await probeNativeCaps();
    const plug = getNativeCapture();
    if (!caps.labMask || !plug?.openLabMasking) return false;
    state.busy = true;
    stopCamera();
    setNote(mode === 'video' ? t('Spouštím video kameru…', 'Starting video camera…') : t('Spouštím LabMasking (Neural Engine + LiDAR)…', 'Starting LabMasking (Neural Engine + LiDAR)…'));
    try {
      const res = await plug.openLabMasking({
        mode,
        bgMode,
        strength,
        title: state.title || t('LabMasking', 'LabMasking'),
      });
      if (!res || res.cancelled) {
        setNote('');
        if (directMode && state.mode === 'hub') close();
        return true;
      }
      if (res.kind === 'photo' && res.data) {
        const mime = res.mime || 'image/png';
        const blob = base64ToBlob(res.data, mime);
        const ext = mime === 'image/png' ? 'png' : 'jpg';
        const file = new File([blob], res.filename || `labmask-${Date.now()}.${ext}`, { type: mime });
        if (!state.itemId && opts.onPhotosReady) {
          close();
          opts.onPhotosReady({ files: [file], roles: ['front'], identify: false });
          return true;
        }
        const itemId = await ensureItemId();
        setNote(t('Nahrávám fotku…', 'Uploading photo…'));
        await uploadPhoto(itemId, file, 'front');
        toast(t('Fotka uložena.', 'Photo saved.'));
        close();
        opts.onSaved?.({ itemId, mode: 'photos' });
        return true;
      }
      if (res.kind === 'video' && res.fileId) {
        const itemId = await uploadNativeChunked({
          fileId: res.fileId,
          bytes: res.bytes,
          endpoint: 'v2/items/capture-local-video',
          posterBase64: res.posterBase64 || '',
          label: t('Nahrávám video', 'Uploading video'),
        });
        toast(t('Video uloženo.', 'Video saved.'));
        close();
        opts.onSaved?.({ itemId, mode: 'video' });
        return true;
      }
      return true;
    } catch (err) {
      if (err?.code === 'CANCELLED' || /cancel/i.test(String(err?.message || ''))) {
        setNote('');
      } else {
        showErrNote(err);
      }
      return true;
    } finally {
      state.busy = false;
    }
  }

  async function startInAppVideo() {
    const handled = await startNativeLabOrVideo({ mode: 'video', bgMode: 'none', strength: 0 });
    if (handled) return;
    state.labInit = { initialKind: 'video', initialBg: 'dim', initialStrength: 0 };
    state.mode = 'lab';
    renderAll();
  }

  async function uploadLocal3dFile(file) {
    if (!file || state.busy) return;
    if (file.size > MAX_MODEL_BYTES) {
      setNote(t('Soubor je větší než 50 MB.', 'File exceeds 50 MB.'), true);
      return;
    }
    state.busy = true;
    setNote(t('Připravuji 3D soubor…', 'Preparing 3D file…'));
    try {
      const id = await ensureItemId();
      const buf = await file.arrayBuffer();
      const parts = Math.max(1, Math.ceil(buf.byteLength / MODEL_CHUNK_BYTES));
      const uid = 'm_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
      for (let p = 0; p < parts; p++) {
        const pct = Math.round(((p + 1) / parts) * 100);
        setNote(t('Nahrávám 3D model (' + pct + ' %)…', 'Uploading 3D model (' + pct + '%)…'));
        const slice = buf.slice(p * MODEL_CHUNK_BYTES, Math.min((p + 1) * MODEL_CHUNK_BYTES, buf.byteLength));
        await api(
          'v2/items/capture-local-model',
          { item: id, upload: uid, part: p, parts, filename: file.name, data: arrayBufferToBase64(slice) },
          { timeout: 120000 },
        );
      }
      toast(t('3D model uložen.', '3D model saved.'));
      const savedId = id;
      close();
      opts.onSaved?.({ itemId: savedId, mode: '3d' });
    } catch (err) {
      showErrNote(err);
    } finally {
      state.busy = false;
    }
  }

  function setNote(text, isErr = false) {
    const el = root.querySelector('.cw-note');
    if (!el) return;
    el.textContent = text;
    el.classList.toggle('is-err', isErr);
  }

  function updateTelemetry() {
    const m = state.metrics;
    const tipEl = root.querySelector('[data-cw-tip]');
    if (tipEl) {
      tipEl.textContent = m.tip;
      tipEl.classList.toggle('is-ok', !!m.ok);
    }
    const dot = root.querySelector('[data-cw-live-dot]');
    if (dot) dot.classList.toggle('is-ok', !!m.ok);
    const setBadge = (k, ok) => {
      const b = root.querySelector('[data-cw-m="' + k + '"]');
      if (b) b.classList.toggle('is-ok', !!ok);
    };
    setBadge('light', m.lightOk);
    setBadge('steady', m.steadyOk);
    setBadge('sharp', m.sharpOk);
  }

  function updateCamUi() {
    const errEl = root.querySelector('.cw-cam-err');
    if (errEl) {
      errEl.hidden = !state.camError;
      errEl.textContent = state.camError;
    }
    const lensBtn = root.querySelector('[data-cw-act="lens"]');
    if (lensBtn) {
      lensBtn.hidden = state.lenses.length < 2;
      const lbl = lensBtn.querySelector('[data-cw-lens-lbl]');
      if (lbl && state.lenses[state.lensIdx]) lbl.textContent = shortLensName(state.lenses[state.lensIdx].label, state.lensIdx);
    }
    const torchBtn = root.querySelector('[data-cw-act="torch"]');
    if (torchBtn) torchBtn.classList.toggle('is-on', state.torch);
  }

  /** Segmented 360° ring rendered directly around the shutter button. */
  function spinShutterRingSvg() {
    const n = state.spinTarget;
    const done = state.spinFrames.length;
    const r = 40;
    const segs = Array.from({ length: n }, (_, i) => {
      const gap = n >= 16 ? 0.05 : 0.07;
      const a0 = -Math.PI / 2 + (i / n) * Math.PI * 2 + gap;
      const a1 = -Math.PI / 2 + ((i + 1) / n) * Math.PI * 2 - gap;
      const x0 = 44 + r * Math.cos(a0),
        y0 = 44 + r * Math.sin(a0);
      const x1 = 44 + r * Math.cos(a1),
        y1 = 44 + r * Math.sin(a1);
      const cls = i < done ? 'is-done' : i === done ? 'is-cur' : '';
      return `<path class="cw-ring-seg ${cls}" d="M${x0.toFixed(1)} ${y0.toFixed(1)} A${r} ${r} 0 0 1 ${x1.toFixed(1)} ${y1.toFixed(1)}"/>`;
    }).join('');
    return `<svg class="cw-spin-ring-svg" viewBox="0 0 88 88" width="88" height="88" aria-hidden="true">${segs}</svg>`;
  }

  function renderHeader() {
    if (state.mode === 'hub') {
      return (
        '<header class="cw-head cw-head-hub">' +
        '<button type="button" class="cw-close" data-cw-act="close" aria-label="' + e(t('Zavřít', 'Close')) + '">' + icon('x', 20) + '</button>' +
        '<span class="cw-head-title">' + e(state.title || t('Zachytit předmět', 'Capture item')) + '</span>' +
        '<span class="cw-head-spacer" aria-hidden="true"></span>' +
        '</header>'
      );
    }
    const tab = (id, ic, label) =>
      `<button type="button" class="cw-tab${state.mode === id ? ' is-active' : ''}" data-cw-mode="${id}" role="tab" aria-selected="${state.mode === id}">${icon(ic, 14)}<span>${e(label)}</span></button>`;
    return (
      '<header class="cw-head cw-head-glass">' +
      '<button type="button" class="cw-close" data-cw-mode="hub" aria-label="' + e(t('Zpět na výběr', 'Back to modes')) + '">' + icon('left', 20) + '</button>' +
      '<div class="cw-tabs cw-tabs-4" role="tablist">' +
      tab('photos', 'camera', t('Foto', 'Photo')) +
      tab('spin', 'layers', '360°') +
      tab('lab', 'sparkles', 'Lab') +
      tab('hub', 'box', '3D') +
      '</div>' +
      '<button type="button" class="cw-close" data-cw-act="close" aria-label="' + e(t('Zavřít', 'Close')) + '">' + icon('x', 20) + '</button>' +
      '</header>'
    );
  }

  function renderCameraMenuPopover() {
    if (state.popover !== 'menu') return '';
    const isSpin = state.mode === 'spin';
    const m = state.metrics;
    const lensLabel = state.lenses[state.lensIdx] ? shortLensName(state.lenses[state.lensIdx].label, state.lensIdx) : t('Čočka', 'Lens');
    return (
      '<div class="cw-popover cw-popover-top" data-cw-pop-box>' +
      '<div class="cw-pop-metrics">' +
      '<span class="cw-badge' + (m.lightOk ? ' is-ok' : '') + '" data-cw-m="light">' + icon('sun', 13) + ' ' + t('Světlo', 'Light') + '</span>' +
      '<span class="cw-badge' + (m.steadyOk ? ' is-ok' : '') + '" data-cw-m="steady">' + icon('shield', 13) + ' ' + t('Stabilita', 'Steady') + '</span>' +
      '<span class="cw-badge' + (m.sharpOk ? ' is-ok' : '') + '" data-cw-m="sharp">' + icon('eye', 13) + ' ' + t('Ostrost', 'Sharp') + '</span>' +
      '</div>' +
      (isSpin
        ? '<div class="cw-pop-section"><small>' + t('Počet úhlů 360°', '360° angle count') + '</small><div class="cw-seg-row">' +
          [8, 12, 16]
            .map((cnt) => '<button type="button" class="cw-seg-btn' + (state.spinTarget === cnt ? ' is-active' : '') + '" data-cw-target="' + cnt + '">' + cnt + ' ' + t('úhlů', 'angles') + '</button>')
            .join('') +
          '</div></div>'
        : '') +
      '<div class="cw-pop-list">' +
      '<button type="button" class="cw-pop-item' + (state.autoShutter ? ' is-on' : '') + '" data-cw-act="auto">' + icon('sparkles', 18) + '<span>' + t('Auto-spoušť při stabilizaci', 'Auto-shutter when steady') + '</span><i>' + (state.autoShutter ? t('ZAP', 'ON') : t('VYP', 'OFF')) + '</i></button>' +
      (isSpin
        ? '<button type="button" class="cw-pop-item' + (state.onionSkin ? ' is-on' : '') + '" data-cw-act="onion">' + icon('layers', 18) + '<span>' + t('Průhledný překryv', 'Ghost overlay') + '</span><i>' + (state.onionSkin ? t('ZAP', 'ON') : t('VYP', 'OFF')) + '</i></button>'
        : '') +
      '<button type="button" class="cw-pop-item' + (state.torch ? ' is-on' : '') + '" data-cw-act="torch">' + icon('sun', 18) + '<span>' + t('Přisvícení (blesk)', 'Torch light') + '</span><i>' + (state.torch ? t('ZAP', 'ON') : t('VYP', 'OFF')) + '</i></button>' +
      '<button type="button" class="cw-pop-item" data-cw-act="lens"' + (state.lenses.length < 2 ? ' hidden' : '') + '>' + icon('camera', 18) + '<span>' + t('Objektiv', 'Lens') + '</span><i data-cw-lens-lbl>' + e(lensLabel) + '</i></button>' +
      (isSpin && state.spinFrames.length
        ? '<button type="button" class="cw-pop-item is-danger" data-cw-act="spin-undo">' + icon('undo', 18) + '<span>' + t('Vrátit poslední úhel', 'Undo last angle') + '</span><i>' + state.spinFrames.length + '</i></button>'
        : '') +
      '</div>' +
      '</div>'
    );
  }

  function renderStepsPopover() {
    if (state.popover !== 'steps') return '';
    const step = state.steps[state.activeStep];
    const canAddMore = state.steps.length < MAX_PHOTOS;
    return (
      '<div class="cw-popover cw-popover-bottom" data-cw-pop-box>' +
      '<div class="cw-pop-head"><b>' + e(t(...step.title)) + '</b><small>' + e(t(...step.tip)) + '</small></div>' +
      '<div class="cw-steps">' +
      state.steps
        .map(
          (s, i) =>
            '<button type="button" class="cw-step' +
            (i === state.activeStep ? ' is-active' : '') +
            (s.file ? ' has-file' : '') +
            '" data-cw-step="' + i + '">' +
            (s.url ? '<img src="' + s.url + '" alt="">' : '<span class="cw-step-num">' + (i + 1) + '</span>') +
            '<span class="cw-step-lbl">' + e(t(...s.title)) + '</span>' +
            (s.file ? '<span class="cw-step-ok" aria-hidden="true">✓</span>' : '') +
            '</button>',
        )
        .join('') +
      (canAddMore
        ? '<button type="button" class="cw-step cw-step-add" data-cw-act="add-detail">' + icon('plus', 18) + '<span class="cw-step-lbl">' + t('Další detail', 'Add detail') + '</span></button>'
        : '') +
      '</div>' +
      '</div>'
    );
  }

  function renderSpinReviewPopover() {
    if (state.popover !== 'spin-review') return '';
    const n = state.spinFrames.length;
    const prev = state.spinFrames[Math.min(state.spinPreviewIdx, Math.max(0, n - 1))];
    return (
      '<div class="cw-popover cw-popover-bottom" data-cw-pop-box>' +
      '<div class="cw-pop-head"><b>' + t('Náhled 360° záznamu', '360° capture preview') + ' (' + n + '/' + state.spinTarget + ')</b></div>' +
      (prev
        ? '<div class="cw-spin-preview"><img src="' + prev.url + '" alt=""><input type="range" min="0" max="' + Math.max(0, n - 1) + '" value="' + Math.min(state.spinPreviewIdx, Math.max(0, n - 1)) + '" data-cw-spin-scrub aria-label="' + e(t('Náhled 360° otáčení', '360° spin preview')) + '"></div>'
        : '') +
      '<div class="cw-pop-actions">' +
      '<label class="cw-sec-btn">' + icon('image', 18) + '<span>' + t('Z galerie', 'From gallery') + '</span><input type="file" accept="image/*" multiple data-cw-pick="spin" hidden></label>' +
      (n
        ? '<button type="button" class="cw-sec-btn" data-cw-act="spin-undo">' + icon('undo', 18) + '<span>' + t('Zpět krok', 'Undo') + '</span></button>'
        : '') +
      '</div>' +
      '</div>'
    );
  }

  function hudStatusHtml() {
    const isSpin = state.mode === 'spin';
    if (isSpin && state.exposureLocked) {
      return '<span class="cw-glass-chip is-ok">' + icon('lock', 13) + ' AE · ' + state.spinFrames.length + '/' + state.spinTarget + '</span>';
    }
    const takenCount = state.steps.filter((s) => s.file).length;
    const label = isSpin
      ? state.spinFrames.length + '/' + state.spinTarget + ' · ' + Math.round((state.spinFrames.length / state.spinTarget) * 360) + '°'
      : t('Hotovo ', 'Done ') + takenCount + '/' + state.steps.length + (state.autoShutter ? ' · Auto' : '');
    return '<span class="cw-glass-chip" data-cw-hud-pill><i class="cw-live-dot' + (state.metrics.ok ? ' is-ok' : '') + '" data-cw-live-dot></i>' + e(label) + '</span>';
  }

  function renderCameraShell() {
    const isSpin = state.mode === 'spin';
    const lastSpin = isSpin && state.onionSkin && state.spinFrames.length ? state.spinFrames[state.spinFrames.length - 1] : null;
    const menuActive = state.popover === 'menu' || state.autoShutter || state.torch;
    return (
      '<div class="cw-stage">' +
      '<video class="cw-video" playsinline autoplay muted></video>' +
      (lastSpin ? '<img class="cw-onion" src="' + lastSpin.url + '" alt="" aria-hidden="true">' : '') +
      '<div class="cw-reticle' + (isSpin ? ' is-spin' : '') + '" aria-hidden="true"><span></span></div>' +
      '<div class="cw-flash" aria-hidden="true"></div>' +
      '<div class="cw-hud-top">' +
      '<div class="cw-hud-status">' + hudStatusHtml() + '</div>' +
      '<button type="button" class="cw-icon-glass' + (menuActive ? ' is-active' : '') + '" data-cw-popover="menu" aria-label="' + e(t('Nastavení kamery', 'Camera settings')) + '" aria-expanded="' + (state.popover === 'menu') + '">' + icon('dots', 20) + '</button>' +
      '</div>' +
      renderCameraMenuPopover() +
      '<p class="cw-cam-err"' + (state.camError ? '' : ' hidden') + '>' + e(state.camError) + '</p>' +
      '</div>'
    );
  }

  function renderPhotosDock() {
    const takenCount = state.steps.filter((s) => s.file).length;
    const step = state.steps[state.activeStep];
    const shortTip = state.metrics.tip || t('Namiř na předmět v dobrém světle', 'Frame the item in good light');
    return (
      '<div class="cw-dock cw-dock-glass">' +
      renderStepsPopover() +
      '<p class="cw-live-tip' + (state.metrics.ok ? ' is-ok' : '') + '" data-cw-tip>' + e(shortTip) + '</p>' +
      '<div class="cw-dock-bar">' +
      '<button type="button" class="cw-step-trigger' + (state.popover === 'steps' ? ' is-active' : '') + '" data-cw-popover="steps" aria-expanded="' + (state.popover === 'steps') + '">' +
      (step.url ? '<img src="' + step.url + '" alt="">' : '<span class="cw-step-dot">' + (state.activeStep + 1) + '</span>') +
      '<span class="cw-step-trigger-txt">' + e((state.activeStep + 1) + '/' + state.steps.length + ' · ' + t(...step.title)) + '</span>' +
      icon('down', 16) +
      '</button>' +
      (!state.itemId && takenCount && opts.onPhotosReady
        ? '<button type="button" class="cw-ai-pill" data-cw-act="save-photos-ai">' + icon('sparkles', 15) + '<span>' + t('Rozpoznat AI', 'Identify AI') + '</span></button>'
        : '') +
      '</div>' +
      '<div class="cw-controls">' +
      '<label class="cw-sec-btn" title="' + e(t('Vybrat z galerie', 'Pick from gallery')) + '">' + icon('image', 20) + '<span>' + t('Galerie', 'Gallery') + '</span><input type="file" accept="image/*" multiple data-cw-pick="photos" hidden></label>' +
      '<button type="button" class="cw-shutter" data-cw-act="shoot-photo" aria-label="' + e(t('Vyfotit', 'Capture photo')) + '"><span></span></button>' +
      (takenCount
        ? '<button type="button" class="cw-done-btn" data-cw-act="save-photos">' + icon('check', 18) + '<span>' + (state.itemId ? t('Uložit', 'Save') : t('Použít', 'Use')) + ' (' + takenCount + ')</span></button>'
        : '<button type="button" class="cw-sec-btn" disabled>' + icon('check', 18) + '<span>0</span></button>') +
      '</div>' +
      '<p class="cw-note" aria-live="polite"></p>' +
      '</div>'
    );
  }

  function renderSpinDock() {
    const n = state.spinFrames.length;
    const last = state.spinFrames[n - 1];
    const angleStep = Math.round(360 / state.spinTarget);
    const tipText =
      n >= state.spinTarget
        ? t('Všech ' + state.spinTarget + ' úhlů hotovo ✓', 'All ' + state.spinTarget + ' angles done ✓')
        : state.metrics.tip || t('Pootoč předmět o ~' + angleStep + '° a vyfoť úhel ' + (n + 1) + '/' + state.spinTarget, 'Rotate ~' + angleStep + '° and shoot angle ' + (n + 1) + '/' + state.spinTarget);
    return (
      '<div class="cw-dock cw-dock-glass">' +
      renderSpinReviewPopover() +
      '<p class="cw-live-tip' + (state.metrics.ok || n >= state.spinTarget ? ' is-ok' : '') + '" data-cw-tip>' + e(tipText) + '</p>' +
      '<div class="cw-controls">' +
      (n
        ? '<button type="button" class="cw-stack-btn' + (state.popover === 'spin-review' ? ' is-active' : '') + '" data-cw-popover="spin-review" aria-label="' + e(t('Náhled a úprava 360° snímků', 'Preview & manage 360° frames')) + '"><img src="' + last.url + '" alt=""><span>' + n + '/' + state.spinTarget + '</span></button>'
        : '<label class="cw-sec-btn" title="' + e(t('Vybrat sérii fotek z galerie', 'Pick photo sequence from gallery')) + '">' + icon('image', 20) + '<span>' + t('Z fotek', 'Photos') + '</span><input type="file" accept="image/*" multiple data-cw-pick="spin" hidden></label>') +
      '<div class="cw-spin-shutter-wrap">' +
      spinShutterRingSvg() +
      '<button type="button" class="cw-shutter" data-cw-act="shoot-spin"' + (n >= state.spinTarget ? ' disabled' : '') + ' aria-label="' + e(t('Vyfotit úhel', 'Capture angle')) + '"><span></span></button>' +
      '</div>' +
      '<button type="button" class="cw-done-btn" data-cw-act="save-spin"' + (n < 4 ? ' disabled' : '') + '>' + icon('check', 18) + '<span>' + t('Uložit', 'Save') + (n ? ' (' + n + ')' : '') + '</span></button>' +
      '</div>' +
      '<p class="cw-note" aria-live="polite"></p>' +
      '</div>'
    );
  }

  const demoPhotoSvg = captureDemos.photo;
  const demo3dSvg = captureDemos.scan3d;
  const demoSpinSvg = captureDemos.spin;
  const demoVideoSvg = captureDemos.video;
  const demoLabSvg = captureDemos.lab;

  function renderHubBody() {
    return (
      '<div class="cw-3d-scroll">' +
      '<div class="cw-3d-intro"><h2>' + t('Vyber způsob zachycení', 'Choose how to capture') + '</h2></div>' +
      '<div class="cw-pick-list">' +
      '<button type="button" class="cw-pick" data-cw-mode="photos">' +
      demoPhotoSvg() +
      '<span class="cw-pick-body"><b>' + t('Foto průvodce', 'Photo guide') + '</b><small>' + t('Více úhlů, detaily a automatická stabilizace ostrosti.', 'Multiple angles, close-up details and sharpness stabilization.') + '</small></span>' +
      icon('right', 18) +
      '</button>' +
      '<button type="button" class="cw-pick is-featured" data-cw-sn="object">' +
      demo3dSvg() +
      '<span class="cw-pick-body"><b>' + t('Naskenovat 3D', 'Scan in 3D') + '</b><small>' + t('Prostorový 3D model, kterým lze volně otáčet ze všech stran.', 'Interactive spatial 3D model you can orbit freely.') + '</small></span>' +
      icon('right', 18) +
      '</button>' +
      '<button type="button" class="cw-pick" data-cw-mode="spin">' +
      demoSpinSvg() +
      '<span class="cw-pick-body"><b>' + t('360° záznam', '360° capture') + '</b><small>' + t('Plynulé otočení předmětu kolem dokola.', 'Smooth full-circle rotation around the item.') + '</small></span>' +
      icon('right', 18) +
      '</button>' +
      '<button type="button" class="cw-pick" data-cw-sn="video">' +
      demoVideoSvg() +
      '<span class="cw-pick-body"><b>' + t('Natočit video', 'Record video') + '</b><small>' + t('Krátká prohlídka předmětu v pohybu.', 'Short showcase clip in motion.') + '</small></span>' +
      icon('right', 18) +
      '</button>' +
      '<button type="button" class="cw-pick is-lab" data-cw-mode="lab">' +
      demoLabSvg() +
      '<span class="cw-pick-body"><b>LabMasking <span class="cw-lab-pill">BETA</span></b><small>' + t('Živé klíčování pro fotky i video — bílé, černé, rozmazané nebo 3D pozadí.', 'Live object keying for photos & video — white, black, blur or 3D backdrop.') + '</small></span>' +
      icon('right', 18) +
      '</button>' +
      '</div>' +
      '<div class="cw-import-row">' +
      '<label class="cw-import-btn">' + icon('upload', 16) + '<span>' + t('Import', 'Import') + '</span><small>.glb · .usdz · .spz · .splat · .ply</small><input type="file" accept=".glb,.usdz,.spz,.splat,.ply,model/gltf-binary,model/vnd.usdz+zip,application/octet-stream" data-cw-model-file hidden></label>' +
      '</div>' +
      '<p class="cw-note" aria-live="polite"></p>' +
      '</div>'
    );
  }

  async function mountLab() {
    const body = root.querySelector('.cw-body');
    if (!body) return;
    body.innerHTML = '<div class="cw-lab-loading">' + t('Spouštím LabMasking…', 'Starting LabMasking…') + '</div>';
    const { mountLabMasking } = await import('./lab-mask-view.js');
    if (state.closed || state.mode !== 'lab') return;
    const initOpts = state.labInit || {};
    state.labInit = null;
    state.labHandle = mountLabMasking(body, {
      ...initOpts,
      getItemId: () => state.itemId,
      getTitle: () => state.title,
      ensureItemId,
      cancelSentinel: CANCEL_SENTINEL,
      onPhotosReady: opts.onPhotosReady,
      // Shared camera stream & lens/torch bridge
      ensureCameraStream,
      getSharedStream: () => (hasLiveStream() ? state.stream : null),
      getCamError: () => state.camError,
      getLenses: () => state.lenses,
      getLensIdx: () => state.lensIdx,
      isTorchOn: () => state.torch,
      switchLens,
      toggleTorch,
      finishPhotos(payload) {
        close();
        opts.onPhotosReady?.(payload);
      },
      finishSaved(payload) {
        close();
        opts.onSaved?.(payload);
      },
    });
  }

  function renderAll() {
    state.popover = '';
    if (state.labHandle) {
      try {
        state.labHandle.dispose();
      } catch {}
      state.labHandle = null;
    }
    if (state.mode !== 'spin' && state.exposureLocked) {
      setExposureLock(false);
    }
    root.classList.toggle('is-camera', state.mode !== 'hub');
    root.classList.toggle('is-hub', state.mode === 'hub');

    const keepVideo = hasLiveStream() && (state.mode === 'photos' || state.mode === 'spin');
    root.innerHTML =
      renderHeader() +
      '<div class="cw-body">' +
      (state.mode === 'hub'
        ? renderHubBody()
        : state.mode === 'lab'
          ? ''
          : renderCameraShell() + (state.mode === 'spin' ? renderSpinDock() : renderPhotosDock())) +
      '</div>';

    if (state.mode === 'hub') {
      stopCamera();
    } else if (state.mode === 'lab') {
      stopMeterLoop();
      mountLab();
    } else if (keepVideo) {
      const v = videoEl();
      if (v) {
        v.srcObject = state.stream;
        v.play().catch(() => {});
      }
      updateCamUi();
      updateTelemetry();
      startMeterLoop();
    } else {
      startCamera();
    }
  }

  function renderBody() {
    // Re-render dock + floating HUD + popovers without touching the live <video> element!
    if (state.mode === 'hub' || state.mode === 'lab') return renderAll();

    const dock = root.querySelector('.cw-dock');
    const tmp = document.createElement('div');
    tmp.innerHTML = state.mode === 'spin' ? renderSpinDock() : renderPhotosDock();
    if (dock && tmp.firstElementChild) dock.replaceWith(tmp.firstElementChild);

    const stage = root.querySelector('.cw-stage');
    if (stage) {
      // Update top HUD status + menu button + top popover
      const oldHud = stage.querySelector('.cw-hud-top');
      const oldPop = stage.querySelector('.cw-popover-top');
      if (oldPop) oldPop.remove();

      const menuActive = state.popover === 'menu' || state.autoShutter || state.torch;
      const isSpin = state.mode === 'spin';
      if (oldHud) {
        oldHud.innerHTML =
          '<div class="cw-hud-status">' + hudStatusHtml() + '</div>' +
          '<button type="button" class="cw-icon-glass' + (menuActive ? ' is-active' : '') + '" data-cw-popover="menu" aria-label="' + e(t('Nastavení kamery', 'Camera settings')) + '" aria-expanded="' + (state.popover === 'menu') + '">' + icon('dots', 20) + '</button>';
        if (state.popover === 'menu') {
          oldHud.insertAdjacentHTML('afterend', renderCameraMenuPopover());
        }
      }

      if (isSpin) {
        let onion = stage.querySelector('.cw-onion');
        const last = state.onionSkin && state.spinFrames.length ? state.spinFrames[state.spinFrames.length - 1] : null;
        if (last) {
          if (!onion) {
            onion = document.createElement('img');
            onion.className = 'cw-onion';
            onion.alt = '';
            onion.setAttribute('aria-hidden', 'true');
            stage.insertBefore(onion, stage.querySelector('.cw-reticle'));
          }
          onion.src = last.url;
        } else if (onion) {
          onion.remove();
        }
      }
    }
    updateCamUi();
  }

  root.addEventListener('click', async (ev) => {
    const modeBtn = ev.target.closest?.('[data-cw-mode]');
    if (modeBtn) {
      const next = modeBtn.dataset.cwMode;
      if (next === 'lab' && !state.busy) {
        const handled = await startNativeLabOrVideo({ mode: 'photo', bgMode: 'grid', strength: 0.9 });
        if (handled) return;
      }
      if (next !== state.mode && !state.busy) {
        state.mode = next;
        renderAll();
      }
      return;
    }

    const popBtn = ev.target.closest?.('[data-cw-popover]');
    if (popBtn && !state.busy) {
      const next = popBtn.dataset.cwPopover;
      state.popover = state.popover === next ? '' : next;
      renderBody();
      return;
    }

    const stepBtn = ev.target.closest?.('[data-cw-step]');
    if (stepBtn && !state.busy) {
      state.activeStep = Number(stepBtn.dataset.cwStep);
      state.popover = '';
      renderBody();
      return;
    }

    const targetBtn = ev.target.closest?.('[data-cw-target]');
    if (targetBtn && !state.busy) {
      state.spinTarget = Number(targetBtn.dataset.cwTarget);
      if (state.spinFrames.length > state.spinTarget) {
        for (const f of state.spinFrames.splice(state.spinTarget)) URL.revokeObjectURL(f.url);
      }
      renderBody();
      return;
    }

    const snBtn = ev.target.closest?.('[data-cw-sn]');
    if (snBtn) {
      if (snBtn.dataset.cwSn === 'video') await startInAppVideo();
      else await startInApp3dScan();
      return;
    }

    const actBtn = ev.target.closest?.('[data-cw-act]');
    if (actBtn) {
      const act = actBtn.dataset.cwAct;
      if (act === 'close' && !state.busy) return close();
      if (act === 'shoot-photo') return takePhotoBurst();
      if (act === 'shoot-spin') return takeSpinBurst();
      if (act === 'save-photos') return savePhotos({ identify: false });
      if (act === 'save-photos-ai') return savePhotos({ identify: true });
      if (act === 'save-spin') return saveLocalSpin();
      if (act === 'torch') {
        await toggleTorch();
        renderBody();
        return;
      }
      if (act === 'lens') {
        await switchLens();
        renderBody();
        return;
      }
      if (act === 'auto') {
        state.autoShutter = !state.autoShutter;
        renderBody();
        toast(state.autoShutter ? t('Auto-spoušť zapnuta — stačí držet telefon v klidu.', 'Auto-shutter on — just hold steady.') : t('Auto-spoušť vypnuta.', 'Auto-shutter off.'));
        return;
      }
      if (act === 'onion') {
        state.onionSkin = !state.onionSkin;
        renderBody();
        return;
      }
      if (act === 'spin-undo' && state.spinFrames.length) {
        const removed = state.spinFrames.pop();
        if (removed?.url) URL.revokeObjectURL(removed.url);
        state.spinPreviewIdx = Math.max(0, state.spinFrames.length - 1);
        if (!state.spinFrames.length && state.exposureLocked) {
          await setExposureLock(false);
        }
        if (!state.spinFrames.length && state.popover === 'spin-review') state.popover = '';
        renderBody();
        return;
      }
      if (act === 'add-detail' && state.steps.length < MAX_PHOTOS) {
        state.extraCount++;
        state.steps.push({
          id: 'detail-' + state.extraCount,
          role: 'detail',
          title: ['Detail #' + (state.extraCount + 1), 'Detail #' + (state.extraCount + 1)],
          tip: ['Vyfoť další detail, poškození, potisk, značku nebo příslušenství.', 'Capture another close-up, wear mark, print, logo or accessory.'],
          file: null,
          url: '',
        });
        state.activeStep = state.steps.length - 1;
        state.popover = '';
        renderBody();
        return;
      }
    }

    // Clicking on the viewfinder outside any popover dismisses open popover
    if (state.popover && !ev.target.closest?.('[data-cw-pop-box]')) {
      state.popover = '';
      renderBody();
    }
  });

  root.addEventListener('input', (ev) => {
    if (ev.target.matches?.('[data-cw-spin-scrub]')) {
      state.spinPreviewIdx = Number(ev.target.value) || 0;
      const img = root.querySelector('.cw-spin-preview img');
      const f = state.spinFrames[state.spinPreviewIdx];
      if (img && f) img.src = f.url;
    }
  });

  root.addEventListener('change', async (ev) => {
    const pick = ev.target;
    if (pick.matches?.('[data-cw-pick="photos"]') && pick.files?.length) {
      const files = [...pick.files].filter((f) => f.type.startsWith('image/'));
      pick.value = '';
      let idx = state.activeStep;
      for (const f of files) {
        if (idx >= state.steps.length && state.steps.length < MAX_PHOTOS) {
          state.extraCount++;
          state.steps.push({
            id: 'detail-' + state.extraCount,
            role: 'detail',
            title: ['Detail #' + (state.extraCount + 1), 'Detail #' + (state.extraCount + 1)],
            tip: ['Další detail předmětu.', 'Additional close-up.'],
            file: null,
            url: '',
          });
        }
        if (idx < state.steps.length) {
          assignStepFile(idx, f);
          idx++;
        }
      }
      return;
    }
    if (pick.matches?.('[data-cw-pick="spin"]') && pick.files?.length) {
      const files = [...pick.files].filter((f) => f.type.startsWith('image/')).slice(0, state.spinTarget - state.spinFrames.length);
      pick.value = '';
      state.busy = true;
      setNote(t('Zpracovávám vybrané snímky…', 'Processing selected frames…'));
      try {
        for (const f of files) {
          const c = await fileToCanvas(f, SPIN_SIZE);
          const { blob } = await encodeCanvasFrame(c, SPIN_SIZE, 0.82);
          const angle = Math.round((state.spinFrames.length / state.spinTarget) * 360);
          state.spinFrames.push({ blob, url: URL.createObjectURL(blob), angle });
        }
        state.spinPreviewIdx = Math.max(0, state.spinFrames.length - 1);
        state.popover = '';
        setNote('');
        renderBody();
      } catch (err) {
        setNote(message(err), true);
      } finally {
        state.busy = false;
      }
      return;
    }
    if (pick.matches?.('[data-cw-model-file]') && pick.files?.[0]) {
      const file = pick.files[0];
      pick.value = '';
      await uploadLocal3dFile(file);
    }
  });

  if (requestedMode === 'lab') {
    // Prefer native 60 FPS ANE + LiDAR LabMasking on iOS 17+ before falling back to web LabMasking
    state.mode = 'hub';
    renderAll();
    void (async () => {
      const handled = await startNativeLabOrVideo({ mode: 'photo', bgMode: 'grid', strength: 0.9 });
      if (!handled && !state.closed) {
        state.mode = 'lab';
        renderAll();
      }
    })();
  } else {
    renderAll();
    if (requestedMode === 'scan3d') void startInApp3dScan();
    else if (requestedMode === 'video') void startInAppVideo();
    else if (opts.importFile) void uploadLocal3dFile(opts.importFile);
  }
  return { close };
}
