// Binder scanner (#scanner?mode=binder): photograph the pages of a binder one after another (the
// camera takes each page by itself once it is still), or bring photos, screenshots or a recording
// of a scrolled web page. Pages are read in the background, and the result is corrected page by
// page: tap a pocket to pick another print, another card or an empty pocket. Nothing is added to
// the collection before the collector says so. The work in progress is kept on this device
// (IndexedDB), so it can be finished later. Reading: binder-read.js, geometry: card-pages.js.
import { state, t, e, f, icon, api, href, toast, modal, close, art, plural, cardsWord, message, spaceLink } from './ui.js';
import { openCamera, closeCamera } from './camera.js';
import { ensureLocalDetector, decodeImageFile, detWorker } from './scan-detect.js';
import { readPhoto, readRecording, autoShutter } from './binder-read.js';

const PHOTO_MAX_SIDE = 3200;
let B = null;

/* ---------- Work in progress on this device ---------- */

const draftKey = () => (state.user?.id ?? 'x') + ':' + (spaceLink.sp || 'pokemon');
function store(mode, run) {
  return new Promise((ok, no) => {
    const open = indexedDB.open('rarityfolio-binder', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('drafts');
    open.onerror = () => no(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('drafts', mode);
      const r = run(tx.objectStore('drafts'));
      tx.oncomplete = () => (db.close(), ok(r.result));
      tx.onerror = tx.onabort = () => (db.close(), no(tx.error));
    };
  });
}
const loadDraft = (key) => store('readonly', (s) => s.get(key)).catch(() => null);
const keepDraft = (b, now = false) => {
  clearTimeout(b.saveTimer);
  const save = () =>
    (b.pages.length
      ? store('readwrite', (s) => s.put({ v: 1, at: Date.now(), albumId: b.albumId, pages: b.pages.map(({ file, ...p }) => p) }, b.key))
      : store('readwrite', (s) => s.delete(b.key))
    ).catch((err) => console.warn('binder draft', err?.message || err));
  if (now) return save();
  b.saveTimer = setTimeout(save, 600);
};

/* ---------- Pockets ---------- */

const PLAIN = /^(normal|unlimited|regular|nonfoil)$/i;
/** The ordinary printing of a card; the picture cannot tell a reverse holo or a first edition. */
const plainPrint = (card) => (card?.printings?.length ? (card.printings.find((p) => PLAIN.test(p.variant || '')) || card.printings[0]).id : null);
const printOf = (p) => p.printing || plainPrint(p.card);
/** Ready to be added: surely recognised, or confirmed by the collector. */
const ready = (p) => !!p.card && (p.ok || p.status === 'certain') && !!printOf(p);
const toCheck = (p) => !p.ok && (p.status === 'check' || p.status === 'unknown');
const wanted = (p) => (ready(p) ? { printing: printOf(p), qty: p.qty || 1 } : null);
/** What still differs between the pocket and what was added to the collection from it. */
function pending(p) {
  const want = wanted(p),
    have = p.saved || null;
  if (!want && !have) return false;
  return !want || !have || want.printing !== have.printing || want.qty !== have.qty;
}
const pocketsOf = (b) => b.pages.flatMap((p) => p.pockets || []);

/* ---------- Reading pages one after another ---------- */

function pump(b) {
  if (b.running) return;
  const page = b.pages.find((p) => p.state === 'queued');
  if (!page) return;
  b.running = true;
  read(b, page)
    .catch((err) => {
      console.error('binder page', err);
      page.state = 'failed';
      page.note = ['scan_model_unavailable', 'scan_busy', 'try_later'].includes(err?.message)
        ? t('Rozpoznávání je teď nedostupné. Stránka počká, zkus to za chvíli.', 'Recognition is unavailable right now. The page will wait, try again in a while.')
        : t('Stránku se nepodařilo přečíst.', 'This page could not be read.');
    })
    .finally(() => {
      b.running = false;
      keepDraft(b);
      if (B !== b) return;
      draw(b);
      pump(b);
    });
}

async function read(b, page) {
  page.state = 'busy';
  page.note = '';
  draw(b);
  const alive = () => B === b && b.pages.includes(page);
  const progress = (text) => {
    page.note = text;
    b.root.querySelectorAll('[data-bp-note="' + page.id + '"]').forEach((el) => (el.textContent = text));
  };
  const opts = { alive, progress };
  let found, jumps = 0;
  if (page.kind === 'video') {
    const r = await readRecording(page.source, opts);
    found = r.pages;
    jumps = r.jumps;
  } else {
    const canvas = await decodeImageFile(page.source, PHOTO_MAX_SIDE);
    found = await readPhoto(canvas, opts);
    canvas.width = canvas.height = 0;
  }
  if (!alive()) {
    // The scanner was left in the middle: the page starts again when the collector comes back.
    page.state = 'queued';
    return;
  }
  if (!found.length) {
    page.state = 'failed';
    page.note = page.kind === 'video'
      ? t('V záznamu jsem nenašel žádné karty.', 'No cards found in the recording.')
      : t('Na fotce jsem nenašel žádné karty. Zkus ji vyfotit znovu bez odlesků.', 'No cards found in the photo. Try again without reflections.');
    return;
  }
  const at = b.pages.indexOf(page);
  const pages = found.map((p) => ({ id: crypto.randomUUID(), kind: page.kind, state: 'done', thumb: page.thumb, note: '', source: null, ...p }));
  if (jumps > 0) pages[0].note = t('Rolování bylo místy moc rychlé ({0}×). Zkontroluj, jestli nějaké karty nechybí.', 'The scrolling was too fast in places ({0}×). Check that no cards are missing.', [jumps]);
  const before = b.pages.slice(0, at).filter((p) => p.state === 'done').pop();
  if (before && samePage(before, pages[0])) pages[0].note = t('Vypadá stejně jako předchozí stránka. Pokud je navíc, smaž ji.', 'Looks the same as the previous page. If it is a duplicate, delete it.');
  b.pages.splice(at, 1, ...pages);
  if (b.current === page.id) b.current = pages[0].id;
}

function samePage(a, b) {
  const ids = (p) => p.pockets.map((x) => x.card?.id || '');
  const x = ids(a),
    y = ids(b);
  if (x.length !== y.length || x.length < 4) return false;
  const known = x.filter(Boolean);
  // A page of nine equal energy cards is ordinary; a page of different cards twice is not.
  return new Set(known).size > 2 && x.filter((id, i) => id && id === y[i]).length >= 0.7 * x.length;
}

const thumbOf = (source, w, h) => {
  const c = document.createElement('canvas');
  const k = Math.min(1, 160 / Math.max(w, h));
  c.width = Math.max(1, Math.round(w * k));
  c.height = Math.max(1, Math.round(h * k));
  c.getContext('2d').drawImage(source, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.7);
};

function addPage(b, kind, source, thumb) {
  const page = { id: crypto.randomUUID(), kind, state: 'queued', source, thumb, note: '', pockets: [] };
  b.pages.push(page);
  b.current ||= page.id;
  keepDraft(b);
  draw(b);
  pump(b);
}

async function addFiles(b, files) {
  let bad = 0;
  for (const file of files) {
    if (file.type.startsWith('video/')) addPage(b, 'video', file, '');
    else
      try {
        const small = await decodeImageFile(file, 320);
        addPage(b, 'photo', file, thumbOf(small, small.width, small.height));
      } catch {
        bad++;
      }
  }
  if (bad) toast(t('Fotku se nepodařilo načíst. Použij JPG, PNG nebo WebP.', 'Could not read image. Use JPG, PNG or WebP.'), { tone: 'error' });
}

function snap(b) {
  const video = b.stage.querySelector('video');
  if (!video?.videoWidth) return;
  const c = document.createElement('canvas');
  const k = Math.min(1, PHOTO_MAX_SIDE / Math.max(video.videoWidth, video.videoHeight));
  c.width = Math.round(video.videoWidth * k);
  c.height = Math.round(video.videoHeight * k);
  c.getContext('2d').drawImage(video, 0, 0, c.width, c.height);
  const thumb = thumbOf(c, c.width, c.height);
  b.shutter?.mark();
  b.camWrap.classList.remove('is-flash');
  void b.camWrap.offsetWidth;
  b.camWrap.classList.add('is-flash');
  navigator.vibrate?.(30);
  c.toBlob((blob) => blob && B === b && addPage(b, 'photo', blob, thumb), 'image/jpeg', 0.92);
}

/* ---------- Recording another window (computers only) ---------- */

const canRecord = () => !!navigator.mediaDevices?.getDisplayMedia && typeof MediaRecorder === 'function' && !matchMedia('(pointer:coarse)').matches;

async function record(b) {
  let stream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 15 }, audio: false });
  } catch {
    return; // the collector closed the browser's window picker
  }
  const type = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'].find((x) => MediaRecorder.isTypeSupported(x));
  const parts = [];
  const rec = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), videoBitsPerSecond: 12e6 });
  rec.ondataavailable = (ev) => ev.data.size && parts.push(ev.data);
  rec.onstop = () => {
    stream.getTracks().forEach((track) => track.stop());
    b.recorder = null;
    if (B !== b) return;
    close();
    if (parts.length) addPage(b, 'video', new Blob(parts, { type: (type || 'video/webm').split(';')[0] }), '');
    show(b, 'review');
  };
  stream.getVideoTracks()[0].addEventListener('ended', () => rec.state !== 'inactive' && rec.stop());
  b.recorder = rec;
  rec.start(1000);
  modal(
    '<div class="bp-rec"><span class="bp-rec-dot"></span><b>' +
      e(t('Nahrávám. Teď svou sbírku pomalu projeď odshora dolů.', 'Recording. Now slowly scroll through your collection from top to bottom.')) +
      '</b><p class="muted">' +
      e(t('Až budeš dole, vrať se sem a zmáčkni Hotovo. Záznam zůstane v tomto zařízení, k rozpoznání se posílají jen výřezy karet.', 'When you reach the bottom, come back and press Done. The recording stays on this device, only the cut-out cards are sent for recognition.')) +
      '</p><button type="button" class="btn btn-primary btn-lg btn-block" data-bp="rec-stop">' +
      e(t('Hotovo', 'Done')) +
      '</button></div>',
    { title: t('Záznam z webu', 'Recording from the web') },
  );
}

