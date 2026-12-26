// Guided multi-photo, local 360° spin, LabMasking and 3D / Splat capture wizard for own collections
// (LEGO sets, figures, coins, watches, objects, etc.). Uses a unified 100% full-bleed Liquid Glass
// camera layout matching public/scan-glass.css while staying 100% independent of card-game code.
//
// "Přidat" of an own collection opens it as the capture screen (opts.capture): the camera at once,
// the ways to record in a strip under the shutter (Auto, 360°, 3D, Kód), the search by name at the
// bottom. What the camera reads (a code, the text of a box) goes to the collection's catalogue
// through the caller's opts.readCode / opts.readPhoto, and the item it finds comes up as a card
// whose "Přidat" saves it without a form (opts.addFound). The module itself knows no catalogue.
import { api, e, t, icon, message, toast } from './ui.js';
import { uploadPhoto } from './collections-photos.js';
import { sharpness } from './scan-detect.js';
import { pickBestCloseUpLens, listBackCameras, shortLensName } from './camera.js';
import { viewSig, sameView, walkTracker } from './view-sig.js';

const MAX_PHOTOS = 12;
// A walk around the item, followed by Auto in the capture screen beside the photos (walkTracker in
// view-sig.js) and offered in the item draft as a 360° spin: a view is new when it is less alike
// than ORBIT_STEP to the views before it, ORBIT_SEEN new views make a walk, and at most ORBIT_MAX
// frames of it are kept. Measured on two open sets of real walks around an object (mip-NeRF 360
// "kitchen" and "garden"): photos 3 to 5 degrees apart are 0.84 to 0.88 alike, and one round
// leaves 9 to 12 frames.
const ORBIT_MIN = 8;
const ORBIT_MAX = 16;
const ORBIT_STEP = 0.85;
const ORBIT_SEEN = 24;
// A short video of the walk is recorded beside Auto's photos and offered in the draft with the
// 360° spin. It starts once CLIP_FROM new views have passed after the first photo (two photos of
// a front and a back do not start it) and runs CLIP_MAX_MS at most. No sound; it stays in the
// device and is uploaded only if the collector ticks it in the draft.
const CLIP_FROM = 4;
const CLIP_MAX_MS = 30000;
const CLIP_MIN_MS = 5000;
const CLIP_BITS = 1500000;
/** The type a video can be recorded in here: '' for the browser's own choice, null when it cannot record. */
const clipMime = () =>
  typeof MediaRecorder !== 'function'
    ? null
    : (['video/mp4;codecs=avc1.42E01E', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((m) => MediaRecorder.isTypeSupported?.(m)) ?? '');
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
  // Art seen in a museum: the work, the wall label that names it, and a detail worth keeping.
  if (preset === 'artseen') {
    return [
      { id: 'front', role: 'front', title: ['Celé dílo', 'The whole work'], tip: ['Stoupni si rovně před dílo. Odlesk ze skla zmizí, když ustoupíš o krok stranou.', 'Stand straight in front of the work. A step to the side takes the glare off the glass.'] },
      { id: 'doc', role: 'document', title: ['Popiska na stěně', 'The wall label'], tip: ['Vyfoť štítek s autorem a názvem, ať se dílo dá dohledat.', 'Photograph the label with the artist and the title, so the work can be found.'] },
      { id: 'detail', role: 'detail', title: ['Detail díla', 'A detail'], tip: ['Přibliž na to, co tě zaujalo: tah štětce, tvář, podpis.', 'Move closer to what caught your eye: a brushstroke, a face, the signature.'] },
    ];
  }
  // A film seen: nothing to turn over, only what the evening leaves behind.
  if (preset === 'filmseen') {
    return [
      { id: 'front', role: 'front', title: ['Plakát nebo lístek', 'The poster or the ticket'], tip: ['Vyfoť plakát u kina nebo vstupenku, ať si ten večer vybavíš.', 'Photograph the poster at the cinema or your ticket, to remember the evening by.'] },
      { id: 'detail', role: 'detail', title: ['Kde se promítalo', 'Where it was shown'], tip: ['Sál, plátno nebo lidi, se kterými na film jdeš.', 'The hall, the screen or the people you went with.'] },
    ];
  }
  // Art you own or made: the front without glare, the back with its labels, the signature, the papers.
  if (preset === 'art' || preset === 'myart') {
    return [
      { id: 'front', role: 'front', title: ['Dílo zepředu', 'The work from the front'], tip: ['Foť kolmo a bez blesku, světlo ať jde ze strany. U sochy vezmi hlavní pohled.', 'Shoot square-on without flash, with the light from the side. For a sculpture take its main view.'] },
      { id: 'back', role: 'back', title: ['Zadní strana', 'The back'], tip: ['Rub plátna nebo rámu: štítky, razítka a čísla říkají, kudy dílo prošlo.', 'The back of the canvas or frame: labels, stamps and numbers tell where the work has been.'] },
      { id: 'detail', role: 'detail', title: ['Signatura a značení', 'Signature and marks'], tip: ['Přibliž na podpis, dataci nebo místo, kde je vidět stav povrchu.', 'Move closer to the signature, the date or a spot that shows the state of the surface.'] },
      { id: 'doc', role: 'document', title: ['Certifikát / doklad', 'Certificate / papers'], tip: ['Vyfoť certifikát, posudek nebo účtenku (volitelné).', 'Photograph the certificate, appraisal or receipt (optional).'] },
    ];
  }
  if (preset === 'antiques') {
    return [
      { id: 'front', role: 'front', title: ['Celý kus', 'The whole piece'], tip: ['Postav ho na klidné pozadí a foť v měkkém světle bez blesku.', 'Stand it against a calm background and shoot in soft light without flash.'] },
      { id: 'back', role: 'back', title: ['Spodek / zadní strana', 'Underside / back'], tip: ['Otoč ho: na spodku nebo vzadu bývá značka výrobce.', 'Turn it over: the maker\'s mark is usually underneath or at the back.'] },
      { id: 'detail', role: 'detail', title: ['Značka / punc', 'Mark / hallmark'], tip: ['Přibliž na značku, punc nebo opravu.', 'Move closer to the mark, the hallmark or a repair.'] },
      { id: 'doc', role: 'document', title: ['Certifikát / doklad', 'Certificate / papers'], tip: ['Vyfoť certifikát, posudek nebo účtenku (volitelné).', 'Photograph the certificate, appraisal or receipt (optional).'] },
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

/** Saves a short video as the item's video, in parts; `poster` is a picture to show before it plays. */
export async function saveClip(itemId, file, poster, onStep) {
  const parts = Math.max(1, Math.ceil(file.size / MODEL_CHUNK_BYTES));
  const upload = 'v_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 10);
  const picture = poster ? await fileToBase64(poster).catch(() => '') : '';
  let out;
  for (let p = 0; p < parts; p++) {
    onStep?.(p, parts);
    const data = await fileToBase64(file.slice(p * MODEL_CHUNK_BYTES, Math.min((p + 1) * MODEL_CHUNK_BYTES, file.size)));
    out = await api('v2/items/capture-local-video', { item: itemId, upload, part: p, parts, data, ...(p === parts - 1 && picture ? { poster: picture } : {}) }, { timeout: 120000 });
  }
  return out?.capture;
}

/** Saves frames as the item's 360° spin, in their order. */
export async function saveSpinFrames(itemId, blobs, onStep) {
  const started = await api('v2/items/capture-local-start', { item: itemId, mode: 'spin' });
  for (let i = 0; i < blobs.length; i++) {
    onStep?.(i, blobs.length);
    await api('v2/items/capture-local-frame', { capture: started.capture, position: i, image: await fileToBase64(blobs[i]) }, { timeout: 60000 });
  }
  return started.capture;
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
 * Opens the full-screen guided capture wizard.
 * @param {object} opts
 */
// Auto in the capture screen: on unless the collector turned it off on this device.
const AUTO_KEY = 'rf-capture-auto';
const autoPref = () => {
  try {
    return localStorage.getItem(AUTO_KEY) !== '0';
  } catch {
    return true;
  }
};
// "Bez pozadí" in the capture screen: photos and 360° frames get a plain background (photo-cutout.js).
const CUT_KEY = 'rf-capture-cutout';
const cutPref = () => {
  try {
    return localStorage.getItem(CUT_KEY) === '1';
  } catch {
    return false;
  }
};
// The model behind "Bez pozadí" and "Víc kusů" is fetched once it is known to be needed, not at the first photo.
const warmCutout = () => void import('./photo-cutout.js').then((m) => m.warmUp?.()).catch(() => {});
// Above this two pictures count as one view. Measured on test pictures only, not on a phone in the hand.
const SAME_VIEW = 0.8;

export function openCaptureWizard(opts = {}) {
  const existing = document.querySelector('.cw');
  if (existing) existing.remove();

  const requestedMode = opts.initialMode || 'hub';
  const directMode = !!opts.directMode;
  const state = {
    mode:
      ['hub', 'photos', 'spin', 'lab'].includes(requestedMode) || (requestedMode === 'code' && opts.capture && opts.readCode) || (requestedMode === 'multi' && opts.capture && opts.addSeveral)
        ? requestedMode
        : 'hub',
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
    // In the capture screen Auto takes the photos itself, one per new view (the menu turns it off).
    autoShutter: !!opts.capture && autoPref(),
    cutout: !!opts.capture && cutPref(),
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
    // The capture screen: no item yet, the collection's catalogue answers what the camera reads.
    capture: !!opts.capture,
    found: null, // { items, idx, via: 'barcode' | 'photo', code }: the card above the shutter
    added: 0, // items saved from the card since the screen opened
    lastCode: '',
    codeTries: {},
    codeAt: 0,
    codeNote: '',
    unknownCode: '', // a code the catalogue did not know; the item form keeps it
    reading: false,
    reads: 0,
    views: [], // what each view already photographed looks like (viewSig), so none is taken twice
    viewNow: null,
    orbit: [], // small frames of a walk around the item, in the order they came
    clip: null, // the short video recorded beside them: { rec, chunks, at, ms, done, timer }
    walk: walkTracker({ step: ORBIT_STEP, max: ORBIT_MAX }),
    orbitAt: 0,
    orbitBusy: false,
    retake: false,
    has3d: false,
  };
  // "Bez pozadí" left on from last time, or the screen opened straight in "Víc kusů": the model
  // will be needed at the first photo, so it loads once the camera has had its start.
  if (state.cutout || state.mode === 'multi') {
    setTimeout(() => {
      if (!state.closed) warmCutout();
    }, 1500);
  }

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
  const orbitCanvas = document.createElement('canvas');
  const burstA = document.createElement('canvas');
  const burstB = document.createElement('canvas');
  let meterTimer = 0;
  let codeTimer = 0;
  let codeReader = null;
  let findRow = null;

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
    clearTimeout(codeTimer);
    codeTimer = 0;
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
    stopClip();
    try {
      state.labHandle?.dispose?.();
      state.labHandle = null;
    } catch {}
    stopCamera();
    for (const s of state.steps) if (s.url) URL.revokeObjectURL(s.url);
    for (const f of state.spinFrames) for (const u of [f.url, f.rawUrl]) if (u) URL.revokeObjectURL(u);
    document.documentElement.classList.remove('cw-open');
    document.removeEventListener('keydown', onKey);
    window.removeEventListener('hashchange', close);
    root.remove();
  }

  function onKey(ev) {
    if (ev.key === 'Escape' && !state.busy) {
      if (root.querySelector('.cw-name-backdrop')) {
        root.querySelector('[data-cw-name-cancel]')?.click();
      } else if (root.classList.contains('is-finding')) {
        closeFind();
      } else if (state.popover) {
        state.popover = '';
        renderBody();
      } else {
        userClose();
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
      startCodeLoop();
    } else {
      updateCamUi();
      // No camera, or it was refused: the screen stays, with the gallery and the search.
      opts.onNoCamera?.();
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

      const now = Date.now();
      if (state.capture && state.mode === 'photos') {
        // Auto: the picture has been good for a while and shows a view not photographed yet.
        state.viewNow = viewSig(luma, w, h);
        if (state.autoShutter && lightOk && sharpOk) keepOrbitFrame(v, now);
        const fresh = state.autoShutter && allOk && now - state.lastShotAt > 1600 && !autoPaused() && !state.views.some((x) => sameView(x, state.viewNow) > SAME_VIEW);
        if (!fresh) state.steadySince = 0;
        else if (!state.steadySince) state.steadySince = now;
        else if (now - state.steadySince >= 650) {
          state.steadySince = 0;
          takePhotoBurst({ auto: true });
        }
        return;
      }
      // Auto-shutter when enabled and steady + sharp for 500ms (with 1.6s cooldown)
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
   * Auto also watches for a walk around the item, once its first photo is taken: the new views
   * are counted and some kept as small frames, in the order they came (walkTracker). The frames
   * stay in the phone unless the collector ticks the offer in the item draft.
   */
  function keepOrbitFrame(v, now) {
    if (state.orbitBusy || now - state.orbitAt < 350 || !state.steps.some((x) => x.file)) return;
    if (state.found || state.popover || state.reading || root.classList.contains('is-finding')) return;
    const sig = state.viewNow;
    const had = orbitFrames().length;
    const keep = state.walk.see(sig);
    if (keep === null) return;
    state.orbitAt = now;
    if (state.walk.seen >= CLIP_FROM) startClip();
    const offer = () => {
      const hud = !had && orbitFrames().length ? root.querySelector('.cw-hud-status') : null;
      if (hud) hud.innerHTML = hudStatusHtml();
    };
    if (!keep) return offer();
    state.orbitBusy = true;
    const k = Math.min(1, SPIN_SIZE / Math.max(v.videoWidth, v.videoHeight));
    orbitCanvas.width = Math.max(1, Math.round(v.videoWidth * k));
    orbitCanvas.height = Math.max(1, Math.round(v.videoHeight * k));
    orbitCanvas.getContext('2d').drawImage(v, 0, 0, orbitCanvas.width, orbitCanvas.height);
    orbitCanvas.toBlob(
      (blob) => {
        state.orbitBusy = false;
        if (!blob || state.closed) return;
        state.orbit.push(blob);
        if (state.walk.stored(sig)) state.orbit = state.orbit.filter((_, i) => i % 2 === 0);
        offer();
      },
      webpOk ? 'image/webp' : 'image/jpeg',
      0.8,
    );
  }

  /** The frames of a walk around the item, once Auto has seen enough of one. */
  function orbitFrames() {
    return state.walk.seen >= ORBIT_SEEN && state.orbit.length >= ORBIT_MIN ? [...state.orbit] : [];
  }

  /** Starts the short video of the walk, once: when the views begin to change as in a walk. */
  function startClip() {
    if (state.clip || !opts.capture || !hasLiveStream()) return;
    const mime = clipMime();
    // Tried once: a device that cannot record is not asked again with every view.
    state.clip = {};
    if (mime === null) return;
    try {
      const rec = new MediaRecorder(state.stream, { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: CLIP_BITS });
      const clip = { rec, chunks: [], at: Date.now(), ms: 0, done: null, timer: 0 };
      clip.done = new Promise((done) => {
        rec.onstop = () => {
          clip.ms ||= Date.now() - clip.at;
          done();
        };
        rec.onerror = () => done();
      });
      rec.ondataavailable = (ev) => ev.data?.size && clip.chunks.push(ev.data);
      rec.start(1000);
      clip.timer = setTimeout(() => stopClip(clip), CLIP_MAX_MS);
      state.clip = clip;
    } catch {
      // No video on this device; the photos and the 360° frames go on as before.
    }
  }
  function stopClip(clip = state.clip) {
    if (!clip?.rec) return Promise.resolve();
    clearTimeout(clip.timer);
    if (clip.rec.state !== 'inactive') {
      clip.ms = Date.now() - clip.at;
      try {
        clip.rec.stop();
      } catch {}
    }
    return clip.done;
  }
  /** The video of the walk as a file: only when a walk was seen and the video is long enough to be one. */
  async function clipFile() {
    const clip = state.clip;
    if (!clip?.rec || !orbitFrames().length) return null;
    await Promise.race([stopClip(clip), new Promise((done) => setTimeout(done, 2500))]);
    if (clip.ms < CLIP_MIN_MS || !clip.chunks.length) return null;
    const type = (clip.rec.mimeType || clip.chunks[0].type || 'video/webm').split(';')[0];
    return { file: new File(clip.chunks, 'walk.' + (type.includes('mp4') ? 'mp4' : 'webm'), { type }), seconds: Math.round(clip.ms / 1000), poster: state.orbit[0] || null };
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

  /** Auto waits while something else has the collector's attention, and once the item is full. */
  function autoPaused() {
    return !!state.found || !!state.popover || state.reading || root.classList.contains('is-finding') || state.steps.filter((x) => x.file).length >= MAX_PHOTOS;
  }

  /** `auto`: taken by Auto for a new view, not by a press of the shutter. */
  async function takePhotoBurst({ auto = false } = {}) {
    if (state.busy || !state.camReady) return;
    if (auto) {
      // Auto fills the views of the item itself; the one for its label is left to the code reader.
      const empty = state.steps.findIndex((x) => !x.file && x.role !== 'document');
      if (empty >= 0) state.activeStep = empty;
      else if (state.steps.length < MAX_PHOTOS) addDetailStep();
      else return;
    } else if (state.steps[state.activeStep].file && !state.retake) {
      // Every press is a new photo: once the suggested views are taken, further ones are details.
      // A view picked again in the list of photos is taken again instead.
      const empty = state.steps.findIndex((s) => !s.file);
      if (empty >= 0) state.activeStep = empty;
      else if (state.steps.length < MAX_PHOTOS) addDetailStep();
      else return void toast(t('Víc než {0} fotek se k jednomu předmětu nevejde.', 'One item takes at most {0} photos.', [MAX_PHOTOS]));
    }
    // This view is photographed now, by hand or by Auto: Auto leaves it alone from here on.
    if (state.viewNow) state.views.push(state.viewNow);
    state.retake = false;
    state.codeNote = '';
    state.busy = true;
    state.lastShotAt = Date.now();
    flashShutter();
    try {
      const { blob } = await captureSharpestBurst({ allowNativeStill: true });
      const step = state.steps[state.activeStep];
      const ext = blob.type === 'image/webp' ? 'webp' : blob.type === 'image/png' ? 'png' : 'jpg';
      const file = new File([blob], `${step.id}-${Date.now()}.${ext}`, { type: blob.type || 'image/jpeg' });
      step.sig = state.viewNow;
      if (auto) {
        try {
          navigator.vibrate?.(15);
        } catch {}
      }
      assignStepFile(state.activeStep, file);
      readShot(file);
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
    step.raw = null;
    cutStep(step);
    const nextEmpty = state.steps.findIndex((s, i) => i > idx && !s.file);
    if (nextEmpty >= 0) state.activeStep = nextEmpty;
    renderBody();
  }

  /**
   * "Bez pozadí": the photo of a view is redone on a plain background while the camera goes on,
   * and takes the place of the one taken (kept in `raw`, for switching it off again). The label's
   * photo stays as taken. A photo the model can make nothing of stays as it is too.
   */
  function cutStep(step) {
    if (!state.cutout || !step?.file || step.role === 'document' || step.raw || step.cutting) return;
    const file = step.file;
    step.cutting = import('./photo-cutout.js')
      .then((m) => m.cutOut(file))
      .catch(() => null)
      .then((cut) => {
        step.cutting = null;
        // Taken again, removed or switched off meanwhile: the result belongs to no photo.
        if (!cut || state.closed || !state.cutout || step.file !== file) return;
        if (step.url) URL.revokeObjectURL(step.url);
        step.raw = file;
        step.file = cut;
        step.url = URL.createObjectURL(cut);
        if (state.mode === 'photos' || state.mode === 'code') renderBody();
      });
  }

  /** The same for a frame of the 360° mode, which holds a blob instead of a file. */
  function cutFrame(fr) {
    if (!state.cutout || !fr?.blob || fr.raw || fr.cutting) return;
    const blob = fr.blob;
    fr.cutting = import('./photo-cutout.js')
      .then((m) => m.cutOut(new File([blob], 'frame.' + (blob.type === 'image/webp' ? 'webp' : 'jpg'), { type: blob.type })))
      .catch(() => null)
      .then((cut) => {
        fr.cutting = null;
        if (!cut || state.closed || !state.cutout || fr.blob !== blob || !state.spinFrames.includes(fr)) return;
        // The frame as taken stays for the ghost over the camera: a white one would wash the picture out.
        fr.raw = blob;
        fr.rawUrl = fr.url;
        fr.blob = cut;
        fr.url = URL.createObjectURL(cut);
        if (state.mode === 'spin') renderBody();
      });
  }

  /** Before the photos leave the screen: the ones still being redone are waited for. */
  async function settleCuts() {
    const pending = [...state.steps, ...state.spinFrames].map((x) => x.cutting).filter(Boolean);
    if (!pending.length) return;
    state.busy = true;
    setNote(t('Odstraňuji pozadí…', 'Removing the background…'));
    await Promise.all(pending);
    state.busy = false;
    setNote('');
  }

  function toggleCutout() {
    state.cutout = !state.cutout;
    try {
      localStorage.setItem(CUT_KEY, state.cutout ? '1' : '0');
    } catch {}
    if (state.cutout) warmCutout();
    for (const step of state.steps) {
      if (state.cutout) cutStep(step);
      else if (step.raw) {
        if (step.url) URL.revokeObjectURL(step.url);
        step.file = step.raw;
        step.url = URL.createObjectURL(step.raw);
        step.raw = null;
      }
    }
    for (const fr of state.spinFrames) {
      if (state.cutout) cutFrame(fr);
      else if (fr.raw) {
        if (fr.url) URL.revokeObjectURL(fr.url);
        fr.blob = fr.raw;
        fr.url = fr.rawUrl;
        fr.raw = null;
        fr.rawUrl = '';
      }
    }
    renderBody();
    toast(state.cutout ? t('Bez pozadí: fotky budou na bílé.', 'No background: photos go on white.') : t('Fotky zůstanou, jak jsou.', 'Photos stay as taken.'));
  }

  /** Víc kusů: one photo of several items, then a frame around each (capture-pieces.js). */
  async function shootSeveral() {
    if (state.busy || !state.camReady) return;
    state.busy = true;
    flashShutter();
    try {
      const { blob } = await captureSharpestBurst({ allowNativeStill: true });
      const ext = blob.type === 'image/webp' ? 'webp' : blob.type === 'image/png' ? 'png' : 'jpg';
      state.busy = false;
      await openPieces(new File([blob], `several-${Date.now()}.${ext}`, { type: blob.type || 'image/jpeg' }));
    } catch (err) {
      state.busy = false;
      toast(message(err));
    }
  }

  async function openPieces(file) {
    if (state.busy || state.pieces) return;
    // The camera waits under the photo; its measuring stops meanwhile.
    state.busy = true;
    try {
      const { reviewPieces } = await import('./capture-pieces.js');
      if (state.closed) return;
      state.pieces = reviewPieces(root, file, {
        onCancel() {
          state.pieces = null;
          state.busy = false;
        },
        async onDone(files, say) {
          try {
            const added = await opts.addSeveral(files, say);
            state.pieces?.close();
            state.pieces = null;
            close();
            opts.onSeveral?.(added);
          } catch (err) {
            say(err?.message && !/^[a-z0-9_]+$/.test(err.message) ? err.message : message(err));
          }
        },
      });
    } catch (err) {
      state.busy = false;
      toast(message(err));
    }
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
      cutFrame(state.spinFrames[state.spinFrames.length - 1]);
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
    await settleCuts();
    const taken = state.steps.filter((s) => s.file);
    if (!taken.length) {
      toast(t('Nejdřív vyfoť nebo vyber alespoň jednu fotku.', 'Capture or pick at least one photo first.'));
      return;
    }
    if (!state.itemId && opts.onPhotosReady) return openDraft({ identify });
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
    await settleCuts();
    state.busy = true;
    setNote(t('Ukládám 360° záznam…', 'Saving 360° capture…'));
    try {
      const id = await ensureItemId();
      await saveSpinFrames(
        id,
        state.spinFrames.map((x) => x.blob),
        (i, n) => setNote(t('Nahrávám snímek ', 'Uploading frame ') + (i + 1) + ' / ' + n + '…'),
      );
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

  /* ---------------- The capture screen: modes, what the camera reads, the found item ---------------- */

  /** The ways to record that fit this collection, for the strip under the shutter. */
  function modeList() {
    const want = Array.isArray(opts.modes) && opts.modes.length ? opts.modes : ['photos', 'spin', '3d'];
    const label = { photos: state.capture ? 'Auto' : t('Foto', 'Photo'), spin: '360°', '3d': '3D', multi: t('Víc kusů', 'Several'), code: t('Kód', 'Code') };
    // 3D only where the device can make a model; codes only where a catalogue takes them;
    // several items from one photo only where the screen can add them.
    const fits = (m) => (m === '3d' ? state.has3d : m === 'code' ? state.capture && !!opts.readCode : m === 'multi' ? state.capture && !!opts.addSeveral : !!label[m]);
    return want.filter(fits).map((m) => [m, label[m]]);
  }
  function modeStripHtml() {
    const list = modeList();
    if (list.length < 2) return '';
    return (
      '<div class="cw-modes" role="tablist">' +
      list.map(([m, l]) => '<button type="button" class="cw-mode' + (state.mode === m ? ' is-active' : '') + '" data-cw-mode="' + m + '" role="tab" aria-selected="' + (state.mode === m) + '">' + e(l) + '</button>').join('') +
      '</div>'
    );
  }

  function addDetailStep() {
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
  }

  /** Starts over for the next item: the photos went with the one just added. */
  function resetShots() {
    for (const s of state.steps) if (s.url) URL.revokeObjectURL(s.url);
    state.steps = photoStepsFor(state.preset, state.kind).map((s) => ({ ...s, file: null, url: '' }));
    state.activeStep = 0;
    state.extraCount = 0;
    state.retake = false;
    state.reads = 0;
    state.views = [];
    state.orbit = [];
    state.walk = walkTracker({ step: ORBIT_STEP, max: ORBIT_MAX });
    stopClip();
    state.clip = null;
  }

  /**
   * The line above the shutter. The steps of the former photo guide are hints now: once the
   * picture is good it names the next view worth taking, and no view is required.
   */
  function tipText() {
    const m = state.metrics;
    if (state.mode === 'code') return state.codeNote || t('Namiř na čárový kód', 'Point at the barcode');
    if (state.mode === 'multi') return m.tip && !m.lightOk ? m.tip : t('Vyfoť víc kusů najednou: polici, stůl, stěnu', 'Several items in one photo: a shelf, a table');
    if (state.codeNote) return state.codeNote;
    if (m.tip && !m.ok) return m.tip;
    if (state.capture && state.autoShutter) {
      const n = state.steps.filter((x) => x.file).length;
      if (n >= MAX_PHOTOS) return t('Plno: {0} fotek. Dej Hotovo.', 'Full: {0} photos. Tap Done.', [MAX_PHOTOS]);
      return n ? t('Otoč předmět, další fotka se udělá sama', 'Turn the item, the next photo takes itself') : t('Drž klidně, fotka se udělá sama', 'Hold steady, the photo takes itself');
    }
    const next = state.steps.find((s) => !s.file);
    if (!next) return t('Další detail, nebo Hotovo', 'Another detail, or Done');
    return (state.steps.some((s) => s.file) ? t('Ještě: ', 'Next: ') : '') + t(...next.title);
  }

  function setFound(found) {
    state.found = found ? { idx: 0, ...found } : null;
    state.codeNote = '';
    if (found) {
      try {
        if (navigator.userActivation?.hasBeenActive !== false) navigator.vibrate?.(30);
      } catch {}
    }
    if (!state.closed && (state.mode === 'photos' || state.mode === 'code')) renderBody();
  }

  /** The item the catalogue found for what the camera read; its "Přidat" saves it as it stands. */
  function foundCardHtml() {
    const f = state.found;
    const it = f.items[f.idx];
    return (
      '<div class="cw-found" data-cw-pop-box>' +
      '<div class="cw-found-item">' + (opts.cardHtml ? opts.cardHtml(it) : '<b>' + e(it.title) + '</b>') +
      '<button type="button" class="cw-found-x" data-cw-act="found-drop" aria-label="' + e(t('Zavřít', 'Close')) + '">' + icon('x', 16) + '</button></div>' +
      '<div class="cw-found-acts">' +
      '<button type="button" class="cw-done-btn" data-cw-act="found-add">' + icon('plus', 18) + '<span>' + t('Přidat', 'Add') + '</span></button>' +
      (f.items.length > 1 ? '<button type="button" class="cw-sec-btn" data-cw-act="found-next"><span>' + t('Není to ono?', 'Not the right one?') + '</span></button>' : '') +
      '<button type="button" class="cw-sec-btn cw-found-edit" data-cw-act="found-edit" aria-label="' + e(t('Upravit před uložením', 'Edit before saving')) + '">' + icon('edit', 18) + '</button>' +
      '</div></div>'
    );
  }

  /**
   * The picture a code was read in stays with the item as the photo of its label: what the
   * collector pointed the camera at is kept without a press of the shutter, whether the catalogue
   * knows the code or not. One per item, in the view meant for the label, and only while that
   * view is free (the list of photos can take it out again).
   */
  async function keepCodeFrame() {
    const idx = state.steps.findIndex((s) => s.role === 'document');
    if (idx < 0 || state.steps[idx].file || state.busy) return;
    // Auto may have photographed this very view a moment ago: that photo is the label's, not another one.
    const twin = state.viewNow ? state.steps.findIndex((x) => x.file && x.sig && sameView(x.sig, state.viewNow) > SAME_VIEW) : -1;
    if (twin >= 0) {
      const from = state.steps[twin];
      // The label is kept as it was taken, also when "Bez pozadí" has already redone the photo.
      const asTaken = from.raw || from.file;
      if (from.raw && from.url) URL.revokeObjectURL(from.url);
      Object.assign(state.steps[idx], { file: asTaken, url: from.raw ? URL.createObjectURL(asTaken) : from.url, sig: from.sig });
      if (/^detail-\d+$/.test(from.id)) state.steps.splice(twin, 1);
      else Object.assign(from, { file: null, url: '', sig: null, raw: null });
      state.activeStep = Math.max(0, state.steps.findIndex((x) => !x.file));
      return void renderBody();
    }
    if (state.viewNow) state.views.push(state.viewNow);
    state.busy = true;
    try {
      const { blob } = await captureSharpestBurst();
      if (state.closed || state.steps[idx]?.file) return;
      const ext = blob.type === 'image/webp' ? 'webp' : 'jpg';
      const at = state.activeStep;
      assignStepFile(idx, new File([blob], `code-${Date.now()}.${ext}`, { type: blob.type || 'image/jpeg' }));
      state.activeStep = at;
    } catch {
      // No frame this time: the code is still looked up, and the shutter still works.
    } finally {
      state.busy = false;
    }
  }

  /** A code the camera read: asked once, then left alone until another one comes into view. */
  async function onCode(n) {
    state.lastCode = n.code;
    state.codeAt = Date.now();
    state.codeNote = t('Hledám kód {0}…', 'Looking up code {0}…', [n.code]);
    updateTelemetry();
    try {
      const [items] = await Promise.all([Promise.resolve(opts.readCode(n)).then((x) => x || []), keepCodeFrame()]);
      if (state.closed) return;
      if (items.length) return setFound({ items, via: 'barcode', code: n.code });
      // Nobody knows the code: it stays with the item, and the way on is a photo or the name.
      state.unknownCode = n.code;
      const note = opts.findHtml
        ? t('Kód není v katalogu. Vyfoť, nebo hledej.', 'Not in the catalogue. Shoot it, or search.')
        : t('Kód není v katalogu. Vyfoť předmět.', 'Not in the catalogue. Take a photo.');
      state.codeNote = note;
      setTimeout(() => {
        if (state.closed || state.codeNote !== note) return;
        state.codeNote = '';
        updateTelemetry();
      }, 7000);
      // Kód has no shutter, so Auto takes over (it reads codes too); the strip keeps the choice for next time.
      if (state.mode === 'code') {
        state.mode = 'photos';
        return renderAll();
      }
    } catch (err) {
      state.codeNote = message(err);
      // The catalogue did not answer: a code that is still in view is asked once more in a while.
      state.codeTries[n.code] = (state.codeTries[n.code] || 0) + 1;
      if (state.codeTries[n.code] < 3) setTimeout(() => state.lastCode === n.code && (state.lastCode = ''), 4000);
    }
    updateTelemetry();
  }

  /** Looks for a code in the live picture, in Auto now and then and in Kód all the time. */
  async function startCodeLoop() {
    clearTimeout(codeTimer);
    codeTimer = 0;
    if (!state.capture || !opts.readCode || (state.mode !== 'photos' && state.mode !== 'code')) return;
    if (!codeReader) {
      try {
        codeReader = await (await import('./barcode-scan.js')).liveBarcodeReader();
      } catch {
        return; // no reader on this device: the shutter and the search still work
      }
    }
    const tick = async () => {
      codeTimer = 0;
      if (state.closed || (state.mode !== 'photos' && state.mode !== 'code')) return;
      if (state.camReady && !state.busy && !state.found && !root.classList.contains('is-finding')) {
        try {
          const n = await codeReader.read(videoEl());
          // The same code stays quiet while it is in view; shown again later, it is asked again.
          if (n && (n.code !== state.lastCode || Date.now() - state.codeAt > 5000)) await onCode(n);
          else if (n) state.codeAt = Date.now();
        } catch {}
      }
      if (!state.closed && !codeTimer) codeTimer = setTimeout(tick, (state.mode === 'code' ? 220 : 650) * (codeReader.native ? 1 : 2));
    };
    codeTimer = setTimeout(tick, 400);
  }

  /** Reads the text of a photo just taken for the catalogue (a set number on a box, an ISBN). */
  function readShot(file) {
    if (!state.capture || !opts.readPhoto || state.found || state.reading || state.reads >= 3) return;
    state.reading = true;
    state.reads++;
    Promise.resolve()
      .then(() => opts.readPhoto(file))
      .then((items) => {
        if (!state.closed && !state.found && items?.length) setFound({ items, via: 'photo' });
      })
      .catch(() => {})
      .finally(() => {
        state.reading = false;
      });
  }

  /** "Přidat" on the card: the item is saved with the photos taken so far and the camera stays. */
  async function addFound() {
    const f = state.found;
    if (!f || state.busy || !opts.addFound) return;
    await settleCuts();
    const taken = state.steps.filter((s) => s.file);
    state.busy = true;
    setNote(t('Ukládám…', 'Saving…'));
    try {
      const saved = await opts.addFound(f.items[f.idx], {
        files: taken.map((s) => s.file),
        roles: taken.map((s) => s.role),
        via: f.via,
        code: f.code || state.unknownCode,
      });
      state.added++;
      state.found = null;
      state.unknownCode = '';
      // The code just added is still in the picture: it stays quiet until it has left.
      state.codeAt = Date.now();
      resetShots();
      toast(t('Přidáno: ', 'Added: ') + (saved?.title || ''));
      renderBody();
    } catch (err) {
      showErrNote(err);
    } finally {
      state.busy = false;
    }
  }

  /** Hotovo, or "Upravit" on the card: the item draft opens with the photos and what was found. */
  async function openDraft({ identify = false } = {}) {
    if (state.drafting) return;
    state.drafting = true;
    const taken = state.steps.filter((s) => s.file);
    const f = state.found;
    // Before the camera closes: the recorder ends with it.
    const clip = await clipFile().catch(() => null);
    const payload = {
      files: taken.map((s) => s.file),
      roles: taken.map((s) => s.role),
      identify,
      found: f ? f.items[f.idx] : null,
      via: f?.via || '',
      code: f?.code || state.unknownCode,
      // A walk around the item, if Auto saw one: the draft offers it as a 360° spin and as a short video.
      spin: orbitFrames(),
      clip,
    };
    close();
    opts.onPhotosReady(payload);
  }

  /** The search by name lives across redraws of the dock, so what is typed in it stays. */
  function mountFind() {
    const slot = root.querySelector('[data-cw-find-slot]');
    if (!slot) return;
    if (!state.capture || !opts.findHtml) return void slot.remove();
    if (!findRow) {
      findRow = document.createElement('div');
      findRow.className = 'cw-find';
      findRow.innerHTML =
        '<div class="cw-find-head"><b>' + e(t('Hledat podle názvu', 'Search by name')) + '</b>' +
        '<button type="button" class="btn btn-ghost sm" data-cw-act="find-close">' + icon('camera', 16) + '<span>' + t('Zpět ke kameře', 'Back to the camera') + '</span></button></div>' +
        opts.findHtml;
      // Typing takes the whole screen; the camera waits behind it.
      findRow.addEventListener('focusin', (ev) => ev.target.matches?.('input') && root.classList.add('is-finding'));
    }
    slot.replaceWith(findRow);
  }
  function closeFind() {
    root.classList.remove('is-finding');
    const q = findRow?.querySelector('input');
    if (q) {
      q.value = '';
      q.blur();
    }
    const out = findRow?.querySelector('.c-find-out');
    if (out) out.innerHTML = '';
  }

  /** Closed by the collector (not by a move to another page): the caller decides where to go. */
  function userClose() {
    const added = state.added;
    close();
    opts.onClose?.({ added });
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
      const own = state.mode === 'photos' || state.mode === 'code' || state.mode === 'multi';
      tipEl.textContent = own ? tipText() : m.tip;
      tipEl.classList.toggle('is-ok', !!m.ok && state.mode !== 'code' && !state.codeNote);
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
    // The camera's head says where the item goes (the collection, or the item being recorded);
    // the ways to record are the strip under the shutter, the rest is in the camera's settings.
    const where = state.itemId && state.title ? state.title : opts.spaceName || state.title || t('Zachytit předmět', 'Capture item');
    const closeBtn = '<button type="button" class="cw-close" data-cw-act="close" aria-label="' + e(t('Zavřít', 'Close')) + '">' + icon('x', 20) + '</button>';
    return (
      '<header class="cw-head cw-head-glass cw-head-cap">' +
      (state.mode === 'lab'
        ? '<button type="button" class="cw-close" data-cw-mode="photos" aria-label="' + e(t('Zpět ke kameře', 'Back to the camera')) + '">' + icon('left', 20) + '</button>'
        : closeBtn) +
      '<span class="cw-glass-chip cw-where">' + (opts.spaceIcon ? icon(opts.spaceIcon, 14) : '') + '<span>' + e(where) + '</span></span>' +
      (state.mode === 'lab' ? closeBtn : '<span class="cw-head-spacer" aria-hidden="true"></span>') +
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
      '<button type="button" class="cw-pop-item' + (state.autoShutter ? ' is-on' : '') + '" data-cw-act="auto">' + icon('sparkles', 18) + '<span>' + t('Auto-spoušť', 'Auto-shutter') + '</span><i>' + (state.autoShutter ? t('ZAP', 'ON') : t('VYP', 'OFF')) + '</i></button>' +
      (isSpin
        ? '<button type="button" class="cw-pop-item' + (state.onionSkin ? ' is-on' : '') + '" data-cw-act="onion">' + icon('layers', 18) + '<span>' + t('Průhledný překryv', 'Ghost overlay') + '</span><i>' + (state.onionSkin ? t('ZAP', 'ON') : t('VYP', 'OFF')) + '</i></button>'
        : '') +
      '<button type="button" class="cw-pop-item' + (state.torch ? ' is-on' : '') + '" data-cw-act="torch">' + icon('sun', 18) + '<span>' + t('Přisvícení (blesk)', 'Torch light') + '</span><i>' + (state.torch ? t('ZAP', 'ON') : t('VYP', 'OFF')) + '</i></button>' +
      '<button type="button" class="cw-pop-item" data-cw-act="lens"' + (state.lenses.length < 2 ? ' hidden' : '') + '>' + icon('camera', 18) + '<span>' + t('Objektiv', 'Lens') + '</span><i data-cw-lens-lbl>' + e(lensLabel) + '</i></button>' +
      (isSpin && state.spinFrames.length
        ? '<button type="button" class="cw-pop-item is-danger" data-cw-act="spin-undo">' + icon('undo', 18) + '<span>' + t('Vrátit poslední úhel', 'Undo last angle') + '</span><i>' + state.spinFrames.length + '</i></button>'
        : '') +
      // What the tabs on top and the first screen used to offer: one tap further, out of the way.
      (state.capture
        ? '<button type="button" class="cw-pop-item' + (state.cutout ? ' is-on' : '') + '" data-cw-act="cutout">' + icon('sparkles', 18) + '<span>' + t('Bez pozadí', 'No background') + '</span><i>' + (state.cutout ? t('ZAP', 'ON') : t('VYP', 'OFF')) + '</i></button>'
        : '<button type="button" class="cw-pop-item" data-cw-mode="lab">' + icon('sparkles', 18) + '<span>' + t('Bez pozadí', 'No background') + '</span><i>BETA</i></button>') +
      '<button type="button" class="cw-pop-item" data-cw-sn="video">' + icon('camera', 18) + '<span>' + t('Video', 'Video') + '</span></button>' +
      '<label class="cw-pop-item">' + icon('upload', 18) + '<span>' + t('Nahrát 3D soubor', 'Upload a 3D file') + '</span>' +
      '<input type="file" accept=".glb,.usdz,.spz,.splat,.ply,model/gltf-binary,model/vnd.usdz+zip,application/octet-stream" data-cw-model-file hidden></label>' +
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
            '<span class="cw-step-box"><button type="button" class="cw-step' +
            (i === state.activeStep ? ' is-active' : '') +
            (s.file ? ' has-file' : '') +
            '" data-cw-step="' + i + '">' +
            (s.url ? '<img src="' + s.url + '" alt="">' : '<span class="cw-step-num">' + (i + 1) + '</span>') +
            '<span class="cw-step-lbl">' + e(t(...s.title)) + '</span>' +
            '</button>' +
            // A photo taken (or kept by the camera itself) can be taken out again.
            (s.file ? '<button type="button" class="cw-step-x" data-cw-drop="' + i + '" aria-label="' + e(t('Smazat fotku', 'Delete photo')) + '">' + icon('x', 14) + '</button>' : '') +
            '</span>',
        )
        .join('') +
      (canAddMore
        ? '<button type="button" class="cw-step cw-step-add" data-cw-act="add-detail">' + icon('plus', 18) + '<span class="cw-step-lbl">' + t('Další detail', 'Add detail') + '</span></button>'
        : '') +
      '</div>' +
      '<div class="cw-pop-actions"><label class="cw-sec-btn">' + icon('image', 18) + '<span>' + t('Z galerie', 'From gallery') + '</span><input type="file" accept="image/*" multiple data-cw-pick="photos" hidden></label></div>' +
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
    // The count of photos is on Hotovo; the pill says what was added since the camera opened.
    const label = isSpin
      ? state.spinFrames.length + '/' + state.spinTarget + ' · ' + Math.round((state.spinFrames.length / state.spinTarget) * 360) + '°'
      : state.capture
        ? state.added
          ? t('Přidáno {0}', 'Added {0}', [state.added])
          : ''
        : t('Hotovo ', 'Done ') + takenCount + '/' + state.steps.length + (state.autoShutter ? ' · Auto' : '');
    // Auto has seen a walk around the item: Hotovo will offer it as a 360° spin.
    const orbit = state.capture && !isSpin && orbitFrames().length ? '<span class="cw-glass-chip is-ok" data-cw-orbit>360°</span>' : '';
    if (!label) return orbit;
    return '<span class="cw-glass-chip" data-cw-hud-pill><i class="cw-live-dot' + (state.metrics.ok ? ' is-ok' : '') + '" data-cw-live-dot></i>' + e(label) + '</span>' + orbit;
  }

  function renderCameraShell() {
    const isSpin = state.mode === 'spin';
    const lastSpin = isSpin && state.onionSkin && state.spinFrames.length ? state.spinFrames[state.spinFrames.length - 1] : null;
    // In the capture screen Auto is the normal state, so it does not light the button up.
    const menuActive = state.popover === 'menu' || (state.autoShutter && !state.capture) || state.torch;
    return (
      '<div class="cw-stage">' +
      '<video class="cw-video" playsinline autoplay muted></video>' +
      (lastSpin ? '<img class="cw-onion" src="' + (lastSpin.rawUrl || lastSpin.url) + '" alt="" aria-hidden="true">' : '') +
      '<div class="cw-reticle' + (isSpin ? ' is-spin' : state.mode === 'code' ? ' is-code' : state.mode === 'multi' ? ' is-multi' : '') + '" aria-hidden="true"><span></span></div>' +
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
    const code = state.mode === 'code';
    const multi = state.mode === 'multi';
    const last = multi ? null : [...state.steps].reverse().find((s) => s.url);
    const side = '<span class="cw-side" aria-hidden="true"></span>';
    return (
      '<div class="cw-dock cw-dock-glass' + (code ? ' is-code' : '') + '">' +
      renderStepsPopover() +
      // The found item takes the place of the hint; AI is offered only once there is a photo.
      (state.found && !multi
        ? foundCardHtml()
        : '<div class="cw-dock-bar">' +
          '<p class="cw-live-tip' + (state.metrics.ok && !code && !state.codeNote ? ' is-ok' : '') + '" data-cw-tip>' + e(tipText()) + '</p>' +
          (!state.itemId && takenCount && opts.onPhotosReady && opts.ai !== false && !code && !multi
            ? '<button type="button" class="cw-ai-pill" data-cw-act="save-photos-ai">' + icon('sparkles', 15) + '<span>' + t('Rozpoznat AI', 'Identify AI') + '</span></button>'
            : '') +
          '</div>') +
      '<div class="cw-controls">' +
      (code
        ? side
        : last
          ? '<button type="button" class="cw-stack-btn' + (state.popover === 'steps' ? ' is-active' : '') + '" data-cw-popover="steps" aria-expanded="' + (state.popover === 'steps') + '" aria-label="' + e(t('Vyfocené snímky', 'Photos taken')) + '"><img src="' + last.url + '" alt=""><span>' + takenCount + '</span></button>'
          : '<label class="cw-sec-btn cw-gallery" title="' + e(t('Vybrat z galerie', 'Pick from gallery')) + '">' + icon('image', 20) + '<span>' + t('Galerie', 'Gallery') + '</span><input type="file" accept="image/*"' + (multi ? ' data-cw-pick="multi"' : ' multiple data-cw-pick="photos"') + ' hidden></label>') +
      (code
        ? '<span class="cw-code-eye" aria-hidden="true">' + icon('scan', 30) + '</span>'
        : '<button type="button" class="cw-shutter" data-cw-act="' + (multi ? 'shoot-multi' : 'shoot-photo') + '" aria-label="' + e(t('Vyfotit', 'Capture photo')) + '"><span></span></button>') +
      // With a found item on screen its card decides: add it, or open it to edit.
      (code || multi || state.found
        ? side
        : takenCount
          ? '<button type="button" class="cw-done-btn" data-cw-act="save-photos">' + icon('check', 18) + '<span>' + (state.itemId ? t('Uložit', 'Save') : t('Hotovo', 'Done')) + ' (' + takenCount + ')</span></button>'
          : side) +
      '</div>' +
      modeStripHtml() +
      '<div data-cw-find-slot></div>' +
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
      modeStripHtml() +
      '<p class="cw-note" aria-live="polite"></p>' +
      '</div>'
    );
  }


  function renderHubBody() {
    // The choice looks like the rest of Rarityfolio (#c-add): one panel, one row per way to record.
    const row = (attrs, ic, title, sub) =>
      '<button type="button" class="row c-add-opt" ' + attrs + '>' +
      '<span class="row-icon">' + icon(ic, 20) + '</span><span class="row-main"><span class="row-title">' + title + '</span><span class="row-sub">' + e(sub) + '</span></span>' +
      icon('right', 18) + '</button>';
    return (
      '<div class="cw-hub-page">' +
      '<p class="cw-hub-sub">' + e(t('Vyber, jak chceš předmět zaznamenat.', 'Choose how to record the item.')) + '</p>' +
      '<section class="panel"><div class="list c-add">' +
      row('data-cw-mode="photos"', 'camera', e(t('Foto průvodce', 'Photo guide')), t('Více úhlů a detailů, vyfotí se samo, když je obraz ostrý.', 'Several angles and close-ups, shot automatically once the picture is sharp.')) +
      row('data-cw-sn="object"', 'box', e(t('Obejít předmět ve 3D', 'Walk around in 3D')), t('3D model, kterým jde otáčet. Na iPhonu s LiDARem, jinak záznam 360°.', 'A 3D model you can turn around. On an iPhone with LiDAR, otherwise a 360° capture.')) +
      row('data-cw-mode="spin"', 'layers', e(t('Otáčení na podložce', 'Turntable spin')), t('Snímky dokola, v detailu se jimi dá otáčet.', 'Shots all the way round, to turn through on the item page.')) +
      row('data-cw-sn="video"', 'camera', e(t('Video', 'Video')), t('Krátké video předmětu.', 'A short video of the item.')) +
      row('data-cw-mode="lab"', 'sparkles', 'LabMasking <span class="chip">BETA</span>', t('Fotky a video s vymaskovaným pozadím.', 'Photos and video with the background masked out.')) +
      '<label class="row c-add-opt"><span class="row-icon">' + icon('upload', 20) + '</span><span class="row-main"><span class="row-title">' + e(t('Nahrát 3D soubor', 'Upload a 3D file')) + '</span><span class="row-sub">' + e(t('GLB, USDZ, SPZ, PLY nebo SPLAT do 50 MB.', 'GLB, USDZ, SPZ, PLY or SPLAT up to 50 MB.')) + '</span></span>' + icon('right', 18) +
      '<input type="file" accept=".glb,.usdz,.spz,.splat,.ply,model/gltf-binary,model/vnd.usdz+zip,application/octet-stream" data-cw-model-file hidden></label>' +
      '</div></section>' +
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
    root.classList.toggle('is-lab', state.mode === 'lab');

    const keepVideo = hasLiveStream() && ['photos', 'spin', 'code', 'multi'].includes(state.mode);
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
      startCodeLoop();
    } else {
      startCamera();
    }
    root.classList.remove('is-finding');
    mountFind();
  }

  function renderBody() {
    // Re-render dock + floating HUD + popovers without touching the live <video> element!
    if (state.mode === 'hub' || state.mode === 'lab') return renderAll();

    const dock = root.querySelector('.cw-dock');
    const tmp = document.createElement('div');
    tmp.innerHTML = state.mode === 'spin' ? renderSpinDock() : renderPhotosDock();
    if (dock && tmp.firstElementChild) dock.replaceWith(tmp.firstElementChild);
    mountFind();

    const stage = root.querySelector('.cw-stage');
    if (stage) {
      // Update top HUD status + menu button + top popover
      const oldHud = stage.querySelector('.cw-hud-top');
      const oldPop = stage.querySelector('.cw-popover-top');
      if (oldPop) oldPop.remove();

      // In the capture screen Auto is the normal state, so it does not light the button up.
    const menuActive = state.popover === 'menu' || (state.autoShutter && !state.capture) || state.torch;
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
      // 3D is made by the device's own scanner: an action of the strip, not a state of this screen.
      if (next === '3d') return void startInApp3dScan();
      if (next === 'lab' && !state.busy) {
        const handled = await startNativeLabOrVideo({ mode: 'photo', bgMode: 'grid', strength: 0.9 });
        if (handled) return;
      }
      if (next !== state.mode && !state.busy) {
        state.mode = next;
        state.codeNote = '';
        // Kód asks again about the code that is in view, also one it has asked about before.
        if (next === 'code') state.lastCode = '';
        if (next === 'multi') warmCutout();
        if (next !== 'lab' && next !== 'hub') opts.onMode?.(next);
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

    const dropBtn = ev.target.closest?.('[data-cw-drop]');
    if (dropBtn && !state.busy) {
      const i = Number(dropBtn.dataset.cwDrop);
      const step = state.steps[i];
      if (!step) return;
      if (step.url) URL.revokeObjectURL(step.url);
      // An added detail goes with its photo; a suggested view stays, empty again.
      if (/^detail-\d+$/.test(step.id)) state.steps.splice(i, 1);
      else Object.assign(step, { file: null, url: '', sig: null, raw: null });
      state.activeStep = Math.max(0, state.steps.findIndex((x) => !x.file));
      state.retake = false;
      if (!state.steps.some((x) => x.file)) state.popover = '';
      renderBody();
      return;
    }

    const stepBtn = ev.target.closest?.('[data-cw-step]');
    if (stepBtn && !state.busy) {
      state.activeStep = Number(stepBtn.dataset.cwStep);
      // A view that already has its photo is taken again by the next press of the shutter.
      state.retake = !!state.steps[state.activeStep]?.file;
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
      if (act === 'close' && !state.busy) return userClose();
      if (act === 'found-add') return addFound();
      if (act === 'found-edit' && !state.busy) return settleCuts().then(() => openDraft());
      if (act === 'found-next' && state.found) {
        state.found.idx = (state.found.idx + 1) % state.found.items.length;
        renderBody();
        return;
      }
      if (act === 'found-drop') {
        state.found = null;
        state.codeAt = Date.now();
        renderBody();
        return;
      }
      if (act === 'find-close') return closeFind();
      if (act === 'shoot-photo') return takePhotoBurst();
      if (act === 'shoot-multi') return shootSeveral();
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
        if (state.capture) {
          try {
            localStorage.setItem(AUTO_KEY, state.autoShutter ? '1' : '0');
          } catch {}
        }
        renderBody();
        toast(state.autoShutter ? t('Auto-spoušť zapnuta — stačí držet telefon v klidu.', 'Auto-shutter on — just hold steady.') : t('Auto-spoušť vypnuta.', 'Auto-shutter off.'));
        return;
      }
      if (act === 'cutout') return toggleCutout();
      if (act === 'onion') {
        state.onionSkin = !state.onionSkin;
        renderBody();
        return;
      }
      if (act === 'spin-undo' && state.spinFrames.length) {
        const removed = state.spinFrames.pop();
        for (const u of [removed?.url, removed?.rawUrl]) if (u) URL.revokeObjectURL(u);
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
      if (files[0]) readShot(files[0]);
      return;
    }
    if (pick.matches?.('[data-cw-pick="multi"]') && pick.files?.length) {
      const picked = pick.files[0];
      pick.value = '';
      return void openPieces(picked);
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
  // 3D joins the strip once the device says it can make a model.
  if (!Array.isArray(opts.modes) || opts.modes.includes('3d'))
    probeNativeCaps().then((caps) => {
      if (!caps.objectCapture || state.closed) return;
      state.has3d = true;
      if (['photos', 'spin', 'code', 'multi'].includes(state.mode)) renderBody();
    });
  /**
   * `photos()`: what was taken so far, for a pick in the search that leaves this screen.
   * `found(items)`: a pick in the search comes up as the card over the shutter.
   */
  return {
    close,
    photos: () => state.steps.filter((s) => s.file).map((s) => s.file),
    found(items) {
      closeFind();
      setFound({ items, via: 'search' });
    },
  };
}
