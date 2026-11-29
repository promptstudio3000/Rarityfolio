// Scanner flow: on-device OCR of the number strip and the name strip, exact matching in the
// catalogue, and the Ollama AI only when that is not certain. The photo stays in memory so it
// can be saved with the copy. Nothing is added without the user confirming it.
import { state, t, e, icon, api, anchor, photo, empty, href } from './ui.js';

let scanRevision = 0;
let lastPhoto = null; // { b64, url, card, printing, read, pool, likely, choices }
let aiState = null; // null = unknown, true/false after GET scan-ai
export const scanPhoto = (cardId) => (lastPhoto && (!cardId || lastPhoto.card === cardId) ? lastPhoto : null);
export function forgetScanPhoto() {
  if (lastPhoto?.url) URL.revokeObjectURL(lastPhoto.url);
  lastPhoto = null;
}

async function aiAvailable() {
  if (!state.user?.member || !navigator.onLine) return false;
  if (aiState == null) aiState = await api('scan-ai').then((r) => !!r.enabled).catch(() => false);
  return aiState;
}

const blobToB64 = (blob) =>
  new Promise((ok, no) => {
    const fr = new FileReader();
    fr.onload = () => ok(String(fr.result).split(',')[1]);
    fr.onerror = no;
    fr.readAsDataURL(blob);
  });

/** The photo scaled for reading (≤ 1600 px) and a JPEG copy for the AI and the collection (≤ 1280 px, < 1 MB). */
async function prepare(file) {
  const bitmap = await createImageBitmap(file);
  const fit = (max) => Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const draw = (scale) => {
    const c = document.createElement('canvas');
    c.width = Math.round(bitmap.width * scale);
    c.height = Math.round(bitmap.height * scale);
    c.getContext('2d').drawImage(bitmap, 0, 0, c.width, c.height);
    return c;
  };
  const work = draw(fit(1600));
  const small = draw(fit(1280));
  let quality = 0.86,
    blob = await new Promise((ok) => small.toBlob(ok, 'image/jpeg', quality));
  while (blob && blob.size > 900000 && quality > 0.5) blob = await new Promise((ok) => small.toBlob(ok, 'image/jpeg', (quality -= 0.12)));
  bitmap.close?.();
  return { work, blob };
}

/** A horizontal strip of the card, enlarged and in high contrast for OCR. */
function strip(source, from, to, scale) {
  const c = document.createElement('canvas');
  const sy = Math.round(source.height * from),
    sh = Math.round(source.height * (to - from));
  c.width = Math.round(source.width * scale);
  c.height = Math.round(sh * scale);
  const ctx = c.getContext('2d');
  ctx.filter = 'grayscale(1) contrast(1.6)';
  ctx.drawImage(source, 0, sy, source.width, sh, 0, 0, c.width, c.height);
  return c;
}

let workerPromise = null;
function ocrWorker(status, current) {
  workerPromise ||= import('/assets/ocr/tesseract.esm.min.js').then((mod) =>
    mod.default.createWorker('eng', 1, {
      workerPath: '/assets/ocr/worker.min.js',
      corePath: '/assets/ocr/tesseract-core-lstm.wasm.js',
      langPath: '/assets/ocr',
      workerBlobURL: false,
      logger: (m) => {
        if (current() && m.status === 'recognizing text') status.dataset.progress = Math.round(m.progress * 100);
      },
    }),
  );
  return workerPromise;
}
async function read(worker, canvas) {
  // Number strip: bottom 13 % of the card, both corners (older cards print the number right).
  await worker.setParameters({ tessedit_pageseg_mode: '11', tessedit_char_whitelist: '0123456789/ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz' });
  const bottom = (await worker.recognize(strip(canvas, 0.86, 1, 2.2))).data.text;
  // Name strip: top 13 % (stage label, name, HP).
  await worker.setParameters({ tessedit_pageseg_mode: '6', tessedit_char_whitelist: '' });
  const top = (await worker.recognize(strip(canvas, 0, 0.13, 1.6))).data.text;
  return { top: top.replace(/\s+/g, ' ').trim(), bottom: bottom.replace(/\s+/g, ' ').trim() };
}

function say(status, text, busy = false) {
  status.innerHTML = (busy ? '<span class="spinner"></span>' : '') + '<span>' + e(text) + '</span>';
  status.classList.toggle('is-busy', busy);
}

function go(card, printing) {
  location.hash = href('scanner', { pick: card, print: printing || undefined });
}

/** Nothing to offer: how to retake the photo, and the manual search ready to type. */
function unclear(status) {
  say(status, t('Kartu se nepodařilo určit. Vyfoťte ji zblízka a rovně, bez odlesku, nebo ji vyhledejte ručně.', 'The card could not be identified. Photograph it close up and straight, without glare, or search for it by hand.'));
  renderCandidates([], { scan: true });
  const field = document.querySelector('[data-form=scan-text] [name=text]');
  if (field) {
    field.focus();
    field.select();
  }
}

