// P1 · copies with details: card-detail panel, copy form, "My copies" overview and export.
import { centeringIcon } from './v2-grade-centering.js';
import {
  state,
  t,
  e,
  f,
  icon,
  api,
  action,
  iconAction,
  label,
  select,
  field,
  input,
  modal,
  close,
  toast,
  money,
  date,
  pageHead,
  stat,
  anchor,
  empty,
  jpOn,
} from './ui.js';
import { traitChips } from './v2-dex.js';

const CONDITIONS = [
  ['MT', 'Mint'],
  ['NM', 'Near Mint'],
  ['EX', 'Excellent'],
  ['GD', 'Good'],
  ['LP', 'Light Played'],
  ['PL', 'Played'],
  ['PO', 'Poor'],
];
// Japanese is offered only while Japanese cards are on, or when the copy already has it.
const LANGS = (current) => [
  ['en', t('Angličtina', 'English')],
  ...(jpOn() || current === 'ja' ? [['ja', t('Japonština', 'Japanese')]] : []),
  ['de', t('Němčina', 'German')],
  ['fr', t('Francouzština', 'French')],
  ['it', t('Italština', 'Italian')],
  ['es', t('Španělština', 'Spanish')],
  ['pt', t('Portugalština', 'Portuguese')],
  ['ko', t('Korejština', 'Korean')],
  ['zh', t('Čínština', 'Chinese')],
  ['nl', t('Nizozemština', 'Dutch')],
  ['pl', t('Polština', 'Polish')],
];
const ORIGINS = () => [
  ['shop', t('Koupeno v obchodě', 'Bought in a shop')],
  ['pack', t('Z balíčku', 'Pulled from a pack')],
  ['trade', t('Výměna', 'Trade')],
  ['gift', t('Dárek', 'Gift')],
  ['other', t('Jinak', 'Other')],
];
const originName = (o) => (ORIGINS().find(([k]) => k === o) || [o, o])[1];
const errors = {
  no_copy_without_details: [
    'Všechny kusy už údaje mají. Přidej nový kus.',
    'Every copy already has details. Add a new copy instead.',
  ],
  invalid_price: ['Cena musí být nezáporné číslo.', 'Price must be a non-negative number.'],
  invalid_date: ['Zadej platné datum, nejpozději dnešní.', 'Enter a valid date, today at the latest.'],
  invalid_choice: ['Vyber hodnotu z nabídky.', 'Pick a value from the list.'],
  grade_in_use: ['Tento certifikát patří jinému kusu.', 'This certificate belongs to another copy.'],
  graded_copy: ['Kus s certifikátem nejdřív odpoj od certifikátu.', 'Detach the certificate first.'],
  invalid_image: ['Použij fotografii JPG, PNG nebo WebP.', 'Use a JPG, PNG or WebP photo.'],
  too_large: ['Fotografie je příliš velká.', 'The photo is too large.'],
  too_many_requests: ['Máš už 20 otevřených návrhů. Počkej na jejich ověření.', 'You already have 20 open reports.'],
  invalid_url: ['Odkaz musí začínat https://', 'The link must start with https://'],
};
const say = (err) =>
  errors[err.message] ? t(...errors[err.message]) : t('Akci se nepodařilo dokončit', 'Could not complete the action') + ' (' + err.message + ')';
const chip = (text, cls = '') => '<span class="chip ' + cls + '">' + e(text) + '</span>';
const printingName = (h) => [h.variant, h.edition].filter(Boolean).join(' · ');

let last = null; // last copies payload for the open card

