// AI grading · proof video (server/v2/grade-video.mjs). After the photos the wizard asks for a
// short clip of the card lying on the table while the phone circles it once: from above, tilted
// left, over the top edge, tilted right and back. Light running over the surface shows scratches
// and dents a still photo hides, and a continuous clip of one real card makes the estimate
// easier to trust. It is not a certificate.
// The intro plays the owner's example clip (/assets/grading/video-ukazka.mp4) when it exists,
// otherwise an animated drawing of the same movement. Recording guides each move with one tip.
import { t, e, icon, api } from './ui.js';
import { lockSingleBackLens } from './camera.js';

/** The movement, in seconds from the start; the recording stops on its own at the end. */
export const MOVES = [
  { at: 0, key: 'top', main: () => t('Drž telefon nad kartou', 'Hold the phone above the card'), sub: () => t('Celá karta v rámečku', 'The whole card inside the frame') },
  { at: 2.5, key: 'left', main: () => t('Pomalu nakloň doleva', 'Slowly tilt to the left'), sub: () => t('Karta zůstává uprostřed', 'Keep the card in the middle') },
  { at: 5, key: 'up', main: () => t('Přes horní hranu', 'Over the top edge'), sub: () => t('Ať se světlo přelije po povrchu', 'Let the light run over the surface') },
  { at: 7.5, key: 'right', main: () => t('Teď doprava', 'Now to the right'), sub: () => t('Plynule, bez cukání', 'Smoothly, no jerks') },
  { at: 10, key: 'back', main: () => t('Zpátky nad kartu', 'Back above the card'), sub: () => t('Ještě chvilku drž', 'Hold it a moment longer') },
];
export const LENGTH = 12.5; // s
const DEMO = '/assets/grading/video-ukazka.mp4';
const PART = 2000000; // bytes per upload request (server VIDEO.part)

export const videoSupported = () =>
  typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined' && globalThis.isSecureContext !== false;

/** The tip for a moment of the recording. */
export const moveAt = (s) => MOVES.reduce((m, x) => (s >= x.at ? x : m), MOVES[0]);

function pickMime() {
  const list = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  return list.find((m) => MediaRecorder.isTypeSupported?.(m)) || '';
}

/* ---------- Screens (HTML for the wizard's body) ---------- */

/** Drawing of the movement: a card on the table and a phone circling over it. */
function demoArt() {
  return (
    '<svg class="gv-demo-art" viewBox="0 0 240 160" aria-hidden="true">' +
    '<ellipse cx="120" cy="118" rx="96" ry="22" class="gv-table"/>' +
    '<g class="gv-card"><path d="M96 92 L144 92 L152 124 L88 124 Z"/></g>' +
    '<path class="gv-path" d="M120 40 C 60 44, 40 80, 70 96 M120 40 C 180 44, 200 80, 170 96" fill="none"/>' +
    '<g class="gv-phone"><rect x="-13" y="-22" width="26" height="44" rx="5"/><circle cx="0" cy="-15" r="2.5"/></g>' +
    '<g class="gv-light"><circle cx="120" cy="108" r="10"/></g>' +
    '</svg>'
  );
}