export async function runScan(file) {
  if (!file || !file.type.startsWith('image/') || file.size > 20000000) throw new Error('invalid_image');
  const status = document.querySelector('#scan-status');
  const revision = ++scanRevision;
  const current = () => status?.isConnected && revision === scanRevision;
  if (!current()) return;
  forgetScanPhoto();
  say(status, t('Připravuji fotku…', 'Preparing the photo…'), true);
  const { work, blob } = await prepare(file);
  const b64 = await blobToB64(blob);
  // pool: every candidate of this scan, shown as "Další návrhy" under the result.
  const keep = (card, printing = null, extra = {}) => {
    lastPhoto = { b64, url: URL.createObjectURL(blob), card, printing, ...extra, choices: (extra.pool || []).map((c) => c.id) };
  };
  const first = (rows, hint) => (hint ? [...rows.filter((c) => c.id === hint), ...rows.filter((c) => c.id !== hint)] : rows);
  // 1. On the device: number and name.
  say(status, t('Čtu číslo a název karty…', 'Reading the number and name…'), true);
  let text = '';
  try {
    const worker = await ocrWorker(status, current);
    const r = await read(worker, work);
    text = r.top + '\n' + r.bottom;
  } catch (err) {
    console.error('ocr', err);
  }
  if (!current()) return;
  const field = document.querySelector('[data-form=scan-text] [name=text]');
  if (field) field.value = text.replace(/\s+/g, ' ').trim().slice(0, 200);
  let local = null;
  try {
    local = await api('identify', { text: text || '?' });
  } catch (err) {
    if (!navigator.onLine) {
      say(status, t('Bez připojení: přečteno „', 'Offline: read “') + (field?.value || '') + t('“. Kartu dohledáte po připojení.', '”. Match it once online.'));
      return;
    }
    throw err;
  }
  if (!current()) return;
  if (local.certain) {
    keep(local.certain.id, local.certain.printings.length === 1 ? local.certain.printings[0].id : null, {
      via: 'device',
      pool: first([local.certain, ...local.candidates.filter((c) => c.id !== local.certain.id)]),
    });
    say(status, t('Karta nalezena podle čísla a názvu.', 'Card found by its number and name.'));
    return go(local.certain.id, lastPhoto.printing);
  }
  // 2. Not certain: ask the AI (members, online).
  let aiRead = null;
  if (await aiAvailable()) {
    say(status, t('Ověřuji kartu pomocí AI…', 'Checking the card with AI…'), true);
    try {
      const ai = await api('scan-ai', { image: b64, text });
      if (!current()) return;
      aiRead = ai.read || null;
      if (ai.status === 'certain') {
        keep(ai.card, ai.printing, { via: 'ai', read: ai.read, pool: ai.candidates || [] });
        say(status, t('Karta nalezena.', 'Card found.'));
        return go(ai.card, ai.printing);
      }
      if (ai.reason === 'card_back') return say(status, t('Na fotce je rub karty. Vyfoťte přední stranu.', 'This is the card back. Photograph the front.'));
      // Older servers only; current ones answer not_recognised with the device's candidates.
      if (ai.reason === 'not_a_card') return say(status, t('Na fotce nevidím kartu Pokémon.', 'No Pokémon card found in the photo.'));
      // A likely match opens as the result; the other candidates wait under "Další návrhy".
      const pool = first(ai.candidates || [], ai.hint);
      if (ai.hint && pool[0]?.id === ai.hint) {
        keep(ai.hint, null, { via: 'ai', read: ai.read, pool, likely: ai.hint, reason: ai.reason });
        say(status, t('Nejspíš tahle karta. Zkontrolujte ji.', 'Most likely this card. Please check it.'));
        return go(ai.hint);
      }
      if (pool.length && ai.reason !== 'not_recognised') {
        keep(null, null, { via: 'ai', read: ai.read });
        say(status, t('Vyberte správnou kartu.', 'Pick the right card.'));
        return renderCandidates(pool, { hint: ai.hint, reason: ai.reason, scan: true });
      }
      // not_recognised or no candidates: continue with what the device read.
    } catch (err) {
      console.error('scan-ai', err);
    }
  }
  const via = aiRead ? { via: 'ai', read: aiRead } : { via: 'device' };
  const likely = local.candidates[0];
  if (likely?.evidence?.number) {
    keep(likely.id, likely.printings?.length === 1 ? likely.printings[0].id : null, { ...via, pool: local.candidates, likely: likely.id });
    say(status, t('Nejspíš tahle karta. Zkontrolujte ji.', 'Most likely this card. Please check it.'));
    return go(likely.id, lastPhoto.printing);
  }
  keep(null, null, via);
  if (!local.candidates.length) return unclear(status);
  say(status, t('Vyberte správnou kartu.', 'Pick the right card.'));
  return renderCandidates(local.candidates, { scan: true });
}

