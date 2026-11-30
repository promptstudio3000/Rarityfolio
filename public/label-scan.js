// "Přečíst štítek" in the item form of own collections (expansion plan, phase 2): reads the text
// of a label, a box or a copyright page on the device with Tesseract (the same local files as the
// card scanner, /assets/ocr, English model) and turns it into proposals (public/label-parse.js).
// The photo never leaves the device and no AI or paid service is asked.

let worker = null;
function ocr() {
  worker ||= import('/assets/ocr/tesseract.esm.min.js').then((mod) =>
    mod.default.createWorker('eng', 1, {
      workerPath: '/assets/ocr/worker.min.js',
      corePath: '/assets/ocr/tesseract-core-lstm.wasm.js',
      langPath: '/assets/ocr',
      workerBlobURL: false,
    }),
  );
  // A failed load (offline before the files were cached) is not remembered: the next try loads again.
  worker.catch(() => (worker = null));
  return worker;
}

async function bitmap(file) {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

/** Grey, contrasted and at most 2000 px, turned by `turn` quarter turns (a label shot sideways). */
function prepare(src, turn) {
  const k = Math.min(1, 2000 / Math.max(src.width, src.height));
  const w = Math.round(src.width * k),
    h = Math.round(src.height * k);
  const side = turn % 2 === 1;
  const c = document.createElement('canvas');
  c.width = side ? h : w;
  c.height = side ? w : h;
  const g = c.getContext('2d');
  g.filter = 'grayscale(1) contrast(1.5)';
  g.translate(c.width / 2, c.height / 2);
  g.rotate((turn * Math.PI) / 2);
  g.drawImage(src, -w / 2, -h / 2, w, h);
  return c;
}

/** The text on the photo, read sparsely (boxes and labels scatter their text). */
export async function readLabel(file, turn = 0) {
  if (!file?.type?.startsWith('image/')) throw new Error('invalid_image');
  const [w, src] = await Promise.all([ocr(), bitmap(file)]);
  const canvas = prepare(src, turn);
  src.close?.();
  await w.setParameters({ tessedit_pageseg_mode: '11', tessedit_char_whitelist: '' });
  return (await w.recognize(canvas)).data.text || '';
}