function webHelp() {
  const step = (n, text) => '<li><b>' + n + '</b><span>' + e(text) + '</span></li>';
  modal(
    '<p>' +
      e(t('Máš sbírku v jiné aplikaci nebo na webu? Projeď ji a já z obrázků poznám karty.', 'Is your collection in another app or on a website? Scroll through it and I will recognise the cards from the pictures.')) +
      '</p><ol class="bp-steps">' +
      (canRecord()
        ? step(1, t('Otevři svou sbírku v druhém okně, nejlépe jako mřížku s obrázky karet.', 'Open your collection in another window, best as a grid with card pictures.')) +
          step(2, t('Zmáčkni Začít a vyber to okno.', 'Press Start and pick that window.')) +
          step(3, t('Pomalu projeď celou sbírku. Karty poskládám a každou započítám jednou.', 'Slowly scroll through the whole collection. I put the cards together and count each once.'))
        : step(1, t('Zapni v telefonu nahrávání obrazovky a otevři svou sbírku jako mřížku s obrázky karet.', 'Turn on screen recording on your phone and open your collection as a grid with card pictures.')) +
          step(2, t('Pomalu ji projeď odshora dolů a nahrávání ukonči.', 'Slowly scroll from top to bottom and stop the recording.')) +
          step(3, t('Nahraj sem to video. Stačí i snímky obrazovky.', 'Upload the video here. Screenshots work too.'))) +
      '</ol><p class="fineprint">' +
      e(t('Počty kusů napsané vedle karet nečtu, ty doplníš při kontrole.', 'I do not read the quantities written next to the cards, you add those while checking.')) +
      '</p><div class="v2-actions">' +
      (canRecord() ? '<button type="button" class="btn btn-primary" data-bp="rec-start">' + icon('eye', 18) + '<span>' + e(t('Začít', 'Start')) + '</span></button>' : '') +
      '<button type="button" class="btn ' + (canRecord() ? 'btn-secondary' : 'btn-primary') + '" data-bp="files">' + icon('upload', 18) + '<span>' + e(t('Nahrát video nebo snímky', 'Upload a video or screenshots')) + '</span></button></div>',
    { title: t('Zachytit z webu', 'Capture from a website') },
  );
}

