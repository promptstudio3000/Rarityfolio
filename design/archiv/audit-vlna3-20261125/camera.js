// Live camera of the scanner, inline on the scanner screen (no separate "Frame your card" step):
// it starts as soon as the scanner opens, "Rozeznat" captures the card inside the guide, and the
// icon in the top-right corner switches between cameras.
import { t, e, icon, action } from './ui.js';
import { runScan } from './features.js';
import { cancelScan } from './scan-flow.js';

let session = null;

/** The camera stage of the scanner screen. pack.js puts it at the top of the page. */
export function cameraStage() {
  return (
    '<div class="scan-stage" id="scan-stage" data-state="idle">' +
    '<video autoplay muted playsinline></video>' +
    '<img class="scan-still" alt="" hidden>' +
    '<div class="camera-guide" aria-hidden="true"><i></i><i></i><i></i><i></i><span class="scanline"></span></div>' +
    '<p class="camera-message" role="status"></p>' +
    // Camera switch + mobile torch (shown only when the active lens supports flash).
    '<label class="cam-switch" hidden title="' +
    e(t('Změnit kameru', 'Switch camera')) +
    '">' +
    icon('refresh', 20) +
    '<select name="video-device" aria-label="' +
    e(t('Kamera', 'Camera')) +
    '"></select></label>' +
    '<button type="button" class="cam-torch" hidden aria-pressed="false" aria-label="' +
    e(t('Svítilna', 'Flashlight')) +
    '" title="' +
    e(t('Svítilna', 'Flashlight')) +
    '">' +
    icon('sun', 20) +
    '</button>' +
    '</div>'
  );
}
function stopTracks(stream) {
  stream?.getTracks().forEach((track) => track.stop());
}
// After a capture the stream is paused (tracks disabled) for a while instead of stopped, so the
// next card does not trigger a new permission prompt (Safari asks again for every new stream).
// Leaving the scanner or hiding the page stops it for good.
const KEEP_MS = 120000;
let kept = null;
function keepStream(stream, closeUp) {
  dropKept();
  stream.getTracks().forEach((track) => (track.enabled = false));
  kept = { stream, closeUp, timer: setTimeout(dropKept, KEEP_MS) };
}
// The screen stays on while the camera looks at cards (released with the camera; the browser
// drops it by itself when the page is hidden).
let wake = null;
async function holdAwake() {
  if (wake || !navigator.wakeLock?.request) return;
  try {
    wake = await navigator.wakeLock.request('screen');
    wake.addEventListener?.('release', () => (wake = null));
  } catch {
    wake = null;
  }
}
function letSleep() {
  const w = wake;
  wake = null;
  w?.release?.().catch(() => {});
}
export function dropKept() {
  if (!kept) return;
  clearTimeout(kept.timer);
  stopTracks(kept.stream);
  kept = null;
}
function takeKept(closeUp) {
  const k = kept;
  if (!k) return null;
  // A close-up lens kept from the one-card scanner is the wrong one for a table, and the reverse.
  if (k.closeUp !== closeUp) return dropKept(), null;
  clearTimeout(k.timer);
  kept = null;
  if (!k.stream.getTracks().every((track) => track.readyState === 'live')) return stopTracks(k.stream), null;
  k.stream.getTracks().forEach((track) => (track.enabled = true));
  return k.stream;
}
/** Stops the live preview; keep = pause the stream so the next start needs no new prompt. */
export function closeCamera(keep = false) {
  const s = session;
  if (!s) return;
  session = null;
  letSleep();
  if (keep && s.stream) keepStream(s.stream, s.closeUp);
  else stopTracks(s.stream);
  s.video.srcObject = null;
}
const permanentHint = () =>
  /iPhone|iPad|Macintosh.*Safari/.test(navigator.userAgent) && !/Chrome|CriOS|Firefox|FxiOS/.test(navigator.userAgent)
    ? t('Aby se Safari neptal pokaždé: aA v adresním řádku → Nastavení webu → Kamera → Povolit.', 'To stop Safari asking every time: aA in the address bar → Website Settings → Camera → Allow.')
    : t('Aby se prohlížeč neptal pokaždé, povol kameru pro tento web natrvalo (ikona vlevo od adresy → Kamera → Povolit).', 'To stop the browser asking every time, allow the camera for this site permanently (icon left of the address → Camera → Allow).');
