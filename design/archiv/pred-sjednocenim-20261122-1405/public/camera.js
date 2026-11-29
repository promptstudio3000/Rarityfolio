import { t, icon, action } from './ui.js';
import { runScan } from './features.js';

let session = null;

export function cameraDialog() {
  return (
    '<dialog id="live-camera" class="sheet-dialog" aria-labelledby="live-camera-title"><div class="sheet"><div class="sheet-grab" aria-hidden="true"></div><div class="sheet-head"><h2 id="live-camera-title">' +
    t('Zaměř kartu', 'Frame your card') +
    '</h2>' +
    action('camera-dismiss', icon('x', 20), 'icon-btn', 'aria-label="' + t('Zavřít kameru', 'Close camera') + '"') +
    '</div><div class="sheet-body camera-shell"><div class="camera-stage"><video autoplay muted playsinline></video><div class="camera-guide" aria-hidden="true"><i></i><i></i><i></i><i></i></div></div>' +
    '<p class="camera-message" role="status"></p><label class="field camera-source" hidden><span class="field-label">' +
    t('Kamera', 'Camera') +
    '</span><span class="select"><select name="video-device"></select>' +
    icon('down', 16) +
    '</span></label><div class="camera-buttons">' +
    action('camera-fallback', icon('image', 18) + '<span>' + t('Fotka', 'Photo') + '</span>', 'btn btn-secondary btn-lg') +
    action('camera-shutter', icon('camera', 20) + '<span>' + t('Vyfotit', 'Capture') + '</span>', 'btn btn-primary btn-lg', 'disabled') +
    '</div></div></div></dialog>'
  );
}
function stopTracks(stream) {
  stream?.getTracks().forEach((track) => track.stop());
}
// After a capture the stream is paused (tracks disabled) for a while instead of stopped, so the
// next card does not trigger a new permission prompt (Safari asks again for every new stream).
// Closing the dialog, leaving the scanner or hiding the page stops it for good.
const KEEP_MS = 120000;
let kept = null;
function keepStream(stream) {
  dropKept();
  stream.getTracks().forEach((track) => (track.enabled = false));
  kept = { stream, timer: setTimeout(dropKept, KEEP_MS) };
}
export function dropKept() {
  if (!kept) return;
  clearTimeout(kept.timer);
  stopTracks(kept.stream);
  kept = null;
}
function takeKept() {
  const k = kept;
  if (!k) return null;
  clearTimeout(k.timer);
  kept = null;
  if (!k.stream.getTracks().every((track) => track.readyState === 'live')) return stopTracks(k.stream), null;
  k.stream.getTracks().forEach((track) => (track.enabled = true));
  return k.stream;
}
export function closeCamera(keep = false) {
  const s = session;
  if (!s) return;
  session = null;
  if (keep && s.stream) keepStream(s.stream);
  else stopTracks(s.stream);
  s.video.srcObject = null;
  if (s.dialog.open) s.dialog.close();
}
const permanentHint = () =>
  /iPhone|iPad|Macintosh.*Safari/.test(navigator.userAgent) && !/Chrome|CriOS|Firefox|FxiOS/.test(navigator.userAgent)
    ? t('Aby se Safari neptal pokaždé: aA v adresním řádku → Nastavení webu → Kamera → Povolit.', 'To stop Safari asking every time: aA in the address bar → Website Settings → Camera → Allow.')
    : t('Aby se prohlížeč neptal pokaždé, povolte kameru pro tento web natrvalo (ikona vlevo od adresy → Kamera → Povolit).', 'To stop the browser asking every time, allow the camera for this site permanently (icon left of the address → Camera → Allow).');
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
    return t(
      'Přístup ke kameře je zablokovaný. Povolte kameru v nastavení webu nebo vyberte fotku.',
      'Camera access is blocked. Allow it in site settings or choose a photo.',
    );
  if (err.name === 'NotFoundError')
    return t(
      'Žádná kamera není připojená. Můžete vybrat fotku nebo kartu zadat ručně.',
      'No camera found. Choose a photo or enter the card manually.',
    );
  if (err.name === 'NotReadableError')
    return t(
      'Kameru nelze spustit. Uvolněte ji v jiné aplikaci nebo použijte fotku.',
      'The camera is unavailable. Close other apps using it or choose a photo.',
    );
  return t(
    'Živý náhled se nepodařilo otevřít. Můžete použít fotku nebo ruční hledání.',
    'Live preview is unavailable. You can use a photo or search manually.',
  );
}
async function startStream(s, deviceId) {
  const revision = ++s.revision;
  const current = () => session === s && revision === s.revision;
  s.shutter.disabled = true;
  stopTracks(s.stream);
  s.stream = null;
  s.video.srcObject = null;
  s.dialog.classList.remove('camera-error');
  s.message.textContent = t('Čekám na kameru…', 'Waiting for the camera…');
  const target = deviceId
    ? { deviceId: { exact: deviceId } }
    : { facingMode: { ideal: matchMedia('(pointer:coarse)').matches ? 'environment' : 'user' } };
  let stream = deviceId ? null : takeKept();
  if (deviceId) dropKept();
  try {
    if (!stream) {
      // The browser is about to ask again although the camera was allowed before: explain how to allow it for good.
      if (await askedBefore()) s.message.textContent = t('Čekám na kameru…', 'Waiting for the camera…') + ' ' + permanentHint();
      stream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { ...target, width: { ideal: 1920 }, height: { ideal: 1080 } },
      });
    }
    try {
      localStorage.setItem('poke-camera-used', '1');
    } catch {}
    if (!current()) {
      stopTracks(stream);
      return;
    }
    s.stream = stream;
    s.video.srcObject = stream;
    await s.video.play();
    if (!current()) return;
    s.shutter.disabled = !s.video.videoWidth;
    s.message.textContent = t(
      'Umístěte celou kartu do rámečku včetně čísla.',
      'Fit the entire card, including its number, inside the frame.',
    );
    const track = stream.getVideoTracks()[0];
    track.addEventListener('ended', () => {
      if (current()) {
        s.shutter.disabled = true;
        s.message.textContent = t('Kamera byla odpojena.', 'The camera was disconnected.');
      }
    });
    const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
    if (!current()) return;
    const cameras = devices.filter((d) => d.kind === 'videoinput' && d.deviceId);
    s.select.replaceChildren(
      ...cameras.map(
        (d, i) => new Option(d.label || t('Kamera', 'Camera') + ' ' + (i + 1), d.deviceId),
      ),
    );
    s.select.value = track.getSettings().deviceId || deviceId || cameras[0]?.deviceId || '';
    s.select.closest('label').hidden = cameras.length < 2;
  } catch (err) {
    stopTracks(stream);
    if (!current()) return;
    s.stream = null;
    s.video.srcObject = null;
    s.dialog.classList.add('camera-error');
    s.message.textContent = explain(err);
  }
}
export function openCamera() {
  const dialog = document.querySelector('#live-camera');
  if (!dialog || session) return;
  const s = {
    dialog,
    video: dialog.querySelector('video'),
    message: dialog.querySelector('.camera-message'),
    select: dialog.querySelector('select'),
    shutter: dialog.querySelector('[data-action=camera-shutter]'),
    stream: null,
    revision: 0,
  };
  session = s;
  dialog.onclose = () => {
    if (session === s && !dialog.open) closeCamera();
  };
  dialog.oncancel = () => closeCamera();
  s.select.onchange = () => startStream(s, s.select.value);
  s.select.closest('label').hidden = true;
  s.shutter.disabled = true;
  dialog.showModal();
  if (!navigator.mediaDevices?.getUserMedia) {
    dialog.classList.add('camera-error');
    s.message.textContent = t(
      'Tento prohlížeč nepodporuje živou kameru. Použijte fotku nebo ruční hledání.',
      'This browser cannot open a live camera. Use a photo or manual search.',
    );
    return;
  }
  void startStream(s);
}
export async function captureCard() {
  const s = session;
  if (!s || !s.stream || !s.video.videoWidth || !s.video.videoHeight) return;
  const video = s.video,
    stage = video.getBoundingClientRect(),
    guide = s.dialog.querySelector('.camera-guide').getBoundingClientRect();
  const scale = Math.max(stage.width / video.videoWidth, stage.height / video.videoHeight);
  // The preview is centred with object-fit:cover. The crop uses the same image-space rectangle.
  const x = Math.max(
    0,
    (guide.left - stage.left + (video.videoWidth * scale - stage.width) / 2) / scale,
  );
  const y = Math.max(
    0,
    (guide.top - stage.top + (video.videoHeight * scale - stage.height) / 2) / scale,
  );
  const w = Math.min(guide.width / scale, video.videoWidth - x),
    h = Math.min(guide.height / scale, video.videoHeight - y);
  if (w < 1 || h < 1) return;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w);
  canvas.height = Math.round(h);
  canvas.getContext('2d').drawImage(video, x, y, w, h, 0, 0, canvas.width, canvas.height);
  const scanner = document.querySelector('#scan-status');
  closeCamera(true);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.95));
  if (!scanner?.isConnected) return;
  if (!blob) throw Error('invalid_image');
  return runScan(blob);
}
window.addEventListener('pagehide', () => (closeCamera(), dropKept()));
document.addEventListener('visibilitychange', () => {
  if (document.hidden) closeCamera(), dropKept();
});
// Leaving the scanner releases a paused camera at once.
window.addEventListener('hashchange', () => {
  if (!location.hash.startsWith('#scanner')) dropKept();
});