/* ---------- Card detail panel ---------- */
function copyRow(c, grades) {
  const g = grades.find((x) => x.id === c.grade_id);
  const tags = [
    c.condition ? chip(c.condition, 'accent') : '',
    c.lang ? chip(c.lang.toUpperCase()) : '',
    g ? chip(g.company + ' ' + g.grade, 'ok') : '',
    c.has_photo ? '<span class="chip">' + icon('camera', 14) + '</span>' : '',
  ].join('');
  const sub = [
    c.price_amount != null ? money(c.price_amount, c.price_currency) : '',
    c.acquired ? date(c.acquired) : '',
    c.origin ? originName(c.origin) + (c.origin_note ? ' · ' + c.origin_note : '') : '',
    c.note || '',
  ].filter(Boolean);
  return (
    '<div class="row v2-copy"><span class="row-main"><span class="row-title v2-tags">' +
    (tags || chip(t('Bez stavu', 'No condition'))) +
    '</span><span class="row-sub">' +
    e(sub.join(' · ') || t('Doplň cenu, datum nebo původ', 'Add price, date or origin')) +
    '</span></span><span class="row-end">' +
    // Measuring a copy is offered where grading can pay off (views.js detail, data-grade).
    (document.querySelector('.detail[data-grade]')
      ? anchor('centering', { card: last?.card, copy: c.id }, centeringIcon(18), 'icon-btn sm', 'aria-label="' + e(t('Změřit centrování kusu', 'Measure the centering of this copy')) + '" title="' + e(t('Změřit centrování', 'Measure centering')) + '"')
      : '') +
    iconAction('v2-copy-edit', 'note', t('Upravit kus', 'Edit copy'), 'sm', 'data-id="' + c.id + '"') +
    '</span></div>'
  );
}
function panel(data) {
  const head =
    '<div class="panel-head"><h2>' +
    icon('tag', 18) +
    t('Moje kusy', 'My copies') +
    '</h2>' +
    // Grading has one way in on the page (the Grading panel, v2-grade-card.js) and the ⋯ sheet.
    '<span class="v2-head-actions">' +
    action('v2-request', t('Chybí tisk?', 'Missing printing?'), 'btn btn-sm btn-ghost') +
    '</span></div>';
  if (!data.holdings.length)
    return (
      head +
      '<p class="muted v2-copies-empty">' +
      e(
        t(
          'Až kartu přidáš do sbírky, zapíšeš tu ke každému kusu stav, jazyk, nákupní cenu, datum a původ.',
          'Once the card is in your collection you can record condition, language, purchase price, date and origin for each copy.',
        ),
      ) +
      '</p>'
    );
  return (
    head +
    data.holdings
      .map(
        (h) =>
          '<div class="v2-holding"><div class="v2-holding-head"><span><b>' +
          e(printingName(h)) +
          '</b><small>' +
          e(h.album) +
          ' · ' +
          f(h.qty) +
          ' ' +
          t('ks', 'pcs') +
          '</small></span>' +
          action('v2-copy-new', label('plus', t('Další kus', 'Add copy'), 16), 'btn btn-sm btn-ghost', 'data-printing="' + e(h.printing_id) + '" data-album="' + h.album_id + '" data-add="1"') +
          '</div><div class="list">' +
          h.copies.map((c) => copyRow(c, data.grades)).join('') +
          (h.without
            ? '<div class="row v2-copy is-plain"><span class="row-main"><span class="row-title">' +
              f(h.without) +
              '× ' +
              t('bez údajů', 'without details') +
              '</span><span class="row-sub">' +
              t('Stav, cena a datum jsou nepovinné', 'Condition, price and date are optional') +
              '</span></span><span class="row-end">' +
              action('v2-copy-new', t('Doplnit', 'Describe'), 'btn btn-sm btn-secondary', 'data-printing="' + e(h.printing_id) + '" data-album="' + h.album_id + '"') +
              '</span></div>'
            : '') +
          '</div></div>',
      )
      .join('')
  );
}
export async function mountCopies(main) {
  const card = state.card;
  if (!card?.id || !state.user) return;
  const anchorEl = main.querySelector('.page[data-view="card"] section.panel');
  if (!anchorEl) return;
  let el = main.querySelector('[data-v2-copies]');
  if (!el) {
    el = document.createElement('section');
    el.className = 'panel v2-copies';
    el.dataset.v2Copies = '';
    el.innerHTML = '<div class="sk sk-block" style="height:72px"></div>';
    anchorEl.after(el);
  }
  try {
    last = await api('v2/copies?card=' + encodeURIComponent(card.id));
    last.card = card.id;
    if (state.card?.id === card.id && el.isConnected) {
      el.innerHTML = panel(last);
      const traitsEl = main.querySelector('#card-traits');
      if (traitsEl) {
        const hasTraits = !!(last.traits && (last.traits.species?.length || last.traits.illustrator));
        traitsEl.innerHTML = hasTraits ? traitChips(last.traits) : '';
        traitsEl.hidden = !hasTraits;
      }
    }
  } catch {
    // The block is a tab of the detail now: an empty tab would look broken.
    if (el.closest('[data-panel]')) el.innerHTML = '<p class="muted">' + e(t('Kusy se nepodařilo načíst. Zkus to prosím znovu.', 'Your copies could not be loaded. Please try again.')) + '</p>';
    else el.remove();
  }
}