async function askedBefore() {
  let used = false;
  try {
    used = localStorage.getItem('poke-camera-used') === '1';
  } catch {}
  if (!used || !navigator.permissions?.query) return false;
  try {
    return (await navigator.permissions.query({ name: 'camera' })).state === 'prompt';
  } catch {
    return false;
  }
}
function explain(err) {
  if (['NotAllowedError', 'SecurityError'].includes(err.name))
    return t('Kamera je zablokovaná. Povol ji v nastavení webu, nebo nahraj fotku.', 'The camera is blocked. Allow it in site settings or upload a photo.');
  if (err.name === 'NotFoundError') return t('Žádná kamera. Nahraj fotku nebo hledej ručně.', 'No camera found. Upload a photo or search by hand.');
  if (err.name === 'NotReadableError') return t('Kameru používá jiná aplikace. Zavři ji, nebo nahraj fotku.', 'Another app is using the camera. Close it or upload a photo.');
  return t('Kameru se nepodařilo spustit. Nahraj fotku nebo hledej ručně.', 'The camera could not start. Upload a photo or search by hand.');
}
function setState(s, value, message = '') {
  s.stage.dataset.state = value;
  s.message.textContent = message;
  if (s.shutter) s.shutter.disabled = value !== 'live';
}
// The camera the user picked last time (front/back or an external one) opens next time too.
const savedDevice = () => {
  try {
    return localStorage.getItem('poke-camera-device') || '';
  } catch {
    return '';
  }
};
/** Human-friendly short label for a rear camera lens. */
export function shortLensName(label = '', idx = 0) {
  const s = String(label || '');
  if (/ultra\s*wide|0\.5|macro/i.test(s)) return t('Makro', 'Macro');
  if (/tele/i.test(s)) return t('Tele', 'Tele');
  if (/triple|dual|multi/i.test(s)) return t('Auto', 'Auto');
  if (/back|rear|zadn|camera2 0/i.test(s)) return t('Hlavní', 'Main');
  return t('Čočka ', 'Lens ') + (idx + 1);
}

/** Lists rear video cameras (excludes front/selfie and depth/ToF sensors). */
export async function listBackCameras() {
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const all = devices.filter((d) => d.kind === 'videoinput' && d.deviceId);
    const rear = all.filter((d) => !/front|předn|selfie|depth|tof|infrared|\bir\b/i.test(d.label));
    return rear.length ? rear : all;
  } catch {
    return [];
  }
}

/**
 * Picks the rear camera lens that focuses closest with maximum detail and zero Auto-Macro jump:
 * - Honors explicit user choice saved in localStorage (`poke-camera-device`).
 * - On iPhone Pro ("Back Triple Camera" present): picks "Back Ultra Wide Camera" (hardware AF Macro
 *   down to 2 cm, single physical lens = zero FOV jump!). On non-Pro iPhones, stays on main "Back Camera"
 *   (because non-Pro Ultra Wide has fixed focus).
 * - On Android Chrome: inspects `focusDistance.min` when exposed to pick the shortest close-focus lens.
 */
