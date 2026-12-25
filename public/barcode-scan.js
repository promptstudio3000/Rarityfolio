// Reads a barcode from a photo for barcode fields of own collections (public/barcode.js keeps the
// rules). Chrome and Android have BarcodeDetector; Safari and the iOS app do not, so the zxing
// reader in /assets/barcode (WebAssembly, ~1 MB) is loaded the first time it is needed. Both run
// on the device: the photo never leaves it.
import { normalizeBarcode } from './barcode.js';

const FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e'];
const ZXING_FORMATS = ['EAN13', 'EAN8', 'UPCA', 'UPCE', 'ISBN'];
let zxing = null;

function loadZxing() {
  zxing ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = new URL('assets/barcode/zxing-reader.js', document.baseURI).href;
    s.onload = () => {
      const Z = globalThis.ZXingWASM;
      if (!Z) return reject(new Error('barcode_reader_missing'));
      // Local wasm, so it also works offline in the app; the library would ask a CDN otherwise.
      Z.prepareZXingModule({
        overrides: { locateFile: (path, prefix) => (path.endsWith('.wasm') ? new URL('assets/barcode/zxing_reader.wasm', document.baseURI).href : prefix + path) },
        fireImmediately: true,
      }).then(() => resolve(Z), reject);
    };
    s.onerror = () => reject(new Error('barcode_reader_missing'));
    document.head.append(s);
  }).catch((err) => {
    zxing = null;
    throw err;
  });
  return zxing;
}

async function detectNative(file) {
  if (!('BarcodeDetector' in globalThis)) return null;
  try {
    const supported = await BarcodeDetector.getSupportedFormats();
    const formats = FORMATS.filter((x) => supported.includes(x));
    if (!formats.length) return null;
    const img = await createImageBitmap(file);
    const found = await new BarcodeDetector({ formats }).detect(img);
    img.close?.();
    return found.map((b) => b.rawValue);
  } catch {
    return null;
  }
}

/** The first valid EAN / UPC / ISBN in the photo as { code, kind }, or null when none is readable. */
export async function readBarcode(file) {
  let raw = await detectNative(file);
  if (!raw?.length) {
    const Z = await loadZxing();
    const res = await Z.readBarcodes(file, { formats: ZXING_FORMATS, tryHarder: true, maxNumberOfSymbols: 4 });
    raw = res.filter((r) => r.isValid).map((r) => r.text);
  }
  for (const r of raw) {
    // UPC-E is printed short; the stored form is its UPC-A expansion, which zxing gives as 12 digits
    // only on request, so a short code that does not normalize is skipped.
    const n = normalizeBarcode(r);
    if (n) return n;
  }
  return null;
}

/**
 * Live camera barcode scanner modal (zero shutter clicks): uses native BarcodeDetector when
 * available, else samples video frames into ZXing WASM every ~350 ms. Resolves with { code, kind }
 * or null when the collector closes it. No camera, or no permission to use it, is an error
 * ('camera_unavailable' / 'camera_denied'), so the caller can say why nothing opened.
 */