export function introHtml({ card = null, fromResult = false } = {}) {
  const tips = [
    ['layers', t('Polož kartu na stůl, nejlíp na tmavou podložku', 'Lay the card on a table, ideally on a dark mat')],
    ['sun', t('Jedno světlo shora nebo z okna, bez blesku', 'One light from above or a window, no flash')],
    ['scan', t('Telefonem jednou pomalu objeď kartu, asi 12 vteřin', 'Circle the card slowly once with the phone, about 12 seconds')],
  ];
  return (
    '<div class="gw-intro gv-intro"><div class="gv-demo" data-gv-demo>' +
    '<video class="gv-demo-video" src="' +
    DEMO +
    '" autoplay muted loop playsinline preload="metadata" data-gv-demo-video hidden></video>' +
    demoArt() +
    '<span class="gv-demo-label">' +
    e(t('Takhle se hýbe telefon', 'This is how the phone moves')) +
    '</span></div><h2>' +
    e(t('Natoč krátké video karty', 'Film a short video of the card')) +
    '</h2><p class="gw-lead">' +
    e(
      (card ? card.name + ' · ' : '') +
        t('Video ukáže povrch i lesk ve světle a odhad bude věrohodnější. Zůstane jen u tebe.', 'The video shows the surface and the shine in the light, so the estimate is easier to trust. It stays private.'),
    ) +
    '</p><ul class="gw-tips">' +
    tips.map(([ic, text]) => '<li><span class="gw-tip-icon">' + icon(ic, 20) + '</span>' + e(text) + '</li>').join('') +
    '</ul><div class="gw-actions">' +
    (videoSupported()
      ? '<button type="button" class="btn btn-white btn-lg btn-block" data-gw-act="video-open">' + icon('camera', 20) + '<span>' + e(t('Natočit video', 'Film the video')) + '</span></button>'
      : '<p class="gw-fine">' + e(t('Tenhle prohlížeč neumí natáčet video. Zkus Safari nebo Chrome v telefonu.', 'This browser cannot record video. Try Safari or Chrome on the phone.')) + '</p>') +
    '<button type="button" class="btn btn-glass btn-block" data-gw-act="' +
    (fromResult ? 'result' : 'video-skip') +
    '">' +
    e(fromResult ? t('Zpět na výsledek', 'Back to the result') : t('Bez videa', 'Skip the video')) +
    '</button></div></div>'
  );
}

/** Live camera with the frame, the current move and the record button. */
export function recHtml(rec) {
  const m = moveAt(rec.elapsed || 0);
  const k = Math.min(1, (rec.elapsed || 0) / LENGTH);
  return (
    '<div class="gw-shoot gv-rec' +
    (rec.recording ? ' is-recording' : '') +
    '"><p class="gw-step-lead">' +
    e(rec.recording ? t('Natáčím', 'Recording') : t('Připrav kartu do rámečku', 'Get the card into the frame')) +
    '</p><div class="gw-tip' +
    (rec.recording ? ' is-good' : '') +
    '" data-gv-tip aria-live="polite"><span class="gw-tip-pict gv-move is-' +
    m.key +
    '">' +
    icon('left', 22) +
    '</span><span><b>' +
    e(rec.recording ? m.main() : t('Začni nad kartou', 'Start above the card')) +
    '</b><small>' +
    e(rec.recording ? m.sub() : t('Pak se řiď pokyny, sám to skončí', 'Then follow the tips; it stops on its own')) +
    '</small></span></div>' +
    '<div class="gv-track" aria-hidden="true">' +
    MOVES.map((x) => '<i class="' + ((rec.elapsed || 0) >= x.at && rec.recording ? 'is-done' : '') + '" style="left:' + Math.round((x.at / LENGTH) * 100) + '%"></i>').join('') +
    '<b style="width:' +
    Math.round(k * 100) +
    '%"></b></div>' +
    '<div class="gw-controls"><button type="button" class="btn btn-glass btn-sm gw-ctl-text" data-gw-act="video-cancel">' +
    e(t('Zpět', 'Back')) +
    '</button><button type="button" class="gw-shutter gv-shutter' +
    (rec.recording ? ' is-recording' : '') +
    '" data-gw-act="' +
    (rec.recording ? 'video-stop' : 'video-rec') +
    '" aria-label="' +
    e(rec.recording ? t('Zastavit', 'Stop') : t('Natáčet', 'Record')) +
    '"><span></span></button>' +
    (rec.recording
      ? '<span class="gv-time" data-gv-time>' + Math.floor(rec.elapsed || 0) + ' s</span>'
      : '<button type="button" class="btn btn-glass btn-sm gw-ctl-text" data-gw-act="video-skip">' + e(t('Přeskočit', 'Skip')) + '</button>') +
    '</div>' +
    (rec.error ? '<p class="gw-manual">' + e(rec.error) + '</p>' : '') +
    '</div>'
  );
}