/* ---------- Copy form ---------- */
function find(id) {
  for (const h of last?.holdings || []) {
    const c = h.copies.find((x) => String(x.id) === String(id));
    if (c) return { h, c };
  }
  return null;
}
function copyForm({ h, c = {}, add = false }) {
  const grades = (last?.grades || []).filter((g) => g.printing_id === h.printing_id);
  const hidden =
    (c.id ? '<input type="hidden" name="id" value="' + c.id + '">' : '') +
    '<input type="hidden" name="printing" value="' + e(h.printing_id) + '"><input type="hidden" name="album" value="' + h.album_id + '">' +
    (add ? '<input type="hidden" name="add" value="1">' : '');
  const today = new Date().toISOString().slice(0, 10);
  const body =
    hidden +
    '<p class="muted v2-form-lead">' +
    e(printingName(h) + ' · ' + h.album) +
    '</p><div class="v2-pair">' +
    field(t('Stav', 'Condition'), select('condition', CONDITIONS.map(([k, n]) => [k, k + ' · ' + n]), c.condition, t('Neuvedeno', 'Not set'))) +
    field(t('Jazyk kusu', 'Copy language'), select('lang', LANGS(c.lang), c.lang, t('Podle tisku', 'As printed'))) +
    '</div><div class="v2-pair">' +
    field(t('Nákupní cena', 'Purchase price'), input('price', 'text', 'inputmode="decimal" autocomplete="off" placeholder="0" value="' + e(c.price_amount ?? '') + '"')) +
    field(t('Měna', 'Currency'), select('currency', [['CZK', 'CZK'], ['EUR', 'EUR'], ['USD', 'USD']], c.price_currency || (state.lang === 'cs' ? 'CZK' : 'USD'))) +
    '</div><div class="v2-pair">' +
    field(t('Datum pořízení', 'Acquired on'), input('acquired', 'date', 'max="' + today + '" value="' + e(c.acquired || '') + '"')) +
    field(t('Původ', 'Origin'), select('origin', ORIGINS(), c.origin, t('Neuvedeno', 'Not set'))) +
    '</div>' +
    field(t('Odkud přesně', 'Where exactly'), input('origin_note', 'text', 'maxlength="200" placeholder="' + e(t('Obchod, akce, od koho…', 'Shop, event, from whom…')) + '" value="' + e(c.origin_note || '') + '"')) +
    (grades.length
      ? field(t('Certifikát', 'Certificate'), select('grade', grades.map((g) => [g.id, g.company + ' ' + g.grade + ' · ' + g.certificate]), c.grade_id, t('Bez certifikátu', 'No certificate')))
      : '') +
    field(t('Poznámka ke kusu', 'Note on this copy'), '<textarea class="input" name="note" maxlength="1000" rows="2">' + e(c.note || '') + '</textarea>') +
    field(
      t('Fotografie kusu', 'Photo of this copy'),
      input('photo', 'file', 'accept="image/jpeg,image/png,image/webp"'),
      c.has_photo ? t('Fotka je uložená. Nová ji nahradí.', 'A photo is saved; a new one replaces it.') : t('Zmenší se v prohlížeči, zůstává soukromá.', 'Resized in your browser, stays private.'),
    ) +
    (c.has_photo ? '<img class="v2-photo" alt="" src="/api/v2/copy-photo?id=' + c.id + '&v=' + encodeURIComponent(c.updated || '') + '">' : '');
  const extra = c.id
    ? '<div class="v2-form-more">' +
      action('v2-copy-forget', t('Smazat údaje', 'Clear details'), 'btn btn-sm btn-ghost', 'data-id="' + c.id + '"') +
      action('v2-copy-remove', t('Odebrat kus ze sbírky', 'Remove copy from collection'), 'btn btn-sm btn-ghost v2-danger', 'data-id="' + c.id + '"') +
      '</div>'
    : '';
  modal(
    '<form data-form="v2-copy" class="form-grid">' +
      body +
      '<p class="form-error" role="alert"></p>' +
      extra +
      '<div class="sheet-foot"><button class="btn btn-primary btn-lg">' +
      (add ? t('Přidat kus', 'Add copy') : t('Uložit kus', 'Save copy')) +
      '</button></div></form>',
    { title: c.id ? t('Upravit kus', 'Edit copy') : add ? t('Nový kus s údaji', 'New copy with details') : t('Údaje ke kusu', 'Copy details') },
  );
}
async function shrink(file) {
  if (!file?.size) return null;
  if (file.size > 15000000) throw new Error('too_large');
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1400 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  for (const q of [0.82, 0.7, 0.55]) {
    const url = canvas.toDataURL('image/jpeg', q);
    const data = url.split(',')[1];
    if (data.length * 0.75 < 950000) return data;
  }
  throw new Error('too_large');
}
const fail = (form, err) => {
  const out = form.querySelector('.form-error');
  if (out) out.textContent = say(err);
  else toast(say(err), { tone: 'error' });
};