export async function scanBarcodeLive({ title = 'Scan barcode', closeLabel = 'Close', hint = 'Point the camera at the barcode' } = {}) {
  if (!navigator.mediaDevices?.getUserMedia) throw new Error('camera_unavailable');
  let stream = null;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } } });
  } catch (err) {
    throw new Error(err?.name === 'NotAllowedError' || err?.name === 'SecurityError' ? 'camera_denied' : 'camera_unavailable');
  }
  return new Promise((resolve) => {
    const wrap = document.createElement('div');
    wrap.className = 'c-live-barcode';
    wrap.setAttribute('role', 'dialog');
    wrap.setAttribute('aria-modal', 'true');
    wrap.setAttribute('aria-label', title);
    wrap.innerHTML =
      '<div class="c-live-barcode-box">' +
      '<div class="c-live-barcode-head"><b></b><button type="button" class="icon-btn sm" data-close></button></div>' +
      '<div class="c-live-barcode-stage"><video autoplay muted playsinline></video><div class="c-live-barcode-line" aria-hidden="true"></div></div>' +
      '<p class="muted c-live-barcode-hint"></p>' +
      '</div>';
    wrap.querySelector('b').textContent = title;
    const closeBtn = wrap.querySelector('[data-close]');
    closeBtn.textContent = '✕';
    closeBtn.setAttribute('aria-label', closeLabel);
    wrap.querySelector('.c-live-barcode-hint').textContent = hint;
    document.body.append(wrap);
    const video = wrap.querySelector('video');
    video.srcObject = stream;
    video.play().catch(() => {});

    let stopped = false;
    let timer = 0;
    const finish = (result) => {
      if (stopped) return;
      stopped = true;
      clearTimeout(timer);
      stream.getTracks().forEach((tr) => tr.stop());
      wrap.remove();
      document.removeEventListener('keydown', onKey);
      resolve(result);
    };
    const onKey = (ev) => ev.key === 'Escape' && finish(null);
    document.addEventListener('keydown', onKey);
    closeBtn.addEventListener('click', () => finish(null));
    wrap.addEventListener('click', (ev) => ev.target === wrap && finish(null));

    const canvas = document.createElement('canvas');
    let nativeDet = null;
    const initDetector = async () => {
      if ('BarcodeDetector' in globalThis) {
        try {
          const sup = await BarcodeDetector.getSupportedFormats();
          const fmts = FORMATS.filter((x) => sup.includes(x));
          if (fmts.length) nativeDet = new BarcodeDetector({ formats: fmts });
        } catch {}
      }
      if (!nativeDet) await loadZxing().catch(() => null);
    };

    const tick = async () => {
      if (stopped) return;
      if (video.readyState >= 2 && video.videoWidth > 0) {
        try {
          let raw = [];
          if (nativeDet) {
            const found = await nativeDet.detect(video);
            raw = found.map((b) => b.rawValue);
          } else if (globalThis.ZXingWASM) {
            canvas.width = Math.min(960, video.videoWidth);
            canvas.height = Math.round((video.videoHeight * canvas.width) / video.videoWidth);
            canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
            const blob = await new Promise((ok) => canvas.toBlob(ok, 'image/jpeg', 0.8));
            if (blob) {
              const res = await globalThis.ZXingWASM.readBarcodes(blob, { formats: ZXING_FORMATS, maxNumberOfSymbols: 3 });
              raw = res.filter((r) => r.isValid).map((r) => r.text);
            }
          }
          for (const r of raw) {
            const n = normalizeBarcode(r);
            if (n) return finish(n);
          }
        } catch {}
      }
      if (!stopped) timer = setTimeout(tick, nativeDet ? 180 : 380);
    };
    initDetector().then(() => {
      if (!stopped) timer = setTimeout(tick, 250);
    });
  });
}

/**
 * A reader for the frames of a camera that is already running (the capture screen reads codes
 * while it shows the picture, without a window of its own): `read(video)` gives the first valid
 * EAN / UPC / ISBN in the frame as { code, kind }, or null. `native` says whether the browser
 * reads codes itself; the zxing reader is slower, so its caller asks less often.
 */
export async function liveBarcodeReader() {
  let nativeDet = null;
  if ('BarcodeDetector' in globalThis) {
    try {
      const sup = await BarcodeDetector.getSupportedFormats();
      const fmts = FORMATS.filter((x) => sup.includes(x));
      if (fmts.length) nativeDet = new BarcodeDetector({ formats: fmts });
    } catch {}
  }
  const Z = nativeDet ? null : await loadZxing();
  const canvas = document.createElement('canvas');
  return {
    native: !!nativeDet,
    async read(video) {
      if (!video || video.readyState < 2 || !video.videoWidth) return null;
      let raw = [];
      if (nativeDet) raw = (await nativeDet.detect(video)).map((b) => b.rawValue);
      else {
        canvas.width = Math.min(960, video.videoWidth);
        canvas.height = Math.round((video.videoHeight * canvas.width) / video.videoWidth);
        canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise((ok) => canvas.toBlob(ok, 'image/jpeg', 0.8));
        if (!blob) return null;
        raw = (await Z.readBarcodes(blob, { formats: ZXING_FORMATS, maxNumberOfSymbols: 3 })).filter((r) => r.isValid).map((r) => r.text);
      }
      for (const r of raw) {
        const n = normalizeBarcode(r);
        if (n) return n;
      }
      return null;
    },
  };
}
