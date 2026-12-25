// "Víc kusů" in the capture screen: one photo of a shelf, a table or a wall, and a frame around
// every item in it. The frames are found in the device where the items lie apart
// (photo-cutout.js findPieces); the collector adds one by dragging and removes one by a tap.
// Each frame becomes the photo of one new item.
import { e, t, icon } from './ui.js';

const MOST = 24;
const MAX_SIDE = 1600;
// A frame drawn by hand has to be at least this part of the picture on both sides.
const LEAST = 0.05;

const clamp = (v) => Math.max(0, Math.min(1, v));

/** The part of the photo inside a frame, as a JPEG file. */
async function crop(bitmap, box, name) {
  const sx = Math.round(box.x * bitmap.width);
  const sy = Math.round(box.y * bitmap.height);
  const sw = Math.max(1, Math.round(box.w * bitmap.width));
  const sh = Math.max(1, Math.round(box.h * bitmap.height));
  const k = Math.min(1, MAX_SIDE / Math.max(sw, sh));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(sw * k));
  canvas.height = Math.max(1, Math.round(sh * k));
  canvas.getContext('2d').drawImage(bitmap, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((done) => canvas.toBlob(done, 'image/jpeg', 0.9));
  return blob ? new File([blob], name, { type: 'image/jpeg' }) : null;
}

/**
 * Shows the photo with its frames over `host` and waits for the collector.
 * `onDone(files)`: one photo per frame, in the order of their numbers. `onCancel()`: take it again.
 * Returns `{ close }`.
 */