/* ---------- Overview page ---------- */
export async function copiesView() {
  if (!state.user?.id) return empty(t('Nejdřív otevři sbírku', 'Open your collection first'));
  const s = await api('v2/copies-summary');
  const cost = s.cost.length
    ? s.cost.map((c) => money(c.amount, c.currency, 1000)).join(' + ')
    : '—';
  const condOrder = CONDITIONS.map(([k]) => k);
  const conds = s.conditions.sort((a, b) => condOrder.indexOf(a.condition) - condOrder.indexOf(b.condition));
  return (
    pageHead({
      title: t('Moje kusy', 'My copies'),
      hint: ['copies', t('Stav, jazyk, nákupní cena a původ každého kusu. Doplníš je v detailu karty.', 'Condition, language, purchase price and origin of each copy. Add them on a card’s page.')],
      actions:
        '<a class="btn btn-secondary" href="/api/v2/export?format=csv" download>' +
        icon('download', 18) +
        '<span>CSV</span></a><a class="btn btn-ghost" href="/api/v2/export?format=json" download>' +
        icon('download', 18) +
        '<span>JSON</span></a>',
    }) +
    '<div class="stats v2-stats">' +
    stat('binder', t('Kusů ve sbírce', 'Copies in collection'), f(s.copies)) +
    stat('tag', t('S údaji', 'With details'), f(s.n)) +
    stat('star', t('S nákupní cenou', 'With purchase price'), f(s.priced)) +
    stat('camera', t('S fotkou', 'With a photo'), f(s.photos)) +
    '</div><section class="panel"><div class="panel-head"><h2>' +
    t('Pořizovací cena', 'Purchase cost') +
    '</h2></div><p class="v2-cost">' +
    cost +
    '</p><p class="muted">' +
    e(
      s.priced
        ? t('Kusy se zadanou cenou: ' + f(s.priced) + '. Součet je rozdělený podle měny.', 'Copies with a price: ' + f(s.priced) + '. Totals are split by currency.')
        : t('Zatím žádný kus nemá nákupní cenu.', 'No copy has a purchase price yet.'),
    ) +
    '</p>' +
    (conds.length
      ? '<div class="chip-row v2-conds">' + conds.map((c) => chip(c.condition + ' · ' + f(c.n), 'accent')).join('') + '</div>'
      : '') +
    '</section><section class="panel"><div class="panel-head"><h2>' +
    t('Naposledy upravené kusy', 'Recently described copies') +
    '</h2></div>' +
    (s.recent.length
      ? '<div class="list">' +
        s.recent
          .map((c) =>
            anchor(
              'card',
              { id: c.card_id },
              '<span class="row-main"><span class="row-title">' +
                e(c.name) +
                ' <small class="muted">' +
                e(c.set_code + ' ' + c.number + ' · ' + [c.variant, c.edition].filter(Boolean).join(' · ')) +
                '</small></span><span class="row-sub">' +
                e(
                  [
                    c.condition,
                    c.lang?.toUpperCase(),
                    c.price_amount != null ? money(c.price_amount, c.price_currency) : '',
                    c.acquired ? date(c.acquired) : '',
                    c.origin ? originName(c.origin) : '',
                  ]
                    .filter(Boolean)
                    .join(' · '),
                ) +
                '</span></span>' +
                icon('right', 18),
              'row',
            ),
          )
          .join('') +
        '</div>'
      : empty(
          t('Zatím žádné kusy s údaji', 'No described copies yet'),
          t('Otevři kartu ze sbírky a u kusu zvol Doplnit.', 'Open a card from your collection and choose Describe.'),
          anchor('collection', {}, t('Otevřít sbírku', 'Open collection'), 'btn btn-primary'),
          'tag',
        )) +
    '</section><p class="fineprint">' +
    e(
      t(
        'Export obsahuje každý fyzický kus včetně kusů bez údajů, alba, stav, ceny a certifikáty. Fotografie zůstávají na serveru.',
        'The export lists every physical copy, including copies without details, binders, condition, prices and certificates. Photos stay on the server.',
      ),
    ) +
    '</p>'
  );
}