/** Playback of the clip just taken: use it, or film again. */
export function reviewHtml(v, { uploading = false } = {}) {
  const short = v.duration && v.duration < 6;
  return (
    '<div class="gw-review gv-review"><h2>' +
    e(t('Jak vyšlo video?', 'How did the video turn out?')) +
    '</h2><div class="gv-player"><video src="' +
    e(v.url) +
    '" controls playsinline autoplay muted loop></video></div>' +
    (short
      ? '<div class="gw-note"><span>' + e(t('Video je hodně krátké. Zkus objet kartu celou, asi 12 vteřin.', 'The video is very short. Try to circle the whole card, about 12 seconds.')) + '</span></div>'
      : '<p class="gw-fine">' + e(t('Je na něm vidět celá karta a světlo se přelévá po povrchu? Pak je to ono.', 'Is the whole card visible, with the light moving over the surface? Then it is good.')) + '</p>') +
    '<div class="gw-actions"><button type="button" class="btn btn-white btn-lg btn-block" data-gw-act="video-use"' +
    (uploading ? ' disabled' : '') +
    '>' +
    (uploading ? '<span class="spinner" aria-hidden="true"></span>' : icon('check', 20)) +
    '<span>' +
    e(uploading ? t('Nahrávám video…', 'Uploading the video…') : t('Použít video', 'Use this video')) +
    '</span></button><button type="button" class="btn btn-glass btn-block" data-gw-act="video-retake"' +
    (uploading ? ' disabled' : '') +
    '>' +
    icon('refresh', 18) +
    '<span>' +
    e(t('Natočit znovu', 'Film again')) +
    '</span></button><button type="button" class="btn btn-glass btn-block" data-gw-act="video-skip"' +
    (uploading ? ' disabled' : '') +
    '>' +
    e(t('Pokračovat bez videa', 'Continue without video')) +
    '</button></div></div>'
  );
}

/** Saved video on the result screen and the card detail. */
export function videoBlock(video, { actions = true } = {}) {
  if (!video?.url)
    return actions
      ? '<div class="gw-note gv-none"><span>' +
          e(t('Přidej krátké video karty ve světle. Odhad pak bude věrohodnější.', 'Add a short video of the card in the light; the estimate is easier to trust.')) +
          '</span><button type="button" class="btn btn-white btn-sm" data-gw-act="video-add">' +
          icon('camera', 16) +
          '<span>' +
          e(t('Natočit video', 'Film a video')) +
          '</span></button></div>'
      : '';
  return (
    '<section class="gv-saved"><h3>' +
    icon('camera', 16) +
    e(t('Ověřovací video', 'Proof video')) +
    (video.duration ? ' <small>' + e(Math.round(video.duration) + ' s') + '</small>' : '') +
    '</h3><div class="gv-player"><video src="' +
    e(video.url + (video.created && !video.url.includes('&t=') ? '&t=' + encodeURIComponent(video.created) : '')) +
    '" controls playsinline preload="metadata"></video></div>' +
    (actions
      ? '<div class="gw-actions-row"><button type="button" class="btn btn-glass btn-sm" data-gw-act="video-add">' +
        icon('refresh', 16) +
        '<span>' +
        e(t('Natočit znovu', 'Film again')) +
        '</span></button></div>'
      : '') +
    '</section>'
  );
}

/** Shows the owner's example clip instead of the drawing once it has loaded. */
export function mountDemo(root) {
  const v = root?.querySelector('[data-gv-demo-video]');
  if (!v) return;
  v.addEventListener(
    'loadeddata',
    () => {
      v.hidden = false;
      root.querySelector('.gv-demo-art')?.setAttribute('hidden', '');
    },
    { once: true },
  );
  v.addEventListener('error', () => v.remove(), { once: true });
}

/* ---------- Camera and recording ---------- */
const R = { stream: null, rec: null, chunks: [], t0: 0, timer: 0 };