function renderCandidates(rows, { hint, reason, scan = false }) {
  const target = document.querySelector('#scan-results');
  if (!target?.isConnected) return;
  const ordered = hint ? [...rows.filter((c) => c.id === hint), ...rows.filter((c) => c.id !== hint)] : rows;
  const mine = lastPhoto?.url
    ? '<figure class="scan-photo"><img src="' + lastPhoto.url + '" alt="' + e(t('Vaše fotka', 'Your photo')) + '"><figcaption>' + t('Vaše fotka', 'Your photo') + '</figcaption></figure>'
    : '';
  const note =
    reason === 'worlds_twin'
      ? '<p class="notice" style="margin:12px 0 0">' +
        icon('info', 16) +
        '<span>' +
        t(
          'Karta existuje i v balíčku World Championships. Ta verze má přes ilustraci podpis hráče a jinou rubovou stranu.',
          'This card also exists in a World Championships deck. That version has a player signature across the artwork and a different back.',
        ) +
        '</span></p>'
      : '';
  target.innerHTML = ordered.length
    ? '<div class="scan-pick">' +
      mine +
      '<div><p class="quote-print" style="margin-top:16px">' +
      t('Která karta to je?', 'Which card is it?') +
      '</p>' +
      note +
      '<div class="list">' +
      ordered
        .slice(0, 6)
        .map((c, i) => {
          if (lastPhoto) {
            lastPhoto.choices = ordered.map((x) => x.id);
            lastPhoto.pool = ordered;
          }
          return anchor(
            'scanner',
            { pick: c.id, print: c.printings?.length === 1 ? c.printings[0].id : undefined },
            '<span class="row-thumb">' +
              photo(c) +
              '</span><span class="row-main"><span class="row-title">' +
              e(c.name) +
              '</span><span class="row-sub">' +
              e(c.set_name + ' · ' + c.code + ' · ' + c.number + (c.total ? '/' + c.total : '')) +
              '</span></span>' +
              (i === 0 && (hint || c.evidence?.number) ? '<span class="chip accent">' + t('Nejspíš', 'Likely') + '</span>' : icon('right', 18)),
            'row',
            'data-scan-choice="' + e(c.id) + '"',
          );
        })
        .join('') +
      '</div><p class="fineprint" style="margin-top:8px">' +
      t('Žádná z nich? Zadejte název nebo číslo níže.', 'None of these? Type the name or number below.') +
      '</p></div></div>'
    : scan
      ? '<div class="scan-pick">' +
        mine +
        '<div>' +
        empty(
          t('Kartu se nepodařilo určit', 'Could not identify the card'),
          t('Vyfoťte ji zblízka a rovně, bez odlesku, nebo ji vyhledejte ručně níže.', 'Photograph it close up and straight, without glare, or search for it by hand below.'),
          '',
          'search',
        ) +
        '</div></div>'
      : empty(t('Žádná jasná shoda', 'No clear match'), t('Zkuste název nebo číslo karty, např. 148/193.', 'Try the card name or number, e.g. 148/193.'), '', 'search');
  // After a scan the candidates sit right under the status line: bring both into view.
  const behavior = matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
  const status = document.querySelector('#scan-status');
  if (scan && status && target.getBoundingClientRect().top > innerHeight * 0.5) status.scrollIntoView({ block: 'start', behavior });
  else target.scrollIntoView({ block: 'nearest', behavior });
}

/** Manual search by name or number. */
export async function showMatches(text, form = document.querySelector('[data-form=scan-text]')) {
  const revision = ++scanRevision;
  const r = await api('identify', {
    text,
    set: form?.elements.set?.value || '',
    series: form?.elements.series?.value || '',
  });
  if (revision !== scanRevision) return;
  if (lastPhoto && !lastPhoto.card) lastPhoto.choices = r.candidates.map((c) => c.id);
  renderCandidates(r.certain ? [r.certain, ...r.candidates.filter((c) => c.id !== r.certain.id)] : r.candidates, { hint: r.certain?.id });
}

/** Picking a candidate attaches the photo to that card. */
export function attachPhoto(cardId) {
  if (lastPhoto && (!lastPhoto.card || lastPhoto.choices?.includes(cardId))) lastPhoto.card = cardId;
}

/** For a card identified on the device: the AI suggests the printing (finish and stamps are visual). */
export async function suggestPrinting(card) {
  const p = scanPhoto(card.id);
  if (!p || p.printing || p.asked || card.printings.length < 2 || !(await aiAvailable())) return null;
  p.asked = true;
  try {
    const r = await api('scan-printing', { card: card.id, image: p.b64 });
    if (r.printing && card.printings.some((x) => x.id === r.printing)) {
      p.printing = r.printing;
      return r.printing;
    }
  } catch (err) {
    console.error('scan-printing', err);
  }
  return null;
}