/* ---------- Admin: reports of missing printings ---------- */
export async function requestsView() {
  if (!state.user?.admin) return empty(t('Jen pro správce katalogu', 'Catalogue admins only'), '', '', 'lock');
  const rows = await api('v2/printing-requests');
  return (
    pageHead({
      title: t('Návrhy chybějících tisků', 'Missing printing reports'),
      sub: e(
        t(
          'Ověřený tisk přidej do katalogu běžným importem s dokladem a návrh označ jako přijatý.',
          'Add a verified printing through the regular import with evidence, then mark the report accepted.',
        ),
      ),
    }) +
    '<section class="panel">' +
    (rows.length
      ? '<div class="list">' +
        rows
          .map(
            (r) =>
              '<div class="row"><span class="row-main"><span class="row-title">' +
              e(r.name + ' · ' + r.set_code + ' ' + r.number + ' · ' + r.variant + (r.edition ? ' · ' + r.edition : '') + ' · ' + r.lang.toUpperCase()) +
              '</span><span class="row-sub">' +
              e([r.handle, date(r.created), r.note].filter(Boolean).join(' · ')) +
              (r.evidence ? ' · <a href="' + e(r.evidence) + '" target="_blank" rel="noopener noreferrer">' + t('doklad', 'evidence') + '</a>' : '') +
              '</span></span><span class="row-end">' +
              action('v2-request-resolve', t('Přijmout', 'Accept'), 'btn btn-sm btn-secondary', 'data-id="' + r.id + '" data-state="accepted"') +
              action('v2-request-resolve', t('Zamítnout', 'Reject'), 'btn btn-sm btn-ghost', 'data-id="' + r.id + '" data-state="rejected"') +
              '</span></div>',
          )
          .join('') +
        '</div>'
      : empty(t('Žádné otevřené návrhy', 'No open reports'), '', '', 'check')) +
    '</section>'
  );
}