/* ---------- Drawing ---------- */

const MARK = { certain: 'check', check: 'info', unknown: 'search', empty: '' };

function pocketTile(b, p) {
  const look = p.ok || p.status === 'certain' ? 'certain' : p.status;
  const src = b.pictures && p.card ? art(p.card) || p.thumb : p.thumb;
  const name = p.card && p.status !== 'empty' ? p.card.name : p.status === 'empty' ? t('Prázdná kapsa', 'Empty pocket') : t('Nepoznaná karta', 'Unrecognised card');
  const sub = p.card && p.status !== 'empty' ? [p.card.code, p.card.number && '#' + p.card.number].filter(Boolean).join(' ') : '';
  return (
    '<button type="button" class="bp-pocket is-' + look + (p.saved && !pending(p) ? ' is-saved' : '') + '" data-bp-pocket="' + e(p.uid) + '" style="grid-area:' + (p.row + 1) + '/' + (p.col + 1) + '" aria-label="' +
    e([name, sub, look === 'check' ? t('ke kontrole', 'to check') : ''].filter(Boolean).join(', ')) +
    '"><span class="bp-art">' +
    (p.status === 'empty' ? icon('plus', 22) : src ? '<img src="' + e(src) + '" alt="" loading="lazy" decoding="async">' : icon('cards', 22)) +
    (MARK[look] ? '<span class="bp-mark">' + icon(MARK[look], 13) + '</span>' : '') +
    ((p.qty || 1) > 1 ? '<span class="bp-qty">' + f(p.qty) + '×</span>' : '') +
    '</span><span class="bp-name">' + e(name) + '</span><small>' + e(sub) + '</small></button>'
  );
}