export function reviewPieces(host, file, { onDone, onCancel }) {
  const url = URL.createObjectURL(file);
  const layer = document.createElement('div');
  layer.className = 'cw-pieces';
  layer.innerHTML =
    '<div class="cw-pieces-stage"><div class="cw-pieces-pic"><img src="' + url + '" alt=""><div class="cw-pieces-boxes"></div></div></div>' +
    '<p class="cw-live-tip" data-pieces-tip>' + e(t('Hledám kusy…', 'Looking for the items…')) + '</p>' +
    '<div class="cw-controls">' +
    '<button type="button" class="cw-sec-btn" data-pieces-again>' + icon('camera', 20) + '<span>' + e(t('Znovu', 'Again')) + '</span></button>' +
    '<button type="button" class="cw-done-btn" data-pieces-add disabled>' + icon('check', 18) + '<span></span></button>' +
    '</div>';
  host.append(layer);
  const pic = layer.querySelector('.cw-pieces-pic');
  const img = pic.querySelector('img');
  const boxesEl = layer.querySelector('.cw-pieces-boxes');
  const tip = layer.querySelector('[data-pieces-tip]');
  const add = layer.querySelector('[data-pieces-add]');
  let boxes = [];
  // Reading order comes with the module that finds the pieces; until it is here, as drawn.
  let order = (list) => list;
  let found = 0;
  let busy = false;
  let closed = false;

  // The frames are parts of the picture, so their layer is exactly as large as the picture shown.
  const stage = layer.querySelector('.cw-pieces-stage');
  const fit = () => {
    if (closed || !img.naturalWidth) return;
    const ratio = img.naturalWidth / img.naturalHeight;
    const w = Math.min(stage.clientWidth, stage.clientHeight * ratio);
    pic.style.width = Math.round(w) + 'px';
    pic.style.height = Math.round(w / ratio) + 'px';
  };
  img.addEventListener('load', fit, { once: true });
  window.addEventListener('resize', fit);

  function draw() {
    boxesEl.innerHTML = boxes
      .map((b, i) => '<button type="button" class="cw-piece" data-piece="' + i + '" style="left:' + b.x * 100 + '%;top:' + b.y * 100 + '%;width:' + b.w * 100 + '%;height:' + b.h * 100 + '%" aria-label="' + e(t('Zrušit rámeček {0}', 'Remove frame {0}', [i + 1])) + '"><i>' + (i + 1) + '</i></button>')
      .join('');
    add.disabled = !boxes.length || busy;
    add.querySelector('span').textContent = boxes.length ? t('Přidat {0}', 'Add {0}', [boxes.length]) : t('Přidat', 'Add');
    tip.textContent = boxes.length >= MOST
      ? t('Nejvýš {0} kusů na jednu fotku', 'At most {0} items in one photo', [MOST])
      : boxes.length || found
        ? t('Tažením přidáš rámeček, klepnutím ho zrušíš', 'Drag to add a frame, tap one to remove it')
        : t('Kusy jsem nerozeznal. Označ je tažením.', 'No items told apart. Mark them by dragging.');
  }

  import('./photo-cutout.js')
    .then((m) => {
      order = m.inReadingOrder;
      return m.findPieces(file);
    })
    .catch(() => [])
    .then((list) => {
      if (closed) return;
      // One frame over nearly everything means the items were not told apart.
      const whole = list.length === 1 && list[0].w * list[0].h > 0.7;
      // What the collector has drawn meanwhile stays.
      boxes = order([...boxes, ...(whole ? [] : list)].slice(0, MOST));
      found = whole ? 0 : list.length;
      draw();
    });

  // Dragging over the picture draws a frame; a tap on a frame removes it.
  let drawing = null;
  const at = (ev) => {
    const r = pic.getBoundingClientRect();
    return { x: clamp((ev.clientX - r.left) / r.width), y: clamp((ev.clientY - r.top) / r.height) };
  };
  pic.addEventListener('pointerdown', (ev) => {
    if (busy || ev.button > 0) return;
    const hit = ev.target.closest?.('[data-piece]');
    drawing = { from: at(ev), hit: hit ? Number(hit.dataset.piece) : -1, el: null };
    pic.setPointerCapture?.(ev.pointerId);
  });
  pic.addEventListener('pointermove', (ev) => {
    if (!drawing) return;
    const p = at(ev);
    const box = { x: Math.min(p.x, drawing.from.x), y: Math.min(p.y, drawing.from.y), w: Math.abs(p.x - drawing.from.x), h: Math.abs(p.y - drawing.from.y) };
    if (!drawing.el && (box.w < 0.02 && box.h < 0.02 || boxes.length >= MOST)) return;
    if (!drawing.el) {
      drawing.el = document.createElement('span');
      drawing.el.className = 'cw-piece is-new';
      boxesEl.append(drawing.el);
    }
    drawing.box = box;
    Object.assign(drawing.el.style, { left: box.x * 100 + '%', top: box.y * 100 + '%', width: box.w * 100 + '%', height: box.h * 100 + '%' });
  });
  const end = (ev) => {
    if (!drawing) return;
    const d = drawing;
    drawing = null;
    pic.releasePointerCapture?.(ev.pointerId);
    if (d.el) {
      // The numbers stay in reading order, wherever the new frame was drawn.
      if (d.box.w >= LEAST && d.box.h >= LEAST && ev.type === 'pointerup') boxes = order([...boxes, d.box]);
    } else if (d.hit >= 0 && ev.type === 'pointerup') boxes.splice(d.hit, 1);
    draw();
  };
  pic.addEventListener('pointerup', end);
  pic.addEventListener('pointercancel', end);

  function close() {
    if (closed) return;
    closed = true;
    window.removeEventListener('resize', fit);
    URL.revokeObjectURL(url);
    layer.remove();
  }

  layer.querySelector('[data-pieces-again]').addEventListener('click', () => {
    if (busy) return;
    close();
    onCancel?.();
  });
  add.addEventListener('click', async () => {
    if (busy || !boxes.length) return;
    busy = true;
    add.disabled = true;
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      const files = [];
      const stamp = Date.now();
      for (let i = 0; i < boxes.length; i++) {
        const piece = await crop(bitmap, boxes[i], 'piece-' + (i + 1) + '-' + stamp + '.jpg');
        if (piece) files.push(piece);
      }
      bitmap.close?.();
      await onDone?.(files, (text) => (tip.textContent = text));
    } finally {
      busy = false;
      if (!closed) draw();
    }
  });

  draw();
  tip.textContent = t('Hledám kusy…', 'Looking for the items…');
  return { close };
}