export async function pickBestCloseUpLens(stream, videoConstraints, explicitDeviceId = '') {
  const track = stream?.getVideoTracks?.()[0];
  if (!track || explicitDeviceId) return stream;
  const currentId = track.getSettings?.().deviceId || '';
  const label = String(track.label || '');
  try {
    const rear = await listBackCameras();
    if (rear.length < 2) return stream;

    const cleanFor = (deviceId) => {
      const c = { deviceId: { exact: deviceId } };
      if (videoConstraints?.width) c.width = videoConstraints.width;
      if (videoConstraints?.height) c.height = videoConstraints.height;
      if (videoConstraints?.frameRate) c.frameRate = videoConstraints.frameRate;
      return c;
    };

    // Case 1: iPhone Pro (has "Back Triple Camera" -> Ultra Wide has real Auto-Focus Macro down to 2 cm!).
    const hasTriple = rear.some((d) => /triple/i.test(d.label));
    if (hasTriple) {
      const macro = rear.find((d) => /ultra\s*wide|macro/i.test(d.label) && !/triple|dual/i.test(d.label));
      if (macro && macro.deviceId !== currentId) {
        const locked = await navigator.mediaDevices.getUserMedia({ audio: false, video: cleanFor(macro.deviceId) });
        stopTracks(stream);
        return locked;
      }
      return stream;
    }

    // Case 2: Non-Pro multi-lens iPhone ("Back Dual Wide") -> lock to single autofocus "Back Camera".
    if (/dual|multi/i.test(label)) {
      const singleMain = rear.find(
        (d) => /back|rear|zadn/i.test(d.label) && !/triple|dual|ultra|macro|tele/i.test(d.label),
      );
      if (singleMain && singleMain.deviceId !== currentId) {
        const locked = await navigator.mediaDevices.getUserMedia({ audio: false, video: cleanFor(singleMain.deviceId) });
        stopTracks(stream);
        return locked;
      }
    }

    // Case 3: Android Chrome exposing `focusDistance.min` (metres) — if current lens can't focus <= 14 cm,
    // probe other non-telephoto rear lenses (at most 2) to find the closest-focusing one.
    const curMin = track.getCapabilities?.()?.focusDistance?.min;
    if (typeof curMin === 'number' && curMin > 0.14) {
      let bestStream = stream;
      let bestMin = curMin;
      const candidates = rear
        .filter((d) => d.deviceId !== currentId && !/tele/i.test(d.label))
        .slice(0, 2);
      for (const cam of candidates) {
        try {
          const testStream = await navigator.mediaDevices.getUserMedia({ audio: false, video: cleanFor(cam.deviceId) });
          const testTrack = testStream.getVideoTracks()[0];
          const testMin = testTrack?.getCapabilities?.()?.focusDistance?.min;
          // Labels are translated by the system, so a front camera can slip into the list: never take it.
          const front = testTrack?.getSettings?.().facingMode === 'user';
          if (!front && typeof testMin === 'number' && testMin > 0 && testMin < bestMin - 0.02) {
            stopTracks(bestStream);
            bestStream = testStream;
            bestMin = testMin;
          } else {
            stopTracks(testStream);
          }
        } catch {}
      }
      return bestStream;
    }
    return stream;
  } catch {
    return stream;
  }
}

export const lockSingleBackLens = pickBestCloseUpLens;

/**
 * Waits while <video> is still hidden (opacity: 0) until dimensions lock and the mobile sensor's
 * initial exposure/FOV settle finishes, so the user never sees a startup jump glitch.
 */
export async function waitCameraStable(video, { minMs = 650, maxMs = 950, alive = () => true } = {}) {
  const t0 = performance.now();
  let lastW = 0,
    lastH = 0,
    stableAt = 0;
  await new Promise((resolve) => {
    const check = () => {
      if (!alive()) return resolve();
      const now = performance.now();
      const elapsed = now - t0;
      if (elapsed >= maxMs) return resolve();
      const w = video.videoWidth,
        h = video.videoHeight;
      if (w > 0 && h > 0) {
        if (w !== lastW || h !== lastH) {
          lastW = w;
          lastH = h;
          stableAt = now;
        }
        if (elapsed >= minMs && now - stableAt >= 240) return resolve();
      }
      setTimeout(check, 60);
    };
    setTimeout(check, 80);
  });
}