/* ---------- Extension hooks ---------- */
export const copyActions = {
  'v2-request-resolve': async (btn, app) => {
    await api('v2/printing-request-resolve', { id: Number(btn.dataset.id), state: btn.dataset.state });
    toast(t('Návrh uzavřen', 'Report closed'));
    await app.refresh();
  },
  'v2-copy-new': (btn) => {
    const h = (last?.holdings || []).find((x) => x.printing_id === btn.dataset.printing && String(x.album_id) === btn.dataset.album);
    if (h) copyForm({ h, add: btn.dataset.add === '1' });
  },
  'v2-copy-edit': (btn) => {
    const hit = find(btn.dataset.id);
    if (hit) copyForm(hit);
  },
  'v2-copy-forget': async (btn, app) => {
    if (!(await app.ask(t('Smazat údaje? Kus ve sbírce zůstane.', 'Clear details? The copy stays in your collection.'), t('Smazat údaje', 'Clear details'), true))) return;
    await api('v2/copy-remove', { id: Number(btn.dataset.id) });
    close();
    toast(t('Údaje smazány', 'Details cleared'));
    await app.refresh();
  },
  'v2-copy-remove': async (btn, app) => {
    if (!(await app.ask(t('Odebrat tento kus ze sbírky?', 'Remove this copy from your collection?'), t('Odebrat', 'Remove'), true))) return;
    try {
      await api('v2/copy-remove', { id: Number(btn.dataset.id), reduce: true });
    } catch (err) {
      return toast(say(err), { tone: 'error' });
    }
    close();
    toast(t('Kus odebrán', 'Copy removed'));
    await app.refresh();
  },
  'v2-request': () => {
    const c = state.card;
    if (!c) return;
    modal(
      '<form data-form="v2-request" class="form-grid"><p class="muted">' +
        e(
          t(
            'Znáš tisk této karty, který katalog nemá? Návrh ověří správce katalogu podle odkazu na doklad.',
            'Know a printing of this card the catalogue lacks? A catalogue admin verifies it against your evidence link.',
          ),
        ) +
        '</p><input type="hidden" name="card" value="' +
        e(c.id) +
        '"><div class="v2-pair">' +
        field(t('Varianta', 'Variant'), input('variant', 'text', 'required maxlength="80" placeholder="Reverse, Poké Ball, Stamped…" list="v2-variants"')) +
        field(t('Jazyk', 'Language'), select('lang', LANGS(), 'en')) +
        '</div><datalist id="v2-variants"><option value="Normal"><option value="Holo"><option value="Reverse"><option value="Poké Ball Reverse"><option value="Master Ball Reverse"><option value="Stamped"><option value="Cosmos Holo"></datalist>' +
        field(t('Edice nebo razítko', 'Edition or stamp'), input('edition', 'text', 'maxlength="80"')) +
        field(t('Odkaz na doklad', 'Evidence link'), input('evidence', 'url', 'maxlength="500" placeholder="https://"'), t('Fotka, nabídka nebo checklist vydavatele', 'Photo, listing or publisher checklist')) +
        field(t('Poznámka', 'Note'), '<textarea class="input" name="note" maxlength="1000" rows="2"></textarea>') +
        '<p class="form-error" role="alert"></p><div class="sheet-foot"><button class="btn btn-primary btn-lg">' +
        t('Odeslat návrh', 'Send report') +
        '</button></div></form>',
      { title: t('Navrhnout chybějící tisk', 'Report a missing printing') },
    );
  },
};
export const copyForms = {
  'v2-copy': async (b, form, app) => {
    try {
      const photo = await shrink(b.photo);
      delete b.photo;
      const payload = { ...b, id: b.id ? Number(b.id) : undefined, album: Number(b.album), add: b.add === '1', grade: b.grade === undefined ? undefined : b.grade || null };
      const { id } = await api('v2/copy', payload);
      if (photo) await api('v2/copy-photo', { id, photo });
    } catch (err) {
      return fail(form, err);
    }
    close();
    toast(t('Kus uložen', 'Copy saved'));
    await app.refresh();
  },
  'v2-request': async (b, form) => {
    try {
      await api('v2/printing-request', b);
    } catch (err) {
      return fail(form, err);
    }
    close();
    toast(t('Návrh odeslán ke kontrole', 'Report sent for review'));
  },
};
