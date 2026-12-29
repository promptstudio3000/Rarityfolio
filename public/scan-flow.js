// Scanner flow: the image model on the server (CardCorpus, /api/scan-match), on-device OCR of the
// number strip and the name strip with exact matching in the catalogue, and the Ollama AI, which has
// the last word when they disagree. Nothing opens on its own when two of them name different cards. The photo stays in memory so it
// can be saved with the copy. Nothing is added without the user confirming it.
import { state, t, e, icon, api, anchor, photo, empty, href, spaceLink } from './ui.js';
import { decodeImageFile, ensureLocalDetector, detectOnDevice, portraitQuad, warpQuad } from './scan-detect.js';

let scanRevision = 0;
let scanAbort = null; // ends the requests of the scan in progress when it is superseded or cancelled
const opt = (timeout) => ({ timeout, signal: scanAbort?.signal });
let lastPhoto = null; // { b64, url, card, printing, read, pool, likely, choices }
let aiState = { at: 0, ok: false, game: '' }; // cached 30 s so going offline briefly never permanently disables AI
let matchState = { at: 0, ok: false, game: '' }; // cached 15 s after GET scan-match
// Each collection has its own reader on the server (server/scan-games.mjs): what one game's
// scanner can do is never reused in another, so the caches belong to the game they were asked in.
const scanGame = () => spaceLink.headers?.['X-Collector-Game'] || 'pokemon';
export const scanPhoto = (cardId) => (lastPhoto && (!cardId || lastPhoto.card === cardId) ? lastPhoto : null);
export function forgetScanPhoto() {
  if (lastPhoto?.url) URL.revokeObjectURL(lastPhoto.url);
  lastPhoto = null;
}

async function matchAvailable() {
  if (!navigator.onLine) return false;
  const game = scanGame();
  if (Date.now() - matchState.at > 15000 || matchState.game !== game) {
    const ok = await api('scan-match')
      .then((r) => !!r.enabled)
      .catch(() => false);
    matchState = { at: Date.now(), ok, game };
  }
  return matchState.ok;
}
const wait = (ms) => new Promise((ok) => setTimeout(() => ok(undefined), ms));
const unique = (rows) => [...new Map(rows.filter(Boolean).map((c) => [c.id, c])).values()];

