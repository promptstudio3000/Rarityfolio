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