export function updateRecDom(root, rec) {
  if (!root || !rec) return;
  const k = Math.min(1, (rec.elapsed || 0) / LENGTH);
  const bar = root.querySelector('.gv-track b');
  if (bar) bar.style.width = Math.round(k * 100) + '%';
  const timeEl = root.querySelector('[data-gv-time]');
  if (timeEl) timeEl.textContent = Math.floor(rec.elapsed || 0) + ' s';
  const dots = root.querySelectorAll('.gv-track i');
  MOVES.forEach((x, i) => {
    if (dots[i]) dots[i].classList.toggle('is-done', (rec.elapsed || 0) >= x.at && !!rec.recording);
  });
  const m = moveAt(rec.elapsed || 0);
  const tip = root.querySelector('[data-gv-tip]');
  if (tip && tip.dataset.moveKey !== m.key) {
    tip.dataset.moveKey = m.key;
    const b = tip.querySelector('b');
    const sm = tip.querySelector('small');
    const ic = tip.querySelector('.gv-move');
    if (b) b.textContent = m.main();
    if (sm) sm.textContent = m.sub();
    if (ic) ic.className = 'gw-tip-pict gv-move is-' + m.key;
  }
}

export async function openStream(videoEl) {
  if (!R.stream) {
    const baseVideo = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } };
    const raw = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, ...baseVideo },
    });
    R.stream = await lockSingleBackLens(raw, baseVideo);
  }
  if (videoEl) {
    videoEl.classList.remove('is-warming');
    if (videoEl.srcObject !== R.stream) {
      videoEl.srcObject = R.stream;
      await videoEl.play().catch(() => {});
    }
  }
  return R.stream;
}
export function closeStream() {
  clearInterval(R.timer);
  try {
    if (R.rec?.state === 'recording') R.rec.stop();
  } catch {}
  R.rec = null;
  R.stream?.getTracks().forEach((tr) => tr.stop());
  R.stream = null;
}
export const recording = () => R.rec?.state === 'recording';

/** Records until stop() or the end of the movement. onTick(seconds), onDone({ blob, url, duration }). */
export function startRecording({ onTick, onDone }) {
  if (!R.stream) throw new Error('no_camera');
  const mime = pickMime();
  R.chunks = [];
  R.rec = new MediaRecorder(R.stream, { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: 2500000 });
  R.rec.ondataavailable = (ev) => ev.data?.size && R.chunks.push(ev.data);
  R.rec.onstop = () => {
    clearInterval(R.timer);
    const duration = (performance.now() - R.t0) / 1000;
    const blob = new Blob(R.chunks, { type: (R.rec?.mimeType || mime || 'video/webm').split(';')[0] });
    R.chunks = [];
    onDone({ blob, url: URL.createObjectURL(blob), duration, local: true });
  };
  R.t0 = performance.now();
  R.rec.start(1000);
  R.timer = setInterval(() => {
    const s = (performance.now() - R.t0) / 1000;
    onTick?.(s);
    if (s >= LENGTH) stopRecording();
  }, 200);
}
export function stopRecording() {
  clearInterval(R.timer);
  if (R.rec?.state === 'recording') R.rec.stop();
}

/* ---------- Upload ---------- */
function toBase64(buf) {
  let s = '';
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
/** Sends the clip in parts; returns the saved video { url, duration, … }. */
export async function uploadVideo(report, v, onProgress) {
  const buf = await v.blob.arrayBuffer();
  const parts = Math.max(1, Math.ceil(buf.byteLength / PART));
  if (parts > 12) throw new Error('too_large');
  const upload = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  let res = null;
  for (let i = 0; i < parts; i++) {
    res = await api('v2/grade-video', { report, upload, part: i, parts, duration: v.duration, data: toBase64(buf.slice(i * PART, (i + 1) * PART)) });
    onProgress?.((i + 1) / parts);
  }
  if (!res?.done) throw new Error('upload_failed');
  return res.video;
}
export const videoErrors = {
  too_large: ['Video je moc dlouhé. Natoč ho znovu, stačí 12 vteřin.', 'The video is too long. Film it again; 12 seconds is enough.'],
  invalid_video: ['Tohle video neumím uložit. Zkus ho natočit znovu.', 'I cannot save this video. Try filming it again.'],
  upload_failed: ['Video se nepodařilo nahrát. Zkus to znovu.', 'Could not upload the video. Try again.'],
  no_camera: ['Fotoaparát není k dispozici.', 'The camera is not available.'],
};