function strip(b) {
  return b.pages
    .map((p, i) => {
      const left = p.state === 'done' ? p.pockets.filter(toCheck).length : 0;
      const tag = p.state === 'failed' ? '!' : p.state !== 'done' ? '…' : left ? f(left) : '✓';
      return (
        '<button type="button" class="bp-page' + (p.id === b.current ? ' is-active' : '') + ' is-' + (p.state === 'done' ? (left ? 'left' : 'done') : p.state) + '" data-bp-page="' + p.id + '" aria-label="' +
        e(t('Stránka {0}', 'Page {0}', [i + 1])) + '">' +
        (p.thumb ? '<img src="' + e(p.thumb) + '" alt="">' : icon('layers', 20)) + '<b>' + (i + 1) + '</b><i>' + tag + '</i></button>'
      );
    })
    .join('');
}

function draw(b) {
  if (B !== b) return;
  const bar = b.root.querySelector('#bp-cam-strip');
  if (b.view === 'camera') {
    b.camWrap.hidden = false;
    b.body.innerHTML = '';
    bar.innerHTML = b.pages.length ? '<div class="bp-strip">' + strip(b) + '</div>' : '';
    const done = b.root.querySelector('[data-bp="review"]');
    done.hidden = !b.pages.length;
    done.querySelector('span').textContent = t('Hotovo', 'Done');
    bar.querySelector('.bp-strip')?.scrollTo({ left: 1e6 });
    return;
  }
  b.camWrap.hidden = true;
  const page = b.pages.find((p) => p.id === b.current) || b.pages[0];
  if (!page) return show(b, 'camera');
  b.current = page.id;
  const no = b.pages.indexOf(page) + 1;
  const all = pocketsOf(b);
  const add = all.filter((p) => pending(p));
  const count = add.reduce((n, p) => n + (wanted(p)?.qty || 0), 0);
  const left = all.filter(toCheck).length;
  const reading = b.pages.filter((p) => ['queued', 'busy'].includes(p.state)).length;
  const saved = all.filter((p) => p.saved).length;
  const variants = add.filter((p) => ready(p) && !p.printing && p.card.printings.length > 1).length;
  const here = page.state === 'done' ? page.pockets.filter((p) => p.status === 'check' && !p.ok).length : 0;
  const btn = (act, ic, text, cls = 'btn-secondary btn-sm', attrs = '') => '<button type="button" class="btn ' + cls + '" data-bp="' + act + '"' + attrs + '>' + icon(ic, 16) + '<span>' + e(text) + '</span></button>';
  const scroll = b.body.querySelector('.bp-strip')?.scrollLeft || 0;
  b.body.innerHTML =
    '<div class="bp-review"><section class="panel"><div class="panel-head bp-head"><h2>' +
    e(t('Stránka {0} z {1}', 'Page {0} of {1}', [no, b.pages.length])) +
    '</h2><div class="segmented" role="group" aria-label="' + e(t('Co ukázat', 'What to show')) + '"><button type="button" data-bp="mine" class="' + (b.pictures ? '' : 'is-active') + '">' + e(t('Moje fotka', 'My photo')) +
    '</button><button type="button" data-bp="pictures" class="' + (b.pictures ? 'is-active' : '') + '">' + e(t('Rozpoznáno', 'Recognised')) + '</button></div></div>' +
    '<div class="bp-strip">' + strip(b) + '<button type="button" class="bp-page is-add" data-bp="more" aria-label="' + e(t('Přidat stránku', 'Add a page')) + '">' + icon('plus', 22) + '</button></div>' +
    (page.state === 'done'
      ? (page.note ? '<p class="notice">' + icon('info', 16) + '<span>' + e(page.note) + '</span></p>' : '') +
        '<div class="bp-grid" style="--cols:' + page.cols + '">' + page.pockets.map((p) => pocketTile(b, p)).join('') + '</div>' +
        '<div class="chip-row bp-tools">' +
        (here ? btn('confirm-page', 'check', t('Vše na stránce sedí', 'Everything on this page is right')) : '') +
        btn('delete-page', 'trash', t('Smazat stránku', 'Delete page'), 'btn-ghost btn-sm') +
        '</div>'
      : '<div class="lot-busy">' +
        (page.state === 'failed' ? icon('info', 28) : '<span class="spinner"></span>') +
        '<p data-bp-note="' + page.id + '">' + e(page.note || t('Stránka čeká, až dočtu předchozí.', 'This page waits for the previous one.')) + '</p><div class="chip-row">' +
        (page.state === 'failed' ? btn('retry', 'refresh', t('Zkusit znovu', 'Try again')) : '') +
        btn('delete-page', 'trash', t('Smazat stránku', 'Delete page'), 'btn-ghost btn-sm') +
        '</div></div>') +
    '</section><section class="panel bp-save"><p class="bp-sum">' +
    (reading ? '<span class="chip"><span class="spinner"></span> ' + e(t('Čtu ještě {0}', '{0} still being read', [f(reading) + ' ' + plural(reading, ['stránku', 'stránky', 'stránek'], ['page', 'pages'])])) + '</span> ' : '') +
    (left ? '<button type="button" class="chip accent" data-bp="next-check">' + e(t('Ke kontrole: {0}', 'To check: {0}', [f(left)])) + '</button> ' : '') +
    (saved ? '<span class="chip">' + e(t('Ve sbírce: {0}', 'In the collection: {0}', [f(saved)])) + '</span>' : '') +
    '</p>' +
    '<label class="field"><span class="field-label">' + e(t('Uložit do binderu', 'Save to binder')) + '</span><select class="input" data-bp-album>' +
    (state.opts?.albums || []).map((a) => '<option value="' + e(a.id) + '"' + (String(a.id) === String(b.albumId) ? ' selected' : '') + '>' + e(a.name) + '</option>').join('') +
    '<option value="new">' + e(t('Nový binder…', 'New binder…')) + '</option></select></label>' +
    (variants ? '<p class="fineprint">' + e(t('U {0} karet je víc variant (třeba reverse holo). Uložím běžnou, jinou vybereš klepnutím na kartu.', '{0} cards come in several variants (such as reverse holo). I save the ordinary one, tap a card to pick another.', [f(variants)])) + '</p>' : '') +
    (left ? '<p class="fineprint">' + e(t('Karty ke kontrole se uloží, až je potvrdíš.', 'Cards to check are saved once you confirm them.')) + '</p>' : '') +
    '<div class="v2-actions">' +
    btn('save', 'check', count ? t('Přidat do sbírky: {0}', 'Add to collection: {0}', [f(count) + ' ' + cardsWord(count)]) : add.length ? t('Uložit úpravy', 'Save changes') : t('Vše je uložené', 'Everything is saved'), 'btn-primary', add.length && !b.saving ? '' : ' disabled') +
    (saved && !add.length && !left && !reading ? btn('finish', 'x', t('Zavřít hotový binder', 'Close the finished binder'), 'btn-secondary') : '') +
    '</div></section></div>';
  const row = b.body.querySelector('.bp-strip');
  row.scrollLeft = scroll;
  row.querySelector('.is-active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
}

function show(b, view) {
  b.view = view;
  if (view === 'camera') {
    draw(b);
    openCamera(b.stage, { shutter: b.root.querySelector('[data-bp="snap"]') });
  } else {
    closeCamera(true);
    draw(b);
    scrollTo(0, 0);
  }
}

/* ---------- One pocket ---------- */

const findPocket = (b, uid) => pocketsOf(b).find((p) => p.uid === uid);

function pocketSheet(b, p) {
  b.open = p.uid;
  const card = p.status === 'empty' ? null : p.card;
  const picture = (src, text) => '<figure><span class="bp-art">' + (src ? '<img src="' + e(src) + '" alt="">' : icon('cards', 26)) + '</span><figcaption>' + e(text) + '</figcaption></figure>';
  const options = p.candidates.filter((c) => c.id !== card?.id).slice(0, 8);
  const row = (c) =>
    '<button type="button" class="row" data-bp-card="' + e(c.id) + '"><span class="row-thumb">' + (art(c) ? '<img src="' + e(art(c)) + '" alt="" loading="lazy" referrerpolicy="no-referrer">' : icon('cards', 18)) +
    '</span><span class="row-main"><span class="row-title">' + e(c.name) + '</span><span class="row-sub">' + e([c.set_name, c.number && '#' + c.number].filter(Boolean).join(' · ')) + '</span></span>' + icon('right', 16) + '</button>';
  b.rows = new Map(options.map((c) => [c.id, c]));
  modal(
    '<div class="bp-compare">' + picture(p.thumb, t('Na fotce', 'In the photo')) + picture(card && art(card), card ? t('V katalogu', 'In the catalogue') : t('Nevybráno', 'Not chosen')) + '</div>' +
      (card
        ? '<h3 class="bp-title">' + e(card.name) + '</h3><p class="muted bp-title-sub">' + e([card.set_name, card.number && '#' + card.number].filter(Boolean).join(' · ')) +
          (p.suggested && !p.ok ? ' · ' + e(t('edice podle okolních karet', 'set suggested by the cards around')) : '') + '</p><div class="v2-pair">' +
          (card.printings?.length > 1
            ? '<label class="field"><span class="field-label">' + e(t('Varianta', 'Variant')) + '</span><select class="input" data-bp-print>' +
              card.printings.map((x) => '<option value="' + e(x.id) + '"' + (x.id === printOf(p) ? ' selected' : '') + '>' + e([x.variant, x.edition].filter(Boolean).join(' · ')) + '</option>').join('') + '</select></label>'
            : '') +
          '<label class="field"><span class="field-label">' + e(t('Počet kusů', 'Copies')) + '</span><input class="input" type="number" inputmode="numeric" min="1" max="999" value="' + e(p.qty || 1) + '" data-bp-qty></label></div>'
        : '') +
      '<div class="v2-actions">' +
      (card ? '<button type="button" class="btn btn-primary" data-bp="confirm">' + icon('check', 18) + '<span>' + e(toCheck(p) ? t('Potvrdit a další', 'Confirm and next') : t('Hotovo', 'Done')) + '</span></button>' : '') +
      (p.status !== 'empty' ? '<button type="button" class="btn btn-ghost" data-bp="empty">' + e(t('Vynechat', 'Leave out')) + '</button>' : '') +
      '</div>' +
      (options.length ? '<h3 class="bp-other">' + e(t('Nebo je to', 'Or it is')) + '</h3><div class="list">' + options.map(row).join('') + '</div>' : '') +
      '<label class="searchbox bp-search">' + icon('search', 18) + '<input class="input" type="search" autocomplete="off" enterkeyhint="search" data-bp-find placeholder="' + e(t('Jiná karta: název nebo číslo', 'Another card: name or number')) + '"></label><div class="list" id="bp-found"></div>',
    { title: t('Kapsa {0}', 'Pocket {0}', [p.row + 1 + '/' + (p.col + 1)]) },
  );
  b.rowHtml = row;
}

function nextCheck(b) {
  const from = b.pages.findIndex((p) => p.id === b.current);
  for (let k = 0; k < b.pages.length; k++) {
    const page = b.pages[(from + k) % b.pages.length];
    const p = page.state === 'done' && page.pockets.find(toCheck);
    if (!p) continue;
    b.current = page.id;
    draw(b);
    return pocketSheet(b, p);
  }
  close();
}

/* ---------- Saving ---------- */

/**
 * Brings the collection in line with the pockets: adds what is new, and for a pocket corrected after
 * saving takes the old print back and adds the right one. Every step has its own key kept in the
 * draft, so a lost answer or a second press never adds a card twice.
 */
async function save(b) {
  const album = Number(b.albumId) || state.albumId?.();
  if (!album || b.saving) return;
  b.saving = true;
  draw(b);
  let added = 0,
    failed = 0;
  const jobs = pocketsOf(b).filter((p) => pending(p));
  const one = async (p) => {
    try {
      const want = wanted(p);
      let to = album;
      const step = async (name, printing, delta) => {
        const id = name + ':' + printing + ':' + to + ':' + delta;
        if (p.step?.id !== id) p.step = { id, key: crypto.randomUUID() };
        await keepOnce();
        await api('holding', { key: p.step.key, printing, album: to, delta });
        p.step = null;
      };
      if (p.saved) {
        // A corrected pocket stays in the binder it was saved to.
        to = p.saved.album;
        const same = want && p.saved.printing === want.printing;
        const delta = same ? want.qty - p.saved.qty : -p.saved.qty;
        if (delta) await step('fix', p.saved.printing, delta);
        p.saved = same ? { ...p.saved, qty: want.qty } : null;
      }
      if (want && !p.saved) {
        await step('add', want.printing, want.qty);
        p.saved = { album: to, ...want };
        added += want.qty;
      }
    } catch (err) {
      failed++;
      console.warn('binder save', err?.message || err);
    }
  };
  // Keys are written to the draft before the first request, together for all the cards in flight.
  let flush = null;
  const keepOnce = () => (flush ||= Promise.resolve().then(() => ((flush = null), keepDraft(b, true))));
  const lane = async () => {
    for (let p; (p = jobs.shift()); ) await one(p);
  };
  await Promise.all([lane(), lane(), lane()]);
  b.saving = false;
  await keepDraft(b, true);
  state.opts = await api('options').catch(() => state.opts);
  draw(b);
  toast(
    (added ? t('Přidáno do sbírky: {0}', 'Added to the collection: {0}', [f(added) + ' ' + cardsWord(added)]) : t('Uloženo', 'Saved')) + (failed ? ' · ' + t('Nepodařilo se: {0}, zkus to znovu', 'Failed: {0}, try again', [f(failed)]) : ''),
    failed ? { tone: 'warn' } : undefined,
  );
}

async function newAlbum(b) {
  const name = window.prompt(t('Název nového binderu', 'Name of the new binder'), t('Můj binder', 'My binder'))?.trim();
  if (name)
    try {
      const { id } = await api('album', { name });
      state.opts = await api('options').catch(() => state.opts);
      b.albumId = id;
    } catch (err) {
      toast(message(err), { tone: 'error' });
    }
  keepDraft(b);
  draw(b);
}

/* ---------- Mount / unmount ---------- */

export function stopBinder() {
  if (!B) return;
  const b = B;
  B = null;
  clearTimeout(b.saveTimer);
  if (b.recorder?.state === 'recording') b.recorder.stop();
  if (b.pages.length) for (const p of b.pages) if (p.state === 'busy') p.state = 'queued';
  keepDraft(b, true);
  b.abort.abort();
}

const BAR = () =>
  '<div id="bp-cam-strip"></div><p class="lot-cam-hint">' +
  e(t('Miř na celou stránku binderu a listuj. Každou stránku vyfotím sám, jakmile se obraz uklidní.', 'Point at a whole binder page and keep turning. I take each page by myself once the picture is still.')) +
  '</p><div class="chip-row bp-cam-chips"><button type="button" class="btn btn-glass btn-sm" data-bp="auto" aria-pressed="true">' + icon('sparkles', 15) + '<span>' + e(t('Automaticky', 'Automatic')) + '</span></button>' +
  '<button type="button" class="btn btn-glass btn-sm" data-bp="web">' + icon('eye', 15) + '<span>' + e(t('Z webu', 'From a website')) + '</span></button></div>' +
  '<div class="scan-controls"><button type="button" class="icon-btn scan-upload" data-bp="files" title="' + e(t('Nahrát fotky nebo video', 'Upload photos or a video')) + '" aria-label="' + e(t('Nahrát fotky nebo video', 'Upload photos or a video')) + '">' + icon('image', 22) + '</button>' +
  '<button type="button" class="btn btn-white btn-lg scan-shutter" data-bp="snap" disabled>' + icon('camera', 20) + '<span>' + e(t('Vyfotit', 'Capture')) + '</span></button>' +
  '<button type="button" class="btn btn-primary bp-done" data-bp="review" hidden><span></span></button></div>' +
  '<input type="file" id="bp-files" accept="image/*,video/*" multiple hidden>';

export async function startBinder(root) {
  stopBinder();
  const camWrap = root.querySelector('.lot-cam-wrap'),
    stage = root.querySelector('#scan-stage'),
    body = root.querySelector('#binder-body');
  if (!camWrap || !stage || !body) return;
  root.querySelector('.lot-cam-bar').innerHTML = BAR();
  const ac = new AbortController();
  const b = (B = {
    root, camWrap, stage, body, abort: ac, key: draftKey(),
    view: 'camera', pages: [], current: null, pictures: false, saving: false, running: false,
    auto: true, albumId: state.albumId?.() || state.opts?.albums?.[0]?.id || '',
  });
  ensureDetector();
  const on = (el, type, fn) => el.addEventListener(type, fn, { signal: ac.signal });
  const draft = await loadDraft(b.key);
  if (B !== b) return;
  if (draft?.pages?.length) {
    // A recording or a photo that was being read starts again; its file is part of the draft.
    b.pages = draft.pages.map((p) => (p.state === 'busy' ? { ...p, state: 'queued' } : p));
    if (state.opts?.albums?.some((a) => String(a.id) === String(draft.albumId))) b.albumId = draft.albumId;
    b.current = (b.pages.find((p) => p.pockets?.some(toCheck)) || b.pages[0]).id;
    show(b, 'review');
    pump(b);
  } else show(b, 'camera');

  b.shutter = autoShutter(stage.querySelector('video'), { shoot: () => snap(b), enabled: () => b.view === 'camera' && b.auto && !document.querySelector('dialog[open]'), signal: ac.signal });

  const files = root.querySelector('#bp-files');
  on(files, 'change', async () => {
    const list = [...files.files];
    files.value = '';
    if (!list.length) return;
    close();
    await addFiles(b, list);
    if (B === b && b.pages.length) show(b, 'review');
  });

  // The sheet of a pocket is a dialog outside this screen, so the page listens as a whole.
  on(document, 'click', (ev) => {
    const el = ev.target instanceof Element && ev.target.closest('[data-bp],[data-bp-pocket],[data-bp-page],[data-bp-card]');
    if (!el) return;
    const page = () => b.pages.find((p) => p.id === b.current);
    const pocket = () => findPocket(b, b.open);
    if (el.dataset.bpPage) {
      b.current = el.dataset.bpPage;
      return b.view === 'camera' ? show(b, 'review') : draw(b);
    }
    if (el.dataset.bpPocket) {
      const p = findPocket(b, el.dataset.bpPocket);
      return p && pocketSheet(b, p);
    }
    if (el.dataset.bpCard) {
      const p = pocket(),
        card = b.rows.get(el.dataset.bpCard);
      if (!p || !card) return;
      if (p.card && !p.candidates.some((c) => c.id === p.card.id)) p.candidates.unshift(p.card);
      if (!p.candidates.some((c) => c.id === card.id)) p.candidates.unshift(card);
      Object.assign(p, { card, printing: null, ok: true, suggested: false, status: p.status === 'empty' || p.status === 'unknown' ? 'check' : p.status });
      keepDraft(b);
      draw(b);
      return pocketSheet(b, p);
    }
    switch (el.dataset.bp) {
      case 'snap': return snap(b);
      case 'files': return files.click();
      case 'web': return webHelp();
      case 'rec-start': return void record(b);
      case 'rec-stop': return b.recorder?.state === 'recording' && b.recorder.stop();
      case 'review': return show(b, 'review');
      case 'more': return show(b, 'camera');
      case 'auto':
        b.auto = !b.auto;
        el.setAttribute('aria-pressed', String(b.auto));
        root.querySelector('.lot-cam-hint').textContent = b.auto
          ? t('Miř na celou stránku binderu a listuj. Každou stránku vyfotím sám, jakmile se obraz uklidní.', 'Point at a whole binder page and keep turning. I take each page by myself once the picture is still.')
          : t('Miř na celou stránku binderu a zmáčkni spoušť.', 'Point at a whole binder page and press the shutter.');
        return;
      case 'mine':
      case 'pictures':
        b.pictures = el.dataset.bp === 'pictures';
        return draw(b);
      case 'confirm-page':
        for (const p of page().pockets) if (p.status === 'check') p.ok = true;
        keepDraft(b);
        return draw(b);
      case 'delete-page': {
        const p = page();
        if (p.pockets?.some((x) => x.saved) && !window.confirm(t('Karty z téhle stránky už máš ve sbírce a zůstanou tam. Smazat stránku ze skeneru?', 'The cards of this page are already in your collection and stay there. Delete the page from the scanner?'))) return;
        const at = b.pages.indexOf(p);
        b.pages.splice(at, 1);
        b.current = (b.pages[at] || b.pages[at - 1])?.id || null;
        keepDraft(b);
        return b.pages.length ? draw(b) : show(b, 'camera');
      }
      case 'retry':
        page().state = 'queued';
        draw(b);
        return pump(b);
      case 'next-check': return nextCheck(b);
      case 'confirm': {
        const p = pocket();
        if (!p) return;
        const more = toCheck(p);
        p.ok = true;
        keepDraft(b);
        draw(b);
        return more ? nextCheck(b) : close();
      }
      case 'empty': {
        const p = pocket();
        if (!p) return;
        const more = toCheck(p);
        Object.assign(p, { status: 'empty', ok: false, qty: 1, printing: null });
        keepDraft(b);
        draw(b);
        return more ? nextCheck(b) : close();
      }
      case 'save': return void save(b);
      case 'finish':
        b.pages = [];
        b.current = null;
        keepDraft(b, true);
        location.hash = href('collection', b.albumId ? { album: b.albumId } : {});
    }
  });
  on(document, 'change', (ev) => {
    const el = ev.target;
    if ('bpAlbum' in el.dataset) {
      if (el.value === 'new') return void newAlbum(b);
      b.albumId = el.value;
      keepDraft(b);
      return draw(b);
    }
    const p = findPocket(b, b.open);
    if (!p) return;
    if ('bpPrint' in el.dataset) p.printing = el.value;
    else if ('bpQty' in el.dataset) p.qty = Math.min(999, Math.max(1, Math.round(Number(el.value)) || 1));
    else return;
    keepDraft(b);
    draw(b);
  });
  let timer = 0;
  on(document, 'input', (ev) => {
    if (!('bpFind' in ev.target.dataset)) return;
    clearTimeout(timer);
    const q = ev.target.value.trim();
    timer = setTimeout(async () => {
      const box = document.querySelector('#bp-found');
      if (!box) return;
      const list = q.length < 2 ? [] : await api('scan', { text: q }).catch(() => []);
      if (!box.isConnected || ev.target.value.trim() !== q) return;
      for (const c of list) b.rows.set(c.id, c);
      box.innerHTML = list.slice(0, 12).map(b.rowHtml).join('') || (q.length < 2 ? '' : '<p class="muted">' + e(t('Nic neodpovídá.', 'Nothing matches.')) + '</p>');
    }, 220);
  });
}

function ensureDetector() {
  // The model (6 MB) loads while the collector aims at the first page.
  if (detWorker().state === 'failed') ensureLocalDetector().catch(() => {});
}