async function startStream(s, deviceId) {
  const revision = ++s.revision;
  const current = () => session === s && revision === s.revision;
  stopTracks(s.stream);
  s.stream = null;
  s.video.srcObject = null;
  s.stage.classList.add('is-warming');
  setState(s, 'waiting', t('Připravuji kameru…', 'Starting camera…'));
  const isTouch = matchMedia('(pointer:coarse)').matches;
  const baseVideo = { width: { ideal: 1920 }, height: { ideal: 1080 } };
  const target = deviceId
    ? { ...baseVideo, deviceId: { exact: deviceId } }
    : { ...baseVideo, facingMode: { ideal: isTouch ? 'environment' : 'user' } };
  // Live view and Hromada look at a whole table: the default (main) lens gives twice the pixels per
  // card of the ultra-wide close-up lens. Only the one-card scanner wants the closest-focusing lens.
  s.closeUp = !s.stage.closest('.is-live, .lot-cam-wrap');
  let stream = deviceId ? null : takeKept(s.closeUp);
  const reused = !!stream;
  if (deviceId) dropKept();
  try {
    if (!stream) {
      // The browser is about to ask again although the camera was allowed before: explain how to allow it for good.
      if (await askedBefore()) s.message.textContent = t('Připravuji kameru…', 'Starting camera…') + ' ' + permanentHint();
      stream = await navigator.mediaDevices
        .getUserMedia({ audio: false, video: target })
        // A remembered camera that is gone (unplugged) falls back to the default one.
        .catch((err) => (deviceId && err.name === 'OverconstrainedError' ? navigator.mediaDevices.getUserMedia({ audio: false, video: true }) : Promise.reject(err)));
      // Pick the closest-focusing single physical rear lens BEFORE showing video (sharp close-up, zero jump!).
      if (!deviceId && isTouch && current() && s.closeUp) {
        stream = await pickBestCloseUpLens(stream, baseVideo);
      }
    }
    try {
      localStorage.setItem('poke-camera-used', '1');
    } catch {}
    if (!current()) return stopTracks(stream);
    s.stream = stream;
    s.video.srcObject = stream;
    await s.video.play().catch(() => {});
    if (!current()) return;
    const track = stream.getVideoTracks()[0];
    // Wait hidden until sensor FOV & resolution are 100% locked (no startup jump!).
    try {
      await waitCameraStable(s.video, {
        minMs: reused ? 180 : 650,
        maxMs: reused ? 320 : 950,
        alive: current,
      });
    } finally {
      s.stage.classList.remove('is-warming');
    }
    if (!current()) return;
    setState(s, s.video.videoWidth ? 'live' : 'waiting');
    void holdAwake();
    track.addEventListener('ended', () => {
      if (current()) setState(s, 'error', t('Kamera byla odpojena.', 'The camera was disconnected.'));
    });
    // Mobile flashlight toggle when the lens supports torch (great for dim binders / card shops).
    const torchBtn = s.stage.querySelector('.cam-torch');
    if (torchBtn) {
      let torchOn = false;
      const caps = track.getCapabilities?.();
      torchBtn.hidden = !caps?.torch;
      torchBtn.setAttribute('aria-pressed', 'false');
      torchBtn.classList.remove('is-on');
      torchBtn.onclick = async () => {
        torchOn = !torchOn;
        try {
          await track.applyConstraints({ advanced: [{ torch: torchOn }] });
          torchBtn.setAttribute('aria-pressed', String(torchOn));
          torchBtn.classList.toggle('is-on', torchOn);
        } catch {
          torchOn = false;
          torchBtn.hidden = true;
        }
      };
    }
    const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
    if (!current()) return;
    const cameras = devices.filter((d) => d.kind === 'videoinput' && d.deviceId);
    s.select.replaceChildren(...cameras.map((d, i) => new Option(d.label || t('Kamera', 'Camera') + ' ' + (i + 1), d.deviceId)));
    s.select.value = track.getSettings().deviceId || deviceId || cameras[0]?.deviceId || '';
    s.select.closest('label').hidden = cameras.length < 2;
  } catch (err) {
    stopTracks(stream);
    s.stage.classList.remove('is-warming');
    if (!current()) return;
    s.stream = null;
    s.video.srcObject = null;
    setState(s, 'error', explain(err));
  }
}
/** Starts the live preview on the scanner screen (reuses a paused stream: no new prompt). */
export function openCamera(stageArg = null, opts = {}) {
  const stage = stageArg && stageArg.nodeType === 1 ? stageArg : document.querySelector('#scan-stage');
  if (!stage) return;
  const shutter = opts?.shutter || document.querySelector('[data-action=camera-shutter], [data-lot-act=snap]');
  if (session?.stage === stage) {
    session.shutter = shutter;
    if (stage.dataset.state === 'still') resumeCamera();
    else if (stage.dataset.state === 'live' && shutter) shutter.disabled = false;
    return;
  }
  closeCamera(true);
  const s = {
    stage,
    video: stage.querySelector('video'),
    still: stage.querySelector('.scan-still'),
    message: stage.querySelector('.camera-message'),
    select: stage.querySelector('select'),
    shutter,
    stream: null,
    revision: 0,
  };
  session = s;
  s.select.onchange = () => {
    try {
      localStorage.setItem('poke-camera-device', s.select.value);
    } catch {}
    startStream(s, s.select.value);
  };
  if (!navigator.mediaDevices?.getUserMedia)
    return setState(s, 'error', t('Tento prohlížeč neumí živou kameru. Nahraj fotku nebo hledej ručně.', 'This browser has no live camera. Upload a photo or search by hand.'));
  void startStream(s, kept ? '' : savedDevice());
}
/** Shows a still image (the captured frame or an uploaded photo) in place of the preview. */
export function freeze(url) {
  const stage = document.querySelector('#scan-stage');
  if (!stage) return;
  const still = stage.querySelector('.scan-still');
  still.src = url;
  still.hidden = false;
  stage.dataset.state = 'still';
  stage.querySelector('.camera-message').textContent = '';
  shutterLabel(t('Skenovat znovu', 'Scan again'));
  // The paused stream stays ready for the next card.
  if (session?.stage === stage) closeCamera(true);
}
/** Back from a still to the live preview ("Skenovat znovu"). */
export function resumeCamera() {
  const stage = document.querySelector('#scan-stage');
  if (!stage) return;
  // A card still being recognised is dropped with its photo: it must not open a result later.
  cancelScan();
  // Dismiss any failed-scan candidates/status sheet and close mobile keyboard so camera is full-screen again.
  const res = document.querySelector('#scan-results');
  if (res) res.innerHTML = '';
  const st = document.querySelector('#scan-status');
  if (st) st.innerHTML = '';
  if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur?.();
  const still = stage.querySelector('.scan-still');
  if (still.src.startsWith('blob:') && still.dataset.own) URL.revokeObjectURL(still.src);
  still.hidden = true;
  still.removeAttribute('src');
  stage.dataset.state = 'idle';
  stage.classList.remove('is-busy');
  shutterLabel(t('Rozeznat', 'Identify'));
  if (session?.stage === stage) session = null;
  openCamera();
}
function shutterLabel(text) {
  const shutter = document.querySelector('[data-action=camera-shutter]');
  if (!shutter) return;
  shutter.disabled = false;
  const span = shutter.querySelector('span');
  if (span) span.textContent = text;
}
/** "Rozeznat": the card inside the guide, as a JPEG for the scan flow. */
export async function captureCard() {
  const stage = document.querySelector('#scan-stage');
  if (stage?.dataset.state === 'still') return resumeCamera();
  const s = session;
  if (!s || !s.stream || !s.video.videoWidth || !s.video.videoHeight) return;
  const video = s.video,
    box = video.getBoundingClientRect(),
    guide = s.stage.querySelector('.camera-guide').getBoundingClientRect();
  const scale = Math.max(box.width / video.videoWidth, box.height / video.videoHeight);
  // The preview is centred with object-fit:cover. The crop uses the same image-space rectangle.
  const x = Math.max(0, (guide.left - box.left + (video.videoWidth * scale - box.width) / 2) / scale);
  const y = Math.max(0, (guide.top - box.top + (video.videoHeight * scale - box.height) / 2) / scale);
  const w = Math.min(guide.width / scale, video.videoWidth - x),
    h = Math.min(guide.height / scale, video.videoHeight - y);
  if (w < 1 || h < 1) return;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w);
  canvas.height = Math.round(h);
  canvas.getContext('2d').drawImage(video, x, y, w, h, 0, 0, canvas.width, canvas.height);
  // The full frame stays on screen while the card is being recognised.
  const frame = document.createElement('canvas');
  frame.width = video.videoWidth;
  frame.height = video.videoHeight;
  frame.getContext('2d').drawImage(video, 0, 0);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.95));
  const still = await new Promise((resolve) => frame.toBlob(resolve, 'image/jpeg', 0.8));
  if (!s.stage.isConnected) return;
  if (!blob) throw Error('invalid_image');
  if (still) {
    freeze(URL.createObjectURL(still));
    s.stage.querySelector('.scan-still').dataset.own = '1';
  }
  return runScan(blob);
}
if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  window.addEventListener('pagehide', () => (closeCamera(), dropKept()));
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) closeCamera(), dropKept();
    // Back in the app on the scanner screen: the preview starts again.
    else if (document.querySelector('#scan-stage[data-state=idle], #scan-stage[data-state=live]')) openCamera();
  });
  // Leaving the scanner releases the camera at once.
  window.addEventListener('hashchange', () => {
    if (!location.hash.startsWith('#scanner')) closeCamera(), dropKept();
  });
}