async function aiAvailable() {
  if (!state.user?.member || !navigator.onLine) return false;
  const game = scanGame();
  if (Date.now() - aiState.at > 30000 || aiState.game !== game) {
    const ok = await api('scan-ai')
      .then((r) => !!r.enabled)
      .catch(() => false);
    aiState = { at: Date.now(), ok, game };
  }
  return aiState.ok;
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
  const work = await decodeImageFile(file, 1600);
  const k = Math.min(1, 1280 / Math.max(work.width, work.height));
  const small = document.createElement('canvas');
  small.width = Math.max(1, Math.round(work.width * k));
  small.height = Math.max(1, Math.round(work.height * k));
  small.getContext('2d').drawImage(work, 0, 0, small.width, small.height);
  let quality = 0.86,
    blob = await new Promise((ok) => small.toBlob(ok, 'image/jpeg', quality));
  while (blob && blob.size > 900000 && quality > 0.5) blob = await new Promise((ok) => small.toBlob(ok, 'image/jpeg', (quality -= 0.12)));
  if (!blob) throw new Error('invalid_image');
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

import { withOcr } from './ocr-worker.js';
async function read(worker, canvas, game = scanGame()) {
  // Number strip: bottom 13 % of the card, both corners (older cards print the number right). The
  // dash and dot stay in: One Piece and Yu-Gi-Oh! codes are "OP01-001", "LOB-EN001", names "Monkey.D.Luffy".
  await worker.setParameters({ tessedit_pageseg_mode: '11', tessedit_char_whitelist: '0123456789/.-ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz' });
  const bottom = (await worker.recognize(strip(canvas, 0.86, 1, 2.2))).data.text;
  // Yu-Gi-Oh! prints its code under the artwork, right ("LOB-EN001"), about 72 % down the card.
  const middle = game === 'ygo' ? (await worker.recognize(strip(canvas, 0.69, 0.79, 2.2))).data.text : '';
  // Name strip: top 13 % (stage label, name, HP); One Piece prints the card name in the lower band (74–90 %).
  await worker.setParameters({ tessedit_pageseg_mode: '6', tessedit_char_whitelist: '' });
  const top = (await worker.recognize(strip(canvas, 0, 0.13, 1.6))).data.text;
  const opName = game === 'op' ? (await worker.recognize(strip(canvas, 0.74, 0.9, 1.8))).data.text : '';
  const clean = (t) => t.replace(/\s+/g, ' ').trim();
  return { top: clean(top + ' ' + opName), bottom: clean(bottom + ' ' + middle) };
}

/**
 * The card found in the photo and straightened, so the reading strips fall on its top and bottom
 * edge and not on the table around it (an uploaded photo, a card not filling the guide). The
 * detector (scan-detect.js) misses a card that fills the whole picture, as the guide crop does, so
 * the photo gets a grey margin first. Null when no card is found: the photo is read as it is.
 */
async function straighten(work) {
  try {
    if (!(await ensureLocalDetector())) return null;
    const pad = Math.round(Math.max(work.width, work.height) * 0.35);
    const framed = document.createElement('canvas');
    framed.width = work.width + 2 * pad;
    framed.height = work.height + 2 * pad;
    const ctx = framed.getContext('2d', { willReadFrequently: true });
    ctx.fillStyle = 'rgb(114,114,114)';
    ctx.fillRect(0, 0, framed.width, framed.height);
    ctx.drawImage(work, pad, pad);
    const found = await detectOnDevice(framed, framed.width, framed.height, 0.28, 640);
    if (!found?.length) return null;
    const q = portraitQuad(found[0].corners, framed.width, framed.height);
    const side = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    const h = Math.round(Math.max(side(q[0], q[3]), side(q[1], q[2])));
    // Too small to read: a fifth of the photo or less is a part of the card (the artwork), not the card.
    if (h < 300 || h < 0.2 * Math.max(work.width, work.height)) return null;
    const ratio = scanGame() === 'ygo' ? 59 / 86 : 63 / 88;
    return warpQuad(framed, q, Math.round(h * ratio), h);
  } catch (err) {
    console.warn('scan straighten', err);
    return null;
  }
}

function say(status, text, busy = false) {
  status.innerHTML = (busy ? '<span class="spinner"></span>' : '') + '<span>' + e(text) + '</span>';
  status.classList.toggle('is-busy', busy);
  // The still photo on the camera stage shows a scanning line while the card is recognised.
  document.querySelector('#scan-stage')?.classList.toggle('is-busy', busy);
}

/** What was read from the photo, as a clean query for the manual search ("Charizard ex 199/165")
 * and a short line under it with the printing hints (holo, reverse…). Never the raw OCR text. */
function showRead(ai, ocr) {
  const field = document.querySelector('[data-form=scan-text] [name=text]');
  const line = document.querySelector('#scan-read');
  // In Magic not power/toughness ("3/3": both small, no leading zero), which looks like "117/332".
  const slash = [...ocr.matchAll(/\b([A-Z]{0,4}\d{1,3}[a-z]?)\s?\/\s?([A-Z]{0,4}\d{1,3})\b/g)].find((m) => scanGame() === 'pokemon' || !(/^[1-9]\d?$/.test(m[1]) && /^\d{1,2}$/.test(m[2]) && +m[1] <= 20 && +m[2] <= 20));
  const num = ai?.collector_number ? ai.collector_number + (ai.printed_total ? '/' + ai.printed_total : '') : (slash || []).slice(1, 3).join('/');
  const name = ai?.name && Number(ai.confidence?.name ?? 1) >= 0.5 ? String(ai.name) : '';
  const query = [name, num].filter(Boolean).join(' ').trim();
  if (field && query) field.value = query;
  if (!line) return;
  const finish = { holo: 'Holo', reverse_holo: 'Reverse holo', full_art: 'Full art', textured: t('Texturovaná', 'Textured'), non_holo: t('Bez fólie', 'Non-holo') }[ai?.finish];
  const bits = [name, num, ai?.set_code, finish, ai?.edition_mark === '1st_edition' ? '1st Edition' : ''].filter(Boolean);
  line.hidden = !bits.length;
  line.textContent = bits.length ? t('Přečteno: ', 'Read: ') + bits.join(' · ') : '';
}

function go(card, printing) {
  location.hash = href('scanner', { pick: card, print: printing || undefined });
}

/** Nothing to offer: how to retake the photo, and the manual search ready to type. */
function unclear(status) {
  say(status, t('Kartu se nepodařilo určit. Vyfoť ji zblízka a rovně, bez odlesku, nebo ji vyhledej ručně.', 'The card could not be identified. Photograph it close up and straight, without glare, or search for it by hand.'));
  renderCandidates([], { scan: true });
  const field = document.querySelector('[data-form=scan-text] [name=text]');
  if (field) {
    field.focus();
    field.select();
  }
}

/** Drops the scan in progress ("Skenovat znovu" while a card is being recognised, leaving the
 * screen): its requests end and it neither opens a result nor shows candidates any more. */
export function cancelScan() {
  scanRevision++;
  scanAbort?.abort();
  scanAbort = null;
  const status = document.querySelector('#scan-status');
  if (status) (status.innerHTML = ''), status.classList.remove('is-busy');
  document.querySelector('#scan-stage')?.classList.remove('is-busy');
}

export async function runScan(file) {
  if (!file || !file.type.startsWith('image/') || file.size > 20000000) throw new Error('invalid_image');
  scanAbort?.abort();
  scanAbort = new AbortController();
  const mine = scanRevision + 1;
  try {
    return await scanSteps(file);
  } catch (err) {
    // A newer scan or a cancel took over: say nothing. Otherwise the screen must not stay on
    // "Čtu číslo…" with a spinner: say what happened and leave the manual search ready.
    if (mine !== scanRevision) return;
    console.error('scan', err);
    const status = document.querySelector('#scan-status');
    if (status?.isConnected)
      say(
        status,
        err?.message === 'try_later'
          ? t('Příliš mnoho skenů za sebou. Chvíli počkej, nebo hledej ručně.', 'Too many scans in a row. Wait a moment or search by hand.')
          : t('Rozpoznání se nepovedlo. Zkus to znovu, nebo hledej ručně.', 'Recognition failed. Try again or search by hand.'),
      );
  }
}

async function scanSteps(file) {
  const status = document.querySelector('#scan-status');
  const revision = ++scanRevision;
  const current = () => status?.isConnected && revision === scanRevision;
  if (!current()) return;
  forgetScanPhoto();
  say(status, t('Připravuji fotku…', 'Preparing the photo…'), true);
  let work, blob, b64;
  try {
    ({ work, blob } = await prepare(file));
    b64 = await blobToB64(blob);
  } catch (err) {
    console.error('scan prepare', err);
    if (current()) say(status, t('Fotku se nepodařilo načíst. Zkus ji vyfotit znovu nebo hledej ručně.', 'Could not read the photo. Try shooting again or search by hand.'));
    return;
  }
  // pool: every candidate of this scan, shown as "Další návrhy" under the result.
  const keep = (card, printing = null, extra = {}) => {
    lastPhoto = { b64, url: URL.createObjectURL(blob), card, printing, ...extra, choices: (extra.pool || []).map((c) => c.id) };
  };
  const first = (rows, hint) => (hint ? [...rows.filter((c) => c.id === hint), ...rows.filter((c) => c.id !== hint)] : rows);
  const [hasMatch, hasAi] = await Promise.all([matchAvailable(), aiAvailable()]);
  if (!current()) return;

  // Model-first fast path: CardCorpus ONNX identifies the card in ~0.5–1 s with 0 false positives.
  // Do NOT block on 5.8 MB Tesseract WASM or artificially wait 2.5 s for Ollama Cloud when certain.
  // Magic: the picture names the card and its prints (m.pool); the number read below picks the print.
  let picture = null;
  if (hasMatch) {
    say(status, t('Porovnávám kartu s katalogem…', 'Matching the card with the catalogue…'), true);
    const m = await api('scan-match', { image: b64 }, opt(35000)).catch((err) => (console.error('scan-match', err), null));
    if (!current()) return;
    if (m?.status === 'certain' && m.card) {
      const card = m.candidates.find((c) => c.id === m.card);
      const printing = card?.printings?.length === 1 ? card.printings[0].id : null;
      showRead(null, [card?.name, m.read].filter(Boolean).join(' '));
      // Printing (holo/reverse/stamp) is checked asynchronously by suggestPrinting() AFTER opening result.
      keep(m.card, printing, { via: 'model', read: null, pool: first(m.candidates, m.card) });
      say(status, t('Karta nalezena.', 'Card found.'));
      return go(m.card, printing);
    }
    if (m?.status === 'choose' && m.pool && m.candidates?.length && !hasAi) picture = m.candidates;
    else if (m?.status === 'choose' && m.candidates?.length) {
      if (hasAi) {
        say(status, t('Upřesňuji variantu pomocí AI…', 'Settling reprint with AI…'), true);
        const ai = await api('scan-ai', { image: b64, text: '' }, opt(32000)).catch((err) => (console.error('scan-ai', err), null));
        if (!current()) return;
        if (ai?.read) showRead(ai.read, '');
        const aiCard = ai?.status === 'certain' ? ai.card : null;
        if (aiCard && m.candidates.some((c) => c.id === aiCard)) {
          keep(aiCard, ai.printing, { via: 'ai', read: ai.read, pool: first(m.candidates, aiCard) });
          say(status, t('Karta nalezena.', 'Card found.'));
          return go(aiCard, ai.printing);
        }
        const hint = aiCard || ai?.hint || null;
        const pool = unique([...(ai?.candidates || []).filter((c) => c.id === aiCard), ...m.candidates]);
        keep(null, null, { via: 'model', read: ai?.read || null });
        say(status, t('Vyber správnou kartu.', 'Pick the right card.'));
        return renderCandidates(first(pool, hint), { hint, scan: true });
      }
      keep(null, null, { via: 'model', read: null });
      say(status, t('Vyber správnou kartu.', 'Pick the right card.'));
      return renderCandidates(m.candidates, { scan: true });
    }
  }

  // Fallback path (offline, scan-service unavailable, or visual model returned 'none'):
  // Run AI in parallel with on-device Tesseract OCR.
  const aiCall = hasAi ? api('scan-ai', { image: b64, text: '' }, opt(32000)).catch((err) => (console.error('scan-ai', err), null)) : null;
  say(status, t('Čtu číslo a název karty…', 'Reading the number and name…'), true);
  let text = '';
  try {
    const card = await straighten(work);
    const game = scanGame();
    const r = await withOcr(worker => read(worker, card || work, game), event => {
      if (current() && event.status === 'recognizing text') status.dataset.progress = Math.round(event.progress * 100);
    });
    text = r.top + '\n' + r.bottom;
  } catch (err) {
    console.error('ocr', err);
  }
  if (!current()) return;
  showRead(null, text);
  let local = null;
  try {
    local = await api('identify', { text: text || '?', ...(picture ? { pool: picture.map((c) => c.id) } : {}) }, opt(15000));
  } catch (err) {
    if (!navigator.onLine) {
      say(status, t('Bez připojení. Kartu dohledáš po připojení.', 'Offline. Match the card once you are online.'));
      return;
    }
    throw err;
  }
  if (!current()) return;
  // A card the number found outside the prints the picture named is a disagreement: nothing opens.
  if (picture && local.certain && !picture.some((c) => c.id === local.certain.id)) local.certain = null;
  if (local.certain) {
    // The AI sees the whole card and has the last word: wait for it a little longer (at most
    // 2.5 s). When it is sure of another card, its card wins; when it is late, the result opens
    // with the device's card and the result screen offers the switch once the AI answers.
    if (aiCall) {
      say(status, t('Ověřuji kartu…', 'Checking the card…'), true);
      const ai = await Promise.race([aiCall, new Promise((ok) => setTimeout(() => ok(undefined), 2500))]);
      if (!current()) return;
      if (ai?.status === 'certain' && ai.card !== local.certain.id) {
        showRead(ai.read, text);
        keep(ai.card, ai.printing, { via: 'ai', read: ai.read, pool: first([...(ai.candidates || []), local.certain], ai.card) });
        say(status, t('Karta nalezena.', 'Card found.'));
        return go(ai.card, ai.printing);
      }
    }
    keep(local.certain.id, local.certain.printings.length === 1 ? local.certain.printings[0].id : null, {
      via: 'device',
      pool: first([local.certain, ...local.candidates.filter((c) => c.id !== local.certain.id)]),
      ai: aiCall,
    });
    say(status, t('Karta nalezena podle čísla a názvu.', 'Card found by its number and name.'));
    return go(local.certain.id, lastPhoto.printing);
  }
  // 2. Not certain: ask the AI (members, online).
  let aiRead = null;
  if (aiCall) {
    say(status, t('Ověřuji kartu pomocí AI…', 'Checking the card with AI…'), true);
    const ai = await aiCall;
    if (!current()) return;
    if (ai) {
      aiRead = ai.read || null;
      showRead(aiRead, text);
      if (ai.status === 'certain') {
        keep(ai.card, ai.printing, { via: 'ai', read: ai.read, pool: ai.candidates || [] });
        say(status, t('Karta nalezena.', 'Card found.'));
        return go(ai.card, ai.printing);
      }
      if (ai.reason === 'card_back') return say(status, t('Na fotce je zadní strana karty. Vyfoť přední stranu.', 'This is the card back. Photograph the front.'));
      // Older servers only; current ones answer not_recognised with the device's candidates.
      if (ai.reason === 'not_a_card') return say(status, t('Na fotce nevidím kartu.', 'No card found in the photo.'));
      // A likely match opens as the result; the other candidates wait under "Další návrhy".
      const pool = first(ai.candidates || [], ai.hint);
      if (ai.hint && pool[0]?.id === ai.hint) {
        keep(ai.hint, null, { via: 'ai', read: ai.read, pool, likely: ai.hint, reason: ai.reason });
        say(status, t('Nejspíš tahle karta. Zkontroluj ji.', 'Most likely this card. Please check it.'));
        return go(ai.hint);
      }
      if (pool.length && ai.reason !== 'not_recognised') {
        keep(null, null, { via: 'ai', read: ai.read });
        say(status, t('Vyber správnou kartu.', 'Pick the right card.'));
        return renderCandidates(pool, { hint: ai.hint, reason: ai.reason, scan: true });
      }
      // not_recognised or no candidates: continue with what the device read.
    }
  }
  const via = aiRead ? { via: 'ai', read: aiRead } : { via: 'device' };
  // The picture was sure of the card's name, the number did not settle the print: its prints, to pick.
  if (picture) {
    keep(null, null, { via: 'model', read: null });
    say(status, t('Vyber správné vydání karty.', 'Pick the right print of the card.'));
    return renderCandidates(unique([...picture, ...local.candidates.filter((c) => picture.some((p) => p.name === c.name))]), { scan: true });
  }
  const likely = local.candidates[0];
  if (likely?.evidence?.number) {
    keep(likely.id, likely.printings?.length === 1 ? likely.printings[0].id : null, { ...via, pool: local.candidates, likely: likely.id });
    say(status, t('Nejspíš tahle karta. Zkontroluj ji.', 'Most likely this card. Please check it.'));
    return go(likely.id, lastPhoto.printing);
  }
  keep(null, null, via);
  if (!local.candidates.length) return unclear(status);
  say(status, t('Vyber správnou kartu.', 'Pick the right card.'));
  return renderCandidates(local.candidates, { scan: true });
}

function renderCandidates(rows, { hint, reason, scan = false }) {
  const target = document.querySelector('#scan-results');
  if (!target?.isConnected) return;
  const ordered = hint ? [...rows.filter((c) => c.id === hint), ...rows.filter((c) => c.id !== hint)] : rows;
  const mine = lastPhoto?.url
    ? '<figure class="scan-photo"><img src="' + lastPhoto.url + '" alt="' + e(t('Tvoje fotka', 'Your photo')) + '"><figcaption>' + t('Tvoje fotka', 'Your photo') + '</figcaption></figure>'
    : '';
  const note =
    reason === 'worlds_twin'
      ? '<p class="notice" style="margin:12px 0 0">' +
        icon('info', 16) +
        '<span>' +
        t(
          'Karta existuje i v balíčku World Championships. Ta verze má přes ilustraci podpis hráče a jinou zadní stranu.',
          'This card also exists in a World Championships deck. That version has a player signature across the artwork and a different back.',
        ) +
        '</span></p>'
      : '';
  const cross =
    '<button type="button" class="icon-btn scan-sheet-close" data-scan-sheet-close aria-label="' + e(t('Zavřít a zpět na sken', 'Close and back to scanning')) + '">' + icon('x', 20) + '</button>';
  target.innerHTML = cross + (ordered.length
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
      t('Žádná z nich? Zadej název nebo číslo níže.', 'None of these? Type the name or number below.') +
      '</p></div></div>'
    : scan
      ? '<div class="scan-pick">' +
        mine +
        '<div>' +
        empty(
          t('Kartu se nepodařilo určit', 'Could not identify the card'),
          t('Vyfoť ji zblízka a rovně, bez odlesku, nebo ji vyhledej ručně níže.', 'Photograph it close up and straight, without glare, or search for it by hand below.'),
          '',
          'search',
        ) +
        '</div></div>'
      : empty(
          t('Žádná jasná shoda', 'No clear match'),
          scanGame() === 'op'
            ? t('Zkus název nebo kód karty, např. OP01-001.', 'Try the card name or code, e.g. OP01-001.')
            : scanGame() === 'ygo'
              ? t('Zkus název nebo kód karty, např. LOB-EN001.', 'Try the card name or code, e.g. LOB-EN001.')
              : scanGame() === 'mtg'
                ? t('Zkus název nebo číslo karty, např. BLB 280.', 'Try the card name or number, e.g. BLB 280.')
                : t('Zkus název nebo číslo karty, např. 148/193.', 'Try the card name or number, e.g. 148/193.'),
          '',
          'search',
        ));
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
  if (!lastPhoto) return;
  // Switching to the card the AI saw (device and AI disagreed): the photo and the AI's printing go with it.
  if (cardId && cardId === lastPhoto.conflict)
    return Object.assign(lastPhoto, { card: cardId, printing: lastPhoto.conflictPrinting || null, via: 'ai', conflict: null });
  if (!lastPhoto.card || lastPhoto.choices?.includes(cardId)) lastPhoto.card = cardId;
}

/** The card the AI saw when it disagrees with the device's certain match (null otherwise). */
export const scanConflict = (cardId) => scanPhoto(cardId)?.conflict || null;

/** For a card identified on the device: the AI suggests the printing (finish and stamps are visual). */
export async function suggestPrinting(card) {
  const p = scanPhoto(card.id);
  // Only for cards found on the device or by the image model: an AI-identified card already had its finish read.
  if (!p || !['device', 'model'].includes(p.via) || p.printing || p.asked) return null;
  p.asked = true;
  // The AI reading started with the scan: reuse it instead of a second call.
  if (p.ai) {
    const r = await p.ai;
    if (r?.status === 'certain' && r.card !== card.id) p.conflict = r.card;
    if (card.printings.length > 1 && r?.card === card.id && r.printing && card.printings.some((x) => x.id === r.printing)) return (p.printing = r.printing);
    return null;
  }
  if (card.printings.length < 2 || !(await aiAvailable())) return null;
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

/**
 * Identifies the card on a photo without the scanner screen (the grading wizard, which passes its
 * straightened front). The same sources as runScan: the image model, the on-device reading of
 * the number and name strips with the catalogue, and the AI, which has the last word. Returns
 * { card, printing, via, hint, candidates, back }: card is null when no source is sure, and the
 * candidates (likely one first) are then for the user to pick from. onStatus(text) reports progress.
 */
export async function identifyPhoto(file, onStatus = () => {}) {
  const { work, blob } = await prepare(file);
  const b64 = await blobToB64(blob);
  const [hasMatch, hasAi] = await Promise.all([matchAvailable(), aiAvailable()]);
  let m = null;
  if (hasMatch) {
    onStatus(t('Porovnávám kartu s katalogem…', 'Matching the card with the catalogue…'));
    m = await api('scan-match', { image: b64, crop: true }, { timeout: 35000 }).catch(() => null);
    if (m?.status === 'certain' && m.card) {
      const one = m.candidates.find((c) => c.id === m.card)?.printings;
      return {
        card: m.card,
        printing: one?.length === 1 ? one[0].id : null,
        via: 'model',
        hint: m.card,
        candidates: m.candidates.slice(0, 8),
        back: false,
      };
    }
  }
  const aiCall = hasAi ? api('scan-ai', { image: b64, text: '' }, { timeout: 32000 }).catch(() => null) : null;
  const picturePool = m?.status === 'choose' && m.pool && m.candidates?.length ? m.candidates : null;
  let local = null;
  if (!m?.candidates?.length || picturePool) {
    onStatus(t('Čtu číslo a název karty…', 'Reading the number and name…'));
    let text = '';
    try {
      const game = scanGame();
      const r = await withOcr(worker => read(worker,work,game));
      text = r.top + '\n' + r.bottom;
    } catch (err) {
      console.error('ocr', err);
    }
    local = await api('identify', { text: text || '?', ...(picturePool ? { pool: picturePool.map((c) => c.id) } : {}) }, { timeout: 15000 }).catch(() => null);
    if (picturePool && local?.certain && !picturePool.some((c) => c.id === local.certain.id)) local.certain = null;
  }
  if (aiCall) onStatus(t('Ověřuji kartu pomocí AI…', 'Checking the card with AI…'));
  const ai = aiCall ? await Promise.race([aiCall, wait(20000)]) : null;
  const aiCard = ai?.status === 'certain' ? ai.card : null;
  const modelCard = m?.status === 'certain' ? m.card : null;
  const deviceCard = local?.certain?.id || null;
  const card = aiCard || (modelCard && (!deviceCard || deviceCard === modelCard) ? modelCard : null) || (deviceCard && !modelCard ? deviceCard : null);
  const pool = unique([...(ai?.candidates || []), ...(m?.candidates || []), local?.certain, ...(local?.candidates || [])]);
  const hint = card || ai?.hint || modelCard || deviceCard || (local?.candidates?.[0]?.evidence?.number ? local.candidates[0].id : null);
  const ordered = hint ? [...pool.filter((c) => c.id === hint), ...pool.filter((c) => c.id !== hint)] : pool;
  const one = ordered.find((c) => c.id === card)?.printings;
  const printing = card ? (aiCard === card && ai.printing) || (one?.length === 1 ? one[0].id : null) : null;
  return { card, printing, via: card ? (card === aiCard ? 'ai' : card === modelCard ? 'model' : 'device') : null, hint, candidates: ordered.slice(0, 8), back: ai?.reason === 'card_back' };
}
